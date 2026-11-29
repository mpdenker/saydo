// App entry: state, rendering and events. All task rules live in model.js; all
// date logic in dates.js; storage in db.js. This file only wires them to the DOM.

import { APP } from './config.js';
import {
  cleanTitle, createTask, renameTask, setDetails, completeTask, uncompleteTask,
  activeTasks, validateTask, withDefaults, parseTeam, recentHospitals,
} from './model.js';
import { formatStamp, groupCompleted, localDateKey, dueLabel, isOverdue } from './dates.js';
import { createDetailsPicker } from './details.js';
import { speechCtor, choosePath, startSpeech, createHealth } from './voice.js';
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
  if (task.assignee) parts.push(el('span', 'who', task.assignee));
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

  li.append(check, body);
  return li;
}

function emptyState(title, line) {
  const div = el('div', 'empty');
  div.append(el('strong', null, title), el('span', null, line));
  return div;
}

function render() {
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

  const frag = document.createDocumentFragment();
  if (state.view === 'active') {
    if (!active.length) {
      frag.append(emptyState('Nothing to do', 'Tap the mic and say a task.'));
    } else {
      const ul = el('ul', 'rows');
      for (const t of active) ul.append(rowFor(t, now));
      frag.append(ul);
    }
  } else {
    const groups = groupCompleted(all, now);
    if (!groups.length) frag.append(emptyState('No completed tasks', 'Finished tasks show up here.'));
    for (const g of groups) {
      const section = el('section');
      const h = el('h2', 'day', g.label);
      h.id = `day-${g.key}`;
      const ul = el('ul', 'rows');
      ul.setAttribute('aria-labelledby', h.id);
      for (const t of g.tasks) ul.append(rowFor(t, now));
      section.append(h, ul);
      frag.append(section);
    }
  }
  $('list').replaceChildren(frag);
}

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
  try {
    await db.deleteTask(id);
    state.tasks.delete(id);
    render();
  } catch (err) {
    console.error(err);
    showToast('Couldn’t undo. Try again.');
  }
}

function showAddedToast(task, truncated) {
  const added = task.assignee ? `Added for ${task.assignee}` : 'Added';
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

const KEYBOARD_HINT = 'Tap 🎙 on the keyboard and speak, then tap Add.';
const FAIL_HINTS = {
  'not-allowed': 'The microphone is blocked for this app. Tap the box, then 🎙 on the keyboard.',
  'service-not-allowed': 'Voice input is off (Siri & Dictation). Tap the box, then 🎙 on the keyboard, or type.',
  network: 'Voice input needs internet. Tap the box, then 🎙 on the keyboard.',
};
const failHint = (reason) => FAIL_HINTS[reason] ?? 'Voice input isn’t responding. Tap the box, then 🎙 on the keyboard.';

function setCaptureMode(mode, hint = null) {
  capture.mode = mode;
  $('capture').dataset.mode = mode;
  $('capture-title').textContent = { listening: 'Listening…', review: 'Added' }[mode] ?? 'New Task';
  $('capture-cancel').textContent = mode === 'review' ? 'Undo' : 'Cancel';
  $('capture-add').textContent = mode === 'review' ? 'Done' : 'Add';
  $('capture-text').readOnly = mode === 'listening';
  $('capture-text').placeholder = mode === 'listening' ? 'Say the task…' : 'What needs doing?';
  $('listen-row').hidden = mode !== 'listening';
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
  capturePicker.set({});
  setCaptureMode(mode, hint);
  dlg.returnValue = '';
  dlg.showModal();
  dlg.scrollTop = 0;
  if (mode !== 'listening') text.focus(); // inside the tap handler, so iOS raises the keyboard
}

// The mic button. Everything up to rec.start() runs inside this tap, which iOS requires.
function onMic() {
  const Ctor = speechCtor();
  const path = choosePath({
    hasSpeech: !!Ctor,
    online: navigator.onLine,
    unhealthy: voiceHealth.unhealthy,
    badLaunches: voiceHealth.badLaunches(),
  });
  if (path === 'dictation') {
    openCapture('dictation', KEYBOARD_HINT);
    return;
  }
  openCapture('listening', 'Say the task. It saves when you pause.');
  capture.session = startSpeech({
    Ctor,
    lang: navigator.language || 'en-US',
    onText: (text) => {
      $('capture-text').value = text;
      $('capture-add').disabled = !cleanTitle(text).title;
    },
    onEnd: onListenEnd,
  });
}

async function onListenEnd(result) {
  capture.session = null;
  if (result.outcome === 'cancelled' || !$('capture').open) return;
  if (result.outcome === 'fail') {
    console.warn('Web Speech failed:', result.reason);
    voiceHealth.markUnhealthy(); // keyboard dictation for the rest of this launch
    setCaptureMode('dictation', failHint(result.reason));
    return;
  }
  if (result.outcome === 'empty') {
    $('capture').close('dismiss');
    showToast('Didn’t catch that. Tap the mic to try again.');
    return;
  }
  voiceHealth.markHealthy();
  // Save right away (with any buttons tapped while talking), then let the user assign it.
  const saved = await saveNewTask(result.text, capturePicker.get());
  if (!saved || !$('capture').open) return;
  capture.reviewId = saved.task.id;
  capture.truncated = saved.truncated;
  $('capture-text').value = saved.task.title;
  setCaptureMode('review', 'Saved. Tap who it’s for, the hospital and due date, then Done.');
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
  $('edit-save').disabled = false;
  editPicker.set(task);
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

// ---------- Events ----------

for (const tab of document.querySelectorAll('[role="tab"]')) {
  tab.addEventListener('click', () => setView(tab.dataset.view));
}

$('list').addEventListener('click', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  if (e.target.closest('.check')) toggleTask(row.dataset.id, row);
  else if (e.target.closest('.body')) openEdit(row.dataset.id);
});

$('add-btn').addEventListener('click', () => openCapture('type'));

// Sheets: Return closes the keyboard (so Assign / Hospital / Due come into view);
// tapping the dimmed backdrop closes without saving (except in review, where the task is already saved).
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
    if (e.submitter === submitBtn && !submitBtn.disabled) onSubmit(textarea.value);
  });
}
// ---------- Assign / Hospital / Due, and the team list ----------

const pickerSource = {
  team: () => state.team,
  hospitals: () => recentHospitals([...state.tasks.values()]),
  editTeam: openTeam,
};
const capturePicker = createDetailsPicker($('capture-details'), pickerSource);
const editPicker = createDetailsPicker($('edit-details'), pickerSource);

// Details are read at the moment Add/Save is tapped, together with the text.
wireSheet($('capture'), $('capture-text'), $('capture-add'), (text) => {
  const details = capturePicker.get();
  if (capture.mode === 'review') return finishReview(text, details);
  if (capture.mode === 'listening') { // Add tapped while talking: keep what's there
    capture.session?.abort();
    voiceHealth.markHealthy();
  }
  addTask(text, details);
}, () => leaveCapture('dismiss'));
wireSheet($('edit'), $('edit-text'), $('edit-save'), (text) => saveEdit(state.editingId, text, editPicker.get()));

function openTeam() {
  $('team-text').value = state.team.join(', ');
  $('team').showModal();
  $('team-text').focus();
}

$('team').addEventListener('click', (e) => { if (e.target === $('team')) $('team').close('cancel'); });
$('team-form').addEventListener('submit', async (e) => {
  if (e.submitter !== $('team-save')) return;
  const team = parseTeam($('team-text').value);
  try {
    await db.putSetting('team', team);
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
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshIfNewDay(); });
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
      const t = withDefaults(stored); // tasks from before assignee/hospital/due get nulls
      const problem = validateTask(t);
      if (problem) console.warn(`Skipping stored task ${t?.id}: ${problem}`);
      else state.tasks.set(t.id, Object.freeze(t));
    }
    state.team = parseTeam((await db.getSetting('team', [])).join(','));
  } catch (err) {
    console.error(err);
    showToast('Couldn’t open storage on this device.', null, null, 10_000);
  }
  render();
  registerServiceWorker();
  requestPersistence();
}

start();
