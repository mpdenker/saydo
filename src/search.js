// Search over completed tasks. Pure function, unit-tested.
//
// Each word you type must appear somewhere in the task: its title, who it was assigned to,
// the hospital, the due date, or when it was added or done ("Nov 23", "October", "2025",
// "yesterday"). Order doesn't matter, case and accents don't matter, and names also match
// by sound, so "Lindsay" finds Lynsey's tasks.

import { completedTasks } from './model.js';
import { formatStamp, dayLabel, localDateKey, monthLabel, dueLabel, deviceTimeZone } from './dates.js';
import { soundOf } from './parse.js';

const normalize = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[’‘]/g, "'").replace(/ | /g, ' ');

/** The words of a search, normalized. "  Amir   harlem " -> ["amir", "harlem"] */
export const searchWords = (query) => normalize(query).split(/[\s,]+/).filter(Boolean);

function haystack(task, now, timeZone, locale) {
  const done = localDateKey(task.completedAt, timeZone);
  return normalize([
    task.title,
    ...task.assignees,
    task.hospital ?? '',
    task.due ? `due ${dueLabel(task.due, now, timeZone, locale)} ${task.due}` : '',
    `added ${formatStamp(task.createdAt, now, timeZone, locale)}`,
    `done completed ${formatStamp(task.completedAt, now, timeZone, locale)}`,
    dayLabel(done, now, timeZone, locale),
    monthLabel(done.slice(0, 7), locale),
    done,
  ].join(' \n '));
}

/** Completed tasks matching every word of `query`, newest completion first. Empty query: []. */
export function searchCompleted(tasks, query, now = new Date(), timeZone = deviceTimeZone(), locale = 'en-US') {
  const words = searchWords(query);
  if (!words.length) return [];
  return completedTasks(tasks).filter((task) => {
    const text = haystack(task, now, timeZone, locale);
    const sounds = task.assignees.map(soundOf);
    return words.every((w) => text.includes(w) || (w.length >= 3 && sounds.includes(soundOf(w))));
  });
}
