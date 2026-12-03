from pathlib import Path
import hashlib, json, shutil, subprocess, tempfile, sys, time
ROOT=Path(r'C:\Security\FRISQ-Final')
HERE=Path(__file__).resolve().parent

def digest(p): return hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else None

def run():
    manifest=json.loads((HERE/'manifest.json').read_text(encoding='utf-8'))
    if not (ROOT/'package.json').is_file() or not (ROOT/'node_modules/vite/bin/vite.js').is_file():
        raise RuntimeError('Existing FRISQ installation or dependencies not found: '+str(ROOT))
    for name,meta in manifest.items():
        current=digest(ROOT/name)
        if current not in (meta['before'],meta['after']):
            raise RuntimeError('Existing file differs from supplied baseline. No files changed: '+name)
        if digest(HERE/'files'/name)!=meta['after']:
            raise RuntimeError('Damaged update file: '+name)
    backup=ROOT.parent/('FRISQ-UI-Backup-'+time.strftime('%Y%m%d-%H%M%S')+'-'+str(time.time_ns()))
    backup.mkdir()
    existing=[]
    for name in manifest:
        p=ROOT/name
        if p.is_file():
            dest=backup/name; dest.parent.mkdir(parents=True,exist_ok=True); shutil.copy2(p,dest); existing.append(name)
    (backup/'original-files.json').write_text(json.dumps(existing),encoding='utf-8')
    dist=ROOT/'dist'; had_dist=dist.exists()
    if had_dist: shutil.copytree(dist,backup/'dist')
    print('Backup:',backup,flush=True)
    try:
        for name in manifest:
            dest=ROOT/name; dest.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(HERE/'files'/name,dest)
        for task in ['typecheck','lint','test','build']:
            print('Verifying:',task,flush=True)
            subprocess.run(['cmd.exe','/d','/c','npm.cmd','run',task],cwd=ROOT,check=True)
    except BaseException:
        print('Verification failed. Restoring original files.',flush=True)
        for name in manifest:
            dest=ROOT/name
            if name in existing: shutil.copy2(backup/name,dest)
            elif dest.exists(): dest.unlink()
        if dist.exists(): shutil.rmtree(dist)
        if had_dist: shutil.copytree(backup/'dist',dist)
        raise
    print('UI update installed. Typecheck, lint, unit tests and build passed on this PC.',flush=True)
    print('Browser and end-to-end testing are not included in this verification.',flush=True)
    return 0
if __name__=='__main__':
    try: sys.exit(run())
    except Exception as e: print('UPDATE STOPPED:',e,flush=True);sys.exit(1)
