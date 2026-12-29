// Speech from a local Voicebox server (https://github.com/jamiepine/voicebox).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run } from './run.js';

async function call(url, options, signal) {
  let response;
  try {
    response = await fetch(url, { ...options, signal });
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw new Error(`Voicebox can't be reached at ${new URL(url).origin}. Is it running?`, { cause: error });
  }
  if (!response.ok) throw new Error(`Voicebox answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  return response;
}

/** Returns WAV audio. /speak isn't used: Voicebox itself would play it, and pausing couldn't silence it. */
export async function generate(text, config, signal) {
  const base = config.voiceboxUrl.replace(/\/+$/, '');
  if (!URL.canParse(base)) throw new Error('Enter the Voicebox address, such as http://127.0.0.1:17493');
  const limited = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  const wanted = config.voiceboxProfile.toLowerCase();
  const profiles = await (await call(`${base}/profiles`, {}, limited)).json();
  const profile = profiles.find((p) => p.id === config.voiceboxProfile) || profiles.find((p) => p.name.toLowerCase() === wanted);
  if (!profile) throw new Error(`Voicebox has no profile called "${config.voiceboxProfile}"`);
  const response = await call(`${base}/generate/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    // Without engine: null, Voicebox uses its general default instead of the profile's own engine.
    body: JSON.stringify({ profile_id: profile.id, text, language: 'en', engine: null }),
  }, limited);
  return Buffer.from(await response.arrayBuffer());
}

/** Resolves when the audio ends. */
export async function play(audio, signal) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'narrator-voice-'));
  try {
    const file = path.join(dir, 'speech.wav');
    await fs.writeFile(file, audio);
    await run('afplay', [file], { signal, timeoutMs: 180_000 });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export async function speakWithVoicebox(text, config, signal, player = play) {
  const audio = await generate(text, config, signal);
  signal.throwIfAborted();
  await player(audio, signal);
}
