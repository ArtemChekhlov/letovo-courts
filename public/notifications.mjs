import { isDateKey, timeAt } from './domain.mjs';

// The inbox reflects outstanding actions, rather than storing a second copy of
// requests. Resolving an action in the app or the bot removes it on refresh.
export function pendingNotifications(state, now = Date.now()) {
  const items = new Map();
  const starts = (game) => isDateKey(game.date) && Number.isInteger(game.startMinute)
    ? timeAt(game.date, game.startMinute) : NaN;
  const add = (type, id, data, dueAt, priority = 1) => {
    if (id) items.set(`${type}:${id}`, { key: `${type}:${id}`, type, ...data, dueAt, priority });
  };
  for (const game of state.waitlist ?? []) {
    if (game.visibility === 'open' && starts(game) > now && game.myWaitlist?.status === 'offered'
      && game.myWaitlist.expiresAt > now) {
      add('waitlist', game.id, { game }, game.myWaitlist.expiresAt, 0);
    }
  }
  for (const watch of state.watches ?? []) {
    if (watch.status !== 'notified' || !watch.offer) continue;
    const offer = { ...watch, ...watch.offer };
    if (!(starts(offer) > now)) continue;
    const conflicts = game => game.date === offer.date && game.startMinute < offer.endMinute && game.endMinute > offer.startMinute;
    if (state.mine?.some(conflicts) || state.bookings?.some(game => game.venueId === offer.venueId && conflicts(game))) continue;
    add('watch', watch.id, { offer }, starts(offer));
  }
  for (const request of state.requests ?? []) {
    if (starts(request) > now && (!request.status || request.status === 'pending')) {
      add('join', request.id, { request }, starts(request));
    }
  }
  for (const person of state.friends ?? []) {
    if (person.status === 'incoming') add('friend', person.id, { person }, now);
  }
  for (const game of state.mine ?? []) {
    const member = game.relation === 'mine' || game.myRequest === 'accepted';
    if (!member) continue;
    if (game.visibility === 'open' && starts(game) > now && game.myConfirmation !== 'yes') {
      add('attendance', game.id, { game }, starts(game));
    }
  }
  return [...items.values()].sort((a, b) => a.priority - b.priority || a.dueAt - b.dueAt || a.key.localeCompare(b.key));
}
