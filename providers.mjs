import { requestJson } from './http-json.mjs';
import { config } from './config.mjs';
import { applyReasoning } from './reasoning.mjs';

export const providers = [
  { id: 'gemini', name: 'Google Gemini', link: 'https://aistudio.google.com/apikey', hint: 'Gemini API key from Google AI Studio', modelHint: config.primaryModel },
  { id: 'openai', name: 'OpenAI', link: 'https://platform.openai.com/api-keys', hint: 'OpenAI API key for GPT and supported Codex API models', modelHint: 'Exact model ID from your OpenAI account' },
  { id: 'anthropic', name: 'Anthropic Claude', link: 'https://platform.claude.com/settings/keys', hint: 'Claude API key from Claude Console', modelHint: 'Exact Claude model ID' },
  { id: 'groq', name: 'Groq', link: 'https://console.groq.com/keys', hint: 'Groq API key', modelHint: 'Exact model ID from Groq' },
  { id: 'openrouter', name: 'OpenRouter', link: 'https://openrouter.ai/settings/keys', hint: 'OpenRouter API key', modelHint: 'provider/model-name' },
  { id: 'tavily', name: 'Tavily Search', link: 'https://app.tavily.com', hint: 'Needed for Web Check and Code & Math', modelHint: '' }
];
export function validateConnection({provider, key, model = ''} = {}) {
  if (!providers.some(item => item.id === provider)) throw new Error('Choose a supported provider.');
  if (typeof key !== 'string' || key.length < 12 || key.length > 4096 || /[\s\x00-\x1f\x7f]/.test(key))
    throw new Error('Enter a valid API key without spaces.');
  if (provider !== 'tavily' && (typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(model)))
    throw new Error('Enter the exact model ID available in your provider account.');
  return { provider, key, model: provider === 'tavily' ? '' : model };
}
function schemaForProvider(schema) {
  if (Array.isArray(schema)) return schema.map(schemaForProvider);
  if (!schema || typeof schema !== 'object') return schema;
  const value = Object.fromEntries(Object.entries(schema).map(([key, item]) => [key, schemaForProvider(item)]));
  if (value.type) value.type = value.type.toLowerCase();
  if (value.type === 'object') value.additionalProperties = false;
  return value;
}
function buildProviderRequest(provider, model, body) {
  if (provider === 'gemini') return {
    url: 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', body };
  const system = body.systemInstruction.parts.map(part => part.text).join('\n');
  const text = body.contents.flatMap(content => content.parts.map(part => part.text)).join('\n');
  const schema = schemaForProvider(body.generationConfig.responseSchema);
  if (provider === 'openai') return { url: 'https://api.openai.com/v1/responses', body: {
    model, store: false, instructions: system, input: text, max_output_tokens: config.maxOutputTokens,
    text: { format: { type: 'json_schema', name: 'chatchecker_report', strict: true, schema } }
  }};
  if (provider === 'anthropic') return { url: 'https://api.anthropic.com/v1/messages', body: {
    model, max_tokens: config.maxOutputTokens, system: system + '\nReturn ONLY JSON matching this schema: ' + JSON.stringify(schema),
    messages: [{ role: 'user', content: text }]
  }};
  const endpoints = {groq:'https://api.groq.com/openai/v1/chat/completions', openrouter:'https://openrouter.ai/api/v1/chat/completions'};
  if (!Object.hasOwn(endpoints, provider)) throw new Error('Unsupported provider.');
  return {url:endpoints[provider],body:{model,max_tokens:config.maxOutputTokens,
    messages:[{role:'system',content:system + '\nReturn ONLY JSON matching this schema: ' + JSON.stringify(schema)},
      {role:'user',content:text}],response_format:{type:'json_object'},...(provider==='openrouter'?{provider:{allow_fallbacks:false}}:{})}};
}
export function providerRequest(provider, model, body, effort = 'default') {
  const request = buildProviderRequest(provider, model, body);
  return {...request, body: applyReasoning(request.body, provider, model, effort)};
}
export function providerResponse(provider, data) {
  if (provider === 'gemini') return data;
  let text;
  if (provider === 'openai') {
    if (data?.status !== 'completed') throw new Error('Incomplete response.');
    text = data.output?.filter(item => item.type === 'message').flatMap(item => item.content ?? [])
      .filter(item => item.type === 'output_text').map(item => item.text).join('');
  } else if (provider === 'anthropic') {
    if (data?.stop_reason !== 'end_turn') throw new Error('Incomplete response.');
    text = data.content?.filter(item => item.type === 'text').map(item => item.text).join('');
  } else {
    if (data?.choices?.[0]?.finish_reason !== 'stop') throw new Error('Incomplete response.');
    text = data.choices[0].message?.content;
  }
  if (typeof text !== 'string' || !text.trim()) throw new Error('Empty response.');
  // Existing parsers still enforce excerpts, claim limits and evidence quotes.
  return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] };
}
export function providerTransport(provider, model, http = requestJson, effort = 'default') {
  return async (_url, key, body, timeoutSeconds) => {
    const request = providerRequest(provider, model, body, effort);
    const headers = {'Content-Type':'application/json'};
    if (provider === 'gemini') headers['x-goog-api-key'] = key;
    else headers.Authorization = 'Bearer ' + key;
    if (provider === 'anthropic') headers['anthropic-version'] = '2023-06-01';
    const response = await http(request.url, {method:'POST',headers,body:request.body,timeout:timeoutSeconds*1000});
    return {status:response.status,body:response.ok ? providerResponse(provider,response.data) : null};
  };
}
