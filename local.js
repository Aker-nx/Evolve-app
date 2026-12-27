/* Things it can answer from this phone alone, with no search and no page:
   a greeting, the time, the date, how it is doing, and questions about what
   you have told it ("what is my dog called"). */

import { recall } from './memory.js';
import { quote } from './text.js';

const GREETING = /^(hi|hello|hey|hiya|howdy|yo|sup|good (morning|afternoon|evening))\b[\s!.,?]*$/i;
const HOW_ARE_YOU = /^(how are you|how are you doing|how is it going|how's it going|how do you do|are you ok(ay)?)[\s!.?]*$/i;
const TIME = /^(what('?s| is)? the (current )?time( now| right now)?|what time is it( now| right now)?|(current )?time( now| please)?|tell me the time)[\s!.?]*$/i;
const DATE = /^(what('?s| is)? (the )?(today'?s |the )?(date|day)( today)?|what day is (it|today)|what is today|today'?s date|what('?s| is) the date today)[\s!.?]*$/i;
const NAME_Q = /^(what('?s| is) your name|what should i call you|what are you called)[\s!.?]*$/i;
const CONVERT = /^(?:convert\s+|how (?:many|much) (?:is|are)\s+)?(-?\d+(?:[.,]\d+)?)\s*([a-z°\/ ]+?)\s+(?:to|in|into|as)\s+([a-z°\/ ]+?)[\s?.!]*$/i;
const PERSONAL = /^(what|who|when|where|which|how many|how old|how much)\b.*\b(my|our|mine|ours)\b/i;

function partOfDay(d) {
  const h = d.getHours();
  return h < 5 ? '' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

const LENGTH = { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 };
const MASS = { mg: 0.000001, g: 0.001, kg: 1, oz: 0.028349523, lb: 0.45359237, st: 6.35029318, t: 1000 };
const VOLUME = { ml: 0.001, l: 1, tsp: 0.00492892, tbsp: 0.0147868, cup: 0.236588, pt: 0.473176, qt: 0.946353, gal: 3.78541 };
const SPEED = { 'm/s': 1, 'km/h': 0.277778, mph: 0.44704, kn: 0.514444 };
const ALIASES = {
  millimeter: 'mm', millimeters: 'mm', millimetre: 'mm', millimetres: 'mm', centimeter: 'cm', centimeters: 'cm', centimetre: 'cm', centimetres: 'cm',
  meter: 'm', meters: 'm', metre: 'm', metres: 'm', kilometer: 'km', kilometers: 'km', kilometre: 'km', kilometres: 'km', kms: 'km',
  inch: 'in', inches: 'in', foot: 'ft', feet: 'ft', yard: 'yd', yards: 'yd', mile: 'mi', miles: 'mi',
  milligram: 'mg', milligrams: 'mg', gram: 'g', grams: 'g', kilogram: 'kg', kilograms: 'kg', kilo: 'kg', kilos: 'kg', ounce: 'oz', ounces: 'oz',
  pound: 'lb', pounds: 'lb', lbs: 'lb', stone: 'st', tonne: 't', tonnes: 't',
  milliliter: 'ml', milliliters: 'ml', millilitre: 'ml', millilitres: 'ml', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
  teaspoon: 'tsp', teaspoons: 'tsp', tablespoon: 'tbsp', tablespoons: 'tbsp', cups: 'cup', pint: 'pt', pints: 'pt', quart: 'qt', quarts: 'qt', gallon: 'gal', gallons: 'gal',
  kph: 'km/h', kmh: 'km/h', 'kilometers per hour': 'km/h', 'miles per hour': 'mph', knots: 'kn', knot: 'kn',
  celsius: 'c', centigrade: 'c', '°c': 'c', fahrenheit: 'f', '°f': 'f', kelvin: 'k',
};

function unitOf(raw) {
  const u = String(raw || '').trim().toLowerCase();
  return ALIASES[u] || u;
}

function toTemp(value, from, to) {
  const c = from === 'c' ? value : from === 'f' ? ((value - 32) * 5) / 9 : value - 273.15;
  return to === 'c' ? c : to === 'f' ? (c * 9) / 5 + 32 : c + 273.15;
}

function nice(n) {
  const r = Math.abs(n) >= 100 ? Math.round(n * 100) / 100 : Math.round(n * 10000) / 10000;
  const [whole, fraction] = String(r).split('.');
  const spaced = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? spaced + '.' + fraction : spaced;
}

const HOWMANY_IN = /^how (?:many|much) ([a-z°\/ ]+?) (?:are |is )?(?:there )?in (?:a |an |one )?(-?\d+(?:[.,]\d+)?)?\s*([a-z°\/ ]+?)[\s?.!]*$/i;

function convert(text) {
  let m = text.match(CONVERT);
  const h = !m && text.match(HOWMANY_IN);
  if (h) m = [h[0], h[2] || '1', h[3], h[1]];
  if (!m) return null;
  const value = Number(m[1].replace(',', '.'));
  const from = unitOf(m[2]);
  const to = unitOf(m[3]);
  if (!Number.isFinite(value)) return null;
  if (['c', 'f', 'k'].includes(from) && ['c', 'f', 'k'].includes(to)) {
    const out = toTemp(value, from, to);
    return nice(value) + '°' + from.toUpperCase() + ' is ' + nice(out) + (to === 'k' ? ' K' : '°' + to.toUpperCase()) + '.';
  }
  for (const table of [LENGTH, MASS, VOLUME, SPEED]) {
    if (from in table && to in table) {
      return nice(value) + ' ' + from + ' is ' + nice((value * table[from]) / table[to]) + ' ' + to + '.';
    }
  }
  return null;
}

export function localAnswer(text, state) {
  const clean = String(text || '').trim().replace(/[’]/g, "'");
  if (!clean) return null;
  const now = new Date();

  if (GREETING.test(clean)) {
    const name = (state.self && state.self.name) || 'Evolve';
    const kept = state.memory.length;
    return (
      (partOfDay(now) || 'Hello') + '. I am ' + name + '. ' +
      (kept ? 'I am holding ' + kept + ' thing' + (kept === 1 ? '' : 's') + ' you and I have kept. ' : '') +
      'Ask me something, give me a link, or give me a goal and I will work on it.'
    );
  }

  if (HOW_ARE_YOU.test(clean)) {
    const s = state.stats || {};
    return (
      'Running well. So far I have talked with you ' + (s.turns || 0) + ' times, read ' + (s.pagesRead || 0) +
      ' pages and kept ' + state.memory.length + ' memories. What shall we do?'
    );
  }

  if (TIME.test(clean)) {
    return 'It is ' + now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + ' on this phone.';
  }

  if (DATE.test(clean)) {
    return 'Today is ' + now.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) + '.';
  }

  if (NAME_Q.test(clean)) {
    const name = (state.self && state.self.name) || 'Evolve';
    return 'I am ' + name + '. You can rename me: say "call yourself ..."';
  }

  const converted = convert(clean);
  if (converted) return converted;

  if (PERSONAL.test(clean)) {
    const query = clean.replace(/\b(my|our|mine|ours)\b/gi, ' ');
    const hits = recall(state, query, 3);
    if (hits.length) {
      return (
        (hits.length === 1 ? 'You told me: ' : 'From what you told me:\n\n') +
        hits.map((m) => (hits.length === 1 ? '' : '• ') + quote(m.text, 220)).join('\n')
      );
    }
    return 'I do not know that yet. Tell me with "remember that ..." and I will keep it.';
  }

  return null;
}
