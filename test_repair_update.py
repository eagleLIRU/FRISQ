import tempfile, pathlib, unittest, hashlib
from unittest.mock import patch
import repair_update as u

class UpdateTests(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory(); self.addCleanup(self.t.cleanup)
        self.root=pathlib.Path(self.t.name); self.src=self.root/'source'; self.dst=self.root/'install'
        for root in (self.src,self.dst): (root/'security').mkdir(parents=True)
        (self.dst/'security/frisq_central.py').write_text('controller'); (self.dst/'package.json').write_text('{}')
        (self.dst/'.wrangler').mkdir(); (self.dst/'.wrangler/state').write_text('private state')
        (self.dst/'security/a.py').write_text('old'); (self.src/'security/a.py').write_text('new'); (self.src/'security/b.py').write_text('added')
        self.m=[{'path':'security/a.py','before':u.digest(self.dst/'security/a.py'),'previous_update':None,'after':u.digest(self.src/'security/a.py')},{'path':'security/b.py','before':None,'previous_update':None,'after':u.digest(self.src/'security/b.py')}]
        p=patch.object(u,'LOG',self.root/'log');p.start();self.addCleanup(p.stop)
    def test_success_and_preservation(self):
        b=u.apply(self.src,self.dst,self.m,lambda _:None)
        self.assertEqual((self.dst/'security/a.py').read_text(),'new'); self.assertEqual((b/'security/a.py').read_text(),'old'); self.assertEqual((self.dst/'.wrangler/state').read_text(),'private state')
        u.apply(self.src,self.dst,self.m,lambda _:None)
    def test_failed_verification_rolls_back(self):
        def fail(_): raise RuntimeError('fixture verification failed')
        with self.assertRaisesRegex(RuntimeError,'fixture verification failed'):u.apply(self.src,self.dst,self.m,fail)
        self.assertEqual((self.dst/'security/a.py').read_text(),'old');self.assertFalse((self.dst/'security/b.py').exists());self.assertEqual((self.dst/'.wrangler/state').read_text(),'private state')
    def test_conflicting_source_aborts(self):
        (self.dst/'security/a.py').write_text('user edits')
        with self.assertRaisesRegex(RuntimeError,'Unexpected existing file'):u.apply(self.src,self.dst,self.m,lambda _:None)
        self.assertEqual((self.dst/'security/a.py').read_text(),'user edits');self.assertFalse((self.dst/'security/b.py').exists())
    def test_tampered_payload_aborts(self):
        (self.src/'security/b.py').write_text('tampered')
        with self.assertRaisesRegex(RuntimeError,'integrity failed'):u.apply(self.src,self.dst,self.m,lambda _:None)
        self.assertEqual((self.dst/'security/a.py').read_text(),'old')
    def test_log_captures_failure(self):
        import sys
        with self.assertRaisesRegex(RuntimeError,'exit 3'):u.run('fixture',[sys.executable,'-c','import sys;print("actual error");sys.exit(3)'],self.dst)
        self.assertIn('actual error',u.LOG.read_text())
if __name__=='__main__': unittest.main()
