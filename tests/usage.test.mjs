import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readUsage,usageDay,nextUsageReset,counterName,requestCosts} from '../usage.mjs';
import {reserveAttempt} from '../gemini.mjs';
const date=new Date('2026-10-29T12:00:00Z');
async function directory(t){const path=await mkdtemp(join(tmpdir(),'chatchecker-usage-'));t.after(()=>rm(path,{recursive:true,force:true}));return path;}
test('usage reads existing attempt slots without creating counters or spending requests',async t=>{
 const projectDir=await directory(t);
 let report=await readUsage({projectDir,model:'gemini-3.8-flash',date});
 assert.equal(report.ai.used,0);assert.equal(report.ai.remaining,20);assert.equal(report.search.remaining,50);
 assert.deepEqual(await readdir(projectDir),[]);
 await reserveAttempt(projectDir,'gemini-3.8-flash',date);
 await reserveAttempt(projectDir,'gemini-3.8-flash',date);
 await reserveAttempt(projectDir,'tavily-search',date,50);
 report=await readUsage({projectDir,model:'gemini-3.8-flash',date});
 assert.equal(report.ai.used,2);assert.equal(report.ai.remaining,18);
 assert.equal(report.search.used,1);assert.equal(report.providerQuota.remaining,null);
 assert.equal(report.day,'2026-10-29');assert.equal(report.resetAt,'2026-10-30T07:00:00.000Z');
});
test('account model counters match the writer and never mix providers or local mode',async t=>{
 const projectDir=await directory(t),model='shared-model';
 await reserveAttempt(projectDir,counterName(model,'openai'),date);
 assert.equal((await readUsage({projectDir,model,provider:'openai',date})).ai.used,1);
 assert.equal((await readUsage({projectDir,model,provider:'anthropic',date})).ai.used,0);
 assert.equal((await readUsage({projectDir,model,date})).ai.used,0);
 assert.throws(()=>counterName('../secret'));
 assert.throws(()=>counterName('valid','../'));
});
test('day rollover and daylight saving resets use the same local counting day',()=>{
 assert.equal(usageDay(new Date('2026-10-29T06:59:59Z')),'2026-10-28');
 assert.equal(usageDay(new Date('2026-10-29T07:00:00Z')),'2026-10-29');
 assert.equal(nextUsageReset(new Date('2026-11-01T07:00:00Z')),'2026-11-02T08:00:00.000Z');
 assert.equal(nextUsageReset(new Date('2026-03-08T08:00:00Z')),'2026-03-09T07:00:00.000Z');
});
test('unreadable counters report unavailable rather than a false zero',async t=>{
 const projectDir=await directory(t);
 await mkdir(join(projectDir,'.chatchecker','usage'),{recursive:true});
 await writeFile(join(projectDir,'.chatchecker','usage',usageDay(date)),'invalid directory');
 const report=await readUsage({projectDir,model:'gemini-3.8-flash',date});
 assert.equal(report.ai.available,false);assert.equal(report.ai.used,null);assert.equal(report.ai.remaining,null);
 assert.equal(report.search.available,false);
});
test('exhausted limits clamp remaining requests to zero and ignore unrelated files',async t=>{
 const projectDir=await directory(t);
 const path=join(projectDir,'.chatchecker','usage',usageDay(date),'gemini-3.8-flash');
 await mkdir(path,{recursive:true});
 await Promise.all(Array.from({length:22},(_,i)=>writeFile(join(path,(i+1)+'.json'),'{}')));
 await writeFile(join(path,'notes.txt'),'not a request');
 const report=await readUsage({projectDir,model:'gemini-3.8-flash',date});
 assert.equal(report.ai.used,22);assert.equal(report.ai.remaining,0);
});
test('costs distinguish AI requests, searches, local execution and optional consistency',()=>{
 const costs=requestCosts();
 assert.deepEqual(costs.checks.map(c=>[c.stage,c.ai,c.search]),[[1,1,0],[2,2,10],[3,2,10]]);
 assert.equal(costs.consistency.ai,2);assert.equal(costs.consistency.search,0);
});
