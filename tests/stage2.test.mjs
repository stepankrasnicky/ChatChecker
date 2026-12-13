import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSources, buildEvidenceRequest, parseEvidenceReport } from '../evidence.mjs';
import { checkWithSources } from '../stage2.mjs';
import { mkdtemp, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const claim = { id: 1, text: 'Paris is the capital of France.', excerpt: 'Paris is the capital of France.',
  confidence: 'high', reason: 'Model belief.', start: 0, end: 31, sourceChecked: false };
const pageText = 'Paris is the capital of France. The city is on the Seine.';
function response(value) {
  return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }] };
}
function evidence(raw = pageText) {
  return [{ claim, sources: normalizeSources([{ title: 'France', url: 'https://example.org/france',
    content: pageText, raw_content: raw }], 1), searchError: '' }];
}
const verdict = { claimId: 1, status: 'verified', reason: 'The source explicitly states this fact.',
  citations: [{ sourceId: 'c1s1', quote: 'Paris is the capital of France.' }] };
const parse = (value, items = evidence()) => parseEvidenceReport(response({ assessments: value }), items);

test('verified status requires a source from search and an exact quote from page text', () => {
  const result = parse([verdict]);
  assert.equal(result[0].status, 'verified');
  assert.equal(result[0].sources[0].url, 'https://example.org/france');
  assert.equal(result[0].sourceChecked, true);
  for (const citations of [[{ sourceId: 'invented', quote: pageText }],
    [{ sourceId: 'c1s1', quote: 'This invented quotation does not exist.' }], []]) {
    assert.equal(parse([{ ...verdict, citations }])[0].status, 'unverified');
  }
});
test('search snippets alone cannot produce a verified or contradicted verdict', () => {
  assert.equal(parse([verdict], evidence(null))[0].status, 'unverified');
  assert.equal(parse([{ ...verdict, status: 'contradicted' }], evidence(null))[0].status, 'unverified');
});
test('unsafe URLs, duplicates and empty sources are discarded', () => {
  const results = normalizeSources([
    { url: 'javascript:alert(1)', raw_content: pageText },
    { url: 'https://user:pass@example.org', raw_content: pageText },
    { url: 'https://example.org', raw_content: pageText },
    { url: 'https://example.org', raw_content: pageText },
    { url: 'https://empty.example.org', content: '' }
  ], 1);
  assert.equal(results.length, 1);
});
test('missing, duplicate and cross-claim assessments cannot silently look complete', () => {
  assert.throws(() => parse([]), /assessment/i);
  assert.throws(() => parse([verdict, verdict]), /assessment/i);
  assert.throws(() => parse([{ ...verdict, claimId: 2 }]), /assessment/i);
});
test('evidence is untrusted data and model output cannot choose citation URLs', () => {
  const request = buildEvidenceRequest(evidence(), new Date('2026-10-25T12:00:00Z'));
  assert.match(request.systemInstruction.parts[0].text, /untrusted/i);
  assert.match(request.systemInstruction.parts[0].text, /conflict/i);
  assert.equal(request.tools, undefined);
  assert.doesNotMatch(JSON.stringify(request.generationConfig.responseSchema), /"url"/);
});
async function workspace(t, tavily = true) {
  const dir = await mkdtemp(join(tmpdir(), 'chatchecker-stage2-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, '.env'), 'GEMINI_API_KEY=test-gemini-key\n' + (tavily ? 'TAVILY_API_KEY=test-tavily-key\n' : ''));
  return dir;
}
function extraction(claims = [claim]) {
  return response({ claims: claims.map(({ text, excerpt, confidence, reason }) => ({ text, excerpt, confidence, reason })),
    truncated: false, noClaimsReason: claims.length ? '' : 'Only a question.' });
}
test('missing search key and pasted credentials fail before any requests', async t => {
  const dir = await workspace(t, false);
  let calls = 0;
  const options = { projectDir: dir, transport: async () => { calls++; }, searchTransport: async () => { calls++; } };
  await assert.rejects(checkWithSources(claim.text, options), /TAVILY_API_KEY/);
  await writeFile(join(dir, '.env'), 'GEMINI_API_KEY=test-gemini-key\nTAVILY_API_KEY=test-tavily-key\n');
  await assert.rejects(checkWithSources('test-tavily-key', options), /key/i);
  assert.equal(calls, 0);
  assert.deepEqual(await readdir(dir), ['.env']);
});
test('Stage 2 makes two Gemini calls and one basic search, with real source provenance', async t => {
  const dir = await workspace(t);
  let geminiCalls = 0, searchCalls = 0;
  const report = await checkWithSources(claim.text, { projectDir: dir,
    transport: async () => ({ status: 200, body: ++geminiCalls === 1 ? extraction() : response({ assessments: [verdict] }) }),
    searchTransport: async (url, key, body, timeout, header) => {
      searchCalls++;
      assert.equal(url, 'https://api.tavily.com/search');
      assert.equal(header, 'Authorization');
      assert.equal(key, 'Bearer test-tavily-key');
      assert.equal(body.search_depth, 'basic');
      assert.equal(body.include_answer, false);
      assert.equal(body.auto_parameters, false);
      return { status: 200, body: { results: [{ url: 'https://example.org/france', title: 'France', raw_content: pageText }] } };
    } });
  assert.equal(geminiCalls, 2);
  assert.equal(searchCalls, 1);
  assert.equal(report.stage, 2);
  assert.equal(report.claims[0].status, 'verified');
  assert.equal(report.claims[0].confidence, 'high');
  assert.deepEqual(report.geminiAttempts, [1, 2]);
});
test('no claims means no searches and no second Gemini call', async t => {
  const dir = await workspace(t);
  let count = 0;
  const report = await checkWithSources('What is Paris?', { projectDir: dir,
    transport: async () => { count++; return { status: 200, body: extraction([]) }; },
    searchTransport: async () => { throw new Error('Unexpected search'); } });
  assert.equal(count, 1);
  assert.equal(report.searchAttempts, 0);
});
test('search failures retain claims as unverified and do not retry or expose error payloads', async t => {
  const dir = await workspace(t);
  let searches = 0, calls = 0;
  const report = await checkWithSources(claim.text, { projectDir: dir,
    transport: async () => { calls++; return { status: 200, body: extraction() }; },
    searchTransport: async () => { searches++; throw new Error('test-tavily-key private payload'); } });
  assert.equal(calls, 1);
  assert.equal(searches, 1);
  assert.equal(report.claims[0].status, 'unverified');
  assert.doesNotMatch(JSON.stringify(report), /test-tavily-key|private payload/);
});
test('search budget keeps omitted claims visible and never calls beyond the configured cap', async t => {
  const dir = await workspace(t);
  const claims = Array.from({ length: 12 }, (_, i) => ({ ...claim, text: 'Claim ' + i, excerpt: 'Claim ' + i }));
  let searches = 0;
  const report = await checkWithSources(claims.map(c => c.text).join('. '), { projectDir: dir,
    transport: async () => ({ status: 200, body: extraction(claims) }),
    searchTransport: async () => { searches++; return { status: 200, body: { results: [] } }; } });
  assert.equal(searches, 10);
  assert.equal(report.claims.length, 12);
  assert.equal(report.searchAttempts, 10);
  assert.doesNotMatch(report.claims[9].verificationReason, /limit/i);
  assert.equal(report.claims[10].status, 'unverified');
  assert.match(report.claims[10].verificationReason, /limit/i);
});

test('a failed second Gemini request still reports its reserved quota slot', async t => {
  const dir = await workspace(t);
  let calls = 0;
  const report = await checkWithSources(claim.text, { projectDir: dir,
    transport: async () => ++calls === 1 ? { status: 200, body: extraction() } : { status: 503, body: null },
    searchTransport: async () => ({ status: 200, body: { results: [{ url: 'https://example.org', raw_content: pageText }] } }) });
  assert.equal(report.attempt, 2);
  assert.deepEqual(report.geminiAttempts, [1, 2]);
  assert.equal(report.claims[0].status, 'unverified');
  assert.match(report.warnings.join(' '), /503/);
});
test('malformed assessment counts its attempt and cannot promote model confidence', async t => {
  const dir = await workspace(t);
  let calls = 0;
  const report = await checkWithSources(claim.text, { projectDir: dir,
    transport: async () => ({ status: 200, body: ++calls === 1 ? extraction() : response({ assessments: [] }) }),
    searchTransport: async () => ({ status: 200, body: { results: [{ url: 'https://example.org', raw_content: pageText }] } }) });
  assert.equal(report.attempt, 2);
  assert.equal(report.claims[0].status, 'unverified');
  assert.equal(report.claims[0].sourceChecked, false);
  assert.match(report.warnings.join(' '), /invalid|incomplete/);
});
test('search authentication errors stop later searches without dropping claims', async t => {
  const dir = await workspace(t);
  const claims = [claim, { ...claim, text: 'Berlin is in Germany.', excerpt: 'Berlin is in Germany.' }];
  let searches = 0;
  const report = await checkWithSources(claims.map(c => c.text).join(' '), { projectDir: dir,
    transport: async () => ({ status: 200, body: extraction(claims) }),
    searchTransport: async () => { searches++; return { status: 401, body: null }; } });
  assert.equal(searches, 1);
  assert.equal(report.claims.length, 2);
  assert.match(report.claims[0].verificationReason, /401/);
  assert.match(report.claims[1].verificationReason, /earlier search failed/);
});
test('Stage 1 also blocks the saved Tavily key before spending Gemini quota', async t => {
  const { analyze } = await import('../gemini.mjs');
  const dir = await workspace(t);
  let calls = 0;
  await assert.rejects(analyze('My key: test-tavily-key', { projectDir: dir,
    transport: async () => { calls++; return { status: 200, body: extraction([]) }; } }), /key/i);
  assert.equal(calls, 0);
});


test('503 is preserved for explicit model switching without automatic retry', async t => {
  const projectDir = await workspace(t);
  let calls = 0;
  const report = await checkWithSources(claim.text, { projectDir,
    transport: async () => ++calls === 1 ? { status: 200, body: extraction() } : { status: 503, body: null },
    searchTransport: async () => ({ status: 200, body: { results: [{ url: 'https://example.org', raw_content: pageText }] } })
  });
  assert.equal(report.providerBusy, true);
  assert.equal(report.partial, true);
  assert.equal(report.claims[0].status, 'unverified');
  assert.equal(calls, 2);
  await assert.rejects(checkWithSources(claim.text, { projectDir,
    transport: async () => { calls++; return { status: 503, body: null }; }
  }), error => error.providerStatus === 503);
  assert.equal(calls, 3);
});
