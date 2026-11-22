import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { handleAiUpdate, runAiGroupSuggestions } from '../worker/assistant.mjs';
import { handleGuestUpdate } from '../worker/guest.mjs';
import { AI_HISTORY_MESSAGES, AI_HISTORY_TTL_MS, aiPlan } from '../worker/assistant-llm.mjs';
import { VENUES, today, timeAt } from '../public/domain.mjs';

const root = new URL('../', import.meta.url), sqlite = new DatabaseSync(':memory:');
for (const name of readdirSync(new URL('migrations/', root)).filter(name => name.endsWith('.sql')).sort()) {
  sqlite.exec(readFileSync(new URL(`migrations/${name}`, root), 'utf8'));
}
class HistoryStatement {
  constructor(sql, params = []) { this.sql = sql; this.params = params; }
  bind(...params) { return new HistoryStatement(this.sql, params); }
  async first() { return sqlite.prepare(this.sql).get(...this.params) ?? null; }
  async run() { return { meta: sqlite.prepare(this.sql).run(...this.params) }; }
  async all() { return { results: sqlite.prepare(this.sql).all(...this.params) }; }
}
const DB = { prepare: sql => new HistoryStatement(sql), batch: rows => Promise.all(rows.map(row => row.all())) };
const originalNow = Date.now, originalFetch = globalThis.fetch;
let now = timeAt(today(), 16 * 60), sequence = 1, lastPayload;
Date.now = () => now;
const env = { DB, LETOVO_API_KEY: 'fixture-school-key', TELEGRAM_BOT_TOKEN: '100:fixture' };
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://llm.letovo.site/api/chat/completions');
  lastPayload = JSON.parse(options.body);
  return Response.json({ choices: [{ message: { content: JSON.stringify({ intent: 'chat', reply: 'Понял.' }) }, finish_reason: 'stop' }] });
};
const services = { send: async () => ({ ok: true }), snapshot: async () => ({ currentDate: today(now), venues: VENUES, mine: [] }),
  telegram: async method => { assert.ok(['answerGuestQuery','editMessageText'].includes(method)); return { ok: true, result: { inline_message_id: `history-guest-${sequence}` } }; } };
async function ask(text, actor = 42, chatId = 42) {
  now += 6 * 60_000; // Above the request-rate window, while retaining dialogue.
  return handleAiUpdate({ update_id: sequence++, message: { from: { id: actor },
    chat: { id: chatId, type: chatId < 0 ? 'supergroup' : 'private' }, text } }, env, services);
}
const row = (actor = '42', chat = '42') => sqlite.prepare('SELECT * FROM ai_history WHERE actor_id=? AND chat_id=?').get(actor, chat);
const payloadText = () => JSON.stringify(lastPayload.messages);
try {
  for (let index = 0; index < 21; index++) await ask(`remember-marker-${index}`);
  assert.equal(JSON.parse(row().messages).length, AI_HISTORY_MESSAGES);
  assert.equal(JSON.parse(row().messages)[0].content, 'remember-marker-1', 'Keep the last twenty complete exchanges');
  assert.match(payloadText(), /remember-marker-0/, 'The model receives twenty previous exchanges, not only three or five');
  assert.equal(lastPayload.messages.length, 2 + 40 + 1);
  assert.match(payloadText(), /История: \d{4}-\d{2}-\d{2} \d{2}:\d{2} МСК/);
  assert.ok(JSON.parse(row().messages).every(message => Number.isSafeInteger(message.createdAt)));

  await ask('private-user-43-marker', 43, 43);
  assert.ok(!payloadText().includes('remember-marker'), 'Another user cannot inherit this history');
  await ask('@LetovoFitBot group-42-marker', 42, -99);
  assert.ok(!payloadText().includes('remember-marker'), 'Same user in another chat starts separately');
  await ask('@LetovoFitBot group-43-marker', 43, -99);
  assert.ok(payloadText().includes('group-42-marker'), 'Users in the same group now share history');
  assert.match(payloadText(), /id=42/);
  assert.equal(JSON.parse(lastPayload.messages[1].content.replace(/^Context: /, '')).currentActor.id, '43');

  await handleGuestUpdate({ update_id: sequence++, guest_message: { guest_query_id: 'history-query-1',
    from: { id: 42 }, chat: { id: 42, type: 'private' }, text: 'guest-history-marker' } }, env, services);
  assert.ok(!payloadText().includes('remember-marker'), 'Coincident guest and bot PM IDs stay isolated');
  assert.ok(sqlite.prepare('SELECT id FROM ai_chat_history WHERE scope=?').get('guest:private:42:42:0'));
  await handleGuestUpdate({ update_id: sequence++, guest_message: { guest_query_id: 'history-query-pair-1',
    from: { id: 42, first_name: 'Первый' }, chat: { id: 43, type: 'private' }, text: 'pair-shared-marker' } }, env, services);
  await handleGuestUpdate({ update_id: sequence++, guest_message: { guest_query_id: 'history-query-pair-2',
    from: { id: 43, first_name: 'Второй' }, chat: { id: 42, type: 'private' }, text: 'А на час?' } }, env, services);
  assert.match(payloadText(), /pair-shared-marker/, 'A->B and B->A guest queries share the same conversation');
  assert.match(payloadText(), /Первый/);
  assert.equal(JSON.parse(lastPayload.messages[1].content.replace(/^Context: /, '')).currentActor.id, '43');
  await handleGuestUpdate({ update_id: sequence++, guest_message: { guest_query_id: 'history-query-other-pair',
    from: { id: 44 }, chat: { id: 42, type: 'private' }, text: 'third-person-chat' } }, env, services);
  assert.ok(!payloadText().includes('pair-shared-marker'), 'A third person calling in another private chat cannot inherit the pair history');

  // Seed a long previous message to ensure the planner no longer cuts it at 800.
  const extended = JSON.parse(row().messages);
  extended[0].content = 'x'.repeat(1100) + 'long-message-tail-marker';
  sqlite.prepare('UPDATE ai_history SET messages=? WHERE actor_id=? AND chat_id=?').run(JSON.stringify(extended), '42', '42');
  now = row().updated_at + 23 * 60 * 60_000;
  await ask('after-23-hours-marker');
  assert.match(payloadText(), /long-message-tail-marker/);
  assert.match(payloadText(), /remember-marker-20/, 'Context survives an overnight pause');
  now = row().updated_at + AI_HISTORY_TTL_MS - 6 * 60_000;
  await ask('at-24-hour-boundary');
  assert.match(payloadText(), /after-23-hours-marker/, 'The full 24-hour boundary is retained');
  now = row().updated_at + AI_HISTORY_TTL_MS + 1;
  await ask('fresh-after-expiry');
  assert.equal(lastPayload.messages.length, 3, 'Expired history is not sent to the model');
  assert.equal(JSON.parse(row().messages).length, 2);
  await runAiGroupSuggestions(env, services, now);
  assert.ok(row());
  assert.equal(row('43', '43'), undefined, 'Cleanup uses the same retention window');

  await aiPlan('уточни дату', { currentDate: today(now), venues: VENUES }, [{ role: 'user', content: 'legacy-before-timestamps' }], env);
  assert.match(payloadText(), /время не указано/);
  assert.match(lastPayload.messages[0].content, /Не повторяй старые действия/);
} finally {
  Date.now = originalNow;
  globalThis.fetch = originalFetch;
  sqlite.close();
}
console.log('Assistant history passed: 20 exchanges, dated 24-hour retention, shared group/pair history, author identity, current actor and cross-chat/PM isolation');
