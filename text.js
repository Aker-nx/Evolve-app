/* The words themselves: normalizing, stemming, splitting into sentences,
   ranking sentences against a question, and pulling numbers, links and
   expressions out of text. Everything here is plain code on this phone. */

export const STOP = new Set(
  ('a an the and or but if then than that this these those is are was were be been being am do does did doing done ' +
    'have has had having of in on at to for from with by as it its i you your you he she we they them me my our their ' +
    'about into over under again more most some any no not can could should would will would just so too very much many ' +
    'what which who whom whose when where why how there here also own same only s t don now up out off down while during ' +
    'before after above below between through because since until both each few other such nor own than too via per')
    .split(/\s+/)
);

const CONTRACTIONS = [
  [/what's/gi, 'what is'],
  [/that's/gi, 'that is'],
  [/it's/gi, 'it is'],
  [/here's/gi, 'here is'],
  [/there's/gi, 'there is'],
  [/\blet's\b/gi, 'let us'],
  [/can't/gi, 'can not'],
  [/won't/gi, 'will not'],
  [/(\w+)n't\b/gi, '$1 not'],
  [/i'm/gi, 'i am'],
  [/(\w+)'re\b/gi, '$1 are'],
  [/(\w+)'ve\b/gi, '$1 have'],
  [/(\w+)'ll\b/gi, '$1 will'],
  [/(\w+)'s\b/gi, '$1'],
];

export function normalize(text) {
  let s = String(text == null ? '' : text).toLowerCase();
  s = s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
  for (const [re, to] of CONTRACTIONS) s = s.replace(re, to);
  return s.replace(/\s+/g, ' ').trim();
}

export function tokens(text) {
  return normalize(text)
    .replace(/[^a-z0-9.+#]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[.+#]+|[.+#]+$/g, ''))
    .filter(Boolean);
}

export function stem(word) {
  let w = String(word || '').toLowerCase();
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.endsWith('ingly')) w = w.slice(0, -6);
  else if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3);
  else if (w.endsWith('edly')) w = w.slice(0, -4);
  else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith('ly') && w.length > 4) w = w.slice(0, -2);
  if (/([bdfglmnprt])\1$/.test(w)) w = w.slice(0, -1);
  if (w.endsWith('e') && w.length > 4) w = w.slice(0, -1);
  return w;
}

export function stems(words) {
  return words.map(stem);
}

export function contentTokens(text) {
  return tokens(text).filter((t) => t.length > 1 && !STOP.has(t));
}

export function contentStems(text) {
  return contentTokens(text).map(stem);
}

export function bag(words) {
  const map = new Map();
  for (const w of words) map.set(w, (map.get(w) || 0) + 1);
  return map;
}

export function bigrams(word) {
  const s = ' ' + String(word || '') + ' ';
  const out = [];
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
  return out;
}

export function dice(a, b) {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.length || !B.length) return 0;
  const pool = new Map();
  for (const g of B) pool.set(g, (pool.get(g) || 0) + 1);
  let hits = 0;
  for (const g of A) {
    const left = pool.get(g) || 0;
    if (left > 0) {
      hits++;
      pool.set(g, left - 1);
    }
  }
  return (2 * hits) / (A.length + B.length);
}

export function extractUrl(raw) {
  const text = String(raw || '');
  const withScheme = text.match(/https?:\/\/[^\s<>"')]+/i);
  if (withScheme) return withScheme[0].replace(/[),.;]+$/, '');
  const bare = text.match(/\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|ai|dev|app|co|uk|de|fr|edu|gov|info|wiki|news|me|tv|xyz)(?:\/[^\s<>"')]*)?/i);
  return bare ? 'https://' + bare[0].replace(/[),.;]+$/, '') : '';
}

export function titleFromUrl(url) {
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
    return decodeURIComponent(last).replace(/[_-]+/g, ' ').replace(/\.[a-z]+$/i, '').trim();
  } catch {
    return String(url || '');
  }
}

export function prettyHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return String(url || '');
  }
}

export function sentences(text, limit = 400) {
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/([.!?])(?=[A-Z])/g, '$1 ')
    .trim();
  if (!clean) return [];
  const parts = clean.split(/(?<=[.!?])\s+/);
  const out = [];
  for (const part of parts) {
    const s = part.trim();
    if (s.length < 30 || s.length > 700) continue;
    if (/^(see also|references|external links|contents|navigation|jump to)/i.test(s)) continue;
    if ((s.match(/[a-z]/gi) || []).length < s.length * 0.5) continue;
    out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}

export function rankSentences(list, queryStems, limit = 3) {
  const wanted = new Set((queryStems || []).filter((s) => s.length > 2));
  return list
    .map((text, index) => {
      const words = new Set(stems(contentTokens(text)));
      let hits = 0;
      for (const w of wanted) if (words.has(w)) hits++;
      const position = Math.max(0, 1 - index / 24);
      const numbers = (text.match(/\d/g) || []).length ? 0.35 : 0;
      return { text, score: hits * 2 + position + numbers };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.text);
}

export function extractNumbers(text) {
  const out = [];
  const re = /([-+]?\$?\d[\d,]*(?:\.\d+)?)\s*(%|percent|k\b|m\b|bn\b|billion|million|thousand)?/gi;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const raw = m[0].trim();
    const unit = (m[2] || '').toLowerCase();
    let value = Number(String(m[1]).replace(/[$,]/g, ''));
    if (!Number.isFinite(value)) continue;
    if (unit === 'k') value *= 1000;
    if (unit === 'm' || unit === 'million') value *= 1e6;
    if (unit === 'bn' || unit === 'billion') value *= 1e9;
    if (unit === 'thousand') value *= 1000;
    out.push({ value, raw, unit, money: /\$|price|cost|usd|eur|gbp/i.test(raw + ' ' + unit) });
  }
  return out;
}

export function quote(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(' '));
  return (stop > max * 0.5 ? cut.slice(0, stop) : cut).trim() + '…';
}

export function hash(text) {
  let h = 2166136261;
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function pick(list, seed) {
  if (!list.length) return '';
  return list[hash(seed) % list.length];
}

export function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

export function listWords(words, conj = 'or') {
  const clean = words.filter(Boolean);
  if (clean.length <= 1) return clean[0] || '';
  return clean.slice(0, -1).join(', ') + ' ' + conj + ' ' + clean[clean.length - 1];
}
