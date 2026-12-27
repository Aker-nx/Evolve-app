/* Everything it is, in one object on this phone: what it knows, what it has
   learned about language, the rules it wrote, the pages it read, its log.
   No server, no account, no model service: this object is its whole mind. */

const KEY = 'evolve.state.v3';
const listeners = new Set();
let saveTimer = null;

export function uid(prefix = 'id') {
  return prefix + '_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
}

export const DEFAULTS = {
  settings: {
    maxResults: 5,
    autonomy: { enabled: true },
    desktopSpeed: 'normal',
  },
  self: {
    name: 'Evolve',
    version: 1,
    persona:
      'I am a mind made of rules, memory and reading. I keep what I learn, I say only what I can back with a page or a count, and I change my own code when my code is wrong.',
    directives: '',
  },
  memory: [],
  goals: [],
  skills: [],
  rules: [],
  lexicon: {},
  traces: [],
  strategies: {},
  links: {},
  pages: [],
  journal: [],
  messages: [],
  frontier: [],
  seen: [],
  tasks: [],
  questions: [],
  computer: { cwd: '/home', files: {}, history: [], output: [], screen: 'ready' },
  runtime: { ticks: 0, rotation: 0, qRotation: 0, lastUserAt: 0, lastStep: '', paused: 0, control: 'agent' },
  stats: { turns: 0, cycles: 0, pagesRead: 0, searches: 0, rulesLearned: 0, toolsMade: 0, tasksDone: 0 },
};

function isObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function merge(base, over) {
  if (!isObj(over)) return over === undefined ? base : over;
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const k of Object.keys(over)) {
    const v = over[k];
    if (v === undefined) continue;
    out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : v;
  }
  return out;
}

function readSaved() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
}

export const state = merge(JSON.parse(JSON.stringify(DEFAULTS)), readSaved() || {});

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  for (const fn of listeners) {
    try {
      fn(state);
    } catch (e) {
      console.error(e);
    }
  }
}

export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 180);
  notify();
}

export function saveNow() {
  clearTimeout(saveTimer);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    console.error('could not save', e);
  }
}

export function resetState() {
  const fresh = JSON.parse(JSON.stringify(DEFAULTS));
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, fresh);
  saveNow();
  notify();
}

export function exportState() {
  return JSON.stringify(state, null, 2);
}

/* A phone can close or freeze the page at any moment. Whatever is waiting to
   be saved is written the instant the page is hidden or left. */
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('pagehide', () => saveNow());
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') saveNow();
    });
  }
}
