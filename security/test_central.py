import unittest, tempfile, pathlib, json, os
from unittest.mock import patch
import frisq_central as f
class CentralTests(unittest.TestCase):
    def test_finding_confidence_distinguishes_confirmed_and_potential(self):
        secret=f.normalize('gitleaks',[{'RuleID':'aws','File':'a','StartLine':2}],'.')[0]
        code=f.normalize('semgrep',{'results':[{'check_id':'eval','path':'a.py','extra':{'severity':'ERROR'}}]},'.')[0]
        self.assertEqual(secret['classification'],'POTENTIAL_FINDING')
        self.assertEqual(code['classification'],'POTENTIAL_FINDING')

    def test_duplicate_findings_are_consolidated_with_scanner_evidence(self):
        findings=[
            {'tool':'semgrep','rule':'unsafe-eval','severity':'HIGH','location':'app.py','line':4,'status':'REVIEW_REQUIRED','classification':'POTENTIAL_FINDING'},
            {'tool':'frisq','rule':'unsafe-eval','severity':'MEDIUM','location':'app.py','line':4,'status':'REVIEW_REQUIRED','classification':'POTENTIAL_FINDING'},
        ]
        deduped=f.deduplicate(findings)
        self.assertEqual(len(deduped),2)
        self.assertEqual({x['severity'] for x in deduped},{'HIGH','MEDIUM'})

    def test_matching_finding_identity_correlates_without_losing_evidence(self):
        findings=[
            {'tool':'semgrep','rule':'unsafe-eval','severity':'HIGH','location':'app.py','line':4,'status':'REVIEW_REQUIRED','classification':'POTENTIAL_FINDING','identity':'issue-1'},
            {'tool':'playwright','rule':'auth-test','severity':'HIGH','location':'endpoint','line':None,'status':'REVIEW_REQUIRED','classification':'CONFIRMED_VULNERABILITY','identity':'issue-1'},
        ]
        deduped=f.deduplicate(findings)
        self.assertEqual(len(deduped),1)
        self.assertEqual(deduped[0]['evidence_tools'],['playwright','semgrep'])
        self.assertEqual(deduped[0]['classification'],'CONFIRMED_VULNERABILITY')
        self.assertEqual(deduped[0]['severity'],'HIGH')

    def test_summary_never_counts_unverified_as_passed(self):
        results=[
            {'tool':'gitleaks','status':'PASSED','checks':[{'id':'secrets','status':'PASSED'}],'findings':[]},
            {'tool':'trivy','status':'EXECUTION_FAILED','findings':[]},
            {'tool':'playwright','status':'UNVERIFIED','checks':[{'id':'auth','status':'UNVERIFIED'}],'findings':[]},
        ]
        summary=f.summarize(results,[])
        self.assertEqual(summary['passed_checks'],1)
        self.assertEqual(summary['failed_scanners'],1)
        self.assertEqual(summary['unverified_checks'],1)

    def test_generated_directories_are_excluded(self):
        self.assertTrue({'node_modules','.next','dist','build','coverage','.venv','.cache','.turbo'}.issubset(set(f.SKIP)))

    def test_configurable_permission_check_validation(self):
        check={'id':'other-user-cannot-read','kind':'database_permission','path':'/rest/v1/private','method':'GET','token_env':'FRISQ_TEST_OTHER_TOKEN','expected_status':[401,403,404]}
        self.assertEqual(f.validate_checks([check])[0]['id'],'other-user-cannot-read')
        with self.assertRaises(ValueError):
            f.validate_checks([dict(check,method='DELETE')])

    def test_secret_redaction(self):
        data=[{'RuleID':'test','File':'test.env','StartLine':1,'Secret':'SENSITIVE_TEST','Match':'SENSITIVE_TEST'}]
        self.assertNotIn('SENSITIVE_TEST',json.dumps(f.normalize('gitleaks',data,'.')))
    def test_gitleaks_detection(self):
        self.assertEqual(f.normalize('gitleaks',[{'RuleID':'aws','File':'a','StartLine':2}],'.')[0]['severity'],'HIGH')
    def test_semgrep_detection(self):
        self.assertEqual(len(f.normalize('semgrep',{'results':[{'check_id':'eval','path':'a.py','extra':{'severity':'ERROR','lines':'private'}}]},'.')),1)
    def test_trivy_detection(self):
        d={'SchemaVersion':2,'Results':[{'Target':'package-lock.json','Vulnerabilities':[{'VulnerabilityID':'CVE-2020-1','Severity':'HIGH'}],'Secrets':[{'RuleID':'key','Severity':'CRITICAL','Match':'private'}]}]}
        self.assertEqual(len(f.normalize('trivy',d,'.')),2)
        self.assertNotIn('private',json.dumps(f.normalize('trivy',d,'.')))
    def test_invalid_schema(self):
        with self.assertRaises(ValueError): f.normalize('gitleaks',{},'.')
    def test_scope(self):
        for x in ['https://user:pass@host','https://host/x','https://host?key=1','http://example.org']:
            with self.assertRaises(ValueError): f.origin(x)
        self.assertEqual(f.origin('http://127.0.0.1:3000'),'http://127.0.0.1:3000')
    def test_production_no_runtime(self):
        c={'origin':'https://example.org','environment':'production','checks':[{}]}
        self.assertEqual(f.dynamic(c,None)['status'],'UNVERIFIED')
        with patch.object(f,'zap_launcher',return_value='zap'):
            self.assertEqual(f.zap(c,None)['status'],'UNVERIFIED')
    def test_missing_tool(self):
        with tempfile.TemporaryDirectory() as t, patch.object(f,'resolve',return_value=None):
            self.assertEqual(f.run_scan('gitleaks-dir',t,pathlib.Path(t),{})['status'],'EXECUTION_FAILED')
    def test_clean_scan_not_pass(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t)
            def fake(args,cwd,timeout):
                (p/'gitleaks-dir.json').write_text('[]'); return 0,None
            with patch.object(f,'resolve',return_value='fake'),patch.object(f,'version',return_value='1.0'),patch.object(f,'execute',side_effect=fake):
                self.assertEqual(f.run_scan('gitleaks-dir',t,p,{})['status'],'PASSED')

    def test_missing_scanner_is_execution_failure(self):
        with tempfile.TemporaryDirectory() as t, patch.object(f,'resolve',return_value=None):
            result=f.run_scan('trivy',t,pathlib.Path(t),{})
        self.assertEqual(result['status'],'EXECUTION_FAILED')

    def test_git_history_scan_not_run_for_non_repository(self):
        with tempfile.TemporaryDirectory() as t, patch.object(f,'resolve',return_value='fake'),patch.object(f,'version',return_value='1.0'):
            result=f.run_scan('gitleaks-git',t,pathlib.Path(t),{})
        self.assertEqual(result['execution_state'],'NOT_RUN')

    def test_unconfigured_runtime_scan_is_not_run_not_failed(self):
        result=f.dynamic({'origin':'','environment':'local','checks':[]},None)
        self.assertEqual(result['execution_state'],'NOT_RUN')

    def test_report_model_contains_deduplicated_findings_and_summary(self):
        results=[{'tool':'semgrep','status':'FINDINGS','findings':[{'tool':'semgrep','rule':'x','severity':'HIGH','location':'a.py','line':1,'status':'REVIEW_REQUIRED','classification':'POTENTIAL_FINDING'}]}]
        report=f.build_report('demo',{'environment':'local'},results,{'decision':'BLOCK'})
        self.assertEqual(report['summary']['potential_findings'],1)
        self.assertEqual(len(report['findings']),1)

    def test_semgrep_errors_make_execution_partial_not_passed(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t)
            def fake(args,cwd,timeout):
                (p/'semgrep.json').write_text(json.dumps({'results':[],'errors':[{'type':'Timeout','message':'fixture'}],'paths':{'scanned':['a.py'],'skipped':[]}})); return 0,None
            with patch.object(f,'resolve',return_value='fake'),patch.object(f,'version',return_value='1.187.0'),patch.object(f,'execute',side_effect=fake):
                result=f.run_scan('semgrep',t,p,{})
        self.assertEqual(result['execution_state'],'PARTIAL')
        self.assertNotEqual(result['status'],'PASSED')

    def test_unexpected_exit_preserves_valid_partial_findings(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t)
            def fake(args,cwd,timeout):
                (p/'semgrep.json').write_text(json.dumps({'results':[{'check_id':'fixture','path':'a.py','start':{'line':1},'extra':{'severity':'WARNING'}}],'errors':[],'paths':{'scanned':['a.py'],'skipped':[]}})); return 77,None
            with patch.object(f,'resolve',return_value='fake'),patch.object(f,'version',return_value='1.187.0'),patch.object(f,'execute',side_effect=fake):
                result=f.run_scan('semgrep',t,p,{})
        self.assertEqual(result['execution_state'],'PARTIAL')
        self.assertEqual(len(result['findings']),1)
        self.assertEqual(result['exit_code'],77)

    def test_failed_assertion_without_healthy_positive_control_is_unverified(self):
        checks=[{'id':'owner-can-read','status':'FAILED','reason':'unexpected response'}]
        configured=[{'id':'owner-can-read','kind':'authorization','positive_control':'login-healthy','expected_outcome':'allow'}]
        result=f.finalize_assertions({'tool':'playwright','status':'FINDINGS','checks':checks,'findings':[]},configured)
        self.assertEqual(result['checks'][0]['status'],'UNVERIFIED')
        self.assertEqual(result['findings'],[])

    def test_policy_can_pass_a_fully_verified_project(self):
        policy={'requirements':[{'id':'AUTHZ-01','mandatory':True,'applicability':'APPLICABLE','evidence':['authz-test']}]}
        evidence={'authz-test':'SATISFIED'}
        decision=f.evaluate_policy(policy,evidence,[],now_utc='2026-11-27T00:00:00+00:00')
        self.assertEqual(decision['decision'],'PASS')

    def test_missing_policy_requires_verification(self):
        self.assertEqual(f.evaluate_policy({}, {}, [])['decision'],'REQUIRES_VERIFICATION')

    def test_unsupported_tool_version_cannot_run_as_verified(self):
        self.assertFalse(f.version_supported('semgrep','1.187.0',{'supported_versions':{'semgrep':['1.186.0']}}))

    def test_public_identifier_policy_does_not_hide_privileged_secret(self):
        findings=[
            {'tool':'gitleaks','rule':'supabase-publishable','classification':'POTENTIAL_FINDING','identity':'public-key-1'},
            {'tool':'gitleaks','rule':'service-role','classification':'POTENTIAL_FINDING'},
        ]
        c={'finding_policies':[{'tool':'gitleaks','rule':'supabase-publishable','classification':'LEGITIMATE_FUNCTIONALITY','identity':'public-key-1','evidence_reference':'fixture-key-privileges','authorized_by':'security-owner','justification':'documented publishable browser key'}]}
        classified=f.apply_finding_policies(findings,c)
        self.assertEqual(classified[0]['classification'],'LEGITIMATE_FUNCTIONALITY')
        self.assertEqual(classified[1]['classification'],'POTENTIAL_FINDING')

    def test_missing_mandatory_evidence_requires_verification_not_block(self):
        policy={'requirements':[{'id':'AUTHZ-01','mandatory':True,'applicability':'APPLICABLE','evidence':['authz-test']}]}
        decision=f.evaluate_policy(policy,{},[],now_utc='2026-11-27T00:00:00+00:00')
        self.assertEqual(decision['decision'],'REQUIRES_VERIFICATION')

    def test_partial_control_evidence_is_not_full_verification(self):
        policy={'requirements':[{'id':'AUTHZ-01','mandatory':True,'applicability':'APPLICABLE','evidence':['positive','negative']}]}
        decision=f.evaluate_policy(policy,{'positive':'SATISFIED'},[],now_utc='2026-11-27T00:00:00+00:00')
        self.assertEqual(decision['requirements'][0]['status'],'PARTIALLY_VERIFIED')
        self.assertEqual(decision['decision'],'REQUIRES_VERIFICATION')

    def test_confirmed_mandatory_violation_blocks(self):
        policy={'requirements':[{'id':'AUTHZ-01','mandatory':True,'applicability':'APPLICABLE','evidence':['authz-test']}]}
        decision=f.evaluate_policy(policy,{'authz-test':'VIOLATED'},[],now_utc='2026-11-27T00:00:00+00:00')
        self.assertEqual(decision['decision'],'BLOCK')

    def test_valid_exception_changes_decision_but_preserves_finding(self):
        policy={'requirements':[{'id':'SUPPLY-01','mandatory':True,'applicability':'APPLICABLE','evidence':['dep-test']}],
                'exceptions':[{'requirement_id':'SUPPLY-01','finding_identities':['CVE-fixture'],'authorized_by':'security-owner','justification':'temporary mitigation','expires_at':'2027-01-01T00:00:00+00:00'}]}
        finding={'identity':'CVE-fixture','classification':'CONFIRMED_COMPONENT_VULNERABILITY','control_id':'SUPPLY-01','check_id':'dep-test'}
        decision=f.evaluate_policy(policy,{'dep-test':'VIOLATED'},[finding],now_utc='2026-11-27T00:00:00+00:00')
        self.assertEqual(decision['decision'],'PASS_WITH_ACCEPTED_RISK')
        self.assertEqual(decision['accepted_findings'],[finding])

    def test_non_applicable_requirement_does_not_block(self):
        policy={'requirements':[{'id':'PAY-01','mandatory':True,'applicability':'NOT_APPLICABLE','reason':'application has no payment capability'}]}
        self.assertEqual(f.evaluate_policy(policy,{},[],now_utc='2026-11-27T00:00:00+00:00')['decision'],'PASS')

    def test_expired_exception_cannot_authorize_release(self):
        policy={'requirements':[{'id':'SUPPLY-01','mandatory':True,'applicability':'APPLICABLE','evidence':['dep-test']}],
                'exceptions':[{'requirement_id':'SUPPLY-01','finding_identities':['CVE-fixture'],'authorized_by':'security-owner','justification':'expired','expires_at':'2025-01-01T00:00:00+00:00'}]}
        self.assertEqual(f.evaluate_policy(policy,{'dep-test':'VIOLATED'},[],now_utc='2026-11-27T00:00:00+00:00')['decision'],'BLOCK')

    def test_identical_policy_inputs_are_deterministic(self):
        policy={'requirements':[{'id':'ID-01','mandatory':True,'applicability':'APPLICABLE','evidence':['id-test']}]}
        a=f.evaluate_policy(policy,{'id-test':'SATISFIED'},[],now_utc='2026-11-27T00:00:00+00:00')
        b=f.evaluate_policy(policy,{'id-test':'SATISFIED'},[],now_utc='2026-11-27T00:00:00+00:00')
        self.assertEqual(a,b)

    def test_release_exit_code_allows_pass_and_accepted_risk(self):
        self.assertEqual(f.decision_exit_code('PASS'),0)
        self.assertEqual(f.decision_exit_code('PASS_WITH_ACCEPTED_RISK'),0)
        self.assertEqual(f.decision_exit_code('REQUIRES_VERIFICATION'),2)
        self.assertEqual(f.decision_exit_code('BLOCK'),2)

    def test_report_coverage_uses_actual_requirement_outcomes(self):
        gate={'decision':'PASS','requirements':[{'id':'AUTHZ-01','status':'SATISFIED','coverage_complete':True},{'id':'PAY-01','status':'NOT_APPLICABLE'}]}
        report=f.build_report('demo',{'environment':'local'},[],gate)
        coverage={x['control']:x['status'] for x in report['coverage']}
        self.assertEqual(coverage['AUTHZ-01'],'VERIFIED')
        self.assertEqual(coverage['PAY-01'],'NOT_APPLICABLE')
    def test_gate_fail_closed(self):
        with tempfile.TemporaryDirectory() as t, patch.object(f,'engine',return_value=pathlib.Path(t)/'missing'),patch.object(f,'capture',return_value=(1,'')):
            self.assertEqual(f.gate(t,{'environment':'local'},[],pathlib.Path(t))['decision'],'REQUIRES_VERIFICATION')
    def test_env_filter(self):
        with patch.dict(os.environ,{'FRISQ_TEST_TOKEN':'dummy','MY_API_KEY':'dummy'}):
            self.assertNotIn('MY_API_KEY',f.env()); self.assertNotIn('FRISQ_TEST_TOKEN',f.env())
    def test_timeout(self):
        import sys
        rc,err=f.execute([sys.executable,'-c','import time;time.sleep(5)'],'.',0.05)
        self.assertEqual(err,'timeout')
    def test_low_storage(self):
        with tempfile.TemporaryDirectory() as t, patch.object(f.shutil,'disk_usage',return_value=type('D',(),{'free':1})()):
            self.assertIsNone(f.disk_check('frisq',t,{}))
            self.assertIn('configured minimum 2 MiB',f.disk_check('semgrep',t,{'min_free_mib':{'semgrep':2}}))
            self.assertIsNone(f.disk_check('frisq',t,{'min_free_mib':{'semgrep':2}}))
    def test_zero_storage(self):
        with tempfile.TemporaryDirectory() as t, patch.object(f.shutil,'disk_usage',return_value=type('D',(),{'free':0})()):
            self.assertIn('no free bytes',f.disk_check('frisq',t,{}))
    def test_invalid_storage_policy(self):
        for value in ({'unknown':1},{'trivy':-1},{'trivy':True},[]):
            with self.assertRaises(ValueError): f.validate_disk_limits(value)
    def test_bad_config(self):
        with self.assertRaises(ValueError): f.config('../escape')
if __name__=='__main__': unittest.main()
