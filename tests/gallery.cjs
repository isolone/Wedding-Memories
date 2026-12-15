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
  const albums = page.locator('#albums-mode');
  const all = page.locator('#photos-mode');
  const cards = page.locator('#photo-grid a.photo-link');
  const count = page.locator('#photo-count');
  assert.equal(await all.getAttribute('aria-current'),'page');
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
    await albums.focus();
    await page.keyboard.press('Enter');
    const card = page.locator('#album-index').getByRole('link', {name:new RegExp(album.title, 'i')});
    await card.focus();
    await page.keyboard.press('Enter');
    await page.locator('#photo-grid[aria-busy="false"]').waitFor();
    assert.equal(await page.locator('#album-title').innerText(), album.title);
    const expected = data.photos.filter(p => p.albumIds.includes(album.id));
    assert.equal(await cards.count(), expected.length);
    assert.ok((await count.innerText()).includes(String(expected.length)));
    assert.deepEqual(new Set(await cards.evaluateAll(items => items.map(item => item.href))),
      new Set(expected.map(photo => base + photo.src)));
  }
  await all.click();
  await page.locator('#photo-grid[aria-busy="false"]').waitFor();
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
  assert.equal(new URL(page.url()).hash, '#' + data.photos[1].id);
  assert.equal(await dialog.locator('.frame-id').innerText(), data.photos[1].id);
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

async function checkReleaseGallery(page, base) {
  const photos = require('../docs/data/photos.json');
  const requests = [];
  const recordRequest = req => requests.push(new URL(req.url()).pathname);
  page.on('request', recordRequest);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + 'gallery.html', { waitUntil: 'networkidle' });
    await page.locator('#photo-grid[aria-busy="false"]').waitFor();
    const first = page.locator('#photo-grid > a').first();
    const opening = await first.locator('img').evaluate(img => new URL(img.currentSrc).pathname);
    assert.ok(opening.endsWith('001-240.webp') || opening.endsWith('/001.webp'));
    assert.equal(requests.filter(path => path === opening).length, 1, 'Opening frame fetched exactly once');
    assert.equal(requests.filter(path => path.endsWith('/thumbs/002.webp')).length, 1, 'Second opening frame fetched exactly once');
    assert.ok(!requests.some(path => path.includes('photoswipe')), 'Viewer stays deferred');
    const loadedThumbs = requests.filter(url => url.includes('/thumbs/'));
    assert.ok(loadedThumbs.length <= 12, 'Cold visible thumbnails: ' + loadedThumbs.length);
    const rowY = Math.round((await first.boundingBox()).y);
    assert.ok(rowY < 360, 'First mobile row at y=' + rowY);
    const toggle = page.locator('#jump-toggle');
    const number = page.locator('#jump-number');
    await toggle.click();
    await number.fill('несуществующий');
    await number.press('Enter');
    assert.match(await page.locator('#jump-result').innerText(), /не найдена/);
    await number.press('Escape');
    assert.ok(await toggle.evaluate(el => el === document.activeElement));
    // The previously masked documents were subsequently removed from the public set.
    for (const code of ['036', '037', '038', '039', '061', '062']) {
      assert.ok(!photos.some(row => row.id === 'photo-' + code));
      assert.equal(await page.locator('#photo-' + code).count(), 0);
    }
    for (const [value, id] of [['119', 'photo-119'], ['EXTRA-010', 'extra-010'], ['photo-315', 'photo-315'], ['1757', 'photo-1757']]) {
      const photo = photos.find(row => row.id === id);
      await toggle.click();
      await number.fill(value);
      await number.press('Enter');
      const url = new URL(page.url());
      assert.equal(url.hash, '#' + id);
      assert.equal(url.searchParams.get('album'), photo.albumIds[0]);
      assert.ok(await page.locator('#' + id).evaluate(el => el === document.activeElement));
      await page.keyboard.press('Enter');
      await activePhoto(page, photo);
      const viewer = page.getByRole('dialog');
      assert.equal(await viewer.locator('.frame-id').innerText(), id);
      assert.equal(await viewer.locator('.privacy-note').isVisible(), Boolean(photo.protected));
      const details = viewer.locator('.pswp__photo-caption details');
      const original = viewer.locator('.pswp__original');
      assert.equal(await original.isVisible(), Boolean(photo.originalUrl));
      if (photo.originalUrl) assert.equal(await original.getAttribute('href'), photo.originalUrl);
      assert.equal(await details.isVisible(), Boolean(photo.originalName));
      if (photo.originalName) {
        await details.locator('summary').click();
        assert.equal(await details.locator('.original-name').innerText(), photo.originalName);
        assert.equal(await details.locator('a').getAttribute('href'), 'https://disk.yandex.ru/d/r5fUaxpLxL5I6Q');
        await page.evaluate(() => {
          // Keep the workstation clipboard untouched, while inspecting the exact value sent by the control.
          Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
            writeText(value) { window.galleryCopiedName = value; return Promise.resolve(); }
          } });
        });
        await details.getByRole('button').click();
        assert.equal(await page.evaluate(() => window.galleryCopiedName), photo.originalName);
        if (id === 'photo-315') assert.equal(photo.originalName, '320');
      }
      await page.keyboard.press('Escape');
      await viewer.waitFor({ state: 'detached' });
    }
    requests.length = 0;
    await page.goto(base + 'gallery.html?album=park-portraits#photo-photo-119', { waitUntil: 'networkidle' });
    assert.equal(new URL(page.url()).hash, '#photo-119');
    assert.ok(await page.locator('#photo-119').evaluate(el => el === document.activeElement));
    assert.equal(new URL(page.url()).searchParams.get('album'), photos.find(p => p.id === 'photo-119').albumIds[0]);
    assert.ok(!requests.some(path => /\/00(?:1(?:-240)?|2)\.webp$/.test(path)), 'Deep link fetched default portraits');
    await page.setViewportSize({ width: 390, height: 650 });
    await page.goto(base + 'gallery.html?view=albums', { waitUntil: 'networkidle' });
    const covers = page.locator('#album-index .album-card img');
    const deferred = await covers.evaluateAll(images => images.filter(img => img.getBoundingClientRect().top > innerHeight && !img.hasAttribute('src')).length);
    assert.ok(deferred > 0, 'Album covers below the mobile viewport must wait for scrolling');
    const lastCover = covers.last();
    await lastCover.locator('..').scrollIntoViewIfNeeded();
    await lastCover.and(page.locator('img[src]')).waitFor();
    await lastCover.evaluate(img => img.decode());
    console.log('Gallery', base, 'mobile row y=' + rowY, 'cold thumbs=' + loadedThumbs.length, 'opening=' + opening);
  } finally {
    page.off('request', recordRequest);
  }
}

module.exports = { checkGallery, checkTouch, checkReleaseGallery };
