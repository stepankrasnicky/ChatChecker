import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiCatalog, geminiPriceTier } from '../gemini-models.mjs';
const date=()=>Date.parse('2026-10-29T12:00:00Z');
const key='fake-gemini-key-for-discovery';
const model=(id,extra={})=>({name:'models/'+id,displayName:id,supportedGenerationMethods:['generateContent'],...extra});
test('catalog lists text models across pages, keeps secrets in headers, and never generates content',async()=>{
  const calls=[];
  const catalog=createGeminiCatalog({now:date,http:async(url,options)=>{
    calls.push({url,options});
    assert.equal(options.method,'GET');
    assert.equal(options.headers['x-goog-api-key'],key);
    assert.ok(!url.includes(key));
    return {ok:true,status:200,data:calls.length===1?{
      models:[model('gemini-3.8-flash'),model('gemini-4-argon'),model('gemini-3.8-flash-image'),model('gemini-live-audio'),model('gemini-embedding',{supportedGenerationMethods:['embedContent']})],
      nextPageToken:'next page +'
    }:{models:[model('gemini-3.8-flash'),model('gemini-future-flash'),model('gemini-nano-banana-2.1'),model('gemini-omni-1.1-flash')]}};
  }});
  const result=await catalog.list(key);
  assert.deepEqual(result.models.map(x=>x.id).sort(),['gemini-3.8-flash','gemini-4-argon','gemini-future-flash']);
  assert.equal(result.billingTier,'unknown');
  assert.equal(result.models.find(x=>x.id==='gemini-3.8-flash').priceTier,'free');
  assert.equal(result.models.find(x=>x.id==='gemini-4-argon').priceTier,'paid');
  assert.equal(result.models.find(x=>x.id==='gemini-future-flash').priceTier,'unknown');
  assert.equal(new URL(calls[1].url).searchParams.get('pageToken'),'next page +');
  assert.ok(!JSON.stringify(result).includes(key));
});
test('catalog shares concurrent reads, isolates keys, and refreshes after expiry',async()=>{
  let now=date(),calls=0;
  const catalog=createGeminiCatalog({now:()=>now,http:async()=>{calls++;return {ok:true,status:200,data:{models:[model('gemini-3.8-flash')]}};}});
  await Promise.all([catalog.list(key),catalog.list(key)]);
  assert.equal(calls,1);
  await catalog.list(key+'different');assert.equal(calls,2);
  now+=6*60000;await catalog.list(key);assert.equal(calls,3);
});
test('catalog failures are sanitized, briefly cached and never retried automatically',async()=>{
  let calls=0;
  const catalog=createGeminiCatalog({now:date,http:async()=>{calls++;throw new Error(key);}});
  for(let i=0;i<2;i++)await assert.rejects(catalog.list(key),error=>error.status===503 && !error.message.includes(key));
  assert.equal(calls,1);
  for(const status of [400,403,429]){
    const c=createGeminiCatalog({now:date,http:async()=>({ok:false,status,data:{error:{message:key}}})});
    await assert.rejects(c.list(key),error=>error.status===(status===429?429:400) && !error.message.includes(key));
  }
});
test('catalog rejects malformed results, loops, unsuitable models and echoed secrets',async()=>{
  for(const data of [{models:'wrong'},{models:[model('gemini-3.8-flash',{displayName:key})]},{models:[model('gemini-3.8-flash')],nextPageToken:'again'}, {models:[model('gemini-pro-tts')]}]){
    let calls=0;
    const catalog=createGeminiCatalog({now:date,http:async()=>{calls++;return {ok:true,status:200,data};}});
    await assert.rejects(catalog.list(key));
    assert.ok(calls<=2);
  }
});
test('pricing labels use exact reviewed IDs, with unknown for new aliases or outdated pricing',()=>{
  assert.equal(geminiPriceTier('gemini-3.5-flash-lite',date()),'free');
  assert.equal(geminiPriceTier('gemini-3.1-pro-preview',date()),'paid');
  assert.equal(geminiPriceTier('gemini-3.8-flash-latest',date()),'unknown');
  assert.equal(geminiPriceTier('gemini-3.8-flash',date()+31*86400000),'unknown');
});
