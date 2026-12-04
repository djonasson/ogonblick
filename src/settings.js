// The settings: defaults, reading the file, and merging what the Settings page sends.
// Pure functions (no Electron), so every rule here has a unit test.
const fs = require('fs');
const stt = require('./stt');

const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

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
  // localModel: which model the 'local' preset runs ('fast' or 'accurate', see local-stt.js).
  // keyUrl: the address the stored key was entered for; the key is only ever sent there.
  stt: { preset: 'local', ...stt.PRESETS.local, localModel: 'fast', keyEnc: '', keyUrl: '' },
};

// Reads the settings file. { settings, broken }: broken is true when the file exists but cannot be
// read as settings; it is then kept aside (settings.json.broken) instead of being overwritten.
function load(file) {
  let saved = {}, broken = false;
  if (fs.existsSync(file)) {
    try {
      saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('not settings');
    } catch {
      broken = true;
      saved = {};
      try { fs.copyFileSync(file, file + '.broken'); } catch {}
    }
  }
  const settings = { ...DEFAULTS, ...saved, stt: { ...DEFAULTS.stt, ...(saved.stt || {}) },
    overlay: { ...DEFAULTS.overlay, ...(saved.overlay || {}) } };
  // Older versions had no keyUrl: their key belongs to the address saved with it.
  if (saved.stt && saved.stt.keyUrl === undefined && settings.stt.keyEnc) settings.stt.keyUrl = settings.stt.baseUrl;
  return { settings, broken };
}

// Written to a temporary file and renamed over the old one, so a crash mid-write never leaves half a
// file. The file holds the (encrypted) API key: readable by this user only.
function save(file, settings) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  fs.renameSync(tmp, file);
}

// Where a speech service may be reached: encrypted, or plain only on this computer.
function checkServiceUrl(url) {
  let u;
  try { u = new URL(url); } catch { return 'URL_INVALID'; }
  if (u.protocol === 'https:') return '';
  if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return '';
  return u.protocol === 'http:' ? 'URL_INSECURE' : 'URL_INVALID';
}

// Applies what the Settings page sent onto `current`. Only valid values are taken; the database
// folder never comes from the page (see settings:chooseDbDir in main.js).
//   keepKey(key) -> { keyEnc, sessionKey }: how a newly entered key is kept
//   sessionKey:   the key kept in memory only, if any
// Returns { settings, sessionKey, error }; with an error nothing is changed.
function merge(current, s, { keepKey, sessionKey = '', languages, localModels }) {
  const next = structuredClone(current);
  const incoming = s.stt || {};
  const preset = incoming.preset === 'custom' || stt.PRESETS[incoming.preset] ? incoming.preset : current.stt.preset;
  const local = preset === 'local';
  const baseUrl = local ? '' : String(incoming.baseUrl ?? '').trim();
  if (!local) {
    const error = checkServiceUrl(baseUrl);
    if (error) return { settings: current, sessionKey, error };
  }
  next.hotkey = String(s.hotkey || current.hotkey).trim();
  next.claudeModel = String(s.claudeModel || DEFAULTS.claudeModel).trim();
  if (languages.includes(s.language)) next.language = s.language;

  // A key belongs to the service it was entered for: never sent to another address. Choosing local
  // speech keeps it for when that service is chosen again.
  const key = String(incoming.apiKey || '').trim();
  let kept = { keyEnc: current.stt.keyEnc, keyUrl: current.stt.keyUrl, sessionKey };
  if (key && !local) kept = { ...keepKey(key), keyUrl: baseUrl };
  else if (!local && baseUrl !== current.stt.keyUrl) kept = { keyEnc: '', keyUrl: '', sessionKey: '' };
  Object.assign(next.stt, { preset, baseUrl, model: local ? '' : String(incoming.model ?? '').trim(), keyEnc: kept.keyEnc, keyUrl: kept.keyUrl });
  if (localModels.includes(incoming.localModel)) next.stt.localModel = incoming.localModel;

  next.autoStart = s.autoStart !== false;
  if (/^[a-z]{2,20}$/.test(String(s.accent ?? '')) || HEX_COLOUR.test(s.accent)) next.accent = s.accent;   // palette name or custom colour
  if (/^(midnight|never|\d{1,4})$/.test(String(s.historyAfter ?? ''))) next.historyAfter = String(s.historyAfter);
  const holdMs = Number(s.holdMs);
  if (Number.isInteger(holdMs) && holdMs >= 0 && holdMs <= 3000) next.holdMs = holdMs;
  const micLevel = Number(s.micLevel);
  if (micLevel >= 0 && micLevel <= 0.2) next.micLevel = micLevel;
  if (HEX_COLOUR.test(s.overlay?.color)) next.overlay.color = s.overlay.color;
  const opacity = Number(s.overlay?.opacity);
  if (opacity >= 0 && opacity <= 1) next.overlay.opacity = opacity;
  return { settings: next, sessionKey: kept.sessionKey, error: '' };
}

// The key to send to the configured service, if it was entered for that address.
function keyFor(settings, sessionKey, decrypt) {
  if (settings.stt.preset === 'local' || settings.stt.keyUrl !== settings.stt.baseUrl) return '';
  if (sessionKey) return sessionKey;
  if (!settings.stt.keyEnc) return '';
  try { return decrypt(settings.stt.keyEnc); } catch { return ''; }
}

module.exports = { DEFAULTS, HEX_COLOUR, load, save, merge, keyFor, checkServiceUrl };
