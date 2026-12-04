// Speech-to-text through any OpenAI-compatible /audio/transcriptions endpoint
// (OpenAI, Groq, a self-hosted Whisper server, ...).
const PRESETS = {
  local: { baseUrl: '', model: '' }, // runs on this computer; its models are listed in local-stt.js
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'whisper-1' },
};

async function transcribe({ baseUrl, model, language, apiKey }, audio) {
  if (!apiKey) throw new Error('NO_KEY');
  if (require('./settings').checkServiceUrl(baseUrl)) throw new Error('URL_INSECURE');   // checked on save too
  const form = new FormData();
  form.append('file', new Blob([audio], { type: 'audio/webm' }), 'speech.webm');
  form.append('model', model);
  form.append('response_format', 'json');
  if (language) form.append('language', language);
  let res, body;
  try {
    res = await fetch(baseUrl.replace(/\/+$/, '') + '/audio/transcriptions', {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form,
      signal: AbortSignal.timeout(30000),
    });
    body = await res.text();
  } catch (e) { throw new Error(e.name === 'TimeoutError' ? 'STT_TIMEOUT' : `STT_NETWORK:${e.cause?.code || e.message}`); }
  // Codes, translated by the overlay: STT_HTTP:<status> <what the service said>
  if (!res.ok) throw new Error(`STT_HTTP:${res.status} ${body.slice(0, 200)}`);
  return String(JSON.parse(body).text || '').trim();
}

module.exports = { PRESETS, transcribe };
