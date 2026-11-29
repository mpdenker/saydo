// Date display and grouping. Pure functions; `now`, `timeZone` and `locale` are
// parameters so tests can pin them. In the app they default to the phone's settings.

import { completedTasks } from './model.js';

const DAY_MS = 86_400_000;

export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const fmtCache = new Map();
function fmt(locale, options) {
  const key = locale + JSON.stringify(options);
  let f = fmtCache.get(key);
  if (!f) fmtCache.set(key, (f = new Intl.DateTimeFormat(locale, options)));
  return f;
}

/** The calendar date ("2026-11-24") an instant falls on in `timeZone`. */
export function localDateKey(when, timeZone = deviceTimeZone()) {
  const parts = fmt('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(when));
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// Day number of a date key. Calendar arithmetic in UTC, so DST days (23 or 25 h) don't matter.
const dayNumber = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};

/** "Today" / "Yesterday" / "Mon, Nov 23" / "Mon, Nov 23, 2025". */
export function dayLabel(key, now = new Date(), timeZone = deviceTimeZone(), locale = 'en-US') {
  const todayKey = localDateKey(now, timeZone);
  const diff = dayNumber(todayKey) - dayNumber(key);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const sameYear = key.slice(0, 4) === todayKey.slice(0, 4);
  const opts = { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' };
  if (!sameYear) opts.year = 'numeric';
  return fmt(locale, opts).format(new Date(dayNumber(key) * DAY_MS));
}

/** "Tue, Nov 24, 3:41 PM" (year added when it isn't the current year). */
export function formatStamp(iso, now = new Date(), timeZone = deviceTimeZone(), locale = 'en-US') {
  const sameYear = localDateKey(iso, timeZone).slice(0, 4) === localDateKey(now, timeZone).slice(0, 4);
  const opts = { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  if (!sameYear) opts.year = 'numeric';
  return fmt(locale, opts).format(new Date(iso));
}

/**
 * Completed tasks grouped by the local calendar day they were completed on.
 * Returns [{ key, label, tasks }], newest day first, newest task first within a day.
 */
export function groupCompleted(tasks, now = new Date(), timeZone = deviceTimeZone(), locale = 'en-US') {
  const groups = [];
  let current = null;
  for (const task of completedTasks(tasks)) {
    const key = localDateKey(task.completedAt, timeZone);
    if (!current || current.key !== key) {
      current = { key, label: dayLabel(key, now, timeZone, locale), tasks: [] };
      groups.push(current);
    }
    current.tasks.push(task);
  }
  return groups;
}

// ---------- Due dates ----------
// A due date is a calendar day key ("2026-11-27"), compared with today's key in the phone's zone.

const keyFromDayNumber = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** The day key `n` days after `key` (negative goes back). */
export const addDays = (key, n) => keyFromDayNumber(dayNumber(key) + n);

/** "Today" / "Tomorrow" / "Yesterday" / "Fri, Nov 27" / "Fri, Nov 27, 2027". */
export function dueLabel(key, now = new Date(), timeZone = deviceTimeZone(), locale = 'en-US') {
  const diff = dayNumber(key) - dayNumber(localDateKey(now, timeZone));
  if (diff === 1) return 'Tomorrow';
  return dayLabel(key, now, timeZone, locale); // handles Today, Yesterday and the year
}

/** True when the due day is before today (a task due today isn't overdue yet). */
export function isOverdue(key, now = new Date(), timeZone = deviceTimeZone()) {
  return dayNumber(key) < dayNumber(localDateKey(now, timeZone));
}

/** The day key `n` calendar months after `key`. Clamps to the month's last day: Jan 31 + 1 month = Feb 28 (or 29). */
export function addMonths(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, lastDay));
  return first.toISOString().slice(0, 10);
}

/**
 * Quick picks for the due-date buttons, counted from today's local date:
 * Today, Tomorrow, 1 week, 2 weeks, 1 month. Returns [{ key, label, date }], where
 * date is the actual day shown under the label ("Sat, Dec 5").
 */
export function dueChoices(now = new Date(), timeZone = deviceTimeZone(), locale = 'en-US') {
  const today = localDateKey(now, timeZone);
  const picks = [
    ['Today', today],
    ['Tomorrow', addDays(today, 1)],
    ['1 week', addDays(today, 7)],
    ['2 weeks', addDays(today, 14)],
    ['1 month', addMonths(today, 1)],
  ];
  const short = (key) => {
    const opts = { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' };
    if (key.slice(0, 4) !== today.slice(0, 4)) opts.year = 'numeric';
    return fmt(locale, opts).format(new Date(dayNumber(key) * DAY_MS));
  };
  return picks.map(([label, key]) => ({ key, label, date: short(key) }));
}

// ---------- Completed, by month ----------

/** "November 2026" for a "2026-11" key. */
export function monthLabel(monthKey, locale = 'en-US') {
  const [y, m] = monthKey.split('-').map(Number);
  return fmt(locale, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/**
 * Completed tasks grouped by the local month they were completed in, and within each
 * month by day. Returns [{ key: "2026-11", label: "November 2026", count, days: [{ key, label, tasks }] }],
 * newest month first.
 */
export function groupCompletedByMonth(tasks, now = new Date(), timeZone = deviceTimeZone(), locale = 'en-US') {
  const months = [];
  for (const day of groupCompleted(tasks, now, timeZone, locale)) {
    const key = day.key.slice(0, 7);
    let month = months.at(-1);
    if (!month || month.key !== key) {
      month = { key, label: monthLabel(key, locale), count: 0, days: [] };
      months.push(month);
    }
    month.days.push(day);
    month.count += day.tasks.length;
  }
  return months;
}

/**
 * Open tasks that are due: { today, overdue, total }. "today" counts tasks due today,
 * "overdue" those due on an earlier day and still open. Completed tasks never count.
 */
export function dueCounts(tasks, now = new Date(), timeZone = deviceTimeZone()) {
  const todayKey = localDateKey(now, timeZone);
  let today = 0;
  let overdue = 0;
  for (const t of tasks) {
    if (t.completedAt || !t.due) continue;
    if (t.due === todayKey) today++;
    else if (t.due < todayKey) overdue++;
  }
  return { today, overdue, total: today + overdue };
}
