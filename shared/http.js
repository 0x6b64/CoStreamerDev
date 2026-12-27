// A tiny local-only HTTP server: routes, token check, and a Host check that
// stops other websites from reaching it through DNS rebinding.
import http from 'node:http';

const MAX_BODY = 1024 * 1024;

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'Request is too large')); req.destroy(); } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * routes: { 'GET /path/:id': { open?: boolean, handler: async ({params, query, body, text, headers, req, res}) => any } }
 * `open` routes skip the token. A handler that writes to `res` itself returns undefined.
 */
export function serve({ port, token, routes }) {
  const table = Object.entries(routes).map(([key, route]) => {
    const [method, pattern] = key.split(' ');
    return { method, parts: pattern.split('/'), ...route };
  });
  const server = http.createServer(async (req, res) => {
    const reply = (status, value) => {
      if (res.headersSent) return;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value ?? {}));
    };
    try {
      const actualPort = server.address()?.port;
      if (![`127.0.0.1:${actualPort}`, `localhost:${actualPort}`].includes(req.headers.host)) throw new HttpError(403, 'Unknown host');
      const url = new URL(req.url, 'http://localhost');
      const parts = url.pathname.split('/');
      const params = {};
      const route = table.find((r) => r.method === req.method && r.parts.length === parts.length
        && r.parts.every((p, i) => (p.startsWith(':') ? ((params[p.slice(1)] = decodeURIComponent(parts[i])), true) : p === parts[i])));
      if (!route) throw new HttpError(404, 'Not found');
      if (!route.open && req.headers['x-narrator-token'] !== token) throw new HttpError(401, 'Missing or wrong token');
      const text = req.method === 'GET' ? '' : await readBody(req);
      let body;
      if (text && (req.headers['content-type'] || '').includes('json')) {
        try { body = JSON.parse(text); } catch { throw new HttpError(400, 'Body is not valid JSON'); }
      }
      const result = await route.handler({ params, query: url.searchParams, body, text, headers: req.headers, req, res });
      if (result !== undefined) reply(200, result);
      else if (!res.headersSent) reply(200, {});
    } catch (error) {
      if (!error.status) console.error(error);
      reply(error.status || 500, { error: error.message });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
