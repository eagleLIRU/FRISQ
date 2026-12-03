import { test } from 'vitest';
import assert from 'node:assert/strict';
import { applicableTools, buildAuditTarget, repairOriginText, savedTargetMode, validateAuditOrigin, SOURCE_TOOLS, RUNTIME_TOOLS } from '../../src/lib/auditTarget';

const base = {mode:'online',target:'https://example.com',origin:'',sourceFolder:'',environment:'production',selected:[...SOURCE_TOOLS,...RUNTIME_TOOLS],intelligence:true} as const;
const build = (overrides: Partial<Parameters<typeof buildAuditTarget>[0]> = {}) => buildAuditTarget({...base,selected:[...base.selected],...overrides});

test('corrects missing scheme colon without changing the host', () => {
  assert.equal(repairOriginText('https//example.com'), 'https://example.com');
  assert.equal(repairOriginText(' https://www.example.com/ '), 'https://www.example.com/');
  assert.equal(repairOriginText('example.com'), 'example.com');
  assert.equal(validateAuditOrigin('https//example.com',true,true),'https://example.com');
});
test('online production uses entered URL as both runtime target and origin', () => {
  assert.deepEqual(build({target:'https//example.com'}),{kind:'runtime',target:'https://example.com',origin:'https://example.com',environment:'production',tools:[],publicDiscovery:true});
});
test('online staging retains selected runtime checks and does not enable production discovery', () => {
  assert.deepEqual(build({environment:'staging',selected:['playwright','playwright-journeys','playwright','frisq']}),{kind:'runtime',target:'https://example.com',origin:'https://example.com',environment:'staging',tools:['playwright','playwright-journeys'],publicDiscovery:false});
});
test('local project remains source-only unless a runtime origin is provided', () => {
  const target='C:\\Projects\\fixture';
  assert.deepEqual(build({mode:'folder',target,environment:'local'}),{kind:'folder',target,origin:'',environment:'local',tools:SOURCE_TOOLS,publicDiscovery:false});
  assert.deepEqual(build({mode:'folder',target,origin:'http://localhost:3000',environment:'local'}).tools,[...SOURCE_TOOLS,...RUNTIME_TOOLS]);
});
test('local running app sends URL and optional source folder through the correct contract', () => {
  const target='http://127.0.0.1:3000';
  assert.deepEqual(build({mode:'runtime',target,environment:'local'}),{kind:'runtime',target,origin:target,environment:'local',tools:RUNTIME_TOOLS,publicDiscovery:false});
  assert.deepEqual(build({mode:'runtime',target,sourceFolder:'C:\\Projects\\fixture',environment:'local'}),{kind:'folder',target:'C:\\Projects\\fixture',origin:target,environment:'local',tools:[...SOURCE_TOOLS,...RUNTIME_TOOLS],publicDiscovery:false});
});
test('source plus production origin never enables runtime scanner checks', () => {
  assert.deepEqual(build({mode:'runtime',target:'https://example.com',sourceFolder:'C:\\Projects\\fixture',environment:'production'}).tools,SOURCE_TOOLS);
  assert.deepEqual(applicableTools('online','production','https://example.com','C:\\Unexpected'),[]);
});
test('registered projects reuse the stored target and configuration', () => {
  assert.deepEqual(build({mode:'registered',target:'saved:fixture',selected:[],environment:'local'}),{kind:'registered',target:'saved:fixture',origin:'',environment:'local',tools:[],publicDiscovery:false});
});
test('GitHub repository target is not interpreted as a running URL', () => {
  assert.deepEqual(build({mode:'github',target:'https://github.com/owner/repo',environment:'local'}),{kind:'github',target:'https://github.com/owner/repo',origin:'',environment:'local',tools:SOURCE_TOOLS,publicDiscovery:false});
});
test('online and local error messages identify the correct target', () => {
  assert.throws(()=>build({target:'not a URL'}),/Online application URL/);
  assert.throws(()=>build({mode:'runtime',target:'not a URL',environment:'local'}),/Running application origin/);
  assert.throws(()=>build({target:''}),/online application URL/);
  assert.throws(()=>build({environment:'local'}),/production or authorised staging/);
});
test('dangerous or invalid origin forms are rejected instead of guessed', () => {
  for (const url of ['https://example.com/login','https://example.com?x=1','https://example.com#x','https://user@example.com','https://example.com\\evil','https://example.com:bad','javascript:alert(1)','file:///etc/passwd','http://example.com','https://example.com:99999']) {
    assert.throws(()=>validateAuditOrigin(url,true,true),{name: 'Error'},url);
  }
  assert.throws(()=>validateAuditOrigin('http://127.1:3000',false,true));
  assert.equal(validateAuditOrigin('http://[::1]:3000',false,true),'http://[::1]:3000');
});
test('empty check selection cannot silently start an audit with discovery disabled', () => {
  assert.throws(()=>build({intelligence:false}),/Select at least one applicable check/);
  assert.equal(build({environment:'staging',intelligence:false,selected:['playwright']}).publicDiscovery,false);
});
test('saved mode restoration preserves online, local runtime and hybrid source choices', () => {
  assert.equal(savedTargetMode('runtime',{target_mode:'online',environment:'staging'}),'online');
  assert.equal(savedTargetMode('folder',{target_mode:'runtime',environment:'local'}),'runtime');
  assert.equal(savedTargetMode('runtime',{target_mode:'runtime',environment:'staging'}),'runtime');
  assert.equal(savedTargetMode('folder',{}),'folder');
  assert.equal(savedTargetMode('runtime',{environment:'staging',origin:'http://localhost:3000'}),'runtime');
  assert.equal(savedTargetMode('runtime',{environment:'staging',origin:'https://example.com'}),'online');
  assert.equal(savedTargetMode('runtime',{public_discovery_enabled:true}),'online');
});
