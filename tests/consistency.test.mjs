import test from 'node:test';
import assert from 'node:assert/strict';
import { addConsistency, buildConsistencyRequest, parseConsistencyReview } from '../consistency.mjs';
import { checkAnswer } from '../stage2.mjs';
import { withCredentials } from '../credential-context.mjs';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const text='Paris is in France.';
const claim={id:1,text,excerpt:text,start:0,end:text.length,confidence:'high',reason:'Initial belief.',
 status:'verified',verificationReason:'Source says so.',sources:[{url:'https://example.org',quote:text}]};
const base=()=>({stage:2,model:'test-model',claims:[structuredClone(claim)],warnings:[],truncated:false,geminiAttempts:[1,2],attempt:2,disclaimer:'Base evidence report.'});
const envelope=value=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]});
const review=(verdict='likely_true')=>envelope({assessments:[{claimId:1,verdict,reason:'Independent judgment.'}]});
async function workspace(t){const dir=await mkdtemp(join(tmpdir(),'cc-consistency-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;}
const context={provider:'openai',model:'test-model',key:'test-personal-key',searchKey:'test-search-key'};
test('two differently worded reviews see identical claims but no previous verdicts',()=>{
 const a=buildConsistencyRequest(text,[claim],0),b=buildConsistencyRequest(text,[claim],1);
 assert.notEqual(a.systemInstruction.parts[0].text,b.systemInstruction.parts[0].text);
 assert.equal(a.contents[0].parts[0].text,b.contents[0].parts[0].text);
 assert.doesNotMatch(a.contents[0].parts[0].text,/Initial belief|Source says so|example.org/);
 assert.match(a.systemInstruction.parts[0].text,/untrusted/);
});
test('review parser rejects missing, duplicate, foreign, invalid or oversized assessments',()=>{
 assert.equal(parseConsistencyReview(review(),[claim]).assessments[0].verdict,'likely_true');
 for(const values of [[],[{claimId:99,verdict:'likely_true',reason:'x'}],
  [{claimId:1,verdict:'verified',reason:'x'}],[{claimId:1,verdict:'likely_true',reason:''}],
  [{claimId:1,verdict:'likely_true',reason:'x'.repeat(601)}],
  [{claimId:1,verdict:'likely_true',reason:'x'},{claimId:1,verdict:'likely_false',reason:'x'}]])
  assert.throws(()=>parseConsistencyReview(envelope({assessments:values}),[claim]));
 assert.throws(()=>parseConsistencyReview({candidates:[{finishReason:'MAX_TOKENS'}]},[claim]));
});
test('disagreement lowers confidence while preserving evidence and original base report',async t=>{
 const projectDir=await workspace(t);let calls=0;const original=base();
 const result=await withCredentials(context,()=>addConsistency(text,original,{projectDir,model:'test-model',
  transport:async()=>({status:200,body:review(++calls===1?'likely_true':'likely_false')})}));
 assert.equal(calls,2);assert.equal(result.claims[0].consistency.status,'disagreement');
 assert.equal(result.claims[0].confidence,'medium');assert.equal(original.claims[0].confidence,'high');
 assert.equal(result.claims[0].status,'verified');assert.deepEqual(result.claims[0].sources,claim.sources);
 assert.equal(result.consistency.completedPasses,2);assert.equal(result.consistency.attempts.length,2);
});
test('agreement never promotes low confidence or supplies verification',async t=>{
 const projectDir=await workspace(t);const original=base();original.claims[0].confidence='low';original.claims[0].status='unverified';
 const result=await withCredentials(context,()=>addConsistency(text,original,{projectDir,model:'test-model',transport:async()=>({status:200,body:review()})}));
 assert.equal(result.claims[0].confidence,'low');assert.equal(result.claims[0].status,'unverified');
 assert.equal(result.claims[0].consistency.status,'agreement');
});
test('failed first review stops without retry and preserves the base report',async t=>{
 const projectDir=await workspace(t);let calls=0;
 const result=await withCredentials(context,()=>addConsistency(text,base(),{projectDir,model:'test-model',transport:async()=>{calls++;return {status:503,body:null};}}));
 assert.equal(calls,1);assert.equal(result.consistency.completedPasses,0);assert.equal(result.consistency.attempts.length,1);
 assert.equal(result.claims[0].consistency.status,'incomplete');assert.equal(result.claims[0].status,'verified');assert.equal(result.partial,true);
});
test('empty claim list makes no extra calls and needs no credentials',async()=>{
 const result=await addConsistency('Question?',{...base(),claims:[],noClaimsReason:'Only a question.'},{transport:async()=>{throw Error('must not call');}});
 assert.equal(result.consistency.status,'skipped');assert.equal(result.consistency.completedPasses,0);
});
test('default and explicit off retain one-call Confidence behavior; invalid flags fail first',async t=>{
 const projectDir=await workspace(t);let calls=0;
 const options={projectDir,model:'test-model',stage:1,transport:async()=>{calls++;return {status:200,body:envelope({claims:[],truncated:false,noClaimsReason:'Only a question.'})};}};
 await withCredentials(context,()=>checkAnswer('Question?',options));
 await withCredentials(context,()=>checkAnswer('Question?',{...options,consistency:false}));
 assert.equal(calls,2);
 await assert.rejects(checkAnswer(text,{...options,consistency:'false'}),/consistency/i);
 assert.equal(calls,2);
});

import { formatReport } from '../checker.mjs';
import { formatSummary } from '../report-summary.mjs';
import { config } from '../config.mjs';

test('uncertainty lowers only high confidence; two negative reviews lower it to low',async t=>{
 const projectDir=await workspace(t);
 for(const [verdict,status,confidence] of [['uncertain','uncertain','medium'],['likely_false','agreement','low']]){
  const report=await withCredentials(context,()=>addConsistency(text,base(),{projectDir,model:'test-model',transport:async()=>({status:200,body:review(verdict)})}));
  assert.equal(report.claims[0].consistency.status,status);
  assert.equal(report.claims[0].confidence,confidence);
  assert.equal(report.claims[0].status,'verified');
 }
});
test('claim cap limits payloads and shows skipped claims without extra calls',async t=>{
 const projectDir=await workspace(t);let calls=0;
 const original=base();original.claims=Array.from({length:6},(_,i)=>({...claim,id:i+1}));
 const result=await withCredentials(context,()=>addConsistency(text,original,{projectDir,model:'test-model',transport:async(_url,_key,body)=>{
  calls++;const sent=JSON.parse(body.contents[0].parts[0].text).claims;
  assert.equal(sent.length,5);
  return {status:200,body:envelope({assessments:sent.map(item=>({claimId:item.claimId,verdict:'likely_true',reason:'A view.'}))})};
 }}));
 assert.equal(calls,2);assert.equal(result.claims[5].consistency.status,'skipped');
 assert.equal(result.consistency.status,'incomplete');assert.equal(result.partial,true);
});
test('second-call failure retains the first view without lowering confidence',async t=>{
 const projectDir=await workspace(t);let calls=0;
 const result=await withCredentials(context,()=>addConsistency(text,base(),{projectDir,model:'test-model',transport:async()=>{
  calls++;return calls===1?{status:200,body:review('likely_false')}:{status:503,body:null};
 }}));
 assert.equal(calls,2);assert.equal(result.consistency.completedPasses,1);
 assert.equal(result.claims[0].consistency.reviews.length,1);assert.equal(result.claims[0].confidence,'high');
 assert.equal(result.claims[0].consistency.status,'incomplete');assert.equal(result.consistency.attempts.length,2);
});
test('quota exhaustion prevents extra network requests and keeps base results',async t=>{
 const projectDir=await workspace(t);let calls=0;
 const originalLimit=config.dailyAttemptLimitPerModel;config.dailyAttemptLimitPerModel=1;
 try{
  const result=await withCredentials(context,()=>addConsistency(text,base(),{projectDir,model:'test-model',transport:async()=>{calls++;return {status:200,body:review()};}}));
  assert.equal(calls,1);assert.equal(result.consistency.completedPasses,1);
  assert.deepEqual(result.consistency.attempts,[1]);assert.equal(result.partial,true);
 }finally{config.dailyAttemptLimitPerModel=originalLimit;}
});
test('secret-bearing model output is withheld and stops further reviews',async t=>{
 const projectDir=await workspace(t);let calls=0;
 const result=await withCredentials({...context,secrets:['another-private-key']},()=>addConsistency(text,base(),{projectDir,model:'test-model',
  transport:async()=>{calls++;return {status:200,body:envelope({assessments:[{claimId:1,verdict:'likely_true',reason:'another-private-key'}]})};}}));
 assert.equal(calls,1);assert.equal(result.consistency.completedPasses,0);
 assert.ok(!JSON.stringify(result).includes('another-private-key'));
});
test('full reports and summaries show disagreement without stale no-consistency disclaimers',async t=>{
 const projectDir=await workspace(t);let calls=0;
 const original={...base(),stage:1,claims:[{...claim,status:undefined,sources:[]}]};
 const result=await withCredentials(context,()=>addConsistency(text,original,{projectDir,model:'test-model',
  transport:async()=>({status:200,body:review(++calls===1?'likely_true':'likely_false')})}));
 assert.match(formatReport(result),/CONSISTENCY/);
 assert.match(formatReport(result),/Direct review: likely true/);
 assert.match(formatReport(result),/Alternative framing: likely false/);
 assert.doesNotMatch(formatReport(result),/No web sources, code execution, or consistency checks/);
 assert.match(formatSummary(result),/AI disagreement/);
 assert.match(formatSummary(result),/Agreement is not proof/);
});

test('consistency full reports preserve valid terminal color escapes without leaking controls from reviews',()=>{
 const report={...base(),consistency:{completedPasses:2,attempts:[3,4],note:'Agreement is not proof.'},
  claims:[{...claim,consistency:{status:'disagreement',reason:'Different views.',reviews:[
    {name:'Direct review',verdict:'likely_true',reason:'text\u001b[2J'}
  ]}}]};
 const result=formatReport(report,{color:true});
 assert.match(result,/\u001b\[32m\[VERIFIED\]\u001b\[0m/);
 assert.ok(!result.includes('\u001b[2J'));
});
