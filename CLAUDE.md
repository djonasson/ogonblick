# Ögonblick

- **README screenshots follow the UI.** Whenever a change alters how the app looks (anything in `ui/`,
  or behaviour visible in the capture form, task list, History or Settings), regenerate the
  screenshots with `npm run screenshots` and commit `docs/screenshots/*.png` with that change.
  Stop the running Ögonblick first: the script needs the global shortcut.
- **Tests cover every feature and run before each push** (`.githooks/pre-push` runs `npm test`:
  unit tests in `test/unit/`, then `test/e2e/` drives the real app with a stand-in Claude CLI,
  speech service and microphone). A change in behaviour comes with its test: a new or changed
  check in `test/e2e/app.js`, or a unit test for logic that needs no window. Never skip the hook.
- `npm run smoke` is the manual check against the real Claude CLI (and real local speech when given
  a wav); it prints what happened instead of passing or failing. Both use a throwaway profile and
  never touch the real database.
- **Releases reach users by themselves.** Installed copies update from the latest GitHub release
  (`src/updater.js`). A release is a tag `v<version>` matching `version` in `package.json` (CI
  refuses a mismatch); bump the version in the commit that is tagged.
- The task database is the user's real data (location set in Settings). Don't modify it from scripts
  unless asked.
