// The "Assign to / Hospital / Due" part of the New Task and Edit sheets.
// One picker per sheet; it builds its own buttons and keeps { assignees, hospital, due }.
// Assign to allows several people: each name button turns on and off by itself.
// Tap a button to choose it; tap it again to clear it. Every field is optional.
// Due offers Tomorrow / 1 week / 2 weeks / 1 month, each showing its date, or Custom (any date).

import { cleanName } from './model.js';
import { dueChoices, dueLabel } from './dates.js';

const same = (a, b) => a != null && b != null && a.toLowerCase() === b.toLowerCase();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function chip(label, pressed, onClick, className = '') {
  const b = el('button', `chip ${className}`.trim(), label);
  b.type = 'button'; // inside a <form>: never submit
  b.setAttribute('aria-pressed', String(pressed));
  b.addEventListener('click', onClick);
  return b;
}

function section(title) {
  const sec = el('section', 'field');
  const h = el('h3', null, title);
  const chips = el('div', 'chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', title);
  sec.append(h);
  return { sec, chips };
}

/**
 * @param {HTMLElement} root  empty container inside the sheet
 * @param {{ team: () => string[], hospitals: () => string[], editTeam: () => void }} source
 */
export function createDetailsPicker(root, source) {
  let value = { assignees: [], hospital: null, due: null };
  // Fields the user chose by hand. autofill() (from what was said) never overrides these.
  let manual = { assignees: false, hospital: false, due: false };

  // Assign to
  const who = section('Assign to');
  who.sec.append(who.chips);

  // Hospital: a text field plus buttons for hospitals used before
  const where = section('Hospital');
  const hospitalInput = el('input', 'field-input');
  Object.assign(hospitalInput, { type: 'text', placeholder: 'Hospital name', autocomplete: 'off', enterKeyHint: 'done' });
  hospitalInput.setAttribute('autocapitalize', 'words');
  hospitalInput.setAttribute('aria-label', 'Hospital');
  hospitalInput.addEventListener('input', () => {
    manual.hospital = true;
    value.hospital = cleanName(hospitalInput.value);
    renderHospitals();
  });
  hospitalInput.addEventListener('keydown', (e) => {
    // Return closes the keyboard. (In a form, it would otherwise "click" the first button: Cancel.)
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); hospitalInput.blur(); }
  });
  where.sec.append(hospitalInput, where.chips);

  // Due: quick picks plus any other date
  const due = section('Due');
  const dateInput = el('input');
  dateInput.type = 'date';
  dateInput.setAttribute('aria-label', 'Pick a due date');
  dateInput.addEventListener('change', () => {
    manual.due = true;
    value.due = dateInput.value || null;
    renderDue();
  });
  // On desktop browsers the invisible date field needs an explicit open; iOS opens it on tap anyway.
  dateInput.addEventListener('click', () => { try { dateInput.showPicker?.(); } catch {} });
  due.sec.append(due.chips);

  root.replaceChildren(who.sec, where.sec, due.sec);

  function renderTeam() {
    const team = source.team();
    const names = [...team];
    for (const a of value.assignees) if (!names.some((n) => same(n, a))) names.push(a); // someone since removed from the team
    const isOn = (name) => value.assignees.some((a) => same(a, name));
    const buttons = names.map((name) =>
      chip(name, isOn(name), () => {
        manual.assignees = true;
        value.assignees = isOn(name)
          ? value.assignees.filter((a) => !same(a, name))
          : names.filter((n) => n === name || isOn(n)); // keep team order
        renderTeam();
      }));
    buttons.push(team.length
      ? chip('Edit team', false, source.editTeam, 'ghost')
      : chip('＋ Add your team', false, source.editTeam, 'ghost'));
    who.chips.replaceChildren(...buttons);
  }

  function renderHospitals() {
    const names = source.hospitals();
    where.chips.replaceChildren(...names.map((name) =>
      chip(name, same(name, value.hospital), () => {
        manual.hospital = true;
        value.hospital = same(name, value.hospital) ? null : name;
        hospitalInput.value = value.hospital ?? '';
        renderHospitals();
      })));
    where.chips.hidden = !names.length;
  }

  function renderDue() {
    const choices = dueChoices();
    const buttons = choices.map(({ key, label, date }) => {
      const b = chip(label, key === value.due, () => {
        manual.due = true;
        value.due = key === value.due ? null : key;
        renderDue();
      }, 'two-line');
      b.append(el('small', null, date)); // the actual day, e.g. "1 week" over "Sat, Dec 5"
      return b;
    });
    const custom = value.due && !choices.some((c) => c.key === value.due);
    const other = el('label', 'chip date-chip two-line', 'Custom');
    if (custom) other.append(el('small', null, dueLabel(value.due)));
    other.setAttribute('aria-pressed', String(!!custom));
    dateInput.value = value.due ?? '';
    other.append(dateInput);
    buttons.push(other);
    due.chips.replaceChildren(...buttons);
  }

  function render() {
    renderTeam();
    renderHospitals();
    renderDue();
  }

  const fill = (details) => {
    value = { assignees: [...(details.assignees ?? [])], hospital: details.hospital ?? null, due: details.due ?? null };
    hospitalInput.value = value.hospital ?? '';
    render();
  };

  return {
    /** Fill with a task's details. They count as chosen, so autofill() leaves them alone. */
    set(details = {}) {
      manual = { assignees: true, hospital: true, due: true };
      fill(details);
    },
    /** Empty, for a new task: everything can be auto-filled. */
    reset() {
      manual = { assignees: false, hospital: false, due: false };
      fill({});
    },
    /** Fill in what was found in the task's words, except fields the user picked by hand. */
    autofill(found) {
      const next = { ...value };
      if (!manual.assignees) next.assignees = [...(found.assignees ?? [])];
      for (const field of ['hospital', 'due']) if (!manual[field]) next[field] = found[field] ?? null;
      if (next.assignees.join('\n') === value.assignees.join('\n') && next.hospital === value.hospital && next.due === value.due) return;
      const typing = document.activeElement === hospitalInput;
      value = next;
      if (!typing) hospitalInput.value = value.hospital ?? '';
      render();
    },
    get: () => ({ ...value, assignees: [...value.assignees] }),
    refresh: render, // after the team list changes
  };
}
