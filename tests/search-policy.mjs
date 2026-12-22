import assert from 'node:assert/strict';
import { findGameOptions } from '../public/search.mjs';
import { findWatchWindow, timeAt } from '../public/domain.mjs';

const date = '2026-11-22';
const now = Date.parse('2026-11-21T12:00:00+03:00');
const criteria = { date, sport: 'Теннис', startMinute: 600, endMinute: 960, duration: 180 };
const options = (input = {}, state = {}, clock = now) =>
  findGameOptions({ ...criteria, ...input }, { bookings: [], mine: [], ...state }, clock);
const game = (id, startMinute, endMinute, extra = {}) => ({
  id, date, venueId: 'tennis-1', startMinute, endMinute, relation: 'other', visibility: 'open', ...extra,
});

assert.equal(options().free.length, 2);
assert.equal(options({ sport: 'Футбол' }).free.length, 1);
const own = game('own', 600, 720, { relation: 'mine' });
const occupied = { bookings: [own], mine: [own] };
const next = options({ duration: 120 }, occupied).free;
assert.equal(next.find(option => option.venueId === 'tennis-1').startMinute, 736, '15 minutes or less count as one booking chain');
assert.equal(next.find(option => option.venueId === 'tennis-2').startMinute, 720);
assert.equal(options({ duration: 60 }, occupied).free.find(option => option.venueId === 'tennis-1').startMinute, 720, 'Exactly 180 contiguous minutes are allowed');

const blocks = [game('late', 800, 874), game('early', 660, 722)];
const mine = [game('elsewhere', 751, 755, { venueId: 'stadium', myRequest: 'accepted' })];
const gaps = options({ duration: 40 }, { bookings: blocks, mine }).free.filter(x => x.venueId === 'tennis-1');
assert.deepEqual(gaps.map(x => [x.startMinute, x.endMinute]), [[600, 640], [755, 795], [874, 914]]);
assert.deepEqual(findWatchWindow({ ...criteria, venueId: 'tennis-1', minDuration: 40 }, blocks, mine, now), {
  startMinute: gaps[0].startMinute, endMinute: gaps[0].endMinute,
});
assert.equal(options({ duration: 47 }, {}, timeAt(date, 912) + 17_000).free[0].startMinute, 913);
assert.equal(options({ duration: 47 }, {}, timeAt(date, 913)).free.length, 0);
assert.equal(options({ duration: 181 }).free.length, 0);
assert.equal(options({}, {}, timeAt(date, 1260)).free.length, 0);

const available = [
  game('anyone', 720, 750, { skillLevel: 'any' }),
  game('friend', 600, 670, { relation: 'friend', skillLevel: 'intermediate' }),
  game('other-level', 820, 860, { relation: 'friend', skillLevel: 'advanced' }),
  game('full', 680, 690, { maxParticipants: 3, participantCount: 3 }),
  game('reserved', 680, 690, { seatsLeft: 0 }),
  game('closed', 680, 690, { visibility: 'closed' }),
  game('applied', 680, 690, { myRequest: 'pending' }),
  game('waiting', 680, 690, { myWaitlist: { status: 'waiting' } }),
  game('conflict', 740, 756),
  game('other-sport', 720, 750, { venueId: 'multi' }),
];
const shared = { bookings: available, mine, profile: { sportsSkills: { 'Теннис': 'intermediate' } } };
const ids = filter => options(filter, shared).open.map(g => g.id);
assert.deepEqual(ids({}), ['friend', 'anyone', 'other-level']);
assert.deepEqual(ids({ friendsOnly: true }), ['friend', 'other-level']);
assert.deepEqual(ids({ myLevel: true }), ['friend', 'anyone']);
assert.deepEqual(ids({ myLevel: true, friendsOnly: true }), ['friend']);
assert.deepEqual(ids({ startMinute: 601, endMinute: 820 }), ['anyone']);
const limit = options({}, { ...shared, mine: [...mine, ...[1, 2, 3].map(i => ({ ...own, date: '2026-11-2' + (i+2) }))] });
assert.equal(limit.atLimit, true);
assert.equal(limit.free.length, 0);
assert.deepEqual(limit.open.map(g => g.id), ids({}), 'Host quota does not block joining');
console.log('Search passed: distinct gaps, exact minutes, quotas, adjacent bookings, personal games, friends, level, privacy and capacity');
