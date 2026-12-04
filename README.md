# Ögonblick

Hold a shortcut, say it, it's a task.

| Hold the shortcut and speak | Release: a clear task, with deadline and priority |
| --- | --- |
| ![Dictating a task](docs/screenshots/1-dictating.png) | ![The condensed task ready to save](docs/screenshots/2-task-ready.png) |
| **The task list, sorted by priority** | **History of completed tasks** |
| ![Task list](docs/screenshots/3-task-list.png) | ![History](docs/screenshots/4-history.png) |

The screenshots use sample tasks on a drawn desktop; regenerate them with `npm run screenshots`.

## Install

Download the latest build for your platform. The links always point at the most recent
[release](https://github.com/djonasson/ogonblick/releases/latest).

| Platform | Download | Status |
| --- | --- | --- |
| Windows 10/11 (64-bit) | [Ogonblick-Setup.exe](https://github.com/djonasson/ogonblick/releases/latest/download/Ogonblick-Setup.exe) | Supported |
| Linux (64-bit, AppImage) | [Ogonblick.AppImage](https://github.com/djonasson/ogonblick/releases/latest/download/Ogonblick.AppImage) | Experimental, untested |

Ögonblick keeps itself up to date: it looks for a newer release when it starts and every few
hours, downloads it in the background and installs it the next time it quits. When an update is
waiting, the tray menu has **Restart to update**.

### Windows

1. Run `Ogonblick-Setup.exe`. It installs for the current user (no administrator rights) and starts Ögonblick.
2. The installer is not code-signed, so Windows SmartScreen may warn: choose **More info**, then **Run anyway**.
3. Ögonblick sits in the system tray and starts with Windows. Hold `Ctrl+Shift+Space` to dictate a task.

To remove it, use **Settings > Apps > Installed apps > Ögonblick > Uninstall**.

### Linux

1. Make the file executable and start it: `chmod +x Ogonblick.AppImage && ./Ogonblick.AppImage`.
2. AppImages need FUSE (`libfuse2` on Debian/Ubuntu, `libfuse2t64` from Ubuntu 24.04 on).
   Keep the file somewhere you can write to (not a system folder): an update replaces it in place.
   Like other Electron AppImages it starts without Chromium's sandbox (an AppImage cannot carry the
   privileged helper the sandbox needs, and Ubuntu 24.04 blocks the alternative unless an AppArmor
   profile allows it). The page inside still has no access to Node or your files: it reaches the
   app only through a short list of calls, and loads nothing from the internet. The Windows
   version runs with the sandbox.
3. On Wayland (the default on GNOME) an app cannot register a global shortcut, so bind it in the
   desktop's keyboard settings instead: add a custom shortcut for `Ctrl+Shift+Space` with this
   command, with the path of your AppImage:

       sh -c 'f=$XDG_RUNTIME_DIR/ogonblick-hotkey; [ -p "$f" ] && echo 1 1<> "$f" || exec /path/to/Ogonblick.AppImage'

   Holding the shortcut dictates as on Windows: the desktop repeats the command while the keys are
   held, which is how Ögonblick knows when you let go.

### Needed on the PC

- **Claude Code CLI**, installed and logged in (`claude` on `PATH`). Ögonblick uses it to condense what you
  said into a task, set the priority and find the deadline. Without it tasks are saved exactly as typed
  or dictated, unprioritised.
- **A microphone**, for dictation.
- **Internet on first dictation**: the speech model (80 MB, or 800 MB for the accurate one) is downloaded
  once, then speech-to-text runs offline on the PC.

## Run from source

    npm install
    npm start        # lives in the system tray
    npm run dist:win # build dist/Ogonblick-Setup.exe (dist:linux builds the AppImage)
    npm test         # unit tests, then the real app end to end (also runs before every push)
    npm run smoke    # manual check against the real Claude CLI, on a throwaway database
                     # add a screenshot dir and a 16 kHz wav to also test local dictation

`npm test` needs no Claude account, network or microphone: the end-to-end part (`test/e2e/`) drives
the real app with stand-ins for the Claude CLI, the speech service, the release feed and the
microphone, in a throwaway profile. On Linux it runs without a window where it can (`E2E_SHOW=1` shows it). `npm install` sets up the Git hook
that runs it before each push.

To release: set the new `version` in `package.json`, commit, and push a tag `v<version>`. The
workflow builds the installers and publishes them; installed copies pick the release up by
themselves. A build run from source or from an unpacked folder never updates itself.

## Use

| Action | How |
| --- | --- |
| Open the capture overlay | Tap `Ctrl+Shift+Space` |
| Dictate | Keep holding it (200 ms by default, adjustable in Settings > Voice), speak, release |
| Save | `Enter`; you land on the task list with the new task highlighted |
| Switch capture / board | `Ctrl+Tab` or the top-right icon |
| Settings | `Ctrl+,` or the gear icon |
| Close | `Esc` or click the backdrop |

On release the transcript is condensed into a task title by Claude Code, which
also assigns a priority (Urgent / High / Normal / Low) and a due date if you
mentioned one. Typed tasks are classified in the background after saving. A
priority you set by hand on the board is never overridden.

Completed tasks stay on the board under **Done** until midnight, then move to the **History** page
(the clock button in the top-right corner, or `Ctrl+H`). The delay is configurable in Settings: immediately, after a number
of hours or days, or never. It is worked out from each task's completion time whenever the list is
shown, so it is correct even if Ögonblick was not running at midnight. Unticking a task in History puts
it back on the board.

A task can have a deadline: a date, optionally with a time. Set it in the capture form, or leave
the fields empty and say or type it ("before noon tomorrow", "by Friday") and it is filled in
for you. A deadline you enter yourself always wins. The capture form also has a
priority choice (Auto, P1 to P4): leave it on Auto to let Ögonblick decide, or pick one and it is final. Overdue deadlines turn red on the board.

## Requirements

- **Claude Code CLI** on `PATH`, logged in — used for condensing and prioritising.
- **Speech-to-text runs locally by default** with Whisper; nothing is sent anywhere. Settings > Voice
  offers two local models:
  - **Fast**: a small model on the processor. Works on any PC, 80 MB download, but mishears more.
  - **Accurate**: a large model on the graphics card (WebGPU). 800 MB download and roughly 1.5-2 GB of
    video memory; on a mid-range dedicated GPU it is as quick as Fast and far more accurate. Without a
    usable graphics card Ögonblick falls back to Fast.

  You can also switch the provider to Groq or OpenAI with your own key.

## How it is put together

| File | Role |
| --- | --- |
| `src/main.js` | Window, tray, global shortcut, IPC |
| `src/preload.js` | The short list of calls the overlay page may make |
| `src/settings.js` | Settings defaults, the settings file, and the rules for what Settings may change |
| `src/hold.js` | When the held shortcut is released: Windows reads the keys, the desktop shortcut on Linux uses its repeats, otherwise the overlay watches for keyup |
| `src/trigger.js` | Linux: the pipe a shortcut set in the desktop's keyboard settings writes to |
| `src/ai.js` | Pre-warmed headless Claude Code process, tools disabled; finds the CLI |
| `src/local-stt.js`, `src/whisper-worker.js` | Local Whisper in a separate process, unloaded 10 minutes after the overlay closes; models pinned to a commit |
| `src/gpu.js` | Whether the graphics card works for the accurate model, and whether a restart would fix it |
| `src/stt.js` | Optional cloud transcription |
| `src/db.js` | SQLite via Node's built-in `node:sqlite`, with a versioned layout |
| `src/export.js` | Markdown, CSV and JSON export |
| `src/autostart.js` | Start at login |
| `src/updater.js` | Updates from the latest GitHub release |
| `src/i18n.js` | Tray and dialog texts (the overlay's are in `ui/i18n.js`) |
| `src/former-name.js` | Carries data over from when the app was called Öjnablick |
| `src/test-hooks.js` | Stand-ins the tests use; ignored by a packaged app |
| `ui/` | The overlay: capture, board, settings |

Ögonblick is available in **English and Italian**. The language set in Settings applies to the interface,
the tray menu and dialogs, and is the language speech is transcribed in. On first run it follows the
system language.

Dictation ignores silence and steady background noise automatically. If your microphone is unusually
quiet or loud, **Settings > Voice** has a sensitivity slider and a **Calibrate** button that sets it
from a few seconds of you speaking.

Ögonblick starts when you log in; switch that off in Settings. The primary colour (a small
palette, or any colour you pick) and the overlay's colour and opacity are adjustable there too, with a live preview.

Tasks are stored in `tasks.db`. By default that file sits in the app's user-data folder; set
**Database folder** in Settings (click it to pick a folder and confirm the move) to keep it somewhere else, for example a synced folder. Existing
tasks are copied to a new folder that has no database yet. The database is a single file, but do
not run Ögonblick against the same synced file on two computers at once.

`settings.json` stays in the user-data folder. A cloud speech API key, if you add one, is
encrypted with the OS keychain where available.

The name above the input is set in [Morena](https://befonts.com/morena-typeface.html) by Nirvan Type
(free for personal and commercial use), embedded as outlines.
