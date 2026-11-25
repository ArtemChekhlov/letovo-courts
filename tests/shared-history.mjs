import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { sharedHistoryScope, beginSharedHistory, loadSharedHistory, finishSharedHistory } from '../worker/assistant-history.mjs';
import { AI_HISTORY_TTL_MS } from '../worker/assistant-llm.mjs';

const root = new URL('../', import.meta.url), sql = new DatabaseSync(':memory:');
for (const name of readdirSync(new URL('migrations/', root)).filter(name => name.endsWith('.sql') && name < '0017').sort()) {
  sql.exec(readFileSync(new URL(`migrations/${name}`, root), 'utf8'));
}
const now = Date.now();
function seed(actor, chat, text) {
  sql.prepare('INSERT INTO ai_history(actor_id,chat_id,messages,updated_at) VALUES(?,?,?,?)').run(actor, chat,
    JSON.stringify([{ role: 'user', content: text, createdAt: now - 1000 },
      { role: 'assistant', content: JSON.stringify({ reply: 'Ответ', bookingId: 'DO_NOT_SHARE_INTERNAL_PLAN' }) }]), now - 1000);
}
seed('42', 'guest:private:43:0', 'from-42-to-43');
seed('43', 'guest:private:42:0', 'from-43-to-42');
seed('44', 'guest:private:42:0', 'from-44-to-42');
seed('42', '42', 'PRIVATE_BOT_DIALOG');
seed('42', '-99', 'normal-group');
seed('43', 'guest:supergroup:-99:0', 'guest-group');
seed('43', 'guest:group:-98:3', 'topic-3');
sql.exec(readFileSync(new URL('migrations/0017_shared_chat_history.sql', root), 'utf8'));
assert.equal(sql.prepare('SELECT count(*) n FROM ai_chat_history WHERE scope=?').get('guest:private:42:43:0').n, 2);
assert.equal(sql.prepare('SELECT count(*) n FROM ai_chat_history WHERE scope=?').get('guest:private:42:44:0').n, 1);
assert.equal(sql.prepare('SELECT count(*) n FROM ai_chat_history WHERE scope=?').get('chat:group:-99:0').n, 2);
assert.equal(sql.prepare('SELECT count(*) n FROM ai_chat_history WHERE scope=?').get('chat:group:-98:3').n, 1);
const migrated = JSON.stringify(sql.prepare('SELECT * FROM ai_chat_history').all());
assert.ok(!migrated.includes('PRIVATE_BOT_DIALOG'));
assert.ok(!migrated.includes('DO_NOT_SHARE_INTERNAL_PLAN'));
const beforeExpansion=sql.prepare('SELECT id,scope,user_text FROM ai_chat_history ORDER BY id').all();
sql.exec(readFileSync(new URL('migrations/0020_full_chat_messages.sql',root),'utf8'));
assert.deepEqual(sql.prepare('SELECT id,scope,user_text FROM ai_chat_history ORDER BY id').all(),beforeExpansion,'Expand messages without dropping existing history');

class SharedStatement {
  constructor(text, params = []) { this.text = text; this.params = params; }
  bind(...params) { return new SharedStatement(this.text, params); }
  async first() { return sql.prepare(this.text).get(...this.params) ?? null; }
  async run() { return { meta: sql.prepare(this.text).run(...this.params) }; }
  async all() { return { results: sql.prepare(this.text).all(...this.params) }; }
}
const env = { DB: { prepare: text => new SharedStatement(text) } };
const guest = (actor, peer, type = 'private', thread = 0) => ({ from: { id: actor }, guest_query_id: 'query',
  chat: { id: `guest:${type}:${peer}:${thread}`, type: 'supergroup' } });
assert.equal(sharedHistoryScope(guest(42, 43)), sharedHistoryScope(guest(43, 42)));
assert.notEqual(sharedHistoryScope(guest(42, 43)), sharedHistoryScope(guest(44, 42)));
assert.equal(sharedHistoryScope(guest(42, -99, 'supergroup')), sharedHistoryScope({ from: { id: 43 }, chat: { id: -99, type: 'supergroup' } }));
assert.notEqual(sharedHistoryScope(guest(42, -99, 'supergroup', 3)), sharedHistoryScope(guest(43, -99, 'supergroup', 4)));
assert.equal(sharedHistoryScope({ from: { id: 42 }, chat: { id: 42, type: 'private' } }), null);

const scope = 'chat:group:-100:0';
// Simultaneous requests append independent rows; the second can see the first
// user's question even while the first model call is still in flight.
const [first, second] = await Promise.all([
  beginSharedHistory(env, scope, { id: 42, first_name: 'Первый' }, 'Хочу теннис', now),
  beginSharedHistory(env, scope, { id: 43, username: 'second_fixture' }, 'А на час?', now + 1),
]);
assert.match(JSON.stringify(await loadSharedHistory(env, scope, second)), /Хочу теннис/);
await Promise.all([
  finishSharedHistory(env, first, ['Уточни время.'], now + 3),
  finishSharedHistory(env, second, ['Подберу варианты.'], now + 4),
]);
let history = await loadSharedHistory(env, scope, -1);
assert.equal(history.length, 4);
assert.deepEqual(history.map(item => item.actorId), ['42', '42', '43', '43']);
assert.equal(history[2].authorName, '@second_fixture');
for (let index = 0; index < 25; index++) {
  const id = await beginSharedHistory(env, scope, { id: index % 2 ? 42 : 43 }, `turn-${index}`, now + 10 + index);
  await finishSharedHistory(env, id, ['Ответ'], now + 10 + index);
}
history = await loadSharedHistory(env, scope, -1);
assert.equal(history.length,54,'Keep all fitting exchanges across participants, beyond the old cap');
assert.equal(history[0].content,'Хочу теннис');
const fullScope='chat:group:long-message:0',fullText='А'.repeat(3100)+'long-shared-tail';
const longId=await beginSharedHistory(env,fullScope,{id:42},fullText,now);
await finishSharedHistory(env,longId,['Ответ'],now+1);
assert.equal((await loadSharedHistory(env,fullScope,-1))[0].content,fullText,'Preserve long messages beyond the legacy 2000-character column');
const newest = sql.prepare('SELECT max(updated_at) t FROM ai_chat_history WHERE scope=?').get(scope).t;
await beginSharedHistory(env, scope, { id: 42 }, 'at-one-day', newest + AI_HISTORY_TTL_MS);
assert.equal((await loadSharedHistory(env, scope, -1)).length,55,'Old context survives a full day of inactivity');
await beginSharedHistory(env, scope, { id: 43 }, 'expired-start', newest + AI_HISTORY_TTL_MS * 2 + 1);
assert.equal((await loadSharedHistory(env, scope, -1)).length, 1, 'After expiry a friend also starts a fresh shared context');
sql.close();
console.log('Shared history passed: safe legacy migration, reciprocal guest pair IDs, normal/guest groups, separate topics/PMs, concurrent appends, speaker labels, budgeted exchanges and 24-hour expiry');
