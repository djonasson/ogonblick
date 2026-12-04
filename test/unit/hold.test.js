const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const hold = require('../../src/hold');

// Drives watchRepeats with a fake clock: `at` lists when the desktop triggers the app again.
function run(at, { holdMs = 200, until = 5000 } = {}) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const events = [];
  const w = hold.watchRepeats({ holdMs, onHeld: () => events.push(`held@${Date.now()}`), onRelease: () => events.push(`release@${Date.now()}`) });
  let now = 0;
  const advanceTo = (t) => { for (; now < t; now += 10) mock.timers.tick(10); };   // small steps keep the fake clock exact
  for (const t of at) { advanceTo(t); w.ping(); }
  advanceTo(until);
  mock.timers.reset();
  return events;
}
const repeats = (from, to, every = 30) => Array.from({ length: Math.floor((to - from) / every) + 1 }, (_, i) => from + i * every);

test('a short press: no repeat ever comes, so it ends without recording', () => {
  assert.deepEqual(run([]), ['release@1200']);
});

test('holding: recording starts once repeats prove the keys are down, and ends when they stop', () => {
  // press at 0, auto-repeat starts after 500 ms and comes every 30 ms until 2000
  assert.deepEqual(run(repeats(500, 2000)), ['held@530', 'release@2300']);
});

test('recording waits for the configured hold time', () => {
  assert.deepEqual(run(repeats(250, 2000), { holdMs: 1000 }), ['held@1000', 'release@2290']);
});

test('released before the hold time: never starts recording', () => {
  assert.deepEqual(run(repeats(250, 600), { holdMs: 1000 }), ['release@880']);
});

test('a second separate press is not mistaken for auto-repeat', () => {
  assert.deepEqual(run([400, 800]), ['release@1200']);
});

test('cancel stops everything', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const events = [];
  const w = hold.watchRepeats({ holdMs: 200, onHeld: () => events.push('held'), onRelease: () => events.push('release') });
  w.cancel();
  mock.timers.tick(5000);
  mock.timers.reset();
  assert.deepEqual(events, []);
});

test('native key polling exists on Windows only', { skip: process.platform === 'win32' }, () => {
  assert.equal(hold.watchRelease('Ctrl+Shift+Space', () => {}), null);
});

test('a shortcut is turned into the keys to watch', () => {
  assert.deepEqual(hold.toVks('Ctrl+Shift+Space'), [0x11, 0x10, 0x20]);
  assert.deepEqual(hold.toVks('CommandOrControl+Alt+J'), [0x11, 0x12, 0x4a]);
  assert.deepEqual(hold.toVks('Super+F12'), [0x5b, 0x7b]);
  assert.deepEqual(hold.toVks('Ctrl+Plus'), [0x11], 'a key it does not know is left out');
});

test('the release of any key of the shortcut ends the hold', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const down = new Set([0x11, 0x10, 0x20]);
  hold.setKeyState((vk) => down.has(vk));
  try {
    let released = 0;
    const cancel = hold.watchRelease('Ctrl+Shift+Space', () => released++);
    assert.equal(typeof cancel, 'function');
    t.mock.timers.tick(100);
    assert.equal(released, 0);
    down.delete(0x10);
    t.mock.timers.tick(30);
    t.mock.timers.tick(100);
    assert.equal(released, 1, 'once');
    hold.setKeyState(null);
    assert.equal(hold.watchRelease('Ctrl+Shift+Space', () => {}), null, 'without a keyboard to read, the page watches instead');
  } finally { hold.setKeyState(null); }
});
