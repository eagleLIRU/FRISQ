"""Focused tests for observed E2E gaps; no external targets or real customer data."""
import json, pathlib, sys, tempfile, time, unittest
from unittest.mock import patch
import frisq_central as f
from local import worker

class Reliability(unittest.TestCase):
    def test_atomic_write_retries_windows_sharing_error(self):
        with tempfile.TemporaryDirectory() as t:
            path=pathlib.Path(t)/'checkpoint.json';f.write(path,{'old':True})
            original=pathlib.Path.replace;calls=[]
            def sometimes_locked(src,dst):
                calls.append(dst)
                if len(calls)==1: raise PermissionError('synthetic sharing conflict')
                return original(src,dst)
            with patch.object(pathlib.Path,'replace',sometimes_locked):f.write(path,{'new':True})
            self.assertEqual(f.read(path),{'new':True});self.assertEqual(len(calls),2)
            self.assertEqual(list(path.parent.glob('*.tmp')),[])
    def test_cancellation_preserves_completed_checkpoint(self):
        with tempfile.TemporaryDirectory() as t:
            root=pathlib.Path(t);repo=root/'repo';repo.mkdir();folder=root/'job';folder.mkdir()
            f.write(folder/'request.json',{'config':{'environment':'local','repo':str(repo)},'kind':'folder','label':'Fixture','tools':['frisq','semgrep']})
            completed={'tool':'frisq','status':'PASSED','execution_state':'COMPLETED','findings':[]}
            def scan(tool,*args):
                self.assertEqual(tool,'frisq');(folder/'cancel').touch();return completed
            with patch.object(f,'run_scan',side_effect=scan),patch.object(f,'gate',return_value={'decision':'PASS','requirements':[]}):
                self.assertEqual(worker.run(folder),'CANCELLED')
            report=f.read(folder/'report.json');self.assertEqual(report['results'][0],completed)
            self.assertEqual(report['results'][1]['execution_state'],'NOT_RUN');self.assertEqual(report['gate']['decision'],'REQUIRES_VERIFICATION')
    def test_cancel_finalization_failure_is_explicit(self):
        with tempfile.TemporaryDirectory() as t:
            folder=pathlib.Path(t);(folder/'cancel').touch()
            f.write(folder/'request.json',{'config':{'environment':'local'},'kind':'folder','label':'Fixture','tools':['frisq']})
            f.write(folder/'checkpoint.json',[{'tool':'frisq','status':'PASSED','execution_state':'COMPLETED','findings':[]}])
            with patch.object(sys,'argv',['worker.py',str(folder)]),patch.object(worker,'run',side_effect=PermissionError('synthetic lock')):
                self.assertEqual(worker.main(),0)
            report=f.read(folder/'report.json');self.assertEqual(report['audit_status'],'CANCELLED');self.assertEqual(report['gate']['decision'],'REQUIRES_VERIFICATION');self.assertTrue(any('final gate not verified' in x for x in report['limitations']))
            self.assertEqual(report['results'][0]['execution_state'],'COMPLETED')
    def test_heartbeat_and_real_subprocess_events(self):
        with tempfile.TemporaryDirectory() as t:
            folder=pathlib.Path(t)
            result=worker.with_heartbeat(folder,'semgrep',lambda:f.execute([sys.executable,'-c','import time;time.sleep(2.2)'],folder,8))
            self.assertEqual(result,(0,None))
            events=[json.loads(x) for x in (folder/'events.jsonl').read_text().splitlines()]
            self.assertTrue(any('subprocess launched' in x['message'] for x in events));self.assertTrue(any('wrapper heartbeat' in x['message'] for x in events));self.assertTrue(any('exited with code 0' in x['message'] for x in events))
    def test_trivy_log_redaction(self):
        self.assertEqual(f.trivy_log_phase(b'INFO Need to update DB password=synthetic'), 'Trivy reports a database update')
        self.assertIsNone(f.trivy_log_phase(b'private file /secret/credentials'))
    def test_trivy_partial_explains_actual_limitations(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t)
            def execute(*a):
                (p/'trivy.json').write_text('{"SchemaVersion":2,"Results":[]}');return 0,None
            with patch.object(f,'resolve',return_value='fake'),patch.object(f,'version',return_value='0.76.2'),patch.object(f,'execute',side_effect=execute),patch.object(f,'trivy_database',return_value={'status':'UNVERIFIED','policy_max_age_hours':None}):
                r=f.run_scan('trivy',p,p,{})
            self.assertEqual(r['execution_state'],'PARTIAL');self.assertIn('zero analysable targets',r['reason']);self.assertIn('no approved maximum age',r['reason'])
    def test_zap_missing_preconditions_identified(self):
        with patch.object(f,'zap_launcher',return_value=None):
            r=f.zap({'environment':'production'},None)
        self.assertEqual(r['execution_state'],'NOT_RUN');self.assertIn('launcher not located',r['reason']);self.assertIn('Runtime origin missing',r['reason']);self.assertIn('spider authorization missing',r['reason'])
