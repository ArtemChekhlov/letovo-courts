export function drawProgressWheel(canvas, progress) {
  const sports = progress.sports;
  const width = Math.max(240, canvas.clientWidth);
  const height = 280;
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(2, 2);
  const center = { x: width / 2, y: 139 };
  const radius = Math.min(88, width * 0.27);
  const maximum = Math.max(60, ...sports.map((sport) => sport.minutes));
  const points = sports.map((sport, index) => {
    const angle = -Math.PI / 2 + index * Math.PI * 2 / sports.length;
    return { ...sport, dx: Math.cos(angle), dy: Math.sin(angle) };
  });
  function polygon(scale, values = false) {
    ctx.beginPath();
    for (const [index, point] of points.entries()) {
      const fraction = values ? point.minutes / maximum : scale;
      const x = center.x + point.dx * radius * fraction;
      const y = center.y + point.dy * radius * fraction;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
  for (const scale of [0.25, 0.5, 0.75, 1]) {
    polygon(scale);
    ctx.strokeStyle = '#9ab18e40';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  for (const point of points) {
    ctx.beginPath();
    ctx.moveTo(center.x, center.y);
    ctx.lineTo(center.x + point.dx * radius, center.y + point.dy * radius);
    ctx.strokeStyle = point.color + '88';
    ctx.stroke();
  }
  polygon(1, true);
  ctx.fillStyle = '#b9e87a30';
  ctx.fill();
  ctx.strokeStyle = '#bce97a';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  for (const point of points) {
    const valueRadius = radius * point.minutes / maximum;
    ctx.beginPath();
    ctx.arc(center.x + point.dx * valueRadius, center.y + point.dy * valueRadius, 4, 0, Math.PI * 2);
    ctx.fillStyle = point.color;
    ctx.fill();
    ctx.font = '700 14px Manrope, system-ui, sans-serif';
    ctx.fillStyle = '#e7f0dd';
    ctx.textAlign = 'center';
    const labelY = center.y + point.dy * (radius + 30);
    const rawX = center.x + point.dx * (radius + 26);
    const halfWidth = ctx.measureText(point.name).width / 2;
    const labelX = Math.max(halfWidth + 3, Math.min(width - halfWidth - 3, rawX));
    ctx.fillText(point.name, labelX, labelY);
    ctx.font = '600 12px Manrope, system-ui, sans-serif';
    ctx.fillStyle = '#adbf9e';
    ctx.fillText(point.minutes + ' мин', labelX, labelY + 17);
  }
}
