// Voice: path choice, and a Web Speech session's timing rules, driven by a fake recognizer
// and Node's mock timers (so "wait 4 seconds" runs instantly).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  choosePath, startSpeech, transcriptOf, createHealth, speechCtor,
  START_MS, DEAF_MS, QUIET_MS, SILENCE_MS, MAX_MS, STOP_WAIT_MS,
} from '../src/voice.js';

class FakeRec {
  constructor() { FakeRec.last = this; this.calls = []; }
  start() { this.calls.push('start'); if (FakeRec.throwOnStart) throw Object.assign(new Error('x'), { name: 'InvalidStateError' }); }
  stop() { this.calls.push('stop'); }
  abort() { this.calls.push('abort'); }
  emit(type, props = {}) { this[`on${type}`]?.({ type, ...props }); }
  say(...texts) { this.emit('result', { results: texts.map((t) => [{ transcript: t }]) }); }
}

function session(t) {
  t.mock.timers.reset(); // a fresh clock for each session, even several in one test
  t.mock.timers.enable({ apis: ['setTimeout'] });
  FakeRec.throwOnStart = false;
  const ends = [];
  const texts = [];
  const s = startSpeech({ Ctor: FakeRec, lang: 'en-US', onText: (x) => texts.push(x), onEnd: (r) => ends.push(r) });
  return { s, rec: FakeRec.last, ends, texts, tick: (ms) => t.mock.timers.tick(ms) };
}

test('choosePath: auto uses Web Speech only when it exists, online, and not failing', () => {
  const ok = { hasSpeech: true, online: true, unhealthy: false, badLaunches: 0 };
  assert.equal(choosePath(ok), 'speech');
  assert.equal(choosePath({ ...ok, hasSpeech: false }), 'dictation');
  assert.equal(choosePath({ ...ok, online: false }), 'dictation');
  assert.equal(choosePath({ ...ok, unhealthy: true }), 'dictation');
  assert.equal(choosePath({ ...ok, badLaunches: 2 }), 'speech');
  assert.equal(choosePath({ ...ok, badLaunches: 3 }), 'dictation');
  assert.equal(choosePath({ ...ok, mode: 'keyboard' }), 'dictation');
  assert.equal(choosePath({ ...ok, mode: 'speech', unhealthy: true, badLaunches: 9 }), 'speech');
  assert.equal(choosePath({ ...ok, mode: 'speech', hasSpeech: false }), 'dictation');
});

test('speechCtor finds the prefixed constructor Safari uses', () => {
  const W = function () {};
  assert.equal(speechCtor({ webkitSpeechRecognition: W }), W);
  assert.equal(speechCtor({}), null);
});

test('transcriptOf joins results and tidies spaces', () => {
  assert.equal(transcriptOf([[{ transcript: 'call ' }], [{ transcript: ' the  rep' }]]), 'call the rep');
  assert.equal(transcriptOf([]), '');
});

test('starts with live results on, continuous, in the given language', (t) => {
  const { rec } = session(t);
  assert.deepEqual(rec.calls, ['start']);
  assert.equal(rec.lang, 'en-US');
  assert.equal(rec.interimResults, true);
  assert.equal(rec.continuous, true);
});

test('normal session: live text, then 2 s of quiet stops it and returns the text', (t) => {
  const { rec, ends, texts, tick } = session(t);
  rec.emit('audiostart');
  tick(1000);
  rec.say('Bring loaner');
  tick(1500);
  rec.say('Bring loaner', ' scope to OR 3');
  assert.deepEqual(texts, ['Bring loaner', 'Bring loaner scope to OR 3']);
  tick(SILENCE_MS - 1);
  assert.ok(!rec.calls.includes('stop'), 'not stopped before 2 s of quiet');
  tick(1);
  assert.ok(rec.calls.includes('stop'));
  rec.emit('end');
  assert.deepEqual(ends, [{ outcome: 'text', text: 'Bring loaner scope to OR 3' }]);
});

test('onAudioStart fires when the microphone opens', (t) => {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let opened = 0;
  startSpeech({ Ctor: FakeRec, lang: 'en-US', onAudioStart: () => opened++, onEnd: () => {} });
  FakeRec.last.emit('audiostart');
  assert.equal(opened, 1);
  assert.ok(START_MS >= 10_000, 'long enough to answer the first-time permission prompt');
});

test('deaf session (iOS 27 bug): audio starts, no words for 12 s -> fail', (t) => {
  const { rec, ends, tick } = session(t);
  rec.emit('audiostart');
  tick(DEAF_MS - 1);
  assert.equal(ends.length, 0);
  tick(1);
  assert.deepEqual(ends, [{ outcome: 'fail', reason: 'deaf' }]);
  assert.ok(rec.calls.includes('abort'));
});

test('mic never opens (START_MS) -> fail', (t) => {
  const { ends, tick } = session(t);
  tick(START_MS);
  assert.deepEqual(ends, [{ outcome: 'fail', reason: 'no-start' }]);
});

test('permission and service errors -> fail with the reason', (t) => {
  for (const error of ['not-allowed', 'service-not-allowed', 'network', 'audio-capture']) {
    const { rec, ends } = session(t);
    rec.emit('error', { error });
    rec.emit('end');
    assert.deepEqual(ends, [{ outcome: 'fail', reason: error }], error);
  }
});

test('nothing said and the session ends on its own -> empty, not a failure', (t) => {
  const { rec, ends } = session(t);
  rec.emit('audiostart');
  rec.emit('error', { error: 'no-speech' });
  rec.emit('end');
  assert.deepEqual(ends, [{ outcome: 'empty' }]);
});

test('stop() keeps the text even if Safari never sends "end"', (t) => {
  const { s, rec, ends, tick } = session(t);
  rec.emit('audiostart');
  rec.say('Order stents');
  s.stop();
  rec.emit('error', { error: 'aborted' }); // what iOS sends after stop() sometimes
  assert.deepEqual(ends, [{ outcome: 'text', text: 'Order stents' }]);
  const again = session(t);
  again.rec.emit('audiostart');
  again.rec.say('Call rep');
  again.s.stop();
  again.tick(STOP_WAIT_MS);
  assert.deepEqual(again.ends, [{ outcome: 'text', text: 'Call rep' }]);
});

test('60 s cap stops a recording that never pauses', (t) => {
  const { rec, ends, tick } = session(t);
  rec.emit('audiostart');
  for (let i = 0; i < 61; i++) { rec.say(`word${i}`); tick(1000); }
  assert.ok(rec.calls.includes('stop'));
  rec.emit('end');
  assert.equal(ends.length, 1);
  assert.equal(ends[0].outcome, 'text');
  assert.ok(MAX_MS === 60_000);
});

test('abort() reports cancelled once, and later events are ignored', (t) => {
  const { s, rec, ends, tick } = session(t);
  rec.emit('audiostart');
  const handlers = rec.onend;
  s.abort();
  handlers?.();
  tick(10_000);
  assert.deepEqual(ends, [{ outcome: 'cancelled' }]);
});

test('start() throwing -> fail', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  FakeRec.throwOnStart = true;
  const ends = [];
  startSpeech({ Ctor: FakeRec, lang: 'en-US', onEnd: (r) => ends.push(r) });
  FakeRec.throwOnStart = false;
  assert.deepEqual(ends, [{ outcome: 'fail', reason: 'InvalidStateError' }]);
});

test('health: unhealthy for this launch; counts bad launches; a success resets the count', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  let h = createHealth(storage);
  assert.equal(h.unhealthy, false);
  h.markUnhealthy();
  h.markUnhealthy(); // twice in one launch counts once
  assert.equal(h.unhealthy, true);
  assert.equal(h.badLaunches(), 1);
  h = createHealth(storage); // relaunch
  assert.equal(h.unhealthy, false);
  h.markUnhealthy();
  assert.equal(h.badLaunches(), 2);
  h.markHealthy();
  assert.equal(h.badLaunches(), 0);
  assert.equal(createHealth(null).badLaunches(), 0); // no storage: still works
});

test('a session that ended normally is not cancelled afterwards (may cause the next one to be deaf)', (t) => {
  const { s: sess, rec, ends } = session(t);
  rec.emit('audiostart');
  rec.say('Drop off pacemakers');
  sess.stop();
  rec.emit('end');
  assert.deepEqual(ends, [{ outcome: 'text', text: 'Drop off pacemakers' }]);
  assert.ok(!rec.calls.includes('abort'), 'no abort after end');
  const other = session(t);
  other.rec.emit('audiostart');
  other.rec.emit('error', { error: 'no-speech' }); // ended by an error, not 'end': still cancelled
  assert.ok(other.rec.calls.includes('abort'));
});

test('quiet hint at 6 s, still listening until 12 s', (t) => {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let quiet = 0;
  const ends = [];
  startSpeech({ Ctor: FakeRec, lang: 'en-US', onQuiet: () => quiet++, onEnd: (r) => ends.push(r) });
  FakeRec.last.emit('audiostart');
  t.mock.timers.tick(QUIET_MS);
  assert.equal(quiet, 1);
  assert.equal(ends.length, 0);
  FakeRec.last.say('Call the rep'); // words arrive late: no failure
  t.mock.timers.tick(DEAF_MS);
  assert.ok(!ends.some((e) => e.outcome === 'fail'));
});
