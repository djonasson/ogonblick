// Speech checks used by the overlay (app.js), kept free of the page so the unit tests can load
// them too (test/unit/speech.test.js). In the page this defines the global `Speech`.
(function (root) {
  // Speech models invent text ("Thank you.") when given silence, background noise or a fraction of
  // a second of audio, so a recording is only transcribed when it actually looks like speech.
  //
  // The check does not depend on how loud the microphone is: speech rises and falls from one
  // instant to the next, while silence and steady noise (fans, hum) stay flat. Audio is cut into
  // 20 ms frames, and the loud frames must clearly stand out from the quiet ones.
  const RATE = 16000;
  const MIN_SPEECH_SECONDS = 0.8;
  const SILENCE_FLOOR = 0.0008;   // below this the microphone delivered nothing at all
  const MIN_CONTRAST = 3;         // loud frames at least this many times the quiet ones

  function levels(samples) {
    const frame = RATE / 50, rms = [];
    for (let start = 0; start + frame <= samples.length; start += frame) {
      let sum = 0;
      for (let i = start; i < start + frame; i++) sum += samples[i] * samples[i];
      rms.push(Math.sqrt(sum / frame));
    }
    rms.sort((x, y) => x - y);
    const at = (q) => rms[Math.min(rms.length - 1, Math.floor(rms.length * q))] || 0;
    return { loud: at(0.95), quiet: at(0.1) };
  }

  // micLevel: a sensitivity set or calibrated in Settings, a plain level (quieter is not speech);
  // 0 = automatic.
  function hasSpeech(samples, micLevel = 0) {
    if (samples.length < MIN_SPEECH_SECONDS * RATE) return false;
    const { loud, quiet } = levels(samples);
    if (micLevel > 0) return loud >= micLevel;
    return loud >= SILENCE_FLOOR && loud >= MIN_CONTRAST * quiet;
  }

  // Was anything said in `tail`, judged against the level of the whole recording?
  function tailHasSpeech(tail, whole) {
    return tail.length >= RATE / 50 && levels(tail).loud >= 0.3 * levels(whole).loud;
  }

  // What speech models most often make up. A transcript that is nothing but one of these is dropped.
  const PHANTOM_PHRASES = new Set(['thank you', 'thanks', 'thank you very much', 'thanks for watching', 'thank you for watching',
    'you', 'bye', 'bye bye', 'okay', 'the end', 'grazie', 'grazie mille', 'grazie a tutti', 'ciao', 'sottotitoli e revisione a cura di qtss',
    'sottotitoli creati dalla comunita amara org']);
  const isPhantom = (text) => PHANTOM_PHRASES.has(text.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim());

  // The sensitivity slider (1-100) shows the level on a logarithmic scale: right = more sensitive.
  const LEVEL_MIN = 0.0005, LEVEL_MAX = 0.05;
  const sliderToLevel = (s) => LEVEL_MAX * Math.pow(LEVEL_MIN / LEVEL_MAX, (s - 1) / 99);
  const levelToSlider = (l) => Math.round(1 + 99 * Math.log(l / LEVEL_MAX) / Math.log(LEVEL_MIN / LEVEL_MAX));

  // Calibration: the level between the room's noise and the user's voice (both "loud frame"
  // levels), or 0 when the voice does not stand out clearly enough to tell them apart.
  function calibratedLevel(noise, voice) {
    if (voice < Math.max(noise * 2.5, LEVEL_MIN)) return 0;
    return Math.sqrt(Math.max(noise, LEVEL_MIN / 2) * voice);
  }

  const api = { RATE, levels, hasSpeech, tailHasSpeech, isPhantom, LEVEL_MIN, LEVEL_MAX, sliderToLevel, levelToSlider, calibratedLevel };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Speech = api;
})(this);
