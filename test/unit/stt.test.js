const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const stt = require('../../src/stt');

const realFetch = global.fetch;
afterEach(() => { global.fetch = realFetch; });
const reply = (status, body) => ({ ok: status < 400, status, text: async () => body });

test('presets: local needs no server, the cloud ones name theirs', () => {
  assert.deepEqual(stt.PRESETS.local, { baseUrl: '', model: '' });
  for (const name of ['groq', 'openai']) {
    assert.match(stt.PRESETS[name].baseUrl, /^https:\/\//);
    assert.ok(stt.PRESETS[name].model);
  }
});

test('without a key nothing is sent', async () => {
  global.fetch = () => assert.fail('must not call the service');
  await assert.rejects(stt.transcribe({ baseUrl: 'https://x/v1', model: 'm', apiKey: '' }, Buffer.from('a')), /NO_KEY/);
});

test('sends the recording, model, language and key to the transcription endpoint', async () => {
  let seen;
  global.fetch = async (url, init) => { seen = { url, init }; return reply(200, JSON.stringify({ text: '  hello world \n' })); };
  const text = await stt.transcribe({ baseUrl: 'https://speech.example/v1//', model: 'whisper-x', language: 'it', apiKey: 'secret' }, Buffer.from('audio'));
  assert.equal(text, 'hello world');
  assert.equal(seen.url, 'https://speech.example/v1/audio/transcriptions');
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.headers.Authorization, 'Bearer secret');
  const form = seen.init.body;
  assert.deepEqual([form.get('model'), form.get('language'), form.get('response_format')], ['whisper-x', 'it', 'json']);
  assert.equal(form.get('file').name, 'speech.webm');
  assert.equal(await form.get('file').text(), 'audio');
});

test('no language set: the service detects it', async () => {
  let form;
  global.fetch = async (_url, init) => { form = init.body; return reply(200, '{}'); };
  assert.equal(await stt.transcribe({ baseUrl: 'https://x', model: 'm', apiKey: 'k' }, Buffer.from('a')), '');
  assert.equal(form.has('language'), false);
});

test('an error from the service is reported with its status', async () => {
  global.fetch = async () => reply(401, 'bad key');
  await assert.rejects(stt.transcribe({ baseUrl: 'https://x', model: 'm', apiKey: 'k' }, Buffer.from('a')), /STT_HTTP:401 bad key/);
});

test('no connection, or no answer in time, is reported as such; plain http is refused', async () => {
  global.fetch = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
  await assert.rejects(stt.transcribe({ baseUrl: 'https://x', model: 'm', apiKey: 'k' }, Buffer.from('a')), /^Error: STT_NETWORK:ENOTFOUND$/);
  global.fetch = async () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); };
  await assert.rejects(stt.transcribe({ baseUrl: 'https://x', model: 'm', apiKey: 'k' }, Buffer.from('a')), /^Error: STT_TIMEOUT$/);
  global.fetch = () => assert.fail('must not send the key unencrypted');
  await assert.rejects(stt.transcribe({ baseUrl: 'http://speech.example.com', model: 'm', apiKey: 'k' }, Buffer.from('a')), /URL_INSECURE/);
});
