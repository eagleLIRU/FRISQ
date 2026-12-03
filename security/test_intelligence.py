"""Controlled positive and negative fixtures for the deterministic discovery layer."""
import pathlib
import sys
import tempfile
import unittest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from local.intelligence import (analyse, build_knowledge, clean_answers,
                                discover_source, plan_tests, parse_owner_expectations, LEVELS)
from local.service import checked_config

class IntelligenceTests(unittest.TestCase):
    def test_questions_optional(self):
        self.assertEqual(clean_answers(None), ['']*6)
        self.assertEqual(clean_answers(['Purpose', '', '', '', '', '']), ['Purpose','','','','',''])
        with self.assertRaises(ValueError):clean_answers(['wrong length'])

    def test_secrets_rejected(self):
        for value in ['password: my-secret', 'api_key=anything', 'access_token: abc']:
            with self.subTest(value=value), self.assertRaises(ValueError):
                clean_answers([value]+['']*5)

    def test_source_routes_are_evidence_not_correctness(self):
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory)
            (root/'app.tsx').write_text('''<Route path="/login" /><a href="/docs">Docs</a>''')
            result=discover_source(root)
            self.assertEqual(result['routes'], ['/login','/docs'])
            knowledge=build_knowledge({'understanding':['']*6},result)
            self.assertEqual(knowledge['levels']['verification']['status'],'UNKNOWN')
            self.assertEqual(knowledge['levels']['structural']['status'],'PARTIAL')
            self.assertTrue(knowledge['objective_locked'])
            self.assertEqual(plan_tests(knowledge)[0]['verification'],'REACHABILITY_ONLY')

    def test_no_secrets_folder_or_giant_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory)
            (root/'node_modules').mkdir()
            (root/'node_modules'/'hidden.tsx').write_text('<Route path="/private"/>')
            (root/'huge.tsx').write_text('<Route path="/huge"/>'+'x'*140000)
            self.assertEqual(discover_source(root)['routes'],[])

    def test_observed_is_not_automatically_approved(self):
        browser={'pages':[{'path':'/','status':'OBSERVED','title':'Sign in','headings':['Account'], 'links':[], 'forms':[{'method':'post'}]}], 'limitations':[]}
        knowledge=build_knowledge({'understanding':['']*6},browser=browser)
        self.assertIn('authentication',knowledge['features'])
        self.assertIn('forms',knowledge['features'])
        self.assertEqual(knowledge['levels']['verification']['status'],'UNKNOWN')
        self.assertFalse(knowledge['requirements'])

    def test_objective_from_owner_kept(self):
        answers=['Purpose','','','','','Verify account access']
        model=build_knowledge({'understanding':answers})
        self.assertEqual(model['objective'],'Verify account access')
        self.assertEqual(model['requirements'][-1]['status'],'UNVERIFIED_EXPECTATION')
        self.assertEqual(set(model['levels']), set(LEVELS))

    def test_no_browser_without_explicit_request(self):
        result=analyse({'understanding':['']*6,'origin':'http://127.0.0.1:3'})
        self.assertEqual(result['verification_status'],'UNVERIFIED')
        self.assertEqual(result['knowledge']['browser']['pages'],[])

    def test_explicit_expectations_only(self):
        accepted=parse_owner_expectations(['']*3+['On /login show "Sign in"\nOn /admin hide "Secret"\nThe login should work']+['']*2)
        self.assertEqual(len(accepted),2)
        self.assertEqual(accepted[0]['expected_text'],'Sign in')
        self.assertEqual(accepted[1]['action'],'hide')
        self.assertEqual(accepted[0]['oracle_source'],'owner answer 4')

    def test_configuration_compatibility(self):
        with tempfile.TemporaryDirectory() as directory:
            c=checked_config({'understanding':['Purpose','','','','','Objective'], 'intelligence_enabled':True},pathlib.Path(directory))
            self.assertTrue(c['intelligence_enabled'])
            self.assertEqual(c['understanding'][5],'Objective')
            with self.assertRaises(ValueError):checked_config({'intelligence_enabled':'true'},pathlib.Path(directory))

if __name__=='__main__':unittest.main()
