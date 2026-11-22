import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { today, timeAt } from '../public/domain.mjs';

const root = new URL('../', import.meta.url);
execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });
const { default: worker, checkTelegramConnection } = await import('../dist/server/index.js');
const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys = ON');
for (const name of readdirSync(new URL('migrations/', root)).filter(name => name.endsWith('.sql')).sort()) {
  sqlite.exec(readFileSync(new URL(`migrations/${name}`, root), 'utf8'));
}
class GuestTestStatement {
  constructor(sql, params = []) { this.sql = sql; this.params = params; }
  bind(...params) { return new GuestTestStatement(this.sql, params); }
  async first() { return sqlite.prepare(this.sql).get(...this.params) ?? null; }
  async all() { return { results: sqlite.prepare(this.sql).all(...this.params), success: true }; }
  async run() { return { meta: sqlite.prepare(this.sql).run(...this.params), success: true }; }
}
const DB = { prepare: sql => new GuestTestStatement(sql), batch: async rows => {
  sqlite.exec('BEGIN');
  try { const results = []; for (const row of rows) results.push(await row.all()); sqlite.exec('COMMIT'); return results; }
  catch (error) { sqlite.exec('ROLLBACK'); throw error; }
} };
const originalNow = Date.now, originalFetch = globalThis.fetch;
let now = timeAt(today(), 16 * 60), sequence = 1, modelCalls = 0;
Date.now = () => now;
sqlite.function('unixepoch', () => Math.floor(now / 1000));
const day = today(now);
const env = { DB, TELEGRAM_BOT_TOKEN: '100:guest_fixture', TELEGRAM_WEBHOOK_SECRET: 'guest-secret', LETOVO_API_KEY: 'school-fixture' };
sqlite.prepare('INSERT INTO users(id,name,username,first_name,last_name,telegram_auth_at) VALUES(?,?,?,?,?,?)')
  .run('42', '', 'guest_fixture', 'Игрок', 'Тестовый', Math.floor(now / 1000));
sqlite.prepare('INSERT INTO ai_history(actor_id,chat_id,messages,updated_at) VALUES(?,?,?,?)')
  .run('42', '42', JSON.stringify([{ role: 'user', content: 'PRIVATE_HISTORY_SECRET' }]), now);
let plan = { intent: 'book', sport: 'Футбол', venueId: 'stadium', date: day, startMinute: 1140, endMinute: 1200, duration: 60, reply: 'Подберу время.' };
const calls = [];
let inlineCount = 0;
let failModel = false;
globalThis.fetch = async (url, options) => {
  const body = JSON.parse(options.body);
  if (url === 'https://llm.letovo.site/api/chat/completions') {
    assert.equal(calls.at(-1).method, 'answerGuestQuery', 'Acknowledge before waiting for the school API');
    if (failModel) throw new Error('School API unavailable');
    modelCalls++;
    assert.equal(body.model, 'deepseek-v4-flash');
    assert.ok(!JSON.stringify(body).includes('PRIVATE_HISTORY_SECRET'), 'Guest chat must not inherit PM history');
    return Response.json({ choices: [{ message: { content: JSON.stringify(plan) }, finish_reason: 'stop' }] });
  }
  const method = new URL(url).pathname.split('/').at(-1);
  assert.ok(['answerGuestQuery', 'answerCallbackQuery', 'editMessageText'].includes(method), `No private send or unrelated network call: ${method}`);
  const inlineId = method === 'answerGuestQuery' ? `guest-inline-${++inlineCount}` : undefined;
  calls.push({ method, body, inlineId });
  return Response.json({ ok: true, result: inlineId ? { inline_message_id: inlineId } : true });
};
async function update(data, id = sequence++) {
  return worker.fetch(new Request('https://fixture.invalid/api/telegram', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': env.TELEGRAM_WEBHOOK_SECRET },
    body: JSON.stringify({ update_id: id, ...data }) }), env, {});
}
const guest = (queryId, text, chatId = 42) => ({ guest_query_id: queryId, from: { id: 42 },
  chat: { id: chatId, type: 'private' }, message_id: sequence, text });
const answers = () => calls.filter(call => call.method === 'answerGuestQuery').map(call => {
  const edit = calls.find(edit => edit.method === 'editMessageText' && edit.body.inline_message_id === call.inlineId);
  return edit ? { ...call, body: { ...call.body, result: { ...call.body.result,
    input_message_content: { message_text: edit.body.text }, reply_markup: edit.body.reply_markup } } } : call;
});
const count = () => sqlite.prepare('SELECT count(*) n FROM bookings').get().n;
const confirm = (data, inlineId = 'guest-inline-1', actor = 42) => ({ callback_query: {
  id: `callback-${sequence}`, from: { id: actor }, data, inline_message_id: inlineId,
} });
try {
  const first = { guest_message: guest('guest-query-1', '@LetovoFitBot Забронируй футбол сегодня в 19:00 на час', 43) };
  assert.equal((await update(first)).status, 204);
  assert.equal(modelCalls, 1);
  assert.equal(count(), 0, 'A guest request offers confirmation even for an exact booking');
  assert.equal(answers().length, 1);
  const offer = answers()[0].body;
  assert.equal(offer.guest_query_id, 'guest-query-1');
  assert.match(offer.result.input_message_content.message_text, /свободные варианты/);
  const button = offer.result.reply_markup.inline_keyboard[0][0].callback_data;
  assert.match(button, /^ai:b:/);
  assert.equal(sqlite.prepare('SELECT chat_id FROM ai_proposals LIMIT 1').get().chat_id, 'guest:private:43:0');
  await update(first); // same query, different update_id
  assert.equal(modelCalls, 1, 'Guest query deduplicated independently of Telegram update id');
  assert.equal(answers().length, 1);
  await update(confirm(button, 'guest-inline-1', 43));
  assert.equal(count(), 0, 'Other chat participants cannot book for the requester');
  await update(confirm(button, 'unknown-inline'));
  assert.equal(count(), 0, 'Unknown inline message is rejected');
  await update(confirm(button));
  assert.equal(count(), 1);
  assert.equal(calls.at(-1).method, 'editMessageText');
  assert.equal(calls.at(-1).body.inline_message_id, 'guest-inline-1');
  assert.equal(calls.at(-1).body.chat_id, undefined, 'Guest reply edited in place, never sent to a coincident PM id');
  assert.match(calls.at(-1).body.text, /Готово/);
  await update(confirm(button));
  assert.equal(count(), 1, 'Repeated confirmation cannot duplicate a booking');

  plan = { intent: 'cancel', sport: 'Футбол', date: day, startMinute: 1140, reply: 'Какую игру отменить?' };
  await update({ guest_message: { ...guest('guest-friend-cancel', 'Отмени мою бронь на футбол сегодня в 19:00', 42), from: { id: 43 } } });
  assert.equal(count(), 1, 'Shared context never grants a friend ownership of the requester booking');
  assert.match(answers().at(-1).body.result.input_message_content.message_text, /Не нашёл подходящей своей/);
  failModel = true;
  await update({ guest_message: guest('guest-cancel-fallback', '@LetovoFitBot отмени бронь', 43) });
  assert.match(answers().at(-1).body.result.input_message_content.message_text, /Школьный ИИ временно недоступен/);
  assert.match(answers().at(-1).body.result.reply_markup.inline_keyboard[0][0].callback_data, /^ai:b:/);
  assert.equal(count(), 1, 'Offline cancellation still requires confirmation');
  failModel = false;
  await update({ guest_message: guest('guest-cancel', 'Отмени мою бронь на футбол сегодня в 19:00', 99) });
  assert.equal(count(), 1, 'Guest cancellation requires confirmation');
  const cancelButton = answers().at(-1).body.result.reply_markup.inline_keyboard[0][0].callback_data;
  const cancelInline = answers().at(-1).inlineId;
  await update(confirm(cancelButton, 'guest-inline-1'));
  assert.equal(count(), 1, 'An inline message in another chat cannot confirm this cancellation');
  await update(confirm(cancelButton, cancelInline));
  assert.equal(count(), 0);

  plan = { intent: 'chat', reply: 'Уточни продолжительность игры.' };
  await update({ guest_message: { ...guest('guest-reply', 'На час'), reply_to_message: { text: 'Играем в футбол сегодня в 19:00' } } });
  assert.match(answers().at(-1).body.result.input_message_content.message_text, /продолжительность/);
  now += 16 * 60_000;
  await update(confirm(button));
  assert.equal(calls.at(-1).method, 'answerCallbackQuery');
  assert.match(calls.at(-1).body.text, /устарела/);

  const beforeHelp = modelCalls;
  await update({ guest_message: guest('guest-help', '@letovofitbot что ты можешь?') });
  assert.equal(modelCalls, beforeHelp, 'Basic help works even when the LLM is down');
  assert.match(answers().at(-1).body.result.input_message_content.message_text, /Бронь:/);
  failModel = true;
  await update({ guest_message: guest('guest-model-outage', '@LetovoFitBot подбери теннис') });
  assert.match(answers().at(-1).body.result.input_message_content.message_text, /Школьный ИИ сейчас не ответил/);
  assert.equal(count(), 0, 'API outage cannot create or cancel a booking');
  await update({ guest_message: guest('guest-basic-fallback', '@LetovoFitBot Забронь на 19 сегодня на футбол') });
  assert.match(answers().at(-1).body.result.input_message_content.message_text, /Школьный ИИ временно недоступен/);
  assert.match(answers().at(-1).body.result.reply_markup.inline_keyboard[0][0].callback_data, /^ai:b:/);
  assert.equal(count(), 0, 'Basic fallback only proposes a booking');

  const settings = [];
  globalThis.fetch = async (url, options) => {
    const method = new URL(url).pathname.split('/').at(-1), body = JSON.parse(options.body);
    settings.push({ method, body });
    const result = method === 'getMe' ? { username: 'LetovoFitBot', supports_guest_queries: false }
      : method === 'getWebhookInfo' ? { url: 'https://fixture.invalid/api/telegram', allowed_updates: ['message', 'callback_query', 'inline_query'] } : true;
    return Response.json({ ok: true, result });
  };
  assert.equal((await checkTelegramConnection(env, 'https://fixture.invalid')).status, 'webhook_restored');
  assert.deepEqual(settings.find(call => call.method === 'setMySettings').body, { supports_guest_queries: true, callback_query_mode: 'auto' });
  assert.ok(settings.find(call => call.method === 'setWebhook').body.allowed_updates.includes('guest_message'));
} finally {
  Date.now = originalNow;
  globalThis.fetch = originalFetch;
  sqlite.close();
}
console.log('Guest built Worker passed: in-chat AI, booking/cancel confirmation, inline edits, requester/scope/expiry checks, dedup, PM isolation and activation');
