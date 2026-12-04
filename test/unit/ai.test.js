// The Claude Code integration, against a stand-in CLI (test/fake-claude.js).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const ai = require('../../src/ai');

const skip = process.platform === 'win32';   // the stand-in is started through its #! line
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogonblick-ai-'));
const logFile = path.join(dir, 'log');
const log = () => fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
before(() => { process.env.FAKE_CLAUDE_LOG = logFile; ai.configure({ bin: path.join(__dirname, '..', 'fake-claude.js'), model: 'haiku', cwd: dir }); });
after(() => { ai.coolDown(); fs.rmSync(dir, { recursive: true, force: true }); });

test('refine turns dictated text into a task', { skip }, async () => {
  const r = await ai.refine('uh call the supplier tomorrow before noon, it is urgent');
  assert.equal(r.title, 'Call the supplier tomorrow before noon, it is urgent');
  assert.equal(r.priority, 1);
  assert.match(r.due, /^\d{4}-\d{2}-\d{2}T12:00$/);
  assert.ok(r.reason);
});

test('the CLI runs without tools, and the input is passed as data with the current time', { skip }, async () => {
  fs.rmSync(logFile, { force: true });
  await ai.refine('water the plants someday');
  const [start, request] = log();
  const arg = (name) => start.args[start.args.indexOf(name) + 1];
  assert.equal(arg('--tools'), '', 'dictated text must not be able to trigger actions');
  assert.equal(arg('--model'), 'haiku');
  assert.ok(start.args.includes('--no-session-persistence'));
  assert.match(request.prompt, /^MODE: REFINE\nNOW: \d{4}-\d{2}-\d{2}T\d{2}:\d{2} \(\w+\)\n<input>\nwater the plants someday\n<\/input>$/);
});

test('odd answers are brought back into range', { skip }, async () => {
  const r = await ai.refine('CLAUDE-ODD please');
  assert.deepEqual([r.title, r.priority, r.due], ['CLAUDE-ODD please', 3, null]);
  assert.equal(r.reason.length, 200);
});

test('elaborate returns the steps', { skip }, async () => {
  fs.rmSync(logFile, { force: true });
  assert.equal(await ai.elaborate('Plan the trip', ''), '- First step\n- Second step\n- Third step');
  assert.match(log()[1].prompt, /^MODE: ELABORATE\n<input>\nTask: Plan the trip\nExisting notes: \(none\)\n<\/input>$/);
});

test('a pre-warmed process is used for the next request, and only once', { skip }, async () => {
  fs.rmSync(logFile, { force: true });
  ai.warmUp();
  ai.warmUp();
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(log().length, 1, 'one process is waiting');
  await ai.refine('first');
  await ai.refine('second');
  assert.equal(log().filter((e) => e.args).length, 2, 'the second request starts its own process');
  ai.warmUp();
  ai.coolDown();
});

test('failures are reported, not swallowed', { skip }, async () => {
  await assert.rejects(ai.refine('CLAUDE-ERROR'), /Simulated failure/);
  await assert.rejects(ai.refine('CLAUDE-GARBAGE'), /Unexpected answer from Claude/);
  ai.configure({ bin: path.join(dir, 'no-such-claude') });
  await assert.rejects(ai.refine('anything'), /Claude Code CLI not found on PATH/);
  ai.configure({ bin: path.join(__dirname, '..', 'fake-claude.js') });
});
