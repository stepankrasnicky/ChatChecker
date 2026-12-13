// Offline browser-test fixture. Never calls Gemini, Tavily or Docker.
import { startWebApp } from '../../web-server.mjs';

async function previewCheck(answer, { model, stage, onProgress }) {
  onProgress('OFFLINE TEST — reading the sample answer…');
  await new Promise(resolve => setTimeout(resolve, 1200));
  if (answer.startsWith('TEST_ERROR')) throw new Error('Gemini is busy (offline test). Try another model.');
  const texts = answer.startsWith('TEST_EMPTY') ? [] : ['Paris is the capital of France.', 'Berlin is the capital of Spain.'];
  const claims = texts.filter(text => answer.includes(text)).map((text, index) => ({
    id: index + 1, text, excerpt: text, start: answer.indexOf(text), end: answer.indexOf(text) + text.length,
    confidence: index ? 'low' : 'high', reason: index ? 'Madrid is Spain’s capital.' : 'This matches the model’s knowledge.',
    status: index ? 'contradicted' : 'verified', verificationReason: index ? 'The sample source names Madrid.' : 'The sample source supports Paris.',
    sources: stage === 1 ? [] : [{ title: 'Example source <img src=x onerror=alert(1)>', url: 'https://example.org/evidence',
      quote: text + ' <script>window.badRender=true</script>', kind: 'page-text' }]
  }));
  return { stage, model, claims, noClaimsReason: claims.length ? '' : 'No factual statements found in this test input.',
    disclaimer: 'OFFLINE TEST — sample results, not a live fact check.', warnings: [], checkedAt: new Date().toISOString(),
    runChecks: stage === 3 ? [
      { kind: 'math', excerpt: '2 + 2 = 5', actual: 4, expected: 5, actualExact: '4', expectedExact: '5',
        status: 'mismatch', reason: 'The exact values differ.' },
      { kind: 'code', language: 'javascript', code: 'console.log("<img src=x onerror=alert(1)>")',
        stdout: '<img src=x onerror=alert(1)>', status: 'executed', reason: 'No expected output was supplied.', exitCode: 0 }
    ] : undefined };
}
await startWebApp({ port: 4319, openBrowser: false, check: previewCheck });
