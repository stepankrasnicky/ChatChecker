// Five-row letters keep the large title legible without changing its accent color.
const letters = {
  C: [' ████', '██   ', '██   ', '██   ', ' ████'],
  H: ['██ ██', '██ ██', '█████', '██ ██', '██ ██'],
  A: [' ███ ', '██ ██', '█████', '██ ██', '██ ██'],
  T: ['█████', ' ██  ', ' ██  ', ' ██  ', ' ██  '],
  E: ['█████', '██   ', '████ ', '██   ', '█████'],
  K: ['██ ██', '████ ', '███  ', '████ ', '██ ██'],
  R: ['████ ', '██ ██', '████ ', '██ █ ', '██ ██']
};
const wordRows = word => Array.from({ length: 5 }, (_, row) =>
  [...word].map(letter => letters[letter][row]).join(' '));
const chat = wordRows('CHAT');
const checker = wordRows('CHECKER');
const wideTitle = chat.map((row, index) => '  ' + row + '   ' + checker[index]);
const stackedTitle = [...chat, '', ...checker].map(row => '  ' + row);

export function createPresentation(output, env = process.env) {
  // NO_COLOR also applies when its value is an empty string.
  const color = Boolean(output.isTTY && env.TERM !== 'dumb' && env.NO_COLOR === undefined);
  const accent = text => color ? `\x1b[36m${text}\x1b[0m` : text;
  const muted = text => color ? `\x1b[2m${text}\x1b[0m` : text;
  const width = () => Math.max(1, (output.columns || 80) - 1);
  return {
    color, accent, muted,
    banner() {
      let title = ['  CHAT CHECKER'];
      if (output.isTTY && width() >= wideTitle[0].length) title = wideTitle;
      else if (output.isTTY && width() >= stackedTitle[6].length) title = stackedTitle;
      return '\n' + title.map(row => accent(row.slice(0, width()))).join('\n') + '\n\n'
        + muted('  Find the facts. Keep your judgment.'.slice(0, width())) + '\n';
    },
    progress(initial) {
      let message = initial;
      let frame = 0;
      let stopped = false;
      const start = Date.now();
      const animated = Boolean(output.isTTY && env.TERM !== 'dumb');
      const draw = () => {
        const seconds = Math.floor((Date.now() - start) / 1000);
        const line = `  ${['·', '•', '●', '•'][frame++ % 4]} ${message}  ${seconds}s`;
        output.write('\r\x1b[2K' + accent(line.slice(0, width())));
      };
      if (animated) draw();
      else output.write(message + '\n');
      const timer = animated ? setInterval(draw, 120) : null;
      timer?.unref();
      return {
        update(text) {
          if (stopped) return;
          message = text;
          if (animated) draw();
          else output.write(text + '\n');
        },
        stop() {
          if (stopped) return;
          stopped = true;
          if (timer) clearInterval(timer);
          if (animated) output.write('\r\x1b[2K');
        }
      };
    }
  };
}
