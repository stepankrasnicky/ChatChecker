import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { config } from './config.mjs';
import { stageName, parseStage } from './stages.mjs';
import { buildRequest, formatReport } from './checker.mjs';
import { checkAnswer } from './stage2.mjs';
import { runInteractive } from './terminal.mjs';
import { createTerminalInput, insertPaste } from './terminal-input.mjs';

const projectDirectory = fileURLToPath(new URL('.', import.meta.url));

const help = `ChatChecker — Confidence | Web Check | Code & Math
Default: Web Check. Confidence shows model judgment only. Code & Math adds execution checks.

Run: chat checker (opens the interactive slash-command prompt)
Alternative: node cli.mjs
In the interactive prompt, use /check, paste an AI answer, then press Enter, choose a mode with arrows, and press Enter to start. Use /guide for a walkthrough or /help for commands.
Your pasted text is sent to Gemini; Web Check and Code & Math send claim searches to Tavily. Do not include private information or keys.

Options:
  --help          Show this help without making a request.
  --web           Open the local browser app (choose options on the page).
  --json          Check once and output a structured JSON report.
  --once          Check once without the interactive prompt.
  --model NAME    Manually select a configured model.
  --stage NAME    confidence, web, or code. Numeric IDs 1, 2, 3 also work.
  --consistency   Compare two extra AI reviews of up to five claims.
  --no-consistency  Turn off the extra review (default).

Configured models: ${[config.primaryModel, ...config.fallbackModels].join(', ')}
Default: ${config.primaryModel}
Limits: ${config.maxInputCharacters} input characters, ${config.maxClaims} claims,
${config.dailyAttemptLimitPerModel} local attempts per model per Pacific day.
Web Check: at most 2 Gemini requests and ${config.maxWebClaims} searches per check.
Web Check and Code & Math require TAVILY_API_KEY in .env. Code & Math runs code in local Docker containers. No automatic retries or fallback requests.
Web App: chat checker --web. Optional Consistency adds up to 2 AI requests. Agreement is not proof.
`;

function parseArguments(args) {
  let model = config.primaryModel;
  let stage = config.defaultStage;
  let json = false;
  let once = false;
  let showHelp = false;
  let web = false;
  let consistency = false;
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--help') showHelp = true;
    else if (argument === '--web') web = true;
    else if (argument === '--consistency') consistency = true;
    else if (argument === '--no-consistency') consistency = false;
    else if (argument === '--json') json = true;
    else if (argument === '--once') once = true;
    else if (argument === '--stage') {
      const value = args[++index];
      stage = parseStage(value);
      if (!stage) throw new Error('Choose --stage confidence, --stage web, or --stage code.');
    } else if (argument === '--model') {
      model = args[++index];
      if (!model || ![config.primaryModel, ...config.fallbackModels].includes(model)) {
        throw new Error('Choose a model from config.mjs after --model. See node cli.mjs --help.');
      }
    } else throw new Error('Unknown option. See node cli.mjs --help.');
  }
  if (web && args.some(arg => !['--web', '--help'].includes(arg)))
    throw new Error('Use --web on its own; choose the model and check in the browser.');
  return { model, stage, json, once, showHelp, web, consistency };
}

async function readAnswer(input, output) {
  if (input.isTTY) {
    const terminal = Boolean(output.isTTY);
    const pasteInput = terminal ? createTerminalInput(input, output, text => insertPaste(reader, text)) : null;
    const reader = createInterface({ input: pasteInput?.input ?? input, output, terminal, historySize: 0, crlfDelay: Infinity });
    const keyboard = pasteInput?.input ?? input;
    const closeOnEnd = () => reader.close();
    keyboard.prependListener('end', closeOnEnd);
    // EOF is cancellation here; only a line explicitly submitted with Enter is accepted.
    let submitted = false;
    try {
      return await new Promise((resolve, reject) => {
        reader.once('line', answer => {
          submitted = true;
          if (answer === '/cancel') reject(new Error('Cancelled. No request sent.'));
          else resolve(answer);
        });
        reader.once('close', () => {
          if (!submitted) reject(new Error('Input ended. No request sent.'));
        });
        reader.on('SIGINT', () => reader.close());
      });
    } finally {
      keyboard.off('end', closeOnEnd);
      reader.close();
      pasteInput?.dispose();
    }
  }
  const lines = createInterface({ input, crlfDelay: Infinity, terminal: false });
  const answerLines = [];
  let length = 0;
  try {
    for await (const line of lines) {
      if (line === '/done') break;
      length += line.length + (answerLines.length ? 1 : 0);
      if (length > config.maxInputCharacters) {
        throw new Error(`Keep the answer within ${config.maxInputCharacters} characters.`);
      }
      answerLines.push(line);
    }
  } finally {
    lines.close();
  }
  return answerLines.join('\n');
}

export async function runCli({
  args = process.argv.slice(2),
  input = process.stdin,
  output = process.stdout,
  errorOutput = process.stderr,
  projectDir = projectDirectory,
  check = checkAnswer,
  startWeb = async options => (await import('./web-server.mjs')).startWebApp(options)
} = {}) {
  try {
    const options = parseArguments(args);
    if (options.showHelp) {
      output.write(help);
      return 0;
    }
    if (options.web) {
      await startWeb({ projectDir, output });
      return 0;
    }
    if (input.isTTY && !options.json && !options.once) {
      return await runInteractive({ input, output, projectDir, initialModel: options.model, initialStage: options.stage, initialConsistency: options.consistency, check,
        onInterrupt: () => process.exit(130) });
    }
    if (input.isTTY) {
      errorOutput.write('ChatChecker — ' + stageName(options.stage) + '.\n'
        + 'Text goes to Gemini; Web Check and Code & Math also search with Tavily.\n'
        + 'Paste the answer, then press Enter to send (or /cancel to discard):\n');
    }
    if (options.consistency) errorOutput.write("Consistency on: up to 2 extra AI requests for the first 5 claims.\n");
    const answer = await readAnswer(input, errorOutput);
    buildRequest(answer); // Validate before calling the network boundary.
    errorOutput.write(`Checking with ${options.model} (${stageName(options.stage)}; no automatic retries)...\n`);
    const report = await check(answer, { projectDir, model: options.model, stage: options.stage, consistency: options.consistency,
      onProgress: message => errorOutput.write(message + '\n') });
    output.write(options.json ? JSON.stringify(report, null, 2) + '\n' : formatReport(report, { color: Boolean(output.isTTY && process.env.TERM !== 'dumb' && process.env.NO_COLOR === undefined) }) + '\n');
    if (report.attempt) {
      errorOutput.write(`Local attempt ${report.attempt}/${report.dailyLimit} for this model today.\n`);
    }
    return 0;
  } catch (error) {
    // Analysis errors are deliberately safe summaries, never provider payloads.
    errorOutput.write('ChatChecker: ' + error.message + '\n');
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runCli();
}
