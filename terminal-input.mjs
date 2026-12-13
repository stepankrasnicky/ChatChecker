import { Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { config } from './config.mjs';

// Bracketed paste lets a terminal distinguish pasted newlines from the Enter key.
export function createTerminalInput(input, output, onPaste) {
  const start = '\x1b[200~';
  const end = '\x1b[201~';
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let pasted = '';
  let inPaste = false;
  let previousCR = false;
  let timer;
  let disposed = false;
  const append = text => {
    if (!text) return;
    let clean = normalize(text);
    if (previousCR && text.startsWith('\n')) clean = clean.slice(1);
    previousCR = text.endsWith('\r');
    pasted = (pasted + clean).slice(0, config.maxInputCharacters + 1);
  };
  const normalize = text => text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  function suffixLength(text, marker) {
    for (let length = Math.min(text.length, marker.length - 1); length > 0; length--) {
      if (text.endsWith(marker.slice(0, length))) return length;
    }
    return 0;
  }
  function forward(text) {
    if (!text) return;
    const normalized = normalize(text);
    // Older terminals may send an entire multiline paste in one chunk without markers.
    if (!text.includes('\x1b') && normalized.slice(0, -1).includes('\n')) onPaste(normalized);
    else stream.push(text);
  }
  function drain() {
    clearTimeout(timer);
    while (pending) {
      const marker = inPaste ? end : start;
      const position = pending.indexOf(marker);
      if (position >= 0) {
        const before = pending.slice(0, position);
        pending = pending.slice(position + marker.length);
        if (inPaste) {
          append(before);
          onPaste(pasted);
          pasted = '';
          previousCR = false;
          inPaste = false;
        } else {
          forward(before);
          inPaste = true;
        }
        continue;
      }
      const retained = suffixLength(pending, marker);
      const ready = pending.slice(0, pending.length - retained);
      pending = pending.slice(pending.length - retained);
      if (inPaste) append(ready);
      else forward(ready);
      if (pending === '\x1b' && !inPaste) {
        // Only a lone Escape times out; longer paste-marker prefixes wait for the next chunk.
        timer = setTimeout(() => { forward(pending); pending = ''; }, 40);
        timer.unref();
      }
      break;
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
      // An interrupted paste is discarded, never submitted on EOF.
      if (!inPaste) forward(pending + decoder.end());
      pending = '';
      pasted = '';
      done();
    }
  });
  stream.isTTY = input.isTTY;
  stream.setRawMode = value => input.setRawMode?.(value);
  const onError = error => stream.destroy(error);
  input.on('error', onError);
  input.pipe(stream);
  output.write('\x1b[?2004h');
  return {
    input: stream,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      output.write('\x1b[?2004l');
      input.off('error', onError);
      input.unpipe(stream);
      input.pause();
      stream.destroy();
    }
  };
}

export function insertPaste(reader, text) {
  const before = reader.line.slice(0, reader.cursor);
  const after = reader.line.slice(reader.cursor);
  reader.line = before + text + after;
  reader.cursor = Math.min(before.length + text.length, reader.line.length);
  if (process.env.TERM === 'dumb') {
    reader.output.write('\r\x1b[2K' + reader.getPrompt() + reader.line);
  } else reader.prompt(true);
}
