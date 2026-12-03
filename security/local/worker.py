"""One audit subprocess, using the existing FRISQ scanner adapters and gate."""
import sys, pathlib, os, tempfile, shutil, subprocess, json, re, hashlib, threading, time
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import frisq_central as f
from local.journeys import validate
from local.intelligence import analyse

TOOLS=('frisq','gitleaks-git','gitleaks-dir','semgrep','trivy','zap','playwright','playwright-journeys')

def skipped(tool,why):return {'tool':tool,'status':'UNVERIFIED','execution_state':'NOT_RUN','reason':why,'findings':[],'checks':[]}
def emit(folder, tool, message, state):
    with (folder/'events.jsonl').open('a',encoding='utf8') as out:out.write(json.dumps({'timestamp':f.now(),'tool':tool,'message':message,'state':state})+'\n')
def with_heartbeat(folder, tool, operation):
    # Heartbeat proves the wrapper is responsive, not that the scanner is advancing.
    stop=threading.Event(); started=time.monotonic(); lock=threading.Lock()
    phase=['Awaiting scanner evidence; internal percentage unavailable']
    def publish(message):
        with lock:
            if stop.is_set() or phase[0]==message:return
            phase[0]=message
            try:emit(folder,tool,message,'RUNNING')
            except OSError:pass
    def beat():
        while not stop.wait(2):
            with lock:
                if stop.is_set():break
                try:emit(folder,tool,f'{phase[0]} · {int(time.monotonic()-started)}s elapsed (wrapper heartbeat)','RUNNING')
                except OSError:pass
    token=f.SCAN_PROGRESS.set((tool,publish))
    thread=threading.Thread(target=beat,daemon=True);thread.start()
    try:return operation()
    finally:
        stop.set();thread.join();f.SCAN_PROGRESS.reset(token)

def clone(url, dest):
    if not re.fullmatch(r'https://github\.com/[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}(?:\.git)?',url):raise ValueError('Only explicit public GitHub HTTPS repository URLs are supported.')
    if any(x in ('.','..') for x in url.removeprefix('https://github.com/').split('/')):raise ValueError('Invalid repository name.')
    env={k:v for k,v in f.env().items() if not k.startswith('GIT_')}
    env.update(GIT_CONFIG_NOSYSTEM='1',GIT_CONFIG_GLOBAL=os.devnull,GIT_CONFIG_SYSTEM=os.devnull,GIT_TERMINAL_PROMPT='0',GIT_LFS_SKIP_SMUDGE='1',GIT_ATTR_NOSYSTEM='1')
    git=shutil.which('git')
    if not git:raise ValueError('Git unavailable')
    p=subprocess.run([git,'-c','protocol.file.allow=never','-c','protocol.ext.allow=never','-c','credential.helper=','-c','http.followRedirects=false','-c','core.hooksPath='+os.devnull,'clone','--depth=1','--no-tags','--no-recurse-submodules','--',url,str(dest)],env=env,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=180)
    if p.returncode:raise ValueError('Public GitHub clone failed')

def browser_journeys(c,tmp):
    if not c.get('journeys'):return skipped('playwright-journeys','No configured user journeys')
    if not c.get('origin') or c.get('environment') not in ('local','staging') or not c.get('runtime_isolated') or not c.get('egress_restricted'):return skipped('playwright-journeys','Explicit isolated local/staging and egress approval required')
    exe=f.browser_python()
    if not exe:return skipped('playwright-journeys','Playwright not available')
    config={k:c[k] for k in ('origin','environment','runtime_isolated','egress_restricted','allow_journey_mutations','visible_browser','journeys') if k in c}
    inp=tmp/'journey-config.json';out=tmp/'journey-result.json';f.write(inp,config)
    env=f.env()
    for j in c['journeys']:
        for s in j['steps']:
            n=s.get('value_env','')
            if n and n in os.environ:env[n]=os.environ[n]
    try:
        proc=subprocess.run([exe,str(pathlib.Path(__file__).with_name('journeys.py')),str(inp),str(out)],cwd=tmp,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=180)
        if proc.returncode==0 and out.is_file():return f.read(out)
    except (OSError,ValueError,subprocess.TimeoutExpired):pass
    return skipped('playwright-journeys','Browser worker failed or reached time limit')

def application_intelligence(config, repo, source, folder):
    eligible = (config.get('environment') in ('local', 'staging')
        and config.get('runtime_isolated') is True
        and config.get('egress_restricted') is True
        and bool(config.get('origin')))
    result = analyse(config, str(repo) if source else None,
        browser_discovery=eligible, cancellation=lambda: (folder/'cancel').exists(),
        public_discovery=config.get('public_discovery_enabled') is True and config.get('environment') == 'production')
    # Persist only non-secret knowledge. Existing runtime evidence remains on disk.
    knowledge=result['knowledge']
    assertions=knowledge['browser'].setdefault('assertions',[])
    expected=knowledge.get('owner_expectations',[])
    observed={x.get('id') for x in assertions}
    assertions += [{'id':x['id'],'status':'UNVERIFIED','reason':'Approved expectation not reached or evaluated'} for x in expected if x['id'] not in observed]
    # Project memory stays inside the current isolated browser workspace.
    try:
        request=f.read(folder/'request.json')
        identity=json.dumps([request['kind'],request['target']],sort_keys=True)
        memory=folder.parent.parent/'knowledge'/(hashlib.sha256(identity.encode()).hexdigest()+'.json')
        previous=f.read(memory) if memory.is_file() else None
        if isinstance(previous,dict):
            old={r['path'] for r in previous.get('routes',[]) if isinstance(r,dict) and 'path' in r}
            new={r['path'] for r in knowledge['routes']}
            knowledge['change_summary']={'new_routes': sorted(new-old), 'missing_routes':sorted(old-new),
                'previous_audit':previous.get('timestamp')}
        f.write(memory,knowledge)
    except (OSError,ValueError,KeyError):
        knowledge['limitations'].append('Persistent project knowledge could not be updated.')
    # Asserted outcomes are limited to explicit owner expectations; never full assurance.
    f.write(folder/'application-knowledge.json',result)
    passed=sum(x.get('status')=='PASSED' for x in assertions); failed=sum(x.get('status')=='FAILED' for x in assertions)
    return {'tool':'application-intelligence', 'status':'FAILED_ASSERTIONS' if failed else 'UNVERIFIED',
        'execution_state':'PARTIAL' if result['execution_state']=='PARTIAL' else 'COMPLETED', 'checks':result['knowledge']['browser'].get('assertions',[]), 'findings':[],
        'discovered_routes':len(knowledge['routes']),
        'proposed_tests':len(result['test_plan']),
        'reason':f'Discovery and planning completed; {passed} explicit visible-text assertions passed, {failed} failed, {len(assertions)-passed-failed} unverified. Business correctness and full security coverage remain unverified.'}

def run(folder):
    request=f.read(folder/'request.json'); c=request['config']; target=request['kind']; selected=request['tools']; results=[]
    try:
        free=shutil.disk_usage(folder).free
        emit(folder,'controller',f'Workspace free space: {free//1024**2} MiB. No global minimum; scanner-specific limits and actual execution outcomes apply.','INFO')
    except OSError: pass
    with tempfile.TemporaryDirectory(prefix='frisq-audit-',dir=folder) as t:
        tmp=pathlib.Path(t);repo=pathlib.Path(c['repo']) if c.get('repo') else None
        if target=='github':
            emit(folder,'git','Cloning authorised public repository (shallow checkout; history is limited)','RUNNING')
            repo=tmp/'checkout';clone(request['target'],repo);emit(folder,'git','Shallow clone completed','COMPLETED')
        if repo is None:
            repo=tmp/'runtime-only';repo.mkdir();source=False
        else:source=True
        c['repo']=str(repo)
        for tool in TOOLS:
            if (folder/'cancel').exists():r=skipped(tool,'Cancelled before this check started')
            elif tool not in selected:r=skipped(tool,'Not selected')
            elif not source and tool in TOOLS[:5]:r=skipped(tool,'Source code unavailable for this runtime-only target')
            elif tool!='application-intelligence' and (shortage:=f.disk_check(tool,tmp,c)):r=skipped(tool,shortage)
            else:
                emit(folder,tool,'Started '+tool,'RUNNING')
                try:
                    r=with_heartbeat(folder,tool,lambda: f.zap(c,tmp) if tool=='zap' else f.dynamic(c,tmp) if tool=='playwright' else browser_journeys(c,tmp) if tool=='playwright-journeys' else f.run_scan(tool,repo,tmp,c))
                except (ValueError,TypeError,KeyError,AttributeError,OSError) as error:r=f.adapter_error(tool,error)
            results.append(r);f.write(folder/'checkpoint.json',results)
            emit(folder,tool,f"{r['status']}; {len(r.get('findings',[]))} findings. {r.get('reason','')}",r.get('execution_state','NOT_RUN'))
        if c.get('intelligence_enabled') is True:
            if (folder/'cancel').exists():result_ai=skipped('application-intelligence','Cancelled before discovery began')
            else:
                emit(folder,'application-intelligence','Beginning bounded application discovery','RUNNING')
                try: result_ai=with_heartbeat(folder,'application-intelligence',lambda: application_intelligence(c,repo,source,folder))
                except Exception as error: result_ai={'tool':'application-intelligence','status':'EXECUTION_FAILED','execution_state':'FAILED','checks':[],'findings':[],'reason':'Discovery failed ('+type(error).__name__+'); evidence not available'}
            results.append(result_ai)
            f.write(folder/'checkpoint.json',results)
            emit(folder,'application-intelligence',result_ai.get('reason','Discovery finished'),result_ai['execution_state'])
        cancelled=(folder/'cancel').exists()
        emit(folder,'controller','Evaluating evidence and release policy','RUNNING')
        decision=with_heartbeat(folder,'controller',lambda: f.gate(repo,c,[r for r in results if r.get('tool') not in ('playwright-journeys','application-intelligence')],tmp))
        cancelled=(folder/'cancel').exists()
        # Functional assertions are deliberately not mapped to security coverage; incomplete orchestration cannot pass.
        incomplete=cancelled or c.get('intelligence_enabled') is True or any(r.get('tool')=='playwright-journeys' and r.get('status')=='FAILED_ASSERTIONS' for r in results) or any(r.get('execution_state') in ('FAILED','PARTIAL') and r.get('tool') in selected for r in results) or any(r.get('execution_state')=='NOT_RUN' and r.get('tool') in selected for r in results)
        if incomplete and decision['decision'] in ('PASS','PASS_WITH_ACCEPTED_RISK'):decision.update(decision='REQUIRES_VERIFICATION',reason='Selected audit work was incomplete; prior policy outcome is not a complete release decision')
        report=f.build_report(request['label'],c,results,decision)
        if (folder/'application-knowledge.json').is_file():
            report['application_intelligence']=f.read(folder/'application-knowledge.json')
        report['target_kind']=target;report['audit_status']='CANCELLED' if cancelled else 'PARTIAL' if incomplete else 'COMPLETED'
        if c.get('intelligence_enabled') is True:report['limitations'].append('Application discovery and proposed reachability checks are not a complete end-to-end functional audit; business correctness remains unverified unless explicit assertions were executed.')
        report['limitations'].append('User journey results are functional assertions and never automatically confirm a vulnerability.')
        if target=='github':report['limitations'].append('Public GitHub checkout is shallow; older Git history and remote repository settings are not verified.')
        if not source:report['limitations'].append('Runtime-only audit: source, dependency and Git history inspections were not performed.')
        f.write(folder/'report.json',report)
        emit(folder,'controller','Report saved; audit '+report['audit_status'].lower(),report['audit_status'])
    return report['audit_status']

def main():
    folder=pathlib.Path(sys.argv[1]).resolve()
    try:
        status=run(folder);f.write(folder/'outcome.json',{'state':status});return 0
    except Exception as e:
        # Preserve already committed final evidence if cleanup fails (Windows file locks).
        if (folder/'report.json').is_file():
            report=f.read(folder/'report.json')
            emit(folder,'controller','Report preserved; post-report cleanup encountered '+type(e).__name__,'INFO')
            f.write(folder/'outcome.json',{'state':report['audit_status']});return 0
        # A cancellation is not successful if finalization fails. Preserve the checkpoint
        # and publish a conservative cancelled report, with finalization explicitly unverified.
        if (folder/'cancel').exists():
            request=f.read(folder/'request.json'); results=f.read(folder/'checkpoint.json') if (folder/'checkpoint.json').is_file() else []
            for tool in (*TOOLS,*(['application-intelligence'] if request['config'].get('intelligence_enabled') else [])):
                if not any(r.get('tool')==tool for r in results): results.append(skipped(tool,'Cancelled; no completed evidence recorded'))
            decision=f.evaluate_policy({}, {}, [item for r in results for item in r.get('findings',[])])
            decision['reason']='Cancelled; final policy evaluation unavailable'
            report=f.build_report(request['label'],request['config'],results,decision)
            report.update(audit_status='CANCELLED',target_kind=request['kind'])
            report['limitations'].append('Cancellation finalization encountered '+type(e).__name__+'; completed checkpoint preserved; final gate not verified.')
            f.write(folder/'report.json',report);emit(folder,'controller','Cancellation recorded; finalization incomplete','CANCELLED');f.write(folder/'outcome.json',{'state':'CANCELLED','reason':'Cancellation requested; final policy evaluation could not be completed. Check preserved evidence.'});return 0
        # Do not expose raw errors containing credentials or local paths.
        msg='Audit could not complete ('+type(e).__name__+'); check target, disk space, installed tools and configuration.'
        if isinstance(e,ValueError) and str(e) in ('Public GitHub clone failed','Git unavailable'):msg=str(e)
        emit(folder,'controller',msg,'FAILED');f.write(folder/'outcome.json',{'state':'FAILED','reason':msg});return 1
if __name__=='__main__':sys.exit(main())
