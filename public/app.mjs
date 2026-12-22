import { telegramSession } from './telegram-session.mjs';
import { animateDialog, playMotion, createStreakTracker, showStreakGrowth, mountMicroInteractions } from './motion.mjs';
import { SKILL_RANKS, SKILL_TITLES, SPORT_SKILL_HINTS, skillChevrons } from './sport-skills.mjs';
import { mountTelegramFullscreen } from './telegram-fullscreen.mjs';
import { mountDateTimeControls, durationPickerMarkup } from './date-time-controls.mjs';
import { mountScheduleDrawer } from './schedule-drawer.mjs';
import { mountBookingWeather } from './weather-ui.mjs';
import { drawSatelliteCampus } from './campus-satellite.mjs';
import { drawSchematicCampus } from './campus-schematic.mjs';
import { MAP_CENTER, MAP_WORLD_SCALE, SATELLITE_HEIGHT, SATELLITE_WIDTH, pins, pinOffsets, overviewWidth } from './campus.mjs';
import { demoBooking, demoPlayerProfile, demoRequest, demoWatch, resetDemo } from './demo.mjs';
import { ACHIEVEMENTS, BOOKING_EXTENSION_MINUTES, CLOSE_MINUTE, GAME_FORMATS, MAX_ACTIVE_BOOKINGS, MAX_VENUE_WATCHES, MINUTE_MS, OPEN_MINUTE, SKILL_LEVELS, SPORTS, TEAMS, TIME_ZONE, VENUES, bookingDurationLimit, bookingPreferences, findWatchWindow, gameFormatName, isDateKey, moveDate, skillLevelName, sportsSkills, timeAt, today } from './domain.mjs';
import { mountGameSearch } from './search.mjs';
import { drawProgressWheel } from './progress-wheel.mjs';
import { clampMapWidth, mountMapGestures, zoomAround } from './map-gestures.mjs';
import { pendingNotifications } from './notifications.mjs';
import { syncTelegramMapGestures } from './telegram-gestures.mjs';

const offlineDemo = document.documentElement.hasAttribute('data-offline-demo');
let telegram = offlineDemo ? undefined : window.Telegram?.WebApp;
let { initData, isDemo, startParam } = offlineDemo ? telegramSession()
  : telegramSession(telegram, location.hash, window.TelegramWebviewProxy);
const venueIcons = Object.fromEntries(VENUES.map((place) => [place.id, place.icon]));
const tabNames = ['map', 'mine', 'friends', 'notifications', 'profile', 'settings'];
const $ = (id) => document.getElementById(id);
const appDialog = $('dialog');
const usageDialog = $('usage-dialog');
const schedule = $('schedule-card');
let scheduleDrawer = null;
const sheetBackground = document.querySelectorAll('[data-sheet-background]');
const weekday = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', timeZone: 'UTC' });
const shortDay = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const moscowTime = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE });
const toDate = (value) => new Date(`${value}T12:00:00Z`);
const minuteText = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const intervalText = ({ startMinute, endMinute }) => `${minuteText(startMinute)}–${minuteText(endMinute)}`;
const startsAt = ({ date, startMinute }) => timeAt(date, startMinute);
const endsAt = ({ date, endMinute }) => timeAt(date, endMinute);
const venueFor = (id) => VENUES.find((venue) => venue.id === id);
const teamFor = (id) => TEAMS.find((team) => team.id === id);
const telegramHandle = (person) => person?.username ? `@${person.username}` : '';
const requiresProfile = () => !isDemo && state.profile?.profileComplete === false;
const blank = { profile: null, bookings: [], friends: [], friendGames: [], requests: [], mine: [], waitlist: [], watches: [], achievements: [], achievementStats: {} };

let date = isDemo ? moveDate(today(), 1) : today();
let venue = VENUES[0];
let tab = 'map';
let state = blank;
let stateDate = null;
let loadNumber = 0;
let pending = false;
let dialogState = null;
let toastTimer;
let gameRefreshTimer;
let scheduleTarget;
let promptedForProfile = false;
let profileRequestNumber = 0;
let gameRequestNumber = 0;
let invitationLoading = false;
let pendingInvitationId = invitationFromUrl();
let previousNotificationCount = null, pendingStreakCelebration = null;
let streakStorage;
let usageResources;
let usagePrefetch;
let refreshUsageOnOpen;
try { streakStorage = window.localStorage; } catch {}
const streakTracker = createStreakTracker({storage:streakStorage,onIncrease:weeks => {
  pendingStreakCelebration = weeks;
  requestAnimationFrame(flushStreakCelebration);
}});

let botWriteAccess = Boolean(telegram?.initDataUnsafe?.user?.allows_write_to_pm);

function connectTelegram() {
  telegram?.ready?.();
  if (!telegram || isDemo) return;
  mountTelegramFullscreen(telegram, document.documentElement, () => requestAnimationFrame(queueMapResize));
  syncTelegramMapGestures(telegram, tab === 'map');
  telegram?.setHeaderColor?.('#142019');
  telegram?.setBackgroundColor?.('#142019');
  telegram?.BackButton?.onClick?.(() => {
    if (usageDialog.open) usageDialog.close();
    else if (appDialog.open) appDialog.close();
    else if ($('finder-dialog').open) $('finder-dialog').close();
    else if (document.body.classList.contains('schedule-open')) closeSchedule();
    else setTab('map');
  });
  telegram?.MainButton?.onClick?.(() => {
    if (!appDialog.open || !dialogState?.bookingForm || pending) return;
    ($('booking-time-form') ?? $('reschedule-time-form'))?.requestSubmit();
  });
  resetBackButton();
  syncTelegramSubmit();
}

function syncTelegramSubmit() {
  const button = telegram?.MainButton;
  const show = !isDemo && appDialog.open && dialogState?.bookingForm && typeof button?.show === 'function';
  appDialog.classList.toggle('has-telegram-submit', Boolean(show));
  try {
    if (!show) { button?.hide?.(); return; }
    button.setText?.(dialogState.rescheduleId ? 'Перенести игру' : 'Забронировать');
    button.show();
    const form = $('booking-time-form') ?? $('reschedule-time-form');
    if (pending || form?.dataset.timeInvalid === 'true') { button.disable?.(); if (pending) button.showProgress?.(); else button.hideProgress?.(); }
    else { button.hideProgress?.(); button.enable?.(); }
  } catch { appDialog.classList.remove('has-telegram-submit'); }
}

function esc(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function icon(name) {
  return `<span class="icon" aria-hidden="true">${name}</span>`;
}

function initials(name) {
  return name?.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]?.toUpperCase()).join('') || '•';
}

function avatarMarkup(person) {
  const photo = person?.photo;
  const image = typeof photo === 'string' && photo.startsWith('https://')
    ? `<img src="${esc(photo)}" alt="" referrerpolicy="no-referrer">` : '';
  return `<span>${esc(initials(person?.name?.replace(/^@/, '')))}</span>${image}`;
}

function personMarkup(person, label) {
  if (!person) return '';
  const team = teamFor(person.team);
  const color = team?.color ?? '#657f6c';
  const display = person.name || telegramHandle(person);
  const handle = telegramHandle(person);
  const details = [handle !== display ? handle : '', label, team?.name].filter(Boolean).join(' · ');
  return `<button class="person profile-link" type="button" data-action="player-profile" data-id="${esc(person.id)}" aria-label="Открыть профиль ${esc(display)}"><span class="avatar" style="--team:${color}">${avatarMarkup(person)}</span><span class="person-body"><b>${esc(display)}</b>${details ? `<small>${esc(details)}</small>` : ''}</span></button>`;
}

function plural(number, words) {
  const remainder = number % 100;
  if (remainder >= 11 && remainder <= 14) return words[2];
  const digit = number % 10;
  return digit === 1 ? words[0] : digit > 1 && digit < 5 ? words[1] : words[2];
}

function dateTitle(day) {
  if (day === today()) return 'Сегодня';
  if (day === moveDate(today(), 1)) return 'Завтра';
  return weekday.format(toDate(day));
}

function dateLine(booking) {
  return `${longDate.format(toDate(booking.date))} · ${intervalText(booking)}`;
}

function seatsLeft(booking) {
  if (Object.hasOwn(booking, 'seatsLeft')) return booking.seatsLeft;
  return Number.isInteger(booking.maxParticipants) && Number.isInteger(booking.participantCount)
    ? Math.max(0, booking.maxParticipants - booking.participantCount)
    : null;
}

function placesText(booking) {
  const left = seatsLeft(booking);
  if (left === null) return '';
  if (left === 0) return 'Мест нет';
  return `${left} ${plural(left, ['свободное место', 'свободных места', 'свободных мест'])}`;
}

function invitationFromUrl() {
  const params = new URLSearchParams(location.search);
  const start = startParam || params.get('tgWebAppStartParam') || '';
  const watchId = /^free_([a-z0-9_-]{1,64})$/i.exec(start)?.[1] || params.get('watch');
  if (watchId && /^[a-z0-9_-]{1,64}$/i.test(watchId)) return `free_${watchId}`;
  const id = /^game_([a-z0-9_-]{1,64})$/i.exec(start)?.[1] || params.get('game') || params.get('booking');
  return /^[a-z0-9_-]{1,64}$/i.test(id ?? '') ? id : null;
}

function gameById(id) {
  return [...state.mine, ...state.bookings, ...(state.friendGames ?? [])].find((game) => game.id === id);
}

function audienceText(booking) {
  return booking.audience === 'friends' ? 'Для друзей организатора' : 'Для всех';
}

function formatText(booking) {
  return `${gameFormatName(booking?.gameFormat)} · ${skillLevelName(booking?.skillLevel ?? 'any', true, venueFor(booking?.venueId)?.sport)}`;
}

function formatBadges(booking, showAny = false) {
  if (!showAny && (!booking?.skillLevel || booking.skillLevel === 'any') && (!booking?.gameFormat || booking.gameFormat === 'casual')) return '';
  return `<span class="game-format">${esc(gameFormatName(booking?.gameFormat))}</span><span class="game-skill">${esc(skillLevelName(booking?.skillLevel ?? 'any', true, venueFor(booking?.venueId)?.sport))}</span>`;
}

function liveHostActions(booking) {
  const now = Date.now();
  if (booking.relation !== 'mine' || startsAt(booking) > now || endsAt(booking) <= now) return '';
  const finish = now - startsAt(booking) >= MINUTE_MS
    ? `<button class="secondary" type="button" data-action="ask-finish" data-id="${esc(booking.id)}">Закончили раньше</button>` : '';
  const extend = !booking.extendedAt && endsAt(booking) - now <= 15 * MINUTE_MS && booking.endMinute + BOOKING_EXTENSION_MINUTES <= CLOSE_MINUTE && booking.endMinute + BOOKING_EXTENSION_MINUTES - booking.startMinute <= bookingDurationLimit(booking.venueId)
    ? `<button class="secondary" type="button" data-action="ask-extend" data-id="${esc(booking.id)}">Продлить на ${BOOKING_EXTENSION_MINUTES} мин</button>` : '';
  return finish + extend;
}

function confirmationMarkup(booking) {
  if (booking.visibility !== 'open' || startsAt(booking) <= Date.now()
    || (booking.relation !== 'mine' && booking.myRequest !== 'accepted')) return '';
  const minimum = booking.minParticipants ?? 1;
  const confirmed = booking.confirmedCount ?? 0;
  return `<div class="game-confirmation ${confirmed < minimum ? 'needs-players' : 'is-ready'}">
    <strong>${confirmed < minimum ? `Ждём подтверждений: ${confirmed} из ${minimum}` : `Состав подтверждён · ${confirmed}`}</strong>
    <p>В игре ${booking.participantCount ?? 1}. Нужно минимум ${minimum}, включая организатора. Молчание не отменяет игру.</p>
    ${booking.revision > 0 && booking.myConfirmation !== 'yes' ? '<p>Время игры изменилось. Подтверди участие заново.</p>' : ''}
    <div class="dialog-actions">${booking.myConfirmation === 'yes'
      ? '<span class="confirmed-label">Ты подтвердил участие</span>'
      : `<button type="button" class="secondary" data-action="confirm-attendance" data-id="${esc(booking.id)}" data-revision="${booking.revision ?? 0}">Буду</button>`}
      ${booking.relation === 'mine' ? '' : `<button type="button" class="secondary" data-action="ask-decline-attendance" data-id="${esc(booking.id)}" data-revision="${booking.revision ?? 0}">Не смогу</button>`}</div>
  </div>`;
}

function bookingDisplay(booking) {
  if (!booking.id) return ['free', 'Свободно', '', 'add'];
  const places = booking.visibility === 'open' ? placesText(booking) : '';
  if (booking.relation === 'mine') {
    return ['mine', 'Твоя бронь', places || (booking.visibility === 'open' ? 'Открытая игра' : 'Закрытая игра'), 'check'];
  }
  if (booking.visibility === 'closed') return ['closed', 'Закрытая бронь', 'Занято', 'lock'];
  const label = booking.relation === 'friend' ? 'Бронь друга' : 'Открытая игра';
  const requestStatus = {
    pending: 'Заявка отправлена', accepted: 'Ты в игре', declined: 'Заявка отклонена',
  }[booking.myRequest];
  const description = waitlistStatus(booking) ?? requestStatus ?? [telegramHandle(booking.host) || booking.host?.name, places].filter(Boolean).join(' · ');
  return [booking.relation === 'friend' ? 'friend' : 'open', label, description, 'chevron_right'];
}

function waitlistStatus(booking) {
  if (booking.myWaitlist?.status === 'waiting') return 'Ты в листе ожидания';
  if (booking.myWaitlist?.status !== 'offered') return null;
  return booking.myWaitlist.expiresAt > Date.now() ? 'Место свободно для тебя' : 'Время подтверждения вышло';
}

function waitlistActions(booking) {
  const id = esc(booking.id);
  const offered = booking.myWaitlist.status === 'offered' && booking.myWaitlist.expiresAt > Date.now();
  const exit = `<button class="quiet-button" type="button" data-action="leave-waitlist" data-id="${id}">${offered ? 'Пропустить' : 'Выйти из очереди'}</button>`;
  return offered
    ? `<button class="action" type="button" data-action="confirm-waitlist" data-id="${id}" data-revision="${booking.revision ?? 0}">Подтвердить участие</button>${exit}`
    : exit;
}

function dayTimeline(now = Date.now()) {
  const bookings = state.bookings
    .filter((booking) => booking.venueId === venue.id)
    .sort((a, b) => a.startMinute - b.startMinute);
  const nextMinute = Math.floor((now - timeAt(date, 0)) / MINUTE_MS) + 1;
  let cursor = Math.max(OPEN_MINUTE, nextMinute);
  const timeline = [];
  for (const booking of bookings) {
    if (cursor < booking.startMinute) timeline.push({ startMinute: cursor, endMinute: booking.startMinute });
    timeline.push(booking);
    cursor = Math.max(cursor, booking.endMinute);
  }
  if (cursor < CLOSE_MINUTE) timeline.push({ startMinute: cursor, endMinute: CLOSE_MINUTE });
  return timeline;
}

function renderProfile() {
  const profile = state.profile;
  if (!profile) return;
  const team = teamFor(profile.team);
  const avatar = $('profile-avatar');
  const photo = avatarMarkup(profile);
  if (avatar.innerHTML !== photo) avatar.innerHTML = photo;
  avatar.style.setProperty('--team', team?.color ?? '#9db29c');
  $('profile-name').textContent = profile.name || telegramHandle(profile);
  $('profile').setAttribute('aria-label', `Профиль ${profile.name || telegramHandle(profile)}`);
  $('profile-team').textContent = [telegramHandle(profile) !== profile.name ? telegramHandle(profile) : '', team?.name ?? 'Летово'].filter(Boolean).join(' · ');
  $('streak-count').textContent = profile.streak;
  $('streak-unit').textContent = plural(profile.streak, ['неделя', 'недели', 'недель']);
  streakTracker.update(profile.id, profile.streak);
  const count = pendingNotifications(state).length;
  $('notifications-count').hidden = !count;
  $('notifications-count').textContent = count > 99 ? '99+' : String(count);
  if (previousNotificationCount !== null && count > previousNotificationCount) playMotion($('notifications-count'),'badge',[{transform:'scale(.7)'},{transform:'scale(1.2)'},{transform:'scale(1)'}],{duration:320});
  previousNotificationCount = count;
  $('notifications-button').setAttribute('aria-label', count ? `Уведомления · ждут ответа: ${count}` : 'Уведомления');
}

function renderMap() {
  for (const control of document.querySelectorAll('[data-venue]')) {
    const selected = !schedule.hidden && control.dataset.venue === venue.id;
    control.classList.toggle('is-selected', selected);
    control.setAttribute('aria-pressed', String(selected));
  }
}

function renderNextGame() {
  const container = $('next-game');
  const now = Date.now();
  const next = state.mine.filter((booking) => endsAt(booking) > now).sort((a, b) => startsAt(a) - startsAt(b))[0];
  container.hidden = !next;
  if (!next) return;
  const place = venueFor(next.venueId);
  let playerCount = '';
  if (next.visibility === 'open' && Number.isInteger(next.participantCount)) {
    playerCount = next.maxParticipants == null
      ? ` · ${next.participantCount} ${plural(next.participantCount, ['участник', 'участника', 'участников'])}`
      : ` · ${next.participantCount} из ${next.maxParticipants} участников`;
  }
  const title = startsAt(next) <= now ? 'Игра уже идёт' : 'Ближайшая игра';
  const near = next.date === today() || next.date === moveDate(today(), 1);
  const when = near ? dateTitle(next.date) : longDate.format(toDate(next.date));
  const markup = `<span class="venue-emblem">${icon(venueIcons[place.id])}</span>
    <div class="next-game-details"><h2>${title}</h2><strong>${esc(place.shortName)}</strong><p>${when} · ${intervalText(next)}<span class="next-game-players">${playerCount}</span></p></div>
    <button type="button" class="secondary" data-action="show-next-game" data-id="${esc(next.id)}">${icon('map')}<span>На карте</span></button>`;
  if (container.innerHTML !== markup) {
    const restoreFocus = container.contains(document.activeElement);
    container.innerHTML = markup;
    if (restoreFocus) container.querySelector('button').focus({ preventScroll: true });
  }
}

function renderSchedule({ reset = false } = {}) {
  const list = $('slots');
  const previousScroll = list.scrollTop;
  $('schedule-title').textContent = venue.name;
  $('venue-detail').textContent = venue.detail;
  $('venue-emblem').innerHTML = icon(venueIcons[venue.id]);
  $('date-title').textContent = dateTitle(date);
  $('date-long').textContent = longDate.format(toDate(date));
  const min = today();
  const max = moveDate(min, 14);
  $('schedule-calendar').min = min; $('schedule-calendar').max = max; $('schedule-calendar').value = date;
  document.querySelector('[data-action="day-before"]').disabled = date <= min;
  document.querySelector('[data-action="day-after"]').disabled = date >= max;
  const offset = Math.max(0, Math.min(8, Math.round((toDate(date) - toDate(min)) / 86400000) - 3));
  const dateStrip = $('date-strip');
  const focusedDate = dateStrip.contains(document.activeElement) ? document.activeElement.dataset.date : null;
  const datesMarkup = Array.from({ length: 7 }, (_, index) => {
    const day = moveDate(min, offset + index);
    const relative = dateTitle(day);
    return `<button type="button" class="date-chip" data-date="${day}" ${day === date ? 'aria-current="date"' : ''} aria-label="${relative}, ${longDate.format(toDate(day))}"><span>${shortDay.format(toDate(day))}</span><strong>${toDate(day).getUTCDate()}</strong></button>`;
  }).join('');
  if (dateStrip.dataset.selected !== date || dateStrip.dataset.first !== min) {
    dateStrip.innerHTML = datesMarkup;
    dateStrip.dataset.selected = date;
    dateStrip.dataset.first = min;
    if (focusedDate) dateStrip.querySelector(`[data-date="${focusedDate}"]`)?.focus({ preventScroll: true });
  }

  if (stateDate !== date || !state.profile) {
    list.innerHTML = $('error-bar').hidden
      ? '<p class="slot-placeholder">Загружаем расписание…</p>'
      : '<p class="slot-placeholder">Расписание недоступно.</p><button type="button" class="action" data-action="retry">Обновить</button>';
    $('slot-count').textContent = '';
    $('range-book').disabled = true;
    return;
  }
  const now = Date.now();
  const timeline = dayTimeline(now);
  const free = timeline.filter((item) => !item.id).length;
  $('slot-count').textContent = free
    ? `${free} ${plural(free, ['свободный период', 'свободных периода', 'свободных периодов'])}`
    : 'Нет свободного времени';
  $('range-book').disabled = free === 0;
  const markup = timeline.map((item) => {
    const [status, title, description, mark] = bookingDisplay(item);
    const ended = timeAt(date, item.endMinute) <= now;
    const target = item.id ? `data-booking-id="${esc(item.id)}"` : `data-free-end="${item.endMinute}"`;
    const markup = `<span class="schedule-interval"><b>${intervalText(item)}</b></span>
      <span class="schedule-item"><b>${title}</b>${description ? `<small>${esc(description)}</small>` : ''}</span>
      <span class="circle">${icon(mark)}</span>`;
    const classes = `slot ${status}${ended ? ' ended' : ''}`;
    return status === 'closed'
      ? `<div class="${classes}" data-ended="${ended}">${markup}</div>`
      : `<button class="${classes}" type="button" ${target} data-ended="${ended}">${markup}</button>`;
  }).join('') || '<p class="slot-placeholder">На сегодня больше нет времени для брони.</p>';
  if (list.innerHTML !== markup) {
    const active = document.activeElement;
    const focused = list.contains(active) ? active.dataset : null;
    list.innerHTML = markup;
    if (focused) [...list.querySelectorAll('button')].find((button) => focused.bookingId
      ? focused.bookingId === button.dataset.bookingId
      : focused.freeEnd === button.dataset.freeEnd)?.focus({ preventScroll: true });
  }
  if (reset) {
    const first = list.querySelector('[data-ended="false"]');
    list.scrollTop = first?.offsetTop ?? 0;
  } else {
    list.scrollTop = previousScroll;
  }
}

function renderMine() {
  const incoming = state.requests.map((request) => `<div class="row request-row">${personMarkup(request.person, `${venueFor(request.venueId).name} · ${dateLine(request)}`)}
      <span class="row-actions"><button class="secondary" data-action="reject-join" data-id="${esc(request.id)}">Отклонить</button><button class="action" data-action="accept-join" data-id="${esc(request.id)}">Принять</button></span></div>`).join('');
  const now = Date.now();
  const upcoming = state.mine.filter((booking) => endsAt(booking) > now).sort((a, b) => startsAt(a) - startsAt(b));
  const past = state.mine.filter((booking) => endsAt(booking) <= now).sort((a, b) => endsAt(b) - endsAt(a));
  const visits = (list) => list.map((booking) => {
    const place = venueFor(booking.venueId);
    const started = startsAt(booking) <= now;
    const ended = endsAt(booking) <= now;
    const label = booking.relation === 'mine'
      ? (booking.visibility === 'closed' ? 'Закрытая бронь' : 'Твоя открытая игра')
      : `Организатор · ${telegramHandle(booking.host) || booking.host?.name || 'Участник'}`;
    const actions = booking.played
      ? '<span class="played-label">Сыграно</span>'
      : ended ? `<button class="action" data-action="played" data-id="${esc(booking.id)}">Отметить игру</button>`
        : started ? liveHostActions(booking)
          : booking.relation === 'mine'
            ? `<button class="danger" data-action="ask-cancel" data-id="${esc(booking.id)}">Отменить бронь</button>`
            : `<button class="danger" data-action="ask-leave-game" data-id="${esc(booking.id)}">Выйти из игры</button>`;
    const repeat = booking.relation === 'mine' ? `<button class="secondary" data-action="repeat-booking" data-id="${esc(booking.id)}">Повторить игру</button>` : '';
    const current = started && !ended ? '<span class="booking-current">Идёт сейчас</span>' : '';
    const invite = !offlineDemo && !started && booking.visibility === 'open' ? `<button type="button" class="secondary" data-action="share-game" data-id="${esc(booking.id)}">Позвать друзей</button>` : '';
    const details = !ended ? `<button type="button" class="secondary" data-action="open-game" data-id="${esc(booking.id)}">Подробнее</button>` : '';
    const move = !started && booking.relation === 'mine' ? `<button type="button" class="secondary" data-action="reschedule-game" data-id="${esc(booking.id)}">Перенести</button>` : '';
    const finished = booking.finishedAt ? `<small>Завершена раньше · планировали до ${minuteText(booking.originalEndMinute ?? booking.endMinute)}</small>` : '';
    return `<div class="game-visit"><div class="row booking-row"><span class="person"><span class="venue-emblem">${icon(venueIcons[place.id])}</span><span class="person-body"><b>${esc(place.name)}</b><small>${dateLine(booking)}</small><small>${esc(label)}</small><small class="game-format-line">${esc(formatText(booking))}</small>${finished}${current}</span></span><span class="row-actions">${details}${invite}${move}${repeat}${actions}</span></div>${confirmationMarkup(booking)}</div>`;
  }).join('');
  const waitlist = (state.waitlist ?? []).map((booking) => `<article class="waitlist-card${booking.myWaitlist.expiresAt > now ? ' has-offer' : ''}">
    <div><h3>${esc(venueFor(booking.venueId).name)}</h3><p class="hint">${dateLine(booking)}</p></div>
    <p class="waitlist-status">${waitlistStatus(booking)}${waitlistDeadline(booking)}</p>
    <div class="row-actions">${waitlistActions(booking)}</div>
  </article>`).join('');
  const historyOpen = $('past-games')?.open;
  const history = past.length ? `<details id="past-games" class="panel booking-history"${historyOpen ? ' open=""' : ''}>
    <summary><span>Прошедшие игры</span>${icon('chevron_right')}</summary>
    <div class="booking-history-body">${visits(past)}</div>
  </details>` : '';
  const markup = `${waitlist ? `<section class="panel"><h2>Лист ожидания</h2>${waitlist}${waitlistBotButton()}</section>` : ''}
  ${incoming ? `<section class="panel"><h2>Хотят сыграть с тобой</h2>${incoming}</section>` : ''}
  <section class="panel"><div class="row"><h2>Предстоящие игры</h2><span class="booking-limit-count">${activeBookingCount()} / ${MAX_ACTIVE_BOOKINGS} броней</span></div>
    <p class="hint">Можно держать до трёх своих броней до их завершения.</p>
    ${visits(upcoming) || '<p class="hint">Ближайших игр пока нет.</p><button class="secondary empty-action" type="button" data-action="find-game">Найти игру</button>'}</section>${watchListMarkup()}${history}`;
  const container = $('mine-content');
  if (container.innerHTML !== markup) {
    const active = document.activeElement;
    const focused = container.contains(active) ? active.dataset : null;
    const focusedHistory = active === $('past-games')?.querySelector('summary');
    container.innerHTML = markup;
    if (focusedHistory) $('past-games')?.querySelector('summary').focus({ preventScroll: true });
    else if (focused) [...container.querySelectorAll('button')].find((button) =>
      button.dataset.action === focused.action && button.dataset.id === focused.id
      && button.dataset.tab === focused.tab)?.focus({ preventScroll: true });
  }
}

function waitlistDeadline(booking) {
  if (booking.myWaitlist.expiresAt > Date.now()) return ` · до ${moscowTime.format(booking.myWaitlist.expiresAt)}&nbsp;МСК`;
  return '';
}

function waitlistBotButton() {
  return !isDemo && state.botAvailable && !botWriteAccess
    ? '<button class="quiet-button" type="button" data-action="allow-waitlist-bot">Получать предложения в Telegram</button>' : '';
}

function renderFriends() {
  const games = (state.friendGames ?? []).map((booking) => {
    const place = venueFor(booking.venueId);
    return `<article class="friend-game">
      <div class="friend-game-head"><div><h3>${esc(place.name)}</h3><p>${dateLine(booking)}</p><div class="game-format-badges">${formatBadges(booking, true)}</div></div>${placesText(booking) ? `<small>${placesText(booking)}</small>` : ''}</div>
      <div class="friend-game-actions">${personMarkup(booking.host)}<button class="action" type="button" data-action="join" data-id="${esc(booking.id)}">Подать заявку</button></div>
    </article>`;
  }).join('');
  const friends = state.friends.map((friend) => {
    const id = esc(friend.id);
    let buttons;
    if (friend.status === 'incoming') buttons = `<button class="secondary" data-action="reject-friend" data-id="${id}">Отклонить</button><button class="action" data-action="accept-friend" data-id="${id}">Принять</button>`;
    else buttons = `<button class="secondary" data-action="remove-friend" data-id="${id}">${friend.status === 'outgoing' ? 'Отозвать' : 'Удалить'}</button>`;
    const label = friend.status === 'outgoing' ? 'Запрос отправлен' : friend.status === 'incoming' ? 'Запрос в друзья' : undefined;
    return `<div class="row friend-row">
      <div class="friend-identity">${personMarkup(friend, label)}
        ${friend.status === 'accepted' ? `<button class="pair-streak ${friend.pairStreak?.current ? 'is-active' : ''}" type="button" data-action="pair-streak" data-id="${id}">${icon('local_fire_department')}<span>${friend.pairStreak?.current ?? 0} ${plural(friend.pairStreak?.current ?? 0, ['неделя', 'недели', 'недель'])} вдвоём</span>${friend.pairStreak?.playedThisWeek ? icon('check') : ''}</button>` : ''}
      </div>
      <span class="row-actions">${buttons}</span>
    </div>`;
  }).join('');
  const container = $('friends-content');
  const oldInput = $('friend-form')?.elements.query;
  const focused = document.activeElement === oldInput;
  const markup = `<section class="panel"><h2>Ближайшие игры друзей</h2>
    ${games || '<p class="hint">Пока нет открытых игр друзей, к которым можно присоединиться.</p>'}</section>
  <section class="panel"><h2>Добавить друга</h2><form id="friend-form" class="friend-form">
    <input name="query" maxlength="64" required aria-label="Имя пользователя или ID в Telegram" placeholder="@имя или Telegram ID" spellcheck="false" autocapitalize="none">
    <button class="action" type="submit">${icon('add')} Добавить</button></form>
    <p class="hint">${isDemo ? 'В демо попробуй @demo_player_104.' : 'Друг должен хотя бы раз открыть приложение.'}</p>
  </section><section class="panel"><h2>Список друзей</h2>${friends || '<p class="hint">Здесь появятся друзья и запросы.</p>'}</section>`;
  if (container.innerHTML === markup) return;
  container.innerHTML = markup;
  if (oldInput) {
    const input = $('friend-form').elements.query;
    input.value = oldInput.value;
    if (focused) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(oldInput.selectionStart, oldInput.selectionEnd);
    }
  }
}

function renderNotifications() {
  const items = pendingNotifications(state);
  $('notifications-summary').textContent = items.length
    ? `${items.length} ${plural(items.length, ['действие ждёт', 'действия ждут', 'действий ждут'])} твоего ответа`
    : 'Всё разобрано. Новые запросы появятся здесь.';
  const markup = items.map((item) => {
    let heading, kind, content, actions;
    if (item.type === 'watch') {
      const { offer } = item;
      heading = 'Нашлось свободное время'; kind = 'timer';
      content = `<p class="notification-context">${esc(venueFor(offer.venueId).name)} · ${dateLine(offer)}</p>
        <p class="hint">Перед бронью проверим, свободна ли ещё площадка.</p>`;
      actions = `<button class="action" type="button" data-action="open-watch" data-id="${esc(offer.id)}">Проверить время</button>
        <button class="secondary" type="button" data-action="remove-watch" data-id="${esc(offer.id)}">Убрать</button>`;
    } else if (item.type === 'friend') {
      heading = 'Запрос в друзья'; kind = 'group';
      content = personMarkup(item.person);
      actions = `<button class="action" type="button" data-action="accept-friend" data-id="${esc(item.person.id)}">Принять</button><button class="secondary" type="button" data-action="reject-friend" data-id="${esc(item.person.id)}">Отклонить</button>`;
    } else {
      const game = item.game ?? item.request;
      const id = esc(game.id);
      const title = esc(venueFor(game.venueId).name);
      const context = `<p class="notification-context">${title} · ${dateLine(game)}</p>`;
      if (item.type === 'join') {
        heading = 'Хочет в твою игру'; kind = 'groups';
        content = personMarkup(game.person) + context;
        actions = `<button class="action" type="button" data-action="accept-join" data-id="${id}">Принять</button><button class="secondary" type="button" data-action="reject-join" data-id="${id}">Отклонить</button>`;
      } else if (item.type === 'waitlist') {
        heading = 'Для тебя освободилось место'; kind = 'timer';
        content = `${context}<p class="notification-deadline">Ответь до ${moscowTime.format(game.myWaitlist.expiresAt)} МСК. После этого место предложат следующему.</p>`;
        actions = waitlistActions(game);
      } else if (item.type === 'attendance') {
        heading = game.revision > 0 ? 'Новое время — будешь?' : 'Подтверди участие'; kind = 'event_available';
        content = `${context}<p class="hint">${game.revision > 0 ? 'Игра перенесена. Нужен новый ответ на актуальное время.' : game.relation === 'mine' ? 'Ты организатор. Подтверди, что будешь играть.' : 'Дай организатору знать, что придёшь на игру.'}</p>`;
        actions = `<button class="action" type="button" data-action="confirm-attendance" data-id="${id}" data-revision="${game.revision ?? 0}">Буду</button>${game.relation === 'mine' ? '' : `<button class="secondary" type="button" data-action="ask-decline-attendance" data-id="${id}" data-revision="${game.revision ?? 0}">Не смогу</button>`}`;
      }
      actions += `<button class="quiet-button" type="button" data-action="open-game" data-id="${esc(game.bookingId ?? game.id)}">Подробнее об игре</button>`;
    }
    return `<article class="panel notification-card${item.type === 'waitlist' ? ' notification-urgent' : ''}" data-notification-key="${esc(item.key)}"><h2>${icon(kind)}${heading}</h2>${content}<div class="notification-actions">${actions}</div></article>`;
  }).join('') || `<section class="panel notifications-empty">${icon('check')}<h2>Ответов не ждут</h2><p class="hint">Здесь соберутся заявки на игры, запросы в друзья, подтверждения участия и предложения из листа ожидания.</p><button class="secondary" type="button" data-tab="map">К карте</button></section>`;
  const container = $('notifications-content');
  if (container.innerHTML === markup) return;
  const focused = container.contains(document.activeElement) ? document.activeElement.dataset : null;
  container.innerHTML = markup;
  if (focused) {
    const next = [...container.querySelectorAll('button')].find((button) => button.dataset.action === focused.action && button.dataset.id === focused.id)
      ?? container.querySelector('button');
    next?.focus({ preventScroll: true });
  }
}

function renderProfilePage() {
  const profile = state.profile;
  if (!profile) return;
  const hasTeam = Boolean(teamFor(profile.team));
  const choices = TEAMS.map((team) => `<button type="button" data-action="team" data-id="${team.id}" aria-pressed="${profile.team === team.id}"><i style="--color:${team.color}"></i>${team.name}</button>`);
  $('profile-content').innerHTML = `<section class="panel">
    <h2>Личные данные</h2>
    <div class="row">
      ${personMarkup(profile, profile.username || isDemo ? '' : `Telegram ID · ${profile.id}`)}
      <button class="secondary profile-edit" type="button" data-action="edit-profile">${profile.profileComplete ? 'Изменить имя' : 'Указать имя'}</button>
    </div>
  </section><section class="panel">
    <h2>Команды Летово</h2>
    <p class="hint">Укажи свою команду. Её название и цвет рамки будут видны в профиле и открытых играх.</p>
    <div class="team-options">${choices.join('')}<button type="button" data-action="team" data-id="" aria-pressed="${!hasTeam}">Без команды</button></div>
  </section>${sportsSkillsPanel()}${sportsProgressPanel()}${achievementsPanel()}`;
  if (state.sportsProgress) drawProgressWheel($('sports-wheel-summary'), state.sportsProgress);
}

function renderSettings() {
  const usageLink = $('usage-settings');
  usageLink.hidden = state.canViewUsage !== true;
  if (!usageLink.hidden) {
    usageLink.href = '/dashboard' + location.hash;
    preloadUsageDashboard();
  }
  const profile = state.profile;
  if (!profile) return;
  const mapStyle = $('map-pan').closest('.map-card').dataset.mapStyle ?? 'satellite';
  const notificationMode = profile.notificationMode ?? (profile.reminders ? 'all' : 'none');
  const unavailable = !isDemo && state.botAvailable === false;
  const deliveryHint = isDemo ? 'Демо. Сообщения не отправляются.'
    : unavailable ? 'Бот временно недоступен. Заявки и свободное время можно проверить под колокольчиком.'
    : state.remindersAvailable === false ? 'Бот отвечает на сообщения. Автоматические напоминания пока отключены.'
    : 'Бот отвечает на твои сообщения при любом режиме. Настройка относится к рассылке.';
  const notificationModes = [
    ['all', 'Всё', 'Заявки, ответы, напоминания, изменения игр и приглашения на повторные игры.'],
    ['important', 'Только важное', 'Заявки, ответы, напоминания и изменения твоих игр. Без приглашений.'],
    ['none', 'Ничего', 'Бот не присылает рассылку. Уведомления в приложении остаются.'],
  ];
  $('settings-content').innerHTML = `<section class="panel map-settings" aria-labelledby="map-style-title">
    <h2 id="map-style-title">Вид карты</h2>
    <div class="map-view-switch" role="group" aria-labelledby="map-style-title">
      <button type="button" data-action="map-style" data-id="satellite" aria-pressed="${mapStyle === 'satellite'}">Спутник</button>
      <button type="button" data-action="map-style" data-id="schematic" aria-pressed="${mapStyle === 'schematic'}">Схема</button>
    </div>
  </section><section class="panel">
    <h2 id="notification-mode-title">Рассылка в Telegram</h2>
    <div class="notification-modes" role="group" aria-labelledby="notification-mode-title">${notificationModes.map(([id, title, hint]) => `<button class="notification-mode" type="button" data-action="notification-mode" data-id="${id}" aria-pressed="${notificationMode === id}" ${unavailable && id !== 'none' ? 'disabled' : ''}><span class="notification-radio" aria-hidden="true"></span><span><strong>${title}</strong><small>${hint}</small></span></button>`).join('')}</div>
    <p class="hint">${deliveryHint}</p>
  </section>
  ${isDemo ? `<section class="panel"><h2>Демоверсия</h2>
    <p class="hint">Брони и изменения профиля остаются в этом браузере. Можно заново заполнить расписание примерами на ближайшие дни.</p>
    <button class="secondary" data-action="ask-reset-demo">Начать заново</button></section>` : ''}
  ${isDemo && !offlineDemo ? '<a class="action telegram-launch" href="https://t.me/LetovoFitBot?startapp">Открыть в Telegram</a>' : ''}`;
}

function preloadUsageDashboard() {
  if (!usageResources) {
    const readAsset = async path => {
      const response = await fetch(path, { signal: AbortSignal.timeout?.(12_000) });
      if (!response.ok) throw new Error('Dashboard asset unavailable');
      return response.text();
    };
    usageResources = Promise.all([import('./dashboard.mjs'), readAsset('/dashboard.html'), readAsset('/dashboard.css')]);
    usageResources.catch(() => { usageResources = undefined; });
  }
  if (!refreshUsageOnOpen && (!usagePrefetch || Date.now() - usagePrefetch.started > 45_000)) {
    const response = fetch('/api/usage', {
      method: 'POST', signal: AbortSignal.timeout?.(12_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData, days: 7 }),
    });
    response.catch(() => {});
    usagePrefetch = { started: Date.now(), response };
  }
}

async function openUsageDashboard() {
  if (usageDialog.open || state.canViewUsage !== true) return;
  usageDialog.showModal();
  resetBackButton();
  if (refreshUsageOnOpen) { refreshUsageOnOpen(); return; }
  $('usage-loading-text').textContent = 'Загружаем статистику…';
  $('usage-fallback').hidden = true;
  preloadUsageDashboard();
  try {
    const [{ mountUsageDashboard }, markup, css] = await usageResources;
    if (!usageDialog.open || refreshUsageOnOpen) return;
    const page = new DOMParser().parseFromString(markup, 'text/html');
    const content = $('usage-content');
    const header = page.querySelector('header.bar');
    const main = page.querySelector('main#dashboard');
    if (!header || !main) throw new Error('Dashboard markup unavailable');
    const shadow = content.shadowRoot ?? content.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = css;
    shadow.replaceChildren(style, header, main);
    for (const link of shadow.querySelectorAll('[data-map-link]')) {
      link.href = '#usage-settings';
      link.addEventListener('click', event => { event.preventDefault(); usageDialog.close(); });
    }
    const back = shadow.querySelector('.map-link');
    back.textContent = 'К настройкам';
    shadow.querySelector('.brand').setAttribute('aria-label', 'Letovo.Fit, настройки');
    refreshUsageOnOpen = mountUsageDashboard(shadow, { initData, initialResponse: usagePrefetch?.response });
    usagePrefetch = undefined;
    content.hidden = false;
    $('usage-loading').hidden = true;
    back.focus({ preventScroll: true });
  } catch {
    $('usage-loading-text').textContent = 'Не удалось загрузить панель.';
    const fallback = $('usage-fallback');
    fallback.href = $('usage-settings').href;
    fallback.hidden = false;
  }
}

$('usage-settings').addEventListener('click', event => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  void openUsageDashboard();
});
$('usage-close').addEventListener('click', () => usageDialog.close());
usageDialog.addEventListener('close', resetBackButton);

function sportsSkillsPanel() {
  const skills = sportsSkills(state.profile?.sportsSkills);
  return `<section class="panel sports-skills-panel" aria-labelledby="sports-skills-heading">
    <h2 id="sports-skills-heading">Мой уровень в спорте</h2>
    <p class="hint">Нажми на вид спорта, чтобы выбрать свой уровень.</p>
    <div class="sports-level-grid">${SPORTS.map(sport => {
      const rank = SKILL_RANKS[skills[sport.name]];
      return `<button type="button" class="sport-level-tile" data-action="sport-skill-picker" data-sport="${esc(sport.name)}" aria-haspopup="dialog" aria-label="${esc(sport.name)}: ${rank ? `уровень ${rank} из 3` : 'уровень не указан'}">
        <span class="sport-level-tile-top">${icon(sport.icon)}${skillChevrons(rank)}</span><span>${esc(sport.name)}</span></button>`;
    }).join('')}<div class="sport-level-empty" aria-hidden="true"></div></div>
    ${state.profile.showSportsProgress === false ? '<p class="hint">Уровни скрыты от других игроков.</p>' : ''}
  </section>`;
}

function showSportSkillPicker(sportName) {
  const sport = SPORTS.find(item => item.name === sportName);
  if (!sport) return;
  const selected = sportsSkills(state.profile?.sportsSkills)[sport.name] ?? 'any';
  openDialog(`${dialogHead(sport.name)}<p class="dialog-p">Какой уровень тебе ближе? Это твоя оценка для подбора компании, она не влияет на XP.</p>
    <div class="sport-level-options">${Object.entries(SKILL_RANKS).map(([id,rank]) => `<button class="sport-level-option" type="button" data-action="choose-sport-skill" data-sport="${esc(sport.name)}" data-id="${id}" aria-pressed="${selected === id}">
      ${skillChevrons(rank)}<span><strong>${SKILL_TITLES[id]}</strong><small>${SPORT_SKILL_HINTS[sport.name][rank-1]}</small></span><span class="sport-level-choice" aria-hidden="true">${selected === id ? icon('check') : ''}</span></button>`).join('')}</div>
    <button class="quiet-button sport-level-clear" type="button" data-action="choose-sport-skill" data-sport="${esc(sport.name)}" data-id="any">Не указывать уровень</button>
    <p id="dialog-error" class="dialog-error" role="alert" hidden></p>`, {sportSkill:true});

}

function sportsProgressPanel() {
  const progress = state.sportsProgress;
  if (!progress) return '';
  return `<section class="panel sports-summary" aria-labelledby="sport-progress-heading">
    <div class="row"><h2 id="sport-progress-heading">Спортивный прогресс</h2><span class="sport-level">Уровень ${progress.level}</span></div>
    <p class="hint">${progress.totalGames} ${plural(progress.totalGames, ['сыгранная игра', 'сыгранные игры', 'сыгранных игр'])} · ${progress.totalMinutes} минут на площадках</p>
    <canvas class="sports-wheel" id="sports-wheel-summary" aria-label="Колесо баланса по времени занятий" role="img"></canvas>
    <button class="secondary" type="button" data-action="player-profile" data-id="${esc(state.profile.id)}">Прогресс по видам спорта</button>
    <div class="row"><div><h3>Показывать мой прогресс</h3><p class="hint" id="progress-visibility-hint">Другие игроки видят уровни, колесо баланса и достижения.</p></div>
      <button class="toggle" type="button" role="switch" aria-label="Показывать мой прогресс" aria-describedby="progress-visibility-hint" aria-checked="${state.profile.showSportsProgress !== false}" data-action="progress-visibility"></button></div>
  </section>`;
}

function sportProgressCard(sport) {
  return `<article class="sport-progress-card" style="--sport-color:${sport.color}">
    <div class="row"><h3>${icon(sport.icon)}${esc(sport.name)}</h3><span>Уровень ${sport.level}</span></div>
    <p>${sport.games} ${plural(sport.games, ['игра', 'игры', 'игр'])} · ${sport.minutes} мин</p>
    <div class="sport-progress-bar" role="progressbar" aria-label="Прогресс в спорте ${esc(sport.name)}" aria-valuemin="0" aria-valuemax="${sport.levelSize}" aria-valuenow="${sport.levelProgress}">
      <span style="width:${sport.levelProgress / sport.levelSize * 100}%"></span>
    </div>
    <small>${sport.toNextLevel} мин до уровня ${sport.level + 1}</small>
  </article>`;
}

function sportsProfileMarkup(player, progress, achievements) {
  const handle = telegramHandle(player);
  const skills = sportsSkills(player.sportsSkills);
  const team = teamFor(player.team);
  const earnedIds = new Set(achievements.filter((item) => item.earnedAt).map((item) => item.id));
  const earned = ACHIEVEMENTS.filter((item) => earnedIds.has(item.id));
  const title = player.name || handle;
  const favorite = progress?.sports.filter((sport) => sport.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes).slice(0, 2).map((sport) => sport.name).join(' · ');
  return `${dialogHead('Профиль игрока')}
    <div class="sport-profile-hero">
      <span class="profile-avatar" style="--team:${team?.color ?? '#9db294'}">${avatarMarkup(player)}</span>
      <div><h3>${esc(title)}</h3>${handle && handle !== title ? `<p>${esc(handle)}</p>` : ''}${team ? `<small>${esc(team.name)}</small>` : ''}</div>
    </div>
    ${player.progressVisible !== false ? `<div class="profile-sports-skills">${SPORTS.map((sport) => `<span>${icon(sport.icon)}<b>${esc(sport.name)}</b><small>${esc(skills[sport.name] ? skillLevelName(skills[sport.name], false, sport.name) : 'Не указан')}</small></span>`).join('')}</div>` : ''}
    ${progress ? `<section class="sport-profile-stats">
      <div><span>Общий уровень</span><strong>${progress.level}</strong></div>
      <div><span>Сыграно игр</span><strong>${progress.totalGames}</strong></div>
      <div><span>Опыт · XP</span><strong>${progress.xp}</strong></div>
    </section>
    <div class="sport-profile-chart"><h3>Колесо баланса</h3>
      <p>${favorite ? `Чаще всего · ${esc(favorite)}` : 'Пока нет отмеченных игр.'}</p>
      <canvas id="player-sports-wheel" class="sports-wheel" role="img" aria-label="Время в футболе, теннисе, баскетболе, волейболе и на турниках"></canvas>
    </div>
    <p class="dialog-p sport-level-explanation">1 минута сыгранного времени = 1 XP. Новый общий уровень каждые 180 XP, уровень отдельного спорта — каждые 60 XP. До следующего общего уровня ${progress.toNextLevel} XP.</p>
    <div class="sport-progress-grid">${progress.sports.map(sportProgressCard).join('')}</div>
    <section class="public-profile-awards"><h3>Достижения · ${earned.length} из ${ACHIEVEMENTS.length}</h3>
      ${earned.length ? `<div class="public-award-list">${earned.map((item) => `<div>${achievementBadge(item)}<span>${esc(item.name)}</span></div>`).join('')}</div>`
        : '<p class="dialog-p">Первая награда ждёт первой отмеченной игры.</p>'}</section>`
      : '<p class="dialog-p">Игрок скрыл спортивный прогресс.</p>'}`;
}

async function showPlayerProfile(id) {
  const version = ++profileRequestNumber;
  openDialog(`${dialogHead('Профиль игрока')}<p class="dialog-p" role="status">Загружаем профиль…</p>`, { playerId: id, sportsProgress: true });
  try {
    let payload;
    if (isDemo) payload = demoPlayerProfile(id);
    else {
      const response = await fetch('/api/profile', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ userId: id, initData }),
      });
      payload = await response.json();
      if (!response.ok || !payload?.profile) throw new Error(payload?.error ?? 'Не удалось открыть профиль.');
    }
    if (version !== profileRequestNumber || !appDialog.open || dialogState?.playerId !== id) return;
    openDialog(sportsProfileMarkup(payload.profile, payload.sportsProgress, payload.achievements),
      { playerId: id, sportsProgress: true });
    if (payload.sportsProgress) drawProgressWheel($('player-sports-wheel'), payload.sportsProgress);
  } catch (error) {
    if (version !== profileRequestNumber || !appDialog.open || dialogState?.playerId !== id) return;
    openDialog(`${dialogHead('Профиль игрока')}<p class="dialog-error" role="alert">${esc(error.message)}</p>
      <button class="action" type="button" data-action="player-profile" data-id="${esc(id)}">Повторить</button>`, { playerId: id, sportsProgress: true });
  }
}

function achievementItems() {
  return ACHIEVEMENTS.map((definition) => ({
    ...definition,
    ...(state.achievements ?? []).find((item) => item.id === definition.id),
  }));
}

function achievementBadge(achievement) {
  return `<span class="achievement-badge" style="--award-color:${achievement.color}">${icon(achievement.icon)}</span>`;
}

function achievementsPanel() {
  const items = achievementItems();
  const earned = items.filter((item) => item.earnedAt);
  const recent = [...earned].sort((a, b) => b.earnedAt - a.earnedAt).slice(0, 3);
  const stats = state.achievementStats ?? {};
  return `<section class="panel achievements-summary" aria-labelledby="achievements-heading">
    <div class="row"><h2 id="achievements-heading">Достижения</h2><span class="achievement-count">${earned.length} / ${items.length}</span></div>
    <div class="achievement-stats">
      <div><strong>${stats.games ?? 0}</strong><span>сыгранных игр</span></div>
      <div><strong>${stats.minutes ?? 0}</strong><span>минут на площадке</span></div>
      <div><strong>${stats.bestStreak ?? 0}</strong><span>недель · рекорд</span></div>
    </div>
    ${recent.length ? `<div class="recent-achievements">${recent.map((achievement) =>
      `<div>${achievementBadge(achievement)}<span>${esc(achievement.name)}</span></div>`).join('')}</div>`
      : '<p class="hint">Отметь завершённую игру в «Моих бронях», чтобы получить первую награду.</p>'}
    <button class="secondary" type="button" data-action="achievements">${icon('trophy')} Все достижения</button>
  </section>`;
}

function achievementCard(achievement) {
  const earned = Boolean(achievement.earnedAt);
  const current = Math.min(achievement.target, achievement.progress ?? 0);
  const progress = `${current} из ${achievement.target} ${achievement.unit}`;
  const earnedLabel = earned
    ? `<span class="achievement-earned">${icon('check')} Получено ${longDate.format(toDate(today(new Date(achievement.earnedAt))))}</span>`
    : `<span class="achievement-progress-text">${progress}</span>`;
  return `<article class="achievement-card ${earned ? 'is-earned' : 'is-locked'}" style="--award-color:${achievement.color}">
    <div class="achievement-card-head">${achievementBadge(achievement)}<h3>${esc(achievement.name)}</h3></div>
    <p>${esc(achievement.description)}</p>
    <div class="achievement-progress" role="progressbar" aria-label="${esc(achievement.name)}" aria-valuemin="0" aria-valuemax="${achievement.target}" aria-valuenow="${current}" aria-valuetext="${earned ? 'Достижение получено' : progress}">
      <span style="width:${current / achievement.target * 100}%"></span>
    </div>
    ${earnedLabel}
  </article>`;
}

function showAchievements() {
  const items = achievementItems();
  const earnedCount = items.filter((achievement) => achievement.earnedAt).length;
  openDialog(`${dialogHead('Достижения')}
    <p class="dialog-p">${earnedCount} из ${items.length} получено. Засчитываются игры, отмеченные сыгранными после завершения. Полученные награды сохраняются.</p>
    <div class="achievement-grid">${items.map(achievementCard).join('')}</div>`, { achievements: true });
}

function showAchievementUnlock(achievements) {
  const items = achievementItems().filter((item) => achievements.some((achievement) => achievement.id === item.id));
  openDialog(`${dialogHead(items.length === 1 ? 'Новое достижение' : 'Новые достижения')}
    <div class="achievement-grid">${items.map(achievementCard).join('')}</div>
    <button class="action" type="button" data-action="achievements">К коллекции</button>`, { achievements: true });
}

function renderAll(options) {
  renderProfile();
  renderMap();
  renderNextGame();
  renderSchedule(options);
  gameSearch.render();
  if (tab === 'mine') renderMine();
  if (tab === 'friends') renderFriends();
  if (tab === 'notifications') renderNotifications();
  if (tab === 'profile') renderProfilePage();
  if (tab === 'settings') renderSettings();
  scheduleGameRefresh();
  queueMapResize();
}

function scheduleGameRefresh() {
  clearTimeout(gameRefreshTimer);
  const now = Date.now();
  const hasWaitlist = state.waitlist?.length > 0;
  const hasWatches = (state.watches ?? []).some((watch) => watch.status === 'active');
  const refreshInbox = tab === 'notifications' || $('finder-dialog').open;
  const deadlines = (state.waitlist ?? []).map((booking) => booking.myWaitlist.expiresAt);
  for (const watch of state.watches ?? []) if (watch.offer) deadlines.push(timeAt(watch.date, watch.offer.startMinute));
  const gameChanges = state.mine.flatMap((booking) => [startsAt(booking), startsAt(booking) + MINUTE_MS, endsAt(booking) - 15 * MINUTE_MS, endsAt(booking)]);
  const next = Math.min(hasWaitlist || hasWatches || refreshInbox ? now + 30_000 : Infinity, ...[...deadlines, ...gameChanges].filter((time) => time > now));
  if (!Number.isFinite(next)) return;
  gameRefreshTimer = setTimeout(() => {
    if (document.visibilityState !== 'visible') return;
    if ((hasWaitlist || hasWatches || refreshInbox) && !pending) void loadDay();
    else {
      renderProfile();
      renderNextGame();
      if (tab === 'mine' && !pending) renderMine();
      if (tab === 'notifications' && !pending) renderNotifications();
      if (appDialog.open && dialogState?.bookingId && !pending) showBooking(dialogState.bookingId);
      scheduleGameRefresh();
    }
  }, next - now + 200);
}

function message(value) {
  clearTimeout(toastTimer);
  $('toast').textContent = value;
  $('toast').hidden = false;
  playMotion($('toast'),'toast',[{opacity:0,transform:'translate(-50%,10px)'},{opacity:1,transform:'translate(-50%,0)'}],{duration:180});
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3600);
}

function resetBackButton() {
  if (isDemo) return;
  const back = telegram?.BackButton;
  if (usageDialog.open || appDialog.open || $('finder-dialog').open || document.body.classList.contains('schedule-open') || tab !== 'map') back?.show();
  else back?.hide();
}

function setTab(next) {
  if ($('finder-dialog').open) $('finder-dialog').close();
  const changed = next !== tab;
  tab = next;
  if (!isDemo) syncTelegramMapGestures(telegram, tab === 'map');
  closeSchedule(false);
  for (const name of tabNames) $(`view-${name}`).hidden = name !== tab;
  for (const button of document.querySelectorAll('.dock [data-tab], #notifications-button, #profile')) {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (tab === 'mine') renderMine();
  if (tab === 'friends') renderFriends();
  if (tab === 'notifications') {
    renderNotifications();
    if (!pending) void loadDay();
  }
  if (tab === 'profile') renderProfilePage();
  if (tab === 'settings') renderSettings();
  scheduleGameRefresh();
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (changed) playMotion($(`view-${tab}`),'view',[{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],{duration:180});
  queueMapResize();
  resetBackButton();
}

function selectVenue(id, control) {
  const wasOpen = document.body.classList.contains('schedule-open');
  const next = venueFor(id);
  if (!next) return;
  venue = next;
  scheduleDrawer?.reset();
  scheduleTarget = control;
  schedule.hidden = false;
  document.body.classList.add('schedule-open');
  sheetBackground.forEach((element) => { element.inert = true; });
  schedule.setAttribute('role', 'dialog');
  schedule.setAttribute('aria-modal', 'true');
  renderMap();
  revealVenue(id);
  renderSchedule({ reset: true });
  if (!wasOpen) scheduleDrawer?.enter();
  document.querySelector('.close-schedule').focus({ preventScroll: true });
  resetBackButton();
}

let schematicDrawn = false, satelliteDrawn = false;
function setMapStyle(style, save = true) {
  const selected = style === 'schematic' ? 'schematic' : 'satellite';
  if (selected === 'satellite' && !satelliteDrawn) {
    satelliteDrawn = true;
    void drawSatelliteCampus($('campus')).catch(() => {
      satelliteDrawn = false;
      if ($('campus').hidden) return;
      setMapStyle('schematic', false);
      message('Спутник недоступен. Показываем схему кампуса.');
    });
  }
  if (selected === 'schematic' && !schematicDrawn) {
    drawSchematicCampus($('campus-schematic'));
    schematicDrawn = true;
  }
  $('campus').hidden = selected !== 'satellite';
  $('campus-schematic').hidden = selected !== 'schematic';
  $('map-pan').closest('.map-card').dataset.mapStyle = selected;
  document.querySelectorAll('[data-action="map-style"]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.id === selected)));
  $('map-viewport').setAttribute('aria-label', `${selected === 'schematic' ? 'Рисованная' : 'Спутниковая'} карта кампуса. Карту можно сдвигать одним пальцем и масштабировать двумя`);
  if (save) { try { localStorage.setItem('letovo-fit-map-style', selected); } catch {} }
}

function revealVenue(id) {
  const point = pins[id];
  const viewport = $('map-viewport');
  const map = $('map-pan');
  const x = point.x * map.offsetWidth;
  const y = point.y * map.offsetHeight;
  const margin = Math.min(55, viewport.clientWidth / 8);
  if (!mapTouched && map.classList.contains('is-overview')) return;
  if (x < viewport.scrollLeft + margin || x > viewport.scrollLeft + viewport.clientWidth - margin
    || y < viewport.scrollTop + margin || y > viewport.scrollTop + viewport.clientHeight - margin) {
    viewport.scrollTo({
      left: x - viewport.clientWidth / 2,
      top: y - viewport.clientHeight / 2,
      behavior: 'instant',
    });
  }
}

function setMapWidth(width) {
  const map = $('map-pan');
  const viewport = $('map-viewport');
  const minimum = minimumMapWidth();
  width = Math.max(width, minimum);
  map.style.setProperty('--map-width', `${width}px`);
  const overview = width < 1300 || (viewport.clientWidth < 720 && width < minimum + 340);
  const offsets = overview ? pinOffsets(width, viewport.clientWidth, minimum) : {};
  for (const pin of $('pins').children) {
    const { dx, dy } = offsets[pin.dataset.venue] ?? { dx: 0, dy: 0 };
    pin.style.setProperty('--pin-dx', dx + 'px');
    pin.style.setProperty('--pin-dy', dy + 'px');
    pin.style.setProperty('--pin-line', Math.hypot(dx, dy) + 'px');
    pin.style.setProperty('--pin-angle', Math.atan2(-dy, -dx) + 'rad');
    pin.classList.toggle('has-leader', Math.hypot(dx, dy) > 15);
  }
  map.classList.toggle('is-overview', overview);
  map.classList.toggle('is-short', width * .091 + 135 > viewport.clientHeight);
  viewport.classList.toggle('is-overview', width <= minimum + 1);
}

function zoomMap(change, anchor = null) {
  mapTouched = change !== 0;
  const map = $('map-pan');
  const viewport = $('map-viewport');
  const oldWidth = map.offsetWidth;
  const oldHeight = map.offsetHeight;
  const width = clampMapWidth(change === 0 ? minimumMapWidth() : oldWidth + change, minimumMapWidth(), 1600 * MAP_WORLD_SCALE);
  const frame = zoomAround({
    oldWidth,
    oldHeight,
    newWidth: width,
    scrollLeft: viewport.scrollLeft,
    scrollTop: viewport.scrollTop,
    anchorX: anchor?.x ?? viewport.clientWidth / 2,
    anchorY: anchor?.y ?? viewport.clientHeight / 2,
  });
  setMapWidth(width);
  viewport.scrollTo({ left: change === 0 ? width * MAP_CENTER.x - viewport.clientWidth / 2 : frame.left, top: change === 0 ? width * SATELLITE_HEIGHT / SATELLITE_WIDTH * MAP_CENTER.y - viewport.clientHeight / 2 : frame.top, behavior: 'instant' });
}

function minimumMapWidth() {
  const viewport = $('map-viewport');
  return overviewWidth(viewport.clientWidth, viewport.clientHeight);
}

let mapResizeFrame = 0, mapFrameSize = null, mapTouched = false;
function queueMapResize() {
  cancelAnimationFrame(mapResizeFrame);
  mapResizeFrame = requestAnimationFrame(resizeMap);
}

function resizeMap() {
  if ($('view-map').hidden) return;
  const map = $('map-pan');
  const viewport = $('map-viewport');
  const dock = document.querySelector('.dock-wrap');
  const previous = mapFrameSize ?? {width:viewport.clientWidth,height:viewport.clientHeight};
  const oldWidth = map.offsetWidth, oldLeft = viewport.scrollLeft, oldTop = viewport.scrollTop;
  const screenBottom = Math.min(window.innerHeight, window.visualViewport?.height ?? window.innerHeight);
  const bottom = Math.min(screenBottom, dock.getBoundingClientRect().top);
  const top = viewport.getBoundingClientRect().top + window.scrollY;
  const height = Math.max(240, Math.floor(bottom - top - 12));
  viewport.style.setProperty('--map-frame-height', `${height}px`);
  if (!mapTouched) {
    setMapWidth(minimumMapWidth());
    viewport.scrollTo({ left: map.offsetWidth * MAP_CENTER.x - viewport.clientWidth / 2,
      top: map.offsetHeight * MAP_CENTER.y - viewport.clientHeight / 2, behavior: 'instant' });
    mapFrameSize = {width:viewport.clientWidth,height:viewport.clientHeight};
    return;
  }
  setMapWidth(Math.max(map.offsetWidth, minimumMapWidth()));
  const scale = map.offsetWidth / oldWidth;
  if (previous.width !== viewport.clientWidth || previous.height !== viewport.clientHeight || scale !== 1) {
    viewport.scrollTo({left:(oldLeft+previous.width/2)*scale-viewport.clientWidth/2,
      top:(oldTop+previous.height/2)*scale-viewport.clientHeight/2,behavior:'instant'});
  }
  mapFrameSize = {width:viewport.clientWidth,height:viewport.clientHeight};
}

function closeSchedule(restore = true) {
  scheduleDrawer?.reset();
  if (!document.body.classList.contains('schedule-open')) return;
  document.body.classList.remove('schedule-open');
  schedule.hidden = true;
  renderMap();
  sheetBackground.forEach((element) => { element.inert = false; });
  schedule.removeAttribute('role');
  schedule.removeAttribute('aria-modal');
  if (restore) scheduleTarget?.focus({ preventScroll: true });
  resetBackButton();
}

function openDialog(markup, details = null) {
  const alreadyOpen = appDialog.open;
  dialogState = details;
  appDialog.classList.toggle('achievements-dialog', Boolean(details?.achievements));
  appDialog.classList.toggle('sports-dialog', Boolean(details?.sportsProgress));
  appDialog.classList.toggle('skill-picker-dialog', Boolean(details?.sportSkill));
  $('dialog-content').innerHTML = markup;
  mountDateTimeControls($('dialog-content'));
  appDialog.scrollTop = 0;
  if (!appDialog.open) appDialog.showModal();
  animateDialog(appDialog,$('dialog-content'),{sheet:Boolean(details?.sportSkill),alreadyOpen});
  syncTelegramSubmit();
  resetBackButton();
}

function dialogHead(title) {
  return `<div class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2><button class="plain circle" data-action="close-dialog" aria-label="Закрыть">${icon('close')}</button></div>`;
}

function showProfileForm() {
  const profile = state.profile;
  if (!profile) return;
  promptedForProfile = true;
  const handle = telegramHandle(profile);
  const accountLine = handle
    ? `<div class="profile-account"><span>Username в Telegram</span><strong>${esc(handle)}</strong></div>`
    : '<p class="dialog-p">В твоём аккаунте Telegram не задан username.</p>';
  openDialog(`${dialogHead('Имя и фамилия')}
    ${accountLine}
    <p class="dialog-p">Имя и фамилия будут видны в профиле и открытых играх.</p>
    <form id="profile-name-form" class="profile-name-form">
      <label>Имя<input type="text" name="firstName" autocomplete="given-name" maxlength="64" required value="${esc(profile.firstName ?? '')}"></label>
      <label>Фамилия<input type="text" name="lastName" autocomplete="family-name" maxlength="64" required value="${esc(profile.lastName ?? '')}"></label>
      <p id="dialog-error" class="dialog-error" role="alert" hidden></p>
      <button type="submit" class="action">Сохранить профиль</button>
    </form>`);
}

function showBookingForm(freeEnd, preset) {
  if (stateDate !== date) return;
  if (requiresProfile()) { showProfileForm(); return; }
  if (!canCreateBooking()) return;
  const free = dayTimeline().find((item) => !item.id && (preset
    ? item.startMinute <= preset.startMinute && preset.endMinute <= item.endMinute
    : freeEnd === undefined || item.endMinute === freeEnd));
  if (!free) {
    renderSchedule();
    if (preset) message('Время уже недоступно. Найди другой промежуток.');
    return;
  }
  const preferences = bookingPreferences(state.profile?.bookingPreferences);
  const duration = Math.min(preferences.duration, bookingDurationLimit(venue.id), free.endMinute-free.startMinute);
  const suggested = preset ?? findWatchWindow({venueId:venue.id,date,startMinute:free.startMinute,endMinute:free.endMinute,minDuration:duration},
    state.bookings, state.mine.map((game)=>({...game,isHost:game.relation==='mine'})));
  showBookingEditor({
    ...preferences, venueId: venue.id, date,
    startMinute: suggested?.startMinute ?? free.startMinute,
    endMinute: suggested?.endMinute ?? Math.min(free.startMinute + duration, free.endMinute),
  }, free);
}

function repeatBooking(id) {
  const original = state.mine.find((booking) => booking.id === id && booking.relation === 'mine');
  if (!original) return;
  if (requiresProfile()) { showProfileForm(); return; }
  if (!canCreateBooking()) return;
  const current = today();
  const tomorrow = moveDate(current, 1);
  const followingWeek = moveDate(original.date, 7);
  const lastDate = moveDate(current, 14);
  const date = followingWeek < tomorrow || followingWeek > lastDate ? tomorrow : followingWeek;
  showBookingEditor({ ...original, date, maxParticipants: original.maxParticipants ?? 4,
    endMinute: Math.min(original.originalEndMinute ?? original.endMinute, original.startMinute + bookingDurationLimit(original.venueId)) });
}

function activeBookingCount() {
  return state.mine.filter((booking) => booking.relation === 'mine' && endsAt(booking) > Date.now()).length;
}

function canCreateBooking() {
  if (activeBookingCount() < MAX_ACTIVE_BOOKINGS) return true;
  openDialog(`${dialogHead('Лимит активных броней')}
    <p class="dialog-p">У тебя уже есть три активные брони. Можно создать новую после отмены или завершения одной из них.</p>
    <button class="action" type="button" data-action="streak-mine">К моим броням</button>`);
  return false;
}

let bookingWeatherController;
function showBookingEditor(draft, free) {
  const { venueId, date, visibility, maxParticipants, startMinute, endMinute } = draft;
  const audience = draft.audience === 'friends' ? 'friends' : 'all';
  const minParticipants = draft.minParticipants ?? 1;
  const gameFormat = GAME_FORMATS.some(({ id }) => id === draft.gameFormat) ? draft.gameFormat : 'casual';
  const skillLevel = SKILL_LEVELS.some(({ id }) => id === draft.skillLevel) ? draft.skillLevel : 'any';
  const repeat = !free;
  const current = today();
  const place = venueFor(venueId);
  const venueLine = repeat ? esc(place.name) : `${esc(place.name)} · ${longDate.format(toDate(date))}`;
  openDialog(`${dialogHead(repeat ? 'Повторить игру' : 'Забронировать площадку')}
    <p class="dialog-p">${venueLine}</p>
    ${repeat ? `<p class="dialog-p">${isDemo ? 'В демо приглашения отключены.' : state.botAvailable
      ? 'На повторную открытую игру бот позовёт участников с рассылкой «Всё».'
      : 'Бот сейчас недоступен. Пригласить друзей можно ссылкой на открытую игру.'} Места автоматически не занимаются.</p>` : ''}
    <form id="booking-time-form" class="booking-time-form" novalidate>
      ${repeat ? `<label class="booking-date-field">Новая дата<input name="date" type="date" min="${current}" max="${moveDate(current, 14)}" value="${date}" required></label>` : ''}
      <div class="time-fields duration-time-fields">
        <label>Начало<input name="start" type="time" required step="60" value="${minuteText(startMinute)}" aria-describedby="free-time"></label>
        <input name="end" type="hidden" value="${minuteText(endMinute)}">
      </div>
      ${durationPickerMarkup(startMinute,endMinute)}
      <p id="free-time" class="dialog-p">${free ? `Площадка свободна с ${minuteText(free.startMinute)} до ${minuteText(free.endMinute)} по Москве.` : 'Время по Москве. Проверим, свободна ли площадка, при подтверждении.'}</p>
      <aside class="booking-weather" data-booking-weather role="status" aria-live="polite"></aside>
      <label class="capacity-field"><span>Максимум участников</span><input name="maxParticipants" type="number" inputmode="numeric" min="1" max="100" step="1" value="${maxParticipants}" required aria-describedby="capacity-hint"></label>
      <p id="capacity-hint" class="dialog-p">С учётом организатора.</p>
      <details class="booking-more" id="booking-more"><summary id="booking-options-summary">${visibility === 'closed' ? 'Закрытая бронь · состав скрыт' : `${audience === 'friends' ? 'Для друзей' : 'Для всех'} · минимум ${minParticipants}`} · Настройки</summary>
      <div class="visibility-options" role="group" aria-label="Кто может присоединиться">
        <button type="button" class="visibility" data-visibility="open" aria-pressed="${visibility === 'open'}">${icon('group')} Открытая<small>Можно подать заявку на игру.</small></button>
        <button type="button" class="visibility" data-visibility="closed" aria-pressed="${visibility === 'closed'}">${icon('lock')} Закрытая<small>Состав скрыт, заявки отключены.</small></button>
      </div>
      <fieldset class="format-options"><legend>Формат игры</legend>
        ${GAME_FORMATS.map((format) => `<label><input type="radio" name="gameFormat" value="${format.id}" ${gameFormat === format.id ? 'checked' : ''}><span>${esc(format.name)}</span></label>`).join('')}
      </fieldset>
      <fieldset class="format-options"><legend>Уровень участников</legend>
        ${SKILL_LEVELS.map((level) => `<label><input type="radio" name="skillLevel" value="${level.id}" ${skillLevel === level.id ? 'checked' : ''}><span>${esc(skillLevelName(level.id, true, place.sport))}</span></label>`).join('')}
      </fieldset>
      <div id="open-game-options"${visibility === 'closed' ? ' hidden' : ''}>
        <fieldset class="audience-options"><legend>Кому открыта игра</legend>
          <label><input type="radio" name="audience" value="all" ${audience === 'all' ? 'checked' : ''}><span>Для всех</span></label>
          <label><input type="radio" name="audience" value="friends" ${audience === 'friends' ? 'checked' : ''}><span>Для друзей</span></label>
        </fieldset>
        <p class="dialog-p">В режиме «Для друзей» состав видят и заявки подают только твои друзья. Ссылка на игру сохраняет это правило.</p>
        <label class="capacity-field"><span>Минимум для игры</span><input name="minParticipants" type="number" inputmode="numeric" min="1" max="${maxParticipants}" step="1" value="${minParticipants}" aria-describedby="minimum-hint"></label>
        <p class="dialog-p" id="minimum-hint">С учётом тебя. Участие можно подтвердить в игре или через бота с включёнными напоминаниями. Если людей мало, решение остаётся за тобой.</p>
      </div>
      <p class="dialog-p">До ${bookingDurationLimit(venueId)} минут. Соседние брони с перерывом до 15 минут считаются вместе. Продлить можно один раз перед окончанием, если дальше свободно.</p>
      </details>
      <p id="dialog-error" class="dialog-error" role="alert" hidden></p>
      <button type="submit" class="action booking-submit">${icon('check')} Забронировать</button>
    </form>`,
  { venueId, date, visibility, repeat, sourceBookingId: repeat ? draft.id : undefined, bookingForm: true });
  bookingWeatherController = mountBookingWeather($('booking-time-form'), {date});
  refreshBookingSummary();
}

function refreshBookingSummary() {
  const form = $('booking-time-form');
  const summary = $('booking-options-summary');
  if (!form || !summary) return;
  const data = new FormData(form);
  const format = `${gameFormatName(data.get('gameFormat'))} · ${skillLevelName(data.get('skillLevel'), true, venueFor(dialogState?.venueId)?.sport)}`;
  summary.textContent = dialogState?.visibility === 'closed' ? `Закрытая бронь · ${format} · Настройки`
    : `${data.get('audience') === 'friends' ? 'Для друзей' : 'Для всех'} · минимум ${data.get('minParticipants')} · ${format} · Настройки`;
}

function showRescheduleForm(id) {
  const game = gameById(id);
  if (!game || game.relation !== 'mine' || startsAt(game) <= Date.now()) return;
  openDialog(`${dialogHead('Перенести игру')}<p class="dialog-p">${esc(venueFor(game.venueId).name)} · Сейчас ${dateLine(game)}</p>
    <p class="dialog-p">Проверим расписание площадки и всех участников. Состав и заявки сохранятся. Участникам нужно будет заново подтвердить, что они придут.</p>
    <form id="reschedule-time-form" class="booking-time-form" data-duration-limit="${bookingDurationLimit(game.venueId)}" novalidate>
      <label class="booking-date-field">Новая дата<input name="date" type="date" required min="${today()}" max="${moveDate(today(),14)}" value="${game.date}"></label>
      <div class="time-fields duration-time-fields"><label>Начало<input name="start" type="time" step="60" value="${minuteText(game.startMinute)}" required></label><input name="end" type="hidden" value="${minuteText(game.endMinute)}"></div>
      ${durationPickerMarkup(game.startMinute,game.endMinute)}
      <p class="dialog-p">Время по Москве. До ${bookingDurationLimit(game.venueId)} минут.</p>
      <aside class="booking-weather" data-booking-weather role="status" aria-live="polite"></aside>
      <p id="dialog-error" class="dialog-error" role="alert" hidden></p><button type="submit" class="action booking-submit">Перенести игру</button>
    </form>`, { bookingForm: true, rescheduleId: id, revision: game.revision ?? 0 });
  bookingWeatherController = mountBookingWeather($('reschedule-time-form'), {date:game.date});
}

function watchListMarkup() {
  const watches = state.watches ?? [];
  const activeCount = watches.filter((watch) => watch.status === 'active').length;
  return `<section class="panel venue-watches"><div class="row"><h2>Поймать свободное время</h2><span class="booking-limit-count">${activeCount} / ${MAX_VENUE_WATCHES}</span></div>
    <p class="hint">Выбери площадку, день и удобное время. Предложение появится здесь и под колокольчиком. Бронь подтверждаешь ты.</p>
    <button type="button" class="secondary" data-action="watch-venue">Создать подписку</button>
    ${watches.map((watch) => `<article class="venue-watch"><div><strong>${esc(venueFor(watch.venueId).name)}</strong><p>${dateLine(watch)} · от ${watch.minDuration} мин</p>
      <span>${watch.status === 'notified' ? `Найден вариант${watch.offer ? ` · ${intervalText(watch.offer)}` : ''}` : 'Ждём подходящее время'}</span></div>
      <div class="row-actions">${watch.offer ? `<button type="button" class="secondary" data-action="open-watch" data-id="${esc(watch.id)}">Посмотреть</button>` : ''}<button type="button" class="secondary" data-action="remove-watch" data-id="${esc(watch.id)}">Удалить</button></div></article>`).join('')}
  </section>`;
}

function watchInTelegram() {
  return !isDemo && state.botAvailable && state.profile?.notificationMode !== 'none'
    && (botWriteAccess || typeof telegram?.requestWriteAccess === 'function');
}

function showWatchForm(preset = {}) {
  if (requiresProfile()) { showProfileForm(); return; }
  const targetDate = preset.date ?? (date < today() ? today() : date);
  const venueId = preset.venueId ?? venue.id;
  const delivery = watchInTelegram() ? 'Сообщим в приложении и в Telegram.' : 'Предложение появится под колокольчиком в приложении.';
  openDialog(`${dialogHead('Поймать свободное время')}<p class="dialog-p">${delivery} Учтём твои игры и лимит трёх броней.</p>
    <form id="venue-watch-form" class="booking-time-form" novalidate>
      <label class="watch-field">Площадка<select name="venueId">${VENUES.map((place) => `<option value="${place.id}"${place.id === venueId ? ' selected' : ''}>${esc(place.name)}</option>`).join('')}</select></label>
      <label class="booking-date-field">Дата<input name="date" type="date" required min="${today()}" max="${moveDate(today(),14)}" value="${targetDate}"></label>
      <div class="time-fields"><label>Не раньше<input name="start" type="time" step="60" value="${minuteText(preset.startMinute ?? 1020)}" required></label><label>Не позже<input name="end" type="time" step="60" value="${minuteText(preset.endMinute ?? 1200)}" required></label></div>
      <label class="capacity-field">Минимум минут<input name="minDuration" type="number" inputmode="numeric" min="1" max="180" value="${preset.minDuration ?? 60}" required></label>
      <p class="dialog-p">По Москве. До ${MAX_VENUE_WATCHES} активных подписок. Если время свободно уже сейчас, предложение тоже появится.</p>
      <p id="dialog-error" class="dialog-error" role="alert" hidden></p><button type="submit" class="action booking-submit">Сообщить, когда найдётся время</button>
    </form>`, { watchForm: true });
}

async function openWatchOffer(id) {
  if (pending) return;
  const version = ++gameRequestNumber;
  openDialog(`${dialogHead('Свободное время')}<p class="dialog-p" role="status">Проверяем предложение…</p>`, { watchOfferId: id });
  try {
    let watch;
    if (isDemo) watch = demoWatch(id).watch;
    else {
      const response = await fetch('/api/watch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ watchId: id, initData }) });
      const result = await response.json();
      if (!response.ok || !result.watch) throw new Error(result.error ?? 'Подписка недоступна.');
      watch = result.watch;
    }
    if (!appDialog.open || gameRequestNumber !== version || dialogState?.watchOfferId !== id) return;
    date = watch.date;
    venue = venueFor(watch.venueId);
    setTab('map');
    await loadDay(true);
    if (!appDialog.open || gameRequestNumber !== version || dialogState?.watchOfferId !== id) return;
    if (stateDate !== date) throw new Error('Не удалось обновить расписание. Попробуй ещё раз.');
    renderMap(); revealVenue(venue.id); renderSchedule({ reset: true });
    const offer = watch.offer && findWatchWindow({ ...watch, ...watch.offer }, state.bookings, state.mine);
    if (!offer) {
      const next = findWatchWindow(watch, state.bookings, state.mine);
      if (next) {
        openDialog(`${dialogHead('Время изменилось')}<p class="dialog-p">Первый вариант уже недоступен. В том же промежутке есть другой вариант на площадке «${esc(venue.name)}».</p>
          <button class="action" type="button" data-action="alternative-watch">${dateLine({ ...watch, ...next })}</button>`, { alternative: next });
      } else {
        openDialog(`${dialogHead('Проверили расписание')}<p class="dialog-p">Сейчас в этом промежутке нет подходящего времени. Можно повторить поиск с теми же условиями.</p><button class="action" type="button" data-action="watch-venue">Создать подписку</button>`, { watch });
      }
      return;
    }
    showBookingForm(undefined, offer);
  } catch (error) { if (appDialog.open && gameRequestNumber === version && dialogState?.watchOfferId === id) openDialog(`${dialogHead('Подписка недоступна')}<p class="dialog-p">${esc(error.message)}</p>`); }
}

function readMinute(value) {
  if (!/^\d{2}:\d{2}$/.test(value ?? '')) return NaN;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

function showDialogError(messageText) {
  let error = $('dialog-error');
  if (!error) {
    error = document.createElement('p');
    error.id = 'dialog-error';
    error.className = 'dialog-error';
    error.setAttribute('role', 'alert');
    $('dialog-content').append(error);
  }
  error.textContent = messageText;
  error.hidden = false;
}

function submitBooking(form) {
  if (!dialogState) return;
  if (activeBookingCount() >= MAX_ACTIVE_BOOKINGS) {
    showDialogError('Достигнут лимит трёх активных броней. Отмени одну из предстоящих броней.');
    return;
  }
  const data = new FormData(form);
  const startMinute = readMinute(data.get('start'));
  const endMinute = readMinute(data.get('end'));
  const maxParticipants = Number(data.get('maxParticipants'));
  const minParticipants = dialogState.visibility === 'closed' ? 1 : Number(data.get('minParticipants'));
  const audience = dialogState.visibility === 'closed' ? 'all' : data.get('audience');
  const gameFormat = data.get('gameFormat') ?? 'casual';
  const skillLevel = data.get('skillLevel') ?? 'any';
  const { venueId, visibility, repeat } = dialogState;
  const targetDate = repeat ? data.get('date') : dialogState.date;
  const current = today();
  if (!isDateKey(targetDate) || targetDate < current || targetDate > moveDate(current, 14)) {
    showDialogError('Выбери дату в пределах ближайших двух недель.');
    return;
  }
  if (!Number.isFinite(startMinute) || !Number.isFinite(endMinute)) {
    showDialogError('Укажи время начала и конца игры.');
    return;
  }
  if (endMinute <= startMinute) {
    showDialogError('Время окончания должно быть позже начала.');
    return;
  }
  if (endMinute - startMinute > bookingDurationLimit(venueId)) {
    showDialogError(`Для этой площадки максимум ${bookingDurationLimit(venueId)} минут за бронь.`);
    return;
  }
  if (startMinute < OPEN_MINUTE || endMinute > CLOSE_MINUTE || timeAt(targetDate, startMinute) <= Date.now()) {
    showDialogError('Выбери время с 09:00 до 21:00, которое ещё не началось.');
    return;
  }
  if (!Number.isInteger(maxParticipants) || maxParticipants < 1 || maxParticipants > 100) {
    showDialogError('Укажи целое число участников от 1 до 100.');
    return;
  }
  if (!Number.isInteger(minParticipants) || minParticipants < 1 || minParticipants > maxParticipants) {
    showDialogError('Минимум участников должен быть от 1 до указанного максимума.');
    return;
  }
  if (!GAME_FORMATS.some(({ id }) => id === gameFormat)) {
    showDialogError('Выбери формат игры.');
    return;
  }
  if (!SKILL_LEVELS.some(({ id }) => id === skillLevel)) {
    showDialogError('Выбери уровень участников.');
    return;
  }
  let chainStart = startMinute;
  let chainEnd = endMinute;
  const neighbors = state.mine.filter((item) => item.relation === 'mine' && item.venueId === venueId && item.date === targetDate);
  for (let pass = 0; pass < neighbors.length; pass += 1) {
    for (const item of neighbors) {
      if (item.startMinute <= chainEnd + 15 && item.endMinute >= chainStart - 15) {
        chainStart = Math.min(chainStart, item.startMinute);
        chainEnd = Math.max(chainEnd, item.endMinute);
      }
    }
  }
  if (chainEnd - chainStart > bookingDurationLimit(venueId)) {
    showDialogError(`Вместе с соседними бронями получается больше ${bookingDurationLimit(venueId)} минут. Выбери другой промежуток.`);
    return;
  }
  if (!repeat && (dialogState.date !== date || venueId !== venue.id || stateDate !== date)) {
    showDialogError('Расписание изменилось. Выбери время ещё раз.');
    return;
  }
  if (targetDate === stateDate && state.bookings.some((item) =>
    item.venueId === venueId && item.startMinute < endMinute && item.endMinute > startMinute)) {
    showDialogError('Площадка занята в это время. Выбери другой промежуток.');
    return;
  }
  const occupied = state.mine.some((booking) => booking.date === targetDate && booking.startMinute < endMinute && booking.endMinute > startMinute);
  if (occupied) {
    showDialogError('В это время у тебя уже есть другая игра.');
    return;
  }
  void act('book', { venueId, startMinute, endMinute, maxParticipants, minParticipants, audience, visibility, gameFormat, skillLevel,
    ...(repeat ? { sourceBookingId: dialogState.sourceBookingId } : {}) }, isDemo ? 'Пробная бронь сохранена в демо' : 'Площадка забронирована', targetDate);
}

async function showNextGame(id, control) {
  const booking = state.mine.find((item) => item.id === id);
  if (!booking || pending) return;
  const mustLoad = stateDate !== booking.date;
  date = booking.date;
  selectVenue(booking.venueId, control);
  if (mustLoad) await loadDay(true);
  if (date !== booking.date || venue.id !== booking.venueId || tab !== 'map') return;
  const row = [...$('slots').querySelectorAll('[data-booking-id]')].find((item) => item.dataset.bookingId === id);
  row?.scrollIntoView({ block: 'nearest' });
  row?.focus({ preventScroll: true });
}

async function openGameById(id) {
  if (pending) return;
  const version = ++gameRequestNumber;
  openDialog(`${dialogHead('Приглашение на игру')}<p class="dialog-p" role="status">Открываем игру…</p>`);
  try {
    let booking = gameById(id);
    if (!booking || booking.relation !== 'mine' || !isDemo) {
      if (isDemo) booking = demoBooking(id).booking;
      else {
        const response = await fetch('/api/booking', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
          body: JSON.stringify({ bookingId: id, initData }),
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.booking) throw new Error(result?.error ?? 'Игра недоступна.');
        booking = result.booking;
      }
    }
    if (version !== gameRequestNumber || !appDialog.open) return;
    if (booking.date < today() || booking.date > moveDate(today(), 14)) throw new Error('Эта игра уже завершена или недоступна.');
    date = booking.date;
    setTab('map');
    await loadDay(true);
    if (version !== gameRequestNumber || !appDialog.open) return;
    const current = state.bookings.find((game) => game.id === id);
    if (!current || (current.visibility === 'closed' && current.relation !== 'mine')) throw new Error('Игра недоступна. Возможно, она отменена или открыта только для друзей организатора.');
    venue = venueFor(current.venueId);
    renderMap();
    revealVenue(venue.id);
    renderSchedule({ reset: true });
    showBooking(id);
  } catch (error) {
    if (version === gameRequestNumber && appDialog.open) openDialog(`${dialogHead('Игра недоступна')}<p class="dialog-p">${esc(error.message)}</p>`);
  }
}

async function openPendingInvitation() {
  if (!pendingInvitationId || invitationLoading || pending || !state.profile || requiresProfile()) return;
  invitationLoading = true;
  const id = pendingInvitationId;
  pendingInvitationId = null;
  try { if (id.startsWith('free_')) await openWatchOffer(id.slice(5)); else await openGameById(id); } finally { invitationLoading = false; }
}

function showShareGame(id) {
  const booking = gameById(id);
  if (!booking || booking.visibility !== 'open' || startsAt(booking) <= Date.now()) {
    message('Пригласить можно в предстоящую открытую игру.');
    return;
  }
  const link = isDemo ? `${location.origin}/?game=${encodeURIComponent(id)}`
    : `https://t.me/LetovoFitBot?startapp=game_${encodeURIComponent(id)}`;
  const text = `${venueFor(booking.venueId).name} · ${dateLine(booking)} (МСК)\n${booking.participantCount ?? 1} из ${booking.maxParticipants ?? '—'} участников. ${audienceText(booking)}. Присоединяйся!`;
  const shareUrl = `https://t.me/share/url?${new URLSearchParams({ url: link, text })}`;
  openDialog(`${dialogHead('Позвать друзей')}<div class="invitation-preview">
      <span class="venue-emblem">${icon(venueFor(booking.venueId).icon)}</span><h3>${esc(venueFor(booking.venueId).name)}</h3>
      <p>${dateLine(booking)} · МСК</p><p>${booking.participantCount ?? 1} из ${booking.maxParticipants ?? '—'} участников · ${audienceText(booking)}</p>
    </div>
    <p class="dialog-p">${isDemo ? 'Демонстрационная ссылка работает с играми этого браузера.' : 'По ссылке откроется эта игра в Telegram. Заявку подтверждает организатор.'}</p>
    ${booking.audience === 'friends' ? '<p class="dialog-p">Вступить смогут только друзья организатора. Пересылка ссылки не меняет доступ.</p>' : ''}
    <label class="invite-link-label">Ссылка на игру<input id="game-invite-link" type="url" value="${esc(link)}" readonly></label>
    <div class="dialog-actions"><a class="action" href="${esc(shareUrl)}" target="_blank" rel="noopener noreferrer">Отправить в Telegram</a>
      <button class="secondary" type="button" data-action="copy-invite">Скопировать ссылку</button></div>`, { shareGame: id });
}

function showBooking(id) {
  if (stateDate !== date) return;
  const booking = state.bookings.find((item) => item.id === id);
  if (!booking) return;
  if (booking.visibility === 'closed' && booking.relation !== 'mine') return;
  const own = booking.relation === 'mine';
  const startsLater = startsAt(booking) > Date.now();
  const markable = (own || booking.myRequest === 'accepted') && endsAt(booking) <= Date.now() && !booking.played;
  const players = booking.participants?.filter((item) => item.id !== booking.host?.id) ?? [];
  let footer = '';
  if (own && startsLater) footer = `<button class="secondary" type="button" data-action="reschedule-game" data-id="${esc(booking.id)}">Перенести</button><button class="danger" data-action="ask-cancel" data-id="${esc(booking.id)}">Отменить бронь</button>`;
  else if (own && endsAt(booking) > Date.now()) footer = liveHostActions(booking);
  else if (markable) footer = `<button class="action" data-action="played" data-id="${esc(booking.id)}">Отметить игру</button>`;
  else if (booking.myWaitlist && startsLater) footer = `<p class="dialog-p">${waitlistStatus(booking)}${waitlistDeadline(booking)}</p><div class="dialog-actions">${waitlistActions(booking)}</div>${waitlistBotButton()}`;
  else if (booking.myRequest === 'accepted' && startsLater) footer = `<p class="dialog-p">Ты в игре</p><button class="danger" data-action="ask-leave-game" data-id="${esc(booking.id)}">Выйти из игры</button>`;
  else if (!own && startsLater && seatsLeft(booking) === 0 && booking.maxParticipants >= 2 && (!booking.myRequest || booking.myRequest === 'pending')) {
    footer = `<p class="dialog-p">Когда появится место, первый в очереди получит время подтвердить участие.</p>
      <button class="action" data-action="join-waitlist" data-id="${esc(booking.id)}">${icon('notifications')} Встать в лист ожидания</button>`;
  } else if (!own && !booking.myRequest && startsLater && seatsLeft(booking) !== 0) {
    footer = `<button class="action" data-action="join" data-id="${esc(booking.id)}">${icon('group')} Попроситься в игру</button>`;
  } else if (booking.myRequest) {
    const status = { pending: 'Заявка отправлена', accepted: 'Ты в игре', declined: 'Заявка отклонена' }[booking.myRequest];
    footer = `<div class="dialog-p">${status}</div>`;
  }
  const title = own ? 'Твоя бронь' : booking.relation === 'friend' ? 'Бронь друга' : 'Открытая игра';
  const countLine = booking.maxParticipants == null ? '' : `<p class="dialog-p"><strong>${booking.participantCount} из ${booking.maxParticipants}</strong> участников${seatsLeft(booking) === 0 ? ' · мест нет' : ''}</p>`;
  const sharing = !offlineDemo && startsLater && booking.visibility === 'open' ? `<button class="secondary" type="button" data-action="share-game" data-id="${esc(id)}">Позвать друзей</button>` : '';
  const finished = booking.finishedAt ? `<p class="dialog-p">Закончили раньше. Изначально игра была до ${minuteText(booking.originalEndMinute ?? booking.endMinute)}.</p>` : '';
  openDialog(`${dialogHead(title)}<p class="dialog-p">${esc(venueFor(booking.venueId).name)} · ${dateLine(booking)}</p>
    ${booking.visibility === 'open' ? `<span class="game-audience">${audienceText(booking)}</span>` : ''}
    <div class="game-format-badges">${formatBadges(booking, true)}</div>
    ${finished}${countLine}${personMarkup(booking.host, `Организатор${booking.hostConfirmed ? ' · Будет' : ''}`)}${players.map((person) => personMarkup(person, person.confirmed ? 'Будет' : startsLater ? 'Участник · ждём подтверждения' : 'Участник')).join('')}
    ${confirmationMarkup(booking)}<div class="dialog-actions">${sharing}${footer}</div>`, { bookingId: id });
}

async function request({ action, data, date: selectedDate }) {
  if (isDemo) return demoRequest({ action, data, date: selectedDate });
  if (!initData) throw new Error('Не удалось получить данные для входа. Открой Letovo.Fit заново через бота.');
  const response = await fetch(action ? '/api/action' : '/api/state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: selectedDate, action, data, initData }),
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.profile) {
    const error = new Error(payload?.error ?? 'Не удалось получить данные. Попробуй открыть приложение заново.');
    error.status = response.status;
    throw error;
  }
  return payload;
}

async function loadDay(reset = false) {
  const version = ++loadNumber;
  const selectedDate = date;
  $('error-bar').hidden = true;
  if (stateDate !== date && !isDemo) renderSchedule({ reset });
  try {
    const result = await request({ date: selectedDate });
    if (version !== loadNumber) return;
    const dialogId = dialogState?.bookingId;
    const previous = dialogId && state.bookings.find((booking) => booking.id === dialogId);
    state = result;
    stateDate = selectedDate;
    renderAll({ reset });
    if (previous && appDialog.open) {
      const updated = state.bookings.find((booking) => booking.id === dialogId);
      if (!updated || (updated.visibility === 'closed' && updated.relation !== 'mine')) appDialog.close();
      else if (previous.myWaitlist?.status !== updated.myWaitlist?.status
        || previous.myWaitlist?.expiresAt !== updated.myWaitlist?.expiresAt
        || previous.confirmedCount !== updated.confirmedCount || previous.endMinute !== updated.endMinute
        || previous.myConfirmation !== updated.myConfirmation || previous.audience !== updated.audience || previous.revision !== updated.revision
        || seatsLeft(previous) !== seatsLeft(updated)) showBooking(dialogId);
    }
    if (!promptedForProfile && requiresProfile() && !appDialog.open) showProfileForm();
    if (!requiresProfile()) void openPendingInvitation();
  } catch (error) {
    if (version !== loadNumber) return;
    $('error-message').textContent = error.message;
    $('error-bar').hidden = false;
    renderSchedule();
    gameSearch.render();
    scheduleGameRefresh();
  }
}

async function act(action, data, success, requestedDate = date) {
  if (pending || !state.profile) return;
  pending = true;
  syncTelegramSubmit();
  const version = ++loadNumber;
  const previousAwards = new Set((state.achievements ?? []).filter((item) => item.earnedAt).map((item) => item.id));
  const disabled = [...document.querySelectorAll('button:not(:disabled), select[data-action="sport-skill"]:not(:disabled)')].filter((button) => button.closest('#dialog, #mine-content, #friends-content, #notifications-content, #profile-content, #settings-content, #game-search'));
  disabled.forEach((button) => { button.disabled = true; });
  try {
    const result = await request({ action, data, date: requestedDate });
    if (action === 'addFriend') {
      const input = $('friend-form')?.elements.query;
      if (input?.value.trim() === data.query) input.value = '';
    }
    if (version === loadNumber) {
      date = requestedDate;
      state = result;
      stateDate = requestedDate;
      renderAll();
    } else {
      await loadDay();
    }
    if ($('finder-dialog').open && ['book', 'join', 'joinWaitlist'].includes(action)) $('finder-dialog').close();
    const newAwards = (state.achievements ?? []).filter((item) => item.earnedAt && !previousAwards.has(item.id));
    if (['played', 'finish'].includes(action) && newAwards.length) showAchievementUnlock(newAwards);
    else {
      if (appDialog.open) appDialog.close();
      if (success) message(success);
      if (!offlineDemo && action === 'book' && data.visibility === 'open') {
        const created = state.mine.find((game) => game.relation === 'mine' && game.date === requestedDate
          && game.venueId === data.venueId && game.startMinute === data.startMinute && game.endMinute === data.endMinute);
        if (created) showShareGame(created.id);
      }
      if (action === 'watchVenue' || action === 'reschedule') setTab('mine');
    }
  } catch (error) {
    if (action === 'settings' && tab === 'profile') renderProfilePage();
    if (action === 'settings' && tab === 'settings') renderSettings();
    if (error.status === 409) {
      await loadDay();
      if (action !== 'saveProfile' && requiresProfile()) {
        showProfileForm();
        return;
      }
    }
    if (appDialog.open) showDialogError(error.message);
    else message(error.message);
  } finally {
    pending = false;
    syncTelegramSubmit();
    disabled.forEach((button) => { button.disabled = false; });
    if (pendingInvitationId && !requiresProfile()) void openPendingInvitation();
  }
}

function chooseDate(next) {
  if (pending || next === date || next < today() || next > moveDate(today(), 14)) return;
  date = next;
  void loadDay(true);
}

function askNotificationMode(mode) {
  if (!['all', 'important', 'none'].includes(mode) || pending) return;
  if (mode !== 'none' && requiresProfile()) { showProfileForm(); return; }
  const save = () => void act('settings', { notificationMode: mode }, 'Режим рассылки сохранён');
  if (isDemo || mode === 'none') save();
  else allowBot(save);
}

function allowBot(onAllowed) {
  function complete(allowed) {
    if (allowed) {
      botWriteAccess = true;
      onAllowed();
    } else {
      if (appDialog.open) showDialogError('Разреши боту писать тебе в Telegram и отправь форму ещё раз.');
      else message('Разреши боту писать тебе в Telegram.');
    }
  }
  try {
    if (botWriteAccess) complete(true);
    else if (typeof telegram?.requestWriteAccess === 'function') telegram.requestWriteAccess(complete);
    else {
      const explanation = 'Не удалось подключить функции Telegram. Открой Letovo.Fit заново через бота.';
      if (appDialog.open) showDialogError(explanation);
      else message(explanation);
    }
  } catch {
    complete(false);
  }
}

function showPairStreak(id) {
  const friend = state.friends.find(item => item.id === id && item.status === 'accepted');
  if (!friend) return;
  const pair = friend.pairStreak ?? { current: 0, best: 0, games: 0, playedThisWeek: false };
  openDialog(`${dialogHead('Серия вдвоём')}
    ${personMarkup(friend)}
    <div class="pair-streak-summary">${icon('local_fire_department')}<b>${pair.current}</b><span>${plural(pair.current, ['неделя', 'недели', 'недель'])} подряд</span></div>
    <p>${pair.playedThisWeek ? 'На этой неделе вы уже сыграли вместе.' : pair.current ? 'Сыграйте вместе до конца недели, чтобы продолжить серию.' : 'Первая совместная игра начнёт вашу серию.'}</p>
    <div class="pair-streak-stats"><span>Рекорд: <b>${pair.best} ${plural(pair.best, ['неделя', 'недели', 'недель'])}</b></span><span>Совместных игр: <b>${pair.games}</b></span></div>
    <p class="pair-streak-help">Сыграйте в одной игре и оба отметьте «Я сыграл» после её окончания. Хотя бы одна такая игра в неделю продлевает серию. Неделя — с понедельника по воскресенье, по Москве.</p>`);
}

function showStreak() {
  if (!state.profile) return;
  const { streak, playedThisWeek } = state.profile;
  openDialog(`${dialogHead(`${streak} ${plural(streak, ['неделя', 'недели', 'недель'])} подряд`)}
    <p class="dialog-p">Серия растёт, если отметить хотя бы одну завершённую игру за неделю с понедельника по воскресенье.</p>
    <p class="dialog-p">${playedThisWeek ? 'На этой неделе игра уже отмечена.' : 'На этой неделе пока нет отмеченной игры.'}</p>
    <button class="action" data-action="streak-mine">К моим играм</button>`);
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  const { tab: targetTab, venue: venueId, date: targetDate, bookingId, freeEnd, action, id, visibility } = button.dataset;
  if (targetTab) { setTab(targetTab); return; }
  if (venueId) { selectVenue(venueId, button); return; }
  if (targetDate) { chooseDate(targetDate); return; }
  if (bookingId) { showBooking(bookingId); return; }
  if (freeEnd) { showBookingForm(Number(freeEnd)); return; }
  if (visibility && dialogState) {
    dialogState.visibility = visibility;
    for (const option of appDialog.querySelectorAll('[data-visibility]')) option.setAttribute('aria-pressed', String(option === button));
    if ($('open-game-options')) $('open-game-options').hidden = visibility !== 'open';
    refreshBookingSummary();
    return;
  }
  switch (action) {
    case 'ask-reset-demo':
      if (isDemo && !pending) openDialog(`${dialogHead('Начать демо заново?')}
        <p class="dialog-p">Пробные брони, друзья и профиль в этом браузере заменятся исходными примерами. Настоящие игры в Telegram сохранятся.</p>
        <button class="danger" type="button" data-action="reset-demo">Сбросить демоданные</button>`);
      break;
    case 'reset-demo':
      if (!isDemo || pending) return;
      resetDemo();
      appDialog.close();
      date = moveDate(today(), 1);
      setTab('map');
      zoomMap(0);
      void loadDay(true);
      message('Деморасписание обновлено');
      break;
    case 'reschedule-game': showRescheduleForm(id); break;
    case 'watch-venue': showWatchForm(dialogState?.watch); break;
    case 'alternative-watch': if (dialogState?.alternative) showBookingForm(undefined, dialogState.alternative); break;
    case 'open-watch': void openWatchOffer(id); break;
    case 'remove-watch': void act('removeWatch', { watchId: id }, 'Подписка удалена'); break;
    case 'set-duration': {
      const form = $('booking-time-form');
      const start = readMinute(form?.elements.start.value);
      const duration = Number(button.dataset.minutes);
      if (form && Number.isInteger(start) && Number.isInteger(duration)) {
        if (start + duration > CLOSE_MINUTE) showDialogError('Этот промежуток заканчивается после 21:00.');
        else { form.elements.end.value = minuteText(start + duration); form.elements.end.dispatchEvent(new Event('input', {bubbles:true})); void bookingWeatherController?.refresh(); }
      }
      break;
    }
    case 'open-game': void openGameById(id); break;
    case 'share-game': showShareGame(id); break;
    case 'copy-invite': {
      const input = $('game-invite-link');
      if (input) {
        void navigator.clipboard?.writeText(input.value).then(() => message('Ссылка скопирована')).catch(() => {
          input.focus(); input.select(); message('Выделил ссылку — её можно скопировать');
        });
        if (!navigator.clipboard) { input.focus(); input.select(); }
      }
      break;
    }
    case 'confirm-attendance': void act('confirmAttendance', { bookingId: id, attending: true, revision: Number(button.dataset.revision ?? 0) }, 'Участие подтверждено'); break;
    case 'ask-decline-attendance':
      openDialog(`${dialogHead('Не сможешь прийти?')}<p class="dialog-p">Твоё место освободится. Если планы изменятся, можно будет подать новую заявку.</p><button class="danger" type="button" data-action="decline-attendance" data-id="${esc(id)}" data-revision="${Number(button.dataset.revision ?? 0)}">Не смогу, выйти из игры</button>`);
      break;
    case 'decline-attendance': void act('confirmAttendance', { bookingId: id, attending: false, revision: Number(button.dataset.revision ?? 0) }, 'Ты вышел из игры. Место свободно.'); break;
    case 'ask-finish':
      openDialog(`${dialogHead('Закончили раньше?')}<p class="dialog-p">Площадка станет свободной сейчас. В прогресс запишем только сыгранное время.</p><button class="action" type="button" data-action="finish-game" data-id="${esc(id)}">Завершить игру и освободить площадку</button>`);
      break;
    case 'finish-game': void act('finish', { bookingId: id }, 'Игра завершена. Площадка свободна.'); break;
    case 'ask-extend':
      openDialog(`${dialogHead('Продлить игру?')}<p class="dialog-p">Добавим ${BOOKING_EXTENSION_MINUTES} минут, если площадка и участники свободны. Продление доступно один раз.</p><button class="action" type="button" data-action="extend-game" data-id="${esc(id)}">Продлить на ${BOOKING_EXTENSION_MINUTES} минут</button>`);
      break;
    case 'extend-game': void act('extend', { bookingId: id }, 'Игра продлена на 30 минут'); break;
    case 'player-profile': void showPlayerProfile(id); break;
    case 'progress-visibility':
      void act('settings', { showSportsProgress: state.profile.showSportsProgress === false }, 'Видимость прогресса обновлена');
      break;
    case 'achievements': showAchievements(); break;
    case 'day-before': chooseDate(moveDate(date, -1)); break;
    case 'day-after': chooseDate(moveDate(date, 1)); break;
    case 'close-schedule': closeSchedule(); break;
    case 'close-dialog': appDialog.close(); break;
    case 'retry': void loadDay(true); break;
    case 'find-game': {
      if (tab !== 'map') setTab('map');
      gameSearch.open();
      break;
    }
    case 'pick-range': showBookingForm(); break;
    case 'show-next-game': void showNextGame(id, button); break;
    case 'repeat-booking': repeatBooking(id); break;
    case 'ask-cancel':
      openDialog(`${dialogHead('Отменить бронь?')}<p class="dialog-p">Это время снова станет свободным. ${isDemo ? 'В демо сообщения не отправляются.' : state.botAvailable ? 'Бот предупредит тех, кто включил уведомления.' : 'Сейчас бот недоступен. Предупреди участников об отмене.'}</p><button class="danger" data-action="cancel-booking" data-id="${esc(id)}">Да, отменить бронь</button>`);
      break;
    case 'cancel-booking': void act('cancel', { bookingId: id }, 'Бронь отменена'); break;
    case 'join': void act('join', { bookingId: id }, 'Заявка отправлена'); break;
    case 'join-waitlist': void act('joinWaitlist', { bookingId: id }, 'Ты в листе ожидания. Проверяй «Мои брони».'); break;
    case 'leave-waitlist': void act('leaveWaitlist', { bookingId: id }, 'Ты вышел из листа ожидания'); break;
    case 'confirm-waitlist': void act('confirmWaitlist', { bookingId: id, revision: Number(button.dataset.revision ?? 0) }, 'Ты в игре'); break;
    case 'ask-leave-game':
      openDialog(`${dialogHead('Выйти из игры?')}<p class="dialog-p">Твоё место освободится.</p><button class="danger" data-action="leave-game" data-id="${esc(id)}">Да, выйти из игры</button>`);
      break;
    case 'leave-game': void act('leaveGame', { bookingId: id }, 'Ты вышел из игры'); break;
    case 'accept-join':
    case 'reject-join': void act('reviewJoin', { requestId: id, accept: action === 'accept-join' }, 'Заявка обработана'); break;
    case 'accept-friend':
    case 'reject-friend': void act('reviewFriend', { userId: id, accept: action === 'accept-friend' }, action === 'accept-friend' ? 'Друг добавлен' : 'Запрос отклонён'); break;
    case 'remove-friend': void act('removeFriend', { userId: id }); break;
    case 'played': void act('played', { bookingId: id }, 'Игра отмечена'); break;
    case 'sport-skill-picker': showSportSkillPicker(button.dataset.sport); break;
    case 'choose-sport-skill': {
      const sport = button.dataset.sport;
      if (!SPORTS.some(item => item.name === sport) || !['any',...Object.keys(SKILL_RANKS)].includes(id)) break;
      const skills = sportsSkills(state.profile?.sportsSkills);
      if (id === 'any') delete skills[sport]; else skills[sport] = id;
      void act('settings', {sportsSkills:skills}, 'Уровень сохранён');
      break;
    }
    case 'team': void act('settings', { team: id }); break;
    case 'edit-profile': showProfileForm(); break;
    case 'allow-waitlist-bot':
      allowBot(() => {
        if (tab === 'mine') renderMine();
        if (dialogState?.bookingId) showBooking(dialogState.bookingId);
        message('Бот сможет присылать предложения из листа ожидания');
      });
      break;
    case 'notification-mode': askNotificationMode(id); break;
    case 'map-style': setMapStyle(id); break;
    case 'pair-streak': showPairStreak(id); break;
    case 'streak': showStreak(); break;
    case 'streak-mine': {
      appDialog.close();
      setTab('mine');
      const history = $('past-games');
      if (history) {
        history.open = true;
        history.querySelector('summary').focus();
      }
      break;
    }
  }
});

document.addEventListener('submit', (event) => {
  if (event.target.id === 'reschedule-time-form') {
    event.preventDefault();
    if (!dialogState?.rescheduleId) return;
    const fields = new FormData(event.target);
    const targetDate = fields.get('date');
    const startMinute = readMinute(fields.get('start'));
    const endMinute = readMinute(fields.get('end'));
    const game = gameById(dialogState.rescheduleId);
    if (!game || !isDateKey(targetDate) || targetDate < today() || targetDate > moveDate(today(),14)
      || !Number.isInteger(startMinute) || !Number.isInteger(endMinute) || startMinute < OPEN_MINUTE || endMinute > CLOSE_MINUTE
      || startMinute >= endMinute || endMinute - startMinute > bookingDurationLimit(game.venueId) || timeAt(targetDate,startMinute) <= Date.now()) {
      showDialogError('Выбери будущее время с 09:00 до 21:00 в пределах двух недель и лимита площадки.'); return;
    }
    void act('reschedule', { bookingId: game.id, date: targetDate, startMinute, endMinute, revision: dialogState.revision }, 'Игра перенесена. Состав сохранён.', targetDate);
    return;
  }
  if (event.target.id === 'venue-watch-form') {
    event.preventDefault();
    const fields = new FormData(event.target);
    const data = { venueId: fields.get('venueId'), date: fields.get('date'), startMinute: readMinute(fields.get('start')),
      endMinute: readMinute(fields.get('end')), minDuration: Number(fields.get('minDuration')) };
    if (!isDateKey(data.date) || data.date < today() || data.date > moveDate(today(),14)
      || !Number.isInteger(data.startMinute) || !Number.isInteger(data.endMinute) || data.startMinute < OPEN_MINUTE || data.endMinute > CLOSE_MINUTE
      || data.startMinute >= data.endMinute || timeAt(data.date,data.endMinute) <= Date.now()
      || !Number.isInteger(data.minDuration) || data.minDuration < 1 || data.minDuration > bookingDurationLimit(data.venueId) || data.minDuration > data.endMinute-data.startMinute) {
      showDialogError('Укажи дату, будущее окно с 09:00 до 21:00 и длительность, которая в него помещается.'); return;
    }
    const submit = () => void act('watchVenue', data, 'Подписка создана. Проверяем свободное время.', data.date);
    if (!watchInTelegram() || botWriteAccess) submit(); else allowBot(submit);
    return;
  }
  if (event.target.id === 'profile-name-form') {
    event.preventDefault();
    const fields = new FormData(event.target);
    const firstName = String(fields.get('firstName') ?? '').trim();
    const lastName = String(fields.get('lastName') ?? '').trim();
    if (!firstName || !lastName) {
      showDialogError('Укажи имя и фамилию.');
      return;
    }
    void act('saveProfile', { firstName, lastName }, 'Профиль сохранён');
    return;
  }
  if (event.target.id === 'booking-time-form') {
    event.preventDefault();
    submitBooking(event.target);
    return;
  }
  if (event.target.id !== 'friend-form') return;
  event.preventDefault();
  const query = new FormData(event.target).get('query').trim();
  if (query) void act('addFriend', { query }, 'Запрос отправлен');
});

document.addEventListener('change', (event) => {
  if (event.target.id === 'schedule-calendar') { if (isDateKey(event.target.value)) chooseDate(event.target.value); return; }

});

document.addEventListener('input', (event) => {
  if (['booking-time-form','reschedule-time-form'].includes(event.target.form?.id)) syncTelegramSubmit();
  if (event.target.form?.id !== 'booking-time-form') return;
  refreshBookingSummary();
  if (event.target.name !== 'maxParticipants') return;
  const minimum = event.target.form.elements.minParticipants;
  const maximum = Number(event.target.value);
  if (minimum && Number.isInteger(maximum) && maximum >= 1 && maximum <= 100) {
    minimum.max = String(maximum);
    if (Number(minimum.value) > maximum) minimum.value = String(maximum);
    refreshBookingSummary();
  }
});

appDialog.addEventListener('close', () => {
  if (appDialog.open) return;
  dialogState = null;
  syncTelegramSubmit();
  if (document.activeElement === document.body && document.body.classList.contains('schedule-open')) {
    schedule.querySelector('.close-schedule').focus({ preventScroll: true });
  }
  resetBackButton();
  flushStreakCelebration();
});
document.addEventListener('keydown', (event) => {
  if (appDialog.open || !document.body.classList.contains('schedule-open')) return;
  if (event.key === 'Escape') closeSchedule();
  if (event.key !== 'Tab') return;
  const controls = [...schedule.querySelectorAll('button:not(:disabled)')];
  const first = controls[0];
  const last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || pending) return;
  if (date < today()) date = today();
  void loadDay();
});

$('pins').innerHTML = VENUES.map((place) => {
  const point = pins[place.id];
  return `<button type="button" class="pin" data-venue="${place.id}" style="left:${point.x * 100}%;top:${point.y * 100}%;--court-color:${place.color}" aria-label="${esc(place.name)}">
    <span class="pin-icon">${icon(place.icon)}</span><span class="pin-name">${esc(place.shortName)}</span></button>`;
}).join('');
$('mode').hidden = !isDemo;
let savedMapStyle = 'satellite';
try { savedMapStyle = localStorage.getItem('letovo-fit-map-style') ?? 'satellite'; } catch {}
setMapStyle(savedMapStyle, false);
const mapViewport = $('map-viewport');
resizeMap();
mountMapGestures(mapViewport, { map: $('map-pan'), setWidth: setMapWidth, minWidthScale: MAP_WORLD_SCALE, getMinWidth: minimumMapWidth, maxWidth: 1600 * MAP_WORLD_SCALE });
mapViewport.addEventListener('pointermove', () => {
  if (mapViewport.classList.contains('is-dragging')) mapTouched = true;
});
mapViewport.addEventListener('wheel', () => { mapTouched = true; }, { passive: true });
mapViewport.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key.startsWith('Arrow')) mapTouched = true;
  if (!['+', '=', '-', '0'].includes(event.key)) return;
  event.preventDefault();
  const width = $('map-pan').offsetWidth;
  zoomMap(event.key === '0' ? 0 : event.key === '-' ? -width / 5 : width / 4);
});
mapViewport.addEventListener('dblclick', event => {
  if (event.target.closest('button') || event.button !== 0) return;
  event.preventDefault();
  const bounds = mapViewport.getBoundingClientRect();
  const width = $('map-pan').offsetWidth;
  zoomMap(width > minimumMapWidth() + 1 ? 0 : width * .8, {
    x: event.clientX - bounds.left, y: event.clientY - bounds.top,
  });
});
const mapSizeObserver = new ResizeObserver(queueMapResize);
for (const element of [mapViewport, document.querySelector('.top-bar'), $('next-game'), $('game-search'), document.querySelector('.dock-wrap')]) mapSizeObserver.observe(element);
window.addEventListener('resize', queueMapResize);
window.visualViewport?.addEventListener('resize', queueMapResize);
connectTelegram();
if (!offlineDemo && !telegram) $('telegram-sdk').addEventListener('load', () => {
  telegram = window.Telegram?.WebApp;
  if (!telegram) return;
  const session = telegramSession(telegram, location.hash, window.TelegramWebviewProxy);
  if (session.isDemo) return;
  if (isDemo) {
    // A late SDK can restore a client session without the URL fragment.
    // Discard the demo before accepting any authenticated action.
    appDialog.close();
    setTab('map');
    state = blank;
    stateDate = null;
    date = today();
    $('mode').hidden = true;
    $('next-game').hidden = true;
    isDemo = false;
  }
  botWriteAccess = Boolean(telegram.initDataUnsafe?.user?.allows_write_to_pm);
  connectTelegram();
  if (!initData) {
    initData = session.initData;
    startParam = session.startParam;
    pendingInvitationId = invitationFromUrl();
    void loadDay(true);
  }
}, { once: true });
queueMapResize();
const gameSearch = mountGameSearch($('finder-dialog'), {
  onToggle: () => { resetBackButton(); flushStreakCelebration(); scheduleGameRefresh(); },
  showGame: showBooking,
  watchVenue: showWatchForm,
  getSnapshot: () => ({ date, stateDate, state, hasError: !$('error-bar').hidden }),
  chooseDate: (next) => next === date && !$('error-bar').hidden ? void loadDay(true) : chooseDate(next),
  openBooking: ({ venueId, startMinute, endMinute }) => {
    if (pending) return;
    venue = venueFor(venueId);
    renderMap();
    renderSchedule({ reset: true });
    showBookingForm(undefined, { startMinute, endMinute });
  },
});
renderMap();
void loadDay(true);

scheduleDrawer = mountScheduleDrawer({sheet:schedule, handle:document.querySelector('.drawer-handle'), dragArea:document.querySelector('.schedule-drag-area'),
  backdrop:document.querySelector('.drawer-backdrop'),
  isEnabled:() => document.body.classList.contains('schedule-open'), onClose:closeSchedule});

function flushStreakCelebration() {
  if (pendingStreakCelebration === null || appDialog.open || $('finder-dialog').open) return;
  const weeks = pendingStreakCelebration;
  pendingStreakCelebration = null;
  showStreakGrowth({badge:$('streak'),countNode:$('streak-count'),banner:$('streak-celebration'),valueNode:$('streak-celebration-value'),
    text:`${weeks} ${plural(weeks,['неделя','недели','недель'])} подряд`});
}
mountMicroInteractions(document);
