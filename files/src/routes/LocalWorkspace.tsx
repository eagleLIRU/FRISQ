import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../components/Button';
import { DrillGroups } from '../components/DrillGroups';
import { Win } from '../components/win95/Chrome';
import { TabPanel, Tabs } from '../components/Tabs';
import { localApi, activeJob, storeWebsiteLink, type Environment, type LocalJob, type Project, type StartInput, type TargetKind, type ToolInfo } from '../lib/localApi';
import { api } from '../lib/api';
import { useConfig } from '../lib/config';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import type { ScanMode } from '../../shared/constants';

const TOOLS = [
  {id:'frisq',name:'Original FRISQ',description:'Heuristic source indicators'},
  {id:'gitleaks-dir',name:'Gitleaks — files',description:'Potential secret exposure in the working directory'},
  {id:'gitleaks-git',name:'Gitleaks — history',description:'Locally available Git history'},
  {id:'semgrep',name:'Semgrep',description:'Source-code security rules'},
  {id:'trivy',name:'Trivy',description:'Dependencies, configuration, secrets and licences'},
  {id:'zap',name:'OWASP ZAP',description:'Authorised scoped runtime spider and passive checks'},
  {id:'playwright',name:'Playwright — security',description:'Configured read-only API and browser permission assertions'},
  {id:'playwright-journeys',name:'Playwright — user journeys',description:'Configured functional browser workflows'},
] as const;
const SOURCE=TOOLS.slice(0,5).map(t=>t.id as string);
const RUNTIME=TOOLS.slice(5).map(t=>t.id as string);
const EXAMPLE=JSON.stringify({checks:[],journeys:[],allow_zap_spider:false,visible_browser:false,runtime_isolated:false,egress_restricted:false,allow_journey_mutations:false,supported_versions:{},trivy_max_db_age_hours:null,policy:{authorized_by:'',requirements:[],exceptions:[]}},null,2);
const TABS=[{id:'setup',label:'New audit'},{id:'projects',label:'Projects'},{id:'history',label:'Security history'},{id:'tools',label:'Tools & help'}] as const;
type Tab=typeof TABS[number]['id'];
const msg=(e:unknown)=>e instanceof Error?e.message:'Request failed.';
const field='min-h-10 w-full px-3 py-2 font-mono text-sm';

export default function LocalWorkspace() {
  useDocumentTitle('Local workspace');
  const navigate=useNavigate();const pid=useId();const {config,refresh}=useConfig();
  const [status,setStatus]=useState<'checking'|'online'|'offline'>('checking');
  const [params]=useSearchParams();
  const [tab,setTab]=useState<Tab>(()=>{const view=params.get('view');return view==='projects'||view==='history'||view==='tools'?view:'setup';});
  const [projects,setProjects]=useState<Project[]>([]);const [jobs,setJobs]=useState<LocalJob[]>([]);const [tools,setTools]=useState<ToolInfo[]>([]);
  const [editing,setEditing]=useState('');
  const [kind,setKind]=useState<TargetKind>(params.get('kind')==='runtime'?'runtime':'folder');const [target,setTarget]=useState('');const [name,setName]=useState('');const [origin,setOrigin]=useState('');
  const [environment,setEnvironment]=useState<Environment>('local');const [selected,setSelected]=useState<string[]>(params.get('kind')==='runtime'?RUNTIME:SOURCE);const [advanced,setAdvanced]=useState(EXAMPLE);
  const [visible,setVisible]=useState(false);const [spider,setSpider]=useState(false);const [isolated,setIsolated]=useState(false);const [egress,setEgress]=useState(false);const [mutations,setMutations]=useState(false);
  const [website,setWebsite]=useState<ScanMode|'none'>('none');const [authorized,setAuthorized]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [notice,setNotice]=useState('');
  const reload=async()=>{
    const [p,j]=await Promise.all([localApi.projects(),localApi.jobs()]);setProjects(p.projects);setJobs(j.jobs);
  };
  useEffect(()=>{const ctl=new AbortController();localApi.status(ctl.signal).then(r=>{if(r.local===true){setStatus('online');void Promise.all([localApi.projects(),localApi.jobs()]).then(([p,j])=>{setProjects(p.projects);setJobs(j.jobs);}).catch(e=>setError(msg(e)));}else setStatus('offline');}).catch(()=>{if(!ctl.signal.aborted)setStatus('offline');});return()=>ctl.abort();},[]);
  useEffect(()=>{if(status==='online'&&tab==='tools')void localApi.tools().then(x=>setTools(x.tools)).catch(e=>setError(msg(e)));},[status,tab]);
  const choose=(v:TargetKind)=>{setEditing('');setKind(v);setTarget('');setOrigin('');setWebsite('none');setError('');setNotice('');setAuthorized(false);setSelected(v==='runtime'?RUNTIME:SOURCE);};
  const runtimeOrigin=(kind==='runtime'?target:origin).trim();
  const applicable=kind==='runtime'?(environment==='production'?[]:RUNTIME):runtimeOrigin&&environment!=='production'?[...SOURCE,...RUNTIME]:SOURCE;
  const originError=error.toLowerCase().includes('origin')||error.toLowerCase().includes('http(s)');
  const targetError=kind==='runtime'?originError:/project folder|repository|select a saved project/i.test(error);
  const input=():StartInput=>{
    let raw:unknown;
    try{raw=kind==='registered'?{}:JSON.parse(advanced);}catch{throw new Error('Advanced configuration is not valid JSON. Check the settings before starting.');}
    if(kind!=='registered'&&runtimeOrigin){
      let url:URL;try{url=new URL(runtimeOrigin);}catch{throw new Error('Enter a running application origin such as http://127.0.0.1:3000, or leave the optional origin blank.');}
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||!/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(runtimeOrigin))throw new Error('Running application origin: enter only the address and optional port, without credentials, page paths, queries or fragments.');
      if(url.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw new Error('Running application origin: use HTTPS for non-local targets.');
    }
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('Advanced settings must be a JSON object.');
    return {kind,target:target.trim(),label:name.trim(),origin:origin.trim(),environment,authorized,tools:selected,advanced:{...(raw as Record<string,unknown>),visible_browser:visible,allow_zap_spider:spider,runtime_isolated:isolated,egress_restricted:egress,allow_journey_mutations:mutations&&isolated&&egress&&environment!=='production'}};
  };
  const start=async(e:FormEvent)=>{
    e.preventDefault();setBusy(true);setError('');setNotice('');
    try{
      const job=await localApi.start(input());let siteId='';let warning='';
      if(website!=='none'){
        if(!job.origin)warning='Website inspection not started: no runtime origin was configured.';
        else try{const r=await api.createScan({url:job.origin,mode:website});siteId=r.scan.id;storeWebsiteLink(job.id,siteId);void refresh();}catch(err){warning=`Website inspection not started: ${msg(err)}`;}
      }
      navigate(`/local/${job.id}${siteId?`?website=${encodeURIComponent(siteId)}`:''}`,{state:{warning}});
    }catch(err){setError(msg(err));}finally{setBusy(false);}
  };
  const save=async()=>{setBusy(true);setError('');setNotice('');try{if(editing)await localApi.update(editing,input());else await localApi.save(input());setEditing('');await reload();setNotice('Project configuration saved locally. Authorization will be requested for every audit.');}catch(e){setError(msg(e));}finally{setBusy(false);}};
  const edit=async(id:string)=>{try{const p=await localApi.project(id);const c=p.config;setEditing(id);setKind(p.kind);setTarget(p.target);setName(p.label);setOrigin(typeof c.origin==='string'?c.origin:'');setEnvironment(c.environment==='staging'||c.environment==='production'?c.environment:'local');setSelected(p.tools);setVisible(c.visible_browser===true);setSpider(c.allow_zap_spider===true);setIsolated(c.runtime_isolated===true);setEgress(c.egress_restricted===true);setMutations(c.allow_journey_mutations===true);const rest={...c};for(const k of ['repo','authorized','origin','environment'])delete rest[k];setAdvanced(JSON.stringify(rest,null,2));setAuthorized(false);setTab('setup');}catch(e){setError(msg(e));}};
  const browse=async()=>{setBusy(true);setError('');try{const result=await localApi.browse();if(result.path){setTarget(result.path);setAuthorized(false);}}catch(e){setError(msg(e));}finally{setBusy(false);}};
  if(status!=='online')return <div className="space-y-5"><h1 className="text-3xl font-bold">Local workspace</h1><Win title="FRISQ — operating mode" icon="window" small><div className="space-y-4 p-5"><p role="status">{status==='checking'?'Checking for the local Python service…':'You are using website-only FRISQ, or the local Python service is not running.'}</p><p>Website intelligence works without a local installation. To inspect source folders, GitHub repositories, private localhost applications, permissions and browser journeys, download the source package, install the required tools and launch <strong>2-START.bat</strong> (or <code>python start_local.py</code>).</p><p>Local source and credentials are never submitted to the hosted website. No account is needed.</p><Link className="w95-btn px-4 py-2" to="/?view=website">Return to website scans</Link></div></Win></div>;
  return <div className="frisq-local space-y-3">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-3xl font-bold">Local audit setup</h1><p className="mt-2 max-w-3xl text-dim">Inspect source, dependencies and running applications. Evidence stays on this computer.</p></div><span className="w95-tag text-ok">Local service connected</span></header>
    {error&&tab!=='setup'&&<p role="alert" className="panel p-3 text-bad">{error}</p>}{notice&&<p role="status" className="panel p-3 text-ok">{notice}</p>}
    <Tabs tabs={[...TABS]} value={tab} onChange={setTab} idPrefix={pid} label="Local workspace"/>
    <TabPanel idPrefix={pid} id="setup" active={tab==='setup'}><form onSubmit={start} className="frisq-audit-grid">
      <div className="frisq-audit-column"><Win title="New local audit" icon="search" small><div className="frisq-target-fields">
        <label className="block">Target type<select className={field} value={kind} onChange={e=>choose(e.target.value as TargetKind)}><option value="folder">Local project folder</option><option value="github">Public GitHub repository</option><option value="runtime">Running application / localhost</option><option value="registered">Registered project / app name</option></select></label>
        {kind==='registered'?<label className="block">Project<select className={field} value={target} required onChange={e=>{setTarget(e.target.value);setError('');setAuthorized(false);}}><option value="">Choose a registered project</option>{projects.map(p=><option key={p.id} value={p.id}>{p.label} ({p.id.startsWith('legacy:')?'existing CLI':'saved'})</option>)}</select></label>:<>
          <label className="block">Project label<input className={field} value={name} maxLength={100} placeholder="My application" onChange={e=>setName(e.target.value)}/></label>
          <div className="frisq-path-row"><label className="block">{kind==='folder'?'Absolute project folder':kind==='github'?'Public repository URL':'Application origin'}<input className={field} required value={target} aria-invalid={targetError} placeholder={kind==='folder'?'C:\\Projects\\my-app':kind==='github'?'https://github.com/owner/repository':'http://127.0.0.1:3000'} onChange={e=>{setTarget(e.target.value);setError('');setAuthorized(false);}}/></label>
          {kind==='folder'&&<Button size="sm" onClick={()=>void browse()} disabled={busy}>Browse folder…</Button>}</div>
          <p className="text-xs text-dim">{kind==='folder'?'Choose or paste a folder. FRISQ does not start your project.':kind==='github'?'A temporary shallow checkout is used. Private repositories must be cloned locally first; older Git history is not covered.':'Provide an exact HTTP(S) origin. HTTP is limited to localhost; no URL path, query or credentials.'}</p>
          {kind!=='runtime'&&<label className="block">Running application origin (optional)<input className={field} value={origin} onChange={e=>{setOrigin(e.target.value);setError('');setAuthorized(false);}} placeholder="http://127.0.0.1:3000" aria-invalid={originError}/><span className="mt-1 block text-xs text-dim">Leave blank for source-only audits. No page path.</span></label>}
          <label className="block">Environment<select className={field} value={environment} onChange={e=>{setEnvironment(e.target.value as Environment);setAuthorized(false);}}><option value="local">Local</option><option value="staging">Authorised staging</option><option value="production">Production (source only; no runtime security tests)</option></select></label>
        </>}
        {editing&&<p className="text-sm">Editing a saved project configuration.</p>}{kind==='registered'&&<p className="text-sm">The saved configuration is reused unchanged. Existing CLI project policies are not modified.</p>}
      </div></Win>
      <Win title="Website intelligence" icon="search" small><div className="frisq-panel-body"><label className="block">Include website scan<select className={field} value={website} onChange={e=>setWebsite(e.target.value as ScanMode|'none')}><option value="none">No website scan</option><option value="quick">Quick Scan</option><option value="deep">Deep Scan</option><option value="ai">AI Visibility Scan</option></select></label><p className="text-xs text-dim">Optional website scan. Requires an origin; local origins must be allowed in .dev.vars.</p>{config&&config.devAllowOrigins.length>0&&<p className="break-all text-xs">Approved website origins: {config.devAllowOrigins.join(', ')}</p>}</div></Win>

      </div>
      <div className="frisq-audit-column">
      {kind!=='registered'&&<Win title="Included checks" icon="folderOpen" small><div className="frisq-panel-body">
        <div className="flex flex-wrap gap-2"><Button size="sm" onClick={()=>setSelected(applicable)}>All applicable</Button><Button size="sm" onClick={()=>setSelected(kind==='runtime'?applicable:SOURCE)}>Essentials</Button><Button size="sm" onClick={()=>setSelected([])}>Clear</Button></div>
        {TOOLS.filter(t=>kind!=='runtime'||RUNTIME.includes(t.id)).map(t=><label key={t.id} className="frisq-check-row"><input type="checkbox" className="mt-1" checked={selected.includes(t.id)} onChange={e=>setSelected(s=>e.target.checked?[...s,t.id]:s.filter(x=>x!==t.id))}/><strong>{t.name}</strong><span className="frisq-check-description">{t.description}</span></label>)}
        {kind==='runtime'&&environment==='production'&&<p className="text-xs text-warn">Runtime security checks are not available in production. Use an authorised staging environment or the public website intelligence workspace.</p>}<p className="text-xs text-dim">Runtime checks require an address and are unavailable in production. Missing tools are reported. Completion is not proof of security.</p>
      </div></Win>}
        {kind!=='registered'&&<Win title="Safety & runtime" icon="gear" small><div className="frisq-panel-body">
          <label className="frisq-safety-row"><input type="checkbox" checked={spider} onChange={e=>setSpider(e.target.checked)}/>Allow bounded ZAP spider on local/staging</label>
          <label className="frisq-safety-row"><input type="checkbox" checked={visible} onChange={e=>setVisible(e.target.checked)}/>Show Playwright journey browser window</label>
          <label className="frisq-safety-row"><input type="checkbox" checked={isolated} onChange={e=>setIsolated(e.target.checked)}/>Target is an isolated disposable test environment</label>
          <label className="frisq-safety-row"><input type="checkbox" checked={egress} onChange={e=>setEgress(e.target.checked)}/>I configured restricted outbound network access</label>
          <label className="frisq-safety-row"><input type="checkbox" checked={mutations} disabled={!isolated||!egress||environment==='production'} onChange={e=>setMutations(e.target.checked)}/>Allow configured interactive steps and test writes</label>
          <details><summary>Advanced configuration (JSON)</summary><label className="mt-3 block">Fixtures, journeys, versions and release policy<textarea className={`${field} min-h-64`} value={advanced} onChange={e=>setAdvanced(e.target.value)} spellCheck={false}/></label><p className="text-xs text-dim">Use environment variable names beginning FRISQ_TEST_ for fixture values, not real passwords. See Tools &amp; help for the journey format. The checkboxes above override their matching JSON settings.</p></details>
        </div></Win>}
        <Win title="Authorise and start" icon="window" small><div className="frisq-panel-body">{error&&<p role="alert" className="w95-sunk p-3 text-bad">{error}</p>}{kind!=='registered'&&!runtimeOrigin&&selected.some(t=>RUNTIME.includes(t))&&<p className="text-xs text-warn">Runtime checks need a running application address and may be reported as not run.</p>}<label className="frisq-safety-row"><input type="checkbox" required checked={authorized} onChange={e=>setAuthorized(e.target.checked)}/>I own this target or have permission for the selected checks.</label><div className="flex flex-wrap gap-2"><Button type="submit" variant="primary" size="lg" loading={busy} disabled={!authorized||!target||(kind!=='registered'&&selected.length===0)}>Start audit →</Button>{kind!=='registered'&&<Button onClick={()=>void save()} disabled={busy||!authorized||!target}>{editing?'Save changes':'Save project'}</Button>}</div><p className="text-xs text-dim">One audit at a time. Cancellation stops after the current operation.</p></div></Win>
      </div>
    </form></TabPanel>
    <TabPanel idPrefix={pid} id="projects" active={tab==='projects'}><div className="space-y-3 p-3"><h2 className="text-xl">Registered projects</h2><p>Saved configurations and existing FRISQ CLI projects. Existing CLI files are read-only here.</p>{projects.length===0&&<p>No projects saved.</p>}{projects.map(p=><div className="panel flex flex-wrap items-center justify-between gap-3 p-3" key={p.id}><div><strong>{p.label}</strong><p className="text-xs">{p.kind} · {p.id.startsWith('legacy:')?'existing CLI':'saved here'}</p></div><div className="flex flex-wrap gap-2"><Button onClick={()=>{choose('registered');setTarget(p.id);setTab('setup');}}>Open project</Button>{p.id.startsWith('saved:')&&<Button onClick={()=>void edit(p.id.slice(6))}>Edit configuration</Button>}{p.id.startsWith('saved:')&&<Button variant="danger" onClick={()=>{if(window.confirm('Remove this saved configuration? Reports and source files are unchanged.'))void localApi.deleteProject(p.id.slice(6)).then(reload).catch(e=>setError(msg(e)));}}>Remove</Button>}</div></div>)}<Button onClick={()=>{choose('folder');setTab('setup');}}>Add project</Button></div></TabPanel>
    <TabPanel idPrefix={pid} id="history" active={tab==='history'}><div className="space-y-3 p-3"><div className="flex flex-wrap justify-between gap-2"><h2 className="text-xl">Security audit history</h2><Button onClick={()=>void reload().catch(e=>setError(msg(e)))}>Refresh</Button></div>{jobs.length===0&&<p>No local audits yet.</p>}<DrillGroups items={jobs} group={j=>j.state.replaceAll('_',' ')} render={j=><div className="panel flex flex-wrap items-center justify-between gap-3 p-3" key={j.id}><div><strong>{j.label}</strong><p className="text-xs">{new Date(j.created).toLocaleString()} · {j.kind} · {j.state}</p></div><div className="flex gap-2"><Link className="w95-btn px-3 py-2" to={`/local/${j.id}`}>Open report</Link>{!activeJob(j.state)&&j.state!=='INTERRUPTED'&&<Button variant="danger" onClick={()=>{if(window.confirm('Remove this local audit report?'))void localApi.deleteJob(j.id).then(reload).catch(e=>setError(msg(e)));}}>Remove</Button>}</div></div>}/></div></TabPanel>
    <TabPanel idPrefix={pid} id="tools" active={tab==='tools'}><div className="space-y-5 p-3"><Win title="Installed tools" icon="gear" small><div className="space-y-2 p-4"><p>Availability is checked locally. It does not establish a supported version or working scanner contract.</p>{tools.length===0&&<p>Checking tool availability…</p>}{tools.map(t=><div key={t.tool} className="flex justify-between border-b border-line py-2"><strong>{t.tool}</strong><span className={t.available?'text-ok':'text-warn'}>{t.available?'Located':'Not located'}</span></div>)}<Button onClick={()=>void localApi.tools().then(x=>setTools(x.tools)).catch(e=>setError(msg(e)))}>Check tools again</Button></div></Win><Win title="Browser journey configuration" icon="window" small><div className="space-y-3 p-4"><p>Use explicit Playwright selectors, test data and assertions. Never run interactive journeys against real customer data or production. The application must already be running.</p><pre className="w95-sunk overflow-auto p-3 text-xs">{JSON.stringify({journeys:[{id:'login-test',steps:[{action:'goto',path:'/login'},{action:'fill',selector:'input[name=email]',value_env:'FRISQ_TEST_EMAIL'},{action:'fill',selector:'input[name=password]',value_env:'FRISQ_TEST_PASSWORD'},{action:'click',selector:'button[type=submit]'},{action:'expect_visible',selector:'[data-testid=dashboard]'}]}]},null,2)}</pre><p>Supported actions: goto, click, fill, select, check, upload (synthetic fixture only), expect_visible, expect_text, expect_url and expect_download (event only). Test values are supplied through local environment variables. Same-origin HTTP requests only; external OAuth and payment workflows are not covered.</p><p>For security assertions, version pins, approved policies and advanced ZAP profiles, read the included <code>security/README.md</code> and <code>docs/LOCAL.md</code>. The CLI remains available.</p></div></Win></div></TabPanel>
  </div>;
}
