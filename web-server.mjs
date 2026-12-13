import { withCheckControl, throwIfCancelled } from './check-control.mjs';
import { createCheckProgress } from './check-progress.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { geminiPriceTier } from './gemini-models.mjs';
import { config } from './config.mjs';
import { createAccounts, loadAccountConfig } from './accounts.mjs';
import { accountRoutes } from './account-routes.mjs';
import { availableStages } from './stages.mjs';
import { buildRequest } from './checker.mjs';
import { checkAnswer } from './stage2.mjs';
import { formatSummary } from './report-summary.mjs';
import { readUsage, requestCosts } from './usage.mjs';
import { reasoningSettings, selectedModelParts, validateReasoning } from './reasoning.mjs';

const projectDirectory = fileURLToPath(new URL('.', import.meta.url));
const models = [config.primaryModel, ...config.fallbackModels];
const maxBodyBytes = 96 * 1024;
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/login', ['login.html', 'text/html; charset=utf-8']],
  ['/login.mjs', ['login.mjs', 'text/javascript; charset=utf-8']],
  ['/connections.mjs', ['connections.mjs', 'text/javascript; charset=utf-8']],
  ['/usage.mjs', ['usage.mjs', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/examples.mjs', ['examples.mjs', 'text/javascript; charset=utf-8']],
  ['/theme.mjs', ['theme.mjs', 'text/javascript; charset=utf-8']],
  ['/report-view.mjs', ['report-view.mjs', 'text/javascript; charset=utf-8']]
]);
class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function readJson(request) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    const finish = (error, value) => {
      clearTimeout(timer);
      request.off('data', data);
      request.off('end', end);
      request.off('error', failed);
      request.off('aborted', aborted);
      if (error) { request.resume(); reject(error); }
      else resolveBody(value);
    };
    const data = chunk => {
      size += chunk.length;
      if (size > maxBodyBytes) finish(new RequestError(413, 'Answer is too large.'));
      else chunks.push(chunk);
    };
    const end = () => {
      try { finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { finish(new RequestError(400, 'Send a valid check request.')); }
    };
    const failed = () => finish(new RequestError(400, 'The request could not be read.'));
    const aborted = () => finish(new RequestError(400, 'The request was interrupted.'));
    const timer = setTimeout(() => finish(new RequestError(408, 'Input took too long to arrive.')), 10000);
    timer.unref();
    request.on('data', data).once('end', end).once('error', failed).once('aborted', aborted);
  });
}

export function createWebServer({ projectDir = projectDirectory, check = checkAnswer, accounts = null } = {}) {
  const token = randomBytes(32).toString('hex');
  const busy = new Set();
  const account = accountRoutes(accounts);
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    const json = (status, value) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(value));
    };
    try {
      const origin = accounts?.config.origin ?? ('http://127.0.0.1:' + server.address().port);
      const host = new URL(origin).host;
      const url = new URL(request.url, origin);
      const callback = request.method === 'GET' && url.pathname === '/auth/callback';
      // Binding locally alone is not enough: hostile websites must not spend quota or run code.
      if (request.headers.host !== host) throw new RequestError(403, 'Open Chat Checker using its local address.');
      const publicPage = request.method === 'GET' && ['/', '/login'].includes(url.pathname);
      if (!callback && !publicPage && request.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(request.headers['sec-fetch-site']))
        throw new RequestError(403, 'Requests must come from the local Chat Checker page.');
      if (request.method === 'GET' && await account.route(request,response,url,null,json)) return;
      const assetPath = url.pathname === '/login' ? '/login' : request.url;
      if (request.method === 'GET' && assets.has(assetPath)) {
        const [name, type] = assets.get(assetPath);
        const data = await readFile(new URL('./web/' + name, import.meta.url));
        response.writeHead(200, { 'Content-Type': type });
        response.end(data);
        return;
      }
      if (request.method === 'GET' && request.url === '/api/session-config') {
        json(200,{token,enabled:!!accounts,googleEnabled:!!accounts?.config.googleEnabled});return;
      }
      if(request.method==='GET' && url.pathname==='/api/usage'){
        if(url.searchParams.size!==1 || !url.searchParams.has('model'))
          throw new RequestError(400,'Choose an AI model to view usage.');
        const selectedModel=url.searchParams.get('model');
        let scope;
        if(accounts)scope=await account.usageScope(request,selectedModel,projectDir);
        else{
          if(!models.includes(selectedModel))throw new RequestError(400,'Choose a configured model to view usage.');
          scope={projectDir,model:selectedModel,scope:'local'};
        }
        json(200,{...await readUsage(scope),scope:scope.scope});return;
      }
      if (request.method === 'GET' && request.url === '/api/settings') {
        const accountSettings = await account.settings(request);
        json(200, { token, models, modelPricing: Object.fromEntries(models.map(name => [name, geminiPriceTier(name)])), stages: availableStages, defaultModel: config.primaryModel,
          defaultStage: config.defaultStage, requestCosts:requestCosts(), maxInputCharacters: config.maxInputCharacters,
          ...accountSettings, reasoningOptions: reasoningSettings(accountSettings.models ?? models) });
        return;
      }
      if (request.method !== 'POST' || !(request.url === '/api/check' || request.url.startsWith('/api/auth/') || request.url.startsWith('/api/connections/'))) {
        json(404, { error: 'Not found.' });
        return;
      }
      if (request.headers.origin !== origin || request.headers['x-chatchecker-token'] !== token)
        throw new RequestError(403, 'Reload the local page before checking again.');
      if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json')
        throw new RequestError(415, 'Use a JSON check request.');
      if (Number(request.headers['content-length']) > maxBodyBytes) {
        request.resume();
        throw new RequestError(413, 'Answer is too large.');
      }
      const body = await readJson(request);
      if (await account.route(request,response,url,body,json)) return;
      if (body?.consistency !== undefined && typeof body.consistency !== 'boolean')
        throw new RequestError(400, 'Consistency must be on or off.');
      if (!body || Array.isArray(body) || typeof body.answer !== 'string'
          || (accounts ? typeof body.model !== 'string' || body.model.length > 180 : !models.includes(body.model)) || !availableStages.some(stage => stage.id === body.stage))
        throw new RequestError(400, 'Choose a configured model and check, and paste an answer.');
      const selected = selectedModelParts(body.model);
      try { validateReasoning(selected.provider, selected.model, body.effort); }
      catch (error) { throw new RequestError(400, error.message); }
      try { buildRequest(body.answer); }
      catch (error) { throw new RequestError(400, error.message); }
      const prepared = accounts ? await account.prepare(request,body,projectDir) : null;
      if (response.destroyed) return;
      const owner = prepared?.owner ?? 'local';
      if (busy.has(owner) || busy.size >= 4) throw new RequestError(409, 'A check is already running. Wait for it to finish before trying again.');
      busy.add(owner);
      response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
      const send = event => {
        if (!response.destroyed && !response.writableEnded) response.write(JSON.stringify(event) + '\n');
      };
      const controller = new AbortController();
      // Closing the stream (Cancel or leaving the page) stops this check only.
      const cancel = () => controller.abort();
      response.once('close', cancel);
      const progress = createCheckProgress(body.stage, body.consistency);
      send({ type: 'progress', ...progress({ phase: 'claims' }) });
      try {
        const run = () => check(body.answer, { projectDir, model: body.model, stage: body.stage, consistency: body.consistency ?? false, effort: body.effort ?? 'default',
          ...prepared?.options,
          onProgress: (_message, detail) => { throwIfCancelled(); send({ type: 'progress', ...progress(detail) }); } });
        const report = await withCheckControl(controller.signal, () => prepared ? prepared.run(run) : run());
        send({ type: 'progress', ...progress({ phase: 'results' }) });
        send({ type: 'result', report, summary: formatSummary(report).replaceAll('/details', 'the full report below') });
      } catch (error) {
        // The shared checker already withholds keys and raw provider responses.
        send({ type: 'error', providerBusy: error.providerStatus === 503, message: error.message || 'The check could not finish. Try again later.' });
      } finally {
        // Keep the lock until cancellation and Docker cleanup have finished.
        response.off('close', cancel);
        busy.delete(owner);
        response.end();
      }
    } catch (error) {
      if (!response.headersSent && !response.destroyed)
        json(error.status || 500, { error: error.status ? error.message : 'The local app could not handle this request.' });
      else if (!response.destroyed) response.end();
    }
  });
  server.headersTimeout = 15000;
  server.requestTimeout = 20000;
  return server;
}

export async function startWebApp({ port = 4318, openBrowser = true, output = process.stdout, ...options } = {}) {
  const accountConfig = options.accounts ? null : await loadAccountConfig(options.projectDir ?? projectDirectory);
  if (accountConfig) options.accounts = createAccounts(accountConfig);
  const server = createWebServer(options);
  await new Promise((resolveListen, reject) => {
    const failed = error => reject(new Error(error.code === 'EADDRINUSE'
      ? 'Port 4318 is already in use. Close the previous Chat Checker web server and try again.'
      : 'Could not start the local web server: ' + error.code));
    server.once('error', failed);
    server.listen(port, '127.0.0.1', () => { server.off('error', failed); resolveListen(); });
  });
  // Explicit exits also trigger the existing Docker cleanup hook.
  const interrupt = () => process.exit(130);
  const terminate = () => process.exit(143);
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  server.once('close', () => {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  });
  const url = options.accounts?.config.origin ?? ('http://127.0.0.1:' + server.address().port);
  output.write('Chat Checker is ready at ' + url + '\nKeep this terminal open. Press Ctrl+C to stop.\n');
  if (openBrowser && !options.accounts?.config.secure) {
    const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const browser = spawn(command, [url], { shell: false, windowsHide: true, stdio: 'ignore' });
    browser.on('error', () => output.write('Open the local address above in your browser.\n'));
    browser.unref();
  }
  return { server, url };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await startWebApp(); }
  catch (error) { console.error('ChatChecker: ' + error.message); process.exitCode = 1; }
}
