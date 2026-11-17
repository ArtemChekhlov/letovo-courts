// Original north-up schematic based on the Letovo campus photograph and ATRIUM's site plan.
// https://letovo.ru/komfortnaya-sreda/o-kampuse
// https://atrium.ru/projects/shkola-letovo/
// Sports grounds and orientation checked against © OpenStreetMap contributors.
// https://www.openstreetmap.org/copyright
const width = 1000;
const height = 650;

export const pins = Object.freeze({
  stadium: { x: 0.278, y: 0.72 },
  'tennis-1': { x: 0.172, y: 0.54 },
  'tennis-2': { x: 0.276, y: 0.472 },
  multi: { x: 0.415, y: 0.449 },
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
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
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

const river = 'M-24 535C49 527 77 544 121 552S187 581 222 576C263 571 293 559 332 559C380 559 388 525 422 523C459 521 464 558 505 552C536 547 535 514 573 518C604 522 607 570 646 567C680 563 697 581 718 583C746 586 751 548 779 550C808 552 818 578 844 575C863 572 868 543 900 552C938 566 930 597 969 591L1024 570';
const street = 'M-20 370C44 348 107 311 141 251C172 195 178 159 206 118C223 92 254 82 291 94C498 154 697 143 1033 193';
const riversideTrail = 'M-20 621C117 613 131 643 224 621C297 605 320 593 362 591C407 588 452 612 474 598C488 589 477 576 476 556M477 595C529 615 545 607 573 589C603 568 632 610 668 605C703 598 725 632 775 616C801 607 824 610 852 626C899 648 919 628 1016 624';

function drawTerrain(ctx) {
  ctx.fillStyle = '#e8ebde';
  ctx.fillRect(0, 0, width, height);

  path(ctx, 'M-5 11H1007V181C928 177 893 158 804 164C722 169 666 134 604 136C518 140 450 117 398 122C339 130 286 76 242 90C192 103 171 174 143 215C95 285 37 293-10 315Z', '#dce6d0');
  path(ctx, 'M-8 374C103 325 135 280 156 240C182 188 186 145 219 119C263 87 332 133 407 143C596 166 781 153 1009 204V567L968 600L849 580L740 591L609 568L494 563L421 535L323 565L238 584L133 580L-8 551Z', '#d2e6c8');
  path(ctx, 'M-28 477C44 493 112 522 153 543C207 570 262 532 321 538C370 542 385 494 430 499C472 503 480 516 516 514C555 511 580 491 614 520C638 542 658 525 691 540C719 553 736 547 760 529C790 511 814 553 842 547C887 535 891 520 922 537C961 558 989 529 1028 544V655H-28Z', '#bcd7b6');
  path(ctx, 'M-25 555C51 546 85 557 119 571C164 596 204 615 268 589C316 571 355 583 398 557C453 524 450 576 506 572C551 570 563 545 587 550C608 561 608 593 646 590C701 587 708 621 752 594C783 577 805 583 828 595C873 618 890 567 916 583C931 593 945 625 977 616L1020 587V650H-25Z', '#88b491');
  path(ctx, 'M-28 605C74 584 146 649 215 624C289 598 364 622 414 591C467 556 507 629 550 602C598 574 623 616 657 613C700 609 739 651 798 625C836 607 857 647 892 628C928 605 935 647 1008 637V655H-28Z', '#72a381');
  path(ctx, 'M710-8C794 34 798 93 866 105C912 113 945 82 1006 107V-8Z', '#bccfae');
  path(ctx, 'M-5 241C35 215 40 176 75 169C93 166 105 177 119 188C82 236 57 257-5 286Z', '#c6dbb9');
  path(ctx, 'M121 244C147 183 143 156 174 105C195 76 227 62 262 66C297 70 331 92 374 100M446 104C474 109 558 117 611 116C695 111 746 127 804 137M-12 453C37 465 77 487 113 506M738 486C805 512 840 510 895 494C938 482 977 472 1012 488', null, '#b6caa9', 1.3);

  path(ctx, river, null, '#75a995', 20);
  path(ctx, river, null, '#619ea4', 13);
  path(ctx, river, null, '#8fc6c7', 7);
}

function drawRoads(ctx) {
  path(ctx, street, null, '#bac6ae', 17);
  path(ctx, street, null, '#f9f7ec', 14);
  ctx.setLineDash([13, 10]);
  path(ctx, street, null, '#d9d7c6', 1.5);
  ctx.setLineDash([]);

  const campusDrive = 'M284 94C254 133 232 181 226 209C217 239 236 264 261 257L333 227C364 212 398 185 435 188C507 192 552 198 594 199L686 204C722 202 751 186 774 174M776 173C794 210 797 234 778 253L735 282C705 307 709 378 690 408C676 428 698 456 731 463L901 480C925 478 938 464 941 441L940 318C937 280 897 268 855 259C821 253 789 251 778 253';
  const innerWalk = 'M112 460C138 441 137 384 171 360C223 326 294 340 328 325C360 313 381 295 410 294C447 293 477 324 492 347C518 387 550 397 589 398C637 400 670 407 690 408M194 378C210 408 247 406 274 396L360 359C403 340 451 341 492 347M488 349C477 392 456 437 469 473L476 553M442 190C453 220 460 265 461 315M546 393C559 379 571 362 595 351M588 398C600 431 614 455 654 483M653 480C698 489 740 481 773 477M735 381L786 378L827 404L878 398L933 388M793 286C821 300 832 328 838 349C843 369 857 382 878 398';
  const smallWalk = 'M279 268C289 285 316 285 332 269L356 249M355 249C377 251 404 241 419 222M332 269C338 285 356 303 382 307M176 269C192 278 214 279 240 272L268 265M154 398C134 388 112 391 97 406M511 324L496 350M515 366L568 343L608 338M655 248L660 191M776 253L839 240L916 270';
  for (const [outline, weight] of [[campusDrive, 13], [innerWalk, 9], [smallWalk, 5]]) {
    path(ctx, outline, null, '#9bb597', weight + 2);
    path(ctx, outline, null, '#f9f6ea', weight);
  }
  path(ctx, riversideTrail, null, '#d9e6c4', 4);

  path(ctx, 'M473 533L480 558', null, '#6d7e64', 13);
  path(ctx, 'M472 531L479 556', null, '#d7b786', 9);
  path(ctx, 'M468 532L475 557M476 530L483 555', null, '#f2d9ae', 1.4);
  path(ctx, 'M470 536L476 534M472 543L478 541M474 550L480 548', null, '#ac8963', 1.15);

  path(ctx, 'M251 134L311 146L272 211L225 194Z', '#c0cdb6', '#a7baa2');
  path(ctx, 'M248 143L291 154M243 151L286 161M239 159L281 169M236 167L277 177M231 175L273 185M229 183L268 193', null, '#ebeee2', 1.25);
  path(ctx, 'M825 195L992 217L986 238L820 213Z', '#c3d0bc', '#a7baa3');
  path(ctx, 'M837 199L834 214M848 201L845 216M859 202L856 217M870 204L867 219M881 205L878 220M892 206L889 222M903 208L900 223M914 209L911 225M925 211L922 226M936 212L933 227M947 214L944 229M958 215L955 230M969 217L966 232M980 218L977 233', null, '#e9eee1', 1.2);
  circle(ctx, 492, 347, 12, '#f9f6ea', '#9bb597', 1.5);
  circle(ctx, 492, 347, 5, '#98ba96');
}

function drawPlanting(ctx) {
  const groves = [
    [27, 13, 170, 100, 25], [63, 154, 72, 56, 11], [892, 40, 121, 72, 46],
    [674, 20, 118, 46, 16], [984, 112, 111, 42, 20],
    [22, 568, 80, 55, 28], [138, 610, 123, 62, 46], [300, 625, 114, 51, 36],
    [388, 574, 57, 41, 19], [515, 598, 83, 43, 23], [640, 623, 96, 43, 30],
    [764, 618, 98, 43, 32], [878, 617, 81, 40, 25], [987, 625, 70, 41, 25],
    [955, 515, 49, 27, 16], [669, 503, 61, 21, 12], [85, 475, 64, 31, 16],
    [459, 425, 41, 46, 13], [543, 433, 49, 32, 18], [348, 171, 69, 22, 10],
    [393, 262, 33, 19, 8], [807, 426, 34, 43, 9], [614, 380, 45, 18, 8],
  ];
  let seed = 8254;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  const shades = ['#6b9a72', '#5e8f70', '#6f9e76', '#83ad7b', '#4f7f65', '#8ab280'];
  for (const [centerX, centerY, spreadX, spreadY, count] of groves) {
    for (let i = 0; i < count; i++) {
      const angle = random() * Math.PI * 2;
      const distance = Math.sqrt(random());
      const x = centerX + Math.cos(angle) * spreadX * distance;
      const y = centerY + Math.sin(angle) * spreadY * distance;
      const size = 4 + random() * 8;
      const color = shades[Math.floor(random() * shades.length)];
      circle(ctx, x + 2, y + 2.8, size, '#31514041');
      circle(ctx, x, y, size, color, '#5e8e70a0', 0.8);
      path(ctx, `M${x - size * .69} ${y - size * .2}q${size * .1} ${-size * .46} ${size * .59} ${-size * .52}`, null, '#d4e3bf90', 1.2);
    }
  }
}

function building(ctx, outline, detailing = '') {
  ctx.save();
  ctx.translate(4, 7);
  path(ctx, outline, '#48684e48');
  ctx.restore();

  path(ctx, outline, '#faf4e6', '#a79f8a', 1.6);
  if (detailing) path(ctx, detailing, null, '#d1c6b1', 2.5);
}

function drawBuildings(ctx) {
  // School, housing, greenhouse and service buildings drawn in reference order.
  building(ctx, 'M477 262L529 193L567 188L584 191L665 227L682 224L720 204L746 228L721 252L679 274L669 293L658 331L636 354L608 339L601 298L560 299L511 293L493 284Z',
    'M490 260L535 207L560 203L578 206L616 223L595 282L544 282L509 277Z M650 241L684 236L717 219L731 228L710 242L669 264 M641 274L652 274L649 313L636 339L619 331L611 298');
  path(ctx, 'M615 223L649 237L651 258L631 277L602 279L594 263Z', '#9cb7ab', '#809a92', 1.3);
  path(ctx, 'M613 232L643 243M607 243L646 252M600 253L637 264M608 268L629 269', null, '#dbe4d2', 1.4);
  path(ctx, 'M507 283L541 288L590 290M621 335L638 346M695 259L724 243', null, '#a89e84', 1.8);

  building(ctx, 'M267 232L294 241L287 262L295 265L269 309L242 298L263 260Z', 'M268 243L281 248L268 282L253 294');
  building(ctx, 'M344 213L373 222L365 246L362 285L334 284L335 249L341 241Z', 'M347 227L361 231L354 270L341 269');
  building(ctx, 'M418 190L440 214L451 253L423 263L408 223L397 205Z', 'M418 205L428 217L440 246L430 249');
  building(ctx, 'M610 407L632 413L652 433L673 473L647 485L622 450L575 431L587 400Z', 'M587 415L630 426L652 469');
  building(ctx, 'M770 289L799 292L788 347L735 389L715 370L757 336Z', 'M778 306L775 340L735 375');
  building(ctx, 'M733 404L800 413L797 440L753 436L706 466L686 443Z', 'M706 450L741 422L784 424');
  building(ctx, 'M895 305L920 333L881 362L871 417L899 464L874 480L839 436L850 348Z', 'M898 326L864 358L854 430L879 464');
  building(ctx, 'M914 246L931 234L963 246L971 268L950 278L928 267Z', 'M927 251L950 251L961 264');

  building(ctx, 'M110 402L154 389L160 405L114 421Z');
  building(ctx, 'M174 310L186 302L196 310L183 326L171 321Z');
  path(ctx, 'M164 380L181 373L193 392L175 400Z', '#a9c8bb', '#6b8f81', 1.5);
  path(ctx, 'M172 377L184 397M177 375L189 394M169 389L188 381', null, '#def0e3', 1.05);

  // The amphitheatre steps run along the south face of the main building.
  for (let i = 0; i < 5; i++) {
    path(ctx, `M${512 + i * 4} ${310 + i * 5} Q${558 + i * 1.5} ${326 + i * 5} ${599 - i * 2} ${313 + i * 5}`, null, '#a7aa8f', 2.6);
  }
}

function drawMinorCourt(ctx, x, y, angle, wide = 37, tall = 18) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  rect(ctx, -wide / 2 - 3, -tall / 2 - 3, wide + 6, tall + 6, 3, '#f4eedc', '#88a58b', 1.2);
  rect(ctx, -wide / 2, -tall / 2, wide, tall, 2, '#65968c');
  rect(ctx, -wide / 2 + 3, -tall / 2 + 3, wide - 6, tall - 6, 1, null, '#b8dacc', 0.8);
  path(ctx, `M0 ${-tall / 2 + 3}v${tall - 6}`, null, '#b8dacc', 0.8);
  ctx.restore();
}

function drawTennis(ctx, id) {
  const { x, y } = pins[id];
  ctx.save();
  ctx.translate(x * width, y * height);
  ctx.rotate(-0.38);
  rect(ctx, -56, -20, 113, 47, 5, '#56726264');
  rect(ctx, -58, -24, 114, 47, 6, '#f8f5e9', '#84a68f', 1.7);
  rect(ctx, -54, -20, 106, 39, 3, '#28796e');
  rect(ctx, -47, -15, 92, 30, 0.6, '#399987', '#effae8', 1.2);
  path(ctx, 'M-47-10H45M-47 10H45M-26-10V10M26-10V10M-26 0H26M-1-19V18', null, '#effae8', 1.2);
  ctx.restore();
}

function drawMulti(ctx) {
  const { x, y } = pins.multi;
  ctx.save();
  ctx.translate(x * width, y * height);
  ctx.rotate(-0.11);
  rect(ctx, -53, -22, 108, 53, 6, '#637a6b5e');
  rect(ctx, -55, -26, 108, 53, 5, '#faf7ed', '#7e9d93', 1.8);
  rect(ctx, -51, -22, 100, 45, 3, '#407da3');
  rect(ctx, -45, -17, 88, 35, 0.5, '#5c99bd', '#eff7f6', 1.35);
  rect(ctx, -45, -6, 14, 13, 0.5, '#3477a4', '#eff7f6', 1.25);
  rect(ctx, 29, -6, 14, 13, 0.5, '#3477a4', '#eff7f6', 1.25);
  path(ctx, 'M-1-17v35M-45-14q44 14 0 29M43-14q-44 14 0 29', null, '#eff7f6', 1.25);
  circle(ctx, -1, 0.5, 5.4, '#5c99bd', '#eff7f6', 1.25);
  ctx.restore();
}

function drawStadium(ctx) {
  const { x, y } = pins.stadium;
  ctx.save();
  ctx.translate(x * width, y * height);
  ctx.rotate(-0.37);
  rect(ctx, -155, -65, 315, 132, 65, '#46644a70');
  rect(ctx, -159, -68, 315, 131, 63, '#f9f2dc', '#b1af92', 1.5);
  rect(ctx, -154, -63, 305, 121, 61, '#c86655', '#a75249', 1.15);
  for (let lane = 1; lane <= 4; lane++) {
    const gap = lane * 3.9;
    rect(ctx, -154 + gap, -63 + gap, 305 - 2 * gap, 121 - 2 * gap, 60 - gap, null, '#f6cfc0', 1.2);
  }
  rect(ctx, -133, -42, 262, 79, 36, '#5c9e66', '#f6cfc0', 1.1);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-133, -42, 262, 79, 36);
  ctx.clip();
  for (let stripe = -135; stripe <= 130; stripe += 44) {
    rect(ctx, stripe, -43, 22, 82, 0, '#71ad72');
  }
  ctx.restore();
  rect(ctx, -101, -31, 198, 58, 0.5, null, '#f2f9dc', 1.5);
  rect(ctx, -101, -17, 30, 30, 0.5, null, '#f2f9dc', 1.35);
  rect(ctx, 67, -17, 30, 30, 0.5, null, '#f2f9dc', 1.35);
  rect(ctx, -104, -7, 11, 11, 0.5, null, '#f2f9dc', 1.2);
  rect(ctx, 90, -7, 11, 11, 0.5, null, '#f2f9dc', 1.2);
  path(ctx, 'M-1-31V27M-71-8q13 6 0 12M67-8q-13 6 0 12M-108 39v17M-104 39v17M104-61v17M108-61v17', null, '#f2f9dc', 1.3);
  circle(ctx, -1, -2, 9.5, null, '#f2f9dc', 1.3);
  circle(ctx, -1, -2, 1.5, '#f2f9dc');

  // Covered stands on the northwest touchline, shared with the tennis approach.
  rect(ctx, -115, -86, 226, 14, 2, '#758b83', '#a8ac99', 1.1);
  rect(ctx, -115, -91, 226, 11, 2, '#e0e3d7', '#a8ac99', 1.2);
  path(ctx, 'M-108-85H103M-93-90v9M-64-90v9M-35-90v9M-6-90v9M23-90v9M52-90v9M81-90v9', null, '#a8b8a8', 1.1);
  ctx.restore();
}

export function drawCampus(canvas) {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  drawTerrain(ctx);
  drawRoads(ctx);
  drawPlanting(ctx);
  drawBuildings(ctx);

  // These smaller physical courts are visible for wayfinding. Booking inventory is separate.
  drawMinorCourt(ctx, 87, 460, 1.18, 42, 22);
  drawMinorCourt(ctx, 582, 489, 1.03);
  drawMinorCourt(ctx, 814, 483, 0.19);
  drawMinorCourt(ctx, 832, 302, 0.24);

  drawStadium(ctx);
  drawTennis(ctx, 'tennis-1');
  drawTennis(ctx, 'tennis-2');
  drawMulti(ctx);
}
