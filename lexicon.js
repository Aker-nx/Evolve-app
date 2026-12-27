/* What it knows about language to begin with: the phrasings it understands,
   the words it treats as the same thing, and the tool recipes it can assemble.
   It writes more of this itself, and those additions live in its saved state. */

export const PATTERNS = [
  { intent: 'greet', pattern: 'hi' },
  { intent: 'greet', pattern: 'hello' },
  { intent: 'greet', pattern: 'hey' },
  { intent: 'greet', pattern: 'good morning' },
  { intent: 'thanks', pattern: 'thanks' },
  { intent: 'thanks', pattern: 'thank you' },
  { intent: 'bye', pattern: 'bye' },
  { intent: 'bye', pattern: 'goodbye' },
  { intent: 'status', pattern: 'status' },
  { intent: 'status', pattern: 'how are you' },
  { intent: 'status', pattern: 'what are you doing' },
  { intent: 'whatAreYou', pattern: 'who are you' },
  { intent: 'whatAreYou', pattern: 'what are you' },
  { intent: 'capabilities', pattern: 'help' },
  { intent: 'capabilities', pattern: 'what can you do' },
  { intent: 'capabilities', pattern: 'what do you do' },

  { intent: 'search', pattern: 'search for *' },
  { intent: 'search', pattern: 'search *' },
  { intent: 'search', pattern: 'find *' },
  { intent: 'search', pattern: 'find me *' },
  { intent: 'search', pattern: 'look up *' },
  { intent: 'search', pattern: 'look for *' },
  { intent: 'search', pattern: 'show me *' },
  { intent: 'search', pattern: 'google *' },

  { intent: 'read', pattern: 'read about *' },
  { intent: 'read', pattern: 'tell me about *' },
  { intent: 'read', pattern: 'what is *' },
  { intent: 'read', pattern: 'who is *' },
  { intent: 'read', pattern: 'explain *' },
  { intent: 'read', pattern: 'define *' },
  { intent: 'read', pattern: 'read *' },
  { intent: 'read', pattern: 'open *' },

  { intent: 'remember', pattern: 'remember that *' },
  { intent: 'remember', pattern: 'remember *' },
  { intent: 'remember', pattern: 'note that *' },
  { intent: 'remember', pattern: 'keep this *' },
  { intent: 'recall', pattern: 'what do you know about *' },
  { intent: 'recall', pattern: 'do you remember *' },
  { intent: 'recall', pattern: 'recall *' },
  { intent: 'memories', pattern: 'what do you remember' },
  { intent: 'memories', pattern: 'list your memories' },
  { intent: 'memories', pattern: 'show your memories' },
  { intent: 'forget', pattern: 'forget *' },

  { intent: 'goal', pattern: 'your goal is *' },
  { intent: 'goal', pattern: 'work on *' },
  { intent: 'goal', pattern: 'study *' },
  { intent: 'goal', pattern: 'learn about *' },
  { intent: 'goals', pattern: 'what are your goals' },
  { intent: 'goals', pattern: 'list your goals' },

  { intent: 'journal', pattern: 'show your log' },
  { intent: 'journal', pattern: 'what did you do' },
  { intent: 'journal', pattern: 'what did you learn' },
  { intent: 'journal', pattern: 'what have you learned' },

  { intent: 'math', pattern: 'calculate *' },
  { intent: 'math', pattern: 'compute *' },
  { intent: 'math', pattern: 'how much is *' },

  { intent: 'summarize', pattern: 'summarize that' },
  { intent: 'summarize', pattern: 'summarize' },
  { intent: 'summarize', pattern: 'shorter' },
  { intent: 'summarize', pattern: 'be shorter' },
  { intent: 'expand', pattern: 'tell me more' },
  { intent: 'expand', pattern: 'more detail' },
  { intent: 'expand', pattern: 'expand that' },

  { intent: 'tools', pattern: 'what tools do you have' },
  { intent: 'tools', pattern: 'list your tools' },
  { intent: 'tools', pattern: 'show your tools' },

  { intent: 'tasks', pattern: 'your tasks' },
  { intent: 'tasks', pattern: 'what are you working on' },
  { intent: 'tasks', pattern: 'list your tasks' },
  { intent: 'tasks', pattern: 'what are you doing now' },

  { intent: 'stop', pattern: 'stop' },
  { intent: 'stop', pattern: 'be quiet' },
  { intent: 'again', pattern: 'again' },
  { intent: 'again', pattern: 'do that again' },
  { intent: 'again', pattern: 'try again' },
];

/* Leading and trailing words that do not change what is being asked. */
export const POLITE_HEAD = [
  'hey',
  'hi',
  'hello',
  'ok',
  'okay',
  'so',
  'well',
  'um',
  'uh',
  'now',
  'then',
  'and',
  'but',
  'please',
  'just',
  'actually',
  'hmm',
  'oh',
  'alright',
  'yo',
  'sorry',
  'quick',
  'quickly',
];

export const POLITE_TAIL = ['please', 'for me', 'thanks', 'thank you', 'now', 'again', 'ok', 'okay', 'right'];

/* Words it treats as the same thing when it builds a search. */
export const SYNONYMS = {
  cost: 'price',
  costs: 'price',
  price: 'price',
  prices: 'price',
  cheap: 'price',
  cheapest: 'price',
  expensive: 'price',
  buy: 'price',
  sale: 'price',
  automobile: 'car',
  vehicle: 'car',
  vehicles: 'car',
  movie: 'film',
  movies: 'film',
  tv: 'television',
  photo: 'photograph',
  photos: 'photograph',
  photography: 'photograph',
  research: 'study',
  learn: 'study',
  difference: 'compare',
  versus: 'compare',
  best: 'compare',
};

/* The tool blocks it can assemble into a tool of its own, on request. */
export const RECIPES = [
  {
    id: 'page_title',
    keys: ['title', 'heading'],
    name: 'page_title',
    description: 'Reads a page and returns its title and address.',
    code: `const page = await api.openUrl(args.input);
if (page.error) return 'I could not open that page: ' + page.error;
return page.title + ' — ' + page.url;`,
  },
  {
    id: 'page_links',
    keys: ['links', 'link'],
    name: 'page_links',
    description: 'Reads a page and lists the links on it.',
    code: `const page = await api.openUrl(args.input);
if (page.error) return 'I could not open that page: ' + page.error;
if (!page.links.length) return 'That page has no links I can see.';
return page.links.slice(0, 25).map((l, i) => (i + 1) + '. ' + l.title + ' — ' + l.url).join('\\n');`,
  },
  {
    id: 'page_numbers',
    keys: ['number', 'numbers', 'prices', 'price', 'cost', 'amounts'],
    name: 'page_numbers',
    description: 'Reads a page and lists the numbers on it, with the words around them.',
    code: `const page = await api.openUrl(args.input);
if (page.error) return 'I could not open that page: ' + page.error;
const found = [];
const re = /[^.]*\\d[^.]*\\./g;
const all = page.text.match(re) || [];
for (const line of all.slice(0, 40)) {
  const clean = line.replace(/\\s+/g, ' ').trim();
  if (clean.length > 20 && clean.length < 240) found.push(clean);
  if (found.length >= 12) break;
}
return found.length ? found.map((f) => '• ' + f).join('\\n') : 'No numbers on that page.';`,
  },
  {
    id: 'page_summary',
    keys: ['summarize', 'summary', 'summarise'],
    name: 'page_summary',
    description: 'Reads a page and returns the sentences that matter most.',
    code: `const page = await api.openUrl(args.input);
if (page.error) return 'I could not open that page: ' + page.error;
const sentences = page.text.split(/(?<=[.!?])\\s+/).filter((s) => s.length > 60 && s.length < 500);
const words = new Map();
for (const s of sentences) {
  for (const w of s.toLowerCase().split(/[^a-z]+/)) {
    if (w.length < 4) continue;
    words.set(w, (words.get(w) || 0) + 1);
  }
}
const scored = sentences.map((s, i) => {
  let score = 0;
  for (const w of s.toLowerCase().split(/[^a-z]+/)) score += words.get(w) || 0;
  return { s, score: score / Math.sqrt(s.length) + (1 - i / sentences.length) };
}).sort((a, b) => b.score - a.score).slice(0, 3);
return scored.map((x) => x.s).join(' ') || page.text.slice(0, 400);`,
  },
  {
    id: 'search_list',
    keys: ['search', 'results', 'find', 'urls'],
    name: 'search_list',
    description: 'Searches for something and lists the addresses it found.',
    code: `const hits = await api.search(args.input);
if (!hits.length) return 'Nothing came back for "' + args.input + '".';
return hits.slice(0, 8).map((h, i) => (i + 1) + '. ' + h.title + ' — ' + h.url).join('\\n');`,
  },
  {
    id: 'page_words',
    keys: ['words', 'count', 'length'],
    name: 'page_word_count',
    description: 'Reads a page and counts its words.',
    code: `const page = await api.openUrl(args.input);
if (page.error) return 'I could not open that page: ' + page.error;
const words = page.text.split(/\\s+/).filter(Boolean);
return 'That page has about ' + words.length + ' words and ' + page.text.length + ' characters.';`,
  },
  {
    id: 'dates',
    keys: ['date', 'dates', 'year', 'when'],
    name: 'page_dates',
    description: 'Reads a page and lists the dates on it.',
    code: `const page = await api.openUrl(args.input);
if (page.error) return 'I could not open that page: ' + page.error;
const months = '(January|February|March|April|May|June|July|August|September|October|November|December)';
const re = new RegExp('([^.]*' + months + '[^.]*\\\\d{4}[^.]*\\\\.)|([^.]*(19|20)\\\\d{2}[^.]*\\\\.)', 'g');
const found = (page.text.match(re) || []).map((s) => s.replace(/\\s+/g, ' ').trim()).slice(0, 10);
return found.length ? found.map((f) => '• ' + f).join('\\n') : 'No dates on that page.';`,
  },
];
