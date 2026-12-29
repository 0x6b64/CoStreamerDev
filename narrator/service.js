// Serves the widget and control panel, and keeps the narrator running.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_PORT, getToken } from '../shared/home.js';
import { serve, HttpError } from '../shared/http.js';
import { narratorConfig } from './config.js';
import { Narrator } from './narrator.js';
import { Voice } from './voice.js';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '../app/ui');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const FILES = ['widget.css', 'widget.js', 'panel.css', 'panel.js', 'common.js', 'base.css'];

export function trackerClient(port, token) {
  const call = async (method, url, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${url}`, {
      method, headers: { 'x-narrator-token': token, 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    const value = await response.json();
    if (!response.ok) throw new HttpError(response.status, value.error);
    return value;
  };
  return { get: (url) => call('GET', url), call };
}

export async function startNarrator({ port = APP_PORT, trackerPort, identity, ask, voice, camera, tickMs = 1000 }) {
  const token = getToken();
  const config = narratorConfig();
  const tracker = trackerClient(trackerPort, token);
  const narrator = new Narrator({ tracker, config, identity, ask, camera, voice: voice || new Voice(config.get) });
  const listeners = new Set();
  narrator.on('change', (view) => { for (const res of listeners) res.write(`data: ${JSON.stringify(view)}\n\n`); });

  const file = (res, name) => {
    const target = path.join(UI, name);
    if (!fs.existsSync(target)) throw new HttpError(404, 'Not found');
    let body = fs.readFileSync(target);
    // Only pages from this server can read the token, because no other site may read its replies.
    if (name.endsWith('.html')) body = body.toString().replace('{{token}}', token);
    res.writeHead(200, { 'content-type': TYPES[path.extname(name)], 'cache-control': 'no-store',
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" });
    res.end(body);
  };
  const forward = (method, url) => ({ handler: async ({ params, body }) => {
    const result = await tracker.call(method, params.id ? `${url}/${encodeURIComponent(params.id)}` : url, body || {});
    await narrator.sync();
    narrator.changed();
    return result;
  } });

  const routes = {
    'GET /widget': { open: true, handler: ({ res }) => file(res, 'widget.html') },
    'GET /panel': { open: true, handler: ({ res }) => file(res, 'panel.html') },
    ...Object.fromEntries(FILES.map((name) => [`GET /${name}`, { open: true, handler: ({ res }) => file(res, name) }])),
    'GET /fonts/bricolage.woff2': { open: true, handler: ({ res }) => file(res, 'fonts/bricolage.woff2') },
    'GET /live': { open: true, handler: ({ req, res }) => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(`data: ${JSON.stringify(narrator.view())}\n\n`);
      listeners.add(res);
      req.on('close', () => listeners.delete(res));
    } },
    'POST /api/pause': { handler: ({ body }) => { narrator.setPaused(Boolean(body?.paused)); return {}; } },
    'POST /api/clear': { handler: () => { narrator.clearTranscript(); return {}; } },
    'POST /api/test-voice': { handler: async () => { await narrator.voice.speak('Testing, testing. This is my serious voice.'); return {}; } },
    'PATCH /api/settings': { handler: ({ body }) => { const next = config.update(body); narrator.failures = 0; narrator.changed(); return next; } },
    'POST /api/goals': forward('POST', '/v1/goals'),
    'PATCH /api/goals/:id': forward('PATCH', '/v1/goals'),
    'DELETE /api/goals/:id': forward('DELETE', '/v1/goals'),
    'POST /api/notes': forward('POST', '/v1/notes'),
    'PATCH /api/tracking': forward('PATCH', '/v1/config'),
  };
  const server = await serve({ port, token, routes });

  let stopped = false;
  const loop = async () => {
    if (stopped) return;
    await narrator.tick().catch((error) => { console.error(error); });
    if (!stopped) setTimeout(loop, tickMs);
  };
  loop();
  return { narrator, port: server.address().port, close: () => { stopped = true; narrator.setPaused(true); server.closeAllConnections(); return new Promise((r) => server.close(r)); } };
}
