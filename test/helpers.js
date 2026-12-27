import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.NARRATOR_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'narrator-test-'));
export const identity = { username: 'jordanp', home: '/Users/jordanp', gitName: 'Jordan Will', gitEmail: 'jordan@example.com' };
export const wait = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await check(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error('Timed out waiting');
};
