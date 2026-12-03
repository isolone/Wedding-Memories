'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { serve } = require('./host.cjs');

const photos = require('../docs/data/photos.json');
const albums = require('../docs/data/albums.json');

// Overlay uses existing WebPs. These synthetic rows never reach the public catalogue.
const first = photos[0];
const firstAlbum = albums[0].id;
const protectedFuture = {
  ...first, id:'photo-1000', protected:true, albumIds:[firstAlbum],
  originalName:'Закрытый кадр.JPG', originalUrl:'https://disk.yandex.ru/d/r5fUaxpLxL5I6Q/not-visible.JPG'
};
const specialName = 'Кадр 1+#.JPG';
const future = {
  ...first, id:'photo-1001', albumIds:[firstAlbum], originalName:specialName,
  originalUrl:'https://disk.yandex.ru/d/r5fUaxpLxL5I6Q/' + encodeURIComponent(specialName)
};
const foreign = photos.find(row => !row.albumIds.includes(firstAlbum));

async function openNumber(page, number) {
  await page.locator('#jump-toggle').click();
  await page.locator('#jump-number').fill(number);
  await page.locator('#jump-number').press('Enter');
}

async function test(browser, base) {
  const page = await browser.newPage({viewport:{width:390,height:844}, reducedMotion:'reduce'});
  const faults = [];
  page.on('pageerror', e => faults.push(e.message));
  try {
    await page.route('**/data/photos.json', route => route.fulfill({json:[
      ...photos, protectedFuture, future, null, {...future, id:'extra-900', src:'https://invalid.example/photo.webp'}
    ]}));
    await page.route('**/data/albums.json', route => route.fulfill({json:[
      {...albums[0], coverPhotoId:foreign.id}, ...albums.slice(1)
    ]}));
    const evidence = process.env.WM_EVIDENCE;
    const screenshots = evidence && path.join(evidence, 'screenshots');
    if (screenshots) await fs.mkdir(screenshots,{recursive:true});
    if (screenshots && process.env.WM_COMPARE_BASELINE === '1') {
      // Render the actual stable script using the same synthetic catalogue to show the regression.
      const original = execFileSync('git',['show','bf202add6c42ddbca11273d953a8d6566b90bc48:docs/assets/js/gallery.js'],{encoding:'utf8'});
      const baseline = route => route.fulfill({contentType:'text/javascript',body:original});
      await page.route('**/assets/js/gallery.js', baseline);
      await page.goto(base + 'gallery.html');
      await page.locator('#photo-grid[aria-busy="false"]').waitFor();
      await openNumber(page, '1000');
      await page.locator('#jump-result').getByText(/не найдена/i).waitFor();
      await page.screenshot({path:path.join(screenshots,'gallery-4-digit-before.png')});
      await page.unroute('**/assets/js/gallery.js',baseline);
    }

    await page.goto(base + 'gallery.html?view=albums');
    assert.equal(await page.locator('.album-card').first().locator('img').getAttribute('src'), base + first.thumb);
    await page.goto(base + 'gallery.html');
    await page.locator('#photo-grid[aria-busy="false"]').waitFor();
    assert.equal(await page.locator('#photo-grid .photo-link').count(), photos.length + 2);

    await openNumber(page, '1000');
    assert.equal(new URL(page.url()).hash,'#photo-1000');
    assert.ok(await page.locator('#photo-1000').evaluate(el => el === document.activeElement));
    if (screenshots) await page.screenshot({path:path.join(screenshots,'gallery-4-digit-after.png')});
    await page.keyboard.press('Enter');
    const viewer = page.getByRole('dialog',{name:'Просмотр фотографий'});
    await viewer.locator('.privacy-note').waitFor();
    assert.equal(await viewer.locator('.frame-id').innerText(),'photo-1000');
    assert.ok(!(await viewer.locator('.pswp__original').isVisible()));
    assert.ok(!(await viewer.locator('details').isVisible()));

    await page.setViewportSize({width:844,height:390});
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.pswp .frame-id')?.textContent === 'photo-1001');
    const details = viewer.locator('details');
    await details.locator('summary').click();
    assert.equal(await details.locator('.original-name').innerText(), specialName);
    await page.evaluate(() => {
      Object.defineProperty(navigator,'clipboard',{value:{writeText(name){window.copiedOriginal=name;return Promise.resolve()}}});
    });
    await details.getByRole('button').click();
    assert.equal(await page.evaluate(() => window.copiedOriginal), specialName);
    await page.keyboard.press('Escape');
    await viewer.waitFor({state:'detached'});
    assert.ok(await page.locator('#photo-1000').evaluate(el => el === document.activeElement));

    for (const [width,height] of [[320,690],[390,844],[844,390],[1440,900]]) {
      await page.setViewportSize({width,height});
      await page.evaluate(() => {document.documentElement.style.fontSize = '200%';});
      await page.locator('#jump-toggle').click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.keyboard.press('Escape');
    }
    assert.deepEqual(faults,[]);
    console.log(JSON.stringify({futureIds:['photo-1000','photo-1001'],protectedOriginalHidden:true,
      filterAndCoverFallback:true,specialName,rotated:true,textZoom:200}));
  } finally { await page.close(); }
}

(async()=>{
  const server = await serve('/Wedding-Memories/');
  const browser = await chromium.launch({channel:process.env.WM_BROWSER || 'msedge'});
  try {await test(browser, server.base);}
  finally {await browser.close();await server.close();}
})().catch(err=>{console.error(err.message);process.exitCode=1;});
