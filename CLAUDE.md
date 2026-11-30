# Öjnablick

- **README screenshots follow the UI.** Whenever a change alters how the app looks (anything in `ui/`,
  or behaviour visible in the capture form, task list, History or Settings), regenerate the
  screenshots with `npm run screenshots` and commit `docs/screenshots/*.png` with that change.
  Stop the running Öjnablick first: the script needs the global shortcut.
- `npm run smoke` is the end-to-end check; run it after functional changes. It uses a throwaway
  profile and never touches the real database.
- The task database is the user's real data (location set in Settings). Don't modify it from scripts
  unless asked.
