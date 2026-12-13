// Explicit OFFLINE fixture; fake model responses only. Never reads .env or runs Docker.
import { createWebServer } from '../../web-server.mjs';
import { addConsistency } from '../../consistency.mjs';
import { withCredentials } from '../../credential-context.mjs';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const directory=await mkdtemp(join(tmpdir(),'cc-consistency-preview-'));
const server=createWebServer({projectDir:directory,check:async(answer,options)=>{
  const report={stage:options.stage,model:options.model,disclaimer:'OFFLINE TEST — simulated judgments.',
    claims:[{id:1,text:answer,excerpt:answer,start:0,end:answer.length,confidence:'high',reason:'Sample initial view.',
      status:'verified',verificationReason:'Simulated evidence for browser testing only.',sourceChecked:true,
      sources:[{url:'https://example.org',title:'Offline sample',quote:answer,kind:'page-text'}]}],
    warnings:['OFFLINE TEST: no real sources, AI calls or execution.'],geminiAttempts:[],searchesCompleted:0,searchAttempts:0,
    runChecks:[],noClaimsReason:'',truncated:false};
  if(!options.consistency)return report;
  let pass=0;
  return withCredentials({provider:'gemini',model:options.model,key:'offline-provider-key'},()=>addConsistency(answer,report,
    {...options,projectDir:directory,transport:async()=>{
      await new Promise(resolve=>setTimeout(resolve,300));
      pass++;
      if(answer.startsWith('TEST_FAILURE') && pass===2)return {status:503,body:null};
      return {status:200,body:{candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({assessments:[
        {claimId:1,verdict:pass===1?'likely_true':'likely_false',reason:pass===1?'Simulated supporting opinion.':'Simulated opposing opinion <script>not executable</script>.'}
      ]})}]}}]}};
    }}));
}});
server.listen(4321,'127.0.0.1',()=>console.log('OFFLINE Consistency preview at http://127.0.0.1:4321'));
