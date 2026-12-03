import argparse, json, os, re, socket, subprocess, sys, threading, time, urllib.request, shutil
from pathlib import Path
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from playwright.sync_api import sync_playwright, expect

p=argparse.ArgumentParser(); p.add_argument('--website', help='Public website you own or have permission to scan'); p.add_argument('--timeout',type=int,default=1800); args=p.parse_args()
root=Path.cwd(); assert (root/'start_local.py').is_file(), 'Run from FRISQ_Final'
out=root/'e2e-evidence'/time.strftime('%Y%m%d-%H%M%S'); out.mkdir(parents=True)
fixture=out/'fixture'; fixture.mkdir(); (fixture/'app.py').write_text('def greeting():\n    return "FRISQ synthetic test"\n'); (fixture/'README.md').write_text('Disposable synthetic test application. No credentials.')
# Reuse existing scanner cache, never copy the large database into the evidence.
if not os.environ.get('FRISQ_TRIVY_CACHE'):
    candidates=[Path(r'C:\Security\Tools\trivy-cache'), Path(os.environ.get('LOCALAPPDATA',str(Path.home())))/'FRISQ-Workspace'/'Tools'/'trivy-cache']
    candidates+=sorted((root/'e2e-evidence').glob('*/workspace/Tools/trivy-cache'),key=lambda x:x.stat().st_mtime,reverse=True)
    existing=next((x for x in candidates if (x/'db'/'trivy.db').is_file()),None)
    if existing:os.environ['FRISQ_TRIVY_CACHE']=str(existing.resolve());print('Reusing existing Trivy database cache.',flush=True)
# No packages are installed or executed; a synthetic dependency manifest gives Trivy an analysable target.
(fixture/'requirements.txt').write_text('idna==3.10\n',encoding='utf-8')
(fixture/'index.html').write_text('<h1>Test application</h1><a href="/about">About</a>',encoding='utf-8')
git=shutil.which('git')
if git:
    for command in (['init'],['add','--','app.py','README.md','requirements.txt','index.html'],['-c','user.name=FRISQ Test','-c','user.email=fixture@example.invalid','commit','-m','Synthetic test fixture']):
        subprocess.run([git,'-c','core.hooksPath='+os.devnull,'-c','commit.gpgsign=false',*command],cwd=fixture,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
else: print('Git not located; history test will remain blocked.',flush=True)
state=out/'workspace'; legacy=out/'empty-legacy'; legacy.mkdir()
results=[]; responses=[]; errors=[]; controls={}; page=None; context=None; server=None; job_id=None
class Fixture(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path not in ('/','/about','/robots.txt'):
            self.send_error(404);return
        body=(b'<html lang="en"><title>FRISQ fixture</title><h1>Test application</h1><a href="/about">About</a><button type="button">Read only</button></html>' if self.path=='/' else b'<html lang="en"><title>About</title><h1>About fixture</h1><a href="/">Home</a></html>' if self.path=='/about' else b'User-agent: *\nAllow: /\n')
        self.send_response(200); self.send_header('Content-Type','text/html'); self.end_headers(); self.wfile.write(body)
    def log_message(self,*a): pass
fixture_server=ThreadingHTTPServer(('127.0.0.1',0),Fixture); threading.Thread(target=fixture_server.serve_forever,daemon=True).start(); origin=f'http://127.0.0.1:{fixture_server.server_port}'
with socket.socket() as s: s.bind(('127.0.0.1',0)); port=s.getsockname()[1]
base=f'http://127.0.0.1:{port}'
def record(name,status,detail=''):
    results.append(dict(test=name,status=status,detail=str(detail))); print(f'{status}: {name} {detail}',flush=True)
def step(name,fn):
    print(f'\nTEST: {name}',flush=True)
    try:
        result=fn()
        if result is not False: record(name,'PASS')
    except Exception as e:
        record(name,'FAIL',(str(e) or type(e).__name__)[:1500]);
        if page:
            try: page.screenshot(path=str(out/f'failure-{len(results)}.png'),full_page=True)
            except Exception: pass

def inventory(name):
    controls[name]=page.locator('button,a,input,select,textarea,summary,[role=tab]').evaluate_all("els=>els.filter(e=>e.getClientRects().length).map(e=>({tag:e.tagName,role:e.getAttribute('role'),label:e.getAttribute('aria-label')||e.labels?.[0]?.innerText||e.innerText||e.getAttribute('placeholder')||'',disabled:!!e.disabled}))")
def snap(name): inventory(name); page.screenshot(path=str(out/f'{name}.png'),full_page=True)
def click(role,name,exact=False): page.get_by_role(role,name=name,exact=exact).first.click()
def tab(name): click('tab',name,True)
def panel(name): page.locator('summary').filter(has_text=name).first.click()
def nav(name): page.get_by_role('navigation',name='Main').get_by_role('link',name=name,exact=True).click()
def auth(): return page.get_by_role('checkbox',name=re.compile('I own this target'))
def start(): return page.get_by_role('button',name=re.compile('Start audit',re.I))
def open_setup():
    nav('Dashboard'); page.get_by_role('link',name=re.compile('Application Audit')).last.click(); expect(page.get_by_text('Local service connected',exact=False).first).to_be_visible(timeout=20000)
def api_response(path,action,method='POST'):
    with page.expect_response(lambda r: r.url.split('?')[0].endswith(path) and r.request.method==method,timeout=120000) as got: action()
    r=got.value; assert r.ok,f'{path}: HTTP {r.status}'; return r.json()
def setup():
    page.get_by_label('Target type').select_option('folder'); page.get_by_label('Absolute project folder').fill(str(fixture)); page.get_by_label('Project label').fill('Synthetic FRISQ E2E'); page.get_by_label('Running application origin (optional)').fill(origin)
    expect(start()).to_be_disabled(); page.get_by_role('radio',name='Functional testing',exact=True).check(); page.get_by_role('radio',name='Full End-to-End Audit',exact=True).check(); page.get_by_label('Additional instructions (optional)').fill('Inspect only this synthetic fixture.')
    panel('Project understanding'); questions=page.locator('details[open] textarea'); assert questions.count()>=6
    for i in range(6): questions.nth(i).fill(['Synthetic application','Test user','Read-only pages','On / show "Test application"\nOn /about show "About fixture"','No external traffic','Verify actual evidence'][i])
    panel('Website scan options'); panel('Included checks'); click('button','Clear',True); click('button','All applicable',True); panel('Advanced configuration — safety'); expect(page.get_by_role('checkbox',name=re.compile('Allow configured interactive'))).to_be_disabled(); panel('Advanced configuration (JSON)')
    # This runner owns the disposable loopback-only fixture. Browser routes block external requests and writes.
    # OS-level firewall/egress isolation is not independently verified by this test.
    page.get_by_role('checkbox',name='Allow bounded ZAP spider on local/staging').check()
    page.get_by_role('checkbox',name='Target is an isolated disposable test environment').check()
    page.get_by_role('checkbox',name='I configured restricted outbound network access').check()
    advanced={'checks':[{'id':'fixture-home','kind':'http','mode':'browser','path':'/','expected_status':[200]},{'id':'fixture-about','kind':'http','mode':'api','path':'/about','expected_status':[200]},{'id':'fixture-missing','kind':'http','mode':'api','path':'/missing','expected_status':[404]}], 'journeys':[{'id':'read-only-navigation','steps':[{'action':'goto','path':'/'},{'action':'expect_visible','selector':'h1'},{'action':'expect_visible','selector':'a[href="/about"]'},{'action':'goto','path':'/about'},{'action':'expect_visible','selector':'h1'},{'action':'expect_url','path':'/about'}]}], 'trivy_max_db_age_hours':24}
    # 24h is a test fixture policy only, not an imposed real-project policy.
    page.get_by_label('Fixtures, journeys, versions and release policy').fill(json.dumps(advanced)); auth().check(); snap('audit-setup')
def save_restore():
    api_response('/api/local/projects',lambda:click('button','Save project',True)); tab('Projects'); expect(page.get_by_text('Synthetic FRISQ E2E',exact=True)).to_be_visible(); click('button','Edit configuration'); expect(page.get_by_label('Absolute project folder')).to_have_value(str(fixture)); expect(auth()).not_to_be_checked(); auth().check()
def preview():
    api_response('/api/local/intelligence/preview',lambda:click('button','Preview test plan')); expect(page.get_by_text('Discovery preview — not a verified audit')).to_be_visible(timeout=120000)
def run_audit():
    global job_id
    start().click(); page.wait_for_url(re.compile(r'/local/[^/?]+'),timeout=120000); job_id=re.search(r'/local/([^/?]+)',page.url).group(1); assert job_detail(job_id)['job']['id']==job_id; snap('live-audit')
def job_detail(identifier):
    key=page.evaluate("localStorage.getItem('webdoc.workspaceKey.v1')")
    assert key, 'Test workspace key missing'
    req=urllib.request.Request(base+'/api/local/jobs/'+identifier,headers={'Authorization':'Bearer '+key,'x-frisq-local':'1'})
    with urllib.request.urlopen(req,timeout=15) as response:
        return json.load(response)
def wait_job(identifier):
    deadline=time.monotonic()+args.timeout
    while time.monotonic()<deadline:
        data=job_detail(identifier); job=data['job']; latest=(data.get('events') or [{}])[-1]; print('Audit state:',job['state'],latest.get('tool',''),latest.get('message',''),flush=True)
        if job['state'] not in ('RUNNING','CANCELLING'):
            (out/('job-'+identifier+'.json')).write_text(json.dumps(data,indent=2),encoding='utf-8')
            return data
        page.wait_for_timeout(3000)
    raise TimeoutError('Audit still active at timeout; completion unverified')
def wait_report():
    assert job_id, 'No audit was started'
    data=wait_job(job_id); job=data['job']; report=data.get('report')
    assert report, f'No report: {job["state"]}'
    assert job['state'] not in ('FAILED','INTERRUPTED','CANCELLED'), job['state']
    assert report.get('results'), 'No scanner evidence'
    assert report.get('gate',{}).get('decision'), 'No release decision'
    (out/'audit-report.json').write_text(json.dumps(data,indent=2),encoding='utf-8')
    expect(page.get_by_role('heading',name='Audit results',exact=True)).to_be_visible(timeout=30000)
    snap('audit-report')
    for scanner in report['results']:
        execution=scanner.get('execution_state'); status=scanner.get('status')
        record('Scanner '+scanner['tool'],'FAIL' if execution=='FAILED' or status in ('EXECUTION_FAILED','FAILED_ASSERTIONS') else 'BLOCKED' if execution=='NOT_RUN' else 'UNVERIFIED' if execution!='COMPLETED' or status=='UNVERIFIED' else 'PASS',f'{execution}: {status}; execution is not a security verdict')
    # Verify the actual assertions, not merely the presence of a scanner record.
    for tool, ids in {'playwright':['fixture-home','fixture-about','fixture-missing'], 'playwright-journeys':['read-only-navigation'], 'application-intelligence':['owner-4-1','owner-4-2']}.items():
        row=next((r for r in report['results'] if r.get('tool')==tool),{})
        checks={c.get('id'):c for c in row.get('checks',[])}
        for name in ids:
            result=checks.get(name)
            status='BLOCKED' if row.get('execution_state')=='NOT_RUN' else 'PASS' if result and result.get('status')=='PASSED' else 'FAIL' if result and result.get('status')=='FAILED' else 'UNVERIFIED'
            record(f'{tool} assertion {name}',status,(result or row).get('reason','No assertion evidence returned'))
    print('Actual release decision:',report['gate']['decision'],flush=True)
def report_ready():
    return page.get_by_role('heading',name='Audit results',exact=True).is_visible()
def download_button(name,filename):
    with page.expect_download(timeout=20000) as pending: click('button',name,True)
    path=out/filename; pending.value.save_as(str(path)); assert path.stat().st_size>0
    return path
def export_report():
    path=download_button('Export consolidated JSON','exported-report.json'); assert isinstance(json.loads(path.read_text(encoding='utf-8')),dict)
def art_test():
    tab('ART Fix Studio'); click('button','Select all eligible security findings');
    checks=page.get_by_role('checkbox',name='Include missing evidence and failed/incomplete checks'); checks.check()
    editor=page.get_by_test_id('prompt-editor')
    panel=page.get_by_role('tabpanel').filter(has=editor)
    panel.get_by_role('button',name='Generate ART prompt',exact=True).click()
    expect(editor).not_to_have_value('',timeout=30000)
    original=editor.input_value(); assert len(original)>30
    editor.fill(original+'\nSynthetic E2E edit'); assert editor.input_value().endswith('Synthetic E2E edit'); editor.fill(original)
    path=download_button('Download Markdown','art-prompt.md'); assert path.read_text(encoding='utf-8').strip()==original.strip()
    record('ART generate/edit/download','PASS','Generated, edited, restored and verified downloaded content')
    step('ART clipboard',lambda:clipboard_test(original)); snap('art-prompt')
    return False

def clipboard_test(original):
    context.grant_permissions(['clipboard-read','clipboard-write'],origin=base)
    page.bring_to_front();click('button','Copy prompt',True);expect(page.get_by_text('Prompt copied.',exact=True)).to_be_visible()
    expected=original.replace('\r\n','\n')
    for _ in range(10):
        actual=page.evaluate('navigator.clipboard.readText()').replace('\r\n','\n')
        if actual==expected:return
        page.wait_for_timeout(200)
    raise AssertionError(f'Clipboard text differs after line-ending normalization: expected {len(expected)} characters, received {len(actual)}')
def verify_test():
    global job_id
    baseline=job_id; tab('Verification'); page.once('dialog',lambda d:d.accept() if d.type=='confirm' and 'repeat' in d.message.lower() else d.dismiss())
    click('button','Verify corrections',True)
    page.wait_for_url(lambda url: bool(re.search(r'/local/[^/?]+',url)) and '/local/'+baseline not in url,timeout=30000)
    job_id=re.search(r'/local/([^/?]+)',page.url).group(1)
    wait_report(); assert job_detail(job_id)['job']['baseline']==baseline
    tab('Verification'); click('button','Compare with baseline',True); expect(page.get_by_text('Evidence comparison',exact=True)).to_be_visible(timeout=30000); snap('comparison')
def cancellation_test():
    global job_id
    open_setup(); tab('Projects'); click('button','Edit configuration'); auth().check(); run_audit()
    stop=page.get_by_role('button',name='Stop after current check',exact=True)
    if not stop.is_visible():
        record('Cancellation opportunity','UNVERIFIED','Audit completed before stop became available'); return False
    stop.click(); data=wait_job(job_id); assert data['job']['state']=='CANCELLED',data['job']['state']; assert data.get('report') and data['report']['audit_status']=='CANCELLED','Cancelled report missing'; assert data['report']['gate']['decision'] not in ('PASS','PASS_WITH_ACCEPTED_RISK'),'Cancelled audit must not pass release gate'; snap('cancelled')
def report_tabs():
    tabs=page.get_by_role('tab'); names=tabs.all_text_contents(); assert names,'No report tabs'
    for i,name in enumerate(names):
        def visit(i=i,name=name):
            tabs.nth(i).click(); expect(tabs.nth(i)).to_have_attribute('aria-selected','true'); snap('report-tab-'+str(i))
            for summary in page.locator('summary:visible').all():
                if summary.is_visible() and not summary.evaluate('e=>e.parentElement.open'): summary.click()
        step('Report panel: '+name,visit)
def website_setup():
    nav('Dashboard'); click('link',re.compile('Website Scan')); url=page.get_by_label('Website URL'); url.fill('not-a-url'); url.press('Tab');
    for mode in ('Quick Scan','Deep Scan','AI Visibility Scan'):
        radio=page.get_by_role('radio',name=re.compile('^'+mode)); radio.check(force=True); expect(radio).to_be_checked()
    snap('website-setup')
def website_run(mode):
    nav('Dashboard'); click('link',re.compile('Website Scan')); page.get_by_label('Website URL').fill(args.website); page.get_by_role('radio',name=re.compile('^'+mode)).check(force=True); click('button',re.compile('Start scan',re.I)); page.wait_for_url(re.compile('/scan/'),timeout=60000); expect(page.get_by_role('tab').first).to_be_visible(timeout=args.timeout*1000); snap('website-'+mode.replace(' ','-'))
try:
    log=(out/'startup.log').open('w',encoding='utf-8'); server=subprocess.Popen([sys.executable,'start_local.py','--state',str(state),'--legacy-home',str(legacy),'--port',str(port),'--no-open'],cwd=root,stdout=log,stderr=subprocess.STDOUT,creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name=='nt' else 0)
    for _ in range(120):
        if server.poll() is not None: raise RuntimeError('FRISQ exited; see startup.log')
        try:
            with urllib.request.urlopen(base,timeout=2) as r:
                if r.status==200: break
        except Exception: time.sleep(1)
    else: raise TimeoutError('FRISQ startup timed out')
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=False,slow_mo=250,**({'executable_path':os.environ['FRISQ_BROWSER_EXECUTABLE']} if os.environ.get('FRISQ_BROWSER_EXECUTABLE') else {})); context=browser.new_context(accept_downloads=True,viewport={'width':1440,'height':950}); context.tracing.start(screenshots=True,snapshots=True); page=context.new_page(); page.set_default_timeout(12000)
        page.on('pageerror',lambda e:errors.append(str(e))); page.on('response',lambda r:responses.append({'method':r.request.method,'path':r.url.split('?')[0],'status':r.status}) if r.url.startswith(base+'/api/') else None)
        page.goto(base); step('Dashboard',lambda:(expect(page.get_by_role('link',name=re.compile('Website Scan')).first).to_be_visible(),snap('dashboard')))
        step('Website scan options',website_setup)
        if args.website:
            for mode in ('Quick Scan','Deep Scan','AI Visibility Scan'): step('Website '+mode,lambda mode=mode:website_run(mode))
        else: record('Actual public website scans','BLOCKED','No authorised public website supplied')
        step('Open application audit',open_setup); step('Audit configuration and authorisation',setup); step('Real backend save and restore',save_restore); step('Real discovery preview',preview); step('Start real audit',run_audit); step('Wait for actual report',wait_report); 
        if report_ready():
            step('Inspect report panels',report_tabs); step('Export report',export_report); step('ART generate/edit/copy/download',art_test); step('Verification rerun and comparison',verify_test)
        else: record('Report panels, export, ART and verification','BLOCKED','Completed report not visible')
        if job_id and job_detail(job_id)['job']['state'] not in ('RUNNING','CANCELLING'):
            step('Cancellation',cancellation_test)
        else: record('Cancellation','BLOCKED','Previous audit still active or missing')
        for name in ('Projects','History','Settings'):
            step('Navigation: '+name,lambda name=name:(nav(name),page.wait_for_timeout(700),snap(name)))
        step('Local audit history',lambda:(nav('Application Audit'),tab('Security history'),click('button','Refresh',True),snap('local-history')))
        step('Tools availability',lambda:(tab('Tools & help'),click('button','Check tools again'),page.wait_for_timeout(1000),snap('tools')))
        record('Unhandled browser errors','FAIL' if errors else 'PASS',len(errors))
        record('Native folder picker, external integrations and remaining controls','UNVERIFIED','Native OS dialogs, external credentials and OS-level egress require separate authorised testing; inventory is not proof of functionality')
        context.tracing.stop(path=str(out/'trace.zip')); browser.close()
except Exception as e: record('Runner startup or execution','FAIL',str(e))
finally:
    if server and server.poll() is None:
        if os.name=='nt':
            try: server.send_signal(__import__('signal').CTRL_BREAK_EVENT); server.wait(timeout=15)
            except Exception: subprocess.run(['taskkill','/PID',str(server.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        else: server.terminate()
    fixture_server.shutdown(); fixture_server.server_close(); (out/'report.json').write_text(json.dumps({'tests':results,'api_responses':responses,'browser_errors':errors,'visible_controls':controls},indent=2),encoding='utf-8'); print('\nEvidence:',out,flush=True)
    sys.exit(1 if any(r['status']=='FAIL' for r in results) else 2 if any(r['status']!='PASS' for r in results) else 0)
