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
