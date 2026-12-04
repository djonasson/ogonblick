// Local speech-to-text: owns the Whisper utility process.
const { utilityProcess } = require('electron');
const fs = require('fs');
const path = require('path');

// Keep the model loaded this long after the overlay closes, so the next dictation starts at once;
// after that its memory is freed. Reloading costs a few seconds on the first dictation.
const IDLE_MS = 10 * 60_000;

// The local models to choose from in Settings.
//  fast:     small model on the CPU. Works on any PC, about 80 MB to download; mishears more.
//  accurate: large model on the graphics card through WebGPU. About 800 MB to download and
//            1.5-2 GB of video memory; on a mid-range GPU it is as quick as `fast` and far more
//            accurate. Falls back to `fast` when the PC has no usable graphics card.
// Each model is pinned to a commit of its repository, so what is downloaded can never change under
// the app. pinnedAt: when that commit was made (files downloaded since then are from it).
const MODELS = {
  fast: { model: 'Xenova/whisper-base', revision: '64da57285918e20ea79ea5c88eed7197933abaa8', pinnedAt: '2025-12-16T18:47:26Z', device: 'cpu', dtype: 'q8' },
  accurate: { model: 'onnx-community/whisper-large-v3-turbo', revision: '360ebcde2559d60bb474678be3c1de9ef347d01a', pinnedAt: '2025-03-06T17:18:13Z', device: 'webgpu', dtype: 'fp16' },
};
const TRANSCRIBE_TIMEOUT_MS = 2 * 60_000;   // far beyond any dictation; a stuck engine is restarted

let child = null, nextId = 1, idleTimer = null;
let opts = { quality: 'fast', cacheDir: '', env: process.env, onProgress: () => {}, onFallback: () => {} };

function configure(o) {
  const changed = o.quality && o.quality !== opts.quality;
  opts = { ...opts, ...o };
  if (!MODELS[opts.quality]) opts.quality = 'fast';
  if (changed) stop();
}

// Versions before 0.1.5 downloaded the models without a pinned commit, into <model>/ instead of
// <model>/<revision>/. Those files are taken over when they were downloaded after the pinned commit
// was made, which makes them that commit; older ones are left to be downloaded again.
function adoptUnpinned(cacheDir, { model, revision, pinnedAt }) {
  const dir = path.join(cacheDir, model), target = path.join(dir, revision);
  if (!fs.existsSync(dir) || fs.existsSync(target)) return false;
  const files = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (!rel && /^[0-9a-f]{40}$/.test(e.name)) continue;   // another pinned revision
      const r = path.join(rel, e.name);
      if (e.isDirectory()) walk(path.join(d, e.name), r); else files.push(r);
    }
  };
  walk(dir, '');
  if (!files.length || files.some((f) => fs.statSync(path.join(dir, f)).mtimeMs < Date.parse(pinnedAt))) return false;
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(target, f)), { recursive: true });
    fs.renameSync(path.join(dir, f), path.join(target, f));
  }
  return true;
}

// Every process has its own requests: when one ends, only its own are rejected, never those
// already sent to the process that replaced it.
function start() {
  clearTimeout(idleTimer);
  if (child) return;
  opts.onFallback(null);
  const proc = child = utilityProcess.fork(path.join(__dirname, 'whisper-worker.js'), [], { serviceName: 'Ögonblick speech', env: opts.env });
  proc.pending = new Map();
  proc.on('message', (msg) => {
    if (msg.type === 'progress') return opts.onProgress(msg.pct);
    if (msg.type === 'fallback') return opts.onFallback(msg.reason, msg.message);
    const p = proc.pending.get(msg.id);
    if (!p) return;
    proc.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.type === 'error') p.reject(new Error(msg.message)); else p.resolve(msg.text ?? '');
  });
  proc.on('exit', () => {
    if (child === proc) child = null;
    for (const p of proc.pending.values()) { clearTimeout(p.timer); p.reject(new Error('STT_STOPPED')); }
    proc.pending.clear();
  });
}

function send(msg, timeoutMs = 0) {
  const spec = MODELS[opts.quality], fallback = spec === MODELS.fast ? null : MODELS.fast;
  for (const s of [spec, fallback].filter(Boolean)) {
    try { adoptUnpinned(opts.cacheDir, s); } catch (e) { console.warn('Speech model cache:', e.message); }
  }
  start();
  const proc = child;
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = timeoutMs && setTimeout(() => { proc.pending.delete(id); reject(new Error('STT_TIMEOUT')); if (child === proc) stop(); }, timeoutMs);
    proc.pending.set(id, { resolve, reject, timer });
    proc.postMessage({ ...msg, id, spec, fallback, cacheDir: opts.cacheDir });
  });
}

// Loads (and on first use downloads) the model so the first dictation is fast.
const warmUp = () => send({ type: 'warm' }).catch((e) => console.warn('Speech model:', e.message));
const transcribe = (pcm, language) => send({ type: 'transcribe', pcm, language }, TRANSCRIBE_TIMEOUT_MS);
function stop() { clearTimeout(idleTimer); if (child) { child.kill(); child = null; opts.onFallback(null); } }
function stopWhenIdle() { clearTimeout(idleTimer); idleTimer = setTimeout(stop, IDLE_MS); }

module.exports = { MODELS, configure, warmUp, transcribe, stop, stopWhenIdle, adoptUnpinned };
