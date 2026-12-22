import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { publicFiles } from '../scripts/assets.mjs';

export async function servePublic(path, request) {
  const file = publicFiles.get(path === '/' ? '/index.html' : path);
  if (!file) return new Response('Страница не найдена', { status: 404 });
  const { size, mtimeMs } = await stat(file.url);
  const etag = `W/"${size}-${mtimeMs}"`;
  const headers = {
    'Cache-Control': file.binary ? 'public, max-age=3600' : 'no-cache',
    'ETag': etag,
    'Content-Type': file.type,
    'Content-Length': String(size),
  };
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : await readFile(file.url), { headers });
}

export function httpServer(origin, handler) {
  return createServer({ requestTimeout: 30_000, headersTimeout: 15_000 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    const fail = code => { res.writeHead(code, { Connection: 'close' }); res.end(); };
    try {
      if (!['GET', 'HEAD', 'POST'].includes(req.method)) return fail(405);
      if (!req.url.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) return fail(400);
      const url = new URL(req.url, origin);
      const limit = url.pathname === '/api/telegram' ? 1_048_576 : 65_536;
      if (Number(req.headers['content-length']) > limit) return fail(413);
      const parts = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > limit) return fail(413);
        parts.push(chunk);
      }
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        body: req.method === 'POST' ? Buffer.concat(parts) : undefined,
      });
      const response = await handler(request);
      const body = req.method === 'HEAD' ? null : Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(body);
    } catch (error) {
      if (res.destroyed) return;
      if (!res.headersSent) fail(500);
      else res.destroy();
      console.error('Ошибка HTTP', error?.name);
    }
  });
}
