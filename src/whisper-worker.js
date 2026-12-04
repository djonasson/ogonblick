// Runs in an Electron utility process: loads a Whisper model with transformers.js (onnxruntime)
// and transcribes 16 kHz mono PCM. Living in its own process keeps the UI responsive and lets the
// app free the model's memory (and video memory) simply by ending the process. A process serves
// one model choice: the app starts a new one when the choice changes.
const port = process.parentPort;
const gpu = require('./gpu');
let asr = null;
let ready = null;   // the model loading: shared by every request that arrives meanwhile

async function load(spec, fallback, cacheDir) {
  const { pipeline, env } = await import('@huggingface/transformers');
  env.cacheDir = cacheDir;
  if (process.env.OGONBLICK_MODELS_OFFLINE) env.allowRemoteModels = false;   // the tests never download a model
  const files = new Map(); // file -> [loaded, total]
  let lastPct = 0;
  const open = (s) => pipeline('automatic-speech-recognition', s.model, {
    device: s.device, dtype: s.dtype, revision: s.revision,
    progress_callback: (p) => {
      if (p.status !== 'progress' || !p.total) return;
      files.set(p.file, [p.loaded, p.total]);
      let loaded = 0, total = 0;
      for (const [l, t] of files.values()) { loaded += l; total += t; }
      const pct = Math.floor((loaded / total) * 100);
      if (pct > lastPct) { lastPct = pct; port.postMessage({ type: 'progress', pct }); }
    },
  });
  const useFallback = async (reason, message) => {
    port.postMessage({ type: 'fallback', reason, message });
    files.clear(); lastPct = 0;
    asr = await open(fallback);
  };
  // Only a software graphics device (the driver is not working): the GPU model would load and then
  // run on the processor, far slower than the CPU model. Not even worth trying.
  const card = spec.device === 'webgpu' && fallback ? gpu.check() : { usable: true };
  if (!card.usable) {
    await useFallback(card.reboot ? 'reboot' : 'no-gpu', `no graphics card, only ${card.devices.map((d) => d.name).join(', ') || 'nothing'}`);
  } else {
    try {
      asr = await open(spec);
    } catch (e) {
      // No usable graphics card, driver trouble, not enough video memory: use the CPU model instead.
      if (!fallback) throw e;
      await useFallback('error', String(e.message).split('\n')[0]);
    }
  }
  // One silent second through the model: on the GPU the first run compiles shaders, and that
  // wait belongs here (while the overlay opens) rather than in the first dictation.
  await asr(new Float32Array(16000), { task: 'transcribe', language: 'en' }).catch(() => {});
}

// Loads once; after a failure the next request tries again.
function loaded(msg) {
  if (!ready) {
    ready = load(msg.spec, msg.fallback, msg.cacheDir).catch((e) => {
      ready = null;
      throw new Error(`STT_MODEL:${String(e.message).split('\n')[0]}`);
    });
  }
  return ready;
}

port.on('message', async ({ data: msg }) => {
  try {
    await loaded(msg);
    if (msg.type === 'warm') return port.postMessage({ type: 'ready', id: msg.id });
    const options = { task: 'transcribe', chunk_length_s: 30 };
    if (msg.language) options.language = msg.language;
    const out = await asr(msg.pcm, options);
    port.postMessage({ type: 'result', id: msg.id, text: String(out.text || '').trim() });
  } catch (e) {
    port.postMessage({ type: 'error', id: msg.id, message: e.message });
  }
});
