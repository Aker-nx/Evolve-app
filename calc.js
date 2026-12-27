/* Turning an expression into a number: its own arithmetic, no service. */

const WORDS = [
  [/\bplus\b/gi, '+'],
  [/\bminus\b/gi, '-'],
  [/\btimes\b/gi, '*'],
  [/\bmultiplied by\b/gi, '*'],
  [/\bdivided by\b/gi, '/'],
  [/\bover\b/gi, '/'],
  [/\bmod(ulo)?\b/gi, '%'],
  [/\bsquared\b/gi, '^2'],
  [/\bcubed\b/gi, '^3'],
  [/\bpercent of\b/gi, '/100*'],
  [/\bpercent\b/gi, '/100'],
  [/\bof\b/gi, '*'],
  [/\bx\b/gi, '*'],
];

const FUNCTIONS = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  sin: (x) => Math.sin((x * Math.PI) / 180),
  cos: (x) => Math.cos((x * Math.PI) / 180),
  tan: (x) => Math.tan((x * Math.PI) / 180),
  log: Math.log10,
  ln: Math.log,
};
const CONSTANTS = { pi: Math.PI, e: Math.E };

class SumError extends Error {}

function tokenize(text) {
  const out = [];
  const re = /\s*(\d+(?:\.\d+)?|\.\d+|[a-z]+|[+\-*/%^()]|\S)/gy;
  let m;
  while ((m = re.exec(text))) out.push(m[1]);
  return out;
}

function evaluate(tokens) {
  let i = 0;
  const peek = () => tokens[i];
  const next = () => tokens[i++];
  const startsValue = (t) => t !== undefined && (/^[\d.]/.test(t) || t === '(' || t === '-' || /^[a-z]/.test(t));

  function expr() {
    let value = term();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const right = term();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  }

  function term() {
    let value = unary();
    while (peek() === '*' || peek() === '/' || (peek() === '%' && startsValue(tokens[i + 1]))) {
      const op = next();
      const right = unary();
      if (op === '*') value *= right;
      else if (op === '/') {
        if (right === 0) throw new SumError('That divides by zero.');
        value /= right;
      } else {
        if (right === 0) throw new SumError('That divides by zero.');
        value %= right;
      }
    }
    return value;
  }

  function unary() {
    if (peek() === '-') {
      next();
      return -unary();
    }
    if (peek() === '+') {
      next();
      return unary();
    }
    return power();
  }

  function power() {
    let base = atom();
    // "15%" on its own means fifteen hundredths
    while (peek() === '%' && !startsValue(tokens[i + 1])) {
      next();
      base /= 100;
    }
    if (peek() === '^') {
      next();
      return Math.pow(base, unary());
    }
    return base;
  }

  function atom() {
    const t = next();
    if (t === undefined) throw new SumError('That sum is missing a number.');
    if (/^[\d.]/.test(t)) return Number(t);
    if (t === '(') {
      const value = expr();
      if (next() !== ')') throw new SumError('Those brackets do not match.');
      return value;
    }
    if (/^[a-z]+$/.test(t)) {
      if (t in CONSTANTS) return CONSTANTS[t];
      if (t in FUNCTIONS) {
        if (peek() === '(' || /^[\d.]/.test(peek() || '')) return FUNCTIONS[t](atom());
        throw new SumError('"' + t + '" needs a number after it.');
      }
      throw new SumError('I do not know "' + t + '" in a sum, so I will not guess.');
    }
    if (t === ')') throw new SumError('Those brackets do not match.');
    throw new SumError('That sum is missing a number.');
  }

  const value = expr();
  if (i < tokens.length) {
    throw new SumError(
      tokens[i] === ')' ? 'Those brackets do not match.' : 'I could not follow that sum past "' + tokens[i] + '".'
    );
  }
  return value;
}

export function calculate(source) {
  let text = String(source || '').toLowerCase().replace(/,/g, '');
  text = text.replace(/\b(square root|sqrt) of\s+(\d+(?:\.\d+)?)/g, 'sqrt($2)');
  for (const [re, to] of WORDS) text = text.replace(re, to);
  text = text.replace(/\bsquare root\b/g, 'sqrt').replace(/[?=\s]+$/g, '').trim();
  if (!text) return { ok: false, error: 'There was no sum in that.' };

  const tokens = tokenize(text);
  if (!tokens.some((t) => /^[\d.]/.test(t))) return { ok: false, error: 'There was no sum in that.' };

  try {
    const value = evaluate(tokens);
    if (!Number.isFinite(value)) return { ok: false, error: 'That sum did not come out.' };
    return { ok: true, value, display: formatNumber(value) };
  } catch (e) {
    if (e instanceof SumError) return { ok: false, error: e.message };
    return { ok: false, error: 'That sum did not come out.' };
  }
}

export function formatNumber(value) {
  const rounded = Math.round(value * 1e6) / 1e6;
  const [whole, fraction] = String(rounded).split('.');
  const spaced = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? spaced + '.' + fraction : spaced;
}
