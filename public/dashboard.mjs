import { telegramSession } from './telegram-session.mjs';
const int = new Intl.NumberFormat('ru-RU');
const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const clock = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
const activityDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
const modeLabel = { polling: 'Бот сам получает сообщения', webhook: 'Приём через webhook', send: 'Только отправка', off: 'Бот отключён' };
const metrics = {
  bookings: 'Брони по датам игр. Отменённые брони удаляются из расписания.',
  miniapp: 'Уникальные пользователи Mini App за день. Посещения учитываются с запуска панели.',
  bot: 'Текстовые и голосовые обращения к боту. Повторная доставка одного запроса считается один раз.',
};
const dayLabel = date => shortDate.format(new Date(`${date}T12:00:00Z`));

export function mountUsageDashboard(root, { initData, initialResponse } = {}) {
  const get = id => root.getElementById(id);
  let selectedMetric = 'bookings';
  let report;
  let pending;
  // Session-local, separate from the HTTP cache. Refresh always goes to the server.
  const periods = new Map();
  const fresh = period => period && performance.now() - period.loadedAt < 45_000;

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function renderChart() {
    const chart = get('chart');
    const values = report.series.map(day => day[selectedMetric]);
    const peak = Math.max(1, ...values);
    const axis = node('div', null, 'chart-axis');
    axis.append(node('span', int.format(peak)), node('span', '0'));
    const bars = node('div', null, 'chart-bars');
    bars.style.gridTemplateColumns = `repeat(${values.length}, minmax(0, 1fr))`;
    values.forEach((value, index) => {
      const bar = node('span', null, 'chart-bar');
      bar.style.height = `${100 * value / peak}%`;
      bar.title = `${dayLabel(report.series[index].date)} · ${int.format(value)}`;
      bars.append(bar);
    });
    const range = node('div', null, 'chart-range');
    range.append(node('span', dayLabel(report.from)), node('span', dayLabel(report.through)));
    chart.dataset.metric = selectedMetric;
    chart.replaceChildren(axis, bars, range);
    get('chart-note').textContent = metrics[selectedMetric];
  }

  function renderReport() {
    const { totals, bot, places, series, diagnostics, service } = report;
    get('range').textContent = `${dayLabel(report.from)} — ${dayLabel(report.through)} · МСК`;
    get('active').textContent = int.format(totals.active);
    get('bookings').textContent = int.format(totals.bookings);
    get('played').textContent = `${int.format(places.reduce((sum, place) => sum + place.played, 0))} с отметкой «Я сыграл»`;
    get('messages').textContent = int.format(bot.total);
    get('profiles').textContent = int.format(totals.profiles);
    get('completed').textContent = int.format(bot.completed);
    get('errors').textContent = int.format(bot.errors);
    get('other').textContent = int.format(bot.total - bot.completed - bot.errors);
    get('average').textContent = bot.averageMs === null ? '—' : `${decimal.format(bot.averageMs / 1000)} с`;
    get('bot-config').hidden = !service;
    if (service) {
      get('bot-config').dataset.off = String(service.mode === 'off');
      get('bot-config').textContent = `${modeLabel[service.mode]} · Напоминания ${service.reminders ? 'включены' : 'отключены'}`;
    }
    get('diagnostics').hidden = get('slow-row').hidden = !diagnostics;
    if (diagnostics) {
      for (const key of ['delivery', 'interrupted', 'processing', 'unanswered']) get(key).textContent = int.format(diagnostics[key]);
      get('slow').textContent = diagnostics.timed ? `${int.format(diagnostics.slow)} из ${int.format(diagnostics.timed)}` : '—';
      get('failed').textContent = int.format(bot.errors - diagnostics.delivery - diagnostics.interrupted);
      get('latest-request').textContent = diagnostics.latest
        ? `Последний запрос · ${activityDate.format(diagnostics.latest)} МСК` : 'За этот период запросов нет.';
    }
    get('updated').textContent = `Обновлено в ${clock.format(report.updatedAt)} МСК`;
    get('no-venues').hidden = places.length > 0;
    get('venues').replaceChildren(...places.map(place => {
      const item = node('li');
      const row = node('div', null, 'venue-row');
      row.append(node('strong', place.name), node('small', `${int.format(place.total)} · ${decimal.format(place.minutes / 60)} ч`));
      const track = node('span', null, 'track');
      const fill = node('span');
      fill.style.width = `${100 * place.total / places[0].total}%`;
      track.append(fill);
      item.append(row, track);
      return item;
    }));
    get('daily-table').replaceChildren(...series.slice().reverse().map(day => {
      const row = node('tr');
      const date = node('th', dayLabel(day.date));
      date.scope = 'row';
      row.append(date, ...[day.bookings, day.miniapp, day.bot].map(value => node('td', int.format(value))));
      return row;
    }));
    renderChart();
  }

  function status(message, showTelegramLink = false) {
    get('status-text').textContent = message;
    get('open-in-telegram').hidden = !showTelegramLink;
    get('status').hidden = false;
  }

  async function refresh(prefetched, useCache = false) {
    pending?.abort();
    const days = Number(get('days').value);
    const cached = periods.get(days);
    if (useCache && fresh(cached)) {
      pending = undefined;
      report = cached.data;
      renderReport();
      get('report').hidden = false;
      get('report').setAttribute('aria-busy', 'false');
      get('status').hidden = true;
      return;
    }
    const request = new AbortController();
    pending = request;
    get('report').setAttribute('aria-busy', 'true');
    if (report?.series.length !== days) {
      get('report').hidden = true;
      get('range').textContent = 'Использование Letovo.Fit';
    }
    status('Загружаем статистику…');
    const timeout = setTimeout(() => {
      request.abort();
      if (pending !== request) return;
      get('report').setAttribute('aria-busy', 'false');
      status('Сервер долго отвечает. Нажми «Обновить», чтобы повторить.');
    }, 12_000);
    try {
      const response = await (prefetched ?? fetch('/api/usage', {
        method: 'POST', signal: request.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData, days }),
      }));
      if (request.signal.aborted) return;
      if (response.status === 401 || response.status === 403) {
        report = undefined;
        periods.clear();
        get('report').hidden = true;
        return response.status === 401
          ? status('Сессия истекла. Открой панель заново через Telegram.', true)
          : status('Статистика доступна команде Letovo.Fit.');
      }
      if (!response.ok) throw new Error('Usage request failed');
      const data = await response.json();
      if (request.signal.aborted) return;
      report = data;
      renderReport();
      periods.set(days, { data, loadedAt: performance.now() });
      get('report').hidden = false;
      get('status').hidden = true;
    } catch (error) {
      if (!request.signal.aborted) status('Не удалось загрузить статистику. Нажми «Обновить», чтобы повторить.');
    } finally {
      clearTimeout(timeout);
      if (pending === request) {
        pending = undefined;
        get('report').setAttribute('aria-busy', 'false');
      }
    }
  }

  if (initData) {
    get('controls').hidden = false;
    get('days').addEventListener('change', () => void refresh(undefined, true));
    get('refresh').addEventListener('click', () => void refresh());
    root.querySelectorAll('[data-metric]').forEach(button => button.addEventListener('click', () => {
      selectedMetric = button.dataset.metric;
      for (const item of button.parentElement.children) item.setAttribute('aria-pressed', String(item === button));
      renderChart();
    }));
    void refresh(initialResponse);
  } else {
    status('Открой панель через Telegram, чтобы увидеть статистику.', true);
  }

  return () => {
    if (!pending && !fresh(periods.get(Number(get('days').value)))) void refresh();
  };
}

if (document.body.hasAttribute('data-dashboard-page')) {
  let mounted = false;
  function launch() {
    const telegram = globalThis.Telegram?.WebApp;
    telegram?.ready?.();
    if (mounted) return;
    const { initData } = telegramSession(telegram, location.hash, window.TelegramWebviewProxy);
    if (initData) {
      mounted = true;
      for (const link of document.querySelectorAll('[data-map-link]')) link.href = '/' + location.hash;
    }
    mountUsageDashboard(document, { initData });
  }
  launch();
  if (!globalThis.Telegram?.WebApp) document.getElementById('telegram-sdk').addEventListener('load', launch, { once: true });
}
