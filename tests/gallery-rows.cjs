'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { serve } = require('./host.cjs');
const photos = require('../docs/data/photos.json');
const albums = require('../docs/data/albums.json');

const viewports = [
  ...[320,360,375,390,414,430,560,561,600,710,760,761,768,1024,1280,1440,1920,2560]
    .map(width => [width, width <= 768 ? 844 : 900]),
  [667,375], [844,390]
];

async function checkOpeningPair(page, base) {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const waitForCatalog = async route => { await gate; await route.continue(); };
  await page.route('**/data/photos.json', waitForCatalog);
  try {
    await page.setViewportSize({width:390,height:844});
    await page.goto(base + 'gallery.html', {waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('#photo-grid img')];
      return imgs.length === 2 && imgs.every(img => img.complete && img.naturalWidth > 0);
    });
    const opening = await page.evaluate(async () => {
      await document.fonts.ready;
      window.openingFrames = [...document.querySelectorAll('#photo-grid a')];
      return window.openingFrames.map(a => ({id:a.id,y:a.getBoundingClientRect().y}));
    });
    assert.deepEqual(opening.map(item => item.id), photos.slice(0,2).map(row => row.id));
    release();
    await page.locator('#photo-grid[aria-busy="false"]').waitFor();
    const settled = await page.evaluate(() => window.openingFrames.map(a => ({
      sameNode: document.getElementById(a.id) === a, y:a.getBoundingClientRect().y,
      requests:performance.getEntriesByName(a.querySelector('img').currentSrc).length,
    })));
    settled.forEach((frame, i) => {
      assert.equal(frame.sameNode,true);
      assert.equal(frame.requests,1);
      assert.ok(Math.abs(frame.y - opening[i].y) <= 1, 'Opening frame moved after catalog arrived');
    });
  } finally {
    release();
    await page.unroute('**/data/photos.json', waitForCatalog);
  }
}

async function measure(page) {
  return page.locator('#photo-grid').evaluate(async grid => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const bounds = grid.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(grid).gap);
    let looseEdge = 0, uneven = 0, wrongGap = 0, ratioError = 0;
    const ids = [], rows = [];
    for (const link of grid.children) {
      const r = link.getBoundingClientRect(), img = link.querySelector('img');
      ids.push(link.dataset.photoId);
      ratioError = Math.max(ratioError, Math.abs(r.height - r.width * Number(img.getAttribute('height')) / Number(img.getAttribute('width'))));
      let row = rows.at(-1);
      if (!row || Math.abs(r.y - row.y) > 1) {
        if (row) {
          looseEdge = Math.max(looseEdge, Math.abs(bounds.right - row.right));
          wrongGap = Math.max(wrongGap, Math.abs(r.y - row.y - row.height - gap));
        }
        row = {y:r.y, height:r.height, right:r.right, count:0};
        rows.push(row);
        wrongGap = Math.max(wrongGap, Math.abs(r.left - bounds.left));
      } else {
        uneven = Math.max(uneven, Math.abs(r.height - row.height));
        wrongGap = Math.max(wrongGap, Math.abs(r.left - row.right - gap));
      }
      row.right = r.right; row.count++;
    }
    const last = rows.at(-1);
    return {ids, rows:rows.length, pairs:rows.filter(r => r.count === 2).length,
      looseEdge, uneven, wrongGap, ratioError, lastHeight:last?.height, lastCount:last?.count,
      overflow:document.documentElement.scrollWidth - innerWidth };
  });
}

async function run(browser, base) {
  const page = await browser.newPage({reducedMotion:'reduce'});
  const faults = [];
  page.on('pageerror', e => faults.push(e.message));
  const summary = [];
  try {
    await checkOpeningPair(page,base);
    for (const album of [null, ...albums]) {
      const members = photos.filter(p => !album || p.albumIds.includes(album.id));
      const albumName = album?.id || 'all';
      await page.goto(base + 'gallery.html' + (album ? '?album=' + album.id : ''));
      await page.locator('#photo-grid[aria-busy="false"]').waitFor();
      for (const [width,height] of viewports) {
        await page.setViewportSize({width,height});
        const m = await measure(page);
        assert.deepEqual(m.ids, members.map(p => p.id));
        const context = albumName + ' @' + width + ': ' + JSON.stringify({...m,ids:undefined});
        assert.ok(m.looseEdge < 1 && m.uneven < 1 && m.wrongGap < 1.5 && m.ratioError < 1 && m.overflow < 1, context);
        if (width <= 600 || height <= 510) {
          assert.ok(m.pairs / m.rows > 0.8, context);
          if (m.lastCount === 1) assert.ok(m.lastHeight <= 310.5, context);
        } else assert.ok(m.lastHeight <= 325.5, context);
        if (!album && (width === 390 || width === 1440)) summary.push({...m,ids:undefined,width});
      }
    }
    await page.goto(base + 'gallery.html?view=albums');
    const cards = page.locator('#album-index .album-card');
    await cards.first().waitFor();
    assert.equal(await cards.count(),albums.length);
    for (const [i,album] of albums.entries()) {
      const card = cards.nth(i), cover = photos.find(p => p.id === album.coverPhotoId);
      assert.equal(await card.getAttribute('data-album-id'),album.id);
      await card.scrollIntoViewIfNeeded();
      const image = card.locator('img[src]');
      await image.waitFor();
      assert.equal(await image.getAttribute('src'),base + cover.thumb);
      assert.equal(await card.locator('h2').innerText(),album.title);
      assert.equal(parseInt(await card.locator('.count').innerText(),10),photos.filter(p => p.albumIds.includes(album.id)).length);
    }
    await page.goto(base + 'gallery.html#photo-119');
    await page.waitForFunction(() => document.activeElement?.id === 'photo-119');
    assert.equal(new URL(page.url()).searchParams.get('album'),photos.find(p => p.id === 'photo-119').albumIds[0]);
    const protectedIds = photos.filter(row => row.protected).map(row => row.id);
    for (const id of protectedIds) {
      await page.goto(base + 'gallery.html#' + id);
      const link = page.locator('#' + id), item = photos.find(p => p.id === id);
      await link.focus();
      assert.equal(Number(await link.getAttribute('data-pswp-width')),item.maskedLarge ? item.largeWidth : item.width);
      assert.equal(Number(await link.getAttribute('data-pswp-height')),item.maskedLarge ? item.largeHeight : item.height);
      await page.keyboard.press('Enter');
      await page.locator('.pswp__photo-caption .privacy-note').waitFor();
      assert.equal(await page.locator('.pswp__photo-caption .frame-id').innerText(),id);
      assert.ok(!(await page.locator('.pswp__original').isVisible()));
      assert.ok(!(await page.locator('.pswp__photo-caption details').isVisible()));
      await page.keyboard.press('Escape');
      await page.locator('.pswp').waitFor({state:'detached'});
    }
    assert.deepEqual(faults,[]);
    console.log(JSON.stringify({
      layouts:(1+albums.length)*viewports.length, albums:albums.length, protectedFrames:protectedIds.length, summary
    },null,2));
  } finally { await page.close(); }
}

if (require.main === module) (async () => {
  const server = await serve('/Wedding-Memories/');
  try {
    const browser = await chromium.launch({channel:process.env.WM_BROWSER || 'msedge'});
    try { await run(browser,server.base); } finally { await browser.close(); }
  } finally { await server.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });

module.exports = {run};
