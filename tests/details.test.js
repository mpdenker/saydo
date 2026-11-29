// Assignee, hospital and due date: cleaning, validation, and that they never touch the timestamps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTask, setDetails, renameTask, completeTask, uncompleteTask, validateTask, withDefaults,
  cleanName, isDayKey, parseTeam, recentHospitals, topHospitals, MAX_NAME,
} from '../src/model.js';
import { dueLabel, isOverdue, dueChoices, addDays, addMonths } from '../src/dates.js';

const T0 = new Date('2026-11-24T15:00:00.000Z');
const later = (min) => new Date(T0.getTime() + min * 60_000);
const NY = 'America/New_York';

test('createTask stores assignees, hospital and due; empty by default', () => {
  const plain = createTask('Call rep', T0);
  assert.deepEqual([plain.assignees, plain.hospital, plain.due], [[], null, null]);
  const t = createTask('Deliver demo unit', T0, undefined, { assignees: [' Alex ', 'Sam', 'alex'], hospital: 'Mercy   General', due: '2026-11-27' });
  assert.deepEqual(t.assignees, ['Alex', 'Sam']); // trimmed, no repeats
  assert.ok(Object.isFrozen(t.assignees));
  assert.equal(t.hospital, 'Mercy General');
  assert.equal(t.due, '2026-11-27');
  assert.equal(validateTask(t), null);
});

test('setDetails changes only assignees/hospital/due, never createdAt or completedAt', () => {
  let t = completeTask(createTask('x', T0), later(10));
  const { createdAt, completedAt } = t;
  t = setDetails(t, { assignees: ['Sam'], hospital: 'St. Luke’s', due: '2026-12-01' });
  t = setDetails(t, { assignees: ['Jordan', 'Riley'], hospital: null, due: null });
  assert.equal(t.createdAt, createdAt);
  assert.equal(t.completedAt, completedAt);
  assert.deepEqual([t.assignees, t.hospital, t.due], [['Jordan', 'Riley'], null, null]);
  assert.ok(Object.isFrozen(t));
});

test('setDetails returns the same task when nothing changed', () => {
  const t = createTask('x', T0, undefined, { assignees: ['Casey', 'Morgan'] });
  assert.equal(setDetails(t, { assignees: ['Casey ', 'Morgan'] }), t);
});

test('details survive rename, complete and uncomplete', () => {
  let t = createTask('x', T0, undefined, { assignees: ['Morgan'], hospital: 'County', due: '2026-11-30' });
  t = uncompleteTask(completeTask(renameTask(t, 'y'), later(1)));
  assert.deepEqual([t.assignees, t.hospital, t.due], [['Morgan'], 'County', '2026-11-30']);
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
  assert.match(validateTask({ ...t, assignees: ['  '] }), /assignees/);
  assert.match(validateTask({ ...t, assignees: 'Sam' }), /assignees/);
  assert.match(validateTask({ ...t, hospital: 42 }), /hospital/);
  assert.match(validateTask({ ...t, due: '2026-11-31' }), /due/);
  const old = { id: t.id, title: 'old', createdAt: t.createdAt, completedAt: null }; // a v0.1 task
  assert.equal(validateTask(old), null);
  assert.deepEqual(withDefaults(old), { ...old, assignees: [], hospital: null, due: null });
  // v0.2–0.4 stored one assignee: it becomes a one-name list
  const single = { ...old, assignee: 'Sam', hospital: 'County', due: '2026-12-01' };
  assert.deepEqual(withDefaults(single), { ...old, assignees: ['Sam'], hospital: 'County', due: '2026-12-01' });
  assert.equal(validateTask(withDefaults(single)), null);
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

test('dueChoices: Today, Tomorrow, 1 week, 2 weeks, 1 month, counted from the local date', () => {
  const pick = (iso) => dueChoices(new Date(iso), NY).map((c) => `${c.label}=${c.key}=${c.date}`);
  assert.deepEqual(pick('2026-11-28T15:00:00Z'), [
    'Today=2026-11-28=Sat, Nov 28',
    'Tomorrow=2026-11-29=Sun, Nov 29',
    '1 week=2026-12-05=Sat, Dec 5',
    '2 weeks=2026-12-12=Sat, Dec 12',
    '1 month=2026-12-28=Mon, Dec 28',
  ]);
  // 11 PM Dec 31 in New York (already Jan 1 in UTC) still counts from Dec 31.
  assert.deepEqual(pick('2027-01-01T04:00:00Z'), [
    'Today=2026-12-31=Thu, Dec 31',
    'Tomorrow=2027-01-01=Fri, Jan 1, 2027',
    '1 week=2027-01-07=Thu, Jan 7, 2027',
    '2 weeks=2027-01-14=Thu, Jan 14, 2027',
    '1 month=2027-01-31=Sun, Jan 31, 2027',
  ]);
});

test('addMonths clamps to the end of shorter months', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-03-31', 1), '2026-04-30');
  assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
  assert.equal(addMonths('2026-11-28', 1), '2026-12-28');
});

test('addDays crosses months, years and DST without drifting', () => {
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-07', 2), '2026-03-09');
  assert.equal(addDays('2026-11-01', -1), '2026-10-31');
});

test('topHospitals: the 6 most used, ties go to the most recent', () => {
  const uses = [['Mercy', 5], ['Harlem', 4], ['County', 3], ['St. Luke’s', 3], ['Northside', 2], ['Riverside', 2], ['Baptist', 1], ['Memorial', 1]];
  const tasks = [];
  let minute = 0;
  for (const [hospital, n] of uses) for (let i = 0; i < n; i++) tasks.push(createTask('x', later(minute++), undefined, { hospital }));
  // Riverside used more recently than Northside (same count); Memorial most recent of all but used once
  assert.deepEqual(topHospitals(tasks), ['Mercy', 'Harlem', 'St. Luke’s', 'County', 'Riverside', 'Northside']);
  assert.equal(topHospitals(tasks).length, 6);
  // case-insensitive: "mercy" counts toward Mercy, shown as last typed
  tasks.push(createTask('x', later(minute++), undefined, { hospital: 'harlem' }), createTask('x', later(minute++), undefined, { hospital: 'harlem' }));
  assert.deepEqual(topHospitals(tasks).slice(0, 2), ['harlem', 'Mercy']);
  assert.deepEqual(topHospitals([]), []);
});
