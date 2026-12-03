import pathlib
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
from local.public_discovery import parse_html, validate_origin, public_addresses, inspect_public, discover_public
from local.intelligence import analyse
from local.service import Service, checked_config

class PublicDiscoveryTests(unittest.TestCase):
    def test_html_features_without_secrets_or_cross_origin(self):
        r=parse_html('https://example.com','''<a href="/login">Login</a><a href="/documents">Docs</a>
        <a href="https://other.example/admin">Other</a><a href="/private?token=secret">Private</a>
        <a href="/reset/abcdeffedcba0123456789">Reset</a><form><input type="password" value="secret"><input type="file"><input type><button>Send</button></form>''')
        self.assertEqual(r['routes'],['/documents','/login']);self.assertIn('authentication',r['features']);self.assertIn('uploads',r['features']);self.assertNotIn('secret',str(r))
    def test_origin_restrictions(self):
        self.assertEqual(validate_origin('https://example.com/'),'example.com')
        for value in ('http://example.com','https://example.com:8443','https://example.com/login','https://example.com?secret=1','https://127.0.0.1','https://[::1]','https://user@example.com','https://localhost'):
            with self.subTest(value=value),self.assertRaises(ValueError):validate_origin(value)
    def test_mixed_public_private_dns_blocked(self):
        def result(addr):return (socket.AF_INET,socket.SOCK_STREAM,6,'',(addr,443))
        with patch('local.public_discovery.socket.getaddrinfo',return_value=[result('8.8.8.8'),result('127.0.0.1')]):
            with self.assertRaises(ValueError):public_addresses('example.com')
        with patch('local.public_discovery.socket.getaddrinfo',return_value=[result('8.8.8.8')]):self.assertEqual(public_addresses('example.com'),['8.8.8.8'])
    def test_one_get_and_no_redirect(self):
        conn=Mock();resp=conn.getresponse.return_value;resp.status=200
        resp.getheader.side_effect=lambda name,default='': {'Content-Type':'text/html','Content-Encoding':'identity'}.get(name,default)
        resp.read.return_value=b'<a href="/login">Login</a>'
        with patch('local.public_discovery.public_addresses',return_value=['8.8.8.8']),patch('local.public_discovery.PinnedHTTPS',return_value=conn) as pinned:
            r=inspect_public('https://example.com');self.assertEqual(r['status'],'OBSERVED');self.assertEqual(r['routes'],['/login']);pinned.assert_called_once_with('example.com','8.8.8.8');conn.request.assert_called_once();self.assertEqual(conn.request.call_args.args,('GET','/'));self.assertNotIn('Cookie',conn.request.call_args.kwargs['headers']);self.assertNotIn('Authorization',conn.request.call_args.kwargs['headers']);conn.close.assert_called_once()
            conn.reset_mock();resp.status=302;r=inspect_public('https://example.com');self.assertEqual(r['status'],'UNVERIFIED');conn.request.assert_called_once();resp.read.assert_not_called()
    def test_timeout_and_cancel(self):
        with patch('local.public_discovery.subprocess.run',side_effect=subprocess.TimeoutExpired('worker',12)) as run:
            self.assertEqual(discover_public('https://example.com',lambda:True)['status'],'UNVERIFIED');run.assert_not_called()
            self.assertEqual(discover_public('https://example.com')['status'],'UNVERIFIED');self.assertEqual(run.call_args.kwargs['timeout'],12)
    def test_prepare_and_preview_are_network_free(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp);service=Service(root);body={'kind':'runtime','target':'https://example.com','environment':'production','authorized':True,'tools':[],'advanced':{'intelligence_enabled':True,'public_discovery_enabled':True,'audit_objective':'Specific functionality','audit_instructions':'Review login.'}}
            with patch('local.public_discovery.discover_public') as net:
                snap=service.prepare(root,body);r=service.route(root,'POST','/intelligence/preview',body);net.assert_not_called()
            self.assertEqual(snap['tools'],[]);self.assertEqual(r['knowledge']['objective'],'Specific functionality');self.assertEqual(r['knowledge']['audit_instructions'],'Review login.');self.assertEqual(r['verification_status'],'UNVERIFIED')
            body['authorized']=False
            with self.assertRaises(ValueError):service.prepare(root,body)
    def test_public_knowledge_separate_from_browser_verification(self):
        config={'origin':'https://example.com','environment':'production','public_discovery_enabled':True,'intelligence_enabled':True}
        observed={'status':'OBSERVED','routes':['/login'],'features':['authentication'],'limitations':['root HTML only']}
        with patch('local.public_discovery.discover_public',return_value=observed),patch('local.intelligence.discover_browser') as browser:
            r=analyse(config,public_discovery=True);browser.assert_not_called()
        self.assertEqual(r['verification_status'],'UNVERIFIED');self.assertIn('public HTML link reference (not visited)',r['knowledge']['routes'][1]['evidence']);self.assertTrue(all(t['status']=='PROPOSED' for t in r['test_plan']));self.assertEqual(r['knowledge']['browser']['pages'],[])
    def test_worker_persists_public_observation_without_security_pass(self):
        import frisq_central as f
        from local.worker import run
        with tempfile.TemporaryDirectory() as tmp:
            base=pathlib.Path(tmp);job=base/'jobs'/'fixture';job.mkdir(parents=True)
            config=checked_config({'origin':'https://example.com','environment':'production','intelligence_enabled':True,'public_discovery_enabled':True,'audit_objective':'Full End-to-End Audit'},base)
            f.write(job/'request.json',{'config':config,'kind':'runtime','target':'https://example.com','tools':[],'label':'Public fixture'})
            observed={'status':'OBSERVED','routes':['/login'],'features':['authentication'],'limitations':['root HTML only'],'http_status':200,'controls':{'links':1}}
            with patch('local.public_discovery.discover_public',return_value=observed),patch('local.intelligence.discover_browser') as browser:
                self.assertEqual(run(job),'PARTIAL');browser.assert_not_called()
            report=f.read(job/'report.json');self.assertEqual(report['application_intelligence']['knowledge']['public']['http_status'],200);self.assertEqual(report['gate']['decision'],'REQUIRES_VERIFICATION');self.assertTrue((job/'application-knowledge.json').is_file())
            self.assertTrue(list((base/'knowledge').glob('*.json')))
    def test_production_controls_not_weakened(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp);base={'origin':'https://example.com','environment':'production','public_discovery_enabled':True,'intelligence_enabled':True}
            for extra in ({'allow_journey_mutations':True,'runtime_isolated':True,'egress_restricted':True},{'environment':'staging'},{'audit_instructions':'password: abc'},{'audit_objective':'unsupported'},{'intelligence_enabled':False}):
                with self.subTest(extra=extra),self.assertRaises(ValueError):checked_config(dict(base,**extra),root)

if __name__=='__main__':unittest.main()
