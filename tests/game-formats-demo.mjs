import assert from 'node:assert/strict';
import { demoBooking, demoPlayerProfile, demoRequest } from '../public/demo.mjs';
import { bookingPreferences, moveDate, sportsSkills, today } from '../public/domain.mjs';

const storage = new Map();
globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
const current = today();
const realNow = Date.now;
Date.now = () => Date.parse(`${current}T15:00:00+03:00`);
const tomorrow = moveDate(current, 1);
const key = 'letovo-courts-demo-v1';

assert.deepEqual(sportsSkills('{"Футбол":"beginner","Теннис":"advanced","Хоккей":"advanced","Волейбол":"any"}'), { Футбол: 'beginner', Теннис: 'advanced' });
assert.equal(bookingPreferences({ gameFormat: 'competitive', skillLevel: 'intermediate' }).gameFormat, 'competitive');
assert.equal(bookingPreferences({ gameFormat: 'bad', skillLevel: 'bad' }).gameFormat, 'casual');
assert.equal(bookingPreferences({ gameFormat: 'bad', skillLevel: 'bad' }).skillLevel, 'any');

let state = demoRequest({ action: 'settings', data: { sportsSkills: { Футбол: 'intermediate', Теннис: 'beginner' } } });
assert.deepEqual(state.profile.sportsSkills, { Футбол: 'intermediate', Теннис: 'beginner' });
assert.throws(() => demoRequest({ action: 'settings', data: { sportsSkills: { Футбол: 'pro' } } }), /уров/i);
assert.throws(() => demoRequest({ action: 'settings', data: { sportsSkills: { Хоккей: 'beginner' } } }), /уров/i);
assert.throws(() => demoRequest({ action: 'settings', data: { sportsSkills: ['beginner'] } }), /уров/i);

state = demoRequest({
  date: tomorrow, action: 'book',
  data: { venueId: 'tennis-2', startMinute: 780, endMinute: 840, maxParticipants: 4, visibility: 'open', audience: 'all', gameFormat: 'competitive', skillLevel: 'beginner' },
});
assert.deepEqual(state.profile.bookingPreferences, {
  duration: 60, maxParticipants: 4, minParticipants: 1, audience: 'all', visibility: 'open', gameFormat: 'competitive', skillLevel: 'beginner',
});
const created = state.mine.find((booking) => booking.venueId === 'tennis-2' && booking.startMinute === 780);
assert.equal(created.gameFormat, 'competitive');
assert.equal(created.skillLevel, 'beginner');
assert.equal(demoBooking(created.id).booking.skillLevel, 'beginner');

assert.throws(() => demoRequest({
  date: tomorrow, action: 'book',
  data: { venueId: 'tennis-1', startMinute: 780, endMinute: 840, maxParticipants: 4, visibility: 'open', gameFormat: 'friendly' },
}), /формат/i);
assert.throws(() => demoRequest({
  date: tomorrow, action: 'book',
  data: { venueId: 'tennis-1', startMinute: 780, endMinute: 840, maxParticipants: 4, visibility: 'open', skillLevel: 'expert' },
}), /уров/i);

state = demoRequest({
  date: moveDate(tomorrow, 1), action: 'book',
  data: { venueId: 'tennis-2', startMinute: 780, endMinute: 840, maxParticipants: 4, visibility: 'open', gameFormat: 'competitive', skillLevel: 'advanced', sourceBookingId: created.id },
});
const repeated = state.mine.find((booking) => booking.date === moveDate(tomorrow, 1) && booking.venueId === 'tennis-2' && booking.startMinute === 780);
assert.equal(repeated.gameFormat, 'competitive');
assert.equal(repeated.skillLevel, 'advanced');

const saved = JSON.parse(storage.get(key));
assert.equal(saved.bookings.find(booking => booking.id === repeated.id).sourceBookingId, created.id);
assert.equal(saved.profile.sportsSkills.Футбол, 'intermediate');
assert.equal(saved.bookings.find((booking) => booking.id === created.id).gameFormat, 'competitive');
const legacy = saved.bookings.find((booking) => booking.id !== created.id);
delete legacy.gameFormat;
delete legacy.skillLevel;
storage.set(key, JSON.stringify(saved));
state = demoRequest({ date: tomorrow });
assert.equal(state.bookings.find((booking) => booking.id === legacy.id)?.gameFormat ?? 'casual', 'casual');

state = demoRequest({ action: 'settings', data: { showSportsProgress: false } });
let profile = demoPlayerProfile('100', '101');
assert.equal(profile.profile.progressVisible, false);
assert.equal(profile.profile.sportsSkills, undefined);
assert.equal(profile.sportsProgress, null);
assert.equal(demoPlayerProfile('100').profile.progressVisible,true,'Own skills remain visible to their owner');
demoRequest({ action: 'settings', data: { showSportsProgress: true, sportsSkills: { Баскетбол: 'advanced' } } });
profile = demoPlayerProfile('100');
assert.equal(profile.profile.progressVisible, true);
assert.equal(profile.profile.sportsSkills.Баскетбол, 'advanced');

Date.now = realNow;
console.log('Game formats demo passed: enums, settings map, persistence, privacy, invalid values and repeat copy');
