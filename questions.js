/* Questions.

   It asks itself what it does not know, then goes and finds out with its own
   shell: search, open the best page, keep the answer, write it down. When only
   you can answer, it asks you in the chat and waits. */

import { uid } from './store.js';
import { register, run, say, screen, writeFile, ensure } from './computer.js';
import { remember, recall } from './memory.js';
import { contentStems, quote, rankSentences, sentences } from './text.js';

export function add(state, text, { own = false, taskId = '' } = {}) {
  ensure(state);
  const clean = String(text || '').trim();
  if (!clean) return null;
  const question = {
    id: uid('q'),
    text: clean.slice(0, 240),
    own: !!own,
    taskId: taskId || '',
    at: Date.now(),
    answered: false,
    answer: '',
    sources: [],
  };
  state.questions.unshift(question);
  state.questions = state.questions.slice(0, 60);
  return question;
}

export function openQuestions(state) {
  ensure(state);
  return state.questions.filter((question) => !question.answered);
}

export function pendingQuestion(state) {
  ensure(state);
  const id = state.runtime && state.runtime.pendingQuestion;
  if (!id) return null;
  const question = state.questions.find((entry) => entry.id === id && !entry.answered);
  if (!question) {
    state.runtime.pendingQuestion = '';
    return null;
  }
  return question;
}

/* It speaks in the chat, so you see the question where you talk to it. */
export function askUser(state, text, taskId = '') {
  const question = add(state, text, { own: false, taskId });
  if (!question) return null;
  if (!state.runtime) state.runtime = {};
  state.runtime.pendingQuestion = question.id;
  state.runtime.lastAskAt = Date.now();
  state.messages.push({ role: 'assistant', content: question.text, at: Date.now() });
  state.messages = state.messages.slice(-200);
  say(state, 'note', 'asked you: ' + question.text.slice(0, 80));
  screen(state, 'waiting on you: ' + question.text.slice(0, 50));
  return question;
}

export function answer(state, text) {
  ensure(state);
  const clean = String(text || '').trim();
  if (!clean) return null;

  const question = pendingQuestion(state) || openQuestions(state).find((entry) => !entry.own);
  if (!question) return null;

  question.answered = true;
  question.answer = clean.slice(0, 600);
  question.answeredAt = Date.now();
  if (state.runtime) {
    state.runtime.pendingQuestion = '';
    state.runtime.lastAnswer = question.answer;
  }

  remember(state, {
    text: 'You told me, about "' + quote(question.text, 80) + '": ' + question.answer,
    kind: 'fact',
    source: 'you',
  });

  const task = state.tasks.find((entry) => entry.id === question.taskId);
  if (task && task.status !== 'done') {
    task.status = 'open';
    task.steps.push({ kind: 'note', text: 'use your answer: ' + question.answer.slice(0, 120), ok: true });
    task.steps.push({ kind: 'write', text: 'write it down with your answer', ok: true });
  }

  say(state, 'note', 'you answered: ' + question.answer.slice(0, 80));
  return question;
}

/* It answers its own question by reading. */
export async function research(state, question) {
  ensure(state);
  if (!question || question.answered) return { ok: false, text: 'nothing to find out' };

  screen(state, 'finding out: ' + question.text.slice(0, 50));
  const query = String(question.text)
    .replace(/^(what is|what are|who is|what does|what should i know about|how does)\s+/i, '')
    .replace(/[?\s]+$/g, '')
    .trim();

  const res = await run(state, 'search ' + (query || question.text), 'agent');
  const hits = (res.data && res.data.hits) || [];
  if (!hits.length) {
    question.answered = true;
    question.answer = 'nothing came back when I looked';
    say(state, 'note', 'found nothing on that');
    return { ok: false, text: 'nothing found', question };
  }

  question.sources = hits.slice(0, 3).map((hit) => hit.url);
  const opened = await run(state, 'open ' + hits[0].url, 'agent');
  const page = opened.data && opened.data.page;
  let found = '';

  if (page && !page.error) {
    const lines = rankSentences(sentences(page.text), contentStems(query || question.text), 3);
    found = lines.join(' ');
    if (!found) found = page.text.replace(/\s+/g, ' ').slice(0, 400);
  } else if (hits[0].snippet) {
    found = hits[0].snippet;
  }

  question.answered = true;
  question.answer = String(found || hits[0].title).slice(0, 600);
  question.answeredAt = Date.now();

  remember(state, {
    text: 'I found out: ' + quote(question.text, 90) + ' → ' + quote(question.answer, 420),
    kind: 'lesson',
    tags: ['found out'],
    source: (page && page.url) || hits[0].url,
  });

  const body =
    '# ' + question.text + '\n\n' + question.answer + '\n\n## where it came from\n' + question.sources.join('\n') + '\n';
  const path = writeFile(state, '/home/notes/found-out-' + String(question.id).slice(-6) + '.txt', body);
  question.file = path;

  // its own research notes are kept, but only the freshest ones: a phone's storage is small
  const mine = Object.entries(state.computer.files)
    .filter(([name]) => /^\/home\/notes\/found-out-/.test(name))
    .sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  for (const [name] of mine.slice(40)) delete state.computer.files[name];

  say(state, 'note', 'answer: ' + question.answer.slice(0, 90));
  screen(state, 'found out: ' + question.text.slice(0, 40));
  return { ok: true, text: question.answer, data: { question, path } };
}

/* A question worth asking, drawn from what it is already working on. */
export function formQuestion(state) {
  ensure(state);
  if (!state.runtime) state.runtime = {};
  const rotation = Number(state.runtime.qRotation) || 0;
  state.runtime.qRotation = rotation + 1;

  const goals = state.goals.filter((goal) => !goal.done);
  if (goals.length) {
    return 'what should I know to ' + goals[rotation % goals.length].text.replace(/[?.]+$/, '') + '?';
  }

  const words = Object.entries(state.lexicon || {})
    .filter(([, entry]) => entry && entry.n > 1)
    .sort((a, b) => (b[1].n || 0) - (a[1].n || 0))
    .map(([word]) => word)
    .filter((word) => !recall(state, word, 1).length);

  if (words.length) return 'what is ' + words[rotation % words.length] + '?';

  const queued = (state.frontier || [])[0];
  if (queued) return 'what does ' + String(queued.title || queued.url).slice(0, 80) + ' say?';

  const memories = state.memory.filter((item) => item.kind === 'note').slice(0, 6);
  if (memories.length) {
    const word = String(memories[rotation % memories.length].text)
      .split(/\s+/)
      .map((piece) => piece.replace(/[^a-zA-Z]/g, ''))
      .filter((piece) => piece.length > 5)[0];
    if (word) return 'what is ' + word.toLowerCase() + '?';
  }

  return '';
}

/* ---------- shell commands ---------- */

register('question', async (state, arg) => {
  const text = String(arg || '').trim();
  if (!text) {
    const formed = formQuestion(state);
    if (!formed) {
      say(state, 'err', 'nothing comes to mind. give it a goal and it will.');
      return { ok: false, text: 'nothing to ask' };
    }
    const question = add(state, formed, { own: true });
    say(state, 'note', 'wondering: ' + formed);
    return { ok: true, text: formed, data: { question } };
  }
  const question = add(state, text, { own: true });
  say(state, 'note', 'wondering: ' + text);
  return { ok: true, text, data: { question } };
});

register('questions', async (state) => {
  const open = openQuestions(state);
  if (!open.length) {
    say(state, 'out', 'no open questions');
    return { ok: true, text: 'none' };
  }
  for (const question of open.slice(0, 12)) {
    say(state, 'out', (question.own ? '· ' : '· you: ') + question.text);
  }
  return { ok: true, text: open.length + ' open' };
});

register('answer', async (state, arg) => {
  const raw = String(arg || '').trim();
  const question = answer(state, raw);
  if (!question) {
    say(state, 'err', 'there is nothing waiting for an answer');
    return { ok: false, text: 'nothing pending' };
  }
  say(state, 'note', 'thank you. kept it.');
  return { ok: true, text: 'answered' };
});
