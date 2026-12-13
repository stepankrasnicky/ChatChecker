import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { layoutPasteBox } from '../terminal-paste-box.mjs';
import { runInteractive } from '../terminal.mjs';

test('paste frame encloses an empty editor and keeps a cursor cell at wrapped ends', () => {
  const empty = layoutPasteBox('', 0, 20, 12);
  assert.equal(empty.lines[0], '╭' + '─'.repeat(17) + '╮');
  assert.equal(empty.lines.at(-1), '╰' + '─'.repeat(17) + '╯');
  assert.deepEqual([empty.cursorRow, empty.cursorColumn], [1, 1]);
  const filled = layoutPasteBox('a'.repeat(17), 17, 20, 12);
  assert.deepEqual([filled.cursorRow, filled.cursorColumn], [2, 1]);
  const newline = layoutPasteBox('a'.repeat(17) + '\nb', 19, 20, 12);
  assert.deepEqual([newline.cursorRow, newline.cursorColumn], [2, 2]);
});

test('long answers scroll around the cursor without widening a narrow frame', () => {
  const answer = Array.from({ length: 30 }, (_, index) => 'row' + index).join('\n');
  for (const columns of [1, 2, 3, 4, 10, 30]) {
    const frame = layoutPasteBox(answer, answer.length, columns, 8);
    for (const line of frame.lines) assert.ok(line.length <= Math.max(1, columns - 1));
    assert.ok(frame.lines.length <= 6);
    assert.ok(frame.cursorRow < frame.lines.length);
    assert.ok(frame.cursorColumn < Math.max(1, columns - 1));
  }
  const start = layoutPasteBox(answer, 0, 30, 8);
  assert.match(start.lines.join('\n'), /row0/);
  assert.doesNotMatch(start.lines.join('\n'), /row29/);
  const end = layoutPasteBox(answer, answer.length, 30, 8);
  assert.match(end.lines.join('\n'), /row29/);
  assert.match(end.lines.at(-1), /27-30\/30/);
});

test('Unicode graphemes, tabs and display controls keep the cursor inside the box', () => {
  const text = 'e\u0301😀界\t';
  const frame = layoutPasteBox(text, text.length, 20, 10);
  assert.equal(frame.cursorColumn, 8);
  assert.match(frame.lines[1], /e\u0301😀界  /);
  const narrow = layoutPasteBox('😀', 2, 4, 8);
  assert.equal(narrow.lines[1], '│?│');
  assert.doesNotMatch(layoutPasteBox('\x1b', 1, 20, 10).lines.join(''), /\x1b/);
});

async function session(steps, check = async () => assert.fail('Unexpected request')) {
  const previousTerm = process.env.TERM;
  process.env.TERM = 'xterm-256color';
  const input = new Readable({ read() {} });
  input.isTTY = true;
  const modes = [];
  input.setRawMode = value => modes.push(value);
  let text = '';
  const output = new Writable({ write(chunk, encoding, done) { text += chunk; done(); } });
  output.isTTY = true;
  output.columns = 50;
  output.rows = 16;
  let interrupted = false;
  const running = runInteractive({ input, output, projectDir: 'unused',
    initialModel: 'gemini-3.8-flash', check, onInterrupt: () => { interrupted = true; } });
  const send = async keys => { input.push(keys); await new Promise(resolve => setImmediate(resolve)); };
  try {
    await steps({ send, output, text: () => text });
    input.push(null);
    await running;
    assert.deepEqual(modes, [true, false]);
    assert.equal(output.listenerCount('resize'), 0);
    return { text, interrupted };
  } finally {
    input.destroy();
    if (previousTerm === undefined) delete process.env.TERM;
    else process.env.TERM = previousTerm;
  }
}

test('box survives resizing and editing and submits the exact multiline answer once', async () => {
  const received = [];
  const result = await session(async ({ send, output, text }) => {
    await send('/check\r');
    assert.match(text(), /╭─+╮/);
    assert.match(text(), /╰─+╯/);
    await send('\x1b[200~First claim.\nSecond claim.\x1b[201~');
    assert.equal(received.length, 0);
    output.columns = 15;
    output.rows = 8;
    output.emit('resize');
    await send('\x1b[D!\x1b[C');
    await send('\r');
    assert.equal(received.length, 0);
    await send('\r'); // Confirm the checking mode.
    await send('/model\r');
    await send('\x1b[B\r');
    await send('/exit\r');
  }, async (answer, { model }) => {
    received.push(answer);
    return { model, claims: [], truncated: false, noClaimsReason: 'Mock response.' };
  });
  assert.deepEqual(received, ['First claim.\nSecond claim!.']);
  assert.match(result.text, /Gemini 3.5 Flash Lite/);
});

test('cancel and Ctrl+C close the box without sending the draft', async () => {
  const cancelled = await session(async ({ send, text }) => {
    await send('/check\r');
    await send(' /cancel \r');
    assert.match(text(), /Cancelled. No request sent/);
    await send('/check\r');
    await send('Unsent draft');
    await send('\x03');
  });
  assert.equal(cancelled.interrupted, true);
  assert.match(cancelled.text, /Check interrupted/);
  assert.match(cancelled.text, /\x1b\[\?2004l/);
});
