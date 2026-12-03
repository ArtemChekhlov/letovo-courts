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
  const [summary, app, bookings, bot, venues, outcomes] = await db.batch([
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
    db.prepare('SELECT date AS day, count(*) AS total FROM bookings WHERE date BETWEEN ? AND ? GROUP BY date')
      .bind(from, through),
    db.prepare(`SELECT date(started_at / 1000, 'unixepoch', '+3 hours') AS day, count(*) AS total
      FROM bot_interactions WHERE started_at >= ? AND started_at < ? AND ${usageBotFilter} GROUP BY day`)
      .bind(start, end),
    db.prepare(`SELECT b.venue_id, count(*) AS total, sum(b.end_minute - b.start_minute) AS minutes,
      sum(EXISTS (SELECT 1 FROM attendance a WHERE a.booking_id = b.id)) AS played
      FROM bookings b WHERE b.date BETWEEN ? AND ? GROUP BY b.venue_id ORDER BY total DESC, minutes DESC, b.venue_id`)
      .bind(from, through),
    db.prepare(`SELECT count(*) AS total, count(CASE WHEN outcome = 'completed' THEN 1 END) AS completed,
      count(CASE WHEN ${usageBotErrors} THEN 1 END) AS errors,
      round(avg(CASE WHEN outcome = 'completed' THEN elapsed_ms END)) AS averageMs
      FROM bot_interactions WHERE started_at >= ? AND started_at < ? AND ${usageBotFilter}`).bind(start, end),
  ]);

  const [appByDay, bookingsByDay, botByDay] = [app, bookings, bot]
    .map(query => new Map(query.results.map(row => [row.day, row.total])));
  const series = Array.from({ length: days }, (_, index) => {
    const date = moveDate(from, index);
    return { date, miniapp: appByDay.get(date) ?? 0, bookings: bookingsByDay.get(date) ?? 0, bot: botByDay.get(date) ?? 0 };
  });
  const places = venues.results.map(row => ({
    name: VENUES.find(venue => venue.id === row.venue_id)?.name ?? 'Архивная площадка',
    total: row.total,
    minutes: row.minutes,
    played: row.played,
  }));

  return {
    from, through, updatedAt: now, series, places,
    totals: { ...summary.results[0], bookings: places.reduce((sum, place) => sum + place.total, 0) },
    bot: outcomes.results[0],
  };
}
