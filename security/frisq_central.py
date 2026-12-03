#!/usr/bin/env python3
"""FRISQ central runner. No AI calls; no project code execution."""
import errno, argparse, datetime as dt, hashlib, importlib.util, json, os, pathlib, re, shutil, subprocess, sys, tempfile, urllib.parse, time, threading, contextvars
from collections import Counter
ROOT=pathlib.Path(os.environ.get('FRISQ_HOME',r'C:\Security' if os.name=='nt' else str(pathlib.Path.home()/'.frisq')))
CONTROLS='ID-01 AUTHZ-01 TENANT-01 DATA-01 SECRETS-01 WEB-01 API-01 FILE-01 SUPPLY-01 LOG-01 BACKUP-01 DEPLOY-01 PRIV-01 OPS-01 EDGE-01 CLOUD-01 CHAT-01 AI-01 UX-01 PAY-01'.split()
TOOLS=('frisq','gitleaks','semgrep','trivy','zap','playwright')
SKIP=['node_modules','.next','.git','.venv','venv','dist','build','coverage','.cache','.turbo','out','target','vendor','Reports','__pycache__','.pytest_cache','.mypy_cache','.ruff_cache']
LIMIT=32*1024*1024
SCAN_PROGRESS=contextvars.ContextVar("frisq_scan_progress",default=None)
SEVERITY_RANK={'UNKNOWN':0,'INFO':1,'LOW':2,'MEDIUM':3,'HIGH':4,'CRITICAL':5}

def now(): return dt.datetime.now(dt.timezone.utc).isoformat()
def read(p):
    if pathlib.Path(p).stat().st_size>LIMIT: raise ValueError('JSON exceeds size limit')
    return json.loads(pathlib.Path(p).read_text(encoding='utf-8-sig'))
def write(p,data):
    p=pathlib.Path(p); p.parent.mkdir(parents=True,exist_ok=True)
    # Windows readers/OneDrive can briefly deny replacement of an open file.
    fd, name=tempfile.mkstemp(prefix='.'+p.name+'-',suffix='.tmp',dir=p.parent)
    tmp=pathlib.Path(name)
    try:
        with os.fdopen(fd,'w',encoding='utf-8') as stream: stream.write(json.dumps(data,indent=2)+'\n')
        for attempt in range(12):
            try: tmp.replace(p); break
            except PermissionError:
                if attempt==11: raise
                time.sleep(min(.05*(attempt+1),.4))
    finally: tmp.unlink(missing_ok=True)
def safe_id(value):
    s=str(value or '')
    return s if re.fullmatch(r'[A-Za-z0-9_.:-]{1,150}',s) else 'redacted-'+hashlib.sha256(s.encode()).hexdigest()[:12]
def location(value,repo):
    # No URL queries, snippets or external absolute paths in reports.
    s=str(value or '').replace('\\','/')
    r=str(repo).replace('\\','/').rstrip('/')+'/'
    if s.lower().startswith(r.lower()): s=s[len(r):]
    if re.fullmatch(r'[A-Za-z0-9_ .@/()\-]{1,240}',s) and not s.startswith('/') and ':' not in s and '..' not in s.split('/'):
        return s
    return 'location-'+hashlib.sha256(s.encode()).hexdigest()[:12]
def finding(tool,rule,severity,path,repo,line=None,classification='POTENTIAL_FINDING',finding_type='SECURITY_INDICATOR',native_confidence=None):
    sev=str(severity).upper(); sev={'ERROR':'HIGH','WARNING':'MEDIUM','WARN':'MEDIUM','INFORMATIONAL':'INFO'}.get(sev,sev)
    native=str(severity).upper() if severity is not None else 'UNKNOWN'
    return {'tool':tool,'rule':safe_id(rule),'native_severity':native,'severity':sev if sev in ('CRITICAL','HIGH','MEDIUM','LOW','INFO') else 'UNKNOWN','native_confidence':safe_id(native_confidence) if native_confidence else None,'finding_type':finding_type,'location':location(path,repo),'line':line if isinstance(line,int) else None,'status':'REVIEW_REQUIRED','classification':classification,'severity_basis':'Native scanner label mapped for display only; not CVSS or deployment risk'}

def deduplicate(findings):
    """No inferred identity from proximity. Keep every original occurrence."""
    merged={}
    for index,item in enumerate(findings):
        # Even an explicit correlation must not collapse incompatible component identities.
        component=(item.get('component'),item.get('installed_version')) if item.get('component') else None
        key=('identity',item['identity'],component) if item.get('identity') else ('occurrence',index)
        if key not in merged:
            record=dict(item); record['evidence_tools']=[item.get('tool','unknown')]
            record['occurrences']=[dict(item)]; merged[key]=record; continue
        record=merged[key]
        record['occurrences'].append(dict(item))
        record['evidence_tools']=sorted(set(record['evidence_tools']+[item.get('tool','unknown')]))
        if SEVERITY_RANK.get(item.get('severity','UNKNOWN'),0)>SEVERITY_RANK.get(record.get('severity','UNKNOWN'),0):
            record['severity']=item['severity']
        if str(item.get('classification','')).startswith('CONFIRMED_'):
            record['classification']=item['classification']
    return sorted(merged.values(),key=lambda x:(-SEVERITY_RANK.get(x.get('severity','UNKNOWN'),0),x.get('location',''),x.get('line') or 0,x.get('identity','')))

def stable_identity(*parts):
    return 'sha256:'+hashlib.sha256(json.dumps(parts,sort_keys=True,ensure_ascii=True,separators=(',',':')).encode()).hexdigest()

def finalize_assertions(result,configured):
    """Confirm only observed protected data, never a generic mismatch or 5xx."""
    definitions={x['id']:x for x in configured}
    observed={x.get('id'):x for x in result.get('checks',[])}
    findings=[]
    # Missing worker results are not successful assertions.
    checks=[observed.get(k,{'id':k,'status':'UNVERIFIED','reason':'Worker did not report check'}) for k in definitions]
    for check in checks:
        definition=definitions[check['id']]; expectation=definition.get('expected_outcome')
        security=definition.get('kind','http')!='http' or expectation in ('allow','deny')
        positive=definitions.get(definition.get('positive_control'),{})
        pos_result=observed.get(definition.get('positive_control'),{})
        healthy=(bool(positive) and positive.get('id')!=definition['id'] and
                 positive.get('expected_outcome')=='allow' and positive.get('marker_required') is True and
                 positive.get('marker_env') and positive.get('marker_env')==definition.get('marker_env') and
                 positive.get('path')==definition.get('path') and positive.get('method','GET')==definition.get('method','GET') and
                 positive.get('mode','api')==definition.get('mode','api') and
                 bool(positive.get('token_env')) and positive.get('token_env')!=definition.get('token_env') and
                 check.get('distinct_actor') is True and pos_result.get('status')=='PASSED' and pos_result.get('marker_observed') is True and
                 isinstance(pos_result.get('http_status'),int) and 200<=pos_result['http_status']<300)
        # An authenticated negative actor must independently prove its session works.
        actor=definitions.get(definition.get('actor_control'),{}); actor_result=observed.get(definition.get('actor_control'),{})
        if expectation=='deny' and definition.get('token_env'):
            healthy=healthy and bool(actor) and actor.get('id') not in (definition['id'],positive.get('id')) and actor.get('token_env')==definition.get('token_env') and actor.get('expected_outcome')=='allow' and actor.get('marker_required') is True and bool(actor.get('marker_env')) and actor_result.get('status')=='PASSED' and actor_result.get('marker_observed') is True and isinstance(actor_result.get('http_status'),int) and 200<=actor_result['http_status']<300
        observed_status=check.get('http_status'); marker=check.get('marker_observed')
        usable=isinstance(observed_status,int) and observed_status<500
        satisfied=(check.get('status')=='PASSED' and (not security or
                   (expectation=='allow' and usable and 200<=observed_status<300 and marker is True and definition.get('marker_required') is True) or
                   (expectation=='deny' and healthy and usable and marker is False and definition.get('marker_required') is False)))
        if satisfied:
            check['outcome']='SATISFIED'; continue
        # A positive-access failure is not proof of broken authorization. A negative
        # check needs direct proof that the protected synthetic marker was disclosed.
        if (expectation=='deny' and healthy and type(observed_status) is int and 100<=observed_status<=599 and marker is True and
                definition.get('marker_required') is False):
            check['status']='FAILED'; check['outcome']='VIOLATED'; check['reason']='Protected fixture marker observed by denied identity'
            findings.append(finding('playwright',check['id'],definition.get('severity','HIGH'),'fixture-endpoint','.',classification='CONFIRMED_VULNERABILITY',finding_type='RUNTIME_ACCESS_VIOLATION') | {'identity':stable_identity('playwright',check['id'],definition.get('path'),definition.get('method','GET'),definition.get('token_env'),definition.get('marker_env')), 'check_id':check['id'],'control_id':definition.get('control_id')})
        else:
            check['status']='UNVERIFIED'; check['outcome']='INCONCLUSIVE'; check['reason']='Security outcome not established by this response and its controls' if security else 'Configured HTTP assertion not established'
    result['checks']=checks; result['findings']=findings
    result['status']='FINDINGS' if findings else 'UNVERIFIED' if not checks or any(x.get('status')=='UNVERIFIED' for x in checks) else 'PASSED'
    result['execution_state']='COMPLETED' if checks else 'NOT_RUN'
    return result

def _time(value):
    try:
        parsed=dt.datetime.fromisoformat(str(value).replace('Z','+00:00'))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=dt.timezone.utc)
    except (TypeError,ValueError): return None

def evaluate_policy(policy,evidence,findings,now_utc=None):
    """Only explicit project policy sets blocking conditions; unresolved confirmed findings are visible holds."""
    now_value=_time(now_utc or now())
    requirements=policy.get('requirements',[]) if isinstance(policy,dict) else []
    exceptions=policy.get('exceptions',[]) if isinstance(policy,dict) else []
    if not isinstance(policy,dict): raise ValueError('Invalid policy')
    if not requirements:
        return {'decision':'REQUIRES_VERIFICATION','requirements':[],'blocking_requirements':[],'unverified_requirements':[],'accepted_requirements':[],'accepted_findings':[],'unlinked_confirmed_findings':[f.get('identity') or f.get('rule','unknown') for f in findings if str(f.get('classification','')).startswith('CONFIRMED_')],'reason':'No approved release policy requirements configured'}
    if not isinstance(requirements,list) or not isinstance(exceptions,list) or not all(isinstance(r,dict) for r in requirements+exceptions): raise ValueError('Invalid policy')
    outcomes=[]; blocked=[]; missing=[]; accepted=[]; accepted_ids=set(); addressed=set(); seen=set()
    def confirmed(f): return str(f.get('classification','')).startswith('CONFIRMED_')
    def matches(f,selector):
        fields={'tool','rule','finding_type','identity','component','location','control_id','severity'}
        if not isinstance(selector,dict) or not selector or not set(selector)<=fields or not all(isinstance(v,str) and v for v in selector.values()): raise ValueError('Invalid finding selector')
        return all(f.get(k)==v for k,v in selector.items())
    for requirement in requirements:
        control=requirement.get('id'); rid=requirement.get('requirement_id',control); applicability=requirement.get('applicability','UNKNOWN')
        if control not in CONTROLS or not isinstance(rid,str) or not re.fullmatch(r'[A-Za-z0-9_.:-]{1,100}',rid) or rid in seen or applicability not in ('APPLICABLE','NOT_APPLICABLE','UNKNOWN') or not isinstance(requirement.get('mandatory'),bool):
            raise ValueError('Invalid or duplicate policy requirement')
        seen.add(rid)
        if applicability=='NOT_APPLICABLE':
            if not requirement.get('reason'): raise ValueError('Non-applicable requirement needs reason')
            outcomes.append({'id':rid,'control_id':control,'status':'NOT_APPLICABLE','reason':'Approved applicability reason recorded in project policy'}); continue
        refs=requirement.get('evidence',[]); selectors=requirement.get('finding_selectors',[])
        if not isinstance(refs,list) or not all(isinstance(x,str) for x in refs) or not isinstance(selectors,list): raise ValueError('Invalid evidence or finding selectors')
        for selector in selectors: matches({},selector)
        # A finding is linked only by its explicit control, named assertion, or approved selector.
        linked=[(i,f) for i,f in enumerate(findings) if (rid==control and f.get('control_id')==control) or f.get('requirement_id')==rid or (f.get('check_id') and f.get('check_id') in refs) or any(matches(f,x) for x in selectors)]
        violations=[f for i,f in linked if confirmed(f)]
        if applicability=='APPLICABLE': addressed.update(i for i,f in linked)
        values=[evidence.get(ref,'UNVERIFIED') for ref in refs]
        # A selector never establishes clean coverage by itself. Policy needs evidence references.
        potential=any(f.get('classification')=='POTENTIAL_FINDING' for _,f in linked)
        if applicability=='UNKNOWN': status='UNVERIFIED'
        elif violations or any(v=='VIOLATED' for v in values): status='VIOLATED'
        elif not refs or potential and requirement.get('require_potential_review',False): status='UNVERIFIED'
        elif all(v=='SATISFIED' for v in values): status='SATISFIED'
        elif any(v=='SATISFIED' for v in values): status='PARTIALLY_VERIFIED'
        else: status='UNVERIFIED'
        exception=None
        if status=='VIOLATED':
            violation_ids={f.get('identity') for f in violations}
            # No unrelated finding can waive a violation; every identified violation must be covered.
            # A bare violated assertion with no linked finding cannot be waived by a finding exception.
            evidence_violations={ref for ref in refs if evidence.get(ref)=='VIOLATED'}
            attributed={f.get('check_id') for f in violations}
            exact=bool(violation_ids) and None not in violation_ids and evidence_violations<=attributed
            for candidate in exceptions:
                identities=candidate.get('finding_identities')
                if not isinstance(identities,list) or not all(isinstance(x,str) and x for x in identities): raise ValueError('Invalid exception identity list')
                expiry=_time(candidate.get('expires_at')); scoped=set(identities)
                if exact and candidate.get('requirement_id')==rid and scoped==violation_ids and candidate.get('authorized_by') and candidate.get('justification') and expiry and now_value and expiry>now_value:
                    exception=candidate; break
        outcomes.append({'id':rid,'control_id':control,'status':status,'mandatory':requirement['mandatory'],'coverage_complete':requirement.get('coverage_complete') is True,'exception':bool(exception),'linked_findings':[f.get('identity') for _,f in linked]})
        if requirement['mandatory'] and status in ('UNVERIFIED','PARTIALLY_VERIFIED'): missing.append(rid)
        if requirement['mandatory'] and status=='VIOLATED':
            if exception:
                accepted.append(rid); accepted_ids.update(exception['finding_identities'])
                # An exception for a violation does not waive unrelated missing evidence.
                if not refs or any(v not in ('SATISFIED','VIOLATED') for v in values): missing.append(rid)
            else: blocked.append(rid)
    unlinked=[f.get('identity') or f.get('rule','unknown') for i,f in enumerate(findings) if confirmed(f) and i not in addressed]
    decision='BLOCK' if blocked else 'REQUIRES_VERIFICATION' if missing or unlinked else 'PASS_WITH_ACCEPTED_RISK' if accepted else 'PASS'
    return {'decision':decision,'requirements':outcomes,'blocking_requirements':blocked,'unverified_requirements':missing,'accepted_requirements':accepted,'accepted_findings':[x for x in findings if x.get('identity') in accepted_ids],'unlinked_confirmed_findings':unlinked,'reason':'Established mandatory violation' if blocked else 'Mandatory evidence missing or confirmed finding not yet assessed' if missing or unlinked else 'Approved exception applies' if accepted else 'Configured release policy satisfied'}

def summarize(results,findings):
    checks=[c for r in results for c in r.get('checks',[])]
    return {
        'confirmed_vulnerabilities':sum(str(f.get('classification','')).startswith('CONFIRMED_') for f in findings),
        'potential_findings':sum(f.get('classification')=='POTENTIAL_FINDING' for f in findings),
        'legitimate_or_remediated':sum(f.get('classification') in ('LEGITIMATE_FUNCTIONALITY','HISTORICAL_REMEDIATED') for f in findings),
        'passed_checks':sum(c.get('status') in ('PASS','PASSED') for c in checks),
        'passed_scanners':sum(r.get('status')=='PASSED' for r in results),
        'failed_scanners':sum(r.get('status')=='EXECUTION_FAILED' for r in results),
        'partial_scanners':sum(r.get('execution_state')=='PARTIAL' for r in results),
        'not_run_scanners':sum(r.get('execution_state')=='NOT_RUN' for r in results),
        'unverified_checks':sum(c.get('status') in ('NOT_VERIFIED','UNVERIFIED') for c in checks)+sum(r.get('status') in ('NOT_VERIFIED','UNVERIFIED') and not r.get('checks') for r in results),
    }

def control_coverage(requirements):
    """A limited passing assertion is not proof of an entire control category."""
    coverage=[]
    for control in CONTROLS:
        rows=[r for r in requirements if r.get('control_id',r.get('id'))==control]
        active=[r for r in rows if r.get('status')!='NOT_APPLICABLE']
        statuses={r.get('status') for r in active}
        if not rows: status='UNVERIFIED'
        elif not active: status='NOT_APPLICABLE'
        elif 'VIOLATED' in statuses: status='VIOLATED'
        elif statuses=={'SATISFIED'} and all(r.get('coverage_complete') is True for r in active): status='VERIFIED'
        elif 'SATISFIED' in statuses or 'PARTIALLY_VERIFIED' in statuses: status='PARTIALLY_VERIFIED'
        else: status='UNVERIFIED'
        coverage.append({'control':control,'status':status,'requirements':[r['id'] for r in rows]})
    return coverage

def build_report(name,c,results,decision):
    findings=deduplicate([item for result in results for item in result.get('findings',[])])
    coverage=control_coverage(decision.get('requirements',[]))
    provenance={'tool_versions':{r.get('tool'):r.get('version') for r in results},'scanner_execution_states':{r.get('tool'):r.get('execution_state','NOT_RUN') for r in results},'commit':decision.get('commit','UNVERIFIED'),'working_tree_clean':decision.get('working_tree_clean'),'deployment_linkage':decision.get('deployment_linkage','UNVERIFIED')}
    return {'schema_version':4,'project':name,'timestamp_utc':now(),'environment':c['environment'],'results':results,'findings':findings,'summary':summarize(results,findings),'gate':decision,'coverage':coverage,'provenance':provenance,'limitations':['A passed scanner or configured assertion covers only that check, not the whole application; control completeness must be explicitly supported by the approved policy','Local Git history only; remote settings are not verified unless separately evidenced','Database and application permissions are verified only through configured fixtures','No active exploitation or production runtime testing unless explicitly authorised','Scanner-specific exclusions and coverage limitations are reported per execution']}

def decision_exit_code(decision): return 0 if decision in ('PASS','PASS_WITH_ACCEPTED_RISK') else 2

def validate_checks(checks):
    if not isinstance(checks,list) or len(checks)>100: raise ValueError('Invalid checks')
    clean=[]; seen=set()
    for index,raw in enumerate(checks,1):
        if not isinstance(raw,dict): raise ValueError('Invalid check')
        check=dict(raw); cid=check.get('id',f'fixture-{index}')
        if not isinstance(cid,str) or not re.fullmatch(r'[A-Za-z0-9_.:-]{1,100}',cid) or cid in seen: raise ValueError('Invalid or duplicate check id')
        kind=check.get('kind','http'); method=str(check.get('method','GET')).upper()
        if kind not in ('http','authentication','authorization','database_permission','tenant_isolation','private_storage') or method not in ('GET','HEAD','OPTIONS'): raise ValueError('Invalid check kind or unsafe method')
        path=check.get('path'); expected=check.get('expected_status')
        if not isinstance(path,str) or not path.startswith('/') or path.startswith('//') or '\\' in path or urlsplit_path_invalid(path): raise ValueError('Invalid check path')
        if not isinstance(expected,list) or not expected or not all(isinstance(x,int) and 100<=x<=599 for x in expected): raise ValueError('Invalid expected status')
        for field in ('token_env','marker_env'):
            value=check.get(field)
            if value and (not isinstance(value,str) or not re.fullmatch(r'FRISQ_TEST_[A-Z0-9_]+',value)): raise ValueError('Invalid fixture environment name')
        mode=check.get('mode','api')
        if mode not in ('api','browser') or mode=='browser' and method!='GET': raise ValueError('Invalid fixture mode')
        if check.get('control_id') and check['control_id'] not in CONTROLS: raise ValueError('Invalid fixture control')
        if check.get('expected_outcome') not in (None,'allow','deny'): raise ValueError('Invalid expected security outcome')
        check.update(id=cid,kind=kind,method=method,mode=mode); seen.add(cid); clean.append(check)
    return clean

def version_supported(tool,detected,c):
    allowed=c.get('supported_versions',{}).get(tool) if isinstance(c,dict) else None
    return bool(detected) and (allowed is None or detected in allowed)

def apply_finding_policies(findings,c):
    policies=c.get('finding_policies',[]) if isinstance(c,dict) else []
    for item in findings:
        for policy in policies:
            allowed={'LEGITIMATE_FUNCTIONALITY','HISTORICAL_REMEDIATED','FALSE_POSITIVE'}
            allowed.update({'SECRET_EXPOSURE':{'CONFIRMED_SECRET_EXPOSURE'},'SOURCE_WEAKNESS':{'CONFIRMED_SOURCE_WEAKNESS'},'MISCONFIGURATION':{'CONFIRMED_MISCONFIGURATION'},'SECURITY_INDICATOR':{'CONFIRMED_VULNERABILITY'}}.get(item.get('finding_type'),set()))
            # Rule-only dispositions can conceal unrelated occurrences. Require exact identity,
            # explicit evidence reference, and an approver; never erase the original classification.
            if (item.get('identity') and policy.get('identity')==item['identity'] and policy.get('tool')==item.get('tool') and
                    policy.get('rule')==item.get('rule') and policy.get('classification') in allowed and
                    policy.get('authorized_by') and policy.get('justification') and policy.get('evidence_reference')):
                item['original_classification']=item['classification']; item['classification']=policy['classification']; item['classification_basis']='APPROVED_PROJECT_POLICY'; item['classification_evidence_reference']=safe_id(policy['evidence_reference']); break
    return findings

def urlsplit_path_invalid(path):
    p=urllib.parse.urlsplit(path)
    return bool(p.netloc or p.scheme or p.fragment or p.username or p.password or any(ord(ch)<32 for ch in path))
def source_digest(path,repo):
    try:
        root=pathlib.Path(repo).resolve(strict=True); p=(root/path).resolve(strict=True)
        if not p.is_relative_to(root) or not p.is_file() or p.stat().st_size>LIMIT: return None
        return hashlib.sha256(p.read_bytes()).hexdigest()
    except (OSError,TypeError,ValueError): return None

# Narrow, reproducible classification of the shipped synthetic self-test only.
# Never infer harmlessness from a test directory, rule name or fingerprint alone.
SELFTEST_PATH='security/original/FRISQ-main/frisq/tests/test_frisq.py'
SELFTEST_SHA256='09ad7e1b830472bb9eab1f198d165c18a4f473a73e5e2377d3233b01ef9ee785'
INDICATOR_MESSAGES={
 'Review direct HTML insertion','Possible permissive CORS header','Review dynamic code execution',
 'Possible private key material','Possible public S3 ACL','Possible privileged CI token',
 'pull_request_target trigger: review untrusted checkout risk','Possible AWS access key id',
 'Possible hard-coded token/secret assignment','Service-role key referenced in code: confirm server-only',
 'Table created or altered: confirm RLS is enabled','RLS explicitly disabled',
 'Review open-redirect style sink','Unpinned GitHub Action (tag, not commit SHA)'}

def annotate_context(item,repo):
    loc=item.get('location',''); parts=loc.lower().split('/')
    if '__pycache__' in parts or loc.endswith(('.pyc','.pyo')):
        item.update(context='GENERATED_BYTECODE',context_note='Generated Python bytecode; inspect corresponding source and retain any genuine exposure evidence.')
    elif any(p in ('tests','test','fixtures','__tests__') for p in parts) or parts[-1].startswith('test_'):
        item.update(context='TEST_SOURCE',context_note='Test source may intentionally contain security examples. Verify exact content; real secrets and unsafe code remain reportable.')
    elif parts[-1] in ('semgrep-rules.yml','semgrep-supplemental.yml','gitleaks.toml') or loc.endswith('/scripts/frisq.py'):
        item.update(context='SCANNER_RULE_SOURCE',context_note='Security rule definitions can contain examples of the patterns they detect. Inspect the actual matched code before treating it as a vulnerability.')
    if item.get('tool')=='frisq' and item.get('indicator_message')=='Table created or altered: confirm RLS is enabled':
        item.update(context_note='Table creation is not itself a vulnerability. Verify the database engine and its actual access-control model; do not add PostgreSQL RLS to an incompatible database.')
    known=(item.get('tool')=='gitleaks-dir' and item.get('rule')=='aws-access-token') or (item.get('tool')=='frisq' and item.get('indicator_message')=='Possible AWS access key id')
    if known and loc==SELFTEST_PATH and item.get('line')==60 and item.get('classification')=='POTENTIAL_FINDING':
        try:
            p=(pathlib.Path(repo)/loc).resolve(strict=True); base=pathlib.Path(repo).resolve(strict=True)
            if p.is_relative_to(base) and p.stat().st_size<65536 and hashlib.sha256(p.read_text(encoding='utf-8').encode()).hexdigest()==SELFTEST_SHA256:
                item.update(original_classification=item['classification'],classification='LEGITIMATE_FUNCTIONALITY',classification_basis='VERIFIED_SHIPPED_SYNTHETIC_FIXTURE',classification_evidence_reference=SELFTEST_SHA256,context_note='Exact shipped FRISQ synthetic credential self-test verified by source hash; detection retained, not a repair target.')
        except (OSError,ValueError,UnicodeError):pass
    return item

def normalize(tool,data,repo):
    out=[]
    if tool.startswith('gitleaks'):
        if not isinstance(data,list): raise ValueError('Unexpected Gitleaks schema')
        for x in data:
            if not x.get('RuleID') or not x.get('File'): raise ValueError('Incomplete Gitleaks finding')
            item=finding(tool,x['RuleID'],None,x['File'],repo,x.get('StartLine'),finding_type='SECRET_EXPOSURE')
            item['severity']='HIGH'; item['severity_basis']='FRISQ secret-indicator mapping, not scanner severity'
            if x.get('Fingerprint'): item['scanner_fingerprint']=stable_identity(x['Fingerprint'])
            for native,field in (('StartColumn','start_column'),('EndColumn','end_column'),('EndLine','end_line')):
                if type(x.get(native)) is int:item[field]=x[native]
            if x.get('Commit'): item['commit']=safe_id(x['Commit'])
            if x.get('Fingerprint') and all(type(x.get(k)) is int for k in ('StartLine','StartColumn','EndColumn')) and (x.get('Commit') or (digest:=source_digest(x['File'],repo))):
                identity_parts=(tool,x['RuleID'],x['Fingerprint'],x.get('Commit') or digest,x.get('StartColumn'),x.get('EndColumn'))
                if type(x.get('EndLine')) is int and x['EndLine']!=x['StartLine']:identity_parts+= (x['StartLine'],x['EndLine'])
                item['identity']=stable_identity(*identity_parts)
            out.append(item)
    elif tool=='semgrep':
        if not isinstance(data,dict) or not isinstance(data.get('results'),list): raise ValueError('Unexpected Semgrep schema')
        for x in data['results']:
            if not x.get('check_id') or not x.get('path'): raise ValueError('Incomplete Semgrep finding')
            extra=x.get('extra',{}); start=x.get('start',{}); end=x.get('end',{})
            item=finding(tool,x['check_id'],extra.get('severity'),x['path'],repo,start.get('line'),finding_type='SOURCE_WEAKNESS')
            if extra.get('fingerprint'): item['scanner_fingerprint']=stable_identity(extra['fingerprint'])
            if all(isinstance(v,int) for v in (start.get('offset'),end.get('offset'))) and end['offset']>start['offset']:
                digest=source_digest(x['path'],repo)
                if digest: item['identity']=stable_identity(tool,x['check_id'],location(x['path'],repo),start['offset'],end['offset'],digest)
            item['suppressed']=bool(extra.get('is_ignored')); item['engine_kind']=safe_id(extra.get('engine_kind')) if extra.get('engine_kind') else None
            out.append(item)
    elif tool=='trivy':
        if not isinstance(data,dict) or not isinstance(data.get('SchemaVersion'),int) or not isinstance(data.get('Results'),(list,type(None))): raise ValueError('Unexpected Trivy schema')
        for r in data.get('Results') or []:
            if not r.get('Target'): raise ValueError('Missing Trivy target')
            categories=[('Vulnerabilities','VulnerabilityID','COMPONENT_VULNERABILITY'),('Misconfigurations','ID','MISCONFIGURATION'),('Secrets','RuleID','SECRET_EXPOSURE'),('Licenses','Name','LICENSE_POLICY')]
            for key,idkey,kind in categories:
                for x in r.get(key) or []:
                    if not x.get(idkey): raise ValueError('Incomplete Trivy finding')
                    # A component match requires an identified package and version.
                    complete=kind=='COMPONENT_VULNERABILITY' and bool(x.get('PkgName') and x.get('InstalledVersion'))
                    item=finding(tool,x[idkey],x.get('Severity'),r['Target'],repo,x.get('StartLine'),classification='CONFIRMED_COMPONENT_VULNERABILITY' if complete else 'POTENTIAL_FINDING',finding_type=kind)
                    for a,b in [('PkgName','component'),('InstalledVersion','installed_version'),('FixedVersion','fixed_version'),('PkgID','package_id')]:
                        if x.get(a): item[b]=safe_id(x[a])
                    if complete:
                        item['identity']=stable_identity(tool,x[idkey],location(r['Target'],repo),r.get('Type'),x['PkgName'],x['InstalledVersion'],x.get('PkgID'),x.get('PkgPath'))
                    out.append(item)
    elif tool=='frisq':
        if not isinstance(data.get('findings'),list): raise ValueError('Unexpected FRISQ schema')
        for x in data['findings']:
            item=finding(tool,x.get('control_id'),x.get('severity'),x.get('file'),repo,x.get('line')); item['control_id']=x.get('control_id')
            if x.get('message') in INDICATOR_MESSAGES:
                item['indicator_message']=x['message']
                if digest:=source_digest(x.get('file'),repo):item['identity']=stable_identity(tool,item['rule'],item['location'],item['line'],x['message'],digest)
            out.append(item)
    elif tool=='zap':
        if not isinstance(data.get('site'),list): raise ValueError('Unexpected ZAP schema')
        for site in data['site']:
            if not isinstance(site.get('alerts'),list): raise ValueError('Missing ZAP alerts')
            for x in site['alerts']:
                if not x.get('pluginid'): raise ValueError('Missing ZAP alert identity')
                for instance in x.get('instances') or [{}]:
                    item=finding(tool,x['pluginid'],{'3':'HIGH','2':'MEDIUM','1':'LOW','0':'INFO'}.get(str(x.get('riskcode'))),'web-endpoint',repo,finding_type='WEB_ALERT',native_confidence=x.get('confidence'))
                    item['native_risk_code']=safe_id(x.get('riskcode'))
                    # No raw URL, query, parameter value, attack, or response in normal reports.
                    if instance.get('uri'):
                        item['endpoint_identity']=stable_identity(instance['uri'],instance.get('method'),instance.get('param'))
                        item['identity']=stable_identity(tool,x['pluginid'],item['endpoint_identity'])
                    out.append(item)
    else: raise ValueError('Unsupported report type')
    return [annotate_context(item,repo) for item in out]

def origin(url):
    p=urllib.parse.urlsplit(url)
    if p.scheme not in ('http','https') or not p.hostname or p.username or p.password or p.query or p.fragment or p.path not in ('','/'):
        raise ValueError('Target must be an exact HTTP(S) origin without credentials or path')
    if p.scheme=='http' and p.hostname not in ('localhost','127.0.0.1','::1'): raise ValueError('Non-local targets require HTTPS')
    return f'{p.scheme}://{p.netloc}'.rstrip('/')
def config(name):
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}',name): raise ValueError('Invalid project name')
    c=read(ROOT/'Projects'/f'{name}.json')
    if c.get('authorized') is not True: raise ValueError('Project authorization not enabled')
    repo=pathlib.Path(c['repo']).resolve(strict=True)
    if not repo.is_dir() or repo==pathlib.Path(repo.anchor) or repo==ROOT.resolve() or ROOT.resolve().is_relative_to(repo) or repo.is_relative_to(ROOT.resolve()): raise ValueError('Unsafe repository scope')
    c['repo']=str(repo)
    if c.get('origin'): c['origin']=origin(c['origin'])
    if c.get('environment') not in ('local','staging','production'): raise ValueError('Invalid environment')
    c['checks']=validate_checks(c.get('checks',[]))
    # Policy is assessed after collecting evidence so invalid/missing policy cannot erase findings.
    if c.get('zap_profile','passive') not in ('passive','active'): raise ValueError('Invalid ZAP profile')
    if c.get('deployment_commit') and not re.fullmatch(r'[a-f0-9]{40,64}',str(c['deployment_commit'])): raise ValueError('Invalid deployment commit')
    if c.get('supported_versions') is not None and not isinstance(c['supported_versions'],dict): raise ValueError('Invalid supported versions')
    if not isinstance(c.get('finding_policies',[]),list): raise ValueError('Invalid finding policies')
    for field in ('semgrep_exclusions','trivy_exclusions','required_semgrep_paths','required_trivy_targets'):
        if field in c and (not isinstance(c[field],list) or not all(isinstance(x,str) and x and not x.startswith('-') for x in c[field])): raise ValueError('Invalid scanner scope list')
    validate_disk_limits(c.get('min_free_mib',{}))
    return c

def env():
    e=os.environ.copy()
    for k in list(e):
        if k.startswith(('FRISQ_TEST_','GITLEAKS_','SEMGREP_','TRIVY_','GIT_CONFIG_')) or re.search(r'TOKEN|SECRET|PASSWORD|API_KEY|SERVICE_ROLE|OTEL_EXPORTER|PROXY',k,re.I): e.pop(k,None)
    e.update(SEMGREP_SEND_METRICS='off',SEMGREP_ENABLE_VERSION_CHECK='0',TRIVY_DISABLE_TELEMETRY='true',GIT_OPTIONAL_LOCKS='0',GIT_CONFIG_COUNT='2',GIT_CONFIG_KEY_0='core.fsmonitor',GIT_CONFIG_VALUE_0='false',GIT_CONFIG_KEY_1='core.hooksPath',GIT_CONFIG_VALUE_1=os.devnull,GIT_TERMINAL_PROMPT='0')
    java=java_executable()
    if java:
        java_home=str(pathlib.Path(java).parent.parent)
        e['JAVA_HOME']=java_home
        e['PATH']=str(pathlib.Path(java).parent)+os.pathsep+e.get('PATH',e.get('Path',''))
    return e

# Whitelist fixed scanner-log categories only. Never persist raw scanner stderr,
# which can contain file names, credentials, source fragments, or URLs.
def trivy_log_phase(line):
    text=line.lower()
    for needles,label in (
        ((b'need to update db',b'updating vulnerability database'),'Trivy reports a database update'),
        ((b'downloading db',b'downloading artifact'),'Trivy reports a download'),
        ((b'artifact successfully downloaded',b'database successfully downloaded'),'Trivy reports download completion'),
        ((b'vulnerability scanning is enabled',),'Trivy reports vulnerability scanning enabled'),
        ((b'misconfiguration scanning is enabled',),'Trivy reports misconfiguration scanning enabled'),
        ((b'secret scanning is enabled',),'Trivy reports secret scanning enabled'),
        ((b'license scanning is enabled',),'Trivy reports license scanning enabled'),
        ((b'number of language-specific files',b'detected config files'),'Trivy reports target detection'),
    ):
        if any(x in text for x in needles): return label
    return None

def execute(args,cwd,timeout=180):
    # Preserve CLI behaviour outside the local worker. No shell interpolation.
    observed=SCAN_PROGRESS.get()
    try:
        if not observed:
            p=subprocess.run([str(x) for x in args],cwd=cwd,env=env(),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=timeout,check=False)
            return p.returncode,None
        tool,publish=observed
        proc=subprocess.Popen([str(x) for x in args],cwd=cwd,env=env(),stdout=subprocess.DEVNULL,stderr=subprocess.PIPE if tool=='trivy' else subprocess.DEVNULL)
        publish('Scanner subprocess launched; awaiting evidence')
        reader=None
        if proc.stderr is not None:
            def drain():
                try:
                    while line:=proc.stderr.readline(8192):
                        phase=trivy_log_phase(line)
                        if phase: publish(phase)
                except OSError: pass
                finally: proc.stderr.close()
            reader=threading.Thread(target=drain,daemon=True);reader.start()
        try:
            rc=proc.wait(timeout=timeout)
            if reader: reader.join(timeout=1)
            publish(f'Scanner subprocess exited with code {rc}; interpreting available evidence')
            return rc,None
        except subprocess.TimeoutExpired:
            proc.kill();proc.wait()
            if reader: reader.join(timeout=1)
            publish('Scanner time limit reached; incomplete evidence retained if available')
            return None,'timeout'
    except subprocess.TimeoutExpired: return None,'timeout'
    except OSError as error: return None,'Disk full during scanner execution' if error.errno==errno.ENOSPC or getattr(error,'winerror',None) in (39,112) else 'launch failed'
def capture(args,cwd,timeout=20):
    try:
        p=subprocess.run([str(x) for x in args],cwd=cwd,env=env(),capture_output=True,text=True,errors='replace',timeout=timeout)
        return p.returncode,p.stdout.strip()
    except (OSError,subprocess.TimeoutExpired): return None,''
def resolve(tool):
    override=os.environ.get('FRISQ_'+tool.upper()+'_EXE')
    if override and pathlib.Path(override).is_file(): return str(pathlib.Path(override).resolve())
    names=[tool+'.exe',tool]
    bases=[ROOT/'Tools',ROOT/'Environment'/'Scripts',pathlib.Path(r'C:\Security\Tools'),pathlib.Path(r'C:\Security\Environment\Scripts'),pathlib.Path.home()/'.local/bin',pathlib.Path.home()/'bin',pathlib.Path(os.environ.get('LOCALAPPDATA',str(pathlib.Path.home())))/'Microsoft'/'WinGet'/'Links']
    for base in bases:
        for name in names:
            p=base/name
            if p.is_file(): return str(p)
    return shutil.which(tool)
def browser_python():
    choices=[pathlib.Path(os.environ.get('FRISQ_PYTHON',sys.executable)),ROOT/'Environment'/'Scripts'/'python.exe',pathlib.Path(r'C:\Security\Environment\Scripts\python.exe'),pathlib.Path.home()/'OneDrive/Desktop/Python Audits & Automations/Kizazi/.venv/Scripts/python.exe',pathlib.Path(sys.executable)]
    for p in choices:
        if p.is_file() and capture([p,'-c','import playwright'],ROOT if ROOT.is_dir() else pathlib.Path.cwd())[0]==0: return str(p)
def zap_launcher():
    override=os.environ.get('FRISQ_ZAP_LAUNCHER')
    if override and pathlib.Path(override).is_file(): return str(pathlib.Path(override).resolve())
    for base in [os.environ.get('ProgramFiles'),os.environ.get('ProgramFiles(x86)')]:
        if base:
            for folder in ('ZAP','OWASP','OWASP ZAP'):
                p=pathlib.Path(base)/folder
                if p.is_dir():
                    for q in p.rglob('zap.bat'): return str(q)
    return shutil.which('zap.sh') or shutil.which('zap.bat')

def zap_args(exe,*args):
    path=pathlib.Path(exe)
    if path.suffix.lower()=='.bat':
        jars=sorted(path.parent.glob('zap-*.jar'),reverse=True); java=java_executable()
        if jars and java: return [java,'-Xmx512m','-jar',str(jars[0]),*args]
    return [exe,*args]
def engine():
    local=ROOT/'FRISQ'/'frisq'/'scripts'/'frisq.py'
    installed=pathlib.Path(r'C:\Security\FRISQ\frisq\scripts\frisq.py')
    packaged=pathlib.Path(__file__).resolve().parent/'original'/'FRISQ-main'/'frisq'/'scripts'/'frisq.py'
    return next((p for p in (local,packaged,installed) if p.is_file()),packaged)
def version(tool,exe):
    if not exe: return None
    args=[exe,'version' if tool=='gitleaks' else '--version']
    if tool=='playwright': args=[exe,'-m','playwright','--version']
    if tool=='zap':
        with tempfile.TemporaryDirectory(prefix='frisq-zap-version-') as td:
            rc,s=capture(zap_args(exe,'-dir',td,'-version'),ROOT if ROOT.is_dir() else pathlib.Path.cwd(),45)
    else: rc,s=capture(args,ROOT if ROOT.is_dir() else pathlib.Path.cwd(),45)
    m=re.search(r'\b\d+\.\d+(?:\.\d+)?\b',s)
    return m.group() if rc==0 and m else None

def trivy_cache():
    configured=os.environ.get('FRISQ_TRIVY_CACHE')
    return pathlib.Path(configured).resolve() if configured else ROOT/'Tools'/'trivy-cache'

def trivy_database(exe,repo,c):
    """Assess the same cache used for this audit; no invented freshness threshold."""
    rc,raw=capture([exe,'--cache-dir',trivy_cache(),'version','--format','json'],ROOT if ROOT.is_dir() else pathlib.Path.cwd())
    try:
        if rc!=0: raise ValueError('Metadata command failed')
        metadata=json.loads(raw)['VulnerabilityDB']; updated=_time(metadata['UpdatedAt']); next_update=_time(metadata.get('NextUpdate')); current=_time(now())
        if not updated or updated>current: raise ValueError('Invalid update time')
        age=(current-updated).total_seconds()/3600
        limit=c.get('trivy_max_db_age_hours')
        status='UNVERIFIED' if not isinstance(limit,(int,float)) or isinstance(limit,bool) or limit<=0 else 'FRESH' if age<=limit else 'STALE'
        return {'status':status,'updated_at':updated.isoformat(),'next_update':next_update.isoformat() if next_update else None,'age_hours':round(age,3),'policy_max_age_hours':limit,'database_schema':metadata.get('Version')}
    except (ValueError,TypeError,KeyError,AttributeError): return {'status':'UNVERIFIED','reason':'Database metadata unavailable or invalid'}

def run_scan(tool,repo,tmp,c):
    path=tmp/(tool+'.json'); base=tool.split('-')[0]; exe=resolve(base); timeout=min(1800,max(30,int(c.get('timeout_seconds',300))))
    if tool=='gitleaks-git' and not (pathlib.Path(repo)/'.git').exists():
        return {'tool':tool,'status':'UNVERIFIED','execution_state':'NOT_RUN','reason':'Target is not a Git repository; history scan not applicable to this checkout','findings':[],'timestamp_utc':now(),'version':version(base,exe)}
    if base=='frisq':
        exe=str(engine()) if engine().is_file() else None
        args=[sys.executable,exe,'scan',repo,'--output',path] if exe else []
    elif base=='gitleaks':
        leak_config=ROOT/'Tools'/'gitleaks.toml'
        if not leak_config.is_file(): leak_config=pathlib.Path(__file__).with_name('gitleaks.toml')
        args=[exe,'git' if tool.endswith('git') else 'dir','--config',leak_config,'--redact=100','--report-format','json','--report-path',path,'--exit-code','10','--no-banner'] if exe and leak_config.is_file() else []
        if args and tool.endswith('git'): args+=['--log-opts=--all']
        if args: args+=[repo]
    elif base=='semgrep':
        rules=ROOT/'Tools'/'semgrep-rules.yml'
        if not rules.is_file(): rules=pathlib.Path(__file__).with_name('semgrep-rules.yml')
        if not rules.is_file(): rules=pathlib.Path(__file__).with_name('semgrep-supplemental.yml')
        args=[exe,'scan','--config',rules,'--metrics=off','--disable-version-check','--json','--output',path,'--jobs','2','--timeout','20'] if exe and rules.is_file() else []
        if args:
            supplemental=pathlib.Path(__file__).with_name('semgrep-supplemental.yml')
            if supplemental.is_file() and supplemental!=rules: args+=['--config',supplemental]
            for d in c.get('semgrep_exclusions',SKIP): args+=['--exclude',d]
            args+=[repo]
    elif base=='trivy':
        args=[exe,'fs','--scanners','vuln,misconfig,secret,license','--format','json','--output',path,'--cache-dir',trivy_cache(),'--timeout','5m','--skip-version-check'] if exe else []
        if args:
            for d in c.get('trivy_exclusions',[x for x in SKIP if x not in ('node_modules','vendor','build','dist')]): args+=['--skip-dirs',d]
            args+=[repo]
    else: return {'tool':tool,'status':'NOT_VERIFIED','reason':'Unsupported scan','findings':[]}
    detected=version(base,exe) if base!='frisq' else None
    result={'tool':tool,'status':'EXECUTION_FAILED','execution_state':'FAILED','findings':[],'timestamp_utc':now(),'version':detected}
    if not args: result['reason']='Missing scanner or rules'; return result
    if base!='frisq' and not version_supported(base,detected,c): result.update(status='UNVERIFIED',execution_state='NOT_RUN',reason='Unsupported or unverified scanner version'); return result
    rc,error=execute(args,tmp,timeout); result['exit_code']=rc
    expected=rc in ([0,10] if base=='gitleaks' else [0])
    if not path.is_file(): result['reason']=error or 'Scanner failed or report absent'; return result
    try:
        data=read(path); result['findings']=apply_finding_policies(normalize(tool,data,repo),c)
        result['execution_state']='COMPLETED'
        if base=='frisq': result['version']=safe_id(data.get('version')); result['files_inspected']=data.get('files_inspected'); result['files_skipped']=data.get('files_skipped')
        if base=='semgrep':
            result['scanner_errors']=len(data.get('errors') or []); result['suppressions']=sum(bool(x.get('suppressed')) for x in result['findings']); result['skipped_paths']=len(data.get('paths',{}).get('skipped') or [])
            result['execution_state']='PARTIAL' if result['scanner_errors'] or not isinstance(data.get('errors'),list) or not isinstance(data.get('paths',{}).get('scanned'),list) or not data.get('paths',{}).get('scanned') else 'COMPLETED'
            rule_files=[rules]+([supplemental] if supplemental.is_file() and supplemental!=rules else [])
            scanned={location(x,repo) for x in data.get('paths',{}).get('scanned') or [] if isinstance(x,str)}
            missing=sorted(set(c.get('required_semgrep_paths',[]))-scanned)
            if missing: result['execution_state']='PARTIAL'
            result['coverage']={'missing_required_paths':[location(x,repo) for x in missing],'exclusions':[location(x,repo) for x in c.get('semgrep_exclusions',SKIP)],'scanned_paths':len(data.get('paths',{}).get('scanned') or []),'skipped_paths':result['skipped_paths'],'rulesets':[{'source':location(f,repo),'sha256':hashlib.sha256(f.read_bytes()).hexdigest()} for f in rule_files],'rule_count':sum(sum(1 for line in f.read_text(encoding='utf-8').splitlines() if re.match(r'\s*- id:',line)) for f in rule_files)}
        elif base=='trivy':
            targets={location(x.get('Target'),repo) for x in data.get('Results') or [] if isinstance(x,dict) and x.get('Target')}
            missing=sorted(set(c.get('required_trivy_targets',[]))-targets)
            result['coverage']={'targets_reported':len(data.get('Results') or []),'missing_required_targets':[location(x,repo) for x in missing],'exclusions':[location(x,repo) for x in c.get('trivy_exclusions',[d for d in SKIP if d not in ('node_modules','vendor','build','dist')])],'database':trivy_database(exe,repo,c),'schema_version':data['SchemaVersion']}
            limits=[]
            if missing: limits.append('Required targets missing from scanner report')
            if not data.get('Results'): limits.append('Scanner reported zero analysable targets; dependency/misconfiguration coverage not established')
            db=result['coverage']['database']
            if db['status']!='FRESH': limits.append('Database freshness '+db['status'].lower()+(' (no approved maximum age configured)' if db.get('policy_max_age_hours') is None else ''))
            result['coverage']['limitations']=limits
            if limits: result['execution_state']='PARTIAL'
        elif base=='gitleaks': result['coverage']={'detections_reported':len(data),'mode':'history' if tool.endswith('git') else 'working-directory','config_sha256':hashlib.sha256(leak_config.read_bytes()).hexdigest(),'git_refs':'locally available refs only' if tool.endswith('git') else None,'repository_ignore_file_present':(pathlib.Path(repo)/'.gitleaksignore').is_file(),'scope_config':'Configured Gitleaks allowlist; Git history only when available','generated_cache_exclusions':['__pycache__','.pytest_cache','.mypy_cache','.ruff_cache'] if leak_config==pathlib.Path(__file__).with_name('gitleaks.toml') else None}
        elif base=='frisq': result['coverage']={'files_inspected':data.get('files_inspected',0),'files_skipped':data.get('files_skipped',0)}
        if error or not expected: result['execution_state']='PARTIAL'
        result['contract_pinned']=base=='frisq' or detected in (c.get('supported_versions',{}).get(base) or [])
        if base=='gitleaks' and ((rc==10 and not result['findings']) or (rc==0 and result['findings'])): result['execution_state']='PARTIAL'
        result['status']='PARTIAL' if result['execution_state']=='PARTIAL' else 'FINDINGS' if result['findings'] else 'PASSED'
        result['reason']=error or ('Unexpected scanner exit code; valid report evidence preserved as partial' if not expected else 'Scanner completed with analysis errors; coverage is limited' if result['execution_state']=='PARTIAL' else 'Findings require triage' if result['findings'] else 'Scanner completed with no findings in its configured scope')
        if base=='trivy' and result['coverage'].get('limitations'):
            result['reason']+='; '+'; '.join(result['coverage']['limitations'])
        result['execution_completed']=result['execution_state']=='COMPLETED'
    except (ValueError,TypeError,KeyError,AttributeError,OSError):
        result['reason']='Invalid or oversized scanner report or unavailable coverage metadata'; result['execution_state']='PARTIAL' if result['findings'] else 'FAILED'; result['status']='PARTIAL' if result['findings'] else 'EXECUTION_FAILED'; result['execution_completed']=False
    finally: path.unlink(missing_ok=True)
    return result

def owner_evidence(c,commit):
    records={}; seen=set(); current=_time(now())
    rows=c.get('manual_evidence',[])
    if not isinstance(rows,list): return records
    for row in rows:
        if not isinstance(row,dict): continue
        key=row.get('id')
        if not isinstance(key,str) or not re.fullmatch(r'manual:[A-Za-z0-9_.:-]{1,90}',key): continue
        if key in seen:
            records[key]={'status':'UNVERIFIED','type':'OWNER_ATTESTED','reason':'Duplicate evidence identifier'}; continue
        seen.add(key)
        checked=_time(row.get('reviewed_at')); expiry=_time(row.get('expires_at'))
        valid=(row.get('status') in ('SATISFIED','VIOLATED') and bool(row.get('authorized_by')) and bool(row.get('evidence_reference')) and checked is not None and expiry is not None and checked<=current<expiry and (not row.get('commit') or commit!='UNVERIFIED' and row['commit']==commit))
        records[key]={'status':row['status'] if valid else 'UNVERIFIED','type':'OWNER_ATTESTED','reference':safe_id(row.get('evidence_reference')) if row.get('evidence_reference') else None,'reviewed_at':checked.isoformat() if checked else None,'expires_at':expiry.isoformat() if expiry else None,'reason':'Owner supplied evidence assessment; not independently verified by scanner' if valid else 'Missing, expired, or mismatched owner evidence'}
    return records

def gate(repo,c,results,tmp):
    rc,commit=capture(['git','-C',repo,'rev-parse','HEAD'],tmp)
    rc2,dirty=capture(['git','-C',repo,'status','--porcelain'],tmp)
    commit=commit if rc==0 and re.fullmatch(r'[a-f0-9]{40,64}',commit) else 'UNVERIFIED'
    evidence_map={}
    for result in results:
        name=result.get('tool')
        if name:
            evidence_map['scan:'+name]='SATISFIED' if result.get('execution_state')=='COMPLETED' and result.get('contract_pinned') is True else 'UNVERIFIED'
        for check in result.get('checks',[]): evidence_map[check.get('id')]=check.get('outcome','UNVERIFIED')
    deployment_match=bool(c.get('deployment_commit') and commit!='UNVERIFIED' and c['deployment_commit']==commit and rc2==0 and not dirty)
    # A configured commit is a declaration, not independently observed deployment identity.
    evidence_map['deployment:declared_commit_match']='SATISFIED' if deployment_match else 'UNVERIFIED'
    # Never infer independently verified deployment from an owner-declared hash.
    evidence_map['deployment:verified_link']='UNVERIFIED'
    manual=owner_evidence(c,commit); evidence_map.update({k:v['status'] for k,v in manual.items()})
    policy=c.get('policy',{}); findings=[x for r in results for x in r.get('findings',[])]
    try:
        if not isinstance(policy,dict) or (policy.get('requirements') and not isinstance(policy.get('authorized_by'),str)) or (policy.get('requirements') and not policy.get('authorized_by','').strip()): raise ValueError('Release policy approval is not configured')
        central=evaluate_policy(policy,evidence_map,findings)
    except (ValueError,TypeError,AttributeError,KeyError):
        central=evaluate_policy({},evidence_map,findings); central['reason']='Release policy is invalid or not explicitly approved; scan evidence retained'
    central['deployment_linkage']='DECLARED_MATCH' if deployment_match else 'UNVERIFIED'
    central['evidence_outcomes']=evidence_map; central['manual_evidence']=manual
    controls=[]
    for control in control_coverage(central.get('requirements',[])):
        controls.append({'control_id':control['control'],'status':{'VERIFIED':'PASS','VIOLATED':'FAIL','NOT_APPLICABLE':'NOT_APPLICABLE'}.get(control['status'],'NOT_VERIFIED')})
    # Never automatically convert scanner findings or limited endpoint tests to full-control PASS.
    evidence={'commit':commit,'environment':c['environment'],'controls':controls}
    if c.get('profile'): evidence['profile']=c['profile']
    ep=tmp/'gate-input.json'; op=tmp/'gate-output.json'; write(ep,evidence)
    if engine().is_file():
        rc,_=execute([sys.executable,engine(),'gate',ep,'--output',op],tmp,30)
        if rc in (0,2) and op.exists():
            d=read(op); return dict(central,original_gate=d.get('decision'),original_mandatory_unverified=d.get('mandatory_unverified',CONTROLS),commit=commit,working_tree_clean=rc2==0 and not dirty,validation_errors=len(d.get('validation_errors',[])))
    return dict(central,original_gate='UNAVAILABLE',commit=commit,working_tree_clean=rc2==0 and not dirty,reason=central.get('reason','Original gate unavailable or invalid'))

def dynamic(c,tmp):
    if not c.get('origin') or not c.get('checks'): return {'tool':'playwright','status':'UNVERIFIED','execution_state':'NOT_RUN','reason':'No configured endpoint fixtures','checks':[],'findings':[]}
    if c['environment'] not in ('local','staging'): return {'tool':'playwright','status':'UNVERIFIED','execution_state':'NOT_RUN','reason':'Runtime checks restricted to local/staging','checks':[],'findings':[]}
    exe=browser_python()
    if not exe: return {'tool':'playwright','status':'EXECUTION_FAILED','execution_state':'FAILED','reason':'Existing Playwright unavailable','checks':[],'findings':[]}
    inp=tmp/'browser-config.json'; out=tmp/'browser-result.json'; write(inp,{'origin':c['origin'],'checks':c['checks']})
    # Worker obtains only explicitly named fixture credentials from parent environment.
    e=env()
    for chk in c['checks']:
        for field in ('token_env','marker_env'):
            name=chk.get(field,'')
            if isinstance(name,str) and re.fullmatch(r'FRISQ_TEST_[A-Z0-9_]+',name) and name in os.environ: e[name]=os.environ[name]
    try:
        p=subprocess.run([exe,str(pathlib.Path(__file__).with_name('browser_checks.py')),str(inp),str(out)],cwd=tmp,env=e,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=180)
        if p.returncode==0 and out.exists():
            result=finalize_assertions(read(out),c['checks']); result['version']=version('playwright',exe); result['contract_pinned']=bool(result['version'] and result['version'] in c.get('supported_versions',{}).get('playwright',[])); return result
    except (OSError,subprocess.TimeoutExpired,ValueError): pass
    return {'tool':'playwright','status':'EXECUTION_FAILED','execution_state':'FAILED','reason':'Worker failed','checks':[],'findings':[]}

def java_executable():
    name='java.exe' if os.name=='nt' else 'java'; home=os.environ.get('JAVA_HOME')
    candidate=pathlib.Path(home)/'bin'/name if home else None
    if candidate and candidate.is_file(): return str(candidate)
    found=shutil.which('java')
    if found: return found
    if os.name=='nt':
        roots=[pathlib.Path(os.environ.get('ProgramFiles',r'C:\Program Files'))/'Eclipse Adoptium',pathlib.Path(os.environ.get('ProgramFiles',r'C:\Program Files'))/'Java']
        choices=sorted((p for root in roots if root.is_dir() for p in root.glob('**/bin/java.exe')),reverse=True)
        if choices: return str(choices[0])
    return None

def java_version():
    exe=java_executable()
    if not exe: return None
    rc,output=capture([exe,'--version'],ROOT if ROOT.is_dir() else pathlib.Path.cwd())
    match=re.search(r'\b(\d+)(?:\.\d+)+',output)
    return int(match.group(1)) if rc==0 and match else None

def zap(c,tmp):
    # Passive analysis with scoped traditional spider; no active scan or authentication by default.
    exe=zap_launcher(); target=c.get('origin')
    missing=[]
    if not exe: missing.append('ZAP launcher not located')
    if not target: missing.append('Runtime origin missing')
    if c['environment'] not in ('local','staging'): missing.append('Target environment must be local/staging')
    if c.get('allow_zap_spider') is not True: missing.append('Explicit bounded spider authorization missing')
    if missing:
        return {'tool':'zap','status':'UNVERIFIED','execution_state':'NOT_RUN','reason':'; '.join(missing),'findings':[]}
    jv=java_version()
    if jv is None or jv<17:
        return {'tool':'zap','status':'EXECUTION_FAILED','execution_state':'FAILED','reason':'Java 17+ runtime not verified','findings':[],'java_major':jv}
    detected=version('zap',exe)
    if not version_supported('zap',detected,c): return {'tool':'zap','status':'UNVERIFIED','execution_state':'NOT_RUN','reason':'ZAP version unavailable or outside configured contract','findings':[],'version':detected,'java_major':jv}
    profile=c.get('zap_profile','passive')
    if profile not in ('passive','active'): raise ValueError('Invalid ZAP profile')
    active=profile=='active'
    if active and (c.get('allow_zap_active') is not True or c.get('runtime_isolated') is not True or c.get('egress_restricted') is not True or detected not in (c.get('supported_versions',{}).get('zap') or [])):
        return {'tool':'zap','status':'UNVERIFIED','execution_state':'NOT_RUN','reason':'Active profile requires explicit authorization, isolated test target, restricted outbound network and an approved compatible version','findings':[],'version':detected}
    # JSON is valid YAML; scope regex restricts discovery to the approved origin.
    plan={'env':{'contexts':[{'name':'frisq','urls':[target],'includePaths':[re.escape(target)+r'(?:/.*)?']}],'parameters':{'failOnError':True,'failOnWarning':True}},'jobs':[{'type':'passiveScan-config','parameters':{'scanOnlyInScope':True}},{'type':'spider','parameters':{'context':'frisq','url':target,'maxDuration':2,'maxDepth':3,'maxChildren':20}},{'type':'passiveScan-wait','parameters':{'maxDuration':2}},{'type':'report','parameters':{'template':'traditional-json','reportDir':str(tmp),'reportFile':'zap-report.json'}}]}
    if active:
        # Bounded opt-in profile from the documented Automation Framework job.
        plan['jobs'].insert(-2,{'type':'activeScan','parameters':{'context':'frisq','url':target,'maxRuleDurationInMins':1,'maxScanDurationInMins':3,'threadPerHost':1}})
    f=tmp/'zap-plan.yaml'; write(f,plan); report=tmp/'zap-report.json'
    rc,err=execute(zap_args(exe,'-cmd','-dir',tmp/'zap-home','-autorun',f),tmp,600 if active else 420)
    if not report.exists(): return {'tool':'zap','status':'EXECUTION_FAILED','execution_state':'FAILED','reason':err or 'ZAP execution/report failed','findings':[]}
    try:
        data=read(report); findings=normalize('zap',data,c['repo'])
    except (ValueError,TypeError,AttributeError): return {'tool':'zap','status':'EXECUTION_FAILED','execution_state':'FAILED','reason':'Invalid report','findings':[]}
    partial=rc!=0 or err is not None or active or not data.get('site')
    return {'tool':'zap','status':'PARTIAL' if partial else 'FINDINGS' if findings else 'PASSED','execution_state':'PARTIAL' if partial else 'COMPLETED','execution_completed':not partial,'findings':findings,'version':detected,'java_major':jv,'exit_code':rc,'coverage':{'mode':'active plus passive bounded profile' if active else 'passive bounded spider','active_scan_requested':active,'active_scan_completion':'UNVERIFIED' if active else 'NOT_RUN','authenticated_discovery':False},'contract_pinned':bool(detected and detected in c.get('supported_versions',{}).get('zap',[])),'reason':'Active profile evidence incomplete; valid alerts preserved' if active else 'ZAP warning, error or no discovered site; valid alerts preserved' if partial else 'Passive scoped scan completed; active security testing is not implied'}

def validate_disk_limits(limits):
    allowed={'frisq','gitleaks','gitleaks-git','gitleaks-dir','semgrep','trivy','zap','playwright','playwright-journeys'}
    if not isinstance(limits,dict) or any(k not in allowed or type(v) is not int or v<0 for k,v in limits.items()):
        raise ValueError('Minimum free MiB must be non-negative integers keyed by scanner')
    return limits

def disk_check(tool,workdir,c):
    # No universal minimum: output sizes and cache requirements vary by target.
    # Optional explicit operator limits apply to the actual report/cache volumes.
    limits=validate_disk_limits(c.get('min_free_mib',{}))
    minimum=limits.get(tool,limits.get('gitleaks',0) if tool.startswith('gitleaks-') else 0)
    paths=[('audit workspace',pathlib.Path(workdir))]
    if tool=='trivy': paths.append(('Trivy cache',trivy_cache()))
    for label,path in paths:
        while not path.exists() and path!=path.parent: path=path.parent
        try: free=shutil.disk_usage(path).free
        except OSError: continue  # Let the scanner attempt the operation; do not invent a shortage.
        if free==0 or (minimum and free<minimum*1024**2):
            return f'Insufficient free space on {label}: {free//1024**2} MiB available; '+(f'configured minimum {minimum} MiB' if minimum else 'volume reports no free bytes')
    return None

def adapter_error(tool,error):
    full=isinstance(error,OSError) and (error.errno==errno.ENOSPC or getattr(error,'winerror',None) in (39,112))
    return {'tool':tool,'status':'EXECUTION_FAILED','execution_state':'FAILED','reason':'Disk full during scanner execution' if full else 'Scanner adapter or configuration error','findings':[],'checks':[]}

def audit(name,selected):
    c=config(name); repo=c['repo']; reports=ROOT/'Reports'/name; reports.mkdir(parents=True,exist_ok=True)
    results=[]
    with tempfile.TemporaryDirectory(prefix='frisq-',dir=reports) as td:
        tmp=pathlib.Path(td)
        for tool in ('frisq','gitleaks-git','gitleaks-dir','semgrep','trivy','zap','playwright'):
            if selected and tool.split('-')[0]!=selected: continue
            shortage=disk_check(tool,tmp,c)
            if shortage: results.append({'tool':tool,'status':'UNVERIFIED','execution_state':'NOT_RUN','reason':shortage,'findings':[]}); continue
            try:
                r=zap(c,tmp) if tool=='zap' else dynamic(c,tmp) if tool=='playwright' else run_scan(tool,repo,tmp,c)
            except (ValueError,TypeError,KeyError,AttributeError,OSError) as error:
                r=adapter_error(tool,error)
            results.append(r); print(tool,r['status'],len(r.get('findings',[])),flush=True)
        decision=gate(repo,c,results,tmp)
    report=build_report(name,c,results,decision)
    stamp=dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'); write(reports/(stamp+'.json'),report)
    s=report['summary']; lines=[f'# FRISQ audit — {name}',f'Decision: {decision["decision"]}',f'Reason: {decision.get("reason","Not established")}',f'Time: {report["timestamp_utc"]}',f'Confirmed vulnerabilities: {s["confirmed_vulnerabilities"]}; potential findings: {s["potential_findings"]}; passed scanner executions: {s["passed_scanners"]}; passed configured checks: {s["passed_checks"]}; failed scanner executions: {s["failed_scanners"]}; unverified checks: {s["unverified_checks"]}','','## Scanner executions']
    for r in results:
        lines.append(f'- {r["tool"]}: {r["status"]}; {len(r.get("findings",[]))} findings. {r.get("reason", "")}')
        if r.get('version'): lines.append(f'  - Version: {r["version"]}')
        if r.get('coverage'): lines.append(f'  - Coverage: {json.dumps(r["coverage"],ensure_ascii=True)}')
        for check in r.get('checks',[]): lines.append(f'  - check {check.get("id")}: {check.get("status")} — {check.get("reason","")}')
    lines+=['','## Consolidated findings']
    for f in report['findings']: lines.append(f'- {f["classification"]} / {f["severity"]}: {f["rule"]} — {f["location"]}:{f.get("line") or "?"}; evidence: {", ".join(f.get("evidence_tools",[]))}; identity: {f.get("identity","not established")}; occurrences: {len(f.get("occurrences",[]))}.')
    lines+=['','## Policy requirement outcomes']+[f"- {x['id']}: {x['status']}" for x in decision.get('requirements',[])]
    lines+=['','## Policy decision evidence',f"- Blocking requirements: {', '.join(decision.get('blocking_requirements',[])) or 'none'}",f"- Missing requirements: {', '.join(decision.get('unverified_requirements',[])) or 'none'}",f"- Unlinked confirmed findings: {len(decision.get('unlinked_confirmed_findings',[]))}",'','## Owner-attested evidence']+[f"- {key}: {value['status']} (owner-attested, not independently verified)" for key,value in decision.get('manual_evidence',{}).items()]
    lines+=['','## Control coverage']+[f'- {x["control"]}: {x["status"]}' for x in report['coverage']]+['','## Limitations']+['- '+x for x in report['limitations']]
    (reports/(stamp+'.md')).write_text('\n'.join(lines)+'\n',encoding='utf-8'); print('Report:',reports/(stamp+'.md')); return decision_exit_code(decision['decision'])

def readiness(c, selected=None):
    """Pre-audit diagnostics only. Never interprets an installed tool as scan coverage."""
    repo=pathlib.Path(c['repo'])
    configured=c.get('origin')
    tools=('frisq','gitleaks-git','gitleaks-dir','semgrep','trivy','zap','playwright','playwright-journeys')
    rows=[]
    for tool in tools:
        if selected and tool.split('-')[0]!=selected: continue
        base=tool.split('-')[0]
        reasons=[];state='READY'
        exe=(str(engine()) if engine().is_file() else None) if base=='frisq' else browser_python() if base=='playwright' else zap_launcher() if base=='zap' else resolve(base)
        v=('bundled' if exe else None) if base=='frisq' else version(base,exe) if exe else None
        if not exe:
            state='UNAVAILABLE';reasons.append('Scanner executable or Python module not installed')
        elif not v:
            state='UNVERIFIED';reasons.append('Installed scanner version could not be verified')
        elif base!='frisq' and not version_supported(base,v,c):
            state='INCOMPATIBLE';reasons.append('Scanner version does not meet configured compatibility policy')
        if tool=='gitleaks-git' and not (repo/'.git').is_dir():
            state='NOT_APPLICABLE';reasons.append('Target has no local Git history')
        if base=='zap':
            if not configured:
                state='UNCONFIGURED';reasons.append('HTTP/HTTPS target origin not configured')
            if c['environment'] not in ('local','staging'):
                state='INCOMPATIBLE';reasons.append('ZAP runs only against approved local or staging targets')
            if c.get('allow_zap_spider') is not True:
                state='UNCONFIGURED';reasons.append('Bounded spider authorization not configured')
            if java_version() is None or java_version()<17:
                state='UNAVAILABLE';reasons.append('Java 17 or newer not available')
            if c.get('zap_profile')=='active' and not all(c.get(k) is True for k in ('allow_zap_active','runtime_isolated','egress_restricted')):
                state='UNCONFIGURED';reasons.append('Active ZAP requires explicit isolation and authorization')
        if base=='playwright':
            if not configured or c['environment'] not in ('local','staging'):
                state='UNCONFIGURED';reasons.append('Approved local or staging origin required')
            if tool=='playwright' and not c.get('checks'):
                state='UNCONFIGURED';reasons.append('No explicit security endpoint fixtures configured')
            if tool=='playwright-journeys' and not c.get('journeys'):
                state='UNCONFIGURED';reasons.append('No explicit user journeys configured')
        if base=='trivy' and exe:
            meta=trivy_database(exe,repo,c)
            if meta['status']!='FRESH':
                state='UNVERIFIED';reasons.append('Vulnerability database freshness not established: '+meta['status'])
        try:
            shortage=disk_check(tool,ROOT if ROOT.is_dir() else pathlib.Path.cwd(),c)
            if shortage: state='UNAVAILABLE';reasons.append(shortage)
        except (OSError,ValueError):
            state='UNVERIFIED';reasons.append('Resource readiness could not be checked')
        rows.append({'tool':tool,'readiness':state,'version':v,'reasons':reasons or ['Basic prerequisites detected; successful execution and target coverage not yet proven']})
    return {'project_environment':c['environment'],'results':rows,'disclaimer':'Readiness is not scanner execution, vulnerability verification or a release decision'}

def main():
    p=argparse.ArgumentParser(description='FRISQ central security audit'); s=p.add_subparsers(dest='cmd',required=True)
    a=s.add_parser('audit'); a.add_argument('project'); a.add_argument('--tool',choices=TOOLS)
    pre=s.add_parser('readiness'); pre.add_argument('project'); pre.add_argument('--tool',choices=TOOLS)
    s.add_parser('audit-all'); s.add_parser('verify'); r=s.add_parser('report'); r.add_argument('project')
    a=p.parse_args()
    try:
        if a.cmd=='audit': return audit(a.project,a.tool)
        if a.cmd=='readiness':
            print(json.dumps(readiness(config(a.project),a.tool),indent=2)); return 0
        if a.cmd=='audit-all':
            codes=[]
            for f in sorted((ROOT/'Projects').glob('*.json')):
                try: codes.append(audit(f.stem,None))
                except (ValueError,OSError,KeyError): print(f.stem,'NOT_VERIFIED: configuration or execution error'); codes.append(2)
            return max(codes,default=2)
        if a.cmd=='report':
            if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}',a.project): raise ValueError('Invalid project')
            files=sorted((ROOT/'Reports'/a.project).glob('*.md'))
            if not files: raise ValueError('No report')
            print(files[-1].read_text(encoding='utf-8')); return 0
        for t in TOOLS:
            exe=browser_python() if t=='playwright' else zap_launcher() if t=='zap' else str(engine()) if t=='frisq' and engine().exists() else resolve(t)
            v=version(t,exe) if t!='frisq' else ('present; run original self-tests' if exe else None)
            print(t, v or 'NOT_VERIFIED')
        print('java',java_version() or 'NOT_VERIFIED')
        return 0
    except (ValueError,OSError,KeyError,TypeError) as e:
        print('FRISQ stopped: configuration, scope or execution error.',file=sys.stderr); return 2
if __name__=='__main__': sys.exit(main())
