/* What it can do, as actions it runs by itself.
   Each returns what came back, and the piece of data the answer is built from. */

import { uid } from './store.js';
import { searchWeb, readPage } from './net.js';
import { remember, recall, forget } from './memory.js';
import { harvest, markSeen } from './frontier.js';
import { calculate } from './calc.js';
import { addRule, composeTool } from './learn.js';
import { runSkill } from './skills.js';
import { quote, titleFromUrl } from './text.js';
import { parse } from './parse.js';

export const ACTIONS = [
  { name: 'web_search', about: 'search the open web and list what came back' },
  { name: 'open_url', about: 'read a page that allows it, and the links on it' },
  { name: 'remember', about: 'keep something it found' },
  { name: 'recall', about: 'look through what it already knows' },
  { name: 'forget', about: 'drop a memory' },
  { name: 'set_goal', about: 'keep a goal to work on alone' },
  { name: 'journal', about: 'write in its log' },
  { name: 'math', about: 'work out an exact sum' },
  { name: 'summary', about: 'summarise the page it read last' },
  { name: 'teach', about: 'learn a phrasing from you' },
  { name: 'make_tool', about: 'assemble a tool of its own' },
  { name: 'run_tool', about: 'run a tool it wrote' },
  { name: 'rename', about: 'change its own name' },
];

function okAction(text, label, detail, data) {
  return { ok: true, text, label: label || 'done', detail: detail || '', data: data || {} };
}

function failAction(text, label, detail) {
  return { ok: false, text, label: label || 'could not', detail: detail || '', data: {} };
}

async function webSearch(state, args) {
  const query = String(args.query || '').trim();
  if (!query) return failAction('There was nothing to search for.', 'web_search', 'no words');

  const hits = await searchWeb(query, { limit: Math.max(3, Number(state.settings.maxResults) || 5) });
  state.stats.searches = (state.stats.searches || 0) + 1;
  if (hits.length) {
    harvest(state, hits.map((hit) => ({ url: hit.url, title: hit.title })), 'its own search');
    state.runtime.lastHits = hits.slice(0, 5).map((hit) => ({ url: hit.url, title: hit.title }));
  }

  return {
    ok: hits.length > 0,
    text: hits.length ? hits.length + ' results for ' + query : 'Nothing came back for ' + query,
    label: 'web_search',
    detail: hits.length ? hits.length + ' results' : 'nothing found',
    data: { hits, query },
  };
}

async function openUrl(state, args, previous) {
  let url = String(args.url || '').trim();
  if (!url && args.from === 'best') {
    const search = previous
      .slice()
      .reverse()
      .find((out) => out.action === 'web_search' && out.data && out.data.hits && out.data.hits.length);
    if (search) url = search.data.hits[0].url;
  }
  if (!url) return failAction('I had no page to open.', 'open_url', 'no address');

  const page = await readPage(url, { maxChars: 9000 });
  if (page.error) {
    remember(state, {
      text: 'I could not read ' + url + ' from this browser: ' + page.error + '.',
      kind: 'lesson',
      source: 'its own reading',
    });
    return {
      ok: false,
      text: 'I could not open that page: ' + page.error,
      label: 'open_url',
      detail: 'could not read it',
      data: { page },
    };
  }

  markSeen(state, page.url);
  const queued = harvest(state, page.links, page.url);
  state.stats.pagesRead = (state.stats.pagesRead || 0) + 1;
  state.pages.unshift({
    url: page.url,
    title: page.title || titleFromUrl(page.url),
    text: page.text.slice(0, 20000),
    links: (page.links || []).slice(0, 20),
    query: String(args.query || ''),
    at: Date.now(),
  });
  state.pages = state.pages.slice(0, 5);

  remember(state, {
    text: (page.title || page.url) + ' — ' + page.url + ': ' + page.text.replace(/\s+/g, ' ').slice(0, 420),
    kind: 'note',
    tags: ['read'],
    source: page.url,
  });

  return okAction('Read ' + (page.title || page.url), 'open_url', 'read' + (queued ? ', ' + queued + ' links queued' : ''), {
    page,
  });
}

function rememberAction(state, args, previous) {
  let text = String(args.text || '').trim();

  if (!text && args.from === 'lastPage' && state.pages[0]) {
    const page = state.pages[0];
    text = (page.title || page.url) + ' — ' + page.url + ': ' + page.text.replace(/\s+/g, ' ').slice(0, 420);
  }

  if (!text && args.from === 'previous') {
    const withPage = previous.slice().reverse().find((out) => out.data && out.data.page && !out.data.page.error);
    const withHits = previous.slice().reverse().find((out) => out.data && out.data.hits && out.data.hits.length);
    if (withPage) {
      const page = withPage.data.page;
      text = (page.title || page.url) + ' — ' + page.url + ': ' + page.text.replace(/\s+/g, ' ').slice(0, 420);
    } else if (withHits) {
      text = withHits.data.hits
        .slice(0, 3)
        .map((hit) => hit.title + ' — ' + hit.url + (hit.snippet ? ': ' + hit.snippet : ''))
        .join('\n');
    }
  }

  if (!text) return failAction('There was nothing to keep.', 'remember', 'nothing to keep');

  const result = remember(state, { text, kind: args.kind || 'fact', tags: args.tags, source: args.source || '' });
  if (!result.ok) return failAction(result.error, 'remember', 'nothing kept');
  return okAction(
    result.repeated ? 'I already knew that, so it is stronger now: ' + quote(text, 140) : 'Kept: ' + quote(text, 170),
    'remember',
    result.repeated ? 'already knew it' : 'kept',
    { item: result.item }
  );
}

function recallAction(state, args) {
  const query = String(args.query || '').trim();
  const hits = recall(state, query, 6);
  return {
    ok: hits.length > 0,
    text: hits.length ? hits.length + ' memories on ' + query : 'Nothing on ' + query + ' yet',
    label: 'recall',
    detail: hits.length ? hits.length + ' memories' : 'nothing yet',
    data: { hits, query },
  };
}

function forgetAction(state, args) {
  const query = String(args.query || '').trim();
  const result = forget(state, query);
  if (!result.ok) return failAction('Nothing in my memory matches "' + query + '".', 'forget', 'no match');
  return okAction('Dropped: ' + quote(result.item.text, 150), 'forget', 'dropped', { item: result.item });
}

function goalAction(state, args) {
  const text = String(args.text || '').trim();
  if (!text) return failAction('No goal to keep.', 'set_goal', 'empty');
  if (state.goals.some((goal) => !goal.done && goal.text.toLowerCase() === text.toLowerCase())) {
    return okAction('That goal is already open: ' + text, 'set_goal', 'already open', {});
  }
  const goal = { id: uid('goal'), text: text.slice(0, 300), done: false, at: Date.now() };
  state.goals.unshift(goal);
  state.goals = state.goals.slice(0, 30);
  return okAction('Goal set: ' + goal.text, 'set_goal', 'kept', { goal });
}

function journalAction(state, args) {
  const entry = {
    id: uid('log'),
    at: Date.now(),
    kind: String(args.kind || 'note').slice(0, 20),
    title: String(args.title || 'A note').slice(0, 160),
    detail: String(args.detail || '').slice(0, 900),
    auto: !!args.auto,
  };
  state.journal.unshift(entry);
  state.journal = state.journal.slice(0, 300);
  return okAction('Wrote in the log: ' + entry.title, 'journal', 'written', { entry });
}

function mathAction(args) {
  const expression = String(args.expression || '').trim();
  const result = calculate(expression);
  if (!result.ok) return failAction(result.error, 'math', 'could not work it out');
  return okAction(expression.replace(/\s+/g, ' ') + ' = ' + result.display, 'math', 'worked it out', {
    value: result.value,
    expression,
  });
}

function summaryAction(state) {
  const page = state.pages[0];
  if (!page) return failAction('I have not read a page yet.', 'summary', 'nothing read');
  return okAction('Summarising ' + (page.title || page.url), 'summary', 'from the last page', { page });
}

function teachAction(state, args) {
  const pattern = String(args.pattern || '').trim();
  const action = String(args.action || '').trim();
  if (!pattern || !action) return failAction('A rule needs a phrasing and what to do.', 'teach', 'incomplete');

  let intent = 'search';
  try {
    const parsed = parse(action, []);
    if (parsed.frames[0] && parsed.frames[0].intent && parsed.frames[0].intent !== 'unknown') {
      intent = parsed.frames[0].intent;
    }
  } catch {}

  const result = addRule(state, { pattern, action, intent });
  if (!result.ok) return failAction(result.error, 'teach', 'not kept');

  return okAction(
    'When you say "' + pattern + '", I will ' + action + '. It is my rule now, and I read it before anything else.',
    'teach',
    result.replaced ? 'rule updated' : 'rule learned',
    { rule: result.rule }
  );
}

function makeToolAction(state, args) {
  const request = String(args.request || '').trim();
  if (!request) return failAction('Tell me what the tool should do.', 'make_tool', 'empty');

  const result = composeTool(state, request);
  if (!result.ok) return failAction(result.error, 'make_tool', 'no block for it');

  return okAction(
    'I assembled a tool: ' +
      result.name +
      ' — ' +
      result.description +
      '\nRun it with: use your tool ' +
      result.name +
      ' on <a link or a subject>.\n\n```js\n' +
      result.code +
      '\n```',
    'make_tool',
    result.replaced ? 'rebuilt' : 'made',
    { tool: result.name }
  );
}

async function runToolAction(state, args) {
  const name = String(args.name || '').trim();
  const skill = state.skills.find((entry) => entry.name === name);
  if (!skill) {
    const mine = state.skills.map((s) => s.name).join(', ') || 'none yet';
    return failAction('I have no tool called "' + name + '". Mine are: ' + mine, 'run_tool', 'no such tool');
  }

  const input = String(args.input || '').trim();
  try {
    const text = await runSkill(skill, { input }, { state, emit: () => {} });
    skill.runs = (skill.runs || 0) + 1;
    skill.lastError = '';
    return okAction(String(text), 'run_tool', 'ran ' + name, { tool: name });
  } catch (e) {
    const message = String((e && e.message) || e).slice(0, 200);
    skill.runs = (skill.runs || 0) + 1;
    skill.lastError = message;
    remember(state, {
      text: 'My tool "' + name + '" failed: ' + message + '. Its code needs fixing.',
      kind: 'lesson',
      source: 'its own tools',
    });
    return failAction('My tool "' + name + '" failed: ' + message, 'run_tool', 'broken');
  }
}

function renameAction(state, args) {
  const name = String(args.name || '').trim().slice(0, 40);
  if (!name) return failAction('That is not a name.', 'rename', 'empty');
  state.self.name = name;
  state.self.version = (state.self.version || 1) + 1;
  return okAction('I am ' + name + ' now.', 'rename', 'renamed', { name });
}

export async function runAction(name, args, ctx) {
  const state = ctx.state;
  const previous = ctx.previous || [];
  const safeArgs = args && typeof args === 'object' ? args : {};

  try {
    switch (name) {
      case 'web_search':
        return await webSearch(state, safeArgs);
      case 'open_url':
        return await openUrl(state, safeArgs, previous);
      case 'remember':
        return rememberAction(state, safeArgs, previous);
      case 'recall':
        return recallAction(state, safeArgs);
      case 'forget':
        return forgetAction(state, safeArgs);
      case 'set_goal':
        return goalAction(state, safeArgs);
      case 'journal':
        return journalAction(state, safeArgs);
      case 'math':
        return mathAction(safeArgs);
      case 'summary':
        return summaryAction(state, safeArgs);
      case 'teach':
        return teachAction(state, safeArgs);
      case 'make_tool':
        return makeToolAction(state, safeArgs);
      case 'run_tool':
        return await runToolAction(state, safeArgs);
      case 'rename':
        return renameAction(state, safeArgs);
      default:
        return failAction('I do not know how to ' + name + '.', name, 'unknown action');
    }
  } catch (e) {
    return failAction('That broke: ' + ((e && e.message) || e), name, 'broke');
  }
}
