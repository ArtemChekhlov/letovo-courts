export const TIME_ZONE = 'Europe/Moscow';

export const VENUES = [
  { id: 'stadium', name: 'Стадион', sport: 'Футбол', detail: 'Футбольное поле и беговые дорожки' },
  { id: 'tennis-1', name: 'Теннисный корт 1', sport: 'Теннис', detail: 'Открытый теннисный корт' },
  { id: 'tennis-2', name: 'Теннисный корт 2', sport: 'Теннис', detail: 'Открытый теннисный корт' },
  { id: 'multi', name: 'Универсальная площадка', sport: 'Баскетбол · Волейбол', detail: 'Открытая площадка для баскетбола и волейбола' },
];

export const HOURS = Array.from({ length: 12 }, (_, index) => index + 9);

export const TEAMS = [
  { id: 'lime', name: 'Лайм', color: '#bbdd59' },
  { id: 'sky', name: 'Голубой', color: '#7cbbd8' },
  { id: 'amber', name: 'Янтарный', color: '#e9a94d' },
  { id: 'lilac', name: 'Сиреневый', color: '#b49bdf' },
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

export function slotStartsAt(date, hour) {
  return Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00+03:00`);
}

export function slotEndsAt(date, hour) {
  return slotStartsAt(date, hour) + 60 * 60 * 1000;
}
