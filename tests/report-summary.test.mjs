import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSummary } from '../report-summary.mjs';

const claim = (id, status) => ({ id, status, text: 'Statement ' + id,
  confidence: 'high', reason: 'AI judgment.', verificationReason: 'Evidence reason ' + id });
const web = changes => ({ stage: 2, claims: [], warnings: [], ...changes });

test('web summary counts all claims and highlights conflicts before uncertainty', () => {
  const text = formatSummary(web({ claims: [claim(1, 'verified'), claim(2, 'uncertain'),
    claim(3, 'contradicted'), claim(4, 'unverified')] }));
  assert.match(text, /4 claims: 1 supported · 1 contradicted · 1 uncertain · 1 unverified/);
  assert.ok(text.indexOf('Statement 3') < text.indexOf('Statement 2'));
  assert.match(text, /Unverified does not mean false/);
  assert.match(text, /model's assessment/);
  assert.doesNotMatch(text, /AI judgment|Original:|Local Gemini|https:/);
});

test('confidence summary never turns confidence into a factual verdict', () => {
  const text = formatSummary({ stage: 1, claims: [
    { ...claim(1), confidence: 'high' }, { ...claim(2), confidence: 'low' }] });
  assert.match(text, /NOT FACT-CHECKED/);
  assert.match(text, /2 claims: 1 high · 0 medium · 1 low model confidence/);
  assert.match(text, /Low confidence — Statement 2/);
  assert.doesNotMatch(text, /supported|verified|All correct/);
});

test('code summary distinguishes matches, no expected output and unsuccessful checks', () => {
  const statuses = ['matched', 'mismatch', 'executed', 'error', 'stopped', 'output-limit', 'skipped'];
  const text = formatSummary(web({ stage: 3, runChecks: statuses.map(status => ({
    kind: 'code', language: 'python', status, reason: 'Run reason.' })) }));
  for (const label of ['1 matched', '1 mismatched', '1 ran without expected output',
    '1 error', '1 stopped', '1 output limit', '1 skipped']) assert.ok(text.includes(label));
  assert.match(text, /Matching examples do not prove/);
  assert.match(text, /3 more items/);
});

test('partial results and provider failures stay visible even when local checks match', () => {
  const text = formatSummary(web({ stage: 3, partial: true, truncated: true,
    noClaimsReason: 'Web check unavailable; no factual verdict was produced.',
    warnings: ['Web check failed: Service unavailable.'],
    runChecks: [{ kind: 'code', language: 'python', status: 'matched',
      cleanupWarning: 'Container removal could not be confirmed.' }] }));
  assert.match(text, /Incomplete check/);
  assert.match(text, /Some claims were omitted/);
  assert.match(text, /Web check failed: Service unavailable/);
  assert.match(text, /no factual verdict/);
  assert.match(text, /Container removal could not be confirmed/);
  assert.doesNotMatch(text, /No factual claims identified|All correct/);
});

test('attention preview is bounded and strips terminal controls from untrusted text', () => {
  const claims = Array.from({ length: 20 }, (_, i) => ({
    ...claim(i + 1, 'contradicted'), text: '\x1b[2J\n' + 'x'.repeat(12000),
    verificationReason: '\x07' + 'y'.repeat(12000) }));
  const text = formatSummary(web({ claims }));
  assert.ok(text.length < 1500);
  assert.match(text, /17 more items/);
  assert.doesNotMatch(text, /\x1b|\x07/);
  assert.equal((text.match(/Contradicted —/g) || []).length, 3);
});

test('empty results explain the absence of claims and runnable examples', () => {
  const text = formatSummary(web({ stage: 3, noClaimsReason: 'The input is a question.', runChecks: [] }));
  assert.match(text, /No factual claims identified/);
  assert.match(text, /The input is a question/);
  assert.match(text, /No code or arithmetic checks found/);
});
