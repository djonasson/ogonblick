// Linux integration: start at login (autostart.js) and the desktop-shortcut pipe (trigger.js).
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const Module = require('module');

const skip = process.platform !== 'linux';
// A folder outside the shared temporary folders, as an installed app would be.
const home = path.join(os.homedir(), '.cache');
let dir, config, electron;
const realLoad = Module._load;
beforeEach(() => {
  if (skip) return;
  fs.mkdirSync(home, { recursive: true });
  dir = fs.mkdtempSync(path.join(home, 'ojnablick-test-'));
  config = path.join(dir, 'config');
  electron = { app: { isPackaged: true, getAppPath: () => path.join(dir, 'app') } };
  Module._load = function (request, ...rest) { return request === 'electron' ? electron : realLoad.call(this, request, ...rest); };
  process.env.XDG_CONFIG_HOME = config;
  delete process.env.APPIMAGE;
  delete process.env.OJNABLICK_NO_AUTOSTART;
  delete require.cache[require.resolve('../../src/autostart')];
});
afterEach(() => { if (!skip) { Module._load = realLoad; fs.rmSync(dir, { recursive: true, force: true }); } });

const entryFile = () => path.join(config, 'autostart', 'ojnablick.desktop');
const entry = () => (fs.existsSync(entryFile()) ? fs.readFileSync(entryFile(), 'utf8') : null);
const exec = () => /^Exec=(.*)$/m.exec(entry())[1];
function setWith(exe, enabled = true) {
  const original = Object.getOwnPropertyDescriptor(process, 'execPath');
  Object.defineProperty(process, 'execPath', { value: exe, configurable: true });
  try { require('../../src/autostart').set(enabled); } finally { Object.defineProperty(process, 'execPath', original); }
}
const program = (folder = dir, mode = 0o755) => {
  fs.mkdirSync(folder, { recursive: true });
  fs.chmodSync(folder, mode);
  const file = path.join(folder, 'ojnablick-bin');
  fs.writeFileSync(file, '');
  return file;
};

test('start at login writes an entry for the app, and switching it off removes it', { skip }, () => {
  const exe = program();
  setWith(exe);
  assert.match(entry(), /^\[Desktop Entry\]\nType=Application\nName=Öjnablick\nExec=/);
  assert.equal(exec(), `"${exe}"`);
  setWith(exe, false);
  assert.equal(entry(), null);
});

test('an AppImage is started through its file, not its temporary mount', { skip }, () => {
  process.env.APPIMAGE = program(path.join(dir, 'Apps'));
  setWith('/tmp/.mount_abc/ojnablick');
  assert.equal(exec(), `"${process.env.APPIMAGE}"`);
});

test('run from source, the app folder is passed along, and special characters are quoted', { skip }, () => {
  const exe = program(path.join(dir, 'with "quote" $and space'));
  electron.app.isPackaged = false;
  fs.mkdirSync(path.join(dir, 'app'));
  setWith(exe);
  assert.equal(exec(), `"${exe.replace(/(["$])/g, '\\$1')}" "${path.join(dir, 'app')}"`);
});

test('the entry names the real file behind a symbolic link', { skip }, () => {
  const exe = program();
  fs.symlinkSync(exe, path.join(dir, 'link'));
  setWith(path.join(dir, 'link'));
  assert.equal(exec(), `"${exe}"`);
});

test('no entry for a program another user could replace', { skip }, () => {
  const stale = program();
  setWith(stale);
  assert.ok(entry());
  for (const exe of [
    path.join(os.tmpdir(), 'ojnablick-bin'),                    // shared temporary folder
    program(path.join(dir, 'open-to-all'), 0o777),              // folder writable by everyone
    path.join(dir, 'missing'),                                  // cannot be checked
  ]) {
    setWith(exe);
    assert.equal(entry(), null, exe);
    setWith(stale);
  }
});

test('the tests themselves never register a login item', { skip }, () => {
  process.env.OJNABLICK_NO_AUTOSTART = '1';
  setWith(program());
  assert.equal(entry(), null);
});

test('the shortcut pipe: every write triggers, and closing removes it', { skip }, async () => {
  const trigger = require('../../src/trigger');
  process.env.OJNABLICK_TRIGGER = path.join(dir, 'hotkey');
  fs.writeFileSync(process.env.OJNABLICK_TRIGGER, 'left behind by a crash');
  let count = 0;
  const pipe = trigger.listen(() => { count += 1; });
  try {
    assert.equal(pipe.file, process.env.OJNABLICK_TRIGGER);
    const st = fs.statSync(pipe.file);
    assert.ok(st.isFIFO());
    assert.equal(st.mode & 0o777, 0o600, 'only this user can trigger');
    for (let i = 0; i < 3; i++) {
      require('child_process').execFileSync('sh', ['-c', 'f=$1; [ -p "$f" ] && echo 1 1<> "$f"', 'sh', pipe.file]);   // as the desktop shortcut does
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(count, 3);
  } finally { pipe.close(); delete process.env.OJNABLICK_TRIGGER; }
  assert.equal(fs.existsSync(path.join(dir, 'hotkey')), false);
});
