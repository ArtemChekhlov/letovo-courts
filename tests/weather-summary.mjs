import assert from 'node:assert/strict';
import { timeAt, today, moveDate } from '../public/domain.mjs';
import { summarizeWeather } from '../public/weather.mjs';

const DATE = '2026-06-15';
const at = (minute) => timeAt(DATE, minute);
const hour = (endMinute, overrides = {}) => ({
  time: at(endMinute),
  temperature: 18,
  probability: 10,
  precipitation: 0,
  snowfall: 0,
  code: 1,
  wind: 3,
  gust: 5,
  ...overrides,
});
const booking = (startMinute, endMinute, date = DATE) => ({ date, startMinute, endMinute });
const NOON = timeAt(DATE, 12);

// Exact hourly boundaries: hour ending 10:00 does not overlap [10:00,11:00).
let result = summarizeWeather({ status: 'ok', hours: [hour(600), hour(660), hour(720)] }, booking(600, 660), NOON);
assert.equal(result.status, 'ok');
assert.equal(result.temperatureMin, 18);
assert.equal(result.warnings.length, 0);

// Partial-hour booking inside one hourly bucket.
result = summarizeWeather({ status: 'ok', hours: [hour(660)] }, booking(630, 645), NOON);
assert.equal(result.status, 'ok');

// Partial-hour booking crossing 11:00 needs both adjacent hours.
result = summarizeWeather({ status: 'ok', hours: [hour(660), hour(720)] }, booking(630, 690), NOON);
assert.equal(result.status, 'ok');
result = summarizeWeather({ status: 'ok', hours: [hour(660)] }, booking(630, 690), NOON);
assert.equal(result.status, 'partial');

// Missing contiguous coverage -> partial, values only from present hours.
result = summarizeWeather({ status: 'ok', hours: [hour(660), hour(780)] }, booking(600, 720), NOON);
assert.equal(result.status, 'partial');
assert.ok(result.warnings.some((w) => w.id === 'missing-data'));

// Missing end hour is completely partial, not a full forecast.
result = summarizeWeather({ status: 'ok', hours: [hour(660)] }, booking(600, 720), NOON);
assert.equal(result.status, 'partial');

// Null weather field must not become 0.
result = summarizeWeather({
  status: 'ok',
  hours: [hour(660, { probability: null }), hour(720, { probability: null })],
}, booking(600, 720), NOON);
assert.equal(result.status, 'partial');
assert.equal(result.precipitationProbability, null);
assert.ok(!result.summary.includes('0%'));

// Null gust and invalid code make the result partial.
result = summarizeWeather({ status: 'ok', hours: [hour(660, { gust: null })] }, booking(600, 660), NOON);
assert.equal(result.status, 'partial');
assert.equal(result.windGustMax, null);
result = summarizeWeather({ status: 'ok', hours: [hour(660, { code: 'rain' })] }, booking(600, 660), NOON);
assert.equal(result.status, 'partial');

// Hazard warnings.
const hazard = (overrides) => summarizeWeather({ status: 'ok', hours: [hour(660, overrides)] }, booking(600, 660), NOON);
assert.ok(hazard({ code: 95 }).warnings.some((w) => w.id === 'thunder'));
assert.ok(hazard({ code: 66 }).warnings.some((w) => w.id === 'freezing-rain'));
assert.ok(hazard({ code: 73 }).warnings.some((w) => w.id === 'snow'));
assert.ok(hazard({ code: 2, probability: 40 }).warnings.some((w) => w.id === 'rain'));
assert.ok(hazard({ code: 2, probability: 5, precipitation: 0.1 }).warnings.some((w) => w.id === 'rain'));
assert.ok(hazard({ gust: 12 }).warnings.some((w) => w.id === 'wind'));
assert.ok(hazard({ wind: 10, gust: 5 }).warnings.some((w) => w.id === 'wind'));
assert.ok(hazard({ temperature: 0 }).warnings.some((w) => w.id === 'frost'));
assert.ok(hazard({ temperature: 30 }).warnings.some((w) => w.id === 'heat'));

// Aggregation over several hours.
result = summarizeWeather({
  status: 'ok',
  hours: [hour(660, { temperature: 5, probability: 20, gust: 8 }), hour(720, { temperature: 12, probability: 35, gust: 14 })],
}, booking(600, 720), NOON);
assert.equal(result.status, 'ok');
assert.equal(result.temperatureMin, 5);
assert.equal(result.temperatureMax, 12);
assert.equal(result.precipitationProbability, 35);
assert.equal(result.windGustMax, 14);

// Moscow date and far-future horizon.
const todayKey = today(new Date(NOON));
result = summarizeWeather({ status: 'ok', hours: [hour(660)] }, booking(600, 660, todayKey), NOON);
assert.equal(result.farFuture, false);
const farDate = moveDate(todayKey, 8);
result = summarizeWeather({ status: 'ok', hours: [hour(660, { time: timeAt(farDate, 660) })] }, booking(600, 660, farDate), NOON);
assert.equal(result.farFuture, true);

// Invalid inputs never throw.
for (const args of [
  [null, null],
  [{ status: 'ok', hours: [] }, { date: '2026-02-30', startMinute: 600, endMinute: 660 }],
  [{ status: 'ok', hours: [] }, { date: DATE, startMinute: 10, endMinute: 10 }],
  [{ status: 'ok', hours: [] }, { date: DATE, startMinute: 10.5, endMinute: 20 }],
  [{ status: 'ok', hours: [] }, { date: DATE, startMinute: -1, endMinute: 20 }],
  [{ status: 'ok', hours: [] }, { date: DATE, startMinute: 0, endMinute: 1441 }],
  [{ status: 'weird', hours: [] }, booking(600, 660)],
]) {
  const output = summarizeWeather(args[0], args[1], NOON);
  assert.equal(output.status, 'invalid');
  assert.equal(output.temperatureMin, null);
}

// Completely unavailable forecast is distinct from partial.
result = summarizeWeather({ status: 'unavailable' }, booking(600, 660), NOON);
assert.equal(result.status, 'unavailable');
assert.ok(result.warnings.length === 0);
assert.equal(result.farFuture, false);

// Empty / non-overlapping selected hours is partial data, not unavailable.
result = summarizeWeather({ status: 'ok', hours: [] }, booking(600, 660), NOON);
assert.equal(result.status, 'partial');
assert.equal(result.summary.includes('неполный'), true);

console.log('weather-summary: all assertions passed');

assert.ok(!hazard({code:73, probability:80, precipitation:1, snowfall:.5}).warnings.some(w=>w.id==='rain'), 'Snow probability must not be described as rain');
assert.equal(hazard({code:7}).status,'partial','Unknown WMO code must not look like a complete forecast');

// The start-hour temperature/WMO code is instantaneous. Its past rain and
// gust bucket must not leak into the following game interval.
result=summarizeWeather({status:'ok',hours:[hour(600,{temperature:31,code:95,probability:100,precipitation:20,gust:30}),hour(660,{temperature:20,code:1,probability:0,precipitation:0,gust:5})]},booking(600,660),NOON);
assert.ok(result.warnings.some(w=>w.id==='heat'));assert.ok(result.warnings.some(w=>w.id==='thunder'));
assert.equal(result.precipitationProbability,0);assert.equal(result.windGustMax,5);assert.ok(!result.warnings.some(w=>w.id==='rain'));

const {normalizeMetForecast}=await import('../worker/weather.mjs');
const metStart=Date.parse('2026-11-22T09:00:00Z');
const met=normalizeMetForecast({properties:{timeseries:[0,1].map((offset)=>({time:new Date(metStart+offset*3600000).toISOString(),data:{instant:{details:{air_temperature:4,wind_speed:3}},next_1_hours:{summary:{symbol_code:'rain'},details:{precipitation_amount:2}}}}))}},metStart);
assert.equal(met.source,'MET Norway');
assert.equal(met.hours[1].precipitation,2);
assert.equal(met.hours[0].probability,null);
assert.equal(met.hours[0].code,61);
console.log('Backup MET forecast preserves interval precipitation and unknown probability');
