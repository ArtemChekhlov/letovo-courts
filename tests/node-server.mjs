import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { moveDate, today } from '../public/domain.mjs';
import { initializeDatabase, openDatabase } from '../server/sqlite.mjs';
import { settings, start } from '../server/runtime.mjs';
import { pollingInbox, telegramTransport } from '../server/telegram.mjs';
import { callTelegramBotApi } from '../worker/api.mjs';
import { aiTranscribe } from '../worker/assistant-llm.mjs';

const token = '123:local_fixture';
const tomorrow = moveDate(today(), 1);
const proposal = { venueId: 'tennis-1', date: tomorrow, startMinute: 960, endMinute: 1020, visibility: 'open', maxParticipants: 4 };
const config = { PORT: '0', COURTS_ORIGIN: 'https://letovo.test', TELEGRAM_MODE: 'webhook',
  TELEGRAM_BOT_TOKEN: token, TELEGRAM_WEBHOOK_SECRET: 'local_test' };

function identity(id) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id, username: 'player_' + id }) });
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', createHmac('sha256', secret).update([...params].map(pair => pair.join('=')).join('\n')).digest('hex'));
  return params.toString();
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'letovo-http-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'test.sqlite');
  initializeDatabase(path);
  return path;
}

function fakeTelegram(hook = config.COURTS_ORIGIN + '/api/telegram', getUpdates) {
  const calls = [];
  return {
    calls, close: async () => {},
    async fetch(url, options) {
      const method = new URL(url).pathname.split('/').at(-1);
      const data = JSON.parse(options.body);
      calls.push({ method, data });
      assert.equal(options.redirect, 'error');
      let result = { message_id: 123 };
      if (method === 'getMe') result = { username: 'LetovoFitBot', supports_guest_queries: true };
      if (method === 'getWebhookInfo') result = { url: hook };
      if (method === 'getUpdates') result = await getUpdates(data, options.signal);
      assert.ok(!method.startsWith('set') && !method.startsWith('delete'));
      return Response.json({ ok: true, result });
    },
  };
}
function app(server) {
  const origin = 'http://127.0.0.1:' + server.port;
  const request = (path, options) => fetch(origin + path, options);
  const call = (action, data, id = 42) => request(action ? '/api/action' : '/api/state', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initData: identity(id), date: tomorrow, action, data }),
  });
  return { request, call };
}

test('school HTTP server serves only public assets and respects Telegram identity, booking conflicts and persistence', async t => {
  const path = fixture(t);
  const telegram = fakeTelegram();
  const options = settings({ ...config, COURTS_DB: path, REMINDER_TRIGGER_SECRET: 'unused' });
  let service = await start(options, telegram);
  try {
    const { request, call } = app(service);
    assert.deepEqual(await (await request('/healthz')).json(), { ok: true });
    for (const hidden of ['/server/cli.mjs', '/.courts-env', '/.git/config', '/.data/courts.sqlite', '/api/reminders', '/maps/../package.json']) {
      assert.equal((await request(hidden)).status, 404);
    }
    const root = await request('/');
    assert.match(await root.text(), /id="game-search"/);
    assert.equal((await request('/', { headers: { 'If-None-Match': root.headers.get('etag') } })).status, 304);
    assert.match(await (await request('/?tgWebAppStartParam=usage')).text(), /data-dashboard-page/);
    assert.equal((await request('/maps/letovo-satellite.jpg', { method: 'HEAD' })).headers.get('content-type'), 'image/jpeg');
    assert.equal((await request('/api/state', { method: 'POST', body: '{}' })).status, 401);
    assert.equal((await request('/api/state', { method: 'POST', body: ' '.repeat(70000) })).status, 413);
    for (const id of [42,43]) assert.equal((await call('saveProfile', { firstName: 'Тест', lastName: 'Игрок' }, id)).status, 200);
    const game = await (await call('book', proposal)).json();
    assert.equal(game.mine.length, 1);
    assert.equal((await (await call('book', proposal)).json()).mine.length, 1);
    assert.equal((await call('book', proposal, 43)).status, 409);
    const hook = { method: 'POST', body: JSON.stringify({ update_id: 123, message: {
      text: '/start', from: { id: 42 }, chat: { id: 42, type: 'private' },
    } }) };
    assert.equal((await request('/api/telegram', hook)).status, 403);
    hook.headers = { 'X-Telegram-Bot-Api-Secret-Token': config.TELEGRAM_WEBHOOK_SECRET };
    for (let i = 0; i < 2; i++) assert.equal((await request('/api/telegram', hook)).status, 204);
    assert.equal(telegram.calls.filter(x => x.method === 'sendMessage').length, 1);
    await service.close();
    service = await start(options, telegram);
    const next = app(service);
    assert.equal((await (await next.call()).json()).mine[0].id, game.mine[0].id);
    const repeat = { ...proposal, startMinute: 1080, endMinute: 1140, sourceBookingId: game.mine[0].id };
    assert.equal((await next.call('book', repeat, 43)).status, 403);
    const second = await (await next.call('book', repeat)).json();
    assert.equal(second.mine.length, 2);
    const repeated = second.mine.find(g => g.startMinute === repeat.startMinute);
    assert.notEqual(repeated.id, repeat.sourceBookingId);
    assert.equal((await (await next.call('book', repeat)).json()).mine.length, 2);
    assert.equal((await (await next.call('cancel', { bookingId: repeated.id })).json()).mine.length, 1);
    assert.equal((await (await next.call('cancel', { bookingId: game.mine[0].id })).json()).mine.length, 0);
    assert.equal((await next.call('book', proposal, 43)).status, 200);
  } finally { await service.close(); }
});

test('booking and schedule respond while Telegram is still delivering a card', async t => {
  const path = fixture(t);
  const telegram = fakeTelegram();
  const fetch = telegram.fetch;
  const sent = Promise.withResolvers(), release = Promise.withResolvers();
  telegram.fetch = async (url, options) => {
    if (String(url).endsWith('/sendMessage')) {
      sent.resolve();
      await release.promise;
    }
    return fetch(url, options);
  };
  const service = await start(settings({ ...config, COURTS_DB: path }), telegram);
  try {
    const { call } = app(service);
    await call('saveProfile', { firstName: 'Тест', lastName: 'Игрок' });
    await call('settings', { notificationMode: 'all' });
    const booking = call('book', proposal);
    const [response] = await Promise.race([
      Promise.all([booking, sent.promise]),
      delay(3000, undefined, { ref: false }).then(() => assert.fail('Slow card blocked the booking response')),
    ]);
    assert.equal((await response.json()).mine.length, 1);
    assert.equal((await (await call()).json()).mine.length, 1);
    assert.equal(telegram.calls.filter(c => c.method === 'sendMessage').length, 0);
  } finally {
    release.resolve();
    await service.close();
  }
  assert.equal(telegram.calls.filter(c => c.method === 'sendMessage').length, 1);
});

test('off mode never sends Telegram traffic, polling never takes over a webhook', async t => {
  const path = fixture(t);
  for (const mode of ['off', 'polling']) {
    const telegram = fakeTelegram();
    const server = await start(settings({ ...config, COURTS_DB: path, TELEGRAM_MODE: mode, REMINDERS_ENABLED: '1' }), telegram);
    try {
      assert.equal(server.mode, 'off');
      assert.equal((await app(server).request('/api/telegram', { method: 'POST' })).status, 404);
      assert.deepEqual(telegram.calls.map(call => call.method), mode === 'off' ? [] : ['getMe', 'getWebhookInfo']);
    } finally { await server.close(); }
  }
});

test('retention still runs without a bot token, scheduled messages or network access', async t => {
  const path = fixture(t);
  const { db } = openDatabase(path);
  const day = 86_400_000;
  try {
    const inbox = pollingInbox(db, '123');
    for (const [id, age] of [[1, 31 * day], [2, 2 * day], [3, 1000]]) {
      const then = Date.now() - age;
      db.prepare('INSERT INTO ai_history VALUES (?, ?, ?, ?)').run(String(id), '123', '[]', then);
      db.prepare("INSERT INTO bot_interactions(id,kind,input_type,started_at,last_seen_at) VALUES(?,'message','text',?,?)")
        .run(String(id), then, then);
      inbox.store([{ update_id: id }], then);
    }
  } finally { db.close(); }
  const telegram = fakeTelegram();
  const service = await start(settings({ PORT: '0', COURTS_DB: path }), telegram);
  await service.close();
  assert.deepEqual(telegram.calls, []);
  const restored = openDatabase(path);
  try {
    const { db } = restored;
    assert.deepEqual(db.prepare('SELECT actor_id FROM ai_history').all().map(r => r.actor_id), ['3']);
    assert.deepEqual(db.prepare('SELECT id,outcome FROM bot_interactions ORDER BY id').all().map(r => [r.id, r.outcome]),
      [['2', 'interrupted'], ['3', 'processing']]);
    assert.deepEqual(pollingInbox(db, '123').ready(Date.now()).map(r => r.id), [3]);
  } finally { restored.db.close(); }
});

test('polling conflict stops reminders without taking the Mini App offline', async t => {
  const path = fixture(t);
  const telegram = fakeTelegram('');
  const fetch = telegram.fetch;
  const rejected = Promise.withResolvers();
  telegram.fetch = async (url, options) => {
    if (!String(url).endsWith('/getUpdates')) return fetch(url, options);
    rejected.resolve();
    return Response.json({ ok: false, error_code: 409 }, { status: 409 });
  };
  const service = await start(settings({ ...config, COURTS_DB: path, TELEGRAM_MODE: 'polling', REMINDERS_ENABLED: '1' }), telegram);
  try {
    await rejected.promise;
    for (let i = 0; service.mode !== 'off' && i < 20; i++) await delay(10);
    assert.equal(service.mode, 'off');
    assert.equal(service.tick(), undefined);
    assert.deepEqual(telegram.calls.map(c => c.method), ['getMe', 'getWebhookInfo']);
    assert.equal((await app(service).request('/healthz')).status, 200);
  } finally { await service.close(); }
});

test('pending callback survives restart, retries do not double book and late updates reach the same database', async t => {
  const path = fixture(t);
  const { db } = openDatabase(path);
  const proposalId = randomUUID();
  const callback = { id: 'button', data: 'ai:b:' + proposalId, from: { id: 42 }, message: { message_id: 17, chat: { id: 42, type: 'private' } } };
  try {
    db.exec("INSERT INTO users(id,name,first_name,last_name,telegram_auth_at) VALUES('42','','Тест','Игрок',1)");
    db.prepare("INSERT INTO ai_proposals(id,actor_id,chat_id,payload,expires_at) VALUES(?,'42','42',?,?)")
      .run(proposalId, JSON.stringify(proposal), Date.now() + 60000);
    pollingInbox(db, '123').store([{ update_id: 6, callback_query: callback }], Date.now());
  } finally { db.close(); }
  const telegram = fakeTelegram('', async (data, signal) => {
    if (data.offset === 7) return [{ update_id: 7, callback_query: callback }];
    await delay(30000, undefined, { signal });
    return [];
  });
  const service = await start(settings({ ...config, TELEGRAM_MODE: 'polling', COURTS_DB: path }), telegram);
  try {
    assert.equal(service.mode, 'polling');
    const { request, call } = app(service);
    assert.equal((await request('/api/telegram', { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': config.TELEGRAM_WEBHOOK_SECRET } })).status, 404);
    for (let n = 0; n < 80 && telegram.calls.filter(c => c.method === 'answerCallbackQuery').length < 2; n++) await delay(30);
    const state = await (await call()).json();
    assert.equal(state.botAvailable, true);
    assert.equal(state.mine.length, 1);
    assert.equal(state.mine[0].venueId, 'tennis-1');
    assert.deepEqual(telegram.calls.filter(c => c.method === 'getUpdates').map(c => c.data.offset), [7, 8]);
    assert.equal(telegram.calls.filter(c => c.method === 'answerCallbackQuery').length, 2);
  } finally { await service.close(); }
  const reopened = openDatabase(path);
  try {
    assert.equal(pollingInbox(reopened.db,'123').size(), 0);
    assert.equal(reopened.db.prepare('SELECT status FROM ai_proposals').get().status, 'done');
  } finally { reopened.db.close(); }
});

test('only Telegram API and voice downloads use the dedicated CONNECT transport, no direct fallback', async () => {
  assert.throws(() => telegramTransport('invalid:secret'), /TELEGRAM_PROXY_URL/);
  const seen = [];
  const proxy = createServer();
  proxy.on('connect', (request, socket) => {
    seen.push(request.url);
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const tunnel = telegramTransport('http://127.0.0.1:' + proxy.address().port);
  const env = { TELEGRAM_BOT_TOKEN: token, TELEGRAM_FETCH: tunnel.fetch, LETOVO_API_KEY: 'local_fixture' };
  try {
    await assert.rejects(tunnel.fetch('https://example.org/'), /только для Telegram/);
    await assert.rejects(callTelegramBotApi(env, 'getMe', {}));
    await assert.rejects(aiTranscribe({ duration: 5, file_size: 10, file_id: 'f' }, env,
      async () => ({ ok:true, result:{ file_path:'voice/f.ogg' } })), /скачать/);
    assert.deepEqual(seen, ['api.telegram.org:443','api.telegram.org:443']);
  } finally {
    await tunnel.close();
    await new Promise(resolve => proxy.close(resolve));
  }
});
