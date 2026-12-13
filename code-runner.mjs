import { checkSignal, throwIfCancelled, cancelledError } from './check-control.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { randomUUID } from 'node:crypto';
import { config } from './config.mjs';

const activeContainers = new Map();
// Ctrl+C exits immediately in the CLI; remove its containers before the process ends.
process.once('exit', () => {
  for (const [name, context] of activeContainers) {
    spawnSync('docker', ['--context', context, 'rm', '--force', name],
      { windowsHide: true, timeout: 5000, stdio: 'ignore' });
  }
});

// All arguments are fixed by the app. Pasted programs travel only through stdin.
export function invokeDocker(args, { input = '', timeoutMs = 15000, maxBytes = 32768, signal = checkSignal() } = {}) {
  throwIfCancelled(signal);
  return new Promise((resolve, reject) => {
    let stdout = '', stderr = '', bytes = 0;
    const outDecoder = new StringDecoder('utf8'), errDecoder = new StringDecoder('utf8');
    let timedOut = false, outputLimited = false, spawnError = false;
    const child = spawn('docker', args, { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    const abort = () => child.kill();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    const collect = field => chunk => {
      bytes += chunk.length;
      if (bytes > maxBytes) { outputLimited = true; child.kill(); return; }
      if (field === 'stdout') stdout += outDecoder.write(chunk);
      else stderr += errDecoder.write(chunk);
    };
    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));
    child.on('error', () => { spawnError = true; });
    child.stdin.on('error', () => {}); // Early exits can close stdin before a full program is written.
    child.on('close', exitCode => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) { reject(cancelledError()); return; }
      stdout += outDecoder.end();
      stderr += errDecoder.end();
      resolve({ stdout, stderr, exitCode, timedOut, outputLimited, spawnError });
    });
    child.stdin.end(input);
  });
}
const ok = result => result.exitCode === 0 && !result.timedOut && !result.outputLimited && !result.spawnError;
const unavailable = reason => ({ available: false, reason });

export async function prepareSandbox(languages, { docker = invokeDocker } = {}) {
  const current = await docker(['context', 'show']);
  const context = current.stdout.trim();
  if (!ok(current) || !/^[a-zA-Z0-9_.-]+$/.test(context))
    return unavailable('Docker is unavailable. Start Docker Desktop and try again.');
  const endpoint = await docker(['context', 'inspect', context, '--format', '{{.Endpoints.docker.Host}}']);
  // Never upload pasted programs to a remote Docker daemon selected elsewhere on this machine.
  if (!ok(endpoint) || !/^(?:npipe:\/{4}\.\/pipe\/[a-zA-Z0-9_.-]+|unix:\/{3}[^\r\n]+)$/.test(endpoint.stdout.trim()))
    return unavailable('Choose a local Docker context; remote Docker execution is disabled.');
  const prefix = ['--context', context];
  const info = await docker([...prefix, 'info', '--format', '{{.OSType}}']);
  if (!ok(info) || info.stdout.trim() !== 'linux')
    return unavailable('Start Docker Desktop with Linux containers to run code checks.');
  const images = {}, missing = {};
  for (const language of new Set(languages)) {
    const tag = config.codeRunnerImages[language];
    if (!tag) { missing[language] = 'Unsupported programming language.'; continue; }
    const result = await docker([...prefix, 'image', 'inspect', tag, '--format', '{{.Id}}']);
    const id = result.stdout.trim();
    if (ok(result) && /^sha256:[a-f0-9]{64}$/.test(id)) images[language] = id;
    else missing[language] = 'Runtime image is missing. Install ' + tag + ' before running this language.';
  }
  return { available: true, context, images, missing };
}

export function containerArguments({ name, image, language }) {
  const executable = language === 'javascript'
    ? ['/usr/local/bin/node', '--max-old-space-size=96', '-']
    : ['/usr/local/bin/python3', '-I', '-B', '-'];
  return ['run', '--rm', '--pull=never', '--name', name, '-i',
    '--network=none', '--read-only', '--user=65534:65534', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--pids-limit=32', '--memory=192m',
    '--memory-swap=192m', '--cpus=0.5', '--ulimit=nofile=64:64',
    '--tmpfs=/tmp:rw,noexec,nosuid,size=16m', '--workdir=/tmp', '--log-driver=none',
    '--entrypoint=/usr/bin/timeout', image, '--signal=KILL', String(config.codeTimeoutSeconds) + 's', ...executable];
}
const normalizeOutput = text => text.replace(/\r\n/g, '\n').replace(/\n$/, '');

export async function runCode(item, { sandbox, docker = invokeDocker } = {}) {
  throwIfCancelled();
  if (!['javascript', 'python'].includes(item.language))
    return { status: 'skipped', reason: 'Only JavaScript and Python are supported.' };
  if (!sandbox?.available)
    return { status: 'skipped', reason: sandbox?.reason || 'Docker was not prepared.' };
  const image = sandbox.images[item.language];
  if (!image) return { status: 'skipped', reason: sandbox.missing[item.language] };
  if (typeof item.code !== 'string' || item.code.length > config.maxInputCharacters)
    return { status: 'skipped', reason: 'Code exceeds the input limit.' };
  const name = 'chatchecker-' + randomUUID();
  const prefix = ['--context', sandbox.context];
  let result, cleanup;
  activeContainers.set(name, sandbox.context);
  try {
    result = await docker([...prefix, ...containerArguments({ name, image, language: item.language })],
      { input: item.code, timeoutMs: (config.codeTimeoutSeconds + 15) * 1000, maxBytes: config.maxCodeOutputBytes });
  } finally {
    // Only this invocation's unpredictable container name is ever removed.
    cleanup = await docker([...prefix, 'rm', '--force', name], { timeoutMs: 5000, signal: null });
    if (ok(cleanup) || /No such container/i.test(cleanup.stderr)) activeContainers.delete(name);
  }
  throwIfCancelled();
  const base = { runtimeImage: image, exitCode: result.exitCode,
    stdout: result.stdout, stderr: result.stderr, timeoutSeconds: config.codeTimeoutSeconds };
  if (!ok(cleanup) && !/No such container/i.test(cleanup.stderr))
    base.cleanupWarning = 'Docker cleanup could not be confirmed for ' + name + '. Check Docker and remove this container if it is still present.';
  if (result.outputLimited) return { ...base, status: 'output-limit', reason: 'Stopped: output exceeded the configured limit.' };
  if (result.timedOut || [124, 137].includes(result.exitCode))
    return { ...base, status: 'stopped', reason: 'Stopped by the runtime or resource limit; the program did not finish normally.' };
  if (result.spawnError || [125, 126, 127].includes(result.exitCode))
    return { ...base, status: 'error', reason: 'The isolated runtime could not complete the run. Check Docker and the configured image.' };
  if (result.exitCode !== 0) return { ...base, status: 'error', reason: 'The program exited with an error.' };
  if (item.expectedOutput === undefined)
    return { ...base, status: 'executed', reason: 'Ran successfully. No expected output was supplied, so correctness was not checked.' };
  const matched = normalizeOutput(result.stdout) === normalizeOutput(item.expectedOutput);
  return { ...base, status: matched ? 'matched' : 'mismatch', reason: matched
    ? 'Standard output matches the supplied output block (line endings and one final newline ignored). This checks this run only.'
    : 'Standard output differs from the supplied output block.' };
}
