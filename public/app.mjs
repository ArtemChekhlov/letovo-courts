import { drawCampus, pins } from './campus.mjs';
import { demoRequest } from './demo.mjs';
import { HOURS, TEAMS, VENUES, moveDate, slotEndsAt, slotStartsAt, today } from './domain.mjs';

const telegram = window.Telegram?.WebApp;
const isDemo = !telegram?.initData && (!telegram?.platform || telegram.platform === 'unknown');
const venueIcons = { stadium: 'sports_soccer', 'tennis-1': 'sports_tennis', 'tennis-2': 'sports_tennis', multi: 'sports_basketball' };
const pinNames = { stadium: 'Стадион', 'tennis-1': 'Корт 1', 'tennis-2': 'Корт 2', multi: 'Универсальная' };
const tabNames = ['map', 'mine', 'friends', 'settings'];
const $ = (id) => document.getElementById(id);
const appDialog = $('dialog');
const mobile = matchMedia('(max-width: 760px)');
const weekday = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', timeZone: 'UTC' });
const shortDay = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: 'UTC' });
const longDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const toDate = (value) => new Date(`${value}T12:00:00Z`);
const hourText = (hour) => `${String(hour).padStart(2, '0')}:00`;
const venueFor = (id) => VENUES.find((venue) => venue.id === id);
const teamFor = (id) => TEAMS.find((team) => team.id === id);
const blank = { profile: null, bookings: [], friends: [], requests: [], mine: [] };

let date = isDemo ? moveDate(today(), 1) : today();
let venue = VENUES[0];
let tab = 'map';
let state = blank;
let stateDate = null;
let loadNumber = 0;
let pending = false;
let dialogState = null;
let toastTimer;
let slotTarget;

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
  return `<span>${esc(initials(person?.name))}</span>${image}`;
}

function personMarkup(person, label) {
  if (!person) return '';
  const color = teamFor(person.team)?.color ?? '#657f6c';
  return `<span class="person"><span class="avatar" style="background:${color}">${avatarMarkup(person)}</span><span class="person-body"><b>${esc(person.name)}</b><small>${esc(label ?? (person.username ? '@' + person.username : ''))}</small></span></span>`;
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
  return `${longDate.format(toDate(booking.date))} · ${hourText(booking.hour)}–${hourText(booking.hour + 1)}`;
}

function slotView(booking, past) {
  if (!booking) {
    return past ? ['past', 'Прошло', '', 'schedule'] : ['free', 'Свободно', 'Можно забронировать', 'add'];
  }
  if (booking.relation === 'mine') {
    return ['mine', 'Твоя бронь', booking.visibility === 'open' ? 'Открытая игра' : 'Закрытая игра', 'check'];
  }
  if (booking.visibility === 'closed') return ['closed', 'Закрытая бронь', 'Занято', 'lock'];
  const label = booking.relation === 'friend' ? 'Бронь друга' : 'Открытая игра';
  const description = {
    pending: 'Заявка отправлена', accepted: 'Ты в игре', declined: 'Заявка отклонена',
  }[booking.myRequest] ?? booking.host?.name ?? '';
  return [booking.relation === 'friend' ? 'friend' : 'open', label, description, 'chevron_right'];
}

function renderProfile() {
  const profile = state.profile;
  if (!profile) return;
  const team = teamFor(profile.team);
  $('profile-avatar').innerHTML = avatarMarkup(profile);
  $('profile-avatar').style.setProperty('--team', team?.color ?? '#9db29c');
  $('profile-name').textContent = profile.name;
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
  const previousScroll = $('slots').scrollTop;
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
  $('date-strip').innerHTML = Array.from({ length: 7 }, (_, index) => {
    const day = moveDate(min, offset + index);
    const relative = dateTitle(day);
    return `<button type="button" class="date-chip" data-date="${day}" ${day === date ? 'aria-current="date"' : ''} aria-label="${relative}, ${longDate.format(toDate(day))}"><span>${shortDay.format(toDate(day))}</span><strong>${toDate(day).getUTCDate()}</strong></button>`;
  }).join('');

  if (stateDate !== date || !state.profile) {
    $('slots').innerHTML = `<p class="slot-placeholder">${$('error-bar').hidden ? 'Загружаем расписание…' : 'Расписание недоступно.'}</p>`;
    $('slot-count').textContent = '';
    return;
  }
  const dayBookings = new Map(state.bookings.filter((booking) => booking.venueId === venue.id).map((booking) => [booking.hour, booking]));
  const upcoming = HOURS.filter((hour) => slotStartsAt(date, hour) > Date.now());
  const free = upcoming.filter((hour) => !dayBookings.has(hour)).length;
  $('slot-count').textContent = `${free} ${plural(free, ['свободный слот', 'свободных слота', 'свободных слотов'])}`;
  $('slots').innerHTML = HOURS.map((hour) => {
    const existing = dayBookings.get(hour);
    const past = !upcoming.includes(hour);
    const [status, title, description, mark] = slotView(existing, past);
    const disabled = (!existing && past) || status === 'closed';
    return `<button class="slot ${status}" type="button" data-slot="${hour}" ${disabled ? 'disabled' : ''}>
      <time><b>${hourText(hour)}</b><small>до ${hourText(hour + 1)}</small></time>
      <div><b>${title}</b>${description ? `<small>${esc(description)}</small>` : ''}</div>
      <span class="circle">${icon(mark)}</span>
    </button>`;
  }).join('');
  if (reset) {
    const first = $('slots').querySelector(`[data-slot="${upcoming[0] ?? HOURS.at(-1)}"]`);
    $('slots').scrollTop = first ? first.offsetTop - $('slots').offsetTop : 0;
  } else {
    $('slots').scrollTop = previousScroll;
  }
}

function renderMine() {
  const incoming = state.requests.map((request) => `<div class="row">${personMarkup(request.person, `${venueFor(request.venueId).name} · ${dateLine(request)}`)}
      <span class="row-actions"><button class="secondary" data-action="reject-join" data-id="${esc(request.id)}">Отклонить</button><button class="action" data-action="accept-join" data-id="${esc(request.id)}">Принять</button></span></div>`).join('');
  const list = [...state.mine].sort((a, b) => {
    const left = slotEndsAt(a.date, a.hour);
    const right = slotEndsAt(b.date, b.hour);
    const now = Date.now();
    const aPast = left <= now;
    const bPast = right <= now;
    return aPast !== bPast ? Number(aPast) - Number(bPast) : aPast ? right - left : left - right;
  });
  const visits = list.map((booking) => {
    const place = venueFor(booking.venueId);
    const started = slotStartsAt(booking.date, booking.hour) <= Date.now();
    const ended = slotEndsAt(booking.date, booking.hour) <= Date.now();
    const label = booking.relation === 'mine'
      ? (booking.visibility === 'closed' ? 'Закрытая бронь' : 'Твоя открытая игра')
      : `Игра с ${booking.host?.name ?? 'другим участником'}`;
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
  $('friends-content').innerHTML = `<section class="panel"><h2>Добавить друга</h2><form id="friend-form" class="friend-form">
    <input name="query" maxlength="64" required aria-label="Имя пользователя или ID в Telegram" placeholder="@имя или Telegram ID" spellcheck="false" autocapitalize="none">
    <button class="action" type="submit">${icon('add')} Добавить</button></form>
    <p class="hint">${isDemo ? 'В демо попробуй @demo_sasha.' : 'Друг должен хотя бы раз открыть приложение.'}</p>
  </section><section class="panel"><h2>Список друзей</h2>${friends || '<p class="hint">Здесь появятся друзья и запросы.</p>'}</section>`;
}

function renderSettings() {
  const profile = state.profile;
  if (!profile) return;
  const hasTeam = Boolean(profile.team);
  const choices = TEAMS.map((team) => `<button type="button" data-action="team" data-id="${team.id}" aria-pressed="${profile.team === team.id}"><i style="--color:${team.color}"></i>${team.name}</button>`);
  $('settings-content').innerHTML = `<section class="panel">
    <h2>Профиль</h2>${personMarkup(profile, profile.username ? '@' + profile.username : `Telegram ID · ${profile.id}`)}
    <p class="hint">Выбери цвет рамки профиля.</p>
    <div class="team-options">${choices.join('')}<button type="button" data-action="team" data-id="" aria-pressed="${!hasTeam}">Без цвета</button></div>
  </section><section class="panel">
    <div class="row"><div><h2>Напоминания в Telegram</h2><p class="hint">${isDemo ? 'Демо: сообщения не отправляются.' : 'Бот напомнит за 30 минут до начала игры.'}</p></div>
    <button class="toggle" type="button" role="switch" aria-label="Напоминания в Telegram" aria-checked="${Boolean(profile.reminders)}" data-action="reminders"></button></div>
  </section><section class="panel"><div class="row"><div><h2>Недельная серия</h2><p class="hint">${profile.playedThisWeek ? 'Игра на этой неделе отмечена.' : 'Отметь завершённую игру, чтобы продолжить серию.'}</p></div>
    <button class="secondary" data-action="streak">${icon('local_fire_department')} ${profile.streak}</button></div></section>`;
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
    slotTarget = control;
    document.body.classList.add('schedule-open');
    document.querySelector('.close-schedule').focus({ preventScroll: true });
  }
  renderSchedule({ reset: true });
  resetBackButton();
}

function closeSchedule(restore = true) {
  if (!document.body.classList.contains('schedule-open')) return;
  document.body.classList.remove('schedule-open');
  if (restore) slotTarget?.focus({ preventScroll: true });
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

function showSlot(hour) {
  if (stateDate !== date) return;
  const booking = state.bookings.find((item) => item.venueId === venue.id && item.hour === hour);
  if (!booking) {
    openDialog(`${dialogHead('Забронировать площадку')}<p class="dialog-p">${esc(venue.name)} · ${dateLine({ date, hour })}</p>
      <div class="visibility-options" role="group" aria-label="Кто может присоединиться">
        <button class="visibility" data-visibility="open" aria-pressed="true">${icon('group')} Открытая<small>Участники видны, можно подать заявку.</small></button>
        <button class="visibility" data-visibility="closed" aria-pressed="false">${icon('lock')} Закрытая<small>Состав скрыт, заявки отключены.</small></button>
      </div><button class="action" data-action="confirm-book">${icon('check')} Подтвердить бронь</button>`,
    { venueId: venue.id, hour, visibility: 'open' });
    return;
  }
  if (booking.visibility === 'closed' && booking.relation !== 'mine') return;
  const own = booking.relation === 'mine';
  const startsLater = slotStartsAt(booking.date, booking.hour) > Date.now();
  const markable = (own || booking.myRequest === 'accepted') && slotEndsAt(booking.date, booking.hour) <= Date.now() && !booking.played;
  const players = booking.participants?.filter((item) => item.id !== booking.host?.id) ?? [];
  let footer = '';
  if (own && startsLater) footer = `<button class="danger" data-action="ask-cancel" data-id="${esc(booking.id)}">Отменить бронь</button>`;
  else if (markable) footer = `<button class="action" data-action="played" data-id="${esc(booking.id)}">Отметить игру</button>`;
  else if (!own && !booking.myRequest && startsLater) footer = `<button class="action" data-action="join" data-id="${esc(booking.id)}">${icon('group')} Попроситься в игру</button>`;
  else if (booking.myRequest) {
    const status = { pending: 'Заявка отправлена', accepted: 'Ты в игре', declined: 'Заявка отклонена' }[booking.myRequest];
    footer = `<div class="dialog-p">${status}</div>`;
  }
  const title = own ? 'Твоя бронь' : booking.relation === 'friend' ? 'Бронь друга' : 'Открытая игра';
  openDialog(`${dialogHead(title)}<p class="dialog-p">${esc(venue.name)} · ${dateLine(booking)}</p>
    ${personMarkup(booking.host, 'Организатор')}${players.map((person) => personMarkup(person, 'Участник')).join('')}${footer}`);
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
    throw new Error(payload?.error ?? 'Не удалось получить данные. Попробуй открыть приложение заново.');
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
    if (appDialog.open) {
      let alert = $('dialog-error');
      if (!alert) {
        alert = document.createElement('p');
        alert.id = 'dialog-error';
        alert.className = 'dialog-error';
        alert.setAttribute('role', 'alert');
        $('dialog-content').append(alert);
      }
      alert.textContent = error.message;
    } else message(error.message);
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
  if (isDemo || active) {
    void act('settings', { reminders: !active }, active ? 'Напоминания выключены' : 'Напоминания включены в демо');
    return;
  }
  function enable(allowed) {
    if (allowed) void act('settings', { reminders: true }, 'Напоминания включены');
    else message('Разреши боту писать тебе в Telegram, чтобы получать напоминания.');
  }
  try {
    if (telegram?.initDataUnsafe?.user?.allows_write_to_pm) enable(true);
    else if (telegram?.requestWriteAccess) telegram.requestWriteAccess(enable);
    else enable(false);
  } catch {
    enable(false);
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
  const { tab: targetTab, venue: venueId, date: targetDate, slot, action, id, visibility } = button.dataset;
  if (targetTab) { setTab(targetTab); return; }
  if (venueId) { selectVenue(venueId, button); return; }
  if (targetDate) { chooseDate(targetDate); return; }
  if (slot) { showSlot(Number(slot)); return; }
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
    case 'confirm-book': if (dialogState) void act('book', dialogState, 'Площадка забронирована'); break;
    case 'ask-cancel':
      openDialog(`${dialogHead('Отменить бронь?')}<p class="dialog-p">Этот слот снова станет свободным.</p><button class="danger" data-action="cancel-booking" data-id="${esc(id)}">Да, отменить бронь</button>`);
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
    case 'reminders': askForReminders(); break;
    case 'streak': showStreak(); break;
    case 'streak-mine': appDialog.close(); setTab('mine'); break;
  }
});

document.addEventListener('submit', (event) => {
  if (event.target.id !== 'friend-form') return;
  event.preventDefault();
  const query = new FormData(event.target).get('query').trim();
  if (query) void act('addFriend', { query }, 'Запрос отправлен');
});

appDialog.addEventListener('close', () => { dialogState = null; resetBackButton(); });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !appDialog.open && document.body.classList.contains('schedule-open')) closeSchedule();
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
