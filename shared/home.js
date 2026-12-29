// Everything the tool stores lives in one private folder outside the repository.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export const TRACKER_PORT = Number(process.env.NARRATOR_TRACKER_PORT) || 47800;
export const APP_PORT = Number(process.env.NARRATOR_APP_PORT) || 47801;
export const CAMERA_URL = process.env.NARRATOR_CAMERA_URL || 'http://localhost:8001';

export function homeDir() {
  const dir = process.env.NARRATOR_HOME || path.join(os.homedir(), '.stream-narrator');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** Shared secret, so that web pages open in a browser can't feed the narrator. */
export function getToken() {
  const file = path.join(homeDir(), 'auth-header');
  const read = () => fs.readFileSync(file, 'utf8').trim().split(': ')[1];
  try {
    const token = read();
    if (token) return token;
  } catch { /* first run */ }
  const token = randomBytes(24).toString('hex');
  // Written as a full header line so that curl can read it with -H @file.
  fs.writeFileSync(file, `X-Narrator-Token: ${token}\n`, { mode: 0o600 });
  return token;
}

/** Small JSON file with defaults, written atomically. */
export function jsonStore(name, defaults) {
  const file = path.join(homeDir(), name);
  let value = structuredClone(defaults);
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    value = Array.isArray(defaults) ? saved : { ...value, ...saved };
  } catch (error) {
    if (error.code !== 'ENOENT') {
      fs.copyFileSync(file, `${file}.unreadable`);
      console.error(`${name} could not be read. Using defaults; the old file is kept as ${name}.unreadable`);
    }
  }
  return {
    get: () => value,
    set(next) {
      value = next;
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), { mode: 0o600 });
      fs.renameSync(`${file}.tmp`, file);
      return value;
    },
  };
}

/** Append-only log, one file per run. Files older than `keepDays` are deleted. */
export function sessionLog(folder, keepDays = 7) {
  const dir = path.join(homeDir(), folder);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (name.endsWith('.jsonl') && Date.now() - fs.statSync(file).mtimeMs > keepDays * 864e5) fs.unlinkSync(file);
  }
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
  return { file, write: (entry) => fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 }) };
}
