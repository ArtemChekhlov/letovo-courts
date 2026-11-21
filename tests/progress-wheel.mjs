import assert from 'node:assert/strict';
import { drawProgressWheel } from '../public/progress-wheel.mjs';

function mockCanvas({ width = 320, id = '', dark = false } = {}) {
  const calls = [];
  const fills = [];
  const paths = [];
  let path = null;
  let fillStyle = '#000';
  let strokeStyle = '#000';
  let globalAlpha = 1;
  let font = '';

  const ctx = {
    get fillStyle() { return fillStyle; },
    set fillStyle(value) { fillStyle = value; },
    get strokeStyle() { return strokeStyle; },
    set strokeStyle(value) { strokeStyle = value; },
    get globalAlpha() { return globalAlpha; },
    set globalAlpha(value) { globalAlpha = value; },
    get font() { return font; },
    set font(value) { font = value; },
    scale(...args) { calls.push(['scale', ...args]); },
    beginPath() { path = { moveTo: [], arcs: [], close: false }; paths.push(path); },
    moveTo(...args) { path.moveTo.push(args); calls.push(['moveTo', ...args]); },
    lineTo(...args) { calls.push(['lineTo', ...args]); },
    arc(...args) { path.arcs.push(args); calls.push(['arc', ...args]); },
    closePath() { path.close = true; calls.push(['closePath']); },
    fill() { fills.push({ path, fillStyle, globalAlpha }); calls.push(['fill', fillStyle, globalAlpha]); },
    stroke() { calls.push(['stroke', strokeStyle]); },
    fillText(text, ...args) { assert.ok(Number.isFinite(args[0]) && Number.isFinite(args[1])); calls.push(['fillText', text, fillStyle, ...args]); },
    measureText(text) { return { width: String(text).length * 6.4 }; },
    set shadowColor(value) { calls.push(['shadowColor', value]); },
    set shadowBlur(value) { calls.push(['shadowBlur', value]); },
    set shadowOffsetY(value) { calls.push(['shadowOffsetY', value]); },
  };
  const canvas = {
    id,
    clientWidth: width,
    width: 0,
    height: 0,
    getContext: () => ctx,
    closest: () => dark ? {} : null,
  };
  return { canvas, calls, fills, paths };
}

const sports = [
  { name: 'Футбол', color: '#acd84b', minutes: 60 },
  { name: 'Теннис', color: '#f7d750', minutes: 20 },
  { name: 'Баскетбол', color: '#f5a15c', minutes: 0 },
  { name: 'Волейбол', color: '#6fd7ef', minutes: 5 },
  { name: 'Турники', color: '#eb78b2', minutes: 0 },
];

for (const width of [280, 370]) {
  const { canvas, calls, fills } = mockCanvas({ width, id: 'sports-wheel-summary' });
  drawProgressWheel(canvas, { sports });
  assert.equal(canvas.width, width * 2);
  assert.equal(canvas.height, 560);
  assert.deepEqual(calls[0], ['scale', 2, 2]);

  for (const call of calls) {
    if (call[0] === 'moveTo' || call[0] === 'lineTo') {
      assert.ok(call.slice(1).every(Number.isFinite), `${call[0]} coordinates must be finite`);
    }
    if (call[0] === 'arc') {
      assert.ok(Number.isFinite(call[1]) && Number.isFinite(call[2]), 'arc center must be finite');
      assert.ok(Number.isFinite(call[3]) && call[3] >= 0, 'arc radius must be finite and non-negative');
      assert.ok(Number.isFinite(call[4]) && Number.isFinite(call[5]), 'arc angles must be finite');
    }
  }

  const radius = Math.min(84, width * 0.235);
  const valueFills = fills.filter((fill) => fill.globalAlpha === 0.72);
  assert.equal(valueFills.length, 3, 'only positive sports are filled');
  const positiveSports = sports.filter((sport) => sport.minutes > 0);
  const expected = positiveSports.map((sport) => radius * Math.sqrt(sport.minutes / 60));
  valueFills.forEach((fill, index) => {
    assert.equal(fill.fillStyle, positiveSports[index].color);
    assert.ok(fill.path.close, 'value sectors are closed');
    assert.equal(fill.path.arcs.length, 1, 'each value sector uses one smooth arc');
    assert.ok(Math.abs(fill.path.arcs[0][2] - expected[index]) < 1e-9, 'radius encodes sqrt(time)');
  });

  const trackFills = fills.filter((fill) => fill.globalAlpha === 0.075);
  assert.equal(trackFills.length, 5, 'all sports have equal-angle track sectors');
  assert.ok(trackFills.every((fill) => fill.path.close && fill.path.arcs.length === 1));

  const textCalls = calls.filter((call) => call[0] === 'fillText');
  assert.ok(textCalls.some((call) => call[1] === 'Футбол'));
  assert.ok(textCalls.some((call) => call[1] === '60 мин'));
  assert.ok(textCalls.some((call) => call[1] === '0 мин'));
  assert.ok(textCalls.every((call) => call[2] === '#eff6e9' || call[2] === '#b8c9ae'), 'dark panel uses readable light labels');
}

{
  const { canvas, calls, fills } = mockCanvas({ width: 320, dark: true });
  drawProgressWheel(canvas, { sports: sports.map((sport) => ({ ...sport, minutes: 0 })) });
  assert.equal(fills.filter((fill) => fill.globalAlpha === 0.72).length, 0, 'zero data has no value fills');
  assert.ok(fills.every((fill) => Number.isFinite(fill.globalAlpha)));
  assert.ok(calls.some((call) => call[0] === 'fillText' && call[1] === 'Пока нет минут'));
  assert.ok(calls.some((call) => call[0] === 'fillText' && call[1] === 'Футбол'));
}

{
  const { canvas, calls } = mockCanvas({ width: 280 });
  drawProgressWheel(canvas, { sports: [] });
  assert.ok(calls.some((call) => call[0] === 'fillText' && call[1] === 'Нет данных о занятиях'));
  assert.deepEqual(canvas.width, 560);
}

{
  const { canvas } = mockCanvas({ width: 300 });
  drawProgressWheel(canvas, { sports: [{ name: 'Футбол', color: '#acd84b', minutes: -12 }] });
  assert.equal(canvas.width, 600);
}

console.log('progress-wheel: ok');
