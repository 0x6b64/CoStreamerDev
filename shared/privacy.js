// Removes names and secrets. Runs when an event is recorded, and again on
// everything the narrator is about to say.
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /^\s*[A-Za-z0-9+/]{60,}={0,2}\s*$/gm,
  /\b(sk|pk|rk)[-_][A-Za-z0-9_-]{12,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\b(AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bgsk_[A-Za-z0-9]{20,}/g,
  /\bxox[a-z]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+)?/g,
];
const ASSIGNED = /((?:[A-Za-z0-9_-]*)(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|credential)[A-Za-z0-9_-]*["']?\s*(?:=|:)\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi;
const FLAGGED = /(--(?:password|token|secret|api-key|key)[= ])("[^"]*"|'[^']*'|\S+)/gi;
const COMMON_NAMES = new Set(['admin', 'user', 'root', 'dev', 'test', 'home', 'code', 'mac', 'me', 'guest']);

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function gitValue(key) {
  try {
    return execFileSync('git', ['config', '--global', key], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return ''; }
}

export function localIdentity() {
  return { username: os.userInfo().username, home: os.homedir(), gitName: gitValue('user.name'), gitEmail: gitValue('user.email') };
}

export function createScrubber(identity = localIdentity(), hiddenWords = []) {
  const words = [];
  const add = (word, flags = 'gi') => {
    if (word && word.length >= 3 && !COMMON_NAMES.has(word.toLowerCase())) {
      words.push(new RegExp(`(?<![A-Za-z0-9])${escape(word)}(?![A-Za-z0-9])`, flags));
    }
  };
  add(identity.gitEmail);
  add(identity.gitName);
  // First and last names only when capitalised, so that "mark" or "will" survive.
  for (const part of (identity.gitName || '').split(/\s+/)) if (/^\p{Lu}/u.test(part)) add(part, 'g');
  add(identity.username);
  for (const word of hiddenWords) if (word.trim()) words.push(new RegExp(escape(word.trim()), 'gi'));

  return function scrub(value) {
    if (Array.isArray(value)) return value.map(scrub);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v)]));
    if (typeof value !== 'string') return value;
    let text = value;
    if (identity.home) text = text.replaceAll(identity.home, '~');
    text = text.replace(/\/(Users|home)\/[^/\s"']+/g, '~');
    for (const pattern of SECRETS) text = text.replace(pattern, '[secret]');
    text = text.replace(ASSIGNED, '$1[secret]').replace(FLAGGED, '$1[secret]');
    text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, '$1 [secret]');
    text = text.replace(/:\/\/[^/\s:@]+:[^/\s@]+@/g, '://[secret]@');
    text = text.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]');
    text = text.replace(/\b(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[A-Za-z])[A-Za-z0-9+_-]{32,}\b/g, '[secret]');
    for (const word of words) text = text.replace(word, '[hidden]');
    return text;
  };
}
