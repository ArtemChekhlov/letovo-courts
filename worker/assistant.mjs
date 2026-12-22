import { loadSchoolForecast } from './weather.mjs';
import { summarizeWeather } from '../public/weather.mjs';
import { AI_HISTORY_STORAGE_BYTES, AI_HISTORY_TTL_MS, AI_HISTORY_CONTENT_LIMIT, aiPlan, aiTranscribe } from './assistant-llm.mjs';
import { trimAiHistory } from './assistant-context.mjs';
import { sharedHistoryScope, historyAuthor, beginSharedHistory, loadSharedHistory, finishSharedHistory } from './assistant-history.mjs';
import { recordBotAudit, pruneBotAudit } from './bot-audit.mjs';
import { beginAiDialogue, currentAiDialogue, saveAiDialogue, validAiDialogueChoice, completeAiDialogue, reconcileAiDialogue, resolveAiInvitee, aiInviteeCandidates, dialogueCriteria } from './assistant-dialogue.mjs';

const aiAppLink = 'https://t.me/LetovoFitBot?startapp';
const aiStatement = (env, sql, ...values) => env.DB.prepare(sql).bind(...values);
const aiMinute = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const aiDay = (now) => {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const value = (type) => parts.find((part) => part.type === type).value;
  return `${value('year')}-${value('month')}-${value('day')}`;
};
const aiClock = (now) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
const aiAppButton = { text: 'Открыть Letovo.Fit', url: aiAppLink };

export function aiSearchExplanation(report) {
  if (!report?.date) return report?.options?.length
    ? 'Подобрал свободные варианты. Нажми на подходящий — забронирую от твоего имени.'
    : 'Не нашёл подходящего времени по этим условиям. Уточни время или длительность.';
  const scope = `${report.venues.join(', ')} · ${report.date.slice(8,10)}.${report.date.slice(5,7)} · ${report.duration} мин`;
  const conflicts = report.personalConflicts.map(game=>`${game.venueName} ${aiMinute(game.startMinute)}–${aiMinute(game.endMinute)}`).join(', ');
  if (report.reason === 'available') return conflicts
    ? `Площадки доступны. Исключил пересечения с твоими играми: ${conflicts}.\nБлижайшее подходящее время — ${aiMinute(report.options[0].startMinute)}–${aiMinute(report.options[0].endMinute)}.`
    : 'Подобрал свободные варианты. Нажми на подходящий — забронирую от твоего имени.';
  if (report.reason === 'personal_conflict') return `Площадки свободны, но игра на ${report.duration} мин не помещается между твоими играми: ${conflicts}.\nПроверил: ${scope}.`;
  if (report.reason === 'window_too_short') return `Проверил ${aiMinute(report.startMinute)}–${aiMinute(report.endMinute)}: в этот промежуток не помещается игра на ${report.duration} мин.\n${scope}.`;
  return `Проверил: ${scope}. Между ${aiMinute(report.startMinute)} и ${aiMinute(report.endMinute)} нет свободного промежутка такой длительности. Можно выбрать другой промежуток или длительность.`;
}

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


const aiUpcoming = (game, now = Date.now()) => {
  const day = aiDay(now), [hour, minute] = aiClock(now).split(':').map(Number);
  return game.date > day || (game.date === day && game.startMinute > hour * 60 + minute);
};

// Management choices are always resolved against the authoritative snapshot. A model's
// bookingId is only accepted when the message also identifies the game or the choice is unique.
export function aiManagementCandidates(plan, context, text, intent, now = Date.now()) {
  const venue = (id) => context.venues?.find((item) => item.id === id);
  let games;
  if (intent === 'repeat') {
    const ended = (context.recent ?? []).filter(game => game?.id && game.relation === 'mine');
    const upcoming = (context.mine ?? []).filter(game => game?.id && game.relation === 'mine' && aiUpcoming(game, now));
    games = /последн|прошл|недавн/iu.test(text) && ended.length ? ended : [...new Map([...ended, ...upcoming].map(game => [game.id,game])).values()];
  }
  else if (intent === 'leave') games = (context.mine ?? []).filter((game) => game?.id && aiUpcoming(game, now) && game.relation !== 'mine');
  else games = (context.mine ?? []).filter((game) => game?.id && aiUpcoming(game, now) && game.relation === 'mine');
  const sourceDate = plan.sourceDate ?? (intent === 'leave' ? plan.date : null);
  const sourceStart = plan.sourceStartMinute ?? (intent === 'leave' ? plan.startMinute : null);
  const dateMentioned = /сегодня|завтра|послезавтра|понедельник|вторник|сред[ау]|четверг|пятниц|суббот|воскресень|\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}|ноябр|декабр|январ|феврал|март|апрел|мая|июн|июл|август|сентябр|октябр/iu.test(text);
  const timeMentioned = /\d{1,2}[:.]\d{2}|(?:в|на|с)\s+\d{1,2}(?:\s|$)/iu.test(text);
  if (intent === 'leave' && ((dateMentioned && !sourceDate) || (timeMentioned && sourceStart == null))) return [];
  if (sourceDate) games = games.filter(game => game.date === sourceDate);
  if (sourceStart != null) games = games.filter(game => game.startMinute === sourceStart);
  if (plan.venueId) games = games.filter((game) => game.venueId === plan.venueId);
  const sport = plan.sport ?? venue(plan.venueId)?.sport;
  if (/теннис|корт|баскетбол|волейбол|стадион|футбол|турник|воркаут/iu.test(text) && !sport) return [];
  if (/(?:корт|площадк|турник)[а-яё]*\s*(?:№\s*)?\d|(?:перв|втор|трет)[а-яё]*\s+(?:корт|площадк|турник)/iu.test(text) && !plan.venueId) return [];
  if (sport) games = games.filter((game) => venue(game.venueId)?.sport?.toLowerCase() === sport.toLowerCase());
  if (plan.bookingId && text.includes(plan.bookingId)) games = games.filter(game => game.id === plan.bookingId);
  // An arbitrary model ID never hides other matching choices.
  else if (plan.bookingId && games.length === 1 && games[0].id !== plan.bookingId) games = [];
  games.sort((a, b) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute || a.id.localeCompare(b.id));
  if (/ближайш|самую\s+ранн|nearest/iu.test(text)) return games.slice(0, 1);
  if (/последн|самую\s+поздн|недавн|latest/iu.test(text)) return games.slice(-1);
  return games;
}

async function aiOffer(env, services, actorId, chatId, options, title, extra = {}) {
  const rows = options.slice(0, 6).map((option) => ({ id: crypto.randomUUID(), option }));
  await env.DB.batch(rows.map(({ id, option }) => aiStatement(env, `INSERT INTO ai_proposals(id,actor_id,chat_id,payload,expires_at)
    VALUES(?,?,?,?,?)`, id, actorId, String(chatId), JSON.stringify(option), Date.now() + 15 * 60_000)));
  const labels = { invite: 'Пригласить', cancel: 'Отменить', reschedule: 'Перенести', repeat: 'Повторить', leave: 'Выйти' };
  const buttons = rows.map(({ id, option }) => {
    const label = labels[option.intent] ?? '';
    const source = ['reschedule', 'repeat'].includes(option.intent) && option.sourceDate
      ? ` · было ${option.sourceDate.slice(8, 10)}.${option.sourceDate.slice(5, 7)} ${aiMinute(option.sourceStartMinute)}` : '';
    return [{
      text: `${label ? label + ' · ' : ''}${option.venueName ?? option.venueId} · ${option.date.slice(8, 10)}.${option.date.slice(5, 7)} · ${aiMinute(option.startMinute)}–${aiMinute(option.endMinute)}${source}${option.inviteUsername ? ` · + @${option.inviteUsername}` : option.inviteAllFriends?` · + все друзья (${option.friendCount})`:''}`,
      callback_data: `ai:b:${id}`,
    }];
  });
  buttons.push([aiAppButton]);
  const management = options.some((option) => ['reschedule', 'repeat', 'leave'].includes(option.intent));
  let weatherNote = '';
  if (env.WEATHER_ENABLED === '1') {
    const relevant = rows.map(row => row.option).filter(option => !option.intent || ['book','reschedule','repeat'].includes(option.intent));
    if (relevant.length) {
      await services.progress?.('Проверяю прогноз на время игры…');
      const forecast = await loadSchoolForecast();
      if (forecast.status !== 'ok') weatherNote = '\n\nПрогноз погоды пока недоступен. Можно выбрать игру и проверить погоду позже.';
      else {
        const intervals = [...new Map(relevant.map(option => [`${option.date}:${option.startMinute}:${option.endMinute}`,option])).values()];
        const lines = intervals.slice(0,6).map(option => {
          const weather = summarizeWeather(forecast,option);
          return `${option.date.slice(8,10)}.${option.date.slice(5,7)} ${aiMinute(option.startMinute)}–${aiMinute(option.endMinute)} — ${weather.summary}`;
        });
        weatherNote = '\n\nПогода на время игры (Open-Meteo):\n' + lines.join('\n') + '\nПрогноз может измениться.';
      }
    }
  }
  await services.send(chatId, title + weatherNote + (options.every((option) => option.intent === 'cancel')
    ? '\nВремя — московское. Кнопки действуют 15 минут. Перед отменой проверю, что бронь не изменилась.'
    : management
      ? '\nВремя — московское. Кнопки действуют 15 минут. Перед действием проверю исходную бронь и её версию.'
      : '\nВремя — московское. Варианты действуют 15 минут; перед записью проверю доступность ещё раз.'), {
    ...extra, reply_markup: { inline_keyboard: buttons },
  });
}

async function aiCallback(callback, env, services) {
  const match = /^ai:b:([0-9a-f-]{36})$/.exec(callback.data ?? '');
  if (!match) return false;
  const actorId = String(callback.from?.id), chatId = String(callback.message?.chat?.id);
  let result = 'Вариант устарел или предназначен другому игроку. Напиши /play для своих вариантов.', success = false, notice = null;
  const row = await aiStatement(env, `UPDATE ai_proposals SET status='claimed' WHERE id=? AND actor_id=? AND chat_id=?
    AND status='pending' AND expires_at>? RETURNING payload`, match[1], actorId, chatId, Date.now()).first();
  if (row) {
    try {
      const option = JSON.parse(row.payload);
      if(!await validAiDialogueChoice(env,actorId,option))throw Object.assign(new Error('Ты уже уточнил запрос. Выбери вариант из последнего ответа.'),{status:409});
      let deliveredInvitation=null,createdBookingId=option.bookingId;
      if (option.intent === 'invite') {
        const response = await services.invite(actorId, {...option,allFriends:option.inviteAllFriends});
        result = response.message;
        deliveredInvitation=response;
      } else if (option.intent === 'cancel') {
        const response = await services.cancel(actorId, option);
        result = response.message;
        notice = `${response.message}\n${option.venueName ?? option.venueId} · ${option.date} · ${aiMinute(option.startMinute)}–${aiMinute(option.endMinute)} (МСК).`;
      } else if (['reschedule', 'repeat', 'leave'].includes(option.intent)) {
        const labels = { reschedule: 'Перенести', repeat: 'Повторить', leave: 'Выйти' };
        const input = option.intent === 'repeat'
          ? { ...option, bookingId: option.sourceBookingId ?? option.bookingId, sourceBookingId: option.sourceBookingId ?? option.bookingId }
          : option;
        const response = await services[option.intent](actorId, input);
        result = `${labels[option.intent]}: ${response.message}`;
        const when = option.intent === 'leave' ? `${option.sourceDate} · ${aiMinute(option.sourceStartMinute)}` : `${option.date} · ${aiMinute(option.startMinute)}–${aiMinute(option.endMinute)}`;
        const source = option.sourceDate && option.intent !== 'leave'
          ? ` (исходная игра: ${option.sourceDate} · ${aiMinute(option.sourceStartMinute)})` : '';
        notice = `${response.message}\n${option.venueName ?? option.venueId} · ${when} (МСК)${source}.`;
        if (typeof services.card === 'function' && response?.id && option.intent !== 'leave') {
          try { await services.card(actorId, chatId, response.id, callback.message?.message_thread_id ? { message_thread_id: callback.message.message_thread_id } : {}); } catch { /* The parent card is best effort. */ }
        }
      } else {
        if(option.inviteAllFriends&&option.friendSetHash!==(await services.invitationAudience(actorId)).friendSetHash)
          throw Object.assign(new Error('Список друзей изменился. Запроси варианты ещё раз перед бронированием.'),{status:409});
        const booking = await services.book(actorId, option);
        createdBookingId=booking.id;
        result = 'Площадка забронирована.';
        notice = `Готово: ${option.venueName ?? option.venueId} · ${option.date} · ${aiMinute(option.startMinute)}–${aiMinute(option.endMinute)} (МСК).`;
        if (option.inviteUsername||option.inviteAllFriends) {
          try {
            const invitation = await services.invite(actorId, {bookingId:booking.id,username:option.inviteUsername,allFriends:option.inviteAllFriends,friendSetHash:option.friendSetHash});
            deliveredInvitation=invitation;
            notice += `\n${invitation.message}`;
          } catch (error) {
            deliveredInvitation={failed:true};
            notice += `\nБронь создана, но приглашение не отправлено: ${error?.status ? error.message : 'попробуй пригласить друга ещё раз.'}`;
          }
        }
        if (typeof services.card === 'function' && booking?.id) {
          try { await services.card(actorId, chatId, booking.id, callback.message?.message_thread_id ? { message_thread_id: callback.message.message_thread_id } : {}); } catch { /* The parent card is best effort. */ }
        }
      }
      success = true;
      await aiStatement(env, `UPDATE ai_proposals SET status='done' WHERE id=?`, match[1]).run();
      await completeAiDialogue(env,actorId,option,createdBookingId,deliveredInvitation).catch(()=>{});
      // The chosen option resolves this set, including buttons for other courts.
      await aiStatement(env, `DELETE FROM ai_proposals WHERE actor_id=? AND chat_id=? AND id<>? AND status='pending'`, actorId, chatId, match[1]).run();
    } catch (error) {
      result = error?.status ? error.message : 'Не удалось выполнить действие. Время могло освободиться или заняться — запроси варианты заново.';
      await aiStatement(env, `UPDATE ai_proposals SET status='pending' WHERE id=? AND status='claimed'`, match[1]).run();
    }
  }
  await recordBotAudit(env,'action_result',{ok:success,text:result});
  await services.telegram('answerCallbackQuery', { callback_query_id: callback.id, text: result.slice(0, 190), show_alert: !success });
  if (success) await services.telegram('editMessageText', { chat_id: callback.message.chat.id, message_id: callback.message.message_id, text:notice ?? result, reply_markup: { inline_keyboard: [] } }).catch(() => {});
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
  const guest = Boolean(message.guest_query_id);
  let text = String(message.text ?? message.caption ?? '').slice(0, 4000);
  if (group && !/^\/(play|book|suggest|suggest_off|help)(?:@LetovoFitBot)?(?:\s|$)/i.test(text)
    && !/@LetovoFitBot\b/i.test(text) && message.reply_to_message?.from?.username?.toLowerCase() !== 'letovofitbot') return false;
  if (Number.isSafeInteger(update.update_id)) {
    const claim = await aiStatement(env, 'INSERT INTO ai_updates(id,created_at) VALUES(?,?) ON CONFLICT DO NOTHING RETURNING id', update.update_id, Date.now()).first();
    if (!claim) {await recordBotAudit(env,'duplicate',{stage:'update'});return true;}
  }
  const actorId = String(message.from.id), chatId = message.chat.id;
  const sharedScope = sharedHistoryScope(message);
  let sharedTurnId = null;
  const sharedReplies = [];
  if (sharedScope) {
    const originalSend = services.send;
    services = { ...services, send: async (destination, reply, options) => {
      const result = await originalSend(destination, reply, options);
      sharedReplies.push(String(reply));
      return result;
    } };
  }
  let stage = 'dispatch';
  // Allow the planner's full 60-second network timeout, with a small budget
  // for profile/history lookup before the request starts, also in guest chats.
  const deadline = Date.now() + 65_000;
  const extra = { ...(message.message_thread_id ? { message_thread_id: message.message_thread_id } : {}) };
  try {
    if (group && await aiGroupCommand(message, text, env, services)) return true;
    if (/^\/(start|help)(?:@\w+)?(?:\s|$)/i.test(text)) {
      const help = /^\/help(?:@\w+)?(?:\s|$)/i.test(text);
      const reply = help
        ? 'Можно писать текстом или отправлять голосовые.\n\nБронь: «Теннис завтра в 17:00 на час».\nПеренос: «Перенеси ближайшую игру на завтра в 18:00».\nОтмена: «Отмени мою бронь на теннис».\nПовтор: «Повтори последнюю игру в субботу».\nМои игры: «Мои игры».\n\nЧтобы пригласить друга, укажи @username. В группе обращайся через @LetovoFitBot или /play. Администратор может включить предложения: /suggest 18:00.'
        : 'Привет! Помогу забронировать площадку в Летово.\n\nНапиши или отправь голосовое:\n«Теннис завтра в 17:00 на час».\n\nКарта и твои игры — по кнопке ниже. Подробности — /help.';
      await services.send(chatId, reply, { ...extra, reply_markup: { inline_keyboard: [[aiAppButton]] } });
      return true;
    }
    const rate = await aiStatement(env, `INSERT INTO ai_requests(id,actor_id,created_at) SELECT ?,?,?
      WHERE (SELECT count(*) FROM ai_requests WHERE actor_id=? AND created_at>?) < 10 RETURNING id`, crypto.randomUUID(), actorId, Date.now(), actorId, Date.now() - 300_000).first();
    if (!rate) { await recordBotAudit(env,'rate_limited',{});await services.send(chatId, 'Слишком много запросов подряд. Попробуй через несколько минут.', extra); return true; }
    if (message.voice) {
      await services.progress?.('Распознаю голосовое сообщение…');
      try { text = await aiTranscribe(message.voice, env, services.telegram, {deadline});await recordBotAudit(env,'transcript',{text}); }
      catch(error) { await recordBotAudit(env,'failure',{stage:'transcription',error:error?.name});await services.send(chatId, 'Не удалось распознать голосовое. Попробуй короткое сообщение до двух минут или напиши запрос текстом.', extra); return true; }
    }
    text = text.replace(/^\/(play|book)(?:@\w+)?\s*/i, '').replace(/@LetovoFitBot\b/ig, '').trim().slice(0, 4000);
    if (!text) { await services.send(chatId, 'На какой площадке и когда хочешь поиграть? Например: «Теннис завтра после 17:00 на час».', extra); return true; }
    stage = 'snapshot';
    await services.progress?.('Проверяю профиль и контекст разговора…');
    const context = await services.snapshot(actorId);
    const dialogue=await beginAiDialogue(env,actorId,sharedScope??`bot:private:${chatId}`);
    if(dialogue.task?.bookingId&&typeof services.invitationStatus==='function') {
      dialogue.task.invitationStatus=await services.invitationStatus(actorId,{bookingId:dialogue.task.bookingId,
        username:dialogue.task.inviteAllFriends?null:dialogue.task.inviteeUsername}).catch(()=>({unavailable:true}));
    }
    let history = [];
    if (sharedScope) {
      sharedTurnId = await beginSharedHistory(env, sharedScope, message.from, text, Date.now());
      history = await loadSharedHistory(env, sharedScope, sharedTurnId);
    } else {
      const saved = await aiStatement(env, 'SELECT messages,updated_at FROM ai_history WHERE actor_id=? AND chat_id=?', actorId, String(chatId)).first();
      if (saved?.updated_at >= Date.now() - AI_HISTORY_TTL_MS) { try { history = trimAiHistory(JSON.parse(saved.messages),AI_HISTORY_STORAGE_BYTES,AI_HISTORY_CONTENT_LIMIT); } catch { /* Start fresh. */ } }
    }
    stage = 'model';
    await recordBotAudit(env,'context',{historyMessages:history.length,historyAuthors:[...new Set(history.map(item=>item.actorId).filter(Boolean))],
      currentDate:context.currentDate,mineCount:context.mine?.length,friendCount:context.friends?.length});
    const requestedAt = Date.now();
    await services.progress?.('Разбираю запрос…');
    let plan = /^(?:мои (?:игры|брони)|покажи (?:мои )?(?:игры|брони))[.!?]*$/iu.test(text.trim())
      ? {intent:'list',reply:'Твои игры.'}
      : await aiPlan(text, { ...context, pendingTask:dialogue.task,currentTime: aiClock(Date.now()),
        currentActor: { id: actorId, name: historyAuthor(message.from) } }, history, env, {deadline,
          onContext:details=>recordBotAudit(env,'context_budget',details),
          onReply:['recipient','choice'].includes(dialogue.task?.phase)?undefined:services.partial});
    await recordBotAudit(env,'plan',{plan,elapsedMs:Math.max(0,Date.now()-requestedAt)});
    if(!await currentAiDialogue(env,dialogue)){await recordBotAudit(env,'superseded',{});return true;}
    plan=reconcileAiDialogue(plan,dialogue.task,text);
    if(plan.clearInvitation&&dialogue.task?.kind==='invite') {
      const hasGame=Boolean(dialogue.task?.bookingId);
      await saveAiDialogue(env,dialogue,null);plan.intent='chat';plan.reply=hasGame
        ?'Хорошо, никого не приглашаю. Сама игра остаётся в твоих бронях.':'Хорошо, никого не приглашаю.';
    }
    const progressText={search:'Проверяю свободное время…',book:'Проверяю свободное время…',cancel:'Проверяю твою бронь…',invite:'Проверяю игру и получателя приглашения…',
      reschedule:'Проверяю возможность переноса…',repeat:'Проверяю время для повторной игры…',leave:'Проверяю состав игры…',list:'Загружаю твои игры…',chat:'Готовлю ответ…'};
    await services.progress?.(progressText[plan.intent]);
    stage = 'history';
    history.push({ role: 'user', content: text.slice(0, AI_HISTORY_CONTENT_LIMIT), createdAt: requestedAt },
      { role: 'assistant', content: JSON.stringify(plan).slice(0, AI_HISTORY_CONTENT_LIMIT), createdAt: Date.now() });
    if (!sharedScope) await aiStatement(env, `INSERT INTO ai_history(actor_id,chat_id,messages,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(actor_id,chat_id) DO UPDATE SET messages=excluded.messages,updated_at=excluded.updated_at`, actorId, String(chatId), JSON.stringify(trimAiHistory(history,AI_HISTORY_STORAGE_BYTES,AI_HISTORY_CONTENT_LIMIT)), Date.now()).run();
    if ((plan.intent === 'chat' || plan.intent === 'search') && /(?:мои|моих|мою)\s+(?:игр|брон)|покажи\s+(?:мои\s+)?(?:игры|брони|бронь)|список\s+(?:моих\s+)?(?:игр|броней)/iu.test(text)) plan.intent = 'list';
    if (plan.intent === 'list') {
      const games = (context.mine ?? []).filter(game => game?.id).sort((a,b) => a.date.localeCompare(b.date) || a.startMinute-b.startMinute).slice(0,6);
      if (!games.length) { await services.send(chatId, 'У тебя нет предстоящих игр.', extra); return true; }
      if (typeof services.card === 'function') {
        await services.send(chatId, `Твои ближайшие игры (${games.length}):\n` + games.map(game => `${context.venues.find(v => v.id === game.venueId)?.name ?? game.venueId} · ${game.date} · ${aiMinute(game.startMinute)}–${aiMinute(game.endMinute)}${game.relation === 'mine' ? ' · организатор' : ' · в составе'}`).join('\n'), extra);
        for (const game of games) {
          try { await services.card(actorId, chatId, game.id, extra); } catch { /* Keep other cards available. */ }
        }
      } else {
        await services.send(chatId, games.map((game) => `${context.venues.find((venue) => venue.id === game.venueId)?.name ?? game.venueId} · ${game.date} · ${aiMinute(game.startMinute)}–${aiMinute(game.endMinute)}`).join('\n'), extra);
      }
      return true;
    }
    if (['reschedule', 'repeat', 'leave'].includes(plan.intent)) {
      stage = plan.intent;
      const verb = plan.intent === 'reschedule' ? '(?:перенес|перенос|сдвиг|передвиг)' : plan.intent === 'repeat' ? '(?:повтор|сыгра)' : '(?:выйт|выйд|выход|покин|убир|убер|убра|сним)';
      const negated = new RegExp(`не\\s+(?:(?:надо|нужно|хочу|буду|стоит|следует)\\s+)?${verb}`, 'iu').test(text);
      const question = new RegExp(`как\\s+(?:(?:мне|можно)\\s+)*${verb}`, 'iu').test(text);
      if (negated || question) {
        await services.send(chatId, 'Ничего не менял. Сформулируй действие явно, например: «Перенеси мою игру на завтра в 18:00», «Повтори последнюю игру в субботу» или «Выйди из игры завтра».', extra); return true;
      }
      const games = aiManagementCandidates(plan, context, text, plan.intent);
      if (!games.length) {
        const message = plan.intent === 'leave' ? 'Не нашёл игры, где ты принятый гость и можешь выйти.'
          : plan.intent === 'repeat' ? 'Не нашёл подходящей своей игры для повтора.'
            : 'Не нашёл подходящей будущей своей игры для переноса.';
        await services.send(chatId, message, extra); return true;
      }
      const offered = [];
      for (const game of games.slice(0, 6)) {
        const base = { ...game, intent: plan.intent, bookingId: game.id, revision: game.revision ?? 0, sourceBookingId: game.id,
          sourceDate: game.date, sourceStartMinute: game.startMinute, sourceEndMinute: game.endMinute,
          venueName: context.venues.find((venue) => venue.id === game.venueId)?.name };
        if (plan.intent === 'leave') {
          offered.push(base);
          continue;
        }
        if (plan.intent === 'reschedule') {
          if (plan.date == null || plan.startMinute == null) { await services.send(chatId, 'Для переноса укажи новую дату и время начала.', extra); return true; }
          const duration = plan.duration ?? (Number.isInteger(plan.endMinute) && Number.isInteger(plan.startMinute) ? plan.endMinute - plan.startMinute : (game.originalEndMinute ?? game.endMinute) - game.startMinute);
          offered.push({ ...base, date: plan.date, startMinute: plan.startMinute, endMinute: plan.startMinute + duration });
        } else {
          if (plan.date == null) { await services.send(chatId, 'На какую дату повторить игру?', extra); return true; }
          const startMinute = plan.startMinute ?? game.startMinute;
          const duration = plan.duration ?? (Number.isInteger(plan.endMinute) && Number.isInteger(plan.startMinute) ? plan.endMinute - plan.startMinute : (game.originalEndMinute ?? game.endMinute) - game.startMinute);
          offered.push({ ...base, date: plan.date, startMinute, endMinute: startMinute + duration });
        }
      }
      const title = plan.intent === 'reschedule' ? 'Перенести игру? Выбери исходную бронь:'
        : plan.intent === 'repeat' ? 'Повторить игру? Выбери исходную игру:'
          : 'Выйти из игры? Выбери свою гостевую игру:';
      const sourceNote = plan.intent === 'repeat' && plan.startMinute == null
        ? `\nВремя новой игры не указано — возьму время исходной: ${aiMinute(offered[0].startMinute)}.` : '';
      await aiOffer(env, services, actorId, chatId, offered, title + sourceNote, extra);
      return true;
    }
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
      if (games.length === 1 && explicit && !guest) {
        const game = games[0], response = await services.cancel(actorId, { bookingId: game.id, revision: game.revision ?? 0 });
        await services.send(chatId, `${response.message}\n${context.venues.find((venue) => venue.id === game.venueId)?.name ?? game.venueId} · ${game.date} · ${aiMinute(game.startMinute)}–${aiMinute(game.endMinute)} (МСК).`, extra);
      } else await aiOffer(env, services, actorId, chatId, games.map((game) => ({ ...game, intent: 'cancel', bookingId: game.id, revision: game.revision ?? 0,
        venueName: context.venues.find((venue) => venue.id === game.venueId)?.name })), 'Какую бронь отменить? Выбери одну:', extra);
      return true;
    }
    if (!context.profile?.profileComplete) {
      await services.send(chatId, 'Сначала открой приложение и укажи имя и фамилию. После этого я смогу бронировать от твоего имени и приглашать игроков.', { ...extra, reply_markup: { inline_keyboard: [[aiAppButton]] } }); return true;
    }
    const invitationRequested=Boolean(plan.inviteeName||plan.inviteeUsername||plan.inviteAllFriends||plan.intent==='invite');
    const target=invitationRequested?resolveAiInvitee(plan,context,text):null;
    let invitationChoice={};
    if(target?.allFriends) {
      const audience=await services.invitationAudience(actorId);
      if(!audience.count){await services.send(chatId,'У тебя пока нет принятых друзей в приложении. Добавь их во вкладке «Друзья».',extra);return true;}
      invitationChoice={inviteAllFriends:true,friendCount:audience.count,friendSetHash:audience.friendSetHash};
    } else if(target)invitationChoice={inviteUsername:target.username,inviteeName:plan.inviteeName};
    const unfinished=(kind,phase)=>({kind,phase,criteria:dialogueCriteria(plan),bookingId:plan.bookingId??null,
      inviteeName:plan.inviteeName??null,inviteeUsername:target?.username??null,
      inviteAllFriends:target?.allFriends===true});
    const recipientQuestion=()=>{
      const friends=aiInviteeCandidates(plan.inviteeName,context).slice(0,5);
      return `Кого ты имеешь в виду${plan.inviteeName?' под «'+plan.inviteeName+'»':''}? Напиши имя друга или @username — параметры игры уже помню.`
        +(friends.length?'\nТвои друзья: '+friends.map(friend=>`${friend.name} (@${friend.username.replace(/^@/,'')})`).join(', ')+'.':'');
    };
    if (plan.intent === 'invite') {
      let games=context.mine.filter(game=>game.relation==='mine'&&game.visibility==='open'&&aiUpcoming(game)
        &&(!plan.date||game.date===plan.date)
        &&(plan.startMinute==null||game.startMinute===plan.startMinute)
        &&(!plan.venueId||game.venueId===plan.venueId)
        &&(!plan.sport||context.venues.find(venue=>venue.id===game.venueId)?.sport===plan.sport));
      if(plan.bookingId&&(plan.bookingVerified||text.includes(plan.bookingId)))games=games.filter(game=>game.id===plan.bookingId);
      games.sort((a,b)=>a.date.localeCompare(b.date)||a.startMinute-b.startMinute);
      if(/ближайш/iu.test(text))games=games.slice(0,1);
      if(games.length) {
        const task=unfinished('invite',target?'choice':'recipient');
        if(games.length===1)task.bookingId=games[0].id;
        const choice=await saveAiDialogue(env,dialogue,task);if(!choice)return true;
        if(!target){await services.send(chatId,recipientQuestion(),extra);return true;}
        const who=target.allFriends?`всех друзей (${invitationChoice.friendCount})`:`@${target.username}`;
        await aiOffer(env,services,actorId,chatId,games.map(game=>({...game,...choice,...invitationChoice,intent:'invite',bookingId:game.id,
          username:target.username,venueName:context.venues.find(venue=>venue.id===game.venueId)?.name})),
          `Пригласить ${who}? Выбери игру. Нажатие подтвердит отправку приглашений.`,extra);
        return true;
      }
      if(!plan.date||(!plan.sport&&!plan.venueId)) {
        await saveAiDialogue(env,dialogue,unfinished('invite',target?'choice':'recipient'));
        await services.send(chatId,target?'На какую игру пригласить? Напиши вид спорта и день — если своей игры ещё нет, предложу время для новой.':recipientQuestion(),extra);
        return true;
      }
      // A requested game need not exist yet. Offer a new booking with the same
      // recipients instead of redirecting the user to an unrelated older game.
      plan.intent='search';
    }
    stage = 'search';
    let report = typeof services.availability === 'function' ? await services.availability(actorId,plan) : {options:await services.search(actorId,plan)};
    let title = aiSearchExplanation(report);
    if (!report.options.length && typeof services.availability==='function' && (plan.startMinute!=null||plan.endMinute!=null)) {
      const wider = await services.availability(actorId,{...plan,startMinute:null,endMinute:null});
      if(wider.options.length) {report=wider;title+='\nВ этот же день есть другое время:';}
    }
    if (!report.options.length) { await saveAiDialogue(env,dialogue,unfinished('booking','choice'));await services.send(chatId,title,extra);return true; }
    const task=unfinished('booking',invitationRequested&&!target?'recipient':'choice');
    const choice=await saveAiDialogue(env,dialogue,task);if(!choice)return true;
    if(invitationRequested&&!target) {
      await services.send(chatId,title+'\n'+recipientQuestion(),extra);return true;
    }
    if(target?.allFriends)title+=`\nПосле выбора времени приглашу всех друзей (${invitationChoice.friendCount}). Нажатие подтвердит и бронь, и приглашения. Приглашение не занимает место автоматически.`;
    else if(target)title+=`\nПосле выбора времени приглашу @${target.username}. Нажатие кнопки подтвердит и бронь, и приглашение.`;
    const options=report.options.map(option=>({...option,...choice,...invitationChoice}));
    const exact = !guest && !invitationRequested && plan.intent === 'book' && /заброниру|запиши|резервиру/i.test(text) && !/(?:не|без)\s+(?:брони|запис|резерв)/i.test(text)
      && /(?:\d{1,2}[:.]\d{2}|\bв\s+\d{1,2}\b)/.test(text) && /(?:\d{1,2}[:.]\d{2}\s*[–—-]|до\s+\d{1,2}|на\s+(?:час|полчаса|\d+\s*(?:мин|час)))/i.test(text)
      && options.length === 1 && options[0].date === plan.date && options[0].startMinute === plan.startMinute;
    if (exact) {
      const booked = await services.book(actorId, options[0]);
      await completeAiDialogue(env,actorId,options[0],booked.id,null).catch(()=>{});
      let cardShown = false;
      if (typeof services.card === 'function' && booked?.id) {
        try { cardShown = (await services.card(actorId, chatId, booked.id, extra))?.ok === true; } catch { /* Keep a text fallback. */ }
      }
      if (!cardShown) await services.send(chatId, `Забронировано: ${options[0].venueName} · ${booked.date} · ${aiMinute(booked.startMinute)}–${aiMinute(booked.endMinute)} (МСК).`, { ...extra, reply_markup: { inline_keyboard: [[{ text: 'Открыть игру', url: `${aiAppLink}=game_${booked.id}` }]] } });
    } else await aiOffer(env, services, actorId, chatId, options, title, extra);
  } catch (error) {
    const failureCode = stage === 'model' ? String(error?.message ?? '').slice(0, 180) : String(error?.name ?? 'Error');
    console.warn('Assistant request failed', stage, error?.name, failureCode);
    await recordBotAudit(env,'failure',{stage,error:error?.name,code:failureCode});
    if (Number.isSafeInteger(update.update_id)) {
      await aiStatement(env, 'UPDATE ai_updates SET failure_stage=?,failure_code=? WHERE id=?', stage, failureCode, update.update_id).run().catch(() => {});
    }
    await services.send(chatId, error?.status ? error.message : stage === 'model'
      ? 'Школьный ИИ сейчас не ответил вовремя. Ничего не изменил. Повтори запрос чуть позже или выбери время в приложении.'
      : 'Не удалось обработать запрос. Попробуй ещё раз или открой приложение.', extra);
  } finally {
    if (sharedTurnId != null) await finishSharedHistory(env, sharedTurnId, sharedReplies, Date.now())
      .catch(error => console.warn('Shared history save failed', error?.name));
  }
  return true;
}

export async function runAiGroupSuggestions(env, services, now = Date.now()) {
  if (!env.DB || !env.TELEGRAM_BOT_TOKEN) return;
  await pruneAssistantData(env, now);
  const day = aiDay(now), [hours, minutes] = aiClock(now).split(':').map(Number), minute = hours * 60 + minutes;
  const { results } = await aiStatement(env, `UPDATE ai_groups SET last_date=? WHERE chat_id IN (SELECT chat_id FROM ai_groups WHERE active=1 AND minute<=? AND minute>? AND (last_date IS NULL OR last_date<>?) ORDER BY minute,chat_id LIMIT 10)
    RETURNING chat_id,owner_id`, day, minute, minute - 5, day).all();
  for (const group of results) {
    try {
      const options = await services.search(group.owner_id, { date: day, duration: 60 });
      if (options.length) await aiOffer(env, services, group.owner_id, group.chat_id, options, 'Есть свободное время для игры. Организатор может выбрать площадку; другим игрокам достаточно написать /play.');
    } catch { /* Do not repeat an uncertain group send. */ }
  }
}

// The school runtime also expires stored conversations when messaging is off.
// This function has no network side effects.
export async function pruneAssistantData(env, now = Date.now()) {
  if (!env.DB) return;
  await pruneBotAudit(env, now);
  await env.DB.batch([
    aiStatement(env, 'DELETE FROM ai_updates WHERE created_at<?', now - 7 * 86_400_000),
    aiStatement(env, 'DELETE FROM ai_proposals WHERE expires_at<?', now - 86_400_000),
    aiStatement(env, 'DELETE FROM ai_requests WHERE created_at<?', now - 300_000),
    aiStatement(env, 'DELETE FROM ai_history WHERE updated_at<?', now - AI_HISTORY_TTL_MS),
    aiStatement(env, "DELETE FROM miniapp_daily_usage WHERE day < date(? / 1000, 'unixepoch', '+3 hours', '-89 days')", now),
    aiStatement(env, 'DELETE FROM ai_dialogue_tasks WHERE updated_at<?', now - AI_HISTORY_TTL_MS),
    aiStatement(env, 'DELETE FROM ai_guest_messages WHERE expires_at<?', now),
    aiStatement(env, 'DELETE FROM ai_guest_requests WHERE created_at<?', now - 86_400_000),
    aiStatement(env, `DELETE FROM ai_chat_history WHERE scope NOT IN (
      SELECT scope FROM ai_chat_history WHERE updated_at>=?)`, now - AI_HISTORY_TTL_MS),
  ]);
}
