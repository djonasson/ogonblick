// Smoke test: `npx electron scripts/smoke.js [screenshot-dir]`
// Runs the real app against a throwaway profile, exercises save / classify /
// board rendering, writes screenshots, and exits. Briefly shows the overlay.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ogonblick-smoke-'));
const shots = process.argv[2] || profile;
const speechWav = process.argv[3]; // optional: 16 kHz wav played into a fake microphone to test dictation
if (speechWav) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture', speechWav + '%noloop');
}
app.setPath('userData', profile);
process.env.OGONBLICK_NO_AUTOSTART = '1';
process.env.OGONBLICK_TRIGGER = path.join(profile, 'hotkey');   // not the pipe of the app the user is running
// reuse one downloaded speech model across test runs instead of fetching it into every throwaway profile
process.env.OGONBLICK_MODEL_CACHE = path.join(os.tmpdir(), 'ogonblick-models'); // never register the test run as a login item
// Report problems on the console instead of blocking on a dialog.
require('electron').dialog.showErrorBox = (title, text) => console.log('ERROR BOX:', title, text);
process.on('uncaughtException', (e) => { console.log('UNCAUGHT:', e.stack); app.exit(1); });
require('../src/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const out = {};
  try {
    await sleep(1500);
    const win = BrowserWindow.getAllWindows()[0];
    const js = (code) => win.webContents.executeJavaScript(code, true);
    const shot = async (name) => fs.writeFileSync(path.join(shots, name), (await win.webContents.capturePage()).toPNG());

    out.keyPolling = await new Promise((res) => {
      const cancel = require('../src/hold').watchRelease('Ctrl+Shift+Space', () => res('release detected'));
      if (!cancel) res('not available on this platform');
    });

    app.emit('second-instance');
    await sleep(600);
    if (speechWav) {
      if (process.env.SMOKE_MODEL) {   // dictate with a specific local model: fast | accurate
        const cur = await js('window.ogonblick.getSettings()');
        const saved = await js(`window.ogonblick.saveSettings({ hotkey: ${JSON.stringify(cur.hotkey)}, claudeModel: 'haiku', autoStart: false, stt: { ...${JSON.stringify(cur.stt)}, localModel: ${JSON.stringify(process.env.SMOKE_MODEL)} } }).then((r) => { settings = r; return r.stt.localModel; })`);
        out.localModel = saved;
        await js('window.ogonblick.hide()');   // reopen so the chosen model is warmed up like in real use
        app.emit('second-instance');
        await sleep(25000);
      }
      const partials = [];
      await js('startRecording().then(() => 0)');
      for (let i = 0; i < 9; i++) { await sleep(1000); partials.push(await js(`document.getElementById('task-input').value`)); }
      out.livePartials = [...new Set(partials)].filter(Boolean);
      await js('stopRecording().then(() => 0)');
      out.dictation = await js('({ said: dictated, input: document.getElementById("task-input").value, refined, status: statusEl.textContent })');
      await shot('dictated.png');
      await js('document.getElementById("capture-form").requestSubmit(); 0');
      await sleep(300);
      out.dictatedTask = (await js('window.ogonblick.listTasks()')).map((t) => ({ title: t.title, priority: t.priority, due: t.due, said: t.raw_text }));
      await sleep(600);
      app.emit('second-instance');
      await sleep(400);
      // closing the overlay mid-recording must stop the recording and free the microphone
      await js('startRecording().then(() => 0)');
      await sleep(700);
      const during = await js(`({ recording: !!rec, live: rec?.stream?.getTracks().some((t) => t.readyState === 'live') })`);
      const stream = 'window.__s = rec.stream; 0';
      await js(stream);
      await js('window.ogonblick.hide()');
      await sleep(400);
      out.cancelOnHide = { during, after: await js(`({ recording: !!rec, live: window.__s.getTracks().some((t) => t.readyState === 'live'), marked: document.body.classList.contains('recording') })`) };
      app.emit('second-instance');
      await sleep(400);
    }
    out.visible = win.isVisible();
    out.mode = await js('document.body.dataset.mode');
    await js(`document.getElementById('task-input').value = 'Send the signed contract to legal before noon tomorrow, they are blocked'; 0`);
    await js(`document.getElementById('task-input').value = 'So I was thinking that we really need to remember to send the signed contract over to the legal team before noon tomorrow because they are completely blocked on it and cannot proceed with the supplier onboarding until it arrives, and also copy in the account manager'; 0`);
    await sleep(200);
    out.longInput = await js(`(() => { const i = document.getElementById('task-input'); return { height: i.clientHeight, fullyVisible: i.scrollHeight <= i.clientHeight + 2 }; })()`);
    await shot('capture.png');
    await js(`document.getElementById('task-input').value = 'Send the signed contract to legal before noon tomorrow, they are blocked'; 0`);
    await js(`document.getElementById('capture-form').requestSubmit(); 0`);
    await js(`window.ogonblick.addTask({ title: 'Maybe look into a nicer desk lamp someday' }).then(() => 0)`);
    // a deadline entered in the form must be stored exactly as given
    await js(`document.getElementById('task-input').value = 'Submit the expense report'; dueDate.value = '2026-12-24'; dueTime.value = '09:30'; document.getElementById('capture-form').requestSubmit(); 0`);
    await sleep(300);
    await js(`window.ogonblick.addTask({ title: 'uh I should like renew the the domain name it expires in two weeks I think', rewriteTitle: true }).then(() => 0)`);

    let tasks = [];
    for (let i = 0; i < 40; i++) {   // wait for Claude to classify everything
      await sleep(1000);
      tasks = await js('window.ogonblick.listTasks()');
      if (tasks.length === (speechWav ? 5 : 4) && tasks.every((t) => t.priority > 0)) break;
    }
    out.tasks = tasks.map((t) => ({ title: t.title, priority: t.priority, due: t.due, reason: t.priority_reason }));
    out.afterSave = { visible: win.isVisible(), mode: await js('document.body.dataset.mode') }; // expected: still open, on the board

    app.emit('second-instance');
    await sleep(300);
    await js(`document.getElementById('btn-mode').click(); 0`);
    await sleep(600);
    await shot('board.png');
    out.rows = await js(`document.querySelectorAll('.task').length`);
    out.exportOk = (await js(`window.ogonblick.exportTasks('clipboard')`)).ok;
    await js(`window.ogonblick.listTasks().then((l) => window.ogonblick.updateTask(l[0].id, { status: 'done' })).then(() => 0)`);
    await js(`window.ogonblick.listTasks().then((l) => window.ogonblick.deleteTask(l[1].id)).then(() => 0)`);
    const moved = path.join(profile, 'moved-db');
    const base = await js('window.ogonblick.getSettings()');
    // the folder only changes through the picker: one sent with the other settings is ignored
    const ignored = await js(`window.ogonblick.saveSettings({ ...${JSON.stringify({ hotkey: base.hotkey, claudeModel: base.claudeModel, autoStart: false, stt: base.stt })}, dbDir: ${JSON.stringify(moved)} })`);
    fs.mkdirSync(moved);
    const electron = require('electron');
    electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [moved] });
    electron.dialog.showMessageBox = async () => ({ response: 0 });
    const saved = await js('window.ogonblick.chooseDbDir({})');
    out.dbMove = { ignoredFromPage: ignored.dbDir === base.dbDir, dbPath: saved.dbPath, error: saved.dbError, fileExists: fs.existsSync(path.join(moved, 'tasks.db')), journal: fs.existsSync(path.join(moved, 'tasks.db-wal')) ? 'wal' : 'single file' };
    // priority chosen in the form is stored as manual and never re-classified
    await js(`setMode('capture'); document.getElementById('task-input').value = 'Water the office plants, it is super urgent and blocks everyone'; document.querySelector('#prio-pick [data-p="4"]').click(); document.getElementById('capture-form').requestSubmit(); 0`);
    await sleep(6000);
    out.manualPriority = (await js('window.ogonblick.listTasks()')).filter((t) => t.title.includes('office plants')).map((t) => ({ priority: t.priority, manual: t.priority_manual, reason: t.priority_reason }))[0];
    out.formResetToAuto = await js('formPriority()');
    await js(`window.ogonblick.listTasks().then((l) => window.ogonblick.deleteTask(l.find((t) => t.title.includes('office plants')).id)).then(() => 0)`);
    // primary colour: pick one in Settings, save, and check it is applied and stored
    await js('openSettings().then(() => 0)');
    await js(`document.querySelector('#accents [data-accent=violet]').click(); document.getElementById('settings-form').requestSubmit(); 0`);
    await sleep(500);
    await js('openSettings().then(() => 0)');
    await js(`const c = document.getElementById('accent-custom'); c.value = '#123456'; c.dispatchEvent(new Event('input')); document.getElementById('settings-form').requestSubmit(); 0`);
    await sleep(500);
    out.customAccent = { saved: (await js('window.ogonblick.getSettings()')).accent, applied: await js(`getComputedStyle(document.documentElement).getPropertyValue('--accent')`), textOnIt: await js(`getComputedStyle(document.documentElement).getPropertyValue('--on-accent')`) };
    await js('openSettings().then(() => 0)');
    await js(`document.querySelector('#accents [data-accent=violet]').click(); document.getElementById('settings-form').requestSubmit(); 0`);
    await sleep(500);
    out.accent = { saved: (await js('window.ogonblick.getSettings()')).accent, applied: await js(`getComputedStyle(document.documentElement).getPropertyValue('--accent')`) };
    // hold delay: saved through the form and handed to the overlay
    await js('openSettings().then(() => 0)');
    await js(`form.holdMs.value = 450; document.getElementById('settings-form').requestSubmit(); 0`);
    await sleep(500);
    out.holdMs = { saved: (await js('window.ogonblick.getSettings()')).holdMs, rejected: (await js(`window.ogonblick.saveSettings({ ...settings, stt: { ...settings.stt }, holdMs: 99999 })`)).holdMs };
    // language: switch to Italian in Settings, check the interface follows, then back to English
    const texts = () => js(`(async () => { setMode('board'); await renderBoard(); const board = document.getElementById('board-title').textContent + ' / ' + document.getElementById('count').textContent; setMode('capture'); return {
      saved: (await window.ogonblick.getSettings()).language, htmlLang: document.documentElement.lang,
      placeholder: document.getElementById('task-input').placeholder, hint: document.getElementById('hint').textContent,
      deadline: document.querySelector('[data-i18n="due.label"]').textContent, settingsHeading: document.querySelector('[data-i18n="set.heading"]').textContent,
      board, untranslated: [...document.querySelectorAll('[data-i18n]')].filter((n) => n.textContent === n.dataset.i18n).length }; })()`);
    const setLang = async (l) => { await js('openSettings().then(() => 0)'); await js(`form.language.value = '${l}'; document.getElementById('settings-form').requestSubmit(); 0`); await sleep(500); };
    await setLang('it');
    out.italian = await texts();
    await shot('italian.png');
    await setLang('en');
    out.english = await texts();
    // overlay look: saved, applied to the backdrop, and kept
    const cur = await js('window.ogonblick.getSettings()');
    await js(`window.ogonblick.saveSettings({ hotkey: ${JSON.stringify(cur.hotkey)}, claudeModel: 'haiku', autoStart: false, stt: ${JSON.stringify(cur.stt)}, overlay: { color: '#1a0033', opacity: 0.5 } }).then((r) => { settings = r; applyOverlay(r.overlay); })`);
    out.overlay = { saved: (await js('window.ogonblick.getSettings()')).overlay, backdrop: await js(`getComputedStyle(document.getElementById('backdrop')).backgroundColor`) };
    await js('openSettings().then(() => 0)');
    await sleep(300);
    for (const tab of ['general', 'look', 'voice', 'ai']) { await js(`showTab('${tab}'); 0`); await sleep(150); await shot(`settings-${tab}.png`); }
    await js(`showTab('general'); 0`);
    await shot('overlay.png');
    await js('closeSettings(); 0');
    // folder picker + confirmation, with the native dialogs answered by the test
    const { dialog } = require('electron');
    const picked = path.join(profile, 'picked-db');
    fs.mkdirSync(picked);
    let asked = null;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    dialog.showMessageBox = async (_w, o) => { asked = o.message; return { response: 1 }; };   // Cancel
    const declined = await js('window.ogonblick.chooseDbDir({})');
    dialog.showMessageBox = async (_w, o) => { asked = o.message; return { response: 0 }; };   // Move
    const accepted = await js('window.ogonblick.chooseDbDir({})');
    out.dbPicker = { asked, declinedChanged: declined.changed, acceptedChanged: accepted.changed,
      movedTo: accepted.dbDir === picked, fileExists: fs.existsSync(path.join(picked, 'tasks.db')) };
    const after = await js('window.ogonblick.listTasks()');
    out.afterEdit = { total: after.length, done: after.filter((t) => t.status === 'done').length };

    // History: a task done today stays on the board; one done yesterday has moved to History.
    const view = () => js(`renderBoard().then(() => ({ title: document.getElementById('board-title').textContent, count: document.getElementById('count').textContent, badge: document.getElementById('history-count').textContent, view: document.body.dataset.view, rows: document.querySelectorAll('.task').length, doneRows: document.querySelectorAll('.task.done').length }))`);
    await js(`setMode('board'); 0`);
    const doneTask = after.find((t) => t.status === 'done');
    const today = await view();
    require('../src/db').setDoneAt(doneTask.id, new Date(Date.now() - 26 * 3600e3).toISOString());
    const nextDay = await view();
    await js(`document.getElementById('btn-history').click(); 0`);
    await sleep(300);
    const historyPage = await view();
    await shot('history.png');
    await js(`setMode('capture'); document.getElementById('btn-history').click(); 0`);
    await sleep(300);
    out.historyFromCapture = { mode: await js('document.body.dataset.mode'), title: await js(`document.getElementById('board-title').textContent`) };
    await js(`settings.historyAfter = 'never'; boardView = 'active'; 0`);
    const never = await view();
    out.history = { today, nextDay, historyPage, never };
    out.overlaySize = { window: win.getBounds(), page: await js('[innerWidth, innerHeight, devicePixelRatio]'), screen: require('electron').screen.getPrimaryDisplay().bounds };

    // Linux: a shortcut bound in the desktop settings arrives through the pipe and repeats while held.
    if (process.platform === 'linux') {
      const sent = [], send = win.webContents.send.bind(win.webContents);
      win.webContents.send = (channel, ...args) => { if (channel.startsWith('hold:')) sent.push(channel); send(channel, ...args); };
      const press = () => fs.writeFileSync(process.env.OGONBLICK_TRIGGER, '1');
      await js('window.ogonblick.hide()');
      await sleep(300);
      press();                                              // short press: opens the overlay, records nothing
      await sleep(1600);
      const tap = { visible: win.isVisible(), events: sent.splice(0) };
      press();                                              // held: the press, the delay before auto-repeat, the repeats
      await sleep(500);
      for (let i = 0; i < 20; i++) { press(); await sleep(30); }
      const whileHeld = [...sent];
      await sleep(600);
      out.desktopShortcut = { tap, whileHeld, afterRelease: sent };
    }
  } catch (e) { out.error = e.stack; }
  console.log(JSON.stringify(out, null, 2));
  app.isQuitting = true;
  app.quit();
});
