// App entry: state, rendering and events. All task rules live in model.js; all
// date logic in dates.js; storage in db.js. This file only wires them to the DOM.

import { APP } from './config.js';
import {
  cleanTitle, createTask, renameTask, setDetails, completeTask, uncompleteTask,
  activeTasks, validateTask, withDefaults, parseTeam, recentHospitals, topHospitals,
} from './model.js';
import { formatStamp, groupCompletedByMonth, localDateKey, dueLabel, isOverdue, dueCounts } from './dates.js';
import { createDetailsPicker } from './details.js';
import { speechCtor, choosePath, startSpeech, createHealth, MAX_BAD_LAUNCHES } from './voice.js';
import { parseTask } from './parse.js';
import { searchCompleted, searchWords } from './search.js';
import { normalizePhone, reminderRecipients, reminderText, smsLink } from './remind.js';
import * as db from './db.js';

const $ = (id) => document.getElementById(id);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const wait = (ms) => new Promise((r) => setTimeout(r, reduceMotion.matches ? 0 : ms));

const state = {
  tasks: new Map(),   // id -> task, the saved truth
  pending: new Map(), // id -> task, saved but still animating out of its list
  view: 'active',     // 'active' | 'done'
  editingId: null,
  todayKey: localDateKey(new Date()),
  team: [],           // names, saved only on this device (settings store)
  months: new Map(),  // Completed tab: month key -> open (true) / closed (false), as you left it
  query: '',          // Completed tab: what's typed in the search box
  phones: {},         // name -> mobile number, saved only on this device (settings store)
};

// ---------- Rendering ----------

const CHECK_SVG =
  '<svg viewBox="0 0 26 26" width="26" height="26" aria-hidden="true">' +
  '<circle cx="13" cy="13" r="11.5"/><path d="M8 13.5l3.4 3.4L18.2 9.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text; // textContent, never innerHTML, for user text
  return node;
}

// "Added <date, time>" or "Added <date, time> · Done <date, time>". Each stamp stays on
// one line, so on a narrow screen the wrap happens at the "·", not inside a date.
function metaFor(task, now) {
  const meta = el('span', 'meta');
  meta.append(el('span', 'stamp', `Added ${formatStamp(task.createdAt, now)}`));
  if (task.completedAt) {
    meta.append(' · ', el('span', 'stamp', `Done ${formatStamp(task.completedAt, now)}`));
  }
  return meta;
}

// "Alex · Mercy General · Due Tomorrow"; overdue dates in red while the task is open.
function tagsFor(task, now) {
  const parts = [];
  if (task.assignees.length) parts.push(el('span', 'who', task.assignees.join(', ')));
  if (task.hospital) parts.push(el('span', 'where', task.hospital));
  if (task.due) {
    const late = !task.completedAt && isOverdue(task.due, now);
    parts.push(el('span', late ? 'stamp overdue' : 'stamp', `${late ? 'Overdue' : 'Due'} ${dueLabel(task.due, now)}`));
  }
  if (!parts.length) return null;
  const tags = el('span', 'tags');
  parts.forEach((p, i) => tags.append(...(i ? [' · ', p] : [p])));
  return tags;
}

function rowFor(task, now) {
  const shown = state.pending.get(task.id) ?? task;
  const li = el('li', 'row');
  li.dataset.id = task.id;
  li.classList.toggle('done', !!shown.completedAt);

  const check = el('button', 'check');
  check.type = 'button';
  check.innerHTML = CHECK_SVG; // static markup
  check.setAttribute('aria-label', shown.completedAt ? `Mark “${task.title}” not done` : `Mark “${task.title}” done`);
  check.setAttribute('aria-pressed', String(!!shown.completedAt));

  const body = el('button', 'body');
  body.type = 'button';
  body.setAttribute('aria-label', `Edit “${task.title}”`);
  body.append(el('span', 'title', task.title));
  const tags = tagsFor(shown, now);
  if (tags) body.append(tags);
  body.append(metaFor(task, now));

  // The row's content slides left over a red Delete button (open tasks only).
  const main = el('div', 'row-main');
  main.append(check, body);
  if (!shown.completedAt) {
    const del = el('button', 'row-delete', 'Delete');
    del.type = 'button';
    del.tabIndex = -1; // reachable by swiping, or Delete Task in the edit sheet
    li.append(del);
  }
  li.append(main);
  return li;
}

function emptyState(title, line) {
  const div = el('div', 'empty');
  div.append(el('strong', null, title), el('span', null, line));
  return div;
}

function render() {
  updateBadge(); // every change to the tasks goes through here
  const now = new Date();
  const all = [...state.tasks.values()];
  const active = activeTasks(all);
  const doneCount = all.length - active.length;

  $('count-active').textContent = active.length ? String(active.length) : '';
  $('count-done').textContent = doneCount ? String(doneCount) : '';
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.view === state.view));
  }
  $('list').setAttribute('aria-labelledby', state.view === 'active' ? 'tab-active' : 'tab-done');
  $('search-bar').hidden = state.view !== 'done' || !doneCount;

  const frag = document.createDocumentFragment();
  if (state.view === 'active') {
    if (!active.length) {
      frag.append(emptyState('Nothing to do', 'Tap + to add a task, or the mic to say it.'));
    } else {
      const ul = el('ul', 'rows');
      for (const t of active) ul.append(rowFor(t, now));
      frag.append(ul);
    }
  } else {
    if (doneCount && searchWords(state.query).length) {
      // Searching: one flat list of matches, newest first, each with its Added and Done dates.
      const found = searchCompleted(all, state.query, now);
      if (!found.length) {
        frag.append(emptyState('No matches', 'Try part of the task, a person, a hospital, or a month.'));
      } else {
        frag.append(el('h2', 'day results-count', `${found.length} ${found.length === 1 ? 'result' : 'results'}`));
        const ul = el('ul', 'rows');
        for (const t of found) ul.append(rowFor(t, now));
        frag.append(ul);
      }
      $('list').replaceChildren(frag);
      openRow = null;
      return;
    }
    // One dropdown per month ("November 2026 · 12"), days inside. The newest month starts
    // open, older ones closed; after that each stays the way you left it.
    const months = groupCompletedByMonth(all, now);
    if (!months.length) frag.append(emptyState('No completed tasks', 'Finished tasks show up here.'));
    months.forEach((m, i) => {
      const box = el('details', 'month');
      box.open = state.months.get(m.key) ?? i === 0;
      box.addEventListener('toggle', () => state.months.set(m.key, box.open));
      const summary = el('summary');
      summary.append(el('span', 'month-name', m.label), el('span', 'month-count', String(m.count)));
      box.append(summary);
      for (const g of m.days) {
        const h = el('h2', 'day', g.label);
        h.id = `day-${g.key}`;
        const ul = el('ul', 'rows');
        ul.setAttribute('aria-labelledby', h.id);
        for (const t of g.tasks) ul.append(rowFor(t, now));
        box.append(h, ul);
      }
      frag.append(box);
    });
  }
  $('list').replaceChildren(frag);
  openRow = null;
}

// ---------- Icon badge: open tasks due today (and overdue) ----------
//
// iPhone home-screen web apps (iOS 16.4+) can show a number on the icon once notifications
// are allowed for the app. Without a server it's updated whenever the app is used or
// brought back to the screen, not on its own at midnight.

const canBadge = 'setAppBadge' in navigator && 'Notification' in window;

function updateBadge() {
  if (!canBadge) return;
  const { total } = dueCounts([...state.tasks.values()]);
  (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(() => {});
}

function updateBadgeButton() {
  // Only in the installed app, and only until notifications are allowed.
  $('badge-btn').hidden = !canBadge || !isStandalone() || Notification.permission === 'granted';
}

$('badge-btn').addEventListener('click', async () => {
  if (Notification.permission === 'denied') {
    showToast(`Notifications are off for ${APP.name}. Turn them on in Settings → Notifications → ${APP.name}.`, null, null, 8000);
    return;
  }
  const result = await Notification.requestPermission(); // must come from a tap
  updateBadgeButton();
  updateBadge();
  if (result === 'granted') showToast('The icon now shows how many tasks are due today.');
});

function setView(view) {
  if (state.view === view) return;
  state.view = view;
  render();
  window.scrollTo({ top: 0 });
}

// ---------- Toast ----------

let toastTimer = null;
let toastAction = null;

function showToast(text, actionLabel = null, action = null, ms = 5000) {
  clearTimeout(toastTimer);
  $('toast-text').textContent = text;
  const btn = $('toast-action');
  btn.hidden = !actionLabel;
  btn.textContent = actionLabel ?? '';
  toastAction = action;
  $('toast').hidden = false;
  toastTimer = setTimeout(hideToast, ms);
}

function hideToast() {
  clearTimeout(toastTimer);
  $('toast').hidden = true;
  toastAction = null;
}

$('toast-action').addEventListener('click', async () => {
  const action = toastAction;
  hideToast();
  if (action) await action();
});

// ---------- Actions ----------

/** Saves a new task and shows it in the list. Returns { task, truncated }, or null if it couldn't be saved. */
async function saveNewTask(raw, details = {}) {
  const { title, truncated } = cleanTitle(raw);
  if (!title) return null;
  const task = createTask(title, new Date(), crypto.randomUUID(), details);
  try {
    await db.putTask(task);
  } catch (err) {
    console.error(err);
    showToast('Couldn’t save that task. Try again.');
    return null;
  }
  state.tasks.set(task.id, task);
  state.view = 'active';
  render();
  document.querySelector(`.row[data-id="${task.id}"]`)?.classList.add('new');
  return { task, truncated };
}

async function removeTask(id) {
  if (state.tasks.get(id)?.completedAt) return; // completed tasks are the record: never deleted
  try {
    await db.deleteTask(id);
    state.tasks.delete(id);
    render();
  } catch (err) {
    console.error(err);
    showToast('Couldn’t undo. Try again.');
  }
}

// ["Amir"] -> "Amir"; ["Amir", "Jenny"] -> "Amir and Jenny"; three or more -> "Amir, Jenny and Terry"
const listNames = (names) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

function showAddedToast(task, truncated) {
  const added = task.assignees.length ? `Added for ${listNames(task.assignees)}` : 'Added';
  showToast(truncated ? `${added} (shortened to 500 characters)` : added, 'Undo', () => removeTask(task.id));
}

async function addTask(raw, details = {}) {
  const saved = await saveNewTask(raw, details);
  if (saved) showAddedToast(saved.task, saved.truncated);
}

async function toggleTask(id, li) {
  const task = state.tasks.get(id);
  if (!task || state.pending.has(id)) return; // ignore taps while it's animating
  const updated = task.completedAt ? uncompleteTask(task) : completeTask(task, new Date());

  // Instant feedback, then save, then animate the row out of this list.
  state.pending.set(id, updated);
  li.classList.toggle('done', !!updated.completedAt);
  try {
    await db.putTask(updated);
  } catch (err) {
    console.error(err);
    state.pending.delete(id);
    render();
    showToast('Couldn’t save. Try again.');
    return;
  }
  await wait(280); // let the check fill
  const live = document.querySelector(`.row[data-id="${id}"]`);
  if (live) {
    live.style.height = `${live.offsetHeight}px`;
    void live.offsetHeight; // commit the starting height before transitioning
    live.classList.add('leaving');
    live.style.height = '0px';
    await wait(260);
  }
  state.pending.delete(id);
  state.tasks.set(id, updated);
  render();
}

// ---------- New Task sheet and voice ----------
//
// The New Task sheet has four modes:
//   'type'       the + button: text box with the keyboard up
//   'dictation'  the mic button when Web Speech can't be used: same, plus a hint to use the keyboard's 🎙
//   'listening'  the mic button with Web Speech: live transcript, "Done talking" button
//   'review'     after listening: the task is already saved; tap Assign / Hospital / Due, then Done (or Undo)

const voiceHealth = createHealth();
const capture = { mode: 'type', session: null, reviewId: null };

const KEYBOARD_HINT = 'Tap the 🎙 key at the bottom of the keyboard, say the task, then tap Add.';
// Why the mic opened the keyboard instead of live voice, in plain words (first line of the hint).
const WHY = {
  'no-speech-api': 'Live voice isn’t available in this app on this iPhone.',
  offline: 'You’re offline, and live voice needs internet.',
  failed: 'Live voice didn’t work twice in a row (a known iOS bug). Fully close and reopen the app to reset it.',
  'bad-launches': 'Live voice hasn’t worked the last few times, so it’s off for now.',
  'not-allowed': 'Microphone access for this app is off.',
  'service-not-allowed': 'Live voice needs Siri & Dictation turned on in Settings.',
  network: 'Live voice couldn’t reach Apple’s speech service.',
  'audio-capture': 'The microphone is in use by something else.',
  deaf: 'Live voice didn’t pick up any words that time.',
  'no-start': 'The microphone didn’t start.',
};
const keyboardHint = (why) => `${WHY[why] ?? 'Live voice isn’t working right now.'}\n${KEYBOARD_HINT}`;

function setCaptureMode(mode, hint = null) {
  capture.mode = mode;
  $('capture').dataset.mode = mode;
  $('capture-title').textContent = { listening: 'Listening…', review: 'Added' }[mode] ?? 'New Task';
  $('capture-cancel').textContent = mode === 'review' ? 'Undo' : 'Cancel';
  $('capture-add').textContent = mode === 'review' ? 'Done' : 'Add';
  $('capture-text').readOnly = mode === 'listening';
  $('capture-text').placeholder = mode === 'listening' ? 'Say the task…' : 'What needs doing?';
  $('listen-row').hidden = mode !== 'listening';
  $('capture-text').rows = mode === 'review' ? 2 : 3;
  $('capture-hint').hidden = !hint;
  $('capture-hint').textContent = hint ?? '';
  $('capture-add').disabled = !cleanTitle($('capture-text').value).title;
}

function openCapture(mode = 'type', hint = null) {
  const dlg = $('capture');
  const text = $('capture-text');
  capture.session?.abort(); // never two recordings at once
  capture.reviewId = null;
  text.value = '';
  capturePicker.reset();
  capturePicker.autofill({ assignees: [APP.me] }); // Adam preselected on every new task
  setCaptureMode(mode, hint);
  dlg.returnValue = '';
  dlg.showModal();
  dlg.scrollTop = 0;
  if (mode !== 'listening') text.focus(); // inside the tap handler, so iOS raises the keyboard
}

// What the task's words say about who / where / when.
// Every new task starts assigned to you (Adam); naming someone ("I want Amir to…") switches it.
const parseFor = (text) => parseTask(text, {
  team: state.team,
  hospitals: recentHospitals([...state.tasks.values()], 100), // recognizing names in speech: all of them
  fallbackAssignee: APP.me,
});

// Misses this launch. One miss can be a fluke (a slow permission prompt, a pause before talking);
// the second of the same kind turns live voice off until the app is reopened.
const misses = { 'no-start': 0, deaf: 0 };

// The mic button. Everything up to rec.start() runs inside this tap, which iOS requires.
function onMic() {
  const Ctor = speechCtor();
  const why = !Ctor ? 'no-speech-api'
    : !navigator.onLine ? 'offline'
    : voiceHealth.unhealthy ? 'failed'
    : voiceHealth.badLaunches() >= MAX_BAD_LAUNCHES ? 'bad-launches' : null;
  const path = choosePath({
    hasSpeech: !!Ctor,
    online: navigator.onLine,
    unhealthy: voiceHealth.unhealthy,
    badLaunches: voiceHealth.badLaunches(),
  });
  if (path === 'dictation') {
    openCapture('dictation', keyboardHint(why));
    return;
  }
  openCapture('listening', 'Starting the microphone…');
  capture.session = startSpeech({
    Ctor,
    lang: navigator.language || 'en-US',
    onAudioStart: () => setHint('Listening. Say who, what, where and when, then pause.'),
    onQuiet: () => setHint('Not hearing any words yet. Keep talking, or tap Done talking.'),
    onText: (text) => {
      // Show just the task; who / where / when go to the buttons as you talk.
      const found = parseFor(text);
      $('capture-text').value = found.title;
      $('capture-add').disabled = !found.title;
      capturePicker.autofill(found);
    },
    onEnd: onListenEnd,
  });
}

function setHint(text) {
  $('capture-hint').hidden = !text;
  $('capture-hint').textContent = text ?? '';
}

async function onListenEnd(result) {
  capture.session = null;
  if (result.outcome === 'cancelled' || !$('capture').open) return;
  if (result.outcome === 'fail') {
    console.warn('Web Speech failed:', result.reason);
    const soft = result.reason in misses;
    if (!soft || ++misses[result.reason] >= 2) voiceHealth.markUnhealthy();
    else if (result.reason === 'deaf') {
      setCaptureMode('dictation', `${WHY.deaf}\nTap the mic again to retry, or tap the 🎙 key on the keyboard and say it.`);
      return;
    }
    setCaptureMode('dictation', keyboardHint(result.reason));
    return;
  }
  if (result.outcome === 'empty') {
    $('capture').close('dismiss');
    showToast('Didn’t catch that. Tap the mic to try again.');
    return;
  }
  voiceHealth.markHealthy();
  misses['no-start'] = misses.deaf = 0;
  const found = parseFor(result.text);
  capturePicker.autofill(found);
  await saveAndReview(found.title, capturePicker.get());
}

// Save the task now, then show it filled in ("Added") to confirm or edit.
async function saveAndReview(title, details) {
  const saved = await saveNewTask(title, details);
  if (!saved || !$('capture').open) {
    if (saved) showAddedToast(saved.task, saved.truncated); // sheet was closed meanwhile
    return;
  }
  capture.reviewId = saved.task.id;
  capture.truncated = saved.truncated;
  $('capture-text').value = saved.task.title;
  capturePicker.set(saved.task); // from here on, only taps change it
  setCaptureMode('review', 'Saved. Check who, where and when, then tap Done.');
}

// Done in review mode: apply any changes to the saved task.
async function finishReview(text, details) {
  const id = capture.reviewId;
  capture.reviewId = null;
  await saveEdit(id, text, details);
  const task = state.tasks.get(id);
  if (task) showAddedToast(task, capture.truncated);
}

$('mic-btn').addEventListener('click', onMic);
$('stop-btn').addEventListener('click', () => capture.session?.stop());

// Leaving the sheet without Add/Done. Called right when it happens, never from the dialog's
// 'close' event: that event arrives later, possibly after the mic was tapped again.
//   'cancel'  the Cancel button (Undo in review): discard, and delete a task saved by voice
//   'dismiss' tapping outside or Escape: discard while listening; in review, keep the task as it is
function leaveCapture(kind) {
  capture.session?.abort();
  const id = capture.reviewId;
  if (!id) return;
  if (kind === 'cancel') {
    capture.reviewId = null;
    removeTask(id);
    showToast('Removed');
  } else {
    finishReview($('capture-text').value, capturePicker.get());
  }
}
$('capture-form').addEventListener('submit', (e) => {
  if (e.submitter === $('capture-cancel')) leaveCapture('cancel');
});

function openEdit(id) {
  const task = state.tasks.get(id);
  if (!task || state.pending.has(id)) return;
  state.editingId = id;
  const now = new Date();
  $('edit-text').value = task.title;
  $('edit-created').textContent = formatStamp(task.createdAt, now);
  $('edit-done').textContent = task.completedAt ? formatStamp(task.completedAt, now) : '';
  $('edit-done').hidden = $('edit-done-label').hidden = !task.completedAt;
  $('edit-delete').hidden = !!task.completedAt; // completed tasks can't be deleted
  $('edit-save').disabled = false;
  editPicker.set(task);
  updateRemindButton(task); // after the picker holds this task's people
  $('edit').showModal();
  $('edit').scrollTop = 0;
}

async function saveEdit(id, text, details) {
  const task = state.tasks.get(id);
  state.editingId = null;
  if (!task) return;
  let updated;
  try {
    updated = setDetails(renameTask(task, text), details);
  } catch {
    return; // empty title (Save is disabled for it anyway): keep the old task
  }
  if (updated === task) return;
  try {
    await db.putTask(updated);
  } catch (err) {
    console.error(err);
    showToast('Couldn’t save your edit. Try again.');
    return;
  }
  state.tasks.set(task.id, updated);
  render();
  if (cleanTitle(text).truncated) showToast('Shortened to 500 characters');
}

// ---------- Delete (open tasks only) ----------
//
// Completed tasks are a paper trail of what got done, so nothing in the app deletes them:
// no swipe in Completed, no Delete button for them, and this function refuses.

async function deleteActiveTask(id, li) {
  const task = state.tasks.get(id);
  if (!task || task.completedAt || state.pending.has(id)) return;
  if (openRow === li) openRow = null;
  try {
    await db.deleteTask(id);
  } catch (err) {
    console.error(err);
    showToast('Couldn’t delete. Try again.');
    render();
    return;
  }
  if (li?.isConnected) {
    setX(li.querySelector('.row-main'), -li.offsetWidth, true); // slide the rest of the way out
    await wait(180);
    li.style.height = `${li.offsetHeight}px`;
    void li.offsetHeight;
    li.classList.add('leaving');
    li.style.height = '0px';
    await wait(260);
  }
  state.tasks.delete(id);
  render();
  showToast('Deleted', 'Undo', async () => {
    try {
      await db.putTask(task); // the same task back: same id, same Added time
      state.tasks.set(id, task);
      render();
    } catch (err) {
      console.error(err);
      showToast('Couldn’t undo. Try again.');
    }
  });
}

// ---------- Reminder texts ----------
// "Send Reminder" in an open task opens Messages with a text to whoever it's assigned to
// (not you), asking if it's done and quoting the task. You tap Send in Messages.
// Each person's number is asked for once and saved only on this phone.

function updateRemindButton(task) {
  const to = reminderRecipients({ assignees: editPicker.get().assignees }, APP.me);
  $('edit-remind').hidden = !!task?.completedAt || !to.length;
  $('edit-remind-label').textContent = `Text ${listNames(to)} a reminder`;
}
$('edit-details').addEventListener('click', () => {
  // Assignees may have just changed in the sheet: update who the button would text.
  queueMicrotask(() => updateRemindButton(state.tasks.get(state.editingId)));
});

function sendReminder(task) {
  const to = reminderRecipients(task, APP.me);
  if (!to.length) return;
  const missing = to.find((name) => !state.phones[name]);
  if (missing) {
    askPhone(missing, () => sendReminder(task)); // then come back here
    return;
  }
  // Open Messages via a link tap (what iOS expects for sms: links from a home-screen app).
  const link = document.createElement('a');
  link.href = smsLink(to.map((n) => state.phones[n]), reminderText(task, to));
  link.click();
}
$('edit-remind').addEventListener('click', () => {
  const task = state.tasks.get(state.editingId);
  if (!task) return;
  // Use what's in the sheet now (title and people), even if not saved yet.
  sendReminder({ ...task, title: cleanTitle($('edit-text').value).title || task.title, ...editPicker.get() });
});

// ---------- Press and hold a task: quick actions ----------
// Hold a row on the Tasks tab for about half a second, like holding a photo in Photos:
// the row shrinks a little, then lifts out of the list and springs to the middle of a
// blurred screen with a menu under it: "Text Amir a reminder", Mark Done, Edit, Delete. Moving your finger cancels the hold,
// so scrolling and swiping work as before. (Right-click does the same on a computer.)

const HOLD_MS = 450;
let hold = null;
let actionsId = null;

function clearHold() {
  if (!hold) return;
  clearTimeout(hold.timer);
  hold.row.classList.remove('pressing');
  hold = null;
}

function openActions(id) {
  const task = state.tasks.get(id);
  if (!task || task.completedAt || state.pending.has(id)) return;
  actionsId = id;
  closeOpenRow();
  const to = reminderRecipients(task, APP.me);
  $('act-remind').hidden = !to.length; // only yours: nobody to text
  $('act-remind-label').textContent = `Text ${listNames(to)} a reminder`;

  // The preview is a copy of the row as it looks in the list.
  const row = document.querySelector(`.row[data-id="${id}"]`);
  const preview = $('ctx-preview');
  preview.replaceChildren();
  if (row) {
    const copy = row.querySelector('.row-main').cloneNode(true);
    copy.querySelectorAll('button').forEach((b) => b.removeAttribute('aria-label'));
    preview.append(copy);
  }
  const dlg = $('actions');
  dlg.classList.remove('closing');
  preview.style.transition = 'none';
  preview.style.transform = '';
  dlg.showModal();
  document.activeElement?.blur?.(); // no focus ring on the first menu item

  // Lift: start the preview exactly where the row is, then spring it to the middle.
  if (row && !reduceMotion.matches) {
    const from = row.getBoundingClientRect();
    const to = preview.getBoundingClientRect();
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const scale = from.width / to.width;
    preview.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
    void preview.offsetHeight; // commit the starting position
    preview.style.transition = 'transform .42s cubic-bezier(.2, 1.15, .35, 1)';
    preview.style.transform = 'scale(1.03)';
    setTimeout(() => {
      if (dlg.open && !dlg.classList.contains('closing')) {
        preview.style.transition = 'transform .2s ease-out';
        preview.style.transform = '';
      }
    }, 380);
  }
}

$('list').addEventListener('pointerdown', (e) => {
  const main = e.target.closest('.row-main');
  if (!main || state.view !== 'active' || (e.pointerType === 'mouse' && e.button !== 0)) return;
  if (performance.now() < ignoreClicksUntil) return; // this tap only closed a swiped-open row
  const row = main.closest('.row');
  clearHold();
  row.classList.add('pressing');
  hold = {
    row,
    x0: e.clientX,
    y0: e.clientY,
    pointerId: e.pointerId,
    timer: setTimeout(() => {
      clearHold();
      if (swipe?.row === row) swipe = null;
      ignoreClicksUntil = performance.now() + 800; // letting go isn't a tap on the row
      openActions(row.dataset.id);
    }, HOLD_MS),
  };
});
window.addEventListener('pointermove', (e) => {
  if (hold && e.pointerId === hold.pointerId && Math.hypot(e.clientX - hold.x0, e.clientY - hold.y0) > 8) clearHold();
});
window.addEventListener('pointerup', clearHold);
window.addEventListener('pointercancel', clearHold);
window.addEventListener('scroll', clearHold, { passive: true });
$('list').addEventListener('contextmenu', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  e.preventDefault(); // no system menu on the row
  if (state.view === 'active') { clearHold(); openActions(row.dataset.id); }
});

// Shrink and fade away, then close.
function closeActions() {
  const dlg = $('actions');
  if (!dlg.open || dlg.classList.contains('closing')) return;
  $('ctx-preview').style.transition = '';
  $('ctx-preview').style.transform = '';
  dlg.classList.add('closing');
  setTimeout(() => { dlg.close(); dlg.classList.remove('closing'); }, reduceMotion.matches ? 0 : 170);
}
const actionRow = () => document.querySelector(`.row[data-id="${actionsId}"]`);
$('act-remind').addEventListener('click', () => {
  closeActions();
  const task = state.tasks.get(actionsId);
  if (task) sendReminder(task); // still inside the tap, so iOS lets it open Messages
});
$('act-done').addEventListener('click', () => {
  closeActions();
  const row = actionRow();
  if (row) toggleTask(actionsId, row);
});
$('act-edit').addEventListener('click', () => { closeActions(); openEdit(actionsId); });
$('act-delete').addEventListener('click', () => { closeActions(); deleteActiveTask(actionsId, actionRow()); });
// Tapping anywhere outside the menu (the blurred screen or the task preview) closes it.
$('actions').addEventListener('click', (e) => { if (!e.target.closest('.ctx-menu')) closeActions(); });
$('actions').addEventListener('cancel', (e) => { e.preventDefault(); closeActions(); }); // Escape

let afterPhone = null;
function askPhone(name, then) {
  afterPhone = then;
  $('phone-title').textContent = `${name}’s Number`;
  $('phone-hint').textContent = `To text ${name}, enter their mobile number once. It’s saved only on this phone.`;
  $('phone-input').value = '';
  $('phone-input').dataset.name = name;
  $('phone-save').disabled = true;
  $('phone-contacts').hidden = !('contacts' in navigator && 'select' in navigator.contacts);
  $('phone').showModal();
  $('phone-input').focus();
}
$('phone-input').addEventListener('input', () => {
  $('phone-save').disabled = !normalizePhone($('phone-input').value);
});
$('phone-contacts').addEventListener('click', async () => {
  try {
    const [picked] = await navigator.contacts.select(['tel'], { multiple: false });
    const tel = picked?.tel?.[0];
    if (tel) { $('phone-input').value = tel; $('phone-input').dispatchEvent(new Event('input')); }
  } catch (err) {
    console.warn('Contact picker:', err);
  }
});
$('phone').addEventListener('click', (e) => { if (e.target === $('phone')) $('phone').close('cancel'); });
$('phone-form').addEventListener('submit', (e) => {
  if (e.submitter !== $('phone-save')) { afterPhone = null; return; }
  const number = normalizePhone($('phone-input').value);
  if (!number) { e.preventDefault(); return; }
  state.phones = { ...state.phones, [$('phone-input').dataset.name]: number };
  db.putSetting('phones', state.phones).catch((err) => console.error(err));
  const then = afterPhone;
  afterPhone = null;
  then?.(); // still inside the tap on Next, so iOS lets it open Messages
});

$('edit-delete').addEventListener('click', () => {
  const id = state.editingId;
  state.editingId = null;
  $('edit').close('cancel');
  deleteActiveTask(id, document.querySelector(`.row[data-id="${id}"]`));
});

// ---------- Swipe left to delete (Tasks tab) ----------
// Swipe a row left: a short swipe leaves it open showing Delete; a long one (past half the
// row) deletes right away. Tapping anywhere else closes an open row. Vertical drags scroll.

const OPEN_X = -88;
let swipe = null;       // the drag in progress
let openRow = null;     // a row left open on its Delete button
let ignoreClicksUntil = 0;

function setX(main, x, animate) {
  if (!main) return;
  main.classList.toggle('dragging', !animate);
  main.style.transform = x ? `translateX(${x}px)` : '';
  main.parentElement?.classList.toggle('swiped', x !== 0);
}
function closeOpenRow() {
  if (openRow) setX(openRow.querySelector('.row-main'), 0, true);
  openRow = null;
}

document.addEventListener('pointerdown', (e) => {
  if (openRow && !openRow.contains(e.target)) {
    closeOpenRow();
    if ($('list').contains(e.target)) ignoreClicksUntil = performance.now() + 500; // that tap only closes it
  }
}, true);

$('list').addEventListener('pointerdown', (e) => {
  const main = e.target.closest('.row-main');
  if (!main || state.view !== 'active' || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const row = main.closest('.row');
  if (!row.querySelector('.row-delete')) return;
  swipe = { row, main, id: row.dataset.id, x0: e.clientX, y0: e.clientY, base: row === openRow ? OPEN_X : 0, dir: null, x: 0, pointerId: e.pointerId };
});

window.addEventListener('pointermove', (e) => {
  if (!swipe || e.pointerId !== swipe.pointerId) return;
  const dx = e.clientX - swipe.x0;
  const dy = e.clientY - swipe.y0;
  if (!swipe.dir) {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    swipe.dir = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (swipe.dir === 'y') { swipe = null; return; } // scrolling, not swiping
    try { swipe.main.setPointerCapture(e.pointerId); } catch {}
  }
  swipe.x = Math.min(0, swipe.base + dx);
  setX(swipe.main, swipe.x, false);
});

function endSwipe(e) {
  if (!swipe || e.pointerId !== swipe.pointerId) return;
  const s = swipe;
  swipe = null;
  if (!s.dir) return; // it was a tap
  ignoreClicksUntil = performance.now() + 500; // the end of a swipe isn't a tap on the row
  const cancelled = e.type === 'pointercancel';
  if (!cancelled && s.x < -s.row.offsetWidth * 0.5) {
    deleteActiveTask(s.id, s.row);
  } else if (!cancelled && s.x < OPEN_X / 2) {
    if (openRow && openRow !== s.row) closeOpenRow();
    setX(s.main, OPEN_X, true);
    openRow = s.row;
  } else {
    setX(s.main, 0, true);
    if (openRow === s.row) openRow = null;
  }
}
window.addEventListener('pointerup', endSwipe);
window.addEventListener('pointercancel', endSwipe);

$('list').addEventListener('click', (e) => {
  if (performance.now() < ignoreClicksUntil) {
    e.stopPropagation();
    e.preventDefault();
  }
}, true);

// ---------- Events ----------

for (const tab of document.querySelectorAll('[role="tab"]')) {
  tab.addEventListener('click', () => setView(tab.dataset.view));
}

// Search (Completed tab): results update as you type; Search on the keyboard just closes it.
$('search').addEventListener('input', () => {
  state.query = $('search').value;
  render();
});
$('search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('search').blur(); }
});

$('list').addEventListener('click', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  if (e.target.closest('.row-delete')) deleteActiveTask(row.dataset.id, row);
  else if (e.target.closest('.check')) toggleTask(row.dataset.id, row);
  else if (e.target.closest('.body')) openEdit(row.dataset.id);
});

$('add-btn').addEventListener('click', () => openCapture('type'));

// Sheets: Return closes the keyboard (so Assign / Hospital / Due come into view);
// tapping the dimmed backdrop closes without saving (except in review, where the task is already saved).
const KEEP_OPEN = Symbol('keep open');
function wireSheet(dialog, textarea, submitBtn, onSubmit, onDismiss = () => {}) {
  textarea.addEventListener('input', () => {
    submitBtn.disabled = !cleanTitle(textarea.value).title;
  });
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      textarea.blur();
    }
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      onDismiss();
      dialog.close('dismiss');
    }
  });
  dialog.addEventListener('cancel', onDismiss); // Escape key
  // Read the text synchronously on submit. (The dialog's 'close' event fires later, by which
  // time a fast second tap on + may already have reopened and cleared the sheet.)
  dialog.querySelector('form').addEventListener('submit', (e) => {
    textarea.blur();
    if (e.submitter === submitBtn && !submitBtn.disabled && onSubmit(textarea.value) === KEEP_OPEN) e.preventDefault();
  });
}
// ---------- Assign / Hospital / Due, and the team list ----------

const pickerSource = {
  team: () => state.team,
  hospitals: () => topHospitals([...state.tasks.values()]), // buttons: the 6 most used
  editTeam: openTeam,
};
const capturePicker = createDetailsPicker($('capture-details'), pickerSource);
const editPicker = createDetailsPicker($('edit-details'), pickerSource);

// Details are read at the moment Add/Save is tapped, together with the text.
// Add / Done. Returning KEEP_OPEN keeps the sheet up (to show the filled-in review).
wireSheet($('capture'), $('capture-text'), $('capture-add'), (text) => {
  if (capture.mode === 'review') {
    finishReview(text, capturePicker.get());
    return;
  }
  if (capture.mode === 'listening') { // Add while talking: stop now and review what was heard
    capture.session?.stop();
    return KEEP_OPEN;
  }
  const found = parseFor(text);
  capturePicker.autofill(found);
  const details = capturePicker.get();
  // From the mic, or when words were moved into who/where/when: show the filled-in box first.
  if (capture.mode === 'dictation' || found.title !== cleanTitle(text).title) {
    saveAndReview(found.title, details);
    return KEEP_OPEN;
  }
  addTask(found.title, details);
}, () => leaveCapture('dismiss'));

// While typing or dictating, the buttons light up from the words.
$('capture-text').addEventListener('input', () => {
  if (capture.mode === 'type' || capture.mode === 'dictation') capturePicker.autofill(parseFor($('capture-text').value));
});
wireSheet($('edit'), $('edit-text'), $('edit-save'), (text) => saveEdit(state.editingId, text, editPicker.get()));

function renderPhoneFields() {
  const box = $('team-phones');
  box.replaceChildren();
  for (const name of parseTeam($('team-text').value)) {
    if (name.toLowerCase() === APP.me.toLowerCase()) continue; // no need to text yourself
    const id = `phone-${name.replace(/\W/g, '_')}`;
    const label = el('label', null, name);
    label.htmlFor = id;
    const input = el('input', 'field-input');
    Object.assign(input, { id, type: 'tel', inputMode: 'tel', autocomplete: 'off', placeholder: 'Mobile number', value: state.phones[name] ?? '' });
    input.dataset.name = name;
    box.append(label, input);
  }
}
$('team-text').addEventListener('change', renderPhoneFields);

function openTeam() {
  $('team-text').value = state.team.join(', ');
  renderPhoneFields();
  $('team').showModal();
  $('team-text').focus();
}

$('team').addEventListener('click', (e) => { if (e.target === $('team')) $('team').close('cancel'); });
$('team-form').addEventListener('submit', async (e) => {
  if (e.submitter !== $('team-save')) return;
  const team = parseTeam($('team-text').value);
  const phones = { ...state.phones };
  for (const input of $('team-phones').querySelectorAll('input')) {
    const number = normalizePhone(input.value);
    if (number) phones[input.dataset.name] = number;
    else delete phones[input.dataset.name];
  }
  try {
    await db.putSetting('team', team);
    await db.putSetting('phones', phones);
    state.phones = phones;
  } catch (err) {
    console.error(err);
    showToast('Couldn’t save the team. Try again.');
    return;
  }
  state.team = team;
  capturePicker.refresh();
  editPicker.refresh();
});

// "Today" / "Yesterday" go stale overnight; refresh when the app comes back or the day changes.
function refreshIfNewDay() {
  const key = localDateKey(new Date());
  if (key !== state.todayKey) {
    state.todayKey = key;
    render();
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { refreshIfNewDay(); updateBadge(); updateBadgeButton(); }
});
setInterval(refreshIfNewDay, 60_000);

// ---------- Offline + durability ----------

const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller; // false on the very first visit
  try {
    const reg = await navigator.serviceWorker.register('sw.js');
    const offerUpdate = (worker) =>
      showToast('Update ready', 'Reload', () => worker.postMessage('skipWaiting'), 15_000);
    if (reg.waiting && hadController) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(worker);
      });
    });
    // Home-screen apps are rarely fully relaunched, so also check for updates on return.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) reg.update().catch(() => {});
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) location.reload(); // the new version took over: load it
    });
  } catch (err) {
    console.warn('Service worker registration failed:', err);
  }
}

// Ask iOS not to evict our data under storage pressure. WebKit grants this by
// heuristics that favor home-screen apps, so only ask there.
async function requestPersistence() {
  if (!isStandalone() || !navigator.storage?.persist) return;
  try {
    if (!(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch (err) {
    console.warn('storage.persist failed:', err);
  }
}

// ---------- Start ----------

async function start() {
  document.title = APP.name;
  $('app-name').textContent = APP.name;
  try {
    for (const stored of await db.getAllTasks()) {
      const t = withDefaults(stored); // older tasks: no details -> empty; one assignee -> a one-name list
      const problem = validateTask(t);
      if (problem) console.warn(`Skipping stored task ${t?.id}: ${problem}`);
      else state.tasks.set(t.id, Object.freeze(t));
    }
    // The team saved on this device, or the default list in config.js if it was never edited.
    state.team = parseTeam((await db.getSetting('team', null) ?? APP.team).join(','));
    state.phones = (await db.getSetting('phones', null)) ?? {};
  } catch (err) {
    console.error(err);
    showToast('Couldn’t open storage on this device.', null, null, 10_000);
  }
  render();
  updateBadgeButton();
  registerServiceWorker();
  requestPersistence();
}

start();
