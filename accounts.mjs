import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { requestJson } from './http-json.mjs';
import { providers, validateConnection } from './providers.mjs';
import { createGeminiCatalog, ModelDiscoveryError } from './gemini-models.mjs';

export class AccountError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function createVault(hexKey) {
  if (!/^[a-fA-F0-9]{64}$/.test(hexKey ?? '')) throw new Error('CHATCHECKER_ENCRYPTION_KEY must be 64 hexadecimal characters.');
  const key = Buffer.from(hexKey, 'hex');
  return {
    seal(value, owner) {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
      // Binding the owner/provider prevents copying ciphertext into another account.
      cipher.setAAD(Buffer.from(owner));
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
    },
    open(value, owner) {
      const bytes = Buffer.from(value, 'base64url');
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0,12));
      cipher.setAAD(Buffer.from(owner));
      cipher.setAuthTag(bytes.subarray(12,28));
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
    }
  };
}
export async function loadAccountConfig(projectDir) {
  let file = {};
  try { file = parseEnv(await readFile(join(projectDir,'.env'),'utf8')); } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Could not read account configuration.');
  }
  const env = {...file, ...process.env};
  const names = ['SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','CHATCHECKER_ENCRYPTION_KEY','CHATCHECKER_ORIGIN'];
  const present = names.filter(name => env[name]?.trim());
  if (!present.length) return null;
  if (present.length !== names.length) throw new Error('Account setup is incomplete. Fill all four account settings in .env; see docs/accounts-setup.md.');
  const url = new URL(env.SUPABASE_URL), origin = new URL(env.CHATCHECKER_ORIGIN);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('SUPABASE_URL must be an HTTPS project origin.');
  const local = origin.protocol === 'http:' && origin.hostname === '127.0.0.1';
  if ((!local && origin.protocol !== 'https:') || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash)
    throw new Error('CHATCHECKER_ORIGIN must be an HTTPS origin, or http://127.0.0.1:4318 for local setup.');
  createVault(env.CHATCHECKER_ENCRYPTION_KEY);
  return {url:url.origin,publicKey:env.SUPABASE_PUBLISHABLE_KEY,encryptionKey:env.CHATCHECKER_ENCRYPTION_KEY,
    origin:origin.origin,secure:!local,googleEnabled:env.CHATCHECKER_GOOGLE_ENABLED === 'true'};
}
export function createAccounts(config, {http = requestJson, now = Date.now} = {}) {
  const vault = createVault(config.encryptionKey);
  const geminiCatalog = createGeminiCatalog({http,now});
  const sessions = new Map();
  const sessionName = config.secure ? '__Host-chatchecker' : 'chatchecker';
  const cookie = (name,value,seconds) => name+'='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+seconds+(config.secure?'; Secure':'');
  const cookies = request => Object.fromEntries((request.headers.cookie ?? '').split(';').map(item => {
    const index=item.indexOf('='); return [item.slice(0,index).trim(),item.slice(index+1)];
  }));
  async function call(path,{method='GET',body,access,headers={}}={}) {
    let result;
    try { result=await http(config.url+path,{method,body,headers:{apikey:config.publicKey,
      ...(access?{Authorization:'Bearer '+access}:{}),'Content-Type':'application/json',...headers}}); }
    catch {throw new AccountError(503,'Account service is unavailable. Please try later.');}
    if (!result.ok) {
      const code=result.status;
      throw new AccountError(code === 429 ? 429 : code >= 500 ? 503 : 400,
        code === 429 ? 'Too many attempts. Please wait and try again.'
          : path.startsWith('/rest/') ? (code === 404
            ? 'The connections database is not ready. Ask the app owner to finish database setup.'
            : code >= 500 ? 'Saved connections are temporarily unavailable. Please try again later.'
            : 'Could not access saved connections. Ask the app owner to check database permissions.')
          : 'Sign-in could not be completed. Check your details, confirm your email, or try again later.');
    }
    return result.data;
  }
  function storeSession(data,response,previous) {
    if (!data?.access_token || !data.refresh_token) throw new AccountError(400,'Sign-in returned no session. Please try again.');
    for (const [id, session] of sessions) if (session.expires <= now()) sessions.delete(id);
    if (sessions.size >= 10000) throw new AccountError(503,'Too many active sessions. Try later.');
    const id = randomBytes(32).toString('hex');
    sessions.set(id,{access:data.access_token,refresh:data.refresh_token,
      tokenExpires:now()+(Number(data.expires_in)||3600)*1000,expires:now()+8*3600000});
    if (previous) sessions.delete(previous);
    response.setHeader('Set-Cookie',cookie(sessionName,id,8*3600));
  }
  async function getSession(request,{required=true}={}) {
    const id=cookies(request)[sessionName], session=sessions.get(id);
    if (!session || session.expires<=now()) {
      sessions.delete(id);
      if (required) throw new AccountError(401,'Sign in to your Chat Checker account first.');
      return null;
    }
    if (session.tokenExpires<=now()+60000) {
      // One refresh per session prevents rotated-token races across browser tabs.
      session.refreshing ??= call('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:session.refresh}})
        .then(data=>{session.access=data.access_token;session.refresh=data.refresh_token;session.tokenExpires=now()+(data.expires_in||3600)*1000;})
        .finally(()=>{session.refreshing=null;});
      try {await session.refreshing;} catch {sessions.delete(id);if(!required)return null;throw new AccountError(401,'Your session expired. Sign in again.');}
    }
    // Trust Supabase's verified identity, never a user ID supplied by the browser.
    let user;
    try {user=await call('/auth/v1/user',{access:session.access});}
    catch(error) {if(error.status===503)throw error;sessions.delete(id);if(!required)return null;throw new AccountError(401,'Your session expired. Sign in again.');}
    if (!/^[a-f0-9-]{36}$/i.test(user?.id ?? '')) throw new AccountError(401,'Please sign in again.');
    return {...session,id,user};
  }
  function beginFlow(response, kind = 'login') {
    const verifier=randomBytes(48).toString('base64url');
    const state=vault.seal(JSON.stringify({verifier,kind,expires:now()+15*60000}),'oauth');
    response.setHeader('Set-Cookie',cookie('chatchecker-flow',state,900));
    return {code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'s256'};
  }
  const redirect = config.origin+'/auth/callback';
  async function auth(action,body,request,response) {
    if (action==='logout') {
      const id=cookies(request)[sessionName],session=sessions.get(id);
      sessions.delete(id);
      response.setHeader('Set-Cookie',cookie(sessionName,'',0));
      if(session) await call('/auth/v1/logout?scope=local',{method:'POST',access:session.access}).catch(()=>{});
      return {message:'Signed out.'};
    }
    if (action==='google') {
      if (!config.googleEnabled) throw new AccountError(503,'Google sign-in has not been configured yet.');
      const challenge=beginFlow(response);
      const params=new URLSearchParams({provider:'google',redirect_to:redirect,...challenge});
      return {url:config.url+'/auth/v1/authorize?'+params};
    }
    if(action==='password') {
      const session=await getSession(request);
      if (typeof body.password !== 'string' || body.password.length<10 || body.password.length>128)
        throw new AccountError(400,'Use a password with 10 to 128 characters.');
      await call('/auth/v1/user',{method:'PUT',access:session.access,body:{password:body.password}});
      return {message:'Password updated.'};
    }
    if(!['login','signup','recover'].includes(action)) throw new AccountError(404,'Not found.');
    if (typeof body.email!=='string' || body.email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email))
      throw new AccountError(400,'Enter a valid email address.');
    if(action==='recover') {
      const challenge=beginFlow(response, 'recover');
      await call('/auth/v1/recover?redirect_to='+encodeURIComponent(redirect),{method:'POST',body:{email:body.email,...challenge}});
      return {message:'If an account exists, a reset link has been sent. Open it in this browser.'};
    }
    if(typeof body.password!=='string' || body.password.length<10 || body.password.length>128)
      throw new AccountError(400,'Use a password with 10 to 128 characters.');
    const challenge=action==='signup'?beginFlow(response):{};
    const path=action==='login'?'/auth/v1/token?grant_type=password':'/auth/v1/signup?redirect_to='+encodeURIComponent(redirect);
    const data=await call(path,{method:'POST',body:{email:body.email,password:body.password,...challenge}});
    if(data?.access_token) {
      storeSession(data,response,cookies(request)[sessionName]);
      return {signedIn:true};
    }
    return {message:'Check your email to confirm your account. Open the link in this browser.'};
  }
  async function callback(request,response,url) {
    const code=url.searchParams.get('code');
    let flow;
    try {flow=JSON.parse(vault.open(cookies(request)['chatchecker-flow'] ?? '','oauth'));} catch {}
    response.setHeader('Set-Cookie',cookie('chatchecker-flow','',0));
    if(!flow || flow.expires<now() || !code || code.length>2048 || url.searchParams.has('error'))
      throw new AccountError(400,'Sign-in expired or was cancelled. Please start again in the same browser.');
    const data=await call('/auth/v1/token?grant_type=pkce',{method:'POST',body:{auth_code:code,code_verifier:flow.verifier}});
    storeSession(data,response,cookies(request)[sessionName]);
    const sessionCookie=response.getHeader('Set-Cookie');
    response.setHeader('Set-Cookie',[sessionCookie,cookie('chatchecker-flow','',0)]);
    return flow.kind;
  }
  const table='/rest/v1/provider_connections';
  async function list(session,includeKeys=false) {
    const rows=await call(table+'?select=provider,model,updated_at'+(includeKeys?',encrypted_key':'')+'&user_id=eq.'+session.user.id,{access:session.access});
    if(!Array.isArray(rows)) throw new AccountError(503,'Connections could not be read.');
    return rows.map(row=>({...row,...(includeKeys?{key:vault.open(row.encrypted_key,session.user.id+':'+row.provider)}:{})}));
  }
  async function geminiKey(session,key) {
    if(key !== undefined && key !== '')return key;
    const saved=(await list(session,true)).find(row=>row.provider==='gemini');
    if(!saved)throw new AccountError(400,'Paste a Gemini API key first.');
    return saved.key;
  }
  async function discover(session,body={}) {
    if(body.provider!=='gemini')throw new AccountError(400,'Automatic model discovery is currently available for Gemini.');
    const key=await geminiKey(session,body.key);
    try {return await geminiCatalog.list(key);}
    catch(error){
      if(error instanceof ModelDiscoveryError)throw new AccountError(error.status,error.message);
      throw new AccountError(503,'Could not load Gemini models. Please try again later.');
    }
  }
  async function save(session,body) {
    let value;
    if(body.provider==='gemini'){
      const key=await geminiKey(session,body.key);
      try {value=validateConnection({...body,key,model:body.model || 'gemini-discovery'});}
      catch(error){throw new AccountError(400,error.message);}
      const catalog=await discover(session,{provider:'gemini',key});
      const preferred=catalog.models.find(item=>item.id==='gemini-3.5-flash-lite')
        ?? catalog.models.find(item=>item.priceTier==='free') ?? catalog.models[0];
      value.model=body.model || preferred.id;
      if(!catalog.models.some(item=>item.id===value.model))throw new AccountError(400,'Choose a Gemini model from the discovered list.');
    }else{
      try {value=validateConnection(body);} catch(error){throw new AccountError(400,error.message);}
    }
    await call(table+'?on_conflict=user_id,provider',{method:'POST',access:session.access,
      headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:{
        user_id:session.user.id,provider:value.provider,model:value.model,
        encrypted_key:vault.seal(value.key,session.user.id+':'+value.provider),updated_at:new Date(now()).toISOString()}});
  }
  async function remove(session,provider) {
    if(!providers.some(item=>item.id===provider)) throw new AccountError(400,'Choose a supported provider.');
    await call(table+'?user_id=eq.'+session.user.id+'&provider=eq.'+provider,{method:'DELETE',access:session.access});
  }
  return {config,auth,callback,getSession,list,save,remove,discover};
}
