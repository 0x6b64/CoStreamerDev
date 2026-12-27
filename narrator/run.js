import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Splits "say -v 'Good News'" into its parts. No shell is involved. */
export function splitCommand(text) {
  return [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

/** Models run here, in an empty folder, so there is no project for them to look at. */
export function emptyFolder() {
  const dir = path.join(os.tmpdir(), 'stream-narrator-empty');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function run(command, args, { input = '', timeoutMs = 90_000, signal } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: emptyFolder(), signal, timeout: timeoutMs, stdio: ['pipe', 'pipe', 'pipe'],
      // Tells our own hooks to ignore this run, or the narrator would narrate itself.
      env: { ...process.env, NARRATOR_INTERNAL: '1' },
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.stdin.on('error', () => {});
    child.on('error', (error) => reject(error.code === 'ENOENT' ? new Error(`"${command}" isn't installed, or can't be found from here`) : error));
    child.on('close', (code, killed) => {
      if (code === 0) resolve(out);
      else if (killed) reject(new Error(`"${command}" took too long and was stopped`));
      else reject(new Error(`"${command}" failed: ${(err.trim() || out.trim() || `exit code ${code}`).slice(-300)}`));
    });
    child.stdin.end(input);
  });
}
