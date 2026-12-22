import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium, webkit } from 'playwright';
import { httpServer, servePublic } from '../server/http.mjs';
import { demoRequest } from '../public/demo.mjs';
import { moveDate, today } from '../public/domain.mjs';

// Local demo only. Even the Telegram bridge and weather provider stay offline.
const server = httpServer('http://localhost', request => servePublic(new URL(request.url).pathname, request));
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const shots = process.env.LETOVO_SCREENSHOTS;
if (shots) await mkdir(shots, { recursive: true });
const pause = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

async function checkLayout(page, name) {
  await pause(page);
  const layout = await page.evaluate(() => {
    const bounds = document.querySelector('#map-viewport').getBoundingClientRect();
    const pins = Array.from(document.querySelectorAll('.pin')).map(pin => {
      const rect = pin.querySelector('.pin-icon').getBoundingClientRect();
      const center = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return { id: pin.dataset.venue, visible: rect.x >= bounds.left && rect.right <= bounds.right
        && rect.top >= bounds.top && rect.bottom <= bounds.bottom && pin.contains(center) };
    });
    const labels = [...document.querySelectorAll('.map-landmark, .pin-name, .pin-icon')]
      .map(el => ({ name: el.textContent, rect: el.getBoundingClientRect() })).filter(el => el.rect.width);
    const conflicts = [];
    for (const [i, { name, rect }] of labels.entries()) {
      if (rect.left < bounds.left || rect.right > bounds.right || rect.top < bounds.top || rect.bottom > bounds.bottom) conflicts.push(name + ' clipped');
      for (const other of labels.slice(i + 1)) {
        const dx = Math.min(rect.right, other.rect.right) - Math.max(rect.left, other.rect.left);
        const dy = Math.min(rect.bottom, other.rect.bottom) - Math.max(rect.top, other.rect.top);
        if (dx > 0 && dy > 0) conflicts.push(name + ' / ' + other.name);
      }
    }
    return { pins, conflicts, overflow: document.documentElement.scrollWidth - innerWidth,
      belowDock: bounds.bottom > document.querySelector('.dock-wrap').getBoundingClientRect().top };
  });
  assert.equal(layout.pins.length, 9);
  assert.equal(layout.overflow, 0, name);
  assert.equal(layout.belowDock, false, name);
  assert.deepEqual(layout.pins.filter(pin => !pin.visible), [], name);
  assert.deepEqual(layout.conflicts, [], name);
}

async function exercise(engine, name, width, height, schematic) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true,
      reducedMotion: 'reduce', locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
    page.setDefaultTimeout(5000);
    const errors = [], requests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => requests.push(request.url()));
    await page.route('**/*', route => {
      if (!route.request().url().startsWith(origin + '/')) return route.abort();
      if (route.request().url().includes('/api/weather')) return route.fulfill({ status: 503, body: '{}' });
      return route.continue();
    });
    await page.clock.setFixedTime(new Date('2026-11-24T07:02:00Z'));
    if (schematic) await page.addInitScript(() => localStorage.setItem('letovo-fit-map-style', 'schematic'));
    await page.goto(origin);
    const shot = async suffix => {
      if (shots) await page.screenshot({ path: `${shots}/${name}-${suffix}.png` });
    };
    const click = selector => page.locator(selector).first().click();
    const field = key => page.locator(`#finder-dialog [name="${key}"]`);
    const visible = selector => page.locator(selector).first().waitFor({ state: 'visible' });
    await visible('.next-game-details');
    await visible(schematic ? '#campus-schematic[data-ready]' : '#campus[data-ready]');
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.fonts.check('20px "Material Symbols Rounded"')), true);
    assert.ok(!requests.some(url => url.includes('fonts.google')));
    if (schematic) assert.ok(!requests.some(url => url.includes('satellite-') && url.includes('/maps/')));
    await checkLayout(page, name);
    await shot('map');
    const viewport = page.locator('#map-viewport');
    const mapWidth = () => page.locator('#map-pan').evaluate(map => map.offsetWidth);
    const baseline = await mapWidth();
    await viewport.press('=');
    assert.ok(await mapWidth() > baseline);
    await viewport.press('-');
    assert.ok(Math.abs(await mapWidth() - baseline) <= 1);
    await viewport.press('0');
    assert.equal(await mapWidth(), baseline);
    await viewport.dblclick({ position: { x: 90, y: 62 } });
    assert.ok(await mapWidth() > baseline);
    await viewport.dblclick({ position: { x: 90, y: 62 } });
    assert.equal(await mapWidth(), baseline);
    await checkLayout(page, name);
    await click('.pin[data-venue=tennis-1]');
    await visible('#schedule-title');
    await click('.close-schedule');
    await click('#game-search');
    await visible('.finder-time');
    assert.equal(await page.locator('.finder-days .icon').textContent(), 'calendar_month');
    await click('[data-sport="Теннис"]');
    assert.equal(await page.locator('.finder-row').count(), 2);
    await shot('tennis');
    assert.ok(await page.evaluate(() => Array.from(document.querySelectorAll('.finder-sheet,.finder-body,.finder-row,.finder-sports button,.finder-lengths button')).every(el => el.scrollWidth <= el.clientWidth + 1)));
    await click('[data-mode=open]');
    await click('[data-filter=friendsOnly]');
    await visible('.finder-game .is-friend');
    assert.equal(await page.locator('.finder-game').count(), 1);
    await shot('friends');
    await click('.finder-game');
    await visible('#dialog [data-action=join]');
    await click('#dialog [data-action=close-dialog]');
    await visible('#finder-dialog');
    await click('[data-mode=free]');
    await field('start').fill('09:17');
    await field('end').fill('10:44');
    await click('[data-length="90"]');
    assert.match(await page.locator('.finder-status').textContent(), /длиннее/);
    await field('duration').fill('47');
    assert.equal(await page.locator('.finder-time').first().textContent(), '09:17–10:04');
    await click('.finder-time');
    await visible('#booking-time-form');
    assert.equal(await page.locator('#booking-time-form [name=start]').inputValue(), '09:17');
    assert.equal(await page.locator('#booking-time-form [name=duration]').inputValue(), '47');
    await click('.booking-submit');
    await visible('#game-invite-link');
    assert.equal(await page.locator('#finder-dialog').isVisible(), false);
    await click('#dialog [data-action=close-dialog]');
    await click('[data-tab=mine]');
    await visible('[data-action=ask-cancel]');
    assert.match(await page.locator('#mine-content').textContent(), /09:17–10:04/);
    await click('[data-action=ask-cancel]');
    await click('[data-action=cancel-booking]');
    await page.locator('#dialog').waitFor({ state: 'hidden' });
    assert.doesNotMatch(await page.locator('#mine-content').textContent(), /09:17–10:04/);
    await click('.dock [data-tab=map]');
    await click('#game-search');
    await click('[data-day="0"]');
    await click('[data-day="1"]');
    if (name === 'phone' || name === 'small') {
      await field('start').fill('17:00');
      await field('end').fill('17:30');
      await click('[data-length="30"]');
      await page.getByRole('button', { name: 'Сообщить, если освободится' }).click();
      const watch = page.locator('#venue-watch-form');
      await watch.waitFor({ state: 'visible' });
      assert.deepEqual(await watch.evaluate(form => Object.fromEntries(new FormData(form))), {
        venueId: 'tennis-1', date: '2026-11-25', start: '17:00', end: '17:30', minDuration: '30',
      });
      await watch.locator('[name=start]').fill('15:00');
      await watch.locator('[name=end]').fill('16:00');
      await watch.locator('button[type=submit]').click();
      await visible('.venue-watch');
      await click('#notifications-button');
      const inbox = '#notifications-content [data-notification-key^="watch:"]';
      await visible(inbox);
      assert.match(await page.locator(inbox).textContent(), /15:00–15:30/);
      await shot('notifications');
      await click(inbox + ' [data-action=open-watch]');
      await visible('#booking-time-form');
      assert.equal(await page.locator('#booking-time-form [name=start]').inputValue(), '15:00');
      assert.equal(await page.locator('#booking-time-form [name=duration]').inputValue(), '30');
      await click('#dialog [data-action=close-dialog]');
      await click('#notifications-button');
      await click(inbox + ' [data-action=remove-watch]');
      await page.locator(inbox).waitFor({ state: 'detached' });
      await visible('#notifications-content');
      await click('.dock [data-tab=map]');
      await click('#game-search');
    }
    await click('.finder-close');
    await checkLayout(page, name);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

try {
  await test('in-app admin dashboard reuses recent periods and drops cached reports when access is revoked', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 360, height: 800 }, locale: 'ru-RU', reducedMotion: 'reduce' });
      page.setDefaultTimeout(5000);
      const requests = [], errors = [];
      const state = demoRequest();
      state.canViewUsage = true;
      state.botAvailable = false;
      state.profile.profileComplete = true;
      let denied = false;
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => {
        const url = route.request().url();
        if (!url.startsWith(origin + '/')) return route.abort();
        if (url.endsWith('/api/state')) return route.fulfill({ json: state });
        if (!url.endsWith('/api/usage')) return route.continue();
        const { days } = route.request().postDataJSON();
        requests.push(days);
        if (denied) return route.fulfill({ status: 403, json: {} });
        const from = moveDate(today(), 1 - days);
        const series = Array.from({ length: days }, (_, i) => ({
          date: moveDate(from, i), bookings: i % 5, miniapp: i * 3 % 7, bot: (i + 1) % 4,
        }));
        return route.fulfill({ json: {
          from, through: today(), updatedAt: Date.now(), series,
          totals: { active: 12, bookings: 11, profiles: 18 },
          places: [{ name: 'Стадион', total: 7, played: 5, minutes: 420 }, { name: 'Теннисный корт 1', total: 4, played: 2, minutes: 240 }],
          bot: { total: 12, completed: 8, errors: 3, averageMs: 12380 },
          diagnostics: { delivery: 1, interrupted: 1, slow: 2, timed: 8, processing: 1, unanswered: 0, latest: Date.now() },
          service: { mode: 'off', reminders: false },
        } });
      });
      await page.goto(origin + '/#tgWebAppData=local_fixture');
      await page.locator('.dock [data-tab=settings]').click();
      await page.locator('#usage-settings').waitFor({ state: 'visible' });
      assert.equal(await page.locator('.notification-mode[data-id=all]').isDisabled(), true);
      await page.locator('#usage-settings').click();
      await page.locator('#report').waitFor({ state: 'visible' });
      assert.match(await page.locator('#bot-config').textContent(), /отключён/);
      assert.equal(await page.locator('#slow').textContent(), '2 из 8');
      await page.locator('#diagnostics summary').click();
      assert.equal(await page.locator('#failed').textContent(), '1');
      assert.ok(await page.locator('#dashboard').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      if (shots) {
        await page.locator('#latest-request').scrollIntoViewIfNeeded();
        await page.screenshot({ path: shots + '/dashboard.png' });
      }
      const choosePeriod = async days => {
        await page.locator('#days').selectOption(String(days));
        await page.locator('#daily-table tr:nth-child(' + days + '):last-child').waitFor({ state: 'attached' });
      };
      await choosePeriod(30);
      await choosePeriod(7);
      assert.deepEqual(requests, [7, 30]);
      denied = true;
      await page.locator('#refresh').click();
      await page.locator('#report').waitFor({ state: 'hidden' });
      await page.locator('#days').selectOption('30');
      await page.locator('#status-text').filter({ hasText: 'доступна команде' }).waitFor();
      assert.deepEqual(requests, [7, 30, 7, 30]);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
  await test('map stays readable without upcoming games and across portrait and landscape sizes', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 320, height: 640 }, locale: 'ru-RU', reducedMotion: 'reduce' });
      await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
      await page.addInitScript(() => localStorage.setItem('letovo-courts-demo-v1', JSON.stringify({
        version: 4, sequence: 1, profile: { id: '100', username: 'demo_profile' }, friends: {}, bookings: [], watches: [],
      })));
      await page.goto(origin);
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await page.locator('#next-game').isVisible(), false);
      for (const [width, height] of [[320,640], [360,800], [375,812], [390,844], [430,932], [768,1024], [1024,768], [1366,768], [1440,900]]) {
        await page.setViewportSize({ width, height });
        await pause(page);
        if (shots) await page.screenshot({ path: `${shots}/empty-${width}.png` });
        await checkLayout(page, width + '×' + height);
      }
    } finally { await browser.close(); }
  });
  await test('Telegram launch never creates demo bookings if the SDK is missing or late', async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(5000);
      const errors = [], api = [];
      page.on('pageerror', e => errors.push(e.message));
      const data = 'user=%7B%22id%22%3A42%7D&auth_date=100&hash=test%2Bonly';
      const fragment = '#' + new URLSearchParams({ tgWebAppData: data, tgWebAppPlatform: 'android' });
      let resumeSdk;
      const delayed = new Promise(resolve => { resumeSdk = resolve; });
      let slow = false;
      await page.route('**/*', async route => {
        const url = route.request().url();
        if (slow && url.startsWith('https://telegram.org/js/')) {
          await delayed;
          return route.fulfill({ contentType: 'text/javascript', body: 'window.Telegram = { WebApp: { ready(){ window.sdkReady = true; } } };' });
        }
        if (!url.startsWith(origin + '/')) return route.abort();
        if (url.includes('/api/')) {
          api.push({ path: new URL(url).pathname, data: route.request().postDataJSON().initData });
          return route.fulfill({ status: 401, json: { error: 'Сессия истекла' } });
        }
        return route.continue();
      });
      await page.goto(origin + '/#tgWebAppPlatform=ios');
      await page.locator('#error-bar').waitFor({ state: 'visible' });
      assert.match(await page.locator('#error-message').textContent(), /заново/);
      assert.equal(await page.locator('#mode').isVisible(), false);
      assert.deepEqual(api, []);
      await page.goto(origin + '/dashboard.html' + fragment);
      await page.waitForFunction(() => document.getElementById('status').textContent.includes('истекла'));
      slow = true;
      await page.goto(origin + '/' + fragment, { waitUntil: 'domcontentloaded' });
      await page.locator('#error-bar').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#mode').isVisible(), false);
      assert.match(await page.locator('#error-message').textContent(), /истекла/);
      resumeSdk();
      await page.waitForFunction(() => window.sdkReady === true);
      assert.deepEqual(api, [{ path: '/api/usage', data }, { path: '/api/state', data }]);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
  for (const args of [[chromium, 'phone', 390, 844, false], [webkit, 'small', 320, 640, true], [webkit, 'tall', 430, 932, false], [chromium, 'tablet', 820, 1024, true]]) {
    await test(args[1] + ' · map, search, friends, custom minutes, booking and cancellation', () => exercise(...args));
  }
} finally { server.close(); }
