import { ACHIEVEMENTS, BOOKING_EXTENSION_MINUTES, CLOSE_MINUTE, GAME_FORMATS, MAX_ACTIVE_BOOKINGS, MAX_VENUE_WATCHES, MINUTE_MS, OPEN_MINUTE, SKILL_LEVELS, TEAMS, VENUES, achievementStats, pairStreak, bookingDurationLimit, bookingPreferences, findWatchWindow, isDateKey, moveDate, sportsProgress, sportsSkills, timeAt, today, weeklyStreak, weekStart } from './domain.mjs';

const STORAGE_KEY = 'letovo-courts-demo-v1';
const SELF = '100';
const OFFER_DURATION = 15 * MINUTE_MS;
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

function createBooking(db, venueId, date, startMinute, endMinute, visibility, hostId, maxParticipants, audience = 'all', minParticipants = 1, gameFormat = 'casual', skillLevel = 'any') {
  const booking = {
    id: nextId(db, 'booking'), venueId, date, startMinute, endMinute, visibility, hostId, maxParticipants,
    audience, minParticipants, gameFormat, skillLevel, revision: 0, confirmations: [], requests: [], waitlist: [], playedBy: [],
  };
  db.bookings.push(booking);
  return booking;
}

function createRequest(db, booking, userId, status = 'pending') {
  booking.requests.push({ id: nextId(db, 'request'), userId, status });
}

function seedDemo(startDate) {
  const db = {
    version: 4,
    sequence: 0,
    profile: { ...DEMO_PROFILES[SELF], firstName: '', lastName: '', reminders: true },
    friends: { 101: 'accepted', 102: 'accepted', 103: 'incoming', 105: 'outgoing' },
    bookings: [], watches: [],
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
      if (visibility === 'open' && ['101', '104'].includes(host)) booking.audience = 'friends';
      if (visibility === 'open' && maxParticipants >= 4) booking.minParticipants = 2;
      if (player) createRequest(db, booking, player, 'accepted');
    }
  }
  const tomorrow = moveDate(startDate, 1);
  const own = createBooking(db, 'multi', tomorrow, 1080, 1140, 'open', SELF, 2);
  own.minParticipants = 2;
  createRequest(db, own, '104');
  const accepted = createBooking(db, 'tennis-2', tomorrow, 1170, 1230, 'open', '102', 2);
  createRequest(db, accepted, SELF, 'accepted');
  const queued = createBooking(db, 'tennis-1', tomorrow, 660, 705, 'open', '106', 2);
  queued.waitlist.push({ userId: SELF }, { userId: '103' });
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
    if (!saved?.profile || !Array.isArray(saved.bookings) || ![1, 2, 3, 4].includes(saved.version)) {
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
    }
    if (saved.version < 4) {
      for (const booking of saved.bookings) booking.waitlist = [];
      saved.version = 4;
      saveDemo(saved);
    } else {
      memory = saved;
    }
    for (const booking of saved.bookings) {
      booking.audience ??= 'all';
      booking.minParticipants ??= 1;
      booking.gameFormat = GAME_FORMATS.some(({ id }) => id === booking.gameFormat) ? booking.gameFormat : 'casual';
      booking.skillLevel = SKILL_LEVELS.some(({ id }) => id === booking.skillLevel) ? booking.skillLevel : 'any';
      booking.confirmations ??= [];
      booking.revision ??= 0;
    }
    saved.profile.bookingPreferences = bookingPreferences(saved.profile.bookingPreferences);
    saved.profile.sportsSkills = sportsSkills(saved.profile.sportsSkills);
    saved.watches ??= [];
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

function isFriendOfHost(db, booking, playerId = SELF) {
  return booking.hostId === SELF ? db.friends[playerId] === 'accepted'
    : playerId === SELF && db.friends[booking.hostId] === 'accepted';
}

function canViewGame(db, booking, playerId = SELF) {
  return booking.hostId === playerId || (booking.visibility === 'open'
    && (booking.audience !== 'friends' || isFriendOfHost(db, booking, playerId) || canPlay(booking, playerId)));
}

function requireAudience(db, booking, playerId = SELF) {
  if (booking.audience === 'friends' && !isFriendOfHost(db, booking, playerId) && booking.hostId !== playerId) {
    throw new Error('Эта игра открыта только для друзей организатора.');
  }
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

function seatsLeft(booking) {
  if (booking.maxParticipants == null) return null;
  const offers = booking.waitlist.filter(({ expiresAt }) => expiresAt !== undefined).length;
  return Math.max(0, booking.maxParticipants - 1 - acceptedRequests(booking).length - offers);
}

function refreshWaitlists(db, now) {
  let updated = false;
  for (const booking of db.bookings) {
    if (!booking.waitlist.length) continue;
    const start = timeAt(booking.date, booking.startMinute);
    const active = booking.waitlist.filter(({ userId, expiresAt }) =>
      start > now && (expiresAt === undefined || expiresAt > now) && !hasPersonalOverlap(db, booking, userId)
        && (booking.audience !== 'friends' || isFriendOfHost(db, booking, userId))
    );
    if (active.length !== booking.waitlist.length) {
      booking.waitlist = active;
      updated = true;
    }
    let free = seatsLeft(booking);
    for (const entry of active) {
      if (!free) break;
      if (entry.expiresAt !== undefined) continue;
      entry.expiresAt = Math.min(start, now + OFFER_DURATION);
      free -= 1;
      updated = true;
    }
  }
  return updated;
}

function visibleBooking(db, booking) {
  const { id, venueId, date, startMinute, endMinute, visibility, hostId, requests, playedBy } = booking;
  const owns = hostId === SELF;
  const canView = canViewGame(db, booking);
  const relation = owns ? 'mine' : canView && db.friends[hostId] === 'accepted' ? 'friend' : 'other';
  const result = { id, venueId, date, startMinute, endMinute, visibility: canView ? visibility : 'closed', relation };
  if (canView) {
    result.host = person(db, hostId);
    result.participants = acceptedRequests(booking).map(({ userId }) => ({ ...person(db, userId), confirmed: booking.confirmations?.includes(userId) ?? false }));
    result.audience = booking.audience ?? 'all';
    result.gameFormat = booking.gameFormat === 'competitive' ? 'competitive' : 'casual';
    result.skillLevel = SKILL_LEVELS.some(({ id }) => id === booking.skillLevel) ? booking.skillLevel : 'any';
    result.revision = booking.revision ?? 0;
    result.rescheduledAt = booking.rescheduledAt ?? null;
    result.minParticipants = booking.minParticipants ?? 1;
    result.finishedAt = booking.finishedAt ?? null;
    result.originalEndMinute = booking.originalEndMinute ?? null;
    result.extendedAt = booking.extendedAt ?? null;
    result.confirmedCount = (booking.confirmations ?? []).filter((id) => canPlay(booking, id)).length;
    result.myConfirmation = booking.confirmations?.includes(SELF) ? 'yes' : null;
    result.hostConfirmed = booking.confirmations?.includes(hostId) ?? false;
    result.maxParticipants = booking.maxParticipants ?? null;
    result.participantCount = 1 + result.participants.length;
    result.seatsLeft = seatsLeft(booking);
    const myRequest = requests.find(({ userId }) => userId === SELF);
    if (myRequest) result.myRequest = myRequest.status;
    const entry = booking.waitlist.find(({ userId }) => userId === SELF);
    if (entry) result.myWaitlist = entry.expiresAt === undefined
      ? { status: 'waiting' }
      : { status: 'offered', expiresAt: entry.expiresAt };
    if (canPlay(booking)) result.played = playedBy.includes(SELF);
  }
  return result;
}

function sortByDateThenStart(a, b) {
  return a.date.localeCompare(b.date) || a.startMinute - b.startMinute || a.venueId.localeCompare(b.venueId);
}

function demoSportSummary(db, playerId, now) {
  const friendIds = playerId === SELF
    ? Object.keys(db.friends).filter((id) => db.friends[id] === 'accepted')
    : db.friends[playerId] === 'accepted' ? [SELF] : [];
  const played = db.bookings.filter((booking) => booking.playedBy.includes(playerId)).map((booking) => ({
    ...booking,
    isHost: booking.hostId === playerId,
    withFriend: friendIds.includes(booking.hostId) || acceptedRequests(booking).some(
      (request) => friendIds.includes(request.userId)),
  }));
  const stats = achievementStats(played, now);
  db.achievements ??= {};
  db.playerAchievements ??= {};
  let awards = db.achievements;
  if (playerId !== SELF) {
    db.playerAchievements[playerId] ??= {};
    awards = db.playerAchievements[playerId];
  }
  let awardsChanged = false;
  for (const achievement of ACHIEVEMENTS) {
    if (!awards[achievement.id] && stats[achievement.metric] >= achievement.target) {
      awards[achievement.id] = now;
      awardsChanged = true;
    }
  }
  if (awardsChanged) saveDemo(db);
  const achievements = ACHIEVEMENTS.map((achievement) => ({
    id: achievement.id,
    progress: awards[achievement.id]
      ? Math.max(achievement.target, stats[achievement.metric])
      : stats[achievement.metric],
    earnedAt: awards[achievement.id] ?? null,
  }));
  return { achievements, achievementStats: stats, sportsProgress: sportsProgress(played, now) };
}

export function demoPlayerProfile(userId, viewerId = SELF) {
  if (!DEMO_PROFILES[userId]) throw new Error('Этот игрок ещё не открыл приложение.');
  const now = Date.now();
  const db = loadDemo(today(now));
  const progressVisible = userId === viewerId || (userId === SELF
    ? db.profile.showSportsProgress !== false
    : DEMO_PROFILES[userId].progressVisible !== false);
  const skills = userId === SELF ? sportsSkills(db.profile.sportsSkills) : sportsSkills(DEMO_PROFILES[userId].sportsSkills);
  return {
    profile: {
      ...person(db, userId), isSelf: userId === SELF, progressVisible,
      ...(progressVisible ? { sportsSkills: skills } : {}),
    },
    ...(progressVisible ? demoSportSummary(db, userId, now) : { sportsProgress: null, achievements: [] }),
  };
}

export function demoBooking(bookingId) {
  const now = Date.now();
  const db = loadDemo(today(now));
  const booking = requireBooking(db, bookingId);
  if (!canViewGame(db, booking) || (booking.visibility === 'closed' && booking.hostId !== SELF)
    || timeAt(booking.date, booking.endMinute) <= now || booking.date > moveDate(today(now), 14)) {
    throw new Error('Игра недоступна. Возможно, она отменена или открыта только для друзей организатора.');
  }
  return { booking: visibleBooking(db, booking) };
}

export function demoWatch(id) {
  const db = loadDemo(today());
  const watch = (db.watches ?? []).find((item) => item.id === id && timeAt(item.date,item.endMinute) > Date.now());
  if (!watch) throw new Error('Подписка завершена или недоступна.');
  return { watch: { ...watch } };
}

function refreshWatches(db, now) {
  let changed = false;
  db.watches ??= [];
  if (db.bookings.filter((game) => game.hostId === SELF && timeAt(game.date,game.endMinute) > now).length >= MAX_ACTIVE_BOOKINGS) return false;
  const commitments = db.bookings.filter((game) => canPlay(game)).map((game) => ({ ...game, isHost: game.hostId === SELF }));
  for (const watch of db.watches) {
    if (watch.status !== 'active' || timeAt(watch.date,watch.endMinute) <= now) continue;
    const offer = findWatchWindow(watch, db.bookings, commitments, now);
    if (offer) { watch.status = 'notified'; watch.offer = offer; changed = true; }
  }
  return changed;
}

function readState(db, date, currentDate, now) {
  const summary = demoSportSummary(db, SELF, now);
  const playedDates = db.bookings.filter(({ playedBy }) => playedBy.includes(SELF)).map(({ date }) => date);
  const week = weekStart(currentDate);
  const profile = {
    ...db.profile,
    notificationMode: db.profile.notificationMode ?? (db.profile.reminders ? 'all' : 'none'),
    ...person(db, SELF),
    profileComplete: Boolean(db.profile.firstName && db.profile.lastName),
    streak: weeklyStreak(playedDates, currentDate),
    playedThisWeek: playedDates.some((date) => date >= week && date <= currentDate),
    showSportsProgress: db.profile.showSportsProgress !== false,
    sportsSkills: sportsSkills(db.profile.sportsSkills),
    bookingPreferences: bookingPreferences(db.profile.bookingPreferences),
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
  const friends = Object.entries(db.friends).map(([id, status]) => ({ ...person(db, id), status,
    ...(status === 'accepted' ? { pairStreak: pairStreak(db.bookings.filter(game =>
      game.playedBy.includes(SELF) && game.playedBy.includes(id)), now) } : {}),
  }));
  const friendGames = db.bookings
    .filter((booking) =>
      booking.visibility === 'open' &&
      booking.hostId !== SELF &&
      db.friends[booking.hostId] === 'accepted' &&
      timeAt(booking.date, booking.startMinute) > now &&
      !booking.requests.some(({ userId }) => userId === SELF) &&
      !booking.waitlist.some(({ userId }) => userId === SELF) &&
      seatsLeft(booking) !== 0 &&
      !mine.some((visit) => overlaps(visit, booking))
    )
    .sort(sortByDateThenStart)
    .slice(0, 4)
    .map((booking) => visibleBooking(db, booking));
  return {
    ...summary,
    profile,
    watches: (db.watches ?? []).filter((watch) => timeAt(watch.date,watch.endMinute) > now).slice(-20),
    bookings: bookings.map((booking) => visibleBooking(db, booking)),
    friends,
    friendGames,
    waitlist: db.bookings.filter((booking) => booking.waitlist.some(({ userId }) => userId === SELF))
      .sort(sortByDateThenStart).map((booking) => visibleBooking(db, booking)),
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
      const audience = visibility === 'closed' ? 'all' : data.audience ?? 'all';
      const minParticipants = visibility === 'closed' ? 1 : data.minParticipants ?? 1;
      const gameFormat = data.gameFormat ?? 'casual';
      const skillLevel = data.skillLevel ?? 'any';
      if (!GAME_FORMATS.some(({ id }) => id === gameFormat)) throw new Error('Выбери формат игры.');
      if (!SKILL_LEVELS.some(({ id }) => id === skillLevel)) throw new Error('Выбери уровень участников.');
      if (!VENUES.some(({ id }) => id === venueId)) throw new Error('Выбери площадку.');
      if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute) || startMinute < OPEN_MINUTE || endMinute > CLOSE_MINUTE || endMinute <= startMinute) {
        throw new Error('Выбери время начала и конца между 09:00 и 21:00.');
      }
      if (visibility !== 'open' && visibility !== 'closed') throw new Error('Выбери тип брони.');
      if (!Number.isInteger(maxParticipants) || maxParticipants < 1 || maxParticipants > 100) {
        throw new Error('Укажи целое число игроков от 1 до 100, включая себя.');
      }
      if (!['all', 'friends'].includes(audience)) throw new Error('Выбери: для друзей или для всех.');
      if (!Number.isInteger(minParticipants) || minParticipants < 1 || minParticipants > maxParticipants) throw new Error('Минимум участников должен быть от 1 до указанного максимума.');
      if (endMinute - startMinute > bookingDurationLimit(venueId)) throw new Error(`Для этой площадки максимум ${bookingDurationLimit(venueId)} минут за бронь.`);
      if (data.sourceBookingId != null && !db.bookings.some((booking) => booking.id === data.sourceBookingId && booking.hostId === SELF)) throw new Error('Повторить можно только свою игру.');
      const interval = { date, startMinute, endMinute };
      requireUpcoming(interval, now);
      if (db.bookings.some((booking) => booking.hostId === SELF && booking.venueId === venueId && booking.date === date
        && booking.startMinute === startMinute && booking.endMinute === endMinute && booking.visibility === visibility
        && booking.maxParticipants === maxParticipants && (booking.audience ?? 'all') === audience && (booking.minParticipants ?? 1) === minParticipants
        && (booking.gameFormat ?? 'casual') === gameFormat && (booking.skillLevel ?? 'any') === skillLevel)) return;
      const activeCount = db.bookings.filter((booking) =>
        booking.hostId === SELF && timeAt(booking.date, booking.endMinute) > now).length;
      if (activeCount >= MAX_ACTIVE_BOOKINGS) throw new Error('Можно держать не более трёх активных броней. Отмени одну из своих предстоящих броней.');
      if (db.bookings.some((booking) => booking.venueId === venueId && overlaps(booking, interval))) {
        throw new Error('Площадка уже занята в это время.');
      }
      if (hasPersonalOverlap(db, interval, SELF)) throw new Error('У тебя уже есть игра в это время.');
      const neighbors = db.bookings.filter((booking) => booking.hostId === SELF && booking.venueId === venueId && booking.date === date);
      let left = startMinute;
      let right = endMinute;
      for (let pass = 0; pass < neighbors.length; pass += 1) for (const booking of neighbors) {
        if (booking.startMinute <= right + 15 && booking.endMinute >= left - 15) {
          left = Math.min(left, booking.startMinute); right = Math.max(right, booking.endMinute);
        }
      }
      if (right - left > bookingDurationLimit(venueId)) throw new Error('Соседние брони с перерывом до 15 минут считаются вместе. Превышен лимит длительности.');
      const created = createBooking(db, venueId, date, startMinute, endMinute, visibility, SELF, maxParticipants, audience, minParticipants, gameFormat, skillLevel);
      if (data.sourceBookingId) created.sourceBookingId = data.sourceBookingId;
      db.profile.bookingPreferences = { duration: endMinute-startMinute, maxParticipants, minParticipants, audience, visibility, gameFormat, skillLevel };
      return;
    }
    case 'reschedule': {
      const booking = requireBooking(db, data.bookingId);
      if (booking.hostId !== SELF) throw new Error('Перенести игру может только организатор.');
      requireUpcoming(booking,now);
      const revision = data.revision ?? 0;
      if (booking.date === data.date && booking.startMinute === data.startMinute && booking.endMinute === data.endMinute
        && [revision, revision+1].includes(booking.revision ?? 0)) return;
      if ((booking.revision ?? 0) !== revision) throw new Error('Игра изменилась. Обнови её перед переносом.');
      const {startMinute,endMinute} = data;
      if (!isDateKey(data.date) || data.date < today(now) || data.date > moveDate(today(now),14)
        || !Number.isInteger(startMinute) || !Number.isInteger(endMinute) || startMinute < OPEN_MINUTE
        || endMinute > CLOSE_MINUTE || startMinute >= endMinute || endMinute-startMinute > bookingDurationLimit(booking.venueId)
        || timeAt(data.date,startMinute) <= now) throw new Error('Выбери будущее время в пределах лимита площадки.');
      const moved = {...booking,date:data.date,startMinute,endMinute};
      if (db.bookings.some((other) => other.id !== booking.id && other.venueId === booking.venueId && overlaps(other,moved))) throw new Error('Площадка занята в выбранное время.');
      const players = [booking.hostId,...acceptedRequests(booking).map((request)=>request.userId)];
      if (players.some((id)=>hasPersonalOverlap(db,moved,id))) throw new Error('У участника есть другая игра в это время.');
      const neighbors=db.bookings.filter((game)=>game.id!==booking.id && game.hostId===SELF && game.venueId===booking.venueId && game.date===data.date);
      let left=startMinute,right=endMinute;
      for(let pass=0;pass<neighbors.length;pass+=1) for(const game of neighbors) if(game.startMinute<=right+15 && game.endMinute>=left-15){left=Math.min(left,game.startMinute);right=Math.max(right,game.endMinute);}
      if(right-left>bookingDurationLimit(booking.venueId)) throw new Error('Соседние брони превышают лимит длительности.');
      Object.assign(booking,{date:data.date,startMinute,endMinute,revision:revision+1,rescheduledAt:now,confirmations:[]});
      booking.waitlist.forEach((entry)=>{delete entry.expiresAt;});
      return;
    }
    case 'watchVenue': {
      const {venueId,date:watchDate,startMinute,endMinute,minDuration}=data;
      if(!VENUES.some((venue)=>venue.id===venueId) || !isDateKey(watchDate) || watchDate<today(now) || watchDate>moveDate(today(now),14)
        || !Number.isInteger(startMinute) || !Number.isInteger(endMinute) || startMinute<OPEN_MINUTE || endMinute>CLOSE_MINUTE
        || startMinute>=endMinute || timeAt(watchDate,endMinute)<=now || !Number.isInteger(minDuration) || minDuration<1
        || minDuration>bookingDurationLimit(venueId) || minDuration>endMinute-startMinute) throw new Error('Выбери площадку, дату, окно и подходящую длительность.');
      db.watches??=[];
      if(db.watches.some((watch)=>watch.status==='active'&&watch.venueId===venueId&&watch.date===watchDate&&watch.startMinute===startMinute&&watch.endMinute===endMinute&&watch.minDuration===minDuration))return;
      if(db.watches.filter((watch)=>watch.status==='active'&&timeAt(watch.date,watch.endMinute)>now).length>=MAX_VENUE_WATCHES)throw new Error('До пяти активных подписок одновременно.');
      db.watches.push({id:nextId(db,'watch'),venueId,date:watchDate,startMinute,endMinute,minDuration,status:'active'});
      return;
    }
    case 'removeWatch': db.watches=(db.watches??[]).filter((watch)=>watch.id!==data.watchId);return;
    case 'finish': {
      const booking = requireBooking(db, data.bookingId);
      if (booking.hostId !== SELF) throw new Error('Завершить игру может только организатор.');
      if (booking.finishedAt) return;
      const start = timeAt(booking.date, booking.startMinute);
      if (now < start + MINUTE_MS || now >= timeAt(booking.date, booking.endMinute)) throw new Error('Завершить можно текущую игру после первой полной минуты.');
      booking.originalEndMinute = booking.endMinute;
      booking.endMinute = Math.floor((now - timeAt(booking.date, 0)) / MINUTE_MS);
      booking.finishedAt = now;
      if (!booking.playedBy.includes(SELF)) booking.playedBy.push(SELF);
      return;
    }
    case 'extend': {
      const booking = requireBooking(db, data.bookingId);
      if (booking.hostId !== SELF) throw new Error('Продлить игру может только организатор.');
      if (booking.extendedAt) return;
      const end = timeAt(booking.date, booking.endMinute);
      if (timeAt(booking.date, booking.startMinute) > now || end <= now || end - now > 15 * MINUTE_MS
        || booking.endMinute + BOOKING_EXTENSION_MINUTES > CLOSE_MINUTE || booking.endMinute + BOOKING_EXTENSION_MINUTES - booking.startMinute > bookingDurationLimit(booking.venueId)) throw new Error('Продление доступно в последние 15 минут текущей игры и не позже 21:00.');
      const extended = { ...booking, endMinute: booking.endMinute + BOOKING_EXTENSION_MINUTES };
      if (db.bookings.some((item) => item.id !== booking.id && item.venueId === booking.venueId && overlaps(item, extended))) throw new Error('Площадка занята после этой игры.');
      const members = [booking.hostId, ...acceptedRequests(booking).map((request) => request.userId)];
      if (members.some((id) => hasPersonalOverlap(db, extended, id))) throw new Error('У участника есть следующая игра в это время.');
      booking.endMinute = extended.endMinute;
      booking.extendedAt = now;
      return;
    }
    case 'confirmAttendance': {
      const booking = requireBooking(db, data.bookingId);
      if ((data.revision ?? 0) !== (booking.revision ?? 0)) throw new Error('Время игры изменилось. Подтверди новое время.');
      if (typeof data.attending !== 'boolean') throw new Error('Выбери: буду или не смогу.');
      requireUpcoming(booking, now);
      if (!canPlay(booking)) {
        if (data.attending === false && booking.declinedAttendance?.includes(SELF)) return;
        throw new Error('Подтвердить можно только игру, в которую тебя приняли.');
      }
      booking.confirmations ??= [];
      if (data.attending) {
        if (!booking.confirmations.includes(SELF)) booking.confirmations.push(SELF);
      } else {
        if (booking.hostId === SELF) throw new Error('Ты организатор. Если игра не состоится, явно отмени бронь.');
        booking.requests = booking.requests.filter((request) => request.userId !== SELF || request.status !== 'accepted');
        booking.confirmations = booking.confirmations.filter((id) => id !== SELF);
        booking.declinedAttendance ??= [];
        if (!booking.declinedAttendance.includes(SELF)) booking.declinedAttendance.push(SELF);
      }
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
      requireAudience(db, booking);
      if (booking.visibility !== 'open' || booking.hostId === SELF) throw new Error('К этой игре нельзя присоединиться.');
      requireUpcoming(booking, now);
      const request = booking.requests.find(({ userId }) => userId === SELF);
      if (request?.status === 'declined') throw new Error('Организатор отклонил заявку.');
      if (request) return;
      if (booking.waitlist.some(({ userId }) => userId === SELF)) throw new Error('Ты уже в листе ожидания.');
      if (seatsLeft(booking) === 0) throw new Error('Свободных мест в игре нет.');
      createRequest(db, booking, SELF);
      return;
    }
    case 'joinWaitlist': {
      const booking = requireBooking(db, data.bookingId);
      requireAudience(db, booking);
      const request = booking.requests.find(({ userId }) => userId === SELF);
      requireUpcoming(booking, now);
      if (booking.visibility !== 'open' || canPlay(booking) || (booking.maxParticipants ?? 0) < 2 || request?.status === 'declined') {
        throw new Error('К очереди на эту игру нельзя присоединиться.');
      }
      if (booking.waitlist.some(({ userId }) => userId === SELF)) return;
      if (seatsLeft(booking) !== 0) throw new Error('В игре есть свободное место. Подай заявку.');
      if (hasPersonalOverlap(db, booking, SELF)) throw new Error('У тебя уже есть игра в это время.');
      if (request) booking.requests = booking.requests.filter(({ userId }) => userId !== SELF);
      booking.waitlist.push({ userId: SELF });
      return;
    }
    case 'leaveWaitlist': {
      const booking = db.bookings.find(({ id }) => id === data.bookingId);
      if (booking) booking.waitlist = booking.waitlist.filter(({ userId }) => userId !== SELF);
      return;
    }
    case 'confirmWaitlist': {
      const booking = requireBooking(db, data.bookingId);
      if ((data.revision ?? 0) !== (booking.revision ?? 0)) throw new Error('Время игры изменилось. Обнови предложение.');
      if (booking.requests.some(({ userId, status }) => userId === SELF && status === 'accepted')) return;
      requireAudience(db, booking);
      requireUpcoming(booking, now);
      if (!booking.waitlist.some(({ userId, expiresAt }) => userId === SELF && expiresAt > now)) {
        throw new Error('Предложение места больше недоступно.');
      }
      booking.waitlist = booking.waitlist.filter(({ userId }) => userId !== SELF);
      createRequest(db, booking, SELF, 'accepted');
      return;
    }
    case 'leaveGame': {
      const booking = requireBooking(db, data.bookingId);
      requireUpcoming(booking, now);
      if (booking.hostId === SELF) throw new Error('Организатор может отменить игру.');
      booking.requests = booking.requests.filter(({ userId, status }) => userId !== SELF || status !== 'accepted');
      booking.confirmations = (booking.confirmations ?? []).filter((id) => id !== SELF);
      return;
    }
    case 'reviewJoin': {
      const booking = db.bookings.find(({ requests }) => requests.some(({ id }) => id === data.requestId));
      if (!booking || booking.hostId !== SELF) throw new Error('Заявка больше недоступна.');
      requireUpcoming(booking, now);
      const request = booking.requests.find(({ id }) => id === data.requestId);
      if (request.status !== 'pending') return;
      if (typeof data.accept !== 'boolean') throw new Error('Выбери ответ на заявку.');
      if (data.accept && seatsLeft(booking) === 0) throw new Error('Свободных мест в игре нет.');
      if (data.accept && hasPersonalOverlap(db, booking, request.userId)) throw new Error('У игрока уже есть игра в это время.');
      if (data.accept) requireAudience(db, booking, request.userId);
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
      if (data.showSportsProgress !== undefined && typeof data.showSportsProgress !== 'boolean') throw new Error('Проверь видимость прогресса.');
      let skills;
      if (data.sportsSkills !== undefined) {
        let raw = data.sportsSkills;
        try { if (typeof raw === 'string') raw = JSON.parse(raw); } catch { raw = null; }
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Проверь уровни по видам спорта.');
        const sports = new Set(VENUES.map(({ sport }) => sport));
        for (const [sport, skill] of Object.entries(raw)) {
          if (!sports.has(sport) || !SKILL_LEVELS.some(({ id }) => id === skill) || skill === 'any') {
            throw new Error('Выбери допустимый уровень для каждого вида спорта.');
          }
        }
        skills = sportsSkills(raw);
      }
      if (data.team !== undefined) db.profile.team = data.team;
      if (skills !== undefined) db.profile.sportsSkills = skills;
      if (data.notificationMode !== undefined && !['all', 'important', 'none'].includes(data.notificationMode)) throw new Error('Выбери режим рассылки.');
      const mode = data.notificationMode ?? (data.reminders === undefined ? undefined : data.reminders ? 'all' : 'none');
      if (mode !== undefined) { db.profile.notificationMode = mode; db.profile.reminders = mode !== 'none'; }
      if (data.showSportsProgress !== undefined) db.profile.showSportsProgress = data.showSportsProgress;
      return;
    }
    default:
      throw new Error('Действие не поддерживается.');
  }
}

export function resetDemo() {
  saveDemo(seedDemo(today()));
}

export function demoRequest({ date, action, data = {} } = {}) {
  const now = Date.now();
  const currentDate = today(now);
  date ??= currentDate;
  if (!isDateKey(date) || date > moveDate(currentDate, 14) || (action === 'book' && date < currentDate)) {
    throw new Error('Выбери день в пределах двух недель.');
  }
  const db = loadDemo(currentDate);
  if (refreshWaitlists(db, now)) saveDemo(db);
  if (refreshWatches(db, now)) saveDemo(db);
  if (action) {
    mutate(db, date, action, data, now);
    refreshWaitlists(db, now);
    refreshWatches(db, now);
    saveDemo(db);
  }
  return readState(db, date, currentDate, now);
}
