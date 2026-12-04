// The overlay's speech checks (ui/speech.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const speech = require('../../ui/speech');
const { RATE } = speech;

// Steady noise, optionally with syllable-like bursts (speech rises and falls).
function audio(seconds, { noise = 0.002, bursts = 0 } = {}) {
  const s = new Float32Array(Math.round(seconds * RATE));
  let seed = 1;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  for (let i = 0; i < s.length; i++) {
    const t = i / RATE;
    const burst = bursts && Math.sin(2 * Math.PI * 4 * t) > 0.3 ? bursts * Math.sin(2 * Math.PI * 220 * t) : 0;
    s[i] = noise * rand() * 2 + burst;
  }
  return s;
}

test('speech is told from silence and steady noise, however loud the microphone', () => {
  assert.equal(speech.hasSpeech(audio(2, { bursts: 0.1 })), true);
  assert.equal(speech.hasSpeech(audio(2, { noise: 0.0001, bursts: 0.005 })), true, 'a quiet microphone');
  assert.equal(speech.hasSpeech(audio(2)), false, 'steady noise');
  assert.equal(speech.hasSpeech(audio(2, { noise: 0.05 })), false, 'loud steady noise (a fan close by)');
  assert.equal(speech.hasSpeech(new Float32Array(2 * RATE)), false, 'nothing at all');
  assert.equal(speech.hasSpeech(audio(0.5, { bursts: 0.1 })), false, 'too short to be speech');
});

test('a level set in Settings replaces the automatic check', () => {
  const quietVoice = audio(2, { noise: 0.0001, bursts: 0.005 });
  assert.equal(speech.hasSpeech(quietVoice, 0.01), false);
  assert.equal(speech.hasSpeech(audio(2, { noise: 0.02 }), 0.01), true, 'anything louder counts, even steady');
});

test('the end of a recording is judged against the whole', () => {
  const whole = audio(3, { bursts: 0.1 });
  assert.equal(speech.tailHasSpeech(whole.subarray(RATE), whole), true);
  const trailing = new Float32Array(whole.length + RATE);
  trailing.set(whole);
  assert.equal(speech.tailHasSpeech(trailing.subarray(whole.length), trailing), false, 'silence after speaking');
  assert.equal(speech.tailHasSpeech(whole.subarray(0, 10), whole), false, 'too little to judge');
});

test('phrases speech models make up from noise are recognised, in either language', () => {
  for (const t of ['Thank you.', ' thanks for watching! ', 'Grazie mille.', 'Sottotitoli creati dalla comunità Amara.org']) assert.equal(speech.isPhantom(t), true, t);
  for (const t of ['Thank you note for Anna', 'Call the dentist']) assert.equal(speech.isPhantom(t), false, t);
});

test('the sensitivity slider and the level match, and calibration lands between noise and voice', () => {
  assert.ok(Math.abs(speech.sliderToLevel(1) - speech.LEVEL_MAX) < 1e-12);
  assert.ok(Math.abs(speech.sliderToLevel(100) - speech.LEVEL_MIN) < 1e-12);
  for (const s of [1, 25, 50, 99, 100]) assert.equal(speech.levelToSlider(speech.sliderToLevel(s)), s);
  const level = speech.calibratedLevel(0.001, 0.04);
  assert.ok(level > 0.001 && level < 0.04);
  assert.equal(speech.calibratedLevel(0.01, 0.015), 0, 'a voice that hardly stands out cannot be calibrated');
});
