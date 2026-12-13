import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createWebServer} from '../web-server.mjs';
import {AccountError} from '../accounts.mjs';
import {reserveAttempt} from '../gemini.mjs';
import {counterName} from '../usage.mjs';
import {config} from '../config.mjs';
async function setup(t,signedIn){
 const projectDir=await mkdtemp(join(tmpdir(),'chatchecker-usage-api-'));
 const accounts=signedIn?{
  config:{origin:''},
  getSession:async request=>{
   const user=request.headers.cookie;
   if(!['alice','bob'].includes(user))throw new AccountError(401,'Sign in to see your usage.');
   return {user:{id:user}};
  },
  list:async()=>{throw new Error('Usage must not read API keys or discover models.');}
 }:null;
 const server=createWebServer({projectDir,accounts,check:async()=>{throw new Error('Usage must not generate content.');}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 if(accounts)accounts.config.origin=origin;
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(projectDir,{recursive:true,force:true});});
 return {projectDir,origin};
}
test('local usage endpoint reads the CLI counters and rejects arbitrary models and cross-site reads',async t=>{
 const {origin,projectDir}=await setup(t,false);
 await reserveAttempt(projectDir,config.primaryModel);
 const url=origin+'/api/usage?model='+encodeURIComponent(config.primaryModel);
 const response=await fetch(url),data=await response.json();
 assert.equal(response.status,200);assert.equal(data.scope,'local');assert.equal(data.ai.used,1);
 assert.equal(response.headers.get('cache-control'),'no-store');
 assert.equal((await fetch(url,{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
 assert.equal((await fetch(origin+'/api/usage?model=../../env')).status,400);
 assert.equal((await fetch(origin+'/api/usage')).status,400);
 assert.equal((await fetch(url+'&user_id=bob')).status,400);
});
test('account usage is scoped by the verified session and never mixes owner or other users counters',async t=>{
 const {origin,projectDir}=await setup(t,true);
 const owner=name=>join(projectDir,'.chatchecker','accounts',createHash('sha256').update(name).digest('hex'));
 const model='gemini-3.8-flash',counter=counterName(model,'gemini');
 await reserveAttempt(owner('alice'),counter);
 await reserveAttempt(owner('alice'),'tavily-search',new Date(),50);
 await reserveAttempt(owner('bob'),counter);await reserveAttempt(owner('bob'),counter);
 await reserveAttempt(projectDir,model);
 const url=origin+'/api/usage?model='+encodeURIComponent('gemini:'+model);
 assert.equal((await fetch(url)).status,401);
 const alice=await fetch(url,{headers:{Cookie:'alice'}}).then(r=>r.json());
 const bob=await fetch(url,{headers:{Cookie:'bob'}}).then(r=>r.json());
 assert.equal(alice.scope,'account');assert.equal(alice.ai.used,1);assert.equal(alice.search.used,1);
 assert.equal(bob.ai.used,2);assert.equal(bob.search.used,0);
 assert.equal(alice.providerQuota.remaining,null);
 assert.equal(JSON.stringify(alice).includes(projectDir),false);
 assert.equal((await fetch(origin+'/api/usage?model=unknown:x',{headers:{Cookie:'alice'}})).status,400);
});
