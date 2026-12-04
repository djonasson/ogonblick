// Carrying over what the app left under its former name, Öjnablick (src/former-name.js).
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const formerName = require('../../src/former-name');

let appData, former, current;
beforeEach(() => {
  appData = fs.mkdtempSync(path.join(os.tmpdir(), 'ogonblick-former-'));
  former = path.join(appData, 'ojnablick');
  current = path.join(appData, 'ogonblick');
  fs.mkdirSync(path.join(former, 'models'), { recursive: true });
  fs.writeFileSync(path.join(former, 'settings.json'), '{"accent":"#123456"}');
  fs.mkdirSync(path.join(current, 'Crashpad'), { recursive: true });   // what Electron makes before the app runs
});
afterEach(() => { fs.chmodSync(appData, 0o755); fs.rmSync(appData, { recursive: true, force: true }); });
const lock = (target) => fs.symlinkSync(target, path.join(former, 'SingletonLock'));
const posix = { skip: process.platform === 'win32' };

test('the old data folder takes the place of the one Electron just made, with everything in it', () => {
  assert.equal(formerName.dataFolder(current), current);
  assert.equal(fs.existsSync(former), false);
  assert.equal(fs.readFileSync(path.join(current, 'settings.json'), 'utf8'), '{"accent":"#123456"}');
  assert.ok(fs.statSync(path.join(current, 'models')).isDirectory());
  assert.equal(fs.existsSync(path.join(current, 'Crashpad')), false);
});

test('a new folder that holds data is never replaced', () => {
  for (const data of ['settings.json', 'tasks.db']) {
    fs.writeFileSync(path.join(current, data), 'new');
    assert.equal(formerName.dataFolder(current), current);
    assert.equal(fs.readFileSync(path.join(current, data), 'utf8'), 'new');
    assert.ok(fs.existsSync(former));
    fs.rmSync(path.join(current, data));
  }
});

test('nothing to do on a computer that never had the old name', () => {
  fs.rmSync(former, { recursive: true });
  assert.equal(formerName.dataFolder(current), current);
  assert.ok(fs.existsSync(path.join(current, 'Crashpad')));
});

test('while the old version still runs, its folder is used where it is', posix, () => {
  lock(`${os.hostname()}-${process.pid}`);   // this very process stands in for the running old version
  assert.equal(formerName.inUse(former), true);
  assert.equal(formerName.dataFolder(current), former);
  assert.ok(fs.existsSync(path.join(former, 'settings.json')));
  fs.unlinkSync(path.join(former, 'SingletonLock'));
  lock(`${os.hostname()}-999999999`);         // left behind by a crash: no such process
  assert.equal(formerName.inUse(former), false);
  assert.equal(formerName.dataFolder(current), current);
});

test('a lock from another computer (a synced folder) does not count', posix, () => {
  lock(`some-other-host-${process.pid}`);
  assert.equal(formerName.inUse(former), false);
});

test('when the folder cannot be moved, it is used where it is', { skip: process.platform === 'win32' || process.getuid() === 0 }, () => {
  fs.chmodSync(appData, 0o555);   // nothing in this folder can be renamed
  assert.equal(formerName.dataFolder(current), former);
});
