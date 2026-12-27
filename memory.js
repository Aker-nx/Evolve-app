/* Memory: what the agent keeps between turns and between cycles. */

import { uid } from './store.js';

const MAX_ITEMS = 400;

export function remember(state, { text, kind = 'fact', tags = [], source = '' } = {}) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return { ok: false, error: 'Nothing to remember.' };

  const dupe = state.memory.find((m) => m.text.toLowerCase() === clean.toLowerCase());
  if (dupe) {
    dupe.strength = Math.min(9, (dupe.strength || 1) + 1);
    dupe.at = Date.now();
    return { ok: true, item: dupe, repeated: true };
  }

  const item = {
    id: uid('mem'),
    text: clean.slice(0, 600),
    kind: ['fact', 'lesson', 'note'].includes(kind) ? kind : 'fact',
    tags: (Array.isArray(tags) ? tags : []).slice(0, 6).map((t) => String(t).slice(0, 24)),
    source: String(source || '').slice(0, 200),
    strength: 1,
    at: Date.now(),
  };
  state.memory.push(item);

  if (state.memory.length > MAX_ITEMS) {
    state.memory.sort((a, b) => strength(b) - strength(a));
    const keep = state.memory.slice(0, MAX_ITEMS - 1);
    if (!keep.includes(item)) keep.push(item);
    state.memory = keep;
  }
  return { ok: true, item };
}

function strength(m) {
  const ageDays = (Date.now() - (m.at || 0)) / 86400000;
  return (m.strength || 1) * 2 - Math.min(6, ageDays);
}

export function recall(state, query, limit = 12) {
  const words = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
  if (!words.length) return [];
  return state.memory
    .map((m) => {
      const hay = (m.text + ' ' + (m.tags || []).join(' ') + ' ' + m.kind).toLowerCase();
      let score = 0;
      for (const w of words) if (hay.includes(w)) score += 2;
      if (score) score += (m.strength || 1) * 0.2;
      return { m, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.m);
}

export function strongest(state, limit = 30) {
  return state.memory
    .slice()
    .sort((a, b) => strength(b) - strength(a))
    .slice(0, limit);
}

export function forget(state, idOrText) {
  const needle = String(idOrText || '').trim();
  const i = state.memory.findIndex((m) => m.id === needle || m.text.toLowerCase().includes(needle.toLowerCase()));
  if (i < 0) return { ok: false, error: 'No memory matches that.' };
  const [gone] = state.memory.splice(i, 1);
  return { ok: true, item: gone };
}
