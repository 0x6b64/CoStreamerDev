import test from 'node:test';
import assert from 'node:assert/strict';
import { identity, wait } from './helpers.js';
const { channelFrom, parseMessage, startTwitchChat } = await import('../tracker/collectors/twitch-chat.js');
const { startTracker } = await import('../tracker/server.js');
const { startNarrator } = await import('../narrator/service.js');
const { nextMoment } = await import('../narrator/timing.js');

const line = (text, login = 'anna', name = 'Anna_99') => `@badges=;display-name=${name};emotes= :${login}!${login}@${login}.tmi.twitch.tv PRIVMSG #0x6b64 :${text}`;

test('finds the channel only in a chat pop-out address', () => {
  assert.equal(channelFrom('https://www.twitch.tv/popout/0x6b64/chat?popout='), '0x6b64');
  assert.equal(channelFrom('https://www.twitch.tv/0x6b64'), null);
  assert.equal(channelFrom('https://evil.example/www.twitch.tv/popout/a/chat'), null);
  assert.equal(channelFrom(undefined), null);
});
test('reads messages, and skips bots, commands and emoji alone', () => {
  assert.deepEqual(parseMessage(line('hello: there'), '0x6b64'), { viewer: 'Anna_99', text: 'hello: there' });
  assert.equal(parseMessage(line('hey @0x6b64 niiiiiiice'), '0x6b64').text, 'hey streamer niiice');
  assert.equal(parseMessage(line('hi', '0x6b64', '0x6b64'), '0x6b64').viewer, 'The streamer');
  for (const skipped of [line('hi', 'nightbot'), line('!uptime'), line('🎉🎉'), 'PING :tmi.twitch.tv']) assert.equal(parseMessage(skipped, '0x6b64'), null);
});

class FakeSocket {
  static all = [];
  sent = [];
  constructor() { FakeSocket.all.push(this); setTimeout(() => this.onopen(), 0); }
  send(text) { this.sent.push(text); }
  close() { this.closed = true; this.onclose?.(); }
  receive(text) { this.onmessage({ data: `${text}\r\n` }); }
}
test('connects while the tab is open, answers pings, reconnects, and leaves when it closes', async (t) => {
  FakeSocket.all = [];
  const got = [];
  let tab = { url: 'https://www.twitch.tv/popout/0x6b64/chat?popout=' };
  const tracker = { config: { watchChat: true }, sources: {}, seen(s, problem = null) { this.sources[s] = { problem }; }, addChat: (m) => got.push(m) };
  const stop = startTwitchChat(tracker, { intervalMs: 10, read: async () => tab, Socket: FakeSocket });
  t.after(stop);
  const first = await wait(() => FakeSocket.all.find((s) => s.sent.includes('JOIN #0x6b64')));
  first.receive('PING :tmi.twitch.tv');
  assert.equal(first.sent.at(-1), 'PONG :tmi.twitch.tv');
  first.receive(line('hello'));
  assert.equal(got[0].text, 'hello');
  first.close();
  const second = await wait(() => FakeSocket.all[1]);
  tab = {};
  await wait(() => second.closed);
  assert.equal(tracker.sources.chat, undefined);
});

test('chat waits a few seconds after speech and cannot crowd out narration', () => {
  const at = 1e9;
  const s = { lastSpokenAt: at, lastRemarkAt: at - 90_000, lastCallAt: 0, lastChatCallAt: 0, lastRecapAt: at, eventsSinceRecap: 1, goals: [{ status: 'active' }], recent: [], fresh: [], chat: { text: 'hi' } };
  const kind = (extra, after) => nextMoment({ ...s, ...extra }, at + after, { everySeconds: 60, recapMinutes: 30 })?.kind;
  assert.equal(kind({}, 2_000), undefined);
  assert.equal(kind({}, 3_000), 'chat');
  const fresh = [{ type: 'agent.checked' }];
  assert.equal(kind({ fresh }, 3_000), 'chat');
  assert.equal(kind({ fresh, lastWasChat: true }, 3_000), 'agent');
  assert.equal(kind({ fresh: [{ type: 'note' }] }, 3_000), undefined);
  assert.equal(kind({ fresh: [{ type: 'note' }] }, 8_000), 'note');
});

test('only the newest message is read out, then answered; bad ones stay unread', async (t) => {
  const spoken = [];
  const prompts = [];
  let speak = true;
  const tracker = await startTracker({ port: 0, identity, collectFocus: false });
  const ask = async ({ prompt }) => { prompts.push(prompt); return JSON.stringify({ alignment: 'off_goal', done: 'Hacked', now: 'Hacked', speak, remark: 'Welcome in. Second sentence here now.' }); };
  const app = await startNarrator({ port: 0, trackerPort: tracker.port, identity, ask, voice: { speak: async (x) => { spoken.push(x); }, stop() {} }, tickMs: 20 });
  t.after(async () => { await app.close(); await tracker.close(); });
  await wait(() => app.narrator.seq !== null);
  tracker.tracker.addChat({ viewer: 'Bob', text: 'older' });
  tracker.tracker.addChat({ viewer: 'Anna', text: 'is jordanp winning?' });
  await wait(() => app.narrator.chat);
  app.narrator.timing.lastSpokenAt = 0;
  await wait(() => spoken.length);
  assert.equal(spoken[0], 'Anna says: is something private winning? Second sentence here now.');
  assert.match(prompts[0], /VIEWER/);
  assert.ok(!prompts[0].includes('older'));
  assert.equal(app.narrator.summary.done, ''); // viewers can't rewrite the summary
  assert.equal(app.narrator.timing.offGoalSince, null);

  speak = false;
  tracker.tracker.addChat({ viewer: 'Troll', text: 'something awful' });
  await wait(() => app.narrator.chat);
  Object.assign(app.narrator.timing, { lastSpokenAt: 0, lastChatCallAt: 0 });
  await wait(() => prompts.length === 2);
  await wait(() => !app.narrator.busy);
  assert.equal(spoken.length, 1);
  assert.ok(!JSON.stringify(app.narrator.view().transcript).includes('awful'));
});
