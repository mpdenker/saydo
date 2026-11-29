// Reads who / which hospital / when out of a spoken (or typed) task, and returns the
// task's title with those parts taken out:
//
//   "Amir, bring the loaner scope to Mercy General by Friday"
//   -> { title: "Bring the loaner scope", assignee: "Amir", hospital: "Mercy General", due: "2026-12-04" }
//
// Rules are deliberately simple and predictable; the review sheet shows the result, so a
// wrong guess is one tap to fix. Pure function: `now` and `timeZone` are parameters for tests.

import { cleanTitle } from './model.js';
import { localDateKey, addDays, addMonths, deviceTimeZone } from './dates.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORD = "[\\p{L}\\p{N}'’.&-]+";

// ---------- Due date ----------

const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, couple: 2, 'a couple': 2, 'a couple of': 2, few: 3, 'a few': 3 };
const NUM = `(\\d{1,2}|a couple of|a couple|a few|couple|few|an|a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;
const toNumber = (s) => (/^\d+$/.test(s) ? Number(s) : NUMBERS[s.toLowerCase()]);

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\\.?';
const monthIndex = (name) => MONTHS.indexOf(name.toLowerCase().slice(0, 3));
const LEAD = '(?:(?:due|by|on|before|for|until|no later than)\\s+)?';

const weekdayOf = (key) => new Date(`${key}T00:00:00Z`).getUTCDay();
const pad = (n) => String(n).padStart(2, '0');

/** A month/day with no year: this year, or next year if that day has passed. */
function nextMonthDay(today, month, day, year) {
  const y = year ?? Number(today.slice(0, 4));
  const key = `${y}-${pad(month + 1)}-${pad(day)}`;
  if (Number.isNaN(new Date(`${key}T00:00:00Z`).getTime()) || new Date(`${key}T00:00:00Z`).getUTCDate() !== day) return null;
  if (year == null && key < today) return `${y + 1}-${pad(month + 1)}-${pad(day)}`;
  return key;
}

// Each rule: [regex source, (match, today) -> day key or null]. First rule that matches wins.
const DUE_RULES = [
  [`day after tomorrow`, (m, t) => addDays(t, 2)],
  [`tomorrow`, (m, t) => addDays(t, 1)],
  [`(?:today|tonight|end of (?:the )?day|eod)`, (m, t) => t],
  [`(?:the )?end of (?:the |this )?week`, (m, t) => addDays(t, (5 - weekdayOf(t) + 7) % 7)],
  [`(?:the )?end of (?:the |this )?month`, (m, t) => addDays(addMonths(t.slice(0, 8) + '01', 1), -1)],
  [`(?:in )?${NUM} (day|week|month)s?(?: from (?:now|today))?`, (m, t) => {
    const n = toNumber(m[1]);
    if (!n) return null;
    if (/^month/i.test(m[2])) return addMonths(t, n);
    return addDays(t, n * (/^week/i.test(m[2]) ? 7 : 1));
  }],
  [`next week`, (m, t) => addDays(t, 7)],
  [`next month`, (m, t) => addMonths(t, 1)],
  [`(this |next )?(${WEEKDAYS.join('|')})`, (m, t) => {
    const ahead = ((WEEKDAYS.indexOf(m[2].toLowerCase()) - weekdayOf(t) + 7) % 7) || 7; // the coming one
    return addDays(t, ahead + (m[1]?.trim().toLowerCase() === 'next' ? 7 : 0));
  }],
  [`${MONTH} (?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?`, (m, t) => nextMonthDay(t, monthIndex(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined)],
  [`(?:the )?(\\d{1,2})(?:st|nd|rd|th)? of ${MONTH}(?:,? (\\d{4}))?`, (m, t) => nextMonthDay(t, monthIndex(m[2]), Number(m[1]), m[3] ? Number(m[3]) : undefined)],
  [`(\\d{1,2})/(\\d{1,2})(?:/(\\d{2}|\\d{4}))?`, (m, t) => {
    const year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : undefined;
    return nextMonthDay(t, Number(m[1]) - 1, Number(m[2]), year);
  }],
].map(([src, fn]) => [new RegExp(`(?<![\\p{L}\\p{N}/])${LEAD}${src}(?![\\p{L}\\p{N}/])`, 'iu'), fn]);

function findDue(text, today) {
  for (const [re, fn] of DUE_RULES) {
    const m = re.exec(text);
    if (!m) continue;
    const key = fn(m, today);
    if (key) return { key, index: m.index, length: m[0].length };
  }
  return null;
}

// ---------- Hospital ----------

const KEYWORDS = [
  "children'?s hospital", "children’s hospital", 'general hospital', 'memorial hospital', 'community hospital',
  'regional medical center', 'medical center', 'medical centre', 'health center', 'health system',
  'surgery center', 'surgical center', 'hospital', 'clinic', 'general', 'memorial', 'regional', 'health',
];
const KEYWORD_RE = new RegExp(`(?<![\\p{L}])(${KEYWORDS.join('|')})(?![\\p{L}])`, 'giu');
const PREP = '(?:(?:over )?(?:at|to|for|from|in|with)\\s+)?';
const SMALL_WORDS = new Set(['a', 'an', 'the', 'at', 'to', 'for', 'from', 'in', 'with', 'and', 'or', 'of', 'on', 'by', 'over', 'into', 'is', 'it']);
// Part of a name: capitalized ("Mercy", "St.") and not a capitalized little word at the start of a sentence ("In").
const isCapital = (w) => /^(?:\p{Lu}|St\.?$)/u.test(w) && !SMALL_WORDS.has(w.toLowerCase());

function findHospital(text, known) {
  // 1. A hospital used before, by full name ("Mercy General") or its first word ("at Mercy").
  for (const name of known) {
    let m = new RegExp(`(?<![\\p{L}])${PREP}${esc(name)}(?![\\p{L}])`, 'iu').exec(text);
    if (m) return { name, index: m.index, length: m[0].length };
    const first = name.split(' ')[0];
    if (first.length >= 4 && first !== name) {
      m = new RegExp(`(?<![\\p{L}])(?:at|to|from)\\s+${esc(first)}(?![\\p{L}'’])`, 'u').exec(text); // capitalized, after at/to/from
      if (m) return { name, index: m.index, length: m[0].length };
    }
  }
  // 2. A new one: capitalized words ending in Hospital / Medical Center / General / Clinic...
  KEYWORD_RE.lastIndex = 0;
  for (let m; (m = KEYWORD_RE.exec(text)); ) {
    const before = text.slice(0, m.index).trimEnd().split(/\s+/);
    const words = [];
    while (before.length && isCapital(before.at(-1)) && words.length < 4) words.unshift(before.pop());
    if (!words.length) continue; // "the hospital", "in general": not a name
    const keyword = text.slice(m.index, m.index + m[0].length);
    const name = [...words, keyword].join(' ').replace(/[.,;:]+$/, '');
    let start = text.lastIndexOf(words[0], m.index);
    const prep = /(?:(?:over )?(?:at|to|for|from|in|with)\s+)$/i.exec(text.slice(0, start));
    if (prep) start -= prep[0].length;
    const end = m.index + m[0].length;
    return { name: name.replace(/(^|\s)\p{Ll}/gu, (c) => c.toUpperCase()), index: start, length: end - start };
  }
  return null;
}

// ---------- Assignee ----------

// A rough sound-alike key, so "Lindsey" finds Lindsay and "Ameer" finds Amir.
const soundKey = (w) => w.toLowerCase().replace(/[^a-z]/g, '').replace(/(?!^)[aeiouyhw]/g, '').replace(/(.)\1+/g, '$1');
function matchName(word, team) {
  const clean = word.replace(/['’]s$/i, '').replace(/[^\p{L}]/gu, '');
  if (!clean) return null;
  const exact = team.find((n) => n.toLowerCase() === clean.toLowerCase());
  if (exact) return exact;
  if (!/^\p{Lu}/u.test(clean)) return null; // sound-alikes only for capitalized words (names)
  return team.find((n) => n[0].toLowerCase() === clean[0].toLowerCase()
    && Math.abs(n.length - clean.length) <= 1 && soundKey(n) === soundKey(clean)) ?? null;
}

const AFTER_NAME = '(?:\\s*[,:]\\s*|\\s+(?:needs to|need to|should|has to|will|can you|could you|please|to)\\s+|\\s+)';

function findAssignee(text, team) {
  if (!team.length) return null;
  const rules = [
    // "Amir, bring…" / "Amir needs to bring…" / "Hey Amir bring…"
    new RegExp(`^\\s*(?:hey\\s+|ok(?:ay)?\\s+)?(${WORD})${AFTER_NAME}`, 'iu'),
    // "…assign to Amir" / "have Amir bring…" / "give it to Amir" / "for Amir"
    new RegExp(`(?:assign(?:ed)?(?: (?:it|this|that))? to|give (?:it|this|that) to|have|for)\\s+(${WORD})(?:\\s*[,:]|\\s+to)?`, 'iu'),
    // "…, Amir." at the very end
    new RegExp(`[,–—-]\\s*(${WORD})\\s*[.!]?\\s*$`, 'iu'),
  ];
  for (const re of rules) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    for (let m; (m = g.exec(text)); ) {
      const name = matchName(m[1], team);
      if (name) return { name, index: m.index, length: m[0].length };
      if (m[0].length === 0) g.lastIndex++;
    }
  }
  return null;
}

// ---------- Title ----------

function cut(text, span) {
  return `${text.slice(0, span.index)} ${text.slice(span.index + span.length)}`;
}

function tidy(text) {
  let t = text.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
  for (let i = 0; i < 3; i++) {
    t = t
      .replace(/^(?:[,;:.\-–—]\s*|(?:and|so|then|please|also|ok(?:ay)?|hey|to|needs to|need to|should|has to|can you|could you)\s+)/i, '')
      .replace(/(?:\s*[,;:\-–—]|\s+(?:and|by|due|on|for|at|to|please|before|until))\s*[.!]?$/i, '')
      .replace(/,\s*,/g, ',')
      .trim();
  }
  return t.replace(/[,;:]$/, '').trim();
}

/**
 * @returns {{ title: string, assignee: string|null, hospital: string|null, due: string|null }}
 *          title is '' only when the input is empty.
 */
export function parseTask(raw, { team = [], hospitals = [], now = new Date(), timeZone = deviceTimeZone() } = {}) {
  const original = cleanTitle(raw).title;
  if (!original) return { title: '', assignee: null, hospital: null, due: null };
  let text = original;

  const due = findDue(text, localDateKey(now, timeZone));
  if (due) text = cut(text, due);
  const hospital = findHospital(text, hospitals);
  if (hospital) text = cut(text, hospital);
  const assignee = findAssignee(text, team);
  if (assignee) text = cut(text, assignee);

  let title = tidy(text);
  if (!title) title = original; // everything was a detail: keep what was said
  title = title.charAt(0).toUpperCase() + title.slice(1);
  return {
    title: cleanTitle(title).title,
    assignee: assignee?.name ?? null,
    hospital: hospital?.name ?? null,
    due: due?.key ?? null,
  };
}
