import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateArithmetic, checkMath } from '../math-check.mjs';

test('arithmetic precedence, parentheses and scientific notation produce known results', () => {
  for (const [expression, expected] of [
    ['2 + 3 * 4', 14], ['(2 + 3) * 4', 20], ['18 / 3 % 4', 2],
    ['2^3^2', 512], ['2**3', 8], ['-2^2', -4], ['(-2)^2', 4],
    ['2^-2', 0.25], ['--3', 3], ['1.5e2 + .5 - 2E-1', 150.3]
  ]) assert.equal(evaluateArithmetic(expression), expected, expression);
});

test('malformed expressions and division by zero are errors', () => {
  for (const expression of ['', '2 +', '2(3)', '(2+3', '2 3', '2 // 2', '1e', '1/0', '1%0', '0^-1']) {
    assert.throws(() => evaluateArithmetic(expression), Error, expression);
  }
});

test('oversized, deeply nested and extreme numeric expressions are bounded', () => {
  for (const expression of ['1 '.repeat(600), '1+'.repeat(150) + '1', '('.repeat(80) + '1' + ')'.repeat(80),
    '-'.repeat(80) + '1', '2^'.repeat(80) + '1', '2^1000000', '1e999', '1e308 * 10']) {
    assert.throws(() => evaluateArithmetic(expression), /limit|large|finite|depth|tokens/i, expression.slice(0, 40));
  }
});

test('JavaScript-looking text is rejected without executing it', () => {
  globalThis.arithmeticExecutionProbe = 0;
  try {
    for (const expression of ['globalThis.arithmeticExecutionProbe++', 'Math.max(2,3)',
      '(()=>{globalThis.arithmeticExecutionProbe=1})()', 'process.exit()', '1;2', '0x10']) {
      assert.throws(() => evaluateArithmetic(expression));
    }
    assert.equal(globalThis.arithmeticExecutionProbe, 0);
  } finally {
    delete globalThis.arithmeticExecutionProbe;
  }
});

test('whole-line equalities return calculations and exact original text offsets', () => {
  const answer = 'Some explanation.\r\n  $2 + 2 = 4$  \r\n2 * 3 = 7\n$$8 / 2 = 2 + 2$$';
  const results = checkMath(answer);
  assert.deepEqual(results.map(item => item.status), ['matched', 'mismatch', 'matched']);
  assert.equal(results[0].kind, 'math');
  assert.equal(results[0].expression, '2 + 2');
  assert.equal(results[0].expectedExpression, '4');
  assert.equal(results[0].actual, 4);
  assert.equal(results[0].expected, 4);
  assert.equal(results[1].actual, 6);
  for (const item of results) assert.equal(answer.slice(item.start, item.end), item.excerpt);
});

test('decimal comparisons use exact fractions and still catch differences', () => {
  const results = checkMath('0.1 + 0.2 = 0.3\n1 = 1.0001\n1e15 = 1.0001e15');
  assert.deepEqual(results.map(item => item.status), ['matched', 'mismatch', 'mismatch']);
  for (const result of results) assert.match(result.reason, /exactly using fractions/i);
});

test('bad numeric syntax is an error while units, variables and symbols are skipped', () => {
  const results = checkMath('1 / 0 = 2\n2 + = 3\nx + 2 = 4\n2m = 200cm\n2 × 3 = 6\n$x = y$');
  assert.deepEqual(results.map(item => item.status), ['error', 'error', 'skipped', 'skipped', 'skipped', 'skipped']);
  assert.match(results[0].reason, /zero/i);
  assert.equal(results[0].actual, null);
  assert.equal(results[0].expected, null);
});

test('prose and equalities intersecting excluded code fences are ignored', () => {
  const answer = 'The result is 2 + 2 = 4.\n```js\n2 + 2 = 5\n```\n2 + 2 = 4\nThe answer = 4';
  const start = answer.indexOf('```');
  const end = answer.indexOf('```', start + 3) + 3;
  const results = checkMath(answer, { excludedRanges: [{ start, end }] });
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'matched');
  assert.equal(checkMath('2+2=4', { excludedRanges: [{ start: 2, end: 3 }] }).length, 0);
});

test('at most ten equality records are returned even if a larger limit is requested', () => {
  const answer = '1 + 1 = 2\n'.repeat(25);
  assert.equal(checkMath(answer).length, 10);
  assert.equal(checkMath(answer, { maxChecks: 50 }).length, 10);
  assert.equal(checkMath(answer, { maxChecks: 2 }).length, 2);
  assert.equal(checkMath(answer, { maxChecks: 0 }).length, 0);
});


test('exact calculations preserve large integers and cancellation of decimals', () => {
  const results = checkMath('10000000000000000 + 1 - 10000000000000000 = 0\n10000000000000000 + 1 - 10000000000000000 = 1\n10000000000 + 0.1 - 10000000000 = 0.1\n10000000000000001 = 10000000000000000');
  assert.deepEqual(results.map(item => item.status), ['mismatch', 'matched', 'matched', 'mismatch']);
  assert.equal(results[0].actualExact, '1');
  assert.equal(results[2].actualExact, '1/10');
  assert.equal(results[3].actualExact, '10000000000000001');
  assert.equal(checkMath('9^0.5 = 3')[0].status, 'error');
});
