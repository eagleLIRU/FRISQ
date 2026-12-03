#!/usr/bin/env python3
"""Start the original local FRISQ UI and private Python bridge on loopback only."""
import argparse, os, pathlib, secrets, shutil, subprocess, sys, threading
BASE=pathlib.Path(__file__).resolve().parent
sys.path.insert(0,str(BASE/'security'))
import frisq_central as controller
from local.service import Service, Server

def main():
    default=pathlib.Path(os.environ.get('LOCALAPPDATA',str(pathlib.Path.home()))) / ('FRISQ-Workspace' if os.name=='nt' else '.frisq-workspace')
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--state',type=pathlib.Path,default=default);p.add_argument('--legacy-home',type=pathlib.Path,default=pathlib.Path(r'C:\Security') if os.name=='nt' else pathlib.Path.home()/'.frisq');p.add_argument('--port',type=int,default=5173);p.add_argument('--no-open',action='store_true');a=p.parse_args()
    if not 1024<=a.port<=65535:p.error('Use an unprivileged port.')
    vite=BASE/'node_modules'/'vite'/'bin'/'vite.js'; node=shutil.which('node')
    if not node or not vite.is_file():print('Install dependencies first: npm ci.');return 1
    state=a.state.resolve();state.mkdir(parents=True,exist_ok=True,mode=0o700)
    shared=a.legacy_home/'Environment'/'Scripts'/'python.exe'
    if os.name=='nt' and shared.is_file() and not os.environ.get('FRISQ_PYTHON'):os.environ['FRISQ_PYTHON']=str(shared)
    cache=a.legacy_home/'Tools'/'trivy-cache'
    if cache.is_dir() and not os.environ.get('FRISQ_TRIVY_CACHE'):os.environ['FRISQ_TRIVY_CACHE']=str(cache.resolve())
    controller.ROOT=state
    service=Service(state,a.legacy_home,a.port);token=secrets.token_hex(32);server=Server(service,token)
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    env=os.environ.copy();env.update(FRISQ_BRIDGE_PORT=str(server.server_port),FRISQ_BRIDGE_TOKEN=token,FRISQ_UI_PORT=str(a.port),FRISQ_HOME=str(state))
    args=[node,str(vite),'--host','127.0.0.1','--port',str(a.port),'--strictPort']+([] if a.no_open else ['--open'])
    print(f'FRISQ local: http://127.0.0.1:{a.port}/. Keep this terminal open. Local evidence stays in {state}.',flush=True)
    child=None
    try:
        child=subprocess.Popen(args,cwd=BASE,env=env);return child.wait()
    except KeyboardInterrupt:return 0
    finally:
        # Cooperative stop preserves completed scanner evidence; bounded current check may finish after UI closes.
        if service.active and service.active[1].poll() is None:
            (service.active[0]/'cancel').touch();print('Audit cancellation requested; the current bounded check will finish before the worker exits.',flush=True)
        if child and child.poll() is None:
            child.terminate()
            try:child.wait(timeout=5)
            except subprocess.TimeoutExpired:child.kill();child.wait()
        server.shutdown();server.server_close()
if __name__=='__main__':sys.exit(main())
