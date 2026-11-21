// Telegram's native minimize gesture is separate from CSS touch-action.
// Keep it disabled for the entire map interaction, including after a pinch ends.
export function syncTelegramMapGestures(telegram, mapActive) {
  if (!telegram || (typeof telegram.isVersionAtLeast === 'function' && !telegram.isVersionAtLeast('7.7'))) return false;
  const method = mapActive ? telegram.disableVerticalSwipes : telegram.enableVerticalSwipes;
  if (typeof method !== 'function') return false;
  method.call(telegram);
  return true;
}
