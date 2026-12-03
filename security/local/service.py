"""Local-only audit service. Loopback + launcher secret + browser workspace isolation."""
import os, pathlib, re, json, hashlib, hmac, secrets, subprocess, sys, threading, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime, timezone
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import frisq_central as f
from local.worker import TOOLS
from local.journeys import validate as validate_journeys
from local.art import generate
from local.compare import compare
from local.intelligence import clean_answers, analyse

ID=re.compile(r'[a-f0-9]{32}')
NAME=re.compile(r'[a-z0-9][a-z0-9-]{0,63}')
KEY=re.compile(r'[A-Za-z0-9_-]{32,128}')
ADVANCED={'checks','journeys','allow_journey_mutations','visible_browser','runtime_isolated','egress_restricted','allow_zap_spider','zap_profile','allow_zap_active','supported_versions','trivy_max_db_age_hours','deployment_commit','required_semgrep_paths','required_trivy_targets','semgrep_exclusions','trivy_exclusions','finding_policies','manual_evidence','policy','profile','timeout_seconds','min_free_mib','understanding','intelligence_enabled','audit_objective','audit_instructions','public_discovery_enabled','target_mode'}
MAX_BODY=256*1024

class Problem(Exception):
    def __init__(self,status,message):super().__init__(message);self.status=status

def timestamp():return datetime.now(timezone.utc).isoformat()
def label(v):
    if not isinstance(v,str) or not v.strip() or len(v)>100 or any(ord(c)<32 for c in v):raise ValueError('Enter a project label (1–100 characters).')
    return v.strip()
def read_json(path):return f.read(path)
def scope(path,state):
    if not isinstance(path,str) or len(path)>2048 or not pathlib.Path(path).is_absolute():raise ValueError('Enter an absolute local project folder path.')
    try:p=pathlib.Path(path).resolve(strict=True)
    except OSError:raise ValueError('Project folder not found.') from None
    home=pathlib.Path.home().resolve();state=state.resolve()
    if not p.is_dir() or p==pathlib.Path(p.anchor) or p==home or home.is_relative_to(p) or p==state or p.is_relative_to(state) or state.is_relative_to(p):raise ValueError('Choose a specific project folder, not a home, drive or FRISQ data directory.')
    if os.name=='nt' and str(p).startswith('\\\\'):raise ValueError('Network shares are not supported.')
    return str(p)

def checked_config(raw,state,repo=None):
    if not isinstance(raw,dict):raise ValueError('Advanced configuration must be a JSON object.')
    unknown=set(raw)-ADVANCED-{'authorized','repo','origin','environment'}
    if unknown:raise ValueError('Unsupported configuration fields: '+', '.join(sorted(unknown)))
    c={k:v for k,v in raw.items() if k in ADVANCED};c.update(authorized=True,repo=scope(repo,state) if repo else None,environment=raw.get('environment','local'),origin='')
    if c['environment'] not in ('local','staging','production'):raise ValueError('Invalid environment.')
    if raw.get('origin'):
        value=raw['origin']
        if not isinstance(value,str) or len(value)>2048 or any(ch.isspace() for ch in value):raise ValueError('Invalid runtime origin.')
        p=urllib.parse.urlsplit(value)
        if p.username is not None or p.password is not None or '\\' in value:raise ValueError('Invalid runtime origin.')
        port=p.port
        c['origin']=f.origin(value)
        host=p.hostname
        if not host:raise ValueError('Invalid runtime hostname.')
        c['origin']=f'{p.scheme}://'+('['+host+']' if ':' in host else host)+(f':{port}' if port and port!=(443 if p.scheme=='https' else 80) else '')
    if 'target_mode' in c and c['target_mode'] not in ('online','runtime','folder','github'):raise ValueError('Choose a supported application target type.')
    c['understanding']=clean_answers(c.get('understanding'))
    if 'audit_objective' in c and c['audit_objective'] not in ('Full End-to-End Audit','Functional testing','Security audit','Specific functionality','Regression testing'):raise ValueError('Choose a supported audit objective.')
    if 'audit_instructions' in c:c['audit_instructions']=clean_answers([c['audit_instructions']]+['']*5)[0]
    if type(c.get('public_discovery_enabled',False)) is not bool:raise ValueError('Public discovery setting must be true or false.')
    if c.get('public_discovery_enabled'):
        from local.public_discovery import validate_origin
        if c['environment']!='production' or not c.get('intelligence_enabled'):raise ValueError('Public discovery requires production inspection with application intelligence enabled.')
        validate_origin(c['origin'])
    if type(c.get('intelligence_enabled',False)) is not bool:raise ValueError('Intelligence setting must be true or false.')
    c['checks']=f.validate_checks(c.get('checks',[]))
    for k in ('allow_journey_mutations','visible_browser','runtime_isolated','egress_restricted','allow_zap_spider','allow_zap_active'):
        if k in c and type(c[k]) is not bool:raise ValueError(k+' must be true or false.')
    if c.get('allow_journey_mutations') and (not c.get('runtime_isolated') or not c.get('egress_restricted') or c['environment']=='production'):raise ValueError('Interactive writes require an isolated local/staging target and egress controls.')
    c['journeys']=validate_journeys(c.get('journeys',[]),c.get('allow_journey_mutations') is True)
    if c['journeys'] and (not c['origin'] or c['environment']=='production' or not c.get('runtime_isolated') or not c.get('egress_restricted')):raise ValueError('Journeys require a configured isolated local/staging origin and declared egress controls.')
    if c.get('zap_profile','passive') not in ('passive','active'):raise ValueError('Invalid ZAP profile.')
    if c.get('zap_profile')=='active' and not all(c.get(x) is True for x in ('runtime_isolated','egress_restricted','allow_zap_active','allow_zap_spider')):raise ValueError('Active ZAP requires explicit isolated-target and egress approval.')
    if c.get('deployment_commit') and not re.fullmatch(r'[a-f0-9]{40,64}',str(c['deployment_commit'])):raise ValueError('Invalid deployment commit.')
    for k in ('semgrep_exclusions','trivy_exclusions','required_semgrep_paths','required_trivy_targets'):
        if k in c and (not isinstance(c[k],list) or len(c[k])>500 or not all(isinstance(x,str) and x and not x.startswith('-') and len(x)<500 for x in c[k])):raise ValueError('Invalid scanner scope list.')
    for k in ('finding_policies','manual_evidence'):
        if k in c and not isinstance(c[k],list):raise ValueError('Invalid '+k)
    for k in ('supported_versions','policy'):
        if k in c and not isinstance(c[k],dict):raise ValueError('Invalid '+k)
    if 'supported_versions' in c and not all(isinstance(v,list) and all(isinstance(x,str) for x in v) for v in c['supported_versions'].values()):raise ValueError('Invalid scanner version list.')
    if 'timeout_seconds' in c and (type(c['timeout_seconds']) is not int or not 30<=c['timeout_seconds']<=1800):raise ValueError('Scanner timeout must be 30–1800 seconds.')
    if c.get('trivy_max_db_age_hours') is not None and (type(c['trivy_max_db_age_hours']) not in (int,float) or c['trivy_max_db_age_hours']<=0):raise ValueError('Invalid database age limit.')
    f.validate_disk_limits(c.get('min_free_mib',{}))
    return c

class Service:
    def __init__(self,root,legacy=None,ui_port=5173):
        self.root=pathlib.Path(root).resolve();self.root.mkdir(parents=True,exist_ok=True,mode=0o700)
        self.legacy=pathlib.Path(legacy).resolve() if legacy else None
        self.lock=threading.RLock();self.active=None;self.ui_port=ui_port
        (self.root/'Tools').mkdir(exist_ok=True)
    def workspace(self,key):
        if not KEY.fullmatch(key):raise Problem(401,'Invalid browser workspace.')
        p=self.root/'workspaces'/hashlib.sha256(key.encode()).hexdigest();p.mkdir(parents=True,exist_ok=True,mode=0o700);return p
    def job(self,ws,id):
        if not ID.fullmatch(id):raise Problem(404,'Audit not found.')
        p=ws/'jobs'/id
        if not (p/'meta.json').is_file():raise Problem(404,'Audit not found.')
        return p
    def state(self,p):
        meta=read_json(p/'meta.json')
        if (p/'outcome.json').is_file():meta.update(read_json(p/'outcome.json'))
        elif (p/'report.json').is_file():meta['state']=read_json(p/'report.json').get('audit_status','PARTIAL')
        elif self.active and self.active[0]==p and self.active[1].poll() is None:meta['state']='CANCELLING' if (p/'cancel').exists() else 'RUNNING'
        else:meta.update(state='INTERRUPTED',reason='Worker no longer tracked. Incomplete evidence is not a passed audit.')
        return meta
    def jobs(self,ws):
        return sorted([self.state(p) for p in (ws/'jobs').glob('*') if ID.fullmatch(p.name) and (p/'meta.json').is_file()],key=lambda x:x['created'],reverse=True)
    def projects(self,ws):
        out=[]
        for p in (ws/'projects').glob('*.json'):
            if ID.fullmatch(p.stem):
                item=read_json(p);out.append({'id':'saved:'+p.stem,'label':item['label'],'kind':item['kind']})
        if self.legacy:
            for p in (self.legacy/'Projects').glob('*.json'):
                if NAME.fullmatch(p.stem):out.append({'id':'legacy:'+p.stem,'label':p.stem,'kind':'folder'})
        return sorted(out,key=lambda x:x['label'].lower())
    def prepare(self,ws,body):
        if not isinstance(body,dict) or body.get('authorized') is not True:raise ValueError('Confirm permission to inspect this target.')
        kind=body.get('kind');target=body.get('target','')
        if kind=='registered':
            if not isinstance(target,str):raise ValueError('Select a saved project.')
            prefix,_,id=target.partition(':')
            if prefix=='saved' and ID.fullmatch(id):
                p=ws/'projects'/(id+'.json')
                if not p.is_file():raise ValueError('Saved project not found.')
                snap=read_json(p);cfg=snap['config'];kind=snap['kind'];target=snap['target'];name=snap['label'];tools=snap['tools']
                if cfg.get('authorized') is not True:raise ValueError('Project is disabled.')
            elif prefix=='legacy' and NAME.fullmatch(id) and self.legacy:
                p=self.legacy/'Projects'/(id+'.json')
                if not p.is_file():raise ValueError('Existing project not found.')
                cfg=read_json(p)
                if cfg.get('authorized') is not True:raise ValueError('Existing project authorization is disabled.')
                kind='folder';target=cfg.get('repo');name=id;tools=list(TOOLS[:8])
            else:raise ValueError('Select a saved project.')
            c=checked_config(cfg,self.root,target if kind=='folder' else None)
        else:
            if kind not in ('folder','github','runtime'):raise ValueError('Choose a supported target type.')
            if not isinstance(target,str) or not target.strip() or len(target)>2048:raise ValueError('Enter a target.')
            target=target.strip();name=label(body.get('label') or ('Runtime audit' if kind=='runtime' else 'Project audit'))
            cfg=body.get('advanced',{})
            if not isinstance(cfg,dict):raise ValueError('Invalid advanced configuration.')
            cfg=dict(cfg,environment=body.get('environment','local'),origin=target if kind=='runtime' else body.get('origin',''))
            c=checked_config(cfg,self.root,target if kind=='folder' else None)
            if kind=='folder':target=c['repo']
            if kind=='runtime':target=c['origin']
            if kind=='github' and (not re.fullmatch(r'https://github\.com/[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}(?:\.git)?',target) or any(x in ('.','..') for x in target.removeprefix('https://github.com/').split('/'))):raise ValueError('Enter a public GitHub repository HTTPS URL (owner/repository).')
            tools=body.get('tools',list(TOOLS[:8]))
        mode=c.get('target_mode')
        if mode=='online' and (kind!='runtime' or c['environment']=='local' or not c['origin'].startswith('https://')):raise ValueError('Online application URL requires an HTTPS origin and a production or staging environment.')
        if mode=='runtime' and (kind not in ('runtime','folder') or not c['origin']):raise ValueError('Running application origin is required.')
        if mode in ('folder','github') and mode!=kind:raise ValueError('Application target type does not match the submitted project.')
        if not isinstance(tools,list) or (not tools and c.get('intelligence_enabled') is not True) or not all(isinstance(x,str) and x in TOOLS for x in tools):raise ValueError('Select at least one supported scanner.')
        if kind=='runtime' and not c['origin']:raise ValueError('Runtime origin is required.')
        if c.get('origin') and urllib.parse.urlsplit(c['origin']).hostname in ('127.0.0.1','localhost','::1') and urllib.parse.urlsplit(c['origin']).port==self.ui_port:raise ValueError('The local FRISQ control interface is not an audit target.')
        return {'kind':kind,'target':target,'label':name,'config':c,'tools':list(dict.fromkeys(tools))}
    def save(self,ws,body,existing=None):
        snap=self.prepare(ws,body);p=ws/'projects';p.mkdir(exist_ok=True)
        if not existing and len(list(p.glob('*.json')))>=100:raise Problem(409,'Saved project limit reached. Remove an unused project.')
        id=existing or secrets.token_hex(16);f.write(p/(id+'.json'),snap);return {'id':'saved:'+id,'label':snap['label']}
    def start(self,ws,snap,baseline=None):
        with self.lock:
            if self.active and self.active[1].poll() is None:
                if (self.active[0]/'outcome.json').is_file() or (self.active[0]/'report.json').is_file():
                    try:self.active[1].wait(timeout=2)
                    except subprocess.TimeoutExpired:raise Problem(409,'Previous audit is still closing. Try again.') from None
                else:raise Problem(409,'Another local audit is running. Finish or cancel it first.')
            if len(self.jobs(ws))>=100:raise Problem(409,'Local audit history limit reached. Export and remove unused reports.')
            id=secrets.token_hex(16);p=ws/'jobs'/id;p.mkdir(parents=True,mode=0o700)
            meta={'id':id,'label':snap['label'],'kind':snap['kind'],'created':timestamp(),'state':'RUNNING','baseline':baseline,'origin':snap['config'].get('origin','')}
            f.write(p/'request.json',snap);f.write(p/'meta.json',meta)
            env=os.environ.copy();env['FRISQ_HOME']=str(self.root);env.pop('FRISQ_BRIDGE_TOKEN',None);env.pop('FRISQ_BRIDGE_PORT',None)
            # Reuse the already-installed Playwright interpreter for browser discovery.
            cfg=snap['config']; interpreter=sys.executable
            if cfg.get('intelligence_enabled') and cfg.get('runtime_isolated') and cfg.get('egress_restricted') and cfg.get('origin') and cfg.get('environment') in ('local','staging'):
                interpreter=f.browser_python() or interpreter
            try:proc=subprocess.Popen([interpreter,str(pathlib.Path(__file__).with_name('worker.py')),str(p)],cwd=str(self.root),env=env,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            except OSError:f.write(p/'outcome.json',{'state':'FAILED','reason':'Could not start audit worker'});raise Problem(503,'Could not start audit worker.') from None
            self.active=(p,proc);return meta
    def detail(self,p):
        meta=self.state(p);events=[]
        if (p/'events.jsonl').is_file():
            for line in (p/'events.jsonl').read_text(encoding='utf8').splitlines():
                try:events.append(json.loads(line))
                except json.JSONDecodeError:continue
        report=read_json(p/'report.json') if (p/'report.json').is_file() else None
        request=read_json(p/'request.json'); planned=list(request['tools'])
        if request['config'].get('intelligence_enabled'):planned.append('application-intelligence')
        return {'job':meta,'events':events,'report':report,'planned_checks':planned,'checkpoint':read_json(p/'checkpoint.json') if report is None and (p/'checkpoint.json').is_file() else []}
    def tools(self):
        # Availability only: not a version/contract verification.
        return [{'tool':t,'available':bool(f.engine().is_file() if t=='frisq' else f.zap_launcher() if t=='zap' else f.browser_python() if t=='playwright' else f.resolve(t))} for t in f.TOOLS]
    def route(self,ws,method,path,body):
        if path=='/status' and method=='GET':return {'local':True,'version':'1','mode':'local','account_required':False}
        if path=='/tools' and method=='GET':return {'tools':self.tools()}
        if path=='/intelligence/preview' and method=='POST':
            snap=self.prepare(ws,body)
            # Preview performs source-only inspection; browser requests occur only in the authorised worker.
            repo=snap['target'] if snap['kind']=='folder' else None
            return analyse(snap['config'],repo=repo)
        if path=='/browse-folder' and method=='POST':
            # A native dialog is optional, and never invoked unless explicitly requested by the local user.
            try:
                code="import tkinter as tk; from tkinter import filedialog; r=tk.Tk(); r.withdraw(); r.attributes('-topmost',True); p=filedialog.askdirectory(parent=r,mustexist=True); r.destroy(); print(p)"
                proc=subprocess.run([sys.executable,'-c',code],env=f.env(),capture_output=True,text=True,encoding='utf8',errors='replace',timeout=120)
                if proc.returncode:raise ValueError('Folder chooser unavailable. Paste the full folder path instead.')
                return {'path':proc.stdout.strip()}
            except (OSError,subprocess.TimeoutExpired):raise Problem(503,'Folder chooser unavailable or timed out. Paste the full path instead.') from None
        if path=='/projects':
            if method=='GET':return {'projects':self.projects(ws)}
            if method=='POST':return self.save(ws,body)
        m=re.fullmatch(r'/projects/([a-f0-9]{32})',path)
        if m:
            p=ws/'projects'/(m[1]+'.json')
            if not p.is_file():raise Problem(404,'Project not found.')
            if method=='GET':return read_json(p)
            if method=='POST':return self.save(ws,body,m[1])
            if method=='DELETE':p.unlink();return {'deleted':True}
        if path=='/jobs':
            if method=='GET':return {'jobs':self.jobs(ws)}
            if method=='POST':return self.start(ws,self.prepare(ws,body))
        m=re.fullmatch(r'/jobs/([a-f0-9]{32})(?:/(cancel|verify|prompt|compare))?',path)
        if m:
            p=self.job(ws,m[1]);action=m[2]
            if method=='GET' and action is None:return self.detail(p)
            if method=='POST' and action=='cancel':
                if self.state(p)['state'] not in ('RUNNING','CANCELLING'):raise Problem(409,'Audit is no longer running.')
                (p/'cancel').touch();return self.state(p)
            if method=='POST' and action=='verify':
                if body.get('authorized') is not True:raise ValueError('Reconfirm permission to rerun this target.')
                if self.state(p)['state'] in ('RUNNING','CANCELLING'):raise Problem(409,'Finish the baseline audit first.')
                snap=read_json(p/'request.json');snap['config']=checked_config(snap['config'],self.root,snap['target'] if snap['kind']=='folder' else None)
                return self.start(ws,snap,m[1])
            if method=='POST' and action=='prompt':
                if not (p/'report.json').is_file():raise Problem(409,'No completed report available.')
                return {'prompt':generate(read_json(p/'report.json'),body.get('indices',[]),body.get('assistant','codex'),body.get('include_checks') is True)}
            if method=='GET' and action=='compare':
                baseline=self.state(p).get('baseline')
                if not baseline:raise Problem(409,'This audit has no baseline.')
                old=self.job(ws,baseline)
                if not (p/'report.json').is_file() or not (old/'report.json').is_file():raise Problem(409,'Both reports are required.')
                return compare(read_json(old/'report.json'),read_json(p/'report.json'))
            if method=='DELETE' and action is None:
                if self.state(p)['state'] in ('RUNNING','CANCELLING','INTERRUPTED'):raise Problem(409,'Cannot remove an active or interrupted job from the browser.')
                import shutil
                shutil.rmtree(p);return {'deleted':True}
        raise Problem(404,'Local endpoint not found.')

class Server(ThreadingHTTPServer):
    daemon_threads=True
    def __init__(self,service,token):
        self.service=service;self.token=token;super().__init__(('127.0.0.1',0),Handler)
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def send(self,status,data):
        raw=json.dumps(data,ensure_ascii=True).encode();self.send_response(status);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff');self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
    def handle_request(self):
        try:
            if self.client_address[0]!='127.0.0.1' or self.headers.get('Host')!=f'127.0.0.1:{self.server.server_port}' or not hmac.compare_digest(self.headers.get('X-FRISQ-Bridge-Token',''),self.server.token):raise Problem(403,'Local bridge access denied.')
            auth=self.headers.get('Authorization','');ws=self.server.service.workspace(auth.removeprefix('Bearer ') if auth.startswith('Bearer ') else '')
            parsed=urllib.parse.urlsplit(self.path)
            if not parsed.path.startswith('/api/local/') or parsed.query or parsed.fragment:raise Problem(404,'Not found.')
            body={}
            if self.command=='POST':
                if self.headers.get('Transfer-Encoding') or self.headers.get('Content-Type','').split(';')[0]!='application/json':raise Problem(400,'JSON request required.')
                try:n=int(self.headers.get('Content-Length','0'))
                except ValueError:raise Problem(400,'Invalid content length.') from None
                if not 0<=n<=MAX_BODY:raise Problem(413,'Request too large.')
                self.connection.settimeout(10);body=json.loads(self.rfile.read(n) or b'{}')
                if not isinstance(body,dict):raise ValueError('JSON object required.')
            self.send(200,self.server.service.route(ws,self.command,parsed.path.removeprefix('/api/local'),body))
        except Problem as e:self.send(e.status,{'error':{'message':str(e)}})
        except (ValueError,TypeError,KeyError,AttributeError) as e:self.send(400,{'error':{'message':str(e) if isinstance(e,ValueError) and not isinstance(e,json.JSONDecodeError) else 'Invalid request or configuration.'}})
        except (OSError,TimeoutError):self.send(503,{'error':{'message':'Local file or service unavailable.'}})
        except Exception:self.send(500,{'error':{'message':'Local service error.'}})
    do_GET=do_POST=do_DELETE=handle_request
