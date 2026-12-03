"""Run actual isolated synthetic fixtures. No real accounts, external targets, or project code execution.
Use --all-scanners to exercise installed static scanners and ZAP as well as Playwright.
Missing or unverified scanners return a nonzero status; no fabricated findings or fixture passes.
"""
import argparse, contextlib, json, os, pathlib, shutil, subprocess, sys, tempfile, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch
import frisq_central as f
from test_regression import fixture_checks

PRIVATE='FRISQ_SYNTHETIC_PRIVATE_3dc0c8f1'; OTHER='FRISQ_SYNTHETIC_OTHER_c579c8a2'
OWNER='fixture-owner-credential'; ACTOR='fixture-other-credential'

class Handler(BaseHTTPRequestHandler):
    scenario='secure'
    def do_GET(self):
        auth=self.headers.get('Authorization',''); status=200; text='Public fixture'
        if self.path=='/private':
            if auth=='Bearer '+OWNER: text=PRIVATE
            elif self.scenario=='disclosure': text=PRIVATE
            elif self.scenario=='error': status=500; text='Fixture server error'
            elif self.scenario=='login': text='Sign in'
            else: status=403; text='Denied'
        elif self.path=='/me':
            if auth=='Bearer '+ACTOR: text=OTHER
            else: status=401; text='Sign in'
        elif self.path=='/': text='<a href="/public">Public fixture</a>'
        elif self.path!='/public': status=404; text='Not found'
        body=('<html><body>'+text+'</body></html>').encode()
        self.send_response(status); self.send_header('Content-Type','text/html; charset=utf-8'); self.send_header('Content-Length',str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self,*args): pass

@contextlib.contextmanager
def server():
    httpd=ThreadingHTTPServer(('127.0.0.1',0),Handler); thread=threading.Thread(target=httpd.serve_forever,daemon=True); thread.start()
    try: yield 'http://127.0.0.1:'+str(httpd.server_address[1])
    finally: httpd.shutdown(); httpd.server_close(); thread.join(timeout=5)

def make_repo(repo,tools):
    repo.mkdir(); tools.mkdir(parents=True,exist_ok=True)
    # Local synthetic canary rule only. Never use these credentials outside this fixture.
    (tools/'gitleaks.toml').write_text('''title = "FRISQ fixture only"\n[extend]\nuseDefault = true\n[[rules]]\nid = "frisq-fixture-canary"\ndescription = "Synthetic test marker only"\nregex = "FRISQ_TEST_CANARY_[A-Z0-9]{16}"\n''',encoding='utf8')
    (repo/'sample.py').write_text('def synthetic_only(value):\n    return eval(value)\n',encoding='utf8')
    (repo/'safe.py').write_text('def safe(value):\n    return str(value)\n',encoding='utf8')
    manifest={'name':'frisq-fixture','version':'1.0.0','dependencies':{'lodash':'4.17.20'}}
    lock={'name':'frisq-fixture','version':'1.0.0','lockfileVersion':2,'requires':True,'packages':{'':manifest,'node_modules/lodash':{'version':'4.17.20'}},'dependencies':{'lodash':{'version':'4.17.20'}}}
    (repo/'package.json').write_text(json.dumps(manifest)); (repo/'package-lock.json').write_text(json.dumps(lock))
    history=repo/'historical.txt'; history.write_text('FRISQ_TEST_CANARY_A123456789ABCDEF')
    if shutil.which('git'):
        for args in [['init','-q'],['add','.'],['-c','user.name=FRISQ Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm','synthetic initial fixture']]: subprocess.run(['git',*args],cwd=repo,check=True,capture_output=True)
        history.unlink(); subprocess.run(['git','add','-A'],cwd=repo,check=True,capture_output=True)
        subprocess.run(['git','-c','user.name=FRISQ Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm','remove historical canary'],cwd=repo,check=True,capture_output=True)
    (repo/'current.txt').write_text('FRISQ_TEST_CANARY_B123456789ABCDEF')

def verify(output,all_scanners=False,api_only=False):
    records=[]
    def record(name,passed,**details):
        row=dict(test=name,result='PASS' if passed else 'NOT_VERIFIED_OR_FAILED',**details); records.append(row); print(json.dumps(row),flush=True)
    with tempfile.TemporaryDirectory(prefix='frisq-fixture-') as directory, server() as target:
        base=pathlib.Path(directory); home=base/'home'; home.mkdir(); repo=base/'repository'; tools=home/'Tools'; make_repo(repo,tools)
        (home/'Projects').mkdir(); tmp=base/'worker'; tmp.mkdir()
        environment={'FRISQ_TEST_OWNER_TOKEN':OWNER,'FRISQ_TEST_OTHER_TOKEN':ACTOR,'FRISQ_TEST_PRIVATE_MARKER':PRIVATE,'FRISQ_TEST_ACTOR_MARKER':OTHER}
        if not os.environ.get('FRISQ_BROWSER_EXECUTABLE') and shutil.which('chromium'): environment['FRISQ_BROWSER_EXECUTABLE']=shutil.which('chromium')
        with patch.object(f,'ROOT',home), patch.dict(os.environ,environment):
            c={'authorized':True,'repo':str(repo),'environment':'local','origin':target,'checks':fixture_checks(),'policy':{'authorized_by':'synthetic-fixture-owner','requirements':[{'id':'AUTHZ-01','applicability':'APPLICABLE','mandatory':True,'evidence':['owner','actor','negative']}]}}
            for mode in ('api',) if api_only else ('api','browser'):
                c['checks']=[dict(x,mode=mode) for x in fixture_checks()]
                for scenario,expected in [('secure','PASS'),('disclosure','BLOCK'),('error','REQUIRES_VERIFICATION'),('login','REQUIRES_VERIFICATION')]:
                    Handler.scenario=scenario; r=f.dynamic(c,tmp); gate=f.gate(repo,c,[r],tmp)
                    report=f.build_report('synthetic',c,[r],gate); serialized=json.dumps(report)
                    safe=all(x not in serialized for x in (PRIVATE,OTHER,OWNER,ACTOR))
                    observed_checks={x.get('id'):x for x in r.get('checks',[])}
                    observed_status={'secure':403,'disclosure':200,'error':500,'login':200}[scenario]
                    actual_run=(observed_checks.get('owner',{}).get('outcome')=='SATISFIED' and observed_checks.get('actor',{}).get('outcome')=='SATISFIED' and observed_checks.get('negative',{}).get('http_status')==observed_status)
                    record(mode+'-'+scenario,actual_run and gate['decision']==expected and safe,expected=expected,observed=gate['decision'],checks=[{'id':x.get('id'),'outcome':x.get('outcome'),'status':x.get('http_status')} for x in r.get('checks',[])],redacted=safe,playwright_version=r.get('version'))
            Handler.scenario='secure'; c['checks']=fixture_checks(); c['allow_zap_spider']=True
            if all_scanners:
                scanner_results=[]
                # Discover real versions. These are temporary fixture contracts, not approval for production.
                c['supported_versions']={}
                for name in ('gitleaks','semgrep','trivy','zap'):
                    exe=f.zap_launcher() if name=='zap' else f.resolve(name); v=f.version(name,exe)
                    if v: c['supported_versions'][name]=[v]
                c['trivy_max_db_age_hours']=72 # synthetic fixture threshold only
                for tool in ('gitleaks-dir','gitleaks-git','semgrep','trivy','zap'):
                    result=f.zap(c,tmp) if tool=='zap' else f.run_scan(tool,repo,tmp,c)
                    scanner_results.append(result)
                    findings=result.get('findings',[]); completed=result.get('execution_state')=='COMPLETED'; good=False
                    if tool.startswith('gitleaks'):
                        expected_path='historical.txt' if tool.endswith('git') else 'current.txt'
                        good=completed and any(x.get('rule')=='frisq-fixture-canary' and x.get('location','').endswith(expected_path) for x in findings)
                    elif tool=='semgrep': good=completed and any(x.get('rule','').endswith('frisq-python-dynamic-eval') and x.get('location','').endswith('sample.py') for x in findings) and not any(x.get('rule','').endswith('frisq-python-dynamic-eval') and x.get('location','').endswith('safe.py') for x in findings)
                    elif tool=='trivy': good=completed and any(x.get('component')=='lodash' and x.get('installed_version')=='4.17.20' and x.get('classification')=='CONFIRMED_COMPONENT_VULNERABILITY' for x in findings)
                    elif tool=='zap': good=completed and bool(findings) # proves observed alert, not comprehensive web coverage
                    record('real-'+tool,good,version=result.get('version'),execution_state=result.get('execution_state'),status=result.get('status'),exit_code=result.get('exit_code'),findings=len(findings),coverage=result.get('coverage'),reason=result.get('reason'))
                c['policy']['requirements'].extend([
                    {'id':'SECRETS-01','mandatory':True,'applicability':'APPLICABLE','evidence':['scan:gitleaks-dir','scan:gitleaks-git'],'finding_selectors':[{'tool':'gitleaks-dir'},{'tool':'gitleaks-git'}],'require_potential_review':True},
                    {'id':'WEB-01','mandatory':True,'applicability':'APPLICABLE','evidence':['scan:semgrep','scan:zap'],'finding_selectors':[{'tool':'semgrep'},{'tool':'zap'}],'require_potential_review':True},
                    {'id':'SUPPLY-01','mandatory':True,'applicability':'APPLICABLE','evidence':['scan:trivy'],'finding_selectors':[{'tool':'trivy','finding_type':'COMPONENT_VULNERABILITY'}]},
                ])
                f.write(home/'Projects'/'synthetic.json',c)
                scanner_results.insert(0,f.run_scan('frisq',repo,tmp,c))
                scanner_results.append(f.dynamic(c,tmp))
                gate=f.gate(repo,c,scanner_results,tmp); report=f.build_report('synthetic',c,scanner_results,gate)
                code=f.decision_exit_code(gate['decision']); decision=report['gate']['decision']; names={r['tool'] for r in report['results']}
                record('integrated-all-tool-attempt',code==2 and decision in ('BLOCK','REQUIRES_VERIFICATION') and {'frisq','gitleaks-dir','gitleaks-git','semgrep','trivy','zap','playwright'}<=names,decision=decision,scanner_results=[{'tool':r['tool'],'status':r['status'],'execution_state':r.get('execution_state')} for r in report['results']],note='This test checks truthful integration and failure handling, not successful execution of unavailable scanners')
                f.write(output.with_name(output.stem+'-integrated-audit.json'),report)
    f.write(output,{'scope':'synthetic localhost and temporary repository only','records':records,'all_scanners_requested':all_scanners,'all_records_passed':all(r['result']=='PASS' for r in records)})
    return 0 if all(r['result']=='PASS' for r in records) else 2

if __name__=='__main__':
    parser=argparse.ArgumentParser(); parser.add_argument('--all-scanners',action='store_true'); parser.add_argument('--api-only',action='store_true'); parser.add_argument('--output',type=pathlib.Path,default=pathlib.Path('fixture-results.json')); a=parser.parse_args(); sys.exit(verify(a.output.resolve(),a.all_scanners,a.api_only))
