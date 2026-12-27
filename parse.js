/* Understanding a sentence: what is being asked, and about what.
   Rules it wrote itself are tried first, then the phrasings it ships with,
   then a best guess that turns a bare phrase into a search. */

import { contentTokens, contentStems, extractUrl, normalize, stem, tokens, dice } from './text.js';
import { PATTERNS, POLITE_HEAD, POLITE_TAIL } from './lexicon.js';

function sameWord(a, b) {
  return a === b || stem(a) === stem(b) || dice(a, b) > 0.82;
}

function stripHead(list) {
  const out = list.slice();
  while (out.length && POLITE_HEAD.includes(out[0])) out.shift();
  return out;
}

function stripTail(list) {
  const out = list.slice();
  let changed = true;
  while (changed && out.length) {
    changed = false;
    for (const tail of POLITE_TAIL) {
      const parts = tail.split(' ');
      if (parts.length === 1 && out[out.length - 1] === parts[0]) {
        out.pop();
        changed = true;
      } else if (parts.length > 1 && out.slice(-parts.length).join(' ') === tail) {
        out.splice(-parts.length);
        changed = true;
      }
    }
  }
  return out;
}

function matchTokens(q, patternTokens) {
  if (!patternTokens.length || !q.length) return null;
  let qi = 0;
  let restStart = -1;
  for (let pi = 0; pi < patternTokens.length; pi++) {
    const pt = patternTokens[pi];
    if (pt === '*') {
      if (restStart < 0) restStart = qi;
      qi = q.length;
      continue;
    }
    const window = pi === 0 ? 1 : 3;
    let found = -1;
    for (let k = qi; k < Math.min(q.length, qi + window); k++) {
      if (sameWord(q[k], pt)) {
        found = k;
        break;
      }
    }
    if (found < 0) return null;
    qi = found + 1;
  }
  if (restStart < 0) restStart = qi;
  return { restStart };
}

function afterWord(raw, words) {
  const re = new RegExp('\\b(?:' + words.join('|') + ')\\b\\s*(?:that)?\\s*', 'i');
  const m = raw.match(re);
  if (!m) return '';
  return raw.slice(m.index + m[0].length).trim().replace(/^["'“](.*)["'”]$/, '$1');
}

function looksMath(raw) {
  const text = String(raw || '');
  if (!/\d/.test(text)) return false;
  const operators = text.match(/[+\-*/×÷^%]|\b(plus|minus|times|divided by|percent of|squared|cubed)\b/gi);
  return !!operators;
}

function special(raw) {
  const teach = raw.match(/^\s*when i (?:say|type|write)\s+(.+?)\s*,?\s+(?:you should|you must|do|then)\s+(.+)$/i);
  if (teach) {
    return {
      intent: 'teach',
      pattern: teach[1].replace(/["'“”]/g, '').trim(),
      action: teach[2].replace(/["'“”]/g, '').trim(),
      confidence: 0.9,
    };
  }
  const means = raw.match(/^\s*learn that\s+(.+?)\s+means\s+(.+)$/i);
  if (means) {
    return {
      intent: 'teach',
      pattern: means[1].replace(/["'“”]/g, '').trim(),
      action: 'look up ' + means[2].replace(/["'“”]/g, '').trim(),
      confidence: 0.9,
    };
  }

  if (/^\s*(make|write|build|give)\b.*\btool\b/i.test(raw)) {
    return { intent: 'tool', request: afterWord(raw, ['tool']), confidence: 0.85 };
  }

  const task = raw.match(/^\s*(?:make a task|start a task|set a task|task|do this)\b\s*[:\-]?\s*(.+)$/i);
  if (task) return { intent: 'task', request: task[1].trim(), confidence: 0.9 };

  if (/^\s*(?:show |list |see |what are )?(?:my |your |the |open )?tasks\s*[?.!]*\s*$/i.test(raw)) {
    return { intent: 'tasks', confidence: 0.9 };
  }

  const rename =
    raw.match(/^\s*(?:change )?your name is\s+(.+)$/i) ||
    raw.match(/^\s*call yourself\s+(.+)$/i) ||
    raw.match(/^\s*(?:rename yourself(?: to)?|i(?:'ll| will)? call you|from now on(?:,)? you are(?: called)?|your new name is)\s+(.+)$/i);
  if (rename) return { intent: 'rename', name: rename[1].trim(), confidence: 0.9 };

  const runTool = raw.match(/^\s*use (?:your )?tool\s+([a-z0-9_]+)\s*(?:on|for|with)?\s*(.*)$/i);
  if (runTool) {
    return {
      intent: 'runTool',
      name: runTool[1].toLowerCase().replace(/[^\w]/g, ''),
      input: runTool[2].trim(),
      confidence: 0.9,
    };
  }

  const compare = raw.match(/^\s*(?:compare|difference between|which is better,?)\s+(.+)$/i);
  if (compare) {
    const parts = compare[1].split(/\s+(?:vs\.?|versus|or|and)\s+/i).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) return { intent: 'compare', parts: parts.slice(0, 2), confidence: 0.85 };
  }

  return null;
}

function splitClauses(raw) {
  const rough = raw
    .split(/\s*(?:;\s*|\.\s+|\s+and then\s+|\s+then\s+|\s+and\s+)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean);

  const out = [];
  for (const part of rough) {
    if (!out.length) {
      out.push(part);
      continue;
    }
    // only a clause that starts a new request stands on its own
    if (/^(search|find|look|open|read|remember|note|keep|save|store|forget|work on|study|learn about|set a goal|tell me|compare)\b/i.test(part)) {
      out.push(part);
      if (out.length >= 3) break;
    } else {
      out[out.length - 1] += ' and ' + part;
    }
  }
  return out;
}

function parseClause(raw, pageUrl) {
  const text = String(raw || '').trim();
  if (!text) return null;

  const toks = stripHead(tokens(text));
  if (!toks.length) return null;
  const bodyTokens = stripTail(toks);
  const body = bodyTokens.join(' ');
  const url = pageUrl || extractUrl(text);

  if (looksMath(text)) {
    const expression = text
      .replace(/^["'\s]*(?:what is|how much is|calculate|compute|work out)\s+/i, '')
      .replace(/[?.!]+$/, '')
      .trim();
    return { intent: 'math', expression, query: expression, confidence: 0.92, original: text };
  }

  const specialFrame = special(text);
  if (specialFrame) return { ...specialFrame, original: text, url };

  let best = null;
  for (const entry of PATTERNS) {
    const patternTokens = entry.pattern.split(' ');
    const match = matchTokens(bodyTokens, patternTokens);
    if (!match) continue;
    const fixed = patternTokens.filter((t) => t !== '*').length;
    const confidence = Math.min(0.95, 0.4 + fixed * 0.13 + (entry.pattern.includes('*') ? 0.08 : 0));
    if (!best || confidence > best.confidence) best = { entry, match, confidence };
  }

  if (!best) {
    const words = contentStems(text);
    return {
      intent: words.length ? 'unknown' : 'empty',
      words,
      query: contentTokens(text).join(' '),
      confidence: words.length ? 0.25 : 0,
      original: text,
      url,
    };
  }

  const { entry, match, confidence } = best;
  const tail = bodyTokens.slice(match.restStart).join(' ').trim();
  const frame = { intent: entry.intent, confidence, original: text, matched: entry.pattern };

  switch (entry.intent) {
    case 'search':
      frame.query = tail;
      break;
    case 'read':
      frame.query = tail;
      frame.url = /^https?:\/\//i.test(url) ? url : '';
      break;
    case 'remember':
      frame.text = afterWord(text, ['remember', 'note', 'keep']) || tail;
      break;
    case 'recall':
      frame.query = tail;
      break;
    case 'forget':
      frame.query = tail;
      break;
    case 'goal':
      frame.topic = afterWord(text, ['your goal is', 'work on', 'study', 'learn about']) || tail;
      break;
    case 'math':
      frame.expression = tail || text;
      break;
    default:
      break;
  }

  return frame;
}

function matchRule(raw, rules) {
  const bodyTokens = stripHead(tokens(raw));
  for (const rule of rules || []) {
    if (!rule || !rule.pattern) continue;
    const patternTokens = tokens(rule.pattern);
    if (!patternTokens.length) continue;
    const match = matchTokens(bodyTokens, patternTokens);
    if (!match) continue;
    const tail = bodyTokens.slice(match.restStart).join(' ').trim();
    const intent = rule.intent || 'search';
    const frame = { intent, confidence: 0.8, original: raw, rule: rule.id, matched: rule.pattern };
    if (intent === 'search' || intent === 'read' || intent === 'recall') frame.query = tail;
    if (intent === 'read') frame.url = '';
    if (intent === 'goal') frame.topic = tail;
    rule.uses = (rule.uses || 0) + 1;
    return frame;
  }
  return null;
}

export function parse(rawText, rules) {
  const raw = String(rawText == null ? '' : rawText).trim();
  if (!raw) return { frames: [], unknown: [] };

  const ruleFrame = matchRule(raw, rules);
  if (ruleFrame) return { frames: [ruleFrame], unknown: [], url: extractUrl(raw) };

  const url = extractUrl(raw);
  const frames = [];
  const unknown = [];

  for (const clause of splitClauses(raw)) {
    const frame = parseClause(clause, url);
    if (!frame) continue;
    frames.push(frame);
    if (frame.intent === 'unknown') unknown.push(...(frame.words || []));
    if (frames.length >= 3) break;
  }

  if (!frames.length) {
    frames.push({ intent: 'empty', query: contentTokens(raw).join(' '), confidence: 0 });
  }

  return { frames, unknown: [...new Set(unknown)], url };
}

export function looksLikeFeedback(raw) {
  const s = normalize(raw);
  return /^(no|nope|wrong|not that|that is wrong|that is not it|not what i meant|yes|yeah|yep|correct|exactly|right|perfect|thanks|thank you)\b/.test(s);
}

export function feedbackKind(raw) {
  const s = normalize(raw);
  if (/^(no|nope|wrong|not that|that is wrong|that is not it|not what i meant)\b/.test(s)) return 'no';
  if (/^(yes|yeah|yep|correct|exactly|right|perfect)\b/.test(s)) return 'yes';
  return 'thanks';
}
