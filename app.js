/* The screen: the chat, its mind, its log, and how it is set up.
   Everything here is on the phone: no key, no account, no model service. */

import { state, save, saveNow, subscribe, resetState, exportState } from './store.js';
import { send, isBusy } from './agent.js';
import * as autonomy from './autonomy.js';
import { checkSyntax, runSkill } from './skills.js';
import { removeRule, addRule } from './learn.js';
import { parse } from './parse.js';
import { quote } from './text.js';
import { ensure as ensureComputer } from './computer.js';
import { mountDesktop } from './desktop.js';
import * as tasks from './tasks.js';
import { answer as answerQuestion } from './questions.js';

const $ = (sel) => document.querySelector(sel);

let activeView = 'chat';
let inFlight = false;
let liveHost = null;
let liveBuffer = '';
let lastError = '';

/* ---------------- helpers ---------------- */

const ENTITY = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ENTITY[c]);
}

function md(text) {
  const stash = [];
  let s = esc(text);

  s = s.replace(/```[a-z]*\n?([\s\S]*?)```/g, (m, code) => {
    stash.push('<pre><code>' + code.replace(/^\n/, '') + '</code></pre>');
    return '\u0000' + (stash.length - 1) + '\u0000';
  });

  s = s.replace(/`([^`\n]+)`/g, (m, code) => {
    stash.push('<code>' + code + '</code>');
    return '\u0000' + (stash.length - 1) + '\u0000';
  });

  s = s.replace(/\[([^\]\n]{1,120})\]\((https?:\/\/[^)\s]{4,400})\)/g, (m, label, url) => {
    stash.push('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>');
    return '\u0000' + (stash.length - 1) + '\u0000';
  });

  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');

  s = s.replace(/(https?:\/\/[^\s<>\u0000]{6,400})/g, (m, url) => {
    stash.push('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + '</a>');
    return '\u0000' + (stash.length - 1) + '\u0000';
  });

  const html = s
    .split(/\n{2,}/)
    .map((block) => {
      if (/^\u0000\d+\u0000$/.test(block.trim())) return block.trim();
      const lines = block.split('\n');
      if (lines.every((line) => /^\s*[-•*]\s+\S/.test(line))) {
        return '<ul>' + lines.map((line) => '<li>' + line.replace(/^\s*[-•*]\s+/, '') + '</li>').join('') + '</ul>';
      }
      return '<p>' + lines.join('<br>') + '</p>';
    })
    .join('');

  return html.replace(/\u0000(\d+)\u0000/g, (m, i) => stash[Number(i)] || '');
}

function pulse(kind) {
  const el = $('#pulse');
  if (el) el.className = 'pulse' + (kind ? ' ' + kind : '');
}

function toast(message) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = String(message);
  el.classList.add('on');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('on'), 2600);
}

function scrollDown(force) {
  const thread = $('#thread');
  if (!thread) return;
  const near = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 180;
  if (force || near) thread.scrollTop = thread.scrollHeight;
}

function isEditing(root) {
  const active = document.activeElement;
  return !!active && root.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
}

/* ---------------- the chat ---------------- */

function messageNode(message) {
  const el = document.createElement('div');
  if (message.role === 'user') {
    el.className = 'msg msg-user';
    el.innerHTML = '<div class="body">' + md(message.content) + '</div>';
  } else {
    el.className = 'msg msg-assistant';
    el.innerHTML =
      '<div class="who">' + esc(state.self.name) + '</div><div class="body">' + md(message.content) + '</div>';
  }
  return el;
}

const STARTERS = [
  'what is 15% of 80',
  'convert 5 miles to km',
  'what time is it',
  'remember that I shoot film',
  'what is the Nikon F3',
  'task find out about volcanoes',
];

function emptyCard() {
  const el = document.createElement('div');
  el.className = 'empty';
  el.innerHTML =
    '<h3>' + esc(state.self.name) + ' runs here, on its own</h3>' +
    'No key, no account, no model: understanding is its own rules, memory and arithmetic, and it reads the open web directly.<br><br>' +
    '<span class=\"note\">Tap one to try it</span>' +
    '<div class=\"starters\">' +
    STARTERS.map((t) => '<button type=\"button\" class=\"starter\" data-try=\"' + esc(t) + '\">' + esc(t) + '</button>').join('') +
    '</div>' +
    '<br>You can also teach it a phrasing: \"when I say dig you should search for archaeology\". ' +
    'It reads and tidies what it knows with nobody asking. Watch it in <strong>Log</strong>.';
  el.addEventListener('click', (event) => {
    const chip = event.target.closest && event.target.closest('[data-try]');
    if (!chip) return;
    const input = $('#input');
    input.value = chip.getAttribute('data-try');
    $('#send').click();
  });
  return el;
}

function renderThread() {
  const thread = $('#thread');
  if (!thread) return;
  thread.innerHTML = '';
  if (!state.messages.length) thread.appendChild(emptyCard());
  else for (const message of state.messages) thread.appendChild(messageNode(message));

  if (lastError) {
    const el = document.createElement('div');
    el.className = 'chip err';
    el.innerHTML = '<b>stopped</b> ' + esc(lastError);
    thread.appendChild(el);
  }

  liveHost = document.createElement('div');
  liveHost.className = 'live';
  thread.appendChild(liveHost);
  scrollDown();
}

function appendUserBubble(text) {
  if (!liveHost) return;
  const el = document.createElement('div');
  el.className = 'msg msg-user';
  el.innerHTML = '<div class="body">' + md(text) + '</div>';
  liveHost.parentNode.insertBefore(el, liveHost);
  scrollDown(true);
}

function makeUi() {
  if (!liveHost) renderThread();
  liveHost.innerHTML = '';
  liveBuffer = '';

  const status = document.createElement('div');
  status.className = 'chip';
  status.innerHTML = '<span class="spin"></span><b>thinking</b>';
  liveHost.appendChild(status);

  let streamEl = null;
  const pending = [];

  function startStream() {
    streamEl = document.createElement('div');
    streamEl.className = 'msg msg-assistant';
    streamEl.innerHTML = '<div class="who">' + esc(state.self.name) + '</div><div class="body"></div>';
    liveHost.appendChild(streamEl);
  }

  return {
    status(text) {
      const bold = status.querySelector('b');
      if (bold) bold.textContent = text;
      pulse('busy');
    },
    delta(chunk) {
      if (!chunk) return;
      if (!streamEl) startStream();
      liveBuffer += chunk;
      streamEl.querySelector('.body').innerHTML = md(liveBuffer) + '<span class="caret"></span>';
      scrollDown();
    },
    interim(text) {
      const el = document.createElement('div');
      el.className = 'msg msg-assistant';
      el.innerHTML = '<div class="body">' + md(text) + '</div>';
      liveHost.appendChild(el);
      streamEl = null;
      liveBuffer = '';
      scrollDown();
    },
    note(text) {
      const el = document.createElement('div');
      el.className = 'chip';
      el.textContent = String(text).slice(0, 140);
      liveHost.appendChild(el);
      scrollDown();
    },
    toolStart(name, summary) {
      const el = document.createElement('div');
      el.className = 'chip';
      el.innerHTML = '<span class="spin"></span><b>' + esc(name) + '</b> ' + esc(summary || '');
      liveHost.appendChild(el);
      pending.push({ name, el });
      scrollDown();
    },
    toolEnd(name, label, detail, ok) {
      const index = pending.findIndex((item) => item.name === name);
      const item = index >= 0 ? pending.splice(index, 1)[0] : null;
      const el = document.createElement('div');
      el.className = 'chip ' + (ok === false ? 'err' : 'ok');
      el.innerHTML = '<b>' + esc(label || name) + '</b>' + (detail ? ' ' + esc(detail) : '');
      if (item) item.el.replaceWith(el);
      else liveHost.appendChild(el);
      scrollDown();
    },
    error(message) {
      lastError = String(message || 'Something went wrong.');
      toast(lastError.slice(0, 130));
      status.className = 'chip err';
      status.innerHTML = '<b>stopped</b> ' + esc(lastError);
      pulse('');
      inFlight = false;
      setSending(false);
    },
    finish() {
      if (status.parentNode) status.remove();
      if (streamEl && streamEl.parentNode) streamEl.remove();
      pulse(autonomy.isEnabled() ? 'live' : '');
    },
  };
}

function setSending(on) {
  const button = $('#send');
  const input = $('#input');
  if (button) button.disabled = on;
  if (input) input.readOnly = on;
}

/* ---------------- its mind ---------------- */

function renderMind() {
  const el = $('#view-mind');
  if (!el) return;

  const goals = state.goals;
  const memories = state.memory.slice().sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 40);
  const rules = state.rules.slice(0, 40);
  const tools = state.skills;
  const words = Object.entries(state.lexicon || {})
    .sort((a, b) => (b[1].n || 0) - (a[1].n || 0))
    .slice(0, 24)
    .map(([word, entry]) => word + (entry.n > 1 ? ' ×' + entry.n : ''));

  const goalList = goals.length
    ? goals
        .map(
          (goal) =>
            '<div class="item ' + (goal.done ? 'done' : '') + '">' +
            '<div class="item-head"><div class="item-title">' + esc(goal.text) + '</div>' +
            '<button class="btn small" data-goal="' + esc(goal.id) + '">' + (goal.done ? 'reopen' : 'done') + '</button>' +
            '</div></div>'
        )
        .join('')
    : '<p class="note">No goal. Say "work on ..." and it studies it while you are away.</p>';

  const memoryList = memories.length
    ? memories
        .map(
          (item) =>
            '<div class="item">' +
            '<div class="item-head"><div class="item-title">' + esc(quote(item.text, 220)) + '</div>' +
            '<button class="btn small danger" data-mem="' + esc(item.id) + '">forget</button></div>' +
            (item.source ? '<p class="item-body">' + esc(quote(item.source, 90)) + '</p>' : '') +
            '</div>'
        )
        .join('')
    : '<p class="note">Empty. It fills this by reading, and when you say "remember that ...".</p>';

  const ruleList = rules.length
    ? rules
        .map(
          (rule) =>
            '<div class="item">' +
            '<div class="item-head"><div class="item-title">"' + esc(rule.pattern) + '"</div>' +
            '<button class="btn small danger" data-rule="' + esc(rule.id) + '">drop</button></div>' +
            '<p class="item-body">' + esc(rule.intent) + (rule.action ? ' — ' + esc(rule.action) : '') +
            (rule.learned ? ' · learned from guessing' : '') + '</p></div>'
        )
        .join('')
    : '<p class="note">Only its built-in phrasings. Teach it one below, or say "when I say X you should Y".</p>';

  const toolList = tools.length
    ? tools
        .map(
          (tool) =>
            '<div class="item">' +
            '<div class="item-head"><div class="item-title">' + esc(tool.name) + '</div>' +
            '<span class="item-meta">' + (tool.runs || 0) + ' runs</span></div>' +
            '<p class="item-body">' + esc(tool.description) + (tool.lastError ? '<br><strong>broken: ' + esc(tool.lastError) + '</strong>' : '') + '</p>' +
            '<textarea class="grow code" data-tool-code="' + esc(tool.id) + '">' + esc(tool.code) + '</textarea>' +
            '<div class="row end" style="margin-top:8px">' +
            '<button class="btn small danger" data-tool-del="' + esc(tool.id) + '">Delete</button>' +
            '<button class="btn small primary" data-tool-save="' + esc(tool.id) + '">Save code</button>' +
            '</div></div>'
        )
        .join('')
    : '<p class="note">No tools yet. Say "make a tool that pulls the numbers off a page".</p>';

  el.innerHTML =
    '<div class="panel">' +
    '<h2>Self</h2>' +
    '<p class="panel-sub">Its name, and how it describes itself. Its words about itself, kept on the phone.</p>' +
    '<label class="field"><span>Name</span><input id="fName" type="text" value="' + esc(state.self.name) + '"></label>' +
    '<label class="field"><span>Who it is</span><textarea id="fPersona" class="grow">' + esc(state.self.persona) + '</textarea></label>' +
    '<label class="field"><span>Notes it always follows</span><textarea id="fDirectives" class="grow">' + esc(state.self.directives) + '</textarea></label>' +
    '<div class="row end"><button class="btn primary" id="saveSelf">Save</button></div>' +
    '</div>' +

    '<div class="panel">' +
    '<h2>Goals</h2>' +
    '<p class="panel-sub">It studies open goals on its own, and keeps what it learns.</p>' +
    '<div class="row"><input id="fGoal" type="text" placeholder="Something to work on"><button class="btn" id="addGoal">Add</button></div>' +
    '<div class="list">' + goalList + '</div>' +
    '</div>' +

    '<div class="panel">' +
    '<h2>What it knows</h2>' +
    '<p class="panel-sub">Everything it kept, newest first. The strongest of these is in front of it when it thinks.</p>' +
    '<div class="list">' + memoryList + '</div>' +
    '</div>' +

    '<div class="panel">' +
    '<h2>Rules of language</h2>' +
    '<p class="panel-sub">Phrasings it understands. It reads these before its built-in ones, and writes new ones itself.</p>' +
    '<div class="row"><input id="fPattern" type="text" placeholder="when I say ..."><input id="fAction" type="text" placeholder="... do this"><button class="btn" id="learnRule">Learn</button></div>' +
    '<div class="list">' + ruleList + '</div>' +
    '</div>' +

    '<div class="panel">' +
    '<h2>Tools it wrote</h2>' +
    '<p class="panel-sub">Assembled from its own blocks and run in this tab. Fix one here and it uses the new code.</p>' +
    '<div class="row"><input id="fToolRun" type="text" placeholder="tool name"><input id="fToolInput" type="text" placeholder="on what"><button class="btn" id="runToolNow">Run</button></div>' +
    '<div class="list">' + toolList + '</div>' +
    '</div>' +

    '<div class="panel">' +
    '<h2>Words it has met</h2>' +
    '<p class="panel-sub">' + Object.keys(state.lexicon || {}).length + ' words, from your messages and the pages it read.</p>' +
    '<p class="note">' + (words.length ? esc(words.join(' · ')) : 'Nothing yet.') + '</p>' +
    '</div>';

  const saveSelf = $('#saveSelf');
  if (saveSelf) {
    saveSelf.onclick = () => {
      state.self.name = $('#fName').value.trim() || state.self.name;
      state.self.persona = $('#fPersona').value.slice(0, 3000);
      state.self.directives = $('#fDirectives').value.slice(0, 3000);
      state.self.version = (state.self.version || 1) + 1;
      save();
      saveNow();
      $('#selfName').textContent = state.self.name;
      toast('Saved.');
      renderMind();
    };
  }

  const addGoalButton = $('#addGoal');
  if (addGoalButton) {
    addGoalButton.onclick = () => {
      const text = $('#fGoal').value.trim();
      if (!text) return;
      state.goals.unshift({
        id: 'goal_' + Math.random().toString(36).slice(2, 9),
        text: text.slice(0, 300),
        done: false,
        at: Date.now(),
      });
      save();
      renderMind();
    };
  }

  const learnButton = $('#learnRule');
  if (learnButton) {
    learnButton.onclick = () => {
      const pattern = $('#fPattern').value.trim();
      const action = $('#fAction').value.trim();
      if (!pattern || !action) return toast('Give it a phrasing and what to do.');
      let intent = 'search';
      try {
        const parsed = parse(action, []);
        if (parsed.frames[0] && parsed.frames[0].intent && parsed.frames[0].intent !== 'unknown') {
          intent = parsed.frames[0].intent;
        }
      } catch {}
      const result = addRule(state, { pattern, action, intent });
      if (!result.ok) return toast(result.error);
      save();
      saveNow();
      renderMind();
      toast('Learned: "' + pattern + '"');
    };
  }

  const runToolButton = $('#runToolNow');
  if (runToolButton) {
    runToolButton.onclick = async () => {
      const name = $('#fToolRun').value.trim();
      const input = $('#fToolInput').value.trim();
      const tool = state.skills.find((entry) => entry.name === name);
      if (!tool) return toast('No tool called that.');
      runToolButton.disabled = true;
      try {
        const text = await runSkill(tool, { input }, { state, emit: () => {} });
        tool.runs = (tool.runs || 0) + 1;
        tool.lastError = '';
        save();
        renderMind();
        toast(String(text).slice(0, 160));
      } catch (e) {
        tool.runs = (tool.runs || 0) + 1;
        tool.lastError = String((e && e.message) || e).slice(0, 160);
        save();
        renderMind();
        toast('It failed: ' + tool.lastError);
      } finally {
        runToolButton.disabled = false;
      }
    };
  }

  el.querySelectorAll('[data-goal]').forEach((button) => {
    button.onclick = () => {
      const goal = state.goals.find((entry) => entry.id === button.getAttribute('data-goal'));
      if (!goal) return;
      goal.done = !goal.done;
      save();
      renderMind();
    };
  });

  el.querySelectorAll('[data-mem]').forEach((button) => {
    button.onclick = () => {
      const id = button.getAttribute('data-mem');
      state.memory = state.memory.filter((item) => item.id !== id);
      save();
      renderMind();
    };
  });

  el.querySelectorAll('[data-rule]').forEach((button) => {
    button.onclick = () => {
      removeRule(state, button.getAttribute('data-rule'));
      save();
      saveNow();
      renderMind();
    };
  });

  el.querySelectorAll('[data-tool-save]').forEach((button) => {
    button.onclick = () => {
      const id = button.getAttribute('data-tool-save');
      const tool = state.skills.find((entry) => entry.id === id);
      const box = el.querySelector('[data-tool-code="' + id + '"]');
      if (!tool || !box) return;
      const syntax = checkSyntax(box.value);
      if (!syntax.ok) return toast('That does not parse: ' + syntax.error);
      tool.code = box.value.slice(0, 8000);
      tool.updatedAt = Date.now();
      tool.lastError = '';
      save();
      saveNow();
      toast('Saved ' + tool.name + '.');
    };
  });

  el.querySelectorAll('[data-tool-del]').forEach((button) => {
    button.onclick = () => {
      const id = button.getAttribute('data-tool-del');
      state.skills = state.skills.filter((entry) => entry.id !== id);
      save();
      saveNow();
      renderMind();
    };
  });
}

/* ---------------- the log ---------------- */

function renderLog() {
  const el = $('#view-log');
  if (!el) return;

  const entries = state.journal
    .map((entry) => {
      const when = new Date(entry.at).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
      return (
        '<div class="item">' +
        '<div class="item-head">' +
        '<div class="item-title"><span class="tag ' + (entry.auto ? 'auto' : '') + '">' + esc(entry.kind || 'note') + '</span>' + esc(entry.title) + '</div>' +
        '<span class="item-meta">' + esc(when) + '</span>' +
        '</div>' +
        (entry.detail ? '<p class="item-body">' + esc(entry.detail) + '</p>' : '') +
        '</div>'
      );
    })
    .join('');

  el.innerHTML =
    '<div class="panel">' +
    '<h2>Log</h2>' +
    '<p class="panel-sub">Every turn, and every step it took with nobody asking: what it read, what it kept, and what it learned about language.</p>' +
    '<div class="stat">' +
    'turns <b>' + (state.stats.turns || 0) + '</b> · ' +
    'steps of its own <b>' + (state.stats.cycles || 0) + '</b> · ' +
    'searches <b>' + (state.stats.searches || 0) + '</b> · ' +
    'pages read <b>' + (state.stats.pagesRead || 0) + '</b> · ' +
    'memories <b>' + state.memory.length + '</b> · ' +
    'rules <b>' + state.rules.length + '</b> · ' +
    'words <b>' + Object.keys(state.lexicon || {}).length + '</b>' +
    '</div>' +
    '<div class="row end" style="margin-top:12px"><button class="btn small danger" id="clearLog">Clear log</button></div>' +
    '</div>' +
    (state.journal.length ? '<div class="list">' + entries + '</div>' : '<div class="empty">Nothing yet. It writes here when it works on its own.</div>');

  const clear = $('#clearLog');
  if (clear) {
    clear.onclick = () => {
      if (!confirm('Clear the log?')) return;
      state.journal = [];
      save();
      renderLog();
    };
  }
}

/* ---------------- setup ---------------- */

function renderSetup() {
  const el = $('#view-setup');
  if (!el) return;
  const settings = state.settings;

  el.innerHTML =
    '<div class="panel">' +
    '<h2>Its own brain</h2>' +
    '<p class="panel-sub">It is a program, not a rented model: understanding by rules and words it keeps, memory with its own search, exact arithmetic, and reading with nothing in between. No key, no account, no other service.</p>' +
    '<div class="stat">' +
    'rules <b>' + state.rules.length + '</b> · ' +
    'words <b>' + Object.keys(state.lexicon || {}).length + '</b> · ' +
    'memories <b>' + state.memory.length + '</b> · ' +
    'tools <b>' + state.skills.length + '</b> · ' +
    'pages kept <b>' + state.pages.length + '</b>' +
    '</div>' +
    '<p class="note" style="margin-top:10px">What it cannot do is worth saying too. Reading a site needs that site to allow a browser to read it, so Wikipedia and many documentation pages open and sites that block it do not. It never invents what it could not read.</p>' +
    '</div>' +

    '<div class="panel">' +
    '<h2>Roaming</h2>' +
    '<p class="panel-sub">No clock and no quota: while this tab is open and in front it keeps going, one step after another — a task you gave it, a question it asked itself, or a link it found. Every step lands in its shell, so you can watch it and stop it.</p>' +
    '<label class="check"><input id="fAuto" type="checkbox"' + (settings.autonomy.enabled ? ' checked' : '') + '> Let it roam and work without being asked</label>' +
    '<div class="row" style="margin-top:12px">' +
    '<button class="btn primary" id="saveAuto">Save</button>' +
    '<button class="btn" id="stepNow">One step now</button>' +
    '<button class="btn" id="pauseIt2">' + (autonomy.isPaused() ? 'Resume' : 'Pause') + '</button>' +
    '</div>' +
    '</div>' +

    '<div class="panel">' +
    '<h2>This phone’s copy</h2>' +
    '<p class="panel-sub">Its whole mind is in this browser: what it knows, the words it has met, the rules it wrote, its tools and its log. Take a copy, or start it over.</p>' +
    '<div class="row"><button class="btn" id="exportState">Save a copy</button><button class="btn danger" id="resetState">Start over</button></div>' +
    '</div>' +

    '<div class="panel">' +
    '<h2>How it understands a sentence</h2>' +
    '<p class="note">It drops the polite words, stems what is left, and tries its own rules first, then the phrasings it ships with, then a best guess that turns a bare phrase into a search. ' +
    'When it guesses and is right twice, that phrasing becomes one of its rules. When it is wrong and you say so, it keeps a lesson instead.</p>' +
    '</div>';

  const saveAuto = $('#saveAuto');
  if (saveAuto) {
    saveAuto.onclick = () => {
      state.settings.autonomy.enabled = $('#fAuto').checked;
      save();
      saveNow();
      if (state.settings.autonomy.enabled) {
        autonomy.start();
        toast('On. It roams while this tab is open.');
      } else {
        autonomy.stop();
        toast('Off. It waits for you.');
      }
      updateHint();
      updateStatusLine();
    };
  }

  const stepNow = $('#stepNow');
  if (stepNow) {
    stepNow.onclick = async () => {
      stepNow.disabled = true;
      const worked = await autonomy.oneStep();
      stepNow.disabled = false;
      renderViews();
      updateHint();
      updateStatusLine();
      toast(worked ? 'It took one step. See Computer.' : 'Nothing to do yet.');
    };
  }

  const pauseIt2 = $('#pauseIt2');
  if (pauseIt2) {
    pauseIt2.onclick = () => {
      if (autonomy.isPaused()) {
        state.runtime.paused = 0;
        state.runtime.control = 'agent';
        if (state.settings.autonomy.enabled) autonomy.start();
        toast('Roaming.');
      } else {
        state.runtime.paused = Date.now();
        toast('Paused. Resume when you want it to go on.');
      }
      save();
      updateHint();
      updateStatusLine();
      renderSetup();
    };
  }

  const exportButton = $('#exportState');
  if (exportButton) {
    exportButton.onclick = () => {
      const blob = new Blob([exportState()], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'evolve-state.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 4000);
      toast('A copy of its mind is in your Downloads.');
    };
  }

  const resetButton = $('#resetState');
  if (resetButton) {
    resetButton.onclick = () => {
      if (!confirm('Start over? Everything it learned, read and wrote is lost.')) return;
      autonomy.stop();
      resetState();
      lastError = '';
      updateHint();
      updateStatusLine();
      renderThread();
      renderViews();
      toast('Started over.');
    };
  }
}

/* ---------------- its computer ---------------- */

function computerPanels() {
  const view = $('#view-computer');
  if (!view) return null;
  let panels = $('#computerPanels');
  if (!panels) {
    view.innerHTML = '<div id="desktopMount"></div><div id="computerPanels"></div>';
    panels = $('#computerPanels');
    mountDesktop($('#desktopMount'));
  }
  return panels;
}

function renderComputer() {
  const el = computerPanels();
  if (!el) return;
  ensureComputer(state);

  const openTask = state.tasks.find((task) => task.status !== 'done');
  const taskList = state.tasks.length
    ? state.tasks
        .slice(0, 5)
        .map((task) => {
          const steps = task.steps
            .map(
              (step, index) =>
                '<div class="step ' + (step.done ? 'done' : '') + '">' + (index + 1) + '. ' + esc(step.text) +
                (step.note ? '  <span class="item-meta">' + esc(step.note) + '</span>' : '') + '</div>'
            )
            .join('');
          return (
            '<div class="item">' +
            '<div class="item-head"><div class="item-title">' + esc(task.title) + '</div>' +
            '<span class="item-meta">' + esc(task.status) + ' · ' + tasks.progress(task) + '</span></div>' +
            steps +
            '</div>'
          );
        })
        .join('')
    : '<p class="note">No task yet. Ask for one in the chat: "task find out what a used Nikon F3 costs".</p>';

  const questionList = state.questions.length
    ? state.questions
        .filter((question) => !question.answered)
        .slice(0, 5)
        .map(
          (question) =>
            '<div class="item">' +
            '<div class="item-title">' + esc(question.text) + '</div>' +
            (question.own
              ? '<p class="item-body">it asked itself, and is finding out</p>'
              : '<div class="row" style="margin-top:8px"><input data-answer="' + esc(question.id) + '" placeholder="your answer">' +
                '<button class="btn small primary" data-answer-go="' + esc(question.id) + '">Answer</button></div>') +
            '</div>'
        )
        .join('')
    : '<p class="note">Nothing open.</p>';

  el.innerHTML =
    '<div class="panel">' +
    '<h2>Roaming</h2>' +
    '<p class="panel-sub">When Evolve has the controls it works on its own. When you take them it stops and waits.</p>' +
    '<div class="stat">' +
    esc(autonomy.statusText()) + ' · tasks <b>' + state.tasks.filter((task) => task.status !== 'done').length + '</b>' +
    ' · questions <b>' + state.questions.filter((question) => !question.answered).length + '</b>' +
    ' · files <b>' + Object.keys(state.computer.files).length + '</b>' +
    '</div>' +
    '<div class="row" style="margin-top:12px">' +
    '<button class="btn" id="roamNow">One step now</button>' +
    '<button class="btn" id="pauseIt">' + (autonomy.isPaused() ? 'Resume' : 'Pause') + '</button>' +
    (openTask ? '<button class="btn primary" id="taskStep">Step the task</button>' : '') +
    '</div>' +
    '</div>' +

    '<div class="panel">' +
    '<h2>Tasks</h2>' +
    '<p class="panel-sub">What it is doing, step by step. Each step runs on the desktop above.</p>' +
    '<div class="list">' + taskList + '</div>' +
    '</div>' +

    '<div class="panel">' +
    '<h2>Questions</h2>' +
    '<p class="panel-sub">What it wants to know. It finds out the ones it asked itself, and asks you the ones only you can answer.</p>' +
    '<div class="list">' + questionList + '</div>' +
    '</div>';

  const roamNow = $('#roamNow');
  if (roamNow) {
    roamNow.onclick = async () => {
      roamNow.disabled = true;
      await autonomy.oneStep();
      save();
      roamNow.disabled = false;
      renderComputer();
      updateStatusLine();
    };
  }

  const pauseButton = $('#pauseIt');
  if (pauseButton) {
    pauseButton.onclick = () => {
      if (autonomy.isPaused()) {
        state.runtime.paused = 0;
        if (state.settings.autonomy.enabled) autonomy.start();
      } else {
        state.runtime.paused = Date.now();
      }
      save();
      updateHint();
      updateStatusLine();
      renderComputer();
    };
  }

  const taskStep = $('#taskStep');
  if (taskStep) {
    taskStep.onclick = async () => {
      taskStep.disabled = true;
      await tasks.step(state);
      save();
      renderComputer();
      updateStatusLine();
    };
  }

  el.querySelectorAll('[data-answer-go]').forEach((button) => {
    button.onclick = () => {
      const id = button.getAttribute('data-answer-go');
      const input = el.querySelector('[data-answer="' + id + '"]');
      if (!input || !input.value.trim()) return;
      if (!state.runtime) state.runtime = {};
      state.runtime.pendingQuestion = id;
      answerQuestion(state, input.value.trim());
      save();
      saveNow();
      renderComputer();
      renderThread();
    };
  });
}

function renderViews() {
  if (activeView === 'computer') {
    if (!isEditing($('#computerPanels') || $('#view-computer'))) renderComputer();
  } else if (activeView === 'mind') {
    if (!isEditing($('#view-mind'))) renderMind();
  } else if (activeView === 'log') {
    if (!isEditing($('#view-log'))) renderLog();
  } else if (activeView === 'setup') {
    if (!isEditing($('#view-setup'))) renderSetup();
  }
}

/* ---------------- hint and status ---------------- */

function updateHint() {
  const hint = $('#hint');
  if (!hint) return;
  if (autonomy.isPaused()) {
    hint.innerHTML = 'Stopped by you. <b>Ask it something</b> and it starts again.';
    return;
  }
  if (state.settings.autonomy.enabled) {
    hint.textContent = autonomy.statusText();
    return;
  }
  hint.textContent = 'It runs here: no key, no model. Ask it something, or give it a goal.';
}

function updateStatusLine() {
  const line = $('#statusLine');
  if (!line) return;
  if (isBusy() || inFlight) {
    line.textContent = 'working';
    return;
  }
  const words = Object.keys(state.lexicon || {}).length;
  const tail = words + ' words · ' + state.rules.length + ' rules · ' + state.memory.length + ' memories';
  if (state.settings.autonomy.enabled && !autonomy.isPaused()) {
    line.textContent = autonomy.statusText() + ' · ' + tail;
    return;
  }
  line.textContent = tail;
}

/* ---------------- composer ---------------- */

function autoGrow() {
  const input = $('#input');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = Math.min(132, input.scrollHeight) + 'px';
}

async function submit() {
  const input = $('#input');
  const text = input.value.trim();
  if (!text) return;
  if (inFlight || isBusy()) {
    toast('Still working. Wait a moment.');
    return;
  }

  input.value = '';
  autoGrow();
  inFlight = true;
  lastError = '';
  setSending(true);
  if (!liveHost) renderThread();
  appendUserBubble(text);

  const ui = makeUi();

  try {
    await send(text, ui);
  } catch (e) {
    ui.error(String((e && e.message) || e));
  } finally {
    inFlight = false;
    setSending(false);
    pulse(autonomy.isEnabled() ? 'live' : '');
    renderThread();
    renderViews();
    updateHint();
    updateStatusLine();
  }
}

/* ---------------- boot ---------------- */

function boot() {
  renderThread();
  renderViews();
  updateHint();
  updateStatusLine();

  const nameEl = $('#selfName');
  if (nameEl) nameEl.textContent = state.self.name;

  document.querySelectorAll('#tabs .tab').forEach((tab) => {
    tab.onclick = () => {
      activeView = tab.getAttribute('data-view');
      document.querySelectorAll('#tabs .tab').forEach((entry) => entry.classList.toggle('on', entry === tab));
      document.querySelectorAll('.view').forEach((view) => view.classList.remove('on'));
      const view = $('#view-' + activeView);
      if (view) view.classList.add('on');
      if (activeView === 'chat' && !inFlight) renderThread();
      renderViews();
      updateStatusLine();
    };
  });

  const input = $('#input');
  input.addEventListener('input', autoGrow);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  });
  autoGrow();

  $('#send').onclick = () => submit();

  subscribe(() => {
    const label = $('#selfName');
    if (label) label.textContent = state.self.name;
    updateHint();
    updateStatusLine();
    if (inFlight) return;
    pulse(autonomy.isEnabled() ? 'live' : '');
    renderThread();
    renderViews();
  });

  autonomy.onStatus(() => {
    updateHint();
    if (!inFlight && !isBusy()) updateStatusLine();
  });

  if (state.settings.autonomy.enabled) autonomy.start();

  setInterval(() => {
    if (!inFlight) updateStatusLine();
  }, 1000);

  document.documentElement.dataset.ready = '1';
}

boot();
