import { HOURS, TEAMS, VENUES, isDateKey, moveDate, slotEndsAt, slotStartsAt, today, weeklyStreak, weekStart } from './domain.mjs';

const STORAGE_KEY = 'letovo-courts-demo-v1';
const SELF = '100';
const DEMO_PROFILES = {
  [SELF]: { id: SELF, name: 'Миша Белов', username: 'demo_misha', team: 'lime' },
  101: { id: '101', name: 'Лера Волкова', username: 'demo_lera', team: 'sky' },
  102: { id: '102', name: 'Тимур Ким', username: 'demo_timur', team: 'amber' },
  103: { id: '103', name: 'Ника Орлова', username: 'demo_nika', team: 'lilac' },
  104: { id: '104', name: 'Саша Ли', username: 'demo_sasha', team: 'lime' },
  105: { id: '105', name: 'Гриша Соколов', username: 'demo_grisha', team: 'sky' },
  106: { id: '106', name: 'Аня Морозова', username: 'demo_anya', team: 'lilac' },
};

let memory = null;

function nextId(db, prefix) {
  db.sequence += 1;
  return `${prefix}-${db.sequence}`;
}

function createBooking(db, venueId, date, hour, visibility, hostId) {
  const booking = { id: nextId(db, 'booking'), venueId, date, hour, visibility, hostId, requests: [], playedBy: [] };
  db.bookings.push(booking);
  return booking;
}

function createRequest(db, booking, userId, status = 'pending') {
  booking.requests.push({ id: nextId(db, 'request'), userId, status });
}

function seedDemo(startDate) {
  const db = {
    version: 1,
    sequence: 0,
    profile: { ...DEMO_PROFILES[SELF], reminders: true },
    friends: { 101: 'accepted', 102: 'accepted', 103: 'incoming', 105: 'outgoing' },
    bookings: [],
  };
  const examples = [
    ['stadium', 9, 'open', '104', '106'],
    ['stadium', 12, 'closed', '105'],
    ['stadium', 11, 'open', '101', '102'],
    ['tennis-1', 13, 'open', '102', '101'],
    ['tennis-1', 17, 'closed', '103'],
    ['tennis-2', 12, 'closed', '102'],
    ['tennis-2', 16, 'open', '106'],
    ['multi', 12, 'open', '106', '103'],
    ['multi', 16, 'open', '101'],
    ['multi', 20, 'closed', '104'],
  ];
  for (let offset = 0; offset < 5; offset += 1) {
    const date = moveDate(startDate, offset);
    for (const [venueId, hour, visibility, host, player] of examples) {
      const adjustedHour = Math.min(hour + (offset % 2), HOURS.at(-1));
      const booking = createBooking(db, venueId, date, adjustedHour, visibility, host);
      if (player) createRequest(db, booking, player, 'accepted');
    }
  }
  const tomorrow = moveDate(startDate, 1);
  const own = createBooking(db, 'multi', tomorrow, 18, 'open', SELF);
  createRequest(db, own, '103');
  const accepted = createBooking(db, 'tennis-2', tomorrow, 19, 'open', '102');
  createRequest(db, accepted, SELF, 'accepted');
  createBooking(db, 'tennis-2', moveDate(startDate, -1), 17, 'closed', SELF);
  const monday = weekStart(startDate);
  for (let ago = 1; ago <= 3; ago += 1) {
    const booking = createBooking(db, 'stadium', moveDate(monday, -7 * ago + 2), 17, 'open', SELF);
    booking.playedBy.push(SELF);
  }
  return db;
}

function loadDemo(currentDate) {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? 'null');
    if (saved?.version === 1 && Array.isArray(saved.bookings)) memory = saved;
  } catch {
    // Storage may be disabled by the browser. Keep this tab usable in memory.
  }
  return memory ??= seedDemo(currentDate);
}

function saveDemo(db) {
  memory = db;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // The in-memory state still holds the latest change in this tab.
  }
}

function person(db, id) {
  if (id === SELF) {
    const { reminders, ...profile } = db.profile;
    return profile;
  }
  return { ...DEMO_PROFILES[id] };
}

function canPlay(booking) {
  return booking.hostId === SELF || booking.requests.some(({ userId, status }) => userId === SELF && status === 'accepted');
}

function visibleBooking(db, booking) {
  const { id, venueId, date, hour, visibility, hostId, requests, playedBy } = booking;
  const owns = hostId === SELF;
  const canView = owns || visibility === 'open';
  const relation = owns ? 'mine' : canView && db.friends[hostId] === 'accepted' ? 'friend' : 'other';
  const result = { id, venueId, date, hour, visibility, relation };
  if (canView) {
    result.host = person(db, hostId);
    result.participants = requests.filter(({ status }) => status === 'accepted').map(({ userId }) => person(db, userId));
    const myRequest = requests.find(({ userId }) => userId === SELF);
    if (myRequest) result.myRequest = myRequest.status;
    if (canPlay(booking)) result.played = playedBy.includes(SELF);
  }
  return result;
}

function sortByDateThenHour(a, b) {
  return a.date.localeCompare(b.date) || a.hour - b.hour || a.venueId.localeCompare(b.venueId);
}

function readState(db, date, currentDate, now) {
  const playedDates = db.bookings.filter(({ playedBy }) => playedBy.includes(SELF)).map(({ date }) => date);
  const week = weekStart(currentDate);
  const profile = {
    ...db.profile,
    streak: weeklyStreak(playedDates, currentDate),
    playedThisWeek: playedDates.some((date) => date >= week && date <= currentDate),
  };
  const bookings = db.bookings.filter((booking) => booking.date === date).sort(sortByDateThenHour);
  const mine = db.bookings.filter(canPlay).sort(sortByDateThenHour);
  const requests = mine.flatMap((booking) => {
    if (booking.hostId !== SELF || slotStartsAt(booking.date, booking.hour) <= now) return [];
    const { id: bookingId, venueId, date, hour } = booking;
    return booking.requests.filter(({ status }) => status === 'pending').map(({ id, userId }) => ({
      id, bookingId, venueId, date, hour, person: person(db, userId),
    }));
  });
  const friends = Object.entries(db.friends).map(([id, status]) => ({ ...person(db, id), status }));
  return {
    profile,
    bookings: bookings.map((booking) => visibleBooking(db, booking)),
    friends,
    requests,
    mine: mine.map((booking) => visibleBooking(db, booking)),
  };
}

function requireBooking(db, bookingId) {
  const booking = db.bookings.find(({ id }) => id === bookingId);
  if (!booking) throw new Error('Бронь больше недоступна.');
  return booking;
}

function requireUpcoming(booking, now) {
  if (slotStartsAt(booking.date, booking.hour) <= now) throw new Error('Этот слот уже начался.');
}

function mutate(db, date, action, data, now) {
  switch (action) {
    case 'book': {
      const { venueId, hour, visibility } = data;
      if (!VENUES.some(({ id }) => id === venueId) || !HOURS.includes(hour)) throw new Error('Выбери площадку и время.');
      if (visibility !== 'open' && visibility !== 'closed') throw new Error('Выбери тип брони.');
      requireUpcoming({ date, hour }, now);
      if (db.bookings.some((booking) => booking.venueId === venueId && booking.date === date && booking.hour === hour)) {
        throw new Error('Это время уже занято.');
      }
      createBooking(db, venueId, date, hour, visibility, SELF);
      return;
    }
    case 'cancel': {
      const booking = requireBooking(db, data.bookingId);
      if (booking.hostId !== SELF) throw new Error('Отменить бронь может только организатор.');
      requireUpcoming(booking, now);
      db.bookings = db.bookings.filter(({ id }) => id !== booking.id);
      return;
    }
    case 'join': {
      const booking = requireBooking(db, data.bookingId);
      if (booking.visibility !== 'open' || booking.hostId === SELF) throw new Error('К этой игре нельзя присоединиться.');
      requireUpcoming(booking, now);
      if (booking.requests.some(({ userId }) => userId === SELF)) return;
      createRequest(db, booking, SELF);
      return;
    }
    case 'reviewJoin': {
      const booking = db.bookings.find(({ requests }) => requests.some(({ id }) => id === data.requestId));
      if (!booking || booking.hostId !== SELF) throw new Error('Заявка больше недоступна.');
      requireUpcoming(booking, now);
      const request = booking.requests.find(({ id }) => id === data.requestId);
      if (request.status !== 'pending') return;
      if (typeof data.accept !== 'boolean') throw new Error('Выбери ответ на заявку.');
      request.status = data.accept ? 'accepted' : 'declined';
      return;
    }
    case 'addFriend': {
      const query = typeof data.query === 'string' ? data.query.trim().replace(/^@/, '').toLowerCase() : '';
      const friend = Object.values(DEMO_PROFILES).find(({ id, username }) => query === id || query === username);
      if (!friend) throw new Error('Участник не найден. Попробуй @demo_sasha.');
      if (friend.id === SELF) throw new Error('Это твой профиль.');
      if (db.friends[friend.id]) throw new Error('Этот участник уже есть в списке друзей или заявок.');
      db.friends[friend.id] = 'outgoing';
      return;
    }
    case 'reviewFriend': {
      if (db.friends[data.userId] !== 'incoming' || typeof data.accept !== 'boolean') throw new Error('Заявка больше недоступна.');
      if (data.accept) db.friends[data.userId] = 'accepted';
      else delete db.friends[data.userId];
      return;
    }
    case 'removeFriend': {
      delete db.friends[data.userId];
      return;
    }
    case 'played': {
      const booking = requireBooking(db, data.bookingId);
      if (!canPlay(booking) || slotEndsAt(booking.date, booking.hour) > now) {
        throw new Error('Отметить игру можно после завершения своей брони или подтверждённой игры.');
      }
      if (!booking.playedBy.includes(SELF)) booking.playedBy.push(SELF);
      return;
    }
    case 'settings': {
      if (data.team !== undefined && !TEAMS.some(({ id }) => id === data.team)) throw new Error('Выбери команду из списка.');
      if (data.reminders !== undefined && typeof data.reminders !== 'boolean') throw new Error('Проверь настройку напоминаний.');
      if (data.team !== undefined) db.profile.team = data.team;
      if (data.reminders !== undefined) db.profile.reminders = data.reminders;
      return;
    }
    default:
      throw new Error('Действие не поддерживается.');
  }
}

export function demoRequest({ date, action, data = {} } = {}) {
  const now = Date.now();
  const currentDate = today(now);
  date ??= currentDate;
  if (!isDateKey(date) || date > moveDate(currentDate, 14) || (action === 'book' && date < currentDate)) {
    throw new Error('Выбери день в пределах двух недель.');
  }
  const db = loadDemo(currentDate);
  if (action) {
    mutate(db, date, action, data, now);
    saveDemo(db);
  }
  return readState(db, date, currentDate, now);
}
