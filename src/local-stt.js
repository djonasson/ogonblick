// Local speech-to-text: owns the Whisper utility process.
const { utilityProcess } = require('electron');
const path = require('path');

// Keep the model loaded this long after the overlay closes, so the next dictation starts at once;
// after that its memory is freed. Reloading costs a few seconds on the first dictation.
const IDLE_MS = 10 * 60_000;

// The local models to choose from in Settings.
//  fast:     small model on the CPU. Works on any PC, about 80 MB to download; mishears more.
//  accurate: large model on the graphics card through WebGPU. About 800 MB to download and
//            1.5-2 GB of video memory; on a mid-range GPU it is as quick as `fast` and far more
//            accurate. Falls back to `fast` when the PC has no usable graphics card.
const MODELS = {
  fast: { model: 'Xenova/whisper-base', device: 'cpu', dtype: 'q8' },
  accurate: { model: 'onnx-community/whisper-large-v3-turbo', device: 'webgpu', dtype: 'fp16' },
};

let child = null, nextId = 1, idleTimer = null;
const pending = new Map();
let opts = { quality: 'fast', cacheDir: '', onProgress: () => {}, onFallback: () => {} };

function configure(o) {
  const changed = o.quality && o.quality !== opts.quality;
  opts = { ...opts, ...o };
  if (!MODELS[opts.quality]) opts.quality = 'fast';
  if (changed) stop();
}

function start() {
  clearTimeout(idleTimer);
  if (child) return;
  opts.onFallback(null);
  const proc = child = utilityProcess.fork(path.join(__dirname, 'whisper-worker.js'), [], { serviceName: 'Ögonblick speech' });
  proc.on('message', (msg) => {
    if (msg.type === 'progress') return opts.onProgress(msg.pct);
    if (msg.type === 'fallback') return opts.onFallback(msg.reason, msg.message);
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.type === 'error') p.reject(new Error(msg.message)); else p.resolve(msg.text ?? '');
  });
  proc.on('exit', () => {
    if (child === proc) child = null;
    for (const p of pending.values()) p.reject(new Error('Speech engine stopped'));
    pending.clear();
  });
}

function send(msg) {
  start();
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    const spec = MODELS[opts.quality];
    child.postMessage({ ...msg, id, spec, fallback: spec === MODELS.fast ? null : MODELS.fast, cacheDir: opts.cacheDir });
  });
}

// Loads (and on first use downloads) the model so the first dictation is fast.
const warmUp = () => send({ type: 'warm' }).catch((e) => console.warn('Speech model:', e.message));
const transcribe = (pcm, language) => send({ type: 'transcribe', pcm, language });
function stop() { clearTimeout(idleTimer); if (child) { child.kill(); child = null; opts.onFallback(null); } }
function stopWhenIdle() { clearTimeout(idleTimer); idleTimer = setTimeout(stop, IDLE_MS); }

module.exports = { MODELS, configure, warmUp, transcribe, stop, stopWhenIdle };
