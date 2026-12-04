// The local speech module's plumbing (src/local-stt.js), against a stand-in for Electron's
// utility process: requests and answers, process restarts, timeouts, and the model cache.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { EventEmitter } = require('events');
const Module = require('module');

const forks = [];
class FakeProcess extends EventEmitter {
  constructor(env) { super(); this.env = env; this.sent = []; this.killed = false; }
  postMessage(msg) { this.sent.push(msg); }
  kill() { this.killed = true; }   // the real 'exit' event comes later
  answer(i, reply) { this.emit('message', { id: this.sent[i].id, ...reply }); }
}
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { utilityProcess: { fork: (_file, _args, o) => { const p = new FakeProcess(o.env); forks.push(p); return p; } } };
  return realLoad.call(this, request, ...rest);
};
const stt = require('../../src/local-stt');
Module._load = realLoad;

let cache, fallbacks;
beforeEach(() => {
  cache = fs.mkdtempSync(path.join(os.tmpdir(), 'ogonblick-models-'));
  fallbacks = [];
  forks.length = 0;
  stt.configure({ quality: 'fast', cacheDir: cache, env: { ONLY: 'this' }, onFallback: (r) => fallbacks.push(r) });
});
afterEach(() => { stt.stop(); fs.rmSync(cache, { recursive: true, force: true }); });

test('a request goes to the speech process with the pinned model, and its answer comes back', async () => {
  const text = stt.transcribe(new Float32Array(4), 'it');
  const [proc] = forks;
  assert.deepEqual(proc.env, { ONLY: 'this' }, 'the process gets the environment it was given');
  const msg = proc.sent[0];
  assert.deepEqual([msg.type, msg.language, msg.spec, msg.fallback, msg.cacheDir], ['transcribe', 'it', stt.MODELS.fast, null, cache]);
  assert.match(msg.spec.revision, /^[0-9a-f]{40}$/);
  proc.answer(0, { type: 'result', text: 'hello' });
  assert.equal(await text, 'hello');
  assert.deepEqual(fallbacks, [null], 'a new process starts with no fallback known');
});

test('the accurate model brings the fast one along as its fallback', () => {
  stt.configure({ quality: 'accurate' });
  stt.warmUp();
  assert.deepEqual([forks[0].sent[0].spec, forks[0].sent[0].fallback], [stt.MODELS.accurate, stt.MODELS.fast]);
});

test('errors come back as errors; a process that ends fails only its own requests', async () => {
  const first = stt.transcribe(new Float32Array(1));
  forks[0].answer(0, { type: 'error', message: 'STT_MODEL:offline' });
  await assert.rejects(first, /STT_MODEL:offline/);
  const lost = stt.transcribe(new Float32Array(1));
  stt.stop();                                  // a model change or the idle timer
  const next = stt.transcribe(new Float32Array(1));
  forks[0].emit('exit');                       // the old process's exit arrives only now
  await assert.rejects(lost, /^Error: STT_STOPPED$/);
  forks[1].answer(0, { type: 'result', text: 'still fine' });
  assert.equal(await next, 'still fine');
  assert.equal(forks[0].killed, true);
});

test('a transcription without an answer in time fails, and the stuck process is replaced', { timeout: 10000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const text = stt.transcribe(new Float32Array(1));
  t.mock.timers.tick(2 * 60_000);
  await assert.rejects(text, /^Error: STT_TIMEOUT$/);
  assert.equal(forks[0].killed, true);
});

test('models downloaded without a pinned commit are taken over when they are from it', () => {
  const spec = stt.MODELS.fast, dir = path.join(cache, spec.model);
  const put = (f, when) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), f); if (when) fs.utimesSync(path.join(dir, f), when, when); };
  put('config.json'); put('onnx/encoder_model_quantized.onnx');
  assert.equal(stt.adoptUnpinned(cache, spec), true);
  assert.equal(fs.readFileSync(path.join(dir, spec.revision, 'onnx', 'encoder_model_quantized.onnx'), 'utf8'), 'onnx/encoder_model_quantized.onnx');
  assert.equal(fs.existsSync(path.join(dir, 'config.json')), false);
  assert.equal(stt.adoptUnpinned(cache, spec), false, 'once is enough');

  const big = stt.MODELS.accurate, bigDir = path.join(cache, big.model);
  fs.mkdirSync(path.join(bigDir, 'onnx'), { recursive: true });
  fs.writeFileSync(path.join(bigDir, 'config.json'), '');
  fs.writeFileSync(path.join(bigDir, 'onnx', 'old.onnx'), '');
  fs.utimesSync(path.join(bigDir, 'onnx', 'old.onnx'), new Date('2024-01-01'), new Date('2024-01-01'));
  assert.equal(stt.adoptUnpinned(cache, big), false, 'a file older than the pinned commit may be from before it: downloaded again');
  assert.equal(fs.existsSync(path.join(bigDir, big.revision)), false);
  assert.equal(stt.adoptUnpinned(path.join(cache, 'none'), spec), false, 'nothing downloaded yet: nothing to do');
});
