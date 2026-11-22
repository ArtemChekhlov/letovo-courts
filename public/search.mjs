import { mountDateTimeControls } from './date-time-controls.mjs';
import { CLOSE_MINUTE, MINUTE_MS, OPEN_MINUTE, VENUES, bookingDurationLimit, isDateKey, moveDate, timeAt, today } from './domain.mjs';

const venueSports = new Map(VENUES.map((venue) => [venue.id, venue.sport.split(' · ')]));
const sports = [...new Set([...venueSports.values()].flat())];
const minuteText = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const intervalText = (start, end) => `${minuteText(start)}–${minuteText(end)}`;
const byStart = (a, b) => a.startMinute - b.startMinute;
const overlaps = (a, b) => a.startMinute < b.endMinute && b.startMinute < a.endMinute;

function readMinute(value) {
  if (!/^\d{2}:\d{2}$/.test(value ?? '')) return NaN;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

function availableSeats(booking) {
  if (booking.seatsLeft !== undefined) return booking.seatsLeft;
  return Number.isInteger(booking.maxParticipants) && Number.isInteger(booking.participantCount)
    ? Math.max(0, booking.maxParticipants - booking.participantCount)
    : null;
}

export function findGameOptions(criteria, state, now = Date.now()) {
  const { date, sport, startMinute, endMinute, duration } = criteria;
  const earliest = Math.max(startMinute, OPEN_MINUTE, Math.floor((now - timeAt(date, 0)) / MINUTE_MS) + 1);
  const latest = Math.min(endMinute, CLOSE_MINUTE);
  const venues = VENUES.filter((venue) => !sport || venueSports.get(venue.id).includes(sport));
  const venueIds = new Set(venues.map((venue) => venue.id));
  const bookings = state.bookings.filter((booking) => booking.date === date);
  const mine = state.mine.filter((booking) => booking.date === date);
  const free = [];

  function addFree(venue, start, gapEnd) {
    const limit = bookingDurationLimit(venue.id);
    if (duration > limit) return;
    const neighbors = mine.filter((booking) => booking.relation === 'mine' && booking.venueId === venue.id);
    for (let candidate = start; candidate + duration <= gapEnd; candidate += 1) {
      let left = candidate;
      let right = candidate + duration;
      for (let pass = 0; pass < neighbors.length; pass += 1) {
        for (const booking of neighbors) {
          if (booking.startMinute <= right + 15 && booking.endMinute >= left - 15) {
            left = Math.min(left, booking.startMinute);
            right = Math.max(right, booking.endMinute);
          }
        }
      }
      if (right - left <= limit) {
        free.push({ venueId: venue.id, startMinute: candidate, endMinute: candidate + duration, freeEnd: gapEnd });
        return;
      }
    }
  }

  for (const venue of venues) {
    const blocks = [...mine, ...bookings.filter((booking) => booking.venueId === venue.id)].sort(byStart);
    let cursor = earliest;
    for (const block of blocks) {
      const gapEnd = Math.min(block.startMinute, latest);
      if (gapEnd - cursor >= duration) addFree(venue, cursor, gapEnd);
      cursor = Math.max(cursor, block.endMinute);
      if (cursor >= latest) break;
    }
    if (latest - cursor >= duration) addFree(venue, cursor, latest);
  }

  const open = bookings.filter((booking) => venueIds.has(booking.venueId)
    && booking.visibility === 'open' && booking.relation !== 'mine'
    && !booking.myRequest && !booking.myWaitlist && availableSeats(booking) !== 0
    && booking.startMinute >= earliest && booking.endMinute <= latest
    && !mine.some((commitment) => overlaps(commitment, booking)));

  return { free: free.sort(byStart), open: open.sort(byStart) };
}

function resultRow(title, lines, button) {
  const row = document.createElement('div');
  row.className = 'game-search__row';
  const details = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = title;
  details.append(name);
  for (const line of lines.filter(Boolean)) {
    const note = document.createElement('small');
    note.textContent = line;
    details.append(note);
  }
  row.append(details, button);
  return row;
}

function resultButton(label, accessibleLabel, style) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = style;
  button.textContent = label;
  button.setAttribute('aria-label', accessibleLabel);
  return button;
}

export function mountGameSearch(container, { getSnapshot, chooseDate, openBooking }) {
  container.innerHTML = `<summary class="game-search__summary">
      <span class="game-search__glyph icon" aria-hidden="true">schedule</span>
      <span>Где поиграть?</span><span class="game-search__chevron icon" aria-hidden="true">chevron_right</span>
    </summary>
    <div class="game-search__body">
      <form class="game-search__form" novalidate>
        <label>Вид спорта<select name="sport"><option value="">Любой</option>${sports.map((sport) => `<option>${sport}</option>`).join('')}</select></label>
        <label>День<input type="date" name="day" required></label>
        <label>Не раньше · МСК<input type="time" name="start" min="${minuteText(OPEN_MINUTE)}" max="${minuteText(CLOSE_MINUTE)}" value="${minuteText(OPEN_MINUTE)}" required></label>
        <label>Не позже · МСК<input type="time" name="end" min="${minuteText(OPEN_MINUTE)}" max="${minuteText(CLOSE_MINUTE)}" value="${minuteText(CLOSE_MINUTE)}" required></label>
        <label>Своя игра, минут<input type="number" name="duration" inputmode="numeric" min="1" max="120" value="60" required></label>
        <button type="submit" class="action">Найти</button>
      </form>
      <p class="game-search__status" role="status"></p>
      <div class="game-search__results" hidden>
        <section><h3>Свободное время</h3><div class="game-search__free"></div></section>
        <section><h3>Открытые игры</h3><div class="game-search__open"></div></section>
      </div>
    </div>`;

  const form = container.querySelector('form');
  const dayField = form.elements.namedItem('day');
  const dateTimeControls = mountDateTimeControls(form);
  const status = container.querySelector('.game-search__status');
  const results = container.querySelector('.game-search__results');
  const freeList = container.querySelector('.game-search__free');
  const openList = container.querySelector('.game-search__open');
  let criteria;
  let dayEdited = false;

  function showStatus(message, invalid = false, announceOnly = false) {
    status.textContent = message;
    status.classList.toggle('is-error', invalid);
    status.classList.toggle('is-announcement', announceOnly);
  }

  function render() {
    const { date, stateDate, state, hasError } = getSnapshot();
    const current = today();
    dayField.min = current;
    dayField.max = moveDate(current, 14);
    if (!criteria && !dayEdited) dayField.value = date < current ? current : date;
    dateTimeControls?.refresh();
    if (!criteria) return;
    if (date !== criteria.date) {
      results.hidden = true;
      showStatus('Нажми «Найти», чтобы обновить результаты.');
      return;
    }
    if (stateDate !== date || !state.profile) {
      results.hidden = true;
      showStatus(hasError ? 'Расписание недоступно. Попробуй ещё раз.' : 'Загружаем расписание…', hasError);
      return;
    }

    const { free, open } = findGameOptions(criteria, state);
    const focused = results.contains(document.activeElement) ? document.activeElement.dataset.searchResult : null;
    const venue = (id) => VENUES.find((item) => item.id === id);
    freeList.replaceChildren(...free.map((option) => {
      const title = venue(option.venueId).name;
      const interval = intervalText(option.startMinute, option.endMinute);
      const button = resultButton('Забронировать', `Забронировать ${title}, ${interval}`, 'action');
      button.dataset.searchResult = `free:${option.venueId}:${option.startMinute}:${option.endMinute}`;
      button.addEventListener('click', () => {
        if (timeAt(criteria.date, option.startMinute) <= Date.now()) {
          render();
          showStatus('Это время уже началось. Выбери другой промежуток.');
          return;
        }
        openBooking(option);
      });
      const freeUntil = option.freeEnd > option.endMinute ? `Подходит время до ${minuteText(option.freeEnd)}` : '';
      return resultRow(title, [interval, freeUntil], button);
    }));
    openList.replaceChildren(...open.map((booking) => {
      const title = venue(booking.venueId).name;
      const interval = intervalText(booking.startMinute, booking.endMinute);
      const button = resultButton('Подать заявку', `Подать заявку на игру, ${title}, ${interval}`, 'secondary');
      button.dataset.action = 'join';
      button.dataset.id = booking.id;
      button.dataset.searchResult = `open:${booking.id}`;
      const host = booking.host?.username ? `@${booking.host.username}` : booking.host?.name;
      const remaining = availableSeats(booking);
      const subtitle = [interval, host].filter(Boolean).join(' · ');
      const sportNote = criteria.sport && venueSports.get(booking.venueId).length > 1 ? 'Вид спорта не указан' : '';
      return resultRow(title, [subtitle, remaining === null ? '' : `Свободных мест — ${remaining}`, sportNote], button);
    }));

    if (!free.length) freeList.innerHTML = '<p class="hint">На это время свободных площадок нет.</p>';
    if (!open.length) openList.innerHTML = '<p class="hint">Подходящих открытых игр пока нет.</p>';
    showStatus(`Свободных промежутков — ${free.length}. Открытых игр — ${open.length}.`, false, true);
    results.hidden = false;
    if (focused) {
      const sameResult = [...results.querySelectorAll('[data-search-result]')].find((button) => button.dataset.searchResult === focused);
      (sameResult ?? form.querySelector('button[type="submit"]')).focus({ preventScroll: true });
    }
  }

  form.addEventListener('input', (event) => {
    if (event.target === dayField) dayEdited = true;
    if (criteria) {
      criteria = null;
      dayEdited = true;
      results.hidden = true;
    }
    showStatus('');
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    const next = {
      date: fields.get('day'),
      sport: fields.get('sport'),
      startMinute: readMinute(fields.get('start')),
      endMinute: readMinute(fields.get('end')),
      duration: Number(fields.get('duration')),
    };
    const current = today();
    let error;
    if (!isDateKey(next.date) || next.date < current || next.date > moveDate(current, 14)) {
      error = 'Выбери день в ближайшие две недели.';
    } else if (!(next.startMinute >= OPEN_MINUTE && next.endMinute <= CLOSE_MINUTE && next.startMinute < next.endMinute)) {
      error = 'Укажи промежуток с 09:00 до 21:00 по Москве.';
    } else if (!Number.isInteger(next.duration) || next.duration <= 0 || next.duration > next.endMinute - next.startMinute) {
      error = 'Укажи длительность в минутах, которая помещается в выбранный промежуток.';
    }
    if (error) {
      criteria = null;
      results.hidden = true;
      showStatus(error, true);
      return;
    }
    criteria = next;
    chooseDate(next.date);
    render();
  });

  render();
  return { render };
}
