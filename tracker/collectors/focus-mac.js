// Which app is in front on a Mac. Only Terminal, VS Code and supported
// browsers are ever named; everything else is just "another app".
import { execFile } from 'node:child_process';

const BROWSERS = {
  'com.google.Chrome': 'Google Chrome',
  'com.brave.Browser': 'Brave Browser',
  'com.microsoft.edgemac': 'Microsoft Edge',
};
const EDITORS = ['com.microsoft.VSCode', 'com.microsoft.VSCodeInsiders'];
export const OTHER = { app: 'another app' };

const SCRIPT = `
ObjC.import('AppKit');
function run(argv) {
  const browsers = JSON.parse(argv[0]);
  const watch = argv[1] === 'true';
  const id = ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier);
  const out = { id: id };
  try {
    if (id === 'com.apple.Terminal') out.tty = Application('Terminal').windows[0].selectedTab.tty();
    if (watch && browsers[id]) {
      const win = Application(browsers[id]).windows[0];
      out.mode = win.mode();
      if (out.mode === 'normal') { out.title = win.activeTab.title(); out.url = win.activeTab.url(); }
    }
  } catch (e) { out.problem = String(e.message || e); }
  return JSON.stringify(out);
}`;

/** Turns the raw reading into what may be recorded. */
export function interpret(raw, config) {
  if (raw.id === 'com.apple.Terminal') return config.watchTerminal ? { app: 'Terminal', tty: raw.tty?.replace('/dev/', '') } : OTHER;
  if (EDITORS.includes(raw.id)) return config.watchEditor ? { app: 'VS Code' } : OTHER;
  if (BROWSERS[raw.id] && config.watchBrowserTitles && raw.mode === 'normal' && raw.title) {
    let host;
    try {
      const url = new URL(raw.url);
      if (!/^https?:$/.test(url.protocol)) return OTHER;
      host = url.hostname;
    } catch { return OTHER; }
    const blocked = config.blockedSites.some((site) => host === site || host.endsWith(`.${site}`));
    return blocked ? OTHER : { app: 'Browser', title: raw.title };
  }
  return OTHER;
}

function read(watchTitles) {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', SCRIPT, JSON.stringify(BROWSERS), String(watchTitles)], { timeout: 60_000 }, (error, stdout) => {
      if (error) return reject(error);
      try { resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
    });
  });
}

export function startMacFocus(tracker, { intervalMs = 2000, readFocus = read } = {}) {
  let stopped = false;
  let last = '';
  const tick = async () => {
    if (stopped) return;
    try {
      const raw = await readFocus(tracker.config.watchBrowserTitles);
      const focus = interpret(raw, tracker.config);
      const key = JSON.stringify(focus);
      // Two matching readings in a row, so quick app switches are ignored.
      if (key === last) tracker.setFocus(focus);
      last = key;
      tracker.seen('focus', raw.problem ? 'macOS did not allow a reading. Open System Settings, Privacy & Security, Automation, and allow access to Terminal and your browser.' : null);
    } catch (error) {
      tracker.seen('focus', `Could not read the front app: ${error.message.split('\n')[0]}`);
    }
    if (!stopped) setTimeout(tick, intervalMs).unref?.();
  };
  tick();
  return () => { stopped = true; };
}
