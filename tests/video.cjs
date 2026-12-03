'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { serve } = require('./host.cjs');

const cases = [
  { name: 'access error', status: 403, body: 'Проверьте доступ' },
  { name: 'deleted video', status: 404, body: 'Видео удалено' },
  { name: 'unavailable video', status: 200, body: 'Видео недоступно' },
  { name: 'network abort', abort: true },
  { name: 'slow response', delay: 2000, body: 'Имитация плеера' },
  { name: 'no response', wait: true },
  { name: 'lost connection', wait: true, offline: true },
  { name: 'missing poster and switching records', missingPoster: true }
];

async function probe(browser, base, test) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  let unblock, calls = 0;
  const gate = new Promise(resolve => { unblock = resolve; });
  try {
    await context.route('**/*', async route => {
      const url = route.request().url();
      if (test.missingPoster && url.startsWith(base + 'assets/images/video/')) {
        return route.fulfill({ status: 404, body: 'Missing poster' });
      }
      if (url.startsWith(base)) return route.continue();
      if (!url.startsWith('https://rutube.ru/play/embed/')) return route.abort();
      calls++;
      if (calls === 1 && test.wait) {
        await gate;
        return route.abort().catch(() => {});
      }
      if (calls === 1 && test.abort) return route.abort('failed');
      if (calls === 1 && test.delay) await new Promise(resolve => setTimeout(resolve, test.delay));
      const body = calls === 1 && test.body ? test.body : 'Имитация плеера';
      return route.fulfill({ status: calls === 1 ? test.status || 200 : 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html lang="ru"><meta charset="utf-8"><title>Имитация плеера</title><body style="color:#fff;background:#050505;font:16px sans-serif;padding:20px">' + body + '</body></html>' });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '#film', { waitUntil: 'domcontentloaded' });
    const film = page.locator('#film-content .video-card');
    const play = film.locator('.video-play');
    await play.waitFor();
    if (test.missingPoster) await film.locator('.video-poster').waitFor({ state: 'detached' });
    assert.equal(calls, 0);
    assert.equal(await page.locator('iframe').count(), 0);
    await play.click();
    const dialog = film.locator('dialog[open]');
    const frame = dialog.locator('iframe');
    const hint = dialog.getByRole('status');
    await dialog.waitFor();
    const first = await frame.elementHandle();
    assert.ok(first);
    const original = new URL(await film.locator('.video-alternate').first().getAttribute('href'));
    const retry = dialog.getByRole('button', { name: 'Повторить запуск' });
    await retry.waitFor({ timeout: 5000 });
    assert.equal(await dialog.getByRole('link', { name: /Открыть на RUTUBE/ }).count(), 1);
    if (test.offline) {
      await context.setOffline(true);
      await page.waitForFunction(() => /потеряно/.test(document.querySelector('dialog [role=status]').textContent));
      await context.setOffline(false);
    } else if (test.wait) {
      await page.waitForFunction(() => /дольше обычного/.test(document.querySelector('dialog [role=status]').textContent), null, { timeout: 12000 });
    } else if (test.body) {
      await frame.contentFrame().getByText(test.body).waitFor();
      await page.waitForFunction(() => /Если видео не началось/.test(document.querySelector('dialog [role=status]').textContent));
    } else {
      await hint.waitFor();
    }
    assert.ok(await hint.isVisible());
    if (test.name === 'unavailable video' && process.env.WM_PLAYER_SCREENSHOT) {
      await page.screenshot({path: process.env.WM_PLAYER_SCREENSHOT, animations:'disabled'});
    }
    await retry.click();
    unblock();
    await frame.contentFrame().getByText('Имитация плеера').waitFor();
    assert.equal(await page.locator('iframe').count(), 1);
    assert.equal(await first.evaluate(el => el.isConnected), false);
    assert.equal(new URL(await frame.getAttribute('src')).searchParams.get('p'), original.searchParams.get('p'));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await dialog.getByRole('button', { name: 'Закрыть плеер' }).click();
    await film.locator('dialog').waitFor({ state: 'detached' });
    assert.equal(await page.locator('iframe').count(), 0);
    assert.ok(await play.evaluate(el => document.activeElement === el));
    await play.press('Enter');
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await film.locator('dialog').waitFor({ state: 'detached' });
    assert.equal(await page.locator('iframe').count(), 0);
    assert.ok(await play.evaluate(el => document.activeElement === el));
    if (test.missingPoster) {
      await page.goto(base + '#videos', { waitUntil: 'domcontentloaded' });
      const clips = page.locator('#videos-content .video-card .video-play');
      for (const index of [0, 1]) {
        await clips.nth(index).click();
        const modal = page.locator('dialog');
        await modal.locator('iframe').contentFrame().getByText('Имитация плеера').waitFor();
        assert.equal(await page.locator('iframe').count(), 1);
        await modal.locator('.video-close').click();
        await modal.waitFor({ state: 'detached' });
        assert.equal(await page.locator('iframe').count(), 0);
        assert.ok(await clips.nth(index).evaluate(element => document.activeElement === element));
      }
    }
    assert.deepEqual(errors, []);
    assert.ok(calls >= 2);
    console.log('PASS', test.name);
  } finally { unblock(); await context.close(); }
}

async function main() {
  const local = await serve('/Wedding-Memories/');
  const browser = await chromium.launch({ channel: process.env.WM_BROWSER || 'msedge' });
  try {
    for (const test of cases) await probe(browser, local.base, test);
    console.log('PASS', cases.length + '/' + cases.length, 'player fallback scenarios');
  } finally { await browser.close(); await local.close(); }
}
main().catch(error => {
  console.error((error.stack || error.message).split('\n').slice(0, 9).join('\n')
    .replace(/https?:\/\/\S+|\?p=\S+/g, '[URL]'));
  process.exitCode = 1;
});
