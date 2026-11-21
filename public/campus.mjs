// Satellite screenshot supplied by the user. Missing forest tile was restored.
// The original annotated campus coordinates are registered onto the photograph
// using the stadium, school footprint and tennis courts as matching landmarks.
const width = 1280;
const height = 672;
export const SATELLITE_WIDTH = 832;
export const SATELLITE_HEIGHT = 588;
export const MAP_WORLD_SCALE = SATELLITE_WIDTH / (width * 0.36);
export const MAP_CENTER = Object.freeze({x: (160 + width * 0.18) / SATELLITE_WIDTH, y: (162 + height * 0.18) / SATELLITE_HEIGHT});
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
