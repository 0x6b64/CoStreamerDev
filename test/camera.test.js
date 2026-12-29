import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { identity, wait } from './helpers.js';
const { cameraTask, cameraTasks } = await import('../narrator/camera.js');
const { nextMoment } = await import('../narrator/timing.js');
const { ask: askModel } = await import('../narrator/models/index.js');
const { startTracker } = await import('../tracker/server.js');
const { startNarrator } = await import('../narrator/service.js');

test('only goals that start with "camera:" use the camera', () => {
  assert.equal(cameraTask('camera: practice cursive'), 'practice cursive');
  assert.equal(cameraTask(' Camera : juggle'), 'juggle');
  assert.equal(cameraTask('Fix the camera: it is blurry'), null);
  assert.equal(cameraTask('camera:  '), null);
  assert.deepEqual(cameraTasks([{ status: 'paused', text: 'camera: a' }, { status: 'active', text: 'camera: b' }]), ['b']);
});

test('looks on the interval without any events, and stops with the goal', () => {
  const at = 1e9;
  const s = { lastSpokenAt: at, lastRemarkAt: at, lastCallAt: at, lastChatCallAt: 0, lastRecapAt: at, eventsSinceRecap: 0, fresh: [], recent: [] };
  const moment = (status, after) => nextMoment({ ...s, goals: [{ status, text: 'camera: practice cursive' }] }, at + after, { everySeconds: 150, recapMinutes: 30 });
  assert.equal(moment('active', 149_000), null);
  assert.deepEqual(moment('active', 150_000), { kind: 'camera', must: false });
  assert.equal(moment('active', 240_000).must, true);
  assert.equal(moment('paused', 240_000), null);
});

async function start(t, camera, reply = {}) {
  const asked = [];
  const tracker = await startTracker({ port: 0, identity, collectFocus: false });
  for (const goal of tracker.tracker.goals) tracker.tracker.removeGoal(goal.id);
  const ask = async (request) => { asked.push(request); return JSON.stringify({ alignment: 'on_goal', done: 'One row', now: 'Writing', speak: true, remark: 'That loop has ambitions.', ...reply }); };
  const app = await startNarrator({ port: 0, trackerPort: tracker.port, identity, ask, camera, voice: { speak: async () => {}, stop() {} }, tickMs: 10 });
  t.after(async () => { await app.close(); await tracker.close(); });
  await wait(() => app.narrator.seq !== null);
  const due = () => Object.assign(app.narrator.timing, { lastSpokenAt: 0, lastRemarkAt: 0, lastCallAt: 0 });
  return { asked, due, tracker: tracker.tracker, narrator: app.narrator };
}

test('compares with the last picture, and keeps pictures out of the log', async (t) => {
  let n = 0;
  const { asked, due, tracker, narrator } = await start(t, async () => `PICTURE${++n}`);
  tracker.addGoal('camera: practice cursive');
  due();
  await wait(() => asked.length === 1 && !narrator.busy);
  assert.deepEqual(asked[0].images, ['PICTURE1']);
  assert.match(asked[0].prompt, /practice cursive \(in the real world/);
  due();
  await wait(() => asked.length === 2 && !narrator.busy);
  assert.deepEqual(asked[1].images, ['PICTURE1', 'PICTURE2']);
  assert.match(asked[1].prompt, /Time to look at the camera/);
  assert.equal(narrator.view().sources.camera.problem, null);
  assert.ok(!fs.readFileSync(narrator.log.file, 'utf8').includes('PICTURE'));
  assert.ok(!JSON.stringify(narrator.view()).includes('PICTURE'));
  narrator.setPaused(true);
  assert.equal(narrator.picture, null);
});

test('without a camera it stays quiet, says why, and never calls it drifting', async (t) => {
  const { asked, due, tracker, narrator } = await start(t, async () => { throw new Error('Is it running?'); }, { alignment: 'off_goal' });
  tracker.addGoal('camera: practice cursive');
  due();
  await wait(() => asked.length === 1 && !narrator.busy); // the new goal is still announced
  assert.match(asked[0].prompt, /can't see the camera/);
  assert.equal(narrator.timing.offGoalSince, null);
  due();
  await wait(() => narrator.timing.lastCallAt > 0 && !narrator.busy);
  assert.equal(asked.length, 1);
  assert.equal(narrator.view().sources.camera.problem, 'Is it running?');
});

test('pausing stops a picture that is being taken', async (t) => {
  let signal;
  const { asked, due, tracker, narrator } = await start(t, (o) => new Promise((_, reject) => { signal = o.signal; signal.addEventListener('abort', () => reject(new Error('Paused'))); }));
  tracker.addGoal('camera: practice cursive');
  due();
  await wait(() => signal);
  narrator.setPaused(true);
  await wait(() => !narrator.busy);
  assert.ok(signal.aborted);
  assert.equal(asked.length, 0);
  assert.equal(narrator.problem, null);
});

test('ordinary goals never open the camera', async (t) => {
  let looked = 0;
  const { asked, due, tracker, narrator } = await start(t, async () => { looked += 1; return 'P'; });
  tracker.addGoal('Fix the login bug');
  due();
  await wait(() => asked.length === 1 && !narrator.busy);
  assert.equal(looked, 0);
  assert.deepEqual(asked[0].images, []);
  assert.ok(!asked[0].prompt.includes('CAMERA'));
});

test('model servers get pictures in the OpenAI format', async (t) => {
  let sent;
  const server = http.createServer(async (req, res) => {
    sent = JSON.parse((await req.toArray()).join(''));
    res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const config = { model: 'http', modelName: 'm', modelUrl: `http://127.0.0.1:${server.address().port}`, modelKeyVariable: '' };
  await askModel({ system: 's', prompt: 'p', images: ['QUJD'], config });
  assert.equal(sent.messages[1].content[0].image_url.url, 'data:image/jpeg;base64,QUJD');
  await askModel({ system: 's', prompt: 'p', config });
  assert.equal(sent.messages[1].content, 'p');
});
