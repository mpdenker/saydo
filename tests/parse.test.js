// Speech -> { title, assignee, hospital, due }. "Now" is Sat, Nov 28, 2026, noon in New York.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTask } from '../src/parse.js';
import { APP } from '../src/config.js';

const opts = { team: APP.team, hospitals: ['Mercy General'], now: new Date('2026-11-28T17:00:00Z'), timeZone: 'America/New_York' };
const p = (s, o = {}) => parseTask(s, { ...opts, ...o });
const row = (title, who = [], hospital = null, due = null) => ({ title, assignees: Array.isArray(who) ? who : who ? [who] : [], hospital, due });
const one = (r) => r.assignees.length ? r.assignees.join(' + ') : null;

test('the default team is the six names, in config.js', () => {
  assert.deepEqual(APP.team, ['Adam', 'Lynsey', 'Amir', 'Keegan', 'Terry', 'Jenny']);
});

test('pulls out who, where and when, and leaves a clean title', () => {
  assert.deepEqual(p('Amir, bring the loaner scope to Mercy General by Friday'),
    row('Bring the loaner scope', 'Amir', 'Mercy General', '2026-12-04'));
  assert.deepEqual(p('Have Keegan call the biomed manager at Northside Medical Center tomorrow'),
    row('Call the biomed manager', 'Keegan', 'Northside Medical Center', '2026-11-29'));
  assert.deepEqual(p('Adam schedule in-service at Riverside General on 12/9'),
    row('Schedule in-service', 'Adam', 'Riverside General', '2026-12-09'));
  assert.deepEqual(p('Send pricing to Baptist Health, Terry'), row('Send pricing', 'Terry', 'Baptist Health'));
  assert.deepEqual(p('Order stents for Jenny due December 15th'), row('Order stents', 'Jenny', null, '2026-12-15'));
});

test('your sentence: only the task stays in the title', () => {
  assert.deepEqual(p('I want Amir to drop off pacemakers tomorrow at Harlem Hospital'),
    row('Drop off pacemakers', 'Amir', 'Harlem Hospital', '2026-11-29'));
  assert.deepEqual(p('I want Amir to drop off pacemakers tomorrow at Harlem hospital.'),
    row('Drop off pacemakers', 'Amir', 'Harlem Hospital', '2026-11-29'));
});

test('assignee: the many ways of saying who does it', () => {
  const who = (s) => [one(p(s)), p(s).title];
  assert.deepEqual(who('We need Keegan to restock the cart'), ['Keegan', 'Restock the cart']);
  assert.deepEqual(who('Ask Jenny to send the invoice'), ['Jenny', 'Send the invoice']);
  assert.deepEqual(who('Tell Terry to call the OR manager'), ['Terry', 'Call the OR manager']);
  assert.deepEqual(who('Get Adam to update the quote'), ['Adam', 'Update the quote']);
  assert.deepEqual(who('Pick up the loaners, Amir should do it'), ['Amir', 'Pick up the loaners, do it']);
  assert.deepEqual(who('I need to drop off pacemakers'), [null, 'Drop off pacemakers']);
});

test('a name only mentioned does not assign the task; it stays in the title', () => {
  assert.deepEqual(p('Call Amir about the order'), row('Call Amir about the order'));
});

test('nobody named: the fallback assignee (Adam, when speaking)', () => {
  const me = { fallbackAssignee: APP.me };
  assert.equal(APP.me, 'Adam');
  assert.deepEqual(p('Drop off pacemakers tomorrow at Harlem Hospital', me),
    row('Drop off pacemakers', ['Adam'], 'Harlem Hospital', '2026-11-29'));
  assert.deepEqual(p('Call Amir about the order', me), row('Call Amir about the order', ['Adam']));
  assert.deepEqual(p('I want Amir to drop off pacemakers', me), row('Drop off pacemakers', ['Amir'])); // named: not Adam
  assert.deepEqual(p('I want Amir and Jenny to call the rep', me), row('Call the rep', ['Amir', 'Jenny']));
  assert.deepEqual(p('Drop off pacemakers').assignees, []); // no fallback given: nobody
});

test('assignee: only when the sentence hands the task to them', () => {
  assert.equal(p('Lynsey needs to send the quote').title, 'Send the quote');
  assert.equal(one(p('Assign to Terry: restock the cart')), 'Terry');
  assert.equal(one(p('Try to reach the OR director')), null); // "Try" is not Terry
});

test('assignee: sound-alike spellings from speech', () => {
  assert.equal(one(p('Lindsey follow up on the PO')), 'Lynsey');
  assert.equal(one(p('Ameer bring the demo unit')), 'Amir');
  assert.equal(one(p('Keagan bring the demo unit')), 'Keegan');
});

test('hospital: a known one by its first word, a new one by Hospital / Medical Center / General', () => {
  assert.equal(p('Drop off trays at Mercy').hospital, 'Mercy General');
  assert.equal(p('Follow up with St. Luke’s Hospital').hospital, 'St. Luke’s Hospital');
  assert.equal(p('Check inventory at the hospital').hospital, null);
  assert.equal(p('In general, check the carts').hospital, null);
});

test('due: words, counts, weekdays and dates', () => {
  const due = (s) => p(s).due;
  assert.equal(due('Do it today'), '2026-11-28');
  assert.equal(due('Do it tomorrow'), '2026-11-29');
  assert.equal(due('Do it the day after tomorrow'), '2026-11-30');
  assert.equal(due('Do it next week'), '2026-12-05');
  assert.equal(due('Do it in two weeks'), '2026-12-12');
  assert.equal(due('Do it in 3 days'), '2026-12-01');
  assert.equal(due('Do it in a month'), '2026-12-28');
  assert.equal(due('Do it next month'), '2026-12-28');
  assert.equal(due('Do it by Friday'), '2026-12-04');       // the coming Friday
  assert.equal(due('Do it by next Friday'), '2026-12-11');  // the one after
  assert.equal(due('Do it on Saturday'), '2026-12-05');     // today is Saturday: next one
  assert.equal(due('Do it by end of the week'), '2026-12-04');
  assert.equal(due('Do it by end of month'), '2026-11-30');
  assert.equal(due('Do it December 15th'), '2026-12-15');
  assert.equal(due('Do it by the 3rd of January'), '2027-01-03');
  assert.equal(due('Do it by Nov 2'), '2027-11-02');         // already past this year
  assert.equal(due('Do it on 1/15/27'), '2027-01-15');
  assert.equal(due('Do it on 2/30'), null);                  // no such day
  assert.equal(due('Check the 4 trays'), null);
});

test('nothing to find: the title is just tidied', () => {
  assert.deepEqual(p('  check   the   carts '), row('Check the carts'));
  assert.deepEqual(p(''), row(''));
});

test('if everything was a detail, the words stay as the title', () => {
  assert.deepEqual(p('tomorrow'), row('Tomorrow', null, null, '2026-11-29'));
});

test('works without a team or known hospitals', () => {
  assert.deepEqual(p('Amir bring the scope tomorrow', { team: [], hospitals: [] }),
    row('Amir bring the scope', null, null, '2026-11-29'));
});

// Every team member, the spellings iPhone speech tends to use, and many ways of saying it.
const SPOKEN = {
  Adam: ['Adam', 'adam', 'Adams', 'Addam'],
  Lynsey: ['Lynsey', 'Lindsay', 'Lindsey', 'Linsey', 'Lynsie', 'Lindsy', 'Lynzie', 'lindsay'],
  Amir: ['Amir', 'Ameer', 'Emir', 'Amira', 'amir'],
  Keegan: ['Keegan', 'Keagan', 'Kegan', 'Keegin', 'Keegen', 'keegan'],
  Terry: ['Terry', 'Teri', 'Terri', 'Terrie', 'terry'],
  Jenny: ['Jenny', 'Jenni', 'Jennie', 'Jenney', 'jenny'],
};
const SAYINGS = [
  (n) => `I want ${n} to drop off pacemakers tomorrow at Harlem Hospital`,
  (n) => `${n} drop off pacemakers tomorrow at Harlem Hospital`,
  (n) => `${n}, drop off pacemakers tomorrow at Harlem Hospital`,
  (n) => `Have ${n} drop off pacemakers tomorrow at Harlem Hospital`,
  (n) => `Ask ${n} to drop off pacemakers tomorrow at Harlem Hospital`,
  (n) => `${n} needs to drop off pacemakers tomorrow at Harlem Hospital`,
  (n) => `Drop off pacemakers tomorrow at Harlem Hospital for ${n}`,
  (n) => `Drop off pacemakers at Harlem Hospital tomorrow, ${n}`,
  (n) => `I need ${n} to drop off pacemakers at Harlem Hospital tomorrow.`,
  (n) => `Can ${n} drop off pacemakers tomorrow at Harlem Hospital`,
  (n) => `I'd like ${n} to drop off pacemakers tomorrow at Harlem Hospital`,
  (n) => `Tell ${n} to drop off pacemakers tomorrow at Harlem Hospital`,
];

test('every team member, every spelling, every way of saying it: same clean result', () => {
  const wrong = [];
  for (const [who, spellings] of Object.entries(SPOKEN)) {
    for (const spelled of spellings) {
      for (const say of SAYINGS) {
        const sentence = say(spelled);
        const got = p(sentence, { hospitals: [] });
        const want = row('Drop off pacemakers', who, 'Harlem Hospital', '2026-11-29');
        if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${sentence} -> ${JSON.stringify(got)}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test('everyday words are not mistaken for team members', () => {
  for (const s of ['Try to reach the OR director', 'Tear down the booth', 'Can you send the invoice',
    'Ask the rep to call', 'Admin needs the forms', 'Jam the printer fix', 'Tara from sales wants a quote',
    'Keep the carts stocked', 'Any updates on the PO', 'Terms need review']) {
    assert.equal(one(p(s)), null, s);
  }
});

test('several people at once', () => {
  assert.deepEqual(p('I want Amir and Jenny to drop off pacemakers tomorrow at Harlem Hospital'),
    row('Drop off pacemakers', ['Amir', 'Jenny'], 'Harlem Hospital', '2026-11-29'));
  assert.deepEqual(p('Have Keegan, Terry and Adam restock the cart'), row('Restock the cart', ['Keegan', 'Terry', 'Adam']));
  assert.deepEqual(p('Lindsay and Ameer, call the rep'), row('Call the rep', ['Lynsey', 'Amir']));
  assert.deepEqual(p('Drop off pacemakers, Amir and Jenny'), row('Drop off pacemakers', ['Amir', 'Jenny']));
  assert.deepEqual(p('Ask Terry & Adam to send the quote'), row('Send the quote', ['Terry', 'Adam']));
  // only mentioned: nobody assigned, names stay in the title
  assert.deepEqual(p('Call Amir about the order Jenny placed'), row('Call Amir about the order Jenny placed'));
  assert.deepEqual(p('Call Amir and Jenny about the order'), row('Call Amir and Jenny about the order'));
});
