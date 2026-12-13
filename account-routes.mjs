import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { providers, providerTransport } from './providers.mjs';
import { withCredentials } from './credential-context.mjs';
import { AccountError } from './accounts.mjs';
import { counterName } from './usage.mjs';

export function accountRoutes(accounts) {
  const attempts = new Map();
  let total = {count:0,until:0};
  function rateLimit(identity) {
    const now=Date.now(),id=identity;
    if (total.until<now) total={count:0,until:now+60000};
    if (++total.count>500) throw new AccountError(429,'The account service is busy. Please wait a minute.');
    if (!id) return;
    for(const [key,value] of attempts) if(value.until<now) attempts.delete(key);
    let value=attempts.get(id);
    if(!value) {value={count:0,until:now+60000};attempts.set(id,value);}
    if(++value.count>30 || attempts.size>10000) throw new AccountError(429,'Too many account requests. Please wait a minute.');
  }
  async function connectionSummary(session) {
    if (!session) return {connections:[],connectionsError:null};
    try {
      return {connections:await accounts.list(session),connectionsError:null};
    } catch (error) {
      if (!(error instanceof AccountError)) throw error;
      // Account identity is still valid when its connections database is unavailable.
      // This fallback is only for display; prepare() must still reject failed key reads.
      return {connections:[],connectionsError:error.message};
    }
  }
  async function route(request,response,url,body,json) {
    if(request.method==='GET' && url.pathname==='/auth/callback') {
      if(!accounts) throw new AccountError(503,'Accounts have not been configured yet.');
      try {
        const kind=await accounts.callback(request,response,url);
        response.writeHead(303,{Location:kind==='recover'?'/login?reset=1':'/'});
      } catch {response.writeHead(303,{Location:'/login?error=signin'});}
      response.end();return true;
    }
    if(request.method==='GET' && request.url==='/api/account') {
      const session=accounts?await accounts.getSession(request,{required:false}):null;
      json(200,{enabled:!!accounts,googleEnabled:!!accounts?.config.googleEnabled,
        user:session?{email:session.user.email}:null,providers,
        ...await connectionSummary(session)});
      return true;
    }
    if(request.method==='POST' && (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/connections/'))) {
      if(!accounts) throw new AccountError(503,'Accounts are not configured yet. The owner needs to finish Supabase setup.');
      if(!body || Array.isArray(body) || typeof body!=='object') throw new AccountError(400,'Send a valid request.');
      if(url.pathname.startsWith('/api/auth/')) {
        // A loopback reverse proxy gives everyone one IP. Limit email identities
        // separately; deployment also needs per-client limits at the proxy.
        rateLimit(typeof body.email==='string' ? 'email:'+createHash('sha256').update(body.email.trim().toLowerCase()).digest('hex') : null);
        json(200,await accounts.auth(url.pathname.slice('/api/auth/'.length),body,request,response));
      } else {
        const session=await accounts.getSession(request);
        rateLimit('user:'+session.user.id);
        if(url.pathname==='/api/connections/models') {
          json(200,await accounts.discover(session,body));return true;
        }
        if(url.pathname==='/api/connections/save') await accounts.save(session,body);
        else if(url.pathname==='/api/connections/remove') await accounts.remove(session,body.provider);
        else throw new AccountError(404,'Not found.');
        json(200,{message:url.pathname.endsWith('/save')?'Connection saved. It will be used on your next check.':'Connection removed.'});
      }
      return true;
    }
    return false;
  }
  async function settings(request) {
    if(!accounts) return {};
    const session=await accounts.getSession(request,{required:false});
    const {connections:rows,connectionsError}=await connectionSummary(session);
    const choices=rows.filter(row=>row.provider!=='tavily').map(row=>({
      id:row.provider+':'+row.model,name:(providers.find(p=>p.id===row.provider)?.name??row.provider)+' · '+row.model,
      priceTier:'unknown'
    }));
    const defaultModel=choices[0]?.id??'';
    let modelDiscoveryError=null,geminiCatalog=null;
    if(rows.some(row=>row.provider==='gemini')){
      try {
        geminiCatalog=await accounts.discover(session,{provider:'gemini'});
        const index=choices.findIndex(item=>item.id.startsWith('gemini:'));
        choices.splice(index,1,...geminiCatalog.models.map(item=>({...item,id:'gemini:'+item.id})));
      }catch(error){
        if(!(error instanceof AccountError))throw error;
        // A catalog outage must not erase a previously configured working model.
        modelDiscoveryError=error.message;
      }
    }
    const models=choices.map(item=>item.id);
    return {accountsEnabled:true,signedIn:!!session,connectionsError,modelDiscoveryError,models,
      defaultModel:models.includes(defaultModel)?defaultModel:models[0]??'',
      modelLabels:Object.fromEntries(choices.map(item=>[item.id,item.name])),
      modelPricing:Object.fromEntries(choices.map(item=>[item.id,item.priceTier])),
      geminiDiscovery:geminiCatalog?{billingTier:geminiCatalog.billingTier,pricingCheckedAt:geminiCatalog.pricingCheckedAt,note:geminiCatalog.note}:null};
  }
  async function prepare(request,body,projectDir) {
    const session=await accounts.getSession(request);
    const rows=await accounts.list(session,true);
    const selected=rows.find(row=>row.provider!== 'tavily' && (row.provider+':'+row.model===body.model || (row.provider==='gemini' && body.model.startsWith('gemini:'))));
    if(!selected) throw new AccountError(400,'Connect an AI provider in Settings and select its model.');
    const selectedModel=body.model.slice(selected.provider.length+1);
    if(selected.provider==='gemini' && selectedModel!==selected.model){
      const catalog=await accounts.discover(session,{provider:'gemini',key:selected.key});
      if(!catalog.models.some(item=>item.id===selectedModel))throw new AccountError(400,'Choose a Gemini model from the discovered list.');
    }
    const searchKey=rows.find(row=>row.provider==='tavily')?.key;
    if(body.stage!==1 && !searchKey) throw new AccountError(400,'Connect Tavily Search in Settings to use this check.');
    if (rows.some(row => body.answer.includes(row.key))) throw new AccountError(400,'Your answer contains a saved API key. Remove it before checking.');
    const owner=createHash('sha256').update(session.user.id).digest('hex');
    return {owner,run:action=>withCredentials({key:selected.key,searchKey,secrets:rows.map(row=>row.key),provider:selected.provider,model:selectedModel},action),
      options:{projectDir:join(projectDir,'.chatchecker','accounts',owner),model:selectedModel,
        transport:providerTransport(selected.provider, selectedModel, undefined, body.effort),
        ...(accounts.config.secure ? {
          sandboxSetup:async()=>({available:false,reason:'Code execution is not enabled on this shared server.'}),
          codeCheck:async()=>({status:'skipped',reason:'Code execution is not enabled on this shared server; arithmetic still works.'})
        }:{})}};
  }
  async function usageScope(request,selectedModel,projectDir){
    const session=await accounts.getSession(request);
    if(typeof selectedModel!=='string' || selectedModel.length>180)throw new AccountError(400,'Choose an AI model to view usage.');
    const split=selectedModel.indexOf(':'),provider=selectedModel.slice(0,split),model=selectedModel.slice(split+1);
    if(split<1 || !providers.some(item=>item.id===provider && item.id!=='tavily'))
      throw new AccountError(400,'Choose an AI model to view usage.');
    try{counterName(model,provider);}catch{throw new AccountError(400,'Choose an AI model to view usage.');}
    const owner=createHash('sha256').update(session.user.id).digest('hex');
    return {projectDir:join(projectDir,'.chatchecker','accounts',owner),model,provider,scope:'account'};
  }
  return {route,settings,prepare,usageScope};
}
