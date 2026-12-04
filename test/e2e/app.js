// The end-to-end checks themselves; started by run.js inside Electron.
// The real app (src/main.js) runs unchanged. Around it: a stand-in Claude CLI, a local stand-in
// for the cloud speech service and for the release feed, Chromium's fake microphone, and native
// dialogs, the tray menu, the global shortcut and the clipboard captured instead of shown or used.
const { app, BrowserWindow, Menu, clipboard, dialog, globalShortcut } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { isDeepStrictEqual } = require('util');

const profile = process.env.E2E_PROFILE, phase = process.env.E2E_PHASE;
const dataDir = path.join(profile, 'data');
const claudeLog = path.join(profile, 'claude.log');
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
// Phase 'former' runs on the usual data folder, where run.js left what the app's former name would.
if (phase !== 'former') app.setPath('userData', dataDir);
process.env.OGONBLICK_NO_AUTOSTART = '1';
process.env.OGONBLICK_TRIGGER = path.join(profile, 'hotkey');
process.env.OGONBLICK_MODEL_CACHE = path.join(profile, 'models');
process.env.OGONBLICK_CLAUDE_BIN = path.join(__dirname, '..', 'fake-claude.js');
process.env.FAKE_CLAUDE_LOG = claudeLog;

// ---- what the app would show or grab, captured ----
const seen = { errors: [], clipboard: null, tray: [], hotkeys: [], hotkeyTaken: null, sent: [] };
dialog.showErrorBox = (title, text) => seen.errors.push(`${title}: ${text}`);
clipboard.writeText = (text) => { seen.clipboard = text; };
const buildMenu = Menu.buildFromTemplate.bind(Menu);
Menu.buildFromTemplate = (template) => { seen.tray = template; return buildMenu(template); };
const hotkey = { accelerator: null, press: null };
globalShortcut.register = (accelerator, press) => {
  seen.hotkeys.push(accelerator);
  if (accelerator === seen.hotkeyTaken) return false;
  Object.assign(hotkey, { accelerator, press });
  return true;
};
globalShortcut.unregisterAll = () => {};
// Phase 'former' runs as under Wayland, where an app cannot hold a global shortcut
if (process.env.E2E_PHASE === 'former' && process.platform === 'linux') { seen.hotkeyTaken = 'Ctrl+Shift+Space'; process.env.XDG_SESSION_TYPE = 'wayland'; }
else process.env.XDG_SESSION_TYPE = 'x11';
process.on('uncaughtException', (e) => { console.log('UNCAUGHT', e.stack); app.exit(1); });

// ---- stand-in for a cloud speech service, and for the release feed updates come from ----
const speech = { text: '', status: 200, delay: 0, requests: [] };
// The "new version" is a script that notes it was started, in place of a real AppImage.
const update = { offered: false, requests: [], version: '999.0.0',
  file: Buffer.from('#!/bin/sh\necho "started exit=$APPIMAGE_EXIT_AFTER_INSTALL" >> "$E2E_PROFILE/installed"\n') };
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/updates/')) {
    const name = req.url.slice('/updates/'.length).split('?')[0];
    update.requests.push(name);
    const sha512 = crypto.createHash('sha512').update(update.file).digest('base64');
    const body = !update.offered ? null
      : name === 'latest-linux.yml' ? `version: ${update.version}\nfiles:\n  - url: Ogonblick.AppImage\n    sha512: ${sha512}\n    size: ${update.file.length}\npath: Ogonblick.AppImage\nsha512: ${sha512}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`
      : name === 'Ogonblick.AppImage' ? update.file : null;
    res.writeHead(body ? 200 : 404);
    return res.end(body || '');
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('latin1');
    const field = (name) => (new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(body) || [])[1];
    speech.requests.push({ url: req.url, auth: req.headers.authorization, model: field('model'), language: field('language'), bytes: body.length });
    const { status, text } = speech;
    setTimeout(() => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(status === 200 ? { text } : { error: 'simulated outage' }));
    }, speech.delay);
  });
});

// ---- checks ----
let checks = 0;
const failures = [];
function check(name, ok, detail) {
  checks += 1;
  if (ok) return;
  failures.push(name);
  console.log(`  FAIL ${name}${detail === undefined ? '' : ' ' + JSON.stringify(detail)}`);
}
const eq = (name, actual, expected) => check(name, isDeepStrictEqual(actual, expected), { actual, expected });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    try { const v = await what(); if (v) return v; } catch {}
  }
  return false;
}
const section = (name) => console.log(`- ${name}`);
const dayIso = (offset) => {
  const d = new Date(Date.now() + offset * 86400e3);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Updates are checked on Linux, where the app replaces a single file (here a stand-in for it in
// the profile). The server has to be up before the app starts: it looks for an update at once.
const appImage = path.join(profile, 'Ogonblick.AppImage');
let db;
const hold = require('../../src/hold');
server.listen(0, '127.0.0.1', () => {
if (process.platform === 'linux') {
  if (!fs.existsSync(appImage)) fs.writeFileSync(appImage, 'the installed version');
  fs.writeFileSync(path.join(profile, 'update.yml'), `provider: generic\nurl: http://127.0.0.1:${server.address().port}/updates\nupdaterCacheDirName: ogonblick-e2e-updater\n`);
  Object.assign(process.env, { APPIMAGE: appImage, XDG_CACHE_HOME: path.join(profile, 'cache'), OGONBLICK_UPDATE_CONFIG: path.join(profile, 'update.yml') });
  require('electron-updater').autoUpdater.logger = null;   // it narrates every step on the console
}

require('../../src/main.js');
db = require('../../src/db');

app.whenReady().then(async () => {
  // Phase 'exit' starts the app the way an update does to finish installing: it must have quit by now.
  if (phase === 'exit') { console.log('end-to-end phase exit: the app kept running'); return app.exit(1); }
  try {
    await sleep(1500);
    const win = BrowserWindow.getAllWindows()[0];
    win.webContents.send = ((send) => (channel, ...args) => { seen.sent.push(channel); send(channel, ...args); })(win.webContents.send.bind(win.webContents));
    const js = (code) => win.webContents.executeJavaScript(code, true);
    await js(`window.__t = {
      row: (title) => [...document.querySelectorAll('.task')].find((r) => r.querySelector('.title').value === title),
      key: (init, target = window) => target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })),
      change: (el, value) => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); },
      rows: () => [...document.querySelectorAll('.task .title')].map((t) => t.value),
      groups: () => [...document.querySelectorAll('.group h2')].map((h) => h.textContent.replace(/ · \\d+$/, '')),
    }; 0`);
    const ctx = { win, js, tasks: () => js('window.ogonblick.listTasks()'), settings: () => js('window.ogonblick.getSettings()'),
      task: async (title) => (await js('window.ogonblick.listTasks()')).find((t) => t.title === title),
      open: async (item = 0) => { seen.tray[item].click(); await until(() => win.isVisible()); await sleep(150); },
      hide: async () => { await js('window.ogonblick.hide()'); await until(() => !win.isVisible()); },
      speechUrl: `http://127.0.0.1:${server.address().port}/v1` };
    ctx.saveSettings = (patch) => ctx.js(`window.ogonblick.getSettings().then((s) => window.ogonblick.saveSettings({ ...s, stt: { ...s.stt }, ...${JSON.stringify(patch)} })).then((r) => { settings = r; setLanguage(r.language); return r; })`);
    ctx.submitSettings = async () => { await ctx.js('form.requestSubmit(); 0'); return until(() => ctx.js(`$('settings').hidden`)); };
    ctx.submitCapture = async (text, extra = '') => {
      await ctx.js(`input.value = ${JSON.stringify(text)}; ${extra}; $('capture-form').requestSubmit(); 0`);
      await until(async () => (await ctx.js('mode()')) === 'board');
    };
    if (phase === '1') for (const part of [firstRun, boardRun, settingsRun, storageRun]) await part(ctx);
    else await (phase === '2' ? afterRestart(ctx) : formerNameData(ctx));
  } catch (e) { check('the test run itself', false, e.stack); }
  console.log(`end-to-end phase ${phase}: ${checks - failures.length} of ${checks} checks passed`);
  server.close();
  app.isQuitting = true;
  app.exit(failures.length ? 1 : 0);
});
});

// =====================================================================================
// Phase 1: a fresh profile. Each part builds on the tasks and settings the one before left behind.
const contract = 'Send the contract to legal before noon tomorrow, they are blocked';   // made in firstRun, exported in boardRun
async function firstRun(ctx) {
  const { win, js, tasks, task, settings, open, hide, speechUrl, saveSettings, submitSettings, submitCapture } = ctx;

  section('start');
  check('the window exists and stays hidden until asked for', win && !win.isVisible());
  eq('no error is shown at startup', seen.errors, []);
  const first = await settings();
  eq('default settings', [first.hotkey, first.autoStart, first.accent, first.holdMs, first.micLevel, first.historyAfter, first.dbDir, first.claudeModel, first.stt.preset, first.stt.localModel, first.stt.hasKey],
    ['Ctrl+Shift+Space', true, 'coral', 200, 0, 'midnight', '', 'haiku', 'local', 'fast', false]);
  check('the language follows the system, or English', ['en', 'it'].includes(first.language));
  eq('the default shortcut is registered', hotkey.accelerator, 'Ctrl+Shift+Space');
  eq('the database starts in the app data folder', first.dbPath, path.join(dataDir, 'tasks.db'));
  eq('the page never receives the stored key', 'keyEnc' in first.stt, false);
  // From here on speech goes to the stand-in service, so no speech model is downloaded.
  const withKey = await saveSettings({ language: 'en', autoStart: false, stt: { preset: 'custom', baseUrl: speechUrl, model: 'test-model', localModel: 'fast', apiKey: '  test-key-123 ' } });
  check('a saved API key is acknowledged', withKey.stt.hasKey);
  check('the API key is never written to disk in plain text', !fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8').includes('test-key-123'));
  if (process.platform !== 'win32') eq('the settings file is readable by its owner only', fs.statSync(path.join(dataDir, 'settings.json')).mode & 0o777, 0o600);

  section('tray, opening and closing');
  eq('tray menu', seen.tray.map((i) => i.label || i.type), ['New task', 'Task list', 'separator', 'Quit Ögonblick']);
  await open(0);
  eq('"New task" opens the capture form', [win.isVisible(), await js('mode()'), await js('document.activeElement.id')], [true, 'capture', 'task-input']);
  eq('the name is shown above the input', await js(`(() => { const l = $('logo').getBoundingClientRect(), i = input.getBoundingClientRect(); return [l.height >= 20, l.width > 150, l.bottom <= i.top, $('logo').getAttribute('aria-label')]; })()`), [true, true, true, 'Ögonblick']);
  const size = await js('[innerWidth, innerHeight]'), bounds = win.getBounds();
  eq('the overlay window is exactly as large as the page it shows', [bounds.width, bounds.height], size);
  check('the hint names the shortcut', (await js(`$('hint').textContent`)).includes('Ctrl+Shift+Space'));
  await js(`__t.key({ key: 'Escape' }); 0`);
  check('Esc closes the overlay', await until(() => !win.isVisible()));
  await open(1);
  eq('"Task list" opens the board', await js('mode()'), 'board');
  await js(`$('backdrop').click(); 0`);
  check('clicking the backdrop closes the overlay', await until(() => !win.isVisible()));
  app.emit('second-instance');
  check('starting the app again opens the running one', await until(() => win.isVisible()));
  await sleep(1400);   // on Linux this counts as a short press of the shortcut: let it end

  section('capture');
  await js(`setMode('capture'); 0`);
  await js(`input.value = 'Send the contract to legal before noon tomorrow, they are blocked'; __t.key({ key: 'Enter', shiftKey: true }, input); 0`);
  await sleep(200);
  eq('Shift+Enter does not save', (await tasks()).length, 0);
  await js(`__t.key({ key: 'Enter' }, input); 0`);
  check('Enter saves and lands on the task list', await until(async () => (await js('mode()')) === 'board'));
  check('the overlay stays open after saving', win.isVisible());
  check('the new task is highlighted on the board', await until(() => js(`!!__t.row(${JSON.stringify(contract)})?.classList.contains('fresh')`)));
  const classified = await until(async () => { const t = await task(contract); return t?.priority ? t : null; });
  eq('a typed task is classified in the background', [classified.priority, classified.due, classified.priority_manual, !!classified.priority_reason], [1, dayIso(1) + 'T12:00', 0, true]);
  eq('the form is cleared after saving', await js(`[input.value, dueDate.value, dueTime.value, formPriority()]`), ['', '', '', 0]);
  await js(`setMode('capture'); input.value = '   '; $('capture-form').requestSubmit(); 0`);
  await sleep(200);
  eq('an empty task is not saved', [(await tasks()).length, await js('mode()')], [1, 'capture']);

  await submitCapture('Submit the expense report, urgent, tomorrow', `dueDate.value = '2031-12-24'; dueTime.value = '09:30'; document.querySelector('#prio-pick [data-p="4"]').click()`);
  await sleep(700);
  const expense = await task('Submit the expense report, urgent, tomorrow');
  eq('a deadline and priority set in the form are final', [expense.due, expense.priority, expense.priority_manual, expense.priority_reason], ['2031-12-24T09:30', 4, 1, '']);
  await js(`setMode('capture'); 0`);
  await submitCapture('Water the office plants tomorrow, urgent', `document.querySelector('#prio-pick [data-p="3"]').click()`);
  const plants = await until(async () => { const t = await task('Water the office plants tomorrow, urgent'); return t?.due ? t : null; });
  eq('a chosen priority is kept while the deadline is still found in the text', [plants.priority, plants.priority_manual, plants.due], [3, 1, dayIso(1)]);
  await js(`setMode('capture'); 0`);
  await submitCapture('Date only', `dueDate.value = '2031-01-05'`);
  await js(`setMode('capture'); 0`);
  await submitCapture('Time only', `dueTime.value = '23:58'`);
  eq('a deadline can be a day, or a time today', [(await task('Date only')).due, (await task('Time only')).due], ['2031-01-05', dayIso(0) + 'T23:58']);
  await js(`setMode('capture'); 0`);
  await submitCapture('CLAUDE-ERROR fix the printer');
  await sleep(700);
  const printer = await task('CLAUDE-ERROR fix the printer');
  eq('when Claude fails the task is kept as typed, unsorted', [printer.priority, printer.due], [0, null]);
  await js(`window.ogonblick.addTask({ title: 'uh I should like renew the domain someday', rewriteTitle: true }).then(() => 0)`);
  const domain = await until(() => task('I should renew the domain someday'));
  eq('raw dictation saved early is condensed afterwards, keeping what was said', [domain.priority, domain.raw_text], [4, 'uh I should like renew the domain someday']);
  eq('a task without a title is refused', await js(`window.ogonblick.addTask({ title: '  ' })`), null);
  const startLine = fs.readFileSync(claudeLog, 'utf8').split('\n').map((l) => JSON.parse(l || '{}')).find((e) => e.args);
  eq('Claude runs without tools, with the chosen model', [startLine.args[startLine.args.indexOf('--tools') + 1], startLine.args[startLine.args.indexOf('--model') + 1]], ['', 'haiku']);

  section('keyboard and screen readers');
  await js(`setMode('capture'); 0`);
  eq('icon buttons, the input and the filter have names', await js(`['btn-mode', 'btn-history', 'btn-settings', 'task-input', 'search', 'export'].map((id) => !!$(id).getAttribute('aria-label'))`), [true, true, true, true, true, true]);
  eq('the status line is announced', await js(`[statusEl.getAttribute('role'), statusEl.getAttribute('aria-live')]`), ['status', 'polite']);
  await js(`document.querySelector('#prio-pick [aria-checked=true]').focus(); __t.key({ key: 'ArrowRight' }, document.activeElement); 0`);
  eq('arrow keys move the priority choice, and Tab reaches only the chosen one', await js(`[formPriority(), document.activeElement.dataset.p, [...$('prio-pick').children].map((b) => b.tabIndex).join()]`), [1, '1', '-1,0,-1,-1,-1']);
  await js(`__t.key({ key: 'ArrowLeft' }, document.activeElement); __t.key({ key: 'ArrowLeft' }, document.activeElement); 0`);
  eq('and wrap around', await js('formPriority()'), 4);
  await js(`setFormPriority(0); input.focus(); 0`);
  await js(`openSettings().then(() => 0)`);
  eq('Settings is a dialog that takes the focus', await js(`[$('settings').getAttribute('role'), $('settings').getAttribute('aria-modal'), document.activeElement.id]`), ['dialog', 'true', 'tab-general']);
  await js(`__t.key({ key: 'ArrowRight' }, document.activeElement); 0`);
  eq('arrow keys switch tabs', await js(`[document.activeElement.id, $('panel-look').hidden, $('tab-look').getAttribute('aria-controls')]`), ['tab-look', false, 'panel-look']);
  await js(`showTab('general'); $('settings-cancel').focus(); 0`);
  const trapped = await js(`(() => {
    const items = [...$('settings').querySelectorAll('button, input, select, textarea, [tabindex]')].filter((n) => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length);
    items.at(-1).focus();
    __t.key({ key: 'Tab' }, items.at(-1));
    return document.activeElement === items[0];
  })()`);
  eq('Tab stays inside the dialog', trapped, true);
  await js(`closeSettings(); 0`);
  eq('closing it gives the focus back', await js('document.activeElement.id'), 'task-input');

}

// Phase 1, continued: the task list, export, History and its keys.
async function boardRun(ctx) {
  const { win, js, tasks, task, settings, open, hide, speechUrl, saveSettings, submitSettings, submitCapture } = ctx;
  section('board');
  await js(`setMode('board'); 0`);
  await sleep(300);
  eq('tasks are grouped by priority, unsorted last', await js('__t.groups()'), ['Urgent', 'Normal', 'Low', 'Unsorted']);
  eq('the heading counts open and done tasks', await js(`[$('board-title').textContent, $('count').textContent]`), ['Tasks', '7 open · 0 done']);
  await js(`__t.change($('search'), 'PRINTER'); 0`);
  await sleep(200);
  eq('the filter narrows the list, ignoring case', await js('__t.rows()'), ['CLAUDE-ERROR fix the printer']);
  await js(`__t.change($('search'), 'no such task'); 0`);
  await sleep(200);
  eq('nothing matching says so', await js(`document.querySelector('.empty')?.textContent`), 'Nothing matches.');
  await js(`__t.change($('search'), ''); $('search').blur(); __t.key({ key: '/' }); 0`);
  eq('"/" jumps to the filter', await js('document.activeElement.id'), 'search');
  await sleep(200);

  await js(`__t.change(__t.row('Date only').querySelector('.title'), 'Date only, renamed'); 0`);
  check('a title can be edited in place', await until(() => task('Date only, renamed')));
  await sleep(200);
  await js(`__t.change(__t.row('Date only, renamed').querySelector('.title'), '   '); 0`);
  await sleep(200);
  check('an emptied title is put back', !!(await task('Date only, renamed')));
  await js(`__t.change(__t.row('Date only, renamed').querySelector('.more textarea'), 'My own note'); 0`);
  await js(`__t.change(__t.row('Date only, renamed').querySelector('input.due:not(.time)'), '2032-02-03'); 0`);
  const edited = await until(async () => { const t = await task('Date only, renamed'); return t.due === '2032-02-03' && t.notes ? t : null; });
  eq('notes and deadline can be edited in place', [edited.notes, edited.due], ['My own note', '2032-02-03']);
  await sleep(200);
  await js(`__t.row('Date only, renamed').querySelectorAll('.tools button')[1].click(); 0`);
  const p2 = await until(async () => { const t = await task('Date only, renamed'); return t.priority === 2 ? t : null; });
  eq('a priority set on the board is marked as chosen by hand', [p2.priority, p2.priority_manual], [2, 1]);
  await sleep(200);
  check('the details say the priority was set by hand', await js(`__t.row('Date only, renamed').querySelector('.meta').textContent.includes(tr('meta.manual'))`));
  await js(`__t.row('Date only, renamed').querySelectorAll('.tools button')[5].click(); 0`);
  eq('"Notes" opens the details of a task', await js(`__t.row('Date only, renamed').classList.contains('open')`), true);
  await js(`__t.row('Date only, renamed').querySelector('[data-action=plan]').click(); 0`);
  const planned = await until(async () => { const t = await task('Date only, renamed'); return t.notes.includes('Third step') ? t : null; });
  eq('"Plan" adds steps below the existing notes', planned.notes, 'My own note\n- First step\n- Second step\n- Third step');
  await sleep(200);
  const failing = await js(`window.ogonblick.addTask({ title: 'CLAUDE-ERROR plan this', priority: 3 }).then((t) => t.id)`);
  await sleep(300);
  await js(`__t.row('CLAUDE-ERROR plan this').querySelector('[data-action=plan]').click(); 0`);
  check('a failed "Plan" says why under the heading', await until(() => js(`$('board-msg').className === 'err' && $('board-msg').textContent === 'Claude Code: Simulated failure'`)), await js(`$('board-msg').textContent`));
  check('and the button can be used again', await until(() => js(`!__t.row('CLAUDE-ERROR plan this').querySelector('[data-action=plan]').disabled`), 5000));
  await js(`window.ogonblick.deleteTask(${failing})`);
  await js(`window.ogonblick.addTask({ title: 'CLAUDE-SLOW sort this' }).then(() => 0)`);
  check('a task being classified is listed as such', await until(async () => (await js('__t.groups()')).includes('Classifying…')), await js('__t.groups()'));
  check('and leaves that group, sorted, when it is done', await until(async () => { const g = await js('__t.groups()'); return !g.includes('Classifying…') && (await task('CLAUDE-SLOW sort this')).priority === 3; }, 5000));
  await js(`window.ogonblick.deleteTask(${(await task('CLAUDE-SLOW sort this')).id})`);

  await js(`window.ogonblick.addTask({ title: 'Was due long ago', due: '2020-01-01', priority: 3 }).then(() => 0)`);
  await sleep(300);
  eq('an overdue deadline is marked', await js(`[!!__t.row('Was due long ago').querySelector('.due.overdue'), !!__t.row('Date only, renamed').querySelector('.due.overdue')]`), [true, false]);
  await js(`__t.row('Was due long ago').querySelector('input[type=checkbox]').click(); 0`);
  const done = await until(async () => { const t = await task('Was due long ago'); return t.status === 'done' ? t : null; });
  check('ticking a task completes it', !!done.done_at);
  await sleep(200);
  eq('a completed task moves to Done and is counted', [await js(`__t.groups().at(-1)`), await js(`$('count').textContent`), await js(`!!__t.row('Was due long ago').querySelector('.due.overdue')`)], ['Done', '7 open · 1 done', false]);
  await js(`__t.row('Was due long ago').querySelector('input[type=checkbox]').click(); 0`);
  check('unticking reopens it', await until(async () => (await task('Was due long ago')).status === 'open'));
  await sleep(200);
  await js(`__t.row('Time only').querySelectorAll('.tools button')[6].click(); 0`);
  await sleep(200);
  eq('deleting asks for a second click', [await js(`__t.row('Time only').querySelectorAll('.tools button')[6].classList.contains('danger')`), !!(await task('Time only'))], [true, true]);
  await js(`__t.row('Time only').querySelectorAll('.tools button')[6].click(); 0`);
  check('the second click deletes the task', await until(async () => !(await task('Time only'))));

  section('export');
  await js(`window.ogonblick.addTask({ title: '=HYPERLINK("http://x")', priority: 3, due: '2033-03-03' }).then(() => 0)`);
  await js(`__t.change($('export'), 'clipboard'); 0`);
  check('copy as Markdown checklist', await until(() => seen.clipboard?.startsWith('# Tasks\n\n## Urgent\n- [ ] ' + contract)), seen.clipboard);
  eq('the export menu resets after use', await js(`$('export').value`), '');
  eq('and it says it is done', await js(`[$('board-msg').textContent, $('board-msg').className]`), [await js(`tr('export.copied')`), '']);
  check('an unknown format is refused', await js(`window.ogonblick.exportTasks('exe').then(() => false, (e) => /EXPORT_FORMAT/.test(e.message))`));
  const exported = (name) => path.join(profile, name);
  dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: exported(o.defaultPath) });
  eq('export to a file reports where it went', await js(`window.ogonblick.exportTasks('csv')`), { ok: true, file: exported('tasks.csv') });
  const csv = fs.readFileSync(exported('tasks.csv'), 'utf8');
  check('CSV export has a header and one line per task', csv.startsWith('\uFEFFid,title,priority,due,status,notes,created_at,done_at\r\n') && csv.split('\r\n').length === 1 + (await tasks()).length);
  check('CSV export defuses formulas', csv.includes(`"'=HYPERLINK(""http://x"")"`));
  await js(`window.ogonblick.exportTasks('json')`);
  eq('JSON export holds every task', JSON.parse(fs.readFileSync(exported('tasks.json'), 'utf8')).map((t) => t.id).sort(), (await tasks()).map((t) => t.id).sort());
  await js(`window.ogonblick.exportTasks('md')`);
  check('Markdown export to a file', fs.readFileSync(exported('tasks.md'), 'utf8').includes('(due 2033-03-03)'));
  dialog.showSaveDialog = async () => ({ canceled: true });
  fs.rmSync(exported('tasks.csv'));
  eq('cancelling the save dialog exports nothing', [await js(`window.ogonblick.exportTasks('csv')`), fs.existsSync(exported('tasks.csv'))], [{ ok: false }, false]);

  section('history');
  await js(`__t.row('Was due long ago').querySelector('input[type=checkbox]').click(); 0`);
  await until(async () => (await task('Was due long ago')).status === 'done');
  const old = await task('Was due long ago');
  db.setDoneAt(old.id, new Date(Date.now() - 26 * 3600e3).toISOString());
  await js('renderBoard().then(() => 0)');
  eq('a task completed before today leaves the board', [await js(`!!__t.row('Was due long ago')`), await js(`$('history-count').textContent`), await js(`$('count').textContent`)], [false, '1', '7 open · 0 done']);
  await js(`__t.key({ key: 'h', ctrlKey: true }); 0`);
  await sleep(300);
  eq('Ctrl+H opens History', [await js('document.body.dataset.view'), await js(`$('board-title').textContent`), await js(`$('count').textContent`), await js('__t.rows()')], ['history', 'History', '1 completed', ['Was due long ago']]);
  await js(`$('btn-history').click(); 0`);
  await sleep(300);
  eq('the History button returns to the task list', await js('document.body.dataset.view'), 'active');
  await js(`setMode('capture'); $('btn-history').click(); 0`);
  await sleep(300);
  eq('History opens from the capture form too', [await js('mode()'), await js('document.body.dataset.view')], ['board', 'history']);
  await saveSettings({ historyAfter: 'never' });
  await js(`setMode('board'); 0`);
  await sleep(300);
  eq('"never" keeps completed tasks on the board', [await js(`!!__t.row('Was due long ago')`), await js(`$('history-count').textContent`)], [true, '']);
  await saveSettings({ historyAfter: '0' });
  await js(`__t.row('Date only, renamed').querySelector('input[type=checkbox]').click(); 0`);
  check('"immediately" sends a completed task straight to History', await until(async () => !(await js(`!!__t.row('Date only, renamed')`)) && (await js(`$('history-count').textContent`)) === '2', 8000), await js(`[!!__t.row('Date only, renamed'), $('history-count').textContent, settings.historyAfter]`));
  await js(`toggleHistory(); 0`);
  await sleep(300);
  await js(`__t.row('Date only, renamed').querySelector('input[type=checkbox]').click(); 0`);
  check('unticking in History puts the task back', await until(async () => (await task('Date only, renamed')).status === 'open'));
  eq('a setting that makes no sense is ignored', (await saveSettings({ historyAfter: 'bogus' })).historyAfter, '0');
  await saveSettings({ historyAfter: 'midnight' });

  section('keys and buttons');
  await js(`setMode('board'); __t.key({ key: 'Tab', ctrlKey: true }); 0`);
  eq('Ctrl+Tab switches to the capture form', await js('mode()'), 'capture');
  await js(`__t.key({ key: 'Tab', ctrlKey: true }); 0`);
  eq('and back to the task list', await js('mode()'), 'board');
  await js(`$('btn-mode').click(); 0`);
  eq('so does the corner button', await js('mode()'), 'capture');
  await js(`__t.key({ key: ',', ctrlKey: true }); 0`);
  check('Ctrl+, opens Settings', await until(() => js(`!$('settings').hidden`)));
  await js(`__t.key({ key: 'Escape' }); 0`);
  await sleep(200);
  eq('Esc closes Settings first, not the overlay', [await js(`$('settings').hidden`), win.isVisible()], [true, true]);

}

// Phase 1, continued: Settings, speech, dictation and the shortcut.
async function settingsRun(ctx) {
  const { win, js, tasks, task, settings, open, hide, speechUrl, saveSettings, submitSettings, submitCapture } = ctx;
  section('settings');
  await js(`$('btn-settings').click(); 0`);
  await until(() => js(`!$('settings').hidden`));
  for (const tab of ['look', 'voice', 'ai', 'general']) {
    await js(`document.querySelector('#tabs [data-tab=${tab}]').click(); 0`);
    eq(`the "${tab}" tab shows only its own fields`, await js(`[...form.querySelectorAll('section[data-tab]')].filter((s) => !s.hidden).map((s) => s.dataset.tab)`), [tab]);
  }
  await js(`form.language.value = 'it'; 0`);
  check('saving closes Settings', await submitSettings());
  eq('the interface switches to Italian', await js(`[document.documentElement.lang, input.placeholder, $('hint').textContent.slice(0, 12)]`), ['it', 'Cosa c’è da fare?', 'Tieni premut']);
  eq('so does the tray menu', seen.tray.map((i) => i.label || i.type), ['Nuova attività', 'Elenco attività', 'separator', 'Esci da Ögonblick']);
  eq('the language is stored', (await settings()).language, 'it');
  await saveSettings({ language: 'en' });

  await js('openSettings().then(() => 0)');
  await js(`document.querySelector('#accents [data-accent=teal]').click(); 0`);
  eq('a colour is previewed while choosing', (await js(`getComputedStyle(document.documentElement).getPropertyValue('--accent')`)).trim(), '#4fd1c5');
  await js(`$('settings-cancel').click(); 0`);
  eq('Cancel drops the preview', [(await js(`getComputedStyle(document.documentElement).getPropertyValue('--accent')`)).trim(), (await settings()).accent], ['#ff7d6e', 'coral']);
  await js('openSettings().then(() => 0)');
  await js(`document.querySelector('#accents [data-accent=teal]').click(); 0`);
  await submitSettings();
  eq('a palette colour is saved and applied', [(await settings()).accent, (await js(`getComputedStyle(document.documentElement).getPropertyValue('--accent')`)).trim()], ['teal', '#4fd1c5']);
  await js('openSettings().then(() => 0)');
  await js(`$('accent-custom').value = '#123456'; $('accent-custom').dispatchEvent(new Event('input')); 0`);
  await submitSettings();
  eq('a custom colour is saved, with readable text on it', [(await settings()).accent, (await js(`getComputedStyle(document.documentElement).getPropertyValue('--on-accent')`)).trim()], ['#123456', '#ffffff']);
  eq('a colour that is not one is ignored', (await saveSettings({ accent: 'red; background: url(x)' })).accent, '#123456');

  await js('openSettings().then(() => 0)');
  await js(`form.overlayColor.value = '#1a0033'; form.overlayOpacity.value = 50; form.overlayOpacity.dispatchEvent(new Event('input')); 0`);
  eq('the backdrop is previewed while adjusting', await js(`[getComputedStyle($('backdrop')).backgroundColor, $('opacity-out').textContent]`), ['rgba(26, 0, 51, 0.5)', '50%']);
  await submitSettings();
  eq('backdrop colour and opacity are saved and applied', [(await settings()).overlay, await js(`getComputedStyle($('backdrop')).backgroundColor`)], [{ color: '#1a0033', opacity: 0.5 }, 'rgba(26, 0, 51, 0.5)']);
  eq('an impossible backdrop is ignored', (await saveSettings({ overlay: { color: 'blue', opacity: 7 } })).overlay, { color: '#1a0033', opacity: 0.5 });

  await js('openSettings().then(() => 0)');
  await js(`form.holdMs.value = 450; form.micSensitivity.value = 80; form.micSensitivity.dispatchEvent(new Event('input')); 0`);
  eq('the sensitivity slider leaves automatic mode', await js(`[pickedMicLevel > 0, $('mic-msg').textContent === tr('mic.manual')]`), [true, true]);
  await submitSettings();
  const voice = await settings();
  check('hold time and microphone sensitivity are saved', voice.holdMs === 450 && voice.micLevel > 0 && voice.micLevel < 0.05, voice);
  eq('out-of-range values are ignored', await saveSettings({ holdMs: 99999, micLevel: 5 }).then((r) => [r.holdMs, r.micLevel]), [450, voice.micLevel]);
  await js('openSettings().then(() => 0)');
  await js(`$('mic-auto').click(); 0`);
  await submitSettings();
  eq('"Automatic" resets the sensitivity', (await settings()).micLevel, 0);

  await js('openSettings().then(() => 0)');
  await js(`form.hotkey.value = 'Ctrl+Alt+J'; form.claudeModel.value = 'sonnet'; form.autoStart.checked = true; 0`);
  await submitSettings();
  const keys = await settings();
  eq('shortcut, Claude model and start-at-login are saved', [keys.hotkey, keys.claudeModel, keys.autoStart], ['Ctrl+Alt+J', 'sonnet', true]);
  eq('the new shortcut is registered and shown', [hotkey.accelerator, (await js(`$('hint').textContent`)).includes('Ctrl+Alt+J')], ['Ctrl+Alt+J', true]);
  seen.hotkeyTaken = 'Ctrl+Alt+F12';
  await js('openSettings().then(() => 0)');
  await js(`form.hotkey.value = 'Ctrl+Alt+F12'; form.requestSubmit(); 0`);
  check('a shortcut another app holds is refused with a message', await until(() => js(`$('settings-msg').textContent === tr('set.hotkeyTaken', { hotkey: 'Ctrl+Alt+J' })`)), await js(`$('settings-msg').textContent`));
  eq('Settings stays open, and the previous shortcut keeps working', [await js(`$('settings').hidden`), (await settings()).hotkey, hotkey.accelerator, await js('form.hotkey.value')], [false, 'Ctrl+Alt+J', 'Ctrl+Alt+J', 'Ctrl+Alt+J']);
  await js(`$('settings-cancel').click(); 0`);
  fs.rmSync(claudeLog);
  await js(`window.ogonblick.addTask({ title: 'Model check' }).then(() => 0)`);
  check('the chosen Claude model is used', await until(() => fs.readFileSync(claudeLog, 'utf8').includes('"--model","sonnet"')));

  await js('openSettings().then(() => 0)');
  eq('a saved key is shown as saved, never as text', await js(`[form.apiKey.value, [tr('set.keySaved'), tr('set.keySession')].includes(form.apiKey.placeholder)]`), ['', true]);
  await js(`form.preset.value = 'groq'; form.preset.dispatchEvent(new Event('change')); 0`);
  eq('choosing a service fills in its address and model', await js(`[form.baseUrl.value, form.model.value, $('local-model-row').hidden]`), ['https://api.groq.com/openai/v1', 'whisper-large-v3-turbo', true]);
  await js(`form.preset.value = 'local'; form.preset.dispatchEvent(new Event('change')); 0`);
  eq('local speech asks for a model instead of a server and key', await js(`[$('local-model-row').hidden, form.apiKey.closest('label').hidden, form.baseUrl.closest('label').hidden]`), [false, true, true]);
  await js(`$('settings-cancel').click(); 0`);

  section('speech service');
  speech.text = '  hello from the service ';
  eq('audio is transcribed by the configured service', await js(`window.ogonblick.transcribe({ kind: 'webm', audio: new Uint8Array([1, 2, 3]).buffer })`), 'hello from the service');
  eq('with the key, model and language', [speech.requests.at(-1).url, speech.requests.at(-1).auth, speech.requests.at(-1).model, speech.requests.at(-1).language], ['/v1/audio/transcriptions', 'Bearer test-key-123', 'test-model', 'en']);
  speech.status = 500;
  eq('an outage is reported', await js(`window.ogonblick.transcribe({ kind: 'webm', audio: new Uint8Array([1]).buffer }).then(() => 'ok', (e) => /STT_HTTP:500/.test(e.message))`), true);
  speech.status = 200;
  const moved = await saveSettings({ stt: { preset: 'custom', baseUrl: speechUrl + '/elsewhere', model: 'test-model', localModel: 'fast', apiKey: '' } });
  eq('a key is dropped when the service address changes', moved.stt.hasKey, false);
  const before = speech.requests.length;
  eq('and nothing is sent without a key', [await js(`window.ogonblick.transcribe({ kind: 'webm', audio: new Uint8Array([1]).buffer }).then(() => 'ok', (e) => /NO_KEY/.test(e.message))`), speech.requests.length], [true, before]);
  await saveSettings({ stt: { preset: 'custom', baseUrl: speechUrl, model: 'test-model', localModel: 'fast', apiKey: 'test-key-123' } });
  eq('saving again without retyping keeps the key', (await saveSettings({})).stt.hasKey, true);

  section('local speech without a graphics card');
  // The speech process sees only Vulkan's software device, as when the driver cannot start. It must
  // not load the accurate model onto it but say so, and suggest a restart when one is waiting.
  const system = path.join(profile, 'system');
  fs.mkdirSync(path.join(system, 'var', 'run'), { recursive: true });
  fs.writeFileSync(path.join(system, 'var', 'run', 'reboot-required'), '');
  Object.assign(process.env, { OGONBLICK_VULKAN_DEVICES: JSON.stringify([{ name: 'llvmpipe', type: 4 }]), OGONBLICK_SYSTEM_ROOT: system, OGONBLICK_MODELS_OFFLINE: '1' });
  await saveSettings({ stt: { preset: 'local', localModel: 'accurate' } });
  await open(0);
  const note = `[$('speech-note').hidden, $('speech-note').textContent]`;
  check('a waiting restart is suggested above the help text, and the fast model used meanwhile', await until(async () => isDeepStrictEqual(await js(note), [false, await js(`tr('stt.reboot')`)])), await js(note));
  eq('it is a quiet note, not an error in the status line', await js(`[statusEl.className, !!$('speech-note').querySelector('svg')]`), ['', true]);
  await hide();
  fs.rmSync(path.join(system, 'var', 'run', 'reboot-required'));
  await saveSettings({ stt: { preset: 'local', localModel: 'fast' } });   // a new speech process asks again
  await saveSettings({ stt: { preset: 'local', localModel: 'accurate' } });
  await open(0);
  check('without a known cause it only says there is no working graphics card', await until(async () => isDeepStrictEqual(await js(note), [false, await js(`tr('stt.noGpu')`)])), await js(note));
  await hide();
  // A working graphics card, but the accurate model does not start on it (here: it cannot be downloaded)
  process.env.OGONBLICK_VULKAN_DEVICES = JSON.stringify([{ name: 'Test GPU', type: 2 }]);
  await saveSettings({ stt: { preset: 'local', localModel: 'fast' } });
  await saveSettings({ stt: { preset: 'local', localModel: 'accurate' } });
  await open(0);
  check('a graphics card the accurate model fails on is reported, and the fast model used', await until(async () => isDeepStrictEqual(await js(note), [false, await js(`tr('stt.fallback')`)])), await js(note));
  await hide();
  for (const name of ['OGONBLICK_VULKAN_DEVICES', 'OGONBLICK_SYSTEM_ROOT', 'OGONBLICK_MODELS_OFFLINE']) delete process.env[name];
  await saveSettings({ stt: { preset: 'custom', baseUrl: speechUrl, model: 'test-model', localModel: 'fast', apiKey: 'test-key-123' } });
  check('the note goes away when the local model is no longer used', await until(() => js(`$('speech-note').hidden`)));

  section('dictation');
  eq('the page runs sandboxed and may use the microphone, but not the camera',
    [win.webContents.getLastWebPreferences().sandbox,
      await js(`navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'ok'; }, (e) => e.name)`),
      await js(`navigator.mediaDevices.getUserMedia({ video: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'ok'; }, (e) => e.name)`)],
    [true, 'ok', 'NotAllowedError']);
  await js(`setMode('capture'); 0`);
  speech.text = 'uh call the dentist tomorrow, it is urgent';
  await js('startRecording().then(() => 0)');
  eq('recording is shown while it runs', await js(`[document.body.classList.contains('recording'), rec.stream.getTracks().some((t) => t.readyState === 'live')]`), [true, true]);
  await sleep(1500);
  await js('stopRecording(); 0');
  check('what was said is condensed into a task title', await until(() => js(`input.value === 'Call the dentist tomorrow, it is urgent'`)), await js('[input.value, statusEl.textContent]'));
  eq('the suggested priority and deadline are shown', await js(`[statusEl.textContent.includes('Urgent'), statusEl.textContent.includes('due tomorrow'), dueDate.value]`), [true, true, dayIso(1)]);
  const soon = new Date(Date.now() + 10 * 86400e3);   // a weekday and date, with the year only if it is another one
  const soonText = soon.toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short', ...(soon.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
  eq('deadlines are written as people say them', await js(`[showDue(${JSON.stringify(dayIso(0))} + 'T09:30'), showDue('2031-01-03'), showDue(${JSON.stringify(dayIso(10))})]`),
    ['today 09:30', 'Fri, Jan 3, 2031', soonText]);
  eq('the microphone is released afterwards', await js(`[!!rec, document.body.classList.contains('recording')]`), [false, false]);
  await js(`$('capture-form').requestSubmit(); 0`);
  const dentist = await until(() => task('Call the dentist tomorrow, it is urgent'));
  eq('the dictated task is saved classified, with what was said', [dentist.priority, dentist.due, dentist.raw_text], [1, dayIso(1), 'uh call the dentist tomorrow, it is urgent']);

  await js(`setMode('capture'); 0`);
  speech.text = 'Thank you.';
  await js('startRecording().then(() => 0)');
  await sleep(1300);
  await js('stopRecording(); 0');
  check('a phrase speech models make up from noise is dropped', await until(() => js(`statusEl.textContent === tr('stt.nothing')`)), await js('[input.value, statusEl.textContent]'));
  await js('startRecording().then(() => 0)');
  await sleep(300);
  await js('stopRecording(); 0');
  check('a recording too short to be speech is not sent', await until(() => js(`statusEl.textContent === tr('stt.nothing')`)));

  speech.text = 'buy stamps'; speech.delay = 1500;
  await js('startRecording().then(() => 0)');
  await sleep(1300);
  await js('stopRecording(); 0');
  await until(() => js(`statusEl.textContent === tr('stt.transcribing')`));
  await js(`input.value = 'typed while waiting'; 0`);
  await sleep(2000);
  eq('text typed while a recording is transcribed is not overwritten', await js('[input.value, statusEl.className]'), ['typed while waiting', '']);
  await js('startRecording().then(() => 0)');
  await sleep(1300);
  await js('stopRecording(); 0');
  await until(() => js(`statusEl.textContent === tr('stt.transcribing')`));
  await js(`input.value = 'Saved before the words came'; $('capture-form').requestSubmit(); 0`);
  await until(() => task('Saved before the words came'));
  await sleep(2000);
  eq('a transcription that arrives after the form was saved is dropped', await js('input.value'), '');
  await js(`setMode('capture'); 0`);
  speech.delay = 0;
  // The page still thinks local speech is on (as if Settings changed in another window)
  await js(`settings = { ...settings, stt: { ...settings.stt, preset: 'local' } }; 0`);
  await js('startRecording().then(() => 0)');
  await sleep(1300);
  await js('stopRecording(); 0');
  check('audio sent for settings the page had not caught up with is sent again in the right form', await until(() => js(`input.value === 'Buy stamps'`)), await js('[input.value, statusEl.textContent]'));
  await js(`input.value = ''; 0`);
  await js('startRecording().then(() => 0)');
  await js('window.__stream = rec.stream; 0');
  await hide();
  await sleep(300);
  eq('closing the overlay stops a recording and frees the microphone', await js(`[!!rec, window.__stream.getTracks().some((t) => t.readyState === 'live'), document.body.classList.contains('recording')]`), [false, false, false]);

  section('the shortcut');
  speech.text = 'renew the passport';
  if (process.platform !== 'win32') {
    seen.sent.length = 0;
    hotkey.press();
    check('pressing the shortcut opens the capture form', (await until(() => win.isVisible())) && (await js('mode()')) === 'capture');
    check('holding it starts recording after the hold time', await until(() => js(`document.body.classList.contains('recording')`), 3000));
    const session = await js('window.__session = rec; 0');
    // Held keys auto-repeat: the page sees keydown, and the shortcut fires again and again
    for (let i = 0; i < 15; i++) { await js(`__t.key({ key: ' ', ctrlKey: true, shiftKey: true, repeat: true }); 0`); if (i % 3 === 0) hotkey.press(); await sleep(100); }
    eq('repeats of the held shortcut neither open the form again nor start another recording', [await js('rec === window.__session'), seen.sent.filter((c) => c === 'overlay:open').length], [true, 1]);
    await js(`window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ' })); 0`);
    check('releasing it ends the recording and transcribes', await until(() => js(`input.value === 'Renew the passport'`)), await js('[input.value, statusEl.textContent]'));
    await js(`input.value = ''; 0`);
    await hide();
    await sleep(500);
    hotkey.press();
    await until(() => win.isVisible());
    await js(`window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ' })); 0`);
    await sleep(900);
    eq('a short press only opens the form', [await js(`document.body.classList.contains('recording')`), await js('!!rec')], [false, false]);
    await hide();

    // Where the app can read the keyboard itself (Windows), it watches the keys instead of the page.
    const down = new Set();
    hold.setKeyState((vk) => down.has(vk));
    try {
      hold.toVks('Ctrl+Alt+J').forEach((vk) => down.add(vk));
      seen.sent.length = 0;
      hotkey.press();
      await until(() => win.isVisible());
      check('held keys start recording after the hold time', await until(() => js(`document.body.classList.contains('recording')`), 3000));
      await js('window.__session = rec; 0');
      for (let i = 0; i < 5; i++) { hotkey.press(); await sleep(100); }
      eq('repeats are ignored while the keys are down', [seen.sent.filter((c) => c === 'overlay:open').length, await js('rec === window.__session')], [1, true]);
      await sleep(1000);
      down.clear();
      check('letting go ends the recording and transcribes', await until(() => js(`input.value === 'Renew the passport'`)), await js('[input.value, statusEl.textContent]'));
      eq('the page was told by the main process, not by its own key events', seen.sent.includes('hold:end'), true);
      await js(`input.value = ''; 0`);
      await hide();
      hotkey.press();
      await sleep(900);
      eq('released before the hold time: the form opens, nothing is recorded', [win.isVisible(), await js('!!rec')], [true, false]);
      await hide();
    } finally { hold.setKeyState(null); }
  }
  if (process.platform === 'linux') {
    // Bound in the desktop settings: every repeat of the held keys writes to the pipe.
    const press = () => fs.writeFileSync(process.env.OGONBLICK_TRIGGER, '1');
    seen.sent.length = 0;
    press();
    check('a desktop shortcut opens the capture form', await until(() => win.isVisible()));
    await sleep(1500);
    eq('a short press records nothing', [seen.sent.includes('hold:record'), await js('!!rec')], [false, false]);
    await hide();
    press();
    await sleep(500);
    for (let i = 0; i < 50; i++) { press(); await sleep(30); }
    eq('held, it records', await js(`document.body.classList.contains('recording')`), true);
    check('released, the recording ends and is transcribed', await until(() => js(`input.value === 'Renew the passport'`)), await js('[input.value, statusEl.textContent]'));
    await js(`input.value = ''; 0`);
  }

  section('microphone calibration');
  if (!win.isVisible()) await open(0);
  await js(`openSettings().then(() => { showTab('voice'); $('mic-calibrate').click(); })`);
  await sleep(300);
  eq('calibration is running', await js(`$('mic-calibrate').disabled`), true);
  check('calibration finishes and says how it went', await until(() => js(`!$('mic-calibrate').disabled && [tr('mic.done'), tr('mic.failed')].includes($('mic-msg').textContent)`), 12000), await js(`$('mic-msg').textContent`));
  await js(`$('settings-cancel').click(); 0`);

}

// Phase 1, continued: the database folder, safety checks and updates.
async function storageRun(ctx) {
  const { win, js, tasks, task, settings, open, hide, speechUrl, saveSettings, submitSettings, submitCapture } = ctx;
  section('database folder');
  const count = (await tasks()).length;
  const picked = path.join(profile, 'picked'), existing = path.join(profile, 'existing');
  fs.mkdirSync(picked); fs.mkdirSync(existing);
  eq('a folder sent with the other settings is ignored', (await saveSettings({ dbDir: picked })).dbDir, '');
  let asked = null;
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  eq('cancelling the folder picker changes nothing', (await js('window.ogonblick.chooseDbDir({})')).changed, false);
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  dialog.showMessageBox = async (_w, o) => { asked = o; return { response: 1 }; };
  eq('declining the confirmation changes nothing', [(await js('window.ogonblick.chooseDbDir({})')).changed, asked.message, fs.existsSync(path.join(picked, 'tasks.db'))], [false, 'Move the database to this folder?', false]);
  dialog.showMessageBox = async (_w, o) => { asked = o; return { response: 0 }; };
  await js(`openSettings().then(() => { showTab('general'); form.dbDir.click(); })`);
  check('picking a folder in Settings moves the database there', await until(() => js(`$('settings-msg').textContent === tr('set.dbUpdated')`)));
  eq('the tasks come along, and Settings shows where they are', [(await tasks()).length, (await settings()).dbDir, await js('form.dbDir.value'), (await js(`$('db-path').textContent`)).includes(path.join(picked, 'tasks.db'))], [count, picked, picked, true]);
  check('the previous file is left as a backup', fs.existsSync(path.join(dataDir, 'tasks.db')));
  eq('the database is a single file', fs.readdirSync(picked), ['tasks.db']);
  db.close(); db.open(path.join(existing, 'tasks.db')); db.add({ title: 'Already in that folder' }); db.close(); db.open(path.join(picked, 'tasks.db'));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [existing] });
  const used = await js('window.ogonblick.chooseDbDir({})');
  eq('a folder that already has a database is used as it is, after asking', [used.changed, asked.message, (await tasks()).map((t) => t.title)], [true, 'Use the database already in this folder?', ['Already in that folder']]);
  await js(`$('db-default').click(); 0`);
  check('"Default" goes back to the app data folder', await until(async () => (await settings()).dbDir === '' && (await tasks()).length === count));
  await js(`$('settings-cancel').click(); 0`);

  section('safety');
  const url = win.webContents.getURL();
  await js(`location.href = 'https://example.com/'; 0`);
  await sleep(300);
  eq('the page cannot be navigated away', win.webContents.getURL(), url);
  eq('the page cannot open other windows', [await js(`window.open('https://example.com/') === null`), BrowserWindow.getAllWindows().length], [true, 1]);
  eq('the page has no access to Node', await js(`[typeof require, typeof process]`), ['undefined', 'undefined']);
  eq('nothing was reported as an error along the way', seen.errors, []);

  if (process.platform !== 'linux') return;
  section('updates');
  const { autoUpdater } = require('electron-updater');   // the same object the app uses
  check('the app looks for an update when it starts', update.requests.includes('latest-linux.yml'), update.requests);
  eq('none available (or no connection): nothing is offered or reported', [seen.tray.length, seen.errors], [4, []]);
  update.offered = true;
  await autoUpdater.checkForUpdates();   // the app itself checks again every few hours
  check('a newer release is downloaded and the tray menu offers to restart', await until(() => seen.tray[0].label === 'Restart to update to 999.0.0', 15000), seen.tray.map((i) => i.label || i.type));
  eq('the rest of the menu is still there', seen.tray.slice(1).map((i) => i.label || i.type), ['separator', 'New task', 'Task list', 'separator', 'Quit Ögonblick']);
  check('the download was checked against the release and is waiting', update.requests.includes('Ogonblick.AppImage') && fs.readFileSync(appImage, 'utf8') === 'the installed version');
  const restarts = [];
  autoUpdater.quitAndInstall = (...args) => restarts.push(args);
  seen.tray[0].click();
  eq('choosing it installs the update and starts the new version', [restarts, app.isQuitting], [[[true, true]], true]);
  // Not restarted here: the update is left to be installed when this run quits (checked after the restart).
}

// =====================================================================================
// Second start, same profile. run.js has put an unencrypted key in the settings file and made
// the configured database folder unreachable.
async function afterRestart({ win, js, tasks, task, settings, open, hide }) {
  section('restart');
  const s = await settings();
  eq('settings survive a restart', [s.language, s.accent, s.holdMs, s.hotkey, s.claudeModel, s.overlay, s.historyAfter], ['en', '#123456', 450, 'Ctrl+Alt+J', 'sonnet', { color: '#1a0033', opacity: 0.5 }, 'midnight']);
  eq('the saved shortcut is registered', hotkey.accelerator, 'Ctrl+Alt+J');
  eq('the saved look is applied', await js(`[getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), getComputedStyle($('backdrop')).backgroundColor]`), ['#123456', 'rgba(26, 0, 51, 0.5)']);
  const file = fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8');
  eq('a key stored unencrypted by an older version is taken out of the file, and still works', [file.includes('legacy-key'), file.includes('plain:'), s.stt.hasKey], [false, false, true]);

  section('unsorted tasks are tried again');
  const printerPrompts = () => (fs.existsSync(claudeLog) ? fs.readFileSync(claudeLog, 'utf8') : '').split('\n').filter((l) => l.includes('fix the printer') && l.includes('prompt')).length;
  const printer = await task('CLAUDE-ERROR fix the printer');
  const asked = printerPrompts();
  eq('a task Claude could not sort is still unsorted after the restart', printer && [printer.priority, printer.priority_manual], [0, 0]);
  check('it is given to Claude again shortly after the start', await until(() => printerPrompts() > asked, 20000), [asked, printerPrompts()]);

  if (process.platform === 'linux') {
    section('update installed on quit');
    check('the downloaded version replaced the installed one when the app quit', fs.readFileSync(appImage).equals(update.file));
    eq('it was started once to finish installing, and told to exit', fs.readFileSync(path.join(profile, 'installed'), 'utf8'), 'started exit=true\n');
    eq('the tray menu no longer offers an update', seen.tray.map((i) => i.label || i.type), ['New task', 'Task list', 'separator', 'Quit Ögonblick']);
  }

  section('database folder unavailable');
  check('the problem is reported once', seen.errors.length === 1 && seen.errors[0].includes(path.join(process.env.E2E_PROFILE, 'blocked', 'db')), seen.errors);
  eq('the app works on the default database meanwhile', [s.dbFallback, s.dbPath, s.dbDir], [true, path.join(dataDir, 'tasks.db'), path.join(process.env.E2E_PROFILE, 'blocked', 'db')]);
  check('with the tasks that were there', (await tasks()).some((t) => t.title === 'Call the dentist tomorrow, it is urgent'));
  await open(1);
  await js('openSettings().then(() => 0)');
  eq('Settings warns where the tasks are stored for now', await js(`[$('db-path').classList.contains('warn'), $('db-path').textContent.includes(${JSON.stringify(path.join(dataDir, 'tasks.db'))})]`), [true, true]);
  await js(`$('settings-cancel').click(); 0`);
  await js(`window.ogonblick.addTask({ title: 'Created while the folder was away', priority: 2 }).then(() => 0)`);
  await hide();
  const synced = path.join(process.env.E2E_PROFILE, 'blocked', 'db');
  fs.rmSync(path.join(process.env.E2E_PROFILE, 'blocked'));
  fs.mkdirSync(synced, { recursive: true });   // the folder is there, its database not yet (still syncing)
  await open(1);
  await sleep(300);
  eq('a folder without its database is not taken for it: nothing is created there', [(await settings()).dbFallback, fs.readdirSync(synced)], [true, []]);
  await hide();
  db.close(); db.open(path.join(synced, 'tasks.db')); db.add({ title: 'Kept in the synced folder' }); db.close(); db.open(path.join(dataDir, 'tasks.db'));
  const saved = await js(`window.ogonblick.getSettings().then((s) => window.ogonblick.saveSettings({ ...s, stt: { ...s.stt } }))`);
  eq('once the database is back, saving Settings switches to it', [saved.dbFallback, saved.dbPath, saved.dbError, saved.urlError], [false, path.join(synced, 'tasks.db'), undefined, undefined]);
  eq('and brings along the tasks created meanwhile', (await tasks()).map((t) => t.title), ['Created while the folder was away', 'Kept in the synced folder']);
  await open(1);
  check('the board shows them', await until(() => js(`__t.rows().includes('Created while the folder was away')`)));
  check('nothing else was reported', seen.errors.length === 1, seen.errors);
  void task; void win;
}

// =====================================================================================
// Started as Ögonblick for the first time, on a computer where it ran as Öjnablick before.
async function formerNameData({ settings, js, tasks }) {
  section('data from the former name');
  const config = process.env.XDG_CONFIG_HOME;
  eq('the data folder is moved to the new name, models and all', [fs.existsSync(path.join(config, 'ojnablick')), fs.existsSync(path.join(app.getPath('userData'), 'models', 'kept')), path.dirname(app.getPath('userData'))], [false, true, config]);
  eq('and its settings are used', (await settings()).accent, '#123456');

  // The former settings named a database folder that is gone for good.
  section('database folder gone for good');
  const gone = await settings();
  check('the app works on the default database', gone.dbFallback && seen.errors.length === 1, [gone.dbFallback, seen.errors]);
  if (process.platform === 'linux') check('under Wayland a shortcut the app cannot hold is not reported: the desktop\'s own is used', !seen.errors.some((e) => e.includes('Ctrl+Shift+Space')), seen.errors);
  const saved = await js(`window.ogonblick.getSettings().then((s) => window.ogonblick.saveSettings({ ...s, stt: { ...s.stt } }))`);
  eq('saving Settings meanwhile is no error', [saved.hotkeyOk, saved.dbError, saved.dbFallback], [true, undefined, true]);
  await js(`window.ogonblick.addTask({ title: 'Made while it was gone' }).then(() => 0)`);
  dialog.showMessageBox = async () => ({ response: 0 });
  const reset = await js('window.ogonblick.chooseDbDir({ reset: true })');
  eq('"Default" makes the default folder the chosen one, tasks and all', [reset.changed, reset.dbDir, reset.dbFallback, (await tasks()).map((t) => t.title)], [true, '', false, ['Made while it was gone']]);
}
