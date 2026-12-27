// The whole thing, through its real local APIs, with a stand-in model and voice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { identity, wait } from './helpers.js';
const { getToken } = await import('../shared/home.js');
const { startTracker } = await import('../tracker/server.js');
const { startNarrator } = await import('../narrator/service.js');

test('goal in, remark out, then pause', async (t) => {
  const prompts = [];
  const spoken = [];
  const tracker = await startTracker({ port: 0, identity, collectFocus: false });
  const voice = { speak: async (x) => { spoken.push(x); }, stop() {} };
  const ask = async ({ prompt }) => { prompts.push(prompt); return JSON.stringify({ alignment: 'on_goal', done: 'Nothing yet', now: 'Starting', speak: true, remark: 'jordanp begins.' }); };
  const app = await startNarrator({ port: 0, trackerPort: tracker.port, identity, ask, voice, tickMs: 20 });
  t.after(async () => { await app.close(); await tracker.close(); });
  app.narrator.timing.lastSpokenAt = 0;
  const base = `http://127.0.0.1:${app.port}`;
  const headers = { 'x-narrator-token': getToken(), 'content-type': 'application/json' };
  const post = (url, body, h = headers) => fetch(base + url, { method: 'POST', headers: h, body: JSON.stringify(body) });

  assert.equal((await post('/api/goals', { text: 'x' }, { 'content-type': 'application/json' })).status, 401);
  assert.equal((await post('/api/goals', { text: 'Add tracing to checkout' })).status, 200);
  await wait(() => spoken.length);
  assert.match(prompts[0], /Add tracing to checkout/);
  assert.equal(spoken[0], 'something private begins.');
  assert.match(await (await fetch(`${base}/widget`)).text(), /transcript/);

  await post('/api/pause', { paused: true });
  await post('/api/notes', { text: 'secret plan' });
  await post('/api/pause', { paused: false });
  assert.ok(!JSON.stringify(app.narrator.events).includes('secret plan'));
});
