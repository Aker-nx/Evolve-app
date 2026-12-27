/* Tasks: what it was asked to do, broken into steps it can actually take,
   run one step at a time in its own shell. A task finishes when its steps do,
   and what it found is written to its disk either way. */

import { uid } from './store.js';
import { register, run, say, screen, writeFile, ensure, presentEdit } from './computer.js';
import { remember } from './memory.js';
import * as questions from './questions.js';
import { contentStems, quote, rankSentences, sentences } from './text.js';

function slug(text) {
  return (
    String(text || 'note')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'note'
  );
}

function cleanTopic(request) {
  return String(request || '')
    .replace(/^(?:please\s+)?(?:can you\s+)?(?:make a task(?: to| for| about)?|task(?: to| for| about)?|find out(?: about)?|research|look up|find|search for|search|learn about|study|tell me about|write (?:a )?(?:note|file|page) about|i want to know|i want|do this)\s*[:\-]?\s*/i, '')
    .replace(/^\s*and\s+/i, '')
    .replace(/[?.!]+$/, '')
    .trim() || String(request || '').trim();
}

export function planFor(request) {
  const text = String(request || '').toLowerCase();
  const topic = cleanTopic(request);

  const compare = String(request || '').split(/\s+(?:vs\.?|versus|or|and)\s+/i).map((part) => part.trim()).filter(Boolean);
  if (/compare|difference|\bvs\b|versus/.test(text) && compare.length >= 2) {
    return [
      { kind: 'search', query: cleanTopic(compare[0]), text: 'search ' + cleanTopic(compare[0]) },
      { kind: 'search', query: cleanTopic(compare[1]), text: 'search ' + cleanTopic(compare[1]) },
      { kind: 'write', text: 'write what I found on both' },
      { kind: 'note', text: 'keep the comparison' },
    ];
  }

  if (/^(remember|note|keep)\b/i.test(String(request || '').trim())) {
    return [
      { kind: 'note', text: 'keep it: ' + topic },
      { kind: 'write', text: 'write it down' },
    ];
  }

  return [
    { kind: 'search', query: topic, text: 'search ' + topic },
    { kind: 'open', text: 'open the best page' },
    { kind: 'write', text: 'write down what it said' },
    { kind: 'note', text: 'keep what I found' },
  ];
}

export function create(state, request, { source = 'you' } = {}) {
  ensure(state);
  const clean = String(request || '').trim();
  if (!clean) return null;

  const task = {
    id: uid('task'),
    title: clean.slice(0, 160),
    request: clean.slice(0, 400),
    source,
    steps: planFor(clean),
    index: 0,
    status: 'open',
    urls: [],
    findings: [],
    files: [],
    results: [],
    at: Date.now(),
    updatedAt: Date.now(),
  };

  state.tasks.unshift(task);
  state.tasks = state.tasks.slice(0, 30);
  screen(state, 'task: ' + task.title.slice(0, 40));
  say(state, 'note', 'task ' + task.steps.length + ' steps: ' + task.title.slice(0, 90));
  return task;
}

export function activeTask(state) {
  ensure(state);
  return state.tasks.find((task) => task.status === 'open' || task.status === 'running') || null;
}

export function progress(task) {
  const done = task.steps.filter((step) => step.done).length;
  return done + '/' + task.steps.length;
}

function findingsText(task) {
  const parts = ['# ' + task.title, '', 'asked: ' + task.request, '', '## what I read'];
  if (task.findings.length) {
    for (const finding of task.findings) {
      parts.push('', '### ' + (finding.title || finding.url), finding.url);
      for (const line of finding.lines || []) parts.push('', quote(line, 500));
    }
  } else if (task.results.length) {
    for (const line of task.results) parts.push('', '- ' + line);
  } else {
    parts.push('', 'Nothing came back that I could read.');
  }
  if (task.answer) parts.push('', '## what you told me', '', task.answer);
  parts.push('', '## when', new Date(task.at).toLocaleString());
  return parts.join('\n');
}

function finish(state, task) {
  task.status = task.steps.every((step) => step.ok === false) ? 'stuck' : 'done';
  task.updatedAt = Date.now();
  task.index = task.steps.length;

  const summary = findingsText(task);
  if (!task.files.length && task.findings.length) {
    const path = writeFile(state, '/home/notes/' + slug(task.title) + '.txt', summary);
    task.files.push(path);
  }

  const reached = task.status === 'done';
  if (reached) state.stats.tasksDone = (state.stats.tasksDone || 0) + 1;
  remember(state, {
    text: (reached ? 'I finished: ' : 'I could not finish: ') + task.title + '. ' + summary.replace(/\s+/g, ' ').slice(0, 380),
    kind: reached ? 'note' : 'lesson',
    tags: ['task'],
    source: task.files[0] || 'its own task',
  });

  screen(state, (reached ? 'done: ' : 'stuck: ') + task.title.slice(0, 40));
  say(state, reached ? 'note' : 'err', (reached ? 'task done: ' : 'task stuck: ') + task.title.slice(0, 90));

  if (!reached && !state.questions.some((question) => question.taskId === task.id && !question.answered)) {
    questions.askUser(
      state,
      'I could not finish "' + task.title.slice(0, 80) + '". What I found: ' + quote(summary.replace(/\s+/g, ' '), 200) + ' Can you tell me what I am missing?',
      task.id
    );
  }

  // it says so where you talk to it, not only in the log
  if (task.source === 'you') {
    const lines = [
      reached ? 'Done: ' + task.title : 'I got stuck on: ' + task.title,
      task.files[0] ? 'I wrote what I found in ' + task.files[0] + ' — read it in Computer.' : '',
    ].filter(Boolean);
    state.messages.push({ role: 'assistant', content: lines.join('\n\n'), at: Date.now() });
    state.messages = state.messages.slice(-200);
  }

  return task;
}

export async function step(state) {
  ensure(state);
  const task = activeTask(state);
  if (!task) return { ok: false, text: 'no task to run' };
  if (task.status === 'waiting') return { ok: false, text: 'waiting on your answer' };

  const current = task.steps[task.index];
  if (!current) {
    finish(state, task);
    return { ok: true, text: 'done' };
  }

  task.status = 'running';
  task.updatedAt = Date.now();
  screen(state, task.title.slice(0, 36) + ' — ' + (task.index + 1) + '/' + task.steps.length);
  say(state, 'note', 'step ' + (task.index + 1) + '/' + task.steps.length + ': ' + current.text);

  switch (current.kind) {
    case 'search': {
      const query = current.query || cleanTopic(task.title);
      const result = await run(state, 'search ' + query, 'agent');
      const hits = (result.data && result.data.hits) || [];
      task.urls = hits.map((hit) => hit.url);
      task.results.push(...hits.slice(0, 3).map((hit) => hit.title + ' — ' + hit.url));
      current.ok = hits.length > 0;
      current.note = hits.length ? hits.length + ' results' : 'nothing came back';
      break;
    }

    case 'open': {
      const url = current.url || task.urls[0];
      if (!url) {
        current.ok = false;
        current.note = 'no address to open';
        break;
      }
      const result = await run(state, 'open ' + url, 'agent');
      const page = result.data && result.data.page;
      if (page && !page.error) {
        const lines = rankSentences(sentences(page.text), contentStems(task.title), 3);
        task.findings.push({
          url: page.url,
          title: page.title || page.url,
          lines: lines.length ? lines : [page.text.replace(/\s+/g, ' ').slice(0, 320)],
        });
        current.ok = true;
        current.note = 'read ' + String(page.title || page.url).slice(0, 50);
        task.urls = task.urls.filter((entry) => entry !== url);
      } else {
        current.ok = false;
        current.note = (page && page.error) || 'could not read it';
      }
      break;
    }

    case 'write': {
      const body = findingsText(task);
      await presentEdit(state, '/home/notes/' + slug(task.title) + '.txt', body);
      const path = writeFile(state, '/home/notes/' + slug(task.title) + '.txt', body);
      if (!task.files.includes(path)) task.files.push(path);
      current.ok = true;
      current.note = 'wrote ' + path;
      say(state, 'note', 'wrote ' + path + ' (' + body.length + 'b)');
      break;
    }

    case 'note': {
      const summary = findingsText(task).replace(/\s+/g, ' ');
      remember(state, {
        text: task.title + ': ' + summary.slice(0, 400),
        kind: 'note',
        tags: ['task'],
        source: task.files[0] || 'its own task',
      });
      current.ok = true;
      current.note = 'kept it';
      break;
    }

    case 'ask': {
      const question = current.text || ('what should I do about ' + task.title + '?');
      questions.askUser(state, question, task.id);
      task.status = 'waiting';
      current.ok = false;
      current.note = 'waiting on you';
      return { ok: false, text: 'asked you a question' };
    }

    default: {
      current.ok = true;
      current.note = 'nothing to do';
      break;
    }
  }

  current.done = true;
  task.index++;

  if (task.index >= task.steps.length) {
    finish(state, task);
  } else if (task.status !== 'waiting') {
    task.status = 'open';
  }

  return { ok: true, text: current.note || '' };
}

/* ---------- shell commands ---------- */

register('task', async (state, arg, who) => {
  const request = String(arg || '').trim();
  if (!request) {
    say(state, 'err', 'task: what should I do?');
    return { ok: false, text: 'nothing to do' };
  }
  const task = create(state, request, { source: who || 'you' });
  if (!task) return { ok: false, text: 'could not start it' };
  return { ok: true, text: 'task started: ' + task.title, data: { task } };
});

register('tasks', async (state) => {
  ensure(state);
  const open = state.tasks.filter((task) => task.status !== 'done');
  if (!state.tasks.length) {
    say(state, 'out', 'no tasks yet. give it one: task find out what a used Nikon F3 costs');
    return { ok: true, text: 'none' };
  }
  for (const task of state.tasks.slice(0, 10)) {
    say(state, 'out', '[' + task.status + '] ' + task.title.slice(0, 80) + '  (' + progress(task) + ')');
  }
  return { ok: true, text: open.length + ' open', data: { tasks: state.tasks } };
});

register('step', async (state) => {
  const task = activeTask(state);
  if (!task) {
    say(state, 'err', 'no task to run');
    return { ok: false, text: 'no task' };
  }
  const result = await step(state);
  return result;
});

register('drop', async (state, arg) => {
  const needle = String(arg || '').trim().toLowerCase();
  const index = state.tasks.findIndex((task) => task.id.toLowerCase() === needle || task.id.toLowerCase().endsWith(needle.slice(-6)));
  if (index < 0) {
    say(state, 'err', 'no task like that');
    return { ok: false, text: 'not found' };
  }
  const [task] = state.tasks.splice(index, 1);
  say(state, 'note', 'dropped: ' + task.title.slice(0, 80));
  return { ok: true, text: 'dropped' };
});
