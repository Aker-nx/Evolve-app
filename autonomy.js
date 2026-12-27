/* Roaming.

   No clock and no quota: while the tab is open and front it keeps going, one
   step after another, and each step is whatever comes next — a task you gave
   it, a question it asked itself, a link it found, or a new question. Every
   step lands in its own shell, so you can watch it work. */

import { state, save, uid } from './store.js';
import { ensure, run, say, screen, register } from './computer.js';
import * as tasks from './tasks.js';
import * as questions from './questions.js';
import { consolidate } from './learn.js';

let running = false;
let activity = '';
let listener = () => {};
let onlyTasks = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function onStatus(fn) {
  listener = fn;
  announce();
}

function announce() {
  try {
    listener(statusText());
  } catch {}
}

export function isEnabled() {
  return !!state.settings.autonomy.enabled;
}

export function isPaused() {
  return !!(state.runtime && (state.runtime.paused || state.runtime.control === 'you'));
}

export function hasControls() {
  return !!(state.runtime && state.runtime.control === 'you');
}

export function isRunning() {
  return running;
}

export function statusText() {
  if (!isEnabled()) return 'off: it waits for you';
  if (hasControls()) return 'you have the controls';
  if (isPaused()) return 'paused by you';
  if (running) return activity || 'roaming';
  return 'roaming';
}

export function log(kind, title, detail) {
  state.journal.unshift({
    id: uid('log'),
    at: Date.now(),
    kind: String(kind || 'note').slice(0, 20),
    title: String(title || 'A step').slice(0, 160),
    detail: String(detail || '').slice(0, 700),
    auto: true,
  });
  state.journal = state.journal.slice(0, 300);
}

async function wander() {
  ensure(state);

  if (onlyTasks && !tasks.activeTask(state)) return;

  // a step of what you asked for comes first
  const task = tasks.activeTask(state);
  if (task) {
    activity = 'task: ' + task.title.slice(0, 40);
    announce();
    await tasks.step(state);
    return;
  }

  // a question it asked itself, waiting to be found out
  const own = (state.questions || []).find((question) => question.own && !question.answered);
  if (own) {
    activity = 'finding out: ' + own.text.slice(0, 40);
    announce();
    await questions.research(state, own);
    return;
  }

  // a link it has seen but never read
  const item = (state.frontier || []).shift();
  if (item) {
    if (!state.seen) state.seen = [];
    state.seen.push(item.url);
    state.seen = state.seen.slice(-500);
    activity = 'reading: ' + String(item.title || item.url).slice(0, 40);
    announce();
    screen(state, 'reading: ' + String(item.title || item.url).slice(0, 60));
    const result = await run(state, 'open ' + item.url, 'agent');
    if (!result.ok) say(state, 'note', 'could not read that one, going on');
    if ((state.runtime.ticks || 0) % 12 === 0) consolidate(state);
    return;
  }

  // nothing waiting: ask itself something worth knowing, then find it out
  const formed = questions.formQuestion(state);
  if (formed) {
    const question = questions.add(state, formed, { own: true });
    activity = 'wondering: ' + formed.slice(0, 40);
    announce();
    await questions.research(state, question);
    return;
  }

  // and if it has nothing to ask, it studies what it already knows
  activity = 'studying what it knows';
  announce();
  const summary = consolidate(state);
  state.stats.cycles = (state.stats.cycles || 0) + 1;
  log(
    'study',
    'Studied what it knows',
    summary.rules + ' rules · ' + summary.words + ' words · ' + state.traces.length + ' turns kept · ' + summary.promoted + ' learned by guessing'
  );
  screen(state, 'nothing to chase right now');
}

async function loop() {
  while (running) {
    if (!isEnabled() && !onlyTasks) break;

    if (onlyTasks && !tasks.activeTask(state)) {
      activity = 'waiting for a task';
      announce();
      await sleep(800);
      continue;
    }

    if (isPaused()) {
      activity = hasControls() ? 'you have the controls' : 'paused by you';
      announce();
      await sleep(1200);
      continue;
    }

    if (document.visibilityState !== 'visible') {
      activity = 'waiting for the screen';
      announce();
      await sleep(1500);
      continue;
    }

    if (waitingOnYou()) {
      activity = 'waiting on your answer';
      announce();
      await sleep(1500);
      continue;
    }

    if (navigator.onLine === false) {
      activity = 'no connection';
      announce();
      await sleep(2000);
      continue;
    }

    try {
      if (!state.runtime) state.runtime = {};
      state.runtime.ticks = (Number(state.runtime.ticks) || 0) + 1;
      state.stats.cycles = (state.stats.cycles || 0) + 1;
      await wander();
    } catch (e) {
      log('error', 'A step could not run', String((e && e.message) || e).slice(0, 400));
      say(state, 'err', String((e && e.message) || e).slice(0, 200));
    }

    if (Date.now() - (Number(state.runtime.lastSaveAt) || 0) > 1200) {
      state.runtime.lastSaveAt = Date.now();
      save();
    }
    await sleep(400);
  }

  running = false;
  activity = '';
  announce();
  save();
}

function waitingOnYou() {
  return !!(
    state.runtime &&
    state.runtime.pendingQuestion &&
    (state.questions || []).some((question) => question.id === state.runtime.pendingQuestion && !question.answered)
  );
}

export function start(force = false) {
  if (running) return;
  if (!isEnabled() && !force) return;
  ensure(state);
  running = true;
  onlyTasks = !isEnabled();
  announce();
  loop();
}

export function stop() {
  running = false;
  activity = '';
  announce();
}

export async function oneStep() {
  if (running) return false;
  running = true;
  try {
    await wander();
    return true;
  } catch (e) {
    log('error', 'A step could not run', String((e && e.message) || e).slice(0, 300));
    return false;
  } finally {
    running = false;
    save();
  }
}

/* A button in the shell: one more step, right now. */
register('roam', async () => {
  if (!running) start();
  return { ok: true, text: 'roaming' };
});

register('wander', async (state) => {
  const worked = await oneStep();
  return { ok: worked, text: worked ? 'one step done' : 'could not step' };
});
