import { summarizeWeather } from './weather.mjs';

let browserForecast = null, browserForecastUntil = 0, browserForecastPending = null;
const weatherEscape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export async function fetchSchoolWeather() {
  if (browserForecast && Date.now() < browserForecastUntil) return browserForecast;
  if (!browserForecastPending) browserForecastPending = (async () => {
    try {
      const response = await fetch('/api/weather', {cache:'no-store',signal:AbortSignal.timeout(8500)});
      if (!response.ok) throw new Error('Forecast unavailable');
      const value = await response.json();
      browserForecast = value?.status === 'ok' && Array.isArray(value.hours) ? value : {status:'unavailable'};
    } catch { browserForecast = {status:'unavailable'}; }
    browserForecastUntil = browserForecast.status === 'ok' && Number.isFinite(browserForecast.fetchedAt)
      ? Math.min(Date.now()+15*60_000,browserForecast.fetchedAt+15*60_000) : Date.now()+60_000;
    return browserForecast;
  })().finally(() => { browserForecastPending = null; });
  return browserForecastPending;
}

const weatherDegrees = value => Number.isFinite(value) ? `${Math.round(value*10)/10}°` : null;
export function weatherPreviewMarkup(result) {
  if (!result || result.status === 'unavailable') return '<strong>Прогноз пока недоступен</strong><p>Можно забронировать площадку и проверить погоду позже.</p>';
  if (result.status === 'invalid') return '<strong>Погода на время игры</strong><p>Укажи дату, начало и конец игры, чтобы проверить прогноз.</p>';
  const temperature = weatherDegrees(result.temperatureMin) === weatherDegrees(result.temperatureMax)
    ? weatherDegrees(result.temperatureMin) : [weatherDegrees(result.temperatureMin),weatherDegrees(result.temperatureMax)].filter(Boolean).join('…');
  const details = [temperature ? `${temperature}C` : null,
    Number.isFinite(result.precipitationProbability) ? `вероятность осадков до ${Math.round(result.precipitationProbability)}%` : null,
    Number.isFinite(result.windGustMax) ? `порывы до ${Math.round(result.windGustMax)} м/с` : null].filter(Boolean);
  const warnings = (result.warnings ?? []).filter(item=>item.id!=='missing-data').map(item => `<li>${weatherEscape(item.text)}</li>`).join('');
  return `<strong>${warnings ? 'Обрати внимание на погоду' : 'Погода на время игры'}</strong>
    ${details.length ? `<p>${weatherEscape(details.join(' · '))}</p>` : ''}
    ${warnings ? `<ul>${warnings}</ul>` : `<p>${weatherEscape(result.summary || 'Почасовой прогноз для площадок Летово.')}</p>`}
    ${result.status === 'partial' ? '<p>Прогноз пока неполный: проверь погоду ближе к игре.</p>' : ''}
    ${result.farFuture ? '<p>До игры больше недели — такой прогноз ещё может заметно измениться.</p>' : ''}
    <small>Прогноз может измениться · <a href="${result.source === 'MET Norway' ? 'https://api.met.no/' : 'https://open-meteo.com/'}" target="_blank" rel="noopener noreferrer">${result.source === 'MET Norway' ? 'MET Norway' : 'Open-Meteo'}</a></small>`;
}

export function mountBookingWeather(form, {date} = {}) {
  const box = form?.querySelector('[data-booking-weather]');
  if (!box) return null;
  if (box.ownerDocument?.documentElement.hasAttribute('data-offline-demo')) {
    box.textContent = 'В демо без интернета прогноз погоды отключён.';
    return null;
  }
  let sequence = 0, timer;
  const minute = value => /^\d{2}:\d{2}$/.test(value ?? '') ? Number(value.slice(0,2))*60+Number(value.slice(3)) : NaN;
  const read = () => ({date:form.elements.namedItem('date')?.value ?? date,
    startMinute:minute(form.elements.namedItem('start')?.value),endMinute:minute(form.elements.namedItem('end')?.value)});
  async function refresh() {
    const current = ++sequence;
    const selection = read();
    if (!selection.date || !Number.isInteger(selection.startMinute) || !Number.isInteger(selection.endMinute) || selection.endMinute <= selection.startMinute) {
      box.dataset.status = 'invalid';box.innerHTML = weatherPreviewMarkup({status:'invalid'});return;
    }
    box.dataset.status='loading';box.innerHTML='<strong>Проверяем погоду на время игры…</strong>';
    const forecast = await fetchSchoolWeather();
    if (!form.isConnected || current !== sequence) return;
    const result = {...summarizeWeather(forecast, selection),source:forecast.source,sourceUrl:forecast.sourceUrl};
    box.dataset.status = (result.warnings ?? []).some(item=>item.id!=='missing-data') ? 'warning' : result.status;
    box.innerHTML = weatherPreviewMarkup(result);
  }
  const changed = event => {
    if (!['date','start','end'].includes(event.target.name)) return;
    ++sequence;clearTimeout(timer);timer=setTimeout(refresh,180);
  };
  form.addEventListener('input',changed);form.addEventListener('change',changed);
  void refresh();
  return {refresh};
}
