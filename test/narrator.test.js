import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
const { nextMoment, sameFailure } = await import('../narrator/timing.js');
const { buildPrompt, parseReply, oneSentence } = await import('../narrator/prompt.js');
const MIN = 60_000;
const settings = { everySeconds: 150, recapMinutes: 30 };
const at = 100 * MIN;
const base = { lastSpokenAt: at, lastCallAt: at, lastRecapAt: at, eventsSinceRecap: 1, offGoalSince: null, teasedAt: null, askedAt: null, filledQuiet: false, fresh: [], recent: [], goals: [{ status: 'active', text: 'x' }] };
const kind = (s, after) => nextMoment({ ...base, ...s }, at + after, settings)?.kind;
const save = { type: 'editor.save', file: 'a.js' };

test('ordinary work waits for the interval; replies come quickly', () => {
  assert.equal(kind({ fresh: [save] }, 100_000), undefined);
  assert.equal(kind({ fresh: [save] }, 151_000), 'steady');
  assert.equal(kind({ fresh: [{ type: 'note' }] }, 9_000), 'note');
  assert.equal(kind({ fresh: [{ type: 'agent.checked' }] }, 61_000), 'agent');
});
test('silence is filled once', () => {
  assert.equal(kind({}, 4 * MIN), 'quiet');
  assert.equal(kind({ filledQuiet: true }, 9 * MIN), undefined);
});
test('drift: tease after ten minutes, ask later, then drop it', () => {
  assert.equal(kind({ offGoalSince: at - 7 * MIN, fresh: [save] }, 2 * MIN), undefined);
  assert.equal(kind({ offGoalSince: at - 9 * MIN }, 2 * MIN), 'drift.tease');
  assert.equal(kind({ offGoalSince: at - 20 * MIN, teasedAt: at - 4 * MIN }, 2 * MIN), 'drift.ask');
  assert.equal(kind({ offGoalSince: at - 20 * MIN, teasedAt: at - 9 * MIN, askedAt: at }, 2 * MIN), undefined);
});
test('recap every thirty minutes', () => assert.equal(kind({ lastRecapAt: at - 29 * MIN, fresh: [save] }, 61_000), 'recap'));
test('counts repeated failures of one command', () => {
  const run = (command, exitCode) => ({ type: 'command.finished', command, exitCode });
  assert.equal(sameFailure([run('t', 0), run('t', 1), run('ls', 0), run('t', 1), run('t', 1)]), 3);
  assert.equal(sameFailure([run('t', 1), run('t', 0)]), 0);
});
test('the prompt stays within its budget and keeps the newest events', () => {
  const events = Array.from({ length: 100 }, (_, i) => ({ type: 'editor.save', file: `file${i}.js`, added: 3, removed: 1, lines: ['x'.repeat(100)], at }));
  const args = { moment: { kind: 'steady' }, goals: base.goals, handoffs: [], events, fresh: events.slice(-1), remarks: ['old'], summary: {}, history: [], now: at };
  const small = buildPrompt({ ...args, size: 'small' });
  assert.ok(small.length < 500 * 4);
  assert.ok(small.includes('file99.js') && !small.includes('file0.js'));
  assert.ok(buildPrompt({ ...args, size: 'large' }).length > small.length);
});
test('reads replies wrapped in extra text, and respects silence', () => {
  assert.equal(parseReply('Sure!\n```json\n{"speak":true,"remark":"Hi","alignment":"on_goal"}\n```').remark, 'Hi');
  assert.equal(parseReply('{"speak":false,"remark":"Hi"}').remark, '');
  assert.throws(() => parseReply('no'));
});
test('remarks are one sentence of at most twenty words', () => {
  assert.equal(oneSentence('They opened config.js again. It did not help.'), 'They opened config.js again.');
  assert.equal(oneSentence('Oh no. The tests failed a third time! Sad.'), 'The tests failed a third time!');
  assert.equal(oneSentence('Hi'), 'Hi');
  assert.equal(oneSentence(''), '');
  const word = (n) => Array(n).fill('word').join(' ');
  assert.equal(oneSentence(`${word(20)}.`), `${word(20)}.`);
  assert.equal(oneSentence(`${word(12)}, ${word(15)}.`), `${word(12)}.`);
  assert.equal(oneSentence(word(30)), `${word(20)}.`);
});
