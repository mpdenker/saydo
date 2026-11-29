// Reminder texts. Phone numbers here are fictional (555-01xx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, reminderRecipients, reminderText, smsLink } from '../src/remind.js';
import { createTask } from '../src/model.js';

const NY = 'America/New_York';
const now = new Date('2026-11-28T17:00:00Z');

test('phone numbers are tidied; US numbers get +1', () => {
  assert.equal(normalizePhone('(212) 555-0187'), '+12125550187');
  assert.equal(normalizePhone('1-212-555-0187'), '+12125550187');
  assert.equal(normalizePhone('+44 20 7946 0958'), '+442079460958');
  assert.equal(normalizePhone('555'), null);
  assert.equal(normalizePhone(''), null);
});

test('recipients are the assignees except you', () => {
  const t = createTask('x', now, undefined, { assignees: ['Adam', 'Amir', 'Jenny'] });
  assert.deepEqual(reminderRecipients(t, 'Adam'), ['Amir', 'Jenny']);
  assert.deepEqual(reminderRecipients(createTask('x', now, undefined, { assignees: ['Adam'] }), 'Adam'), []);
});

test('the text asks if it is done ("Hey Amir, is this done yet?") and quotes the task, with hospital and due date', () => {
  const t = createTask('Drop off pacemakers', now, undefined, { assignees: ['Amir'], hospital: 'Harlem Hospital', due: '2026-11-29' });
  assert.equal(reminderText(t, ['Amir'], now, NY), 'Hey Amir, is this done yet?\n“Drop off pacemakers” (Harlem Hospital, due Tomorrow)');
  const plain = createTask('Call the rep', now, undefined, { assignees: ['Amir', 'Jenny', 'Terry'] });
  assert.equal(reminderText(plain, ['Amir', 'Jenny', 'Terry'], now, NY), 'Hey Amir, Jenny and Terry, is this done yet?\n“Call the rep”');
});

test('Messages links: one person, or a group text', () => {
  assert.equal(smsLink(['+12125550187'], 'Done yet?'), 'sms:+12125550187&body=Done%20yet%3F');
  assert.equal(smsLink(['+12125550187', '+12125550188'], 'Hi & bye'), 'sms:/open?addresses=+12125550187,+12125550188&body=Hi%20%26%20bye');
});
