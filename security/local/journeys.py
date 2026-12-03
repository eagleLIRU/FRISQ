"""Explicit, bounded Playwright user journeys. Functional failures are not security findings."""
import json, os, re, sys, time
from urllib.parse import urlsplit, urljoin

ENV_NAME = re.compile(r'FRISQ_TEST_[A-Z0-9_]+')
ID = re.compile(r'[A-Za-z0-9_.:-]{1,80}')
ACTIONS = {'goto','click','fill','select','check','upload','expect_visible','expect_text','expect_url','expect_download'}
MUTATING = {'click','fill','select','check','upload','expect_download'}

def safe_path(path):
    return isinstance(path,str) and len(path)<=2048 and path.startswith('/') and not path.startswith('//') and '\\' not in path and not any(ord(c)<32 for c in path) and not urlsplit(path).netloc and not urlsplit(path).fragment

def validate(journeys, allow_write=False):
    if not isinstance(journeys,list) or len(journeys)>10: raise ValueError('Provide up to ten browser journeys.')
    out=[]; seen=set()
    for j in journeys:
        if not isinstance(j,dict) or not isinstance(j.get('id'),str) or not ID.fullmatch(j['id']) or j['id'] in seen: raise ValueError('Invalid or duplicate journey ID.')
        steps=j.get('steps'); clean=[]
        if not isinstance(steps,list) or not 1<=len(steps)<=25: raise ValueError('Each journey needs 1–25 steps.')
        if not isinstance(steps[0],dict) or steps[0].get('action')!='goto': raise ValueError('A journey must start with goto.')
        if not any(isinstance(s,dict) and str(s.get('action','')).startswith('expect_') for s in steps): raise ValueError('A journey needs an explicit assertion.')
        for s in steps:
            if not isinstance(s,dict) or s.get('action') not in ACTIONS: raise ValueError('Unsupported journey action.')
            a=s['action']; row={'action':a}
            if a in MUTATING and not allow_write: raise ValueError('Interactive steps require explicit disposable-environment permission.')
            if a in ('goto','expect_url'):
                if not safe_path(s.get('path')): raise ValueError('Use an origin-relative path without fragments.')
                row['path']=s['path']
            else:
                sel=s.get('selector');
                if not isinstance(sel,str) or not sel.strip() or len(sel)>300 or any(ord(c)<32 for c in sel): raise ValueError('A bounded Playwright selector is required.')
                row['selector']=sel
            if a in ('fill','select','expect_text'):
                v=s.get('value_env')
                if not isinstance(v,str) or not ENV_NAME.fullmatch(v): raise ValueError('Use a FRISQ_TEST_* environment variable for fixture values.')
                row['value_env']=v
            clean.append(row)
        seen.add(j['id']);out.append({'id':j['id'],'steps':clean})
    return out

def same_origin(a,b):
    try:
        def key(x):
            p=urlsplit(x);return (p.scheme,p.hostname,p.port or (443 if p.scheme=='https' else 80)) if p.username is None and p.password is None else None
        return key(a) is not None and key(a)==key(b)
    except ValueError:return False

def run(config):
    from playwright.sync_api import sync_playwright
    origin=config['origin'].rstrip('/'); write=config.get('allow_journey_mutations') is True
    if config.get('environment') not in ('local','staging') or not config.get('runtime_isolated') or not config.get('egress_restricted'): raise ValueError('Browser journeys require an authorised isolated local/staging target and egress controls.')
    p=urlsplit(origin)
    if p.scheme not in ('http','https') or not p.hostname or p.username is not None or p.password is not None or p.path or p.query or p.fragment or (p.scheme=='http' and p.hostname not in ('localhost','127.0.0.1','::1')): raise ValueError('Invalid origin.')
    journeys=validate(config.get('journeys',[]),write)
    results=[]; start=time.monotonic()
    with sync_playwright() as pw:
        opts={'headless':not config.get('visible_browser',False)}
        if os.environ.get('FRISQ_BROWSER_EXECUTABLE'):opts['executable_path']=os.environ['FRISQ_BROWSER_EXECUTABLE']
        browser=pw.chromium.launch(**opts)
        try:
            for j in journeys:
                row={'id':j['id'],'status':'UNVERIFIED','steps':[]}; results.append(row)
                if time.monotonic()-start>120:row['reason']='Journey time budget reached';continue
                ctx=browser.new_context(service_workers='block',accept_downloads=False,ignore_https_errors=False)
                denied=[0]; network_fail=[0]
                try:
                    def route_request(route):
                        req=route.request
                        if not same_origin(req.url,origin) or req.method not in ({'GET','HEAD','OPTIONS','POST','PUT','PATCH','DELETE'} if write else {'GET','HEAD','OPTIONS'}):
                            denied[0]+=1;route.abort();return
                        try:
                            res=route.fetch(max_redirects=0,timeout=8000)
                            try:
                                loc=res.headers.get('location')
                                if 300<=res.status<400 and loc and not same_origin(urljoin(req.url,loc),origin):denied[0]+=1;route.abort()
                                else:route.fulfill(response=res)
                            finally:res.dispose()
                        except Exception:
                            network_fail[0]+=1
                            try:route.abort()
                            except Exception:pass
                    ctx.route('**/*',route_request)
                    if not hasattr(ctx,'route_web_socket'):raise RuntimeError('WebSocket network restriction unavailable')
                    ctx.route_web_socket('**/*',lambda ws:ws.close())
                    page=ctx.new_page();page.set_default_timeout(5000);page.set_default_navigation_timeout(8000)
                    for n,s in enumerate(j['steps'],1):
                        a=s['action']; st={'step':n,'action':a,'status':'UNVERIFIED'};row['steps'].append(st)
                        if time.monotonic()-start>120:st['reason']='Time budget reached';break
                        v=os.environ.get(s.get('value_env',''))
                        if 'value_env' in s and v is None:st['reason']='Fixture environment value absent';break
                        try:
                            if a=='goto':
                                r=page.goto(origin+s['path'],wait_until='domcontentloaded');
                                if r is None or r.status>=400 or not same_origin(page.url,origin):raise AssertionError('Navigation failed')
                            elif a=='expect_url':
                                page.wait_for_url(lambda url: url==origin+s['path'],timeout=5000)
                            else:
                                loc=page.locator(s['selector'])
                                if a=='click':loc.click()
                                elif a=='fill':loc.fill(v)
                                elif a=='select':loc.select_option(v)
                                elif a=='check':loc.check()
                                elif a=='upload':loc.set_input_files({'name':'frisq-fixture.txt','mimeType':'text/plain','buffer':b'FRISQ disposable test fixture'})
                                elif a=='expect_visible':loc.wait_for(state='visible')
                                elif a=='expect_text':
                                    from playwright.sync_api import expect
                                    expect(loc).to_contain_text(v,timeout=5000)
                                elif a=='expect_download':
                                    with page.expect_download(timeout=5000) as dl:loc.click()
                                    dl.value.cancel()
                            if not same_origin(page.url,origin):raise AssertionError('Navigation left scope')
                            st['status']='PASSED'
                        except Exception:
                            st.update(status='UNVERIFIED' if a=='goto' else 'FAILED',reason='Navigation could not be established' if a=='goto' else 'Configured action or assertion did not complete; inspect the test environment.');break
                    if len(row['steps'])==len(j['steps']) and all(s['status']=='PASSED' for s in row['steps']):row['status']='PASSED' if not network_fail[0] else 'UNVERIFIED'
                    elif any(s['status']=='FAILED' for s in row['steps']):row['status']='FAILED' if not denied[0] and not network_fail[0] else 'UNVERIFIED'
                    row['blocked_requests']=denied[0];row['network_failures']=network_fail[0]
                    if denied[0]:row['scope_note']='Out-of-scope network requests were blocked; coverage is limited.'
                except Exception:row['reason']='Browser setup or scoped execution failed'
                finally:ctx.close()
        finally:browser.close()
    return {'tool':'playwright-journeys','status':'UNVERIFIED' if not results or any(r['status']=='UNVERIFIED' for r in results) else 'FAILED_ASSERTIONS' if any(r['status']=='FAILED' for r in results) else 'PASSED','execution_state':'PARTIAL' if not results or any(r['status']=='UNVERIFIED' for r in results) else 'COMPLETED','checks':results,'findings':[],'reason':'Configured functional assertions only; not proof of security or release eligibility.'}

if __name__=='__main__':
    try:
        cfg=json.loads(open(sys.argv[1],encoding='utf8').read());result=run(cfg)
    except Exception:result={'tool':'playwright-journeys','status':'UNVERIFIED','execution_state':'FAILED','checks':[],'findings':[],'reason':'Browser unavailable or journey configuration/execution failed'}
    with open(sys.argv[2],'w',encoding='utf8') as f:json.dump(result,f)
