import assert from 'node:assert/strict';
import { handleInlineQuery, inlineResults, inlineVenues } from '../worker/inline.mjs';
import { makeWorker, checkTelegramConnection } from '../worker/index.mjs';

// Filtering by Russian venue name and sport, with ё/е normalization.
assert.deepEqual(inlineVenues('теннис').map((venue) => venue.id), ['tennis-1', 'tennis-2']);
assert.deepEqual(inlineVenues('КОРТ 2').map((venue) => venue.id), ['tennis-2']);
assert.deepEqual(inlineVenues('волейбол').map((venue) => venue.id), ['volleyball']);
assert.deepEqual(inlineVenues('стадион').map((venue) => venue.id), ['stadium']);
assert.deepEqual(inlineVenues('турники').map((venue) => venue.id), ['workout-1', 'workout-2']);
assert.equal(inlineVenues('').length, 9, 'Empty query shows all public venues');
assert.equal(inlineVenues('несуществующий спорт').length, 0);

const results = inlineResults('теннис');
assert.equal(results.length, 3);
assert.equal(results[0].id, 'main');
assert.match(results[0].title, /Letovo\.Fit/);
for (const result of results) {
  assert.equal(result.type, 'article');
  assert.ok(result.title.length > 0);
  assert.ok(result.description.length > 0);
  assert.match(result.input_message_content.message_text, /Letovo\.Fit/);
  assert.match(result.input_message_content.message_text, /приложени/iu);
  assert.deepEqual(result.reply_markup.inline_keyboard, [[{
    text: 'Открыть Letovo.Fit',
    url: 'https://t.me/LetovoFitBot?startapp',
  }]]);
  assert.ok(!result.reply_markup.inline_keyboard.flat().some((button) => /venue=|\?startapp=\w+/.test(button.url)),
    'Venue parameter is not used because the Mini App does not support it');
}

// The Telegram call is injected: no network, no DB, no model.
const calls = [];
const okTelegram = async (env, method, payload) => {
  calls.push({ env, method, payload });
  return { ok: true, result: true };
};
assert.equal(await handleInlineQuery({
  id: 'inline-1', query: 'баскетбол', from: { id: 42 }, chat_type: 'group',
}, { TELEGRAM_BOT_TOKEN: 'unused-injected' }, okTelegram), true);
assert.equal(calls.length, 1);
assert.equal(calls[0].method, 'answerInlineQuery');
assert.equal(calls[0].payload.inline_query_id, 'inline-1');
assert.equal(calls[0].payload.cache_time, 0);
assert.equal(calls[0].payload.is_personal, true);
assert.equal(calls[0].payload.button, undefined, 'Inline search does not push users into a private chat');
assert.deepEqual(calls[0].payload.results.slice(1).map((result) => result.id), [
  'venue:multi', 'venue:basketball-2', 'venue:basketball-3',
]);
assert.equal(await handleInlineQuery({ query: 'tennis' }, {}, okTelegram), false, 'Empty inline_query id is ignored');
assert.equal(calls.length, 1);

// Webhook routing reaches only answerInlineQuery. Environment has no D1 or model key,
// so any mutation or LLM attempt would fail.
const routed = [];
globalThis.fetch = async (url, options) => {
  routed.push({ method: String(url).split('/').at(-1), body: JSON.parse(options.body) });
  return Response.json({ ok: true, result: true });
};
const worker = makeWorker({});
const response = await worker.fetch(new Request('https://fixture.invalid/api/telegram', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'hook-secret' },
  body: JSON.stringify({ update_id: 1, inline_query: { id: 'routed-1', query: 'волейбол', from: { id: 42 } } }),
}), { TELEGRAM_BOT_TOKEN: '100:fixture', TELEGRAM_WEBHOOK_SECRET: 'hook-secret' }, {});
assert.equal(response.status, 204);
assert.deepEqual(routed.map((call) => call.method), ['answerInlineQuery']);
assert.equal(routed[0].body.results.length, 2);
assert.equal(routed[0].body.cache_time, 0);
assert.equal(routed[0].body.is_personal, true);

// Webhook restoration includes inline_query in both condition and payload.
const webhookCalls = [];
globalThis.fetch = async (url, options) => {
  const method = String(url).split('/').at(-1);
  const body = JSON.parse(options.body);
  webhookCalls.push({ method, body });
  if (method === 'getMe') return Response.json({ ok: true, result: { id: 100, username: 'LetovoFitBot', supports_guest_queries: true, supports_inline_queries: true } });
  if (method === 'setMySettings') return Response.json({ ok: true, result: true });
  if (method === 'getWebhookInfo') return Response.json({ ok: true, result: {
    url: 'https://fixture.invalid/api/telegram', allowed_updates: ['message', 'callback_query'],
  } });
  if (method === 'setWebhook') return Response.json({ ok: true, result: true });
  throw new Error(`Unexpected Telegram method: ${method}`);
};
const restored = await checkTelegramConnection({ TELEGRAM_BOT_TOKEN: '100:fixture', TELEGRAM_WEBHOOK_SECRET: 'hook-secret' }, 'https://fixture.invalid');
assert.equal(restored.status, 'webhook_restored');
const setWebhook = webhookCalls.find((call) => call.method === 'setWebhook');
assert.deepEqual(setWebhook.body.allowed_updates, ['message', 'callback_query', 'inline_query', 'guest_message']);
assert.deepEqual(webhookCalls.find(call => call.method === 'setMySettings').body, { supports_guest_queries: true, supports_inline_queries: false, callback_query_mode: 'auto' });

webhookCalls.length = 0;
globalThis.fetch = async (url, options) => {
  const method = String(url).split('/').at(-1);
  webhookCalls.push({ method, body: JSON.parse(options.body) });
  if (method === 'getMe') return Response.json({ ok: true, result: { id: 100, username: 'LetovoFitBot', supports_guest_queries: true } });
  if (method === 'getWebhookInfo') return Response.json({ ok: true, result: {
    url: 'https://fixture.invalid/api/telegram',
    allowed_updates: ['message', 'callback_query', 'inline_query', 'guest_message'],
    last_error_message: 'An old delivery timeout', pending_update_count: 0,
  } });
  throw new Error(`Unexpected Telegram method: ${method}`);
};
const connected = await checkTelegramConnection({ TELEGRAM_BOT_TOKEN: '100:fixture', TELEGRAM_WEBHOOK_SECRET: 'hook-secret' }, 'https://fixture.invalid');
assert.equal(connected.status, 'connected');
assert.ok(!webhookCalls.some((call) => call.method === 'setWebhook'), 'No needless webhook reset');
assert.ok(!webhookCalls.some((call) => call.method === 'setMySettings'), 'Already configured guest-only mode does not need resetting');

// Inline mode must also be disabled when Guest Mode and webhook are already set.
const configuredFetch = globalThis.fetch;
webhookCalls.length = 0;
globalThis.fetch = async (url, options) => {
  const method = String(url).split('/').at(-1);
  if (method === 'getMe') return Response.json({ok:true,result:{username:'LetovoFitBot',supports_guest_queries:true,supports_inline_queries:true}});
  if (method === 'setMySettings') {
    const body=JSON.parse(options.body);assert.equal(body.supports_inline_queries,false);
    webhookCalls.push({method,body});return Response.json({ok:true,result:true});
  }
  return configuredFetch(url,options);
};
assert.equal((await checkTelegramConnection({ TELEGRAM_BOT_TOKEN:'100:fixture', TELEGRAM_WEBHOOK_SECRET:'hook-secret' },'https://fixture.invalid')).status,'connected');
assert.equal(webhookCalls.filter(call=>call.method==='setMySettings').length,1);
assert.ok(!webhookCalls.some(call=>call.method==='setWebhook'));

console.log('Inline mode passed: Russian venue search, main card, no venue start parameter, injected answer flags/button, no mutations or LLM, webhook routing and inline_query restoration');
