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
| 3 | Voice add (Web Speech + keyboard-dictation fallback) | ✅ built · phone test pending |
| 4 | Export/import, delete with undo, settings, polish | not started |

Tap the **mic** and say the task. It saves when you pause (or tap **Done talking**), then you tap who it's for, the hospital and the due date, and **Done**. If voice input doesn't work on your phone (no internet, mic blocked, Siri & Dictation off, or the iOS 27 bug), the mic opens a text box instead and you tap 🎙 on the keyboard; the app notices this by itself. The small **+** is for typing. Under the text you can tap who it's assigned to, type or tap a hospital, and tap a due date (Tomorrow, 1 week, 2 weeks, 1 month, or Custom). The first time, tap **Add your team** and enter the names separated by commas; they're saved only on your phone. The design is in [SPEC.md](SPEC.md) and progress is tracked in [CHECKLIST.md](CHECKLIST.md).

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
src/db.js                  IndexedDB wrapper
src/ui.js                  rendering + events, service worker registration
sw.js                      offline cache
manifest.webmanifest       home-screen name, icon, colors
icons/                     generated PNGs
tools/make_icons.py        icon generator
tests/                     node --test suites
```

## Privacy

The app makes no network requests except to load its own files from GitHub Pages. It has no analytics, no accounts and no server. Task data, your team's names and hospital names are stored only on the device; none of them are in this repository.
