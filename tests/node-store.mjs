import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { backupDatabase, checkDatabase, openDatabase, importDatabase, initializeDatabase, migrateDatabase } from '../server/sqlite.mjs';
import { pollingInbox, pollTelegram } from '../server/telegram.mjs';
import { setTimeout as delay } from 'node:timers/promises';

function fixture(t, name = 'test.sqlite') {
  const dir = mkdtempSync(join(tmpdir(), 'letovo-db-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, name);
}

test('fresh schema, rollback on bad batch, returning rows, WAL backup and migration guard', async t => {
  const path = fixture(t);
  assert.throws(() => openDatabase(path), /ENOENT/);
  initializeDatabase(path);
  assert.throws(() => initializeDatabase(path), { code: 'EEXIST' });
  assert.equal(await migrateDatabase(path), null);
  const { db, DB } = openDatabase(path);
  try {
    const insert = DB.prepare('INSERT INTO users(id,name,telegram_auth_at) VALUES(?,?,0) RETURNING id');
    await assert.rejects(DB.batch([insert.bind('1', 'A'), insert.bind('1', 'B')]), /UNIQUE/);
    assert.equal(await DB.prepare('SELECT * FROM users').first(), null);
    const [added, result] = await DB.batch([insert.bind('1', 'A'), DB.prepare('SELECT * FROM users')]);
    assert.equal(added.results[0].id, '1');
    assert.equal(result.results[0].name, 'A');
    assert.equal((await DB.prepare("UPDATE users SET name='B' WHERE id='1'").run()).meta.changes, 1);
    const copy = path + '.backup';
    await backupDatabase(path, copy);
    assert.equal(checkDatabase(copy).users, 1);
    assert.equal(statSync(copy).mode & 0o077, 0);
    await assert.rejects(backupDatabase(path, copy), { code: 'EEXIST' });
    await importDatabase(copy, path + '.restored');
    assert.equal(checkDatabase(path + '.restored').users, 1);
    db.exec("UPDATE courts_migrations SET hash='changed'");
    assert.throws(() => openDatabase(path), /миграций/);
    assert.equal(checkDatabase(copy).users, 1);
  } finally { db.close(); }
});

test('adopt a separate verified copy of an existing unversioned SQLite database', async t => {
  const path = fixture(t);
  const db = new DatabaseSync(path);
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).filter(x => x.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(name, migrations), 'utf8'));
  db.exec("INSERT INTO users(id,name,telegram_auth_at) VALUES('23','A',0)");
  db.close();
  const source = readFileSync(path);
  assert.throws(() => openDatabase(path), /Неизвестная база/);
  await importDatabase(path, path + '.copy');
  assert.equal(checkDatabase(path + '.copy').users, 1);
  assert.deepEqual(readFileSync(path), source);
  const altered = new DatabaseSync(path);
  altered.exec('DROP TRIGGER bookings_duration_limit');
  altered.close();
  await assert.rejects(importDatabase(path, path + '.other'), /bookings_duration_limit/);
  assert.throws(() => openDatabase(path + '.other'), /ENOENT/);
  await assert.rejects(importDatabase(path, path + '.copy'), { code: 'EEXIST' });
  assert.equal(checkDatabase(path + '.copy').users, 1);
  const incomplete = new DatabaseSync(path + '.copy');
  incomplete.exec('DROP TABLE courts_inbox');
  incomplete.close();
  assert.throws(() => openDatabase(path + '.copy'), /courts_inbox/);
  await assert.rejects(importDatabase(path + '.copy', path + '.other'), /courts_inbox/);
  assert.throws(() => openDatabase(path + '.other'), /ENOENT/);
});

test('offset is atomic, scoped by bot, expires after silence, and survives a process restart', t => {
  const path = fixture(t);
  initializeDatabase(path);
  const now = Date.now();
  const { db } = openDatabase(path);
  try {
    const inbox = pollingInbox(db, '42');
    assert.throws(() => inbox.store([{ update_id: 1 }, { update_id: null }], now));
    assert.equal(inbox.offset(now), 0);
    assert.equal(inbox.size(), 0);
    inbox.store([{ update_id: 102 }, { update_id: 100 }, { update_id: 102 }], now);
    inbox.store([{ update_id: 100 }], now);
    assert.equal(inbox.size(), 2);
    assert.deepEqual(inbox.ready(now).map(job => job.id), [100, 102]);
    assert.equal(pollingInbox(db, '43').size(), 0);
    inbox.done(100);
    inbox.retry(102, now);
    assert.equal(inbox.ready(now).length, 0);
  } finally { db.close(); }
  const reopened = openDatabase(path);
  try {
    const inbox = pollingInbox(reopened.db, '42');
    assert.equal(inbox.offset(now), 103);
    assert.deepEqual(inbox.ready(now + 1500).map(job => job.id), [102]);
    inbox.expire(now + 86_400_000);
    assert.equal(inbox.size(), 0);
    assert.equal(inbox.offset(now + 7 * 86_400_000), 0);
  } finally { reopened.db.close(); }
});

test('a paused voice request does not block a second player, shutdown drains in-flight work', async t => {
  const path = fixture(t);
  initializeDatabase(path);
  const { db } = openDatabase(path);
  const inbox = pollingInbox(db, '123');
  inbox.store([{ update_id: 1, message: { voice: {} } }, { update_id: 2, callback_query: {} }], Date.now());
  const controller = new AbortController(), release = Promise.withResolvers();
  const env = { TELEGRAM_BOT_TOKEN: '123:test', TELEGRAM_FETCH: (_, { signal }) => delay(60_000, undefined, { signal }) };
  const dispatched = [];
  const polling = pollTelegram({ env, inbox, signal: controller.signal, dispatch: async update => {
    if (update.message?.voice) await release.promise;
    dispatched.push(update.update_id);
    return new Response(null, { status: 204 });
  } });
  try {
    for (let i = 0; !dispatched.length && i < 20; i++) await delay(10);
    assert.deepEqual(dispatched, [2]);
    assert.equal(inbox.size(), 1);
    controller.abort();
    release.resolve();
    await polling;
    assert.deepEqual(dispatched, [2, 1]);
    assert.equal(inbox.size(), 0);
  } finally {
    controller.abort();
    release.resolve();
    await polling;
    db.close();
  }
});
