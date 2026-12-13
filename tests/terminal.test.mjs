import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { runInteractive, completeCommand } from '../terminal.mjs';
import { runCli } from '../cli.mjs';
import { createPresentation } from '../terminal-style.mjs';

function capture(tty = false, columns = 80) {
  let value = '';
  const stream = new Writable({ write(chunk, encoding, done) { value += chunk; done(); } });
  stream.isTTY = tty;
  stream.columns = columns;
  return { stream, text: () => value };
}
function report(model, text = 'Paris is the capital of France.') {
  return { model, claims: [{ id: 1, text, excerpt: text, confidence: 'high',
    reason: 'Model judgment only.', sourceChecked: false }], truncated: false,
    noClaimsReason: '', attempt: 1, dailyLimit: 20 };
}
async function session(script, check = async (text, { model }) => report(model, text)) {
  const output = capture();
  const code = await runInteractive({ input: Readable.from([script]), output: output.stream,
    projectDir: 'unused', initialModel: 'gemini-3.8-flash', check });
  return { code, output: output.text() };
}

test('slash commands select a model and Enter submits an answer', async () => {
  const calls = [];
  const result = await session('/model 3.5-flash-lite\n/check\nFirst claim.\n/exit\n',
    async (text, { model }) => { calls.push({ text, model }); return report(model, text); });
  assert.equal(result.code, 0);
  assert.deepEqual(calls, [{ text: 'First claim.', model: 'gemini-3.5-flash-lite' }]);
  assert.match(result.output, /NOT FACT-CHECKED/);
  assert.match(result.output, /1 claim/);
  assert.doesNotMatch(result.output, /\[1\]|Choose \[|\x1b/);
});
test('help, status, model listing and invalid commands make no requests', async () => {
  let calls = 0;
  const result = await session('/help\n/status\n/model\n/model fake\n/stage 4\n1\n/unknown\n/exit\n', async () => { calls++; });
  assert.equal(calls, 0);
  assert.match(result.output, /12000/);
  assert.match(result.output, /20/);
  assert.match(result.output, /\/model 3.5-flash-lite/);
  assert.match(result.output, /Unknown command/);
});
test('busy response retains the answer for an explicit retry with another model', async () => {
  const calls = [];
  const result = await session('/check Paris is the capital of France.\n/model gemini-3.5-flash-lite\n/retry\n/exit\n',
    async (text, { model }) => {
      calls.push({ text, model });
      if (calls.length === 1) throw new Error('Gemini is busy (HTTP 503).');
      return report(model, text);
    });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].text, calls[1].text);
  assert.equal(calls[1].model, 'gemini-3.5-flash-lite');
  assert.match(result.output, /HTTP 503/);
  assert.match(result.output, /\/retry to try again/);
});
test('cancelled, blank and incomplete pastes do not send requests', async () => {
  let calls = 0;
  const check = async () => { calls++; };
  const result = await session('/retry\n/check\n/cancel\n/check\n\n/exit\n', check);
  await session('/check\nUnfinished answer', check);
  assert.equal(calls, 0);
  assert.match(result.output, /empty/i);
});
test('oversized and multiline bracketed pastes stay together until Enter', async () => {
  const calls = [];
  await arrowSession(async ({ send, output }) => {
    await send('/check\r');
    await send('\x1b[200~' + 'a'.repeat(12001) + '\n/retry\x1b[201~');
    assert.equal(calls.length, 0);
    await send('\r');
    assert.equal(calls.length, 0);
    assert.match(output.text(), /12000/);
    await send('/check\r');
    await send('\x1b[200~First claim.\n/stage 1\n/model fake\x1b[201~');
    assert.equal(calls.length, 0);
    await send('\r');
    assert.equal(calls.length, 0);
    await send('\r'); // Confirm the checking mode after submitting the answer.
    await send('/exit\r');
  }, async (text, { model, stage }) => { calls.push({ text, stage }); return report(model, text); });
  assert.deepEqual(calls, [{ text: 'First claim.\n/stage 1\n/model fake', stage: 2 }]);
});
test('empty claim report explains that an AI answer is needed', async () => {
  const result = await session('/check What is bitcoin?\n/exit\n', async (text, { model }) => ({
    ...report(model), claims: [], noClaimsReason: 'The input is a question.'
  }));
  assert.match(result.output, /No factual claims identified/);
  assert.match(result.output, /paste an AI answer/i);
});
test('stage selection applies to new checks and explicit retries', async () => {
  const stages = [];
  await session('/stage 1\n/check A claim.\n/stage 2\n/retry\n/exit\n', async (text, { model, stage }) => {
    stages.push(stage); return report(model, text);
  });
  assert.deepEqual(stages, [1, 2]);
});
test('unexpected command arguments cannot trigger retry, exit or stage changes', async () => {
  const calls = [];
  const result = await session('/check A claim.\n/retry extra\n/stage 1 extra\n/clear extra\n/exit extra\n/retry\n/exit\n',
    async (text, { model, stage, onProgress }) => {
      calls.push(stage); onProgress('Reading evidence'); return report(model, text);
    });
  assert.deepEqual(calls, [2, 2]);
  assert.match(result.output, /Reading evidence/);
});
test('Tab completion offers commands and configured short or full model names', () => {
  assert.deepEqual(completeCommand('/ch'), [['/check'], '/ch']);
  assert.ok(completeCommand('/model 3.5')[0].includes('/model 3.5-flash'));
  assert.ok(completeCommand('/model gemini-3.5')[0].includes('/model gemini-3.5-flash'));
  assert.deepEqual(completeCommand('/stage ')[0], ['/stage confidence', '/stage 1', '/stage web', '/stage 2', '/stage code', '/stage 3']);
  assert.deepEqual(completeCommand('pasted text')[0], []);
  assert.deepEqual(completeCommand('/model fake')[0], []);
});
test('branding is cyan, fits narrow screens, and respects empty NO_COLOR', () => {
  const wide = createPresentation(capture(true).stream, {});
  assert.match(wide.banner(), /\x1b\[36m/);
  assert.doesNotMatch(wide.banner(), /\x1b\[32m/);
  const narrow = createPresentation(capture(true, 30).stream, { NO_COLOR: '' });
  assert.doesNotMatch(narrow.banner(), /\x1b/);
  for (const line of narrow.banner().split('\n')) assert.ok(line.length < 30);
  assert.doesNotMatch(createPresentation(capture().stream, {}).banner(), /\x1b/);
  assert.equal(createPresentation(capture(true).stream, { TERM: 'dumb' }).color, false);
});
test('TTY CLI forwards preselected model to the slash shell', async () => {
  const input = Readable.from(['/check A claim.\n/exit\n']); input.isTTY = true;
  const output = capture();
  const calls = [];
  const code = await runCli({ args: ['--model', 'gemini-3.5-flash'], input, output: output.stream,
    check: async (text, options) => { calls.push(options.model); return report(options.model, text); } });
  assert.equal(code, 0);
  assert.deepEqual(calls, ['gemini-3.5-flash']);
});
test('once and JSON modes retain single-check input and clean JSON output', async () => {
  for (const flag of ['--once', '--json']) {
    const input = Readable.from(['A claim.\n']); input.isTTY = true;
    const output = capture(), errors = capture();
    let calls = 0;
    const code = await runCli({ args: [flag], input, output: output.stream, errorOutput: errors.stream,
      check: async (text, { model }) => { calls++; return report(model, text); } });
    assert.equal(code, 0);
    assert.equal(calls, 1);
    assert.doesNotMatch(output.text(), /Keep your judgment/);
    if (flag === '--json') assert.equal(JSON.parse(output.text()).claims.length, 1);
  }
});
test('CLI forwards stage arguments and rejects invalid stages before checking', async () => {
  for (const stage of [1, 2, 3]) {
    const output = capture(), errors = capture();
    let selected;
    assert.equal(await runCli({ args: ['--stage', String(stage), '--json'],
      input: Readable.from(['A claim.']), output: output.stream, errorOutput: errors.stream,
      check: async (text, options) => { selected = options.stage; return report(options.model, text); } }), 0);
    assert.equal(selected, stage);
  }
  const output = capture(), errors = capture();
  assert.equal(await runCli({ args: ['--stage', '4'], input: Readable.from(['A claim.']),
    output: output.stream, errorOutput: errors.stream, check: async () => assert.fail('Unexpected request') }), 1);
});
test('raw terminal input rejects long text without truncation', async () => {
  const calls = [];
  const printed = await arrowSession(async ({ send }) => {
    await send('/check\r');
    await send('x'.repeat(12001) + '\r');
    await send('/exit\r');
  }, async () => { calls.push(true); });
  assert.equal(calls.length, 0);
  assert.match(printed, /12000/);
});

test('progress stops updating after completion and plain output has no terminal codes', async () => {
  const output = capture(true);
  const progress = createPresentation(output.stream, {}).progress('Starting');
  progress.update('Reading evidence');
  progress.stop();
  const finished = output.text();
  progress.stop();
  progress.update('Late update');
  await new Promise(resolve => setTimeout(resolve, 160));
  assert.equal(output.text(), finished);
  const plain = capture();
  const plainProgress = createPresentation(plain.stream, {}).progress('Starting');
  plainProgress.update('Reading evidence');
  plainProgress.stop();
  assert.match(plain.text(), /Reading evidence/);
  assert.doesNotMatch(plain.text(), /\x1b/);
});
test('Ctrl+C terminates the CLI during a check before further work runs', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = `
    import { Readable, Writable } from 'node:stream';
    import { runCli } from './cli.mjs';
    const input = new Readable({ read() {} });
    input.isTTY = true;
    input.setRawMode = () => {};
    const output = new Writable({ write(chunk, encoding, done) { process.stdout.write(chunk); done(); } });
    output.isTTY = true;
    const run = runCli({ args: [], input, output, check: async () => {
      setTimeout(() => input.push('\\x03'), 10);
      await new Promise(resolve => setTimeout(resolve, 500));
      console.log('UNEXPECTED_FURTHER_WORK');
      return {};
    }});
    input.push('/check A claim.\\r');
    await new Promise(resolve => setImmediate(resolve));
    input.push('\\r');
    await run;
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 4000
  });
  assert.equal(result.status, 130, result.stderr);
  assert.match(result.stdout, /Check interrupted/);
  assert.doesNotMatch(result.stdout, /UNEXPECTED_FURTHER_WORK/);
});

async function arrowSession(steps, check = async (text, { model }) => report(model, text)) {
  const input = new Readable({ read() {} });
  input.isTTY = true;
  const modes = [];
  input.setRawMode = value => modes.push(value);
  const output = capture(true);
  const running = runInteractive({ input, output: output.stream, projectDir: 'unused',
    initialModel: 'gemini-3.8-flash', check });
  const send = async keys => {
    input.push(keys);
    await new Promise(resolve => setImmediate(resolve));
  };
  try {
    await steps({ input, output, send });
    input.push(null);
    assert.equal(await running, 0);
    assert.deepEqual(modes, [true, false]);
    assert.equal(output.stream.listenerCount('resize'), 0);
    assert.equal(input.listenerCount('keypress'), 0);
    return output.text();
  } finally {
    input.destroy();
  }
}

test('model picker selects with arrows and Enter without sending a request', async () => {
  const calls = [];
  await arrowSession(async ({ send, output }) => {
    await send('/model\r');
    await send('\x1b[B');
    assert.match(output.text(), /› 3\.5-flash-lite/);
    // A late arrow in the same chunk must not change the submitted choice.
    await send('\r\x1b[B');
    assert.equal(calls.length, 0);
    await send('/check A claim.\r');
    await send('\r'); // Confirm the checking mode.
    await send('/exit\r');
  }, async (text, { model }) => { calls.push(model); return report(model, text); });
  assert.deepEqual(calls, ['gemini-3.5-flash-lite']);
});

test('model picker wraps upward, survives resize and cancels with Escape', async () => {
  const calls = [];
  await arrowSession(async ({ input, send, output }) => {
    await send('/model\r');
    await send('\x1b[A');
    assert.match(output.text(), /› 3-flash-preview/);
    output.stream.columns = 25;
    output.stream.rows = 9;
    output.stream.emit('resize');
    await send('\r');
    assert.equal(calls.length, 0);
    await send('/model\r');
    await send('\x1bOB');
    input.push('\x1b');
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.match(output.text(), /Model selection cancelled/);
    await send('/check A claim.\r');
    await send('\r'); // Confirm the checking mode.
    await send('/exit\r');
  }, async (text, { model }) => { calls.push(model); return report(model, text); });
  assert.deepEqual(calls, ['gemini-3-flash-preview']);
});

test('ending input in the model picker sends no requests and restores the terminal', async () => {
  await arrowSession(async ({ send }) => { await send('/model\r'); },
    async () => assert.fail('Model picker made a request'));
});

test('split paste markers and CRLF chunks preserve one answer until Enter', async () => {
  const calls = [];
  const printed = await arrowSession(async ({ send }) => {
    await send('/check\r');
    await send('\x1b[20');
    await new Promise(resolve => setTimeout(resolve, 80));
    await send('0~First claim.\r');
    await send('\nSecond claim.\n\x1b[20');
    await send('1~');
    assert.equal(calls.length, 0);
    await send('\r');
    assert.equal(calls.length, 0);
    await send('\r'); // Confirm the checking mode after submitting the answer.
    await send('/exit\r');
  }, async (text, { model }) => { calls.push(text); return report(model, text); });
  assert.deepEqual(calls, ['First claim.\nSecond claim.\n']);
  assert.match(printed, /\x1b\[\?2004h/);
  assert.ok(printed.endsWith('\x1b[?2004l'));
});

test('closing after typed text or an unfinished paste never submits', async () => {
  for (const text of ['Unsent answer', '\x1b[200~Unfinished\n/retry']) {
    await arrowSession(async ({ send }) => {
      await send('/check\r');
      await send(text);
    }, async () => assert.fail('Unsubmitted input sent'));
  }
});

test('unbracketed paragraphs arriving together wait for Enter', async () => {
  const calls = [];
  await arrowSession(async ({ send }) => {
    await send('/check\r');
    await send('First claim.\nSecond claim.');
    assert.equal(calls.length, 0);
    await send('\r');
    assert.equal(calls.length, 0);
    await send('\r'); // Confirm the checking mode after submitting the answer.
    await send('/exit\r');
  }, async (text, { model }) => { calls.push(text); return report(model, text); });
  assert.deepEqual(calls, ['First claim.\nSecond claim.']);
});

test('TTY single-check modes preserve pasted paragraphs and cancel on EOF', async () => {
  for (const flag of ['--once', '--json']) {
    for (const submit of [true, false]) {
      const input = new Readable({ read() {} });
      input.isTTY = true;
      input.setRawMode = () => {};
      const output = capture(), errors = capture(true);
      const calls = [];
      const running = runCli({ args: [flag], input, output: output.stream, errorOutput: errors.stream,
        check: async (text, { model }) => { calls.push(text); return report(model, text); } });
      input.push('\x1b[200~First claim.\nSecond claim.\x1b[201~');
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(calls.length, 0);
      if (submit) input.push('\r');
      else input.push(null);
      assert.equal(await running, submit ? 0 : 1);
      assert.deepEqual(calls, submit ? ['First claim.\nSecond claim.'] : []);
      if (submit && flag === '--json') assert.equal(JSON.parse(output.text()).claims.length, 1);
      assert.match(errors.text(), /\x1b\[\?2004l/);
      input.destroy();
    }
  }
});

test('large Windows multiline pastes are normalized before enforcing the input limit', async () => {
  const calls = [];
  await arrowSession(async ({ send }) => {
    await send('/check\r');
    await send('\x1b[200~' + 'a\r\n'.repeat(5000) + '\x1b[201~');
    assert.equal(calls.length, 0);
    await send('\r');
    assert.equal(calls.length, 0);
    await send('\r'); // Confirm the checking mode after submitting the answer.
    await send('/exit\r');
  }, async (text, { model }) => { calls.push(text); return report(model, text); });
  assert.deepEqual(calls, ['a\n'.repeat(5000)]);
});

test('submitted text waits for a named mode and each available mode can be selected', async () => {
  const calls = [];
  await arrowSession(async ({ send, output }) => {
    for (const [alias, expected] of [['confidence', 1], ['web', 2], ['code', 3]]) {
      await send('/stage ' + alias + '\r');
      await send('/check\r');
      await send('A claim.\r');
      assert.equal(calls.length, expected - 1);
      assert.match(output.text(), /CHOOSE A CHECK/);
      assert.match(output.text(), /Confidence/);
      assert.match(output.text(), /Web Check/);
      assert.match(output.text(), /Code & Math/);
      await send('\r');
      assert.equal(calls.at(-1).stage, expected);
    }
    await send('/exit\r');
  }, async (text, { model, stage }) => { calls.push({ text, stage }); return report(model, text); });
  assert.deepEqual(calls.map(call => call.stage), [1, 2, 3]);
});

test('Escape at mode selection preserves the draft for retry and arrows choose another mode', async () => {
  const calls = [];
  await arrowSession(async ({ send, input, output }) => {
    await send('/check\r');
    await send('Keep this answer.\r');
    assert.equal(calls.length, 0);
    input.push('\x1b');
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.match(output.text(), /text is kept for \/retry/);
    assert.equal(calls.length, 0);
    await send('/retry\r');
    await send('\x1b[A'); // Default Web Check -> Confidence.
    assert.equal(calls.length, 0);
    await send('\r');
    await send('/exit\r');
  }, async (text, { model, stage }) => { calls.push({ text, stage }); return report(model, text); });
  assert.deepEqual(calls, [{ text: 'Keep this answer.', stage: 1 }]);
});

test('EOF or an invalid response at mode selection never runs a check', async () => {
  for (const reply of [null, 'nope\r']) {
    await arrowSession(async ({ send }) => {
      await send('/check A claim.\r');
      if (reply) await send(reply);
    }, async () => assert.fail('Unconfirmed check sent'));
  }
});

test('CLI supports mode names and excludes planned modes from execution', async () => {
  for (const [alias, expected] of [['confidence', 1], ['web', 2], ['code', 3], ['Code & Math', 3]]) {
    const output = capture(), errors = capture();
    let selected;
    assert.equal(await runCli({ args: ['--stage', alias, '--json'], input: Readable.from(['A claim.']),
      output: output.stream, errorOutput: errors.stream,
      check: async (text, { model, stage }) => { selected = stage; return report(model, text); } }), 0);
    assert.equal(selected, expected);
  }
  const output = capture(), errors = capture();
  assert.equal(await runCli({ args: ['--stage', 'consistency'], input: Readable.from(['A claim.']),
    output: output.stream, errorOutput: errors.stream, check: async () => assert.fail('Planned mode ran') }), 1);
});


test('welcome is simple and shows only the model, with a guide entry point', async () => {
  const result = await session('/exit\n');
  assert.match(result.output, /Model: Gemini 3\.8 Flash/);
  assert.match(result.output, /\/guide for a quick walkthrough/);
  assert.doesNotMatch(result.output, /Web Check|Code & Math|Local caps|attempts/);
});

test('guide explains the workflow without requests and help stays a short command list', async () => {
  let calls = 0;
  const result = await session('/guide\n/guide extra\n/exit\n', async () => { calls++; });
  assert.equal(calls, 0);
  assert.match(result.output, /QUICK GUIDE/);
  assert.match(result.output, /does not answer questions/);
  assert.match(result.output, /Paste an AI answer/);
  assert.match(result.output, /Choose a check/);
  assert.match(result.output, /source links/);
  assert.match(result.output, /Text is sent to Gemini/);
  assert.match(result.output, /takes no arguments/);
  assert.deepEqual(completeCommand('/gu')[0], ['/guide']);
  const help = await session('/help\n/exit\n');
  assert.match(help.output, /\/guide/);
  assert.doesNotMatch(help.output, /Pacific|TAVILY_API_KEY|planned/);
});

test('interactive results start brief and details reuse the report without requests', async () => {
  let calls = 0;
  const check = async (text, { model }) => { calls++; return report(model, text); };
  const brief = await session('/check Paris is the capital of France.\n/exit\n', check);
  assert.match(brief.output, /SUMMARY/);
  assert.match(brief.output, /NOT FACT-CHECKED/);
  assert.match(brief.output, /\/details/);
  assert.doesNotMatch(brief.output, /Original:|Reason: Model judgment only/);
  const expanded = await session('/check Paris is the capital of France.\n/details\n/details\n/exit\n', check);
  assert.equal(calls, 2);
  assert.equal((expanded.output.match(/Reason: Model judgment only/g) || []).length, 2);
  assert.match(expanded.output, /FULL REPORT/);
});

test('details command handles no report, invalid arguments and completion', async () => {
  const result = await session('/details\n/details extra\n/help\n/guide\n/exit\n',
    async () => assert.fail('Details must not start a request'));
  assert.match(result.output, /No result yet/);
  assert.match(result.output, /\/details takes no arguments/);
  assert.match(result.output, /full report/i);
  assert.deepEqual(completeCommand('/det')[0], ['/details']);
});

test('details never present an older report after a new check fails', async () => {
  let calls = 0;
  const result = await session('/check Old answer.\n/check New answer.\n/details\n/exit\n',
    async (text, { model }) => {
      if (++calls === 2) throw new Error('Service unavailable');
      return report(model, text);
    });
  const afterFailure = result.output.split('Check failed:')[1];
  assert.match(afterFailure, /No result yet/);
  assert.doesNotMatch(afterFailure, /Old answer|FULL REPORT/);
  assert.equal(calls, 2);
});

test('details update to the latest result and retain its original model', async () => {
  const result = await session('/check Old answer.\n/check New answer.\n/model 3.5-flash\n/details\n/exit\n');
  const details = result.output.split('FULL REPORT')[1];
  assert.match(details, /New answer/);
  assert.match(details, /Model: gemini-3.8-flash/);
  assert.doesNotMatch(details, /Old answer/);
});

function evidenceReport(stage = 2) {
  return { stage, model: 'gemini-3.8-flash', checkedAt: '2026-10-26T12:00:00Z',
    warnings: [], searchesCompleted: 1, searchAttempts: 1, geminiAttempts: [1, 2],
    claims: [{ ...report('gemini-3.8-flash').claims[0], status: 'verified',
      verificationReason: 'The retrieved source supports this statement.',
      sources: [{ title: 'Example source', url: 'https://example.org/evidence',
        quote: 'Paris is the capital of France.', kind: 'page-text' }] }],
    runChecks: stage === 3 ? [{ kind: 'code', language: 'javascript', code: 'console.log(4)',
      status: 'matched', reason: 'Output matched.', expectedOutput: '4', stdout: '4\n', exitCode: 0 }] : undefined };
}

test('terminal summary hides long evidence until details, without rerunning code or web checks', async () => {
  let calls = 0;
  await arrowSession(async ({ send, output }) => {
    await send('/check A claim.\r');
    await send('\r');
    assert.match(output.text(), /SUMMARY/);
    assert.match(output.text(), /1 supported/);
    assert.match(output.text(), /1 matched/);
    assert.doesNotMatch(output.text(), /https:\/\/example.org|Actual stdout/);
    await send('/details\r');
    assert.match(output.text(), /https:\/\/example.org\/evidence/);
    assert.match(output.text(), /Quote: "Paris is the capital of France."/);
    assert.match(output.text(), /Actual stdout:\n4/);
    await send('/details\r');
    await send('/exit\r');
  }, async () => { calls++; return evidenceReport(3); });
  assert.equal(calls, 1);
});

test('piped, once and JSON reports retain full evidence without a details command', async () => {
  for (const args of [[], ['--once'], ['--json']]) {
    const output = capture();
    assert.equal(await runCli({ args, input: Readable.from(['An answer.']), output: output.stream,
      errorOutput: capture().stream, check: async () => evidenceReport() }), 0);
    assert.match(output.text(), /https:\/\/example.org\/evidence/);
    assert.doesNotMatch(output.text(), /\/details|SUMMARY/);
    if (args.includes('--json')) assert.equal(JSON.parse(output.text()).claims[0].status, 'verified');
    else assert.match(output.text(), /Quote: "Paris is the capital of France."/);
  }
});

test('web launch uses its own entry point without checking pasted input', async () => {
  const output = capture();
  let launches = 0;
  const code = await runCli({ args: ['--web'], output: output.stream, errorOutput: capture().stream,
    projectDir: 'test-project', input: Readable.from(['not submitted']),
    startWeb: async options => { launches++; assert.equal(options.projectDir, 'test-project'); },
    check: async () => assert.fail('Unexpected request') });
  assert.equal(code, 0);
  assert.equal(launches, 1);
});
test('web flag rejects single-check options and help never launches a server', async () => {
  for (const args of [['--web', '--once'], ['--web', '--json'], ['--web', '--model', 'gemini-3.8-flash']]) {
    assert.equal(await runCli({ args, output: capture().stream, errorOutput: capture().stream,
      startWeb: async () => assert.fail('Unexpected server') }), 1);
  }
  const output = capture();
  assert.equal(await runCli({ args: ['--web', '--help'], output: output.stream,
    startWeb: async () => assert.fail('Help must not launch') }), 0);
  assert.match(output.text(), /--web/);
});

test('consistency commands toggle extra checks without changing the chosen base mode',async()=>{
 const calls=[];
 const result=await session('/consistency\n/consistency invalid\n/consistency on\n/check First claim.\n/consistency off\n/check Second claim.\n/exit\n',
  async(text,{model,stage,consistency})=>{calls.push({stage,consistency});return report(model,text);});
 assert.deepEqual(calls,[{stage:2,consistency:true},{stage:2,consistency:false}]);
 assert.match(result.output,/up to 2 extra AI requests/);
 assert.deepEqual(completeCommand('/consistency o')[0],['/consistency on','/consistency off']);
});
test('CLI consistency flags reach the shared engine; last flag wins and web rejects flags',async()=>{
 for(const [args,expected] of [[['--consistency'],true],[['--consistency','--no-consistency'],false],[[],false]]){
  const output=capture(),errors=capture();let seen;
  const code=await runCli({args:[...args,'--stage','confidence'],input:Readable.from(['A claim.']),output:output.stream,errorOutput:errors.stream,
   check:async(text,options)=>{seen=options.consistency;return report(options.model,text);}});
  assert.equal(code,0);assert.equal(seen,expected);
 }
 const output=capture(),errors=capture();
 assert.equal(await runCli({args:['--web','--consistency'],input:Readable.from([]),output:output.stream,errorOutput:errors.stream}),1);
});
