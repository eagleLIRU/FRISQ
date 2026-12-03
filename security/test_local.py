"""Local service contract tests, including a real packaged FRISQ scan over HTTP."""
import json, pathlib, tempfile, time, threading, unittest, urllib.request, urllib.error, os, sys
from unittest.mock import patch
import frisq_central as f
from local.service import Service, Server, checked_config, Problem
from local.journeys import validate, same_origin
from local.art import generate
from local.compare import compare

class Validation(unittest.TestCase):
    def test_reject_invalid_origin(self):
        with tempfile.TemporaryDirectory() as t:
            for url in ('http://example.com','https://user:password@example.com','https://@example.com','https://example.com:bad','https://example.com/path'):
                with self.subTest(url=url),self.assertRaises(ValueError):checked_config({'origin':url},pathlib.Path(t))
    def test_exact_origin(self):
        with tempfile.TemporaryDirectory() as t:self.assertEqual(checked_config({'origin':'http://LOCALHOST:3000/'},pathlib.Path(t))['origin'],'http://localhost:3000')
    def test_unapproved_interactive(self):
        with self.assertRaises(ValueError):validate([{'id':'x','steps':[{'action':'goto','path':'/'},{'action':'click','selector':'button'},{'action':'expect_visible','selector':'h1'}]}])
    def test_invalid_journey_data(self):
        for step in ({'action':'goto','path':'//evil.test'},{'action':'eval','selector':'body'},{'action':'fill','selector':'input','value_env':'REAL_PASSWORD'}):
            with self.subTest(step=step),self.assertRaises(ValueError):validate([{'id':'x','steps':[{'action':'goto','path':'/'},step,{'action':'expect_visible','selector':'body'}]}],True)
    def test_production_journey(self):
        with tempfile.TemporaryDirectory() as t,self.assertRaises(ValueError):checked_config({'environment':'production','origin':'https://example.com','runtime_isolated':True,'egress_restricted':True,'journeys':[{'id':'x','steps':[{'action':'goto','path':'/'},{'action':'expect_visible','selector':'body'}]}]},pathlib.Path(t))
    def test_origin_matching(self):
        self.assertTrue(same_origin('https://example.com/a','https://example.com:443'));self.assertFalse(same_origin('https://example.com.evil/a','https://example.com'));self.assertFalse(same_origin('https://@example.com/a','https://example.com'))
    def test_prompt_dispositions_and_fences(self):
        report={'findings':[{'tool':'test','rule':'``` malicious','classification':'POTENTIAL_FINDING','location':'a.py'},{'tool':'test','rule':'legitimate','classification':'LEGITIMATE_FUNCTIONALITY'}],'results':[],'coverage':[]}
        text=generate(report,[0,1],'codex');self.assertIn('Investigate; do not automatically patch',text);self.assertNotIn('``` malicious',text);self.assertNotIn('"rule": "legitimate"',text)
    def test_compare_never_infers_resolution(self):
        old={'findings':[{'tool':'a','identity':'x','rule':'R','location':'a.py'},{'tool':'a','rule':'R2'}],'results':[{'tool':'a','execution_state':'COMPLETED','version':'1'}]}
        new={'findings':[],'results':[{'tool':'a','execution_state':'FAILED','version':'1'}]}
        result=compare(old,new);self.assertEqual(result['rows'][0]['state'],'INCONCLUSIVE');self.assertEqual(result['unidentified_before'],1)
    def test_compare_absent_complete(self):
        old={'findings':[{'tool':'a','identity':'x'}],'results':[{'tool':'a','execution_state':'COMPLETED','version':'1'}]};new={'findings':[],'results':old['results']};self.assertEqual(compare(old,new)['rows'][0]['state'],'NOT_OBSERVED_REQUIRES_REVIEW')

class StorageTests(unittest.TestCase):
    def test_worker_runs_real_source_scan_below_previous_limit(self):
        from local.worker import run
        with tempfile.TemporaryDirectory() as t:
            base=pathlib.Path(t); repo=base/'repo'; repo.mkdir(); job=base/'job'; job.mkdir()
            (repo/'sample.py').write_text('def review(value):\n    return eval(value)\n')
            f.write(job/'request.json',{'config':{'repo':str(repo),'environment':'local'},'kind':'folder','tools':['frisq','semgrep'],'label':'Low storage test'})
            request=f.read(job/'request.json');request['config']['min_free_mib']={'semgrep':3000};f.write(job/'request.json',request)
            with patch.object(f.shutil,'disk_usage',return_value=type('D',(),{'free':2*1024**3})()):
                self.assertEqual(run(job),'PARTIAL')
            report=f.read(job/'report.json');results={r['tool']:r for r in report['results']}
            self.assertEqual(results['frisq']['execution_state'],'COMPLETED')
            self.assertTrue(results['frisq']['findings'])
            self.assertEqual(results['semgrep']['execution_state'],'NOT_RUN')
            self.assertIn('configured minimum 3000 MiB',results['semgrep']['reason'])
            self.assertEqual(report['gate']['decision'],'REQUIRES_VERIFICATION')
            self.assertIn('2048 MiB',(job/'events.jsonl').read_text())
    def test_trivy_cache_volume_checked_separately(self):
        with tempfile.TemporaryDirectory() as t:
            base=pathlib.Path(t); cache=base/'cache';cache.mkdir(); work=base/'work';work.mkdir()
            def usage(path):return type('D',(),{'free':0 if path==cache else 1024**3})()
            with patch.object(f,'trivy_cache',return_value=cache),patch.object(f.shutil,'disk_usage',side_effect=usage):
                self.assertIn('Trivy cache',f.disk_check('trivy',work,{}))
                self.assertIsNone(f.disk_check('frisq',work,{}))
    def test_disk_full_error_not_passed(self):
        import errno
        result=f.adapter_error('trivy',OSError(errno.ENOSPC,'test'))
        self.assertEqual(result['execution_state'],'FAILED');self.assertIn('Disk full',result['reason'])

class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);base=pathlib.Path(self.temp.name);self.repo=base/'repo';self.repo.mkdir();(self.repo/'sample.py').write_text('def review(value):\n    return eval(value)\n');self.state=base/'state';self.service=Service(self.state);self.server=Server(self.service,'a'*64);self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start();self.addCleanup(self.stop);self.base='http://127.0.0.1:'+str(self.server.server_port)+'/api/local';self.key='k'*43
    def stop(self):
        if self.service.active and self.service.active[1].poll() is None:
            (self.service.active[0]/'cancel').touch();self.service.active[1].wait(timeout=20)
        self.server.shutdown();self.server.server_close();self.thread.join(timeout=5)
    def http(self,path,body=None,key=None,token='a'*64,method=None,host=None):
        h={'Authorization':'Bearer '+(key or self.key),'X-FRISQ-Bridge-Token':token,'Content-Type':'application/json'}
        if host:h['Host']=host
        q=urllib.request.Request(self.base+path,data=None if body is None else json.dumps(body).encode(),headers=h,method=method or ('POST' if body is not None else 'GET'))
        try:
            with urllib.request.urlopen(q,timeout=10) as r:return r.status,json.load(r)
        except urllib.error.HTTPError as e:
            with e:
                return e.code,json.load(e)
    def config(self):return {'kind':'folder','target':str(self.repo),'label':'Synthetic local project','environment':'local','origin':'','authorized':True,'tools':['frisq'],'advanced':{}}
    def wait(self,id):
        end=time.monotonic()+15
        while time.monotonic()<end:
            code,detail=self.http('/jobs/'+id);self.assertEqual(code,200)
            if detail['job']['state'] not in ('RUNNING','CANCELLING'):return detail
            time.sleep(.1)
        self.fail('Audit did not finish')
    def test_direct_auth_and_scope(self):
        self.assertEqual(self.http('/status',token='bad')[0],403);self.assertEqual(self.http('/status',key='short')[0],401);self.assertEqual(self.http('/status',host='evil.test')[0],403);self.assertEqual(self.http('/status')[1]['local'],True)
        cfg=self.config();cfg['authorized']=False;self.assertEqual(self.http('/jobs',cfg)[0],400)
        cfg=self.config();cfg['target']=str(self.state);self.assertEqual(self.http('/jobs',cfg)[0],400)
        cfg=self.config();cfg['kind']='github';cfg['target']='https://example.test/repo';self.assertEqual(self.http('/jobs',cfg)[0],400)
    def test_saved_project_edit_and_workspace_isolation(self):
        code,p=self.http('/projects',self.config());self.assertEqual(code,200);id=p['id'].split(':')[1];self.assertEqual(self.http('/projects/'+id,key='q'*43)[0],404);cfg=self.config();cfg['label']='Edited';self.assertEqual(self.http('/projects/'+id,cfg)[0],200);self.assertEqual(self.http('/projects/'+id)[1]['label'],'Edited');self.assertEqual(self.http('/projects/'+id,method='DELETE')[0],200)
    def test_real_source_audit_prompt_and_verification(self):
        code,j=self.http('/jobs',self.config());self.assertEqual(code,200);id=j['id'];d=self.wait(id);self.assertEqual(d['job']['state'],'COMPLETED');r=d['report'];self.assertEqual(len(r['coverage']),20);self.assertEqual(r['gate']['decision'],'REQUIRES_VERIFICATION');self.assertTrue(r['findings']);self.assertEqual(r['findings'][0]['classification'],'POTENTIAL_FINDING');self.assertEqual(self.http('/jobs/'+id,key='q'*43)[0],404);self.assertTrue(d['events']);self.assertEqual(len(r['results']),8)
        code,p=self.http('/jobs/'+id+'/prompt',{'indices':[0],'assistant':'codex','include_checks':True});self.assertEqual(code,200);self.assertIn('A — Act as',p['prompt']);self.assertIn('POTENTIAL_FINDING',p['prompt'])
        self.assertEqual(self.http('/jobs/'+id+'/verify',{'authorized':False})[0],400);(self.repo/'sample.py').write_text('def review(value):\n    return str(value)\n');code,j2=self.http('/jobs/'+id+'/verify',{'authorized':True});self.assertEqual(code,200);d2=self.wait(j2['id']);self.assertFalse(d2['report']['findings']);self.assertEqual(d2['report']['gate']['decision'],'REQUIRES_VERIFICATION');self.assertEqual(self.http('/jobs/'+j2['id']+'/compare')[0],200)
    def test_runtime_source_skipped(self):
        cfg=self.config();cfg.update(kind='runtime',target='http://127.0.0.1:3000',tools=['frisq','playwright']);code,j=self.http('/jobs',cfg);self.assertEqual(code,200);r=self.wait(j['id'])['report'];self.assertEqual(r['audit_status'],'PARTIAL');self.assertEqual(r['results'][0]['execution_state'],'NOT_RUN');self.assertEqual(r['gate']['decision'],'REQUIRES_VERIFICATION')

if __name__=='__main__':unittest.main()
