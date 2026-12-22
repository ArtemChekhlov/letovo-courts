import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const negativeRoot = mkdtempSync(join(tmpdir(), 'letovo-bundle-'));
try {
  mkdirSync(join(negativeRoot, 'scripts'));
  symlinkSync(fileURLToPath(new URL('scripts/assets.mjs', root)), join(negativeRoot, 'scripts/assets.mjs'));
  for (const name of ['public', 'worker', 'migrations', '.openai']) {
    symlinkSync(fileURLToPath(new URL(name, root)), join(negativeRoot, name), 'dir');
  }
  const build = readFileSync(new URL('scripts/build.mjs', root), 'utf8');
  const missingInline = build.replace("'worker/inline.mjs', ", '');
  assert.notEqual(missingInline, build);
  writeFileSync(join(negativeRoot, 'scripts/build.mjs'), missingInline);
  assert.throws(() => execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: negativeRoot, stdio: 'pipe' }),
    error => /Unbundled dependency in worker\/index.mjs: \.\/inline.mjs/.test(String(error.stderr)),
    'Missing handlers must fail at build time');
} finally {
  rmSync(negativeRoot, { recursive: true, force: true });
}
// Exercise the exact artifact sent to hosting, not the source entrypoint.
execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
const { default: worker } = await import('../dist/server/index.js');
const originalFetch = globalThis.fetch;
const calls = [];
globalThis.fetch = async (url, options) => {
  const method = new URL(url).pathname.split('/').at(-1);
  assert.ok(['answerInlineQuery', 'sendMessage'].includes(method), 'No LLM or unrelated network request');
  calls.push({ method, body: JSON.parse(options.body) });
  return Response.json({ ok: true, result: true });
};
const env = { TELEGRAM_BOT_TOKEN: '100:bundle_fixture', TELEGRAM_WEBHOOK_SECRET: 'bundle-secret' };
async function webhook(body, secret = env.TELEGRAM_WEBHOOK_SECRET) {
  return worker.fetch(new Request('https://fixture.invalid/api/telegram', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
    body: JSON.stringify(body),
  }), env, {});
}
try {
  assert.equal((await webhook({ inline_query: { id: 'denied', query: '' } }, 'wrong')).status, 403);
  assert.equal(calls.length, 0);
  for (const [query, expectedIds] of [
    ['', ['main', 'venue:stadium', 'venue:tennis-1', 'venue:tennis-2', 'venue:multi', 'venue:basketball-2', 'venue:basketball-3', 'venue:volleyball', 'venue:workout-1', 'venue:workout-2']],
    ['теннис', ['main', 'venue:tennis-1', 'venue:tennis-2']],
    ['КОРТ 2', ['main', 'venue:tennis-2']],
    ['ничего такого', ['main']],
  ]) {
    const previous = calls.length;
    assert.equal((await webhook({ inline_query: { id: `query-${previous}`, query, from: { id: 42 } } })).status, 204);
    assert.equal(calls.length, previous + 1, 'An answer must actually be sent, even if source catches errors');
    const answer = calls.at(-1);
    assert.equal(answer.method, 'answerInlineQuery');
    assert.deepEqual(answer.body.results.map(result => result.id), expectedIds);
    assert.equal(answer.body.is_personal, true);
    assert.equal(answer.body.cache_time, 0);
  }
  // Ordinary bot messages must still work in the same single-module artifact.
  assert.equal((await webhook({ message: { from: { id: 42 }, chat: { id: 42, type: 'private' }, text: '/start' } })).status, 204);
  assert.equal(calls.at(-1).method, 'sendMessage');
  assert.match(calls.at(-1).body.text, /Привет/);
} finally {
  globalThis.fetch = originalFetch;
}
console.log('Built Worker passed: authenticated inline replies, filtering, no DB/LLM and ordinary /start');
