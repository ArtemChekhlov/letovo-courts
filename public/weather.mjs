import { isDateKey, moveDate, timeAt, today } from './domain.mjs';

const WEATHER_HOUR_MS = 3_600_000;
const weatherThunderCodes = new Set([95, 96, 99]);
const weatherFreezingCodes = new Set([56, 57, 66, 67]);
const weatherSnowCodes = new Set([71, 73, 75, 77, 85, 86]);
const weatherRainCodes = new Set([51, 53, 55, 61, 63, 65, 80, 81, 82]);
const weatherValidCodes = new Set([0,1,2,3,45,48,51,53,55,56,57,61,63,65,66,67,71,73,75,77,80,81,82,85,86,95,96,99]);

const weatherNumber = (value, min = -Infinity, max = Infinity) =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const weatherRound = (value) => Math.round(value * 10) / 10;
const weatherEmpty = (status, summary, farFuture = false) => ({
  status,
  summary,
  warnings: [],
  temperatureMin: null,
  temperatureMax: null,
  precipitationProbability: null,
  windGustMax: null,
  farFuture,
});

function weatherValidBooking(booking) {
  if (!booking || typeof booking !== 'object' || !isDateKey(booking.date)) return false;
  const { startMinute, endMinute } = booking;
  return Number.isInteger(startMinute) && Number.isInteger(endMinute)
    && startMinute >= 0 && endMinute <= 1440 && startMinute < endMinute;
}

export function summarizeWeather(forecast, booking, now = Date.now()) {
  const nowMs = weatherNumber(now) ? now : Date.now();
  const farFuture = weatherValidBooking(booking)
    && booking.date > moveDate(today(new Date(nowMs)), 7);

  if (!weatherValidBooking(booking)) return weatherEmpty('invalid', 'Не удалось проверить прогноз погоды.', false);
  if (!forecast || typeof forecast !== 'object') return weatherEmpty('invalid', 'Не удалось проверить прогноз погоды.', farFuture);
  if (forecast.status === 'unavailable') return weatherEmpty('unavailable', 'Прогноз погоды недоступен.', farFuture);
  if (forecast.status !== 'ok' || !Array.isArray(forecast.hours)) {
    return weatherEmpty('invalid', 'Не удалось проверить прогноз погоды.', farFuture);
  }

  const bookingStart = timeAt(booking.date, booking.startMinute);
  const bookingEnd = timeAt(booking.date, booking.endMinute);
  const byTime = new Map();
  for (const hour of forecast.hours) {
    if (!hour || typeof hour !== 'object' || !weatherNumber(hour.time)) continue;
    if (hour.time - WEATHER_HOUR_MS < bookingEnd && hour.time > bookingStart && !byTime.has(hour.time)) {
      byTime.set(hour.time, hour);
    }
  }
  const selected = [...byTime.values()].sort((a, b) => a.time - b.time);

  let partial = selected.length === 0;
  if (!partial) {
    const first = selected[0];
    const last = selected[selected.length - 1];
    if (first.time - WEATHER_HOUR_MS > bookingStart || last.time < bookingEnd) partial = true;
    for (let i = 1; i < selected.length && !partial; i += 1) {
      if (selected[i].time - WEATHER_HOUR_MS > selected[i - 1].time) partial = true;
    }
  }

  let temperatureMin = null;
  let temperatureMax = null;
  let precipitationProbability = null;
  let windGustMax = null;
  let windMax = null;
  let hasThunder = false;
  let hasFreezingRain = false;
  let hasSnow = false;
  let hasRain = false;
  let hasRainCode = false;

  // Temperature, wind and WMO code are instantaneous; also inspect the
  // hourly sample at the start of the game. Precipitation/gusts still use
  // only the preceding-hour buckets selected above.
  const weatherLeadingTime = Math.floor(bookingStart / WEATHER_HOUR_MS) * WEATHER_HOUR_MS;
  const weatherLeadingHour = forecast.hours.find(hour => hour?.time === weatherLeadingTime);
  const weatherChecks = selected.map(hour => ({hour, instantOnly:false}));
  if (weatherLeadingHour && !byTime.has(weatherLeadingTime)) weatherChecks.unshift({hour:weatherLeadingHour, instantOnly:true});
  for (const {hour, instantOnly} of weatherChecks) {
    const { temperature, probability, precipitation, snowfall, code, wind, gust } = hour;
    if (!weatherNumber(temperature, -100, 100)) partial = true;
    else {
      temperatureMin = temperatureMin === null ? temperature : Math.min(temperatureMin, temperature);
      temperatureMax = temperatureMax === null ? temperature : Math.max(temperatureMax, temperature);
    }
    if (!instantOnly) {
      if (!weatherNumber(probability, 0, 100)) partial = true;
      else precipitationProbability = precipitationProbability === null
        ? probability : Math.max(precipitationProbability, probability);
    }
    if (!weatherValidCodes.has(code)) partial = true;
    if (!weatherNumber(wind, 0, 150)) partial = true;
    else windMax = windMax === null ? wind : Math.max(windMax, wind);
    if (!instantOnly) {
      if (!weatherNumber(gust, 0, 150)) partial = true;
      else windGustMax = windGustMax === null ? gust : Math.max(windGustMax, gust);
    }

    if (weatherThunderCodes.has(code)) hasThunder = true;
    if (weatherFreezingCodes.has(code)) hasFreezingRain = true;
    if (weatherSnowCodes.has(code) || !instantOnly && weatherNumber(snowfall, 0) && snowfall > 0) hasSnow = true;
    if (weatherRainCodes.has(code)) hasRainCode = true;
    const snowyHour = weatherSnowCodes.has(code) || !instantOnly && weatherNumber(snowfall, 0) && snowfall > 0;
    if (weatherRainCodes.has(code) || !instantOnly && !snowyHour && !weatherFreezingCodes.has(code)
      && (weatherNumber(probability, 0, 100) && probability >= 40 || weatherNumber(precipitation, 0) && precipitation >= 0.1)) hasRain = true;
  }

  const warnings = [];
  const addWarning = (id, text, severity) => warnings.push({ id, text, severity });
  if (hasThunder) addWarning('thunder', 'Возможна гроза.', 'high');
  if (hasFreezingRain) addWarning('freezing-rain', 'Возможен ледяной дождь.', 'high');
  if (hasSnow) addWarning('snow', 'Возможен снег.', 'medium');
  if (hasRain) addWarning('rain', hasRainCode ? 'Возможен дождь.' : 'Возможны осадки.', 'medium');
  if (weatherNumber(windGustMax, 12) || weatherNumber(windMax, 10)) {
    const value = weatherNumber(windGustMax, 12) ? windGustMax : windMax;
    addWarning('wind', `Сильный ветер: до ${weatherRound(value)} м/с.`, 'high');
  }
  if (weatherNumber(temperatureMin) && temperatureMin <= 0) {
    addWarning('frost', `${temperatureMin <= -10 ? 'Мороз' : 'Заморозки'}: температура до ${weatherRound(temperatureMin)}°.`, 'medium');
  }
  if (weatherNumber(temperatureMax) && temperatureMax >= 30) {
    addWarning('heat', `Жара: температура до ${weatherRound(temperatureMax)}°.`, 'high');
  }
  if (partial) addWarning('missing-data', 'Прогноз неполный: не хватает данных за часть времени.', 'low');

  const parts = [];
  if (temperatureMin !== null) {
    parts.push(temperatureMin === temperatureMax
      ? `${weatherRound(temperatureMin)}°`
      : `от ${weatherRound(temperatureMin)}° до ${weatherRound(temperatureMax)}°`);
  }
  if (precipitationProbability !== null) parts.push(`вероятность осадков до ${weatherRound(precipitationProbability)}%`);
  else if (partial) parts.push('вероятность осадков неизвестна');
  if (windGustMax !== null) parts.push(`порывы до ${weatherRound(windGustMax)} м/с`);

  const hazardText = warnings
    .filter(({ id }) => id !== 'missing-data')
    .map(({ text }) => text)
    .join(' ');
  const details = parts.join(', ');
  let summary;
  if (partial) {
    summary = details ? `Прогноз неполный: ${details}.` : 'Прогноз неполный: данных за это время нет.';
  } else {
    summary = details ? `Ожидается ${details}.` : 'Прогноз погоды недоступен.';
  }
  if (hazardText) summary += ` ${hazardText}`;

  return {
    status: partial ? 'partial' : 'ok',
    summary,
    warnings,
    temperatureMin,
    temperatureMax,
    precipitationProbability,
    windGustMax,
    farFuture,
  };
}
