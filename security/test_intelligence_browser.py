"""Opt-in real Chromium fixture check; not run against a live user application."""
import os
import pathlib
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from local.intelligence import analyse

FIXTURE=pathlib.Path(__file__).parent/'fixtures'/'intelligence'

class Site(BaseHTTPRequestHandler):
    def do_GET(self):
        path={'/':'index.html','/profile':'profile.html','/broken':'broken.html'}.get(self.path)
        if not path:self.send_error(404);return
        content=(FIXTURE/path).read_bytes()
        self.send_response(200)
        self.send_header('Content-Type','text/html; charset=utf-8')
        self.send_header('Content-Length',str(len(content)))
        self.end_headers();self.wfile.write(content)
    def log_message(self,*a):pass

@unittest.skipUnless(os.environ.get('FRISQ_TEST_BROWSER_FIXTURES')=='1',
    'Browser fixture execution is opt-in and requires local Chromium network access.')
class BrowserFixtures(unittest.TestCase):
    def test_approved_expectations_distinguish_pass_and_fail(self):
        server=ThreadingHTTPServer(('127.0.0.1',0),Site)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            config={'origin':f'http://127.0.0.1:{server.server_port}',
                'understanding':['','','', 'On / show "Welcome to Fixture"\nOn /broken show "Confirmed completion"','','']}
            result=analyse(config,browser_discovery=True)
            checks=result['knowledge']['browser'].get('assertions',[])
            self.assertEqual([c['status'] for c in checks],['PASSED','FAILED'])
            self.assertEqual(len(result['knowledge']['browser']['pages']),3)
        finally:server.shutdown();server.server_close()

if __name__=='__main__':unittest.main()
