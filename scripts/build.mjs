import { mkdir, readFile, readdir, writeFile, copyFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const output = new URL('dist/', root);
await mkdir(new URL('server/', output), { recursive: true });
await mkdir(new URL('.openai/drizzle/meta/', output), { recursive: true });
await copyFile(new URL('.openai/hosting.json', root), new URL('.openai/hosting.json', output));

const assetFiles = (await readdir(new URL('public/', root))).filter((name) => /\.(html|css|mjs)$/.test(name)).sort();
const files = await Promise.all(assetFiles.map(async (name) => [`/${name}`, await read(`public/${name}`)]));
files.push(['/brand/letovofit-avatar.png', { base64: (await readFile(new URL('public/brand/letovofit-avatar.png', root))).toString('base64'), type: 'image/png' }]);
files.push(['/maps/letovo-satellite.jpg', { base64: (await readFile(new URL('public/maps/letovo-satellite.jpg', root))).toString('base64'), type: 'image/jpeg' }]);
for (const name of ['letovo-schematic-flat.jpg', 'letovo-satellite-upscaled.jpg', 'letovo-original.png', 'letovo-detail.png', 'letovo-marker-repair.jpg']) {
  files.push([`/maps/${name}`, { base64: (await readFile(new URL(`public/maps/${name}`, root))).toString('base64'), type: name.endsWith('.png') ? 'image/png' : 'image/jpeg' }]);
}
for (const style of ['schematic','satellite']) for (const quadrant of ['nw','ne','sw','se']) {
  const name = `letovo-${style}-hd-${quadrant}.jpg`;
  files.push([`/maps/${name}`, {base64:(await readFile(new URL(`public/maps/${name}`, root))).toString('base64'),type:'image/jpeg'}]);
}
const domain = await read('public/domain.mjs');
const weatherDomain = await read('public/weather.mjs');
const weatherWorker = await read('worker/weather.mjs');
const api = await read('worker/api.mjs');
const entry = await read('worker/index.mjs');
const assistant = await read('worker/assistant.mjs');
const assistantLlm = await read('worker/assistant-llm.mjs');

// The serving platform accepts a single Worker module. The two local imports
// point to modules with named exports and disjoint top-level declarations.
if (!api.startsWith('import ') || !entry.startsWith('import ')) throw new Error('Unexpected Worker imports.');
const stripImports = (source) => source.replace(/^import [^\n]*\n/gm, '');
const modules = [domain, stripImports(weatherDomain), stripImports(weatherWorker), stripImports(api), assistantLlm, stripImports(assistant), stripImports(entry)];
if (modules.some((source) => /^import\s/m.test(source))) throw new Error('The Worker has an unbundled import.');
await writeFile(new URL('server/index.js', output),
  `${modules.join('\n\n')}\nexport default makeWorker(${JSON.stringify(Object.fromEntries(files))});\n`);

const migrationFiles = (await readdir(new URL('migrations/', root))).filter((name) => /\.sql$/.test(name)).sort();
const journal = { version: '7', dialect: 'sqlite', entries: [] };
for (const [index, name] of migrationFiles.entries()) {
  const sql = await read(`migrations/${name}`);
  const formatted = sql.trim().replace(/;\s*\n\s*\n/g, ';\n--> statement-breakpoint\n');
  await writeFile(new URL(`.openai/drizzle/${name}`, output), `${formatted}\n`);
  journal.entries.push({ idx: index, version: '6', when: Date.UTC(2026, 10, 17, 0, index), tag: name.slice(0, -4), breakpoints: true });
}
await writeFile(new URL('.openai/drizzle/meta/_journal.json', output), JSON.stringify(journal, null, 2));
