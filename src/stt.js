// Speech-to-text through any OpenAI-compatible /audio/transcriptions endpoint
// (OpenAI, Groq, a self-hosted Whisper server, ...).
const PRESETS = {
  local: { baseUrl: '', model: '' }, // runs on this computer; its models are listed in local-stt.js
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'whisper-1' },
};

async function transcribe({ baseUrl, model, language, apiKey }, audio) {
  if (!apiKey) throw new Error('NO_KEY');
  const form = new FormData();
  form.append('file', new Blob([audio], { type: 'audio/webm' }), 'speech.webm');
  form.append('model', model);
  form.append('response_format', 'json');
  if (language) form.append('language', language);
  const res = await fetch(baseUrl.replace(/\/+$/, '') + '/audio/transcriptions', {
    method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form,
    signal: AbortSignal.timeout(30000),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Speech service ${res.status}: ${body.slice(0, 200)}`);
  return String(JSON.parse(body).text || '').trim();
}

module.exports = { PRESETS, transcribe };
