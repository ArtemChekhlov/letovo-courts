import { CLOSE_MINUTE, OPEN_MINUTE, TEAMS, VENUES, isDateKey, moveDate, timeAt, today, weeklyStreak, weekStart } from './domain.mjs';

const STORAGE_KEY = 'letovo-courts-demo-v1';
const SELF = '100';
const LEGACY_TEAMS = { lime: 'wolves', sky: 'eagles', amber: 'tigers', lilac: 'leopards' };
const DEMO_PROFILES = {
  [SELF]: { id: SELF, username: 'demo_profile', team: 'wolves' },
  101: { id: '101', username: 'demo_player_101', team: 'eagles' },
  102: { id: '102', username: 'demo_player_102', team: 'tigers' },
  103: { id: '103', username: 'demo_player_103', team: 'leopards' },
  104: { id: '104', username: 'demo_player_104', team: 'bears' },
  105: { id: '105', username: 'demo_player_105', team: 'eagles' },
  106: { id: '106', username: 'demo_player_106', team: 'leopards' },
};

let memory = null;

function nextId(db, prefix) {
  db.sequence += 1;
  return `${prefix}-${db.sequence}`;
}

function createBooking(db, venueId, date, startMinute, endMinute, visibility, hostId, maxParticipants) {
  const booking = {
    id: nextId(db, 'booking'), venueId, date, startMinute, endMinute, visibility, hostId, maxParticipants,
    requests: [], playedBy: [],
  };
  db.bookings.push(booking);
  return booking;
}

function createRequest(db, booking, userId, status = 'pending') {
  booking.requests.push({ id: nextId(db, 'request'), userId, status });
}

function seedDemo(startDate) {
  const db = {
    version: 3,
    sequence: 0,
    profile: { ...DEMO_PROFILES[SELF], firstName: '', lastName: '', reminders: true },
    friends: { 101: 'accepted', 102: 'accepted', 103: 'incoming', 105: 'outgoing' },
    bookings: [],
  };
  const examples = [
    ['stadium', 555, 600, 'open', '104', 8, '106'],
    ['stadium', 660, 710, 'open', '101', 2, '102'],
    ['stadium', 720, 795, 'closed', '105', 12],
    ['stadium', 1110, 1155, 'open', '101', 10, '102'],
    ['tennis-1', 780, 840, 'open', '102', 4, '101'],
    ['tennis-1', 1020, 1065, 'closed', '103', 2],
    ['tennis-2', 720, 765, 'closed', '102', 2],
    ['tennis-2', 990, 1050, 'open', '106', 1],
    ['multi', 735, 780, 'open', '106', 8, '103'],
    ['multi', 960, 1020, 'open', '101', 6],
    ['multi', 1200, 1245, 'closed', '104', 6],
  ];
  for (let offset = 0; offset < 5; offset += 1) {
    const date = moveDate(startDate, offset);
    const shift = (offset % 2) * 15;
    for (const [venueId, startMinute, endMinute, visibility, host, maxParticipants, player] of examples) {
      const booking = createBooking(db, venueId, date, startMinute + shift, endMinute + shift, visibility, host, maxParticipants);
      if (player) createRequest(db, booking, player, 'accepted');
    }
  }
  const tomorrow = moveDate(startDate, 1);
  const own = createBooking(db, 'multi', tomorrow, 1080, 1140, 'open', SELF, 2);
  createRequest(db, own, '104');
  const accepted = createBooking(db, 'tennis-2', tomorrow, 1170, 1230, 'open', '102', 2);
  createRequest(db, accepted, SELF, 'accepted');
  createBooking(db, 'tennis-2', moveDate(startDate, -1), 1020, 1080, 'closed', SELF, 2);
  const monday = weekStart(startDate);
  for (let ago = 1; ago <= 3; ago += 1) {
    const booking = createBooking(db, 'stadium', moveDate(monday, -7 * ago + 2), 1020, 1080, 'open', SELF, 10);
    booking.playedBy.push(SELF);
  }
  return db;
}

function loadDemo(currentDate) {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? 'null');
    if (!saved?.profile || !Array.isArray(saved.bookings) || ![1, 2, 3].includes(saved.version)) {
      return memory ??= seedDemo(currentDate);
    }
    if (saved.version === 1) {
      saved.bookings = saved.bookings.map(({ hour, ...booking }) => ({
        ...booking,
        startMinute: hour * 60,
        endMinute: (hour + 1) * 60,
      }));
    }
    if (saved.version < 3) {
      const { name, ...settings } = saved.profile;
      saved.profile = {
        ...settings,
        id: SELF,
        username: DEMO_PROFILES[SELF].username,
        team: LEGACY_TEAMS[settings.team] ?? settings.team,
        firstName: settings.firstName ?? '',
        lastName: settings.lastName ?? '',
      };
      saved.version = 3;
      saveDemo(saved);
    } else {
      memory = saved;
    }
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
  const profile = id === SELF ? db.profile : DEMO_PROFILES[id];
  const { username, firstName, lastName, team } = profile;
  const name = firstName && lastName ? `${firstName} ${lastName}` : `@${username}`;
  return { id, username, name, team };
}

function canPlay(booking, playerId = SELF) {
  return booking.hostId === playerId || booking.requests.some(({ userId, status }) => userId === playerId && status === 'accepted');
}

function overlaps(a, b) {
  return a.date === b.date && a.startMinute < b.endMinute && b.startMinute < a.endMinute;
}

function hasPersonalOverlap(db, interval, playerId) {
  return db.bookings.some((booking) => booking.id !== interval.id && overlaps(booking, interval) && canPlay(booking, playerId));
}

function acceptedRequests(booking) {
  return booking.requests.filter(({ status }) => status === 'accepted');
}

function isFull(booking) {
  return booking.maxParticipants != null && 1 + acceptedRequests(booking).length >= booking.maxParticipants;
}

function visibleBooking(db, booking) {
  const { id, venueId, date, startMinute, endMinute, visibility, hostId, requests, playedBy } = booking;
  const owns = hostId === SELF;
  const canView = owns || visibility === 'open';
  const relation = owns ? 'mine' : canView && db.friends[hostId] === 'accepted' ? 'friend' : 'other';
  const result = { id, venueId, date, startMinute, endMinute, visibility, relation };
  if (canView) {
    result.host = person(db, hostId);
    result.participants = acceptedRequests(booking).map(({ userId }) => person(db, userId));
    result.maxParticipants = booking.maxParticipants ?? null;
    result.participantCount = 1 + result.participants.length;
    const myRequest = requests.find(({ userId }) => userId === SELF);
    if (myRequest) result.myRequest = myRequest.status;
    if (canPlay(booking)) result.played = playedBy.includes(SELF);
  }
  return result;
}

function sortByDateThenStart(a, b) {
  return a.date.localeCompare(b.date) || a.startMinute - b.startMinute || a.venueId.localeCompare(b.venueId);
}

function readState(db, date, currentDate, now) {
  const playedDates = db.bookings.filter(({ playedBy }) => playedBy.includes(SELF)).map(({ date }) => date);
  const week = weekStart(currentDate);
  const profile = {
    ...db.profile,
    ...person(db, SELF),
    profileComplete: Boolean(db.profile.firstName && db.profile.lastName),
    streak: weeklyStreak(playedDates, currentDate),
    playedThisWeek: playedDates.some((date) => date >= week && date <= currentDate),
  };
  const bookings = db.bookings.filter((booking) => booking.date === date).sort(sortByDateThenStart);
  const mine = db.bookings.filter((booking) => canPlay(booking)).sort(sortByDateThenStart);
  const requests = mine.flatMap((booking) => {
    if (booking.hostId !== SELF || timeAt(booking.date, booking.startMinute) <= now) return [];
    const { id: bookingId, venueId, date, startMinute, endMinute } = booking;
    return booking.requests.filter(({ status }) => status === 'pending').map(({ id, userId }) => ({
      id, bookingId, venueId, date, startMinute, endMinute, person: person(db, userId),
    }));
  });
  const friends = Object.entries(db.friends).map(([id, status]) => ({ ...person(db, id), status }));
  const friendGames = db.bookings
    .filter((booking) =>
      booking.visibility === 'open' &&
      booking.hostId !== SELF &&
      db.friends[booking.hostId] === 'accepted' &&
      timeAt(booking.date, booking.startMinute) > now &&
      !booking.requests.some(({ userId }) => userId === SELF) &&
      !isFull(booking) &&
      !mine.some((visit) => overlaps(visit, booking))
    )
    .sort(sortByDateThenStart)
    .slice(0, 4)
    .map((booking) => visibleBooking(db, booking));
  return {
    profile,
    bookings: bookings.map((booking) => visibleBooking(db, booking)),
    friends,
    friendGames,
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
  if (timeAt(booking.date, booking.startMinute) <= now) throw new Error('Эта игра уже началась.');
}

function profileNamePart(value, label) {
  const message = `Укажи ${label}, используя буквы, пробелы, дефисы или апострофы.`;
  if (typeof value !== 'string' || /[\p{Cc}\p{Cf}]/u.test(value)) throw new Error(message);
  const text = value.normalize('NFC').replace(/\p{Zs}+/gu, ' ').trim();
  if ([...text].length > 64 || !/^\p{L}[\p{L}\p{M}]*(?:[ '’‐‑-]\p{L}[\p{L}\p{M}]*)*$/u.test(text)) {
    throw new Error(message);
  }
  return text;
}

function mutate(db, date, action, data, now) {
  switch (action) {
    case 'book': {
      const { venueId, startMinute, endMinute, visibility, maxParticipants } = data;
      if (!VENUES.some(({ id }) => id === venueId)) throw new Error('Выбери площадку.');
      if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute) || startMinute < OPEN_MINUTE || endMinute > CLOSE_MINUTE || endMinute <= startMinute) {
        throw new Error('Выбери время начала и конца между 09:00 и 21:00.');
      }
      if (visibility !== 'open' && visibility !== 'closed') throw new Error('Выбери тип брони.');
      if (!Number.isInteger(maxParticipants) || maxParticipants < 1 || maxParticipants > 100) {
        throw new Error('Укажи целое число игроков от 1 до 100, включая себя.');
      }
      const interval = { date, startMinute, endMinute };
      requireUpcoming(interval, now);
      if (db.bookings.some((booking) => booking.venueId === venueId && overlaps(booking, interval))) {
        throw new Error('Площадка уже занята в это время.');
      }
      if (hasPersonalOverlap(db, interval, SELF)) throw new Error('У тебя уже есть игра в это время.');
      createBooking(db, venueId, date, startMinute, endMinute, visibility, SELF, maxParticipants);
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
      if (isFull(booking)) throw new Error('Свободных мест в игре нет.');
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
      if (data.accept && isFull(booking)) throw new Error('Свободных мест в игре нет.');
      if (data.accept && hasPersonalOverlap(db, booking, request.userId)) throw new Error('У игрока уже есть игра в это время.');
      request.status = data.accept ? 'accepted' : 'declined';
      return;
    }
    case 'addFriend': {
      const query = typeof data.query === 'string' ? data.query.trim().replace(/^@/, '').toLowerCase() : '';
      const friend = Object.values(DEMO_PROFILES).find(({ id, username }) => query === id || query === username);
      if (!friend) throw new Error('Участник не найден. Попробуй @demo_player_104.');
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
      if (!canPlay(booking) || timeAt(booking.date, booking.endMinute) > now) {
        throw new Error('Отметить игру можно после завершения своей брони или подтверждённой игры.');
      }
      if (!booking.playedBy.includes(SELF)) booking.playedBy.push(SELF);
      return;
    }
    case 'saveProfile': {
      const firstName = profileNamePart(data.firstName, 'имя');
      const lastName = profileNamePart(data.lastName, 'фамилию');
      Object.assign(db.profile, { firstName, lastName });
      return;
    }
    case 'settings': {
      if (data.team !== undefined && data.team !== '' && !TEAMS.some(({ id }) => id === data.team)) {
        throw new Error('Выбери команду из списка.');
      }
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
