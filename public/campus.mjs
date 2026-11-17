// An original schematic. The order of the sports grounds comes from the
// archived Letovo campus map, and the school's footprint from ATRIUM's plans.
const width = 1000;
const height = 650;

export const pins = Object.freeze({
  stadium: { x: 0.55, y: 0.74 },
  'tennis-1': { x: 0.23, y: 0.52 },
  'tennis-2': { x: 0.37, y: 0.52 },
  multi: { x: 0.68, y: 0.42 },
});

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function shape(ctx, outline, fill, stroke, weight = 1) {
  const path = new Path2D(outline);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(path);
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = weight;
    ctx.stroke(path);
  }
}

function rounded(ctx, x, y, w, h, radius, fill, stroke, weight = 1) {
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

function ellipse(ctx, x, y, rx, ry, color, stroke) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
}

function drawContourLines(ctx) {
  const leftContours = [
    'M-34 101C43 85 41 156 99 173C143 186 178 147 202 119C223 95 237 71 278 70',
    'M-38 127C37 106 34 170 94 190C151 210 186 161 216 134C244 109 250 94 294 94',
    'M-43 156C38 133 38 196 95 211C146 224 180 200 213 171C246 142 265 120 290 122',
    'M-18 186C38 172 56 216 90 227C137 242 167 228 203 206',
    'M-23 211C35 203 50 236 81 244C117 254 143 248 164 237',
    'M-44 329C10 308 54 289 103 300C136 308 164 329 164 358C163 392 108 410 107 444C106 472 139 479 175 473',
    'M-32 346C24 321 63 308 100 320C125 328 147 346 144 365C139 391 88 405 86 446C84 488 130 502 174 494',
    'M-20 364C34 339 65 332 101 340C126 346 128 370 100 383C58 402 45 428 51 454C59 498 115 525 164 516',
    'M-37 386C19 361 66 353 99 364',
    'M-17 472C25 537 105 551 155 539C206 526 233 551 236 572',
    'M-26 503C37 559 118 570 170 556C194 550 223 561 226 581',
  ];
  for (const contour of leftContours) shape(ctx, contour, null, '#78894538', 1.35);

  const rightContours = [
    'M698 103C739 85 806 112 816 158C835 231 789 237 796 277C800 312 870 332 857 384',
    'M706 126C746 111 790 135 800 167C823 239 772 246 779 288C784 328 840 338 840 376',
    'M715 151C745 140 772 153 779 185C789 235 747 262 764 298C774 324 803 333 813 360',
    'M701 575C741 565 761 588 789 585C823 581 858 557 876 532',
    'M696 594C731 586 757 614 794 605C832 595 870 568 894 544',
    'M691 613C728 606 753 633 796 625C838 616 891 583 905 560',
  ];
  for (const contour of rightContours) shape(ctx, contour, null, '#7889454a', 1.45);
}

function drawPaths(ctx) {
  const ring = 'M65 278C105 253 140 249 196 246C277 242 343 264 411 251C459 242 486 202 504 169C526 126 608 121 658 134C727 152 747 186 747 226C746 267 729 306 751 339C767 360 800 360 808 388C819 421 791 486 760 530C720 584 646 595 573 582C489 569 451 586 402 589C333 594 303 555 276 515C247 472 215 473 164 475';
  const pathToSchool = 'M-20 240C46 241 57 235 107 223C168 211 185 151 247 134C302 122 351 160 412 147C463 136 480 104 515 91C594 57 698 43 813 35C859 32 906 44 930 66';
  const sportsSpine = 'M144 380C209 404 262 391 309 373C357 356 427 345 466 315C508 286 537 249 556 193';
  const shorterPaths = 'M414 249C438 286 453 327 482 351C512 375 586 371 636 353C676 338 705 317 738 301M474 318C455 356 412 402 385 456C368 490 349 518 306 520M648 137C683 106 706 91 756 95C799 98 816 103 837 93M746 225C786 237 817 249 873 225M807 386C834 389 848 405 858 432M163 474C114 460 94 469 62 494C39 506 11 505-21 500';
  for (const [path, weight] of [[ring, 19], [pathToSchool, 24], [sportsSpine, 14], [shorterPaths, 10]]) {
    shape(ctx, path, null, '#77834655', weight + 3);
    shape(ctx, path, null, '#e2dbad', weight);
    shape(ctx, path, null, '#f0e8be', Math.max(weight - 8, 2));
  }

  ctx.setLineDash([1, 7]);
  shape(ctx, 'M899 84C941 101 949 141 944 181C936 220 910 258 928 281C947 305 980 312 1008 292M897 432C909 475 957 490 997 466', null, '#b9c58c', 3);
  ctx.setLineDash([]);
}

function drawRiver(ctx) {
  const bank = 'M904-25C872 55 914 89 887 159C859 225 866 262 897 299C927 335 908 388 881 424C848 471 864 506 908 543C945 574 973 606 942 680';
  shape(ctx, bank, null, '#6c8548', 61);
  shape(ctx, bank, null, '#b3bd77', 53);
  shape(ctx, bank, null, '#416d54', 43);
  shape(ctx, bank, null, '#618f72', 39);
  shape(ctx, bank, null, '#7da58b', 31);
  const sparkles = 'M892 19C890 44 898 52 898 66M899 103C899 114 902 123 894 146M881 185C878 193 876 203 876 214M885 264C890 277 896 288 907 291M914 322C921 341 915 350 915 362M903 393L894 407M876 459C874 469 877 476 877 482M889 512C897 521 902 528 910 531M933 563L944 574M959 600C961 612 967 619 960 630';
  shape(ctx, sparkles, null, '#a2c3a1', 1.3);

  ctx.save();
  ctx.translate(888, 237);
  ctx.rotate(-0.28);
  rounded(ctx, -28, -10, 58, 20, 3, '#666f4b');
  rounded(ctx, -28, -12, 58, 18, 2, '#dbc89b');
  rounded(ctx, -28, -13, 58, 2.5, 1, '#f3e6ba');
  rounded(ctx, -28, 6, 58, 2.5, 1, '#91865f');
  for (let x = -24; x < 28; x += 5) shape(ctx, `M${x} -10v16`, null, '#9b895868', 0.8);
  ctx.restore();
}

function drawSmallBuilding(ctx, x, y, w, h, angle, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  rounded(ctx, -w / 2 + 5, -h / 2 + 8, w, h, 2, '#4d5f3270');
  rounded(ctx, -w / 2, -h / 2 + 3, w, h, 2, '#7c7459');
  rounded(ctx, -w / 2, -h / 2, w, h, 2, color, '#766e55', 1.1);
  shape(ctx, `M${-w / 2 + 3} ${-h / 2 + 2}h${w - 6}M${-w / 2 + 3} 0h${w - 6}`, null, '#f7e8c4ab', 1.5);
  for (let windowX = -w / 2 + 4; windowX <= w / 2 - 5; windowX += 6) {
    rounded(ctx, windowX, h / 2 + 0.2, 3, 2.9, 0.8, '#4f5b4b');
  }
  ctx.restore();
}

function drawSchool(ctx) {
  ctx.save();
  ctx.translate(521, 133);
  ctx.rotate(-0.18);

  const school = 'M-18-35L2-22L82-75L107-47L54-4L34 15L54 89L13 103L-14 40L-72 45L-112 23L-112-18L-54-12Z';
  ctx.save();
  ctx.translate(12, 16);
  shape(ctx, school, '#4f623e5c', '#4f623e33', 9);
  ctx.restore();
  ctx.save();
  ctx.translate(0, 6);
  shape(ctx, school, '#83765d', '#727252', 1);
  ctx.restore();
  shape(ctx, school, '#d9c9a2', '#968465', 2);
  shape(ctx, 'M-107-14L-53-7L-37 9L-49 35L-70 38L-106 19Z', '#e1d6b7', '#b2a487', 1.7);
  shape(ctx, 'M-4-21L83-69L102-47L33 9L12 4Z', '#e6d9b7', '#ad9e7f', 1.7);
  shape(ctx, 'M-10 36L26 23L48 88L15 97Z', '#e1d0a8', '#a69675', 1.7);
  shape(ctx, 'M-18-24L-2-15L8 5L28 13L15 30L-15 38L-42 25L-40 5Z', '#869d86', '#646f57', 1.5);
  shape(ctx, 'M-21-19L-15 31M-34-7L3-8M-38 3L13 5M-40 13L19 16M-32 23L17 24', null, '#dae1c4b0', 1.1);
  shape(ctx, 'M-104 21L-70 39L-49 35M46 88L16 99M57 0L101-42', null, '#786b55', 2);
  shape(ctx, 'M-100-8L-55-2M19-13L83-57M4 45L24 87', null, '#f9efd1', 2.2);
  for (let i = 0; i < 11; i++) {
    rounded(ctx, -104 + i * 4.6, 25 + i * 1.38, 2, 2.7, 0.4, '#5e6553');
    rounded(ctx, 57 + i * 4.05, -i * 3.9, 3, 2, 0.4, '#5e6553');
  }
  ctx.restore();
}

function drawCampusBuildings(ctx) {
  for (const [x, y] of [[181, 101], [242, 87], [304, 96], [242, 202], [311, 211], [351, 174]]) {
    drawSmallBuilding(ctx, x, y, 51, 21, -0.24, '#d7c9a1');
  }
  for (const [x, y] of [[754, 65], [821, 107], [771, 151], [831, 168]]) {
    drawSmallBuilding(ctx, x, y, 48, 23, 0.41, '#d4c5aa');
  }
  drawSmallBuilding(ctx, 949, 70, 68, 30, 0.49, '#d0bda1');
  drawSmallBuilding(ctx, 161, 523, 58, 28, -0.22, '#a7b999');
  drawSmallBuilding(ctx, 84, 537, 42, 19, -0.2, '#c9b991');
  drawSchool(ctx);
  ctx.save();
  ctx.translate(390, 151);
  ctx.rotate(-0.2);
  for (let i = 0; i < 5; i++) {
    shape(ctx, `M${-33 + i * 5} ${-10 + i * 3}q28 28 60 10`, null, '#958b67', 2);
  }
  ctx.restore();
}

function paintTrees(ctx, random) {
  const groups = [
    [42, 57, 130, 112, 72], [248, 31, 133, 43, 28], [378, 61, 52, 72, 29],
    [74, 187, 80, 47, 29], [122, 278, 76, 40, 22], [45, 394, 85, 82, 45],
    [76, 599, 130, 76, 68], [234, 606, 63, 56, 37], [365, 634, 98, 55, 51],
    [652, 625, 176, 40, 36], [809, 576, 79, 84, 46], [804, 471, 31, 54, 15],
    [835, 324, 51, 89, 42], [970, 303, 40, 127, 58], [991, 564, 55, 119, 49],
    [970, 139, 60, 66, 42], [764, 9, 133, 39, 23], [599, 19, 142, 32, 25],
    [186, 458, 46, 40, 14], [315, 464, 45, 36, 15], [425, 194, 22, 23, 7],
  ];
  const colors = ['#496b3f', '#5c783e', '#738b43', '#5a804c', '#688341', '#3f6547', '#83984b', '#51734b'];
  const trees = [];
  for (const [baseX, baseY, spreadX, spreadY, count] of groups) {
    for (let i = 0; i < count; i++) {
      const angle = Math.PI * 2 * random();
      const distance = Math.sqrt(random());
      trees.push({
        x: baseX + Math.cos(angle) * distance * spreadX,
        y: baseY + Math.sin(angle) * distance * spreadY,
        scale: 0.56 + 0.92 * random(),
        color: colors[Math.floor(random() * colors.length)],
        pine: random() < 0.37,
      });
    }
  }
  trees.sort((a, b) => a.y - b.y);
  for (const { x, y, scale, color, pine } of trees) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ellipse(ctx, 6, 5, 11, 6, '#43653f4d');
    if (pine) {
      shape(ctx, 'M0-14L6-6L4-6L9 1L6 1L11 8Q1 11-10 8L-6 2L-8 2L-4-6L-6-6Z', color, '#355d4166');
      shape(ctx, 'M0-11L-3-5L-1-5L-5 1M-5 4L-7 7', null, '#c0c87678', 1.2);
      shape(ctx, 'M1-3L1 10', null, '#355d416e', 1);
    } else {
      shape(ctx, 'M-7-7C-5-10-1-10 2-9C5-9 8-6 10-3C12 1 9 4 7 6C6 9 1 9-2 8C-6 8-9 6-10 2C-11-3-9-5-7-7Z', color, '#48683a96', 1.1);
      shape(ctx, 'M-7 0Q-7-5-1-6M2-5q4 0 6 4', null, '#cbd58272', 1.05);
      ellipse(ctx, 2, 1, 2.9, 1.7, '#dce29230');
    }
    ctx.restore();
  }
}

function drawFence(ctx, x, y, w, h) {
  rounded(ctx, x, y, w, h, 6, null, '#626f53a3', 1.3);
  for (let post = x + 7; post < x + w; post += 13) {
    ellipse(ctx, post, y, 1.3, 1.3, '#f3ecc6');
    ellipse(ctx, post, y + h, 1.3, 1.3, '#f3ecc6');
  }
  for (let post = y + 13; post < y + h - 5; post += 13) {
    ellipse(ctx, x, post, 1.3, 1.3, '#f3ecc6');
    ellipse(ctx, x + w, post, 1.3, 1.3, '#f3ecc6');
  }
}

function drawTennisCourt(ctx, x, y, colors) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.15);
  rounded(ctx, -66, -34, 132, 74, 9, '#53663e62');
  rounded(ctx, -69, -40, 134, 76, 7, '#d9c89a', '#a59d6f', 1.5);
  rounded(ctx, -65, -36, 126, 68, 5, colors[0], '#766945', 1.5);
  rounded(ctx, -54, -26, 106, 49, 0.4, colors[1]);
  rounded(ctx, -48, -22, 95, 41, 0.3, null, '#fff0c7', 1.6);
  shape(ctx, 'M-48-16H47M-48 13H47M-27-16V13M27-16V13M-27-1.5H27M-.5-28V25', null, '#f7eaca', 1.3);
  shape(ctx, 'M2-23V21', null, '#5a5236bb', 1.2);
  ellipse(ctx, -0.5, -28, 2, 2, '#f7eaca');
  ellipse(ctx, -0.5, 25, 2, 2, '#f7eaca');
  drawFence(ctx, -65, -36, 126, 68);
  ctx.restore();
}

function drawMultiCourt(ctx) {
  ctx.save();
  ctx.translate(pins.multi.x * width, pins.multi.y * height);
  ctx.rotate(0.12);
  for (let i = 0; i < 4; i++) {
    rounded(ctx, -74 + i * 4, -69 + i * 6, 128 - i * 8, 4, 1, i % 2 ? '#83775a' : '#a59471');
  }
  rounded(ctx, -102, -51, 204, 112, 10, '#4b623a64');
  rounded(ctx, -106, -57, 208, 113, 9, '#cfc092', '#908560', 1.6);
  rounded(ctx, -101, -52, 197, 102, 6, '#547d64', '#566948', 1.7);
  rounded(ctx, -88, -42, 172, 83, 2, '#6e9b7d', '#f7efce', 1.8);
  rounded(ctx, -88, -16, 30, 30, 1, '#ca9671', '#f7efce', 1.7);
  rounded(ctx, 55, -16, 29, 30, 1, '#ca9671', '#f7efce', 1.7);
  shape(ctx, 'M-2-42V41M-88-35C-32-35-32 33-88 33M84-35C31-35 31 33 84 33M-58-16a15 15 0 0 1 0 30M55-16a15 15 0 0 0 0 30', null, '#f7efce', 1.7);
  ellipse(ctx, -2, -1, 10, 10, '#739e81', '#f7efce');
  ellipse(ctx, -79, -1, 3.2, 3.2, '#a66a47', '#fcf2cd');
  ellipse(ctx, 75, -1, 3.2, 3.2, '#a66a47', '#fcf2cd');
  shape(ctx, 'M-84-7v12M80-7v12', null, '#f7efce', 1.4);
  drawFence(ctx, -101, -52, 197, 102);
  ctx.restore();
}

function drawStadium(ctx) {
  ctx.save();
  ctx.translate(pins.stadium.x * width, pins.stadium.y * height);
  ctx.rotate(-0.17);
  rounded(ctx, -184, -91, 367, 195, 92, '#465f3663');
  rounded(ctx, -190, -97, 376, 192, 96, '#d7c496', '#9c8c67', 1.7);
  rounded(ctx, -181, -87, 356, 172, 85, '#b8674f', '#7d6044', 1.6);
  for (let i = 1; i < 6; i++) {
    rounded(ctx, -181 + i * 4, -87 + i * 4, 356 - i * 8, 172 - i * 8, 85 - i * 4, null, '#f5d5a5', 1.35);
  }
  rounded(ctx, -157, -63, 307, 123, 60, '#789b46', '#b8aa77', 2.5);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-157, -63, 307, 123, 60);
  ctx.clip();
  for (let stripe = -153; stripe < 151; stripe += 38) {
    rounded(ctx, stripe, -66, 18, 128, 0, '#95ad58');
  }
  ctx.restore();
  rounded(ctx, -118, -47, 230, 92, 1, null, '#f5efca', 1.7);
  rounded(ctx, -118, -25, 39, 49, 1, null, '#f5efca', 1.55);
  rounded(ctx, 73, -25, 39, 49, 1, null, '#f5efca', 1.55);
  rounded(ctx, -118, -13, 16, 24, 1, null, '#f5efca', 1.4);
  rounded(ctx, 96, -13, 16, 24, 1, null, '#f5efca', 1.4);
  rounded(ctx, -123, -9, 5, 16, 1, '#7e964f', '#f5efca', 1.3);
  rounded(ctx, 112, -9, 5, 16, 1, '#7e964f', '#f5efca', 1.3);
  shape(ctx, 'M-3-47V45M-79-11q18 11 0 22M73-11q-18 11 0 22', null, '#f5efca', 1.55);
  ctx.beginPath();
  ctx.ellipse(-3, -1, 14, 14, 0, 0, Math.PI * 2);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = '#f5efca';
  ctx.stroke();
  for (const dot of [-90, -3, 84]) ellipse(ctx, dot, -1, 1.6, 1.6, '#f5efca');
  shape(ctx, 'M-112 61v24M-108 64v20M104-86v22M108-85v20', null, '#f5d5a5', 1.7);

  rounded(ctx, -85, 91, 170, 33, 6, '#665e46', '#a29773', 1.3);
  for (let i = 0; i < 4; i++) {
    rounded(ctx, -82 + i * 2, 93 + i * 6, 164 - i * 4, 3.6, 1, '#cfbb91');
  }
  for (const x of [-47, -3, 42]) rounded(ctx, x, 92, 4, 26, 1, '#a59974');
  ctx.restore();
}

function drawTerrainTexture(ctx, random) {
  for (let i = 0; i < 4100; i++) {
    const x = random() * width;
    const y = random() * height;
    const size = 0.45 + random() * 2;
    ctx.fillStyle = i % 3 ? '#5a734220' : '#f6edaf63';
    ctx.fillRect(x, y, size, size / 2);
  }

  for (let i = 0; i < 270; i++) {
    const x = 12 + random() * (width - 24);
    const y = 8 + random() * (height - 16);
    const size = 2 + random() * 3.4;
    shape(ctx, `M${x} ${y}q-2-3 ${-size}-3m${size} 3q0-4 1-6m-1 6q3-3 ${size}-2`, null, i % 2 ? '#718d4a65' : '#e5e9a685', 0.9);
  }
}

export function drawCampus(canvas) {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const random = seededRandom(725419);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const grass = ctx.createLinearGradient(0, 0, width, height);
  grass.addColorStop(0, '#a6b86a');
  grass.addColorStop(0.51, '#ccd792');
  grass.addColorStop(1, '#99ac69');
  ctx.fillStyle = grass;
  ctx.fillRect(0, 0, width, height);

  shape(ctx, 'M-25-10H238C245 62 206 69 177 123C145 182 119 191 75 186C9 180-15 134-40 148Z', '#809b57');
  shape(ctx, 'M-22 17C56 48 52 107 107 111C148 114 173 84 178 66C183 44 192 22 205-16H-22Z', '#6f8d4b');
  shape(ctx, 'M-16 563C79 544 122 588 199 575C258 565 278 603 333 595C397 586 463 603 493 666H-16Z', '#8ca558');
  shape(ctx, 'M-19 624C63 588 136 643 193 617C245 594 301 646 360 644L372 665H-19Z', '#789549');
  shape(ctx, 'M805-17C783 53 826 99 847 181C858 226 816 255 810 315C801 383 875 409 861 470C855 500 825 514 838 553C856 602 894 634 890 665H1034V-17Z', '#8ba258');
  shape(ctx, 'M914-31C887 28 937 99 910 145C881 194 863 233 895 268C951 335 899 379 885 433C860 487 934 521 965 568C983 597 946 645 961 670H1033V-31Z', '#698950');
  shape(ctx, 'M117 310C147 265 193 273 253 267C327 260 371 237 415 251C455 262 461 283 494 290C564 306 624 190 695 199C753 204 798 273 775 335C753 401 719 410 745 459C794 556 736 587 682 589C624 592 569 560 523 586C468 616 409 582 377 533C350 492 293 504 262 473C226 437 251 406 205 394C154 379 108 368 117 310Z', '#d5dc9d8c');
  shape(ctx, 'M-20 321C54 306 63 275 111 283C146 289 166 318 154 350C129 409 71 420 88 474C101 514 117 528 81 556C40 567 7 548-20 555Z', '#a1b16c');
  drawContourLines(ctx);
  drawTerrainTexture(ctx, random);
  drawPaths(ctx);
  paintTrees(ctx, random);
  drawRiver(ctx);
  drawCampusBuildings(ctx);
  drawTennisCourt(ctx, pins['tennis-1'].x * width, pins['tennis-1'].y * height, ['#a85f4c', '#c78766']);
  drawTennisCourt(ctx, pins['tennis-2'].x * width, pins['tennis-2'].y * height, ['#a85f4c', '#c78766']);
  drawMultiCourt(ctx);
  drawStadium(ctx);
}
