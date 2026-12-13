import { createHash } from 'node:crypto';
import { requestJson } from './http-json.mjs';

// Exact IDs reviewed against https://ai.google.dev/gemini-api/docs/pricing.
// These describe published model pricing, never the API key's billing status.
export const pricingCheckedAt = '2026-10-29';
const freeModels = new Set(['gemini-3.8-flash','gemini-3.6-flash','gemini-3.5-flash-lite','gemini-3.1-flash-lite']);
const paidModels = new Set(['gemini-4-argon','gemini-3.1-pro-preview','gemini-3.1-pro-preview-customtools']);
export function geminiPriceTier(id, now=Date.now()) {
  if (now > Date.parse(pricingCheckedAt+'T00:00:00Z') + 30*86400000) return 'unknown';
  return freeModels.has(id) ? 'free' : paidModels.has(id) ? 'paid' : 'unknown';
}
export class ModelDiscoveryError extends Error {
  constructor(status,message){ super(message); this.status=status; }
}
export function createGeminiCatalog({http=requestJson,now=Date.now}={}) {
  const cache=new Map();
  async function fetchModels(key) {
    const models=new Map(), seen=new Set();
    let pageToken='';
    const deadline=Date.now()+20000;
    for(let page=0;page<3;page++){
      const url=new URL('https://generativelanguage.googleapis.com/v1beta/models');
      url.searchParams.set('pageSize','1000');
      if(pageToken)url.searchParams.set('pageToken',pageToken);
      let response;
      try {
        if(Date.now()>=deadline)throw new Error('Timeout');
        response=await http(url.href,{method:'GET',headers:{'x-goog-api-key':key},timeout:Math.max(1,deadline-Date.now())});
      } catch {
        throw new ModelDiscoveryError(503,'Could not load Gemini models. Please try again later.');
      }
      if(!response.ok){
        throw new ModelDiscoveryError(response.status===429?429:response.status>=500?503:400,
          response.status===429?'Gemini model lookup is rate-limited. Please try again later.'
          :response.status>=500?'Gemini model lookup is temporarily unavailable.'
          :'Google could not list models with this key. Check the key and its API restrictions.');
      }
      const data=response.data;
      if(!data || !Array.isArray(data.models) || data.models.length>1000 || JSON.stringify(data).includes(key))
        throw new ModelDiscoveryError(503,'Google returned an unreadable model list.');
      for(const item of data.models){
        const id=typeof item?.name==='string'?item.name.replace(/^models\//,''):'';
        if(!/^gemini-[a-zA-Z0-9._-]{1,140}$/.test(id) || !item.supportedGenerationMethods?.includes?.('generateContent'))continue;
        // Speech, image and live models do not implement this app's JSON report workflow.
        if(/(?:image|audio|tts|live|embedding|robotics|transcribe|translate|nano-banana|omni|computer-use)/i.test(id))continue;
        const name=typeof item.displayName==='string' && item.displayName.length<=128 && !/[\x00-\x1f\x7f]/.test(item.displayName)?item.displayName:id;
        models.set(id,{id,name,priceTier:geminiPriceTier(id,now())});
      }
      if(!data.nextPageToken){
        if(!models.size)throw new ModelDiscoveryError(400,'Google did not list any Gemini text models suitable for Chat Checker.');
        return {models:[...models.values()].sort((a,b)=>a.name.localeCompare(b.name)),billingTier:'unknown',pricingCheckedAt,
          note:'Model discovery does not reveal your billing tier or remaining quota. Free-tier availability is published pricing, not a guarantee of free use on a paid project.'};
      }
      if(typeof data.nextPageToken!=='string' || data.nextPageToken.length>2048 || seen.has(data.nextPageToken))
        throw new ModelDiscoveryError(503,'Google returned an unreadable model list.');
      seen.add(data.nextPageToken);pageToken=data.nextPageToken;
    }
    throw new ModelDiscoveryError(503,'The Gemini model list is too large. Please try again later.');
  }
  async function list(key){
    if(typeof key!=='string' || key.length<12 || key.length>4096 || /[\s\x00-\x1f\x7f]/.test(key))
      throw new ModelDiscoveryError(400,'Enter a valid API key without spaces.');
    // Cache by key fingerprint, never by a global account or a raw secret.
    const fingerprint=createHash('sha256').update(key).digest('hex');
    for(const [id,item] of cache)if(item.expires<=now())cache.delete(id);
    let entry=cache.get(fingerprint);
    if(!entry){
      if(cache.size>=1000)throw new ModelDiscoveryError(503,'Model lookup is busy. Please try again later.');
      entry={expires:now()+5*60000};
      entry.promise=fetchModels(key).catch(error=>{entry.expires=now()+30000;throw error;});
      cache.set(fingerprint,entry);
    }
    return structuredClone(await entry.promise);
  }
  return {list};
}
