// Twitch chat, for as long as its pop-out tab is open in a browser. The tab
// only says which channel; messages come from Twitch's own chat server, read
// anonymously. Reading the page itself would need a browser setting that lets
// other apps run code in every tab.
import { execFile } from 'node:child_process';

const SERVER = 'wss://irc-ws.chat.twitch.tv:443';
const SILENT_TOO_LONG = 7 * 60_000; // Twitch pings about every five minutes
const BOTS = new Set(['nightbot', 'streamelements', 'streamlabs', 'moobot', 'fossabot', 'wizebot', 'soundalerts']);
const BROWSERS = { 'com.google.Chrome': 'Google Chrome', 'com.brave.Browser': 'Brave Browser', 'com.microsoft.edgemac': 'Microsoft Edge' };

// Only a chat pop-out's address ever leaves this script. Private windows are skipped.
const SCRIPT = `
ObjC.import('AppKit');
function run(argv) {
  const browsers = JSON.parse(argv[0]);
  const out = {};
  for (const id in browsers) {
    if (!$.NSRunningApplication.runningApplicationsWithBundleIdentifier(id).count) continue;
    try {
      for (const win of Application(browsers[id]).windows()) {
        if (win.mode() !== 'normal') continue;
        const url = win.tabs.url().find((u) => /^https:\\/\\/(www\\.)?twitch\\.tv\\/popout\\/[^\\/]+\\/chat/i.test(u));
        if (url) return JSON.stringify({ url: url });
      }
    } catch (e) { out.problem = String(e.message || e); }
  }
  return JSON.stringify(out);
}`;

function readTab() {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', SCRIPT, JSON.stringify(BROWSERS)], { timeout: 60_000 }, (error, stdout) => {
      if (error) return reject(error);
      try { resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
    });
  });
}

export function channelFrom(url) {
  return url?.match(/^https:\/\/(?:www\.)?twitch\.tv\/popout\/(\w{1,25})\/chat(?:[/?#]|$)/i)?.[1].toLowerCase() ?? null;
}

/** One line from Twitch to { viewer, text }, or null if it isn't worth reading out. */
export function parseMessage(line, channel) {
  const match = line.match(/^(?:@(\S+) )?:(\w+)!\S+ PRIVMSG #(\w+) :(.*)$/);
  if (!match || match[3] !== channel) return null;
  const [, tags = '', login, , raw] = match;
  if (BOTS.has(login)) return null;
  const text = raw.replace(/^\u0001ACTION (.*)\u0001$/, '$1').replace(/[\p{Cc}\p{Cf}]/gu, '')
    // The channel is often the streamer's username, which the privacy filter would hide.
    .replace(new RegExp(`@?(?<!\\w)${channel}(?!\\w)`, 'gi'), 'streamer')
    .replace(/(.)\1{4,}/gu, '$1$1$1').trim();
  if (text.startsWith('!') || !/[\p{L}\p{N}]/u.test(text)) return null;
  const name = tags.split(';').find((t) => t.startsWith('display-name='))?.slice(13);
  return { viewer: login === channel ? 'The streamer' : name || login, text };
}

export function startTwitchChat(tracker, { intervalMs = 5000, read = readTab, Socket = WebSocket } = {}) {
  let stopped = false;
  let current = null; // { channel, socket, heardAt, joined }

  const disconnect = () => {
    const old = current;
    current = null;
    old?.socket.close();
  };
  const connect = (channel) => {
    const socket = new Socket(SERVER);
    const mine = { channel, socket, heardAt: Date.now(), joined: false };
    current = mine;
    socket.onopen = () => {
      socket.send('CAP REQ :twitch.tv/tags');
      socket.send(`NICK justinfan${10_000 + Math.floor(Math.random() * 80_000)}`);
      socket.send(`JOIN #${channel}`);
    };
    socket.onmessage = ({ data }) => {
      if (current !== mine) return;
      mine.heardAt = Date.now();
      for (const line of String(data).split('\r\n')) {
        if (line.startsWith('PING')) socket.send(line.replace('PING', 'PONG'));
        else if (/^:\S+ RECONNECT/.test(line)) disconnect();
        else if (/^:\S+ 366 /.test(line)) { mine.joined = true; tracker.seen('chat'); }
        else {
          const message = parseMessage(line, channel);
          if (message) tracker.addChat(message);
        }
      }
    };
    socket.onerror = () => {};
    // The next look at the tab connects again.
    socket.onclose = () => { if (current === mine) { current = null; tracker.seen('chat', 'Lost the connection to Twitch chat. Trying again.'); } };
  };

  const tick = async () => {
    if (stopped) return;
    try {
      if (!tracker.config.watchChat) { disconnect(); delete tracker.sources.chat; }
      else {
        const { url, problem } = await read();
        if (stopped) return;
        const channel = channelFrom(url);
        // A failed reading doesn't mean the tab was closed, so an open connection stays.
        if (!channel && problem) tracker.seen('chat', 'macOS did not allow a look at the browser tabs. Open System Settings, Privacy & Security, Automation, and allow access to your browser.');
        else {
          if (current && (current.channel !== channel || Date.now() - current.heardAt > SILENT_TOO_LONG)) disconnect();
          if (!channel) delete tracker.sources.chat;
          else if (!current) connect(channel);
          else if (current.joined) tracker.seen('chat');
        }
      }
    } catch (error) {
      tracker.seen('chat', `Could not look for the chat tab: ${error.message.split('\n')[0]}`);
    }
    if (!stopped) setTimeout(tick, intervalMs).unref?.();
  };
  tick();
  return () => { stopped = true; disconnect(); };
}
