const telegram = globalThis.Telegram?.WebApp;
const get = id => document.getElementById(id);
const int = new Intl.NumberFormat('ru-RU');
const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const clock = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
const metrics = {
  bookings: 'Брони по датам игр. Отменённые брони удаляются из расписания.',
  miniapp: 'Уникальные пользователи Mini App за день. Посещения учитываются с запуска панели.',
  bot: 'Текстовые и голосовые обращения к боту. Повторная доставка одного запроса считается один раз.',
};
const dayLabel = date => shortDate.format(new Date(`${date}T12:00:00Z`));
let selectedMetric = 'bookings';
let report;
let pending;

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
  const { totals, bot, places, series } = report;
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

async function refresh() {
  pending?.abort();
  const request = new AbortController();
  pending = request;
  get('report').setAttribute('aria-busy', 'true');
  get('report').hidden = true;
  get('range').textContent = 'Использование Letovo.Fit';
  status('Загружаем статистику…');
  try {
    const response = await fetch('/api/usage', {
      method: 'POST', signal: request.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: telegram.initData, days: Number(get('days').value) }),
    });
    if (request.signal.aborted) return;
    if (response.status === 401) return status('Сессия истекла. Открой панель заново через Telegram.', true);
    if (response.status === 403) return status('Статистика доступна команде Letovo.Fit.');
    if (!response.ok) throw new Error('Usage request failed');
    const data = await response.json();
    if (request.signal.aborted) return;
    report = data;
    renderReport();
    get('report').hidden = false;
    get('status').hidden = true;
  } catch (error) {
    if (error.name !== 'AbortError') status('Не удалось загрузить статистику. Нажми «Обновить», чтобы повторить.');
  } finally {
    if (pending === request) get('report').setAttribute('aria-busy', 'false');
  }
}

telegram?.ready();
if (telegram?.initData) {
  for (const link of document.querySelectorAll('[data-map-link]')) link.href = '/' + location.hash;
  get('controls').hidden = false;
  get('days').addEventListener('change', refresh);
  get('refresh').addEventListener('click', refresh);
  document.querySelectorAll('[data-metric]').forEach(button => button.addEventListener('click', () => {
    selectedMetric = button.dataset.metric;
    for (const item of button.parentElement.children) item.setAttribute('aria-pressed', String(item === button));
    renderChart();
  }));
  void refresh();
} else {
  status('Открой панель через Telegram, чтобы увидеть статистику.', true);
}
