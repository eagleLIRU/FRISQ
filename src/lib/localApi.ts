import { getWorkspaceKey } from './workspace';

export type TargetKind = 'folder' | 'github' | 'runtime' | 'registered';
export type Environment = 'local' | 'staging' | 'production';
export interface LocalJob { id: string; label: string; kind: TargetKind; created: string; state: string; baseline: string | null; origin: string; reason?: string }
export interface LocalEvent { timestamp: string; tool: string; message: string; state: string }
export interface SecurityFinding { tool: string; rule: string; severity: string; classification: string; location: string; line?: number | null; finding_type?: string; identity?: string; [key: string]: unknown }
export interface SecurityCheck { id: string; status: string; reason?: string; [key: string]: unknown }
export interface ScannerResult { tool: string; status: string; execution_state: string; reason?: string; version?: string; checks?: SecurityCheck[]; findings?: SecurityFinding[]; [key: string]: unknown }
export interface SecurityReport {
  application_intelligence?: IntelligenceResult;
  schema_version: number; project: string; timestamp_utc: string; environment: string; audit_status: string; target_kind: string;
  results: ScannerResult[]; findings: SecurityFinding[]; summary: Record<string, number>;
  gate: { decision: string; reason?: string; requirements?: Array<{id: string; status: string; [key: string]: unknown}>; [key: string]: unknown };
  coverage: Array<{control: string; status: string; requirements: string[]}>; provenance: Record<string, unknown>; limitations: string[];
}
export interface JobDetail { job: LocalJob; events: LocalEvent[]; report: SecurityReport | null; checkpoint: ScannerResult[]; planned_checks?: string[] }
export interface Project { id: string; label: string; kind: TargetKind }
export interface SavedProject {kind:TargetKind;target:string;label:string;tools:string[];config:Record<string,unknown>}
export interface ToolInfo { tool: string; available: boolean }
export interface IntelligenceResult { knowledge: {objective:string;audit_objective?:string;audit_instructions?:string;instruction_interpretation?:string;public?:{status?:string;http_status?:number;routes?:string[];features?:string[];controls?:Record<string,number>};features:string[];routes:Array<{path:string;evidence:string[]}>;levels:Record<string,{status:string;evidence:string[]}>;limitations:string[]};test_plan:Array<{id:string;path:string;purpose:string;status:string;verification:string}>;verification_status:string }
export interface StartInput { kind: TargetKind; target: string; label: string; environment: Environment; origin: string; authorized: boolean; tools: string[]; advanced: Record<string, unknown> }
export interface SecurityComparison { rows: Array<{state: string; tool: string; identity: string; rule: string; location: string; classification_before?: string; classification_after?: string}>; unidentified_before: number; unidentified_after: number; limitations: string[] }

export const activeJob = (s: string) => s === 'RUNNING' || s === 'CANCELLING';
export const eligibleSecurity = (f: SecurityFinding) => !['LEGITIMATE_FUNCTIONALITY','HISTORICAL_REMEDIATED','FALSE_POSITIVE'].includes(f.classification);

async function req<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api/local${path}`, { method, headers: { authorization: `Bearer ${getWorkspaceKey()}`, 'x-frisq-local': '1', ...(body === undefined ? {} : {'content-type':'application/json'}) }, ...(body === undefined ? {} : {body:JSON.stringify(body)}), ...(signal ? {signal} : {}), cache:'no-store' });
  let data: unknown;
  try { data = await res.json(); } catch { throw new Error('Local FRISQ service is unavailable. Start FRISQ using 2-START.bat.'); }
  if (!res.ok) throw new Error((data as {error?:{message?:string}})?.error?.message ?? 'Local FRISQ request failed.');
  return data as T;
}
export const localApi = {
  status: (signal?:AbortSignal) => req<{local:true;version:string}>('/status','GET',undefined,signal),
  jobs: () => req<{jobs:LocalJob[]}>('/jobs'),
  projects: () => req<{projects:Project[]}>('/projects'),
  tools: () => req<{tools:ToolInfo[]}>('/tools'),
  previewIntelligence: (input:StartInput) => req<IntelligenceResult>('/intelligence/preview','POST',input),
  start: (input:StartInput) => req<LocalJob>('/jobs','POST',input),
  browse: () => req<{path:string}>('/browse-folder','POST',{}),
  project: (id:string) => req<SavedProject>(`/projects/${id}`),
  update: (id:string,input:StartInput) => req<{id:string;label:string}>(`/projects/${id}`,'POST',input),
  save: (input:StartInput) => req<{id:string;label:string}>('/projects','POST',input),
  deleteProject: (id:string) => req<{deleted:boolean}>(`/projects/${id}`,'DELETE'),
  get: (id:string, signal?:AbortSignal) => req<JobDetail>(`/jobs/${id}`,'GET',undefined,signal),
  cancel: (id:string) => req<LocalJob>(`/jobs/${id}/cancel`,'POST',{}),
  verify: (id:string) => req<LocalJob>(`/jobs/${id}/verify`,'POST',{authorized:true}),
  compare: (id:string) => req<SecurityComparison>(`/jobs/${id}/compare`),
  prompt: (id:string,indices:number[],assistant:string,include_checks:boolean) => req<{prompt:string}>(`/jobs/${id}/prompt`,'POST',{indices,assistant,include_checks}),
  deleteJob: (id:string) => req<{deleted:boolean}>(`/jobs/${id}`,'DELETE'),
};
export function websiteLink(id:string):string {
  try { return localStorage.getItem(`frisq.website.${id}`) ?? ''; } catch { return ''; }
}
export function storeWebsiteLink(id:string,website:string):void {
  try { localStorage.setItem(`frisq.website.${id}`,website); } catch { /* current navigation still carries the ID */ }
}
export function downloadFile(name:string,content:string,type='application/json') {
  const url=URL.createObjectURL(new Blob([content],{type}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
