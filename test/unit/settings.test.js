// Reading, writing and merging the settings (src/settings.js).
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const store = require('../../src/settings');

let dir, file;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogonblick-settings-')); file = path.join(dir, 'settings.json'); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const keepKey = (key) => ({ keyEnc: `enc(${key})`, sessionKey: '' });
const opts = { keepKey, languages: ['en', 'it'], localModels: ['fast', 'accurate'] };
const groq = { preset: 'groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' };
const merge = (current, s, more = {}) => store.merge(current, s, { ...opts, ...more });

test('no file: the defaults; a saved file fills in over them', () => {
  assert.deepEqual(store.load(file), { settings: store.DEFAULTS, broken: false });
  fs.writeFileSync(file, JSON.stringify({ hotkey: 'Ctrl+J', overlay: { opacity: 0.5 } }));
  const { settings } = store.load(file);
  assert.deepEqual([settings.hotkey, settings.overlay, settings.stt.preset], ['Ctrl+J', { color: '#090a0e', opacity: 0.5 }, 'local']);
});

test('a broken file is kept aside and reported, never silently replaced', () => {
  for (const text of ['{"hotkey": "Ctrl+J"', '[1, 2]', 'null']) {
    fs.writeFileSync(file, text);
    const r = store.load(file);
    assert.equal(r.broken, true, text);
    assert.deepEqual(r.settings, store.DEFAULTS);
    assert.equal(fs.readFileSync(file + '.broken', 'utf8'), text);
  }
});

test('saving replaces the file in one step, readable by this user only', { skip: process.platform === 'win32' }, () => {
  store.save(file, { a: 1 });
  store.save(file, { a: 2 });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { a: 2 });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(dir), ['settings.json'], 'no temporary file left behind');
});

test('a key saved by an older version belongs to the address saved with it', () => {
  fs.writeFileSync(file, JSON.stringify({ stt: { ...groq, keyEnc: 'old' } }));
  assert.equal(store.load(file).settings.stt.keyUrl, groq.baseUrl);
});

test('only valid values are taken; the database folder never comes from the page', () => {
  const { settings, error } = merge(store.DEFAULTS, { hotkey: ' Ctrl+K ', language: 'xx', accent: 'not a colour!', historyAfter: '99999',
    holdMs: 3001, micLevel: 0.5, overlay: { color: 'red', opacity: 2 }, dbDir: '/elsewhere', stt: { preset: 'nonsense', localModel: 'huge' } });
  assert.equal(error, '');
  assert.equal(settings.hotkey, 'Ctrl+K');
  const kept = ['language', 'accent', 'historyAfter', 'holdMs', 'micLevel', 'overlay', 'dbDir'].map((k) => settings[k]);
  assert.deepEqual(kept, ['language', 'accent', 'historyAfter', 'holdMs', 'micLevel', 'overlay', 'dbDir'].map((k) => store.DEFAULTS[k]));
  assert.deepEqual([settings.stt.preset, settings.stt.localModel], ['local', 'fast']);
});

test('speech services are reached encrypted; plain http only on this computer', () => {
  for (const url of ['https://api.example.com/v1', 'http://localhost:8000/v1', 'http://127.0.0.1/v1', 'http://[::1]:9000']) assert.equal(store.checkServiceUrl(url), '', url);
  assert.equal(store.checkServiceUrl('http://speech.example.com/v1'), 'URL_INSECURE');
  for (const url of ['', 'speech.example.com', 'file:///etc/passwd', 'javascript:alert(1)']) assert.equal(store.checkServiceUrl(url), 'URL_INVALID', url);
  const r = merge(store.DEFAULTS, { hotkey: 'Ctrl+K', stt: { preset: 'custom', baseUrl: 'http://speech.example.com/v1', model: 'm', apiKey: 'secret' } });
  assert.deepEqual([r.error, r.settings], ['URL_INSECURE', store.DEFAULTS], 'nothing at all is changed then');
});

test('a key stays with the address it was entered for', () => {
  let s = merge(store.DEFAULTS, { stt: { ...groq, apiKey: ' k1 ' } }).settings;
  assert.deepEqual([s.stt.keyEnc, s.stt.keyUrl], ['enc(k1)', groq.baseUrl]);
  assert.equal(store.keyFor(s, '', (e) => e.slice(4, -1)), 'k1');
  s = merge(s, { stt: { ...groq } }).settings;
  assert.equal(s.stt.keyEnc, 'enc(k1)', 'saving again without retyping keeps it');
  const local = merge(s, { stt: { preset: 'local', localModel: 'accurate' } }).settings;
  assert.deepEqual([local.stt.keyEnc, store.keyFor(local, '', String)], ['enc(k1)', ''], 'kept, but not used, while speech is local');
  assert.equal(merge(local, { stt: { ...groq } }).settings.stt.keyEnc, 'enc(k1)', 'and there again when the service is chosen again');
  const moved = merge(s, { stt: { ...groq, baseUrl: 'https://elsewhere.example/v1' } });
  assert.deepEqual([moved.settings.stt.keyEnc, moved.settings.stt.keyUrl], ['', ''], 'dropped when the address changes');
  const session = merge(s, { stt: { ...groq, baseUrl: 'https://elsewhere.example/v1' } }, { sessionKey: 'mem' });
  assert.equal(session.sessionKey, '', 'a key kept in memory only goes too');
});

test('the key is only used where it belongs', () => {
  const s = { stt: { preset: 'groq', baseUrl: groq.baseUrl, keyUrl: 'https://other/v1', keyEnc: 'x' } };
  assert.equal(store.keyFor(s, '', String), '');
  assert.equal(store.keyFor({ stt: { ...s.stt, keyUrl: groq.baseUrl } }, 'mem', String), 'mem');
  assert.equal(store.keyFor({ stt: { ...s.stt, keyUrl: groq.baseUrl } }, '', () => { throw new Error('locked keyring'); }), '');
});
