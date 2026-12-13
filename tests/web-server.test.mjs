import { checkSignal, throwIfCancelled } from '../check-control.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createWebServer } from '../web-server.mjs';

async function setup(t, check = async () => ({ stage: 1, model: 'gemini-3.8-flash', claims: [], noClaimsReason: 'No claims.' })) {
  const server = createWebServer({ projectDir: 'unused', check });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const settings = await fetch(origin + '/api/settings').then(response => response.json());
  const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-ChatChecker-Token': settings.token };
  const post = (body, extra = {}) => fetch(origin + '/api/check', {
    method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body)
  });
  return { origin, settings, headers, post };
}
const input = { answer: 'Paris is the capital of France.', stage: 1, model: 'gemini-3.8-flash' };

test('web serves only public assets and explicit settings, never private project files', async t => {
  const { origin, settings } = await setup(t);
  assert.deepEqual(settings.stages.map(stage => stage.id), [1, 2, 3]);
  assert.equal(settings.maxInputCharacters, 12000);
  assert.equal(settings.token.length, 64);
  assert.equal(settings.GEMINI_API_KEY, undefined);
  for (const path of ['/examples.mjs', '/theme.mjs']) {
    const asset = await fetch(origin + path);
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), /javascript/);
  }
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  for (const path of ['/.env', '/config.mjs', '/web-server.mjs', '/..%2f.env', '/api/settings?key=1']) {
    assert.equal((await fetch(origin + path)).status, 404, path);
  }
});

test('web rejects cross-site, missing-token and invalid-host requests before checking', async t => {
  let calls = 0;
  const { origin, post, headers } = await setup(t, async () => { calls++; });
  assert.equal((await post(input, { Origin: 'https://outside.example' })).status, 403);
  assert.equal((await post(input, { 'X-ChatChecker-Token': '' })).status, 403);
  assert.equal((await post(input, { Origin: '' })).status, 403);
  const wrongHost = await new Promise(resolve => {
    const req = request(origin + '/api/settings', { headers: { Host: 'outside.example' } }, res => {
      res.resume(); resolve(res.statusCode);
    });
    req.end();
  });
  assert.equal(wrongHost, 403);
  assert.equal((await fetch(origin + '/api/settings', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await fetch(origin + '/api/check', { method: 'POST', headers, body: '{' })).status, 400);
  assert.equal(calls, 0);
});

test('web validates model, stage, input length and content type before spending quota', async t => {
  let calls = 0;
  const { post } = await setup(t, async () => { calls++; });
  for (const body of [{ ...input, stage: 4 }, { ...input, stage: '1' }, { ...input, model: 'fake' },
    { ...input, answer: '' }, { ...input, answer: 'x'.repeat(12001) }, null, []]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.equal((await post(input, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post({ ...input, answer: 'x'.repeat(100000) })).status, 413);
  assert.equal(calls, 0);
});

test('web streams progress and the unchanged report with a browser-friendly summary', async t => {
  const report = { stage: 1, model: input.model, claims: [], noClaimsReason: 'No claims.' };
  const { post } = await setup(t, async (answer, options) => {
    assert.equal(answer, input.answer);
    assert.equal(options.projectDir, 'unused');
    options.onProgress('Reading claims…');
    return report;
  });
  const response = await post(input);
  assert.equal(response.status, 200);
  const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(events[0].type, 'progress');
  assert.ok(events.some(event => event.message === 'Step 1 of 2: Reviewing claims'));
  assert.ok(events.some(event => event.phase === 'results' && event.step === 2));
  assert.deepEqual(events.at(-1).report, report);
  assert.match(events.at(-1).summary, /NOT FACT-CHECKED/);
  assert.doesNotMatch(events.at(-1).summary, /\/details/);
});

test('web allows one check at a time and releases the lock after failure', async t => {
  let release;
  let calls = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const { post } = await setup(t, async () => {
    calls++;
    await gate;
    throw new Error('Gemini is busy. Try another model.');
  });
  const first = await post(input); // Headers arrive before the check finishes.
  assert.equal((await post(input)).status, 409);
  assert.equal(calls, 1);
  release();
  const events = (await first.text()).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(events.at(-1).type, 'error');
  assert.match(events.at(-1).message, /Gemini is busy/);
  const next = await post(input);
  await next.text();
  assert.equal(calls, 2);
});

test('browser consistency switch is an optional strict boolean forwarded before checking',async t=>{
 const flags=[];
 const {post,origin}=await setup(t,async(_answer,options)=>{flags.push(options.consistency);return {stage:1,model:input.model,claims:[],noClaimsReason:'No claims.'};});
 for(const flag of [undefined,false,true]) {
  const response=await post({...input,...(flag===undefined?{}:{consistency:flag})});assert.equal(response.status,200);await response.text();
 }
 for(const flag of ['false',1,null,{}])assert.equal((await post({...input,consistency:flag})).status,400);
 assert.deepEqual(flags,[false,false,true]);
 const html=await fetch(origin).then(response=>response.text());
 assert.match(html,/id="consistency"/);assert.doesNotMatch(html,/id="consistency"[^>]*checked/);
});

test('reasoning is advertised and validated before the check starts',async t=>{
 let observed=[];
 const {settings,post}=await setup(t,async(answer,options)=>{
  observed.push(options.effort);
  return {stage:1,model:options.model,claims:[],noClaimsReason:'No claims.'};
 });
 assert.deepEqual(settings.reasoningOptions[input.model],['default','low','medium','high']);
 for(const effort of ['max','xhigh','fake',null,{},42]){
  const response=await post({...input,effort});
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/reasoning/i);
 }
 assert.equal(observed.length,0);
 for(const effort of ['low','medium','high','default',undefined]){
  const response=await post({...input,effort});assert.equal(response.status,200);
  await response.text();
 }
 assert.deepEqual(observed,['low','medium','high','default','default']);
});

test('disconnect cancels only the running check and keeps its lock until cleanup finishes', {timeout:5000}, async t=>{
  let abortSeen,finishCleanup,finished;
  const aborted=new Promise(resolve=>{abortSeen=resolve;});
  const cleanup=new Promise(resolve=>{finishCleanup=resolve;});
  const done=new Promise(resolve=>{finished=resolve;});
  let calls=0;
  const {origin,headers,post}=await setup(t,async()=>{
    if(++calls===1){
      const signal=checkSignal();
      await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      abortSeen();
      await cleanup;
      finished();
      throwIfCancelled();
    }
    return {stage:1,model:input.model,claims:[],noClaimsReason:'No claims.'};
  });
  t.after(()=>finishCleanup());
  const controller=new AbortController();
  const response=await fetch(origin+'/api/check',{method:'POST',headers,body:JSON.stringify(input),signal:controller.signal});
  assert.equal(response.status,200);
  controller.abort();
  await aborted;
  assert.equal((await post(input)).status,409,'Cleanup still owns the running-check lock');
  finishCleanup();await done;
  await new Promise(resolve=>setImmediate(resolve));
  const next=await post(input);
  assert.equal(next.status,200);
  await next.text();
  assert.equal(calls,2);
});


test('busy provider metadata reaches the browser without a second check', async t => {
  let calls = 0;
  const { post } = await setup(t, async () => { calls++; throw Object.assign(Error('Service busy'), { providerStatus: 503 }); });
  const response = await post(input);
  const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
  const error = events.find(event => event.type === 'error');
  assert.equal(error.providerBusy, true);
  assert.equal(calls, 1);
});
