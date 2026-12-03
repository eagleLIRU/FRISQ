"""FRISQ targeted source update. No project data or database migrations."""
import datetime, hashlib, json, os, pathlib, shutil, socket, subprocess, sys, tempfile, traceback, uuid
SOURCE = pathlib.Path(__file__).resolve().parent
DESTINATION = pathlib.Path(r'C:\Security\FRISQ-Final')
LOG = SOURCE / 'FRISQ-update.log'

def say(message):
    print(message, flush=True)
    with LOG.open('a', encoding='utf-8') as log:
        log.write(str(message) + '\n')

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def safe_path(root, relative):
    path = root / relative
    if not path.resolve().is_relative_to(root.resolve()):
        raise RuntimeError(f'Unsafe path: {relative}')
    for part in [path, *path.parents]:
        if part == root: break
        if part.is_symlink() or getattr(part, 'is_junction', lambda: False)():
            raise RuntimeError(f'Symbolic link or junction not supported: {part}')
    return path

def copy_atomic(source, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix='.frisq-update-', dir=dest.parent)
    os.close(fd)
    tmp = pathlib.Path(name)
    try:
        shutil.copy2(source, tmp)
        os.replace(tmp, dest)
    finally:
        tmp.unlink(missing_ok=True)

def run(label, args, cwd):
    say(f'\n=== {label} ===')
    env = os.environ.copy()
    env.update(PYTHONUTF8='1', PYTHONUNBUFFERED='1', PYTHONIOENCODING='utf-8', CI='true')
    # Direct file logging avoids deadlock and retains complete tracebacks if interrupted.
    with LOG.open('a', encoding='utf-8') as log:
        proc = subprocess.run(args, cwd=cwd, env=env, stdout=log, stderr=subprocess.STDOUT, timeout=900)
    say(f'{label}: exit code {proc.returncode}')
    if proc.returncode:
        raise RuntimeError(f'{label} failed (exit {proc.returncode}). See {LOG} for exact output.')

def verify(dest):
    run('Python regressions', [sys.executable,'-X','utf8','-m','unittest','discover','-v','-s','security','-p','test_*.py'], dest)
    run('Original scanner regressions', [sys.executable,'-X','utf8','-m','unittest','discover','-v','-s','security/original/FRISQ-main/frisq/tests','-p','test_*.py'], dest)
    npm = shutil.which('npm.cmd' if os.name=='nt' else 'npm')
    if not npm: raise RuntimeError('npm not found; frontend verification cannot proceed.')
    def npm_run(*args):
        # npm.cmd needs cmd.exe on Windows; only fixed arguments, no user inputs.
        return ['cmd.exe','/d','/c','npm.cmd',*args] if os.name=='nt' else [npm,*args]
    required = ['vite/bin/vite.js','typescript/bin/tsc','eslint/bin/eslint.js','vitest/vitest.mjs']
    missing = [p for p in required if not (dest/'node_modules'/p).is_file()]
    if missing:
        if (dest/'node_modules').exists():
            raise RuntimeError('Existing Node dependencies are incomplete: '+', '.join(missing)+'. Existing dependencies were not replaced.')
        run('Install missing Node dependencies', npm_run('ci','--no-audit','--no-fund'), dest)
    for script in ['typecheck','lint','test','test:integration','build']:
        run('Frontend '+script, npm_run('run',script), dest)
    for port in (4173,4599,4600,4601,4602,4603):
        with socket.socket() as check:
            if check.connect_ex(('127.0.0.1',port))==0:
                raise RuntimeError(f'Browser verification port {port} is already in use. Close the existing test server.')
    run('Application Audit browser control regressions', npm_run('run','test:e2e','--','tests/e2e/application-audit-wiring.spec.ts','tests/e2e/local-setup.spec.ts','tests/e2e/unified-dashboard.spec.ts','--project=desktop'),dest)

def apply(source, dest, manifest, verifier=verify):
    if not (dest/'security/frisq_central.py').is_file() or not (dest/'package.json').is_file():
        raise RuntimeError('Existing installation not found. No changes made.')
    if source.resolve()==dest.resolve() or source.resolve().is_relative_to(dest.resolve()):
        raise RuntimeError('Extract update outside the existing FRISQ directory.')
    if dest.is_symlink() or getattr(dest,'is_junction',lambda:False)(): raise RuntimeError('Installation is a symbolic link or junction.')
    changes=[]
    for entry in manifest:
        rel=entry['path']; incoming=safe_path(source,rel); current=safe_path(dest,rel)
        if not incoming.is_file() or digest(incoming)!=entry['after']: raise RuntimeError(f'Package integrity failed: {rel}')
        before=digest(current) if current.is_file() else None
        if before==entry['after']: continue
        if before not in (entry['before'],entry['previous_update']): raise RuntimeError(f'Unexpected existing file version: {rel}. No changes made; manual review required.')
        changes.append((rel,incoming,current,before))
    backup=dest.parent/('FRISQ-source-backup-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:8]); backup.mkdir()
    for rel,_,current,before in changes:
        if before is not None: copy_atomic(current,backup/rel)
    (backup/'restore-manifest.json').write_text(json.dumps([{'path':r,'existed':b is not None} for r,_,_,b in changes],indent=2),encoding='utf-8')
    say(f'Backup: {backup}; {len(changes)} source files to change. Runtime data stays in place.')
    applied=[]
    try:
        for rel,incoming,current,before in changes:
            copy_atomic(incoming,current); applied.append((rel,current,before))
        verifier(dest)
    except BaseException:
        failures=[]
        for rel,current,before in reversed(applied):
            try:
                if before is None: current.unlink(missing_ok=True)
                else: copy_atomic(backup/rel,current)
            except OSError as exc: failures.append(f'{rel}: {exc}')
        if failures: raise RuntimeError(f'Rollback incomplete. Backup retained at {backup}. '+ '; '.join(failures))
        say('Changed source files restored. Project data was not moved.')
        raise
    say('Source update and required verification passed.')
    return backup

def main():
    LOG.write_text('FRISQ update diagnostic log\n',encoding='utf-8')
    try:
        if os.name!='nt': raise RuntimeError('This installer targets Windows only.')
        say(f'Python: {sys.version.split()[0]}; installation: {DESTINATION}')
        with socket.socket() as s:
            if s.connect_ex(('127.0.0.1',5173))==0: raise RuntimeError('Port 5173 is already in use. Close the running FRISQ terminal before applying this update.')
        manifest=json.loads((SOURCE/'update-manifest.json').read_text(encoding='utf-8'))
        apply(SOURCE,DESTINATION,manifest)
        say('Launching the verified installation at C:\\Security\\FRISQ-Final.')
        subprocess.Popen(['cmd.exe','/d','/c','2-START.bat'], cwd=DESTINATION, creationflags=subprocess.CREATE_NEW_CONSOLE)
        return 0
    except BaseException:
        say(traceback.format_exc());return 1

if __name__=='__main__': sys.exit(main())
