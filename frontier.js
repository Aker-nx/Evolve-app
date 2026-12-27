/* The link frontier: pages it has seen but not read yet.
   Its local cycles walk this without any model, which is how it keeps
   learning with no key and no quota. */

const SKIP = /(^|\.)(facebook|instagram|twitter|x|linkedin|tiktok|pinterest|reddit|youtube|google|bing|duckduckgo|jina|allorigins|codetabs|corsproxy|doubleclick|googlesyndication|amazon-adsystem)\.(com|ai|io|win|net)$/i;

const FILE = /\.(jpe?g|png|gif|webp|svg|ico|pdf|zip|rar|gz|mp4|mp3|wav|css|js|woff2?|ttf|exe|dmg)$/i;

export function harvest(state, links, from) {
  if (!Array.isArray(links)) return 0;
  const known = new Set((state.seen || []).slice(-500));
  for (const item of state.frontier || []) known.add(item.url);

  let added = 0;
  for (const link of links) {
    const url = typeof link === 'string' ? link : link && link.url;
    if (!url || known.has(url)) continue;
    if (!/^https?:\/\//i.test(url)) continue;
    try {
      const parsed = new URL(url);
      if (SKIP.test(parsed.hostname)) continue;
      if (FILE.test(parsed.pathname)) continue;
      if (url.length > 400) continue;
    } catch {
      continue;
    }
    known.add(url);
    if (!Array.isArray(state.frontier)) state.frontier = [];
    state.frontier.push({
      url,
      title: (link && link.title) || url,
      from: String(from || '').slice(0, 160),
      at: Date.now(),
    });
    added++;
  }

  state.frontier = (state.frontier || []).slice(-80);
  return added;
}

export function take(state) {
  if (!Array.isArray(state.frontier)) state.frontier = [];
  const item = state.frontier.shift();
  if (!item) return null;
  markSeen(state, item.url);
  return item;
}

export function markSeen(state, url) {
  if (!url) return;
  if (!Array.isArray(state.seen)) state.seen = [];
  if (state.seen.includes(url)) return;
  state.seen.push(url);
  state.seen = state.seen.slice(-500);
}

export function pending(state) {
  return (state.frontier || []).length;
}
