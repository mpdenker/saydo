// The one place to rename or rebrand the app.
// (manifest.webmanifest and the icons are generated/kept in sync with this in step 2.)
export const APP = Object.freeze({
  name: 'Saydo',
  version: '0.4.0',
  dbName: 'saydo',
  // Who tasks can be assigned to. Shown as buttons; can be changed in the app (Edit team).
  team: Object.freeze(['Adam', 'Lindsay', 'Amir', 'Keegan', 'Terry', 'Jenny']),
});
