// Voice capture: which path the mic button takes, and one Web Speech session.
//
// Two paths (SPEC §4):
// - 'speech':    the Web Speech API listens and transcribes live. On iOS it's server-based,
//                needs Siri & Dictation on, and has a bug in iOS 27 where later sessions
//                hear nothing. So every session is checked, and a failure switches to:
// - 'dictation': a text box with the keyboard up; you tap the keyboard's 🎙 key.
//
// No DOM here, so the timing rules are unit-tested with a fake recognizer.

export const START_MS = 10_000;  // no 'audiostart' this long after start() -> failed (allows for the first-time permission prompt)
export const QUIET_MS = 6000;    // audio started but no words yet: tell the user to keep talking
export const DEAF_MS = 12_000;   // audio started but still no words -> the "deaf session" bug (iOS 27)
export const SILENCE_MS = 2000;  // no new result this long -> done talking, stop
export const MAX_MS = 60_000;    // hard cap on one recording
export const STOP_WAIT_MS = 1500; // after stop(), wait this long for the final result
export const MAX_BAD_LAUNCHES = 3;

// Errors that mean Web Speech can't work right now: use the dictation path.
const FAIL_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'network', 'audio-capture', 'language-not-supported']);

/** The SpeechRecognition constructor, or null where there isn't one. */
export function speechCtor(win = globalThis) {
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

/**
 * 'speech' or 'dictation'.
 * mode: 'auto' (default), 'speech' (always try Web Speech) or 'keyboard' (never).
 * In auto, Web Speech is skipped when offline, when it already failed since the app
 * was launched, or when it failed on the last 3 launches in a row.
 */
export function choosePath({ mode = 'auto', hasSpeech, online = true, unhealthy = false, badLaunches = 0 }) {
  if (mode === 'keyboard' || !hasSpeech) return 'dictation';
  if (mode === 'speech') return 'speech';
  if (!online || unhealthy || badLaunches >= MAX_BAD_LAUNCHES) return 'dictation';
  return 'speech';
}

/** All results so far as one string, whitespace tidied. */
export function transcriptOf(results) {
  return Array.from(results, (r) => r?.[0]?.transcript ?? '').join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Start listening. Call this inside a click handler: iOS only allows it from a real tap.
 * onAudioStart() fires when the microphone is open. onText(text) gets the live transcript. onEnd(result) is called exactly once with:
 *   { outcome: 'text', text }        something was said
 *   { outcome: 'empty' }             nothing was said
 *   { outcome: 'fail', reason }      Web Speech isn't working (an error name, 'deaf' or 'no-start')
 *   { outcome: 'cancelled' }         abort() was called
 * Returns { stop, abort }: stop() finishes and keeps what was said; abort() discards it.
 */
export function startSpeech({ Ctor, lang, onText = () => {}, onAudioStart = () => {}, onQuiet = () => {}, onEnd }) {
  const rec = new Ctor();
  rec.lang = lang;
  rec.interimResults = true;
  rec.continuous = true;
  rec.maxAlternatives = 1;

  let text = '';
  let heard = false;
  let audioStarted = false;
  let stopping = false;
  let done = false;
  let ended = false; // Safari already closed the session itself
  const timers = {};
  const clear = (name) => { clearTimeout(timers[name]); delete timers[name]; };

  function finish(result) {
    if (done) return;
    done = true;
    for (const name of Object.keys(timers)) clear(name);
    rec.onaudiostart = rec.onresult = rec.onerror = rec.onend = null;
    // Only cancel a session that's still running. Cancelling one that already ended
    // normally may be what leaves the next one deaf on iOS.
    if (!ended) { try { rec.abort(); } catch {} }
    onEnd(result);
  }
  const finishWithText = () => finish(text ? { outcome: 'text', text } : { outcome: 'empty' });

  function stop() {
    if (done || stopping) return;
    stopping = true;
    clear('silence'); clear('deaf'); clear('quiet'); clear('start'); clear('cap');
    try { rec.stop(); } catch { finishWithText(); return; }
    timers.stopWait = setTimeout(finishWithText, STOP_WAIT_MS); // in case 'end' never comes
  }

  rec.onaudiostart = () => {
    audioStarted = true;
    clear('start');
    onAudioStart();
    if (!heard) {
      timers.quiet = setTimeout(onQuiet, QUIET_MS);
      timers.deaf = setTimeout(() => finish({ outcome: 'fail', reason: 'deaf' }), DEAF_MS);
    }
  };
  rec.onresult = (e) => {
    heard = true;
    clear('deaf'); clear('quiet');
    text = transcriptOf(e.results);
    onText(text);
    clear('silence');
    if (!stopping) timers.silence = setTimeout(stop, SILENCE_MS);
  };
  rec.onerror = (e) => {
    if (FAIL_ERRORS.has(e.error)) finish({ outcome: 'fail', reason: e.error });
    else if (e.error === 'no-speech' || e.error === 'aborted' || stopping) finishWithText();
    else finish(text ? { outcome: 'text', text } : { outcome: 'fail', reason: e.error || 'unknown' });
  };
  rec.onend = () => {
    ended = true;
    if (stopping || heard || audioStarted) finishWithText();
    else finish({ outcome: 'fail', reason: 'no-start' }); // ended before the mic ever opened
  };

  timers.start = setTimeout(() => finish({ outcome: 'fail', reason: 'no-start' }), START_MS);
  timers.cap = setTimeout(stop, MAX_MS);
  try {
    rec.start();
  } catch (err) {
    finish({ outcome: 'fail', reason: err?.name || 'start-failed' });
  }

  return { stop, abort: () => finish({ outcome: 'cancelled' }) };
}

/**
 * Whether Web Speech is working on this phone. "Unhealthy" lasts until the app is
 * relaunched (kept in memory), because the iOS 27 bug only clears on a fresh launch.
 * The count of launches in a row where it failed is kept in localStorage.
 */
export function createHealth(storage = globalThis.localStorage, key = 'saydo-voice-bad-launches-2') {
  let unhealthy = false;
  const read = () => { try { return Number(storage?.getItem(key)) || 0; } catch { return 0; } };
  const write = (n) => { try { storage?.setItem(key, String(n)); } catch {} };
  return {
    get unhealthy() { return unhealthy; },
    badLaunches: read,
    markUnhealthy() {
      if (unhealthy) return;
      unhealthy = true;
      write(read() + 1);
    },
    markHealthy() { write(0); },
  };
}
