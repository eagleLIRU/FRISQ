"""Conservative comparison: no identity or missing evidence means no resolution claim."""
from collections import defaultdict

def compare(old,new):
    def index(r):
        out=defaultdict(list);unidentified=0
        for x in r.get('findings',[]):
            if x.get('identity'):out[(x.get('tool'),x['identity'],x.get('component'),x.get('installed_version'))].append(x)
            else:unidentified+=1
        return out,unidentified
    a,au=index(old);b,bu=index(new)
    ar={x.get('tool'):x for x in old.get('results',[])};br={x.get('tool'):x for x in new.get('results',[])}
    rows=[]
    for k,items in a.items():
        x=items[0];y=b.get(k);before=ar.get(k[0],{});after=br.get(k[0],{})
        comparable=before.get('execution_state')==after.get('execution_state')=='COMPLETED' and before.get('version')==after.get('version') and before.get('coverage')==after.get('coverage')
        state='STILL_OBSERVED' if y else 'NOT_OBSERVED_REQUIRES_REVIEW' if comparable else 'INCONCLUSIVE'
        rows.append({'state':state,'tool':k[0],'identity':k[1],'rule':x.get('rule'),'location':x.get('location'),'classification_before':x.get('classification'),'classification_after':y[0].get('classification') if y else None})
    for k,items in b.items():
        if k not in a:
            x=items[0];rows.append({'state':'NEWLY_OBSERVED','tool':k[0],'identity':k[1],'rule':x.get('rule'),'location':x.get('location'),'classification_after':x.get('classification')})
    return {'rows':rows,'unidentified_before':au,'unidentified_after':bu,'limitations':['Absence is not proof of correction. Source changes can change identity; manually verify missing or unmatched evidence.','Comparable scanner coverage is not full application coverage.']}
