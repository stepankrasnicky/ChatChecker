import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { createMouseInput } from '../mouse-input.mjs';

function fixture(t) {
  const input = new PassThrough();
  input.isTTY = true;
  const modes = [];
  input.setRawMode = enabled => modes.push(enabled);
  let printed = '', received = '';
  const output = new Writable({ write(chunk, encoding, done) { printed += chunk; done(); } });
  output.isTTY = true;
  const mouse = createMouseInput(input, output, value => { received += 'SELECT:' + value + ';'; });
  mouse.input.on('data', chunk => { received += chunk; });
  t.after(() => { mouse.dispose(); input.destroy(); });
  return { input, output, mouse, modes, printed: () => printed, received: () => received };
}
test('left-click picks the correct row without leaking terminal codes into text', t => {
  const f = fixture(t);
  f.mouse.arm([{ offset: -2, width: 24, value: '2' }]);
  f.input.write('\x1b[20;12R');
  f.input.write('\x1b[<0;8;18M');
  f.input.write('\x1b[<0;8;18m');
  assert.equal(f.received(), 'SELECT:2;');
  assert.match(f.printed(), /\[\?1006h/);
  assert.match(f.printed(), /\[\?1006l/);
});
test('split mouse and cursor reports are decoded and normal Unicode input is preserved', t => {
  const f = fixture(t);
  f.mouse.arm([{ offset: -1, width: 20, value: '3' }]);
  for (const part of ['\x1b[2', '0;1R', '\x1b[<0;3;', '19M']) f.input.write(part);
  f.input.write(Buffer.from('Příliš\n'));
  assert.equal(f.received(), 'SELECT:3;Příliš\n');
});
test('right clicks, releases, outside rows, motion and duplicate presses cannot select', t => {
  const f = fixture(t);
  f.mouse.arm([{ offset: -1, width: 10, value: '1' }]);
  f.input.write('\x1b[10;1R');
  for (const code of ['\x1b[<2;3;9M', '\x1b[<0;3;9m', '\x1b[<0;30;9M', '\x1b[<0;3;8M', '\x1b[<32;3;9M'])
    f.input.write(code);
  assert.equal(f.received(), '');
  f.input.write('\x1b[<0;3;9M\x1b[<0;3;9M');
  assert.equal(f.received(), 'SELECT:1;');
});
test('mouse is inactive before cursor reply, outside menus and after a resize', t => {
  const f = fixture(t);
  f.mouse.arm([{ offset: -1, width: 10, value: '1' }]);
  f.input.write('\x1b[<0;3;9M');
  f.input.write('\x1b[10;1R');
  f.output.emit('resize');
  f.input.write('\x1b[<0;3;9M');
  f.mouse.disarm();
  f.input.write('\x1b[10;1R\x1b[<0;3;9M');
  assert.equal(f.received(), '');
});
test('arrow keys and raw mode still reach readline; cleanup restores mouse mode', t => {
  const f = fixture(t);
  f.mouse.input.setRawMode(true);
  f.input.write('\x1b[Aabc\n');
  assert.equal(f.received(), '\x1b[Aabc\n');
  assert.deepEqual(f.modes, [true]);
  f.mouse.arm([{ offset: -1, width: 10, value: '1' }]);
  f.input.write('\x1b[10;1R');
  f.mouse.dispose();
  assert.match(f.printed(), /\[\?1000l/);
});
