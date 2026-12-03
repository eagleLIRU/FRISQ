"""Readiness reports preconditions; never claims a scan completed."""
import unittest
from unittest.mock import patch
import frisq_central as f

class ReadinessTests(unittest.TestCase):
    def cfg(self):
        return {'repo':str(f.pathlib.Path(__file__).parent),'environment':'local','origin':'', 'checks':[], 'journeys':[],'trivy_max_db_age_hours':None}
    def test_missing_tools_are_not_success(self):
        with patch.object(f,'resolve',return_value=None),patch.object(f,'disk_check',return_value=None):
            result=f.readiness(self.cfg(),'gitleaks')
        self.assertEqual(result['results'][1]['readiness'],'UNAVAILABLE')
        self.assertFalse(any(r['readiness']=='PASSED' for r in result['results']))
    def test_missing_runtime_setup_is_visible(self):
        with patch.object(f,'browser_python',return_value=None),patch.object(f,'disk_check',return_value=None):
            rows=f.readiness(self.cfg(),'playwright')['results']
        self.assertEqual([x['readiness'] for x in rows],['UNCONFIGURED','UNCONFIGURED'])
        self.assertTrue(all(x['reasons'] for x in rows))
    def test_missing_trivy_freshness_is_unverified(self):
        with patch.object(f,'resolve',return_value='/scanner/trivy'),patch.object(f,'version',return_value='0.70.0'),patch.object(f,'version_supported',return_value=True),patch.object(f,'trivy_database',return_value={'status':'UNVERIFIED'}),patch.object(f,'disk_check',return_value=None):
            row=f.readiness(self.cfg(),'trivy')['results'][0]
        self.assertEqual(row['readiness'],'UNVERIFIED')

if __name__=='__main__': unittest.main()
