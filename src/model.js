// Pure task functions. No DOM, no storage: everything here is unit-tested.
//
// A task is { id, title, createdAt, completedAt, assignees, hospital, due }.
// - createdAt is set once in createTask(). No function in this file changes it.
// - Timestamps are UTC ISO 8601 strings ("2026-11-24T23:41:07.512Z").
// - assignees is a list of names (empty = nobody); hospital is a name or null.
// - due is a calendar day ("2026-11-27") or null. It's a day, not an instant, so it has
//   no time zone: "due Friday" stays Friday wherever the phone is.

export const MAX_TITLE = 500;
export const MAX_NAME = 80;
export const MAX_TEAM = 20;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Date | number | ISO string -> canonical UTC ISO string. */
export function toISO(when) {
  const d = when instanceof Date ? when : new Date(when);
  if (Number.isNaN(d.getTime())) throw new RangeError(`Invalid date: ${when}`);
  return d.toISOString();
}

/**
 * Trim, collapse whitespace (dictation can add odd spacing/newlines), cap length.
 * Returns { title, truncated }. title is '' when there's nothing left.
 */
export function cleanTitle(raw) {
  if (typeof raw !== 'string') return { title: '', truncated: false };
  const title = raw.replace(/\s+/g, ' ').trim();
  if (title.length <= MAX_TITLE) return { title, truncated: false };
  // Cut at the last word boundary that leaves room for the ellipsis.
  const room = title.slice(0, MAX_TITLE - 1);
  const space = room.lastIndexOf(' ');
  const cut = space > MAX_TITLE * 0.8 ? room.slice(0, space) : room;
  return { title: cut + '…', truncated: true };
}

/** A person or hospital name: whitespace collapsed, capped, null when blank. */
export function cleanName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();
  return name || null;
}

/** True for a real calendar day written as "YYYY-MM-DD" (so "2026-02-30" is false). */
export function isDayKey(s) {
  const m = typeof s === 'string' && DAY_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = m.slice(1).map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** A list of names: cleaned, no blanks, no repeats (ignoring case). A single name is accepted too. */
export function cleanNames(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : [list]) {
    const name = cleanName(raw);
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out.slice(0, MAX_TEAM);
}

/** { assignees, hospital, due } with every field cleaned; anything invalid becomes empty/null. */
export function cleanDetails({ assignees = [], hospital = null, due = null } = {}) {
  return { assignees: cleanNames(assignees), hospital: cleanName(hospital), due: isDayKey(due) ? due : null };
}

const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export function createTask(rawTitle, now = new Date(), id = crypto.randomUUID(), details = {}) {
  const { title } = cleanTitle(rawTitle);
  if (!title) throw new Error('Task title is empty');
  const d = cleanDetails(details);
  return Object.freeze({ id, title, createdAt: toISO(now), completedAt: null, ...d, assignees: Object.freeze(d.assignees) });
}

/** Returns a copy with assignees, hospital and due replaced (or the same task if nothing changed). */
export function setDetails(task, details) {
  const next = cleanDetails(details);
  if (sameList(next.assignees, task.assignees ?? []) && next.hospital === task.hospital && next.due === task.due) return task;
  return Object.freeze({ ...task, ...next, assignees: Object.freeze(next.assignees) });
}

/**
 * Brings tasks saved by older versions up to date: v0.1 had no details (they become empty),
 * v0.2–0.4 had one `assignee` (it becomes a one-name `assignees` list).
 */
export function withDefaults(t) {
  if (!t || typeof t !== 'object') return t;
  const { assignee, ...rest } = t;
  const assignees = Array.isArray(t.assignees) ? t.assignees : assignee ? [assignee] : [];
  return { ...rest, assignees, hospital: t.hospital ?? null, due: t.due ?? null };
}

/** "Alex, Sam\nJordan" -> ["Alex", "Sam", "Jordan"]: split on commas or new lines, no blanks or repeats. */
export function parseTeam(text) {
  const seen = new Set();
  const team = [];
  for (const part of String(text ?? '').split(/[,\n]/)) {
    const name = cleanName(part);
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      team.push(name);
    }
  }
  return team.slice(0, MAX_TEAM);
}

/**
 * The hospital buttons: the `limit` hospitals used on the most tasks (open or done),
 * ties broken by the most recent use. Spelled the way you last typed them.
 */
export function topHospitals(tasks, limit = 6) {
  const byName = new Map(); // lowercase name -> { name, count, last }
  for (const t of [...tasks].sort(byNewest('createdAt'))) {
    const key = t.hospital?.toLowerCase();
    if (!key) continue;
    const entry = byName.get(key);
    if (entry) entry.count++;
    else byName.set(key, { name: t.hospital, count: 1, last: Date.parse(t.createdAt) });
  }
  return [...byName.values()]
    .sort((a, b) => b.count - a.count || b.last - a.last)
    .slice(0, limit)
    .map((e) => e.name);
}

/** Hospitals used on earlier tasks, most recently added first, no repeats (ignoring case). */
export function recentHospitals(tasks, limit = 8) {
  const seen = new Set();
  const out = [];
  for (const t of [...tasks].sort(byNewest('createdAt'))) {
    const key = t.hospital?.toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(t.hospital);
      if (out.length === limit) break;
    }
  }
  return out;
}

/** Returns a copy with only the title changed. Empty titles are rejected. */
export function renameTask(task, rawTitle) {
  const { title } = cleanTitle(rawTitle);
  if (!title) throw new Error('Task title is empty');
  if (title === task.title) return task;
  return Object.freeze({ ...task, title });
}

/** Idempotent: completing a completed task returns it unchanged, so a double tap can't move completedAt. */
export function completeTask(task, now = new Date()) {
  if (task.completedAt) return task;
  return Object.freeze({ ...task, completedAt: toISO(now) });
}

/** Moves a task back to active. createdAt is untouched. */
export function uncompleteTask(task) {
  if (!task.completedAt) return task;
  return Object.freeze({ ...task, completedAt: null });
}

export const isCompleted = (task) => task.completedAt != null;

const byNewest = (field) => (a, b) =>
  Date.parse(b[field]) - Date.parse(a[field]) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Active tasks, newest createdAt first. */
export function activeTasks(tasks) {
  return tasks.filter((t) => !isCompleted(t)).sort(byNewest('createdAt'));
}

/** Completed tasks, newest completedAt first. */
export function completedTasks(tasks) {
  return tasks.filter(isCompleted).sort(byNewest('completedAt'));
}

/** Strict shape check, used by import and when loading from storage. Returns an error string or null. */
export function validateTask(t) {
  if (!t || typeof t !== 'object') return 'not an object';
  if (typeof t.id !== 'string' || !UUID_RE.test(t.id)) return 'id is not a UUID';
  if (typeof t.title !== 'string' || !t.title.trim()) return 'title is empty';
  if (t.title.length > MAX_TITLE) return `title is longer than ${MAX_TITLE} characters`;
  if (typeof t.createdAt !== 'string' || !ISO_RE.test(t.createdAt) || Number.isNaN(Date.parse(t.createdAt)))
    return 'createdAt is not a UTC ISO timestamp';
  if (t.completedAt !== null) {
    if (typeof t.completedAt !== 'string' || !ISO_RE.test(t.completedAt) || Number.isNaN(Date.parse(t.completedAt)))
      return 'completedAt is not null or a UTC ISO timestamp';
  }
  if (t.assignees != null && (!Array.isArray(t.assignees) || t.assignees.some((v) => typeof v !== 'string' || cleanName(v) !== v)))
    return 'assignees is not a list of names';
  if (t.hospital != null && (typeof t.hospital !== 'string' || cleanName(t.hospital) !== t.hospital)) return 'hospital is not null or a name';
  if (t.due != null && !isDayKey(t.due)) return 'due is not null or a YYYY-MM-DD day';
  return null;
}
