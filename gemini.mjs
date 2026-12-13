import { checkSignal, throwIfCancelled, cancelledError } from './check-control.mjs';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { execFile } from 'node:child_process';
import { config } from './config.mjs';
import { counterName, usageDay } from './usage.mjs';
import { currentCredentials } from './credential-context.mjs';
import { applyReasoning, validateReasoning } from './reasoning.mjs';
import { buildRequest, parseReport } from './checker.mjs';

export async function readApiKey(projectDir, variable = 'GEMINI_API_KEY') {
  const account = currentCredentials();
  if (account) {
    const key = variable === 'GEMINI_API_KEY' ? account.key : variable === 'TAVILY_API_KEY' ? account.searchKey : null;
    if (!key) throw new Error('Connect ' + (variable === 'TAVILY_API_KEY' ? 'Tavily Search' : 'an AI provider') + ' in Settings first.');
    return key;
  }
  let settings;
  try {
    settings = parseEnv(await readFile(join(projectDir, '.env'), 'utf8'));
  } catch {
    throw new Error('Could not read .env in the project folder. Add ' + variable + ' there.');
  }
  const key = settings[variable]?.trim();
  if (!key || /[\s\x00-\x1f\x7f]/.test(key) || /^(your_|replace_|placeholder)/i.test(key)) {
    throw new Error('Add a valid ' + variable + ' value to .env, save it, and try again.');
  }
  return key;
}

export async function reserveAttempt(projectDir, model, date = new Date(),
  limit = config.dailyAttemptLimitPerModel) {
  if (!/^[a-zA-Z0-9._-]+$/.test(model) || model === '.' || model === '..'
      || !Number.isInteger(limit) || limit < 1) {
    throw new Error('Invalid model or daily attempt limit in config.mjs.');
  }
  throwIfCancelled();
  const day = usageDay(date);
  const directory = join(projectDir, '.chatchecker', 'usage', day, model);
  await mkdir(directory, { recursive: true });
  for (let attempt = 1; attempt <= limit; attempt++) {
    throwIfCancelled();
    try {
      // Exclusive creation prevents two simultaneous runs from taking the same slot.
      // Count before sending: failed requests may also consume Google's quota.
      await writeFile(join(directory, attempt + '.json'),
        JSON.stringify({ attemptedAt: date.toISOString() }), { flag: 'wx', mode: 0o600 });
      return attempt;
    } catch (error) {
      if (error.code !== 'EEXIST') throw new Error('Could not save the local request counter.');
    }
  }
  throw new Error(`Local daily attempt limit (${limit}) reached for ${model}. Wait until midnight Pacific time.`);
}

function curlQuote(value) {
  return '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    .replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"';
}

// Only errors created here are safe to show; raw curl errors may contain private data.
class GeminiRequestError extends Error {}

export function postJson(url, key, body, timeoutSeconds = config.requestTimeoutSeconds, authHeader = 'x-goog-api-key') {
  throwIfCancelled();
  const signal = checkSignal();
  // Pass secrets and the JSON body through stdin, never shell arguments or files.
  const input = [
    'url = ' + curlQuote(url),
    'header = ' + curlQuote(authHeader + ': ' + key),
    'header = "Content-Type: application/json"',
    'data = ' + curlQuote(JSON.stringify(body))
  ].join('\n');
  return new Promise((resolve, reject) => {
    const command = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const child = execFile(command, [
      '--disable', '--config', '-', '--silent', '--show-error',
      '--connect-timeout', String(Math.min(10, timeoutSeconds)),
      '--max-time', String(timeoutSeconds),
      '--write-out', '\n%{http_code}'
    ], {
      windowsHide: true, signal,
      timeout: (timeoutSeconds + 5) * 1000,
      maxBuffer: config.maxResponseBytes,
      encoding: 'utf8'
    }, (error, stdout) => {
      if (signal?.aborted) { reject(cancelledError()); return; }
      if (error) {
        // curl code 28 means its deadline expired, not necessarily a bad connection.
        let message = 'Could not connect to Gemini. Check your network or proxy settings.';
        if (error.code === 28 || (error.killed && error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')) {
          message = `Gemini request timed out after ${timeoutSeconds} seconds without a complete response. Try again later or select another configured model.`;
        } else if (error.code === 'ENOENT') {
          message = 'curl was not found. Make sure curl is available on this computer.';
        } else if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          message = 'The response exceeded the size limit in config.mjs. No report was accepted.';
        }
        reject(new GeminiRequestError(message));
        return;
      }
      const split = stdout.lastIndexOf('\n');
      const status = Number(stdout.slice(split + 1));
      if (split === -1 || !Number.isInteger(status) || status < 100 || status > 599) {
        reject(new GeminiRequestError('The service returned an unreadable HTTP status.'));
        return;
      }
      // Error pages can be HTML or empty. Preserve the status without parsing or
      // displaying their body, so a busy service stays an HTTP 503 error.
      if (status !== 200) {
        resolve({ status, body: null });
        return;
      }
      try {
        resolve({ status, body: JSON.parse(stdout.slice(0, split)) });
      } catch {
        reject(new GeminiRequestError('Gemini returned HTTP 200, but its response was not valid JSON. No report was accepted.'));
      }
    });
    // An early process failure can close stdin before the config is written.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function apiFailure(status) {
  const messages = {
    400: 'Gemini rejected the request. Check your key and the model settings.',
    401: 'Gemini did not accept the API key. Check GEMINI_API_KEY in .env.',
    403: 'Gemini denied access. Check the key permissions and project access.',
    402: 'The Gemini project requires billing credits. A free-tier model does not switch the project to the free tier.',
    404: 'This Gemini model is unavailable for your project. Check config.mjs.',
    429: 'Google reports a rate or quota limit. Wait and check your limits in AI Studio.',
    500: 'Gemini had a server error. Try again later.',
    503: 'Gemini is busy (high demand). Try again later.'
  };
  return new Error((messages[status] ?? 'Gemini could not complete the request.')
    + ` (HTTP ${status}).`);
}

export async function analyze(answer, options = {}) {
  return requestAnalysis(answer, options, buildRequest(answer), parseReport);
}

// Shared transport keeps the same quota, model whitelist and key protection for both stages.
export async function requestAnalysis(answer, {
  projectDir,
  model = config.primaryModel,
  date = new Date(),
  transport = postJson,
  additionalSecrets = [],
  effort = 'default'
} = {}, body, parser = parseReport) {
  throwIfCancelled();
  const account = currentCredentials();
  if (account ? model !== account.model : ![config.primaryModel, ...config.fallbackModels].includes(model)) {
    throw new Error('Unknown model. Choose a model listed in config.mjs.');
  }
  validateReasoning(account?.provider ?? 'gemini', model, effort);
  // Account transports apply native settings after converting the request format.
  if (!account) body = applyReasoning(body, 'gemini', model, effort);
  const key = await readApiKey(projectDir);
  // Refuse to send the exact saved key if it was accidentally pasted into the answer.
  // Stage 1 still protects a saved search key, but does not require one.
  const searchKey = await readApiKey(projectDir, 'TAVILY_API_KEY').catch(() => null);
  const secrets = [key, searchKey, ...additionalSecrets, ...(account?.secrets ?? [])].filter(Boolean);
  if (secrets.some(secret => answer.includes(secret) || JSON.stringify(body).includes(secret)))
    throw new Error('Your answer or evidence contains the API key. Remove it before checking.');
  const counterModel = counterName(model, account?.provider);
  const attempt = await reserveAttempt(projectDir, counterModel, date);
  const attemptNote = ` Model: ${model}. Local attempt ${attempt}/${config.dailyAttemptLimitPerModel} counted. No automatic retry was made.`;
  function countedError(message) {
    const safeMessage = account ? message.replaceAll('Gemini', 'AI provider').replaceAll('Google', 'The provider').replaceAll('GEMINI_API_KEY in .env', 'your connection in Settings').replaceAll('config.mjs', 'Settings').replaceAll('AI Studio', 'your provider dashboard') : message;
    const error = new Error(safeMessage + attemptNote);
    error.attempt = attempt;
    return error;
  }
  let response;
  try {
    response = await transport(
      'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
      key, body, config.requestTimeoutSeconds);
  } catch (error) {
    throwIfCancelled();
    const message = error instanceof GeminiRequestError
      ? error.message
      : 'Could not reach Gemini or read its response. Check your connection and try later.';
    throw countedError(message);
  }
  throwIfCancelled();
  if (response.status !== 200) {
    const error = countedError(apiFailure(response.status).message);
    error.providerStatus = response.status;
    throw error;
  }
  let report;
  try { report = parser(response.body, answer, model); }
  catch { throw countedError('Gemini returned an invalid or incomplete report. No assessment was accepted.'); }
  // Provider output is untrusted too; never display an echoed credential.
  if (secrets.some(secret => JSON.stringify(report).includes(secret))) {
    throw countedError('Gemini returned sensitive content; the report was withheld.');
  }
  return { ...report, attempt, dailyLimit: config.dailyAttemptLimitPerModel };
}
