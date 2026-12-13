import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebServer } from '../web-server.mjs';
import { createAccounts, createVault } from '../accounts.mjs';
import { currentCredentials } from '../credential-context.mjs';
const ids={alice:'11111111-1111-4111-8111-111111111111',bob:'22222222-2222-4222-8222-222222222222'};
async function setup(t,check=async()=>({stage:1,model:'model-a',claims:[],noClaimsReason:'No claims.'}),database={}) {
  const rows=[],calls=[];
  let now=Date.now();
  const config={url:'https://project.supabase.co',publicKey:'public-test-key',encryptionKey:'ab'.repeat(32),origin:'',secure:false,googleEnabled:true};
  const http=async(url,options)=>{
    const path=new URL(url).pathname;
    calls.push({url,options});
    const who=(options.headers.Authorization??'').replace('Bearer access-','');
    if(new URL(url).hostname==='generativelanguage.googleapis.com'){
      assert.equal(path,'/v1beta/models');assert.equal(options.method,'GET');
      return database.catalogStatus?{ok:false,status:database.catalogStatus,data:null}:{ok:true,status:200,data:{models:
        ['gemini-3.8-flash','gemini-4-argon'].map(id=>({name:'models/'+id,displayName:id,supportedGenerationMethods:['generateContent']}))}};
    }
    if(path==='/auth/v1/token') {
      let name=options.body.email?.split('@')[0] ?? options.body.refresh_token?.replace('refresh-','') ?? 'alice';
      return {ok:true,status:200,data:{access_token:'access-'+name,refresh_token:'refresh-'+name,expires_in:3600}};
    }
    if(path==='/auth/v1/user') return {ok:!!ids[who],status:ids[who]?200:401,data:options.method==='PUT'?{}:{id:ids[who],email:who+'@example.com'}};
    if(path==='/auth/v1/signup' || path==='/auth/v1/recover' || path==='/auth/v1/logout') return {ok:true,status:200,data:{}};
    if(path==='/rest/v1/provider_connections') {
      assert.ok(ids[who], 'database operations must carry the authenticated user token');
      if(database.status) return {ok:false,status:database.status,data:null};
      const data=options.body;
      if(options.method==='POST') {
        assert.equal(data.user_id,ids[who]);
        const index=rows.findIndex(row=>row.user_id===data.user_id && row.provider===data.provider);
        if(index>=0)rows[index]=data;else rows.push(data);
        return {ok:true,status:201,data:null};
      }
      const query=new URL(url).searchParams;
      assert.equal(query.get('user_id'),'eq.'+ids[who]);
      if(options.method==='DELETE') {
        const index=rows.findIndex(row=>row.user_id===ids[who] && 'eq.'+row.provider===query.get('provider'));
        if(index>=0)rows.splice(index,1);
        return {ok:true,status:204,data:null};
      }
      const columns=query.get('select').split(',');
      return {ok:true,status:200,data:rows.filter(row=>row.user_id===ids[who]).map(row=>Object.fromEntries(columns.map(key=>[key,row[key]])))};
    }
    throw new Error('Unexpected request '+url);
  };
  const accounts=createAccounts(config,{http,now:()=>now});
  const server=createWebServer({accounts,projectDir:'unused',check});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const origin=config.origin='http://127.0.0.1:'+server.address().port;
  Object.assign(accounts,createAccounts(config,{http,now:()=>now}));
  const publicConfig=await fetch(origin+'/api/session-config').then(r=>r.json());
  const headers={Origin:origin,'Content-Type':'application/json','X-ChatChecker-Token':publicConfig.token};
  const post=(path,body,cookie='',extra={})=>fetch(origin+path,{method:'POST',headers:{...headers,Cookie:cookie,...extra},body:JSON.stringify(body)});
  const login=async name=>{
    const response=await post('/api/auth/login',{email:name+'@example.com',password:'test-password-long'});
    assert.equal(response.status,200);
    const setCookie=response.headers.get('set-cookie');
    assert.match(setCookie,/HttpOnly/);assert.match(setCookie,/SameSite=Lax/);
    assert.ok(!setCookie.includes('access-'));assert.ok(!setCookie.includes('refresh-'));
    return setCookie.split(';')[0];
  };
  return {origin,post,login,rows,calls,accounts,config,advance:ms=>{now+=ms;}};
}
test('unauthenticated and cross-origin users cannot save keys or start checks',async t=>{
  let checks=0;
  const {origin,post}=await setup(t,async()=>{checks++;});
  const body={provider:'openai',key:'secret-api-key-value',model:'model-a'};
  assert.equal((await post('/api/connections/save',body)).status,401);
  assert.equal((await post('/api/connections/save',body,'',{Origin:'https://attacker.invalid'})).status,403);
  assert.equal((await post('/api/auth/login',{email:'alice@example.com',password:'test-password-long'},'',{'X-ChatChecker-Token':''})).status,403);
  assert.equal((await post('/api/check',{answer:'A claim.',model:'openai:model-a',stage:1})).status,401);
  assert.deepEqual((await fetch(origin+'/api/settings').then(r=>r.json())).models,[]);
  assert.equal(checks,0);
});
test('saved keys are encrypted, scoped to verified users, absent from metadata and removable',async t=>{
  const {origin,post,login,rows}=await setup(t);
  const alice=await login('alice'),bob=await login('bob');
  const body={provider:'openai',key:'secret-api-key-value',model:'model-a',user_id:ids.bob};
  assert.equal((await post('/api/connections/save',body,alice)).status,200);
  assert.equal(rows[0].user_id,ids.alice);
  assert.ok(!JSON.stringify(rows).includes(body.key));
  const a=await fetch(origin+'/api/account',{headers:{Cookie:alice}}).then(r=>r.json());
  assert.equal(a.connections.length,1);
  assert.ok(!JSON.stringify(a).includes(body.key));
  assert.equal(a.connections[0].encrypted_key,undefined);
  const b=await fetch(origin+'/api/account',{headers:{Cookie:bob}}).then(r=>r.json());
  assert.equal(b.connections.length,0);
  await post('/api/connections/remove',{provider:'openai'},bob);
  assert.equal(rows.length,1);
  await post('/api/connections/remove',{provider:'openai'},alice);
  assert.equal(rows.length,0);
});
test('checking uses the selected personal key, isolated quota folder, and no owner defaults',async t=>{
  let optionsSeen,credentialsSeen;
  const {post,login}=await setup(t,async(_answer,options)=>{
    optionsSeen=options;credentialsSeen=currentCredentials();
    return {stage:1,model:options.model,claims:[],noClaimsReason:'No factual claims.'};
  });
  const alice=await login('alice');
  await post('/api/connections/save',{provider:'openai',key:'personal-api-key-value',model:'model-a'},alice);
  let response=await post('/api/check',{answer:'A claim.',model:'openai:model-a',stage:1},alice);
  assert.equal(response.status,200);await response.text();
  assert.equal(credentialsSeen.key,'personal-api-key-value');
  assert.equal(credentialsSeen.provider,'openai');
  assert.equal(optionsSeen.model,'model-a');
  assert.match(optionsSeen.projectDir,/accounts[\\/][a-f0-9]{64}$/);
  assert.equal((await post('/api/check',{answer:'A claim.',model:'openai:model-a',stage:2},alice)).status,400);
  assert.equal((await post('/api/check',{answer:'A claim.',model:'gemini-3.8-flash',stage:1},alice)).status,400);
});
test('logout invalidates the opaque session immediately and refresh is serialized',async t=>{
  const {post,login,accounts,calls,advance}=await setup(t);
  const cookie=await login('alice'),request={headers:{cookie}};
  advance(3550000);
  await Promise.all([accounts.getSession(request),accounts.getSession(request)]);
  assert.equal(calls.filter(call=>call.url.includes('grant_type=refresh_token')).length,1);
  await post('/api/auth/logout',{},cookie);
  await assert.rejects(accounts.getSession(request),error=>error.status===401);
});
test('Google and email recovery use PKCE; callback rejects missing/expired browser proof',async t=>{
  const {origin,post,accounts,calls,advance}=await setup(t);
  const response=await post('/api/auth/google',{});
  const flowCookie=response.headers.get('set-cookie').split(';')[0];
  const data=await response.json(),url=new URL(data.url);
  assert.equal(url.searchParams.get('code_challenge_method'),'s256');
  assert.equal(url.searchParams.get('redirect_to'),origin+'/auth/callback');
  assert.ok(url.searchParams.get('code_challenge'));
  const noProof=await fetch(origin+'/auth/callback?code=example-code',{redirect:'manual',headers:{'Sec-Fetch-Site':'cross-site'}});
  assert.equal(noProof.headers.get('location'),'/login?error=signin');
  const valid=await fetch(origin+'/auth/callback?code=example-code',{redirect:'manual',headers:{Cookie:flowCookie,'Sec-Fetch-Site':'cross-site'}});
  assert.equal(valid.status,303);
  assert.equal(valid.headers.get('location'),'/');
  assert.match(valid.headers.get('set-cookie'),/HttpOnly/);
  const exchange=calls.find(call=>call.url.includes('grant_type=pkce'));
  assert.ok(exchange.options.body.code_verifier);
  const recovery=await post('/api/auth/recover',{email:'alice@example.com'});
  const recoverCookie=recovery.headers.get('set-cookie').split(';')[0];
  const done=await fetch(origin+'/auth/callback?code=recover-code',{redirect:'manual',headers:{Cookie:recoverCookie}});
  assert.equal(done.headers.get('location'),'/login?reset=1');
  advance(16*60000);
  const stub={setHeader(){},getHeader(){}};
  await assert.rejects(accounts.callback({headers:{cookie:flowCookie}},stub,new URL(origin+'/auth/callback?code=old')),/expired/);
});
test('public login and landing pages allow navigation back from identity providers; APIs do not',async t=>{
  const {origin}=await setup(t);
  for(const path of ['/','/login','/login?error=signin'])
    assert.equal((await fetch(origin+path,{headers:{'Sec-Fetch-Site':'cross-site'}})).status,200,path);
  assert.equal((await fetch(origin+'/api/account',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
});
test('secure deployment configuration produces Secure HttpOnly host-only cookies',async t=>{
  const {accounts,config}=await setup(t);
  const secure=createAccounts({...config,secure:true,origin:'https://checker.example'},{http:async()=>({ok:true,status:200,data:{access_token:'access-alice',refresh_token:'refresh-alice',expires_in:3600}})});
  let cookie;
  await secure.auth('login',{email:'alice@example.com',password:'test-password-long'},{headers:{}},{setHeader(_name,value){cookie=value;}});
  assert.match(cookie,/^__Host-chatchecker=/);assert.match(cookie,/; Secure/);assert.ok(!cookie.includes('Domain='));
});

test('account check adapter puts the saved model into the actual provider request',async t=>{
  const originalFetch=globalThis.fetch;
  let seen;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url==='https://api.openai.com/v1/responses'){
      seen=JSON.parse(options.body);
      return new Response(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({claims:[],truncated:false,noClaimsReason:'No claims.'})}]}]}));
    }
    return originalFetch(url,options);
  });
  const {post,login}=await setup(t,async(_answer,options)=>{
    const response=await options.transport('unused',currentCredentials().key,{systemInstruction:{parts:[{text:'Analyze.'}]},contents:[{parts:[{text:'A claim.'}]}],generationConfig:{responseSchema:{type:'OBJECT',properties:{},required:[]}}},60);
    assert.equal(response.status,200);
    return {stage:1,model:options.model,claims:[],noClaimsReason:'No claims.'};
  });
  const cookie=await login('alice');
  await post('/api/connections/save',{provider:'openai',model:'my-selected-model',key:'fake-personal-key'},cookie);
  const response=await post('/api/check',{model:'openai:my-selected-model',stage:1,answer:'A claim.'},cookie);
  await response.text();
  assert.equal(seen.model,'my-selected-model');
});
test('signed-in browser rejects pasted keys from any saved provider before starting a check',async t=>{
  let calls=0;
  const {post,login}=await setup(t,async()=>{calls++;});
  const cookie=await login('alice');
  await post('/api/connections/save',{provider:'openai',model:'model-a',key:'first-provider-key'},cookie);
  await post('/api/connections/save',{provider:'anthropic',model:'model-b',key:'second-provider-key'},cookie);
  const result=await post('/api/check',{model:'openai:model-a',stage:1,answer:'Here is second-provider-key'},cookie);
  assert.equal(result.status,400);assert.equal(calls,0);
});

test('missing connections table preserves sign-in and settings but blocks checking safely',async t=>{
  const database={status:404};
  let checks=0;
  const {origin,post,login}=await setup(t,async()=>{checks++;},database);
  const cookie=await login('alice');
  for(const path of ['/api/settings','/api/account']){
    const response=await fetch(origin+path,{headers:{Cookie:cookie}});
    assert.equal(response.status,200);
    const data=await response.json();
    assert.match(data.connectionsError,/connections database is not ready/i);
    if(path==='/api/settings'){
      assert.equal(data.signedIn,true);
      assert.deepEqual(data.models,[]);
      assert.ok(data.stages.length>0);
    }else{
      assert.equal(data.user.email,'alice@example.com');
      assert.deepEqual(data.connections,[]);
    }
  }
  const blocked=await post('/api/check',{answer:'A claim.',model:'openai:model-a',stage:1},cookie);
  assert.equal(blocked.status,400);
  assert.equal(checks,0);
  database.status=0;
  await post('/api/connections/save',{provider:'openai',key:'personal-api-key-value',model:'model-a'},cookie);
  const recovered=await fetch(origin+'/api/settings',{headers:{Cookie:cookie}}).then(r=>r.json());
  assert.equal(recovered.connectionsError,null);
  assert.deepEqual(recovered.models,['openai:model-a']);
});

test('connections service failures remain distinct from sign-in failures',async t=>{
  const {origin,login}=await setup(t,undefined,{status:503});
  const cookie=await login('alice');
  const response=await fetch(origin+'/api/account',{headers:{Cookie:cookie}});
  assert.equal(response.status,200);
  const data=await response.json();
  assert.equal(data.user.email,'alice@example.com');
  assert.match(data.connectionsError,/temporarily unavailable/i);
  const guest=await fetch(origin+'/api/account').then(r=>r.json());
  assert.equal(guest.user,null);
  assert.equal(guest.connectionsError,null);
});

test('Gemini discovery is authenticated, returns no key and one saved key enables multiple models',async t=>{
  let chosen,credentials;
  const {origin,post,login,rows,calls}=await setup(t,async(_answer,options)=>{
    chosen=options.model;credentials=currentCredentials();
    return {stage:1,model:chosen,claims:[],noClaimsReason:'No claims.'};
  });
  const body={provider:'gemini',key:'personal-gemini-api-key'};
  assert.equal((await post('/api/connections/models',body)).status,401);
  const cookie=await login('alice');
  assert.equal((await post('/api/connections/models',body,cookie,{Origin:'https://attacker.invalid'})).status,403);
  const discovery=await post('/api/connections/models',body,cookie);
  assert.equal(discovery.status,200);
  const catalog=await discovery.json();
  assert.equal(catalog.models.length,2);assert.equal(catalog.billingTier,'unknown');
  assert.ok(!JSON.stringify(catalog).includes(body.key));
  assert.equal((await post('/api/connections/save',body,cookie)).status,200);
  assert.equal(rows.length,1);
  const settings=await fetch(origin+'/api/settings',{headers:{Cookie:cookie}}).then(r=>r.json());
  assert.deepEqual(settings.models.sort(),['gemini:gemini-3.8-flash','gemini:gemini-4-argon']);
  assert.ok(!JSON.stringify(settings).includes(body.key));
  assert.equal(calls.filter(c=>c.url.includes('generativelanguage.googleapis.com')).length,1);
  assert.equal((await post('/api/check',{answer:'A claim.',model:'gemini:gemini-not-listed',stage:1},cookie)).status,400);
  const checked=await post('/api/check',{answer:'A claim.',model:'gemini:gemini-4-argon',stage:1},cookie);
  assert.equal(checked.status,200);await checked.text();
  assert.equal(chosen,'gemini-4-argon');
  assert.equal(credentials.model,chosen);assert.equal(credentials.key,body.key);
  assert.equal((await post('/api/connections/save',{provider:'gemini',key:'',model:'gemini-4-argon'},cookie)).status,200);
  assert.equal(rows.length,1);assert.equal(rows[0].model,'gemini-4-argon');
  assert.equal(createVault('ab'.repeat(32)).open(rows[0].encrypted_key,ids.alice+':gemini'),body.key);

  const bob=await login('bob');
  assert.equal((await post('/api/connections/models',{provider:'gemini'},bob)).status,400);
  assert.equal((await post('/api/check',{answer:'A claim.',model:'gemini:gemini-4-argon',stage:1},bob)).status,400);
});

test('Gemini catalog outage keeps the saved model usable and reports discovery failure',async t=>{
  const database={};
  const {origin,post,login,advance}=await setup(t,undefined,database);
  const cookie=await login('alice');
  await post('/api/connections/save',{provider:'gemini',key:'personal-gemini-api-key',model:'gemini-3.8-flash'},cookie);
  database.catalogStatus=503;advance(6*60000);
  const response=await fetch(origin+'/api/settings',{headers:{Cookie:cookie}});
  assert.equal(response.status,200);
  const settings=await response.json();
  assert.equal(settings.connectionsError,null);
  assert.deepEqual(settings.models,['gemini:gemini-3.8-flash']);
  assert.match(settings.modelDiscoveryError,/temporarily unavailable/i);
  assert.equal((await post('/api/check',{answer:'A claim.',model:'gemini:gemini-4-argon',stage:1},cookie)).status,503);
});

test('Gemini save rejects undiscovered defaults and discovery validates provider and key',async t=>{
  const {post,login,rows}=await setup(t);
  const cookie=await login('alice');
  for(const body of [{provider:'openai',key:'personal-gemini-api-key'},{provider:'gemini',key:'short'}]){
    assert.equal((await post('/api/connections/models',body,cookie)).status,400);
  }
  assert.equal((await post('/api/connections/save',{provider:'gemini',key:'personal-gemini-api-key',model:'gemini-made-up'},cookie)).status,400);
  assert.equal(rows.length,0);
});
