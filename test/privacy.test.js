import test from 'node:test';
import assert from 'node:assert/strict';
import { identity } from './helpers.js';
const { createScrubber } = await import('../shared/privacy.js');
const scrub = createScrubber(identity, ['Project Falcon']);

test('removes names, paths and secrets', () => {
  for (const [input, leak] of [
    ['cd /Users/jordanp/work', 'jordanp'], ['ssh jordanp@host', 'jordanp'], ['mail jordan@example.com', 'jordan@'], ['by Jordan Will', 'Jordan'],
    ['export OPENAI_API_KEY=abc123', 'abc123'], ['const password = "hunter2"', 'hunter2'], ['curl -H "Authorization: Bearer abcdefgh1234"', 'abcdefgh1234'],
    ['postgres://me:pa55@db/x', 'pa55'], ['key sk-ant-api03-aaaaaaaaaaaaaa', 'api03'], ['gh --token ghx99', 'ghx99'], ['project falcon launch', 'falcon'],
    ['{"apiKey": "zzz9"}', 'zzz9'], ['ls /home/someone/x', 'someone'],
  ]) assert.ok(!scrub(input).includes(leak), `${input} -> ${scrub(input)}`);
});
test('leaves ordinary text alone', () => {
  for (const text of ['npm test -- checkout.test.js', 'this will work', 'src/tokenizer/index.ts', 'git commit -m "Add tracing"', 'const total = items.length;']) assert.equal(scrub(text), text);
});
