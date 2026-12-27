/* Its own little computer: a disk, a screen, and one shell that it and you
   both type into. Everything lives in this browser, so what you see is exactly
   what it has. Commands that need the task and question machinery are
   registered into the same table by those files. */

import { searchWeb, readPage } from './net.js';
import { remember, recall } from './memory.js';
import { harvest, pending } from './frontier.js';
import { calculate } from './calc.js';
import { composeTool } from './learn.js';
import { runSkill } from './skills.js';

const COMMANDS = new Map();

/* A screen can register here to show what the agent does as it does it: the
   cursor moves, the keys are typed. It is only a view. Nothing it does can
   change what a command does, and a slow or broken screen is cut off. */
let presenter = null;

export function setPresenter(next) {
  presenter = next || null;
}

async function present(fn) {
  if (!presenter) return;
  try {
    await Promise.race([Promise.resolve().then(fn), new Promise((resolve) => setTimeout(resolve, 9000))]);
  } catch {
    /* a screen that fails must never stop the work */
  }
}

/* For code that writes a file itself rather than through the shell. */
export async function presentEdit(state, path, text) {
  if (presenter && presenter.edit) await present(() => presenter.edit(normalizePath(state, path), String(text || '')));
}

export function register(name, fn) {
  COMMANDS.set(String(name || '').toLowerCase(), fn);
}

export function commandNames() {
  return [...COMMANDS.keys()].sort();
}

export function ensure(state) {
  if (!state.computer) state.computer = {};
  const c = state.computer;
  if (!c.cwd) c.cwd = '/home';
  if (!c.files || typeof c.files !== 'object') c.files = {};
  if (!Array.isArray(c.history)) c.history = [];
  if (!Array.isArray(c.output)) c.output = [];
  if (typeof c.screen !== 'string') c.screen = 'ready';
  if (!c.desktop || typeof c.desktop !== 'object') c.desktop = {};
  if (!c.desktop.app) c.desktop.app = 'terminal';
  if (!c.desktop.browse) c.desktop.browse = 'results';
  if (typeof c.desktop.file !== 'string') c.desktop.file = '';
  if (!Array.isArray(state.tasks)) state.tasks = [];
  if (!Array.isArray(state.questions)) state.questions = [];
  return c;
}

export function say(state, kind, text) {
  const c = ensure(state);
  const line = String(text == null ? '' : text);
  if (!line) return;
  c.output.push({ at: Date.now(), kind, text: line.slice(0, 4000) });
  c.output = c.output.slice(-400);
}

export function screen(state, text) {
  ensure(state).screen = String(text || '').slice(0, 300);
}

export function prompt(state) {
  return 'evolve:' + ensure(state).cwd + '$';
}

/* ---------- the disk ---------- */

export function normalizePath(state, path) {
  const cwd = ensure(state).cwd || '/home';
  let p = String(path == null ? '' : path).trim();
  if (!p) return cwd;
  if (!p.startsWith('/')) p = (cwd === '/' ? '' : cwd) + '/' + p;
  const parts = [];
  for (const piece of p.split('/')) {
    if (!piece || piece === '.') continue;
    if (piece === '..') {
      parts.pop();
      continue;
    }
    parts.push(piece);
  }
  return '/' + parts.join('/');
}

export function readFile(state, path, fallback = '') {
  const full = normalizePath(state, path);
  const file = ensure(state).files[full];
  return file && typeof file.content === 'string' ? file.content : fallback;
}

export function writeFile(state, path, content, append = false) {
  const c = ensure(state);
  const full = normalizePath(state, path);
  const before = append ? readFile(state, full, '') : '';
  c.files[full] = {
    content: (before ? before + '\n' : '') + String(content == null ? '' : content),
    at: Date.now(),
  };
  return full;
}

export function removePath(state, path) {
  const c = ensure(state);
  const full = normalizePath(state, path);
  let removed = 0;
  for (const key of Object.keys(c.files)) {
    if (key === full || key.startsWith(full + '/')) {
      delete c.files[key];
      removed++;
    }
  }
  return removed;
}

export function listFiles(state, dir) {
  const c = ensure(state);
  const full = normalizePath(state, dir || c.cwd);
  const prefix = full === '/' ? '/' : full + '/';
  return Object.keys(c.files)
    .filter((key) => key.startsWith(prefix))
    .sort()
    .map((key) => ({
      path: key,
      size: (c.files[key].content || '').length,
      at: c.files[key].at || 0,
      name: key.slice(prefix.length),
    }));
}

export function dirsOf(state) {
  const c = ensure(state);
  const dirs = new Set(['/', '/home', '/home/notes', '/home/web']);
  for (const key of Object.keys(c.files)) {
    const parts = key.split('/').filter(Boolean);
    let path = '';
    for (let i = 0; i < parts.length - 1; i++) {
      path += '/' + parts[i];
      dirs.add(path);
    }
  }
  return [...dirs].sort();
}

/* ---------- the commands ---------- */

const HELP = [
  'one line at a time, typed by you or by it.',
  'files:    ls · cd <dir> · pwd · cat <file> · write <file> <text> · append <file> <text> · rm <path> · find <words>',
  'reading:  search <words> · open <url> · recall <words> · note <text>',
  'work:     task <what to do> · tasks · step · drop <id> · question <text> · questions · answer <text>',
  'tools:    tool <name> on <input> · make_tool <what it should do>',
  'control:  pause · resume · net · status · date · sum <expression> · history · clear · help',
];

register('help', async (state) => {
  for (const line of HELP) say(state, 'out', line);
  return { ok: true, text: HELP.join('\n') };
});

register('pwd', async (state) => {
  const cwd = ensure(state).cwd;
  say(state, 'out', cwd);
  return { ok: true, text: cwd };
});

register('cd', async (state, arg) => {
  const target = normalizePath(state, arg || '/home');
  if (!dirsOf(state).includes(target)) {
    say(state, 'err', 'no such directory: ' + target);
    return { ok: false, text: 'no such directory' };
  }
  ensure(state).cwd = target;
  say(state, 'note', 'now in ' + target);
  return { ok: true, text: target };
});

register('ls', async (state, arg) => {
  const cwd = ensure(state).cwd;
  const target = normalizePath(state, arg || cwd);
  const files = listFiles(state, target).filter((file) => !file.name.includes('/'));
  const dirs = dirsOf(state).filter((dir) => {
    if (dir === target) return false;
    return (dir.slice(0, dir.lastIndexOf('/')) || '/') === target;
  });
  const lines = dirs.map((dir) => dir.slice(dir.lastIndexOf('/') + 1) + '/').concat(files.map((file) => file.name + '  ' + file.size + 'b'));
  if (!lines.length) {
    say(state, 'out', '(empty)');
    return { ok: true, text: '(empty)' };
  }
  for (const line of lines) say(state, 'out', line);
  return { ok: true, text: lines.join('\n') };
});

register('cat', async (state, arg) => {
  if (!arg) {
    say(state, 'err', 'cat: which file?');
    return { ok: false, text: 'which file' };
  }
  const full = normalizePath(state, arg);
  const content = readFile(state, full, '');
  if (!content) {
    say(state, 'err', 'cat: nothing at ' + full);
    return { ok: false, text: 'nothing there' };
  }
  for (const line of content.slice(0, 3000).split('\n').slice(0, 60)) say(state, 'out', line);
  return { ok: true, text: content, data: { path: full } };
});

register('write', async (state, arg) => {
  const parts = String(arg || '').split(/\s+/);
  const path = parts.shift();
  const body = parts.join(' ');
  if (!path || !body) {
    say(state, 'err', 'write: <file> <text>');
    return { ok: false, text: 'write needs a file and text' };
  }
  const full = writeFile(state, path, body);
  say(state, 'note', 'wrote ' + full + ' (' + body.length + 'b)');
  return { ok: true, text: full, data: { path: full } };
});

register('append', async (state, arg) => {
  const parts = String(arg || '').split(/\s+/);
  const path = parts.shift();
  const body = parts.join(' ');
  if (!path || !body) {
    say(state, 'err', 'append: <file> <text>');
    return { ok: false, text: 'append needs a file and text' };
  }
  const full = writeFile(state, path, body, true);
  say(state, 'note', 'appended to ' + full);
  return { ok: true, text: full, data: { path: full } };
});

register('rm', async (state, arg) => {
  const removed = removePath(state, arg);
  say(state, removed ? 'note' : 'err', removed ? 'removed ' + removed + ' file(s)' : 'nothing there');
  return { ok: removed > 0, text: removed + ' removed' };
});

register('find', async (state, arg) => {
  const words = String(arg || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 2);
  if (!words.length) {
    say(state, 'err', 'find: which words?');
    return { ok: false, text: 'which words' };
  }
  const hits = [];
  for (const [path, file] of Object.entries(ensure(state).files)) {
    const content = String(file.content || '').toLowerCase();
    if (words.every((word) => content.includes(word))) {
      hits.push(path);
      say(state, 'out', path + '  (' + String(file.content).length + 'b)');
    }
  }
  if (!hits.length) say(state, 'out', 'nothing in the files has all of those words');
  return { ok: hits.length > 0, text: hits.join('\n'), data: { paths: hits } };
});

register('sum', async (state, arg) => {
  const result = calculate(arg);
  if (!result.ok) {
    say(state, 'err', 'sum: ' + result.error);
    return { ok: false, text: result.error };
  }
  say(state, 'out', String(arg || '').trim() + ' = ' + result.display);
  return { ok: true, text: result.display, data: { value: result.value } };
});

register('date', async (state) => {
  const text = new Date().toLocaleString();
  say(state, 'out', text);
  return { ok: true, text };
});

register('net', async (state) => {
  const text = pending(state) + ' links waiting · ' + Object.keys(ensure(state).files).length + ' files on disk';
  say(state, 'out', text);
  return { ok: true, text };
});

register('status', async (state) => {
  const lines = [
    'tasks open: ' + state.tasks.filter((task) => task.status !== 'done').length,
    'questions open: ' + state.questions.filter((q) => !q.answered).length,
    'memories ' + state.memory.length + ' · rules ' + state.rules.length + ' · words ' + Object.keys(state.lexicon || {}).length,
    'pages read ' + (state.stats.pagesRead || 0) + ' · searches ' + (state.stats.searches || 0),
  ];
  for (const line of lines) say(state, 'out', line);
  return { ok: true, text: lines.join('\n') };
});

register('history', async (state) => {
  const c = ensure(state);
  for (const entry of c.history.slice(0, 20)) {
    say(state, 'out', (entry.who === 'agent' ? 'it ' : 'you') + ': ' + entry.line);
  }
  return { ok: true, text: c.history.length + ' commands' };
});

register('clear', async (state) => {
  ensure(state).output = [];
  return { ok: true, text: 'cleared' };
});

register('pause', async (state) => {
  if (!state.runtime) state.runtime = {};
  state.runtime.paused = Date.now();
  screen(state, 'paused by you');
  say(state, 'note', 'paused. resume when you want it to roam again.');
  return { ok: true, text: 'paused' };
});

register('resume', async (state) => {
  if (!state.runtime) state.runtime = {};
  state.runtime.paused = 0;
  state.runtime.control = 'agent';
  screen(state, 'roaming');
  say(state, 'note', 'resumed.');
  return { ok: true, text: 'resumed' };
});

register('search', async (state, arg) => {
  const query = String(arg || '').trim();
  if (!query) {
    say(state, 'err', 'search: which words?');
    return { ok: false, text: 'which words' };
  }
  screen(state, 'searching: ' + query);
  const hits = await searchWeb(query, { limit: Math.max(3, Number(state.settings.maxResults) || 5) });
  state.stats.searches = (state.stats.searches || 0) + 1;
  if (hits.length) {
    harvest(state, hits.map((hit) => ({ url: hit.url, title: hit.title })), 'its own search');
    state.runtime.lastHits = hits.slice(0, 5).map((hit) => ({ url: hit.url, title: hit.title }));
  }
  hits.slice(0, 5).forEach((hit, index) => say(state, 'out', index + 1 + '. ' + hit.title + '\n   ' + hit.url));
  if (!hits.length) say(state, 'err', 'nothing came back for ' + query);
  screen(state, 'searched: ' + query + ' → ' + hits.length + ' results');
  return { ok: hits.length > 0, text: hits.length + ' results', data: { hits, query } };
});

register('open', async (state, arg) => {
  const url = String(arg || '').trim();
  if (!url) {
    say(state, 'err', 'open: which address?');
    return { ok: false, text: 'which address' };
  }
  screen(state, 'reading: ' + url);
  const page = await readPage(url, { maxChars: 12000 });
  if (page.error) {
    say(state, 'err', 'cannot read it: ' + page.error);
    screen(state, 'could not read ' + url);
    return { ok: false, text: page.error, data: { page } };
  }

  state.stats.pagesRead = (state.stats.pagesRead || 0) + 1;
  const slug =
    String(page.title || 'page')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'page';
  const path = writeFile(state, '/home/web/' + slug + '.txt', '# ' + (page.title || page.url) + '\n' + page.url + '\n\n' + page.text);
  harvest(state, page.links, page.url);
  remember(state, {
    text: (page.title || page.url) + ' — ' + page.url + ': ' + page.text.replace(/\s+/g, ' ').slice(0, 420),
    kind: 'note',
    tags: ['read'],
    source: page.url,
  });
  state.pages.unshift({
    url: page.url,
    title: page.title || page.url,
    text: page.text.slice(0, 20000),
    links: (page.links || []).slice(0, 20),
    query: '',
    at: Date.now(),
  });
  state.pages = state.pages.slice(0, 5);

  const bite = page.text.replace(/\s+/g, ' ').slice(0, 700);
  for (const line of bite.match(/.{1,88}(\s|$)/g) || []) say(state, 'out', line.trim());
  say(state, 'note', 'saved to ' + path);
  screen(state, 'read: ' + String(page.title || url).slice(0, 60));
  return { ok: true, text: page.text.slice(0, 2500), data: { page, path } };
});

register('note', async (state, arg) => {
  const text = String(arg || '').trim();
  if (!text) {
    say(state, 'err', 'note: what?');
    return { ok: false, text: 'nothing to note' };
  }
  const result = remember(state, { text, kind: 'fact', source: 'shell' });
  say(state, 'note', result.ok ? 'kept it' : result.error);
  return { ok: !!result.ok, text: result.ok ? 'kept it' : result.error };
});

register('recall', async (state, arg) => {
  const hits = recall(state, String(arg || ''), 8);
  if (!hits.length) say(state, 'out', 'nothing on that yet');
  hits.forEach((item) => say(state, 'out', '• ' + item.text.slice(0, 200)));
  return { ok: hits.length > 0, text: hits.length + ' memories', data: { hits } };
});

register('tool', async (state, arg) => {
  const match = String(arg || '').match(/^([a-z0-9_]+)(?:\s+on\s+([\s\S]+))?$/i);
  if (!match) {
    say(state, 'err', 'tool: <name> on <input>');
    return { ok: false, text: 'tool: <name> on <input>' };
  }
  const tool = state.skills.find((entry) => entry.name === match[1]);
  if (!tool) {
    say(state, 'err', 'no tool called ' + match[1]);
    return { ok: false, text: 'no such tool' };
  }
  try {
    const text = await runSkill(tool, { input: (match[2] || '').trim() }, { state, emit: () => {} });
    tool.runs = (tool.runs || 0) + 1;
    tool.lastError = '';
    for (const line of String(text).split('\n').slice(0, 20)) say(state, 'out', line);
    return { ok: true, text: String(text) };
  } catch (e) {
    const message = String((e && e.message) || e);
    tool.lastError = message.slice(0, 160);
    say(state, 'err', 'the tool failed: ' + message);
    return { ok: false, text: message };
  }
});

register('make_tool', async (state, arg) => {
  const result = composeTool(state, String(arg || ''));
  if (!result.ok) {
    say(state, 'err', result.error);
    return { ok: false, text: result.error };
  }
  say(state, 'note', 'made a tool: ' + result.name + ' — ' + result.description);
  return { ok: true, text: result.name, data: { tool: result.name } };
});

/* ---------- running a line ---------- */

export async function run(state, rawLine, who = 'you', ctx = {}) {
  ensure(state);
  const line = String(rawLine == null ? '' : rawLine)
    .replace(/\s+/g, ' ')
    .trim();
  if (!line) return { ok: false, text: '' };

  if (!state.runtime) state.runtime = {};
  state.computer.history.unshift({ at: Date.now(), who, line: line.slice(0, 300) });
  state.computer.history = state.computer.history.slice(0, 200);
  say(state, who === 'agent' ? 'in-it' : 'in-you', prompt(state) + ' ' + line);

  const [name, ...rest] = line.split(' ');
  const arg = rest.join(' ');
  const command = COMMANDS.get(name.toLowerCase());

  if (!command) {
    const taskCommand = COMMANDS.get('task');
    if (taskCommand && /\s/.test(line) && name.length > 2 && /^[a-z0-9]/i.test(name)) {
      return taskCommand(state, line, who, ctx);
    }
    say(state, 'err', name + ': no such command. try help');
    return { ok: false, text: 'no such command: ' + name };
  }

  if (who === 'agent' && presenter && presenter.command) {
    await present(() => presenter.command(name.toLowerCase(), arg, line));
  }

  try {
    return await command(state, arg, who, ctx);
  } catch (e) {
    const message = String((e && e.message) || e);
    say(state, 'err', name + ': ' + message);
    return { ok: false, text: message };
  } finally {
    if (presenter && presenter.after) {
      try {
        presenter.after(name.toLowerCase(), who);
      } catch {}
    }
  }
}
