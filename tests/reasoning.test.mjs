import test from 'node:test';
import assert from 'node:assert/strict';
import { reasoningOptions, validateReasoning, applyReasoning } from '../reasoning.mjs';
import { providerRequest, providerTransport } from '../providers.mjs';
import { buildRequest } from '../checker.mjs';

test('reasoning choices depend on the exact provider and model', () => {
 assert.deepEqual(reasoningOptions('gemini','gemini-3.8-flash'),['default','low','medium','high']);
 assert.deepEqual(reasoningOptions('openai','gpt-6-astra'),['default','low','medium','high','xhigh','max']);
 assert.deepEqual(reasoningOptions('openai','gpt-5.2'),['default','low','medium','high','xhigh']);
 assert.deepEqual(reasoningOptions('anthropic','claude-opus-4-6'),['default','low','medium','high','max']);
 assert.deepEqual(reasoningOptions('anthropic','claude-opus-5-5'),['default','low','medium','high','xhigh','max']);
 for(const [provider,model] of [['openai','gpt-4.1'],['gemini','gemini-unknown'],['groq','gpt-6-astra'],['openai','gpt-5.2-pro']])
  assert.deepEqual(reasoningOptions(provider,model),['default']);
});
test('invalid or unsupported reasoning is rejected rather than silently lowered',()=>{
 for(const value of ['max','xhigh','bogus',null,{},1])
  assert.throws(()=>validateReasoning('gemini','gemini-3.8-flash',value),/reasoning/i);
 assert.equal(validateReasoning('gemini','gemini-3.8-flash',undefined),'default');
});
test('native request settings are applied without changing the original request or caps',()=>{
 const input=buildRequest('A claim.');
 assert.deepEqual(applyReasoning(input,'gemini','gemini-3.8-flash','default'),input);
 const gemini=applyReasoning(input,'gemini','gemini-3.8-flash','low');
 assert.equal(gemini.generationConfig.thinkingConfig.thinkingLevel,'low');
 assert.equal(input.generationConfig.thinkingConfig,undefined);
 assert.equal(gemini.generationConfig.maxOutputTokens,input.generationConfig.maxOutputTokens);
 const openai=providerRequest('openai','gpt-6-astra',input,'max');
 assert.deepEqual(openai.body.reasoning,{effort:'max'});
 const claude=providerRequest('anthropic','claude-opus-5-5',input,'xhigh');
 assert.deepEqual(claude.body.output_config,{effort:'xhigh'});
 assert.equal(providerRequest('openai','gpt-6-astra',input).body.reasoning,undefined);
 assert.throws(()=>providerRequest('gemini','gemini-3.8-flash',input,'max'),/reasoning/i);
});
test('account transport sends the selected native reasoning level',async()=>{
 let sent;
 const transport=providerTransport('openai','gpt-6-astra',async(url,options)=>{
  sent=options.body;
  return {status:200,ok:true,data:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{}'}]}]}};
 },'high');
 await transport('unused','fake-key',buildRequest('A claim.'),60);
 assert.equal(sent.reasoning.effort,'high');
});
