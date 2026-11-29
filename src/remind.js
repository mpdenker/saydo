// Reminder texts: who to text, what to say, and the link that opens Messages with it filled in.
// Pure functions, unit-tested. The app never sends a text itself: the link opens the Messages
// app with the recipients and words in place, and you tap Send.
//
// Phone numbers are kept only on the phone (settings store), never in this code.

import { dueLabel, deviceTimeZone } from './dates.js';

/** "(212) 555-0187" -> "+12125550187"; "+44 20 7946 0958" -> "+442079460958"; too short -> null. */
export function normalizePhone(raw) {
  const s = String(raw ?? '').trim();
  const plus = s.startsWith('+');
  const digits = s.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  if (plus) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;                          // US number without country code
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`; // US with leading 1
  return digits;
}

/** Everyone assigned except you. */
export const reminderRecipients = (task, me) => task.assignees.filter((n) => n.toLowerCase() !== String(me).toLowerCase());

const listNames = (names) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/**
 * Hi Amir, have you completed this task yet?
 * "Drop off pacemakers" (Harlem Hospital, due Tomorrow)
 */
export function reminderText(task, recipients, now = new Date(), timeZone = deviceTimeZone()) {
  const extra = [task.hospital, task.due ? `due ${dueLabel(task.due, now, timeZone)}` : null].filter(Boolean);
  const greeting = recipients.length ? `Hi ${listNames(recipients)}, have` : 'Have';
  return `${greeting} you completed this task yet?\n“${task.title}”${extra.length ? ` (${extra.join(', ')})` : ''}`;
}

/**
 * A link that opens Messages with the recipients and text filled in.
 * One person: sms:+12125550187&body=…  Several (a group text): sms:/open?addresses=a,b&body=…
 */
export function smsLink(numbers, body) {
  const text = encodeURIComponent(body);
  if (numbers.length === 1) return `sms:${numbers[0]}&body=${text}`;
  return `sms:/open?addresses=${numbers.join(',')}&body=${text}`;
}
