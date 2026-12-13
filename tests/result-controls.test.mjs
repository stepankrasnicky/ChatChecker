import test from 'node:test';
import assert from 'node:assert/strict';
import { friendlyDate, requestEstimate, freeAlternatives, canRetryReport } from '../web/report-view.mjs';

test('check time follows the viewer zone while publication dates preserve the supplied day', () => {
  const options = { locale: 'en-US', timeZone: 'America/Los_Angeles' };
  assert.match(friendlyDate('2026-10-31T00:30:00Z', options), /Oct 30, 2026/);
  assert.match(friendlyDate('2026-10-31', { ...options, publication: true }), /Oct 31, 2026/);
  for (const value of [null, 'not a date', '2026-02-30', '2026', '2026-10'])
    assert.equal(friendlyDate(value, { publication: true }), null);
});

test('retry cost uses the selected check and includes optional consistency', () => {
  const settings = { requestCosts: { checks: [{ stage: 1, ai: 1, search: 0 }, { stage: 2, ai: 2, search: 10 }], consistency: { ai: 2 } } };
  assert.equal(requestEstimate(settings, { stage: 1 }), 'Up to 1 AI request · no web searches');
  assert.equal(requestEstimate(settings, { stage: 2, consistency: true }), 'Up to 4 AI requests + 10 web searches');
  assert.equal(requestEstimate(settings, { stage: 9 }), null);
});

test('alternative models exclude current, paid and unknown pricing', () => {
  const settings = { models: ['current','free','paid','unknown','missing'], modelPricing: { current:'free', free:'free', paid:'paid', unknown:'unknown' } };
  assert.deepEqual(freeAlternatives(settings,'current'), ['free']);
});

test('retry eligibility distinguishes incomplete reports from ordinary uncertain assessments', () => {
  assert.equal(canRetryReport({ partial: true }), true);
  assert.equal(canRetryReport({ consistency: { status: 'incomplete' } }), true);
  assert.equal(canRetryReport({ warnings: ['Search failed.'] }), true);
  assert.equal(canRetryReport({ claims: [{ status: 'uncertain' }], warnings: [] }), false);
});
