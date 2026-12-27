import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
const { withAgentHooks, withAntigravityHooks, withShellLine, hookCommand } = await import('../scripts/setup.js');
test('setup keeps existing settings, can run twice, and can be undone', () => {
  const mine = { model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'ding' }] }] } };
  const command = hookCommand('/h', 'claude');
  const twice = withAgentHooks(withAgentHooks(mine, command), command);
  assert.equal(twice.hooks.Stop.length, 2);
  assert.equal(twice.hooks.UserPromptSubmit.length, 1);
  assert.deepEqual(withAgentHooks(twice, null), mine);
  assert.deepEqual(withAntigravityHooks(withAntigravityHooks({ a: 1 }, command), null), { a: 1 });
  const rc = 'alias x=y\n';
  assert.equal(withShellLine(withShellLine(withShellLine(rc, 'source a'), 'source a'), null), rc);
});
