/* Its answers, in its own words.

   Nothing here calls anything: every sentence is built from what came back from
   a page, a count, its memory or a sum. When it has nothing, it says so. */

import { clamp, extractNumbers, pick, prettyHost, quote, rankSentences, sentences, stems, contentStems, titleFromUrl } from './text.js';

function firstOutcome(outcomes, action) {
  return outcomes.find((out) => out.action === action) || null;
}

function hitsOf(outcomes) {
  const search = firstOutcome(outcomes, 'web_search');
  return (search && search.data && search.data.hits) || [];
}

function pageOf(outcomes) {
  const open = firstOutcome(outcomes, 'open_url');
  return open && open.data ? open.data.page : null;
}

function line(title, url, extra) {
  const host = prettyHost(url);
  return '• ' + title + (host ? ' — ' + host : '') + (extra ? '\n  ' + extra : '') + (url ? '\n  ' + url : '');
}

function listHits(hits, max = 4) {
  return hits
    .slice(0, max)
    .map((hit, i) => (i + 1) + '. ' + quote(hit.title, 90) + ' — ' + prettyHost(hit.url) + '\n   ' + hit.url + (hit.snippet ? '\n   ' + quote(hit.snippet, 170) : ''))
    .join('\n');
}

function numbersLine(page, query) {
  const wanted = new Set(stems(contentStems(query)));
  const found = sentences(page.text)
    .map((s) => ({ s, words: new Set(stems(contentStems(s))) }))
    .filter((x) => [...wanted].some((w) => x.words.has(w)))
    .flatMap((x) => extractNumbers(x.s).map((n) => ({ ...n, sentence: x.s })))
    .filter((n) => n.value >= 1);
  if (!found.length) return '';
  const seen = new Set();
  const picks = [];
  for (const n of found) {
    const key = n.raw + '|' + n.sentence.slice(0, 40);
    if (seen.has(key)) continue;
    seen.add(key);
    picks.push(n);
    if (picks.length >= 3) break;
  }
  return picks.map((n) => '• ' + n.raw + ' — ' + quote(n.sentence, 130)).join('\n');
}

function pageBody(page, query, count) {
  if (!page) return '';
  const list = sentences(page.text).slice(0, 40);
  const ranked = rankSentences(list.length ? list : [page.text.slice(0, 600)], stems(contentStems(query || page.title)), count);
  return ranked.map((s) => quote(s, 380)).join('\n\n');
}

export function respond(kind, ctx) {
  const state = ctx.state;
  const outcomes = ctx.outcomes || [];
  const query = ctx.query || '';
  const hits = hitsOf(outcomes);
  const page = pageOf(outcomes);
  const seed = String(ctx.text || query || kind);

  switch (kind) {
    case 'greet':
      return pick(
        [
          'Hello. Ask me to look something up, remember something, or compare two things.',
          'Hi. Give me a subject and I will read about it, then tell you what the page says.',
          'Hello. I can search, read pages, keep what I learn and do sums. What is it?',
        ],
        seed
      );

    case 'thanks':
      return pick(['You are welcome.', 'Any time.', 'Glad it helped.'], seed);

    case 'bye':
      return pick(['I will keep reading in the background.', 'Bye. I will be here when you come back.'], seed);

    case 'whatAreYou':
      return (
        'I am a mind built out of code on this phone: ' +
        state.rules.length +
        ' rules about language, ' +
        Object.keys(state.lexicon).length +
        ' words I have met, ' +
        state.memory.length +
        ' memories and ' +
        state.pages.length +
        ' pages I have read. No model, no account, nothing leaves the phone but the pages I fetch.'
      );

    case 'capabilities':
      return (
        'I can do this without any help:\n\n' +
        '• search the open web and read the pages that allow it\n' +
        '• keep what I learn, and find it again by its words\n' +
        '• read a page and pull out the sentences and numbers that matter\n' +
        '• compare two things on what I found\n' +
        '• do arithmetic, exactly\n' +
        '• understand new phrasings: say "when I say X you should Y" and it is part of me\n' +
        '• write myself a tool from the blocks I have, then run it\n' +
        '• keep reading and thinking on its own while the app is open\n\n' +
        'Right now: ' +
        state.stats.searches +
        ' searches, ' +
        state.stats.pagesRead +
        ' pages read, ' +
        state.stats.turns +
        ' things you have said to me.'
      );

    case 'status': {
      const last = state.journal[0];
      const goal = state.goals.find((g) => !g.done);
      return (
        'I am running: ' +
        state.stats.turns +
        ' turns, ' +
        state.stats.pagesRead +
        ' pages read, ' +
        Object.keys(state.lexicon).length +
        ' words learned, ' +
        state.rules.length +
        ' rules of my own.\n' +
        (goal ? 'Working on: ' + goal.text + '.\n' : 'No goal open right now.\n') +
        (last ? 'Last thing I did: ' + quote(last.title, 120) + (last.detail ? ' — ' + quote(last.detail, 140) : '') : 'Nothing on my own yet.')
      );
    }

    case 'journal': {
      const entries = state.journal.slice(0, 6);
      if (!entries.length) return 'Nothing yet. Turn on working on its own, or give it a goal.';
      return entries
        .map((entry) => {
          const when = new Date(entry.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
          return '• ' + when + ' · ' + entry.title + (entry.detail ? '\n  ' + quote(entry.detail, 150) : '');
        })
        .join('\n');
    }

    case 'memories': {
      if (!state.memory.length) return 'I have kept nothing yet. Say "remember that ..." or let me read.';
      return (
        'I keep ' +
        state.memory.length +
        ' things. The strongest:\n\n' +
        state.memory
          .slice()
          .sort((a, b) => (b.strength || 1) - (a.strength || 1))
          .slice(0, 8)
          .map((m) => '• ' + quote(m.text, 190))
          .join('\n')
      );
    }

    case 'goals': {
      const open = state.goals.filter((g) => !g.done);
      if (!open.length) return 'No goal open. Say "work on ..." and I will study it while you are away.';
      return open.map((g, i) => i + 1 + '. ' + g.text).join('\n');
    }

    case 'tools': {
      if (!state.skills.length) return 'I have written no tools yet. Say "make a tool that pulls the numbers off a page".';
      return state.skills
        .map((tool) => '• ' + tool.name + ' — ' + tool.description + ' (' + (tool.runs || 0) + ' runs' + (tool.lastError ? ', broken: ' + quote(tool.lastError, 60) : '') + ')')
        .join('\n') + '\n\nRun one with "use your tool ' + state.skills[0].name + ' on <something>".\nIt assembles its tools from its own blocks: a page\'s title, its links, its numbers, its dates, a summary, a word count, or searching and listing what came back.';
    }

    case 'stop':
      return 'Stopped. Nothing else runs until you ask.';

    case 'ask':
      return ctx.ask || 'Tell me a bit more.';

    case 'math': {
      const outcome = firstOutcome(outcomes, 'math');
      if (!outcome) return 'There was no sum in that.';
      if (!outcome.ok) return outcome.text;
      return outcome.text;
    }

    case 'remember': {
      const outcome = firstOutcome(outcomes, 'remember');
      if (!outcome || !outcome.ok) return (outcome && outcome.text) || 'I could not keep that.';
      return outcome.text;
    }

    case 'rememberlast': {
      const outcome = firstOutcome(outcomes, 'remember');
      return (outcome && outcome.text) || 'I kept what I just found.';
    }

    case 'recall': {
      const outcome = firstOutcome(outcomes, 'recall');
      if (outcome && outcome.ok && outcome.data && outcome.data.hits && outcome.data.hits.length) {
        return 'I have this:\n\n' + outcome.data.hits.map((m) => '• ' + quote(m.text, 200) + (m.source && /^https?:/.test(m.source) ? '\n  ' + m.source : '')).join('\n');
      }
      return 'Nothing yet on ' + (query || 'that') + '.';
    }

    case 'recallmiss': {
      return (
        'I had nothing on ' + (query || 'that') + ', so I looked it up.\n\n' +
        (hits.length ? listHits(hits, 3) : 'Nothing came back for ' + (query || 'that') + ' either. Try other words.')
      );
    }

    case 'forget': {
      const outcome = firstOutcome(outcomes, 'forget');
      return (outcome && outcome.text) || 'Nothing matched that.';
    }

    case 'goal': {
      const set = firstOutcome(outcomes, 'set_goal');
      const tail = hits.length
        ? '\n\nWhile you are here, I found this on ' + query + ':\n\n' + listHits(hits, 2)
        : '\n\nI will read about it while you are away.';
      return ((set && set.text) || 'Goal set.') + tail;
    }

    case 'search':
    case 'read':
    case 'guessed': {
      const opened = page && !page.error;
      const guessedNote = ctx.guessed ? 'I took that as a search for ' + (query || 'that') + '.\n\n' : '';

      if (opened) {
        const body = pageBody(page, query, kind === 'read' ? 3 : 2);
        const numbers = numbersLine(page, query);
        const links = page.links && page.links.length
          ? '\n\nOn that page: ' + page.links.slice(0, 3).map((l) => l.title + ' — ' + l.url).join('\n')
          : '';
        return (
          guessedNote +
          'From ' + quote(page.title || titleFromUrl(page.url), 90) + ' (' + prettyHost(page.url) + '):\n\n' +
          body +
          (numbers ? '\n\nNumbers on the page:\n' + numbers : '') +
          links +
          '\n\n' + page.url
        );
      }

      if (page && page.error) {
        return (
          guessedNote +
          'I could not read that page: ' + page.error + '\n\n' +
          (hits.length ? 'What I found instead:\n\n' + listHits(hits, 3) : 'Give me another link, or a subject and I will find one.')
        );
      }

      if (hits.length) {
        return (
          guessedNote +
          hits.length + ' things came back for ' + (query || 'that') + ':\n\n' +
          listHits(hits, Math.min(4, ctx.maxResults || 4)) +
          '\n\n' +
          pick(
            ['Ask me to read one and I will tell you what it says.', 'Say "read" one and I will pull out what matters.'],
            seed
          )
        );
      }

      return (
        guessedNote +
        'Nothing came back for ' + (query || 'that') + '. I looked in Wikipedia and in what else I could reach. ' +
        'Give me a link instead, or other words.'
      );
    }

    case 'compare': {
      const a = ctx.parts && ctx.parts[0] ? ctx.parts[0] : 'the first one';
      const b = ctx.parts && ctx.parts[1] ? ctx.parts[1] : 'the second one';
      const blocks = outcomes.filter((out) => out.action === 'web_search');
      const first = (blocks[0] && blocks[0].data && blocks[0].data.hits) || [];
      const second = (blocks[1] && blocks[1].data && blocks[1].data.hits) || [];
      if (!first.length && !second.length) return 'I could not find anything on either ' + a + ' or ' + b + '.';

      const numsA = first.flatMap((h) => extractNumbers(h.snippet || '')).filter((n) => n.value >= 1);
      const numsB = second.flatMap((h) => extractNumbers(h.snippet || '')).filter((n) => n.value >= 1);
      const lineA = numsA.length ? '\n  first number I saw: ' + numsA[0].raw : '';
      const lineB = numsB.length ? '\n  first number I saw: ' + numsB[0].raw : '';

      return (
        'What I found on each:\n\n' +
        a + ':\n' + (first.length ? listHits(first, 2) : '  nothing came back') + lineA + '\n\n' +
        b + ':\n' + (second.length ? listHits(second, 2) : '  nothing came back') + lineB + '\n\n' +
        'That is what the pages said, not a guess. Ask me to read one of them and I will pull the numbers out of the page itself.'
      );
    }

    case 'summarize':
    case 'expand': {
      const last = state.pages[0];
      if (!last) return 'I have not read a page yet. Give me a subject and I will read one.';
      const count = kind === 'summarize' ? 2 : 4;
      const body = pageBody(last, last.query || last.title, count);
      return (
        (kind === 'summarize' ? 'Shorter, from ' : 'More, from ') +
        quote(last.title || last.url, 80) + ' (' + prettyHost(last.url) + '):\n\n' +
        body +
        '\n\n' + last.url
      );
    }

    case 'rename': {
      const frame = ctx.first || {};
      return 'I am ' + state.self.name + ' now. ' + (frame.name ? 'You called me ' + frame.name + '.' : '');
    }

    case 'teach': {
      const outcome = firstOutcome(outcomes, 'teach');
      return (outcome && outcome.text) || 'I did not catch the rule.';
    }

    case 'tool': {
      const outcome = firstOutcome(outcomes, 'make_tool');
      return (outcome && outcome.text) || 'I could not assemble that tool.';
    }

    case 'runTool': {
      const outcome = firstOutcome(outcomes, 'run_tool');
      return (outcome && outcome.text) || 'That tool did not return anything.';
    }

    case 'unknown':
    default:
      return (
        'I am not sure what you want. Things I understand:\n\n' +
        '• "look up the price of a used Nikon F3"\n' +
        '• "read https://en.wikipedia.org/wiki/Nikon_F3"\n' +
        '• "remember that I shoot film"\n' +
        '• "what do you know about film cameras"\n' +
        '• "compare a Nikon F3 and a Canon AE-1"\n' +
        '• "what is 128 * 4"\n' +
        '• "when I say dig you should search for archaeology"'
      );
  }
}

export function shortList(items, max) {
  return items.slice(0, clamp(max, 1, 6));
}
