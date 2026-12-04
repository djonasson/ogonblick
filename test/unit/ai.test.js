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
  await assert.rejects(ai.refine('CLAUDE-GARBAGE'), /CLAUDE_BAD_ANSWER/);
  ai.configure({ bin: path.join(dir, 'no-such-claude') });
  await assert.rejects(ai.refine('anything'), /CLAUDE_MISSING/);
  ai.configure({ bin: path.join(__dirname, '..', 'fake-claude.js') });
});

test('no answer in time, or an exit without one, is reported with what the CLI said', { skip }, async () => {
  ai.configure({ timeoutMs: 500 });
  try {
    await assert.rejects(ai.refine('CLAUDE-HANG'), /^Error: CLAUDE_TIMEOUT$/);
    await assert.rejects(ai.refine('CLAUDE-EXIT'), /^Error: CLAUDE_EXITED:Not logged in$/);
  } finally { ai.configure({ timeoutMs: 60000 }); }
});

test('the CLI is found where installers put it, also when PATH lacks the folder', () => {
  const files = new Set();
  const exists = (f) => files.has(f);
  const find = (platform, env) => ai.findClaude('claude', { platform, env, exists });
  assert.equal(find('linux', { PATH: '/usr/bin', HOME: '/home/u' }), null);
  files.add('/home/u/.local/bin/claude');
  assert.deepEqual(find('linux', { PATH: '/usr/bin', HOME: '/home/u' }), { command: '/home/u/.local/bin/claude', args: [] });
  files.add('/usr/bin/claude');
  assert.equal(find('linux', { PATH: '/usr/bin', HOME: '/home/u' }).command, '/usr/bin/claude', 'PATH comes first');
  assert.deepEqual(ai.findClaude('/opt/x/claude', { exists }), { command: '/opt/x/claude', args: [] }, 'a full path is used as given');

  const env = { Path: 'C:\\Windows;C:\\Program Files\\nodejs', USERPROFILE: 'C:\\Users\\u', APPDATA: 'C:\\Users\\u\\AppData\\Roaming' };
  files.add('C:\\Users\\u\\AppData\\Roaming\\npm\\claude.cmd');
  assert.equal(find('win32', env), null, 'claude.cmd alone cannot be started without a shell');
  files.add('C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js');
  files.add('C:\\Program Files\\nodejs\\node.exe');
  assert.deepEqual(find('win32', env), { command: 'C:\\Program Files\\nodejs\\node.exe', args: ['C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js'] }, 'so its script runs with node');
  files.add('C:\\Users\\u\\.local\\bin\\claude.exe');
  assert.deepEqual(find('win32', env), { command: 'C:\\Users\\u\\.local\\bin\\claude.exe', args: [] }, 'the native install is preferred');
});
