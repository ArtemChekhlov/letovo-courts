import { VENUES, moveDate, timeAt, today } from '../public/domain.mjs';

const usageBotFilter = `kind IN ('message','guest') AND outcome <> 'duplicate'`;
const usageBotErrors = `outcome IN ('failed','delivery_error','interrupted')`;

export function canViewUsage(env, userId) {
  return String(env.USAGE_ADMIN_IDS ?? '').split(/[,\s]+/).filter(Boolean).includes(userId);
}

export function recordMiniAppUsage(db, date, userId) {
  return db.prepare('INSERT INTO miniapp_daily_usage(day,user_id) VALUES(?,?) ON CONFLICT DO NOTHING')
    .bind(date, userId).run();
}

export async function readUsageDashboard(db, days, now) {
  const through = today(now);
  const from = moveDate(through, 1 - days);
  const start = timeAt(from, 0);
  const end = timeAt(moveDate(through, 1), 0);
  const [summary, app, bookings, bot] = await db.batch([
    db.prepare(`SELECT
      (SELECT count(*) FROM users WHERE first_name <> '' AND last_name <> '') AS profiles,
      (SELECT count(DISTINCT user_id) FROM miniapp_daily_usage WHERE day BETWEEN ? AND ?) AS miniapp,
      (SELECT count(*) FROM (
        SELECT user_id FROM miniapp_daily_usage WHERE day BETWEEN ? AND ?
        UNION SELECT actor_id FROM bot_interactions WHERE started_at >= ? AND started_at < ?
          AND actor_id IS NOT NULL AND ${usageBotFilter}
      )) AS active`).bind(from, through, from, through, start, end),
    db.prepare('SELECT day, count(*) AS total FROM miniapp_daily_usage WHERE day BETWEEN ? AND ? GROUP BY day')
      .bind(from, through),
    db.prepare(`SELECT b.date AS day, b.venue_id, count(*) AS total, sum(b.end_minute - b.start_minute) AS minutes,
      sum(EXISTS (SELECT 1 FROM attendance a WHERE a.booking_id = b.id)) AS played
      FROM bookings b WHERE b.date BETWEEN ? AND ? GROUP BY b.date, b.venue_id`)
      .bind(from, through),
    db.prepare(`SELECT date(started_at / 1000, 'unixepoch', '+3 hours') AS day, count(*) AS total,
      count(CASE WHEN outcome = 'completed' THEN 1 END) AS completed,
      count(CASE WHEN ${usageBotErrors} THEN 1 END) AS errors,
      count(CASE WHEN outcome = 'delivery_error' THEN 1 END) AS delivery,
      count(CASE WHEN outcome = 'interrupted' THEN 1 END) AS interrupted,
      count(CASE WHEN outcome = 'completed' AND elapsed_ms > 30000 THEN 1 END) AS slow,
      count(CASE WHEN outcome = 'processing' THEN 1 END) AS processing,
      count(CASE WHEN outcome = 'no_reply' THEN 1 END) AS unanswered,
      max(started_at) AS latest,
      count(CASE WHEN outcome = 'completed' THEN elapsed_ms END) AS timed,
      sum(CASE WHEN outcome = 'completed' THEN elapsed_ms END) AS elapsed
      FROM bot_interactions WHERE started_at >= ? AND started_at < ? AND ${usageBotFilter} GROUP BY day`)
      .bind(start, end),
  ]);

  const [appByDay, botByDay] = [app, bot]
    .map(query => new Map(query.results.map(row => [row.day, row.total])));
  const bookingsByDay = new Map();
  const bookingsByVenue = new Map();
  for (const row of bookings.results) {
    bookingsByDay.set(row.day, (bookingsByDay.get(row.day) ?? 0) + row.total);
    const venue = bookingsByVenue.get(row.venue_id) ?? { total: 0, minutes: 0, played: 0 };
    venue.total += row.total;
    venue.minutes += row.minutes;
    venue.played += row.played;
    bookingsByVenue.set(row.venue_id, venue);
  }
  const series = Array.from({ length: days }, (_, index) => {
    const date = moveDate(from, index);
    return { date, miniapp: appByDay.get(date) ?? 0, bookings: bookingsByDay.get(date) ?? 0, bot: botByDay.get(date) ?? 0 };
  });
  const places = [...bookingsByVenue]
    .sort(([idA, a], [idB, b]) => b.total - a.total || b.minutes - a.minutes || idA.localeCompare(idB))
    .map(([id, venue]) => ({ ...venue, name: VENUES.find(place => place.id === id)?.name ?? 'Архивная площадка' }));

  let total = 0, completed = 0, errors = 0, elapsed = 0, timed = 0;
  const diagnostics = { delivery: 0, interrupted: 0, slow: 0, processing: 0, unanswered: 0, latest: null };
  for (const day of bot.results) {
    total += day.total;
    completed += day.completed;
    errors += day.errors;
    elapsed += day.elapsed ?? 0;
    timed += day.timed;
    for (const key of ['delivery', 'interrupted', 'slow', 'processing', 'unanswered']) diagnostics[key] += day[key];
    diagnostics.latest = Math.max(diagnostics.latest ?? 0, day.latest);
  }

  return {
    from, through, updatedAt: now, series, places,
    totals: { ...summary.results[0], bookings: places.reduce((sum, place) => sum + place.total, 0) },
    bot: { total, completed, errors, averageMs: timed ? Math.round(elapsed / timed) : null },
    diagnostics: { ...diagnostics, timed },
  };
}
