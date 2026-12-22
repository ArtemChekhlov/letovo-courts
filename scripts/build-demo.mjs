import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { publicFiles } from './assets.mjs';

// Produce a portable demonstration using the same client as the school server.
// No environment variables, database or server bundle participate in this build.
const assets = new Map();
for (const [path, { type, url, binary }] of publicFiles) {
  if (path.startsWith('/maps/') && !/(?:-hd-(?:nw|ne|sw|se)|-satellite-upscaled|-schematic-flat)\.jpg$/.test(path)) continue;
  const bytes = await readFile(url);
  assets.set(path, binary ? `data:${type};base64,${bytes.toString('base64')}` : bytes.toString('utf8'));
}
function asset(path) {
  if (!assets.has(path)) throw new Error('Missing local asset ' + path);
  return assets.get(path);
}

// Unique bare specifiers preserve shared module state without a bundler.
// A data: URL has no base for resolving a relative import.
const imports = {};
const embedded = [];
for (const [path, content] of assets) {
  if (path.endsWith('.mjs')) {
    const source = content.replace(/((?:from\s+|import\(\s*)['"])\.\/([\w-]+\.mjs)(?=['"])/g, (_, prefix, name) => {
      asset('/' + name);
      return prefix + 'letovo/' + name;
    });
    imports['letovo' + path] = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
  } else if (path.startsWith('/maps/')) {
    embedded.push(`<script type="text/plain" id="asset-${path.slice(6)}">${content}</script>`);
  } else if (path.endsWith('-LICENSE.txt')) {
    if (/<\/script/i.test(content)) throw new Error('Unexpected license markup');
    embedded.push(`<script type="text/plain" data-license="${path}">${content}</script>`);
  }
}

const policy = "default-src 'none'; script-src 'unsafe-inline' data:; font-src data:; img-src data:; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'";
const page = asset('/index.html')
  .replace('<html lang="ru">', '<html lang="ru" data-offline-demo>')
  .replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">`)
  .replace('<title>Letovo.Fit</title>', '<title>Letovo.Fit · Демо без интернета</title>')
  .replace(/<link rel="(?:preload|icon|apple-touch-icon)"[^>]*>/g, '')
  .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, path) => {
    const css = asset(path).replace(/url\(\.(\/fonts\/[^)]+)\)/g, (_, key) => 'url(' + asset(key) + ')');
    return '<style>' + css + '</style>';
  })
  .replace('/brand/letovofit-avatar.png?v=2', asset('/brand/letovofit-avatar.png'))
  .replace(/<script id="telegram-sdk"[^>]*><\/script>/, '')
  .replace('<script type="module" src="/app.mjs"></script>', () =>
    `${embedded.join('\n')}\n<script type="importmap">${JSON.stringify({ imports })}</script>
    <script type="module">import 'letovo/app.mjs';</script>`);
if (!page.includes('data-offline-demo') || !page.includes('type="importmap"') || /<(?:script|img) [^>]*src="(?!data:)|<link /i.test(page)) {
  throw new Error('The offline page still references external resources or is missing its entrypoint.');
}

const output = new URL('../outputs/', import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(new URL('Letovo.Fit.html', output), page);
console.log('Offline Letovo.Fit demo written to outputs/Letovo.Fit.html');
