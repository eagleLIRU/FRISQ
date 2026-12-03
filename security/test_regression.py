"""Synthetic regression cases. Mocked scanner outputs are not real scanner runs."""
import unittest, tempfile, pathlib, json, datetime as dt, os
from unittest.mock import patch
import frisq_central as f

NOW='2026-11-28T00:00:00+00:00'

def policy(**extra):
    return {'requirements':[dict(id='SUPPLY-01',mandatory=True,applicability='APPLICABLE',evidence=['scan:trivy'],finding_selectors=[{'tool':'trivy','finding_type':'COMPONENT_VULNERABILITY'}],**extra)]}

def component(id='v1',**kw):
    return dict(tool='trivy',finding_type='COMPONENT_VULNERABILITY',identity=id,classification='CONFIRMED_COMPONENT_VULNERABILITY',**kw)


def fixture_checks():
    return f.validate_checks([
        {'id':'owner','kind':'authorization','control_id':'AUTHZ-01','path':'/private','token_env':'FRISQ_TEST_OWNER_TOKEN','marker_env':'FRISQ_TEST_PRIVATE_MARKER','marker_required':True,'expected_outcome':'allow','expected_status':[200]},
        {'id':'actor','kind':'authentication','path':'/me','token_env':'FRISQ_TEST_OTHER_TOKEN','marker_env':'FRISQ_TEST_ACTOR_MARKER','marker_required':True,'expected_outcome':'allow','expected_status':[200]},
        {'id':'negative','kind':'authorization','control_id':'AUTHZ-01','path':'/private','token_env':'FRISQ_TEST_OTHER_TOKEN','marker_env':'FRISQ_TEST_PRIVATE_MARKER','marker_required':False,'expected_outcome':'deny','expected_status':[403,404],'positive_control':'owner','actor_control':'actor'},
    ])

def observations(status=403, marker=False, distinct=True, actor=True):
    return {'checks':[{'id':'owner','status':'PASSED','http_status':200,'marker_observed':True}, {'id':'actor','status':'PASSED' if actor else 'FAILED','http_status':200 if actor else 401,'marker_observed':actor}, {'id':'negative','status':'PASSED' if status==403 and not marker else 'FAILED','http_status':status,'marker_observed':marker,'distinct_actor':distinct}]}

class RegressionTests(unittest.TestCase):
    def test_existing_java_home_is_added_to_scanner_environment(self):
        with tempfile.TemporaryDirectory() as t:
            home=pathlib.Path(t); binary=home/'bin'/('java.exe' if os.name=='nt' else 'java'); binary.parent.mkdir(); binary.write_bytes(b'fixture')
            with patch.dict(os.environ,{'JAVA_HOME':str(home)},clear=False):
                child=f.env()
        self.assertEqual(child['JAVA_HOME'],str(home))
        self.assertEqual(pathlib.Path(child['PATH'].split(os.pathsep)[0]),binary.parent)

    def test_zap_batch_uses_absolute_jar_with_java(self):
        with tempfile.TemporaryDirectory() as t:
            root=pathlib.Path(t); batch=root/'zap.bat'; jar=root/'zap-2.17.0.jar'; batch.write_text('fixture'); jar.write_text('fixture')
            with patch.object(f,'java_executable',return_value='java.exe'):
                args=f.zap_args(str(batch),'-version')
        self.assertEqual(args,['java.exe','-Xmx512m','-jar',str(jar),'-version'])

    def decision(self,p,findings,evidence=None):
        return f.evaluate_policy(p,{'scan:trivy':'SATISFIED'} if evidence is None else evidence,findings,NOW)
    def test_confirmed_linked_finding_blocks(self):
        self.assertEqual(self.decision(policy(),[component()])['decision'],'BLOCK')
    def test_unlinked_confirmed_not_silently_passed(self):
        p={'requirements':[{'id':'AUTHZ-01','mandatory':True,'applicability':'APPLICABLE','evidence':['auth']}]}
        self.assertEqual(self.decision(p,[component()],{'auth':'SATISFIED'})['decision'],'REQUIRES_VERIFICATION')
    def test_nonmandatory_policy_can_allow_confirmed_finding(self):
        p=policy(); p['requirements'][0]['mandatory']=False
        self.assertEqual(self.decision(p,[component()])['decision'],'PASS')
    def test_potential_not_automatically_blocked(self):
        v=component(); v['classification']='POTENTIAL_FINDING'
        self.assertEqual(self.decision(policy(),[v])['decision'],'PASS')
        self.assertEqual(self.decision(policy(require_potential_review=True),[v])['decision'],'REQUIRES_VERIFICATION')
    def test_scan_missing_requires_verification(self):
        self.assertEqual(self.decision(policy(),[],{})['decision'],'REQUIRES_VERIFICATION')
    def test_no_refs_does_not_grant_clean_pass(self):
        p=policy(); p['requirements'][0]['evidence']=[]
        self.assertEqual(self.decision(p,[])['decision'],'REQUIRES_VERIFICATION')
    def test_unrelated_exception_cannot_waive_violation(self):
        p=policy(); p['exceptions']=[dict(requirement_id='SUPPLY-01',finding_identities=['other'],authorized_by='owner',justification='fixture',expires_at='2027-01-01T00:00:00Z')]
        other=component('other'); other['tool']='unrelated'
        self.assertEqual(self.decision(p,[component(),other])['decision'],'BLOCK')
    def test_partial_exception_does_not_cover_second_violation(self):
        p=policy(); p['exceptions']=[dict(requirement_id='SUPPLY-01',finding_identities=['v1'],authorized_by='owner',justification='fixture',expires_at='2027-01-01T00:00:00Z')]
        self.assertEqual(self.decision(p,[component(),component('v2')])['decision'],'BLOCK')
        self.assertEqual(self.decision(p,[component()])['decision'],'PASS_WITH_ACCEPTED_RISK')
        self.assertEqual(self.decision(p,[component()],{})['decision'],'REQUIRES_VERIFICATION')
    def test_different_packages_same_cve(self):
        data={'SchemaVersion':2,'Results':[{'Target':'package-lock.json','Type':'npm','Vulnerabilities':[{'VulnerabilityID':'CVE-fixture','PkgName':x,'InstalledVersion':'1.0','Severity':'HIGH'} for x in ('package-a','package-b')]}]}
        findings=f.normalize('trivy',data,'.')
        self.assertEqual(len(f.deduplicate(findings)),2)
        self.assertNotEqual(findings[0]['identity'],findings[1]['identity'])
    def test_same_package_distinct_paths(self):
        data={'SchemaVersion':2,'Results':[{'Target':'package-lock.json','Vulnerabilities':[{'VulnerabilityID':'CVE-fixture','PkgName':'a','InstalledVersion':'1.0','PkgPath':x,'Severity':'HIGH'} for x in ('path-a','path-b')]}]}
        self.assertEqual(len(f.deduplicate(f.normalize('trivy',data,'.'))),2)
    def test_same_line_without_identity_kept_separate(self):
        x=f.finding('semgrep','same','HIGH','a.py','.',1)
        self.assertEqual(len(f.deduplicate([x,dict(x)])),2)
    def test_duplicate_preserves_original_occurrences(self):
        x=component(severity='HIGH',native_confidence='high'); y=component(severity='LOW',native_confidence='low')
        r=f.deduplicate([x,y])[0]; self.assertEqual(r['occurrences'],[x,y]); self.assertEqual(r['severity'],'HIGH')
    def test_zap_distinct_instances(self):
        data={'site':[{'alerts':[{'pluginid':'10001','riskcode':'2','confidence':'2','instances':[{'uri':'https://fixture.invalid/a','method':'GET'},{'uri':'https://fixture.invalid/b','method':'GET'}]}]}]}
        r=f.normalize('zap',data,'.'); self.assertEqual(len(f.deduplicate(r)),2); self.assertNotIn('fixture.invalid',json.dumps(r))
    def test_incomplete_trivy_record_is_potential(self):
        data={'SchemaVersion':2,'Results':[{'Target':'a','Vulnerabilities':[{'VulnerabilityID':'CVE-fixture','Severity':'HIGH'}]}]}
        self.assertEqual(f.normalize('trivy',data,'.')[0]['classification'],'POTENTIAL_FINDING')
    def test_rule_only_policy_cannot_hide_finding(self):
        x=component(); x['rule']='CVE-fixture'
        c={'finding_policies':[dict(tool='trivy',rule='CVE-fixture',classification='LEGITIMATE_FUNCTIONALITY',authorized_by='owner',justification='generic')]}
        self.assertEqual(f.apply_finding_policies([x],c)[0]['classification'],'CONFIRMED_COMPONENT_VULNERABILITY')
    def test_healthy_denial_satisfied(self):
        r=f.finalize_assertions(observations(),fixture_checks()); self.assertEqual(r['checks'][-1]['outcome'],'SATISFIED')
    def test_actual_disclosure_confirmed(self):
        r=f.finalize_assertions(observations(200,True),fixture_checks()); self.assertEqual(r['checks'][-1]['outcome'],'VIOLATED'); self.assertEqual(len(r['findings']),1)
    def test_server_error_not_vulnerability(self):
        r=f.finalize_assertions(observations(500,False),fixture_checks()); self.assertEqual(r['checks'][-1]['outcome'],'INCONCLUSIVE'); self.assertFalse(r['findings'])
    def test_login_page_not_proof_of_disclosure(self):
        r=f.finalize_assertions(observations(200,False),fixture_checks()); self.assertEqual(r['checks'][-1]['outcome'],'INCONCLUSIVE'); self.assertFalse(r['findings'])
    def test_same_credentials_not_proof(self):
        r=f.finalize_assertions(observations(200,True,distinct=False),fixture_checks()); self.assertEqual(r['checks'][-1]['outcome'],'INCONCLUSIVE'); self.assertFalse(r['findings'])
    def test_expired_negative_actor_not_proof(self):
        r=f.finalize_assertions(observations(200,True,actor=False),fixture_checks()); self.assertEqual(r['checks'][-1]['outcome'],'INCONCLUSIVE'); self.assertFalse(r['findings'])
    def test_missing_checks_not_clean(self):
        r=f.finalize_assertions({'checks':[]},fixture_checks()); self.assertEqual(r['status'],'UNVERIFIED'); self.assertEqual(len(r['checks']),3)
    def test_invalid_policy_selector(self):
        p=policy(); p['requirements'][0]['finding_selectors']=[{}]
        with self.assertRaises(ValueError): self.decision(p,[])
    def test_fresh_stale_and_unknown_db(self):
        metadata={'VulnerabilityDB':{'Version':2,'UpdatedAt':'2026-11-27T22:00:00Z','NextUpdate':'2026-11-28T04:00:00Z'}}
        with patch.object(f,'capture',return_value=(0,json.dumps(metadata))),patch.object(f,'now',return_value=NOW):
            self.assertEqual(f.trivy_database('trivy','.',{'trivy_max_db_age_hours':3})['status'],'FRESH')
            self.assertEqual(f.trivy_database('trivy','.',{'trivy_max_db_age_hours':1})['status'],'STALE')
            self.assertEqual(f.trivy_database('trivy','.',{})['status'],'UNVERIFIED')
        with patch.object(f,'capture',return_value=(1,'')):
            self.assertEqual(f.trivy_database('trivy','.',{'trivy_max_db_age_hours':3})['status'],'UNVERIFIED')
    def test_zap_warning_preserves_report(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=pathlib.Path(tmp)
            def execute(*args):
                (p/'zap-report.json').write_text(json.dumps({'site':[{'alerts':[{'pluginid':'100','riskcode':'2','confidence':'2'}]}]}));return 2,None
            c={'origin':'http://127.0.0.1:3000','environment':'local','allow_zap_spider':True,'repo':tmp}
            with patch.object(f,'java_version',return_value=21),patch.object(f,'zap_launcher',return_value='zap'),patch.object(f,'execute',side_effect=execute),patch.object(f,'version',return_value='2.17.0'):
                r=f.zap(c,p)
            self.assertEqual(r['execution_state'],'PARTIAL'); self.assertEqual(len(r['findings']),1)
    def test_multiple_requirements_aggregate_control(self):
        p={'requirements':[{'id':'AUTHZ-01','requirement_id':'AUTHZ-01.read','mandatory':True,'applicability':'APPLICABLE','evidence':['read'],'coverage_complete':True},{'id':'AUTHZ-01','requirement_id':'AUTHZ-01.write','mandatory':True,'applicability':'APPLICABLE','evidence':['write'],'coverage_complete':True}]}
        r=self.decision(p,[],{'read':'SATISFIED'}); self.assertEqual(r['decision'],'REQUIRES_VERIFICATION')
        self.assertEqual(next(c['status'] for c in f.control_coverage(r['requirements']) if c['control']=='AUTHZ-01'),'PARTIALLY_VERIFIED')
        r=self.decision(p,[],{'read':'SATISFIED','write':'SATISFIED'}); self.assertEqual(r['decision'],'PASS')
        self.assertEqual(next(c['status'] for c in f.control_coverage(r['requirements']) if c['control']=='AUTHZ-01'),'VERIFIED')
    def test_one_limited_check_not_full_control(self):
        r=self.decision(policy(),[])
        self.assertEqual(next(c['status'] for c in f.control_coverage(r['requirements']) if c['control']=='SUPPLY-01'),'PARTIALLY_VERIFIED')
    def test_owner_evidence_expiry_and_provenance(self):
        row={'id':'manual:backup','status':'SATISFIED','authorized_by':'owner','evidence_reference':'restore-log-1','reviewed_at':'2026-11-27T00:00:00Z','expires_at':'2026-11-29T00:00:00Z','commit':'a'*40}
        with patch.object(f,'now',return_value=NOW):
            result=f.owner_evidence({'manual_evidence':[row]},'a'*40)['manual:backup']; self.assertEqual(result['status'],'SATISFIED'); self.assertEqual(result['type'],'OWNER_ATTESTED')
            self.assertEqual(f.owner_evidence({'manual_evidence':[row]},'b'*40)['manual:backup']['status'],'UNVERIFIED')
            self.assertEqual(f.owner_evidence({'manual_evidence':[dict(row,expires_at='2026-11-27T12:00:00Z')]},'a'*40)['manual:backup']['status'],'UNVERIFIED')
    def test_unapproved_policy_does_not_pass_gate(self):
        with tempfile.TemporaryDirectory() as t,patch.object(f,'capture',return_value=(1,'')),patch.object(f,'engine',return_value=pathlib.Path(t)/'missing'):
            c={'environment':'local','policy':{'requirements':[{'id':'PAY-01','mandatory':True,'applicability':'NOT_APPLICABLE','reason':'no payments'}]}}
            self.assertEqual(f.gate(t,c,[],pathlib.Path(t))['decision'],'REQUIRES_VERIFICATION')
    def test_zap_active_requires_explicit_scope_approval(self):
        c={'origin':'http://127.0.0.1:3000','environment':'local','allow_zap_spider':True,'zap_profile':'active','repo':'.','supported_versions':{'zap':['2.17.0']}}
        with patch.object(f,'java_version',return_value=21),patch.object(f,'zap_launcher',return_value='zap'),patch.object(f,'version',return_value='2.17.0'),patch.object(f,'execute') as run:
            self.assertEqual(f.zap(c,None)['execution_state'],'NOT_RUN'); run.assert_not_called()
    def test_zap_active_plan_is_bounded_and_not_claimed_verified(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t); c={'origin':'http://127.0.0.1:3000','environment':'local','allow_zap_spider':True,'zap_profile':'active','repo':'.','supported_versions':{'zap':['2.17.0']},'allow_zap_active':True,'runtime_isolated':True,'egress_restricted':True}
            def execute(*args):
                plan=json.loads((p/'zap-plan.yaml').read_text()); active=next(j for j in plan['jobs'] if j['type']=='activeScan'); self.assertEqual(active['parameters']['context'],'frisq'); self.assertEqual(active['parameters']['maxScanDurationInMins'],3)
                (p/'zap-report.json').write_text('{"site":[]}'); return 0,None
            with patch.object(f,'java_version',return_value=21),patch.object(f,'zap_launcher',return_value='zap'),patch.object(f,'version',return_value='2.17.0'),patch.object(f,'execute',side_effect=execute):
                r=f.zap(c,p); self.assertEqual(r['execution_state'],'PARTIAL'); self.assertEqual(r['coverage']['active_scan_completion'],'UNVERIFIED')
    def test_actual_disclosure_in_error_response_is_still_disclosure(self):
        for status in (403,500):
            r=f.finalize_assertions(observations(status,True),fixture_checks())
            self.assertEqual(r['checks'][-1]['outcome'],'VIOLATED')
    def test_exact_owner_evidence_can_confirm_secret_without_inventing_exploit(self):
        item={'tool':'gitleaks-dir','rule':'privileged','identity':'fixture-secret','finding_type':'SECRET_EXPOSURE','classification':'POTENTIAL_FINDING'}
        c={'finding_policies':[{'tool':'gitleaks-dir','rule':'privileged','identity':'fixture-secret','classification':'CONFIRMED_SECRET_EXPOSURE','authorized_by':'owner','justification':'privilege verified','evidence_reference':'fixture-privileges'}]}
        result=f.apply_finding_policies([item],c)[0]; self.assertEqual(result['classification'],'CONFIRMED_SECRET_EXPOSURE'); self.assertEqual(result['original_classification'],'POTENTIAL_FINDING')
    def test_trivy_no_reported_targets_is_partial_not_clean(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t)
            def execute(*args):
                (p/'trivy.json').write_text('{"SchemaVersion":2}'); return 0,None
            with patch.object(f,'resolve',return_value='fake'),patch.object(f,'version',return_value='0.70.0'),patch.object(f,'execute',side_effect=execute),patch.object(f,'trivy_database',return_value={'status':'FRESH'}):
                r=f.run_scan('trivy',t,p,{})
            self.assertEqual(r['status'],'PARTIAL')
    def test_raw_test_marker_not_in_scanner_env(self):
        with patch.dict('os.environ',{'FRISQ_TEST_MARKER':'synthetic'}): self.assertNotIn('FRISQ_TEST_MARKER',f.env())

if __name__=='__main__': unittest.main()
