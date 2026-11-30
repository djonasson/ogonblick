// Local Whisper check: `npx electron scripts/stt-test.js <16kHz-mono-16bit.wav> [fast|accurate] [cache-dir]`
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const localStt = require('../src/local-stt');

app.whenReady().then(async () => {
  try {
    const wav = fs.readFileSync(process.argv[2]);
    const dataAt = wav.indexOf('data') + 8;
    const samples = new Int16Array(wav.buffer, wav.byteOffset + dataAt, (wav.length - dataAt) >> 1);
    const pcm = Float32Array.from(samples, (s) => s / 32768);
    localStt.configure({
      quality: process.argv[3] || 'fast',
      onFallback: (why) => console.log('FELL BACK to the fast model:', why),
      cacheDir: process.argv[4] || path.join(os.tmpdir(), 'ojnablick-models'),
      onProgress: (pct) => { if (pct % 25 === 0) console.log(`download ${pct}%`); },
    });
    let t = Date.now();
    await localStt.warmUp();
    console.log(`model ready in ${Date.now() - t} ms`);
    for (let i = 0; i < 3; i++) {
      t = Date.now();
      const text = await localStt.transcribe(pcm);
      console.log(`${(pcm.length / 16000).toFixed(1)} s of audio -> ${Date.now() - t} ms: "${text}"`);
    }
  } catch (e) { console.log('ERROR', e.stack); }
  localStt.stop();
  app.exit(0);
});
