// Fixed public campus coordinates: https://www.wikidata.org/wiki/Q30672421
// Provider: https://open-meteo.com/en/docs (free non-commercial API, CC BY 4.0).
export const SCHOOL_WEATHER_LOCATION = Object.freeze({latitude:55.5576,longitude:37.4226});
const weatherProviderURL = 'https://api.open-meteo.com/v1/forecast';
const weatherTTL = 15 * 60_000;
const weatherCacheKey = 'https://letovo-courts.zakirovs.chatgpt.site/api/weather-cache-v2';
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

export function normalizeMetForecast(payload, now = Date.now()) {
  const series=payload?.properties?.timeseries;
  if (!Array.isArray(series)) throw new Error('Invalid backup forecast');
  const rows=new Map();
  for (const point of series) {
    const time=Date.parse(point.time), instant=point.data?.instant?.details;
    if (!Number.isFinite(time) || !instant) continue;
    const symbol=point.data?.next_1_hours?.summary?.symbol_code ?? '';
    const code=/thunder/.test(symbol)?95:/sleet/.test(symbol)?67:/snow/.test(symbol)?71:/rain/.test(symbol)?61:/fog/.test(symbol)?45:/cloudy/.test(symbol)?3:/fair|clear/.test(symbol)?0:null;
    rows.set(time,{time,temperature:weatherFinite(instant.air_temperature),wind:weatherFinite(instant.wind_speed),gust:weatherFinite(instant.wind_speed_of_gust),code,probability:null,precipitation:null,snowfall:null});
  }
  // MET periods start at the timestamp; our shared format ends at it.
  for (const point of series) {
    const end=Date.parse(point.time)+3_600_000, details=point.data?.next_1_hours?.details;
    const row=rows.get(end);
    if (row && details) {row.precipitation=weatherFinite(details.precipitation_amount);row.probability=weatherFinite(details.probability_of_precipitation);}
  }
  const hours=[...rows.values()].sort((a,b)=>a.time-b.time);
  if (!hours.some(row=>row.time>now)) throw new Error('Expired backup forecast');
  return {status:'ok',fetchedAt:now,cacheTTL:3*60*60_000,source:'MET Norway',sourceUrl:'https://api.met.no/',hours};
}

async function loadBackupForecast() {
  const response=await fetch('https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=55.5576&lon=37.4226',{
    signal:AbortSignal.timeout(6000),headers:{'User-Agent':'Letovo.Fit/1.0 https://letovo-courts.zakirovs.chatgpt.site'}});
  if (!response.ok) throw new Error(`Backup weather HTTP ${response.status}`);
  return normalizeMetForecast(await response.json());
}

export async function loadSchoolForecast() {
  const now = Date.now();
  if (weatherMemory && now >= weatherMemory.fetchedAt && now - weatherMemory.fetchedAt < (weatherMemory.cacheTTL || weatherTTL)) return weatherMemory;
  if (weatherFailureAt && now - weatherFailureAt < 60_000) return weatherUnavailable();
  if (!weatherPending) weatherPending = (async () => {
    const cache = globalThis.caches?.default;
    try {
      const saved = await cache?.match(weatherCacheKey);
      if (saved?.ok) {
        const data = await saved.json();
        if (data?.status === 'ok' && Array.isArray(data.hours) && now >= data.fetchedAt && now-data.fetchedAt < (data.cacheTTL || weatherTTL)) {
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
      try {
        const data=await loadBackupForecast();weatherMemory=data;weatherFailureAt=0;
        try {await cache?.put(weatherCacheKey,Response.json(data,{headers:{'Cache-Control':'public, max-age=10800'}}));} catch {}
        return data;
      } catch (backupError) {console.warn('Backup weather unavailable:',backupError?.message);}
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
