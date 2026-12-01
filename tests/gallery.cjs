'use strict';

const assert = require('node:assert/strict');

async function zoomScale(page) {
  return page.evaluate(() => {
    const slides = document.querySelectorAll('.pswp__item');
    const active = [...slides].find(el => el.getAttribute('aria-hidden') === 'false') || slides[1];
    const image = active?.querySelector('img.pswp__img:not(.pswp__img--placeholder)');
    return image?.naturalWidth ? image.getBoundingClientRect().width / image.naturalWidth : 0;
  });
}

async function changedScale(page, previous) {
  for (let frame = 0; frame < 60; frame++) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    const scale = await zoomScale(page);
    if (scale > previous + 0.02) return scale;
  }
  throw new Error('PhotoSwipe displayed zoom stayed at ' + previous);
}

async function activePhoto(page, photo) {
  await page.waitForFunction(src => {
    const slides = document.querySelectorAll('.pswp__item');
    const active = [...slides].find(el => el.getAttribute('aria-hidden') === 'false') || slides[1];
    const image = active?.querySelector('img.pswp__img:not(.pswp__img--placeholder)');
    return image?.complete && image.naturalWidth > 0 && image.src.endsWith(src);
  }, photo.src);
}

async function checkGallery(page, base, data, open, files) {
  await open(page, base + 'gallery.html');
  const filters = page.locator('#album-filters');
  const cards = page.locator('#photo-grid a.photo-link');
  const count = page.locator('#photo-count');
  const all = filters.getByRole('button', { name: /Все фотографии/i });
  assert.equal(await all.getAttribute('aria-pressed'), 'true');
  assert.match(await count.innerText(), /14/);
  const images = await cards.locator('img').evaluateAll(items => items.map(img => ({
    alt: img.alt, loading: img.loading, ratio: Number(img.getAttribute('width')) / Number(img.getAttribute('height'))
  })));
  assert.equal(images.length, 14);
  for (let i = 0; i < images.length; i++) {
    assert.ok(images[i].alt);
    assert.equal(images[i].loading, i === 0 ? 'eager' : 'lazy');
    assert.ok(Math.abs(images[i].ratio - data.photos[i].width / data.photos[i].height) < 0.01);
  }
  for (const album of data.albums) {
    const button = filters.getByRole('button', { name: new RegExp(album.title, 'i') });
    await button.focus();
    await page.keyboard.press('Enter');
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    const expected = data.photos.filter(p => p.albumIds.includes(album.id));
    assert.equal(await cards.count(), expected.length);
    assert.ok((await count.innerText()).includes(String(expected.length)));
    assert.deepEqual(new Set(await cards.evaluateAll(items => items.map(item => item.href))),
      new Set(expected.map(photo => base + photo.src)));
  }
  await all.click();
  const opener = cards.first();
  await opener.scrollIntoViewIfNeeded();
  await opener.focus();
  const priorY = await page.evaluate(() => scrollY);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Просмотр фотографий' });
  await dialog.waitFor();
  assert.equal(await dialog.getAttribute('aria-modal'), 'true');
  await activePhoto(page, data.photos[0]);
  await page.keyboard.press('Tab');
  // Measure the painted indicator, after the browser has committed the keyboard-focus style.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const focusRing = await dialog.evaluate(el => {
    const active = document.activeElement;
    const style = getComputedStyle(active);
    return {
      inside: el.contains(active) && active.matches('button:focus-visible, a:focus-visible'),
      width: parseFloat(style.outlineWidth), style: style.outlineStyle,
      color: style.outlineColor, shadow: style.boxShadow
    };
  });
  assert.ok(focusRing.inside && focusRing.width >= 2 && focusRing.style !== 'none', 'Visible keyboard focus in dialog');
  function luminance(css) {
    const [, r, g, b, alpha] = css.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/) || [];
    assert.ok(b, 'Expected RGB focus color: ' + css);
    assert.ok(alpha === undefined || Number(alpha) === 1, 'Expected opaque focus ring: ' + css);
    const [red, green, blue] = [r, g, b].map(n => {
      const v = Number(n) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }
  const ring = [luminance(focusRing.color), luminance(focusRing.shadow)].sort((a, b) => b - a);
  const focusContrast = (ring[0] + 0.05) / (ring[1] + 0.05);
  assert.ok(focusContrast >= 3, 'Contrasting focus ring in viewer: ' + focusContrast);
  const original = page.locator('.pswp__original');
  assert.equal(await original.isVisible(), true);
  assert.equal(await original.evaluate(a => a.href), base + data.photos[0].originalUrl);
  assert.notEqual(await original.getAttribute('download'), null);
  const pending = page.waitForEvent('download');
  await original.click();
  const download = await pending;
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  assert.deepEqual(Buffer.concat(chunks), files.get(data.photos[0].originalUrl));
  await page.bringToFront();
  const before = await zoomScale(page);
  await page.locator('.pswp__button--zoom').click();
  const after = await changedScale(page, before);
  await page.keyboard.press('ArrowRight');
  await activePhoto(page, data.photos[1]);
  assert.equal(await original.evaluate(a => a.href), data.photos[1].originalUrl);
  assert.equal(await original.getAttribute('download'), null);
  await page.keyboard.press('ArrowRight');
  await activePhoto(page, data.photos[2]);
  assert.ok(!(await original.isVisible()));
  await page.keyboard.press('ArrowLeft');
  await activePhoto(page, data.photos[1]);
  await page.keyboard.press('Escape');
  await page.locator('.pswp').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement === document.querySelector('#photo-grid a.photo-link'));
  const restoredY = await page.evaluate(() => scrollY);
  assert.ok(Math.abs(restoredY - priorY) <= 2, 'Scroll restore ' + priorY + ' -> ' + restoredY);
  const last = cards.last();
  await last.scrollIntoViewIfNeeded();
  await last.focus();
  const bottomY = await page.evaluate(() => scrollY);
  assert.ok(bottomY > 50, 'Opener must require scrolling');
  await page.keyboard.press('Enter');
  await activePhoto(page, data.photos.at(-1));
  await page.keyboard.press('Escape');
  await page.locator('.pswp').waitFor({ state: 'detached' });
  assert.ok(await last.evaluate(el => el === document.activeElement));
  const bottomRestored = await page.evaluate(() => scrollY);
  assert.ok(Math.abs(bottomRestored - bottomY) <= 2, 'Bottom scroll restore ' + bottomY + ' -> ' + bottomRestored);
  return { focusRingContrast: Number(focusContrast.toFixed(2)), focusOutline: focusRing.color,
    focusShadow: focusRing.shadow, zoomBefore: before, zoomAfter: after,
    scrollBefore: bottomY, scrollRestored: bottomRestored };
}

async function checkTouch(page, base, ctx, open) {
  await open(page, base + 'gallery.html');
  await page.locator('#photo-grid .photo-link').first().tap();
  const dialog = page.locator('.pswp[role="dialog"]');
  await dialog.waitFor();
  const counter = page.locator('.pswp__counter');
  assert.match(await counter.innerText(), /^1\s+из\s+14/);
  const cdp = await ctx.newCDPSession(page);
  async function touch(type, coordinates) {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: coordinates.map(([x, y], i) =>
      ({ x, y, id: i + 1, radiusX: 5, radiusY: 5, force: 0.8 })) });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  }
  await touch('touchStart', [[326, 403]]);
  for (const x of [300, 266, 228, 185, 140, 103, 55]) await touch('touchMove', [[x, 403]]);
  await touch('touchEnd', []);
  await page.waitForFunction(() => /^2\s+из\s+14/.test(document.querySelector('.pswp__counter')?.textContent));
  await activePhoto(page, { src: '02.jpg' });
  const before = await zoomScale(page);
  await touch('touchStart', [[140, 402]]);
  await touch('touchStart', [[140, 402], [245, 402]]);
  for (const step of [10, 25, 45, 70, 95]) await touch('touchMove', [[140 - step, 402], [245 + step, 402]]);
  await touch('touchEnd', []);
  const after = await changedScale(page, before);
  await page.locator('.pswp__button--close').tap();
  await dialog.waitFor({ state: 'detached' });
  return { simulatedTouchSwipe: '1 → 2', pinchBefore: before, pinchAfter: after };
}

module.exports = { checkGallery, checkTouch };
