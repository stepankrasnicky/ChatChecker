// These caps bound both the amount of work and the parser's nested function calls.
const MAX_EXPRESSION_CHARACTERS = 512;
const MAX_TOKENS = 256;
const MAX_DEPTH = 32;
const MAX_EXPONENT = 1024;
const MAX_BITS = 4096;

function requireFinite(value) {
  if (!Number.isFinite(value)) throw new Error('The calculation must have a finite result.');
  return value;
}


function fraction(numerator, denominator = 1n) {
  if (denominator === 0n) throw new Error('Division by zero is undefined.');
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  let a = numerator < 0n ? -numerator : numerator, b = denominator;
  while (b !== 0n) { const remainder = a % b; a = b; b = remainder; }
  numerator /= a;
  denominator /= a;
  if (numerator.toString(2).length > MAX_BITS || denominator.toString(2).length > MAX_BITS)
    throw new Error('Exact arithmetic size limit exceeded.');
  return { n: numerator, d: denominator };
}
function decimal(text) {
  requireFinite(Number(text));
  const [coefficient, exponentText = '0'] = text.toLowerCase().split('e');
  const exponent = Number(exponentText);
  if (Math.abs(exponent) > 308) throw new Error('Scientific exponent limit exceeded.');
  const parts = coefficient.split('.');
  const digits = (parts[0] || '0') + (parts[1] || '');
  const scale = (parts[1]?.length || 0) - exponent;
  return scale >= 0 ? fraction(BigInt(digits), 10n ** BigInt(scale))
    : fraction(BigInt(digits) * 10n ** BigInt(-scale));
}
const add = (a, b, sign = 1n) => fraction(a.n * b.d + sign * b.n * a.d, a.d * b.d);
const multiply = (a, b) => fraction(a.n * b.n, a.d * b.d);
const divide = (a, b) => fraction(a.n * b.d, a.d * b.n);
const asNumber = value => requireFinite(Number(value.n) / Number(value.d));
const exactText = value => value.d === 1n ? String(value.n) : String(value.n) + '/' + value.d;

function tokenize(expression) {
  if (typeof expression !== 'string') throw new Error('The expression must be text.');
  if (expression.length > MAX_EXPRESSION_CHARACTERS) throw new Error('Expression size limit exceeded.');
  const tokens = [];
  let position = 0;
  while (position < expression.length) {
    const rest = expression.slice(position);
    const space = /^\s+/.exec(rest);
    if (space) {
      position += space[0].length;
      continue;
    }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (number) {
      tokens.push(decimal(number[0]));
      position += number[0].length;
    } else if (rest.startsWith('**')) {
      tokens.push('^');
      position += 2;
    } else if ('+-*/%^()'.includes(rest[0])) {
      tokens.push(rest[0]);
      position++;
    } else {
      throw new Error('Unsupported character; only numbers and arithmetic operators are allowed.');
    }
    if (tokens.length > MAX_TOKENS) throw new Error('Expression tokens limit exceeded.');
  }
  return tokens;
}

/** Evaluate arithmetic only. Pasted text is never executed as JavaScript. */
function evaluateExact(expression) {
  const tokens = tokenize(expression);
  let position = 0;
  const peek = () => tokens[position];

  function checkDepth(depth) {
    if (depth > MAX_DEPTH) throw new Error('Expression nesting depth limit exceeded.');
  }

  function primary(depth) {
    checkDepth(depth);
    const token = tokens[position++];
    if (token && typeof token === 'object') return token;
    if (token === '(') {
      const result = addition(depth + 1);
      if (tokens[position++] !== ')') throw new Error('A closing parenthesis is required.');
      return result;
    }
    throw new Error('A number or parenthesized expression is required.');
  }

  function power(depth) {
    let value = primary(depth);
    if (peek() === '^') {
      position++;
      // Reading another unary expression makes powers associate to the right.
      const exponent = unary(depth + 1);
      if (exponent.d !== 1n) throw new Error('Fractional exponents are not supported by exact arithmetic.');
      const magnitude = exponent.n < 0n ? -exponent.n : exponent.n;
      if (magnitude > BigInt(MAX_EXPONENT)) throw new Error('Exponent magnitude limit exceeded.');
      if (value.n === 0n && exponent.n <= 0n) throw new Error('Zero to a nonpositive power is undefined.');
      if (Math.max(value.n.toString(2).length, value.d.toString(2).length) * Number(magnitude) > MAX_BITS)
        throw new Error('Exact arithmetic size limit exceeded.');
      value = exponent.n < 0n ? fraction(value.d ** magnitude, value.n ** magnitude)
        : fraction(value.n ** magnitude, value.d ** magnitude);
    }
    return value;
  }

  function unary(depth) {
    checkDepth(depth);
    if (peek() === '+' || peek() === '-') {
      const sign = tokens[position++];
      const value = unary(depth + 1);
      return sign === '-' ? { n: -value.n, d: value.d } : value;
    }
    // Powers bind more tightly than signs: -2^2 means -(2^2).
    return power(depth);
  }

  function multiplication(depth) {
    let value = unary(depth);
    while (['*', '/', '%'].includes(peek())) {
      const operator = tokens[position++];
      const right = unary(depth);
      if ((operator === '/' || operator === '%') && right.n === 0n) {
        throw new Error('Division or remainder by zero is undefined.');
      }
      if (operator === '*') value = multiply(value, right);
      else if (operator === '/') value = divide(value, right);
      else {
        const quotient = divide(value, right);
        value = add(value, multiply(fraction(quotient.n / quotient.d), right), -1n);
      }
    }
    return value;
  }

  function addition(depth) {
    let value = multiplication(depth);
    while (peek() === '+' || peek() === '-') {
      const operator = tokens[position++];
      const right = multiplication(depth);
      value = add(value, right, operator === '+' ? 1n : -1n);
    }
    return value;
  }

  const result = addition(0);
  if (position !== tokens.length) throw new Error('Unexpected extra tokens in the expression.');
  asNumber(result);
  return result;
}

export function evaluateArithmetic(expression) {
  return asNumber(evaluateExact(expression));
}

function unwrapMath(line) {
  if (line.startsWith('$$') && line.endsWith('$$') && line.length >= 4) {
    return { text: line.slice(2, -2).trim(), wrapped: true };
  }
  if (line.startsWith('$') && line.endsWith('$') && line.length >= 2) {
    return { text: line.slice(1, -1).trim(), wrapped: true };
  }
  return { text: line, wrapped: false };
}

function looksLikeEquality(text, wrapped) {
  if (!text.includes('=') || /[<>!]=|==/.test(text)) return false;
  if (wrapped) return true;
  // Ordinary sentences containing '=' are not extracted as arithmetic claims.
  if (/[A-Za-z_]\s+[A-Za-z_]/.test(text)) return false;
  if (/\d/.test(text)) return true;
  const words = text.match(/[A-Za-z_]+/g) ?? [];
  return words.length > 0 && words.every(word => word.length === 1);
}

/**
 * Check standalone equalities, excluding source ranges occupied by code fences.
 * Offsets use JavaScript string indices; end is exclusive, like String.slice.
 */
export function checkMath(answer, { excludedRanges = [], maxChecks = 10 } = {}) {
  if (typeof answer !== 'string') throw new Error('The answer must be text.');
  const limit = Number.isFinite(maxChecks) ? Math.max(0, Math.min(10, Math.floor(maxChecks))) : 10;
  const results = [];
  if (limit === 0) return results;

  for (const match of answer.matchAll(/[^\r\n]+/g)) {
    const excerpt = match[0].trim();
    const start = match.index + match[0].indexOf(excerpt);
    const end = start + excerpt.length;
    if (excludedRanges.some(range => start < range.end && end > range.start)) continue;
    const { text, wrapped } = unwrapMath(excerpt);
    if (!looksLikeEquality(text, wrapped)) continue;

    const sides = text.split('=');
    const expression = sides[0].trim();
    const expectedExpression = sides.slice(1).join('=').trim();
    const record = { kind: 'math', expression, expectedExpression, actual: null, expected: null,
      status: 'skipped', reason: '', excerpt, start, end };
    if (sides.length !== 2 || !/^[\d\s.eE+*/%^()=-]*$/.test(text)) {
      record.reason = 'Skipped: variables, units, symbolic notation and chained equalities are not supported.';
    } else {
      try {
        const actual = evaluateExact(expression);
        const expected = evaluateExact(expectedExpression);
        record.actual = asNumber(actual);
        record.expected = asNumber(expected);
        record.actualExact = exactText(actual);
        record.expectedExact = exactText(expected);
        // Fractions retain every decimal digit through cancellation and division.
        record.status = actual.n === expected.n && actual.d === expected.d ? 'matched' : 'mismatch';
        record.reason = 'Compared exactly using fractions, without floating-point rounding or a tolerance. This checks the written equality only.';
      } catch (error) {
        record.status = 'error';
        record.reason = error.message;
      }
    }
    results.push(record);
    if (results.length >= limit) break;
  }
  return results;
}
