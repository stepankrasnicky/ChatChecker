import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractCodeBlocks, checkWithRuns, formatRunReport } from '../stage3.mjs';
async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'chatchecker-stage3-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, '.env'), 'GEMINI_API_KEY=test-gemini-key\nTAVILY_API_KEY=test-tavily-key\n');
  return dir;
}
const web = () => ({ stage: 2, model: 'test-model', checkedAt: '2026-10-26T00:00:00Z', claims: [],
  noClaimsReason: 'No web claims.', warnings: [], geminiAttempts: [1], searchAttempts: 0, searchesCompleted: 0 });
const options = projectDir => ({ projectDir, webCheck: async () => web(), sandboxSetup: async () => ({ available: true }) });

test('only original fenced programs run, with an adjacent output fence as expected output', () => {
  const answer = '```js\nconsole.log(4)\n```\n```output\n4\n```\n```bash\necho 4\n```';
  const parsed = extractCodeBlocks(answer);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].language, 'javascript');
  assert.equal(parsed.items[0].code, 'console.log(4)\n');
  assert.equal(parsed.items[0].expectedOutput, '4\n');
  assert.equal(parsed.items[1].language, 'bash');
  assert.equal(answer.slice(parsed.items[0].start, parsed.items[0].end), parsed.items[0].excerpt);
});
test('Stage 3 keeps run checks separate from web verdicts and excludes code from math extraction', async t => {
  const projectDir = await workspace(t);
  const report = await checkWithRuns('2+2=5\n```python\nx=2\nprint(x)\n```\n```output\n2\n```', {
    ...options(projectDir), codeCheck: async item => ({ status: 'matched', stdout: '2\n', reason: 'Output matches.' }) });
  assert.equal(report.stage, 3);
  assert.deepEqual(report.runChecks.map(item => item.status), ['mismatch', 'matched']);
  assert.deepEqual(report.claims, []);
  assert.doesNotMatch(formatRunReport(report), /No code execution/);
  assert.match(formatRunReport(report), /RUN CHECKS/);
});
test('unsupported languages and runs beyond the cap remain visible as skipped', async t => {
  const projectDir = await workspace(t);
  let runs = 0;
  const report = await checkWithRuns('```bash\necho nope\n```\n' + '```js\nconsole.log(4)\n```\n'.repeat(4), {
    ...options(projectDir), codeCheck: async () => { runs++; return { status: 'executed', reason: 'Ran.' }; } });
  assert.equal(runs, 3);
  assert.equal(report.runChecks.length, 5);
  assert.equal(report.runChecks[0].status, 'skipped');
  assert.equal(report.runChecks[4].status, 'skipped');
  assert.equal(report.partial, true);
});
test('math still runs if the web service fails, with failed Gemini attempt recorded', async t => {
  const projectDir = await workspace(t);
  const report = await checkWithRuns('2+2=4', { ...options(projectDir),
    webCheck: async () => { const error = new Error('Busy'); error.attempt = 7; throw error; },
    sandboxSetup: async () => assert.fail('No code requires Docker') });
  assert.equal(report.runChecks[0].status, 'matched');
  assert.deepEqual(report.geminiAttempts, [7]);
  assert.match(report.warnings[0], /Busy/);
});
test('saved keys are blocked before web or code work and sensitive run output is withheld', async t => {
  const projectDir = await workspace(t);
  await assert.rejects(checkWithRuns('```js\nconsole.log("test-gemini-key")\n```', {
    ...options(projectDir), webCheck: async () => assert.fail('Secret sent') }), /API key/);
  const report = await checkWithRuns('```js\nconsole.log(4)\n```', { ...options(projectDir),
    codeCheck: async () => ({ status: 'executed', stdout: 'test-tavily-key' }) });
  assert.equal(report.runChecks[0].status, 'error');
  assert.ok(!JSON.stringify(report).includes('test-tavily-key'));
});

test('Markdown fences accept longer closings and indentation without changing code semantics', () => {
  const answer = '  ```python\n  print(4)\n  ````\n  ```output\n  4\n  `````\n';
  const parsed = extractCodeBlocks(answer);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].code, 'print(4)\n');
  assert.equal(parsed.items[0].originalCode, '  print(4)\n');
  assert.equal(parsed.items[0].expectedOutput, '4\n');
  assert.equal(parsed.items[0].incomplete, false);
});
test('unclosed code fences are visible but never executed', async t => {
  const projectDir = await workspace(t);
  const report = await checkWithRuns('```python\nprint(4)', { ...options(projectDir),
    codeCheck: async () => assert.fail('Unclosed block executed') });
  assert.equal(report.runChecks[0].status, 'skipped');
  assert.match(report.runChecks[0].reason, /not closed/);
});
