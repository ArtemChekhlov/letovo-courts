// Fixed public campus coordinates: https://www.wikidata.org/wiki/Q30672421
// Provider: https://open-meteo.com/en/docs (free non-commercial API, CC BY 4.0).
export const SCHOOL_WEATHER_LOCATION = Object.freeze({latitude:55.5576,longitude:37.4226});
const weatherProviderURL = 'https://api.open-meteo.com/v1/forecast';
const weatherTTL = 15 * 60_000;
const weatherCacheKey = 'https://letovo-courts.zakirovs.chatgpt.site/api/weather-cache-v1';
let weatherMemory = null, weatherPending = null, weatherFailureAt = 0;
const weatherUnavailable = () => ({status:'unavailable',source:'Open-Meteo',sourceUrl:'https://open-meteo.com/'});
const weatherFinite = value => typeof value === 'number' && Number.isFinite(value) ? value : null;

export function normalizeSchoolForecast(payload, now = Date.now()) {
  const hourly = payload?.hourly;
  if (!Array.isArray(hourly?.time) || hourly.time.length < 2 || hourly.time.length > 500
    || payload?.hourly_units?.time !== 'unixtime'
    || payload?.hourly_units?.wind_speed_10m !== 'm/s'
    || payload?.hourly_units?.wind_gusts_10m !== 'm/s') throw new Error('Invalid forecast');
  const fields = {temperature:'temperature_2m',probability:'precipitation_probability',precipitation:'precipitation',snowfall:'snowfall',code:'weather_code',wind:'wind_speed_10m',gust:'wind_gusts_10m'};
  const hours = hourly.time.map((time,index) => {
    const row = {time:typeof time === 'number' ? time * 1000 : NaN};
    for (const [key,field] of Object.entries(fields)) row[key] = weatherFinite(hourly[field]?.[index]);
    return row;
  }).filter(row => Number.isFinite(row.time)).sort((a,b) => a.time-b.time);
  if (hours.length < 2 || !hours.some(row=>row.time>now)) throw new Error('Empty or expired forecast');
  return {status:'ok',fetchedAt:now,source:'Open-Meteo',sourceUrl:'https://open-meteo.com/',hours};
}

export async function loadSchoolForecast() {
  const now = Date.now();
  if (weatherMemory && now >= weatherMemory.fetchedAt && now - weatherMemory.fetchedAt < weatherTTL) return weatherMemory;
  if (weatherFailureAt && now - weatherFailureAt < 60_000) return weatherUnavailable();
  if (!weatherPending) weatherPending = (async () => {
    const cache = globalThis.caches?.default;
    try {
      const saved = await cache?.match(weatherCacheKey);
      if (saved?.ok) {
        const data = await saved.json();
        if (data?.status === 'ok' && Array.isArray(data.hours) && now >= data.fetchedAt && now-data.fetchedAt < weatherTTL) {
          weatherMemory = data;return data;
        }
      }
    } catch { /* Cache availability must not affect booking. */ }
    try {
      const url = new URL(weatherProviderURL);
      for (const [key,value] of Object.entries({...SCHOOL_WEATHER_LOCATION,
        hourly:'temperature_2m,precipitation_probability,precipitation,snowfall,weather_code,wind_speed_10m,wind_gusts_10m',
        forecast_days:16,timezone:'Europe/Moscow',timeformat:'unixtime',wind_speed_unit:'ms'})) url.searchParams.set(key,String(value));
      const response = await fetch(url,{signal:AbortSignal.timeout(6000)});
      if (!response.ok) throw new Error(`Weather provider HTTP ${response.status}`);
      const data = normalizeSchoolForecast(await response.json(),Date.now());
      weatherMemory=data;weatherFailureAt=0;
      try { await cache?.put(weatherCacheKey,Response.json(data,{headers:{'Cache-Control':`public, max-age=${weatherTTL/1000}`}})); } catch {}
      return data;
    } catch (error) {
      console.warn('Weather forecast unavailable:',error?.name,error?.message);
      weatherFailureAt=Date.now();return weatherUnavailable();
    }
  })().finally(()=>{weatherPending=null});
  return weatherPending;
}

export async function handleWeatherRequest(request) {
  if (request.method !== 'GET') return new Response(null,{status:405,headers:{Allow:'GET'}});
  const data=await loadSchoolForecast();
  return Response.json(data,{headers:{'Cache-Control':data.status==='ok'?'public, max-age=300':'no-store','X-Content-Type-Options':'nosniff'}});
}
