/* Reaching the open web from this page, with nothing in between.

   A page in a browser may read another site only if that site allows it, so
   reading is direct: it asks the site itself. Wikipedia allows it in full, and
   so do many documentation sites and APIs. When a site does not, it says so
   instead of pretending. No reader, no proxy, no account, no key. */

import { contentStems } from './text.js';

export function normalizeUrl(input) {
  let url = String(input || '').trim();
  if (!url) return '';
  if (url.startsWith('//')) url = 'https:' + url;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = 'https://' + url;
  return url;
}

export function absolutize(href, base) {
  const raw = String(href || '').trim();
  if (!raw || /^(javascript|mailto|tel|data|blob):/i.test(raw) || raw.startsWith('#')) return '';
  try {
    return new URL(raw, base || 'https://example.com').toString();
  } catch {
    return '';
  }
}

const ENTITIES = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  mdash: '—',
  ndash: '–',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
};

function decodeEntities(text) {
  return String(text)
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
    .replace(/&#(x?)([0-9a-f]+);/gi, (m, hex, number) => {
      try {
        return String.fromCodePoint(parseInt(number, hex ? 16 : 10));
      } catch {
        return m;
      }
    });
}

export function htmlToText(html) {
  let text = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|nav|footer)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|section|article|main|li|tr|h[1-6]|blockquote|pre|header|figcaption)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  return text
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const NOISE = /(^|\.)(facebook|instagram|twitter|x|linkedin|tiktok|pinterest|doubleclick|googlesyndication)\.(com|net)$/i;
const FILE = /\.(jpe?g|png|gif|webp|svg|ico|pdf|zip|rar|gz|mp4|mp3|wav|css|js|woff2?|ttf|exe|dmg)$/i;

export function extractLinks(text, baseUrl) {
  const out = [];
  const seen = new Set();
  const push = (title, href) => {
    const url = absolutize(href, baseUrl);
    if (!url || seen.has(url)) return;
    try {
      const parsed = new URL(url);
      if (NOISE.test(parsed.hostname) || FILE.test(parsed.pathname)) return;
    } catch {
      return;
    }
    seen.add(url);
    out.push({ title: decodeEntities(String(title || url)).replace(/\s+/g, ' ').trim().slice(0, 110), url });
  };

  if (/<a\s[^>]*href/i.test(text)) {
    try {
      const doc = new DOMParser().parseFromString(text, 'text/html');
      for (const anchor of doc.querySelectorAll('a[href]')) {
        push(anchor.textContent || '', anchor.getAttribute('href'));
        if (out.length >= 60) break;
      }
    } catch {}
  }

  const mdLink = /\[([^\]\n]{1,160})\]\((https?:\/\/[^)\s]{4,400})\)/g;
  let m;
  while ((m = mdLink.exec(text)) && out.length < 60) push(m[1], m[2]);

  return out.slice(0, 40);
}

async function fetchWithTimeout(url, accept, timeoutMs = 14000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: ctrl.signal, headers: { Accept: accept } });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url) {
  const res = await fetchWithTimeout(url, 'application/json');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

export function wikiUrl(title) {
  return 'https://en.wikipedia.org/wiki/' + encodeURIComponent(String(title || '').replace(/ /g, '_'));
}

async function wikiSearch(query) {
  const url =
    'https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&list=search&srlimit=5&srsearch=' +
    encodeURIComponent(query);
  const data = await fetchJson(url);
  const rows = (data.query && data.query.search) || [];
  return rows.map((row) => ({
    title: row.title,
    url: wikiUrl(row.title),
    snippet: stripTags(row.snippet),
    source: 'Wikipedia',
  }));
}

async function ddgAnswers(query) {
  const url = 'https://api.duckduckgo.com/?format=json&no_html=1&skip_disambig=1&q=' + encodeURIComponent(query);
  const data = await fetchJson(url);
  const out = [];
  if (data.AbstractText && data.AbstractURL) {
    out.push({
      title: data.Heading || query,
      url: data.AbstractURL,
      snippet: String(data.AbstractText).slice(0, 400),
      source: 'DuckDuckGo',
    });
  }
  const add = (topic) => {
    if (!topic || !topic.FirstURL || !topic.Text) return;
    out.push({
      title: String(topic.Text).split(' - ')[0].slice(0, 90),
      url: topic.FirstURL,
      snippet: String(topic.Text).slice(0, 300),
      source: 'DuckDuckGo',
    });
  };
  for (const topic of data.RelatedTopics || []) {
    add(topic);
    for (const sub of (topic && topic.Topics) || []) add(sub);
    if (out.length > 7) break;
  }
  return out.slice(0, 7);
}

export async function searchWeb(query, { limit = 5 } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];

  const [wiki, ddg] = await Promise.allSettled([wikiSearch(q), ddgAnswers(q)]);
  const all = [];
  if (wiki.status === 'fulfilled') all.push(...wiki.value);
  if (ddg.status === 'fulfilled') all.push(...ddg.value);
  if (!all.length) return [];

  const wanted = contentStems(q);
  const scored = all.map((hit) => {
    const haystack = contentStems(hit.title + ' ' + (hit.snippet || ''));
    const set = new Set(haystack);
    let overlap = 0;
    for (const word of wanted) if (set.has(word)) overlap++;
    const bonus = hit.source === 'Wikipedia' ? 1.2 : 0.6;
    return { hit, score: overlap * 2 + bonus };
  });

  const seen = new Set();
  const out = [];
  for (const entry of scored.sort((a, b) => b.score - a.score)) {
    if (seen.has(entry.hit.url)) continue;
    seen.add(entry.hit.url);
    out.push(entry.hit);
    if (out.length >= limit) break;
  }
  return out;
}

async function readWikipedia(url, maxChars) {
  let title = '';
  try {
    title = decodeURIComponent(new URL(url).pathname.replace(/^\/wiki\//, '')).replace(/_/g, ' ');
  } catch {}
  if (!title) return { url, title: '', text: '', links: [], error: 'that Wikipedia address has no page name in it' };

  const api =
    'https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1&prop=extracts|links&explaintext=1&exlimit=1&pllimit=60&plnamespace=0&titles=' +
    encodeURIComponent(title);
  let data;
  try {
    data = await fetchJson(api);
  } catch (e) {
    return { url, title, text: '', links: [], error: 'Wikipedia did not answer (' + e.message + ')' };
  }

  const pages = (data.query && data.query.pages) || {};
  const page = Object.values(pages)[0];
  if (!page || page.missing !== undefined || !page.extract) {
    return { url, title, text: '', links: [], error: 'Wikipedia has no page called "' + title + '"' };
  }

  const links = (page.links || [])
    .filter((link) => link.ns === 0)
    .map((link) => ({ title: link.title, url: wikiUrl(link.title) }))
    .slice(0, 30);

  return {
    url: wikiUrl(page.title || title),
    title: page.title || title,
    text: String(page.extract).slice(0, maxChars),
    links,
  };
}

async function readDirect(url, maxChars) {
  let res;
  try {
    res = await fetchWithTimeout(url, 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8');
  } catch {
    return {
      url,
      title: '',
      text: '',
      links: [],
      error: 'that site does not allow a page to read it directly, so I cannot open it',
    };
  }

  if (!res.ok) {
    return { url, title: '', text: '', links: [], error: 'the site answered HTTP ' + res.status };
  }

  let raw = '';
  try {
    raw = await res.text();
  } catch {
    return { url, title: '', text: '', links: [], error: 'the page came back but I could not read its body' };
  }

  const looksHtml = /<html|<body|<div|<p[\s>]/i.test(raw.slice(0, 3000));
  const text = looksHtml ? htmlToText(raw) : raw.trim();
  const titleMatch = raw.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';

  if (!text || text.length < 40) {
    return {
      url,
      title,
      text: '',
      links: [],
      error: 'the page came back empty, or it is built by scripts I cannot run',
    };
  }

  return {
    url,
    title: title || url,
    text: text.slice(0, maxChars),
    links: extractLinks(looksHtml ? raw : text, url),
  };
}

export async function readPage(target, { maxChars = 9000 } = {}) {
  const url = normalizeUrl(target);
  if (!url) return { url: '', title: '', text: '', links: [], error: 'no address was given' };

  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return { url, title: '', text: '', links: [], error: 'that is not an address I can open' };
  }

  if (/(^|\.)wikipedia\.org$/i.test(host)) return readWikipedia(url, maxChars);
  return readDirect(url, maxChars);
}
