import { ACHIEVEMENTS, BOOKING_EXTENSION_MINUTES, CLOSE_MINUTE, MAX_VENUE_WATCHES, MINUTE_MS, OPEN_MINUTE, TEAMS, VENUES, GAME_FORMATS, SKILL_LEVELS, skillLevelName, sportsSkills, achievementStats, pairStreak, bookingDurationLimit, bookingPreferences, findWatchWindow, isDateKey, moveDate, sportsProgress, timeAt, today, weekStart, weeklyStreak } from "../public/domain.mjs";
import { auditBotServices, recordBotDelivery } from './bot-audit.mjs';
import { canViewUsage, readUsageDashboard, recordMiniAppUsage } from './usage.mjs';

const encoder = new TextEncoder();
const telegramPublicKey = "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d";
const telegramMaxAge = 12 * 60 * 60;
const clockSkew = 60;
const venueNames = new Map(VENUES.map(({ id, name }) => [id, name]));
const teamIds = new Set(TEAMS.map(({ id }) => id));
const bookingConflicts = {
  booking_venue_overlap: "Эта площадка уже занята в выбранное время.",
  booking_player_overlap: "У тебя уже есть бронь или подтверждённая игра, которая пересекается с этим временем.",
  booking_guest_overlap: "У этого игрока уже есть бронь или подтверждённая игра, которая пересекается по времени.",
  booking_capacity_full: "Свободных мест на эту игру уже нет.",
  booking_waitlisted: "Ты уже в листе ожидания этой игры.",
  booking_active_limit: "Можно держать не более трёх активных броней. Отмени одну из своих предстоящих броней или дождись её завершения.",
  booking_duration_limit: "Максимальная длительность брони — 3 часа.",
  booking_duration_chain: "Соседние брони на одной площадке с перерывом до 15 минут считаются вместе. Превышен лимит длительности.",
  booking_lifecycle_invalid: "Игру уже нельзя изменить. Завершить можно текущую игру, а продлить — один раз в последние 15 минут.",
  booking_friends_only: "Эта игра открыта только для друзей организатора.",
  booking_reschedule_invalid: "Можно перенести только свою предстоящую игру. Обнови её и выбери новое время.",
  venue_watch_limit: "Одновременно можно держать до пяти активных подписок на свободное время.",
};
const waitlistOfferTime = 15 * 60 * 1000;

const whenRussian = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow",
});
const joinTimeRussian = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow",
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
  const username = tidyText(user.username, 64);
  return {
    id: String(user.id),
    username: /^[a-z0-9_]+$/i.test(username) ? username : null,
    photo: safePhoto(user.photo_url),
    authAt: Number(timestamp),
  };
}

function statement(db, sql, ...params) {
  const prepared = db.prepare(sql);
  return params.length ? prepared.bind(...params) : prepared;
}

async function syncTelegramIdentity(db, user) {
  const { id, username, photo, authAt } = user;
  // A newer authenticated session can establish that Telegram reassigned a username.
  await db.batch([
    statement(db, `UPDATE users SET username = NULL, telegram_auth_at = ?
      WHERE lower(username) = lower(?) AND id <> ? AND telegram_auth_at <= ?
      AND NOT EXISTS (SELECT 1 FROM users WHERE id = ? AND telegram_auth_at > ?)`,
      authAt, username, id, authAt, id, authAt),
    statement(db, `INSERT INTO users (id, name, username, photo, telegram_auth_at, notification_mode)
      VALUES (?, '', CASE WHEN EXISTS (SELECT 1 FROM users WHERE lower(username) = lower(?) AND id <> ?)
        THEN NULL ELSE ? END, ?, ?, 'none')
      ON CONFLICT (id) DO UPDATE SET username = excluded.username,
        photo = excluded.photo, telegram_auth_at = excluded.telegram_auth_at
      WHERE excluded.telegram_auth_at > users.telegram_auth_at`, id, username, id, username, photo, authAt),
  ]);
}

function profileComplete(row) {
  return Boolean(row?.first_name && row?.last_name);
}

function displayName(row) {
  if (profileComplete(row)) return `${row.first_name} ${row.last_name}`;
  return row.username ? `@${row.username}` : "Участник";
}

function person(row) {
  return {
    id: row.id,
    name: displayName(row),
    ...(row.username ? { username: row.username } : {}),
    ...(row.photo ? { photo: row.photo } : {}),
    team: row.team,
  };
}

const friendGameCandidates = `WITH viewer (id, now) AS (VALUES (?, ?)), friend_games AS (
  SELECT b.id FROM viewer v
  JOIN friendships f ON f.status = 'accepted' AND (f.user_a = v.id OR f.user_b = v.id)
  JOIN bookings b ON b.host_id = CASE WHEN f.user_a = v.id THEN f.user_b ELSE f.user_a END
  JOIN booking_availability c ON c.booking_id = b.id
  WHERE b.visibility = 'open' AND b.starts_at > v.now
    AND (c.seats_left IS NULL OR c.seats_left > 0)
    AND NOT EXISTS (SELECT 1 FROM join_requests j WHERE j.booking_id = b.id AND j.user_id = v.id)
    AND NOT EXISTS (SELECT 1 FROM active_booking_waitlist w WHERE w.booking_id = b.id AND w.user_id = v.id)
    AND NOT EXISTS (SELECT 1 FROM confirmed_participation h WHERE h.user_id = v.id AND h.date = b.date
      AND h.start_minute < b.end_minute AND h.end_minute > b.start_minute)
  ORDER BY b.starts_at, b.venue_id, b.id LIMIT 4
)`;

async function state(db, id, date, now) {
  const [users, bookings, members, friends, requests, attendance, awards, watches, pairGames] = await db.batch([
    statement(db, `SELECT id, first_name, last_name, username, photo, team, reminders, notification_mode, show_sports_progress, booking_preferences, sports_skills FROM users WHERE id = ?`, id),
    statement(db, `${friendGameCandidates}
      SELECT b.*, c.participant_count, c.seats_left, g.id IS NOT NULL is_friend_game,
        p.first_name host_first_name, p.last_name host_last_name,
        p.username host_username, p.photo host_photo, p.team host_team,
        mine.status my_request, w.id my_waitlist, w.expires_at my_offer_expiry,
        a.booking_id IS NOT NULL played, f.status IS NOT NULL is_friend,
        gc.user_id IS NOT NULL my_confirmation, hc.user_id IS NOT NULL host_confirmation,
        (SELECT count(*) FROM game_confirmations cf WHERE cf.booking_id = b.id
          AND (cf.user_id = b.host_id OR EXISTS (SELECT 1 FROM join_requests cj
            WHERE cj.booking_id = b.id AND cj.user_id = cf.user_id AND cj.status = 'accepted'))) confirmed_count
      FROM bookings b JOIN users p ON b.host_id = p.id
      JOIN booking_availability c ON c.booking_id = b.id
      LEFT JOIN friend_games g ON g.id = b.id
      LEFT JOIN join_requests mine ON mine.booking_id = b.id AND mine.user_id = ?
      LEFT JOIN active_booking_waitlist w ON w.booking_id = b.id AND w.user_id = ?
      LEFT JOIN attendance a ON a.booking_id = b.id AND a.user_id = ?
      LEFT JOIN friendships f ON f.user_a = min(b.host_id, ?) AND f.user_b = max(b.host_id, ?) AND f.status = 'accepted'
      LEFT JOIN game_confirmations gc ON gc.booking_id = b.id AND gc.user_id = ?
      LEFT JOIN game_confirmations hc ON hc.booking_id = b.id AND hc.user_id = b.host_id
      WHERE b.date = ? OR b.host_id = ? OR mine.status = 'accepted' OR g.id IS NOT NULL
        OR w.id IS NOT NULL
      ORDER BY b.date, b.start_minute, b.venue_id, b.id`, id, now, id, id, id, id, id, id, date, id),
    statement(db, `${friendGameCandidates}
      SELECT j.booking_id, p.id, p.first_name, p.last_name, p.username, p.photo, p.team,
        EXISTS (SELECT 1 FROM game_confirmations cf WHERE cf.booking_id = b.id AND cf.user_id = j.user_id) confirmed
      FROM join_requests j JOIN users p ON j.user_id = p.id JOIN bookings b ON j.booking_id = b.id
      WHERE j.status = 'accepted' AND b.visibility = 'open' AND (b.date = ? OR b.host_id = ?
        OR b.id IN (SELECT id FROM friend_games) OR EXISTS (
          SELECT 1 FROM join_requests mine WHERE mine.booking_id = b.id AND mine.user_id = ? AND mine.status = 'accepted'
        ) OR EXISTS (
          SELECT 1 FROM active_booking_waitlist w WHERE w.booking_id = b.id AND w.user_id = ?
        ))
      ORDER BY coalesce(p.first_name, p.username, ''), p.last_name, p.id`, id, now, date, id, id, id),
    statement(db, `SELECT p.id, p.first_name, p.last_name, p.username, p.photo, p.team,
        CASE WHEN f.status = 'accepted' THEN 'accepted' WHEN f.requested_by = ? THEN 'outgoing' ELSE 'incoming' END status
      FROM friendships f JOIN users p ON p.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
      WHERE f.user_a = ? OR f.user_b = ? ORDER BY coalesce(p.first_name, p.username, ''), p.last_name, p.id`, id, id, id, id),
    statement(db, `SELECT j.id request_id, j.booking_id, b.venue_id, b.date, b.start_minute, b.end_minute,
        p.id, p.first_name, p.last_name, p.username, p.photo, p.team
      FROM join_requests j JOIN bookings b ON b.id = j.booking_id JOIN users p ON p.id = j.user_id
      WHERE b.host_id = ? AND b.starts_at > ? AND b.visibility = 'open' AND j.status = 'pending'
      ORDER BY b.date, b.start_minute, coalesce(p.first_name, p.username, ''), p.last_name, p.id`, id, now),
    playedGamesStatement(db, id, now),
    statement(db, `SELECT achievement_id, earned_at FROM player_achievements WHERE user_id = ?`, id),
    statement(db, `SELECT * FROM venue_watches WHERE user_id = ? AND date >= ?
      AND (date > ? OR end_minute * 60000 + unixepoch(date || 'T00:00:00+03:00') * 1000 > ?)
      ORDER BY date, start_minute, id LIMIT 20`, id, today(now), today(now), now),
    statement(db, `SELECT theirs.user_id friendId, b.id, b.date, b.venue_id venueId,
        b.start_minute startMinute, b.end_minute endMinute
      FROM attendance mine JOIN attendance theirs ON theirs.booking_id = mine.booking_id AND theirs.user_id <> mine.user_id
      JOIN bookings b ON b.id = mine.booking_id
      JOIN friendships f ON f.user_a = min(mine.user_id, theirs.user_id)
        AND f.user_b = max(mine.user_id, theirs.user_id) AND f.status = 'accepted'
      WHERE mine.user_id = ? AND b.ends_at <= ?`, id, now),
  ]);

  const pairGamesByFriend = new Map();
  for (const game of pairGames.results) {
    if (!pairGamesByFriend.has(game.friendId)) pairGamesByFriend.set(game.friendId, []);
    pairGamesByFriend.get(game.friendId).push(game);
  }
  const membersByBooking = new Map();
  for (const member of members.results) {
    const group = membersByBooking.get(member.booking_id) ?? [];
    group.push({ ...person(member), confirmed: Boolean(member.confirmed) });
    membersByBooking.set(member.booking_id, group);
  }

  const allBookings = bookings.results.map((row) => {
    const isMine = row.host_id === id;
    const base = {
      id: row.id, venueId: row.venue_id, date: row.date,
      startMinute: row.start_minute, endMinute: row.end_minute, visibility: row.visibility,
    };
    const canView = isMine || (row.visibility === "open"
      && (row.audience === "all" || row.is_friend || row.my_request === "accepted"));
    if (!canView) return { ...base, visibility: "closed", relation: "other" };
    return {
      ...base,
      audience: row.audience, minParticipants: row.min_participants,
      gameFormat: row.game_format, skillLevel: row.skill_level,
      revision: row.revision, rescheduledAt: row.rescheduled_at,
      finishedAt: row.finished_at, originalEndMinute: row.original_end_minute, extendedAt: row.extended_at,
      confirmedCount: row.confirmed_count, myConfirmation: row.my_confirmation ? "yes" : null,
      hostConfirmed: Boolean(row.host_confirmation),
      relation: isMine ? "mine" : row.is_friend ? "friend" : "other",
      maxParticipants: row.max_participants,
      participantCount: row.participant_count,
      seatsLeft: row.seats_left,
      host: person({
        id: row.host_id, first_name: row.host_first_name, last_name: row.host_last_name,
        username: row.host_username, photo: row.host_photo, team: row.host_team,
      }),
      participants: membersByBooking.get(row.id) ?? [],
      ...(row.my_request ? { myRequest: row.my_request } : {}),
      ...(row.my_waitlist ? { myWaitlist: row.my_offer_expiry === null
        ? { status: "waiting" } : { status: "offered", expiresAt: row.my_offer_expiry } } : {}),
      ...(isMine || row.my_request === "accepted" ? { played: Boolean(row.played) } : {}),
    };
  });

  const player = users.results[0];
  const friendGameIds = new Set(bookings.results.filter((row) => row.is_friend_game).map((row) => row.id));
  const current = today(now);
  const start = weekStart(current);
  const playedDates = attendance.results.map((row) => row.date);
  const stats = achievementStats(attendance.results, now);
  const achievements = await awardAchievements(db, id, stats, awards.results, now);
  return {
    achievements,
    achievementStats: stats,
    sportsProgress: sportsProgress(attendance.results, now),
    profile: {
      ...person(player),
      firstName: player.first_name ?? "",
      lastName: player.last_name ?? "",
      profileComplete: profileComplete(player),
      reminders: Boolean(player.reminders),
      notificationMode: player.notification_mode,
      showSportsProgress: Boolean(player.show_sports_progress),
      bookingPreferences: bookingPreferences(player.booking_preferences),
      sportsSkills: sportsSkills(player.sports_skills),
      streak: weeklyStreak(playedDates, current),
      playedThisWeek: playedDates.some((played) => played >= start && played <= current),
    },
    bookings: allBookings.filter((booking) => booking.date === date),
    mine: allBookings.filter((booking) => booking.relation === "mine" || booking.myRequest === "accepted"),
    waitlist: allBookings.filter((booking) => booking.myWaitlist),
    watches: watches.results.map(watchDto),
    friendGames: allBookings.filter((booking) => friendGameIds.has(booking.id)),
    friends: friends.results.map((row) => ({ ...person(row), status: row.status,
      ...(row.status === 'accepted' ? { pairStreak: pairStreak(pairGamesByFriend.get(row.id), now) } : {}),
    })),
    requests: requests.results.map((row) => ({
      id: row.request_id, bookingId: row.booking_id, venueId: row.venue_id, date: row.date,
      startMinute: row.start_minute, endMinute: row.end_minute, person: person(row),
    })),
  };
}

function playedGamesStatement(db, id, now) {
  return statement(db, `SELECT b.id, b.date, b.venue_id venueId, b.start_minute startMinute, b.end_minute endMinute,
      b.host_id = a.user_id isHost,
      EXISTS (
        SELECT 1 FROM friendships f
        WHERE f.status = 'accepted' AND (f.user_a = a.user_id OR f.user_b = a.user_id)
          AND (CASE WHEN f.user_a = a.user_id THEN f.user_b ELSE f.user_a END = b.host_id
            OR EXISTS (
              SELECT 1 FROM join_requests j WHERE j.booking_id = b.id AND j.status = 'accepted'
                AND j.user_id = CASE WHEN f.user_a = a.user_id THEN f.user_b ELSE f.user_a END
            ))
      ) withFriend
    FROM attendance a JOIN bookings b ON b.id = a.booking_id
    WHERE a.user_id = ? AND b.ends_at <= ?`, id, now);
}

async function readPlayerProfile(db, viewerId, targetId, now) {
  if (typeof targetId !== "string" || !/^[1-9]\d{0,19}$/.test(targetId)) {
    throw new RequestError(400, "Выбери профиль игрока.");
  }
  const row = await statement(db, `SELECT id, first_name, last_name, username, photo, team, show_sports_progress, sports_skills
    FROM users WHERE id = ?`, targetId).first();
  if (!row) throw new RequestError(404, "Этот игрок ещё не открыл приложение.");
  const isSelf = viewerId === row.id;
  const visible = isSelf || Boolean(row.show_sports_progress);
  const profile = { ...person(row), isSelf, progressVisible: visible, ...(visible ? { sportsSkills: sportsSkills(row.sports_skills) } : {}) };
  if (!visible) return { profile, sportsProgress: null, achievements: [] };
  const [games, awards] = await db.batch([
    playedGamesStatement(db, targetId, now),
    statement(db, `SELECT achievement_id, earned_at FROM player_achievements WHERE user_id = ?`, targetId),
  ]);
  const stats = achievementStats(games.results, now);
  return {
    profile,
    sportsProgress: sportsProgress(games.results, now),
    achievements: await awardAchievements(db, targetId, stats, awards.results, now),
  };
}

async function awardAchievements(db, id, stats, existing, now) {
  const earned = new Map(existing.map((award) => [award.achievement_id, award.earned_at]));
  const newlyEarned = ACHIEVEMENTS.filter((achievement) =>
    !earned.has(achievement.id) && stats[achievement.metric] >= achievement.target);
  if (newlyEarned.length) {
    const statements = newlyEarned.map((achievement) => statement(db,
      `INSERT INTO player_achievements (user_id, achievement_id, earned_at) VALUES (?, ?, ?)
        ON CONFLICT (user_id, achievement_id) DO NOTHING`, id, achievement.id, now));
    statements.push(statement(db, `SELECT achievement_id, earned_at FROM player_achievements WHERE user_id = ?`, id));
    const results = await db.batch(statements);
    for (const award of results.at(-1).results) earned.set(award.achievement_id, award.earned_at);
  }
  return ACHIEVEMENTS.map((achievement) => ({
    id: achievement.id,
    progress: earned.has(achievement.id)
      ? Math.max(achievement.target, stats[achievement.metric])
      : stats[achievement.metric],
    earnedAt: earned.get(achievement.id) ?? null,
  }));
}

function requiredId(value) {
  if (typeof value !== "string" || !/^[a-z0-9_-]{1,64}$/i.test(value)) throw new RequestError(400, "Неверный идентификатор.");
  return value;
}

async function createBooking(db, id, date, data, now) {
  const { venueId, startMinute, endMinute, visibility, maxParticipants } = data;
  const gameFormat = data.gameFormat ?? "casual", skillLevel = data.skillLevel ?? "any";
  if (!GAME_FORMATS.some(item => item.id === gameFormat) || !SKILL_LEVELS.some(item => item.id === skillLevel)) {
    throw new RequestError(400, "Выбери формат и уровень игры.");
  }
  const audience = visibility === "closed" ? "all" : data.audience ?? "all";
  const minParticipants = visibility === "closed" ? 1 : data.minParticipants ?? 1;
  if (!venueNames.has(venueId) || !["open", "closed"].includes(visibility)) {
    throw new RequestError(400, "Выбери площадку и тип брони.");
  }
  if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute)
      || startMinute < OPEN_MINUTE || endMinute > CLOSE_MINUTE || startMinute >= endMinute) {
    throw new RequestError(400, "Выбери время начала и конца между 09:00 и 21:00. Конец должен быть позже начала.");
  }
  if (!Number.isInteger(maxParticipants) || maxParticipants < 1 || maxParticipants > 100) {
    throw new RequestError(400, "Укажи максимум участников от 1 до 100, включая себя.");
  }
  if (!["all", "friends"].includes(audience)) throw new RequestError(400, "Выбери: для друзей или для всех.");
  if (!Number.isInteger(minParticipants) || minParticipants < 1 || minParticipants > maxParticipants) {
    throw new RequestError(400, "Минимум участников должен быть от 1 до указанного максимума.");
  }
  if (endMinute - startMinute > bookingDurationLimit(venueId)) {
    throw new RequestError(400, `Для этой площадки максимум ${bookingDurationLimit(venueId)} минут за бронь.`);
  }
  const starts = timeAt(date, startMinute);
  if (starts <= now) throw new RequestError(409, "Это время уже прошло.");

  const sourceId = data.sourceBookingId == null ? null : requiredId(data.sourceBookingId);
  if (sourceId && !await statement(db, 'SELECT id FROM bookings WHERE id = ? AND host_id = ?', sourceId, id).first()) {
    throw new RequestError(403, "Повторить можно только свою игру.");
  }
  const candidateId = crypto.randomUUID();
  await statement(db, `WITH desired (id, venue_id, date, start_minute, end_minute, starts_at, ends_at, visibility, host_id, max_participants, audience, min_participants, source_booking_id, game_format, skill_level)
    AS (VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?))
    INSERT INTO bookings (id, venue_id, date, start_minute, end_minute, starts_at, ends_at, visibility, host_id, max_participants, audience, min_participants, source_booking_id, game_format, skill_level)
    SELECT d.* FROM desired d WHERE NOT EXISTS (
      SELECT 1 FROM bookings b WHERE b.venue_id = d.venue_id AND b.date = d.date
        AND b.start_minute = d.start_minute AND b.end_minute = d.end_minute
        AND b.visibility = d.visibility AND b.host_id = d.host_id AND b.max_participants = d.max_participants
        AND b.audience = d.audience AND b.min_participants = d.min_participants AND b.source_booking_id IS d.source_booking_id
        AND b.game_format = d.game_format AND b.skill_level = d.skill_level
    )`, candidateId, venueId, date, startMinute, endMinute, starts, timeAt(date, endMinute), visibility, id, maxParticipants, audience, minParticipants, sourceId, gameFormat, skillLevel).run();
  await statement(db, `UPDATE users SET booking_preferences = ? WHERE id = ?`, JSON.stringify({
    duration: endMinute - startMinute, maxParticipants, minParticipants, audience, visibility, gameFormat, skillLevel,
  }), id).run();
}

async function rescheduleBooking(db, id, data, now) {
  const bookingId = requiredId(data.bookingId);
  const { date, startMinute, endMinute } = data;
  const revision = data.revision ?? 0;
  const current = today(now);
  if (!isDateKey(date) || date < current || date > moveDate(current, 14)) throw new RequestError(400, "Выбери дату в ближайшие две недели.");
  if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute) || startMinute < OPEN_MINUTE
    || endMinute > CLOSE_MINUTE || startMinute >= endMinute || timeAt(date, startMinute) <= now) {
    throw new RequestError(400, "Выбери будущее время с 09:00 до 21:00.");
  }
  if (!Number.isInteger(revision) || revision < 0 || revision >= 99999) throw new RequestError(400, "Обнови игру перед переносом.");
  const changed = await statement(db, `UPDATE bookings SET date = ?, start_minute = ?, end_minute = ?,
    starts_at = ?, ends_at = ?, revision = revision + 1, rescheduled_at = ?
    WHERE id = ? AND host_id = ? AND starts_at > ? AND finished_at IS NULL AND revision = ?
      AND (date <> ? OR start_minute <> ? OR end_minute <> ?) RETURNING id`,
    date, startMinute, endMinute, timeAt(date, startMinute), timeAt(date, endMinute), now,
    bookingId, id, now, revision, date, startMinute, endMinute).first();
  if (changed) return;
  const previous = await statement(db, `SELECT 1 FROM bookings WHERE id = ? AND host_id = ? AND starts_at > ?
    AND date = ? AND start_minute = ? AND end_minute = ? AND revision IN (?, ?)`,
    bookingId, id, now, date, startMinute, endMinute, revision, revision + 1).first();
  if (!previous) throw new RequestError(409, "Игра изменилась или уже началась. Обнови её перед переносом.");
}

function watchDto(row) {
  return { id: row.id, venueId: row.venue_id, date: row.date, startMinute: row.start_minute, endMinute: row.end_minute,
    minDuration: row.min_duration, status: row.status,
    ...(row.offer_start_minute !== null && row.offer_start_minute !== undefined
      ? { offer: { startMinute: row.offer_start_minute, endMinute: row.offer_end_minute } } : {}),
  };
}

async function createVenueWatch(db, id, data, now) {
  const { venueId, date, startMinute, endMinute, minDuration } = data;
  const current = today(now);
  if (!venueNames.has(venueId) || !isDateKey(date) || date < current || date > moveDate(current, 14)) throw new RequestError(400, "Выбери площадку и дату в ближайшие две недели.");
  if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute) || startMinute < OPEN_MINUTE || endMinute > CLOSE_MINUTE
    || startMinute >= endMinute || timeAt(date, endMinute) <= now || !Number.isInteger(minDuration)
    || minDuration < 1 || minDuration > bookingDurationLimit(venueId) || minDuration > endMinute - startMinute) {
    throw new RequestError(400, "Укажи окно с 09:00 до 21:00 и длительность, которая в него помещается.");
  }
  await statement(db, `INSERT INTO venue_watches (id, user_id, venue_id, date, start_minute, end_minute, min_duration)
    SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM venue_watches WHERE user_id = ? AND venue_id = ?
      AND date = ? AND start_minute = ? AND end_minute = ? AND min_duration = ? AND status = 'active')`,
    crypto.randomUUID(), id, venueId, date, startMinute, endMinute, minDuration, id, venueId, date, startMinute, endMinute, minDuration).run();
}

async function requireBookingRevision(db, bookingId, value) {
  const revision = value ?? 0;
  if (!Number.isInteger(revision) || revision < 0 || revision > 99999) throw new RequestError(400, "Обнови игру перед ответом.");
  const row = await statement(db, `SELECT revision FROM bookings WHERE id = ?`, bookingId).first();
  if (!row || row.revision !== revision) throw new RequestError(409, "Время игры изменилось. Открой её и подтверди новое время.");
  return revision;
}

async function finishBooking(db, id, data, now) {
  const bookingId = requiredId(data.bookingId);
  const roundedEnd = Math.floor(now / MINUTE_MS) * MINUTE_MS;
  const [changed] = await db.batch([
    statement(db, `UPDATE bookings SET original_end_minute = end_minute,
      end_minute = start_minute + (? - starts_at) / 60000, ends_at = ?, finished_at = ?
      WHERE id = ? AND host_id = ? AND finished_at IS NULL AND starts_at + 60000 <= ? AND ends_at > ? RETURNING id`,
      roundedEnd, roundedEnd, now, bookingId, id, now, now),
    statement(db, `INSERT INTO attendance (booking_id, user_id)
      SELECT id, host_id FROM bookings WHERE id = ? AND host_id = ? AND finished_at IS NOT NULL
      ON CONFLICT (booking_id, user_id) DO NOTHING`, bookingId, id),
    statement(db, `INSERT INTO game_notices (booking_id, user_id, actor_id, kind, revision)
      SELECT b.id, interested.user_id, b.host_id, 'finish', b.revision FROM bookings b JOIN (
        SELECT booking_id, user_id FROM join_requests WHERE status IN ('pending', 'accepted')
        UNION SELECT booking_id, user_id FROM booking_waitlist
      ) interested ON interested.booking_id = b.id
      WHERE b.id = ? AND b.host_id = ? AND b.finished_at IS NOT NULL AND interested.user_id <> b.host_id
      ON CONFLICT DO NOTHING`, bookingId, id),
  ]);
  if (changed.results.length) return;
  const previous = await statement(db, `SELECT 1 FROM bookings WHERE id = ? AND host_id = ? AND finished_at IS NOT NULL`, bookingId, id).first();
  if (!previous) throw new RequestError(409, "Завершить раньше может организатор текущей игры после первой полной минуты.");
}

async function extendBooking(db, id, data, now) {
  const bookingId = requiredId(data.bookingId);
  const [changed] = await db.batch([
    statement(db, `UPDATE bookings SET end_minute = end_minute + ?, ends_at = ends_at + ?, extended_at = ?
      WHERE id = ? AND host_id = ? AND finished_at IS NULL AND extended_at IS NULL
        AND starts_at <= ? AND ends_at > ? AND ends_at <= ? AND end_minute + ? <= ? RETURNING id`,
      BOOKING_EXTENSION_MINUTES, BOOKING_EXTENSION_MINUTES * MINUTE_MS, now, bookingId, id,
      now, now, now + 15 * MINUTE_MS, BOOKING_EXTENSION_MINUTES, CLOSE_MINUTE),
    statement(db, `INSERT INTO game_notices (booking_id, user_id, actor_id, kind, revision)
      SELECT b.id, j.user_id, b.host_id, 'extend', b.revision FROM bookings b JOIN join_requests j ON j.booking_id = b.id
      WHERE b.id = ? AND b.host_id = ? AND b.extended_at IS NOT NULL AND j.status = 'accepted'
      ON CONFLICT DO NOTHING`, bookingId, id),
  ]);
  if (changed.results.length) return;
  const previous = await statement(db, `SELECT 1 FROM bookings WHERE id = ? AND host_id = ? AND extended_at IS NOT NULL`, bookingId, id).first();
  if (!previous) throw new RequestError(409, "Продление доступно организатору один раз, в последние 15 минут текущей игры и не позже 21:00.");
}

async function confirmAttendance(db, id, data, now) {
  const bookingId = requiredId(data.bookingId);
  const revision = await requireBookingRevision(db, bookingId, data.revision);
  if (typeof data.attending !== "boolean") throw new RequestError(400, "Выбери ответ: буду или не смогу.");
  if (data.attending) {
    const result = await statement(db, `INSERT INTO game_confirmations (booking_id, user_id, confirmed_at)
      SELECT b.id, ?, ? FROM bookings b WHERE b.id = ? AND b.starts_at > ? AND b.revision = ? AND (b.host_id = ? OR EXISTS (
        SELECT 1 FROM join_requests j WHERE j.booking_id = b.id AND j.user_id = ? AND j.status = 'accepted'))
      ON CONFLICT (booking_id, user_id) DO UPDATE SET confirmed_at = game_confirmations.confirmed_at RETURNING booking_id`,
      id, now, bookingId, now, revision, id, id).first();
    if (!result) throw new RequestError(409, "Подтвердить можно только свою предстоящую игру или игру, в которую тебя приняли.");
    return;
  }
  const own = await statement(db, `SELECT 1 FROM bookings WHERE id = ? AND host_id = ?`, bookingId, id).first();
  if (own) throw new RequestError(409, "Ты организатор. Если игра не состоится, открой её и явно отмени бронь.");
  const [notice] = await db.batch([
    statement(db, `INSERT INTO game_notices (booking_id, user_id, actor_id, kind, revision)
      SELECT b.id, b.host_id, ?, 'decline', b.revision FROM bookings b JOIN join_requests j ON j.booking_id = b.id
      WHERE b.id = ? AND b.starts_at > ? AND b.revision = ? AND j.user_id = ? AND j.status = 'accepted'
      ON CONFLICT DO NOTHING RETURNING booking_id`, id, bookingId, now, revision, id),
    statement(db, `DELETE FROM join_requests WHERE booking_id = ? AND user_id = ? AND status = 'accepted'
      AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = booking_id AND b.starts_at > ? AND b.revision = ?) RETURNING id`, bookingId, id, now, revision),
  ]);
  if (!notice.results.length) {
    const previous = await statement(db, `SELECT 1 FROM game_notices WHERE booking_id = ? AND actor_id = ? AND kind = 'decline'`, bookingId, id).first();
    if (!previous) throw new RequestError(409, "Эта игра уже началась или ты не в её составе.");
  }
}

async function cancelBooking(db, id, data, now) {
  const bookingId = requiredId(data.bookingId);
  const revision = data.revision;
  if (revision !== undefined && (!Number.isInteger(revision) || revision < 0 || revision > 99999)) throw new RequestError(400, "Обнови бронь перед отменой.");
  const canceled = await statement(db, `DELETE FROM bookings WHERE id = ? AND host_id = ? AND starts_at > ?
    AND (? IS NULL OR revision = ?) RETURNING id`, bookingId, id, now, revision ?? null, revision ?? null).first();
  if (canceled) return true;
  const existing = await statement(db, `SELECT 1 FROM bookings WHERE id = ?`, bookingId).first();
  if (existing) throw new RequestError(409, "Бронь изменилась или уже началась. Обнови её перед отменой.");
  return false;
}

async function requestJoin(db, id, data, now) {
  const bookingId = requiredId(data.bookingId);
  const created = await statement(db, `INSERT INTO join_requests (id, booking_id, user_id, status)
    SELECT ?, id, ?, 'pending' FROM bookings WHERE id = ? AND visibility = 'open' AND host_id <> ? AND starts_at > ?
    ON CONFLICT (booking_id, user_id) DO NOTHING RETURNING id`, crypto.randomUUID(), id, bookingId, id, now).first();
  if (created) return { id: created.id, status: "pending" };
  const existing = await statement(db, `SELECT status FROM join_requests WHERE booking_id = ? AND user_id = ?`, bookingId, id).first();
  if (existing && existing.status !== "declined") return;
  const message = existing ? "Хозяин брони отклонил заявку." : "К этой брони уже нельзя присоединиться.";
  throw new RequestError(409, message);
}

async function reviewJoin(db, id, data, now) {
  const requestId = requiredId(data.requestId);
  if (typeof data.accept !== "boolean") throw new RequestError(400, "Укажи, принимаешь ли ты заявку.");
  const decision = data.accept ? "accepted" : "declined";
  const reviewed = await statement(db, `UPDATE join_requests SET status = ? WHERE id = ? AND status = 'pending'
    AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = join_requests.booking_id AND b.host_id = ?
      AND b.starts_at > ? AND b.visibility = 'open') RETURNING id, status`, decision, requestId, id, now).first();
  if (reviewed) return { status: reviewed.status, notice: reviewed };
  const previous = await statement(db, `SELECT j.status FROM join_requests j JOIN bookings b ON b.id = j.booking_id
    WHERE j.id = ? AND j.status <> 'pending' AND b.host_id = ? AND b.visibility = 'open'`, requestId, id).first();
  if (previous) return { status: previous.status, notice: null };
  throw new RequestError(409, "Эта заявка больше недоступна.");
}

async function joinWaitlist(db, id, data, now) {
  const bookingId = requiredId(data.bookingId);
  const [, created] = await db.batch([
    statement(db, `DELETE FROM booking_waitlist WHERE booking_id = ? AND user_id = ? AND expires_at <= ?`, bookingId, id, now),
    statement(db, `INSERT INTO booking_waitlist (id, booking_id, user_id)
      SELECT ?, b.id, ? FROM bookings b JOIN booking_availability c ON c.booking_id = b.id
      WHERE b.id = ? AND b.visibility = 'open' AND b.host_id <> ? AND b.starts_at > ?
        AND c.max_participants >= 2 AND c.seats_left = 0
        AND NOT EXISTS (SELECT 1 FROM join_requests j WHERE j.booking_id = b.id AND j.user_id = ? AND j.status <> 'pending')
        AND NOT EXISTS (SELECT 1 FROM confirmed_participation p WHERE p.user_id = ? AND p.date = b.date
          AND p.start_minute < b.end_minute AND p.end_minute > b.start_minute)
      ON CONFLICT (booking_id, user_id) DO NOTHING RETURNING id`, crypto.randomUUID(), id, bookingId, id, now, id, id),
    statement(db, `DELETE FROM join_requests WHERE booking_id = ? AND user_id = ? AND status = 'pending'
      AND EXISTS (SELECT 1 FROM active_booking_waitlist w WHERE w.booking_id = join_requests.booking_id
        AND w.user_id = join_requests.user_id)`, bookingId, id),
  ]);
  if (created.results.length) return;
  const existing = await statement(db, `SELECT id FROM active_booking_waitlist WHERE booking_id = ? AND user_id = ?`, bookingId, id).first();
  if (!existing) throw new RequestError(409, "Лист ожидания недоступен. Проверь свободные места и свои игры на это время.");
}

async function leaveWaitlist(db, id, data) {
  const bookingId = requiredId(data.bookingId);
  await statement(db, `DELETE FROM booking_waitlist WHERE booking_id = ? AND user_id = ?`, bookingId, id).run();
}

async function confirmWaitlist(db, id, match, now) {
  const filter = match.offerId === undefined ? "booking_id" : "id";
  const target = requiredId(match.offerId ?? match.bookingId);
  const revision = match.offerId === undefined ? await requireBookingRevision(db, target, match.revision) : null;
  const created = await statement(db, `INSERT INTO join_requests (id, booking_id, user_id, status)
    SELECT w.id, w.booking_id, w.user_id, 'accepted' FROM active_booking_waitlist w JOIN bookings b ON b.id = w.booking_id
    WHERE w.${filter} = ? AND w.user_id = ? AND w.expires_at > ? AND w.starts_at > ?
      AND (? IS NULL OR b.revision = ?) RETURNING id`, target, id, now, now, revision, revision).first();
  if (created) return;
  const existing = await statement(db, `SELECT id FROM join_requests WHERE ${filter} = ? AND user_id = ? AND status = 'accepted'`,
    target, id).first();
  if (!existing) throw new RequestError(409, "Это место уже недоступно. Проверь расписание игры.");
}

async function leaveGame(db, id, data, now) {
  const bookingId = requiredId(data.bookingId);
  const removed = await statement(db, `DELETE FROM join_requests WHERE booking_id = ? AND user_id = ? AND status = 'accepted'
    AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = join_requests.booking_id AND b.starts_at > ?) RETURNING id`,
    bookingId, id, now).first();
  if (removed) return;
  const remaining = await statement(db, `SELECT id FROM join_requests WHERE booking_id = ? AND user_id = ? AND status = 'accepted'`,
    bookingId, id).first();
  if (remaining) throw new RequestError(409, "Эта игра уже началась.");
}

async function reconcileWaitlist(db, now) {
  await db.batch([
    statement(db, `DELETE FROM booking_waitlist
      WHERE NOT EXISTS (SELECT 1 FROM active_booking_waitlist w WHERE w.queue_order = booking_waitlist.queue_order
        AND w.starts_at > ? AND (w.expires_at IS NULL OR w.expires_at > ?))`, now, now),
    statement(db, `WITH waiting AS MATERIALIZED (
        SELECT w.queue_order, w.starts_at, row_number() OVER (PARTITION BY w.booking_id ORDER BY w.queue_order) position,
          c.max_participants - c.participant_count - (
            SELECT count(*) FROM active_booking_waitlist held WHERE held.booking_id = w.booking_id AND held.expires_at IS NOT NULL
          ) capacity
        FROM active_booking_waitlist w JOIN booking_capacity c ON c.booking_id = w.booking_id
        WHERE w.expires_at IS NULL AND w.starts_at > ?
      )
      UPDATE booking_waitlist SET expires_at = min(?, (SELECT starts_at FROM waiting WHERE waiting.queue_order = booking_waitlist.queue_order))
      WHERE queue_order IN (SELECT queue_order FROM waiting WHERE position <= capacity)`, now, now + waitlistOfferTime),
  ]);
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
    SELECT b.id, ? FROM bookings b WHERE b.id = ? AND b.ends_at <= ? AND (b.host_id = ? OR EXISTS (
      SELECT 1 FROM join_requests j WHERE j.booking_id = b.id AND j.user_id = ? AND j.status = 'accepted'))
    ON CONFLICT (booking_id, user_id) DO UPDATE SET user_id = excluded.user_id RETURNING booking_id`,
    id, bookingId, now, id, id).first();
  if (!played) throw new RequestError(409, "Можно отметить только своё закончившееся занятие.");
}

async function updateSettings(db, id, { team, reminders, showSportsProgress, notificationMode, sportsSkills: skills }) {
  if (skills !== undefined) {
    if (!skills || typeof skills !== "object" || Array.isArray(skills) || Object.keys(skills).length > 5
      || Object.entries(skills).some(([sport, level]) => !VENUES.some(v => v.sport === sport) || !["beginner", "intermediate", "advanced"].includes(level))) {
      throw new RequestError(400, "Выбери уровень навыка для каждого вида спорта или оставь его неуказанным.");
    }
  }
  if (team !== undefined && team !== "" && !teamIds.has(team)) throw new RequestError(400, "Такой команды нет.");
  if (reminders !== undefined && typeof reminders !== "boolean") throw new RequestError(400, "Неверная настройка напоминаний.");
  if (notificationMode !== undefined && !["all", "important", "none"].includes(notificationMode)) throw new RequestError(400, "Выбери режим рассылки.");
  if (showSportsProgress !== undefined && typeof showSportsProgress !== "boolean") throw new RequestError(400, "Проверь видимость спортивного прогресса.");
  const mode = notificationMode ?? (reminders === undefined ? undefined : reminders ? "all" : "none");
  await statement(db, `UPDATE users SET team = coalesce(?, team), reminders = coalesce(?, reminders),
    notification_mode = coalesce(?, notification_mode), show_sports_progress = coalesce(?, show_sports_progress), sports_skills = coalesce(?, sports_skills) WHERE id = ?`,
    team ?? null, mode === undefined ? null : Number(mode !== "none"), mode ?? null,
    showSportsProgress === undefined ? null : Number(showSportsProgress), skills === undefined ? null : JSON.stringify(skills), id).run();
}

function profileNamePart(value, label) {
  const normalized = typeof value === "string" ? value.normalize("NFC").replace(/\p{Zs}+/gu, " ").replace(/^ | $/g, "") : "";
  const valid = /^\p{L}[\p{L}\p{M}]*(?:[ '\u2010\u2011\u2019-]\p{L}[\p{L}\p{M}]*)*$/u;
  if ([...normalized].length > 64 || /[\p{C}\p{Zl}\p{Zp}]/u.test(normalized) || !valid.test(normalized)) {
    throw new RequestError(400, `Укажи ${label} до 64 символов. Можно использовать буквы, пробелы, дефисы и апострофы.`);
  }
  return normalized;
}

async function saveProfile(db, id, data) {
  const firstName = profileNamePart(data.firstName, "имя");
  const lastName = profileNamePart(data.lastName, "фамилию");
  await statement(db, `UPDATE users SET first_name = ?, last_name = ? WHERE id = ?`, firstName, lastName, id).run();
}

async function requireProfileComplete(db, id) {
  const row = await statement(db, `SELECT first_name, last_name FROM users WHERE id = ?`, id).first();
  if (!profileComplete(row)) throw new RequestError(409, "Сначала укажи имя и фамилию в приложении.");
}

async function performAction(db, id, date, action, data, now) {
  if (action === "saveProfile") return saveProfile(db, id, data);
  const isCleanup = ["cancel", "removeFriend", "leaveGame", "leaveWaitlist", "removeWatch"].includes(action)
    || (action === "confirmAttendance" && data.attending === false)
    || ((action === "reviewJoin" || action === "reviewFriend") && data.accept === false)
    || (action === "settings" && (data.notificationMode === "none" || (data.reminders === false && data.notificationMode === undefined)) && data.team === undefined && data.showSportsProgress === undefined && data.sportsSkills === undefined)
    || (action === "settings" && data.showSportsProgress === false && data.team === undefined && data.reminders === undefined && data.notificationMode === undefined && data.sportsSkills === undefined);
  if (!isCleanup) await requireProfileComplete(db, id);
  switch (action) {
    case "book": return createBooking(db, id, date, data, now);
    case "reschedule": return rescheduleBooking(db, id, data, now);
    case "watchVenue": return createVenueWatch(db, id, data, now);
    case "removeWatch": return statement(db, `DELETE FROM venue_watches WHERE id = ? AND user_id = ?`, requiredId(data.watchId), id).run().then(() => undefined);
    case "finish": return finishBooking(db, id, data, now);
    case "extend": return extendBooking(db, id, data, now);
    case "confirmAttendance": return confirmAttendance(db, id, data, now);
    case "cancel": await cancelBooking(db, id, data, now); return;
    case "join": return requestJoin(db, id, data, now);
    case "joinWaitlist": return joinWaitlist(db, id, data, now);
    case "leaveWaitlist": return leaveWaitlist(db, id, data);
    case "confirmWaitlist": return confirmWaitlist(db, id, { bookingId: data.bookingId, revision: data.revision }, now);
    case "leaveGame": return leaveGame(db, id, data, now);
    case "reviewJoin": {
      const { status, notice } = await reviewJoin(db, id, data, now);
      if ((status === "accepted") !== data.accept) throw new RequestError(409, "На эту заявку уже ответили.");
      return notice;
    }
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

function bookingConflictMessage(error) {
  const detail = `${error?.message ?? ""} ${error?.cause?.message ?? ""}`;
  return Object.entries(bookingConflicts).find(([code]) => detail.includes(code))?.[1];
}

export async function handleApi(request, env, ctx) {
  try {
    const path = new URL(request.url).pathname;
    if (!["/api/state", "/api/action", "/api/profile", "/api/booking", "/api/watch", "/api/usage"].includes(path)) throw new RequestError(404, "Такого адреса нет.");
    if (request.method !== "POST") throw new RequestError(405, "Этот запрос должен быть POST.");
    if (!env.DB || !(env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_ID)) {
      throw new RequestError(503, "Подключение к Telegram ещё не настроено.");
    }
    const body = await readBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError(400, "Неверный формат запроса.");
    const now = Date.now();
    const user = await authenticateTelegram(body.initData, env, now);
    if (!user) throw new RequestError(401, "Открой приложение заново через Telegram.");
    if (path === "/api/usage") {
      if (!canViewUsage(env, user.id)) throw new RequestError(403, "Статистика доступна команде Letovo.Fit.");
      const days = body.days ?? 7;
      if (![7, 14, 30].includes(days)) throw new RequestError(400, "Выбери период от 7 до 30 дней.");
      const report = await readUsageDashboard(env.DB, days, now);
      // Return only configuration categories, never the token, route, webhook or queue contents.
      const mode = !env.TELEGRAM_BOT_TOKEN ? 'off' : env.TELEGRAM_MODE === 'polling' ? 'polling'
        : telegramCanReceive(env) ? 'webhook' : 'send';
      return reply({ ...report, service: { mode, reminders: mode !== 'off' && env.REMINDERS_ENABLED === '1' } });
    }
    const current = today(now);
    const date = body.date ?? current;
    if (!isDateKey(date) || date > moveDate(current, 14)) throw new RequestError(400, "Выбери доступную дату.");
    await syncTelegramIdentity(env.DB, user);
    if (path === "/api/profile") return reply(await readPlayerProfile(env.DB, user.id, body.userId, now));
    if (path === "/api/watch") {
      const row = await statement(env.DB, `SELECT * FROM venue_watches WHERE id = ? AND user_id = ?`, requiredId(body.watchId), user.id).first();
      if (!row || timeAt(row.date, row.end_minute) <= now) throw new RequestError(404, "Подписка завершена или недоступна.");
      return reply({ watch: watchDto(row) });
    }
    if (path === "/api/booking") {
      const bookingId = requiredId(body.bookingId);
      const row = await statement(env.DB, `SELECT date, host_id, ends_at FROM bookings WHERE id = ?`, bookingId).first();
      if (!row || row.date < current || row.date > moveDate(current, 14) || (row.ends_at <= now && row.host_id !== user.id)) {
        throw new RequestError(404, "Игра недоступна. Возможно, она отменена или открыта только для друзей организатора.");
      }
      const snapshot = await state(env.DB, user.id, row.date, now);
      const booking = snapshot.bookings.find((item) => item.id === bookingId);
      if (!booking || (booking.visibility === "closed" && booking.relation !== "mine")) throw new RequestError(404, "Игра недоступна. Возможно, она отменена или открыта только для друзей организатора.");
      return reply({ booking });
    }
    if (path === "/api/action") {
      const data = body.data ?? {};
      if (typeof data !== "object" || Array.isArray(data)) throw new RequestError(400, "Неверный формат действия.");
      const notice = await performAction(env.DB, user.id, date, body.action, data, now);
      await dispatchJoinNotice(env, notice, ctx);
    }
    await reconcileWaitlist(env.DB, now);
    await dispatchWaitlistNotices(env, now, ctx);
    await dispatchGameNotices(env, now, ctx);
    if (path === "/api/action" && ["cancel", "finish", "reschedule", "watchVenue"].includes(body.action)) {
      await runVenueWatches(env, now, ctx);
    } else if (path === "/api/state" && (!env.TELEGRAM_BOT_TOKEN || env.REMINDERS_ENABLED !== "1")) {
      // Even without a running bot, an active player can see offers in the Mini App.
      await runVenueWatches(env, now, ctx, user.id);
    }
    await dispatchBookingEvents(env, now, ctx);
    if (path === "/api/action" && env.TELEGRAM_BOT_TOKEN) {
      // The committed booking is authoritative. An unavailable messenger must
      // not turn it into an apparent failure or delay the HTTP response.
      const delivery = updateCardsAfterAction(env, now, user.id, date, body)
        .catch(error => console.warn("Game card delivery failed", error?.name));
      if (typeof ctx?.waitUntil === "function") ctx.waitUntil(delivery);
      else await delivery;
    }
    const snapshot = await state(env.DB, user.id, date, now);
    if (path === "/api/state") {
      const usage = recordMiniAppUsage(env.DB, current, user.id).catch(error => console.warn('Mini App usage write failed', error?.name));
      if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(usage);
      else await usage;
    }
    return reply({
      ...snapshot,
      canViewUsage: canViewUsage(env, user.id),
      botAvailable: Boolean(env.TELEGRAM_BOT_TOKEN && telegramCanReceive(env)),
      remindersAvailable: Boolean(env.TELEGRAM_BOT_TOKEN && env.REMINDERS_ENABLED === "1"),
    });
  } catch (error) {
    if (error instanceof RequestError) return reply({ error: error.message }, error.status);
    const conflict = bookingConflictMessage(error);
    if (conflict) return reply({ error: conflict }, 409);
    // Avoid logging request data or credentials from upstream exceptions.
    console.error("Booking API failed", error?.name ?? "Error");
    return reply({ error: "Не удалось обработать запрос. Попробуй ещё раз." }, 500);
  }
}

function telegramCanReceive(env) {
  return env.TELEGRAM_MODE !== 'off' && (env.TELEGRAM_MODE === 'polling' || Boolean(env.TELEGRAM_WEBHOOK_SECRET));
}

async function updateCardsAfterAction(env, now, userId, date, { action, data }) {
  if (action === "book" && telegramCanReceive(env)) {
    const game = await statement(env.DB, `SELECT id FROM bookings
      WHERE host_id=? AND venue_id=? AND date=? AND start_minute=? AND end_minute=?`,
      userId, data.venueId, date, data.startMinute, data.endMinute).first();
    if (game) await sendGameCard(env, userId, userId, game.id, { proactive: true });
  }
  await refreshGameCards(env, now);
}

export async function callTelegramBotApi(env, method, input, { signal } = {}) {
  const token = String(env.TELEGRAM_BOT_TOKEN ?? "").trim();
  if (!/^\d+:[a-z0-9_-]+$/i.test(token)) throw new Error("Telegram bot token is missing or invalid");
  try {
  const response = await (env.TELEGRAM_FETCH ?? fetch)(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: signal ?? AbortSignal.timeout(10_000),
  });
  const payload = await response.json();
  const result={ ...payload, ok: response.ok && payload.ok === true, error_code: payload.error_code ?? response.status };
  await recordBotDelivery(env,method,input,result);
  return result;
  } catch(error) {
    await recordBotDelivery(env,method,input,null,error);
    throw error;
  }
}

export function sendBotMessage(env, chatId, message, options = {}) {
  return callTelegramBotApi(env, "sendMessage", { ...options, chat_id: chatId, text: message });
}

// Only proactive messages use this gate; direct replies to a command still work.
async function sendNotification(env, userId, text, options = {}, importance = "important") {
  const user = await statement(env.DB, 'SELECT notification_mode FROM users WHERE id = ?', String(userId)).first();
  if (!user || user.notification_mode === "none" || (importance === "optional" && user.notification_mode !== "all")) {
    return { ok: true, skipped: true };
  }
  return sendBotMessage(env, userId, text, options);
}

// Tracked Telegram messages are refreshed from authoritative data, including after
// changes made in the Mini App. A lease serializes edits to each individual card.
async function gameCardPayload(env, card, now) {
  const row = await statement(env.DB, `SELECT b.*, p.first_name, p.last_name, p.username,
    c.participant_count, c.seats_left FROM bookings b JOIN users p ON p.id=b.host_id
    JOIN booking_availability c ON c.booking_id=b.id WHERE b.id=?`, card.booking_id).first();
  const refresh = {text:'Обновить',callback_data:`gc:r:${card.id}`};
  if (!row) return {text:[card.summary,'Игра отменена. Площадка снова доступна для бронирования.'].filter(Boolean).join('\n'),summary:card.summary,reply_markup:{inline_keyboard:[]},next:0};
  const privateChat = card.chat_id === card.viewer_id;
  const isHost = row.host_id === card.viewer_id;
  const joined = privateChat && await statement(env.DB, "SELECT 1 FROM join_requests WHERE booking_id=? AND user_id=? AND status='accepted'", row.id, card.viewer_id).first();
  const friend = privateChat && row.audience === 'friends' && await statement(env.DB,
    "SELECT 1 FROM friendships WHERE user_a=min(?,?) AND user_b=max(?,?) AND status='accepted'", row.host_id,card.viewer_id,row.host_id,card.viewer_id).first();
  const publicGame = row.visibility === 'open' && row.audience === 'all';
  const visible = publicGame || (privateChat && (isHost || joined || (row.visibility === 'open' && friend)));
  if (!visible) return {text:'Данные игры доступны только её участникам и выбранной организатором аудитории. Открой приложение, чтобы проверить доступ.',reply_markup:{inline_keyboard:[[{text:'Открыть приложение',url:'https://t.me/LetovoFitBot?startapp'}], [refresh]]},next:0};
  const members = await statement(env.DB, `SELECT p.first_name,p.last_name,p.username FROM join_requests j JOIN users p ON p.id=j.user_id
    WHERE j.booking_id=? AND j.status='accepted' ORDER BY p.first_name,p.last_name,p.id LIMIT 12`,row.id).all();
  const name = (p) => {const full=displayName(p);return p.username && full!==`@${p.username}` ? `${full} (@${p.username})` : full;};
  const phase = row.ends_at <= now ? 'Игра завершена' : row.starts_at <= now ? 'Игра идёт' : 'Предстоящая игра';
  const format = GAME_FORMATS.find(item=>item.id===row.game_format)?.name ?? 'Спокойно поиграть';
  const skill = skillLevelName(row.skill_level,true,VENUES.find(venue=>venue.id===row.venue_id)?.sport);
  const roster = [name(row), ...members.results.map(name)];
  if (row.participant_count>roster.length) roster.push(`и ещё ${row.participant_count-roster.length}`);
  const lines = [venueNames.get(row.venue_id)??'Спортивная площадка',
    `${whenRussian.format(row.starts_at)}–${joinTimeRussian.format(row.ends_at)} · МСК`,
    phase, `${format} · ${skill}`, `Организатор: ${name(row)}`,
    `Состав: ${row.participant_count}/${row.max_participants} · свободно ${row.seats_left}`,
    roster.join(', ')];
  if(privateChat && (isHost || joined)) lines.splice(3,0,isHost?'Ты организатор':'Ты в составе');
  if(row.visibility==='closed') lines.push('Закрытая игра');
  else if(row.audience==='friends') lines.push('Только для друзей организатора');
  const buttons = [[{text:'Открыть игру',url:`https://t.me/LetovoFitBot?startapp=game_${row.id}`}, refresh]];
  if(privateChat && row.starts_at>now) {
    if(isHost) buttons.push([{text:'Отменить игру',callback_data:`gc:c:${card.id}:${row.revision}`}]);
    else if(joined) buttons.push([{text:'Выйти из состава',callback_data:`gc:l:${card.id}:${row.revision}`}]);
    else if(row.seats_left>0) buttons.push([{text:'Подать заявку',callback_data:`gc:j:${card.id}:${row.revision}`}]);
  }
  return {text:lines.join('\n').slice(0,4000),summary:lines.slice(0,2).join('\n'),reply_markup:{inline_keyboard:buttons},next:row.starts_at>now?row.starts_at:row.ends_at>now?row.ends_at:0};
}

export async function refreshGameCards(env, now = Date.now(), cardId = null) {
  if (!env.DB || !env.TELEGRAM_BOT_TOKEN) return;
  const candidates = await statement(env.DB, `SELECT id FROM telegram_game_cards WHERE disabled=0 AND retry_at<=? AND lease_until<=?
    AND (dirty_version>sent_version OR (next_refresh_at>0 AND next_refresh_at<=?))
    ${cardId?'AND id=?':''} ORDER BY retry_at,id LIMIT 24`,now,now,now,...(cardId?[cardId]:[])).all();
  for (const candidate of candidates.results) {
    const lease = now + 60_000;
    const card = await statement(env.DB, `UPDATE telegram_game_cards SET lease_until=? WHERE id=? AND disabled=0 AND lease_until<=?
      AND retry_at<=? RETURNING *`,lease,candidate.id,now,now).first();
    if(!card) continue;
    try {
      const content=await gameCardPayload(env,card,now);
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify({text:content.text,reply_markup:content.reply_markup})))),b=>b.toString(16).padStart(2,'0')).join('');
      let response={ok:true}, messageId=card.message_id;
      if(hash!==card.content_hash || !messageId) {
        const payload={chat_id:card.chat_id,text:content.text,reply_markup:content.reply_markup,link_preview_options:{is_disabled:true}};
        if(messageId) response=await callTelegramBotApi(env,'editMessageText',{...payload,message_id:messageId});
        else {
          response=await callTelegramBotApi(env,'sendMessage',{...payload,...(card.thread_id?{message_thread_id:card.thread_id}:{})});
          messageId=response.result?.message_id;
        }
      }
      const unchanged=response.error_code===400 && /message is not modified/i.test(response.description??'');
      if((response.ok||unchanged) && Number.isSafeInteger(messageId)) {
        await statement(env.DB, `UPDATE telegram_game_cards SET message_id=?,content_hash=?,summary=?,sent_version=?,next_refresh_at=?,retry_at=0,lease_until=0
          WHERE id=? AND lease_until=?`,messageId,hash,content.summary??'',card.dirty_version,content.next,card.id,lease).run();
      } else if(response.error_code===429 || (card.message_id && response.error_code>=500)) {
        const delay=Math.max(1,Number(response.parameters?.retry_after)||30)*1000;
        await statement(env.DB,'UPDATE telegram_game_cards SET retry_at=?,lease_until=0 WHERE id=? AND lease_until=?',now+delay,card.id,lease).run();
      } else {
        // A deleted/uneditable message is not replaced automatically: no duplicate cards.
        await statement(env.DB,'UPDATE telegram_game_cards SET disabled=1,lease_until=0 WHERE id=? AND lease_until=?',card.id,lease).run();
      }
    } catch {
      // Retrying an edit is safe. A timed-out first send may already have arrived.
      await statement(env.DB,'UPDATE telegram_game_cards SET retry_at=?,disabled=?,lease_until=0 WHERE id=? AND lease_until=?',now+30_000,card.message_id?0:1,card.id,lease).run();
    }
  }
}

export async function sendGameCard(env, userId, chatId, bookingId, extra = {}) {
  if (!env.TELEGRAM_BOT_TOKEN) return {ok:false};
  userId=String(userId); chatId=String(chatId); bookingId=requiredId(bookingId);
  if(chatId!==userId && !/^-\d+$/.test(chatId)) throw new RequestError(403,'Карточку можно открыть в своём диалоге или группе.');
  const viewer=await statement(env.DB,'SELECT notification_mode FROM users WHERE id=?',userId).first();
  if(!viewer) throw new RequestError(403,'Сначала открой приложение.');
  if(extra.proactive && viewer.notification_mode==='none') return {ok:true,skipped:true};
  const threadId=Number.isSafeInteger(extra.message_thread_id)&&extra.message_thread_id>0?extra.message_thread_id:0;
  await statement(env.DB, `INSERT INTO telegram_game_cards(id,booking_id,viewer_id,chat_id,thread_id) VALUES(?,?,?,?,?)
    ON CONFLICT(booking_id,chat_id,thread_id) DO UPDATE SET dirty_version=dirty_version+1,retry_at=0,
      message_id=CASE WHEN disabled=1 THEN NULL ELSE message_id END,disabled=0`,crypto.randomUUID(),bookingId,userId,chatId,threadId).run();
  const card=await statement(env.DB,'SELECT id FROM telegram_game_cards WHERE booking_id=? AND chat_id=? AND thread_id=?',bookingId,chatId,threadId).first();
  await refreshGameCards(env,Date.now(),card.id);
  const delivered=await statement(env.DB,'SELECT message_id,disabled FROM telegram_game_cards WHERE id=?',card.id).first();
  return {ok:Boolean(delivered?.message_id && !delivered.disabled),id:card.id};
}

export async function handleGameCardCallback(callback, env) {
  const match=/^gc:(r|j|c|l|xc|xl):([0-9a-f-]{36})(?::(\d{1,5}))?$/.exec(callback?.data??'');
  const actor=callback?.from?.id;
  if(!match || !Number.isSafeInteger(actor) || actor<=0 || !callback.message) return false;
  const [,action,id,revisionText]=match;
  const card=await statement(env.DB,'SELECT * FROM telegram_game_cards WHERE id=?',id).first();
  let text='Карточка недоступна. Запроси свои игры заново.',ok=false;
  try {
    if(!card || String(callback.message.chat?.id)!==card.chat_id) throw new RequestError(403,text);
    // Confirmation messages have their own id; all other actions belong to the tracked message.
    if(!['xc','xl'].includes(action) && callback.message.message_id!==card.message_id) throw new RequestError(403,text);
    if(action==='r') {
      if(card.chat_id===card.viewer_id && String(actor)!==card.viewer_id) throw new RequestError(403,text);
      await statement(env.DB,'UPDATE telegram_game_cards SET dirty_version=dirty_version+1,retry_at=0 WHERE id=?',id).run();
      await refreshGameCards(env,Date.now(),id); text='Карточка обновлена.';ok=true;
    } else {
      if(card.chat_id!==card.viewer_id || String(actor)!==card.viewer_id) throw new RequestError(403,'Управлять участием можно в своём диалоге с ботом.');
      const revision=Number(revisionText);
      const row=await statement(env.DB,'SELECT host_id,revision,starts_at FROM bookings WHERE id=?',card.booking_id).first();
      if(!row || revisionText===undefined || row.revision!==revision || row.starts_at<=Date.now()) throw new RequestError(409,'Игра изменилась или началась. Обнови карточку.');
      if(['c','xc'].includes(action) && row.host_id!==String(actor)) throw new RequestError(403,'Отменить игру может только организатор.');
      if(['l','xl'].includes(action) && row.host_id===String(actor)) throw new RequestError(403,'Организатор может отменить свою игру.');
      if(action==='c'||action==='l') {
        await sendBotMessage(env,actor,action==='c'?'Отменить эту игру? Участники получат уведомление.':'Выйти из состава этой игры? Твоё место освободится.',{reply_markup:{inline_keyboard:[[{text:action==='c'?'Да, отменить игру':'Да, выйти из состава',callback_data:`gc:x${action}:${card.id}:${revision}`}]]}});
        text='Подтверди действие под новым сообщением.';ok=true;
      } else if(action==='j') {
        await requireProfileComplete(env.DB,String(actor));
        const notice=await requestJoin(env.DB,String(actor),{bookingId:card.booking_id},Date.now());
        await dispatchJoinNotice(env,notice);
        await refreshGameCards(env);
        const participation=await statement(env.DB,'SELECT status FROM join_requests WHERE booking_id=? AND user_id=?',card.booking_id,String(actor)).first();
        text=participation?.status==='accepted'?'Ты уже в составе игры.':notice?'Заявка отправлена организатору.':'Твоя заявка уже ожидает ответа.';ok=true;
      } else {
        const services=assistantServices(env);
        const result=action==='xc'?await services.cancel(String(actor),{bookingId:card.booking_id,revision}):await services.leave(String(actor),{bookingId:card.booking_id,revision});
        text=result.message;ok=true;
        await callTelegramBotApi(env,'editMessageText',{chat_id:card.chat_id,message_id:callback.message.message_id,text,reply_markup:{inline_keyboard:[]}});
      }
    }
  } catch(error) {text=error?.status?error.message:bookingConflictMessage(error)??'Не удалось выполнить действие. Обнови игру и попробуй снова.';}
  await callTelegramBotApi(env,'answerCallbackQuery',{callback_query_id:callback.id,text:text.slice(0,190),show_alert:!ok});
  return true;
}

async function sendJoinNotice(env, { id, status }) {
  const row = await statement(env.DB, `SELECT j.user_id, j.booking_id, p.first_name, p.last_name, p.username, b.host_id, b.venue_id, b.starts_at, b.ends_at
    FROM join_requests j JOIN bookings b ON b.id = j.booking_id JOIN users p ON p.id = j.user_id
    WHERE j.id = ? AND j.status = ? AND b.visibility = 'open'`, id, status).first();
  if (!row) return;
  const venue = venueNames.get(row.venue_id) ?? "Спортивная площадка";
  const where = `${venue} · ${whenRussian.format(row.starts_at)}–${joinTimeRussian.format(row.ends_at)} (МСК).`;
  let result;
  if (status === "pending") {
    const canReviewHere = telegramCanReceive(env);
    const buttons = [[
      { text: "Принять", callback_data: `join:a:${id}` },
      { text: "Отклонить", callback_data: `join:d:${id}` },
    ]];
    result = await sendNotification(env, row.host_id,
      `${displayName(row)} хочет присоединиться к твоей игре.\n${where}${canReviewHere ? "" : "\nОтветь на заявку в приложении."}`,
      canReviewHere ? { reply_markup: { inline_keyboard: buttons } } : {});
  } else if (status === "accepted" && telegramCanReceive(env)) {
    result = await sendGameCard(env,row.user_id,row.user_id,row.booking_id,{proactive:true});
  } else {
    const decision = status === "accepted" ? "приняли" : "отклонили";
    result = await sendNotification(env, row.user_id, `Твою заявку на игру ${decision}.\n${where}`);
  }
  // Telegram rejects delivery when the user has not started or has blocked the bot.
  if (!result.ok && result.error_code !== 403) console.warn("Telegram join notice rejected", result.error_code);
}

async function dispatchJoinNotice(env, notice, ctx) {
  if (!notice || !env.TELEGRAM_BOT_TOKEN) return;
  const delivery = sendJoinNotice(env, notice).catch((error) => console.warn("Telegram join notice failed", error?.name));
  if (typeof ctx?.waitUntil === "function") ctx.waitUntil(delivery);
  else await delivery;
}

export async function reviewJoinFromBot(env, userId, requestId, accept, ctx) {
  try {
    if (accept) await requireProfileComplete(env.DB, userId);
    const now = Date.now();
    const { status, notice } = await reviewJoin(env.DB, userId, { requestId, accept }, now);
    await reconcileWaitlist(env.DB, now);
    await dispatchWaitlistNotices(env, now, ctx);
    await dispatchJoinNotice(env, notice, ctx);
    await refreshGameCards(env,now);
    const decision = status === "accepted" ? "принята" : "отклонена";
    return { ok: true, text: `Заявка ${notice ? "" : "уже "}${decision}.` };
  } catch (error) {
    if (error instanceof RequestError) return { ok: false, text: error.message };
    const conflict = bookingConflictMessage(error);
    if (conflict) return { ok: false, text: conflict };
    console.error("Telegram join review failed", error?.name);
    return { ok: false, text: "Не удалось ответить на заявку. Попробуй ещё раз." };
  }
}

export async function reviewWaitlistFromBot(env, userId, offerId, accept, ctx) {
  try {
    const now = Date.now();
    if (accept) {
      await requireProfileComplete(env.DB, userId);
      await confirmWaitlist(env.DB, userId, { offerId }, now);
    } else {
      const declined = await statement(env.DB, `DELETE FROM booking_waitlist
        WHERE id = ? AND user_id = ? AND expires_at IS NOT NULL RETURNING id`, offerId, userId).first();
      if (!declined) throw new RequestError(409, "Это место уже недоступно. Проверь расписание игры.");
    }
    await reconcileWaitlist(env.DB, now);
    await dispatchWaitlistNotices(env, now, ctx);
    await refreshGameCards(env,now);
    return { ok: true, text: accept ? "Ты в игре!" : "Место передано дальше." };
  } catch (error) {
    if (error instanceof RequestError) return { ok: false, text: error.message };
    const conflict = bookingConflictMessage(error);
    if (conflict) return { ok: false, text: conflict };
    console.error("Telegram waitlist review failed", error?.name);
    return { ok: false, text: "Не удалось ответить. Попробуй ещё раз." };
  }
}

export async function respondAttendanceFromBot(env, userId, bookingId, attending, ctx, revision) {
  try {
    const now = Date.now();
    if (attending) await requireProfileComplete(env.DB, userId);
    await confirmAttendance(env.DB, userId, { bookingId, attending, revision }, now);
    await reconcileWaitlist(env.DB, now);
    await dispatchWaitlistNotices(env, now, ctx);
    await dispatchGameNotices(env, now, ctx);
    await refreshGameCards(env,now);
    return { ok: true, text: attending ? "Участие подтверждено. До встречи на игре!" : "Организатор получил ответ. Твоё место свободно." };
  } catch (error) {
    if (error instanceof RequestError) return { ok: false, text: error.message };
    const conflict = bookingConflictMessage(error);
    if (conflict) return { ok: false, text: conflict };
    console.error("Attendance response failed", error?.name);
    return { ok: false, text: "Не удалось сохранить ответ. Открой игру и попробуй ещё раз." };
  }
}

async function sendGameNotices(env, now) {
  const { results: claims } = await statement(env.DB, `UPDATE game_notices SET status = 'claimed'
    WHERE rowid IN (SELECT rowid FROM game_notices WHERE status = 'pending' OR (status = 'retry' AND retry_at <= ?) LIMIT 24)
    RETURNING booking_id, user_id, actor_id, kind, revision`, now).all();
  for (const claim of claims) {
    const row = await statement(env.DB, `SELECT b.*, p.first_name, p.last_name, p.username,
      (SELECT count(*) FROM game_confirmations gc WHERE gc.booking_id = b.id AND (gc.user_id = b.host_id OR EXISTS (
        SELECT 1 FROM join_requests j WHERE j.booking_id = b.id AND j.user_id = gc.user_id AND j.status = 'accepted'))) confirmed_count
      FROM bookings b JOIN users p ON p.id = ? JOIN game_notices n ON n.booking_id = b.id
        AND n.user_id = ? AND n.actor_id = ? AND n.kind = ? AND n.status = 'claimed' AND n.revision = ?
      WHERE b.id = ? AND b.revision = ?`, claim.actor_id, claim.user_id, claim.actor_id, claim.kind, claim.revision, claim.booking_id, claim.revision).first();
    if (!row) continue;
    const venue = venueNames.get(row.venue_id) ?? "Площадка";
    const where = `${venue} · ${whenRussian.format(row.starts_at)}–${joinTimeRussian.format(row.ends_at)} (МСК).`;
    let text;
    if (claim.kind === "finish") text = `Игра завершилась раньше.\n${where}\nОставшееся время площадки свободно.`;
    else if (claim.kind === "extend") text = `Игра продлена на ${BOOKING_EXTENSION_MINUTES} минут.\n${where}`;
    else if (claim.kind === "decline") text = `${displayName(row)} не сможет прийти. Место освободилось.\n${where}`;
    else if (row.starts_at > now && row.confirmed_count < row.min_participants) {
      text = `До игры осталось меньше 15 минут. Участие подтвердили ${row.confirmed_count}, нужно минимум ${row.min_participants}.\n${where}\nМожно добрать участников, перенести или отменить игру в приложении. Без твоего решения она не отменится.`;
    }
    let status = "sent";
    let retryAt = 0;
    if (text) {
      status = "failed";
      try {
        const result = await sendNotification(env, claim.user_id, text);
        if (result.ok) status = "sent";
        else if (result.error_code === 429) {
          const delay = Math.max(1, Number(result.parameters?.retry_after) || 60);
          retryAt = now + delay * 1000;
          if (claim.kind !== "roster" || retryAt < row.starts_at) status = "retry";
        }
      } catch { /* The delivery may have succeeded. Avoid sending a duplicate after a timeout. */ }
    }
    await statement(env.DB, `UPDATE game_notices SET status = ?, retry_at = ?
      WHERE booking_id = ? AND user_id = ? AND actor_id = ? AND kind = ? AND status = 'claimed' AND revision = ?`,
      status, retryAt, claim.booking_id, claim.user_id, claim.actor_id, claim.kind, claim.revision).run();
  }
}

async function dispatchGameNotices(env, now, ctx) {
  if (!env.TELEGRAM_BOT_TOKEN) return;
  const delivery = sendGameNotices(env, now).catch((error) => console.warn("Game notification failed", error?.name));
  if (typeof ctx?.waitUntil === "function") ctx.waitUntil(delivery);
  else await delivery;
}

async function sendBookingEvents(env, now) {
  const { results: events } = await statement(env.DB, `UPDATE booking_events SET status = 'claimed'
    WHERE id IN (SELECT id FROM booking_events WHERE status = 'pending' OR (status = 'retry' AND retry_at <= ?)
      ORDER BY created_at, id LIMIT 24) RETURNING *`, now).all();
  for (const event of events) {
    let text;
    let buttons = [];
    const venue = venueNames.get(event.venue_id) ?? "Площадка";
    const where = `${venue} · ${whenRussian.format(timeAt(event.date, event.start_minute))}–${joinTimeRussian.format(timeAt(event.date, event.end_minute))} (МСК).`;
    if (event.kind === "cancel") {
      text = `Организатор отменил игру.\n${where}\nПриходить на эту игру не нужно. Другие варианты можно посмотреть в приложении.`;
    } else if (event.kind === "reschedule") {
      const current = await statement(env.DB, `SELECT b.*, j.status member_status FROM bookings b
        LEFT JOIN join_requests j ON j.booking_id = b.id AND j.user_id = ?
        WHERE b.id = ? AND b.revision = ? AND b.starts_at > ?
          AND (j.status IN ('pending', 'accepted') OR EXISTS (SELECT 1 FROM booking_waitlist w WHERE w.booking_id = b.id AND w.user_id = ?))
          AND (b.audience = 'all' OR j.status = 'accepted' OR EXISTS (SELECT 1 FROM friendships f WHERE f.status = 'accepted'
            AND f.user_a = min(b.host_id, ?) AND f.user_b = max(b.host_id, ?)))`,
        event.user_id, event.booking_id, event.revision, now, event.user_id, event.user_id, event.user_id).first();
      if (current) {
        const oldTime = `${whenRussian.format(timeAt(event.previous_date, event.previous_start_minute))}–${joinTimeRussian.format(timeAt(event.previous_date, event.previous_end_minute))}`;
        text = `Организатор перенёс игру.\nБыло: ${oldTime} (МСК).\nНовое время: ${where}\n${current.member_status === 'accepted' ? 'Твоё место сохранено. Подтверди, сможешь ли прийти в новое время.' : 'Проверь новое время в приложении.'}`;
        if (current.member_status === "accepted" && telegramCanReceive(env)) buttons = [{ text: "Буду", callback_data: `rsvp:y:${event.booking_id}:${event.revision}` }, { text: "Не смогу", callback_data: `rsvp:n:${event.booking_id}:${event.revision}` }];
        else buttons = [{ text: "Открыть игру", url: `https://t.me/LetovoFitBot?startapp=game_${event.booking_id}` }];
      }
    } else {
      const watch = await statement(env.DB, `SELECT id FROM venue_watches WHERE id = ? AND user_id = ? AND status = 'notified'`, event.watch_id, event.user_id).first();
      if (watch && timeAt(event.date, event.start_minute) > now) {
        text = `Нашлось подходящее свободное время.\n${where}\nМесто не занято за тобой: открой приложение и подтверди бронь. Перед записью проверим доступность ещё раз.`;
        buttons = [{ text: "Посмотреть и забронировать", url: `https://t.me/LetovoFitBot?startapp=free_${event.watch_id}` }];
      }
    }
    let status = "sent";
    let retryAt = 0;
    if (text) {
      status = "failed";
      try {
        const response = await sendNotification(env, event.user_id, text, buttons.length ? { reply_markup: { inline_keyboard: [buttons] } } : {});
        if (response.ok) status = "sent";
        else if (response.error_code === 429) {
          retryAt = now + Math.max(1, Number(response.parameters?.retry_after) || 60) * 1000;
          if (event.kind === "cancel" || retryAt < timeAt(event.date, event.start_minute)) status = "retry";
        }
      } catch { /* A timeout may follow a successful send. Do not duplicate an uncertain delivery. */ }
    }
    await statement(env.DB, `UPDATE booking_events SET status = ?, retry_at = ? WHERE id = ? AND status = 'claimed'`, status, retryAt, event.id).run();
  }
}

async function sendRepeatNotices(env, now) {
  const { results } = await statement(env.DB, `UPDATE repeat_notices SET status = 'claimed'
    WHERE rowid IN (SELECT rowid FROM repeat_notices WHERE status = 'pending' OR (status = 'retry' AND retry_at <= ?)
      ORDER BY created_at LIMIT 24) RETURNING booking_id, user_id`, now).all();
  for (const notice of results) {
    const booking = await statement(env.DB, `SELECT b.* FROM bookings b WHERE b.id = ? AND b.starts_at > ?
      AND (b.audience = 'all' OR EXISTS (SELECT 1 FROM friendships f WHERE f.status = 'accepted'
        AND f.user_a = min(b.host_id, ?) AND f.user_b = max(b.host_id, ?)))`, notice.booking_id, now, notice.user_id, notice.user_id).first();
    let status = "sent", retryAt = 0;
    if (booking) {
      const text = `Организатор повторил игру.\n${venueNames.get(booking.venue_id)} · ${whenRussian.format(booking.starts_at)}–${joinTimeRussian.format(booking.ends_at)} (МСК).\n${booking.visibility === 'open' ? 'Если хочешь сыграть снова, подай заявку. Место автоматически не занято.' : 'Новая игра закрытая. Свяжись с организатором, если хочешь сыграть.'}`;
      try {
        const result = await sendNotification(env, notice.user_id, text, booking.visibility === 'open' ? {
          reply_markup: { inline_keyboard: [[{ text: 'Присоединиться к игре', url: `https://t.me/LetovoFitBot?startapp=game_${booking.id}` }]] },
        } : {}, "optional");
        if (!result.ok) {
          status = "failed";
          if (result.error_code === 429) {
            retryAt = now + Math.max(1, Number(result.parameters?.retry_after) || 60) * 1000;
            if (retryAt < booking.starts_at) status = "retry";
          }
        }
      } catch { status = "failed"; }
    }
    await statement(env.DB, `UPDATE repeat_notices SET status = ?, retry_at = ? WHERE booking_id = ? AND user_id = ? AND status = 'claimed'`,
      status, retryAt, notice.booking_id, notice.user_id).run();
  }
}

async function dispatchBookingEvents(env, now, ctx) {
  if (!env.TELEGRAM_BOT_TOKEN) return;
  const delivery = Promise.all([sendBookingEvents(env, now), sendRepeatNotices(env, now)]).catch((error) => console.warn("Booking event failed", error?.name));
  if (typeof ctx?.waitUntil === "function") ctx.waitUntil(delivery);
  else await delivery;
}

export async function runVenueWatches(env, now = Date.now(), ctx, forUser = null) {
  if (!env.DB) return;
  const lease = now + MINUTE_MS;
  const { results: watches } = await statement(env.DB, `UPDATE venue_watches SET next_check_at = ? WHERE id IN (
    SELECT id FROM venue_watches WHERE status = 'active' AND next_check_at <= ? AND (? IS NULL OR user_id = ?)
      AND unixepoch(date || 'T00:00:00+03:00') * 1000 + end_minute * 60000 > ?
    ORDER BY next_check_at, date, id LIMIT 32) RETURNING *`, lease, now, forUser, forUser, now).all();
  for (const watch of watches) {
    const [places, personal, quota] = await env.DB.batch([
      statement(env.DB, `SELECT venue_id venueId, date, start_minute startMinute, end_minute endMinute FROM bookings WHERE venue_id = ? AND date = ?`, watch.venue_id, watch.date),
      statement(env.DB, `SELECT b.venue_id venueId, b.date, b.start_minute startMinute, b.end_minute endMinute, b.host_id = ? isHost
        FROM bookings b WHERE b.date = ? AND (b.host_id = ? OR EXISTS (SELECT 1 FROM join_requests j
          WHERE j.booking_id = b.id AND j.user_id = ? AND j.status = 'accepted'))`, watch.user_id, watch.date, watch.user_id, watch.user_id),
      statement(env.DB, `SELECT count(*) n FROM bookings WHERE host_id = ? AND ends_at > ?`, watch.user_id, now),
    ]);
    if (quota.results[0].n >= 3) continue;
    const offer = findWatchWindow(watchDto(watch), places.results, personal.results, now);
    if (!offer) continue;
    await env.DB.batch([
      statement(env.DB, `UPDATE venue_watches SET status = 'notified', notified_at = ?, offer_start_minute = ?, offer_end_minute = ?
        WHERE id = ? AND status = 'active' AND next_check_at = ?`, now, offer.startMinute, offer.endMinute, watch.id, lease),
      statement(env.DB, `INSERT INTO booking_events (id, user_id, kind, venue_id, date, start_minute, end_minute, watch_id, created_at)
        SELECT 'watch:' || id, user_id, 'available', venue_id, date, offer_start_minute, offer_end_minute, id, notified_at
        FROM venue_watches WHERE id = ? AND status = 'notified' AND notified_at = ? AND ? = 1
        ON CONFLICT DO NOTHING`, watch.id, now, env.TELEGRAM_BOT_TOKEN ? 1 : 0),
    ]);
  }
  await dispatchBookingEvents(env, now, ctx);
}

async function sendWaitlistNotices(env, now) {
  const { DB: db } = env;
  const lease = now + 60_000;
  const { results: claims } = await statement(db, `WITH ready AS MATERIALIZED (
      SELECT queue_order FROM active_booking_waitlist
      WHERE expires_at > ? AND notice_after <= ? ORDER BY starts_at, queue_order LIMIT 12
    )
    UPDATE booking_waitlist SET notice_after = ?
    WHERE queue_order IN (SELECT queue_order FROM ready)
    RETURNING id, booking_id, user_id, expires_at`, now, now, lease).all();
  if (!claims.length) return;

  const ids = [...new Set(claims.map((claim) => claim.booking_id))];
  const { results: bookings } = await statement(db, `SELECT id, venue_id, starts_at, ends_at FROM bookings
    WHERE id IN (${ids.map(() => "?").join(", ")})`, ...ids).all();
  const byId = new Map(bookings.map((booking) => [booking.id, booking]));
  const updates = await Promise.all(claims.map(async (claim) => {
    const booking = byId.get(claim.booking_id);
    if (!booking) return null;
    const stillValid = await statement(db, `SELECT 1 FROM active_booking_waitlist WHERE id = ? AND user_id = ? AND expires_at = ?`,
      claim.id, claim.user_id, claim.expires_at).first();
    if (!stillValid) return null;
    const venue = venueNames.get(booking.venue_id) ?? "Спортивная площадка";
    const place = `${venue} · ${whenRussian.format(booking.starts_at)}–${joinTimeRussian.format(booking.ends_at)} (МСК).`;
    const deadline = joinTimeRussian.format(claim.expires_at);
    const buttons = [[
      { text: "Подтвердить", callback_data: `wait:a:${claim.id}` },
      { text: "Отказаться", callback_data: `wait:d:${claim.id}` },
    ]];
    const canAnswerHere = telegramCanReceive(env);
    let retryAt = null;
    try {
      const result = await sendNotification(env, claim.user_id,
        `Освободилось место на игру.\n${place}\nПодтверди участие до ${deadline} МСК${canAnswerHere ? "." : " в приложении."}`,
        canAnswerHere ? { reply_markup: { inline_keyboard: buttons } } : {});
      if (result.error_code === 429) {
        const delay = Number(result.parameters?.retry_after);
        const next = Date.now() + (Number.isFinite(delay) && delay > 0 ? delay : 60) * 1000;
        if (next < claim.expires_at) retryAt = next;
      } else if (!result.ok && result.error_code !== 403) {
        console.warn("Telegram waitlist notice rejected", result.error_code);
      }
    } catch (error) {
      // A timeout can follow successful delivery. Telegram does not expose a delivery idempotency key.
      console.warn("Telegram waitlist notice failed", error?.name);
    }
    return statement(db, `UPDATE booking_waitlist SET notice_after = ? WHERE id = ? AND notice_after = ?`, retryAt, claim.id, lease);
  }));
  const deliveries = updates.filter(Boolean);
  if (deliveries.length) await db.batch(deliveries);
}

async function dispatchWaitlistNotices(env, now, ctx) {
  if (!env.TELEGRAM_BOT_TOKEN) return;
  const delivery = sendWaitlistNotices(env, now).catch((error) => console.warn("Waitlist notification failed", error?.name));
  if (typeof ctx?.waitUntil === "function") ctx.waitUntil(delivery);
  else await delivery;
}

export async function runWaitlist(env, now = Date.now()) {
  if (!env.DB) return;
  await reconcileWaitlist(env.DB, now);
  await dispatchWaitlistNotices(env, now);
  await dispatchGameNotices(env, now);
  await runVenueWatches(env, now);
  await refreshGameCards(env, now);
}

export async function sendReminders(env, now = Date.now()) {
  const counts = { sent: 0, retried: 0, failed: 0 };
  const db = env.DB;
  if (!db || !env.TELEGRAM_BOT_TOKEN) return counts;
  await sendAiInvitations(env,now).catch(error=>console.warn('Invitation queue failed',error?.name));
  await refreshGameCards(env,now);
  await statement(db, `INSERT INTO game_notices (booking_id, user_id, actor_id, kind, revision)
    SELECT b.id, b.host_id, b.host_id, 'roster', b.revision FROM bookings b JOIN users u ON u.id = b.host_id
    WHERE b.visibility = 'open' AND b.starts_at > ? AND b.starts_at <= ? AND u.reminders = 1
      AND (SELECT count(*) FROM game_confirmations gc WHERE gc.booking_id = b.id
        AND (gc.user_id = b.host_id OR EXISTS (SELECT 1 FROM join_requests j
          WHERE j.booking_id = b.id AND j.user_id = gc.user_id AND j.status = 'accepted'))) < b.min_participants
    ON CONFLICT DO NOTHING`, now, now + 15 * MINUTE_MS).run();
  await dispatchGameNotices(env, now);
  const windowEnd = now + 30 * 60 * 1000;
  const claims = await statement(db, `WITH candidates AS (
      SELECT id booking_id, host_id user_id, starts_at, revision FROM bookings WHERE starts_at > ? AND starts_at <= ?
      UNION ALL
      SELECT b.id booking_id, j.user_id, b.starts_at, b.revision FROM bookings b JOIN join_requests j ON j.booking_id = b.id
      WHERE b.starts_at > ? AND b.starts_at <= ? AND j.status = 'accepted' AND b.visibility = 'open'
    )
    INSERT INTO reminder_deliveries (booking_id, user_id, status, booking_revision)
    SELECT c.booking_id, c.user_id, 'claimed', c.revision FROM candidates c JOIN users u ON u.id = c.user_id
    LEFT JOIN reminder_deliveries d ON d.booking_id = c.booking_id AND d.user_id = c.user_id
    WHERE u.reminders = 1 AND (d.status IS NULL OR (d.status = 'retry' AND d.retry_at <= ?))
    ORDER BY c.starts_at, c.booking_id, c.user_id LIMIT 24
    ON CONFLICT (booking_id, user_id) DO UPDATE SET status = 'claimed', retry_at = 0, booking_revision = excluded.booking_revision
    WHERE reminder_deliveries.status = 'retry' AND reminder_deliveries.retry_at <= ?
    RETURNING booking_id, user_id, booking_revision`, now, windowEnd, now, windowEnd, now, now).all();
  if (!claims.results.length) return counts;

  const bookings = [...new Set(claims.results.map((claim) => claim.booking_id))];
  const claimedBookings = await statement(db, `SELECT id, venue_id, starts_at, host_id, revision FROM bookings
    WHERE id IN (${bookings.map(() => "?").join(", ")})`, ...bookings).all();
  const byId = new Map(claimedBookings.results.map((booking) => [booking.id, booking]));
  const deliveries = await Promise.all(claims.results.map(async (claim) => {
    const booking = byId.get(claim.booking_id);
    if (!booking || booking.revision !== claim.booking_revision || booking.starts_at <= now || booking.starts_at > windowEnd) return null;
    const stillJoined = await statement(db, `SELECT 1 FROM reminder_deliveries r JOIN bookings b ON b.id = r.booking_id
      WHERE r.booking_id = ? AND r.user_id = ? AND r.status = 'claimed' AND r.booking_revision = ?
        AND (b.host_id = ? OR EXISTS (SELECT 1 FROM join_requests j WHERE j.booking_id = b.id AND j.user_id = ? AND j.status = 'accepted'))`,
      claim.booking_id, claim.user_id, claim.booking_revision, claim.user_id, claim.user_id).first();
    if (!stillJoined) return null;
    const venue = venueNames.get(booking.venue_id) ?? "Спортивная площадка";
    const time = whenRussian.format(booking.starts_at);
    let status = "failed";
    let retryAt = 0;
    try {
      const buttons = [{ text: "Буду", callback_data: `rsvp:y:${booking.id}:${booking.revision}` }];
      if (claim.user_id !== booking.host_id) buttons.push({ text: "Не смогу", callback_data: `rsvp:n:${booking.id}:${booking.revision}` });
      else buttons.push({ text: "Открыть игру", url: `https://t.me/LetovoFitBot?startapp=game_${booking.id}` });
      const canAnswer = telegramCanReceive(env) && buttons.every((button) => !button.callback_data || button.callback_data.length <= 64);
      const response = await sendNotification(env, claim.user_id,
        `Скоро твоя игра в Летово.\n${venue} · ${time} (МСК).\n${canAnswer ? "Подтверди участие кнопкой «Буду»." : "Подтверди участие в приложении."}`,
        canAnswer ? { reply_markup: { inline_keyboard: [buttons] } } : {});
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
    return statement(db, `UPDATE reminder_deliveries SET status = ?, retry_at = ? WHERE booking_id = ? AND user_id = ? AND booking_revision = ?`,
      status, retryAt, claim.booking_id, claim.user_id, claim.booking_revision);
  }));
  const updates = deliveries.filter(Boolean);
  if (updates.length) await db.batch(updates);
  return counts;
}

async function aiInvitationFriends(env,userId) {
  const {results}=await statement(env.DB,`SELECT p.id FROM friendships f JOIN users p
    ON p.id=CASE WHEN f.user_a=? THEN f.user_b ELSE f.user_a END
    WHERE f.status='accepted' AND (f.user_a=? OR f.user_b=?) ORDER BY p.id`,userId,userId,userId).all();
  return results;
}
async function aiInvitationHash(targets) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify(targets.map(row=>row.id))))),byte=>byte.toString(16).padStart(2,'0')).join('');
}
export async function sendAiInvitations(env,now=Date.now(),bookingId=null,limit=6) {
  if(!env.DB||!env.TELEGRAM_BOT_TOKEN)return;
  await statement(env.DB,"UPDATE bot_game_invitations SET status='uncertain',updated_at=? WHERE status='claimed' AND updated_at<?",now,now-5*60_000).run();
  const {results}=await statement(env.DB,`UPDATE bot_game_invitations SET status='claimed',updated_at=?
    WHERE (booking_id,revision,user_id) IN (SELECT booking_id,revision,user_id FROM bot_game_invitations
      WHERE (status='pending' OR (status='retry' AND retry_at<=?)) AND (? IS NULL OR booking_id=?)
      ORDER BY created_at,booking_id,user_id LIMIT ?) RETURNING *`,now,now,bookingId,bookingId,limit).all();
  for(const row of results) {
    let status='skipped',retryAt=0;
    const booking=await statement(env.DB,`SELECT * FROM bookings WHERE id=? AND host_id=? AND revision=? AND visibility='open' AND starts_at>?`,row.booking_id,row.host_id,row.revision,now).first();
    const member=await statement(env.DB,"SELECT 1 FROM join_requests WHERE booking_id=? AND user_id=? AND status='accepted'",row.booking_id,row.user_id).first();
    const friend=booking&&(row.friends_only||booking.audience==='friends')?await statement(env.DB,
      "SELECT 1 FROM friendships WHERE user_a=min(?,?) AND user_b=max(?,?) AND status='accepted'",row.host_id,row.user_id,row.host_id,row.user_id).first():true;
    if(booking&&friend&&!member) {
      try {
        const response=await sendNotification(env,row.user_id,`Тебя приглашают на игру.\n${venueNames.get(booking.venue_id)} · ${whenRussian.format(booking.starts_at)}–${joinTimeRussian.format(booking.ends_at)} (МСК).\nУчастие подтвердит организатор.`,{reply_markup:{inline_keyboard:[[{text:'Открыть приглашение',url:`https://t.me/LetovoFitBot?startapp=game_${booking.id}`}]]}},'optional');
        status=response.skipped?'skipped':response.ok?'sent':response.error_code===429?'retry':'failed';
        if(status==='retry')retryAt=now+Math.max(60,Number(response.parameters?.retry_after??60))*1000;
      } catch {status='uncertain';}
    }
    await statement(env.DB,`UPDATE bot_game_invitations SET status=?,retry_at=?,updated_at=?
      WHERE booking_id=? AND revision=? AND user_id=? AND status='claimed'`,status,retryAt,now,row.booking_id,row.revision,row.user_id).run();
  }
}

export function assistantServices(env) {
  async function snapshot(userId, date = today()) {
    const user = await statement(env.DB, 'SELECT first_name,last_name,booking_preferences FROM users WHERE id = ?', userId).first();
    if (!user) return {profile:{profileComplete:false},mine:[],venues:VENUES.map(({id,name,sport})=>({id,name,sport})),currentDate:today()};
    const data = await state(env.DB,userId,date,Date.now());
    return {profile:{profileComplete:profileComplete(user),bookingPreferences:bookingPreferences(user.booking_preferences)},
      mine:data.mine.filter(game=>timeAt(game.date,game.endMinute)>Date.now()).sort((a,b)=>timeAt(a.date,a.startMinute)-timeAt(b.date,b.startMinute)).slice(0,30).map(({id,venueId,date,startMinute,endMinute,visibility,relation,revision,originalEndMinute})=>({id,venueId,date,startMinute,endMinute,visibility,relation,revision,originalEndMinute})),
      recent:data.mine.filter(game=>game.relation==='mine'&&timeAt(game.date,game.endMinute)<=Date.now()).sort((a,b)=>timeAt(b.date,b.endMinute)-timeAt(a.date,a.endMinute)).slice(0,10).map(({id,venueId,date,startMinute,endMinute,visibility,relation,revision,originalEndMinute})=>({id,venueId,date,startMinute,endMinute,visibility,relation,revision,originalEndMinute})),
      venues:VENUES.map(({id,name,sport})=>({id,name,sport})),
      friends:data.friends.filter(friend=>friend.status==='accepted').map(({name,username})=>({name,username})),currentDate:today()};
  }
  async function availability(userId, criteria = {}) {
    const day=criteria.date??today(), now=Date.now();
    if (!isDateKey(day)||day<today(now)||day>moveDate(today(now),14)) throw new RequestError(400,'Выбери день в ближайшие две недели.');
    const user=await statement(env.DB,'SELECT booking_preferences FROM users WHERE id = ?',userId).first();
    if(!user) return {options:[],reason:'profile_missing'};
    const preferences=bookingPreferences(user.booking_preferences);
    const data=await state(env.DB,userId,day,now);
    const requestedSport=String(criteria.sport??'').toLocaleLowerCase('ru');
    const places=VENUES.filter(place=>(!criteria.venueId||criteria.venueId===place.id)
      &&(!requestedSport||[place.sport.toLocaleLowerCase('ru'),place.id,place.name.toLocaleLowerCase('ru')].includes(requestedSport)));
    if(!places.length) throw new RequestError(400,'Не удалось сопоставить вид спорта и площадку. Уточни площадку — это не означает, что она занята.');
    const maxParticipants=criteria.maxParticipants??preferences.maxParticipants;
    const minParticipants=criteria.minParticipants??Math.min(preferences.minParticipants,maxParticipants);
    const visibility=criteria.visibility??preferences.visibility, audience=criteria.audience??preferences.audience;
    const gameFormat=criteria.gameFormat??preferences.gameFormat, skillLevel=criteria.skillLevel??preferences.skillLevel;
    if(!GAME_FORMATS.some(item=>item.id===gameFormat)||!SKILL_LEVELS.some(item=>item.id===skillLevel))throw new RequestError(400,'Выбери формат и уровень игры.');
    if(!Number.isInteger(maxParticipants)||maxParticipants<1||maxParticipants>100||!Number.isInteger(minParticipants)||minParticipants<1||minParticipants>maxParticipants
      ||!['all','friends'].includes(audience)||!['open','closed'].includes(visibility))throw new RequestError(400,'Уточни число участников и доступ к игре.');
    const duration=criteria.duration??(Number.isInteger(criteria.endMinute)&&Number.isInteger(criteria.startMinute)?criteria.endMinute-criteria.startMinute:preferences.duration);
    if(!Number.isInteger(duration)||duration<1||duration>180)throw new RequestError(400,'Уточни длительность игры.');
    const earliest=Math.max(OPEN_MINUTE,criteria.startMinute??OPEN_MINUTE,Math.floor((now-timeAt(day,0))/MINUTE_MS)+1);
    const latest=Math.min(CLOSE_MINUTE,criteria.endMinute??CLOSE_MINUTE);
    if(!Number.isInteger(earliest)||!Number.isInteger(latest))throw new RequestError(400,'Уточни время игры.');
    const lists=places.map(place=>{
      if(duration>bookingDurationLimit(place.id))return [];
      const options=[];
      let cursor=earliest;
      while(cursor+duration<=latest&&options.length<2){
        const found=findWatchWindow({venueId:place.id,date:day,startMinute:cursor,endMinute:latest,minDuration:duration},data.bookings,data.mine,now);
        if(!found)break;
        options.push({venueId:place.id,venueName:place.name,date:day,...found,maxParticipants,minParticipants,visibility,audience,gameFormat,skillLevel});
        cursor=found.startMinute+15;
      }
      return options;
    });
    const options=[0,1].flatMap(index=>lists.map(list=>list[index]).filter(Boolean)).slice(0,6);
    const personalConflicts=data.mine.filter(game=>game.date===day&&game.startMinute<latest&&game.endMinute>earliest)
      .map(game=>({venueName:venueNames.get(game.venueId),startMinute:game.startMinute,endMinute:game.endMinute}));
    const venueHasSpace=places.some(place=>findWatchWindow({venueId:place.id,date:day,startMinute:earliest,endMinute:latest,minDuration:duration},data.bookings,[],now));
    return {options,date:day,duration,startMinute:earliest,endMinute:latest,venues:places.map(place=>place.name),personalConflicts,
      reason:options.length?'available':latest-earliest<duration?'window_too_short':venueHasSpace?'personal_conflict':'venue_busy'};
  }
  async function search(userId, criteria = {}) {return (await availability(userId,criteria)).options;}
  async function book(userId, option) {
    await requireProfileComplete(env.DB,userId);
    const {venueId,date,startMinute,endMinute,maxParticipants,minParticipants,visibility,audience,gameFormat,skillLevel}=option;
    const now=Date.now();
    if(!isDateKey(date)||date<today(now)||date>moveDate(today(now),14))throw new RequestError(400,'Выбери день в ближайшие две недели.');
    await createBooking(env.DB,userId,date,{venueId,startMinute,endMinute,maxParticipants,minParticipants,visibility,audience,gameFormat,skillLevel},now);
    const row=await statement(env.DB,`SELECT id FROM bookings WHERE host_id=? AND venue_id=? AND date=? AND start_minute=? AND end_minute=?
      AND max_participants=? AND visibility=? AND source_booking_id IS NULL`,userId,venueId,date,startMinute,endMinute,maxParticipants,visibility).first();
    if(!row)throw new RequestError(409,'Обнови свободное время перед записью.');
    return {id:row.id,venueId,date,startMinute,endMinute,maxParticipants,minParticipants,visibility,audience,gameFormat,skillLevel};
  }
  async function invitationAudience(userId) {
    const targets=await aiInvitationFriends(env,userId);
    return {count:targets.length,friendSetHash:await aiInvitationHash(targets)};
  }
  async function invitationStatus(userId,{bookingId,username}) {
    const booking=await statement(env.DB,'SELECT id,revision FROM bookings WHERE id=? AND host_id=?',requiredId(bookingId),userId).first();
    if(!booking)return {exists:false};
    const {results}=await statement(env.DB,`SELECT i.status,count(*) count FROM bot_game_invitations i JOIN users u ON u.id=i.user_id
      WHERE i.booking_id=? AND i.revision=? AND i.host_id=? AND (? IS NULL OR lower(u.username)=lower(?)) GROUP BY i.status`,
      booking.id,booking.revision,userId,username??null,String(username??'').replace(/^@/,'')).all();
    return {exists:true,counts:Object.fromEntries(results.map(row=>[row.status,row.count]))};
  }
  async function invite(userId,{bookingId,username,allFriends=false,friendSetHash}) {
    await requireProfileComplete(env.DB,userId);
    const booking=await statement(env.DB,`SELECT * FROM bookings WHERE id=? AND host_id=? AND visibility='open' AND starts_at>?`,requiredId(bookingId),userId,Date.now()).first();
    if(!booking)throw new RequestError(403,'Приглашать можно только в свою предстоящую открытую игру.');
    let targets;
    if(allFriends) {
      targets=await aiInvitationFriends(env,userId);
      if(!friendSetHash||friendSetHash!==await aiInvitationHash(targets))throw new RequestError(409,'Список друзей изменился. Запроси приглашение ещё раз, чтобы подтвердить новый список.');
    } else {
      if(typeof username!=='string'||!/^@?[a-z0-9_]{5,32}$/i.test(username))throw new RequestError(400,'Укажи @username получателя.');
      const target=await statement(env.DB,'SELECT id FROM users WHERE lower(username)=lower(?)',username.replace(/^@/,'')).first();
      if(!target||target.id===userId)throw new RequestError(404,'Получатель должен хотя бы раз открыть приложение.');
      if(booking.audience==='friends'&&!await statement(env.DB,`SELECT 1 FROM friendships WHERE user_a=min(?,?) AND user_b=max(?,?) AND status='accepted'`,userId,target.id,userId,target.id).first())throw new RequestError(403,'Эта игра доступна только друзьям организатора.');
      targets=[target];
    }
    const now=Date.now();
    if(targets.length)await env.DB.batch(targets.map(target=>statement(env.DB,`INSERT INTO bot_game_invitations(booking_id,revision,user_id,host_id,friends_only,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(booking_id,revision,user_id) DO UPDATE SET status='pending',retry_at=0,
        friends_only=max(bot_game_invitations.friends_only,excluded.friends_only),updated_at=excluded.updated_at
      WHERE bot_game_invitations.status='failed' OR (bot_game_invitations.status='skipped'
        AND (SELECT notification_mode FROM users WHERE id=excluded.user_id)='all'
        AND NOT EXISTS (SELECT 1 FROM join_requests WHERE booking_id=excluded.booking_id AND user_id=excluded.user_id AND status='accepted'))`,booking.id,booking.revision,target.id,userId,allFriends?1:0,now,now)));
    await sendAiInvitations(env,now,booking.id,allFriends?3:1);
    const {results:allRecords}=await statement(env.DB,'SELECT user_id,status FROM bot_game_invitations WHERE booking_id=? AND revision=?',booking.id,booking.revision).all();
    const targetIds=new Set(targets.map(target=>target.id)),records=allRecords.filter(row=>targetIds.has(row.user_id));
    const count=status=>records.filter(row=>row?.status===status).length;
    const sent=count('sent'),queued=count('pending')+count('retry')+count('claimed'),skipped=count('skipped'),failed=count('failed')+count('uncertain');
    const message=allFriends?`Приглашения друзьям: отправлено ${sent}${queued?`, в очереди ${queued}`:''}${skipped?`, пропущено ${skipped} (настройки рассылки или участие)`:''}${failed?`, не удалось подтвердить доставку ${failed}`:''}.`
      :sent?'Приглашение отправлено.':queued?'Приглашение поставлено в очередь.':skipped?'Получатель отключил приглашения или уже участвует в игре.':'Не удалось подтвердить доставку приглашения. Получателю может потребоваться запустить бота.';
    return {sent:allFriends?sent:sent>0,queued,skipped,failed,message};
  }
  async function cancel(userId, { bookingId, revision }) {
    const row = await statement(env.DB, 'SELECT host_id, revision FROM bookings WHERE id = ?', requiredId(bookingId)).first();
    if (!row) return { canceled: false, message: 'Бронь уже отменена или недоступна.' };
    if (row.host_id !== userId) throw new RequestError(403, 'Отменить можно только свою бронь.');
    if (!Number.isInteger(revision) || revision !== row.revision) throw new RequestError(409, 'Игра изменилась. Уточни бронь перед отменой.');
    const now = Date.now();
    const canceled = await cancelBooking(env.DB, userId, { bookingId, revision }, now);
    await reconcileWaitlist(env.DB, now);
    await dispatchWaitlistNotices(env, now);
    await dispatchBookingEvents(env, now);
    await runVenueWatches(env, now);
    await refreshGameCards(env, now);
    return { canceled, message: canceled ? 'Бронь отменена. Площадка снова свободна.' : 'Бронь уже отменена.' };
  }
  async function owned(userId, bookingId, revision, futureOnly = false) {
    const row = await statement(env.DB, 'SELECT * FROM bookings WHERE id = ?', requiredId(bookingId)).first();
    if (!row || row.host_id !== userId) throw new RequestError(403, 'Изменить или повторить можно только свою игру.');
    if (!Number.isInteger(revision) || row.revision !== revision) throw new RequestError(409, 'Игра изменилась. Запроси действие заново.');
    if (futureOnly && row.starts_at <= Date.now()) throw new RequestError(409, 'Эта игра уже началась.');
    return row;
  }
  async function afterChange(now) {
    await reconcileWaitlist(env.DB, now);
    await dispatchWaitlistNotices(env, now);
    await dispatchGameNotices(env, now);
    await dispatchBookingEvents(env, now);
    await runVenueWatches(env, now);
    await refreshGameCards(env, now);
  }
  async function reschedule(userId, option) {
    await requireProfileComplete(env.DB, userId);
    const source = await owned(userId, option.bookingId, option.revision, true);
    const now = Date.now();
    await rescheduleBooking(env.DB, userId, option, now);
    await afterChange(now);
    return {id:source.id, venueId:source.venue_id, date:option.date, startMinute:option.startMinute, endMinute:option.endMinute, message:'Игра перенесена. Участники получат новое время.'};
  }
  async function repeat(userId, option) {
    await requireProfileComplete(env.DB, userId);
    const source = await owned(userId, option.bookingId, option.revision);
    const now = Date.now(), date = option.date;
    if (!isDateKey(date) || date < today(now) || date > moveDate(today(now), 14)) throw new RequestError(400, 'Выбери день в ближайшие две недели.');
    const data = {venueId:source.venue_id, startMinute:option.startMinute, endMinute:option.endMinute,
      maxParticipants:source.max_participants, minParticipants:source.min_participants, visibility:source.visibility,
      audience:source.audience, gameFormat:source.game_format, skillLevel:source.skill_level, sourceBookingId:source.id};
    await createBooking(env.DB, userId, date, data, now);
    const row = await statement(env.DB, 'SELECT id FROM bookings WHERE source_booking_id=? AND host_id=? AND date=? AND start_minute=? AND end_minute=?', source.id, userId, date, data.startMinute, data.endMinute).first();
    if (!row) throw new RequestError(409, 'Не удалось повторить игру. Проверь свободное время.');
    await afterChange(now);
    return {id:row.id, venueId:source.venue_id, date, startMinute:data.startMinute, endMinute:data.endMinute, message:'Новая игра создана. Приглашения прошлому составу отправляются с учётом настроек рассылки.'};
  }
  async function leave(userId, {bookingId, revision}) {
    const row = await statement(env.DB, 'SELECT host_id, revision, starts_at FROM bookings WHERE id=?', requiredId(bookingId)).first();
    if (!row || row.host_id === userId) throw new RequestError(403, 'Из своей игры нельзя выйти. Её можно отменить.');
    if (!Number.isInteger(revision) || row.revision !== revision) throw new RequestError(409, 'Игра изменилась. Запроси выход заново.');
    const joined = await statement(env.DB, "SELECT id FROM join_requests WHERE booking_id=? AND user_id=? AND status='accepted'", bookingId, userId).first();
    if (!joined) throw new RequestError(409, 'Ты уже не в составе этой игры.');
    const now = Date.now();
    await leaveGame(env.DB, userId, {bookingId}, now);
    await afterChange(now);
    return {id:bookingId, message:'Ты вышел из состава. Место освободилось.'};
  }
  const guard = (fn) => async (...args) => { try { return await fn(...args); } catch (error) {
    const conflict = bookingConflictMessage(error);
    if (conflict) throw new RequestError(409, conflict);
    throw error;
  }};
  return auditBotServices(env,{snapshot,search,availability,invitationAudience,invitationStatus,book:guard(book),cancel:guard(cancel),invite,reschedule:guard(reschedule),repeat:guard(repeat),leave:guard(leave),
    card:(userId,chatId,bookingId,extra)=>sendGameCard(env,userId,chatId,bookingId,extra),
    preview:(method,payload)=>callTelegramBotApi({...env,BOT_AUDIT_PREVIEW:true},method,payload),
    send:(chatId,text,options)=>sendBotMessage(env,chatId,text,options),telegram:(method,payload)=>callTelegramBotApi(env,method,payload)});
}
