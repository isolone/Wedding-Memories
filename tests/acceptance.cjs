'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const { docs, serve } = require('./host.cjs');
const { catalogues, makeImages } = require('./fixtures.cjs');
const { checkGallery, checkTouch } = require('./gallery.cjs');

const evidence = path.resolve(process.env.WM_EVIDENCE || path.join(__dirname, '../.local-audit/fixtures'));
const screens = path.join(evidence, 'screenshots');
const channels = (process.env.WM_BROWSERS || 'chrome,msedge').split(',').map(s => s.trim());
const results = [];
const versions = {};
const widths = [320, 390, 768, 1024, 1440];
const selectedCheck = process.env.WM_CHECK ? new RegExp(process.env.WM_CHECK, 'i') : null;

async function open(page, url) {
  const response = await page.goto(url);
  assert.equal(response.status(), 200, 'Document HTTP ' + url);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  // Fixture assertions concern rendered sections. Production lazy loading is measured separately.
  if (!new URL(url).pathname.endsWith('.html')) {
    for (const id of ['film','photos','story','videos']) await visitSection(page, '#' + id);
    await page.evaluate(() => scrollTo({top: 0, behavior:'instant'}));
  }
}

async function visitSection(page, selector) {
  await page.locator(selector).evaluate(el => el.scrollIntoView({block: 'start'}));
  await page.waitForFunction(selector => {
    const section = document.querySelector(selector);
    return !section.matches('[aria-busy="true"]') && !section.querySelector('[aria-busy="true"]');
  }, selector);
}

async function screen(page, name) {
  // These are layout samples; offscreen lazy content is tested through the gallery scenarios.
  await page.evaluate(() => scrollTo({top: 0, behavior:'instant'}));
  await page.screenshot({path:path.join(screens, name + '.png'), animations:'disabled'});

}

async function checkLinks(page, base) {
  const links = await page.locator('a[href]').evaluateAll(items => items.map(item => item.href));
  const checked = new Set();
  for (const target of new Set(links)) {
    const url = new URL(target);
    if (url.origin !== new URL(base).origin) continue;
    assert.ok(url.href.startsWith(base), 'Escaped base: ' + target);
    const id = decodeURIComponent(url.hash.slice(1));
    url.hash = '';
    const res = await page.request.get(url.href);
    assert.ok(res.ok(), res.status() + ' for ' + url.pathname);
    if (id) {
      const html = await res.text();
      const found = await page.evaluate(({ html, id }) =>
        Boolean(new DOMParser().parseFromString(html, 'text/html').getElementById(id)), { html, id });
      assert.ok(found, 'Missing anchor ' + target);
    }
    checked.add(target);
  }
  return checked.size;
}

async function noOverflow(page) {
  const measurements = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth, document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth
  }));
  assert.ok(Math.max(measurements.document, measurements.body) <= measurements.viewport,
    'Horizontal overflow: ' + JSON.stringify(measurements));
  const overlaps = await page.evaluate(() => {
    const groups = [
      '.masthead .signature, .menu-toggle, .site-nav a',
      '#hero-date, #hero-names, #hero-subtitle, .hero-copy .btn',
      '.gallery-heading h1, .gallery-dateline', '#album-filters button, #photo-count', '#photo-grid a.photo-link'
    ];
    const issues = [];
    for (const selector of groups) {
      const boxes = [...document.querySelectorAll(selector)].map(el => ({
        rect: el.getBoundingClientRect(), name: el.textContent.trim() || el.querySelector('img')?.alt || el.tagName
      })).filter(({ rect }) => rect.width && rect.height);
      for (let i = 0; i < boxes.length; i++) {
        const { rect: a, name } = boxes[i];
        if (a.x < -1 || a.right > document.documentElement.clientWidth + 1) issues.push('Outside: ' + name);
        for (const { rect: b, name: other } of boxes.slice(i + 1)) {
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) issues.push(name + ' / ' + other);
        }
      }
    }
    return issues;
  });
  assert.deepEqual(overlaps, [], 'Overlapping or clipped primary text and controls');
}

async function suite(browser, channel, server, prefix, data, files) {
  const base = server.base;
  const shots = channel === channels[0] && prefix === '/Wedding-Memories/';
  // Only the archive video's watch link carries the synthetic access parameter in the input.
  const mockedPlayers = {
    '#film-content': data.videos.film.embedUrl + '?autoplay=true',
    '#videos-content': data.videos.videos[0].embedUrl + '?p=qa-fixture&autoplay=true'
  };

  async function scenario(name, options, run) {
    if (selectedCheck && !selectedCheck.test(name)) return;
    const log = { browser: channel, basePath: prefix, check: name };
    const ctx = await browser.newContext({
      viewport: { width: options.width || 1024, height: options.height || 860 },
      hasTouch: options.touch || false, isMobile: options.touch || false, deviceScaleFactor: 1,
      reducedMotion: 'reduce', locale: 'ru-RU', timezoneId: options.timezone || 'Europe/Samara'
    });
    const failures = [], observedRequests = [];
    // An endpoint injected by local security software can be identified explicitly by the operator.
    // Keep blocking it like all third-party traffic, without attributing its error to the site.
    const environmentOrigins = (process.env.WM_TEST_INJECTED_ORIGIN || '').split(',').map(origin => origin.trim()).filter(Boolean);
    const injected = url => environmentOrigins.some(origin => url.startsWith(origin + '/'));
    const catalog = options.catalog || {};
    const failuresAllowed = options.faults || {};
    // RUTUBE documents autoplay=true after explicit user activation. Intercept exact URLs only.
    const embedUrls = Object.values(mockedPlayers);
    const expected404 = new Set((options.missingDocuments || []).map(relative => base + relative));
    const allowedFault = url => expected404.has(url) || Object.entries(failuresAllowed).some(([suffix, mode]) =>
      mode === '404' && url.endsWith(suffix));
    await ctx.route('**/*', async route => {
      const url = route.request().url();
      if (injected(url)) return route.abort('blockedbyclient');
      observedRequests.push(url);
      if (options.mockPlayer && embedUrls.includes(url)) {
        return route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html lang="ru"><title>Имитация плеера</title><p>Локальная имитация плеера</p></html>' });
      }
      if (!url.startsWith(base)) {
        failures.push('Unexpected or external request: ' + url);
        return route.abort('blockedbyclient');
      }
      const relative = new URL(url).pathname.slice(prefix.length);
      if (failuresAllowed[relative] === '404') return route.fulfill({ status: 404, body: 'Missing fixture' });
      if (failuresAllowed[relative] === 'invalid') return route.fulfill({ contentType: 'application/json', body: 'broken {' });
      const match = /^data\/(\w+)\.json$/.exec(relative);
      if (match && Object.hasOwn(catalog, match[1])) return route.fulfill({ json: catalog[match[1]] });
      return route.continue();
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', err => failures.push('Page error: ' + err.message));
    page.on('console', msg => {
      if (!['warning', 'error'].includes(msg.type())) return;
      if (injected(msg.location().url)) return;
      if (allowedFault(msg.location().url) && /404/.test(msg.text())) return;
      failures.push('Console ' + msg.type() + ': ' + msg.text() + ' ' + msg.location().url);
    });
    page.on('response', res => {
      if (res.status() >= 400 && !allowedFault(res.url())) failures.push('HTTP ' + res.status() + ' ' + res.url());
    });
    try {
      const details = await run(page, observedRequests, ctx);
      assert.deepEqual(failures, [], 'Browser/network errors');
      Object.assign(log, { passed: true }, details ? { details } : {});
      console.log('PASS', channel, prefix, name);
      if (selectedCheck && details) console.log(details);
    } catch (error) {
      log.passed = false;
      log.error = error.message;
      if (failures.length) log.browserErrors = failures;
      console.error('FAIL', channel, prefix, name, String(error.stack).slice(0, 1300));
    } finally {
      results.push(log);
      await ctx.close();
    }
  }

  for (const width of widths) {
    const mobile = width === 390;
    const empty = {site: {...data.site, downloads: [], previewPhotoIds: []}, albums: [], photos: [], timeline: [], videos: {film: null, videos: []}};
    await scenario('Empty fixtures, links and layout at ' + width,
      { width, height: width <= 390 ? 844 : 900, touch: mobile, catalog: empty }, async page => {
        await open(page, base);
        assert.match(await page.locator('#hero-names').innerText(), /Виталий\s*&\s*Дарья/);
        assert.match(await page.locator('#hero-date').innerText(), /11 сентября 2026/i);
        assert.match(await page.locator('#hero-subtitle').innerText(), /Самые дорогие моменты нашего свадебного дня/);
        assert.equal(await page.locator('iframe').count(), 0);
        for (const id of ['film-content', 'timeline-content', 'preview-content', 'videos-content', 'downloads-content']) {
          await visitSection(page, '#' + id);
          assert.ok((await page.locator('#' + id).innerText()).trim(), 'Missing empty state #' + id);
        }
        assert.equal(await page.locator('#downloads-content a').count(), 0);
        assert.equal(await page.locator('#film-content iframe, #film-content .video-play').count(), 0);
        assert.equal(await page.locator('#videos-content iframe, #videos-content .video-play').count(), 0);
        assert.ok(await page.locator('footer a[href="https://isolone.github.io/Wedding-Invitation/"]').count());
        await noOverflow(page);
        const homeLinks = await checkLinks(page, base);
        if (shots && [390, 1440].includes(width)) await screen(page, 'home-' + (mobile ? 'mobile' : 'desktop'));
        const hero = page.getByRole('link', { name: 'Смотреть фильм', exact: true }).first();
        await hero.click();
        assert.equal(new URL(page.url()).hash, '#film');
        await page.locator('.hero-copy').getByRole('link', { name: /Фотографии/i }).click();
        await page.waitForLoadState('networkidle');
        assert.equal(new URL(page.url()).pathname, new URL(base + 'gallery.html').pathname);
        await noOverflow(page);
        assert.equal(new URL(page.url()).searchParams.get('view'), 'albums');
        await page.locator('#photos-mode').click();
        await page.waitForLoadState('networkidle');
        const galleryLinks = await checkLinks(page, base);
        assert.equal(await page.locator('#photo-grid .photo-link').count(), 0);
        assert.match(await page.locator('#photo-count').innerText(), /0/);
        assert.ok(await page.locator('#gallery-empty').isVisible());
        assert.ok((await page.locator('#gallery-empty').innerText()).trim(), 'No gallery empty state');
        if (shots && [390, 1440].includes(width)) await screen(page, 'gallery-empty-' + (mobile ? 'mobile' : 'desktop'));
        return { width, homeLinks, galleryLinks };
      });
    await scenario('Filled gallery and home layout at ' + width, { width, height: width <= 390 ? 844 : 900, touch: mobile, catalog: data },
      async page => {
        await open(page, base + 'gallery.html');
        assert.equal(await page.locator('#photo-grid a.photo-link').count(), data.photos.length);
        await noOverflow(page);
        if (shots && [390, 1440].includes(width)) await screen(page, 'gallery-fixture-' + (mobile ? 'mobile' : 'desktop'));
        await open(page, base);
        await noOverflow(page);
        return { width, uniquePhotos: data.photos.length };
      });
  }
  const missingPath = 'lost/nested/unknown-page.html';
  await scenario('404 page links and nested navigation', { missingDocuments: [missingPath] }, async page => {
    const response = await page.goto(base + missingPath);
    assert.equal(response.status(), 404);
    assert.match(response.headers()['content-type'], /text\/html/);
    assert.equal(await page.locator('h1').innerText(), 'Страница не найдена');
    const localLinks = await checkLinks(page, base);
    const home = page.getByRole('link', { name: /На главную/i });
    assert.equal(await home.evaluate(el => el.href), base + 'index.html');
    await home.click();
    await page.waitForLoadState('networkidle');
    assert.equal(page.url(), base + 'index.html');
    assert.ok(await page.locator('#hero-names').isVisible());
    const missingAsset = await page.request.get(base + 'assets/images/absent-test-file.jpg', {
      headers: { Accept: 'image/*' }
    });
    assert.equal(missingAsset.status(), 404);
    assert.match(missingAsset.headers()['content-type'], /text\/plain/);
    return { checkedLocalLinks: localLinks, missingDocument: response.status(), missingAsset: missingAsset.status() };
  });
  await scenario('Desktop section navigation', { width: 1440 }, async page => {
    await open(page, base);
    for (const section of ['film', 'story', 'videos', 'downloads', 'home']) {
      await page.locator('.site-nav a[href="#' + section + '"]').click();
      assert.equal(new URL(page.url()).hash, '#' + section);
      const rect = await page.locator('#' + section).boundingBox();
      assert.ok(rect.y < 860 && rect.y + rect.height > 0, 'Section out of view: ' + section);
    }
    await page.locator('.site-nav a[href="gallery.html?view=albums"]').click();
    assert.equal(new URL(page.url()).searchParams.get('view'), 'albums');
  });
  await scenario('Mobile keyboard navigation', { width: 390, touch: true }, async page => {
    for (const name of ['', 'gallery.html']) {
      await open(page, base + name);
      const toggle = page.locator('header button[aria-expanded]').first();
      const navId = await toggle.getAttribute('aria-controls');
      assert.ok(navId);
      const nav = page.locator('#' + navId);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      await toggle.focus();
      await page.keyboard.press('Enter');
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      assert.equal(await nav.isVisible(), true);
      await page.keyboard.press('Escape');
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      assert.ok(await toggle.evaluate(el => el === document.activeElement));
      assert.ok(await toggle.evaluate(el => {
        const style = getComputedStyle(el);
        return (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none';
      }), 'Menu keyboard focus indicator');
      await toggle.click();
      const link = nav.getByRole('link', { name: 'История', exact: true });
      await link.click();
      assert.equal(new URL(page.url()).hash, '#story');
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    }
  });
  await scenario('Home selection, timeline, and original links', { catalog: data }, async (page, requests) => {
    await open(page, base);
    await visitSection(page, '#photos');
    const preview = page.locator('#preview-content img');
    await preview.first().waitFor();
    assert.equal(await preview.count(), data.site.previewPhotoIds.length);
    const selected = await preview.evaluateAll(items => items.map(item => item.src));
    assert.deepEqual(new Set(selected), new Set(data.photos.slice(0, 8).map(p => base + p.thumb)));
    const full = new Set(data.photos.map(p => base + p.src));
    assert.ok(!requests.some(url => full.has(url)), 'Home fetched full gallery assets');
    await visitSection(page, '#story');
    const story = page.locator('#timeline-content');
    await story.locator('a').first().waitFor();
    for (const text of ['Тестовая запись', 'Проверка хронологии', '12:30']) assert.ok((await story.innerText()).includes(text));
    assert.equal(await story.locator('img').count(), 1);
    const album = new URL(await story.locator('a').first().getAttribute('href'), base);
    assert.equal(album.searchParams.get('album'), 'line');
    await visitSection(page, '#downloads');
    const downloads = page.locator('#downloads-content a');
    assert.equal(await downloads.count(), 2);
    const external = downloads.locator('xpath=self::a[starts-with(@href,"https:")]');
    assert.equal(await external.getAttribute('download'), null);
    assert.equal(await external.getAttribute('href'), data.site.downloads[1].url);
    await story.locator('a').first().click();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('#photo-grid .photo-link').count(), 5);
  });
  const guestFolder = { ...data.site.downloads[1], originalBytes: 1000000000 };
  const guestPhotos = data.photos.map((photo, index) => index < 3
    ? { ...photo, originalName: 'Кадр ' + index + '.JPG', protected: index === 2 }
    : photo);
  const guestSite = { ...data.site, downloads: [guestFolder] };
  await scenario('Guest original count follows the photo catalogue', {
    catalog: { ...data, site: guestSite, photos: guestPhotos }
  }, async page => {
    await open(page, base);
    await visitSection(page, '#downloads');
    assert.match(await page.locator('#downloads-content').innerText(), /2 оригинала · 1 ГБ/);
  });
  const cover = data.photos[1];
  const coverSite = { ...data.site, cover: { src: cover.src, alt: cover.alt, width: cover.width, height: cover.height } };
  await scenario('Configured cover and selected-photo deep link', { catalog: { ...data, site: coverSite } }, async page => {
    await open(page, base);
    const img = page.locator('#hero-cover');
    assert.ok(await img.isVisible());
    await img.evaluate(image => image.decode());
    assert.equal(await img.evaluate(image => image.currentSrc), base + cover.src);
    assert.equal(Number(await img.getAttribute('width')), cover.width);
    assert.equal(await img.getAttribute('alt'), cover.alt);
    await visitSection(page, '#photos');
    await page.locator('#preview-content a').nth(3).click();
    await page.waitForLoadState('networkidle');
    const id = data.photos[3].id;
    assert.equal(new URL(page.url()).hash, '#' + id);
    assert.ok(await page.locator('[data-photo-id="' + id + '"]').evaluate(el => el === document.activeElement));
  });
  await scenario('Album filters, viewer, keyboard, zoom, focus, scroll, originals', { catalog: data },
    page => checkGallery(page, base, data, open, files));
  await scenario('Touch swipe and pinch', { width: 390, height: 844, touch: true, catalog: data },
    (page, _, ctx) => checkTouch(page, base, ctx, open));
  for (const width of [320, 1024]) {
    await scenario('RUTUBE facade and local player at ' + width, { width, catalog: data, mockPlayer: true },
      async (page, requests) => {
        await open(page, base);
        assert.equal(await page.locator('iframe').count(), 0);
        assert.ok(!requests.some(url => url.startsWith('https://rutube.ru/')));
        for (const [section, config] of [['#film-content', data.videos.film], ['#videos-content', data.videos.videos[0]]]) {
          const block = page.locator(section);
          await visitSection(page, section);
          const link = block.locator('a[href="' + config.watchUrl + '"]');
          await link.waitFor();
          const play = block.locator('.video-play');
          // Finish scrolling out of the focused cross-origin frame before delivering the next pointer input.
          await play.scrollIntoViewIfNeeded();
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          await play.click();
          const frame = block.locator('iframe');
          await frame.waitFor();
          assert.ok(await frame.getAttribute('title'));
          assert.notEqual(await frame.getAttribute('allowfullscreen'), null);
          assert.ok(await frame.getAttribute('allow'));
          assert.equal(await frame.getAttribute('src'), mockedPlayers[section]);
          const { width: w, height: h } = await frame.boundingBox();
          assert.ok(w >= 319.9 && h >= 179.9, 'Iframe below RUTUBE minimum');
          assert.ok(Math.abs(w / h - 16 / 9) < 0.025);
          await frame.contentFrame().getByText('Локальная имитация плеера').waitFor();
          assert.equal(await page.locator('iframe').count(), 1);
          await block.locator('.video-close').click();
          await frame.waitFor({state:'detached'});
        }
        await noOverflow(page);
        return { mockedFrameRequests: requests.filter(url => url.startsWith('https://rutube.ru/')).length };
      });
  }
  await scenario('Samara midnight from a Los Angeles client', { timezone: 'America/Los_Angeles' }, async page => {
    await page.clock.install({ time: new Date('2026-09-11T19:59:58Z') });
    await page.clock.pauseAt(new Date('2026-09-11T19:59:59Z'));
    await open(page, base);
    const count = page.locator('#family-count');
    const atWedding = await count.innerText();
    assert.ok(/\b0\b|сегодня|день свадьбы/i.test(atWedding), atWedding);
    await page.clock.fastForward(65000);
    const afterMidnight = await count.innerText();
    assert.match(afterMidnight, /\b1\b/);
    return { atWedding, afterMidnight };
  });
  await scenario('Future wedding date', {}, async page => {
    await page.clock.install({ time: new Date('2026-09-01T10:00:00Z') });
    await open(page, base);
    const content = await page.locator('#family-count').innerText();
    assert.match(content, /До свадьбы 10 дней/i);
    return { content };
  });
  for (const fault of ['invalid', '404']) {
    for (const [key, documentName, selector] of [
      ['photos', 'gallery.html', '#gallery-status'], ['albums', 'gallery.html', '#gallery-status'],
      ['timeline', '', '#timeline-content'], ['videos', '', '#film-content'], ['site', '', '#hero-names']
    ]) {
      await scenario(key + '.json ' + fault, { catalog: data, faults: { ['data/' + key + '.json']: fault } },
        async page => {
          await open(page, base + documentName);
          assert.ok((await page.locator('h1').innerText()).trim(), 'Page headings disappeared');
          await visitSection(page, selector);
          const status = (await page.locator(selector).innerText()).trim();
          if (key !== 'albums') assert.ok(status, 'Missing fallback for ' + key);
          if (key === 'albums') assert.ok(status || await page.locator('#photo-grid .photo-link').count() === data.photos.length);
          if (key === 'photos') assert.equal(await page.locator('#photo-grid .photo-link').count(), 0);
          if (key === 'videos') assert.equal(await page.locator('iframe').count(), 0);
          return { displayed: status.slice(0, 190) };
        });
    }
  }
  await scenario('Missing thumbnail and full-size image', {
    catalog: data, faults: { [data.photos[0].thumb]: '404', [data.photos[0].src]: '404' }
  }, async page => {
    await open(page, base + 'gallery.html');
    const first = page.locator('#photo-grid .photo-link').first();
    await first.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => {
      const a = document.querySelector('#photo-grid .photo-link');
      return /недоступ|не загруз|нет изображ/i.test(a?.parentElement?.textContent || '');
    });
    await first.click();
    await page.locator('.pswp__error-msg').waitFor();
    assert.ok((await page.locator('.pswp__error-msg').first().innerText()).trim());
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    await page.locator('.pswp').waitFor({ state: 'detached' });
  });
}

async function main() {
  await fs.mkdir(screens, { recursive: true });
  const files = new Map();
  const servers = [await serve('/', files), await serve('/Wedding-Memories/', files)];
  try {
    const site = JSON.parse(await fs.readFile(path.join(docs, 'data/site.json'), 'utf8'));
    const data = catalogues(site);
    for (const channel of channels) {
      const browser = await chromium.launch({ channel, headless: true });
      try {
        versions[channel] = browser.version();
        if (!files.size) for (const [name, bytes] of await makeImages(browser, data.photos)) files.set(name, bytes);
        for (const server of servers) {
          await suite(browser, channel, server, new URL(server.base).pathname, data, files);
        }
      } finally {
        await browser.close();
      }
    }
  } finally {
    await Promise.all(servers.map(server => server.close()));
    const report = { finishedUtc: new Date().toISOString(), node: process.version, browsers: versions,
      playwright: require('playwright/package.json').version, passed: results.filter(r => r.passed).length,
      failed: results.filter(r => !r.passed).length, cases: results };
    if (!selectedCheck) await fs.writeFile(path.join(evidence, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(report.passed + ' passed, ' + report.failed + ' failed.');
    if (report.failed) process.exitCode = 1;
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
