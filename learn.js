/* Learning: what it takes from a turn and keeps for the next one.

   It watches what it understood and what it did not, adds words it has met,
   ties words to the pages they appeared on, and turns a phrasing it had to guess
   at twice into a rule of its own. That is its own code changing itself. */

import { uid } from './store.js';
import { contentStems, contentTokens, normalize, quote, stem, tokens } from './text.js';
import { RECIPES } from './lexicon.js';
import { remember } from './memory.js';

function cap(list, max) {
  return list.length > max ? list.slice(0, max) : list;
}

export function observe(state, turn) {
  const text = String(turn.text || '').trim();
  if (!text) return null;

  const page = (turn.outcomes || []).map((out) => out.data && out.data.page).find(Boolean);
  const hits = (turn.outcomes || []).map((out) => out.data && out.data.hits).find(Boolean) || [];

  const trace = {
    id: uid('trace'),
    at: Date.now(),
    text: quote(text, 200),
    kind: turn.kind || 'unknown',
    guessed: !!turn.guessed,
    ok: !!turn.ok,
    feedback: '',
  };
  state.traces.unshift(trace);
  state.traces = cap(state.traces, 200);

  if (!state.strategies[trace.kind]) state.strategies[trace.kind] = { n: 0, ok: 0 };
  state.strategies[trace.kind].n++;
  if (trace.ok) state.strategies[trace.kind].ok++;

  // words it has met, and where it met them
  const met = contentStems(text);
  for (const word of met) {
    if (!word || word.length < 3) continue;
    const entry = state.lexicon[word] || { n: 0, at: 0, pages: 0 };
    entry.n++;
    entry.at = Date.now();
    state.lexicon[word] = entry;
  }

  if (page) {
    for (const word of contentStems(page.title + ' ' + page.text.slice(0, 2500))) {
      if (!word || word.length < 4) continue;
      const entry = state.lexicon[word] || { n: 0, at: 0, pages: 0 };
      entry.pages = (entry.pages || 0) + 1;
      entry.at = Date.now();
      state.lexicon[word] = entry;
    }
    for (const word of met) {
      if (!word || word.length < 4) continue;
      const list = state.links[word] || [];
      if (!list.some((item) => item.url === page.url)) {
        list.unshift({ url: page.url, title: quote(page.title || page.url, 80), at: Date.now() });
        state.links[word] = cap(list, 5);
      }
    }
  }

  if (hits.length) {
    for (const word of met) {
      if (!word || word.length < 4) continue;
      const list = state.links[word] || [];
      for (const hit of hits.slice(0, 2)) {
        if (list.some((item) => item.url === hit.url)) continue;
        list.unshift({ url: hit.url, title: quote(hit.title || hit.url, 80), at: Date.now() });
      }
      state.links[word] = cap(list, 5);
    }
  }

  return trace;
}

export function feedback(state, kind) {
  const last = state.traces[0];
  if (!last) return;
  last.feedback = kind;
  if (kind === 'no') {
    last.ok = false;
    if (state.strategies[last.kind] && state.strategies[last.kind].n > 0) {
      state.strategies[last.kind].n++;
    }
  } else {
    last.ok = true;
    if (state.strategies[last.kind]) state.strategies[last.kind].ok++;
  }
}

export function addRule(state, { pattern, action, intent }) {
  const cleanPattern = normalize(pattern).replace(/["'“”]/g, '').trim();
  const cleanAction = String(action || '').trim();
  if (!cleanPattern || cleanPattern.replace(/[^a-z]/g, '').length < 2) {
    return { ok: false, error: 'The phrasing needs at least two letters.' };
  }
  if (tokens(cleanPattern).length > 7) {
    return { ok: false, error: 'That phrasing is too long. Keep it to a few words.' };
  }

  const existing = state.rules.find((rule) => rule.pattern === cleanPattern);
  const rule = existing || { id: uid('rule'), pattern: cleanPattern, intent: 'search', at: Date.now(), uses: 0 };
  rule.intent = intent || rule.intent || 'search';
  rule.action = cleanAction || rule.action || '';
  if (!existing) state.rules.unshift(rule);
  state.rules = cap(state.rules, 60);
  state.stats.rulesLearned = (state.stats.rulesLearned || 0) + 1;
  return { ok: true, rule, replaced: !!existing };
}

export function removeRule(state, id) {
  const before = state.rules.length;
  state.rules = state.rules.filter((rule) => rule.id !== id);
  return state.rules.length < before;
}

/* It assembles a tool out of the blocks it has. Each block is real code that
   calls its own readers and returns a string. */

export function composeTool(state, request) {
  const words = contentTokens(request).map(stem);
  if (!words.length) return { ok: false, error: 'Tell me what the tool should do.' };

  let best = null;
  for (const recipe of RECIPES) {
    let score = 0;
    for (const key of recipe.keys) {
      const stemmed = stem(key);
      if (words.includes(stemmed)) score += 2;
      else if (words.some((word) => word.startsWith(stemmed) || stemmed.startsWith(word))) score += 1;
    }
    if (score > 0 && (!best || score > best.score)) best = { recipe, score };
  }

  if (!best) {
    return {
      ok: false,
      error:
        'I have no block for that yet. I can build tools that: read a page and give its title, its links, its numbers, its dates, a summary, or a word count; or search and list what came back.',
    };
  }

  const recipe = best.recipe;
  let name = recipe.name;
  let n = 2;
  while (state.skills.some((skill) => skill.name === name && skill.recipe !== recipe.id)) {
    name = recipe.name + '_' + n;
    n++;
  }

  const existing = state.skills.find((skill) => skill.recipe === recipe.id);
  const code = String(recipe.code || '').trim();

  if (existing) {
    existing.code = code;
    existing.description = recipe.description;
    existing.updatedAt = Date.now();
    existing.lastError = '';
    return { ok: true, name: existing.name, description: existing.description, replaced: true, code };
  }

  const skill = {
    id: uid('skill'),
    name,
    description: recipe.description,
    code,
    recipe: recipe.id,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    runs: 0,
    lastError: '',
  };
  state.skills.unshift(skill);
  state.stats.toolsMade = (state.stats.toolsMade || 0) + 1;
  return { ok: true, name, description: recipe.description, replaced: false, code };
}

/* The learning it does between turns: promote a guessed phrasing it met twice
   into a rule, tidy the lexicon, and note what it now knows. */

export function consolidate(state) {
  let promoted = 0;

  const guessed = state.traces.filter((trace) => trace.guessed && trace.ok && trace.feedback !== 'no');
  const counts = new Map();
  for (const trace of guessed) {
    const key = normalize(trace.text);
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  for (const [phrase, count] of counts) {
    if (count < 2) continue;
    const words = tokens(phrase);
    if (words.length < 2) continue;
    const pattern = words.length <= 3 ? words.join(' ') : words.slice(0, Math.min(3, words.length - 1)).join(' ') + ' *';
    if (state.rules.some((rule) => rule.pattern === pattern)) continue;
    if (state.rules.length >= 60) break;
    state.rules.unshift({
      id: uid('rule'),
      pattern,
      intent: 'search',
      action: 'look up ' + words.join(' '),
      at: Date.now(),
      uses: 0,
      learned: true,
    });
    promoted++;
  }

  // a word it has met many times stays, one it met once long ago fades
  const words = Object.entries(state.lexicon);
  if (words.length > 600) {
    words.sort((a, b) => b[1].n - a[1].n || (b[1].at || 0) - (a[1].at || 0));
    state.lexicon = Object.fromEntries(words.slice(0, 600));
  }

  state.traces = cap(state.traces, 200);
  for (const word of Object.keys(state.links)) {
    state.links[word] = cap(state.links[word], 5);
    if (!state.links[word].length) delete state.links[word];
  }

  // a phrasing it kept getting wrong becomes a lesson it can read back
  const wrong = state.traces.filter((trace) => trace.feedback === 'no').slice(0, 2);
  for (const trace of wrong) {
    remember(state, {
      text: 'I got this wrong once: "' + quote(trace.text, 90) + '" — I should ask what was meant instead of guessing.',
      kind: 'lesson',
      source: 'itself',
    });
  }

  return {
    promoted,
    rules: state.rules.length,
    words: Object.keys(state.lexicon).length,
    traces: state.traces.length,
  };
}

export function learned(state) {
  return {
    rules: state.rules.length,
    words: Object.keys(state.lexicon).length,
    traces: state.traces.length,
    tools: state.skills.length,
  };
}
