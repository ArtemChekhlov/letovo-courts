import { readdirSync } from 'node:fs';
import { extname } from 'node:path';

const root = new URL('../public/', import.meta.url);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
};
const names = readdirSync(root, { withFileTypes: true })
  .filter(file => file.isFile() && /^[\w-]+\.(html|css|mjs)$/.test(file.name))
  .map(file => file.name).sort();
names.push('brand/letovofit-avatar.png');
for (const font of ['golos-text', 'manrope', 'material-symbols']) {
  names.push('fonts/' + font + '-LICENSE.txt');
  for (const part of font === 'material-symbols' ? ['rounded'] : ['cyrillic', 'latin']) {
    names.push(`fonts/${font}-${part}.woff2`);
  }
}
for (const name of ['satellite.jpg', 'schematic-flat.jpg', 'satellite-upscaled.jpg',
  'original.png', 'detail.png', 'marker-repair.jpg']) names.push('maps/letovo-' + name);
for (const style of ['schematic', 'satellite']) {
  for (const corner of ['nw', 'ne', 'sw', 'se']) names.push(`maps/letovo-${style}-hd-${corner}.jpg`);
}

// One allowlist for local preview, Node and the single-module Worker bundle.
// In particular, a URL is never used as a path into the checkout.
export const publicFiles = new Map(names.map(name => {
  const type = types[extname(name)];
  return ['/' + name, { url: new URL(name, root), type, binary: !type.startsWith('text/') }];
}));
