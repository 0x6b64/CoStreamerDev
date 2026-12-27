// Every model is one function: ({ system, prompt, config, signal }) => text.
// To add another, write that function and list it here and in config.js.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run, splitCommand } from '../run.js';

async function claude({ system, prompt, config, signal }) {
  // Safe mode and an empty tool list: no hooks, plugins, files or commands.
  return run('claude', ['-p', '--safe-mode', '--tools', '', '--strict-mcp-config', '--no-session-persistence',
    '--model', config.modelName || 'haiku', '--system-prompt', system], { input: prompt, signal });
}

async function codex({ system, prompt, config, signal }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'narrator-codex-'));
  const file = path.join(dir, 'reply.txt');
  try {
    await run('codex', ['exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '--disable', 'hooks', '--disable', 'shell_tool',
      ...(config.modelName ? ['--model', config.modelName] : []), '--output-last-message', file, '-'], { input: `${system}\n\n${prompt}`, signal });
    return await fs.readFile(file, 'utf8');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function agy({ system, prompt, config, signal }) {
  return run('agy', ['-p', `${system}\n\n${prompt}`, '--mode', 'plan', '--disable-slash-commands',
    ...(config.modelName ? ['--model', config.modelName] : [])], { signal });
}

/** Anything that speaks the OpenAI chat format: Groq, Gemini, Ollama, LM Studio. */
async function http({ system, prompt, config, signal }) {
  if (!config.modelName) throw new Error('Enter a model name');
  const key = config.modelKeyVariable && process.env[config.modelKeyVariable];
  if (config.modelKeyVariable && !key) throw new Error(`${config.modelKeyVariable} isn't set. Set it in Terminal, then start the app again from there`);
  const response = await fetch(`${config.modelUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) },
    body: JSON.stringify({ model: config.modelName, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }),
    signal: AbortSignal.any([AbortSignal.timeout(90_000), ...(signal ? [signal] : [])]),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`The model server answered ${response.status}: ${text.slice(0, 200)}`);
  const reply = JSON.parse(text).choices?.[0]?.message?.content;
  if (!reply) throw new Error('The model server sent an empty reply');
  return reply;
}

async function command({ system, prompt, config, signal }) {
  const [program, ...args] = splitCommand(config.modelCommand);
  if (!program) throw new Error('Enter a command that reads the prompt and prints a reply');
  return run(program, args, { input: `${system}\n\n${prompt}`, signal });
}

const models = { claude, codex, agy, http, command };
export const ask = (request) => models[request.config.model](request);
