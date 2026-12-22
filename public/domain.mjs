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
export const MAX_ACTIVE_BOOKINGS = 3;
export const BOOKING_EXTENSION_MINUTES = 30;
export function bookingDurationLimit(venueId) {
  return 180;
}
export const MAX_VENUE_WATCHES = 5;

export const GAME_FORMATS = [
  { id: 'casual', name: 'Спокойно поиграть' },
  { id: 'competitive', name: 'Соревновательная игра' },
];

export const SKILL_LEVELS = [
  { id: 'any', name: 'Любой уровень' },
  { id: 'beginner', name: 'Новичок' },
  { id: 'intermediate', name: 'Уверенно играю' },
  { id: 'advanced', name: 'Опытный' },
];

const gameFormatIds = new Set(GAME_FORMATS.map(({ id }) => id));
const skillLevelIds = new Set(SKILL_LEVELS.map(({ id }) => id));
const sportNames = new Set(VENUES.map(({ sport }) => sport));

export function sportsSkills(value) {
  let source = value;
  try { if (typeof value === 'string') source = JSON.parse(value); } catch { source = null; }
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  return Object.fromEntries(Object.entries(source)
    .filter(([sport, skill]) => sportNames.has(sport) && skillLevelIds.has(skill) && skill !== 'any'));
}

export function skillLevelName(id, gameContext = false, sport = '') {
  if (sport === 'Турники') return (gameContext
    ? {any:'Любой уровень',beginner:'Начинающие',intermediate:'Средний уровень',advanced:'Продвинутые'}
    : {any:'Любой уровень',beginner:'Начинаю тренироваться',intermediate:'Регулярно тренируюсь',advanced:'Продвинутый уровень'})[id] ?? 'Любой уровень';
  if (gameContext) return ({ any: 'Любой уровень', beginner: 'Новичкам можно', intermediate: 'Уверенный уровень', advanced: 'Опытные игроки' })[id] ?? 'Любой уровень';
  return SKILL_LEVELS.find((level) => level.id === id)?.name ?? SKILL_LEVELS[0].name;
}

export function gameFormatName(id) {
  return GAME_FORMATS.find((format) => format.id === id)?.name ?? GAME_FORMATS[0].name;
}

export function bookingPreferences(value) {
  let preferences = value;
  try { if (typeof value === 'string') preferences = JSON.parse(value); } catch { preferences = null; }
  const valid = (number, min, max) => Number.isInteger(number) && number >= min && number <= max;
  const maxParticipants = valid(preferences?.maxParticipants, 1, 100) ? preferences.maxParticipants : 4;
  return {
    duration: valid(preferences?.duration, 1, 180) ? preferences.duration : 60,
    maxParticipants,
    minParticipants: valid(preferences?.minParticipants, 1, maxParticipants) ? preferences.minParticipants : Math.min(2, maxParticipants),
    audience: preferences?.audience === 'friends' ? 'friends' : 'all',
    visibility: preferences?.visibility === 'closed' ? 'closed' : 'open',
    gameFormat: gameFormatIds.has(preferences?.gameFormat) ? preferences.gameFormat : 'casual',
    skillLevel: skillLevelIds.has(preferences?.skillLevel) ? preferences.skillLevel : 'any',
  };
}

export function findWatchWindow(watch, bookings, commitments = [], now = Date.now()) {
  const option = freePeriods(watch, bookings, commitments, now).next().value;
  return option ? { startMinute: option.startMinute, endMinute: option.endMinute } : null;
}

// Search, booking suggestions and alerts share personal conflicts, opening
// hours and adjacent-booking rules. Yield one usable start per gap.
export function* freePeriods(watch, bookings, commitments = [], now = Date.now()) {
  const { venueId, date, startMinute, endMinute, minDuration } = watch;
  if (!VENUES.some((venue) => venue.id === venueId) || !isDateKey(date)
    || !Number.isInteger(minDuration) || minDuration < 1 || minDuration > bookingDurationLimit(venueId)) return null;
  const earliest = Math.max(OPEN_MINUTE, startMinute, Math.floor((now - timeAt(date, 0)) / MINUTE_MS) + 1);
  const latest = Math.min(CLOSE_MINUTE, endMinute);
  const personal = commitments.filter((booking) => booking.date === date);
  const blocks = [...bookings.filter((booking) => booking.venueId === venueId && booking.date === date), ...personal]
    .sort((a, b) => a.startMinute - b.startMinute);
  const neighbors = personal.filter((booking) => booking.venueId === venueId && (booking.isHost || booking.relation === 'mine'));
  function fit(from, until) {
    for (let candidate = from; candidate + minDuration <= until; candidate += 1) {
      let left = candidate;
      let right = candidate + minDuration;
      for (let pass = 0; pass < neighbors.length; pass += 1) for (const neighbor of neighbors) {
        if (neighbor.startMinute <= right + 15 && neighbor.endMinute >= left - 15) {
          left = Math.min(left, neighbor.startMinute); right = Math.max(right, neighbor.endMinute);
        }
      }
      if (right - left <= bookingDurationLimit(venueId)) return { startMinute: candidate, endMinute: candidate + minDuration, freeEnd: until };
    }
    return null;
  }
  let cursor = earliest;
  for (const block of blocks) {
    const found = fit(cursor, Math.min(block.startMinute, latest));
    if (found) yield found;
    cursor = Math.max(cursor, block.endMinute);
    if (cursor >= latest) return null;
  }
  const final = fit(cursor, latest);
  if (final) yield final;
}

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

const venueById = new Map(VENUES.map((venue) => [venue.id, venue]));

function isPlayedGame(game, now) {
  if (!game || typeof game !== 'object' || !isDateKey(game.date)) return false;
  if (typeof game.id !== 'string' || !game.id) return false;
  if (!venueById.has(game.venueId)) return false;

  const { startMinute, endMinute } = game;
  const hasValidMinutes =
    Number.isInteger(startMinute) &&
    Number.isInteger(endMinute) &&
    startMinute >= OPEN_MINUTE &&
    endMinute <= CLOSE_MINUTE &&
    endMinute > startMinute;

  return hasValidMinutes && timeAt(game.date, endMinute) <= now;
}

function isFlagged(value) {
  return value === true || value === 1;
}

export function achievementStats(games, now = Date.now()) {
  const playedGames = new Map();

  if (Array.isArray(games)) {
    for (const game of games) {
      if (isPlayedGame(game, now) && !playedGames.has(game.id)) {
        playedGames.set(game.id, game);
      }
    }
  }

  const validGames = [...playedGames.values()];
  const venueIds = new Set();
  const sports = new Set();
  const playedWeeks = new Set();
  let minutes = 0;
  let hosted = 0;
  let friendGames = 0;

  for (const game of validGames) {
    const venue = venueById.get(game.venueId);
    minutes += game.endMinute - game.startMinute;
    hosted += isFlagged(game.isHost) ? 1 : 0;
    friendGames += isFlagged(game.withFriend) ? 1 : 0;
    venueIds.add(venue.id);
    sports.add(venue.sport);
    playedWeeks.add(weekStart(game.date));
  }

  let bestStreak = 0;
  let streak = 0;
  let previousWeek = null;

  for (const week of [...playedWeeks].sort()) {
    streak = previousWeek !== null && moveDate(previousWeek, 7) === week ? streak + 1 : 1;
    bestStreak = Math.max(bestStreak, streak);
    previousWeek = week;
  }

  return {
    games: validGames.length,
    minutes,
    hosted,
    friendGames,
    venues: venueIds.size,
    sports: sports.size,
    bestStreak,
  };
}

// Receives only games for which both members of a pair have marked attendance.
export function pairStreak(games, now = Date.now()) {
  const unique = new Map();
  for (const game of Array.isArray(games) ? games : []) {
    if (isPlayedGame(game, now) && !unique.has(game.id)) unique.set(game.id, game);
  }
  const played = [...unique.values()];
  const currentDate = today(now);
  const currentWeek = weekStart(currentDate);
  return {
    current: weeklyStreak(played.map(game => game.date), currentDate),
    best: achievementStats(played, now).bestStreak,
    games: played.length,
    playedThisWeek: played.some(game => weekStart(game.date) === currentWeek),
  };
}

export const SPORTS = [...new Map(VENUES.map((venue) => [
  venue.sport, { name: venue.sport, icon: venue.icon, color: venue.color },
])).values()];

function activityLevel(minutes, step) {
  return {
    level: Math.floor(minutes / step) + 1,
    xp: minutes,
    levelProgress: minutes % step,
    levelSize: step,
    toNextLevel: step - minutes % step,
  };
}

export function sportsProgress(games, now = Date.now()) {
  const totals = achievementStats(games, now);
  const sports = SPORTS.map((sport) => {
    const entries = games.filter((game) => venueById.get(game.venueId)?.sport === sport.name);
    const stats = achievementStats(entries, now);
    return { ...sport, games: stats.games, minutes: stats.minutes, ...activityLevel(stats.minutes, 60) };
  });
  return {
    totalGames: totals.games,
    totalMinutes: totals.minutes,
    ...activityLevel(totals.minutes, 180),
    sports,
  };
}

export const ACHIEVEMENTS = [
  {
    id: 'first-game',
    name: 'Первый выход',
    description: 'Отметь первую завершённую игру.',
    icon: 'trophy',
    color: '#4caf78',
    metric: 'games',
    target: 1,
    unit: 'игр',
  },
  {
    id: 'five-games',
    name: 'Вошёл в ритм',
    description: 'Отметь 5 завершённых игр.',
    icon: 'sports_soccer',
    color: '#ed9a3a',
    metric: 'games',
    target: 5,
    unit: 'игр',
  },
  {
    id: 'twenty-games',
    name: 'На своей площадке',
    description: 'Отметь 20 завершённых игр.',
    icon: 'stars',
    color: '#8d6bd1',
    metric: 'games',
    target: 20,
    unit: 'игр',
  },
  {
    id: 'five-hours',
    name: 'Пять часов в игре',
    description: 'Набери 300 минут в сыгранных играх.',
    icon: 'timer',
    color: '#4caf78',
    metric: 'minutes',
    target: 300,
    unit: 'мин',
  },
  {
    id: 'organizer',
    name: 'Собираю команду',
    description: 'Проведи и отметь 3 свои игры.',
    icon: 'groups',
    color: '#ed9a3a',
    metric: 'hosted',
    target: 3,
    unit: 'игр',
  },
  {
    id: 'with-friends',
    name: 'Своя компания',
    description: 'Отметь игру, где участвовал твой друг.',
    icon: 'diversity_3',
    color: '#8d6bd1',
    metric: 'friendGames',
    target: 1,
    unit: 'игр',
  },
  {
    id: 'explorer',
    name: 'Исследователь кампуса',
    description: 'Отметь игры на 3 разных площадках.',
    icon: 'explore',
    color: '#4caf78',
    metric: 'venues',
    target: 3,
    unit: 'площадок',
  },
  {
    id: 'multisport',
    name: 'Пробую новое',
    description: 'Отметь игры в 3 видах спорта.',
    icon: 'sports',
    color: '#ed9a3a',
    metric: 'sports',
    target: 3,
    unit: 'видов спорта',
  },
  {
    id: 'three-weeks',
    name: 'Три недели подряд',
    description: 'Отметь хотя бы по игре в 3 недели подряд.',
    icon: 'local_fire_department',
    color: '#8d6bd1',
    metric: 'bestStreak',
    target: 3,
    unit: 'недель',
  },
  {
    id: 'eight-weeks',
    name: 'Спорт в привычке',
    description: 'Отметь хотя бы по игре в 8 недель подряд.',
    icon: 'workspace_premium',
    color: '#4caf78',
    metric: 'bestStreak',
    target: 8,
    unit: 'недель',
  },
];
