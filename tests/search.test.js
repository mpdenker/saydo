// Searching completed tasks. "Now" is Sat, Nov 28, 2026, noon in New York.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchCompleted, searchWords } from '../src/search.js';
import { createTask, completeTask } from '../src/model.js';

const NY = 'America/New_York';
const now = new Date('2026-11-28T17:00:00Z');
const done = (title, details, created, completed) =>
  completeTask(createTask(title, new Date(created), undefined, details), new Date(completed));

const tasks = [
  done('Drop off pacemakers', { assignees: ['Amir', 'Jenny'], hospital: 'Harlem Hospital', due: '2026-11-29' }, '2026-11-27T14:00:00Z', '2026-11-28T15:00:00Z'),
  done('Deliver demo unit', { assignees: ['Amir'], hospital: 'Mercy General' }, '2026-10-10T14:00:00Z', '2026-10-14T16:00:00Z'),
  done('Send Q4 pricing', { assignees: ['Lynsey'] }, '2026-10-20T14:00:00Z', '2026-10-21T21:00:00Z'),
  done('Year-end report', { assignees: ['Adam'], hospital: 'St. Luke’s Hospital' }, '2025-12-01T14:00:00Z', '2025-12-19T20:00:00Z'),
  createTask('Open task about pacemakers', now, undefined, { assignees: ['Amir'] }), // not completed: never in results
];
const find = (q) => searchCompleted(tasks, q, now, NY).map((t) => t.title);

test('finds by part of the task', () => {
  assert.deepEqual(find('pacemaker'), ['Drop off pacemakers']);
  assert.deepEqual(find('DEMO'), ['Deliver demo unit']);
});

test('finds by person, newest completion first', () => {
  assert.deepEqual(find('amir'), ['Drop off pacemakers', 'Deliver demo unit']);
  assert.deepEqual(find('Lindsay'), ['Send Q4 pricing']); // sounds like Lynsey
});

test('finds by hospital, including apostrophes typed either way', () => {
  assert.deepEqual(find('harlem'), ['Drop off pacemakers']);
  assert.deepEqual(find("st. luke's"), ['Year-end report']);
});

test('finds by when it was added or done', () => {
  assert.deepEqual(find('october'), ['Send Q4 pricing', 'Deliver demo unit']); // newest first
  assert.deepEqual(find('Oct 14'), ['Deliver demo unit']);
  assert.deepEqual(find('2025'), ['Year-end report']);
  assert.deepEqual(find('today'), ['Drop off pacemakers']);
});

test('every word must match, in any order', () => {
  assert.deepEqual(find('amir october'), ['Deliver demo unit']);
  assert.deepEqual(find('mercy amir'), ['Deliver demo unit']);
  assert.deepEqual(find('amir lynsey'), []);
});

test('open tasks and empty searches return nothing', () => {
  assert.deepEqual(find(''), []);
  assert.deepEqual(find('   '), []);
  assert.ok(!find('open task').length);
  assert.deepEqual(searchWords('  Amir,   harlem '), ['amir', 'harlem']);
});
