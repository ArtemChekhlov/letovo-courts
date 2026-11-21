import { aiPlan, aiTranscribe } from './assistant-llm.mjs';

const aiAppLink = 'https://t.me/LetovoSportBot?startapp';
const aiStatement = (env, sql, ...values) => env.DB.prepare(sql).bind(...values);
const aiMinute = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const aiDay = (now) => {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const value = (type) => parts.find((part) => part.type === type).value;
  return `${value('year')}-${value('month')}-${value('day')}`;
};
const aiClock = (now) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
const aiAppButton = { text: 'Открыть «На поле»', url: aiAppLink };

export function aiCancellationCandidates(plan, context, text, now = Date.now()) {
  const day = aiDay(now), [hour, minute] = aiClock(now).split(':').map(Number);
  let games = context.mine.filter((game) => game.relation === 'mine'
    && (game.date > day || (game.date === day && game.startMinute > hour * 60 + minute)));
  // Do not let a model arbitrarily pick one booking for a vague cancellation.
  const hasDate = /сегодня|завтра|послезавтра|понедельник|вторник|сред[ау]|четверг|пятниц|суббот|воскресень|\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}|ноябр|декабр|январ|феврал|март|апрел|мая|июн|июл|август|сентябр|октябр/iu.test(text);
  const hasTime = /\d{1,2}[:.]\d{2}|(?:в|на|с)\s+\d{1,2}(?:\s|$)|утр|вечер|полдень|пять|шесть|семь|восемь|девять|десять|одиннадцать|двенадцать/iu.test(text);
  const hasEnd = /до\s+\d|\d{1,2}[:.]\d{2}\s*[–—-]|на\s+(?:час|полчаса|\d+\s*(?:мин|час))/iu.test(text);
  const hasSport = /теннис|корт|баскетбол|волейбол|стадион|футбол|турник|воркаут/iu.test(text);
  const hasCourtNumber = /(?:корт|площадк|турник)[а-яё]*\s*(?:№\s*)?\d|(?:перв|втор|трет)[а-яё]*\s+(?:корт|площадк|турник)/iu.test(text);
  const sport = plan.sport ?? context.venues.find((venue) => venue.id === plan.venueId)?.sport;
  if ((hasDate && !plan.date) || (hasTime && plan.startMinute == null) || (hasSport && !sport)
    || (hasCourtNumber && !plan.venueId)) return [];
  games = games.filter((game) => (!hasDate || !plan.date || game.date === plan.date)
    && (!hasTime || plan.startMinute == null || game.startMinute === plan.startMinute)
    && (!hasEnd || plan.endMinute == null || game.endMinute === plan.endMinute)
    && (!hasSport || !sport || context.venues.find((venue) => venue.id === game.venueId)?.sport.toLowerCase() === sport.toLowerCase())
    && (!hasCourtNumber || !plan.venueId || game.venueId === plan.venueId)
    && (!plan.bookingId || !text.includes(plan.bookingId) || game.id === plan.bookingId));
  games.sort((a, b) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute || a.id.localeCompare(b.id));
  return /ближайш/iu.test(text) && !/все|всё/iu.test(text) ? games.slice(0, 1) : games;
}

async function aiOffer(env, services, actorId, chatId, options, title, extra = {}) {
  const rows = options.slice(0, 6).map((option) => ({ id: crypto.randomUUID(), option }));
  await env.DB.batch(rows.map(({ id, option }) => aiStatement(env, `INSERT INTO ai_proposals(id,actor_id,chat_id,payload,expires_at)
    VALUES(?,?,?,?,?)`, id, actorId, String(chatId), JSON.stringify(option), Date.now() + 15 * 60_000)));
  const buttons = rows.map(({ id, option }) => [{
    text: `${option.intent === 'invite' ? 'Пригласить · ' : option.intent === 'cancel' ? 'Отменить · ' : ''}${option.venueName ?? option.venueId} · ${option.date.slice(8, 10)}.${option.date.slice(5, 7)} · ${aiMinute(option.startMinute)}–${aiMinute(option.endMinute)}`,
    callback_data: `ai:b:${id}`,
  }]);
  buttons.push([aiAppButton]);
  await services.send(chatId, title + (options.every((option) => option.intent === 'cancel')
    ? '\nВремя — московское. Кнопки действуют 15 минут. Перед отменой проверю, что бронь не изменилась.'
    : '\nВремя — московское. Варианты действуют 15 минут; перед записью проверю доступность ещё раз.'), {
    ...extra, reply_markup: { inline_keyboard: buttons },
  });
}

async function aiCallback(callback, env, services) {
  const match = /^ai:b:([0-9a-f-]{36})$/.exec(callback.data ?? '');
  if (!match) return false;
  const actorId = String(callback.from?.id), chatId = String(callback.message?.chat?.id);
  let result = 'Вариант устарел или предназначен другому игроку. Напиши /play для своих вариантов.', success = false;
  const row = await aiStatement(env, `UPDATE ai_proposals SET status='claimed' WHERE id=? AND actor_id=? AND chat_id=?
    AND status='pending' AND expires_at>? RETURNING payload`, match[1], actorId, chatId, Date.now()).first();
  if (row) {
    try {
      const option = JSON.parse(row.payload);
      if (option.intent === 'invite') {
        const response = await services.invite(actorId, option);
        result = response.message;
      } else if (option.intent === 'cancel') {
        const response = await services.cancel(actorId, option);
        result = response.message;
        await services.send(chatId, `${response.message}\n${option.venueName ?? option.venueId} · ${option.date} · ${aiMinute(option.startMinute)}–${aiMinute(option.endMinute)} (МСК).`, {
          ...(callback.message?.message_thread_id ? { message_thread_id: callback.message.message_thread_id } : {}),
        });
      } else {
        const booking = await services.book(actorId, option);
        result = 'Площадка забронирована.';
        await services.send(chatId, `Готово: ${option.venueName ?? option.venueId} · ${option.date} · ${aiMinute(option.startMinute)}–${aiMinute(option.endMinute)} (МСК).`, {
          reply_markup: { inline_keyboard: [[{ text: 'Открыть игру', url: `${aiAppLink}=game_${booking.id}` }]] },
          ...(callback.message?.message_thread_id ? { message_thread_id: callback.message.message_thread_id } : {}),
        });
      }
      success = true;
      await aiStatement(env, `UPDATE ai_proposals SET status='done' WHERE id=?`, match[1]).run();
      // The chosen option resolves this set, including buttons for other courts.
      await aiStatement(env, `DELETE FROM ai_proposals WHERE actor_id=? AND chat_id=? AND id<>? AND status='pending'`, actorId, chatId, match[1]).run();
    } catch (error) {
      result = error?.status ? error.message : 'Не удалось выполнить действие. Время могло освободиться или заняться — запроси варианты заново.';
      await aiStatement(env, `UPDATE ai_proposals SET status='pending' WHERE id=? AND status='claimed'`, match[1]).run();
    }
  }
  await services.telegram('answerCallbackQuery', { callback_query_id: callback.id, text: result.slice(0, 190), show_alert: !success });
  if (success) await services.telegram('editMessageReplyMarkup', { chat_id: callback.message.chat.id, message_id: callback.message.message_id, reply_markup: { inline_keyboard: [] } });
  return true;
}

async function aiGroupCommand(message, text, env, services) {
  if (!/^\/suggest(?:_off)?(?:@\w+)?(?:\s|$)/i.test(text)) return false;
  const chatId = message.chat.id, actorId = String(message.from.id);
  const member = await services.telegram('getChatMember', { chat_id: chatId, user_id: message.from.id });
  if (!member.ok || !['creator', 'administrator'].includes(member.result?.status)) {
    await services.send(chatId, 'Включать и отключать предложения по расписанию может администратор группы.'); return true;
  }
  if (/^\/suggest_off/i.test(text)) {
    await aiStatement(env, 'UPDATE ai_groups SET active=0 WHERE chat_id=?', String(chatId)).run();
    await services.send(chatId, 'Ежедневные предложения в этой группе выключены.'); return true;
  }
  const clock = /\s([01]?\d|2[0-3]):([0-5]\d)\s*$/.exec(text);
  if (!clock) { await services.send(chatId, 'Чтобы я предлагал время каждый день, напиши /suggest 18:00. Время — московское. Отключить: /suggest_off.'); return true; }
  const profile = await services.snapshot(actorId);
  if (!profile.profile?.profileComplete) {
    await services.send(chatId, 'Сначала администратору нужно открыть приложение и указать имя и фамилию.', { reply_markup: { inline_keyboard: [[aiAppButton]] } }); return true;
  }
  await aiStatement(env, `INSERT INTO ai_groups(chat_id,owner_id,minute) VALUES(?,?,?)
    ON CONFLICT(chat_id) DO UPDATE SET owner_id=excluded.owner_id,minute=excluded.minute,active=1,last_date=NULL`, String(chatId), actorId, Number(clock[1]) * 60 + Number(clock[2])).run();
  await services.send(chatId, `Буду предлагать свободные площадки каждый день в ${clock[1].padStart(2, '0')}:${clock[2]} МСК. Самостоятельно брони создавать не буду. Отключить: /suggest_off.`);
  return true;
}

export async function handleAiUpdate(update, env, services) {
  if (update?.callback_query) return aiCallback(update.callback_query, env, services);
  const message = update?.message;
  if (!message?.from || message.from.is_bot || !Number.isSafeInteger(message.from.id) || message.from.id <= 0
    || !['private', 'group', 'supergroup'].includes(message.chat?.type)) return false;
  const group = message.chat.type !== 'private';
  let text = String(message.text ?? message.caption ?? '').slice(0, 4000);
  if (group && !/^\/(play|book|suggest|suggest_off|help)(?:@LetovoSportBot)?(?:\s|$)/i.test(text)
    && !/@LetovoSportBot\b/i.test(text) && message.reply_to_message?.from?.username?.toLowerCase() !== 'letovosportbot') return false;
  if (Number.isSafeInteger(update.update_id)) {
    const claim = await aiStatement(env, 'INSERT INTO ai_updates(id,created_at) VALUES(?,?) ON CONFLICT DO NOTHING RETURNING id', update.update_id, Date.now()).first();
    if (!claim) return true;
  }
  const actorId = String(message.from.id), chatId = message.chat.id;
  let stage = 'dispatch';
  const extra = { ...(message.message_thread_id ? { message_thread_id: message.message_thread_id } : {}) };
  try {
    if (group && await aiGroupCommand(message, text, env, services)) return true;
    if (/^\/(start|help)(?:@\w+)?(?:\s|$)/i.test(text)) {
      await services.send(chatId, 'Я помогу найти, забронировать или отменить свою бронь. Например: «Найди теннис завтра с 17:00 до 19:00 на час», «Забронируй корт 1 завтра с 17:00 до 18:00» или «Отмени мою бронь на теннис завтра в 17:00». Можно отправить голосовое. Для приглашения укажи @username.\nВ группе обратись ко мне через @LetovoSportBot или /play. Администратор может включить ежедневное предложение: /suggest 18:00.', { ...extra, reply_markup: { inline_keyboard: [[aiAppButton]] } });
      return true;
    }
    const rate = await aiStatement(env, `INSERT INTO ai_requests(id,actor_id,created_at) SELECT ?,?,?
      WHERE (SELECT count(*) FROM ai_requests WHERE actor_id=? AND created_at>?) < 10 RETURNING id`, crypto.randomUUID(), actorId, Date.now(), actorId, Date.now() - 300_000).first();
    if (!rate) { await services.send(chatId, 'Слишком много запросов подряд. Попробуй через несколько минут.', extra); return true; }
    if (message.voice) {
      try { text = await aiTranscribe(message.voice, env, services.telegram); }
      catch { await services.send(chatId, 'Не удалось распознать голосовое. Попробуй короткое сообщение до двух минут или напиши запрос текстом.', extra); return true; }
    }
    text = text.replace(/^\/(play|book)(?:@\w+)?\s*/i, '').replace(/@LetovoSportBot\b/ig, '').trim().slice(0, 4000);
    if (!text) { await services.send(chatId, 'На какой площадке и когда хочешь поиграть? Например: «Теннис завтра после 17:00 на час».', extra); return true; }
    stage = 'snapshot';
    const context = await services.snapshot(actorId);
    const saved = await aiStatement(env, 'SELECT messages,updated_at FROM ai_history WHERE actor_id=? AND chat_id=?', actorId, String(chatId)).first();
    let history = [];
    if (saved?.updated_at > Date.now() - 30 * 60_000) { try { history = JSON.parse(saved.messages).slice(-6); } catch { /* Start fresh. */ } }
    stage = 'model';
    const plan = await aiPlan(text, { ...context, currentTime: aiClock(Date.now()) }, history, env);
    stage = 'history';
    history.push({ role: 'user', content: text }, { role: 'assistant', content: JSON.stringify(plan).slice(0, 2000) });
    await aiStatement(env, `INSERT INTO ai_history(actor_id,chat_id,messages,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(actor_id,chat_id) DO UPDATE SET messages=excluded.messages,updated_at=excluded.updated_at`, actorId, String(chatId), JSON.stringify(history.slice(-6)), Date.now()).run();
    if (plan.intent === 'chat') {
      const reply = typeof plan.reply === 'string' && !/забронирова[нл]|приглашение отправлено|отмен(?:ил|ена|ены|ено)/i.test(plan.reply)
        ? plan.reply : 'Уточни площадку, день и время — подберу свободные варианты.';
      await services.send(chatId, reply.slice(0, 1800), extra); return true;
    }
    if (plan.intent === 'cancel') {
      stage = 'cancel';
      const negated = /не\s+(?:(?:надо|нужно|хочу|буду|стоит|следует)\s+)?(?:отмен|аннулир|сним|снят|убир|убер)/iu.test(text);
      const question = /как\s+(?:(?:мне|можно)\s+)*(?:отмен|снят|убра)/iu.test(text);
      if (negated || question) {
        await services.send(chatId, 'Ничего не отменял. Для отмены скажи, например: «Отмени мою бронь на теннис завтра в 17:00».', extra); return true;
      }
      const games = aiCancellationCandidates(plan, context, text);
      if (!games.length) { await services.send(chatId, 'Не нашёл подходящей своей будущей брони. Начавшуюся игру отменить нельзя; в чужой игре можно выйти из состава через приложение.', extra); return true; }
      const explicit = /отмен|аннулир|сними|снять|убери|убрать/iu.test(text);
      if (games.length === 1 && explicit) {
        const game = games[0], response = await services.cancel(actorId, { bookingId: game.id, revision: game.revision ?? 0 });
        await services.send(chatId, `${response.message}\n${context.venues.find((venue) => venue.id === game.venueId)?.name ?? game.venueId} · ${game.date} · ${aiMinute(game.startMinute)}–${aiMinute(game.endMinute)} (МСК).`, extra);
      } else await aiOffer(env, services, actorId, chatId, games.map((game) => ({ ...game, intent: 'cancel', bookingId: game.id, revision: game.revision ?? 0,
        venueName: context.venues.find((venue) => venue.id === game.venueId)?.name })), 'Какую бронь отменить? Выбери одну:', extra);
      return true;
    }
    if (!context.profile?.profileComplete) {
      await services.send(chatId, 'Сначала открой приложение и укажи имя и фамилию. После этого я смогу бронировать от твоего имени и приглашать игроков.', { ...extra, reply_markup: { inline_keyboard: [[aiAppButton]] } }); return true;
    }
    if (plan.intent === 'invite') {
      const username = String(plan.username ?? '').replace(/^@/, '');
      if (!username || !new RegExp(`@${username.replace(/[^a-z0-9_]/ig, '')}\\b`, 'i').test(text) || !/приглас|позови|позвать|приглашение/i.test(text)) {
        await services.send(chatId, 'Укажи, кого пригласить: «Пригласи @username на мою ближайшую игру».', extra); return true;
      }
      const games = context.mine.filter((game) => game.relation === 'mine' && game.visibility === 'open' && (!plan.bookingId || game.id === plan.bookingId));
      if (games.length === 1) { const response = await services.invite(actorId, { bookingId: games[0].id, username }); await services.send(chatId, response.message, extra); }
      else if (games.length) await aiOffer(env, services, actorId, chatId, games.map((game) => ({ ...game, intent: 'invite', bookingId: game.id, username, venueName: context.venues.find((v) => v.id === game.venueId)?.name })), `В какую игру пригласить @${username}?`, extra);
      else await services.send(chatId, 'Нет подходящей предстоящей открытой игры. Сначала создай её в приложении или попроси меня забронировать.', extra);
      return true;
    }
    stage = 'search';
    const options = await services.search(actorId, plan);
    if (!options.length) { await services.send(chatId, 'На это время подходящих свободных площадок нет. Попробуй другой промежуток, день или вид спорта.', extra); return true; }
    const exact = plan.intent === 'book' && /заброниру|запиши|резервиру/i.test(text) && !/(?:не|без)\s+(?:брони|запис|резерв)/i.test(text)
      && /(?:\d{1,2}[:.]\d{2}|\bв\s+\d{1,2}\b)/.test(text) && /(?:\d{1,2}[:.]\d{2}\s*[–—-]|до\s+\d{1,2}|на\s+(?:час|полчаса|\d+\s*(?:мин|час)))/i.test(text)
      && options.length === 1 && options[0].date === plan.date && options[0].startMinute === plan.startMinute;
    if (exact) {
      const booked = await services.book(actorId, options[0]);
      await services.send(chatId, `Забронировано: ${options[0].venueName} · ${booked.date} · ${aiMinute(booked.startMinute)}–${aiMinute(booked.endMinute)} (МСК).`, { ...extra, reply_markup: { inline_keyboard: [[{ text: 'Открыть игру', url: `${aiAppLink}=game_${booked.id}` }]] } });
    } else await aiOffer(env, services, actorId, chatId, options, 'Подобрал свободные варианты. Нажми на подходящий — забронирую от твоего имени.', extra);
  } catch (error) {
    const failureCode = stage === 'model' ? String(error?.message ?? '').slice(0, 180) : String(error?.name ?? 'Error');
    console.warn('Assistant request failed', stage, error?.name, failureCode);
    if (Number.isSafeInteger(update.update_id)) {
      await aiStatement(env, 'UPDATE ai_updates SET failure_stage=?,failure_code=? WHERE id=?', stage, failureCode, update.update_id).run().catch(() => {});
    }
    await services.send(chatId, error?.status ? error.message : 'Не удалось обработать запрос. Попробуй ещё раз или открой приложение.', extra);
  }
  return true;
}

export async function runAiGroupSuggestions(env, services, now = Date.now()) {
  if (!env.DB || !env.TELEGRAM_BOT_TOKEN) return;
  const day = aiDay(now), [hours, minutes] = aiClock(now).split(':').map(Number), minute = hours * 60 + minutes;
  const { results } = await aiStatement(env, `UPDATE ai_groups SET last_date=? WHERE chat_id IN (SELECT chat_id FROM ai_groups WHERE active=1 AND minute<=? AND minute>? AND (last_date IS NULL OR last_date<>?) ORDER BY minute,chat_id LIMIT 10)
    RETURNING chat_id,owner_id`, day, minute, minute - 5, day).all();
  for (const group of results) {
    try {
      const options = await services.search(group.owner_id, { date: day, duration: 60 });
      if (options.length) await aiOffer(env, services, group.owner_id, group.chat_id, options, 'Есть свободное время для игры. Организатор может выбрать площадку; другим игрокам достаточно написать /play.');
    } catch { /* Do not repeat an uncertain group send. */ }
  }
  await env.DB.batch([
    aiStatement(env, 'DELETE FROM ai_updates WHERE created_at<?', now - 7 * 86_400_000),
    aiStatement(env, 'DELETE FROM ai_proposals WHERE expires_at<?', now - 86_400_000),
    aiStatement(env, 'DELETE FROM ai_requests WHERE created_at<?', now - 300_000),
    aiStatement(env, 'DELETE FROM ai_history WHERE updated_at<?', now - 86_400_000),
  ]);
}
