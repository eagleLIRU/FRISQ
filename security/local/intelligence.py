"""Bounded deterministic application discovery, knowledge and test planning.

Observations are not owner-approved requirements. No writes or out-of-origin requests.
"""
from __future__ import annotations
import os
import pathlib
import re
from datetime import datetime, timezone
from urllib.parse import urlsplit, urljoin

QUESTIONS = (
    'What is this application designed to do?',
    'Who uses it, and what are their roles?',
    'What are its main features?',
    'How should its important user journeys work?',
    'What must never happen?',
    'What outcome do you want this audit to achieve?',
)
LEVELS = ('structural', 'functional', 'behavioural', 'business', 'verification')
MODULES = ('navigation', 'authentication', 'forms', 'uploads', 'search', 'dashboard', 'booking', 'accessibility')
MAX_FILES = 250
MAX_BYTES = 128 * 1024
MAX_PAGES = 12
SAFE_ROUTE = re.compile(r'^/[A-Za-z0-9/_-]{0,120}$')
EXPLICIT_EXPECTATION = re.compile(r'^on (/[^ ]*) (show|hide) [\"]([^\"]{1,120})[\"]$', re.I)
ROUTE_RE = re.compile(r'''(?:path\s*=\s*|path\s*:\s*|<Route\s+[^>]*?path\s*=\s*|@(?:app|router)\.(?:get|post)\s*\()\s*['"](/[^'"\s<>]{0,160})['"]''')
HREF_RE = re.compile(r'''(?:href|to)\s*=\s*['"](/[^'"\s<>]{0,160})['"]''')
SKIP = {'node_modules', '.git', 'dist', 'build', '.next', '.venv', 'venv', '__pycache__', 'coverage', 'workspaces', 'Reports', 'Environment', 'secrets'}
EXTENSIONS = {'.tsx', '.jsx', '.ts', '.js', '.py', '.html', '.vue', '.svelte'}

def now(): return datetime.now(timezone.utc).isoformat()

def clean_answers(answers):
    if answers is None: return [''] * 6
    if not isinstance(answers, list) or len(answers) != 6: raise ValueError('Provide six optional project-understanding answers.')
    result = []
    for answer in answers:
        if not isinstance(answer, str) or len(answer) > 1500 or any(ord(c) < 32 and c not in '\n\t' for c in answer):
            raise ValueError('Project answer is too long or contains unsupported characters.')
        if re.search(r'(?i)(?:password|api[_ -]?key|secret|access[_ -]?token)\s*[:=]\s*\S+', answer):
            raise ValueError('Do not include passwords, tokens or API secrets in project answers.')
        result.append(answer.strip())
    return result

def discover_source(repo):
    result = {'files_inspected': 0, 'routes': [], 'source_evidence': [], 'limitations': []}
    if not repo: return result
    base = pathlib.Path(repo).resolve()
    if not base.is_dir(): return result
    candidates = []
    for directory, folders, files in os.walk(base, followlinks=False):
        folders[:] = sorted(n for n in folders if n not in SKIP and not n.startswith('.')
                            and not pathlib.Path(directory, n).is_symlink())
        for filename in sorted(files):
            path = pathlib.Path(directory, filename)
            if filename.startswith('.') or path.is_symlink() or path.suffix.lower() not in EXTENSIONS:
                continue
            candidates.append(path)
            if len(candidates) >= MAX_FILES: break
        if len(candidates) >= MAX_FILES:
            result['limitations'].append('Source inspection reached the 250-file limit.')
            break
    for path in candidates:
        try:
            if path.stat().st_size > MAX_BYTES: continue
            content = path.read_text(encoding='utf-8', errors='replace')
        except OSError: continue
        result['files_inspected'] += 1
        rel = path.relative_to(base).as_posix()
        for pattern in (ROUTE_RE, HREF_RE):
            for m in pattern.finditer(content):
                route = m.group(1).split('?')[0]
                if '{' in route or ':' in route or '*' in route or len(route) > 120: continue
                if route not in result['routes'] and len(result['routes']) < 150:
                    result['routes'].append(route)
                    result['source_evidence'].append({'route': route, 'file': rel, 'kind': 'static route reference'})
    if not result['files_inspected']: result['limitations'].append('No eligible source files were inspected.')
    return result

def parse_owner_expectations(answers):
    """Support only exact, narrow statements; do not improvise free-text meaning."""
    cases = []
    for q, answer in enumerate(clean_answers(answers)):
        for line in answer.splitlines():
            m = EXPLICIT_EXPECTATION.fullmatch(line.strip())
            if not m: continue
            path, action, expected = m.group(1), m.group(2).lower(), m.group(3)
            if not SAFE_ROUTE.fullmatch(path): continue
            cases.append({'id': f'owner-{q+1}-{len(cases)+1}', 'path': path,
                          'action': action, 'expected_text': expected,
                          'oracle_source': f'owner answer {q+1}',
                          'status': 'PROPOSED', 'verification': 'VISIBLE_TEXT'})
            if len(cases) >= 20: return cases
    return cases

def discover_browser(origin, limit=MAX_PAGES, visible=False, cancel=None, expectations=None):
    """Read-only DOM exploration on an isolated approved target, with scoped routing."""
    from playwright.sync_api import sync_playwright
    from local.journeys import same_origin
    if not 1 <= limit <= MAX_PAGES: raise ValueError('Invalid browser discovery limit.')
    result = {'pages': [], 'limitations': [], 'blocked_requests': 0, 'assertions': []}
    expectations = expectations or []
    with sync_playwright() as playwright:
        options = {'headless': not visible}
        if os.environ.get('FRISQ_BROWSER_EXECUTABLE'):
            options['executable_path'] = os.environ['FRISQ_BROWSER_EXECUTABLE']
        browser = playwright.chromium.launch(**options)
        try:
            context = browser.new_context(service_workers='block', accept_downloads=False)
            def restrict(route):
                if not same_origin(route.request.url, origin) or route.request.method not in ('GET', 'HEAD', 'OPTIONS'):
                    result['blocked_requests'] += 1
                    route.abort()
                else:
                    # Fetch a single response; check redirects before allowing the browser to follow them.
                    try:
                        response=route.fetch(max_redirects=0,timeout=6000)
                        try:
                            destination=response.headers.get('location')
                            if 300<=response.status<400 and destination and not same_origin(urljoin(route.request.url,destination),origin):
                                result['blocked_requests']+=1;route.abort()
                            else:route.fulfill(response=response)
                        finally:response.dispose()
                    except Exception:
                        try:route.abort()
                        except Exception:pass
            context.route('**/*', restrict)
            if not hasattr(context, 'route_web_socket'): raise RuntimeError('WebSocket restrictions unavailable')
            context.route_web_socket('**/*', lambda ws: ws.close())
            page = context.new_page()
            page.set_default_timeout(4000)
            page.set_default_navigation_timeout(7000)
            queue = ['/'] + [x['path'] for x in expectations if x['path'] != '/']; seen = set()
            while queue and len(result['pages']) < limit:
                if cancel is not None and cancel():
                    result['limitations'].append('Discovery cancelled.')
                    break
                path = queue.pop(0)
                if path in seen: continue
                seen.add(path)
                try:
                    response = page.goto(origin.rstrip('/') + path, wait_until='domcontentloaded')
                    if not same_origin(page.url, origin): raise ValueError('Page redirected outside scope.')
                    if response is None or response.status >= 400:
                        result['pages'].append({'path': path, 'status': 'UNVERIFIED', 'http_status': response.status if response else None})
                        continue
                    data = page.evaluate('''() => ({
                      title: document.title.slice(0, 180),
                      headings: [...document.querySelectorAll('h1,h2')].slice(0, 15).map(x => x.textContent.trim().slice(0, 120)),
                      links: [...document.querySelectorAll('a[href]')].slice(0, 100).map(x => ({text:(x.innerText||'').slice(0,80),href:x.getAttribute('href')})),
                      forms: [...document.querySelectorAll('form')].slice(0, 15).map(x => ({method: x.method, fields:[...x.querySelectorAll('input,select,textarea')].slice(0,25).map(y => ({type:y.type||y.tagName.toLowerCase(),name:y.name||'',required:y.required}))})),
                      buttons: [...document.querySelectorAll('button,[role=button]')].slice(0, 50).map(x => (x.innerText||x.getAttribute('aria-label')||'').slice(0,80)),
                      body_visible: !!document.body
                    })''')
                    data.update(path=path, http_status=response.status, status='OBSERVED')
                    result['pages'].append(data)
                    # Owner-approved exact read-only text assertions, without saving page content.
                    for assertion in expectations:
                        if assertion['path'] != path: continue
                        try:
                            matches=page.get_by_text(assertion['expected_text'], exact=False)
                            count=matches.count()
                            if count>100: raise ValueError('Too many text matches for bounded assertion')
                            present=any(matches.nth(i).is_visible() for i in range(count))
                            passed = present if assertion['action'] == 'show' else not present
                            result['assertions'].append({
                                'id': assertion['id'], 'path': path, 'status': 'PASSED' if passed else 'FAILED',
                                'expected': f"{assertion['action']} quoted text", 'actual': 'text present' if present else 'text absent',
                                'oracle_source': assertion['oracle_source'],
                                'timestamp': now(), 'verification': 'VISIBLE_TEXT',
                                'reason': 'Read-only visible-text assertion; business context not independently verified.'})
                        except Exception:
                            result['assertions'].append({'id': assertion['id'], 'path': path,
                                'status': 'UNVERIFIED', 'reason': 'Text assertion could not be evaluated.'})
                    for link in data['links']:
                        href = link.get('href') or ''
                        next_url = urljoin(page.url, href)
                        parsed = urlsplit(next_url)
                        next_path = parsed.path or '/'
                        if same_origin(next_url, origin) and SAFE_ROUTE.fullmatch(next_path) and not any(x in next_path.lower().split('/') for x in ('delete','remove','logout','reset','purchase','checkout','pay','invite','send')) and not parsed.query and not parsed.fragment and next_path not in seen and next_path not in queue and len(queue) < 50:
                            queue.append(next_path)
                except Exception:
                    result['pages'].append({'path': path, 'status': 'UNVERIFIED', 'reason': 'Page could not be safely observed.'})
            if queue: result['limitations'].append('Browser exploration reached the page limit.')
            context.close()
        finally: browser.close()
    return result

def build_knowledge(config, source=None, browser=None, previous=None, public=None):
    answers = clean_answers(config.get('understanding'))
    source = source or {'routes': [], 'files_inspected': 0, 'source_evidence': [], 'limitations': []}
    browser = browser or {'pages': [], 'limitations': ['Browser discovery was not authorised or available.']}
    public = public or {}
    route_evidence = {r: ['source reference'] for r in source.get('routes', [])}
    if public.get('status') == 'OBSERVED':
        route_evidence.setdefault('/', []).append('public HTML root observed')
        for route in public.get('routes', []):
            route_evidence.setdefault(route, []).append('public HTML link reference (not visited)')
    for page in browser.get('pages', []):
        route_evidence.setdefault(page['path'], []).append('browser observation' if page['status'] == 'OBSERVED' else 'attempted browser observation')
    features = set(['navigation'] if route_evidence else []) | set(public.get('features', []))
    for page in browser.get('pages', []):
        if page.get('forms'): features.add('forms')
        text = ' '.join([page.get('title', '')] + page.get('headings', []) + [x.get('text','') for x in page.get('links', [])]).lower()
        for token, module in [('login', 'authentication'), ('sign in', 'authentication'), ('upload', 'uploads'), ('search', 'search'), ('dashboard', 'dashboard'), ('booking', 'booking')]:
            if token in text: features.add(module)
    requirements = [{'question': QUESTIONS[i], 'answer': v, 'source': 'owner-supplied', 'status': 'UNVERIFIED_EXPECTATION'} for i,v in enumerate(answers) if v]
    objective = answers[5] or config.get('audit_objective') or 'Discover available application functionality and verify only evidence-supported expectations.'
    levels = {}
    for level in LEVELS:
        evidence = (list(route_evidence) if level == 'structural' else [r['question'] for r in requirements] if level in ('functional', 'behavioural', 'business') else [])
        levels[level] = {'status': 'PARTIAL' if evidence else 'UNKNOWN', 'evidence': evidence[:30]}
    return {
        'schema_version': 1, 'timestamp': now(), 'objective': objective, 'objective_locked': True,
        'understanding': answers, 'requirements': requirements, 'levels': levels,
        'audit_objective': config.get('audit_objective'), 'audit_instructions': config.get('audit_instructions', ''),
        'instruction_interpretation': 'UNVERIFIED' if config.get('audit_instructions') else 'NOT_PROVIDED',
        'routes': [{'path': p, 'evidence': e} for p, e in sorted(route_evidence.items())],
        'features': sorted(features), 'source': source, 'browser': browser, 'public': public,
        'owner_expectations': parse_owner_expectations(answers),
        'limitations': source.get('limitations', []) + browser.get('limitations', []) + public.get('limitations', []),
        'previous_timestamp': previous.get('timestamp') if isinstance(previous, dict) else None,
    }

def plan_tests(knowledge):
    """A page-load assertion proves reachability only, not feature correctness."""
    tests=[]
    observed = {p['path']:p for p in knowledge['browser'].get('pages',[]) if p.get('status') == 'OBSERVED'}
    for route in knowledge['routes'][:MAX_PAGES]:
        path=route['path']
        if not path.startswith('/') or path.startswith('//'):continue
        tests.append({'id': f'route-{len(tests)+1}', 'module': 'navigation', 'path': path,
            'purpose': 'Check reachable page and basic document rendering',
            'expected': 'A successful same-origin HTTP page containing a document body',
            'oracle_source': 'universal technical expectation',
            'verification': 'REACHABILITY_ONLY',
            'status': 'PROPOSED' if path not in observed else 'OBSERVED_NOT_VERIFIED'})
    tests.extend(knowledge.get('owner_expectations', []))
    if not tests: tests.append({'id':'route-1','module':'navigation','path':'/','purpose':'Check root page reachability',
        'expected':'A successful same-origin HTTP page containing a document body',
        'oracle_source':'universal technical expectation','verification':'REACHABILITY_ONLY','status':'PROPOSED'})
    return tests

def analyse(config, repo=None, browser_discovery=False, cancellation=None, public_discovery=False):
    source = discover_source(repo)
    browser = {'pages': [], 'limitations': ['Browser not executed; no runtime functionality verified.']}
    if browser_discovery and config.get('origin'):
        try:
            browser = discover_browser(config['origin'], visible=config.get('visible_browser',False), cancel=cancellation,
                expectations=parse_owner_expectations(config.get('understanding')))
        except Exception:
            browser = {'pages': [], 'assertions': [], 'limitations': ['Browser discovery could not execute; browser availability, permissions and target connectivity require verification.']}
    public = None
    if public_discovery and config.get('public_discovery_enabled') is True and config.get('environment') == 'production':
        from local.public_discovery import discover_public
        public = discover_public(config['origin'], cancellation)
    knowledge = build_knowledge(config, source, browser, public=public)
    return {'knowledge': knowledge, 'test_plan': plan_tests(knowledge),
        'execution_state': 'PARTIAL' if (browser_discovery and not any(p.get('status')=='OBSERVED' for p in browser.get('pages',[]))) or (public_discovery and not (public or {}).get('status') == 'OBSERVED') else 'DISCOVERED', 'verification_status':'UNVERIFIED',
        'reason':'Static references and browser observations do not establish correct business behaviour.'}
