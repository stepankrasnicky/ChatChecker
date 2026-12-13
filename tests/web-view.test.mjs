import test from 'node:test';
import assert from 'node:assert/strict';
import { safeSourceUrl, claimSegments } from '../web/report-view.mjs';

test('browser links allow only absolute HTTP(S) URLs', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,hello', '/relative', 'file:///C:/secret', 'https://u:p@example.org'])
    assert.equal(safeSourceUrl(url), null);
  assert.equal(safeSourceUrl('https://example.org/article'), 'https://example.org/article');
});

test('original-answer highlights require exact matching offsets and preserve every character', () => {
  const text = 'First claim. Second claim. <script>alert(1)</script>';
  const claims = [
    { id: 1, start: 0, end: 12, excerpt: 'First claim.', status: 'verified' },
    { id: 2, start: 13, end: 26, excerpt: 'Wrong excerpt', status: 'verified' },
    { id: 3, start: -1, end: 2, excerpt: 'Fi', status: 'verified' }
  ];
  const segments = claimSegments(text, claims);
  assert.equal(segments.map(segment => segment.text).join(''), text);
  assert.equal(segments.filter(segment => segment.claim).length, 1);
  assert.equal(segments[0].claim.id, 1);
});

test('overlapping claims do not duplicate or drop original text', () => {
  const answer = 'Paris is in France.';
  const segments = claimSegments(answer, [
    { id: 1, start: 0, end: 5, excerpt: 'Paris' },
    { id: 2, start: 0, end: answer.length, excerpt: answer }
  ]);
  assert.equal(segments.map(segment => segment.text).join(''), answer);
});
