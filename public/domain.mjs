export const TIME_ZONE = 'Europe/Moscow';

export const VENUES = [
  { id: 'stadium', name: 'Стадион', shortName: 'Стадион', sport: 'Футбол', detail: 'Футбольное поле и беговые дорожки', icon: 'sports_soccer', color: '#acd84b' },
  { id: 'tennis-1', name: 'Теннисный корт 1', shortName: 'Корт 1', sport: 'Теннис', detail: 'Первый корт над трибунами стадиона', icon: 'sports_tennis', color: '#f7d750' },
  { id: 'tennis-2', name: 'Теннисный корт 2', shortName: 'Корт 2', sport: 'Теннис', detail: 'Второй корт над трибунами стадиона', icon: 'sports_tennis', color: '#f7d750' },
  { id: 'multi', name: 'Баскетбольная площадка 1', shortName: 'Баскетбол 1', sport: 'Баскетбол', detail: 'У верхнего корпуса, рядом с парковкой', icon: 'sports_basketball', color: '#f5a15c' },
  { id: 'basketball-2', name: 'Баскетбольная площадка 2', shortName: 'Баскетбол 2', sport: 'Баскетбол', detail: 'У нижнего корпуса, ближе к стадиону', icon: 'sports_basketball', color: '#f5a15c' },
  { id: 'basketball-3', name: 'Баскетбольная площадка 3', shortName: 'Баскетбол 3', sport: 'Баскетбол', detail: 'У нижних корпусов, справа', icon: 'sports_basketball', color: '#f5a15c' },
  { id: 'volleyball', name: 'Волейбольная площадка', shortName: 'Волейбол', sport: 'Волейбол', detail: 'Слева от футбольного поля, внутри бегового кольца', icon: 'sports_volleyball', color: '#6fd7ef' },
  { id: 'workout-1', name: 'Турники 1', shortName: 'Турники 1', sport: 'Турники', detail: 'Рядом с теннисными кортами', icon: 'fitness_center', color: '#eb78b2' },
  { id: 'workout-2', name: 'Турники 2', shortName: 'Турники 2', sport: 'Турники', detail: 'У крайнего правого корпуса', icon: 'fitness_center', color: '#eb78b2' },
];

export const OPEN_MINUTE = 9 * 60;
export const CLOSE_MINUTE = 21 * 60;
export const MINUTE_MS = 60_000;

export const TEAMS = [
  { id: 'bears', name: 'Медведи', color: '#84cba4' },
  { id: 'wolves', name: 'Волки', color: '#80b8f1' },
  { id: 'eagles', name: 'Орлы', color: '#b99ce8' },
  { id: 'tigers', name: 'Тигры', color: '#f1a071' },
  { id: 'leopards', name: 'Леопарды', color: '#d4d77a' },
];

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function today(value = new Date()) {
  const parts = Object.fromEntries(dateFormatter.formatToParts(value).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function moveDate(date, days) {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

export function isDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(`${value}T`);
}

export function weekStart(date) {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return moveDate(date, -((weekday + 6) % 7));
}

export function weeklyStreak(playedDates, currentDate = today()) {
  const playedWeeks = new Set(playedDates.filter((date) => date <= currentDate).map(weekStart));
  let week = weekStart(currentDate);
  if (!playedWeeks.has(week)) week = moveDate(week, -7);
  let streak = 0;
  while (playedWeeks.has(week)) {
    streak += 1;
    week = moveDate(week, -7);
  }
  return streak;
}

export function timeAt(date, minute) {
  return Date.parse(`${date}T00:00:00+03:00`) + minute * MINUTE_MS;
}
