"""Application Audit payloads, local service routing and saved target identity.
All remote addresses are synthetic. No network requests or browser writes are made.
"""
import pathlib
import tempfile
import unittest
from unittest.mock import patch
from local.service import Service
import frisq_central as f


class TargetWiringTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = pathlib.Path(self.temp.name)
        self.repo = self.root / 'project'
        self.repo.mkdir()
        (self.repo / 'main.py').write_text('print("fixture")', encoding='utf8')
        self.service = Service(self.root / 'state')
        self.ws = self.service.workspace('x'*43)

    def body(self, mode='online', **overrides):
        base = {'kind':'runtime','target':'https://example.com','origin':'https://example.com',
                'label':'Fixture','environment':'production','authorized':True,'tools':[],
                'advanced':{'target_mode':mode,'intelligence_enabled':True,'public_discovery_enabled':mode=='online',
                            'audit_objective':'Full End-to-End Audit','audit_instructions':'Inspect the login page.',
                            'understanding':['Fixture purpose','','','','','']}}
        base.update(overrides)
        return base

    def test_online_production_routes_start_save_and_preview_without_network(self):
        body = self.body()
        with patch('local.public_discovery.discover_public') as net, patch('local.service.subprocess.Popen') as worker:
            worker.return_value.poll.return_value = 0
            preview = self.service.route(self.ws,'POST','/intelligence/preview',body)
            self.assertEqual(preview['knowledge']['audit_objective'],'Full End-to-End Audit')
            self.assertEqual(preview['knowledge']['understanding'][0],'Fixture purpose')
            saved = self.service.route(self.ws,'POST','/projects',body)
            result = self.service.route(self.ws,'POST','/jobs',body)
            snap = f.read(self.ws/'jobs'/result['id']/'request.json')
            self.assertEqual(snap['target'],'https://example.com')
            self.assertEqual(snap['config']['origin'],'https://example.com')
            self.assertEqual(snap['config']['target_mode'],'online')
            self.assertTrue(snap['config']['public_discovery_enabled'])
            self.assertEqual(snap['tools'],[])
            net.assert_not_called()
            worker.assert_called_once()
            stored = self.service.route(self.ws,'GET','/projects/'+saved['id'].split(':')[1],None)
            self.assertEqual(stored['config']['target_mode'],'online')
            registered = self.service.prepare(self.ws,{'kind':'registered','target':saved['id'],'authorized':True})
            self.assertEqual(registered['target'],snap['target'])
            self.assertEqual(registered['config']['target_mode'],'online')

    def test_online_staging_uses_runtime_tools_and_safety_flags(self):
        body = self.body(environment='staging',tools=['playwright','playwright-journeys','zap'])
        body['advanced'].update(public_discovery_enabled=False,runtime_isolated=True,egress_restricted=True,visible_browser=True)
        snap = self.service.prepare(self.ws,body)
        self.assertEqual(snap['config']['environment'],'staging')
        self.assertEqual(snap['config']['origin'],'https://example.com')
        self.assertEqual(snap['tools'],body['tools'])
        self.assertTrue(snap['config']['visible_browser'])
        self.assertFalse(snap['config']['public_discovery_enabled'])

    def test_folder_target_preserves_optional_origin(self):
        body = self.body('folder',kind='folder',target=str(self.repo),origin='http://localhost:3000',environment='local',tools=['frisq','playwright'])
        snap = self.service.prepare(self.ws,body)
        self.assertEqual(snap['kind'],'folder')
        self.assertEqual(snap['target'],str(self.repo.resolve()))
        self.assertEqual(snap['config']['origin'],'http://localhost:3000')
        self.assertEqual(snap['config']['target_mode'],'folder')

    def test_local_running_target_with_source_retains_runtime_identity(self):
        body = self.body('runtime',kind='folder',target=str(self.repo),origin='http://127.0.0.1:3000',environment='local',tools=['frisq','playwright'])
        saved = self.service.save(self.ws,body)
        registered = self.service.prepare(self.ws,{'kind':'registered','target':saved['id'],'authorized':True})
        self.assertEqual(registered['kind'],'folder')
        self.assertEqual(registered['config']['target_mode'],'runtime')
        self.assertEqual(registered['config']['origin'],'http://127.0.0.1:3000')
        self.assertEqual(registered['config']['repo'],str(self.repo.resolve()))

    def test_local_running_target_without_source(self):
        body = self.body('runtime',target='http://127.0.0.1:3000',origin='http://127.0.0.1:3000',environment='local',tools=['playwright'])
        snap = self.service.prepare(self.ws,body)
        self.assertEqual(snap['kind'],'runtime')
        self.assertIsNone(snap['config']['repo'])
        self.assertEqual(snap['config']['target_mode'],'runtime')
        self.assertEqual(snap['config']['origin'],'http://127.0.0.1:3000')

    def test_github_target_keeps_repository_separate_from_runtime_origin(self):
        body = self.body('github',kind='github',target='https://github.com/owner/repo',origin='',environment='local',tools=['frisq'])
        snap = self.service.prepare(self.ws,body)
        self.assertEqual(snap['target'],'https://github.com/owner/repo')
        self.assertEqual(snap['config']['origin'],'')

    def test_inconsistent_target_type_is_rejected(self):
        for mode,kind,target,origin,env in (
            ('online','folder',str(self.repo),'https://example.com','staging'),
            ('online','runtime','http://localhost:3000','http://localhost:3000','local'),
            ('runtime','folder',str(self.repo),'','local'),
            ('github','folder',str(self.repo),'','local'),
            ('unsupported','runtime','https://example.com','https://example.com','staging'),
        ):
            with self.subTest(mode=mode,kind=kind),self.assertRaises(ValueError):
                body=self.body(mode,kind=kind,target=target,origin=origin,environment=env)
                body['advanced']['public_discovery_enabled']=False
                self.service.prepare(self.ws,body)

    def test_authorisation_and_production_restrictions_remain_enforced(self):
        for change in ({'authorized':False},{'target':'https://user@example.com'},{'target':'https://example.com/login'},{'target':'https//example.com'}):
            with self.subTest(change=change),self.assertRaises(ValueError):
                self.service.prepare(self.ws,self.body(**change))
        body=self.body();body['advanced'].update(runtime_isolated=True,egress_restricted=True,allow_journey_mutations=True)
        with self.assertRaises(ValueError): self.service.prepare(self.ws,body)
        body=self.body();body['advanced'].update(runtime_isolated=True,egress_restricted=True,journeys=[{'id':'read','steps':[{'action':'goto','path':'/'},{'action':'expect_visible','selector':'body'}]}])
        with self.assertRaises(ValueError): self.service.prepare(self.ws,body)

    def test_legacy_saved_configs_without_target_mode_still_work(self):
        body=self.body();del body['advanced']['target_mode']
        saved=self.service.save(self.ws,body)
        snap=self.service.prepare(self.ws,{'kind':'registered','target':saved['id'],'authorized':True})
        self.assertEqual(snap['config']['origin'],'https://example.com')
        self.assertTrue(snap['config']['public_discovery_enabled'])

if __name__ == '__main__':
    unittest.main()
