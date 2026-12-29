import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import './helpers.js';
import { wait } from './helpers.js';
const { Voice } = await import('../narrator/voice.js');
const { speakWithVoicebox } = await import('../narrator/voicebox.js');

async function fakeVoicebox(t, { hang = false } = {}) {
  const got = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.url === '/profiles') return res.end(JSON.stringify([{ id: 'p0', name: 'other' }, { id: 'p1', name: 'Vivian' }]));
      got.push({ url: req.url, ...JSON.parse(body) });
      if (!hang) res.end('RIFFaudio');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { got, config: { voice: 'voicebox', voiceboxUrl: `http://127.0.0.1:${server.address().port}/`, voiceboxProfile: 'vivian' } };
}
const signal = () => new AbortController().signal;

test('voicebox finds the profile by name and plays the audio it returns', async (t) => {
  const { got, config } = await fakeVoicebox(t);
  const played = [];
  await speakWithVoicebox('Hello', config, signal(), async (audio) => { played.push(audio.toString()); });
  assert.deepEqual(got, [{ url: '/generate/stream', profile_id: 'p1', text: 'Hello', language: 'en', engine: null }]);
  assert.deepEqual(played, ['RIFFaudio']);
});
test('voicebox explains an unknown profile and a server that is not running', async (t) => {
  const { config } = await fakeVoicebox(t);
  await assert.rejects(speakWithVoicebox('Hi', { ...config, voiceboxProfile: 'nobody' }, signal()), /no profile called "nobody"/);
  await assert.rejects(speakWithVoicebox('Hi', { ...config, voiceboxUrl: 'http://127.0.0.1:1' }, signal()), /Is it running/);
});
test('stopping while voicebox is generating is quiet and immediate', async (t) => {
  const { got, config } = await fakeVoicebox(t, { hang: true });
  const voice = new Voice(() => config);
  const speaking = voice.speak('Hello');
  await wait(() => got.length);
  voice.stop();
  await speaking;
});
