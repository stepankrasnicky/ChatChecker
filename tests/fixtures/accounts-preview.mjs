// OFFLINE UI fixture: demo identity and in-memory fake connections only.
// Start explicitly: node tests/fixtures/accounts-preview.mjs
import { createWebServer } from '../../web-server.mjs';
import { createAccounts } from '../../accounts.mjs';
const rows=[];
const user={id:'11111111-1111-4111-8111-111111111111',email:'demo@example.test'};
const config={url:'https://offline.invalid',publicKey:'demo-public',encryptionKey:'ab'.repeat(32),
  origin:'http://127.0.0.1:4320',secure:false,googleEnabled:false};
const accounts=createAccounts(config,{http:async(url,options)=>{
  const path=new URL(url).pathname;
  if(path==='/auth/v1/token')return {ok:true,status:200,data:{access_token:'demo-access',refresh_token:'demo-refresh',expires_in:3600}};
  if(path==='/auth/v1/user')return {ok:true,status:200,data:user};
  if(path==='/auth/v1/signup'||path==='/auth/v1/recover'||path==='/auth/v1/logout')return {ok:true,status:200,data:{}};
  if(path==='/rest/v1/provider_connections'){
    if(options.method==='POST'){
      const i=rows.findIndex(row=>row.provider===options.body.provider);
      if(i>=0)rows[i]=options.body;else rows.push(options.body);
      return {ok:true,status:201,data:null};
    }
    const query=new URL(url).searchParams;
    if(options.method==='DELETE'){const i=rows.findIndex(row=>'eq.'+row.provider===query.get('provider'));if(i>=0)rows.splice(i,1);return {ok:true,status:204,data:null};}
    const columns=query.get('select').split(',');
    return {ok:true,status:200,data:rows.map(row=>Object.fromEntries(columns.map(key=>[key,row[key]])))};
  }
  throw new Error('No external calls in this fixture.');
}});
const server=createWebServer({accounts,projectDir:'unused',check:async(_answer,options)=>({
  stage:1,model:options.model,claims:[],truncated:false,noClaimsReason:'OFFLINE UI TEST. No provider request was made.',
  disclaimer:'OFFLINE TEST',attempt:0,dailyLimit:20
})});
server.listen(4320,'127.0.0.1',()=>console.log('OFFLINE ACCOUNT PREVIEW at http://127.0.0.1:4320 — use demo@example.test and any 10-character test password. Never enter real credentials.'));
