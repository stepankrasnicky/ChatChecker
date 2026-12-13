import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSandbox, runCode, containerArguments } from '../code-runner.mjs';
const image = 'sha256:' + 'a'.repeat(64);
const sandbox = { available: true, context: 'desktop-linux', images: { javascript: image, python: image }, missing: {} };
const result = overrides => ({ exitCode: 0, stdout: '', stderr: '', ...overrides });

test('runner denies remote Docker endpoints and does not run unsupported languages', async () => {
  const calls = [];
  const setup = await prepareSandbox(['javascript'], { docker: async args => {
    calls.push(args); return result({ stdout: args[1] === 'show' ? 'remote' : 'tcp://remote:2375' });
  }});
  assert.equal(setup.available, false);
  assert.equal(calls.length, 2);
  assert.equal((await runCode({ language: 'bash', code: 'echo nope' }, { sandbox })).status, 'skipped');
});
test('runtime images are resolved locally, missing images are skipped without pulls', async () => {
  const calls = [];
  const setup = await prepareSandbox(['javascript', 'python'], { docker: async args => {
    calls.push(args);
    if (args.includes('show')) return result({ stdout: 'desktop-linux' });
    if (args.includes('context')) return result({ stdout: 'npipe:////./pipe/dockerDesktopLinuxEngine' });
    if (args.includes('info')) return result({ stdout: 'linux' });
    return args.includes('node:24-bookworm-slim') ? result({ stdout: image }) : result({ exitCode: 1 });
  }});
  assert.equal(setup.images.javascript, image);
  assert.match(setup.missing.python, /missing/);
  assert.ok(calls.every(args => !args.includes('pull')));
});
test('container restrictions are present and pasted code never appears in command arguments', async () => {
  const calls = [];
  const code = 'console.log("hello")';
  const checked = await runCode({ language: 'javascript', code, expectedOutput: 'hello' }, { sandbox,
    docker: async (args, options) => { calls.push({ args, options }); return result({ stdout: args.includes('run') ? 'hello\n' : '' }); } });
  assert.equal(checked.status, 'matched');
  const run = calls[0];
  for (const flag of ['--network=none', '--read-only', '--user=65534:65534', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--pids-limit=32', '--memory=192m', '--memory-swap=192m', '--pull=never'])
    assert.ok(run.args.includes(flag), flag);
  assert.equal(run.options.input, code);
  assert.ok(!run.args.includes(code));
  assert.ok(!run.args.includes('-v') && !run.args.includes('--env'));
  assert.ok(run.args.includes(image));
  const name = run.args[run.args.indexOf('--name') + 1];
  assert.match(name, /^chatchecker-[a-f0-9-]+$/);
  assert.deepEqual(calls[1].args, ['--context', 'desktop-linux', 'rm', '--force', name]);
});
test('success alone is not verified and wrong output is a mismatch', async () => {
  for (const [expectedOutput, status] of [[undefined, 'executed'], ['5', 'mismatch'], ['4\n', 'matched']]) {
    const checked = await runCode({ language: 'python', code: 'print(4)', expectedOutput }, { sandbox,
      docker: async args => result({ stdout: args.includes('run') ? '4\r\n' : '' }) });
    assert.equal(checked.status, status);
  }
});
test('timeouts, output floods and program errors are not promoted to matches and still clean up', async () => {
  for (const [runResult, expected] of [[{ exitCode: 137 }, 'stopped'], [{ timedOut: true }, 'stopped'],
    [{ outputLimited: true }, 'output-limit'], [{ exitCode: 1, stderr: 'syntax error' }, 'error']]) {
    let cleaned = false;
    const checked = await runCode({ language: 'javascript', code: 'bad', expectedOutput: '' }, { sandbox,
      docker: async args => {
        if (args.includes('run')) return result(runResult);
        cleaned = true; return result();
      } });
    assert.equal(checked.status, expected);
    assert.equal(cleaned, true);
  }
});

test('remote named pipe endpoints are rejected even though their scheme is npipe', async () => {
  const setup = await prepareSandbox(['javascript'], { docker: async args =>
    result({ stdout: args.includes('show') ? 'remote' : 'npipe:////other-machine/pipe/docker_engine' }) });
  assert.equal(setup.available, false);
  assert.match(setup.reason, /remote/i);
});
