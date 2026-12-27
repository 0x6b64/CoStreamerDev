import test from 'node:test';
import assert from 'node:assert/strict';
import { identity } from './helpers.js';
const { Tracker } = await import('../tracker/tracker.js');
const { interpret, OTHER } = await import('../tracker/collectors/focus-mac.js');
const types = (t) => t.events.map((e) => e.type);
const start = (session, prompt) => ({ hook_event_name: 'UserPromptSubmit', session_id: session, prompt });
const stop = (session, text) => ({ hook_event_name: 'Stop', session_id: session, last_assistant_message: text });

test('an agent result stays private until the person returns to that Terminal tab', () => {
  const t = new Tracker({ identity });
  t.setFocus({ app: 'Terminal', tty: 'ttys001' });
  t.agent('claude', start('a', 'Fix the flaky test'), { tty: 'ttys001', pids: [] });
  t.setFocus({ app: 'Browser', title: 'Docs' });
  t.agent('claude', stop('a', 'Fixed it'), { tty: 'ttys001', pids: [] });
  assert.ok(!types(t).includes('agent.checked'));
  assert.equal(JSON.stringify(t.state().handoffs).includes('Fixed'), false);
  t.setFocus({ app: 'Terminal', tty: 'ttys002' });
  assert.ok(!types(t).includes('agent.checked'));
  t.setFocus({ app: 'Terminal', tty: 'ttys001' });
  assert.equal(t.events.at(-1).outcome, 'Fixed it');
  assert.equal(t.state().handoffs.length, 0);
});
test('in VS Code, editing a file does not count as checking the agent', () => {
  const t = new Tracker({ identity });
  t.setFocus({ app: 'VS Code' });
  t.agent('codex', start('b', 'Write docs'), { tty: 'ttys009', pids: [50, 42] });
  t.editor({ type: 'surface', view: null, area: 'editor', shellPid: 42 });
  t.agent('codex', stop('b', 'Docs written'), { tty: 'ttys009', pids: [50, 42] });
  assert.ok(!types(t).includes('agent.checked'));
  t.editor({ type: 'surface', view: null, area: 'idle', shellPid: 42 });
  assert.ok(types(t).includes('agent.checked'));
});
test('a follow-up prompt counts as having checked', () => {
  const t = new Tracker({ identity });
  t.agent('antigravity', { hookEventName: 'PreInvocation', conversationId: 'c', lastUserInput: 'One' }, {});
  t.agent('antigravity', { hookEventName: 'PreInvocation', conversationId: 'c', lastUserInput: 'One' }, {});
  t.agent('antigravity', { hookEventName: 'Stop', conversationId: 'c' }, {});
  t.agent('antigravity', { hookEventName: 'PreInvocation', conversationId: 'c', lastUserInput: 'Two' }, {});
  assert.deepEqual(types(t), ['agent.handoff', 'agent.checked', 'agent.handoff']);
});
test('only allowed apps are named', () => {
  const c = new Tracker({ identity }).config;
  assert.deepEqual(interpret({ id: 'md.obsidian' }, c), OTHER);
  assert.deepEqual(interpret({ id: 'com.google.Chrome', mode: 'incognito' }, c), OTHER);
  assert.deepEqual(interpret({ id: 'com.google.Chrome', mode: 'normal', title: 'Inbox', url: 'https://mail.google.com/x' }, c), OTHER);
  assert.equal(interpret({ id: 'com.google.Chrome', mode: 'normal', title: 'Spans', url: 'https://opentelemetry.io/' }, c).title, 'Spans');
  assert.equal(interpret({ id: 'com.apple.Terminal', tty: '/dev/ttys003' }, c).tty, 'ttys003');
});
test('goals can be added, changed and finished at any time', () => {
  const t = new Tracker({ identity });
  const g = t.addGoal('Ship it');
  t.addGoal('Second goal');
  t.updateGoal(g.id, { text: 'Ship it today' });
  t.updateGoal(g.id, { status: 'done' });
  assert.deepEqual(types(t), ['goal.added', 'goal.added', 'goal.changed', 'goal.done']);
  assert.throws(() => t.addGoal('  '));
});
test('two sessions with long ids stay separate, and long secrets are cleaned before shortening', () => {
  const t = new Tracker({ identity: { ...identity, gitName: 'Claude Codex' } });
  t.agent('claude', start('0f8a7b6c-1111-4222-8333-abcdefabcdef', 'One'), {});
  t.agent('claude', start('0f8a7b6c-1111-4222-8333-abcdefabcde0', `${'x '.repeat(245)}sk-ant-api03-${'q'.repeat(60)}`), {});
  assert.equal(t.state().handoffs.length, 2);
  assert.equal(t.events[0].agent, 'claude');
  assert.ok(!JSON.stringify(t.events).includes('sk-'));
});
