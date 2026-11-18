import { drawCampus, pins } from './campus.mjs';
import { demoRequest } from './demo.mjs';
import { CLOSE_MINUTE, MINUTE_MS, OPEN_MINUTE, TEAMS, VENUES, moveDate, timeAt, today } from './domain.mjs';

const telegram = window.Telegram?.WebApp;
const isDemo = !telegram?.initData && (!telegram?.platform || telegram.platform === 'unknown');
const venueIcons = { stadium: 'sports_soccer', 'tennis-1': 'sports_tennis', 'tennis-2': 'sports_tennis', multi: 'sports_basketball' };
const pinNames = { stadium: 'Стадион', 'tennis-1': 'Корт 1', 'tennis-2': 'Корт 2', multi: 'Баскетбол' };
const tabNames = ['map', 'mine', 'friends', 'settings'];
const $ = (id) => document.getElementById(id);
const appDialog = $('dialog');
const schedule = $('schedule-card');
const sheetBackground = document.querySelectorAll('[data-sheet-background]');
const mobile = matchMedia('(max-width: 760px)');
const weekday = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', timeZone: 'UTC' });
const shortDay = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const toDate = (value) => new Date(`${value}T12:00:00Z`);
const minuteText = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const intervalText = ({ startMinute, endMinute }) => `${minuteText(startMinute)}–${minuteText(endMinute)}`;
const startsAt = ({ date, startMinute }) => timeAt(date, startMinute);
const endsAt = ({ date, endMinute }) => timeAt(date, endMinute);
const venueFor = (id) => VENUES.find((venue) => venue.id === id);
const teamFor = (id) => TEAMS.find((team) => team.id === id);
const telegramHandle = (person) => person?.username ? `@${person.username}` : '';
const requiresProfile = () => !isDemo && state.profile?.profileComplete === false;
const blank = { profile: null, bookings: [], friends: [], friendGames: [], requests: [], mine: [] };

let date = isDemo ? moveDate(today(), 1) : today();
let venue = VENUES[0];
let tab = 'map';
let state = blank;
let stateDate = null;
let loadNumber = 0;
let pending = false;
let dialogState = null;
let toastTimer;
let scheduleTarget;
let promptedForProfile = false;
let botWriteAccess = Boolean(telegram?.initDataUnsafe?.user?.allows_write_to_pm);

telegram?.ready?.();
if (!isDemo) {
  telegram?.expand?.();
  telegram?.setHeaderColor?.('#142019');
  telegram?.setBackgroundColor?.('#142019');
  telegram?.BackButton?.onClick(() => {
    if (appDialog.open) appDialog.close();
    else if (document.body.classList.contains('schedule-open')) closeSchedule();
    else setTab('map');
  });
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
  const display = telegramHandle(person) || person.name;
  const fullName = person.name !== display ? person.name : '';
  const details = [fullName, label, team?.name].filter(Boolean).join(' · ');
  return `<span class="person"><span class="avatar" style="--team:${color}">${avatarMarkup(person)}</span><span class="person-body"><b>${esc(display)}</b>${details ? `<small>${esc(details)}</small>` : ''}</span></span>`;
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
  const description = requestStatus ?? [telegramHandle(booking.host) || booking.host?.name, places].filter(Boolean).join(' · ');
  return [booking.relation === 'friend' ? 'friend' : 'open', label, description, 'chevron_right'];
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
  $('profile-avatar').innerHTML = avatarMarkup(profile);
  $('profile-avatar').style.setProperty('--team', team?.color ?? '#9db29c');
  $('profile-name').textContent = telegramHandle(profile) || profile.name;
  $('profile').setAttribute('aria-label', `Профиль ${telegramHandle(profile) || profile.name}`);
  $('profile-team').textContent = team?.name ?? 'Летово';
  $('streak-count').textContent = profile.streak;
  $('streak-unit').textContent = plural(profile.streak, ['неделя', 'недели', 'недель']);
  $('mine-dot').hidden = state.requests.length === 0;
  $('friends-dot').hidden = !state.friends.some((person) => person.status === 'incoming');
}

function renderMap() {
  for (const control of document.querySelectorAll('[data-venue]')) {
    const selected = control.dataset.venue === venue.id;
    control.classList.toggle('is-selected', selected);
    control.setAttribute('aria-pressed', String(selected));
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
  list.innerHTML = timeline.map((item) => {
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
  if (reset) {
    const first = list.querySelector('[data-ended="false"]');
    list.scrollTop = first?.offsetTop ?? 0;
  } else {
    list.scrollTop = previousScroll;
  }
}

function renderMine() {
  const incoming = state.requests.map((request) => `<div class="row">${personMarkup(request.person, `${venueFor(request.venueId).name} · ${dateLine(request)}`)}
      <span class="row-actions"><button class="secondary" data-action="reject-join" data-id="${esc(request.id)}">Отклонить</button><button class="action" data-action="accept-join" data-id="${esc(request.id)}">Принять</button></span></div>`).join('');
  const list = [...state.mine].sort((a, b) => {
    const left = endsAt(a);
    const right = endsAt(b);
    const now = Date.now();
    const aPast = left <= now;
    const bPast = right <= now;
    return aPast !== bPast ? Number(aPast) - Number(bPast) : aPast ? right - left : left - right;
  });
  const visits = list.map((booking) => {
    const place = venueFor(booking.venueId);
    const started = startsAt(booking) <= Date.now();
    const ended = endsAt(booking) <= Date.now();
    const label = booking.relation === 'mine'
      ? (booking.visibility === 'closed' ? 'Закрытая бронь' : 'Твоя открытая игра')
      : `Организатор · ${telegramHandle(booking.host) || booking.host?.name || 'Участник'}`;
    const action = booking.played
      ? '<span class="played-label">Сыграно</span>'
      : ended ? `<button class="action" data-action="played" data-id="${esc(booking.id)}">Отметить игру</button>`
        : !started && booking.relation === 'mine'
          ? `<button class="danger" data-action="ask-cancel" data-id="${esc(booking.id)}">Отменить бронь</button>` : '';
    return `<div class="row booking-row"><span class="person"><span class="venue-emblem">${icon(venueIcons[place.id])}</span><span class="person-body"><b>${esc(place.name)}</b><small>${dateLine(booking)} · ${esc(label)}</small></span></span><span class="row-actions">${action}</span></div>`;
  }).join('');
  $('mine-content').innerHTML = `${incoming ? `<section class="panel"><h2>Хотят сыграть с тобой</h2>${incoming}</section>` : ''}<section class="panel"><h2>Твои игры</h2>${visits || '<p class="hint">Забронируй свободное время на карте или подай заявку на открытую игру.</p>'}</section>`;
}

function renderFriends() {
  const games = (state.friendGames ?? []).map((booking) => {
    const place = venueFor(booking.venueId);
    return `<article class="friend-game">
      <div class="friend-game-head"><div><h3>${esc(place.name)}</h3><p>${dateLine(booking)}</p></div>${placesText(booking) ? `<small>${placesText(booking)}</small>` : ''}</div>
      <div class="friend-game-actions">${personMarkup(booking.host)}<button class="action" type="button" data-action="join" data-id="${esc(booking.id)}">Подать заявку</button></div>
    </article>`;
  }).join('');
  const friends = state.friends.map((friend) => {
    const id = esc(friend.id);
    let buttons;
    if (friend.status === 'incoming') buttons = `<button class="secondary" data-action="reject-friend" data-id="${id}">Отклонить</button><button class="action" data-action="accept-friend" data-id="${id}">Принять</button>`;
    else buttons = `<button class="secondary" data-action="remove-friend" data-id="${id}">${friend.status === 'outgoing' ? 'Отозвать' : 'Удалить'}</button>`;
    const label = friend.status === 'outgoing' ? 'Запрос отправлен' : friend.status === 'incoming' ? 'Запрос в друзья' : undefined;
    return `<div class="row">
      ${personMarkup(friend, label)}
      <span class="row-actions">${buttons}</span>
    </div>`;
  }).join('');
  $('friends-content').innerHTML = `<section class="panel"><h2>Ближайшие игры друзей</h2>
    ${games || '<p class="hint">Пока нет открытых игр друзей, к которым можно присоединиться.</p>'}</section>
  <section class="panel"><h2>Добавить друга</h2><form id="friend-form" class="friend-form">
    <input name="query" maxlength="64" required aria-label="Имя пользователя или ID в Telegram" placeholder="@имя или Telegram ID" spellcheck="false" autocapitalize="none">
    <button class="action" type="submit">${icon('add')} Добавить</button></form>
    <p class="hint">${isDemo ? 'В демо попробуй @demo_player_104.' : 'Друг должен хотя бы раз открыть приложение.'}</p>
  </section><section class="panel"><h2>Список друзей</h2>${friends || '<p class="hint">Здесь появятся друзья и запросы.</p>'}</section>`;
}

function renderSettings() {
  const profile = state.profile;
  if (!profile) return;
  const hasTeam = Boolean(teamFor(profile.team));
  const choices = TEAMS.map((team) => `<button type="button" data-action="team" data-id="${team.id}" aria-pressed="${profile.team === team.id}"><i style="--color:${team.color}"></i>${team.name}</button>`);
  const remindersAvailable = isDemo || state.remindersAvailable;
  const remindersHint = isDemo
    ? 'Демо. Сообщения не отправляются.'
    : remindersAvailable ? 'Бот напомнит за 30 минут до начала игры.' : 'Бот пока не отправляет напоминания.';
  const botSettings = isDemo || !state.botAvailable ? '' : `<section class="panel">
    <div class="row"><div><h2>Заявки в Telegram</h2>
      <p class="hint">Бот пришлёт заявки на твои игры и ответы организаторов.</p></div>
      ${botWriteAccess ? '' : '<button class="secondary" type="button" data-action="allow-bot">Разрешить</button>'}</div>
  </section>`;
  $('settings-content').innerHTML = `<section class="panel">
    <h2>Профиль</h2>
    <div class="row">
      ${personMarkup(profile, profile.username || isDemo ? '' : `Telegram ID · ${profile.id}`)}
      <button class="secondary profile-edit" type="button" data-action="edit-profile">${profile.profileComplete ? 'Изменить имя' : 'Указать имя'}</button>
    </div>
  </section>${botSettings}<section class="panel">
    <h2>Команды Летово</h2>
    <p class="hint">Укажи свою команду. Её название и цвет рамки будут видны в профиле и открытых играх.</p>
    <div class="team-options">${choices.join('')}<button type="button" data-action="team" data-id="" aria-pressed="${!hasTeam}">Без команды</button></div>
  </section><section class="panel">
    <div class="row"><div><h2>Напоминания в Telegram</h2><p class="hint" id="reminders-hint">${remindersHint}</p></div>
    <button class="toggle" type="button" role="switch" aria-label="Напоминания в Telegram" aria-describedby="reminders-hint" aria-checked="${remindersAvailable && Boolean(profile.reminders)}" data-action="reminders" ${remindersAvailable ? '' : 'disabled'}></button></div>
  </section><section class="panel"><div class="row"><div><h2>Недельная серия</h2><p class="hint">${profile.playedThisWeek ? 'Игра на этой неделе отмечена.' : 'Отметь завершённую игру, чтобы продолжить серию.'}</p></div>
    <button class="secondary" data-action="streak">${icon('local_fire_department')} ${profile.streak}</button></div></section>
  ${isDemo ? '<a class="action telegram-launch" href="https://t.me/LetovoSportBot?startapp">Открыть в Telegram</a>' : ''}`;
}

function renderAll(options) {
  renderProfile();
  renderMap();
  renderSchedule(options);
  if (tab === 'mine') renderMine();
  if (tab === 'friends') renderFriends();
  if (tab === 'settings') renderSettings();
}

function message(value) {
  clearTimeout(toastTimer);
  $('toast').textContent = value;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3600);
}

function resetBackButton() {
  if (isDemo) return;
  const back = telegram?.BackButton;
  if (appDialog.open || (mobile.matches && document.body.classList.contains('schedule-open')) || tab !== 'map') back?.show();
  else back?.hide();
}

function setTab(next) {
  tab = next;
  closeSchedule(false);
  for (const name of tabNames) $(`view-${name}`).hidden = name !== tab;
  for (const button of document.querySelectorAll('.dock [data-tab]')) {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (tab === 'mine') renderMine();
  if (tab === 'friends') renderFriends();
  if (tab === 'settings') renderSettings();
  window.scrollTo({ top: 0, behavior: 'instant' });
  resetBackButton();
}

function selectVenue(id, control) {
  const next = venueFor(id);
  if (!next) return;
  venue = next;
  renderMap();
  if (mobile.matches) {
    scheduleTarget = control;
    document.body.classList.add('schedule-open');
    sheetBackground.forEach((element) => { element.inert = true; });
    schedule.setAttribute('role', 'dialog');
    schedule.setAttribute('aria-modal', 'true');
    document.querySelector('.close-schedule').focus({ preventScroll: true });
  }
  renderSchedule({ reset: true });
  resetBackButton();
}

function closeSchedule(restore = true) {
  if (!document.body.classList.contains('schedule-open')) return;
  document.body.classList.remove('schedule-open');
  sheetBackground.forEach((element) => { element.inert = false; });
  schedule.removeAttribute('role');
  schedule.removeAttribute('aria-modal');
  if (restore) scheduleTarget?.focus({ preventScroll: true });
  resetBackButton();
}

function openDialog(markup, details = null) {
  dialogState = details;
  $('dialog-content').innerHTML = markup;
  if (!appDialog.open) appDialog.showModal();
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

function showBookingForm(freeEnd) {
  if (stateDate !== date) return;
  if (requiresProfile()) { showProfileForm(); return; }
  const free = dayTimeline().find((item) => !item.id && (freeEnd === undefined || item.endMinute === freeEnd));
  if (!free) { renderSchedule(); return; }
  const { startMinute, endMinute } = free;
  const initialEnd = Math.min(startMinute + 60, endMinute);
  openDialog(`${dialogHead('Забронировать площадку')}
    <p class="dialog-p">${esc(venue.name)} · ${longDate.format(toDate(date))}</p>
    <form id="booking-time-form" class="booking-time-form" novalidate>
      <div class="time-fields">
        <label>Начало<input name="start" type="time" required step="60" value="${minuteText(startMinute)}" aria-describedby="free-time"></label>
        <label>Конец<input name="end" type="time" required step="60" value="${minuteText(initialEnd)}" aria-describedby="free-time"></label>
      </div>
      <p id="free-time" class="dialog-p">Свободно с ${minuteText(startMinute)} до ${minuteText(endMinute)} по Москве.</p>
      <label class="capacity-field"><span>Максимум участников</span><input name="maxParticipants" type="number" inputmode="numeric" min="1" max="100" step="1" value="4" required aria-describedby="capacity-hint"></label>
      <p id="capacity-hint" class="dialog-p">С учётом организатора.</p>
      <div class="visibility-options" role="group" aria-label="Кто может присоединиться">
        <button type="button" class="visibility" data-visibility="open" aria-pressed="true">${icon('group')} Открытая<small>Можно подать заявку на игру.</small></button>
        <button type="button" class="visibility" data-visibility="closed" aria-pressed="false">${icon('lock')} Закрытая<small>Состав скрыт, заявки отключены.</small></button>
      </div>
      <p id="dialog-error" class="dialog-error" role="alert" hidden></p>
      <button type="submit" class="action">${icon('check')} Подтвердить бронь</button>
    </form>`,
  { venueId: venue.id, date, visibility: 'open' });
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
  const data = new FormData(form);
  const startMinute = readMinute(data.get('start'));
  const endMinute = readMinute(data.get('end'));
  const maxParticipants = Number(data.get('maxParticipants'));
  if (!Number.isFinite(startMinute) || !Number.isFinite(endMinute)) {
    showDialogError('Укажи время начала и конца игры.');
    return;
  }
  if (endMinute <= startMinute) {
    showDialogError('Время окончания должно быть позже начала.');
    return;
  }
  if (!Number.isInteger(maxParticipants) || maxParticipants < 1 || maxParticipants > 100) {
    showDialogError('Укажи целое число участников от 1 до 100.');
    return;
  }
  if (dialogState.date !== date || dialogState.venueId !== venue.id) {
    showDialogError('Расписание изменилось. Выбери время ещё раз.');
    return;
  }
  const free = dayTimeline().some((item) => !item.id && item.startMinute <= startMinute && endMinute <= item.endMinute);
  if (!free) {
    showDialogError('Выбери свободный промежуток, который ещё не начался.');
    return;
  }
  const occupied = state.mine.some((booking) => booking.date === date && booking.startMinute < endMinute && booking.endMinute > startMinute);
  if (occupied) {
    showDialogError('В это время у тебя уже есть другая игра.');
    return;
  }
  void act('book', { venueId: venue.id, startMinute, endMinute, maxParticipants, visibility: dialogState.visibility }, 'Площадка забронирована');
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
  if (own && startsLater) footer = `<button class="danger" data-action="ask-cancel" data-id="${esc(booking.id)}">Отменить бронь</button>`;
  else if (markable) footer = `<button class="action" data-action="played" data-id="${esc(booking.id)}">Отметить игру</button>`;
  else if (!own && !booking.myRequest && startsLater && seatsLeft(booking) !== 0) footer = `<button class="action" data-action="join" data-id="${esc(booking.id)}">${icon('group')} Попроситься в игру</button>`;
  else if (booking.myRequest) {
    const status = { pending: 'Заявка отправлена', accepted: 'Ты в игре', declined: 'Заявка отклонена' }[booking.myRequest];
    footer = `<div class="dialog-p">${status}</div>`;
  }
  const title = own ? 'Твоя бронь' : booking.relation === 'friend' ? 'Бронь друга' : 'Открытая игра';
  const countLine = booking.maxParticipants == null ? '' : `<p class="dialog-p"><strong>${booking.participantCount} из ${booking.maxParticipants}</strong> участников${seatsLeft(booking) === 0 ? ' · мест нет' : ''}</p>`;
  openDialog(`${dialogHead(title)}<p class="dialog-p">${esc(venue.name)} · ${dateLine(booking)}</p>
    ${countLine}${personMarkup(booking.host, 'Организатор')}${players.map((person) => personMarkup(person, 'Участник')).join('')}${footer}`);
}

async function request({ action, data, date: selectedDate }) {
  if (isDemo) return demoRequest({ action, data, date: selectedDate });
  const response = await fetch(action ? '/api/action' : '/api/state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: selectedDate, action, data, initData: telegram?.initData }),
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
    state = result;
    stateDate = selectedDate;
    renderAll({ reset });
    if (!promptedForProfile && requiresProfile() && !appDialog.open) showProfileForm();
  } catch (error) {
    if (version !== loadNumber) return;
    $('error-bar').textContent = error.message;
    $('error-bar').hidden = false;
    renderSchedule();
  }
}

async function act(action, data, success) {
  if (pending || !state.profile) return;
  pending = true;
  const requestedDate = date;
  const version = ++loadNumber;
  const disabled = [...document.querySelectorAll('button:not(:disabled)')].filter((button) => button.closest('dialog, #mine-content, #friends-content, #settings-content'));
  disabled.forEach((button) => { button.disabled = true; });
  try {
    const result = await request({ action, data, date: requestedDate });
    if (version === loadNumber) {
      state = result;
      stateDate = requestedDate;
      renderAll();
    } else {
      await loadDay();
    }
    if (appDialog.open) appDialog.close();
    if (success) message(success);
  } catch (error) {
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
    disabled.forEach((button) => { button.disabled = false; });
  }
}

function chooseDate(next) {
  if (pending || next === date || next < today() || next > moveDate(today(), 14)) return;
  date = next;
  void loadDay(true);
}

function askForReminders() {
  const active = Boolean(state.profile?.reminders);
  if (!active && requiresProfile()) { showProfileForm(); return; }
  if (isDemo || active) {
    void act('settings', { reminders: !active }, active ? 'Напоминания выключены' : 'Напоминания включены в демо');
    return;
  }
  allowBot(() => void act('settings', { reminders: true }, 'Напоминания включены'));
}

function allowBot(onAllowed) {
  function complete(allowed) {
    if (allowed) {
      botWriteAccess = true;
      onAllowed();
    } else {
      message('Разреши боту писать тебе в Telegram.');
    }
  }
  try {
    if (botWriteAccess) complete(true);
    else if (telegram?.requestWriteAccess) telegram.requestWriteAccess(complete);
    else complete(false);
  } catch {
    complete(false);
  }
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
    return;
  }
  switch (action) {
    case 'day-before': chooseDate(moveDate(date, -1)); break;
    case 'day-after': chooseDate(moveDate(date, 1)); break;
    case 'close-schedule': closeSchedule(); break;
    case 'close-dialog': appDialog.close(); break;
    case 'retry': void loadDay(true); break;
    case 'pick-range': showBookingForm(); break;
    case 'ask-cancel':
      openDialog(`${dialogHead('Отменить бронь?')}<p class="dialog-p">Это время снова станет свободным.</p><button class="danger" data-action="cancel-booking" data-id="${esc(id)}">Да, отменить бронь</button>`);
      break;
    case 'cancel-booking': void act('cancel', { bookingId: id }, 'Бронь отменена'); break;
    case 'join': void act('join', { bookingId: id }, 'Заявка отправлена'); break;
    case 'accept-join':
    case 'reject-join': void act('reviewJoin', { requestId: id, accept: action === 'accept-join' }, 'Заявка обработана'); break;
    case 'accept-friend':
    case 'reject-friend': void act('reviewFriend', { userId: id, accept: action === 'accept-friend' }, action === 'accept-friend' ? 'Друг добавлен' : 'Запрос отклонён'); break;
    case 'remove-friend': void act('removeFriend', { userId: id }); break;
    case 'played': void act('played', { bookingId: id }, 'Игра отмечена'); break;
    case 'team': void act('settings', { team: id }); break;
    case 'edit-profile': showProfileForm(); break;
    case 'allow-bot':
      allowBot(() => {
        renderSettings();
        message('Бот сможет присылать заявки и ответы');
      });
      break;
    case 'reminders': askForReminders(); break;
    case 'streak': showStreak(); break;
    case 'streak-mine': appDialog.close(); setTab('mine'); break;
  }
});

document.addEventListener('submit', (event) => {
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

appDialog.addEventListener('close', () => {
  dialogState = null;
  if (document.activeElement === document.body && document.body.classList.contains('schedule-open')) {
    schedule.querySelector('.close-schedule').focus({ preventScroll: true });
  }
  resetBackButton();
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
mobile.addEventListener('change', () => {
  if (!mobile.matches) closeSchedule(false);
  resetBackButton();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || pending) return;
  if (date < today()) date = today();
  void loadDay();
});

drawCampus($('campus'));
$('pins').innerHTML = VENUES.map((place) => {
  const point = pins[place.id];
  return `<button type="button" class="pin" data-venue="${place.id}" style="left:${point.x * 100}%;top:${point.y * 100}%" aria-label="${esc(place.name)}">
    <span class="pin-icon">${icon(venueIcons[place.id])}</span><span class="pin-name">${pinNames[place.id]}</span></button>`;
}).join('');
$('venue-strip').innerHTML = VENUES.map((place) => `<button type="button" class="venue-button" data-venue="${place.id}">${icon(venueIcons[place.id])}${esc(place.name)}</button>`).join('');
$('venue-count').textContent = `${VENUES.length} ${plural(VENUES.length, ['площадка', 'площадки', 'площадок'])}`;
$('mode').hidden = !isDemo;
renderMap();
void loadDay(true);
