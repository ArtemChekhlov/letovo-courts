import { handleWeatherRequest } from '../worker/weather.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const root = new URL('../public/', import.meta.url);
const port = Number(process.env.PORT || process.argv[2] || 4178);
const known = new Map([
  ['/', ['index.html', 'text/html']],
  ['/index.html', ['index.html', 'text/html']],
  ['/dashboard', ['dashboard.html', 'text/html']],
  ['/dashboard.html', ['dashboard.html', 'text/html']],
  ['/maps/letovo-satellite.jpg', ['maps/letovo-satellite.jpg', 'image/jpeg']],
  ...['letovo-schematic-flat.jpg', 'letovo-satellite-upscaled.jpg', 'letovo-original.png', 'letovo-detail.png', 'letovo-marker-repair.jpg'].map(name => [`/maps/${name}`, [`maps/${name}`, name.endsWith('.png') ? 'image/png' : 'image/jpeg']]),
  ...['schematic','satellite'].flatMap(style=>['nw','ne','sw','se'].map(q=>[`/maps/letovo-${style}-hd-${q}.jpg`,[`maps/letovo-${style}-hd-${q}.jpg`,'image/jpeg']])),
  ['/brand/letovofit-avatar.png', ['brand/letovofit-avatar.png', 'image/png']],
  ...['style', 'search', 'dashboard'].map((name) => [`/${name}.css`, [`${name}.css`, 'text/css']]),
  ...['app', 'domain', 'demo', 'campus', 'campus-schematic', 'campus-satellite', 'search', 'progress-wheel', 'notifications', 'weather', 'weather-ui', 'map-gestures', 'telegram-gestures', 'telegram-fullscreen', 'sport-skills', 'motion', 'schedule-drawer', 'date-time-controls', 'map-hd'].map((name) => [`/${name}.mjs`, [`${name}.mjs`, 'text/javascript']]),
  ['/dashboard.mjs', ['dashboard.mjs', 'text/javascript']],
]);

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  if (path === '/api/weather') {
    const reply = await handleWeatherRequest(new Request(`http://127.0.0.1:${port}/api/weather`,{method:req.method}));
    res.writeHead(reply.status,Object.fromEntries(reply.headers));res.end(Buffer.from(await reply.arrayBuffer()));return;
  }
  const entry = known.get(path);
  if (!entry) { res.writeHead(404).end(); return; }
  try {
    const [filename, type] = entry;
    const body = await readFile(new URL(filename, root));
    res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? null : body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, '127.0.0.1', () => console.log(`Local: http://127.0.0.1:${port}`));
