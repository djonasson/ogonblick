const { app, BrowserWindow, globalShortcut, ipcMain, Tray, Menu, nativeImage, screen, session,
  safeStorage, dialog, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const db = require('./db');
const ai = require('./ai');
const stt = require('./stt');
const hold = require('./hold');
const localStt = require('./local-stt');
const autostart = require('./autostart');
const updater = require('./updater');
const trigger = require('./trigger');
const i18n = require('./i18n');
const exporter = require('./export');
const formerName = require('./former-name');
const { tr } = i18n;

const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

let win, tray, settings, settingsFile;
let holding = false, cancelWatch = null, holdTimer = null, repeatWatch = null, shortcutPipe = null;
const refineCache = new Map(); // raw text -> { promise of the refined task, time asked }

// ---------- settings ----------
const DEFAULTS = {
  hotkey: 'Ctrl+Shift+Space',
  autoStart: true, // launch at login
  accent: 'coral', // primary colour: a palette name from ui/app.js, or a custom #rrggbb
  holdMs: 200, // holding the shortcut longer than this (milliseconds) starts dictation; a shorter press just opens the overlay
  micLevel: 0, // microphone sensitivity: sound below this level is not speech; 0 = automatic
  historyAfter: 'midnight', // when done tasks leave the board: 'midnight', 'never', or a number of hours
  overlay: { color: '#090a0e', opacity: 0.84 }, // backdrop colour and how much of the desktop it hides
  dbDir: '', // folder holding tasks.db; blank = the app's own data folder
  claudeModel: 'haiku',
  // localModel: which model the 'local' preset runs, see MODELS in local-stt.js ('fast' or 'accurate')
  stt: { preset: 'local', ...stt.PRESETS.local, localModel: 'fast', keyEnc: '' },
};

function loadSettings() {
  settingsFile = path.join(app.getPath('userData'), 'settings.json');
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch {}
  settings = { ...DEFAULTS, ...saved, stt: { ...DEFAULTS.stt, ...(saved.stt || {}) },
    overlay: { ...DEFAULTS.overlay, ...(saved.overlay || {}) } };
  // Interface and dictation language. First run: follow the system language where we support it.
  if (!i18n.LANGUAGES.includes(settings.language)) {
    settings.language = i18n.LANGUAGES.find((l) => app.getLocale().toLowerCase().startsWith(l)) || 'en';
  }
  i18n.setLanguage(settings.language);
}
// The file holds the (encrypted) API key: readable by this user only.
function persistSettings() {
  fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2), { mode: 0o600 });
  try { fs.chmodSync(settingsFile, 0o600); } catch {}   // a file created by an older version
}

// The API key is only ever written to disk encrypted by the operating system. Where that is not
// possible (no keyring; on Linux the 'basic_text' backend is no real encryption) the key is kept
// in memory and has to be entered again after a restart.
let sessionKey = '';
const canEncrypt = () => safeStorage.isEncryptionAvailable()
  && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text');
function sttKey() {
  if (sessionKey) return sessionKey;
  const enc = settings.stt.keyEnc;
  if (!enc) return '';
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return ''; }
}
// How to keep `key`: encrypted in the settings file, or for this session only.
const keepKey = (key) => (canEncrypt()
  ? { keyEnc: safeStorage.encryptString(key).toString('base64'), sessionKey: '' }
  : { keyEnc: '', sessionKey: key });
// Older versions stored the key unencrypted when no encryption was available: take it out of the file.
function dropPlainKey() {
  if (!String(settings.stt.keyEnc).startsWith('plain:')) return;
  const kept = keepKey(settings.stt.keyEnc.slice(6));
  settings.stt.keyEnc = kept.keyEnc;
  sessionKey = kept.sessionKey;
  persistSettings();
}
// What the page gets: every setting except the stored API key, plus a few derived values.
function publicSettings() {
  const { keyEnc, ...sttPublic } = settings.stt;
  return { ...settings, stt: { ...sttPublic, hasKey: !!(keyEnc || sessionKey), keySessionOnly: !!sessionKey }, presets: stt.PRESETS,
    dbPath: currentDbFile(), dbFallback: !!dbFallbackSince };
}

function configureLocalStt() {
  if (settings.stt.preset !== 'local') return localStt.stop();
  localStt.configure({
    quality: settings.stt.localModel, cacheDir: process.env.OGONBLICK_MODEL_CACHE || path.join(app.getPath('userData'), 'models'),
    onProgress: (pct) => win?.webContents.send('stt:progress', pct),
    // reason: 'error', 'no-gpu', 'reboot' (the graphics card works again after a restart), or null
    // when a new speech process starts or the old one stops: nothing is known to stand in then.
    onFallback: (reason, why) => {
      if (reason) console.warn(`Accurate speech model unavailable (${reason}), using the fast one:`, why);
      win?.webContents.send('stt:fallback', reason);
    },
  });
}

// ---------- database location ----------
const defaultDbFile = () => path.join(app.getPath('userData'), 'tasks.db');
const dbFile = () => (settings.dbDir ? path.join(settings.dbDir, 'tasks.db') : defaultDbFile());

// When the configured folder cannot be opened at startup (a synced or network folder that is not
// there yet), Ögonblick works on the default database and remembers since when. As soon as the folder
// is back, the tasks created meanwhile are moved into the configured database.
let dbFallbackSince = null;
const currentDbFile = () => (dbFallbackSince ? defaultDbFile() : dbFile());

function leaveDbFallback() {
  if (!dbFallbackSince) return;
  try {
    openDatabase(dbFile());                                   // throws while the folder is still unavailable
    db.importSince(defaultDbFile(), dbFallbackSince);
    dbFallbackSince = null;
    changed();
  } catch { db.open(defaultDbFile()); }
}

// Opens the configured database. When the folder has no database yet, the
// tasks from the previous location are copied over so nothing is left behind.
function openDatabase(previousFile = defaultDbFile()) {
  const file = dbFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (file !== previousFile && !fs.existsSync(file) && fs.existsSync(previousFile)) {
    db.open(previousFile);   // flushes any pending journal into the file
    db.close();
    fs.copyFileSync(previousFile, file);
  }
  db.open(file);
}

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    show: false, frame: false, transparent: true, resizable: false, movable: false, skipTaskbar: true,
    alwaysOnTop: true, hasShadow: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  // The page is local and has the microphone and the task API: it must never be replaced by other
  // content (for example an HTML file dropped onto the overlay) or open another window.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
  win.webContents.on('did-finish-load', measureOverlayScale);
  win.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); hideOverlay(); } });
}

// Under Wayland with display scaling, the screen size Electron reports can be in other units than
// the ones the window is measured in: the overlay then ends up larger than the screen, with its
// corner buttons off the edge. The page knows the scale the window is really drawn at, so the
// overlay is sized by the ratio between the two (1 everywhere else). The window is not made full
// screen or maximised instead, because it stops being transparent then.
let overlayScale = 1, overlayDisplay = null;
function fitOverlay() {
  const { x, y, width, height } = overlayDisplay.bounds;
  win.setBounds({ x, y, width: Math.round(width * overlayScale), height: Math.round(height * overlayScale) });
}
async function measureOverlayScale() {
  try {
    const drawn = await win.webContents.executeJavaScript('devicePixelRatio');
    const display = overlayDisplay || screen.getPrimaryDisplay();
    const scale = display.scaleFactor / (drawn / win.webContents.getZoomFactor());
    if (!(scale > 0) || Math.abs(scale - overlayScale) < 0.01) return;
    overlayScale = scale;
    if (overlayDisplay && win.isVisible()) fitOverlay();
  } catch {}
}

function showOverlay(mode, held) {
  overlayDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  fitOverlay();
  win.show();
  measureOverlayScale();   // the scale can differ between screens
  win.focus();
  leaveDbFallback();
  if (mode === 'capture') {   // opening the task list needs neither Claude nor the speech model
    ai.warmUp();
    if (settings.stt.preset === 'local') localStt.warmUp();
  }
  win.webContents.send('overlay:open', { mode, held, nativeHold: held && !!cancelWatch, holdMs: settings.holdMs });
}

function hideOverlay() {
  endHold();
  win.webContents.send('overlay:hidden');   // the page drops a recording in progress: no live microphone while hidden
  if (win.isVisible()) win.hide();
  ai.coolDown();
  localStt.stopWhenIdle();
}

// ---------- hold-to-talk ----------
function onHotkey() {
  if (holding) return; // key auto-repeat
  holding = true;
  cancelWatch = hold.watchRelease(settings.hotkey, releaseHold);
  showOverlay('capture', true);
  if (cancelWatch) {
    holdTimer = setTimeout(() => win.webContents.send('hold:record'), settings.holdMs);
  } else {
    // No native key state on this platform: the overlay tracks keyup itself.
    setTimeout(() => { holding = false; }, 400);
  }
}

// Linux: the shortcut pressed through the desktop's own keyboard settings (trigger.js), or the app
// started a second time. Arrives repeatedly while the keys are held.
function onDesktopShortcut() {
  if (!win) return;   // still starting
  if (repeatWatch) return repeatWatch.ping();
  if (holding) return;
  holding = true;
  repeatWatch = hold.watchRepeats({
    holdMs: settings.holdMs,
    onHeld: () => win.webContents.send('hold:record'),
    onRelease: releaseHold,
  });
  cancelWatch = () => { repeatWatch.cancel(); repeatWatch = null; };
  showOverlay('capture', true);
}

function endHold() {
  clearTimeout(holdTimer);
  if (cancelWatch) cancelWatch();
  cancelWatch = null;
  holding = false;
}
// The keys went up: the page stops recording and transcribes.
function releaseHold() { endHold(); win.webContents.send('hold:end'); }

function registerHotkey() {
  globalShortcut.unregisterAll();
  try { return globalShortcut.register(settings.hotkey, onHotkey); } catch { return false; }
}

// ---------- tray ----------
function trayIcon() {
  return nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon.png'))
    .resize({ width: 32, height: 32, quality: 'best' });
}

function createTray() {
  tray = new Tray(trayIcon());
  tray.on('click', () => showOverlay('board', false));
  labelTray();
}

// Tray texts; called again when the language or the shortcut changes, or an update is ready.
function labelTray() {
  tray.setToolTip(tr('tray.tooltip', { hotkey: settings.hotkey }));
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(updater.ready() ? [{ label: tr('tray.update', { version: updater.ready() }), click: updater.restart }, { type: 'separator' }] : []),
    { label: tr('tray.new'), click: () => showOverlay('capture', false) },
    { label: tr('tray.board'), click: () => showOverlay('board', false) },
    { type: 'separator' },
    { label: tr('tray.quit'), click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}

// ---------- tasks ----------
const changed = () => win.webContents.send('tasks:changed');

// One Claude call serves both the capture form and the save that follows it. Answers contain
// dates resolved against the current time, so an entry is only reused for a short while.
const REFINE_REUSE_MS = 2 * 60_000;
function refineOnce(raw) {
  const hit = refineCache.get(raw);
  if (hit && Date.now() - hit.at < REFINE_REUSE_MS) return hit.promise;
  if (refineCache.size > 20) refineCache.clear();
  const promise = ai.refine(raw);
  promise.catch(() => refineCache.delete(raw));
  refineCache.set(raw, { promise, at: Date.now() });
  return promise;
}

// Runs after a task is stored: classify it, and condense the title if the user
// saved the raw dictation before the refinement had come back.
async function classifyInBackground(task, rewriteTitle) {
  try {
    const r = await refineOnce(task.raw_text || task.title);
    const current = db.get(task.id);
    if (!current) return;
    const patch = {};
    if (!current.priority_manual) { patch.priority = r.priority; patch.priority_reason = r.reason; }
    if (!current.due && r.due) patch.due = r.due;
    if (rewriteTitle && current.title === task.title) patch.title = r.title;
    db.update(task.id, patch);
    changed();
  } catch (e) { console.warn('Classification failed:', e.message); }
}

const exportText = (format) => exporter.exportText(db.list(), format, tr);

function registerIpc() {
  ipcMain.handle('tasks:list', () => db.list());
  ipcMain.handle('tasks:add', (_e, { title, raw, refined, rewriteTitle, due, priority }) => {
    title = String(title || '').trim();
    if (!title) return null;
    const manual = [1, 2, 3, 4].includes(priority);   // chosen in the form: final, never analysed
    const task = db.add({ title, raw: raw || title, due: due || null, manual,
      priority: manual ? priority : refined?.priority, reason: manual ? '' : refined?.reason });
    // Analyse in the background only for what is still missing: the priority (unless chosen by hand),
    // a deadline mentioned in the text, or the condensed title of a raw dictation.
    if (!refined && (!manual || !task.due || rewriteTitle)) classifyInBackground(task, !!rewriteTitle);
    changed();
    return task;
  });
  ipcMain.handle('tasks:update', (_e, id, patch) => { const t = db.update(id, patch); changed(); return t; });
  ipcMain.handle('tasks:delete', (_e, id) => { db.remove(id); changed(); });
  ipcMain.handle('tasks:export', async (_e, format) => {
    if (format === 'clipboard') { clipboard.writeText(exportText('md')); return { ok: true }; }
    const r = await dialog.showSaveDialog(win, { defaultPath: `tasks.${format}` });
    if (r.canceled) return { ok: false };
    fs.writeFileSync(r.filePath, exportText(format));
    return { ok: true, file: r.filePath };
  });
  ipcMain.handle('ai:refine', (_e, raw) => refineOnce(String(raw)));
  ipcMain.handle('ai:elaborate', async (_e, id) => {
    const t = db.get(id);
    const steps = await ai.elaborate(t.title, t.notes);
    const updated = db.update(id, { notes: t.notes ? `${t.notes}\n${steps}` : steps });
    changed();
    return updated;
  });
  // Local mode receives 16 kHz mono PCM, cloud mode the recorded webm file.
  ipcMain.handle('stt:transcribe', (_e, audio) => settings.stt.preset === 'local'
    ? localStt.transcribe(new Float32Array(audio), settings.language)
    : stt.transcribe({ ...settings.stt, language: settings.language, apiKey: sttKey() }, Buffer.from(audio)));
  ipcMain.handle('settings:get', () => publicSettings());
  ipcMain.handle('settings:save', (_e, s) => {
    const previous = settings.hotkey;
    settings.hotkey = String(s.hotkey || previous).trim();
    settings.claudeModel = String(s.claudeModel || 'haiku').trim();
    if (i18n.LANGUAGES.includes(s.language)) { settings.language = s.language; i18n.setLanguage(s.language); }
    // A saved key belongs to the service it was entered for: never send it to a different address.
    // The key for the new address is worked out first, then address and key change together.
    const baseUrl = String(s.stt.baseUrl).trim(), model = String(s.stt.model).trim();
    const key = String(s.stt.apiKey || '').trim();
    const kept = key ? keepKey(key)
      : baseUrl !== settings.stt.baseUrl ? { keyEnc: '', sessionKey: '' }
        : { keyEnc: settings.stt.keyEnc, sessionKey };
    Object.assign(settings.stt, { preset: s.stt.preset, baseUrl, model, keyEnc: kept.keyEnc });
    sessionKey = kept.sessionKey;
    if (localStt.MODELS[s.stt.localModel]) settings.stt.localModel = s.stt.localModel;
    settings.autoStart = s.autoStart !== false;
    if (/^[a-z]{2,20}$/.test(String(s.accent ?? '')) || HEX_COLOUR.test(s.accent)) settings.accent = s.accent;   // palette name or custom colour
    if (/^(midnight|never|\d{1,4})$/.test(String(s.historyAfter ?? ''))) settings.historyAfter = String(s.historyAfter);
    const holdMs = Number(s.holdMs);
    if (Number.isInteger(holdMs) && holdMs >= 0 && holdMs <= 3000) settings.holdMs = holdMs;
    const micLevel = Number(s.micLevel);
    if (micLevel >= 0 && micLevel <= 0.2) settings.micLevel = micLevel;
    if (HEX_COLOUR.test(s.overlay?.color)) settings.overlay.color = s.overlay.color;
    const opacity = Number(s.overlay?.opacity);
    if (opacity >= 0 && opacity <= 1) settings.overlay.opacity = opacity;
    autostart.set(settings.autoStart);
    // The database folder is not taken from the page: it only changes through settings:chooseDbDir,
    // where the folder comes from the system dialog and is confirmed. Here: retry an unavailable one.
    const dbError = moveDatabase(settings.dbDir);
    const hotkeyOk = registerHotkey();
    if (!hotkeyOk) { settings.hotkey = previous; registerHotkey(); }
    persistSettings();
    labelTray();
    ai.configure({ model: settings.claudeModel });
    ai.coolDown();
    configureLocalStt();
    return { ...publicSettings(), hotkeyOk, dbError };
  });
  // Folder picker for the database location, followed by a confirmation.
  // `reset` goes back to the default folder. Applies the change immediately.
  ipcMain.handle('settings:chooseDbDir', async (_e, { reset } = {}) => {
    const unchanged = () => ({ changed: false, ...publicSettings() });
    let dir = '';
    if (!reset) {
      const picked = await dialog.showOpenDialog(win, {
        title: tr('db.chooseTitle'),
        defaultPath: path.dirname(dbFile()),
        properties: ['openDirectory', 'createDirectory'],
      });
      if (picked.canceled || !picked.filePaths[0]) return unchanged();
      dir = picked.filePaths[0];
    }
    const target = dir ? path.join(dir, 'tasks.db') : defaultDbFile();
    if (target === currentDbFile()) return unchanged();
    const existing = fs.existsSync(target);
    const answer = await dialog.showMessageBox(win, {
      type: 'question', buttons: [tr(existing ? 'db.useButton' : 'db.moveButton'), tr('cancel')], defaultId: 0, cancelId: 1,
      message: tr(existing ? 'db.useQuestion' : 'db.moveQuestion'),
      detail: `${path.dirname(target)}\n\n` + tr(existing ? 'db.useDetail' : 'db.moveDetail'),
    });
    if (answer.response !== 0) return unchanged();
    const dbError = moveDatabase(dir);
    if (!dbError) persistSettings();
    return { changed: !dbError, dbError, ...publicSettings() };
  });
  ipcMain.handle('overlay:hide', () => hideOverlay());
}

// Switches to the database in `dir` ('' = default folder). Returns an error message, or ''.
function moveDatabase(dir) {
  if (dir === settings.dbDir && !dbFallbackSince) return '';
  const previousDir = settings.dbDir, previousFile = currentDbFile();
  try { settings.dbDir = dir; openDatabase(previousFile); dbFallbackSince = null; changed(); return ''; }
  catch (e) { settings.dbDir = previousDir; db.open(previousFile); return e.message; }
}

// ---------- lifecycle ----------
// An update installed while quitting starts the new AppImage once with this set, only to let it
// register itself with the desktop: there is nothing to do, and the old instance waits for the exit.
// Before the profile is locked or read: bring along the data of the app's former name. Only for the
// usual data folder; the tests and scripts choose a throwaway one and must never touch the real one.
if (!process.env.APPIMAGE_EXIT_AFTER_INSTALL && path.dirname(app.getPath('userData')) === app.getPath('appData')) {
  const dataDir = formerName.dataFolder(app.getPath('userData'));
  if (dataDir !== app.getPath('userData')) app.setPath('userData', dataDir);
}
if (process.env.APPIMAGE_EXIT_AFTER_INSTALL) app.exit(0);
else if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (process.platform === 'linux') onDesktopShortcut();
    else if (win) showOverlay('capture', false);   // ignored until the window exists
  });
  // The window refuses to close so the app stays in the tray; a real quit (tray menu, system
  // shutdown, an installer replacing the app) must be let through.
  app.on('before-quit', () => { app.isQuitting = true; shortcutPipe?.close(); });
  app.whenReady().then(() => {
    loadSettings();
    dropPlainKey();
    try { openDatabase(); } catch (e) {
      dialog.showErrorBox('Ögonblick', tr('db.openFailed', { dir: settings.dbDir, error: e.message }));
      db.open(defaultDbFile());
      dbFallbackSince = new Date().toISOString();
    }
    // OGONBLICK_CLAUDE_BIN: the tests put a stand-in for the Claude Code CLI here.
    ai.configure({ model: settings.claudeModel, cwd: app.getPath('userData'), ...(process.env.OGONBLICK_CLAUDE_BIN ? { bin: process.env.OGONBLICK_CLAUDE_BIN } : {}) });
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'));
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');
    autostart.set(settings.autoStart); // re-applied on every start so the entry follows the app if it moves
    configureLocalStt();
    registerIpc();
    createWindow();
    createTray();
    shortcutPipe = trigger.listen(onDesktopShortcut);
    updater.start(labelTray);
    if (!registerHotkey()) {
      dialog.showErrorBox('Ögonblick', tr('hotkey.taken', { hotkey: settings.hotkey }));
    }
  });
  app.on('window-all-closed', () => {});
  app.on('will-quit', () => { globalShortcut.unregisterAll(); ai.coolDown(); localStt.stop(); });
}
