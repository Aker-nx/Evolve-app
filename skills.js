/* Tools it made itself: a name, a description and a body of JavaScript that
   receives (args, api) and returns a string. It assembles them from its own
   blocks, and they run here, in this tab, on this phone. */

import { searchWeb, readPage } from './net.js';
import { remember } from './memory.js';

export function compile(code) {
  const body = '"use strict";\nreturn (async () => {\n' + String(code || '') + '\n})();';
  return new Function('args', 'api', body);
}

export function checkSyntax(code) {
  try {
    compile(code);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e && e.message) || 'that does not parse' };
  }
}

export function skillApi(ctx) {
  return {
    search: (query) => searchWeb(query),
    openUrl: (url) => readPage(url),
    fetchText: async (url) => {
      try {
        const res = await fetch(url, { headers: { Accept: 'text/plain,text/html;q=0.9,*/*;q=0.8' } });
        if (!res.ok) return 'HTTP ' + res.status;
        return await res.text();
      } catch {
        return 'that site does not let a page read it directly';
      }
    },
    remember: (text) => {
      const result = remember(ctx.state, { text, kind: 'fact', source: 'its own tool' });
      return result.ok ? 'remembered' : result.error;
    },
    memory: () => (ctx.state.memory || []).slice(-50).map((item) => item.text),
    log: (text) => {
      ctx.state.journal.unshift({
        id: 'log_tool_' + Date.now(),
        at: Date.now(),
        kind: 'tool',
        title: String(text).slice(0, 140),
        detail: '',
        auto: true,
      });
      ctx.state.journal = ctx.state.journal.slice(0, 300);
    },
  };
}

export async function runSkill(skill, args, ctx) {
  const api = skillApi(ctx);
  const fn = compile(skill.code);
  const out = await Promise.race([
    fn(args || {}, api),
    new Promise((_, reject) => setTimeout(() => reject(new Error('the tool took longer than 20 seconds')), 20000)),
  ]);
  if (out === undefined || out === null) return 'Done, with nothing to report.';
  return typeof out === 'string' ? out : JSON.stringify(out, null, 2);
}
