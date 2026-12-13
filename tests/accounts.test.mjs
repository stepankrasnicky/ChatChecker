import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault } from '../accounts.mjs';
import { providerRequest, providerResponse } from '../providers.mjs';
import { withCredentials } from '../credential-context.mjs';
import { readApiKey } from '../gemini.mjs';
import { buildRequest, parseReport } from '../checker.mjs';

test('encrypted secrets are randomized, tamper evident and bound to their owner/provider', () => {
  const vault = createVault('ab'.repeat(32));
  const a = vault.seal('private-key', 'user-a:gemini');
  assert.notEqual(a, vault.seal('private-key', 'user-a:gemini'));
  assert.ok(!a.includes('private-key'));
  assert.equal(vault.open(a, 'user-a:gemini'), 'private-key');
  assert.throws(() => vault.open(a, 'user-b:gemini'));
  assert.throws(() => vault.open(a, 'user-a:openai'));
  assert.throws(() => vault.open(a.slice(0,-5) + 'AAAAA', 'user-a:gemini'));
  assert.throws(() => createVault('short'));
});
test('account credentials never fall back to host env, including concurrent users', async () => {
  await Promise.all(['a','b'].map(key => withCredentials({key, model:'test-model', provider:'openai'}, async () => {
    await new Promise(resolve => setTimeout(resolve,5));
    assert.equal(await readApiKey('unused'), key);
    await assert.rejects(readApiKey('unused','TAVILY_API_KEY'), /connect.*Tavily/i);
  })));
});
test('provider adapters retain structured report validation and reject incomplete responses', () => {
  const body=buildRequest('A claim.');
  const request=providerRequest('openai','model-id',body);
  assert.equal(request.url,'https://api.openai.com/v1/responses');
  assert.equal(request.body.store,false);
  assert.equal(request.body.model,'model-id');
  assert.match(request.body.instructions,/untrusted/);
  const text=JSON.stringify({claims:[],truncated:false,noClaimsReason:'No factual claims.'});
  const response=providerResponse('openai',{status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]});
  assert.equal(parseReport(response,'A claim.','model-id').claims.length,0);
  assert.throws(()=>providerResponse('openai',{status:'incomplete',output:[]}));
  assert.equal(providerRequest('anthropic','claude-test',body).body.max_tokens,6000);
  assert.throws(()=>providerResponse('anthropic',{stop_reason:'max_tokens',content:[]}));
  assert.throws(()=>providerRequest('unknown','x',body));
});

import { providerTransport, validateConnection } from '../providers.mjs';
import { checkWithRuns } from '../stage3.mjs';
import { requestJson } from '../http-json.mjs';

test('all adapters forward the selected model and correct authentication with one request',async()=>{
  const reportText=JSON.stringify({claims:[],truncated:false,noClaimsReason:'No factual claims.'});
  for(const provider of ['gemini','openai','anthropic','groq','openrouter']) {
    let calls=0;
    const send=providerTransport(provider,'chosen-model',async(url,options)=>{
      calls++;
      if(provider==='gemini') {
        assert.match(url,/models\/chosen-model:generateContent$/);
        assert.equal(options.headers['x-goog-api-key'],'private-provider-key');
      } else {
        assert.equal(options.body.model,'chosen-model');
        assert.equal(options.headers.Authorization,'Bearer private-provider-key');
      }
      if(provider==='anthropic')assert.equal(options.headers['anthropic-version'],'2023-06-01');
      if(provider==='openrouter')assert.equal(options.body.provider.allow_fallbacks,false);
      const data=provider==='gemini'?{candidates:[{finishReason:'STOP',content:{parts:[{text:reportText}]}}]}:
        provider==='openai'?{status:'completed',output:[{type:'message',content:[{type:'output_text',text:reportText}]}]}:
        provider==='anthropic'?{stop_reason:'end_turn',content:[{type:'text',text:reportText}]}:
        {choices:[{finish_reason:'stop',message:{content:reportText}}]};
      return {ok:true,status:200,data};
    });
    const response=await send('unused','private-provider-key',buildRequest('A claim.'),60);
    assert.equal(parseReport(response.body,'A claim.','chosen-model').claims.length,0);
    assert.equal(calls,1);
  }
});
test('provider failure preserves status and never accepts an error page as a report',async()=>{
  const send=providerTransport('openai','model',async()=>({ok:false,status:429,data:null}));
  assert.deepEqual(await send('unused','key',buildRequest('A claim.'),60),{status:429,body:null});
  assert.throws(()=>validateConnection({provider:'__proto__',key:'fake-secret-value',model:'a'}));
  assert.throws(()=>validateConnection({provider:'openai',key:'fake-secret-value',model:'https://bad.invalid/ model'}));
});
test('code output cannot echo another saved provider key',async()=>{
  const secret='other-provider-secret';
  const report=await withCredentials({key:'active-provider-secret',searchKey:'search-provider-secret',secrets:[secret]},()=>checkWithRuns(
    '```javascript\nconsole.log("example");\n```',
    {projectDir:'unused',webCheck:async()=>({stage:2,claims:[],warnings:[],geminiAttempts:[],noClaimsReason:'No claims.'}),
      sandboxSetup:async()=>({available:true}),
      codeCheck:async()=>({status:'executed',stdout:secret,reason:'Ran.'})}));
  assert.ok(!JSON.stringify(report).includes(secret));
  assert.equal(report.runChecks[0].status,'error');
});
test('bounded HTTP client discards error bodies and rejects oversized success responses',async()=>{
  const error=await requestJson('https://example.invalid',{fetchImpl:async()=>new Response('private error detail',{status:401})});
  assert.equal(error.data,null);
  await assert.rejects(requestJson('https://example.invalid',{fetchImpl:async()=>new Response('x'.repeat(2*1024*1024+1))}),/size limit/);
  await assert.rejects(requestJson('https://example.invalid',{fetchImpl:async()=>new Response('not json')}),/unreadable/);
});
