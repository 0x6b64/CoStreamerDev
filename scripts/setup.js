// Connects the tracker to zsh, VS Code and your coding agents. Asks before each change.
//   npm run setup               connect
//   npm run setup -- --remove   undo everything
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getToken, homeDir } from '../shared/home.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARK = '# stream-narrator';

const readJson = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`${file} isn't valid JSON, so I left it alone`);
  }
};
function save(file, text) {
  // Follow links, so that a dotfiles setup isn't replaced by a plain file.
  const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
  if (fs.existsSync(target)) fs.copyFileSync(target, `${target}.before-stream-narrator`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
}

export const hookCommand = (home, agent) => `sh '${path.join(home, 'hooks/agent.sh')}' ${agent}`;
const isOurs = (handler) => typeof handler?.command === 'string' && /hooks\/agent\.sh' (claude|codex|antigravity)$/.test(handler.command);

/** Claude Code and Codex share this format. Other people's hooks are kept. */
export function withAgentHooks(settings, command) {
  const next = structuredClone(settings);
  next.hooks ??= {};
  for (const event of ['UserPromptSubmit', 'Stop']) {
    const groups = (next.hooks[event] || []).map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !isOurs(h)) })).filter((g) => g.hooks.length);
    if (command) groups.push({ hooks: [{ type: 'command', command, timeout: 5 }] });
    if (groups.length) next.hooks[event] = groups; else delete next.hooks[event];
  }
  if (!Object.keys(next.hooks).length) delete next.hooks;
  return next;
}

export function withAntigravityHooks(settings, command) {
  const next = structuredClone(settings);
  delete next['stream-narrator'];
  if (command) {
    const handler = [{ type: 'command', command, timeout: 5 }];
    next['stream-narrator'] = { PreInvocation: handler, Stop: handler };
  }
  return next;
}

export function withShellLine(text, line) {
  const kept = text.split('\n').filter((l) => !l.endsWith(MARK)).join('\n');
  return line ? `${kept.replace(/\n*$/, '')}\n${line} ${MARK}\n` : kept;
}

function codeCommand() {
  const candidates = ['code', '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
    path.join(os.homedir(), 'Applications/Visual Studio Code.app/Contents/Resources/app/bin/code')];
  return candidates.find((c) => { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } });
}

async function main() {
  const remove = process.argv.includes('--remove');
  const home = homeDir();
  getToken();
  const hooks = path.join(home, 'hooks');
  if (!remove) {
    fs.mkdirSync(hooks, { recursive: true });
    for (const name of ['agent.sh', 'shell.zsh']) fs.copyFileSync(path.join(ROOT, 'tracker/hooks', name), path.join(hooks, name));
  }
  const user = os.homedir();
  const zshrc = path.join(process.env.ZDOTDIR || user, '.zshrc');
  const claude = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(user, '.claude'), 'settings.json');
  const codex = path.join(process.env.CODEX_HOME || path.join(user, '.codex'), 'hooks.json');
  const agy = path.join(user, '.gemini/config/hooks.json');
  const json = (file, change) => () => save(file, `${JSON.stringify(change(readJson(file)), null, 2)}\n`);
  const command = (agent) => (remove ? null : hookCommand(home, agent));

  const steps = [
    ['Terminal', `one line in ${zshrc}`, () => save(zshrc, withShellLine(fs.existsSync(zshrc) ? fs.readFileSync(zshrc, 'utf8') : '', remove ? null : `source '${path.join(hooks, 'shell.zsh')}'`))],
    ['VS Code', 'a small extension', () => {
      const code = codeCommand();
      if (!code) throw new Error(`VS Code wasn't found. In VS Code, run "Extensions: Install from VSIX" and pick vscode-extension/stream-narrator.vsix`);
      execFileSync(code, remove ? ['--uninstall-extension', 'stream-narrator.stream-narrator'] : ['--install-extension', path.join(ROOT, 'vscode-extension/stream-narrator.vsix'), '--force'], { stdio: 'inherit' });
    }],
    ['Claude Code', `two hooks in ${claude}`, json(claude, (s) => withAgentHooks(s, command('claude')))],
    ['Codex', `two hooks in ${codex}`, json(codex, (s) => withAgentHooks(s, command('codex')))],
    ['Antigravity', `two hooks in ${agy}`, json(agy, (s) => withAntigravityHooks(s, command('antigravity')))],
  ];

  const rl = createInterface({ input: process.stdin });
  const answers = rl[Symbol.asyncIterator]();
  console.log(remove ? 'This removes the narrator from:\n' : 'This connects the narrator to your tools. Changed files are backed up first.\n');
  for (const [name, what, apply] of steps) {
    process.stdout.write(`${remove ? 'Disconnect' : 'Connect'} ${name}? (${what}) [Y/n] `);
    const answer = ((await answers.next()).value ?? 'n').trim().toLowerCase();
    if (answer && !answer.startsWith('y')) { console.log('  Skipped'); continue; }
    try { apply(); console.log('  Done'); } catch (error) { console.log(`  Not done: ${error.message}`); }
  }
  rl.close();
  console.log(remove
    ? `\nDisconnected. Your goals, settings and logs are still in ${home}. Delete that folder to remove them.`
    : '\nNext: open a new Terminal tab, reload VS Code, and restart any running agents.\nCodex also needs you to run /hooks once and trust the new hooks.\nThen run: npm start');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
