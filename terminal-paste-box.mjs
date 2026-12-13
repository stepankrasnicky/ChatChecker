import { Writable } from 'node:stream';

const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// Terminals count screen cells, not JavaScript string length (emoji often use two).
function cellWidth(text) {
  if (/^[\p{Mark}\u200d\ufe0f]+$/u.test(text)) return 0;
  const code = text.codePointAt(0);
  return /[\p{Extended_Pictographic}\p{Regional_Indicator}\ufe0f]/u.test(text) || code >= 0x1100 && (
    code <= 0x115f || code >= 0x2e80 && code <= 0xa4cf ||
    code >= 0xac00 && code <= 0xd7a3 || code >= 0xf900 && code <= 0xfaff ||
    code >= 0xfe10 && code <= 0xfe6f || code >= 0xff01 && code <= 0xff60 ||
    code >= 0x20000 && code <= 0x3fffd) ? 2 : 1;
}

export function layoutPasteBox(text, cursor, columns = 80, rows = 24) {
  const width = Math.max(1, columns - 1);
  const bordered = width >= 3;
  const inner = Math.max(1, width - (bordered ? 2 : 0));
  const height = Math.min(6, Math.max(1, rows - 4));
  const lines = [{ text: '', width: 0 }];
  let position = { row: 0, column: 0 };
  let wrapped = false;
  const locate = () => ({ row: lines.length - 1, column: lines.at(-1).width });
  for (const { segment, index } of segments.segment(text)) {
    let shown = segment === '\t' ? '  ' : segment;
    // Only the display is sanitized; pasted text keeps its original content.
    if (/[\x00-\x08\x0b-\x1f\x7f]/.test(shown)) shown = '?';
    let size = segment === '\n' ? 0 : shown === '  ' ? 2 : cellWidth(shown);
    if (size > inner) { shown = '?'; size = 1; }
    if (segment !== '\n' && lines.at(-1).width + size > inner) lines.push({ text: '', width: 0 });
    if (index <= cursor) position = locate();
    if (segment === '\n') {
      if (!wrapped) lines.push({ text: '', width: 0 });
    }
    else {
      lines.at(-1).text += shown;
      lines.at(-1).width += size;
    }
    // Reserve a visible cursor cell after a full row.
    wrapped = lines.at(-1).width === inner;
    if (wrapped) lines.push({ text: '', width: 0 });
    if (index + segment.length <= cursor) position = locate();
  }
  const first = Math.max(0, position.row - height + 1);
  const visible = lines.slice(first, first + height);
  while (visible.length < height) visible.push({ text: '', width: 0 });
  const content = visible.map(line => line.text + ' '.repeat(inner - line.width));
  const count = lines.length > height ? ' ' + (first + 1) + '-' + Math.min(first + height, lines.length) + '/' + lines.length + ' ' : '';
  const footer = count.length <= inner ? count + '─'.repeat(inner - count.length) : '─'.repeat(inner);
  return {
    lines: bordered ? ['╭' + '─'.repeat(inner) + '╮', ...content.map(line => '│' + line + '│'), '╰' + footer + '╯'] : content,
    cursorRow: position.row - first + (bordered ? 1 : 0),
    cursorColumn: position.column + (bordered ? 1 : 0),
    bordered
  };
}

export function createPasteBox(output, style) {
  let active = false, reader, keyboard, frame;
  let scheduled = false;
  // Readline still handles editing, but only this renderer paints the active box.
  const display = new Writable({
    write(chunk, encoding, done) {
      if (!active) output.write(chunk, encoding);
      done();
    }
  });
  Object.defineProperties(display, {
    isTTY: { get: () => output.isTTY },
    columns: { get: () => output.columns },
    rows: { get: () => output.rows }
  });

  function draw(text = reader.line, cursor = reader.cursor) {
    if (!active) return;
    if (frame) output.write('\r' + (frame.cursorRow ? '\x1b[' + frame.cursorRow + 'A' : '') + '\x1b[J');
    frame = layoutPasteBox(text, cursor, output.columns || 80, output.rows || 24);
    const painted = frame.lines.map((line, index) => {
      if (!frame.bordered) return line;
      if (index === 0 || index === frame.lines.length - 1) return style.accent(line);
      return style.accent('│') + line.slice(1, -1) + style.accent('│');
    });
    output.write(painted.join('\r\n'));
    const up = frame.lines.length - 1 - frame.cursorRow;
    output.write('\r' + (up ? '\x1b[' + up + 'A' : '') +
      (frame.cursorColumn ? '\x1b[' + frame.cursorColumn + 'C' : ''));
  }
  function refresh() {
    if (!active || scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; draw(); });
  }
  function finish(text = reader.line) {
    if (!active) return;
    draw(text, text.length);
    const down = frame.lines.length - 1 - frame.cursorRow;
    output.write('\r' + (down ? '\x1b[' + down + 'B' : '') + '\r\n');
    active = false;
    frame = null;
  }
  function resize() {
    if (!active) { display.emit('resize'); return; }
    // After terminal reflow, the old frame's row positions are no longer reliable.
    output.write('\r\n\x1b[J');
    frame = null;
    draw();
  }
  output.on('resize', resize);
  return {
    output: display,
    get active() { return active; },
    attach(lineReader, keys) {
      reader = lineReader;
      keyboard = keys;
      keyboard.on('keypress', refresh);
      reader.on('line', finish);
      reader.on('close', finish);
    },
    open() { active = true; frame = null; draw(); },
    refresh,
    dispose() {
      finish();
      output.off('resize', resize);
      keyboard?.off('keypress', refresh);
      reader?.off('line', finish);
      reader?.off('close', finish);
      display.destroy();
    }
  };
}
