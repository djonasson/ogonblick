const { test } = require('node:test');
const assert = require('node:assert/strict');
const { refineOnce } = require('../../src/refine-once');

function setup(opts = {}) {
  let clock = 0;
  const asked = [];
  const answers = new Map();   // raw -> 'fail' to reject
  const once = refineOnce((raw) => { asked.push(raw); return answers.get(raw) === 'fail' ? Promise.reject(new Error('CLAUDE_TIMEOUT')) : Promise.resolve({ title: raw.toUpperCase() }); },
    { now: () => clock, ...opts });
  return { once, asked, answers, tick: (ms) => { clock += ms; } };
}

test('the save after the capture form reuses the answer the form got', async () => {
  const { once, asked, tick } = setup();
  const first = once('call mum');
  tick(60_000);
  assert.equal(once('call mum'), first);
  assert.deepEqual(await first, { title: 'CALL MUM' });
  assert.deepEqual(asked, ['call mum']);
});

test('an old answer is not reused: its dates were worked out from another time', () => {
  const { once, asked, tick } = setup();
  once('call mum tomorrow');
  tick(2 * 60_000);
  once('call mum tomorrow');
  assert.deepEqual(asked, ['call mum tomorrow', 'call mum tomorrow']);
});

test('a failure is asked again', async () => {
  const { once, asked, answers } = setup();
  answers.set('x', 'fail');
  await assert.rejects(once('x'), /CLAUDE_TIMEOUT/);
  answers.delete('x');
  assert.deepEqual(await once('x'), { title: 'X' });
  assert.deepEqual(asked, ['x', 'x']);
});

test('only a few answers are kept', () => {
  const { once, asked } = setup({ max: 2 });
  once('a'); once('b'); once('c'); once('a');
  assert.deepEqual(asked, ['a', 'b', 'c', 'a']);
});
