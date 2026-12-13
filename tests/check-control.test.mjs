
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { withCheckControl, checkSignal, throwIfCancelled } from '../check-control.mjs';
import { withCredentials } from '../credential-context.mjs';
import { checkAnswer } from '../stage2.mjs';
import { postJson, reserveAttempt } from '../gemini.mjs';
import { requestJson } from '../http-json.mjs';
import { runCode } from '../code-runner.mjs';
import { createCheckProgress } from '../check-progress.mjs';

const context={provider:'openai',model:'test-model',key:'fake-ai-key',searchKey:'fake-search-key'};
const text='Paris is in France. Berlin is in Germany.';
const claims=['Paris is in France.','Berlin is in Germany.'].map(text=>({text,excerpt:text,confidence:'high',reason:'Test belief.'}));
const envelope=value=>({status:200,body:{candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]}});
const extraction=()=>envelope({claims,truncated:false,noClaimsReason:''});
async function workspace(t){
 const dir=await mkdtemp(join(tmpdir(),'cc-cancel-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return dir;
}
const run=(controller,action)=>withCheckControl(controller.signal,()=>withCredentials(context,action));

test('progress plans match each mode and include consistency only when selected',()=>{
 for(const [stage,extra,total] of [[1,false,2],[1,true,3],[2,false,4],[2,true,5],[3,false,5],[3,true,6]]){
   const update=createCheckProgress(stage,extra);
   assert.equal(update({phase:'claims'}).totalSteps,total);
   const finished=update({phase:'results'});
   assert.equal(finished.step,total);
   assert.ok(finished.percent<100,'No completion claim before the report arrives');
 }
 const update=createCheckProgress(2);
 const searching=update({phase:'sources',current:4,total:6});
 assert.equal(searching.message,'Step 2 of 4: Searching sources (claim 4 of 6)');
 assert.equal(searching.percent,37);
 assert.ok(update({phase:'claims'}).percent>=searching.percent);
});

test('cancel before starting spends no local attempt and contexts stay separate',async t=>{
 const dir=await workspace(t),a=new AbortController(),b=new AbortController();
 a.abort();
 await assert.rejects(run(a,()=>reserveAttempt(dir,'test-model')),{name:'AbortError'});
 assert.deepEqual(await readdir(dir),[]);
 await Promise.all([
   assert.rejects(withCheckControl(a.signal,async()=>{}),{name:'AbortError'}),
   withCheckControl(b.signal,async()=>{await Promise.resolve();assert.equal(checkSignal(),b.signal);throwIfCancelled();})
 ]);
 assert.equal(checkSignal(),undefined);
});

test('cancel during extraction does not fall through to local runs or consistency',async t=>{
 const projectDir=await workspace(t),controller=new AbortController();let calls=0,runs=0;
 await assert.rejects(run(controller,()=>checkAnswer(text,{projectDir,model:'test-model',stage:3,consistency:true,
   transport:async()=>{calls++;controller.abort();return extraction();},
   codeCheck:async()=>{runs++;},sandboxSetup:async()=>{runs++;}
 })),{name:'AbortError'});
 assert.equal(calls,1);assert.equal(runs,0);
});

test('cancel during search prevents later searches, evidence assessment and consistency',async t=>{
 const projectDir=await workspace(t),controller=new AbortController();let ai=0,searches=0;
 const progress=[];
 await assert.rejects(run(controller,()=>checkAnswer(text,{projectDir,model:'test-model',stage:2,consistency:true,
   onProgress:(_message,detail)=>progress.push(detail),
   transport:async()=>{ai++;return extraction();},
   searchTransport:async()=>{searches++;controller.abort();throw Error('aborted transport');}
 })),{name:'AbortError'});
 assert.equal(ai,1);assert.equal(searches,1);
 assert.deepEqual(progress.find(p=>p.phase==='sources'),{phase:'sources',current:1,total:2});
});

test('cancel during consistency prevents the next review',async t=>{
 const projectDir=await workspace(t),controller=new AbortController();let calls=0;
 await assert.rejects(run(controller,()=>checkAnswer(text,{projectDir,model:'test-model',stage:1,consistency:true,
   transport:async()=>{if(++calls===1)return extraction();controller.abort();throw Error('transport cancelled');}
 })),{name:'AbortError'});
 assert.equal(calls,2);
});

test('curl and fetch connections really stop when the check is cancelled', {timeout:10000},async()=>{
 for(const kind of ['curl','fetch']){
   const controller=new AbortController();
   let ended;
   const closed=new Promise(resolve=>{ended=resolve;});
   const server=createServer((req,res)=>{
     res.once('close',ended);
     req.resume();
     req.once('end',()=>controller.abort());
   });
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   const url='http://127.0.0.1:'+server.address().port;
   try{
     await assert.rejects(withCheckControl(controller.signal,()=>kind==='curl'
       ?postJson(url,'fake-test-key',{test:true},30)
       :requestJson(url,{method:'POST',body:{test:true},timeout:30000})),{name:'AbortError'});
     await closed;
   }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 }
});

test('cancelled code run still removes only its own container with cancellation disabled for cleanup',async()=>{
 const controller=new AbortController(),calls=[];
 const sandbox={available:true,context:'desktop-linux',images:{javascript:'sha256:'+'a'.repeat(64)},missing:{}};
 await assert.rejects(withCheckControl(controller.signal,()=>runCode({language:'javascript',code:'while(true){}'},{
   sandbox,docker:async(args,options)=>{
     calls.push({args,options});
     if(args.includes('run'))controller.abort();
     return {exitCode:0,stdout:'',stderr:''};
   }
 })),{name:'AbortError'});
 assert.equal(calls.length,2);
 const name=calls[0].args[calls[0].args.indexOf('--name')+1];
 assert.deepEqual(calls[1].args,['--context','desktop-linux','rm','--force',name]);
 assert.equal(calls[1].options.signal,null);
});
