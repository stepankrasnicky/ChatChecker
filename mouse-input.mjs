import { Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

// Terminals send clicks as escape sequences. Strip those before readline sees them.
export function createMouseInput(input, output, onSelect, onNavigate) {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let timer;
  let targets = [];
  let anchor = null;
  let enabled = false;
  let disposed = false;

  function disableMouse() {
    anchor = null;
    if (enabled) output.write('\x1b[?1000l\x1b[?1006l');
    enabled = false;
  }
  function disarm() {
    targets = [];
    disableMouse();
  }
  function consume(sequence) {
    if (targets.length && onNavigate && /^\x1b(?:\[|O)[AB]$/.test(sequence)) {
      onNavigate(sequence.endsWith('A') ? -1 : 1);
      return;
    }
    const position = /^\x1b\[(\d+);(\d+)R$/.exec(sequence);
    if (position) {
      if (targets.length) {
        anchor = Number(position[1]);
        enabled = true;
        output.write('\x1b[?1000h\x1b[?1006h');
      }
      return;
    }
    const click = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/.exec(sequence);
    if (click) {
      const [, button, x, y, action] = click;
      if (enabled && button === '0' && action === 'M') {
        const target = targets.find(item =>
          anchor + item.offset === Number(y) && Number(x) >= 1 && Number(x) <= item.width);
        if (target) {
          disarm(); // A second press cannot submit another menu choice.
          onSelect(target.value);
        }
      }
      return;
    }
    stream.push(sequence);
  }
  function drain() {
    clearTimeout(timer);
    while (pending) {
      const escape = pending.indexOf('\x1b');
      if (escape < 0) { stream.push(pending); pending = ''; break; }
      if (escape > 0) {
        stream.push(pending.slice(0, escape));
        pending = pending.slice(escape);
      }
      const sequence = /^(?:\x1b\[[0-?]*[ -/]*[@-~]|\x1bO[AB])/.exec(pending);
      if (sequence) {
        pending = pending.slice(sequence[0].length);
        consume(sequence[0]);
      } else if (pending === '\x1b' || pending === '\x1bO' || (/^\x1b\[[0-?]*[ -/]*$/.test(pending) && pending.length < 128)) {
        // Chunks may split a sequence. A lone Escape key must still reach readline.
        timer = setTimeout(() => { stream.push(pending); pending = ''; }, 100);
        timer.unref();
        break;
      } else {
        stream.push(pending[0]);
        pending = pending.slice(1);
      }
    }
  }
  const stream = new Transform({
    transform(chunk, encoding, done) {
      pending += decoder.write(chunk);
      drain();
      done();
    },
    flush(done) {
      clearTimeout(timer);
      pending += decoder.end();
      if (pending) this.push(pending);
      pending = '';
      done();
    }
  });
  stream.isTTY = input.isTTY;
  stream.setRawMode = value => input.setRawMode?.(value);
  const onError = error => stream.destroy(error);
  input.on('error', onError);
  output.on('resize', disableMouse); // Old coordinates must never select a different option after resizing.
  input.pipe(stream);
  return {
    input: stream,
    arm(items) {
      disarm();
      targets = items;
      // Ask for the actual cursor row, including any scrolling caused by earlier output.
      output.write('\x1b[6n');
    },
    disarm,
    dispose() {
      if (disposed) return;
      disposed = true;
      disarm();
      clearTimeout(timer);
      output.off('resize', disableMouse);
      input.off('error', onError);
      input.unpipe(stream);
      input.pause();
      stream.destroy();
    }
  };
}
