import assert from 'node:assert/strict';
import { pendingNotifications } from '../public/notifications.mjs';
import { demoRequest } from '../public/demo.mjs';
import { moveDate, timeAt } from '../public/domain.mjs';

const date = '2026-11-21';
const now = timeAt(date, 600);
const game = (id, extra = {}) => ({ id, date, startMinute: 660, endMinute: 720,
  venueId: 'tennis-1', visibility: 'open', relation: 'mine', ...extra });
assert.deepEqual(pendingNotifications({}, now), []);
const watch = { id: 'free', venueId: 'tennis-1', date, startMinute: 540, endMinute: 900, status: 'notified',
  offer: { startMinute: 645, endMinute: 695 } };
const waiting = { watches: [watch, watch, { ...watch, id: 'active', status: 'active' }] };
assert.deepEqual(pendingNotifications(waiting, now).map(item => item.key), ['watch:free']);
assert.equal(pendingNotifications(waiting, now)[0].offer.startMinute, 645);
assert.deepEqual(pendingNotifications(waiting, timeAt(date, 645)), []);
assert.deepEqual(pendingNotifications({ ...waiting, mine: [game('own', { venueId: 'stadium', myConfirmation: 'yes' })] }, now), []);
assert.deepEqual(pendingNotifications({ ...waiting, bookings: [game('taken')] }, now), []);
const offer = game('offer', { relation: 'friend', myWaitlist: { status: 'offered', expiresAt: now + 60_000 } });
const boundary = {
  requests: [game('started', { startMinute: 600 }), game('resolved', { status: 'declined' }), game('pending')],
  friends: [{ id: 'in', status: 'incoming' }, { id: 'out', status: 'outgoing' }, { id: 'friend', status: 'accepted' }],
  mine: [game('confirmed', { myConfirmation: 'yes' }), game('closed', { visibility: 'closed' }),
    game('outsider', { relation: 'friend', myRequest: 'pending' }), game('live', { startMinute: 600 }),
    game('played', { startMinute: 540, endMinute: 600, played: true }),
    game('finished', { startMinute: 540, endMinute: 600 }), game('changed', { revision: 2, myRequest: 'accepted', relation: 'friend' })],
  waitlist: [offer, offer, game('expired', { myWaitlist: { status: 'offered', expiresAt: now } }),
    game('waiting', { myWaitlist: { status: 'waiting' } }),
    game('closed-offer', { visibility: 'closed', myWaitlist: offer.myWaitlist })],
};
const items = pendingNotifications(boundary, now);
assert.deepEqual(items.map((item) => item.key), ['waitlist:offer', 'friend:in', 'attendance:changed', 'join:pending']);
assert.ok(!pendingNotifications(boundary, now + 60_000).some((item) => item.type === 'waitlist'), 'Expired offers must vanish at their deadline');

// Real demo mutations exercise the same actions used by the inbox buttons.
const storage = new Map();
globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
const realNow = Date.now;
Date.now = () => now;
const fixture = (id, hostId, day, startMinute, extra = {}) => ({ id, hostId, date: day,
  startMinute, endMinute: startMinute + 60, venueId: 'tennis-1', visibility: 'open',
  maxParticipants: 4, requests: [], waitlist: [], playedBy: [], ...extra });
try {
  storage.set('letovo-courts-demo-v1', JSON.stringify({ version: 4, sequence: 100,
    profile: { id: '100', username: 'demo_profile', firstName: 'Игрок', lastName: 'Тестовый' }, friends: { '101': 'accepted', '105': 'incoming' },
    bookings: [fixture('own', '100', date, 660, { requests: [{ id: 'request', userId: '104', status: 'pending' }] }),
      fixture('joined', '101', date, 780, { requests: [{ id: 'accepted', userId: '100', status: 'accepted' }], revision: 1 }),
      fixture('queue', '106', date, 900, { waitlist: [{ userId: '100' }] }),
      fixture('past', '100', moveDate(date, -1), 660, { visibility: 'closed' })] }));
  const read = () => pendingNotifications(demoRequest({ date }), now);
  const act = (action, data) => demoRequest({ date, action, data });
  assert.equal(read().length, 5);
  act('reviewFriend', { userId: '105', accept: false });
  act('reviewJoin', { requestId: 'request', accept: true });
  act('confirmAttendance', { bookingId: 'own', attending: true, revision: 0 });
  act('confirmAttendance', { bookingId: 'joined', attending: true, revision: 1 });
  assert.equal(read().length, 1, 'Answered requests and confirmations disappear');
  act('reschedule', { bookingId: 'own', date, startMinute: 690, endMinute: 750, revision: 0 });
  assert.ok(read().some((item) => item.key === 'attendance:own' && item.game.revision === 1), 'Rescheduling asks again for the new revision');
  act('confirmAttendance', { bookingId: 'own', attending: true, revision: 1 });
  act('confirmWaitlist', { bookingId: 'queue', revision: 0 });
  assert.ok(!read().some((item) => item.type === 'waitlist'));
  act('confirmAttendance', { bookingId: 'queue', attending: true, revision: 0 });
  act('played', { bookingId: 'past' });
  assert.deepEqual(read(), []);
} finally { Date.now = realNow; }
console.log('Notifications passed: expiry and start boundaries, privacy, deduplication, actionable requests, replies, moves and empty inbox');
