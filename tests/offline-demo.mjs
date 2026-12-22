import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium, webkit } from 'playwright';

const demo = new URL('../outputs/Letovo.Fit.html', import.meta.url);

for (const engine of [chromium, webkit]) {
  await test(engine.name() + ' · standalone demo, HD maps, local booking, reload and reset without network', async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 },
        offline: engine === chromium, locale: 'ru-RU', timezoneId: 'Europe/Moscow', reducedMotion: 'reduce' });
      // WebKit's offline emulation also rejects file: itself, even for an empty
      // HTML document. Block all remote URLs explicitly and assert none are used.
      await page.route(/^https?:/i, route => route.abort());
      const errors = [], network = [];
      page.setDefaultTimeout(8000);
      page.on('pageerror', e => errors.push(e.message.slice(0, 180)));
      page.on('console', line => { if (line.type() === 'error') errors.push(line.text().slice(0, 180)); });
      page.on('request', request => {
        if (/^(?:https?|wss?):/.test(request.url())) network.push(new URL(request.url()).hostname);
      });
      await page.clock.setFixedTime(new Date('2026-11-24T07:02:00Z'));
      await page.goto(demo.href + '#tgWebAppData=demo');
      assert.deepEqual(errors, []);
      const click = selector => page.locator(selector).first().click();
      const ready = selector => page.locator(selector).first().waitFor({ state: 'visible' });
      await ready('#mode');
      await ready('#campus[data-quality="hd-tiles"]');
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => document.fonts.check('20px "Material Symbols Rounded"')));
      await click('.dock [data-tab=settings]');
      assert.equal(await page.locator('.telegram-launch').count(), 0);
      await click('[data-action=map-style][data-id=schematic]');
      await click('.dock [data-tab=map]');
      await ready('#campus-schematic[data-quality="hd-tiles"]');
      await click('#game-search');
      await click('[data-sport="Теннис"]');
      await click('.finder-time');
      await ready('#booking-time-form');
      assert.match(await page.locator('[data-booking-weather]').textContent(), /без интернета/);
      await click('.booking-submit');
      await ready('#toast');
      assert.match(await page.locator('#toast').textContent(), /Пробная бронь/);
      await click('.dock [data-tab=mine]');
      await ready('[data-action=ask-cancel]');
      assert.match(await page.locator('#mine-content').textContent(), /09:00–10:00/);
      assert.equal(await page.locator('[data-action=share-game]').count(), 0);
      if (await page.evaluate(() => {
        try { return localStorage.getItem('letovo-courts-demo-v1') !== null; } catch { return false; }
      })) {
        await page.reload();
        await ready('.next-game-details');
        await click('.dock [data-tab=mine]');
        assert.match(await page.locator('#mine-content').textContent(), /09:00–10:00/);
      }
      await click('.dock [data-tab=settings]');
      await click('[data-action=ask-reset-demo]');
      await click('[data-action=reset-demo]');
      await ready('#game-search');
      await click('.dock [data-tab=mine]');
      assert.doesNotMatch(await page.locator('#mine-content').textContent(), /09:00–10:00/);
      assert.match(await page.locator('#mine-content').textContent(), /18:00–19:00/);
      assert.deepEqual(network, []);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}
