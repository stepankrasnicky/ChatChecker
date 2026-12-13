// Capabilities reviewed against provider docs on 2026-10-29.
// Unknown models keep their defaults; never guess levels from a provider name alone.
const basic=['low','medium','high'];
const extended=[...basic,'xhigh'];
const full=[...extended,'max'];
const capabilities={
 gemini:{
  'gemini-3.8-flash':basic,'gemini-3.6-flash':basic,
  'gemini-3.5-flash-lite':basic,'gemini-3.1-flash-lite':basic,
  'gemini-3-flash-preview':basic,'gemini-4-argon':basic
 },
 openai:{
  'gpt-6-astra':full,'gpt-6.1-sol':full,'gpt-6-sol':full,'gpt-6-luna':full,
  'gpt-5.2':extended,'gpt-5':basic,'gpt-5-mini':basic,'gpt-5-nano':basic
 },
 anthropic:{
  'claude-fable-5-1':full,'claude-mythos-5-1':full,
  'claude-fable-5':full,'claude-mythos-5':full,
  'claude-opus-5-5':full,'claude-opus-5':full,
  'claude-opus-4-8':full,'claude-opus-4-7':full,
  'claude-sonnet-5-5':full,'claude-sonnet-5':full,'claude-haiku-5-5':full,
  'claude-opus-4-6':[...basic,'max'],'claude-sonnet-4-6':[...basic,'max']
 }
};
export function reasoningOptions(provider,model){
 const models=Object.hasOwn(capabilities,provider)?capabilities[provider]:{};
 return ['default',...(Object.hasOwn(models,model)?models[model]:[])];
}
export function selectedModelParts(selected){
 const separator=selected.indexOf(':');
 return separator<0?{provider:'gemini',model:selected}:
  {provider:selected.slice(0,separator),model:selected.slice(separator+1)};
}
export function reasoningSettings(models){
 return Object.fromEntries(models.map(selected=>{
  const {provider,model}=selectedModelParts(selected);
  return [selected,reasoningOptions(provider,model)];
 }));
}
export function validateReasoning(provider,model,effort='default'){
 if(!reasoningOptions(provider,model).includes(effort))
  throw new Error('Choose a supported reasoning level for this model.');
 return effort;
}
export function applyReasoning(body,provider,model,effort='default'){
 validateReasoning(provider,model,effort);
 if(effort==='default')return body;
 if(provider==='gemini')return {...body,generationConfig:{...body.generationConfig,
  thinkingConfig:{...body.generationConfig?.thinkingConfig,thinkingLevel:effort}}};
 if(provider==='openai')return {...body,reasoning:{...body.reasoning,effort}};
 if(provider==='anthropic')return {...body,output_config:{...body.output_config,effort}};
 return body;
}
