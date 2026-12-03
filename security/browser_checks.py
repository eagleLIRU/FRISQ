"""Bounded read-only security assertions. No response bodies or credentials in results."""
import json, os, sys, re
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

TOKEN_NAME = re.compile(r'FRISQ_TEST_[A-Z0-9_]+')


def _same_origin(url, origin):
    p, q = urlsplit(url), urlsplit(origin)
    return (p.scheme, p.hostname, p.port or (443 if p.scheme=='https' else 80)) == (q.scheme, q.hostname, q.port or (443 if q.scheme=='https' else 80)) and not p.username and not p.password


def _safe_path(path):
    if not isinstance(path,str) or not path.startswith('/') or path.startswith('//') or '\\' in path or any(ord(c)<32 for c in path): return False
    p=urlsplit(path)
    return not (p.scheme or p.netloc or p.fragment)


def _browser_observe(browser, origin, path, headers, marker):
    # Route.fetch is explicitly bounded to the approved origin and does not follow redirects.
    # Service workers and popups cannot be used as an alternate route for these tests.
    ctx=browser.new_context(service_workers='block',ignore_https_errors=False,accept_downloads=False)
    try:
        def route_request(route):
            if route.request.method not in ('GET','HEAD','OPTIONS') or not _same_origin(route.request.url,origin):
                route.abort(); return
            try:
                res=route.fetch(headers={**route.request.headers,**headers},max_redirects=0,timeout=12000)
                try:
                    if 300<=res.status<400: route.abort()
                    else: route.fulfill(response=res)
                finally: res.dispose()
            except Exception:
                try: route.abort()
                except Exception: pass
        ctx.route('**/*',route_request)
        # Prevent network use through WebSocket; requires a version with route_web_socket.
        if not hasattr(ctx,'route_web_socket'): raise RuntimeError('Browser network scope unsupported')
        ctx.route_web_socket('**/*',lambda ws: ws.close())
        page=ctx.new_page()
        response=page.goto(origin+path,wait_until='domcontentloaded',timeout=12000)
        if response is None or not _same_origin(page.url,origin): raise RuntimeError('Navigation not established')
        text=page.locator('body').inner_text(timeout=3000) if marker else ''
        return response.status,(marker in text if marker else None)
    finally: ctx.close()


def run(c):
    results=[]; browser=None
    origin=c['origin']; p=urlsplit(origin)
    if p.scheme not in ('http','https') or not p.hostname or p.username or p.password or p.path not in ('','/') or p.query or p.fragment or (p.scheme=='http' and p.hostname not in ('localhost','127.0.0.1','::1')):
        raise ValueError('Invalid approved origin')
    origin=origin.rstrip('/')
    definitions={x.get('id'):x for x in c['checks']}
    with sync_playwright() as pw:
        try:
            for i,check in enumerate(c['checks'][:100]):
                label=check.get('id',f'fixture-{i+1}'); row={'id':label,'status':'UNVERIFIED','reason':'Invalid fixture'}
                path=check.get('path',''); token_name=check.get('token_env',''); expected=check.get('expected_status',[])
                method=check.get('method','GET').upper(); mode=check.get('mode','api')
                if not _safe_path(path) or method not in ('GET','HEAD','OPTIONS') or mode not in ('api','browser') or mode=='browser' and method!='GET' or not isinstance(expected,list) or not expected or not all(type(x) is int and 100<=x<=599 for x in expected):
                    results.append(row); continue
                headers={}; marker_name=check.get('marker_env',''); required=check.get('marker_required'); marker=None
                if token_name:
                    if not TOKEN_NAME.fullmatch(token_name) or not os.environ.get(token_name):
                        row['reason']='Test credential absent'; results.append(row); continue
                    headers['Authorization']='Bearer '+os.environ[token_name]
                if marker_name:
                    if not TOKEN_NAME.fullmatch(marker_name) or not os.environ.get(marker_name) or not isinstance(required,bool):
                        row['reason']='Fixture marker missing'; results.append(row); continue
                    marker=os.environ[marker_name]
                pos=definitions.get(check.get('positive_control'),{}); pos_token=os.environ.get(pos.get('token_env',''))
                row['distinct_actor']=bool(pos_token and pos_token!=os.environ.get(token_name))
                try:
                    if mode=='browser':
                        if browser is None:
                            executable=os.environ.get('FRISQ_BROWSER_EXECUTABLE')
                            browser=pw.chromium.launch(headless=True,**({'executable_path':executable} if executable else {}))
                        status,seen=_browser_observe(browser,origin,path,headers,marker)
                    else:
                        request=pw.request.new_context(timeout=12000,ignore_https_errors=False)
                        try:
                            response=request.fetch(origin+path,method=method,headers=headers,max_redirects=0,fail_on_status_code=False)
                            try:
                                status=response.status; seen=marker.encode() in response.body() if marker else None
                            finally: response.dispose()
                        finally: request.dispose()
                    ok=status in expected and (not marker or seen is required)
                    row.update(http_status=status,marker_observed=seen,status='PASSED' if ok else 'FAILED',reason='Configured assertion matched' if ok else 'Unexpected response status or fixture visibility')
                except Exception: row['reason']='Request or browser fixture failed'
                results.append(row)
        finally:
            if browser: browser.close()
    overall='FAILED_ASSERTIONS' if any(x['status']=='FAILED' for x in results) else 'UNVERIFIED' if not results or any(x['status']=='UNVERIFIED' for x in results) else 'PASSED'
    return dict(tool='playwright',status=overall,execution_completed=bool(results),execution_state='COMPLETED' if results else 'NOT_RUN',checks=results,findings=[],reason='Read-only fixture assertions; security classification performed by controller')

if __name__=='__main__':
    with open(sys.argv[1],encoding='utf8') as f: config=json.load(f)
    result=run(config)
    with open(sys.argv[2],'w',encoding='utf8') as f: json.dump(result,f)
