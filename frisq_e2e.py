import argparse, json, os, re, socket, subprocess, sys, threading, time, urllib.request
from pathlib import Path
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from playwright.sync_api import sync_playwright, expect

p=argparse.ArgumentParser(); p.add_argument('--website', help='Public website you own or have permission to scan'); p.add_argument('--timeout',type=int,default=900); args=p.parse_args()
root=Path.cwd(); assert (root/'start_local.py').is_file(), 'Run from FRISQ_Final'
out=root/'e2e-evidence'/time.strftime('%Y%m%d-%H%M%S'); out.mkdir(parents=True)
fixture=out/'fixture'; fixture.mkdir(); (fixture/'app.py').write_text('def greeting():\n    return "FRISQ synthetic test"\n'); (fixture/'README.md').write_text('Disposable synthetic test application. No credentials.')
state=out/'workspace'; legacy=out/'empty-legacy'; legacy.mkdir()
results=[]; responses=[]; errors=[]; controls={}; page=None; context=None; server=None; job_id=None
class Fixture(BaseHTTPRequestHandler):
    def do_GET(self):
        body=b'<html lang="en"><title>FRISQ fixture</title><h1>Test application</h1><a href="/about">About</a><button type="button">Read only</button></html>'
        self.send_response(200); self.send_header('Content-Type','text/html'); self.end_headers(); self.wfile.write(body)
    def log_message(self,*a): pass
fixture_server=ThreadingHTTPServer(('127.0.0.1',0),Fixture); threading.Thread(target=fixture_server.serve_forever,daemon=True).start(); origin=f'http://127.0.0.1:{fixture_server.server_port}'
with socket.socket() as s: s.bind(('127.0.0.1',0)); port=s.getsockname()[1]
base=f'http://127.0.0.1:{port}'
def record(name,status,detail=''):
    results.append(dict(test=name,status=status,detail=str(detail))); print(f'{status}: {name} {detail}',flush=True)
def step(name,fn):
    print(f'\nTEST: {name}',flush=True)
    try: fn(); record(name,'PASS')
    except Exception as e:
        record(name,'FAIL',str(e)[:1500]);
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
    for i in range(6): questions.nth(i).fill(['Synthetic application','Test user','Read-only pages','Open home and about','No external traffic','Verify actual evidence'][i])
    panel('Website scan options'); panel('Included checks'); click('button','Clear',True); click('button','All applicable',True); panel('Advanced configuration — safety'); expect(page.get_by_role('checkbox',name=re.compile('Allow configured interactive'))).to_be_disabled(); panel('Advanced configuration (JSON)'); auth().check(); snap('audit-setup')
def save_restore():
    api_response('/api/local/projects',lambda:click('button','Save project',True)); tab('Projects'); expect(page.get_by_text('Synthetic FRISQ E2E',exact=True)).to_be_visible(); click('button','Edit configuration'); expect(page.get_by_label('Absolute project folder')).to_have_value(str(fixture)); expect(auth()).not_to_be_checked(); auth().check()
def preview():
    api_response('/api/local/intelligence/preview',lambda:click('button','Preview test plan')); expect(page.get_by_text('Discovery preview — not a verified audit')).to_be_visible(timeout=120000)
def run_audit():
    global job_id
    data=api_response('/api/local/jobs',lambda:start().click()); job_id=data['id']; page.wait_for_url(re.compile('/local/'+job_id)); snap('live-audit')
def wait_report():
    assert job_id, 'No audit was started'; deadline=time.monotonic()+args.timeout
    while time.monotonic()<deadline:
        # Read through the browser's existing session, without exposing its workspace token.
        with page.expect_response(lambda r:r.url.split('?')[0].endswith('/api/local/jobs/'+job_id) and r.ok,timeout=20000) as response: page.reload()
        data=response.value.json(); job=data['job']; print('Audit state:',job['state'],flush=True)
        if job['state'] not in ('RUNNING','CANCELLING'):
            (out/'audit-report.json').write_text(json.dumps(data,indent=2),encoding='utf-8'); assert data.get('report'),f'No report: {job["state"]}'; assert data['report'].get('results'), 'No scanner evidence'; snap('audit-report');
            for scanner in data['report']['results']:
                execution=scanner.get('execution_state'); record('Scanner '+scanner['tool'],'PASS' if execution=='COMPLETED' else 'BLOCKED' if execution=='NOT_RUN' else 'FAIL' if execution=='FAILED' else 'UNVERIFIED',f'{execution}: {scanner.get("status")}')
            return
        page.wait_for_timeout(5000)
    raise TimeoutError('Audit did not finish within configured timeout')
def report_tabs():
    tabs=page.get_by_role('tab'); names=tabs.all_text_contents(); assert names,'No report tabs'
    for i,name in enumerate(names):
        def visit(i=i,name=name):
            tabs.nth(i).click(); expect(tabs.nth(i)).to_have_attribute('aria-selected','true'); snap('report-tab-'+str(i))
            for summary in page.locator('summary:visible').all():
                if summary.is_visible(): summary.click()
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
        browser=pw.chromium.launch(headless=False,slow_mo=250); context=browser.new_context(accept_downloads=True,viewport={'width':1440,'height':950}); context.tracing.start(screenshots=True,snapshots=True); page=context.new_page(); page.set_default_timeout(12000)
        page.on('pageerror',lambda e:errors.append(str(e))); page.on('response',lambda r:responses.append({'method':r.request.method,'path':r.url.split('?')[0],'status':r.status}) if r.url.startswith(base+'/api/') else None)
        page.goto(base); step('Dashboard',lambda:(expect(page.get_by_role('link',name=re.compile('Website Scan')).first).to_be_visible(),snap('dashboard')))
        step('Website scan options',website_setup)
        if args.website:
            for mode in ('Quick Scan','Deep Scan','AI Visibility Scan'): step('Website '+mode,lambda mode=mode:website_run(mode))
        else: record('Actual public website scans','BLOCKED','No authorised public website supplied')
        step('Open application audit',open_setup); step('Audit configuration and authorisation',setup); step('Real backend save and restore',save_restore); step('Real discovery preview',preview); step('Start real audit',run_audit); step('Wait for actual report',wait_report); step('Inspect report panels',report_tabs)
        for name in ('Projects','History','Settings'):
            step('Navigation: '+name,lambda name=name:(nav(name),page.wait_for_timeout(700),snap(name)))
        step('Local audit history',lambda:(nav('Application Audit'),tab('Security history'),click('button','Refresh',True),snap('local-history')))
        step('Tools availability',lambda:(tab('Tools & help'),click('button','Check tools again'),page.wait_for_timeout(1000),snap('tools')))
        record('Unhandled browser errors','FAIL' if errors else 'PASS',len(errors))
        record('Cancellation, verification rerun, ART generation, native folder picker, external integrations and remaining controls','UNVERIFIED','Not exercised by this runner; inventory is not proof of functionality')
        context.tracing.stop(path=str(out/'trace.zip')); browser.close()
except Exception as e: record('Runner startup or execution','FAIL',str(e))
finally:
    if server and server.poll() is None:
        if os.name=='nt':
            try: server.send_signal(__import__('signal').CTRL_BREAK_EVENT); server.wait(timeout=15)
            except Exception: subprocess.run(['taskkill','/PID',str(server.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        else: server.terminate()
    fixture_server.shutdown(); (out/'report.json').write_text(json.dumps({'tests':results,'api_responses':responses,'browser_errors':errors,'visible_controls':controls},indent=2),encoding='utf-8'); print('\nEvidence:',out,flush=True)
    sys.exit(1 if any(r['status']=='FAIL' for r in results) else 2 if any(r['status']!='PASS' for r in results) else 0)
