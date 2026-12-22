import { CLOSE_MINUTE, MAX_ACTIVE_BOOKINGS, MINUTE_MS, OPEN_MINUTE, SPORTS, VENUES, freePeriods, isDateKey, moveDate, skillLevelName, timeAt, today } from './domain.mjs';
import { durationText, timeMinutes, timeValue } from './date-time-controls.mjs';
import { mountScheduleDrawer } from './schedule-drawer.mjs';

const venues = new Map(VENUES.map(place => [place.id, place]));
const byStart = (a, b) => a.startMinute - b.startMinute;
const overlaps = (a, b) => a.startMinute < b.endMinute && b.startMinute < a.endMinute;
const dateLabel = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const icon = name => `<span class="icon" aria-hidden="true">${name}</span>`;

function availableSeats(booking) {
  if (booking.seatsLeft !== undefined) return booking.seatsLeft;
  return Number.isInteger(booking.maxParticipants) && Number.isInteger(booking.participantCount)
    ? Math.max(0, booking.maxParticipants - booking.participantCount) : null;
}

export function findGameOptions(criteria, state, now = Date.now()) {
  const { date, sport, startMinute, endMinute, duration, friendsOnly, myLevel } = criteria;
  const earliest = Math.max(startMinute, OPEN_MINUTE, Math.floor((now - timeAt(date, 0)) / MINUTE_MS) + 1);
  const latest = Math.min(endMinute, CLOSE_MINUTE);
  const places = VENUES.filter(venue => !sport || venue.sport === sport);
  const ids = new Set(places.map(place => place.id));
  const bookings = state.bookings.filter(booking => booking.date === date);
  const mine = state.mine.filter(booking => booking.date === date);
  const atLimit = state.mine.filter(game => game.relation === 'mine' && timeAt(game.date, game.endMinute) > now).length >= MAX_ACTIVE_BOOKINGS;
  const free = [];
  if (!atLimit) for (const venue of places) {
    const window = { venueId: venue.id, date, startMinute, endMinute, minDuration: duration };
    for (const option of freePeriods(window, bookings, mine, now)) free.push({ venueId: venue.id, ...option });
  }
  const open = bookings.filter(game => ids.has(game.venueId)
    && game.visibility === 'open' && game.relation !== 'mine'
    && (!friendsOnly || game.relation === 'friend')
    && (!myLevel || !game.skillLevel || game.skillLevel === 'any'
      || state.profile?.sportsSkills?.[venues.get(game.venueId).sport] === game.skillLevel)
    && !game.myRequest && !game.myWaitlist && availableSeats(game) !== 0
    && game.startMinute >= earliest && game.endMinute <= latest
    && !mine.some(commitment => overlaps(commitment, game)));
  return { free: free.sort(byStart), open: open.sort(byStart), atLimit };
}

const finderMarkup = `
  <div class="finder-shade"></div>
  <section class="finder-sheet">
    <header class="finder-header">
      <div class="finder-handle" aria-hidden="true"></div>
      <h2 id="finder-title">Где поиграть?</h2>
      <button type="button" class="plain finder-reset">Сбросить</button>
      <button type="button" class="plain finder-close" aria-label="Закрыть поиск">${icon('close')}</button>
    </header>
    <div class="finder-body">
      <div class="finder-modes" role="group" aria-label="Что ищем">
        <button type="button" data-mode="free">Своя игра</button>
        <button type="button" data-mode="open">Открытые игры</button>
      </div>
      <div class="finder-sports" role="group" aria-label="Вид спорта">
        <button type="button" data-sport="">${icon('sports')}Все виды</button>
        ${SPORTS.map(sport => `<button type="button" data-sport="${sport.name}">${icon(sport.icon)}${sport.name}</button>`).join('')}
      </div>
      <div class="finder-days" role="group" aria-label="День игры">
        <button type="button" data-day="0">Сегодня</button>
        <button type="button" data-day="1">Завтра</button>
        <label>${icon('calendar_month')}<span></span><input type="date" name="day" aria-label="Выбрать дату игры" required></label>
      </div>
      <div class="finder-fields">
        <label>С <input lang="ru" type="time" name="start" aria-label="Не раньше, МСК" value="09:00" min="09:00" max="21:00" required></label>
        <label>До <input lang="ru" type="time" name="end" aria-label="Не позже, МСК" value="21:00" min="09:00" max="21:00" required></label>
        <label class="finder-minutes"><input type="number" name="duration" inputmode="numeric" aria-label="Длительность в минутах" min="1" max="180" value="60" required> мин</label>
      </div>
      <div class="finder-lengths" role="group" aria-label="Длительность игры">
        ${[30,60,90,120,180].map(value => `<button type="button" data-length="${value}">${durationText(value)}</button>`).join('')}
      </div>
      <div class="finder-join" hidden>
        <button type="button" data-filter="friendsOnly">${icon('group')}Только друзья</button>
        <button type="button" data-filter="myLevel">${icon('stars')}Мой уровень</button>
      </div>
      <div class="finder-heading"><h3></h3><span>МСК</span></div>
      <p class="finder-status" role="status"></p>
      <div class="finder-results"></div>
    </div>
  </section>`;

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function placeLabel(venue, note) {
  const heading = element('div', 'finder-place');
  const glyph = element('span', 'icon', venue.icon);
  glyph.style.setProperty('--sport', venue.color);
  glyph.setAttribute('aria-hidden', 'true');
  const copy = element('div', 'finder-copy');
  copy.append(element('strong', '', venue.name));
  if (note) copy.append(element('small', '', note));
  heading.append(glyph, copy);
  return heading;
}

export function mountGameSearch(dialog, { getSnapshot, chooseDate, openBooking, showGame, watchVenue, onToggle }) {
  dialog.innerHTML = finderMarkup;
  const get = selector => dialog.querySelector(selector);
  const body = get('.finder-body');
  const day = get('[name=day]');
  const start = get('[name=start]'), end = get('[name=end]'), duration = get('[name=duration]');
  const status = get('.finder-status'), results = get('.finder-results');
  const header = get('.finder-heading h3');
  const close = () => dialog.close();
  const drawer = mountScheduleDrawer({ sheet: get('.finder-sheet'), handle: get('.finder-handle'),
    dragArea: get('.finder-header'), backdrop: get('.finder-shade'), isEnabled: () => dialog.open, onClose: close });
  const filters = { mode: 'free', sport: '', friendsOnly: false, myLevel: false };

  function press(selector, predicate) {
    for (const button of dialog.querySelectorAll(selector)) button.setAttribute('aria-pressed', String(predicate(button.dataset)));
  }

  function empty(message, cta, click, error = false) {
    status.textContent = message;
    status.className = 'finder-status is-visible' + (error ? ' is-error' : '');
    results.replaceChildren();
    if (cta) addAction(cta, click);
  }

  function addAction(label, click) {
    const button = element('button', 'secondary', label);
    button.type = 'button';
    button.addEventListener('click', click);
    results.append(button);
  }

  function selectDay(value) {
    day.value = value;
    if (isDateKey(value) && value >= today() && value <= moveDate(today(),14)) chooseDate(value);
    render();
  }

  function addFree(groups) {
    for (const [id, options] of groups) {
      const place = venues.get(id);
      const row = element('section', 'finder-row');
      row.append(placeLabel(place));
      const times = element('div', 'finder-times');
      for (const option of options) {
        const interval = timeValue(option.startMinute) + '–' + timeValue(option.endMinute);
        const button = element('button', 'finder-time', interval);
        button.type = 'button';
        button.setAttribute('aria-label', `Забронировать · ${place.name} · ${interval}`);
        button.dataset.result = `${id}-${option.startMinute}`;
        button.addEventListener('click', () => {
          if (timeAt(day.value, option.startMinute) <= Date.now()) return render();
          openBooking(option);
        });
        times.append(button);
      }
      row.append(times);
      results.append(row);
    }
  }

  function addGames(games) {
    for (const game of games) {
      const place = venues.get(game.venueId);
      const button = element('button', 'finder-row finder-game');
      button.type = 'button';
      button.dataset.result = game.id;
      const host = game.host?.name || (game.host?.username ? '@' + game.host.username : '');
      const seats = availableSeats(game);
      const note = [host, seats == null ? '' : `Мест: ${seats}`].filter(Boolean).join(' · ');
      button.append(placeLabel(place, note));
      const time = element('strong', 'finder-range', timeValue(game.startMinute) + '–' + timeValue(game.endMinute));
      const badges = element('div', 'finder-badges');
      if (game.relation === 'friend') badges.append(element('span', 'is-friend', 'Друг'));
      badges.append(element('span', '', skillLevelName(game.skillLevel, true, place.sport)));
      if (game.gameFormat === 'competitive') badges.append(element('span', '', 'Соревнование'));
      button.append(time, badges);
      button.addEventListener('click', () => {
        if (timeAt(day.value, game.startMinute) <= Date.now()) return render();
        showGame(game.id);
      });
      results.append(button);
    }
  }

  function render() {
    if (!dialog.open) return;
    const { state, stateDate, date, hasError } = getSnapshot();
    const current = today();
    day.min = current;
    day.max = moveDate(current, 14);
    const own = filters.mode === 'free';
    const criteria = { ...filters, date: day.value, startMinute: timeMinutes(start.value),
      endMinute: timeMinutes(end.value), duration: Number(duration.value) };
    const customDay = day.value !== current && day.value !== moveDate(current, 1);
    get('.finder-days label span:not(.icon)').textContent = customDay && isDateKey(day.value)
      ? dateLabel.format(new Date(day.value + 'T12:00:00Z')) : 'Дата';
    get('.finder-days label').classList.toggle('is-selected', customDay);
    get('.finder-minutes').hidden = !own;
    get('.finder-lengths').hidden = !own;
    get('.finder-join').hidden = own;
    const levels = state.profile?.sportsSkills ?? {};
    const hasLevel = filters.sport ? Boolean(levels[filters.sport]) : Object.keys(levels).length > 0;
    if (!hasLevel) { filters.myLevel = false; criteria.myLevel = false; }
    get('[data-filter=myLevel]').hidden = !hasLevel;
    press('[data-mode]', data => filters.mode === data.mode);
    press('[data-sport]', data => filters.sport === data.sport);
    press('[data-day]', data => day.value === moveDate(current, Number(data.day)));
    press('[data-length]', data => duration.value === data.length);
    press('[data-filter]', data => filters[data.filter]);
    header.textContent = own ? 'Свободное время' : 'К кому присоединиться';
    if (!isDateKey(day.value) || day.value < current || day.value > day.max) {
      return empty('Выбери дату в ближайшие две недели.', 'Сегодня', () => selectDay(current), true);
    }
    if (!(criteria.startMinute >= OPEN_MINUTE && criteria.endMinute <= CLOSE_MINUTE && criteria.startMinute < criteria.endMinute)) {
      return empty('Выбери промежуток с 09:00 до 21:00. Конец должен быть позже начала.', 'Весь день', allDay, true);
    }
    if (own && (!Number.isInteger(criteria.duration) || criteria.duration < 1 || criteria.duration > 180)) {
      return empty('Укажи длительность от 1 до 180 минут.', null, null, true);
    }
    if (hasError) return empty('Расписание не загрузилось.', 'Обновить', () => selectDay(day.value), true);
    if (date !== day.value || stateDate !== day.value || !state.profile) return empty('Загружаем расписание…');
    const { free, open, atLimit } = findGameOptions(criteria, state);
    if (own && atLimit) return empty('У тебя уже три активные брони. Можно присоединиться к чужой игре.', 'К открытым играм', () => changeMode('open'));
    if (own && !free.length && criteria.duration > criteria.endMinute - criteria.startMinute) {
      const length = criteria.endMinute - criteria.startMinute;
      return empty('Игра длиннее выбранного промежутка.', 'Играть ' + durationText(length), () => setDuration(length));
    }
    if (!own && !open.length && (filters.friendsOnly || filters.myLevel)) {
      return empty('По этим условиям игр нет.', 'Показать все уровни и игроков', () => {
        filters.friendsOnly = filters.myLevel = false;
        render();
      });
    }
    if (own ? !free.length : !open.length) {
      const nextDay = day.value < day.max;
      const explanation = timeAt(day.value, criteria.endMinute) <= Date.now() ? 'Это время уже прошло.'
        : own ? 'Подходящего времени нет. Учли и твои игры.' : 'Открытых игр со свободными местами на это время нет.';
      empty(explanation, nextDay ? 'Следующий день' : 'Изменить условия', () => nextDay ? selectDay(moveDate(day.value, 1)) : reset());
      const venue = VENUES.find(place => place.sport === filters.sport);
      if (own && venue && timeAt(criteria.date, criteria.endMinute - criteria.duration) > Date.now()) {
        addAction('Сообщить, если освободится', () => watchVenue({
          venueId: venue.id, date: criteria.date, startMinute: criteria.startMinute,
          endMinute: criteria.endMinute, minDuration: criteria.duration,
        }));
      }
      return;
    }
    const focused = results.contains(document.activeElement) ? document.activeElement.dataset.result : null;
    results.replaceChildren();
    status.className = 'finder-status';
    if (own) {
      const groups = new Map();
      for (const option of free) {
        if (!groups.has(option.venueId)) groups.set(option.venueId, []);
        groups.get(option.venueId).push(option);
      }
      status.textContent = `Свободных площадок — ${groups.size}.`;
      addFree(groups);
    } else {
      status.textContent = `Подходящих игр — ${open.length}.`;
      addGames(open);
    }
    if (focused) {
      const target = Array.from(results.querySelectorAll('[data-result]')).find(b => b.dataset.result === focused);
      (target ?? get('.finder-close')).focus({ preventScroll: true });
    }
  }

  function setDuration(minutes) { duration.value = String(minutes); render(); }
  function allDay() { start.value = timeValue(OPEN_MINUTE); end.value = timeValue(CLOSE_MINUTE); render(); }
  function changeMode(next) { filters.mode = next; render(); }
  function reset() {
    filters.sport = '';
    filters.friendsOnly = filters.myLevel = false;
    duration.value = '60';
    body.scrollTop = 0;
    allDay();
    selectDay(today());
  }
  function open() {
    if (dialog.open) return;
    const { date, state } = getSnapshot();
    day.value = date < today() ? today() : date;
    if (!dialog.dataset.used) {
      duration.value = String(state.profile?.bookingPreferences?.duration || 60);
      dialog.dataset.used = 'true';
    }
    dialog.showModal();
    get('.finder-close').focus({ preventScroll: true });
    body.scrollTop = 0;
    render();
    drawer.enter();
    onToggle();
  }

  dialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    if (data.mode) changeMode(data.mode);
    if (data.sport !== undefined) { filters.sport = data.sport; render(); }
    if (data.filter) { filters[data.filter] = !filters[data.filter]; render(); }
    if (data.day) selectDay(moveDate(today(), Number(data.day)));
    if (data.length) setDuration(data.length);
  });
  dialog.addEventListener('input', event => {
    if (event.target === day) selectDay(day.value);
    else render();
  });
  get('.finder-reset').addEventListener('click', reset);
  get('.finder-close').addEventListener('click', close);
  get('.finder-shade').addEventListener('click', close);
  dialog.addEventListener('close', () => { drawer.reset(); onToggle(); });
  return { open, render };
}
