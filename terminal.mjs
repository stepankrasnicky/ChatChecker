import { createInterface } from 'node:readline';
import { config } from './config.mjs';
import { availableStages, stageName, parseStage } from './stages.mjs';
import { buildRequest, formatReport } from './checker.mjs';
import { formatSummary } from './report-summary.mjs';
import { createPresentation } from './terminal-style.mjs';
import { createTerminalInput, insertPaste } from './terminal-input.mjs';
import { createPasteBox } from './terminal-paste-box.mjs';

const models = [config.primaryModel, ...config.fallbackModels];
const commands = ['/check', '/model', '/stage', '/consistency', '/retry', '/details', '/status', '/help', '/guide', '/clear', '/exit'];
const shortModel = model => model.replace(/^gemini-/, '');
const modelName = model => 'Gemini ' + shortModel(model).replaceAll('-', ' ')
  .replace(/\b(flash|lite|preview)\b/g, word => word[0].toUpperCase() + word.slice(1));

export function completeCommand(line) {
  let choices = commands;
  if (line.startsWith('/model ')) {
    const full = line.slice(7).startsWith('gemini-');
    choices = models.map(model => '/model ' + (full ? model : shortModel(model)));
  } else if (line.startsWith('/stage ')) choices = availableStages.flatMap(stage => ['/stage ' + stage.alias, '/stage ' + stage.id]);
  if (line.startsWith('/consistency ')) choices = ['/consistency on', '/consistency off'];
  return [choices.filter(choice => choice.startsWith(line)), line];
}

export async function runInteractive({ input, output, projectDir, initialModel, initialStage = config.defaultStage, initialConsistency = false, check, onInterrupt }) {
  let model = initialModel;
  let stage = initialStage;
  let consistency = initialConsistency;
  let lastAnswer = null;
  let lastReport = null;
  let pasting = false;
  let picker = null;
  const terminal = Boolean(input.isTTY && output.isTTY);
  const style = createPresentation(output);
  const say = text => output.write(text + '\n');
  const pasteBox = terminal && process.env.TERM !== 'dumb' ? createPasteBox(output, style) : null;
  // A single raw reader preserves long Windows pastes. History stays off for private text.
  const pasteInput = terminal ? createTerminalInput(input, output, text => {
    insertPaste(reader, text);
    pasteBox?.refresh();
  }) : null;
  const keyboard = pasteInput?.input ?? input;
  const reader = createInterface({ input: keyboard, output: pasteBox?.output ?? output, terminal, crlfDelay: Infinity, historySize: 0,
    completer: line => pasting || picker ? [[], line] : completeCommand(line) });
  pasteBox?.attach(reader, keyboard);
  const closeOnEnd = () => reader.close();
  keyboard.prependListener('end', closeOnEnd);
  let inputClosed = false;
  reader.once('close', () => { inputClosed = true; });
  // Restore ordinary Ctrl+C exit behavior while readline owns raw input.
  if (onInterrupt) reader.on('SIGINT', () => {
    reader.close();
    say('\nCheck interrupted.');
    pasteInput?.dispose();
    onInterrupt();
  });
  const lines = reader[Symbol.asyncIterator]();

  async function ask(prompt = '') {
    if (pasteBox?.active) {
      reader.setPrompt('');
    } else if (terminal && !inputClosed) {
      reader.setPrompt(prompt);
      reader.prompt();
    } else if (prompt) output.write(prompt);
    const next = await lines.next();
    return next.done ? null : next.value;
  }


  function drawPicker(redraw = false) {
    const current = picker;
    const width = Math.max(1, (output.columns || 80) - 1);
    if (redraw) output.write('\r\x1b[' + current.rows + 'A\x1b[J');
    const count = Math.min(current.options.length, Math.max(1, (output.rows || 24) - 6));
    const first = Math.max(0, Math.min(current.index - Math.floor(count / 2), current.options.length - count));
    for (let index = first; index < first + count; index++) {
      const focused = index === current.index;
      const label = ((focused ? '  › ' : '    ') + current.options[index].label).slice(0, width);
      say(focused ? style.accent(label) : label);
    }
    current.rows = count;
  }

  function onPickerKey(text, key) {
    const current = picker;
    if (!current || current.submitted) return;
    if (key?.name === 'up' || key?.name === 'down') {
      current.index = (current.index + (key.name === 'up' ? -1 : 1) + current.options.length) % current.options.length;
      reader.line = '';
      reader.cursor = 0;
      drawPicker(true);
      reader.prompt();
    } else if (key?.name === 'escape') {
      current.cancelled = true;
      reader.line = '';
      reader.cursor = 0;
      reader.write(null, { name: 'return' });
    }
  }
  function onPickerResize() {
    if (!picker || picker.submitted) return;
    // Redraw below the old list because resizing can change its physical row count.
    say('');
    drawPicker();
    reader.prompt();
  }
  if (terminal) {
    keyboard.on('keypress', onPickerKey);
    output.on('resize', onPickerResize);
  }

  async function chooseOption(title, options, selected) {
    if (inputClosed) return null;
    say('\n' + style.accent('  ' + title));
    say('  ↑/↓ choose · Enter confirm · Esc cancel');
    picker = { options, index: Math.max(0, options.findIndex(option => option.value === selected)),
      rows: 0, cancelled: false, submitted: false };
    const captureChoice = () => { picker.submitted = true; };
    reader.once('line', captureChoice);
    try {
      drawPicker();
      const choice = await ask('  Select › ');
      if (choice === null || picker.cancelled || choice.trim() === '/cancel') return null;
      if (choice.trim() === '') return options[picker.index].value;
      say('Selection cancelled. Use ↑/↓ and Enter to choose.');
      return null;
    } finally {
      reader.off('line', captureChoice);
      picker = null;
    }
  }

  async function chooseModel() {
    if (!terminal || inputClosed) {
      say('\n' + style.accent('  MODELS'));
      for (const name of models) say('  ' + style.accent('/model ' + shortModel(name))
        + (name === model ? '  ← selected' : ''));
      say(style.muted('  Selection uses no requests and lasts until you exit.\n'));
      return;
    }
    const selected = await chooseOption('MODELS', models.map(name => ({ value: name,
      label: shortModel(name) + (name === model ? ' (current)' : '') })), model);
    if (selected === null) say('Model selection cancelled.');
    else { model = selected; status(); }
  }

  async function chooseStage() {
    return chooseOption('CHOOSE A CHECK', availableStages.map(mode => ({ value: mode.id,
      label: mode.name + ' — ' + mode.description })), stage);
  }

  function status() {
    say('  Model: ' + style.accent(modelName(model)));
  }
  function welcome() {
    say(style.banner());
    status();
    if (consistency) say('  Consistency on: up to 2 extra AI requests for the first 5 claims.');
    say(style.muted('  /check to begin  ·  /guide for a quick walkthrough'));
    say('');
  }
  function help() {
    say('\n' + style.accent('  COMMANDS'));
    const entries = [
      ['/check', 'Check an AI answer'],
      ['/details', 'Read the full report and sources'],
      ['/model', 'Choose an AI model'],
      ['/guide', 'Learn how to use Chat Checker'],
      ['/retry', 'Check the last answer again'],
      ['/clear', 'Clear the screen'],
      ['/exit', 'Close Chat Checker'],
      ['/stage', 'Choose which check is highlighted first'],
      ['/status', 'View settings and limits'],
      ['/consistency on|off', 'Toggle two extra AI reviews (off by default)'],
      ['/help', 'Show these commands']
    ];
    for (const [command, description] of entries) say('  ' + style.accent(command.padEnd(12)) + description);
    say(style.muted('\n  Tab completes commands. Use ↑/↓ and Enter in pickers.\n'));
  }

  function guide() {
    say('\n' + style.accent('  QUICK GUIDE'));
    say('  Chat Checker checks statements in AI answers. It does not answer questions.');
    say('');
    say('  1. Type /check and press Enter to open the paste box.');
    say('  2. Paste an AI answer, then press Enter.');
    say('  3. Choose a check with ↑/↓ and press Enter to start. Esc cancels.');
    say('');
    say('  Confidence   AI opinion only. It does not look up sources.');
    say('  Web Check    Compares statements with web sources.');
    say('  Code & Math  Adds code runs and calculations to Web Check.');
    say('');
    say('  Try this answer: Paris is the capital of France.');
    say('  Results start with a short summary. /details opens the full report.');
    say('  Read the reasons and source links. A positive label is not a guarantee.');
    say('  A matching code result checks that example, not every possible input.');
    say('');
    say('  /model changes the AI model. /retry reuses your last answer.');
    say('  /consistency on compares up to five claims in two extra AI requests. /consistency off disables it.');
    say('  Agreement is not proof. Different AI judgments can lower confidence; evidence and run results stay visible.');
    say('  Code runs need Docker Desktop. Code examples and setup are in README.md.');
    say('  Text is sent to Gemini; web searches use Tavily. Leave out private information.');
    say('  Answers are not saved to files. /status shows limits; /help lists commands.\n');
  }

  async function pasteAnswer() {
    say('\n' + style.accent('  PASTE AN AI ANSWER'));
    say('  Text is sent to Gemini; web searches use Tavily. Leave out private information.');
    say(style.muted('  Enter to choose a check  ·  /cancel to discard\n'));
    pasting = true;
    try {
      if (!inputClosed) pasteBox?.open();
      const answer = await ask('  Answer › ');
      if (answer === null) {
        say('Input ended. Incomplete answer was not sent.');
        return { ended: true };
      }
      if (answer.trim() === '/cancel') {
        say('Cancelled. No request sent.');
        return {};
      }
      return { answer };
    } finally {
      pasting = false;
    }
  }

  async function checkAnswer(answer) {
    try { buildRequest(answer); }
    catch (error) { say(error.message + ' No request sent.'); return; }
    lastAnswer = answer;
    if (consistency) say('  Consistency on: up to 2 extra AI requests for the first 5 claims.');
    if (terminal) {
      const selected = await chooseStage();
      if (selected === null) {
        say('Check cancelled. Your text is kept for /retry. No request sent.');
        return;
      }
      stage = selected;
    }
    say('\n' + style.accent('  CHECKING') + '  ' + stageName(stage));
    const progress = style.progress('Checking…');
    // Clear stale evidence before a new request; a failure must not show an older answer.
    lastReport = null;
    let report;
    try {
      report = await check(answer, { projectDir, model, stage, consistency, onProgress: message => progress.update(message) });
    } catch (error) {
      progress.stop();
      say('\nCheck failed: ' + error.message);
      say('Your text is kept. Use /retry to try again, or /model to change models.\n');
      return;
    } finally {
      progress.stop();
    }
    lastReport = report;
    say('\n' + style.accent('  SUMMARY'));
    say(formatSummary(report));
    if (!report.claims.length && !report.runChecks?.length) say('\nTip: paste an AI answer containing statements to check. A question alone may contain no claims.');
    say(style.muted('\n  /details Full report  ·  /check New answer  ·  /retry Check again\n'));
  }

  try {
    welcome();
    while (true) {
      const line = await ask(style.accent('cc › '));
      if (line === null) break;
      const trimmed = line.trim();
      if (!trimmed) continue;
      const [command, ...args] = trimmed.split(/\s+/);
      const argument = args.join(' ');
      if (['/exit', '/quit', '/help', '/guide', '/details', '/status', '/retry', '/clear', '/models'].includes(command) && args.length) {
        say(command + ' takes no arguments. Use /help for commands.');
        continue;
      }
      if (command === '/exit' || command === '/quit') break;
      switch (command) {
        case '/check': {
          const result = argument ? { answer: trimmed.slice('/check'.length).trimStart() } : await pasteAnswer();
          if (result.ended) return 0;
          if (result.answer !== undefined) await checkAnswer(result.answer);
          break;
        }
        case '/model':
        case '/models':
          if (!argument) {
            await chooseModel();
          } else {
            const selected = argument.startsWith('gemini-') ? argument : 'gemini-' + argument;
            if (!models.includes(selected)) say('Unknown model. Use /model to see configured names.');
            else { model = selected; status(); }
          }
          break;
        case '/stage': {
          if (!argument) {
            if (terminal) {
              const selected = await chooseStage();
              if (selected !== null) { stage = selected; say('Preferred check: ' + stageName(stage)); }
            } else {
              for (const mode of availableStages) say('  /stage ' + mode.alias + ' — ' + mode.name);
            }
          } else {
            const selected = parseStage(argument);
            if (!selected) say('Choose Confidence, Web Check, or Code & Math: /stage confidence, /stage web, /stage code.');
            else { stage = selected; say('Preferred check: ' + stageName(stage)); }
          }
          break;
        }
        case '/consistency':
          if (argument && !['on','off'].includes(argument)) { say('Use /consistency on or /consistency off.'); break; }
          if (argument) consistency = argument === 'on';
          say('Consistency: ' + (consistency ? 'on — up to 2 extra AI requests per check.' : 'off — no extra AI requests.'));
          break;
        case '/retry':
          if (lastAnswer === null) say('No previous answer yet. Use /check to paste an AI answer.');
          else await checkAnswer(lastAnswer);
          break;
        case '/details':
          if (!lastReport) say('No result yet. Use /check to check an answer.');
          else {
            say('\n' + style.accent('  FULL REPORT'));
            say(formatReport(lastReport, { color: style.color }));
          }
          break;
        case '/status':
          status();
          say('  Preferred check: ' + stageName(stage));
          say('  Consistency: ' + (consistency ? 'on — up to 2 extra AI requests.' : 'off'));
          say(`  Input limit: ${config.maxInputCharacters} characters; up to ${config.maxClaims} claims.`);
          say(`  Confidence: one AI request. Other checks: up to two AI requests and ${config.maxWebClaims} web searches.`);
          say('  Failed requests count toward limits. No automatic retries.');
          say(`  Local caps: ${config.dailyAttemptLimitPerModel} attempts/model/day; ${config.dailySearchAttemptLimit} searches/day (Pacific time).`);
          say(lastAnswer === null ? '  No answer in this session.' : '  Previous answer available with /retry.');
          break;
        case '/help': help(); break;
        case '/guide': guide(); break;
        case '/clear':
          if (terminal) output.write('\x1b[2J\x1b[H');
          welcome();
          break;
        default: say('Unknown command. Use /check to begin, /guide to learn, or /help for commands.');
      }
    }
    say(style.muted('Session closed. See you next time.'));
    return 0;
  } finally {
    keyboard.off('end', closeOnEnd);
    keyboard.off('keypress', onPickerKey);
    output.off('resize', onPickerResize);
    reader.close();
    pasteBox?.dispose();
    pasteInput?.dispose();
  }
}
