import { drawMapDetailTiles } from './map-hd.mjs';
// Traced in the coordinate system of the campus references supplied by the user.
// Court centers are shared by their drawings and their interactive markers.
const width = 1280;
const height = 672;

const pins = Object.freeze({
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

function path(ctx, outline, fill, stroke, weight = 1) {
  const trace = new Path2D(outline);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(trace);
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = weight;
    ctx.stroke(trace);
  }
}

function rect(ctx, x, y, w, h, radius, fill, stroke, weight = 1) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = weight;
    ctx.stroke();
  }
}

function circle(ctx, x, y, radius, fill, stroke, weight = 1) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = weight;
    ctx.stroke();
  }
}

function drawTerrain(ctx) {
  path(ctx, 'M-500-500H450L292 0L269 70L218 185L171 311L105 404L0 463L-500 740Z', '#a9c99c');
  path(ctx, 'M321-500H1900V290L1280 198L1136 173L917 121L625 78L405 44Z', '#c7dcb6');
  path(ctx, 'M-500 740L0 505L141 511L225 552L385 525L466 473L568 475L620 518L757 550L864 534L1012 538L1159 497L1280 467L1900 650V1250H-500Z', '#94b88d');
  path(ctx, 'M-500 790L0 552L151 560L282 594L422 567L542 570L644 611L782 575L925 598L1074 572L1280 539L1900 720V1250H-500Z', '#789e7d');
  path(ctx, 'M-500 900L0 615L138 603L275 647L429 628L617 653L775 632L956 656L1097 629L1280 595L1900 820V1250H-500Z', '#648e73');
  path(ctx, 'M164 312L227 166L281 107L422 130L468 307L334 363Z', '#c3d8ac');
  path(ctx, 'M792 269L922 229L1061 289L1192 284L1278 354L1260 466L1143 517L984 544L786 529L760 409Z', '#c4d9b3');
}

function walk(ctx, outline, weight = 8) {
  path(ctx, outline, null, '#acb99c', weight + 2);
  path(ctx, outline, null, '#f4f3e9', weight);
}

function drawRoads(ctx) {
  const perimeter = 'M-500 730C-260 650-55 510-20 430C63 405 106 371 138 321C168 267 179 205 211 142L274-20L390-270L450-500M274-20L290-20C350 25 398 45 478 61L672 96L906 134L1137 183L1300 220C1470 264 1550 310 1630 390L1900 1080';
  path(ctx, perimeter, null, '#99ac98', 29);
  path(ctx, perimeter, null, '#e5e9df', 23);
  path(ctx, perimeter, null, '#b5c2b4', 17);
  ctx.setLineDash([16, 12]);
  path(ctx, perimeter, null, '#f4f5e8', 1.8);
  ctx.setLineDash([]);
  path(ctx, 'M450-500L700-210L950-20L1043 58L1162 140L1300 193C1460 240 1510 260 1550 320L1900 1000', null, '#a7b8a4', 30);
  path(ctx, 'M450-500L700-210L950-20L1043 58L1162 140L1300 193C1460 240 1510 260 1550 320L1900 1000', null, '#d9e2d4', 24);
  path(ctx, 'M450-500L700-210L950-20L1043 58L1162 140L1300 193C1460 240 1510 260 1550 320L1900 1000', null, '#a6b7a6', 1.5);
  walk(ctx, 'M287 94L253 161L206 258L171 338L133 426L109 474', 14);
  walk(ctx, 'M282 113L336 91L407 105L500 131L533 146L557 143L580 107', 11);
  walk(ctx, 'M534 144L503 246L477 308L485 357L513 408L553 431L603 467L615 499', 12);
  walk(ctx, 'M174 341L213 323L259 310L337 295L381 287L398 264', 8);
  walk(ctx, 'M171 400L254 365L345 343L386 338L434 341L482 322', 8);
  walk(ctx, 'M431 347L478 390L516 405L566 408L633 412', 9);
  walk(ctx, 'M513 407L506 446L549 474L595 485', 7);
  walk(ctx, 'M730 302L759 317L788 347L812 384L845 403L904 409L943 407L975 386L1047 377L1090 403', 9);
  walk(ctx, 'M845 403L844 424L791 470L761 509L753 548L711 569', 10);
  walk(ctx, 'M944 403L929 446L936 466L972 493L996 523', 8);
  walk(ctx, 'M1016 291L1073 307L1110 308L1156 301L1230 272', 11);
  walk(ctx, 'M1052 358L1099 374L1118 395L1107 438L1070 469L1058 492', 8);
  walk(ctx, 'M1238 352L1250 380L1234 418L1200 447L1180 476L1147 504', 8);
  walk(ctx, 'M680 384L647 391L626 418', 7);
  walk(ctx, 'M885 257L869 305L862 342L841 365', 7);
  circle(ctx, 511, 402, 17, '#eff1e4', '#b0bd9e', 1.5);
  circle(ctx, 511, 402, 7, '#a0be8f');
  circle(ctx, 933, 465, 15, '#edf0e4', '#aabb9e', 1.5);
  circle(ctx, 933, 465, 7, '#a0be8f');
}

function drawParking(ctx) {
  const lots = [
    { x: 299, y: 96, width: 188, height: 39, angle: 0.19 },
    { x: 974, y: 199, width: 176, height: 46, angle: 0.2 },
  ];
  for (const lot of lots) {
    ctx.save();
    ctx.translate(lot.x, lot.y);
    ctx.rotate(lot.angle);
    rect(ctx, 0, 0, lot.width, lot.height, 4, '#bbc8b5', '#a3b49d');
    for (let x = 9; x < lot.width - 8; x += 12) {
      path(ctx, `M${x} 2v13M${x} ${lot.height - 2}v-13`, null, '#f5f5e8', 1.6);
      if (x % 4 === 1) {
        rect(ctx, x + 2, 4, 7, 11, 2, '#7d9489');
        rect(ctx, x + 2, lot.height - 15, 7, 11, 2, '#e7e9d9');
      }
    }
    ctx.restore();
  }
  rect(ctx, 871, 80, 52, 34, 2, '#e7e9da', '#a4b09a', 1.5);
}

function building(ctx, outline, roof = '#f2eee1') {
  ctx.save();
  ctx.translate(3, 5);
  path(ctx, outline, '#35533c26');
  ctx.restore();
  path(ctx, outline, roof, '#a4ad98', 1.5);
  // A fine inset parapet follows the actual silhouette, without rooftop symbols.
  ctx.save();
  ctx.clip(new Path2D(outline));
  path(ctx, outline, null, '#fffdf3', 5);
  ctx.restore();
  path(ctx, outline, null, '#a4ad98', 1.2);
}

function drawBuildings(ctx) {
  // One continuous white footprint, without internal roof planes or seams.
  const school = 'M566 174L625 195L647 175L711 205L744 236L814 207L834 234L771 285L758 312L746 393L697 392L695 321L678 304L605 298L554 283L532 274Z';
  path(ctx, school, '#f2eee1', '#a4ad98', 1.2);
  building(ctx, 'M277 214L300 225L280 279L255 307L238 293L255 249Z');
  building(ctx, 'M359 190L387 195L385 248L378 284L352 284L354 244Z');
  building(ctx, 'M437 166L461 183L476 246L451 267L433 226L426 191Z');
  building(ctx, 'M865 276L908 289L898 355L839 392L813 374L850 341Z');
  building(ctx, 'M1018 308L1043 329L996 371L985 438L961 451L956 359Z');
  building(ctx, 'M651 413L699 431L726 469L748 517L719 545L692 493L644 476L625 450Z');
  building(ctx, 'M839 429L895 446L890 470L856 468L802 507L779 487Z');
  building(ctx, 'M1192 302L1240 307L1257 341L1215 377L1187 401L1179 429L1139 469L1088 493L1065 476L1119 439L1138 402L1146 375Z');
  ctx.save();
  ctx.translate(437, 306);
  ctx.rotate(-0.09);
  rect(ctx, -39, -24, 78, 48, 3, '#9db8bc', '#7f9c9b', 1.5);
  rect(ctx, -34, -19, 68, 38, 1, '#bdd0cd', '#dce6db');
  path(ctx, 'M0-19V19', null, '#e3ebe0', 1);
  ctx.restore();
  // Covered stands follow the upper long edge of the stadium.
  ctx.save();
  ctx.translate(260, 395);
  ctx.rotate(-0.32);
  rect(ctx, -54, -17, 108, 26, 3, '#758e85', '#627a70', 1.8);
  rect(ctx, -54, -19, 108, 14, 2, '#a9b9b1', '#80978a', 1.5);
  path(ctx, 'M-50-8H50', null, '#dbe4d6', 1);
  ctx.restore();
}

function drawTrees(ctx) {
  const groves = [
    [36, 128, 125, 140, 35], [56, 318, 70, 125, 22],
    [45, 551, 93, 50, 29], [168, 606, 143, 49, 51],
    [331, 600, 126, 72, 46], [489, 557, 91, 49, 34],
    [638, 608, 115, 44, 39], [813, 595, 106, 54, 38],
    [992, 608, 107, 52, 36], [1181, 573, 109, 55, 39],
    [204, 308, 23, 31, 7], [315, 287, 21, 34, 8],
    [398, 368, 35, 21, 10], [474, 401, 13, 44, 9],
    [553, 362, 39, 31, 11], [590, 394, 23, 37, 8],
    [783, 389, 22, 25, 8], [802, 295, 17, 28, 7],
    [927, 359, 13, 44, 9], [1034, 442, 16, 45, 9],
    [1096, 325, 28, 14, 6], [989, 271, 44, 9, 9],
  ];
  let seed = 289;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const shades = ['#668d70', '#749b75', '#8bb280', '#7ca57c', '#5d866c'];
  for (const [centerX, centerY, spreadX, spreadY, count] of groves) {
    for (let index = 0; index < count; index += 1) {
      const angle = random() * Math.PI * 2;
      const distance = Math.sqrt(random());
      const x = centerX + Math.cos(angle) * spreadX * distance;
      const y = centerY + Math.sin(angle) * spreadY * distance;
      const radius = 4 + random() * 8;
      circle(ctx, x + 2, y + 3, radius, '#31513d24');
      circle(ctx, x, y, radius, shades[Math.floor(random() * shades.length)]);
      path(ctx, `M${x - radius * 0.55} ${y - radius * 0.1}q0 ${-radius * 0.55} ${radius * 0.55} ${-radius * 0.55}`, null, '#c8dcb17a', 1);
    }
  }
}

function drawStadium(ctx) {
  const center = pins.stadium;
  ctx.save();
  ctx.translate(center.x * width, center.y * height);
  ctx.rotate(-0.32);
  rect(ctx, -149, -75, 298, 150, 75, '#f4f1e3', '#97aa8a', 2);
  rect(ctx, -144, -70, 288, 140, 70, '#c57c64');
  for (let lane = 1; lane <= 4; lane += 1) {
    const gap = lane * 4;
    rect(ctx, -144 + gap, -70 + gap, 288 - gap * 2, 140 - gap * 2, 70 - gap, null, '#edd7b4', 1.1);
  }
  rect(ctx, -121, -48, 242, 96, 47, '#77a56a');
  // Football and volleyball occupy separate parts of the oval.
  rect(ctx, -90, -47, 201, 94, 1, '#87b45b', '#b8db69', 4);
  for (let stripe = -89; stripe < 108; stripe += 40) {
    rect(ctx, stripe, -45, 20, 90, 0, '#95bd67');
  }
  rect(ctx, -85, -42, 191, 84, 0, null, '#f7f9dc', 1.7);
  path(ctx, 'M10-42V42M-85-25H-58V25H-85M106-25H79V25H106M-85-12H-74V12H-85M106-12H95V12H106', null, '#f7f9dc', 1.5);
  circle(ctx, 10, 0, 14, null, '#f7f9dc', 1.6);
  circle(ctx, 10, 0, 1.5, '#f7f9dc');
  ctx.restore();
}

function drawCourt(ctx, id, sport, angle, courtWidth, courtHeight) {
  const center = pins[id];
  const colors = {
    tennis: ['#7fa78a', '#f4d34b'],
    basketball: ['#cf8a5a', '#eea269'],
    volleyball: ['#6eb6c6', '#6ed9ed'],
    workout: ['#bc829e', '#e777ad'],
  };
  const [surface, accent] = colors[sport];
  ctx.save();
  ctx.translate(center.x * width, center.y * height);
  ctx.rotate(angle);
  const left = -courtWidth / 2;
  const top = -courtHeight / 2;
  rect(ctx, left - 4, top - 4, courtWidth + 8, courtHeight + 8, 4, '#eef1dd', '#a4b79b');
  rect(ctx, left, top, courtWidth, courtHeight, 2, surface, accent, 3);
  if (sport === 'workout') {
    path(ctx, 'M-6-6V6M6-6V6M-6-4H6M-6 5H6M-2-6V6', null, '#f9e5ef', 2);
    circle(ctx, -6, -6, 2, '#6d4f65');
    circle(ctx, 6, -6, 2, '#6d4f65');
  } else {
    rect(ctx, left + 4, top + 4, courtWidth - 8, courtHeight - 8, 0, null, '#f8f7e6', 1.2);
    path(ctx, `M0 ${top + 4}V${-top - 4}`, null, '#f8f7e6', 1.3);
    if (sport === 'tennis') {
      path(ctx, `M${left + 4} ${top + 8}H${-left - 4}M${left + 4} ${-top - 8}H${-left - 4}M-14 ${top + 8}V${-top - 8}M14 ${top + 8}V${-top - 8}M-14 0H14`, null, '#f8f7e6', 1);
    }
    if (sport === 'basketball') {
      circle(ctx, 0, 0, Math.min(5, courtHeight / 5), null, '#f8f7e6', 1);
      path(ctx, `M${left + 4} -5H${left + 10}V5H${left + 4}M${-left - 4} -5H${-left - 10}V5H${-left - 4}`, null, '#f8f7e6', 1);
    }
  }
  ctx.restore();
}

// The surrounding landscape is traced in the same photograph coordinates as
// both map views. Trees and houses are schematic symbols, not bookable venues.
function drawExtendedLandscape(ctx) {
  path(ctx, 'M0 0H832V588H0Z', '#c7dcb6');
  path(ctx, 'M0 0H290L260 165L185 240L0 350Z', '#a9c99c');
  path(ctx, 'M0 365L100 356L193 350L290 348L395 348L510 359L628 348L750 378L832 417V588H0Z', '#94b88d');
  path(ctx, 'M0 425L114 389L255 401L420 399L585 389L735 437L832 471V588H0Z', '#789e7d');
  path(ctx, 'M0 104L35 126L80 160L126 182Q165 204 164 249Q160 285 126 310L68 343L28 366L0 333Z', '#719782', '#5f8878', 2);
  path(ctx, 'M0 111L35 134L78 169L122 190Q155 211 155 248Q152 278 120 302L64 334L27 356L0 324Z', '#4f7c70');
  path(ctx, 'M0 464L78 427L102 474L75 588H0Z', '#b7c9a2');
  path(ctx, 'M307 82L368 51L492 155L430 158L277 140Z', '#b7cfa6');
  path(ctx, 'M345 0H832V265L731 237L599 165L474 66Z', '#b5cda3');
}

function drawOuterDetails(ctx) {
  // Clip out the school so the extension cannot cover courts or buildings.
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, 832, 588); ctx.rect(160, 162, 460.8, 241.92); ctx.clip('evenodd');
  let seed = 9017;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 1700; i++) {
    const x = random() * 832, y = random() * 588;
    const southernForest = y > 365 + 35 * Math.sin(x / 90) && x > 95 && !(x > 650 && y > 435);
    const villageTrees = x < 235 && y < 154;
    const farTrees = x > 748 && y < 250;
    if (!southernForest && !villageTrees && !farTrees) continue;
    const r = 1.6 + random() * 2.7;
    circle(ctx, x + .7, y + 1, r, '#31513d24');
    circle(ctx, x, y, r, ['#668d70', '#749b75', '#8bb280', '#7ca57c'][i % 4]);
    path(ctx, `M${x-r*.5} ${y}q0 ${-r*.55} ${r*.55} ${-r*.55}`, null, '#c8dcb17a', .45);
  }
  for (let row = 0; row < 13; row++) for (let col = 0; col < 15; col++) {
    const x = col * 14 + (row % 2) * 5, y = row * 12;
    if (x > 205 - row * 4 || x < 18 + row * 6 || random() < .18) continue;
    ctx.save();ctx.translate(x,y);ctx.rotate(-.55);
    rect(ctx,-4,-3,8,6,.5,'#eff0e3','#9aac94',.55);
    path(ctx,'M-4 0H4',null,'#b4bda9',.5);ctx.restore();
  }
  for (let row = 0; row < 10; row++) for (let col = 0; col < 10; col++) {
    const x = 655 + col * 17, y = 450 + row * 14;
    if (x > 772 + row * 3 || random() < .32) continue;
    ctx.save();ctx.translate(x,y);ctx.rotate(.25);
    rect(ctx,-4,-3,8,6,.5,'#eff0e3','#9aac94',.55);
    path(ctx,'M-4 0H4',null,'#b4bda9',.5);ctx.restore();
  }
  // Village lanes and the footpath west of the campus continue to the edges.
  walk(ctx, 'M38-10L80 37L115 83L173 134L210 156', 2.5);
  walk(ctx, 'M10 25L64 62L111 113L159 153', 2);
  walk(ctx, 'M650 457L704 468L750 482L790 496L845 512', 2.4);
  walk(ctx, 'M666 430L694 485L712 535L733 598', 2.4);
  ctx.restore();
}

export function drawSchematicFallback(canvas) {
  canvas.width = 832 * 2;
  canvas.height = 588 * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(2, 2);
  drawExtendedLandscape(ctx);
  ctx.save();
  ctx.translate(160, 162);
  ctx.scale(0.36, 0.36);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  drawTerrain(ctx);
  drawRoads(ctx);
  drawParking(ctx);
  drawTrees(ctx);
  drawBuildings(ctx);
  drawStadium(ctx);
  drawCourt(ctx, 'tennis-1', 'tennis', -0.32, 68, 33);
  drawCourt(ctx, 'tennis-2', 'tennis', -0.23, 73, 39);
  drawCourt(ctx, 'volleyball', 'volleyball', -1.83, 33, 20);
  drawCourt(ctx, 'multi', 'basketball', 0.22, 39, 21);
  drawCourt(ctx, 'basketball-2', 'basketball', 0.4, 34, 20);
  drawCourt(ctx, 'basketball-3', 'basketball', 0.2, 37, 24);
  drawCourt(ctx, 'workout-1', 'workout', 0.03, 15, 22);
  drawCourt(ctx, 'workout-2', 'workout', 0.03, 18, 22);
  ctx.restore();
  // Preserve the lake shoreline over the campus terrain extended into the margins.
  path(ctx, 'M0 104L35 126L80 160L126 182Q165 204 164 249Q160 285 126 310L68 343L28 366L0 333Z', '#719782', '#5f8878', 2);
  path(ctx, 'M0 111L35 134L78 169L122 190Q155 211 155 248Q152 278 120 302L64 334L27 356L0 324Z', '#4f7c70');
  drawOuterDetails(ctx);
}


let generatedSchematicPhoto;
function loadGeneratedSchematic() {
  if (!generatedSchematicPhoto) generatedSchematicPhoto = new Promise((resolve, reject) => {
    const photo = new Image();
    photo.onload = () => resolve(photo);
    photo.onerror = () => reject(new Error('Illustrated map unavailable'));
    photo.src = new URL('./maps/letovo-schematic-flat.jpg', import.meta.url).href;
  });
  return generatedSchematicPhoto;
}

export async function drawSchematicCampus(canvas) {
  try {
    const photo = await loadGeneratedSchematic();
    canvas.width = 3328;
    canvas.height = 2352;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    canvas.dataset.ready = 'true';
    canvas.dataset.quality = 'generated';
    if (await drawMapDetailTiles(ctx, 'schematic', canvas.width, canvas.height)) canvas.dataset.quality = 'hd-tiles';
  } catch {
    // The procedural version remains available only as an offline/error fallback.
    drawSchematicFallback(canvas);
    canvas.dataset.ready = 'true';
    canvas.dataset.quality = 'fallback';
  }
}
