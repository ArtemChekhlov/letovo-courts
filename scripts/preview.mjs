import { handleWeatherRequest } from '../worker/weather.mjs';
import { httpServer, servePublic } from '../server/http.mjs';

const port = Number(process.env.PORT || process.argv[2] || 4178);
const origin = 'http://127.0.0.1:' + port;
httpServer(origin, request => {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/weather') return handleWeatherRequest(request);
  if (request.method === 'POST') return new Response(null, { status: 405 });
  return servePublic(pathname === '/dashboard' ? '/dashboard.html' : pathname, request);
}).listen(port, '127.0.0.1', () => console.log('Local:', origin));
