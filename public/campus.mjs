// Satellite screenshot supplied by the user. Missing forest tile was restored.
// The original annotated campus coordinates are registered onto the photograph
// using the stadium, school footprint and tennis courts as matching landmarks.
const width = 1280;
const height = 672;
export const SATELLITE_WIDTH = 832;
export const SATELLITE_HEIGHT = 588;
export const MAP_WORLD_SCALE = SATELLITE_WIDTH / (width * 0.36);
const campusPins = Object.freeze({
  stadium: { x: 280 / width, y: 463 / height },
  'tennis-1': { x: 214 / width, y: 366 / height },
  'tennis-2': { x: 291 / width, y: 335 / height },
  multi: { x: 950 / width, y: 297 / height },
  'basketball-2': { x: 637 / width, y: 482 / height },
  'basketball-3': { x: 916 / width, y: 506 / height },
  volleyball: { x: 175 / width, y: 502 / height },
  'workout-1': { x: 371 / width, y: 320 / height },
  'workout-2': { x: 1201 / width, y: 458 / height },
});

export const pins = Object.freeze(Object.fromEntries(Object.entries(campusPins).map(([id, point]) => [id, Object.freeze({
  x: (160 + point.x * width * 0.36) / SATELLITE_WIDTH,
  y: (162 + point.y * height * 0.36) / SATELLITE_HEIGHT,
})])));

export const MAP_CENTER = Object.freeze({
  x: (pins.volleyball.x + pins['workout-2'].x) / 2,
  y: (pins.multi.y + pins['basketball-3'].y) / 2,
});

export function overviewWidth(viewportWidth, viewportHeight) {
  const campusHeight = (pins['basketball-3'].y - pins.multi.y) * SATELLITE_HEIGHT / SATELLITE_WIDTH;
  const fitSports = (viewportHeight - 56) / campusHeight;
  return Math.max(viewportWidth, viewportHeight * SATELLITE_WIDTH / SATELLITE_HEIGHT,
    Math.min(viewportWidth * MAP_WORLD_SCALE, fitSports));
}

// Offset only the round controls at small scales. The end of each leader
// remains at the surveyed coordinate and moves with the photograph.
export function pinOffsets(mapWidth, viewportWidth, minimum = viewportWidth * MAP_WORLD_SCALE) {
  const start = Math.max(960, minimum);
  const spread = Math.min(1, Math.max(0, (start + 340 - mapWidth) / 340));
  if (!spread) return {};
  // Measure the inset at the initial zoom. Otherwise zooming in pushes a
  // marker farther away from its real position while the map is being panned.
  const x = id => (pins[id].x - MAP_CENTER.x) * Math.min(mapWidth, minimum) + viewportWidth / 2;
  const inset = 23;
  const left = Math.max(inset, x('volleyball'));
  const first = Math.max(inset, x('tennis-1') - 10);
  const second = Math.max(first + 35, x('tennis-2'));
  const shifts = {
    'tennis-1': [first, -15],
    'tennis-2': [second, -42],
    'workout-1': [Math.max(second + 36, x('workout-1') + 12), -15],
    volleyball: [left, 20],
    stadium: [Math.max(left + 43, x('stadium') + 8), 8],
    'workout-2': [Math.min(viewportWidth - inset, x('workout-2')), 0],
  };
  return Object.fromEntries(Object.entries(shifts).map(([id, [target, dy]]) => [
    id, { dx: (target - x(id)) * spread, dy: dy * spread },
  ]));
}
