// The tracker's local API. Run it alone with `npm run tracker`, or let the app start it.
import { pathToFileURL } from 'node:url';
import { getToken, TRACKER_PORT } from '../shared/home.js';
import { serve } from '../shared/http.js';
import { Tracker } from './tracker.js';
import { startMacFocus } from './collectors/focus-mac.js';
import { startTwitchChat } from './collectors/twitch-chat.js';

export async function startTracker({ port = TRACKER_PORT, identity, collectFocus = true } = {}) {
  const tracker = new Tracker({ identity });
  const routes = {
    'GET /v1/state': { handler: () => tracker.state() },
    'GET /v1/events': { handler: ({ query }) => tracker.after(Number(query.get('after')) || 0) },
    'PATCH /v1/config': { handler: ({ body }) => tracker.updateConfig(body) },
    'POST /v1/goals': { handler: ({ body }) => tracker.addGoal(body?.text ?? '') },
    'PATCH /v1/goals/:id': { handler: ({ params, body }) => tracker.updateGoal(params.id, body) },
    'DELETE /v1/goals/:id': { handler: ({ params }) => { tracker.removeGoal(params.id); return {}; } },
    'POST /v1/notes': { handler: ({ body }) => tracker.addNote(body?.text) },
    'POST /v1/collect/shell': { handler: ({ text }) => { tracker.shell(Object.fromEntries(new URLSearchParams(text))); return {}; } },
    'POST /v1/collect/editor': { handler: ({ body }) => { tracker.editor(body || {}); return {}; } },
    'POST /v1/collect/agent/:agent': {
      handler: ({ params, body, headers }) => {
        const pids = (headers['x-pids'] || '').split(',').map(Number).filter(Boolean);
        tracker.agent(params.agent, body, { tty: headers['x-tty'] || '', pids });
        return {};
      },
    },
  };
  const server = await serve({ port, token: getToken(), routes });
  let stopFocus = () => {};
  let stopChat = () => {};
  if (collectFocus) {
    if (process.platform === 'darwin') {
      stopFocus = startMacFocus(tracker);
      stopChat = startTwitchChat(tracker);
    } else tracker.seen('focus', 'App switching is only tracked on macOS so far');
  }
  return { tracker, port: server.address().port, close: () => { stopFocus(); stopChat(); server.closeAllConnections(); return new Promise((r) => server.close(r)); } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { tracker, port } = await startTracker();
  console.log(`Tracker is listening on http://127.0.0.1:${port}`);
  tracker.on('event', ({ seq, at, source, ...event }) => console.log(new Date(at).toLocaleTimeString(), JSON.stringify(event)));
}
