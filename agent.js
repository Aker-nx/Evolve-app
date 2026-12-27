/* One turn: understand what was said, decide what to do, do it, answer,
   and learn one thing from how it went. All of it on this phone. */

import { state, save } from './store.js';
import { parse, looksLikeFeedback, feedbackKind } from './parse.js';
import { planTurn, expandQuery } from './plan.js';
import { respond } from './respond.js';
import { runAction } from './tools.js';
import { observe, feedback } from './learn.js';
import * as tasks from './tasks.js';
import * as questions from './questions.js';
import * as autonomy from './autonomy.js';
import { localAnswer } from './local.js';
import { run as shell, say as shellSay, screen as shellScreen, ensure as ensureComputer, prompt as shellPrompt } from './computer.js';

let busy = false;

export function isBusy() {
  return busy;
}

function pushMessage(role, content) {
  state.messages.push({ role, content: String(content || ''), at: Date.now() });
  state.messages = state.messages.slice(-200);
}

function say(text, ui) {
  const clean = String(text || '').trim() || '(nothing to say)';
  pushMessage('assistant', clean);
  ui.finish(clean);
}

export async function send(text, ui) {
  if (busy) return;
  const clean = String(text || '').trim();
  if (!clean) return;

  busy = true;
  try {
    pushMessage('user', clean);
    state.stats.turns = (state.stats.turns || 0) + 1;
    if (!state.runtime) state.runtime = {};
    state.runtime.lastUserAt = Date.now();
    state.runtime.paused = 0;
    state.runtime.control = 'agent';
    save();

    const lastTurnAt = Number(state.runtime.lastTurnAt) || 0;

    // a "no" or a "yes" is about the thing it just did
    if (!questions.pendingQuestion(state) && looksLikeFeedback(clean) && Date.now() - lastTurnAt < 180000) {
      const verdict = feedbackKind(clean);
      feedback(state, verdict);
      const reply =
        verdict === 'no'
          ? 'Then tell me another way, or say "when I say X you should Y" and I will learn the phrasing.'
          : verdict === 'thanks'
            ? 'You are welcome.'
            : 'Good.';
      say(reply, ui);
      state.runtime.lastTurnAt = Date.now();
      save();
      return;
    }

    // if it asked you something, your message is the answer
    const asked = questions.pendingQuestion(state);
    if (asked) {
      questions.answer(state, clean);
      const stillOpen = state.tasks.some((task) => task.status === 'open' || task.status === 'waiting');
      say('Thank you, I kept that.' + (stillOpen ? ' I am carrying on with it.' : ''), ui);
      state.runtime.lastTurnAt = Date.now();
      save();
      return;
    }

    // a line that starts with $ is a command in its own shell
    if (clean.startsWith('$')) {
      ensureComputer(state);
      const line = clean.replace(/^\$\s*/, '');
      await shell(state, line, 'you');
      const tail = (state.computer.output || [])
        .slice(-10)
        .map((entry) => entry.text)
        .join('\n');
      say(tail || 'done', ui);
      save();
      return;
    }

    // what it can answer from the phone alone needs no search
    const local = localAnswer(clean, state);
    if (local) {
      say(local, ui);
      state.runtime.lastTurnAt = Date.now();
      save();
      return;
    }

    const previousAnswer = state.messages
      .slice(0, -1)
      .reverse()
      .find((message) => message.role === 'assistant' && message.content);

    // "again" repeats the last question, not the last answer
    let question = clean;
    const firstParse = parse(clean, state.rules);
    if (firstParse.frames[0] && firstParse.frames[0].intent === 'again' && state.runtime.lastText) {
      question = state.runtime.lastText;
    }

    const parsed = question === clean ? firstParse : parse(question, state.rules);
    const planned = planTurn(parsed.frames, {
      state,
      lastPage: state.pages[0],
      lastAnswer: previousAnswer ? previousAnswer.content : '',
    });

    if (planned.kind === 'stop') {
      state.runtime.paused = Date.now();
      say('Stopped. Nothing runs on its own until you ask me something.', ui);
      save();
      return;
    }

    if (planned.ask) {
      say(planned.ask, ui);
      observe(state, {
        text: clean,
        frames: parsed.frames,
        outcomes: [],
        ok: false,
        kind: planned.kind,
        guessed: planned.guessed,
      });
      state.runtime.lastTurnAt = Date.now();
      save();
      return;
    }

    // a task is work it will do step by step, in its own shell
    if (planned.kind === 'task') {
      const frame = parsed.frames[0] || {};
      const task = tasks.create(state, frame.request || clean, { source: 'you' });
      if (!task) {
        say('I could not turn that into something I can do.', ui);
      } else {
        autonomy.start(true);
        say(
          'On it: ' + task.title + '.\n\nI broke it into ' + task.steps.length + ' steps and I am starting now. ' +
            'You can watch every step in Computer, and stop me there any time.',
          ui
        );
      }
      state.runtime.lastTurnAt = Date.now();
      save();
      return;
    }

    if (planned.kind === 'tasks') {
      const lines = state.tasks
        .slice(0, 6)
        .map((task) => '[' + task.status + '] ' + task.title.slice(0, 80) + ' (' + tasks.progress(task) + ')');
      say(lines.length ? lines.join('\n') : 'Nothing open. Say "task find out ..." and I will start one.', ui);
      state.runtime.lastTurnAt = Date.now();
      save();
      return;
    }

    const outcomes = [];
    for (const step of planned.steps) {
      ui.toolStart(step.action, step.label || '');
      const outcome = await runAction(step.action, step.args, { state, previous: outcomes });
      outcomes.push({ ...outcome, action: step.action });
      ui.toolEnd(step.action, outcome.label || step.action, outcome.detail || '', outcome.ok);
      save();
    }

    let kind = planned.kind;

    // finding nothing remembered is a reason to go and look
    if (kind === 'recall') {
      const found = outcomes.find((outcome) => outcome.action === 'recall');
      if (!found || !found.ok) {
        const query = expandQuery(planned.query || planned.first.query || '');
        if (query) {
          ui.toolStart('web_search', query);
          const search = await runAction('web_search', { query }, { state, previous: outcomes });
          outcomes.push({ ...search, action: 'web_search' });
          ui.toolEnd('web_search', search.label || 'web_search', search.detail || '', search.ok);
        }
        kind = 'recallmiss';
      }
    }

    const answer = respond(kind, {
      state,
      outcomes,
      query: planned.query,
      guessed: planned.guessed,
      parts: planned.first.parts,
      ask: planned.ask,
      first: planned.first,
      text: clean,
      maxResults: Number(state.settings.maxResults) || 4,
    });

    say(answer, ui);

    observe(state, {
      text: clean,
      frames: parsed.frames,
      outcomes,
      answer,
      kind,
      ok: outcomes.some((outcome) => outcome.ok),
      guessed: planned.guessed,
    });

    state.runtime.lastText = question;
    state.runtime.lastTurnAt = Date.now();
    save();
  } catch (e) {
    ui.error('Something in my own code broke: ' + ((e && e.message) || e));
    state.runtime.lastError = String((e && e.message) || e).slice(0, 300);
    save();
  } finally {
    busy = false;
  }
}
