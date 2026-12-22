import { DatabaseSync, backup } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const directory = new URL('../migrations/', import.meta.url);
const migrations = readdirSync(directory).filter(name => /^\d+_.*\.sql$/.test(name)).sort().map(name => {
  const sql = readFileSync(new URL(name, directory), 'utf8').replaceAll('\r\n', '\n');
  return { name, sql, hash: createHash('sha256').update(sql).digest('hex') };
});

export function databasePath(env) {
  return resolve(env.COURTS_DB || '.data/courts.sqlite');
}

function transaction(db, execute) {
  db.exec('BEGIN IMMEDIATE');
  try {
    // No await in the transaction. Concurrent HTTP handlers cannot interleave a D1 batch.
    const value = execute();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

// Only the subset of D1 used by the shared Worker. In particular, writes in a
// batch can have RETURNING clauses whose rows the booking logic depends on.
export function d1Adapter(db) {
  class Statement {
    constructor(sql, args = []) { this.sql = sql; this.args = args; }
    bind(...args) { return new Statement(this.sql, args); }
    async first() { return db.prepare(this.sql).get(...this.args) ?? null; }
    async run() {
      const { changes, lastInsertRowid } = db.prepare(this.sql).run(...this.args);
      return { success: true, results: [], meta: { changes, last_row_id: lastInsertRowid } };
    }
    rows() { return { success: true, results: db.prepare(this.sql).all(...this.args) }; }
    async all() { return this.rows(); }
  }
  return {
    prepare: sql => new Statement(sql),
    async batch(statements) { return transaction(db, () => statements.map(stmt => stmt.rows())); },
  };
}

// Keep a partial backup or failed import away from the configured live path.
// A hard link in the same directory publishes the completed file atomically
// and refuses a destination created by another process in the meantime.
function stage(destination) {
  const parent = dirname(destination);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const ensureNew = () => {
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      if (existsSync(destination + suffix)) throw Object.assign(new Error('Файл уже существует'), { code: 'EEXIST' });
    }
  };
  ensureNew();
  const dir = mkdtempSync(join(parent, '.courts-stage-'));
  const path = join(dir, 'snapshot.sqlite');
  const discard = () => rmSync(dir, { recursive: true, force: true });
  try { closeSync(openSync(path, 'wx', 0o600)); }
  catch (error) { discard(); throw error; }
  return { path, discard, publish() {
    ensureNew();
    linkSync(path, destination);
  } };
}

function connect(path, readOnly = false) {
  if (!statSync(path).isFile()) throw new Error('Ожидался файл SQLite');
  const db = new DatabaseSync(path, { readOnly, enableForeignKeyConstraints: true });
  db.exec('PRAGMA busy_timeout = 5000');
  return db;
}

function checkIntegrity(db) {
  const checks = db.prepare('PRAGMA quick_check').all();
  if (checks.length !== 1 || checks[0].quick_check !== 'ok') throw new Error('Ошибка проверки SQLite');
  if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Нарушены связи между записями SQLite');
}

function appliedCount(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='courts_migrations'").get()) {
    throw new Error('Неизвестная база. Для переноса копии используй db:import');
  }
  const entries = db.prepare('SELECT name, hash FROM courts_migrations ORDER BY name').all();
  if (!entries.length || entries.some((row, i) => row.name !== migrations[i]?.name || row.hash !== migrations[i]?.hash)) {
    throw new Error('История миграций не совпадает с кодом. Проверь версию проекта');
  }
  return entries.length;
}

const localSchema = `CREATE TABLE courts_migrations(name TEXT PRIMARY KEY, hash TEXT NOT NULL);
  CREATE TABLE courts_polling(bot_id TEXT PRIMARY KEY, next_offset INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE courts_inbox(bot_id TEXT NOT NULL, id INTEGER NOT NULL, payload TEXT NOT NULL, received_at INTEGER NOT NULL,
    failures INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(bot_id,id))`;

function install(db, from = 0, adopt = false) {
  transaction(db, () => {
    if (!from) db.exec(localSchema);
    const record = db.prepare('INSERT INTO courts_migrations(name, hash) VALUES (?, ?)');
    for (const { name, sql, hash } of migrations.slice(from)) {
      if (!adopt) db.exec(sql);
      record.run(name, hash);
    }
    checkIntegrity(db);
    checkSchema(db);
  });
}

export function initializeDatabase(path) {
  const file = stage(path);
  try {
    const db = connect(file.path);
    try { install(db); } finally { db.close(); }
    file.publish();
  } finally { file.discard(); }
}

export function openDatabase(path) {
  const db = connect(path);
  try {
    if (appliedCount(db) !== migrations.length) throw new Error('Есть новые миграции. Выполни npm run db:migrate');
    checkSchema(db);
    db.exec('PRAGMA journal_mode = WAL');
    return { db, DB: d1Adapter(db) };
  } catch (error) {
    db.close();
    throw error;
  }
}

function checkSchema(db, managed = true) {
  // Refuse to mark migrations as applied based on a version number alone.
  // Compare tables, indexes, views and the triggers enforcing booking rules.
  const expected = new DatabaseSync(':memory:');
  try {
    if (managed) expected.exec(localSchema);
    for (const { sql } of migrations) expected.exec(sql);
    const rows = "SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'";
    const actual = new Map(db.prepare(rows).all().map(row => [row.name, row]));
    const normalized = sql => sql.trim().replace(/\s+/g, ' ');
    for (const row of expected.prepare(rows).all()) {
      const candidate = actual.get(row.name);
      if (candidate?.type !== row.type || normalized(candidate.sql) !== normalized(row.sql)) {
        throw new Error('Схема SQLite отличается от версии проекта. Проверь ' + row.name);
      }
      actual.delete(row.name);
    }
    for (const row of actual.values()) {
      if (row.type === 'trigger') throw new Error('В базе есть дополнительные триггеры. Нужна ручная сверка');
    }
  } finally { expected.close(); }
}

export function checkDatabase(path) {
  const db = connect(path, true);
  try {
    checkIntegrity(db);
    checkSchema(db);
    return { migrations: appliedCount(db), ...db.prepare(`SELECT
      (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM bookings) AS bookings`).get() };
  } finally { db.close(); }
}

async function copyInto(source, destination) {
  const db = connect(source, true);
  try {
    await backup(db, destination);
    const copy = connect(destination);
    try {
      // Standalone snapshots must include every committed page in a single file.
      copy.exec('PRAGMA journal_mode = DELETE');
      checkIntegrity(copy);
    } finally { copy.close(); }
  } finally { db.close(); }
}

export async function backupDatabase(source, destination) {
  const file = stage(destination);
  try {
    await copyInto(source, file.path);
    file.publish();
  } finally { file.discard(); }
}

export async function importDatabase(source, destination) {
  // Only accept a trusted SQLite snapshot from the administrator, never a SQL upload.
  const file = stage(destination);
  try {
    await copyInto(source, file.path);
    const db = connect(file.path);
    try {
      const managed = Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='courts_migrations'").get());
      checkSchema(db, managed);
      if (managed) {
        if (appliedCount(db) !== migrations.length) throw new Error('Проверь версию исходной базы');
      } else {
        install(db, 0, true);
      }
    } finally { db.close(); }
    file.publish();
  } finally { file.discard(); }
}

export async function migrateDatabase(path) {
  const reader = connect(path, true);
  let count;
  try { count = appliedCount(reader); } finally { reader.close(); }
  if (count === migrations.length) return null;
  const copy = path + '.' + Date.now() + '.backup.sqlite';
  await backupDatabase(path, copy);
  const db = connect(path);
  try { install(db, appliedCount(db)); } finally { db.close(); }
  return copy;
}
