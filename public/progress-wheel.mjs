const TAU = Math.PI * 2;
const START_ANGLE = -Math.PI / 2;

const DARK_PALETTE = {
  text: '#eff6e9',
  muted: '#b8c9ae',
  grid: 'rgba(218, 235, 204, 0.19)',
  gridStrong: 'rgba(218, 235, 204, 0.34)',
  disc: 'rgba(10, 24, 15, 0.18)',
  center: 'rgba(223, 242, 206, 0.76)',
  shadow: 'rgba(12, 25, 16, 0.9)',
};

const LIGHT_PALETTE = {
  text: '#29452f',
  muted: '#586e54',
  grid: 'rgba(52, 83, 56, 0.16)',
  gridStrong: 'rgba(52, 83, 56, 0.3)',
  disc: 'rgba(255, 255, 255, 0.22)',
  center: 'rgba(53, 84, 57, 0.7)',
  shadow: 'rgba(249, 251, 243, 0.95)',
};

function paletteFor(canvas) {
  const closest = typeof canvas.closest === 'function' ? canvas.closest.bind(canvas) : null;
  const isDark = canvas.id === 'sports-wheel-summary'
    || Boolean(closest?.('.sports-summary, .sport-profile-chart'));
  return isDark ? DARK_PALETTE : LIGHT_PALETTE;
}

function minutesOf(sport) {
  const minutes = Number(sport?.minutes);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
}

function sectorPath(ctx, cx, cy, radius, start, end) {
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, radius, start, end);
  ctx.closePath();
}

function drawCircle(ctx, cx, cy, radius) {
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
}

export function drawProgressWheel(canvas, progress) {
  const sports = Array.isArray(progress?.sports) ? progress.sports : [];
  const width = Math.max(240, Number.isFinite(canvas.clientWidth) ? canvas.clientWidth : 0);
  const height = 280;
  const pixelRatio = 2;
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(pixelRatio, pixelRatio);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const palette = paletteFor(canvas);
  const center = { x: width / 2, y: 139 };
  // Leave a readable label lane on narrow phones while keeping the wheel stable.
  const radius = Math.min(84, width * 0.235);
  const sportsCount = sports.length;
  const maximum = sports.reduce((max, sport) => Math.max(max, minutesOf(sport)), 0);

  drawCircle(ctx, center.x, center.y, radius);
  ctx.fillStyle = palette.disc;
  ctx.fill();

  if (!sportsCount) {
    for (const fraction of [0.25, 0.5, 0.75, 1]) {
      drawCircle(ctx, center.x, center.y, radius * fraction);
      ctx.strokeStyle = fraction === 1 ? palette.gridStrong : palette.grid;
      ctx.lineWidth = fraction === 1 ? 1.2 : 0.8;
      ctx.stroke();
    }
    ctx.fillStyle = palette.muted;
    ctx.font = '650 12px Manrope, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Нет данных о занятиях', center.x, center.y, width - 36);
    return;
  }

  const step = TAU / sportsCount;
  const gap = Math.min(0.022, step * 0.035);
  const sectors = sports.map((sport, index) => {
    const start = START_ANGLE - step / 2 + index * step + gap / 2;
    const end = START_ANGLE - step / 2 + (index + 1) * step - gap / 2;
    const minutes = minutesOf(sport);
    const ratio = maximum > 0 ? minutes / maximum : 0;
    return {
      sport,
      minutes,
      start,
      end,
      valueRadius: radius * Math.sqrt(Math.max(0, ratio)),
    };
  });

  // Equal-angle sport tracks identify categories without implying value at all-zero.
  if (maximum > 0) {
    for (const sector of sectors) {
      sectorPath(ctx, center.x, center.y, radius, sector.start, sector.end);
      ctx.globalAlpha = 0.075;
      ctx.fillStyle = sector.sport.color || palette.muted;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  // Concentric circular grid and radial sector boundaries.
  for (const fraction of [0.25, 0.5, 0.75, 1]) {
    drawCircle(ctx, center.x, center.y, radius * fraction);
    ctx.strokeStyle = fraction === 1 ? palette.gridStrong : palette.grid;
    ctx.lineWidth = fraction === 1 ? 1.2 : 0.8;
    ctx.stroke();
  }
  for (let index = 0; index < sportsCount; index += 1) {
    const angle = START_ANGLE - step / 2 + index * step;
    ctx.beginPath();
    ctx.moveTo(center.x, center.y);
    ctx.lineTo(center.x + Math.cos(angle) * radius, center.y + Math.sin(angle) * radius);
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 0.75;
    ctx.stroke();
  }

  // A radius based on sqrt(minutes) keeps filled sector area proportional to time.
  for (const sector of sectors) {
    if (sector.valueRadius <= 0) continue;
    sectorPath(ctx, center.x, center.y, sector.valueRadius, sector.start, sector.end);
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = sector.sport.color || palette.muted;
    ctx.fill();
    if (sector.valueRadius >= 1) {
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = sector.sport.color || palette.muted;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  drawCircle(ctx, center.x, center.y, Math.max(2.2, radius * 0.045));
  ctx.fillStyle = palette.center;
  ctx.fill();

  if (maximum === 0) {
    ctx.fillStyle = palette.muted;
    ctx.font = '650 10px Manrope, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Пока нет минут', center.x, center.y + radius * 0.52, radius * 1.1);
  }

  const labelDistance = radius + (width < 320 ? 31 : 34);
  ctx.shadowColor = palette.shadow;
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1;

  for (let index = 0; index < sectors.length; index += 1) {
    const sector = sectors[index];
    const angle = START_ANGLE + index * step;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const rawX = center.x + dx * labelDistance;
    const labelY = center.y + dy * labelDistance;

    ctx.font = '750 14px Manrope, system-ui, sans-serif';
    const name = String(sector.sport.name ?? '');
    const nameWidth = Math.min(width - 18, ctx.measureText(name).width);
    const labelX = Math.max(nameWidth / 2 + 5, Math.min(width - nameWidth / 2 - 5, rawX));

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.text;
    ctx.fillText(name, labelX, labelY - 8, width - 18);

    ctx.font = '650 12px Manrope, system-ui, sans-serif';
    ctx.fillStyle = palette.muted;
    ctx.fillText(`${Math.round(sector.minutes)} мин`, labelX, labelY + 9, width - 18);
  }

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}
