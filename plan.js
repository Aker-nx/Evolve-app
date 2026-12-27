/* From what was asked to what it will do: the steps, in order. */

import { contentTokens } from './text.js';
import { SYNONYMS } from './lexicon.js';

export function expandQuery(query) {
  const words = contentTokens(query);
  const out = [];
  for (const word of words) {
    const syn = SYNONYMS[word] || word;
    if (!out.includes(syn)) out.push(syn);
  }
  return out.join(' ');
}

const VAGUE = new Set(['that', 'it', 'this', 'that one', 'this one', 'them', 'those']);

const ORDINALS = {
  first: 0,
  '1': 0,
  one: 0,
  top: 0,
  best: 0,
  that: 0,
  this: 0,
  it: 0,
  second: 1,
  '2': 1,
  next: 1,
  third: 2,
  '3': 2,
};

function hitFromLast(state, phrase) {
  const hits = (state.runtime && state.runtime.lastHits) || [];
  if (!hits.length) return '';
  const words = String(phrase || '').toLowerCase().split(/\s+/);
  for (const word of words) {
    if (ORDINALS[word] !== undefined && hits[ORDINALS[word]]) return hits[ORDINALS[word]].url;
  }
  return '';
}

export function planTurn(frames, ctx) {
  const state = ctx.state;
  const steps = [];
  const first = frames[0] || { intent: 'empty' };
  let kind = first.intent;
  let ask = '';
  let guessed = false;

  const query = expandQuery(first.query || first.topic || '');

  switch (first.intent) {
    case 'search': {
      if (!query) {
        ask = 'What should I look up?';
        kind = 'ask';
        break;
      }
      steps.push({ action: 'web_search', args: { query }, label: query });
      break;
    }

    case 'read': {
      if (first.url) {
        steps.push({ action: 'open_url', args: { url: first.url, query: query || first.url }, label: first.url });
        break;
      }
      const chosen = hitFromLast(state, first.query);
      if (chosen) {
        steps.push({ action: 'open_url', args: { url: chosen, query: '' }, label: chosen });
        break;
      }
      if (!query) {
        ask = 'Which page should I read? Give me a link or a subject.';
        kind = 'ask';
        break;
      }
      steps.push({ action: 'web_search', args: { query }, label: query });
      steps.push({ action: 'open_url', args: { from: 'best', query }, label: 'reading the best result' });
      break;
    }

    case 'compare': {
      const parts = (first.parts || []).map(expandQuery).filter(Boolean);
      if (parts.length < 2) {
        ask = 'Which two things should I compare?';
        kind = 'ask';
        break;
      }
      steps.push({ action: 'web_search', args: { query: parts[0], slot: 'a' }, label: parts[0] });
      steps.push({ action: 'web_search', args: { query: parts[1], slot: 'b' }, label: parts[1] });
      break;
    }

    case 'remember': {
      const text = String(first.text || '').trim();
      if (!text || VAGUE.has(text.toLowerCase())) {
        if (ctx.lastPage) {
          steps.push({ action: 'remember', args: { from: 'lastPage' } });
          kind = 'rememberlast';
        } else if (ctx.lastAnswer && !/^(Yes\?|Nothing came back|I took that|I could not|I do not know|Then tell me|Stopped|Which |What should|Kept:|Good\.|Hello|Good (morning|afternoon|evening))/.test(ctx.lastAnswer)) {
          steps.push({ action: 'remember', args: { text: ctx.lastAnswer } });
          kind = 'rememberlast';
        } else {
          ask = 'What should I remember?';
          kind = 'ask';
        }
        break;
      }
      steps.push({ action: 'remember', args: { text, kind: 'fact' } });
      break;
    }

    case 'recall': {
      if (!query) {
        ask = 'What should I look for in what I know?';
        kind = 'ask';
        break;
      }
      steps.push({ action: 'recall', args: { query }, label: query });
      break;
    }

    case 'forget': {
      if (!query) {
        ask = 'Which memory should I drop?';
        kind = 'ask';
        break;
      }
      steps.push({ action: 'forget', args: { query }, label: query });
      break;
    }

    case 'goal': {
      const topic = String(first.topic || first.query || '').trim();
      if (!topic) {
        ask = 'What should I work on?';
        kind = 'ask';
        break;
      }
      steps.push({ action: 'set_goal', args: { text: topic } });
      steps.push({ action: 'web_search', args: { query: expandQuery(topic) }, label: expandQuery(topic) });
      break;
    }

    case 'math': {
      steps.push({ action: 'math', args: { expression: first.expression || first.query || '' } });
      break;
    }

    case 'summarize': {
      steps.push({ action: 'summary', args: { mode: 'short' } });
      break;
    }

    case 'expand': {
      steps.push({ action: 'summary', args: { mode: 'long' } });
      break;
    }

    case 'rename': {
      if (!first.name) {
        ask = 'What should I be called?';
        kind = 'ask';
        break;
      }
      steps.push({ action: 'rename', args: { name: first.name } });
      break;
    }

    case 'teach': {
      if (!first.pattern || !first.action) {
        ask = 'Say it like this: when I say X you should Y.';
        kind = 'ask';
        break;
      }
      steps.push({ action: 'teach', args: { pattern: first.pattern, action: first.action } });
      break;
    }

    case 'tool': {
      if (!first.request) {
        ask = 'What should the tool do? For example: make a tool that pulls the numbers off a page.';
        kind = 'ask';
        break;
      }
      steps.push({ action: 'make_tool', args: { request: first.request } });
      break;
    }

    case 'runTool': {
      steps.push({ action: 'run_tool', args: { name: first.name, input: first.input } });
      break;
    }

    case 'again': {
      const last = state.runtime.lastText;
      if (last) {
        steps.push({ action: 'web_search', args: { query: expandQuery(last) } });
      } else {
        ask = 'What should I do again?';
        kind = 'ask';
      }
      break;
    }

    case 'unknown': {
      if (!query) {
        ask = 'I did not catch that. Ask me to look something up, remember something, or do a sum.';
        kind = 'ask';
        break;
      }
      steps.push({ action: 'web_search', args: { query }, label: query });
      kind = 'search';
      guessed = true;
      break;
    }

    case 'empty': {
      ask = 'Yes? Tell me something to look up.';
      kind = 'ask';
      break;
    }

    default:
      break;
  }

  // a second clause can add work: keep it, or set another goal
  for (const frame of frames.slice(1)) {
    if (frame.intent === 'remember') {
      const text = String(frame.text || '').trim();
      if (!text || VAGUE.has(text.toLowerCase())) steps.push({ action: 'remember', args: { from: 'previous' } });
      else steps.push({ action: 'remember', args: { text, kind: 'fact' } });
    } else if (frame.intent === 'goal') {
      steps.push({ action: 'set_goal', args: { text: frame.topic || frame.query } });
    } else if (frame.intent === 'search' && !steps.some((step) => step.action === 'web_search')) {
      steps.push({ action: 'web_search', args: { query: expandQuery(frame.query) } });
    }
    if (steps.length >= 4) break;
  }

  return { kind, steps: steps.slice(0, 4), ask, guessed, first, query };
}
