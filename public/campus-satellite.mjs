import { drawMapDetailTiles } from './map-hd.mjs';
// Enhanced imagery is a generative restoration of the user-provided photographs.
// The exact-photo fallback below limits generated repairs to forest and marker gaps.
export const PHOTO_REGISTRATION = Object.freeze({
  a: 0.12488444417943066, b: -0.000030670650551201995,
  c: 0.000030670650551201995, d: 0.12488444417943066,
  e: 385.9616457203825, f: 240.64814099588085,
});
export const FOREST_TILE = Object.freeze({x:262,y:417,width:255,height:171});
export const LARGE_MARKER = Object.freeze({x:506,y:313,radius:27});
export const SMALL_MARKER = Object.freeze({x:506.3653705400754,y:302.1866054692088,radius:3.4});

function loadMapPhoto(name) {
  return new Promise((resolve, reject) => {
    const photo = new Image();
    photo.onload = () => resolve(photo);
    photo.onerror = () => reject(new Error('Map photograph unavailable'));
    photo.src = new URL(`./maps/${name}`, import.meta.url).href;
  });
}

export function composeSatellite(ctx, {original, detail, forest, marker}) {
  ctx.drawImage(original, 0, 0, 832, 588);
  ctx.save();
  ctx.beginPath();
  ctx.rect(FOREST_TILE.x, FOREST_TILE.y, FOREST_TILE.width, FOREST_TILE.height);
  ctx.clip();
  ctx.drawImage(forest, 0, 0, 832, 588);
  ctx.restore();
  // Replace only the old marker area with the registered real close-up.
  ctx.save();
  ctx.beginPath();
  ctx.arc(LARGE_MARKER.x, LARGE_MARKER.y, LARGE_MARKER.radius, 0, Math.PI * 2);
  ctx.clip();
  const {a,b,c,d,e,f} = PHOTO_REGISTRATION;
  ctx.transform(a,b,c,d,e,f);
  ctx.drawImage(detail, 0, 0, 1336, 1000);
  ctx.restore();
  // The new close-up's marker covers about 7 pixels of the wide photograph.
  ctx.save();
  ctx.beginPath();
  ctx.arc(SMALL_MARKER.x, SMALL_MARKER.y, SMALL_MARKER.radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.transform(a,b,c,d,e,f);
  ctx.drawImage(marker, 0, 0, 1336, 1000);
  ctx.restore();
}

export async function drawSatelliteCampus(canvas) {
  try {
    const enhanced = await loadMapPhoto('letovo-satellite-upscaled.jpg');
    canvas.width = 3328;
    canvas.height = 2352;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(enhanced, 0, 0, canvas.width, canvas.height);
    canvas.dataset.ready = 'true';
    canvas.dataset.quality = 'enhanced';
    if (await drawMapDetailTiles(ctx, 'satellite', canvas.width, canvas.height)) canvas.dataset.quality = 'hd-tiles';
    return;
  } catch {
    // Keep the original, registered photographs available if the HD asset fails.
  }

  const [original, detail, forest, marker] = await Promise.all([
    'letovo-original.png', 'letovo-detail.png', 'letovo-satellite.jpg', 'letovo-marker-repair.jpg',
  ].map(loadMapPhoto));
  canvas.width = 1664;
  canvas.height = 1176;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(2, 2);
  composeSatellite(ctx, {original, detail, forest, marker});
  canvas.dataset.ready = 'true';
}
