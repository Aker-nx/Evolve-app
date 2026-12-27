/* Its computer, as a screen you can watch and take over.

   Underneath it is the same disk, shell and task machinery as before. This
   file only draws it: a desktop with a dock, five apps, and a cursor that
   belongs to Evolve. When Evolve runs a command, the cursor glides to the right
   app, taps, and types it, so you see the work happen instead of reading
   about it afterwards.

   You can take the controls at any moment by touching the screen. Evolve
   stops where it is and the keyboard is yours. "Hand back" lets it carry on.
   The screen is a view: it cannot change what a command does. */

import { state, save, saveNow, subscribe } from './store.js';
import {
  ensure,
  run,
  say,
  prompt,
  setPresenter,
  listFiles,
  dirsOf,
  readFile,
  writeFile,
  removePath,
  normalizePath,
} from './computer.js';
import * as autonomy from './autonomy.js';
import * as tasks from './tasks.js';

const CANCEL = Symbol('cancel');

const ICONS = {
  terminal: '<path d="M4 6l6 6-6 6M12 18h8"/>',
  files: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  editor: '<path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6"/>',
  browser: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  tasks: '<path d="M4 6l2 2 3-3M4 14l2 2 3-3M12 7h8M12 15h8"/>',
};

const APPS = [
  { id: 'terminal', name: 'Terminal' },
  { id: 'files', name: 'Files' },
  { id: 'editor', name: 'Editor' },
  { id: 'browser', name: 'Browser' },
  { id: 'tasks', name: 'Tasks' },
];

/* which app a command belongs in when Evolve runs it */
const APP_FOR = {
  ls: 'files',
  cd: 'files',
  pwd: 'files',
  find: 'files',
  rm: 'files',
  cat: 'editor',
  write: 'editor',
  append: 'editor',
  search: 'browser',
  open: 'browser',
  task: 'tasks',
  tasks: 'tasks',
  step: 'tasks',
  status: 'tasks',
  drop: 'tasks',
  question: 'tasks',
  questions: 'tasks',
  answer: 'tasks',
};

const SPEEDS = { normal: 1, fast: 0.35, instant: 0 };
const SPEED_LABEL = { normal: '1×', fast: '3×', instant: '⚡' };
const SPEED_NEXT = { normal: 'fast', fast: 'instant', instant: 'normal' };

let root = null;
let el = {};
let epoch = 0; // bumped when you take the controls: cuts any animation short
let chain = Promise.resolve();
let busy = false;
let swallowUntil = 0;
let cursorPlaced = false;
let cursorTimer = 0;
let toastTimer = 0;
let barTimer = 0;
let editorDirty = false;
let sigs = { term: '', files: '', browser: '', tasks: '' };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function desk() {
  return ensure(state).desktop;
}

function factor() {
  const key = (state.settings && state.settings.desktopSpeed) || 'normal';
  return SPEEDS[key] === undefined ? 1 : SPEEDS[key];
}

function visible() {
  return !!root && root.isConnected && root.offsetParent !== null;
}

function youDrive() {
  return !!(state.runtime && state.runtime.control === 'you');
}

/* ---------- building the screen ---------- */

function icon(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + '</svg>';
}

function build() {
  root = document.createElement('div');
  root.className = 'dt';
  root.innerHTML =
    '<div class="dt-bar">' +
    '<span class="dt-dot"></span><span class="dt-who" id="dtWho">Evolve</span>' +
    '<span class="dt-gap"></span>' +
    '<button type="button" class="dt-speed" id="dtSpeed" aria-label="Watch speed">1×</button>' +
    '<button type="button" class="dt-ctl" id="dtCtl">Take control</button>' +
    '</div>' +

    '<div class="dt-stage" id="dtStage">' +
    '<div class="dt-screen">' +
    '<div class="dt-win">' +
    '<div class="dt-title"><i></i><i></i><i></i><span id="dtTitle">Terminal</span></div>' +

    /* terminal */
    '<div class="dt-app dt-a-terminal">' +
    '<div class="dt-term" id="dtTerm"></div>' +
    '<div class="dt-quick" id="dtQuick">' +
    ['help', 'ls', 'status', 'tasks'].map((c) => '<button type="button" data-cmd="' + c + '">' + c + '</button>').join('') +
    '</div>' +
    '<div class="dt-cmd"><span class="dt-ps" id="dtPs">$</span>' +
    '<input id="dtTermInput" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" placeholder="type a command">' +
    '<button type="button" class="dt-go" id="dtTermGo" aria-label="Run">⏎</button></div>' +
    '</div>' +

    /* files */
    '<div class="dt-app dt-a-files">' +
    '<div class="dt-path"><button type="button" id="dtUp" aria-label="Up one folder">↑</button><span id="dtFilesPath">/home</span>' +
    '<button type="button" id="dtNewFile" aria-label="New file">＋ File</button></div>' +
    '<div class="dt-newrow" id="dtNewRow" hidden><input id="dtNewName" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="name.txt">' +
    '<button type="button" id="dtNewMake">Make</button></div>' +
    '<div class="dt-list" id="dtFiles"></div>' +
    '</div>' +

    /* editor */
    '<div class="dt-app dt-a-editor">' +
    '<div class="dt-path"><span id="dtEdPath">no file open</span><span class="dt-gap"></span><span class="dt-dirty" id="dtDirty" hidden>● unsaved</span></div>' +
    '<textarea id="dtEdText" class="dt-text" spellcheck="false" placeholder="Open a file in Files, or ask Evolve to write one."></textarea>' +
    '<div class="dt-actions"><button type="button" id="dtEdDelete" class="danger">Delete</button><button type="button" id="dtEdSave" class="primary">Save</button></div>' +
    '</div>' +

    /* browser */
    '<div class="dt-app dt-a-browser">' +
    '<div class="dt-addr"><input id="dtBrUrl" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" placeholder="search, or paste a link">' +
    '<button type="button" id="dtBrGo" class="dt-go" aria-label="Go">Go</button></div>' +
    '<div class="dt-page" id="dtBrPage"></div>' +
    '</div>' +

    /* tasks */
    '<div class="dt-app dt-a-tasks">' +
    '<div class="dt-page" id="dtTasks"></div>' +
    '<div class="dt-newrow"><input id="dtTaskText" type="text" autocomplete="off" spellcheck="false" enterkeyhint="go" placeholder="new task: find out ...">' +
    '<button type="button" id="dtTaskMake">Add</button></div>' +
    '</div>' +

    '</div>' + // win
    '</div>' + // screen

    '<div class="dt-dock" id="dtDock">' +
    APPS.map((a) => '<button type="button" class="dt-dockbtn" data-app="' + a.id + '" aria-label="' + a.name + '">' + icon(a.id) + '<span>' + a.name + '</span></button>').join('') +
    '</div>' +

    '<div class="dt-cursor" id="dtCursor"><svg viewBox="0 0 20 24" width="20" height="24"><path d="M2 1l15 12-6.5 1 4 8-3 1.5-4-8L2 20z" fill="#fff" stroke="#0b0c10" stroke-width="1.4" stroke-linejoin="round"/></svg><b id="dtCursorName">Evolve</b></div>' +
    '<div class="dt-scrim" id="dtScrim"></div>' +
    '<div class="dt-toast" id="dtToast" hidden></div>' +
    '</div>' + // stage

    '<div class="dt-status" id="dtStatus">ready</div>';

  const q = (id) => root.querySelector('#' + id);
  el = {
    who: q('dtWho'),
    ctl: q('dtCtl'),
    speed: q('dtSpeed'),
    stage: q('dtStage'),
    title: q('dtTitle'),
    term: q('dtTerm'),
    ps: q('dtPs'),
    termInput: q('dtTermInput'),
    termGo: q('dtTermGo'),
    quick: q('dtQuick'),
    up: q('dtUp'),
    filesPath: q('dtFilesPath'),
    newFile: q('dtNewFile'),
    newRow: q('dtNewRow'),
    newName: q('dtNewName'),
    newMake: q('dtNewMake'),
    files: q('dtFiles'),
    edPath: q('dtEdPath'),
    dirty: q('dtDirty'),
    edText: q('dtEdText'),
    edSave: q('dtEdSave'),
    edDelete: q('dtEdDelete'),
    brUrl: q('dtBrUrl'),
    brGo: q('dtBrGo'),
    brPage: q('dtBrPage'),
    tasks: q('dtTasks'),
    taskText: q('dtTaskText'),
    taskMake: q('dtTaskMake'),
    dock: q('dtDock'),
    cursor: q('dtCursor'),
    cursorName: q('dtCursorName'),
    scrim: q('dtScrim'),
    toast: q('dtToast'),
    status: q('dtStatus'),
  };

  wire();
}

/* ---------- the controls: who is driving ---------- */

function toast(text) {
  if (!el.toast) return;
  el.toast.textContent = text;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.hidden = true;
  }, 1900);
}

function setBusy(on) {
  busy = !!on;
  if (root) root.classList.toggle('busy', busy);
  updateBar();
}

export function takeControl() {
  if (youDrive()) return;
  if (!state.runtime) state.runtime = {};
  state.runtime.control = 'you';
  epoch++; // any animation in flight stops where it is
  setBusy(false);
  hideCursor(0);
  toast('You have the controls');
  save();
  updateBar();
}

export function handBack() {
  if (!state.runtime) state.runtime = {};
  state.runtime.control = 'agent';
  state.runtime.paused = 0;
  toast('Evolve has the controls');
  save();
  updateBar();
  try {
    autonomy.start(!!tasks.activeTask(state));
  } catch {}
}

function updateBar() {
  if (!root) return;
  const name = (state.self && state.self.name) || 'Evolve';
  const you = youDrive();
  const paused = !you && state.runtime && state.runtime.paused;
  let who;
  let mode;
  if (you) {
    who = 'You are driving';
    mode = 'you';
  } else if (paused) {
    who = name + ' is paused';
    mode = 'paused';
  } else if (busy) {
    who = name + ' is working';
    mode = 'busy';
  } else if (autonomy.isRunning()) {
    who = name + ' · ' + String(autonomy.statusText()).slice(0, 28);
    mode = 'busy';
  } else {
    who = name + ' is idle';
    mode = 'idle';
  }
  root.dataset.mode = mode;
  root.dataset.control = you ? 'you' : 'agent';
  el.who.textContent = who;
  el.ctl.textContent = you ? 'Hand back' : paused ? 'Resume' : 'Take control';
  el.cursorName.textContent = name;
  const speed = (state.settings && state.settings.desktopSpeed) || 'normal';
  el.speed.textContent = SPEED_LABEL[speed] || '1×';
}

/* ---------- the cursor and what it does ---------- */

async function pause(ms, token) {
  const f = factor();
  if (f) await sleep(ms * f);
  if (token !== epoch) throw CANCEL;
}

function place(x, y, animate) {
  // near the right edge the name tag goes to the other side so it is never cut off
  el.cursor.classList.toggle('flip', x > el.stage.clientWidth - 96);
  if (!animate) {
    el.cursor.style.transition = 'none';
    el.cursor.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    void el.cursor.offsetWidth;
    el.cursor.style.transition = '';
  } else {
    el.cursor.style.transform = 'translate(' + x + 'px,' + y + 'px)';
  }
}

function centerOf(target, bias) {
  const stage = el.stage.getBoundingClientRect();
  const box = target.getBoundingClientRect();
  return {
    x: box.left - stage.left + Math.min(box.width * (bias || 0.5), 90),
    y: box.top - stage.top + box.height / 2,
  };
}

function showCursor() {
  clearTimeout(cursorTimer);
  if (!cursorPlaced) {
    const stage = el.stage.getBoundingClientRect();
    place(Math.max(20, stage.width - 60), Math.max(20, stage.height - 90), false);
    cursorPlaced = true;
  }
  el.cursor.classList.add('on');
}

function hideCursor(after) {
  clearTimeout(cursorTimer);
  if (!after) {
    el.cursor.classList.remove('on');
    return;
  }
  cursorTimer = setTimeout(() => el.cursor.classList.remove('on'), after);
}

async function glide(target, token, bias) {
  if (!factor() || !target) return;
  showCursor();
  const point = centerOf(target, bias);
  place(point.x, point.y, true);
  await pause(520, token);
}

async function tap(target, token, bias) {
  if (!target) return;
  await glide(target, token, bias);
  if (!factor()) return;
  const stage = el.stage.getBoundingClientRect();
  const point = centerOf(target, bias);
  const ripple = document.createElement('span');
  ripple.className = 'dt-ripple';
  ripple.style.left = point.x + 'px';
  ripple.style.top = point.y + 'px';
  el.stage.appendChild(ripple);
  setTimeout(() => ripple.remove(), 600);
  target.classList.add('pressed');
  try {
    await pause(170, token);
  } finally {
    target.classList.remove('pressed');
  }
  void stage;
}

async function typeInto(field, text, token, append) {
  const clean = String(text == null ? '' : text);
  const prior = field.value;
  let finished = false;
  field.classList.add('typing');
  try {
    if (!append) field.value = '';
    if (!factor()) {
      field.value += clean;
    } else {
      const animated = clean.slice(0, 150);
      const rest = clean.slice(150);
      const per = Math.max(7, Math.min(38, 1500 / Math.max(animated.length, 1)));
      for (const ch of animated) {
        field.value += ch;
        field.scrollTop = field.scrollHeight;
        await pause(per, token);
      }
      field.value += rest;
    }
    field.scrollTop = field.scrollHeight;
    finished = true;
  } finally {
    field.classList.remove('typing');
    // taken over halfway: leave the field as it was, not half a sentence
    if (!finished) field.value = prior;
  }
}

function dockButton(app) {
  return el.dock.querySelector('[data-app="' + app + '"]');
}

async function openApp(app, token) {
  if (desk().app === app) return;
  await tap(dockButton(app), token);
  setApp(app);
}

function setApp(app) {
  const d = desk();
  d.app = APPS.some((a) => a.id === app) ? app : 'terminal';
  root.dataset.app = d.app;
  const meta = APPS.find((a) => a.id === d.app);
  el.title.textContent = meta ? meta.name : '';
  el.dock.querySelectorAll('.dt-dockbtn').forEach((b) => b.classList.toggle('on', b.dataset.app === d.app));
  sigs = { term: '', files: '', browser: '', tasks: '' };
  render(true);
}

/* ---------- Evolve at the controls ---------- */

function enqueue(job) {
  const next = chain.then(job, job);
  chain = next.catch(() => {});
  return next;
}

async function performCommand(name, arg, line) {
  const token = epoch;
  setBusy(true);
  try {
    const app = APP_FOR[name] || 'terminal';
    const d = desk();
    await openApp(app, token);

    if (app === 'terminal') {
      await tap(el.termInput, token, 0.3);
      await typeInto(el.termInput, line, token);
      await pause(240, token);
      await tap(el.termGo, token);
      el.termInput.value = '';
      return;
    }

    if (app === 'files') {
      const here = ensure(state).cwd;
      const target = normalizePath(state, arg || here);
      const row = findRow(target) || findRow(normalizePath(state, '..'));
      await glide(row || el.filesPath, token, 0.4);
      if (row && (name === 'cd' || name === 'rm')) await tap(row, token, 0.4);
      await pause(260, token);
      return;
    }

    if (app === 'editor') {
      const [first, ...words] = String(arg || '').split(/\s+/);
      const path = normalizePath(state, first || '');
      if (first) showFile(path, true);
      await glide(el.edText, token, 0.3);
      if (name === 'write' || name === 'append') {
        const body = words.join(' ');
        await tap(el.edText, token, 0.3);
        const before = name === 'append' ? readFile(state, path, '') : '';
        el.edText.value = before ? before + '\n' : '';
        await typeInto(el.edText, body, token, true);
        await pause(200, token);
        await tap(el.edSave, token);
      } else {
        await pause(420, token);
      }
      return;
    }

    if (app === 'browser') {
      const target = String(arg || '').trim();
      d.browse = name === 'search' ? 'results' : 'page';
      await tap(el.brUrl, token, 0.3);
      await typeInto(el.brUrl, target, token);
      await pause(180, token);
      await tap(el.brGo, token);
      d.browseAt = Date.now();
      d.browseLoading = name === 'search' ? 'Searching…' : 'Reading…';
      d.browseTarget = target;
      render(true);
      return;
    }

    if (app === 'tasks') {
      await glide(el.tasks, token, 0.3);
      await pause(380, token);
    }
  } catch (e) {
    if (e !== CANCEL) console.error(e);
  } finally {
    setBusy(false);
    hideCursor(3200);
  }
}

/* a file written without the shell (a finished task writing its notes) */
async function performEdit(path, text) {
  const token = epoch;
  setBusy(true);
  try {
    await openApp('editor', token);
    showFile(path, true);
    el.edText.value = '';
    await tap(el.edText, token, 0.3);
    await typeInto(el.edText, text, token, true);
    await pause(200, token);
    await tap(el.edSave, token);
  } catch (e) {
    if (e !== CANCEL) console.error(e);
  } finally {
    setBusy(false);
    hideCursor(3200);
  }
}

const presenter = {
  command(name, arg, line) {
    if (!visible() || youDrive()) return null;
    return enqueue(() => performCommand(name, arg, line));
  },
  edit(path, text) {
    if (!visible() || youDrive()) return null;
    return enqueue(() => performEdit(path, text));
  },
  after() {
    const d = desk();
    d.browseLoading = '';
    render(true);
    updateBar();
  },
};

/* ---------- drawing each app from the state ---------- */

function findRow(path) {
  for (const row of el.files.children) if (row.dataset && row.dataset.path === path) return row;
  return null;
}

function showFile(path, force) {
  const d = desk();
  d.file = path;
  loadEditor(force);
}

function loadEditor(force) {
  const d = desk();
  const path = d.file;
  el.edPath.textContent = path || 'no file open';
  el.edText.disabled = !path;
  el.edText.placeholder = path ? '(empty file)' : 'Open a file in Files, or ask Evolve to write one.';
  if (!path) {
    el.edText.value = '';
    el.edText.dataset.path = '';
    editorDirty = false;
    el.dirty.hidden = true;
    return;
  }
  const content = readFile(state, path, '');
  const same = el.edText.dataset.path === path;
  const editing = document.activeElement === el.edText;
  if (force || !same || (!editorDirty && !editing && el.edText.value !== content)) {
    el.edText.value = content;
    el.edText.dataset.path = path;
    editorDirty = false;
    el.dirty.hidden = true;
  }
}

function renderTerminal(force) {
  const c = ensure(state);
  const out = c.output;
  const last = out[out.length - 1];
  const sig = out.length + ':' + (last ? last.at + ':' + last.text.length : '') + ':' + c.cwd;
  el.ps.textContent = prompt(state).replace(/^evolve:/, '');
  if (!force && sig === sigs.term) return;
  sigs.term = sig;
  const stick = force || el.term.scrollHeight - el.term.scrollTop - el.term.clientHeight < 48;
  el.term.innerHTML =
    out
      .slice(-120)
      .map((entry) => {
        const kind = ['in-you', 'in-it', 'err', 'note'].includes(entry.kind) ? entry.kind : 'out';
        return '<div class="' + kind + '">' + esc(entry.text) + '</div>';
      })
      .join('') || '<div class="out">type help</div>';
  if (stick) el.term.scrollTop = el.term.scrollHeight;
}

function renderFiles(force) {
  const c = ensure(state);
  const cwd = c.cwd || '/home';
  const here = cwd === '/' ? '/' : cwd + '/';
  const dirs = dirsOf(state).filter((dir) => dir !== cwd && (dir.slice(0, dir.lastIndexOf('/')) || '/') === cwd);
  const files = listFiles(state, cwd).filter((file) => !file.name.includes('/'));
  const sig = cwd + '|' + dirs.join(',') + '|' + files.map((f) => f.path + f.size + f.at).join(',') + '|' + desk().file;
  el.filesPath.textContent = cwd;
  if (!force && sig === sigs.files) return;
  sigs.files = sig;
  const rows = [];
  for (const dir of dirs) {
    rows.push('<button type="button" class="dt-row" data-kind="dir" data-path="' + esc(dir) + '"><b>▸</b><span>' + esc(dir.slice(dir.lastIndexOf('/') + 1)) + '/</span><em></em></button>');
  }
  for (const file of files) {
    const open = file.path === desk().file ? ' open' : '';
    rows.push('<button type="button" class="dt-row' + open + '" data-kind="file" data-path="' + esc(file.path) + '"><b>·</b><span>' + esc(file.name) + '</span><em>' + file.size + 'b</em></button>');
  }
  el.files.innerHTML = rows.join('') || '<p class="dt-empty">Nothing here yet.</p>';
  void here;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return String(url || '').slice(0, 40);
  }
}

function renderBrowser(force) {
  const d = desk();
  const hits = (state.runtime && state.runtime.lastHits) || [];
  const page = state.pages && state.pages[0];
  const sig = [d.browse, d.browseLoading, d.browseAt, hits.map((h) => h.url).join('|'), page ? page.url + page.at : ''].join('~');
  if (!force && sig === sigs.browser) return;
  sigs.browser = sig;

  if (d.browseLoading) {
    el.brPage.innerHTML = '<p class="dt-empty dt-loading">' + esc(d.browseLoading) + '</p>';
    return;
  }

  if (d.browse === 'page') {
    if (page && (!d.browseAt || page.at >= d.browseAt)) {
      const text = String(page.text || '').slice(0, 6000);
      el.brPage.innerHTML =
        '<div class="dt-pagehead"><button type="button" data-act="back">‹ Results</button><button type="button" data-act="keep">Remember this</button></div>' +
        '<h3>' + esc(page.title || page.url) + '</h3>' +
        '<a class="dt-url" href="' + esc(page.url) + '" target="_blank" rel="noopener noreferrer">' + esc(hostOf(page.url)) + ' ↗</a>' +
        text
          .split(/\n+/)
          .filter(Boolean)
          .map((p) => '<p>' + esc(p) + '</p>')
          .join('');
    } else {
      el.brPage.innerHTML =
        '<div class="dt-pagehead"><button type="button" data-act="back">‹ Results</button></div>' +
        '<p class="dt-empty">Could not read ' + esc(d.browseTarget || 'that page') + '. Some sites do not let a page read them.</p>';
    }
    return;
  }

  if (!hits.length) {
    el.brPage.innerHTML = '<p class="dt-empty">Search for something, or paste a link.</p>';
    return;
  }
  el.brPage.innerHTML = hits
    .map(
      (hit) =>
        '<button type="button" class="dt-hit" data-url="' + esc(hit.url) + '"><span>' + esc(hit.title || hit.url) + '</span><em>' + esc(hostOf(hit.url)) + '</em></button>'
    )
    .join('');
}

function renderTasks(force) {
  const list = state.tasks || [];
  const sig = list.map((t) => t.id + t.status + t.index + (t.updatedAt || '')).join('|') + '|' + youDrive();
  if (!force && sig === sigs.tasks) return;
  sigs.tasks = sig;
  if (!list.length) {
    el.tasks.innerHTML = '<p class="dt-empty">No tasks yet. Add one below, or ask in the chat.</p>';
    return;
  }
  const open = list.some((t) => t.status !== 'done');
  el.tasks.innerHTML =
    (open && youDrive()
      ? '<div class="dt-pagehead"><button type="button" data-act="step" class="primary">Step the task</button><span class="dt-hint">or hand back and it carries on</span></div>'
      : '') +
    list
      .slice(0, 6)
      .map((task) => {
        const steps = task.steps
          .map((step, index) => '<div class="dt-step ' + (step.done ? 'done' : '') + '">' + (index + 1) + '. ' + esc(step.text) + '</div>')
          .join('');
        return (
          '<div class="dt-task"><div class="dt-taskhead"><b>' + esc(task.title) + '</b><em>' + esc(task.status) + ' · ' + esc(tasks.progress(task)) + '</em></div>' + steps + '</div>'
        );
      })
      .join('');
}

function render(force) {
  if (!root) return;
  const d = desk();
  const app = d.app;
  if (root.dataset.app !== app) {
    root.dataset.app = app;
    const meta = APPS.find((a) => a.id === app);
    el.title.textContent = meta ? meta.name : '';
    el.dock.querySelectorAll('.dt-dockbtn').forEach((b) => b.classList.toggle('on', b.dataset.app === app));
    force = true;
  }
  if (app === 'terminal') renderTerminal(force);
  if (app === 'files') renderFiles(force);
  if (app === 'editor') loadEditor(false);
  if (app === 'browser') renderBrowser(force);
  if (app === 'tasks') renderTasks(force);
  el.status.textContent = String(ensure(state).screen || 'ready');
}

/* ---------- you at the controls ---------- */

async function asYou(line) {
  const text = String(line || '').trim();
  if (!text) return;
  ensure(state);
  try {
    await run(state, text, 'you');
  } catch (e) {
    say(state, 'err', String((e && e.message) || e));
  }
  save();
  render(true);
}

function looksLikeUrl(text) {
  return /^https?:\/\//i.test(text) || (/^[^\s]+\.[a-z]{2,}(\/\S*)?$/i.test(text) && !/\s/.test(text));
}

async function browseAs(text) {
  const value = String(text || '').trim();
  if (!value) return;
  const d = desk();
  const url = looksLikeUrl(value);
  d.browse = url ? 'page' : 'results';
  d.browseAt = Date.now();
  d.browseTarget = value;
  d.browseLoading = url ? 'Reading…' : 'Searching…';
  render(true);
  await asYou((url ? 'open ' : 'search ') + value);
  d.browseLoading = '';
  render(true);
}

function wire() {
  /* touching the screen while Evolve is driving takes the controls */
  root.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target;
      if (!target.closest) return;
      if (target.closest('#dtCtl') || target.closest('#dtSpeed')) return;
      if (!target.closest('#dtStage')) return;
      if (youDrive()) return;
      const wasBusy = busy;
      takeControl();
      if (wasBusy) {
        swallowUntil = Date.now() + 450;
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true
  );
  root.addEventListener(
    'click',
    (event) => {
      if (Date.now() < swallowUntil) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true
  );

  el.ctl.onclick = () => {
    if (youDrive() || (state.runtime && state.runtime.paused)) handBack();
    else takeControl();
  };

  el.speed.onclick = () => {
    const now = (state.settings && state.settings.desktopSpeed) || 'normal';
    state.settings.desktopSpeed = SPEED_NEXT[now] || 'normal';
    save();
    updateBar();
    toast(state.settings.desktopSpeed === 'instant' ? 'Instant: no animation' : 'Watch speed ' + SPEED_LABEL[state.settings.desktopSpeed]);
  };

  el.dock.addEventListener('click', (event) => {
    const button = event.target.closest('.dt-dockbtn');
    if (!button) return;
    setApp(button.dataset.app);
    save();
  });

  /* terminal */
  const submitTerm = async () => {
    const line = el.termInput.value.trim();
    if (!line) return;
    el.termInput.value = '';
    await asYou(line);
    el.term.scrollTop = el.term.scrollHeight;
  };
  el.termGo.onclick = submitTerm;
  el.termInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitTerm();
    }
  });
  el.quick.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-cmd]');
    if (!button) return;
    await asYou(button.dataset.cmd);
    el.term.scrollTop = el.term.scrollHeight;
  });

  /* files */
  el.up.onclick = () => {
    const c = ensure(state);
    c.cwd = normalizePath(state, '..');
    save();
    render(true);
  };
  el.files.addEventListener('click', (event) => {
    const row = event.target.closest('.dt-row');
    if (!row) return;
    if (row.dataset.kind === 'dir') {
      ensure(state).cwd = row.dataset.path;
      save();
      render(true);
    } else {
      showFile(row.dataset.path, true);
      setApp('editor');
      save();
    }
  });
  el.newFile.onclick = () => {
    el.newRow.hidden = !el.newRow.hidden;
    if (!el.newRow.hidden) el.newName.focus();
  };
  const makeFile = () => {
    const name = el.newName.value.trim().replace(/^\/+/, '');
    if (!name) return;
    const path = writeFile(state, name, '');
    el.newName.value = '';
    el.newRow.hidden = true;
    say(state, 'note', 'made ' + path);
    showFile(path, true);
    setApp('editor');
    save();
    saveNow();
  };
  el.newMake.onclick = makeFile;
  el.newName.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      makeFile();
    }
  });

  /* editor */
  el.edText.addEventListener('input', () => {
    editorDirty = true;
    el.dirty.hidden = false;
  });
  el.edSave.onclick = () => {
    const path = desk().file;
    if (!path) return;
    writeFile(state, path, el.edText.value);
    say(state, 'note', 'saved ' + path + ' (' + el.edText.value.length + 'b)');
    editorDirty = false;
    el.dirty.hidden = true;
    save();
    saveNow();
    toast('Saved');
  };
  el.edDelete.onclick = () => {
    const path = desk().file;
    if (!path) return;
    removePath(state, path);
    say(state, 'note', 'removed ' + path);
    desk().file = '';
    loadEditor(true);
    save();
    saveNow();
    toast('Deleted');
  };

  /* browser */
  el.brGo.onclick = () => browseAs(el.brUrl.value);
  el.brUrl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      browseAs(el.brUrl.value);
    }
  });
  el.brPage.addEventListener('click', async (event) => {
    const hit = event.target.closest('.dt-hit');
    if (hit) {
      el.brUrl.value = hit.dataset.url;
      browseAs(hit.dataset.url);
      return;
    }
    const act = event.target.closest('[data-act]');
    if (!act) return;
    if (act.dataset.act === 'back') {
      desk().browse = 'results';
      render(true);
    } else if (act.dataset.act === 'keep') {
      await asYou('note ' + String((state.pages[0] && state.pages[0].title) || 'a page') + ' — ' + String((state.pages[0] && state.pages[0].url) || ''));
      toast('Kept');
    }
  });

  /* tasks */
  el.tasks.addEventListener('click', async (event) => {
    const act = event.target.closest('[data-act="step"]');
    if (!act) return;
    act.disabled = true;
    try {
      await tasks.step(state);
    } catch (e) {
      say(state, 'err', String((e && e.message) || e));
    }
    save();
    render(true);
  });
  const makeTask = async () => {
    const text = el.taskText.value.trim();
    if (!text) return;
    el.taskText.value = '';
    await asYou('task ' + text);
    toast(youDrive() ? 'Added. Hand back, or press Step.' : 'Added');
  };
  el.taskMake.onclick = makeTask;
  el.taskText.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      makeTask();
    }
  });
}

/* ---------- mounting ---------- */

export function mountDesktop(host) {
  if (!root) {
    ensure(state);
    build();
    setPresenter(presenter);
    subscribe(() => {
      render(false);
      updateBar();
    });
    barTimer = setInterval(() => {
      if (visible()) updateBar();
    }, 1200);
    root.dataset.app = '';
    setApp(desk().app);
    loadEditor(true);
  }
  host.appendChild(root);
  render(true);
  updateBar();
}

export function desktopState() {
  return { control: youDrive() ? 'you' : 'agent', busy, app: root ? desk().app : '' };
}

void barTimer;
