import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkAnswer } from '../stage2.mjs';
import { withCredentials } from '../credential-context.mjs';
import { providerTransport } from '../providers.mjs';
import { config } from '../config.mjs';
import { usageDay, counterName } from '../usage.mjs';
const claim='Paris is the capital of France.';
function reply(value){return {candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]};}
test('all four account AI calls carry reasoning, with original request counts',async t=>{
 const projectDir=await mkdtemp(join(tmpdir(),'chatchecker-effort-'));
 t.after(()=>rm(projectDir,{recursive:true,force:true}));
 const model=config.primaryModel,seen=[];
 const transport=providerTransport('gemini',model,async(url,options)=>{
  seen.push(options.body.generationConfig.thinkingConfig.thinkingLevel);
  const data=seen.length===1?{claims:[{text:claim,excerpt:claim,confidence:'high',reason:'Model opinion.'}],truncated:false,noClaimsReason:''}:
   seen.length===2?{assessments:[{claimId:1,status:'verified',reason:'Supported.',citations:[{sourceId:'c1s1',quote:claim}]}]}:
   {assessments:[{claimId:1,verdict:'likely_true',reason:'Model opinion.'}]};
  return {status:200,ok:true,data:reply(data)};
 },'low');
 const report=await withCredentials({provider:'gemini',model,key:'fake-gemini-secret',searchKey:'fake-search-secret'},
  ()=>checkAnswer(claim,{projectDir,model,effort:'low',stage:2,consistency:true,transport,
   searchTransport:async()=>({status:200,body:{results:[{title:'France',url:'https://example.org/france',raw_content:claim}]}})}));
 assert.deepEqual(seen,['low','low','low','low']);
 assert.equal(report.consistency.completedPasses,2);
 assert.equal(report.claims[0].status,'verified');
 const slots=await readdir(join(projectDir,'.chatchecker','usage',usageDay(),counterName(model,'gemini')));
 assert.equal(slots.length,4);
});
test('unsupported reasoning cannot reserve a local attempt',async t=>{
 const projectDir=await mkdtemp(join(tmpdir(),'chatchecker-effort-invalid-'));
 t.after(()=>rm(projectDir,{recursive:true,force:true}));
 let calls=0;
 await withCredentials({provider:'gemini',model:config.primaryModel,key:'fake-gemini-secret'},
  ()=>assert.rejects(checkAnswer(claim,{projectDir,model:config.primaryModel,stage:1,effort:'max',transport:async()=>{calls++;}}),/reasoning/i));
 assert.equal(calls,0);
 assert.deepEqual(await readdir(projectDir),[]);
});
test('local Gemini sends reasoning through extraction, evidence and consistency',async t=>{
 const {writeFile}=await import('node:fs/promises');
 const projectDir=await mkdtemp(join(tmpdir(),'chatchecker-effort-local-'));
 t.after(()=>rm(projectDir,{recursive:true,force:true}));
 await writeFile(join(projectDir,'.env'),'GEMINI_API_KEY=fake-gemini-secret\nTAVILY_API_KEY=fake-search-secret\n');
 const seen=[];
 const transport=async(url,key,body)=>{
  seen.push(body.generationConfig.thinkingConfig.thinkingLevel);
  const value=seen.length===1?{claims:[{text:claim,excerpt:claim,confidence:'high',reason:'Opinion.'}],truncated:false,noClaimsReason:''}:
   seen.length===2?{assessments:[{claimId:1,status:'verified',reason:'Supported.',citations:[{sourceId:'c1s1',quote:claim}]}]}:
   {assessments:[{claimId:1,verdict:'likely_true',reason:'Opinion.'}]};
  return {status:200,body:reply(value)};
 };
 await checkAnswer(claim,{projectDir,model:config.primaryModel,stage:3,consistency:true,effort:'medium',transport,
  searchTransport:async()=>({status:200,body:{results:[{title:'France',url:'https://example.org/france',raw_content:claim}]}})});
 assert.deepEqual(seen,['medium','medium','medium','medium']);
});
