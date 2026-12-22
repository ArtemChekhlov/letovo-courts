import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { makeWorker } from '../worker/index.mjs';
import { moveDate, timeAt, today } from '../public/domain.mjs';

const migrations = new URL('../migrations/', import.meta.url);
const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys=ON');
for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
  sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
}

function prepare(sql, params = []) {
  return {
    bind: (...bound) => prepare(sql, bound),
    first: async () => sqlite.prepare(sql).get(...params),
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    run: async () => sqlite.prepare(sql).run(...params),
  };
}

const env = {
  DB: { prepare, batch: async statements => Promise.all(statements.map(statement => statement.all())) },
  TELEGRAM_BOT_TOKEN: '100:usage_fixture',
  USAGE_ADMIN_IDS: '42, 43',
};
const worker = makeWorker({ '/index.html': 'Map', '/dashboard.html': 'Dashboard' });
const origin = 'https://fixture.invalid';
const authAt = Math.floor(Date.now() / 1000);
const currentDay = today(authAt * 1000);
const yesterday = moveDate(currentDay, -1);
const firstDay = moveDate(currentDay, -6);
const firstTimestamp = timeAt(firstDay, 0);

function session(id) {
  const data = new URLSearchParams({ auth_date: String(authAt), user: JSON.stringify({ id }) });
  const input = [...data].map(([key, value]) => `${key}=${value}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(env.TELEGRAM_BOT_TOKEN).digest();
  data.set('hash', createHmac('sha256', key).update(input).digest('hex'));
  return data.toString();
}

function post(path, body, runtime = env) {
  return worker.fetch(new Request(origin + path, { method: 'POST', body: JSON.stringify(body) }), runtime, {});
}

function logged(id, kind, actor, timestamp, outcome, elapsed = 2000) {
  sqlite.prepare(`INSERT INTO bot_interactions(id,kind,actor_id,input_type,input_text,started_at,last_seen_at,outcome,elapsed_ms)
    VALUES(?,?,?,'text','PRIVATE_MESSAGE',?,?,?,?)`).run(id, kind, actor, timestamp, timestamp, outcome, elapsed);
}

assert.equal(await (await worker.fetch(new Request(origin), env)).text(), 'Map');
assert.equal(await (await worker.fetch(new Request(origin + '/?tgWebAppStartParam=usage'), env)).text(), 'Dashboard');
assert.equal(await (await worker.fetch(new Request(origin + '/dashboard'), env)).text(), 'Dashboard');
assert.equal((await post('/api/usage', { initData: 'invalid' })).status, 401);
assert.equal((await post('/api/usage', { initData: session(99) })).status, 403);
assert.equal((await post('/api/usage', { initData: session(42) }, { ...env, USAGE_ADMIN_IDS: '' })).status, 403);
assert.equal((await post('/api/usage', { initData: session(42), days: 90 })).status, 400);

assert.equal((await post('/api/state', { initData: session(42) }).then(response => response.json())).canViewUsage, true);
await post('/api/state', { initData: session(42) });
assert.equal((await post('/api/state', { initData: session(99) }).then(response => response.json())).canViewUsage, false);
assert.equal(sqlite.prepare('SELECT count(*) AS n FROM miniapp_daily_usage').get().n, 2, 'Refresh counts once per user/day');
sqlite.prepare("UPDATE users SET first_name='Тест',last_name='Игрок' WHERE id='42'").run();
sqlite.prepare("INSERT INTO miniapp_daily_usage(day,user_id) VALUES(?, '42')").run(yesterday);
sqlite.prepare(`INSERT INTO bookings(id,venue_id,date,start_minute,end_minute,starts_at,ends_at,visibility,host_id)
  VALUES('fixture-booking','tennis-1',?,600,660,?,?,'open','42')`).run(currentDay, timeAt(currentDay, 600), timeAt(currentDay, 660));

logged('first', 'message', '42', firstTimestamp, 'completed');
logged('guest', 'guest', '56', firstTimestamp + 1, 'failed');
logged('old', 'message', '57', firstTimestamp - 1, 'completed');
logged('callback', 'callback', '58', firstTimestamp, 'completed');
logged('duplicate', 'guest', '56', firstTimestamp + 2, 'duplicate');

const result = await post('/api/usage', { initData: session(43), days: 7 });
assert.equal(result.status, 200);
assert.equal(result.headers.get('cache-control'), 'no-store');
const report = await result.json();
assert.deepEqual(report.totals, { profiles: 1, miniapp: 2, active: 3, bookings: 1 });
assert.deepEqual(report.bot, { total: 2, completed: 1, errors: 1, averageMs: 2000 });
assert.equal(report.series.length, 7);
assert.equal(report.series[0].bot, 2, 'The period starts at Moscow midnight');
assert.equal(report.series.at(-1).miniapp, 2);
assert.equal(report.places[0].minutes, 60);
assert.ok(!JSON.stringify(report).includes('PRIVATE_MESSAGE'));
assert.equal((await post('/api/usage', { initData: session(43), days: 30 }).then(response => response.json())).bot.total, 3);
assert.deepEqual(report.service, { mode: 'send', reminders: false });
assert.deepEqual(report.diagnostics, { delivery: 0, interrupted: 0, slow: 0, timed: 1, processing: 0, unanswered: 0, latest: firstTimestamp + 1 });
logged('slow', 'message', '42', firstTimestamp + 3, 'completed', 30_001);
logged('boundary', 'message', '42', firstTimestamp + 4, 'completed', 30_000);
for (const outcome of ['delivery_error','interrupted','processing','no_reply']) logged(outcome, 'message', '42', firstTimestamp + 5, outcome);
const details = await (await post('/api/usage', { initData: session(43) },
  { ...env, TELEGRAM_MODE: 'polling', REMINDERS_ENABLED: '1' })).json();
assert.deepEqual(details.service, { mode: 'polling', reminders: true });
assert.deepEqual(details.diagnostics, { delivery: 1, interrupted: 1, slow: 1, timed: 3, processing: 1, unanswered: 1, latest: firstTimestamp + 5 });
assert.equal(details.bot.errors, 3);
assert.ok(!JSON.stringify(details).includes('PRIVATE_MESSAGE'));
assert.ok(!JSON.stringify(details).includes('usage_fixture'));
assert.equal(sqlite.prepare("SELECT count(*) AS n FROM users WHERE id='43'").get().n, 0, 'Dashboard reads do not create accounts');
sqlite.close();
console.log('Usage dashboard passed: Telegram allowlist, no-store aggregates, launch route, Moscow dates and unique daily visitors');
