import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button } from '../components/Button';
import { DrillGroups } from '../components/DrillGroups';
import { Win } from '../components/win95/Chrome';
import { Tabs, TabPanel } from '../components/Tabs';
import { JsonView } from '../components/JsonView';
import { PromptEditor } from '../components/PromptEditor';
import { Terminal } from '../components/Terminal';
import { localApi, activeJob, eligibleSecurity, downloadFile, websiteLink, storeWebsiteLink, type JobDetail, type SecurityComparison, type SecurityReport, type LocalJob, type ScannerResult } from '../lib/localApi';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { useScanRunner } from '../lib/useScanRunner';
import { useReport } from '../lib/useReport';
import { api } from '../lib/api';
import { useConfig } from '../lib/config';
import { ASSISTANTS, generatePrompt, generateWebsiteEvidence, type Assistant } from '../../shared/prompts';
import type { ScanReport } from '../../shared/types';
import type { ScanMode } from '../../shared/constants';

const CONTROLS:Record<string,string>={'ID-01':'Identity','AUTHZ-01':'Authorisation','TENANT-01':'Tenant isolation','DATA-01':'Data protection','SECRETS-01':'Secrets','WEB-01':'Web security','API-01':'API security','FILE-01':'File handling','SUPPLY-01':'Supply chain','LOG-01':'Logging','BACKUP-01':'Backups','DEPLOY-01':'Deployment','PRIV-01':'Privacy','OPS-01':'Operations','EDGE-01':'Edge security','CLOUD-01':'Cloud','CHAT-01':'Messaging','AI-01':'AI','UX-01':'User experience','PAY-01':'Payments'};
const TABS=[{id:'overview',label:'Overview'},{id:'findings',label:'Findings'},{id:'controls',label:'Security controls'},{id:'browser',label:'Browser tests'},{id:'fix',label:'ART Fix Studio'},{id:'verify',label:'Verification'},{id:'log',label:'Activity'}] as const;
type Tab=typeof TABS[number]['id'];
const msg=(e:unknown)=>e instanceof Error?e.message:'Request failed.';
const tone=(s:string)=>s==='PASS'||s==='VERIFIED'||s==='PASSED'||s==='COMPLETED'?'text-ok':s==='BLOCK'||s==='VIOLATED'||s==='FAILED'||s==='EXECUTION_FAILED'?'text-bad':'text-warn';
const readable=(s:string)=>s.replaceAll('_',' ');
function Panel({title,children}:{title:string;children:ReactNode}) {return <Win title={title} icon="window" small><div className="space-y-3 p-4">{children}</div></Win>}
function State({value}:{value:string}){return <span className={`w95-tag ${tone(value)}`}>{readable(value)}</span>}
function ScannerList({results}:{results:ScannerResult[]}){return <div className="space-y-2">{results.map(r=><details className="panel p-3" key={r.tool}><summary><span>{r.tool}</span> · <State value={r.status}/></summary><p className="mt-2 text-sm">{r.reason??'No additional status reason.'}</p><p className="text-xs">Execution: {r.execution_state??'UNVERIFIED'} · Version: {r.version??'Unverified'}</p><JsonView value={r} className="mt-3 max-h-80 w95-sunk p-2"/></details>)}</div>}

function LiveEvidence({detail}:{detail:JobDetail}) {
  const latest=detail.events.at(-1);
  const scanners=['frisq','gitleaks-git','gitleaks-dir','semgrep','trivy','zap','playwright','playwright-journeys','application-intelligence'];
  // Only the elapsed-time display reads the clock, and the first value is taken when the view mounts.
  // eslint-disable-next-line react-hooks/purity
  const [clock,setClock]=useState(Date.now());
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(timer);},[]);
  const elapsed=Math.max(0,Math.floor(((activeJob(detail.job.state)?clock:latest?Date.parse(latest.timestamp):clock)-Date.parse(detail.job.created))/1000));
  const heartbeatAge=latest?Math.max(0,Math.floor((clock-Date.parse(latest.timestamp))/1000)):null;
  const planned=detail.planned_checks;
  const finished=planned?.filter(tool=>detail.checkpoint.some(r=>r.tool===tool)).length;
  const findings=detail.checkpoint.flatMap(r=>r.findings??[]);
  const running=activeJob(detail.job.state);
  return <div className="soft-live">
    <div className="soft-live-grid">
      <section className="soft-panel"><h3>Current activity</h3><strong>{latest?.message??'Waiting for the first actual scanner event…'}</strong><p className="text-xs text-dim">{latest?.tool??'Controller'} · {latest?.state??detail.job.state}</p></section>
      <section className="soft-panel"><h3>Overall progress</h3><p role="status">{planned?`${finished} of ${planned.length} planned checks recorded`:`${detail.checkpoint.length} check records`} · {elapsed}s elapsed</p>{running&&<div className="soft-live-pulse" role="progressbar" aria-label="Audit active; percentage unavailable"><span/></div>}<p className="text-xs text-dim">{heartbeatAge===null?'Awaiting first event':`Last backend event ${heartbeatAge}s ago`}{running&&heartbeatAge!==null&&heartbeatAge>15?' · no recent update; scanner may be waiting':''}. Total percentage unavailable.</p></section>
      <section className="soft-panel"><h3>Scanners</h3>{scanners.map(tool=>{const result=detail.checkpoint.find(r=>r.tool.toLowerCase()===tool);const event=detail.events.filter(e=>e.tool.toLowerCase()===tool).at(-1);return <div className="soft-scanner" key={tool}><span><span className={`frisq-status-dot ${result?'text-accent':event?.state==='RUNNING'?'text-ok':'text-faint'}`} aria-hidden/>{tool}</span><span title={result?.reason??event?.message}>{readable(result?.execution_state==='NOT_RUN'&&result.reason==='Not selected'?'NOT_SELECTED':result?.execution_state??event?.state??(planned?.includes(tool)?'PENDING':planned?'NOT_SELECTED':'Not observed'))}</span></div>})}</section>
      <section className="soft-panel"><h3>Live Findings ({findings.length})</h3>{findings.length===0?<p className="text-dim">No findings in completed check records yet.</p>:<ul>{findings.slice(-8).reverse().map((f,i)=><li className="soft-finding" key={i}><span className="soft-severity">{f.severity}</span><span>{f.rule} <small>· {readable(f.classification)}</small></span></li>)}</ul>}</section>
    </div>
  </div>;
}

function LinkedWebsite({id,origin,onReport}:{id:string;origin:string;onReport:(r:ScanReport|null)=>void}){
  const {state,cancel,resume}=useScanRunner(id);const result=useReport(id,state.phase==='finished');
  const matches=!!result.report&&!!origin&&new URL(result.report.url).origin===new URL(origin).origin;
  useEffect(()=>{onReport(matches?result.report:null);},[result.report,matches,onReport]);
  return <Panel title="Linked website intelligence"><div className="flex flex-wrap items-center justify-between gap-2"><p>{state.scan?.url??'Loading website scan'} · {state.scan?.mode??''} · {state.scan?.status??state.phase}</p><Link className="w95-btn px-3 py-2" to={`/scan/${id}`}>Open website report</Link></div>
    {state.phase==='running'||state.phase==='loading'||state.phase==='paused'?<Terminal title="FRISQ / WEBSITE ENGINE" entries={state.entries} running={state.phase==='running'} next={state.next} progress={state.progress} cancelling={state.cancelling} paused={state.phase==='paused'} onResume={resume} onCancel={()=>void cancel()} heightClass="h-40"/>:null}
    {state.error&&<p role="alert" className="text-bad">{state.error.message}</p>}{result.error&&<p role="alert" className="text-bad">{result.error.message} <Button size="sm" onClick={result.retry}>Retry report</Button></p>}
    {result.report&&!matches&&<p role="alert" className="text-bad">This website report does not match the audit origin and is excluded from the consolidated evidence.</p>}{result.report&&matches&&<p>Website quality: {result.report.scores.overall===null?'Insufficient evidence':`${result.report.scores.overall}/100`} · {result.report.findings.length} findings · {result.report.scope.pagesExamined} pages examined. This is not a security verdict.</p>}
  </Panel>;
}

function Results({detail,website,websiteId,onVerify,onWebsite}:{detail:JobDetail;website:ScanReport|null;websiteId:string;onVerify:()=>Promise<void>;onWebsite:(mode:ScanMode)=>Promise<void>}){
  const [metric,setMetric]=useState<string|null>(null);const report=detail.report as SecurityReport;const job=detail.job;const pid=useId();const [tab,setTab]=useState<Tab>('overview');const [query,setQuery]=useState('');const [classification,setClassification]=useState('all');const [tool,setTool]=useState('all');const [severity,setSeverity]=useState('all');
  const [selected,setSelected]=useState<number[]>([]);const [siteSelected,setSiteSelected]=useState<string[]>([]);const [includeChecks,setIncludeChecks]=useState(true);const [assistant,setAssistant]=useState<Assistant>('codex');const [prompt,setPrompt]=useState('');const [error,setError]=useState('');const [notice,setNotice]=useState('');const [busy,setBusy]=useState(false);const [comparison,setComparison]=useState<SecurityComparison|null>(null);const [siteMode,setSiteMode]=useState<ScanMode>('deep');
  const findings=report.findings.map((f,i)=>({f,i}));const eligible=findings.filter(x=>eligibleSecurity(x.f));const filtered=findings.filter(({f})=>(classification==='all'||f.classification===classification)&&(tool==='all'||f.tool===tool)&&(severity==='all'||f.severity===severity)&&`${f.rule} ${f.location} ${f.tool} ${f.classification}`.toLowerCase().includes(query.toLowerCase()));
  const siteFindings=website?.findings.filter(f=>f.severity!=='info')??[];

  const findingGroup=({f}:typeof findings[number])=>
    `${CONTROLS[String(f.control_id)]??
    String(f.finding_type??'Other')} / ${f.severity} / ${f.tool}`;

  const metricFindings=findings.filter(({f})=>
    metric==='confirmed_vulnerabilities'
      ? f.classification.startsWith('CONFIRMED_')
    : metric==='potential_findings'
      ? f.classification==='POTENTIAL_FINDING'
    : metric==='legitimate_or_remediated'
      ? ['LEGITIMATE_FUNCTIONALITY','HISTORICAL_REMEDIATED']
        .includes(f.classification)
    : false
  );

  const metricScanners=report.results.filter(r=>
    metric==='passed_scanners'?r.status==='PASSED'
    :metric==='failed_scanners'?r.status==='EXECUTION_FAILED'
    :metric==='partial_scanners'?r.execution_state==='PARTIAL'
    :metric==='not_run_scanners'?r.execution_state==='NOT_RUN'
    :metric==='unverified_checks'?
      ['NOT_VERIFIED','UNVERIFIED'].includes(r.status)
      &&!r.checks?.length
    :false
  );

  const metricChecks=report.results
    .flatMap(r=>(r.checks??[]).map(c=>({tool:r.tool,check:c})))
    .filter(({check})=>
      metric==='passed_checks'?
        ['PASS','PASSED'].includes(check.status)
      :metric==='unverified_checks'?
        ['NOT_VERIFIED','UNVERIFIED'].includes(check.status)
      :false
    );
  const renderFinding=({f,i}:typeof findings[number])=><div className="panel p-3" key={i}><div className="flex items-start gap-3"><input type="checkbox" aria-label={`Select security finding ${i+1}`} disabled={!eligibleSecurity(f)} checked={selected.includes(i)} onChange={e=>setSelected(s=>e.target.checked?[...s,i]:s.filter(n=>n!==i))}/><div className="min-w-0 flex-1"><strong className="break-words text-accent">{f.rule}</strong><p className="text-sm break-all">{f.tool} · {f.location}{f.line?`:${f.line}`:''}{typeof f.start_column==='number'?` (column ${f.start_column})`:''}</p><div className="flex flex-wrap gap-2"><State value={f.classification}/><span className="w95-tag">{f.severity}</span></div></div></div><details className="mt-3"><summary>Finding details and evidence</summary><p className="mt-2 text-sm">{f.classification.startsWith('CONFIRMED_')?'Review whether the confirmed observation still applies; component matches do not prove runtime exploitability.':'Investigate the scanner observation and actual project context before changing code.'}</p>{typeof f.indicator_message==='string'&&<p className="mt-2 text-sm">Observation: {f.indicator_message}</p>}{typeof f.context_note==='string'&&<p className="mt-2 text-sm">Context: {f.context_note}</p>}{typeof f.start_column==='number'&&<p className="text-xs">Match columns: {f.start_column}{typeof f.end_column==='number'?`–${f.end_column}`:''}</p>}{Array.isArray(f.occurrences)&&f.occurrences.length>1&&<p className="text-xs">{f.occurrences.length} recorded occurrences (details retained).</p>}<JsonView value={f} className="mt-2 max-h-96 w95-sunk p-2"/><Button size="sm" className="mt-2" disabled={!eligibleSecurity(f)} onClick={()=>{setSelected([i]);setTab('fix');}}>Generate ART for this finding</Button></details></div>;
  const exportReport=()=>downloadFile(`FRISQ-${job.id}.json`,JSON.stringify({schema:'frisq-consolidated-1',security:report,website,website_link:websiteId||null,website_status:website?website.status:websiteId?'REPORT_NOT_AVAILABLE':'NOT_REQUESTED',limitations:['Website score and security decision are independent. Functional checks are limited to configured journeys.']},null,2));
  const createPrompt=async()=>{setBusy(true);setError('');setNotice('');try{
    const sec=selected.length||includeChecks?(await localApi.prompt(job.id,selected,assistant,includeChecks)).prompt:'';
    const site=website&&siteSelected.length?(sec?generateWebsiteEvidence:generatePrompt)({assistant,report:website,findings:siteFindings.filter(f=>siteSelected.includes(f.id))}):'';
    const value=sec&&site?`${sec}\n\n---\n\n${site}`:sec||site;
    if(!value)throw new Error('Select findings or verification checks first.');
    setPrompt(value);setNotice('ART prompt generated from selected evidence; no AI service was called.');
  }catch(e){setError(msg(e));}finally{setBusy(false);}};
  const verify=async()=>{setBusy(true);setError('');try{await onVerify();}catch(e){setError(msg(e));}finally{setBusy(false);}};
  const compare=async()=>{setBusy(true);setError('');try{setComparison(await localApi.compare(job.id));}catch(e){setError(msg(e));}finally{setBusy(false);}};
  const startWebsite=async()=>{setBusy(true);setError('');try{await onWebsite(siteMode);}catch(e){setError(msg(e));}finally{setBusy(false);}};
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3"><h2 className="text-2xl">Audit results</h2><State value={report.gate.decision}/><State value={report.audit_status}/><div className="ml-auto flex flex-wrap gap-2"><Button onClick={exportReport}>Export consolidated JSON</Button><Button variant="primary" onClick={()=>setTab('fix')}>Generate ART prompt</Button></div></div>
    {error&&<p role="alert" className="panel p-3 text-bad">{error}</p>}{notice&&<p role="status" className="panel p-3 text-ok">{notice}</p>}
    <Tabs tabs={[...TABS]} value={tab} onChange={setTab} idPrefix={pid} label="Audit report"/>
    <TabPanel idPrefix={pid} id="overview" active={tab==='overview'}><div className="space-y-4 p-3"><Panel title="Release decision — security evidence"><h3 className={`text-2xl ${tone(report.gate.decision)}`}>{readable(report.gate.decision)}</h3><p>{report.gate.reason??'See the policy requirements and scanner evidence.'}</p><p>Audit execution: <strong>{readable(report.audit_status)}</strong> · environment: {report.environment}</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(report.summary).map(([k,v])=>
<button type="button"
  className="w95-sunk w-full cursor-pointer p-3 text-left"
  key={k}
  aria-pressed={metric===k}
  aria-controls={`${pid}-metric`}
  onClick={()=>setMetric(m=>m===k?null:k)}>
  <strong className="text-xl text-accent">{v}</strong>
  <div className="text-xs">
    {readable(k)} <span aria-hidden="true">{metric===k?'[-]':'[+]'}</span>
  </div>
</button>
)}
</div>
<div id={`${pid}-metric`}>
{metric&&<Panel title={readable(metric)}>
  <p>{report.summary[metric]} recorded items. Expand or collapse categories below.</p>
  <Button size="sm" onClick={()=>setMetric(null)}>Close details</Button>

  
{metricFindings.length > 0 && (
  <div className="flex flex-wrap items-center gap-2 py-2">
    <Button size="sm"
      onClick={()=>setSelected(s=>[...new Set([
        ...s,
        ...metricFindings.filter(x=>eligibleSecurity(x.f)).map(x=>x.i)
      ])])}>
      Select all ({metricFindings.filter(x=>eligibleSecurity(x.f)).length})
    </Button>
    <Button size="sm"
      onClick={()=>setSelected(s=>s.filter(
        i=>!metricFindings.some(x=>x.i===i)
      ))}>
      Clear selection
    </Button>
    <Button size="sm" variant="primary"
      onClick={()=>setTab('fix')}>
      ART Fix Studio ({selected.length})
    </Button>
    <span className="text-xs">
      {metricFindings.filter(x=>selected.includes(x.i)).length}
      {' selected in this category'}
    </span>
  </div>
)}
<DrillGroups items={metricFindings}
    group={findingGroup}
    render={renderFinding}/>

  <DrillGroups items={metricScanners}
    group={r=>readable(r.execution_state)}
    render={r=>
      <div className="panel p-3">
        <strong>{r.tool}</strong> <State value={r.status}/>
        <p>{r.reason??'No additional reason recorded.'}</p>
        <details>
          <summary>Scanner evidence</summary>
          <JsonView value={r} className="w95-sunk p-2"/>
        </details>
      </div>
    }/>

  <DrillGroups items={metricChecks}
    group={x=>x.tool}
    render={x=>
      <details className="panel p-3">
        <summary>{x.check.id} <State value={x.check.status}/></summary>
        <p>{x.check.reason}</p>
        <JsonView value={x.check} className="w95-sunk p-2"/>
      </details>
    }/>

  {metricFindings.length+metricScanners.length+metricChecks.length===0
    &&<p>No recorded items in this category. This does not establish complete audit coverage.</p>}
</Panel>}
</div>
</Panel><Panel title="Scanner executions">
<ScannerList results={report.results}/></Panel>{!websiteId&&job.origin&&<Panel title="Website intelligence"><p>No website report is linked yet. Run the original website engine on this exact origin.</p><div className="flex flex-wrap gap-2"><select aria-label="Website scan mode" value={siteMode} onChange={e=>setSiteMode(e.target.value as ScanMode)}><option value="quick">Quick Scan</option><option value="deep">Deep Scan</option><option value="ai">AI Visibility Scan</option></select><Button onClick={()=>void startWebsite()} disabled={busy}>Run website scan</Button></div></Panel>}<Panel title="Scope and limitations">{report.limitations.map((x,i)=><p key={i}>• {x}</p>)}<details><summary>Provenance</summary><JsonView value={report.provenance} className="w95-sunk p-2"/></details></Panel></div></TabPanel>
    <TabPanel idPrefix={pid} id="findings" active={tab==='findings'}><div className="space-y-4 p-3"><div className="flex flex-wrap gap-2"><input aria-label="Search findings" className="min-w-40 flex-1 p-2" placeholder="Search rule, file or tool" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="Classification" value={classification} onChange={e=>setClassification(e.target.value)}><option value="all">All classifications</option>{[...new Set(findings.map(x=>x.f.classification))].map(v=><option key={v}>{v}</option>)}</select><select aria-label="Scanner" value={tool} onChange={e=>setTool(e.target.value)}><option value="all">All scanners</option>{[...new Set(findings.map(x=>x.f.tool))].map(v=><option key={v}>{v}</option>)}</select><select aria-label="Severity" value={severity} onChange={e=>setSeverity(e.target.value)}><option value="all">All severities</option>{[...new Set(findings.map(x=>x.f.severity))].map(v=><option key={v}>{v}</option>)}</select></div><div className="flex flex-wrap gap-2"><Button size="sm" onClick={()=>setSelected(s=>[...new Set([...s,...filtered.filter(x=>eligibleSecurity(x.f)).map(x=>x.i)])])}>Select visible eligible</Button><Button size="sm" onClick={()=>setSelected(eligible.map(x=>x.i))}>Select all eligible</Button><Button size="sm" onClick={()=>setSelected([])}>Clear selection</Button><Button size="sm" variant="primary" onClick={()=>setTab('fix')}>Fix Studio ({selected.length})</Button></div><p>{filtered.length} of {findings.length} security findings. Native severity is not deployment risk.</p>{filtered.length===0&&<p>No matching findings. Check scan coverage before interpreting this result.</p>}<DrillGroups items={filtered} group={findingGroup} render={renderFinding}/>{website&&<Panel title="Website intelligence findings"><p>{website.findings.length} website findings, separate from security classifications.</p>{siteFindings.map(f=><details key={f.id} className="panel p-3"><summary>{f.title} · {f.severity}</summary><p>{f.description}</p><p>{f.why}</p><p>Recommended action: {f.fix}</p><p>Verification: {f.verify}</p><JsonView value={f.evidence} className="w95-sunk p-2"/></details>)}<Link to={`/scan/${website.scanId}`} className="w95-btn px-3 py-2">Full website report</Link></Panel>}</div></TabPanel>
    <TabPanel idPrefix={pid} id="controls" active={tab==='controls'}><div className="space-y-3 p-3"><p>These are the original 20 FRISQ control categories. A missing or limited test is not a verified control.</p><DrillGroups items={report.coverage} group={c=>readable(c.status)} render={c=><details key={c.control} className="panel p-3"><summary>{c.control} · {CONTROLS[c.control]??c.control} <State value={c.status}/></summary><p>{c.requirements.length?`${c.requirements.length} configured requirement(s)`:'No approved requirements for this control.'}</p>{(report.gate.requirements??[]).filter(r=>c.requirements.includes(r.id)).map(r=><JsonView key={r.id} value={r} className="mt-2 w95-sunk p-2"/>)}</details>}/></div></TabPanel>
    <TabPanel idPrefix={pid} id="browser" active={tab==='browser'}><div className="space-y-3 p-3">{report.application_intelligence&&<Panel title="Application intelligence — discovery and planning"><p>Locked objective: {report.application_intelligence.knowledge.objective}</p>{report.application_intelligence.knowledge.audit_instructions&&<p>Additional instructions: {report.application_intelligence.knowledge.audit_instructions} (interpretation unverified)</p>}{report.application_intelligence.knowledge.public?.status&&<div className="w95-sunk p-3 space-y-2"><strong>Public HTML inspection</strong><p><State value={report.application_intelligence.knowledge.public.status}/>{typeof report.application_intelligence.knowledge.public.http_status==='number'&&<> · HTTP {report.application_intelligence.knowledge.public.http_status}</>}</p>{report.application_intelligence.knowledge.public.controls&&<p>{Object.entries(report.application_intelligence.knowledge.public.controls).map(([name,count])=>`${count} ${name}`).join(' · ')}</p>}<details><summary>Public link references (not visited)</summary>{report.application_intelligence.knowledge.public.routes?.map(path=><p key={path}>{path}</p>)}</details><p className="text-xs">No client-side scripts, sign-in, form submission or browser journeys were executed by public inspection.</p></div>}<p>Verification status: <State value={report.application_intelligence.verification_status}/></p><p>Discovered feature categories: {report.application_intelligence.knowledge.features.join(', ')||'None established'}</p><p>Route references: {report.application_intelligence.knowledge.routes.length}; proposed reachability checks: {report.application_intelligence.test_plan.length}.</p><details><summary>Understanding levels</summary>{Object.entries(report.application_intelligence.knowledge.levels).map(([name,level])=><p key={name}>{name}: {level.status}</p>)}</details><details><summary>Proposed browser checks</summary>{report.application_intelligence.test_plan.map(test=><p key={test.id}>{test.path}: {test.purpose} ({test.verification})</p>)}</details>{report.application_intelligence.knowledge.limitations.map((limit,i)=><p key={i} className="text-xs text-warn">{limit}</p>)}<p className="text-xs">Discovered routes and suggested checks do not establish that complete application journeys work correctly.</p></Panel>}<p>Functional journey failures are not automatically confirmed vulnerabilities. A visible browser can be enabled before starting a configured journey.</p>{report.results.filter(r=>r.tool.startsWith('playwright')).map(r=><Panel title={r.tool} key={r.tool}><State value={r.status}/><p>{r.reason}</p><DrillGroups items={r.checks??[]} group={c=>readable(c.status)} render={c=><details key={c.id} className="panel p-3"><summary>{c.id} · <State value={c.status}/></summary><JsonView value={c} className="w95-sunk p-2"/></details>}/></Panel>)}</div></TabPanel>
    <TabPanel idPrefix={pid} id="fix" active={tab==='fix'}><div className="space-y-4 p-3"><Panel title="Select evidence"><p>Select individual or multiple findings. Potential findings generate investigation instructions, not automatic fixes.</p><div className="flex flex-wrap gap-2"><Button size="sm" onClick={()=>setSelected(eligible.map(x=>x.i))}>Select all eligible security findings</Button><Button size="sm" onClick={()=>setSelected([])}>Clear security</Button></div><div className="max-h-64 overflow-auto w95-sunk p-3">{eligible.length===0&&<p>No eligible security findings.</p>}{eligible.map(({f,i})=><label key={i} className="flex gap-2 py-1"><input type="checkbox" checked={selected.includes(i)} onChange={e=>setSelected(s=>e.target.checked?[...s,i]:s.filter(n=>n!==i))}/><span className="break-all text-sm">{f.rule} · {f.location} · {f.classification}</span></label>)}</div><label className="flex items-start gap-2"><input type="checkbox" checked={includeChecks} onChange={e=>setIncludeChecks(e.target.checked)}/>Include missing evidence and failed/incomplete checks</label>{website&&<><div className="flex flex-wrap gap-2"><Button size="sm" onClick={()=>setSiteSelected(siteFindings.map(f=>f.id))}>Select all eligible website findings</Button><Button size="sm" onClick={()=>setSiteSelected([])}>Clear website</Button></div><div className="max-h-52 overflow-auto w95-sunk p-3">{siteFindings.map(f=><label key={f.id} className="flex gap-2 py-1"><input type="checkbox" checked={siteSelected.includes(f.id)} onChange={e=>setSiteSelected(s=>e.target.checked?[...s,f.id]:s.filter(x=>x!==f.id))}/>{f.title}</label>)}</div></>}</Panel><Panel title="Generate repair brief"><label className="block">Coding assistant<select className="ml-3 p-2" value={assistant} onChange={e=>setAssistant(e.target.value as Assistant)}>{ASSISTANTS.map(a=><option value={a.id} key={a.id}>{a.label}</option>)}</select></label><p>{selected.length} security findings · {siteSelected.length} website findings</p><Button variant="primary" onClick={()=>{if(!prompt||window.confirm('Replace the current prompt with a new generated brief?'))void createPrompt();}} loading={busy}>Generate ART prompt</Button><h3 id={`${pid}-editor`}>Editable repair brief</h3><PromptEditor value={prompt} onChange={setPrompt} labelledBy={`${pid}-editor`} className="min-h-56 max-h-[70vh] w95-sunk"/><div className="flex flex-wrap gap-2"><Button disabled={!prompt} onClick={()=>void navigator.clipboard.writeText(prompt).then(()=>{setError('');setNotice('Prompt copied.');}).catch(()=>{setNotice('');setError('Clipboard unavailable. Select the prompt text or download it.');})}>Copy prompt</Button><Button disabled={!prompt} onClick={()=>downloadFile(`FRISQ-${job.id}-ART.md`,prompt,'text/markdown')}>Download Markdown</Button></div></Panel></div></TabPanel>
    <TabPanel idPrefix={pid} id="verify" active={tab==='verify'}><div className="space-y-3 p-3"><Panel title="Verify corrections"><p>Rerun the same saved target, tools and approved configuration. No correction is declared merely because a finding disappeared.</p><Button variant="primary" loading={busy} onClick={()=>{if(window.confirm('Confirm permission to repeat the same audit and configured actions?'))void verify();}}>Verify corrections</Button>{job.baseline&&<><Link className="w95-btn px-3 py-2" to={`/local/${job.baseline}`}>Open baseline</Link><Button loading={busy} onClick={()=>void compare()}>Compare with baseline</Button></>}{website&&websiteId&&<p>Linked website checks are also repeated if the baseline report is available. Original website comparison remains available in the website report.</p>}</Panel>{comparison&&<Panel title="Evidence comparison"><p>Unidentified findings: {comparison.unidentified_before} before, {comparison.unidentified_after} after. These cannot be automatically matched.</p>{comparison.limitations.map(x=><p key={x}>{x}</p>)}<DrillGroups items={comparison.rows} group={r=>readable(r.state)} render={(r,i)=><div key={i} className="border-b border-line py-2"><State value={r.state}/> {r.tool} · {r.rule} · {r.location}</div>}/></Panel>}</div></TabPanel>
    <TabPanel idPrefix={pid} id="log" active={tab==='log'}><div className="w95-dos max-h-96 overflow-auto p-3 font-mono text-xs" role="log">{detail.events.map((e,i)=><p key={i}>{new Date(e.timestamp).toLocaleTimeString()} · {e.tool} · {e.message}</p>)}</div></TabPanel>
  </div>;
}

export default function LocalRun(){
  useDocumentTitle('Security audit');const {id=''}=useParams();const [params]=useSearchParams();const location=useLocation();const navigate=useNavigate();const {refresh}=useConfig();
  const [detail,setDetail]=useState<JobDetail|null>(null);const [error,setError]=useState('');const [retry,setRetry]=useState(0);const [websiteId,setWebsiteId]=useState(()=>params.get('website')||websiteLink(id));const [website,setWebsite]=useState<ScanReport|null>(null);const [warning,setWarning]=useState((location.state as {warning?:string}|null)?.warning??'');
  useEffect(()=>{const ctl=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;const poll=async()=>{try{const d=await localApi.get(id,ctl.signal);if(ctl.signal.aborted)return;setDetail(d);setError('');if(activeJob(d.job.state))timer=setTimeout(()=>void poll(),1000);}catch(e){if(!ctl.signal.aborted){setError(msg(e));timer=setTimeout(()=>void poll(),3000);}}};void poll();return()=>{ctl.abort();if(timer)clearTimeout(timer);};},[id,retry]);
  const cancel=async()=>{try{await localApi.cancel(id);setRetry(n=>n+1);}catch(e){setError(msg(e));}};
  const link=async(job:LocalJob,mode:ScanMode,baseline?:ScanReport)=>{
    if(!job.origin)throw new Error('No application origin was configured.');
    const r=await api.createScan({url:baseline?.url??job.origin,mode,...(baseline?{baselineScanId:baseline.scanId}:{})});storeWebsiteLink(job.id,r.scan.id);void refresh();return r.scan.id;
  };
  const verify=async()=>{const j=await localApi.verify(id);let linked='';let warn='';if(website)try{linked=await link(j,website.mode,website);}catch(e){warn=`Security verification started; website verification did not start: ${msg(e)}`;}else if(websiteId)warn='Security verification started; original website report was unavailable, so its checks were not repeated.';navigate(`/local/${j.id}${linked?`?website=${encodeURIComponent(linked)}`:''}`,{state:{warning:warn}});};
  return <div className="space-y-5 soft-run"><div className="flex flex-wrap items-start justify-between gap-3"><div><Link className="underline text-accent" to="/local">← Local workspace</Link><h1 className="mt-2 text-3xl font-bold">{detail?`Auditing: ${detail.job.label}`:'Security audit'}</h1><p className="text-sm">{detail?.job.kind??''} · {detail?new Date(detail.job.created).toLocaleString():''}</p></div>{detail&&<State value={detail.job.state}/>}</div>{error&&<p role="alert" className="panel p-3 text-bad">{error} <Button size="sm" onClick={()=>setRetry(x=>x+1)}>Retry</Button></p>}{warning&&<p role="alert" className="panel p-3 text-warn">{warning} <Button size="sm" onClick={()=>setWarning('')}>Dismiss</Button></p>}{websiteId&&detail?.job.origin&&<LinkedWebsite id={websiteId} origin={detail.job.origin} onReport={setWebsite}/>}{detail&&!detail.report&&<Panel title="Live Audit"><LiveEvidence detail={detail}/><p role="status">{detail.job.state==='CANCELLING'?'Cancellation requested; current bounded check is finishing.':activeJob(detail.job.state)?'Executing selected scanners.':detail.job.reason??'No completed report available.'}</p><details className="soft-log" open><summary>Activity log</summary><div className="w95-dos max-h-[55vh] min-h-40 overflow-auto p-3 font-mono text-xs" role="log">{detail.events.length===0&&<p>Waiting for the first actual scanner event…</p>}{detail.events.map((e,i)=><p key={i}>{new Date(e.timestamp).toLocaleTimeString()} · {e.tool} · {e.message}</p>)}</div></details>{activeJob(detail.job.state)&&<Button variant="danger" disabled={detail.job.state==='CANCELLING'} onClick={()=>void cancel()}>Stop after current check</Button>}{detail.checkpoint.length>0&&<><h3>Completed scanner evidence</h3><ScannerList results={detail.checkpoint}/><Button onClick={()=>downloadFile(`FRISQ-${id}-checkpoint.json`,JSON.stringify({status:'INCOMPLETE_EVIDENCE',results:detail.checkpoint},null,2))}>Export checkpoint</Button></>}</Panel>}{detail?.report&&<Results detail={detail} website={website} websiteId={websiteId} onVerify={verify} onWebsite={async(mode)=>{const site=await link(detail.job,mode);setWebsiteId(site);}}/>}</div>;
}
