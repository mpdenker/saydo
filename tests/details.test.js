// Assignee, hospital and due date: cleaning, validation, and that they never touch the timestamps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTask, setDetails, renameTask, completeTask, uncompleteTask, validateTask, withDefaults,
  cleanName, isDayKey, parseTeam, recentHospitals, MAX_NAME,
} from '../src/model.js';
import { dueLabel, isOverdue, dueChoices, addDays } from '../src/dates.js';

const T0 = new Date('2026-11-24T15:00:00.000Z');
const later = (min) => new Date(T0.getTime() + min * 60_000);
const NY = 'America/New_York';

test('createTask stores assignee, hospital and due; all default to null', () => {
  const plain = createTask('Call rep', T0);
  assert.deepEqual([plain.assignee, plain.hospital, plain.due], [null, null, null]);
  const t = createTask('Deliver demo unit', T0, undefined, { assignee: ' Alex ', hospital: 'Mercy   General', due: '2026-11-27' });
  assert.equal(t.assignee, 'Alex');
  assert.equal(t.hospital, 'Mercy General');
  assert.equal(t.due, '2026-11-27');
  assert.equal(validateTask(t), null);
});

test('setDetails changes only assignee/hospital/due, never createdAt or completedAt', () => {
  let t = completeTask(createTask('x', T0), later(10));
  const { createdAt, completedAt } = t;
  t = setDetails(t, { assignee: 'Sam', hospital: 'St. Luke’s', due: '2026-12-01' });
  t = setDetails(t, { assignee: 'Jordan', hospital: null, due: null });
  assert.equal(t.createdAt, createdAt);
  assert.equal(t.completedAt, completedAt);
  assert.deepEqual([t.assignee, t.hospital, t.due], ['Jordan', null, null]);
  assert.ok(Object.isFrozen(t));
});

test('setDetails returns the same task when nothing changed', () => {
  const t = createTask('x', T0, undefined, { assignee: 'Casey' });
  assert.equal(setDetails(t, { assignee: 'Casey ' }), t);
});

test('details survive rename, complete and uncomplete', () => {
  let t = createTask('x', T0, undefined, { assignee: 'Morgan', hospital: 'County', due: '2026-11-30' });
  t = uncompleteTask(completeTask(renameTask(t, 'y'), later(1)));
  assert.deepEqual([t.assignee, t.hospital, t.due], ['Morgan', 'County', '2026-11-30']);
});

test('invalid due dates are dropped, not stored', () => {
  for (const due of ['2026-02-30', '2026-13-01', '11/27/2026', '2026-11-27T00:00:00Z', 20261127]) {
    assert.equal(createTask('x', T0, undefined, { due }).due, null, String(due));
  }
  assert.ok(isDayKey('2028-02-29'));
  assert.ok(!isDayKey('2026-02-29'));
});

test('cleanName trims, collapses spaces, caps length, and turns blank into null', () => {
  assert.equal(cleanName('  Riley  '), 'Riley');
  assert.equal(cleanName('   '), null);
  assert.equal(cleanName(null), null);
  assert.equal(cleanName('x'.repeat(200)).length, MAX_NAME);
});

test('validateTask rejects bad details and accepts tasks saved before details existed', () => {
  const t = createTask('x', T0);
  assert.match(validateTask({ ...t, assignee: '  ' }), /assignee/);
  assert.match(validateTask({ ...t, hospital: 42 }), /hospital/);
  assert.match(validateTask({ ...t, due: '2026-11-31' }), /due/);
  const old = { id: t.id, title: 'old', createdAt: t.createdAt, completedAt: null }; // a v0.1 task
  assert.equal(validateTask(old), null);
  assert.deepEqual(withDefaults(old), { ...old, assignee: null, hospital: null, due: null });
});

test('parseTeam splits on commas and new lines, drops blanks and repeats', () => {
  assert.deepEqual(parseTeam('Alex, Sam,Jordan\nRiley,, Casey , morgan, Morgan, alex'),
    ['Alex', 'Sam', 'Jordan', 'Riley', 'Casey', 'morgan']);
  assert.deepEqual(parseTeam('  '), []);
});

test('recentHospitals lists distinct hospitals, most recently added first', () => {
  const tasks = [
    createTask('a', later(1), undefined, { hospital: 'Mercy' }),
    createTask('b', later(2), undefined, { hospital: 'County' }),
    createTask('c', later(3), undefined, { hospital: 'mercy' }),
    createTask('d', later(4)),
  ];
  assert.deepEqual(recentHospitals(tasks), ['mercy', 'County']);
  assert.deepEqual(recentHospitals(tasks, 1), ['mercy']);
});

test('dueLabel: Today, Tomorrow, Yesterday, then dates; uses the local day', () => {
  const now = new Date('2026-11-28T15:00:00Z'); // Sat, Nov 28 in New York
  assert.equal(dueLabel('2026-11-28', now, NY), 'Today');
  assert.equal(dueLabel('2026-11-29', now, NY), 'Tomorrow');
  assert.equal(dueLabel('2026-11-27', now, NY), 'Yesterday');
  assert.equal(dueLabel('2026-12-04', now, NY), 'Fri, Dec 4');
  assert.equal(dueLabel('2027-01-04', now, NY), 'Mon, Jan 4, 2027');
  // 11 PM Nov 28 in New York is already Nov 29 in UTC: still "Today" for the 28th.
  assert.equal(dueLabel('2026-11-28', new Date('2026-11-29T04:00:00Z'), NY), 'Today');
});

test('isOverdue: only days before today', () => {
  const now = new Date('2026-11-28T15:00:00Z');
  assert.equal(isOverdue('2026-11-27', now, NY), true);
  assert.equal(isOverdue('2026-11-28', now, NY), false);
  assert.equal(isOverdue('2026-11-29', now, NY), false);
});

test('dueChoices: Today, Tomorrow, coming Friday, next Monday, in date order, no repeats', () => {
  const pick = (iso) => dueChoices(new Date(iso), NY).map((c) => `${c.label}=${c.key}`);
  // Saturday
  assert.deepEqual(pick('2026-11-28T15:00:00Z'),
    ['Today=2026-11-28', 'Tomorrow=2026-11-29', 'Mon, Nov 30=2026-11-30', 'Fri, Dec 4=2026-12-04']);
  // Thursday: Friday is tomorrow, so it appears once
  assert.deepEqual(pick('2026-11-26T15:00:00Z'),
    ['Today=2026-11-26', 'Tomorrow=2026-11-27', 'Mon, Nov 30=2026-11-30']);
  // Friday: "Friday" means next week's
  assert.deepEqual(pick('2026-11-27T15:00:00Z'),
    ['Today=2026-11-27', 'Tomorrow=2026-11-28', 'Mon, Nov 30=2026-11-30', 'Fri, Dec 4=2026-12-04']);
});

test('addDays crosses months, years and DST without drifting', () => {
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-07', 2), '2026-03-09');
  assert.equal(addDays('2026-11-01', -1), '2026-10-31');
});
