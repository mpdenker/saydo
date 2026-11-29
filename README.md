# Saydo

A task manager you install on your iPhone home screen from Safari. You add tasks by voice, assign them to someone on your team, tag the hospital and pick a due date, check them off, and finished tasks move to a Completed list grouped by day. Every task shows when it was added, and completed tasks also show when they were finished.

It's a plain HTML/CSS/JavaScript web app with no framework, no build step, no runtime dependencies, and no backend. Your tasks live in IndexedDB on your phone and never leave it.

**Live app:** https://mpdenker.github.io/saydo/

## Status

| Step | What | State |
|---|---|---|
| 1 | Task model, IndexedDB, Tasks + Completed lists, typed add, check-off, tests | ✅ done |
| 2 | Manifest, icons, service worker (offline), GitHub Pages | ✅ done · installed on iPhone |
| + | Assign to, hospital, due date | ✅ done |
| + | Completed grouped into month dropdowns | ✅ done |
| + | Search completed tasks (task, person, hospital, date) | ✅ done |
| + | Text a reminder to whoever a task is assigned to (opens Messages; numbers saved on the phone) | ✅ done |
| + | Press and hold a task: Text reminder, Mark Done, Edit, Delete | ✅ done |
| + | Number on the home-screen icon: tasks due today + overdue | ✅ done (tap "Show due count on icon" once in the installed app) |
| 3 | Voice add (Web Speech + keyboard-dictation fallback), auto-fill of who / hospital / due | ✅ built · phone test pending |
| 4 | Swipe to delete with Undo (open tasks only) ✅ · export/import, settings | in progress |

Tap the **mic** and say the whole thing, for example "Amir, bring the loaner scope to Mercy General by Friday". When you pause, the task is saved and shown filled in (title, who, hospital, due date) so you can confirm or fix it, then **Done**. If live voice doesn't work on your phone (no internet, mic blocked, Siri & Dictation off, or the iOS 27 bug), the mic opens a text box, tells you why, and you tap 🎙 on the keyboard; the same auto-fill happens when you tap Add. The big **+** in the middle is for typing. Under the text you can tap who it's assigned to, type or tap a hospital, and tap a due date (Today, Tomorrow, 1 week, 2 weeks, 1 month, or Custom). The team buttons come from `src/config.js` (`APP.team`); **Edit team** changes them on the phone. The design is in [SPEC.md](SPEC.md) and progress is tracked in [CHECKLIST.md](CHECKLIST.md).

## Install on your iPhone

1. Open **https://mpdenker.github.io/saydo/** in **Safari**.
2. Tap the **Share** button (the square with an up arrow). On iOS 26 and later, it's in the **⋯** menu at the bottom right.
3. Scroll down and tap **Add to Home Screen**.
4. Leave **Open as Web App** on (iOS 26+), then tap **Add**.
5. Open **Saydo** from the home screen. It runs full-screen with no Safari bars.

Things to know:
- **The home-screen app and Safari keep separate data.** Tasks you add in a Safari tab won't show up in the installed app. Use the installed app.
- **Deleting the home-screen icon deletes your tasks.** Export/import (step 4) is the backup.
- After the first open, it works with no internet.

## Run it locally

```bash
npm run serve
```

Then open http://localhost:8080. Any static server works; `localhost` counts as secure, so the service worker runs there too.

## Tests

```bash
npm test
```

This uses Node's built-in test runner (Node 18 or newer) with no packages to install. The suite runs three times: in your time zone, `Asia/Tokyo` and `America/Los_Angeles`. It covers:
- `tests/model.test.js`: createdAt never changes; completedAt is set and cleared correctly; ordering; validation.
- `tests/parse.test.js`: reading who, hospital and due date out of sentences, and the cleaned-up title.
- `tests/voice.test.js`: which voice path is chosen, and a speech session's timing (2 s pause stops it, 4 s "deaf" check, 60 s cap, errors, Undo), using a fake recognizer and mock timers.
- `tests/details.test.js`: assignee, hospital and due date: cleaning, validation, old tasks without them, team parsing, due labels, overdue, quick picks.
- `tests/dates.test.js`: Today/Yesterday grouping across midnight, time zones, DST days and year boundaries.
- `tests/pwa.test.js`: every app file is in the service worker's cache list, versions match, and the app name is consistent.

## Deploy

GitHub Pages serves the `main` branch root, so deploying is just a push:

```bash
git push
```

Pages rebuilds in about a minute. **When you change any app file**, bump the version in both `src/config.js` (`APP.version`) and `sw.js` (`VERSION`); `npm test` fails if they differ. That's how installed copies find out there's an update: the app shows "Update ready · Reload" the next time it's opened online.

## Rename or restyle

- **Team:** edit `team` in `src/config.js` (or use **Edit team** in the app, which only changes that phone).
- **Name:** change it in `src/config.js`, `manifest.webmanifest` (`name`, `short_name`) and `index.html` (`<title>`, `apple-mobile-web-app-title`). `npm test` lists any file you missed.
- **Icon:** edit the colors or shapes at the top of `tools/make_icons.py`, then run `python3 tools/make_icons.py`. It uses only the standard library.
- After either change, bump the version (see Deploy).

## Files

```
index.html, styles.css     the page
src/config.js              name + version
src/model.js               task rules (pure, tested)
src/dates.js               date labels, grouping, due dates (pure, tested)
src/details.js             Assign to / Hospital / Due buttons
src/voice.js               voice path choice + Web Speech session (pure, tested)
src/parse.js               who / hospital / due date from the words (pure, tested)
src/search.js              search over completed tasks (pure, tested)
src/remind.js              reminder text + Messages link (pure, tested)
src/db.js                  IndexedDB wrapper
src/ui.js                  rendering + events, service worker registration
sw.js                      offline cache
manifest.webmanifest       home-screen name, icon, colors
icons/                     generated PNGs
tools/make_icons.py        icon generator
tests/                     node --test suites
```

## Privacy

The app makes no network requests except to load its own files from GitHub Pages. It has no analytics, no accounts and no server. Task data, hospital names and team phone numbers are stored only on the device. The only personal data in this repository is the team's first names in `src/config.js`, put there on purpose so they're buttons by default.
