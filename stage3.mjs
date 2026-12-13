import { throwIfCancelled } from './check-control.mjs';
import { currentCredentials } from './credential-context.mjs';
import { config } from './config.mjs';
import { buildRequest } from './checker.mjs';
import { readApiKey } from './gemini.mjs';
import { checkWithSources } from './stage2.mjs';
import { prepareSandbox, runCode } from './code-runner.mjs';
import { checkMath } from './math-check.mjs';
import { formatWebReport } from './evidence.mjs';

export const runDisclaimer = 'Code & Math — WEB EVIDENCE + RUN CHECKS. Web labels remain AI evidence assessments. '
  + 'A matching output checks only the supplied example; it does not prove the program or all claims correct. No consistency checks were used.';

export function extractCodeBlocks(answer) {
  const fences = [];
  const lines = [...answer.matchAll(/[^\n]*(?:\n|$)/g)].filter(match => match[0]);
  for (let index = 0; index < lines.length; index++) {
    const opening = /^( {0,3})(`{3,}|~{3,})([^\r\n]*)\r?\n?$/.exec(lines[index][0]);
    if (!opening) continue;
    if (opening[2][0] === '`' && opening[3].includes('`')) continue;
    let closing = index + 1;
    for (; closing < lines.length; closing++) {
      const match = /^ {0,3}([`~]+)[ \t]*\r?\n?$/.exec(lines[closing][0]);
      if (match && match[1].length >= opening[2].length
          && [...match[1]].every(character => character === opening[2][0])) break;
    }
    const first = lines[index];
    const incomplete = closing === lines.length;
    const contentStart = first.index + first[0].length;
    const contentEnd = incomplete ? answer.length : lines[closing].index;
    const end = incomplete ? answer.length : contentEnd + lines[closing][0].length;
    const originalCode = answer.slice(contentStart, contentEnd);
    // Markdown removes the opening fence indentation from each code line.
    const code = originalCode.replace(new RegExp('^ {0,' + opening[1].length + '}', 'gm'), '');
    fences.push({ start: first.index, end, language: opening[3].trim().split(/\s+/)[0].toLowerCase(),
      code, originalCode, incomplete, excerpt: answer.slice(first.index, end) });
    index = closing;
  }
  const aliases = { js: 'javascript', javascript: 'javascript', node: 'javascript',
    py: 'python', python: 'python', python3: 'python' };
  const outputTags = new Set(['output', 'stdout', 'text', 'plaintext']);
  const items = [];
  for (let index = 0; index < fences.length; index++) {
    const block = fences[index];
    if (outputTags.has(block.language) || ['math', 'latex'].includes(block.language)) continue;
    const item = { ...block, kind: 'code', language: (Object.hasOwn(aliases, block.language) ? aliases[block.language] : block.language) || 'unspecified' };
    const following = fences[index + 1];
    if (following && !following.incomplete && outputTags.has(following.language)
        && !answer.slice(block.end, following.start).trim()) item.expectedOutput = following.code;
    items.push(item);
  }
  return { items, ranges: fences.filter(block => block.incomplete || !['math', 'latex'].includes(block.language)) };
}

export async function checkWithRuns(answer, options = {}) {
  buildRequest(answer);
  const { projectDir, onProgress = () => {}, webCheck = checkWithSources,
    sandboxSetup = prepareSandbox, codeCheck = runCode } = options;
  // Stop before either network calls or code execution when saved keys appear in the input.
  const secrets = [...await Promise.all([readApiKey(projectDir), readApiKey(projectDir, 'TAVILY_API_KEY')]), ...(currentCredentials()?.secrets ?? [])];
  const sensitive = value => secrets.some(key => JSON.stringify(value).includes(key));
  if (sensitive(answer)) throw new Error('Your answer contains an API key. Remove it before checking.');
  let web;
  try { web = await webCheck(answer, options); }
  catch (error) {
    throwIfCancelled();
    // Local run checks can still be useful when the remote provider is busy.
    web = { providerBusy: error.providerStatus === 503, stage: 2, model: options.model || config.primaryModel, claims: [], truncated: false,
      noClaimsReason: 'Web check unavailable; no factual verdict was produced.',
      checkedAt: new Date().toISOString(), searchesCompleted: 0, searchAttempts: 0,
      geminiAttempts: Number.isInteger(error.attempt) ? [error.attempt] : [],
      warnings: [sensitive(error.message) ? 'Web check failed; sensitive details withheld.' : 'Web check failed: ' + error.message], partial: true };
  }
  const { items, ranges } = extractCodeBlocks(answer);
  throwIfCancelled();
  onProgress('Checking explicit arithmetic statements...', { phase: 'runs' });
  const math = checkMath(answer, { excludedRanges: ranges, maxChecks: config.maxMathChecks });
  const report = { ...web, stage: 3, disclaimer: runDisclaimer, runChecks: [...math],
    codeRunLimit: config.maxCodeRuns, mathCheckLimit: config.maxMathChecks };
  const supported = items.filter(item => ['javascript', 'python'].includes(item.language));
  let sandbox;
  if (supported.length) {
    onProgress('Preparing isolated code runtimes...', { phase: 'runs' });
    try { sandbox = await sandboxSetup(supported.map(item => item.language)); }
    catch { throwIfCancelled(); sandbox = { available: false, reason: 'Docker could not be prepared. Start Docker Desktop and try again.' }; }
  }
  let attempted = 0;
  for (const item of items) {
    throwIfCancelled();
    let result;
    if (item.incomplete) {
      result = { status: 'skipped', reason: 'The code fence is not closed. Add a closing fence before running it.' };
    } else if (!['javascript', 'python'].includes(item.language)) {
      result = { status: 'skipped', reason: 'Unsupported language. Label a fenced block javascript or python to run it.' };
    } else if (attempted >= config.maxCodeRuns) {
      result = { status: 'skipped', reason: 'Per-check code run limit reached. Check a shorter answer.' };
    } else {
      attempted++;
      onProgress('Running ' + item.language + ' example ' + attempted + '...', { phase: 'runs', current: attempted, total: Math.min(supported.filter(item => !item.incomplete).length, config.maxCodeRuns) });
      try { result = await codeCheck(item, { sandbox }); }
      catch { throwIfCancelled(); result = { status: 'error', reason: 'The isolated execution failed. No host execution was attempted.' }; }
    }
    if (sensitive(result)) result = { status: 'error', reason: 'Execution returned sensitive content; its output was withheld.' };
    report.runChecks.push({ ...item, ...result });
  }
  if (math.length >= config.maxMathChecks) report.warnings.push('Arithmetic checks are limited to the first ' + config.maxMathChecks + ' supported candidate lines.');
  report.runChecks.sort((left, right) => left.start - right.start);
  report.partial = Boolean(report.partial || report.runChecks.some(item => ['skipped', 'error', 'stopped', 'output-limit'].includes(item.status)));
  if (sensitive(report)) throw new Error('The report contained sensitive content and was withheld.');
  return report;
}

export function formatRunReport(report, options = {}) {
  const clean = text => String(text ?? '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  // Replace only Stage 2's introductory line; web evidence labels retain their original meaning.
  const web = formatWebReport(report, options).split('\n');
  web[0] = runDisclaimer;
  const lines = [...web, '', 'RUN CHECKS'];
  if (!report.runChecks.length) lines.push('No runnable code blocks or supported explicit arithmetic statements found.');
  const colors = { matched: 32, mismatch: 31, error: 31, skipped: 33, stopped: 33, 'output-limit': 33, executed: 36 };
  for (const [index, item] of report.runChecks.entries()) {
    const label = '[' + clean(item.status).toUpperCase() + ']';
    const shown = options.color ? '\x1b[' + (colors[item.status] || 33) + 'm' + label + '\x1b[0m' : label;
    lines.push('', (index + 1) + '. ' + shown + ' ' + (item.kind === 'math' ? 'Arithmetic' : clean(item.language)),
      '   ' + clean(item.reason));
    if (item.kind === 'math') {
      lines.push('   Statement: ' + clean(item.excerpt));
      if (typeof item.actual === 'number') lines.push('   Calculated: ' + (item.actualExact ?? item.actual) + ' | Expected: ' + (item.expectedExact ?? item.expected));
    } else {
      lines.push('   Code:', clean(item.code));
      if (item.expectedOutput !== undefined) lines.push('   Expected stdout:', clean(item.expectedOutput));
      if (item.stdout !== undefined) lines.push('   Actual stdout:', clean(item.stdout) || '(empty)');
      if (item.stderr) lines.push('   Stderr:', clean(item.stderr));
      if (item.exitCode !== undefined) lines.push('   Exit code: ' + item.exitCode);
      if (item.runtimeImage) lines.push('   Runtime image: ' + clean(item.runtimeImage));
      if (item.cleanupWarning) lines.push('   NOTE: ' + clean(item.cleanupWarning));
    }
  }
  return lines.join('\n');
}
