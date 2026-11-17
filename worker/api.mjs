import { HOURS, TEAMS, VENUES, isDateKey, moveDate, slotStartsAt, today, weekStart, weeklyStreak } from "../public/domain.mjs";

const encoder = new TextEncoder();
const telegramPublicKey = "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d";
const telegramMaxAge = 12 * 60 * 60;
const clockSkew = 60;
const hourMs = 60 * 60 * 1000;
const venueNames = new Map(VENUES.map(({ id, name }) => [id, name]));
const teamIds = new Set(TEAMS.map(({ id }) => id));

const whenRussian = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow",
});

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function hexBytes(value) {
  return Uint8Array.from(value.match(/../g), (pair) => Number.parseInt(pair, 16));
}

async function verifyTelegramHash(hash, input, token) {
  const hmac = { name: "HMAC", hash: "SHA-256" };
  const labelKey = await crypto.subtle.importKey("raw", encoder.encode("WebAppData"), hmac, false, ["sign"]);
  const derivedKey = await crypto.subtle.sign("HMAC", labelKey, encoder.encode(token));
  const key = await crypto.subtle.importKey("raw", derivedKey, hmac, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, hexBytes(hash), encoder.encode(input));
}

async function verifyTelegramSignature(signature, input, botId) {
  if (!/^[\w-]{86}(?:==)?$/.test(signature ?? "")) return false;
  const bytes = Uint8Array.from(atob(signature.replace(/-/g, "+").replace(/_/g, "/")), (letter) => letter.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", hexBytes(telegramPublicKey), "Ed25519", false, ["verify"]);
  return crypto.subtle.verify("Ed25519", key, bytes, encoder.encode(`${botId}:WebAppData\n${input}`));
}

function tidyText(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function safePhoto(value) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const photo = new URL(value);
    return photo.protocol === "https:" && !photo.username && !photo.password ? photo.href : null;
  } catch {
    return null;
  }
}

export async function authenticateTelegram(initData, env, now = Date.now()) {
  if (typeof initData !== "string" || !initData || initData.length > 16_384) return null;
  const params = new URLSearchParams(initData);
  if (new Set(params.keys()).size !== params.size) return null;
  for (const [key, value] of params) {
    if (!/^[a-z0-9_]+$/i.test(key) || /[\r\n]/.test(value)) return null;
  }
  const timestamp = params.get("auth_date");
  if (!/^\d{1,12}$/.test(timestamp ?? "")) return null;
  const age = Math.floor(now / 1000) - Number(timestamp);
  if (age < -clockSkew || age > telegramMaxAge) return null;

  const hash = params.get("hash");
  const signature = params.get("signature");
  params.delete("hash");
  params.sort();
  const checks = () => [...params].map(([key, value]) => `${key}=${value}`).join("\n");
  const token = String(env.TELEGRAM_BOT_TOKEN ?? "").trim();
  const botId = token ? token.split(":", 1)[0] : String(env.TELEGRAM_BOT_ID ?? "").trim();
  let valid = Boolean(token && /^[0-9a-f]{64}$/i.test(hash ?? "") && await verifyTelegramHash(hash, checks(), token));
  if (!valid && /^\d+$/.test(botId)) {
    params.delete("signature");
    valid = await verifyTelegramSignature(signature, checks(), botId);
  }
  if (!valid) return null;

  let user;
  try { user = JSON.parse(params.get("user")); } catch { return null; }
  if (!user || typeof user.id !== "number" || !Number.isSafeInteger(user.id) || user.id < 1 || user.is_bot) return null;
  const name = [tidyText(user.first_name, 64), tidyText(user.last_name, 64)].filter(Boolean).join(" ");
  const username = tidyText(user.username, 64);
  return {
    id: String(user.id),
    name: name || "Игрок",
    username: /^[a-z0-9_]+$/i.test(username) ? username : null,
    photo: safePhoto(user.photo_url),
    authAt: Number(timestamp),
  };
}

function statement(db, sql, ...params) {
  const prepared = db.prepare(sql);
  return params.length ? prepared.bind(...params) : prepared;
}

async function saveProfile(db, user) {
  const { id, name, username, photo, authAt } = user;
  // A newer authenticated session can establish that Telegram reassigned a username.
  await db.batch([
    statement(db, `UPDATE users SET username = NULL, telegram_auth_at = ?
      WHERE lower(username) = lower(?) AND id <> ? AND telegram_auth_at <= ?
      AND NOT EXISTS (SELECT 1 FROM users WHERE id = ? AND telegram_auth_at > ?)`,
      authAt, username, id, authAt, id, authAt),
    statement(db, `INSERT INTO users (id, name, username, photo, telegram_auth_at)
      VALUES (?, ?, CASE WHEN EXISTS (SELECT 1 FROM users WHERE lower(username) = lower(?) AND id <> ?)
        THEN NULL ELSE ? END, ?, ?)
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, username = excluded.username,
        photo = excluded.photo, telegram_auth_at = excluded.telegram_auth_at
      WHERE excluded.telegram_auth_at > users.telegram_auth_at`, id, name, username, id, username, photo, authAt),
  ]);
}

function person(row) {
  return {
    id: row.id,
    name: row.name,
    ...(row.username ? { username: row.username } : {}),
    ...(row.photo ? { photo: row.photo } : {}),
    team: row.team,
  };
}

async function state(db, id, date, now) {
  const [users, bookings, members, friends, requests, attendance] = await db.batch([
    statement(db, `SELECT id, name, username, photo, team, reminders FROM users WHERE id = ?`, id),
    statement(db, `SELECT b.*, p.name host_name, p.username host_username, p.photo host_photo, p.team host_team,
        mine.status my_request, a.booking_id IS NOT NULL played, f.status IS NOT NULL is_friend
      FROM bookings b JOIN users p ON b.host_id = p.id
      LEFT JOIN join_requests mine ON mine.booking_id = b.id AND mine.user_id = ?
      LEFT JOIN attendance a ON a.booking_id = b.id AND a.user_id = ?
      LEFT JOIN friendships f ON f.user_a = min(b.host_id, ?) AND f.user_b = max(b.host_id, ?) AND f.status = 'accepted'
      WHERE b.date = ? OR b.host_id = ? OR mine.status = 'accepted'
      ORDER BY b.date, b.hour, b.venue_id`, id, id, id, id, date, id),
    statement(db, `SELECT j.booking_id, p.id, p.name, p.username, p.photo, p.team
      FROM join_requests j JOIN users p ON j.user_id = p.id JOIN bookings b ON j.booking_id = b.id
      WHERE j.status = 'accepted' AND b.visibility = 'open' AND (b.date = ? OR b.host_id = ? OR EXISTS (
        SELECT 1 FROM join_requests mine WHERE mine.booking_id = b.id AND mine.user_id = ? AND mine.status = 'accepted'))
      ORDER BY p.name, p.id`, date, id, id),
    statement(db, `SELECT p.id, p.name, p.username, p.photo, p.team,
        CASE WHEN f.status = 'accepted' THEN 'accepted' WHEN f.requested_by = ? THEN 'outgoing' ELSE 'incoming' END status
      FROM friendships f JOIN users p ON p.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
      WHERE f.user_a = ? OR f.user_b = ? ORDER BY p.name, p.id`, id, id, id, id),
    statement(db, `SELECT j.id request_id, j.booking_id, b.venue_id, b.date, b.hour, p.id, p.name, p.username, p.photo, p.team
      FROM join_requests j JOIN bookings b ON b.id = j.booking_id JOIN users p ON p.id = j.user_id
      WHERE b.host_id = ? AND b.starts_at > ? AND b.visibility = 'open' AND j.status = 'pending'
      ORDER BY b.date, b.hour, p.name, p.id`, id, now),
    statement(db, `SELECT DISTINCT b.date FROM attendance a JOIN bookings b ON b.id = a.booking_id
      WHERE a.user_id = ?`, id),
  ]);

  const membersByBooking = new Map();
  for (const member of members.results) {
    const group = membersByBooking.get(member.booking_id) ?? [];
    group.push(person(member));
    membersByBooking.set(member.booking_id, group);
  }

  const allBookings = bookings.results.map((row) => {
    const isMine = row.host_id === id;
    const base = { id: row.id, venueId: row.venue_id, date: row.date, hour: row.hour, visibility: row.visibility };
    if (!isMine && row.visibility === "closed") return { ...base, relation: "other" };
    return {
      ...base,
      relation: isMine ? "mine" : row.is_friend ? "friend" : "other",
      host: person({ id: row.host_id, name: row.host_name, username: row.host_username, photo: row.host_photo, team: row.host_team }),
      participants: membersByBooking.get(row.id) ?? [],
      ...(row.my_request ? { myRequest: row.my_request } : {}),
      ...(isMine || row.my_request === "accepted" ? { played: Boolean(row.played) } : {}),
    };
  });

  const player = users.results[0];
  const current = today(now);
  const start = weekStart(current);
  const playedDates = attendance.results.map((row) => row.date);
  return {
    profile: {
      ...person(player),
      reminders: Boolean(player.reminders),
      streak: weeklyStreak(playedDates, current),
      playedThisWeek: playedDates.some((played) => played >= start && played <= current),
    },
    bookings: allBookings.filter((booking) => booking.date === date),
    mine: allBookings.filter((booking) => booking.relation === "mine" || booking.myRequest === "accepted"),
    friends: friends.results.map((row) => ({ ...person(row), status: row.status })),
    requests: requests.results.map((row) => ({
      id: row.request_id, bookingId: row.booking_id, venueId: row.venue_id, date: row.date, hour: row.hour, person: person(row),
    })),
  };
}

function requiredId(value) {
  if (typeof value !== "string" || !/^[a-z0-9_-]{1,64}$/i.test(value)) throw new RequestError(400, "Неверный идентификатор.");
  return value;
}

async function createBooking(db, id, date, data, now) {
  const { venueId, hour, visibility } = data;
  if (!venueNames.has(venueId) || !HOURS.includes(hour) || !["open", "closed"].includes(visibility)) {
    throw new RequestError(400, "Выбери площадку, время и тип брони.");
  }
  const starts = slotStartsAt(date, hour);
  if (starts <= now) throw new RequestError(409, "Это время уже прошло.");

  const created = await statement(db, `INSERT INTO bookings (id, venue_id, date, hour, starts_at, visibility, host_id)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (date, venue_id, hour) DO NOTHING RETURNING id`,
    crypto.randomUUID(), venueId, date, hour, starts, visibility, id).first();
  if (created) return;
  const existing = await statement(db, `SELECT host_id, visibility FROM bookings WHERE venue_id = ? AND date = ? AND hour = ?`,
    venueId, date, hour).first();
  if (existing?.host_id === id && existing.visibility === visibility) return;
  throw new RequestError(409, "На это время площадка уже занята.");
}

async function cancelBooking(db, id, data, now) {
  const bookingId = requiredId(data.bookingId);
  const canceled = await statement(db, `DELETE FROM bookings WHERE id = ? AND host_id = ? AND starts_at > ? RETURNING id`,
    bookingId, id, now).first();
  if (canceled) return;
  const existing = await statement(db, `SELECT 1 FROM bookings WHERE id = ?`, bookingId).first();
  if (existing) throw new RequestError(409, "Эту бронь нельзя отменить.");
}

async function requestJoin(db, id, data, now) {
  const bookingId = requiredId(data.bookingId);
  const created = await statement(db, `INSERT INTO join_requests (id, booking_id, user_id, status)
    SELECT ?, id, ?, 'pending' FROM bookings WHERE id = ? AND visibility = 'open' AND host_id <> ? AND starts_at > ?
    ON CONFLICT (booking_id, user_id) DO NOTHING RETURNING id`, crypto.randomUUID(), id, bookingId, id, now).first();
  if (created) return;
  const existing = await statement(db, `SELECT status FROM join_requests WHERE booking_id = ? AND user_id = ?`, bookingId, id).first();
  if (existing && existing.status !== "declined") return;
  const message = existing ? "Хозяин брони отклонил заявку." : "К этой брони уже нельзя присоединиться.";
  throw new RequestError(409, message);
}

async function reviewJoin(db, id, data, now) {
  const requestId = requiredId(data.requestId);
  if (typeof data.accept !== "boolean") throw new RequestError(400, "Укажи, принимаешь ли ты заявку.");
  const decision = data.accept ? "accepted" : "declined";
  const reviewed = await statement(db, `UPDATE join_requests SET status = ? WHERE id = ? AND status IN ('pending', ?)
    AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = join_requests.booking_id AND b.host_id = ?
      AND b.starts_at > ? AND b.visibility = 'open') RETURNING id`, decision, requestId, decision, id, now).first();
  if (!reviewed) throw new RequestError(409, "Эта заявка больше недоступна.");
}

async function addFriend(db, id, data) {
  const query = typeof data.query === "string" ? data.query.trim() : "";
  if (!/^@?[a-z0-9_]{1,64}$/i.test(query)) throw new RequestError(400, "Введи Telegram @имя или ID друга.");
  const target = /^\d+$/.test(query)
    ? await statement(db, `SELECT id FROM users WHERE id = ?`, query).first()
    : await statement(db, `SELECT id FROM users WHERE lower(username) = lower(?)`, query.replace(/^@/, "")).first();
  if (!target) throw new RequestError(404, "Пользователь не найден. Попроси друга сначала открыть приложение.");
  if (target.id === id) throw new RequestError(400, "Нельзя добавить себя в друзья.");
  const [a, b] = [id, target.id].sort();
  await statement(db, `INSERT INTO friendships (user_a, user_b, requested_by, status) VALUES (?, ?, ?, 'pending')
    ON CONFLICT (user_a, user_b) DO UPDATE SET status = 'accepted'
    WHERE friendships.status = 'pending' AND friendships.requested_by <> excluded.requested_by`, a, b, id).run();
}

async function reviewFriend(db, id, data) {
  const otherId = requiredId(data.userId);
  if (typeof data.accept !== "boolean") throw new RequestError(400, "Укажи, принимаешь ли ты запрос.");
  const [a, b] = [id, otherId].sort();
  if (data.accept) {
    const accepted = await statement(db, `UPDATE friendships SET status = 'accepted'
      WHERE user_a = ? AND user_b = ? AND requested_by = ? RETURNING user_a`, a, b, otherId).first();
    if (!accepted) throw new RequestError(409, "Запрос в друзья больше недоступен.");
  } else {
    await statement(db, `DELETE FROM friendships WHERE user_a = ? AND user_b = ? AND requested_by = ? AND status = 'pending'`,
      a, b, otherId).run();
  }
}

async function removeFriend(db, id, data) {
  const [a, b] = [id, requiredId(data.userId)].sort();
  await statement(db, `DELETE FROM friendships WHERE user_a = ? AND user_b = ?`, a, b).run();
}

async function markPlayed(db, id, data, now) {
  const bookingId = requiredId(data.bookingId);
  const played = await statement(db, `INSERT INTO attendance (booking_id, user_id)
    SELECT b.id, ? FROM bookings b WHERE b.id = ? AND b.starts_at <= ? AND (b.host_id = ? OR EXISTS (
      SELECT 1 FROM join_requests j WHERE j.booking_id = b.id AND j.user_id = ? AND j.status = 'accepted'))
    ON CONFLICT (booking_id, user_id) DO UPDATE SET user_id = excluded.user_id RETURNING booking_id`,
    id, bookingId, now - hourMs, id, id).first();
  if (!played) throw new RequestError(409, "Можно отметить только своё закончившееся занятие.");
}

async function updateSettings(db, id, { team, reminders }) {
  if (team !== undefined && team !== "" && !teamIds.has(team)) throw new RequestError(400, "Такой команды нет.");
  if (reminders !== undefined && typeof reminders !== "boolean") throw new RequestError(400, "Неверная настройка напоминаний.");
  if (team === undefined && reminders === undefined) return;
  await statement(db, `UPDATE users SET team = coalesce(?, team), reminders = coalesce(?, reminders) WHERE id = ?`,
    team ?? null, reminders === undefined ? null : Number(reminders), id).run();
}

async function performAction(db, id, date, action, data, now) {
  switch (action) {
    case "book": return createBooking(db, id, date, data, now);
    case "cancel": return cancelBooking(db, id, data, now);
    case "join": return requestJoin(db, id, data, now);
    case "reviewJoin": return reviewJoin(db, id, data, now);
    case "addFriend": return addFriend(db, id, data);
    case "reviewFriend": return reviewFriend(db, id, data);
    case "removeFriend": return removeFriend(db, id, data);
    case "played": return markPlayed(db, id, data, now);
    case "settings": return updateSettings(db, id, data);
    default: throw new RequestError(400, "Неизвестное действие.");
  }
}

async function readBody(request) {
  const contentLength = Number(request.headers.get("content-length"));
  const limit = 32_768;
  if (contentLength > limit) throw new RequestError(413, "Запрос слишком большой.");
  if (!request.body) throw new RequestError(400, "Неверный формат запроса.");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let input = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new RequestError(413, "Запрос слишком большой.");
    }
    input += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(input + decoder.decode()); } catch {
    throw new RequestError(400, "Неверный формат запроса.");
  }
}

function reply(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

export async function handleApi(request, env) {
  try {
    const path = new URL(request.url).pathname;
    if (!["/api/state", "/api/action"].includes(path)) throw new RequestError(404, "Такого адреса нет.");
    if (request.method !== "POST") throw new RequestError(405, "Этот запрос должен быть POST.");
    if (!env.DB || !(env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_ID)) {
      throw new RequestError(503, "Подключение к Telegram ещё не настроено.");
    }
    const body = await readBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError(400, "Неверный формат запроса.");
    const now = Date.now();
    const user = await authenticateTelegram(body.initData, env, now);
    if (!user) throw new RequestError(401, "Открой приложение заново через Telegram.");
    const current = today(now);
    const date = body.date ?? current;
    if (!isDateKey(date) || date > moveDate(current, 14)) throw new RequestError(400, "Выбери доступную дату.");
    await saveProfile(env.DB, user);
    if (path === "/api/action") {
      const data = body.data ?? {};
      if (typeof data !== "object" || Array.isArray(data)) throw new RequestError(400, "Неверный формат действия.");
      await performAction(env.DB, user.id, date, body.action, data, now);
    }
    return reply(await state(env.DB, user.id, date, now));
  } catch (error) {
    if (error instanceof RequestError) return reply({ error: error.message }, error.status);
    // Avoid logging request data or credentials from upstream exceptions.
    console.error("Booking API failed", error?.name ?? "Error");
    return reply({ error: "Не удалось обработать запрос. Попробуй ещё раз." }, 500);
  }
}

export async function sendBotMessage(env, chatId, message, options = {}) {
  const token = String(env.TELEGRAM_BOT_TOKEN ?? "").trim();
  if (!/^\d+:[a-z0-9_-]+$/i.test(token)) throw new Error("Telegram bot token is missing or invalid");
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...options, chat_id: chatId, text: message }),
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json();
  return { ...payload, ok: response.ok && payload.ok === true, error_code: payload.error_code ?? response.status };
}

export async function sendReminders(env, now = Date.now()) {
  const counts = { sent: 0, retried: 0, failed: 0 };
  const db = env.DB;
  if (!db || !env.TELEGRAM_BOT_TOKEN) return counts;
  const windowEnd = now + 30 * 60 * 1000;
  const claims = await statement(db, `WITH candidates AS (
      SELECT id booking_id, host_id user_id, starts_at FROM bookings WHERE starts_at > ? AND starts_at <= ?
      UNION ALL
      SELECT b.id booking_id, j.user_id, b.starts_at FROM bookings b JOIN join_requests j ON j.booking_id = b.id
      WHERE b.starts_at > ? AND b.starts_at <= ? AND j.status = 'accepted' AND b.visibility = 'open'
    )
    INSERT INTO reminder_deliveries (booking_id, user_id, status)
    SELECT c.booking_id, c.user_id, 'claimed' FROM candidates c JOIN users u ON u.id = c.user_id
    LEFT JOIN reminder_deliveries d ON d.booking_id = c.booking_id AND d.user_id = c.user_id
    WHERE u.reminders = 1 AND (d.status IS NULL OR (d.status = 'retry' AND d.retry_at <= ?))
    ORDER BY c.starts_at, c.booking_id, c.user_id LIMIT 24
    ON CONFLICT (booking_id, user_id) DO UPDATE SET status = 'claimed', retry_at = 0
    WHERE reminder_deliveries.status = 'retry' AND reminder_deliveries.retry_at <= ?
    RETURNING booking_id, user_id`, now, windowEnd, now, windowEnd, now, now).all();
  if (!claims.results.length) return counts;

  const bookings = [...new Set(claims.results.map((claim) => claim.booking_id))];
  const claimedBookings = await statement(db, `SELECT id, venue_id, starts_at FROM bookings
    WHERE id IN (${bookings.map(() => "?").join(", ")})`, ...bookings).all();
  const byId = new Map(claimedBookings.results.map((booking) => [booking.id, booking]));
  const deliveries = await Promise.all(claims.results.map(async (claim) => {
    const booking = byId.get(claim.booking_id);
    if (!booking) return null;
    const venue = venueNames.get(booking.venue_id) ?? "Спортивная площадка";
    const time = whenRussian.format(booking.starts_at);
    let status = "failed";
    let retryAt = 0;
    try {
      const response = await sendBotMessage(env, claim.user_id, `Скоро твоя бронь в Летово.\n${venue} · ${time} (МСК).`);
      if (response.ok) {
        status = "sent";
        counts.sent += 1;
      } else if (response.error_code === 429) {
        const delay = Number(response.parameters?.retry_after);
        retryAt = now + (Number.isFinite(delay) && delay > 0 ? delay : 300) * 1000;
        if (retryAt < booking.starts_at) {
          status = "retry";
          counts.retried += 1;
        }
      }
    } catch {
      // A timeout may follow a successful delivery. Without a Telegram idempotency key, avoid a duplicate DM.
    }
    if (status === "failed") counts.failed += 1;
    return statement(db, `UPDATE reminder_deliveries SET status = ?, retry_at = ? WHERE booking_id = ? AND user_id = ?`,
      status, retryAt, claim.booking_id, claim.user_id);
  }));
  const updates = deliveries.filter(Boolean);
  if (updates.length) await db.batch(updates);
  return counts;
}
