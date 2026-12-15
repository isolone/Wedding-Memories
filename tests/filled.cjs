'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { chromium } = require('playwright');
const { serve } = require('./host.cjs');
const photos = require('../docs/data/photos.json');
const approved = require('./approved-media.json');

async function checkWebDownloads(browser, base) {
  for (const [width, height] of [[1440, 900], [390, 844], [844, 390]]) {
    const mobile = width !== 1440;
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: mobile, hasTouch: mobile, acceptDownloads: true, reducedMotion: 'reduce'
    });
    try {
      for (const id of ['photo-001', ...approved.protectedPhotoIds]) {
        await page.goto(base + 'gallery.html#' + id);
        const tile = page.locator('#' + id);
        await tile.click();
        const viewer = page.getByRole('dialog');
        for (const currentId of id === 'photo-001' ? [id, 'photo-002'] : [id]) {
          if (currentId !== id) await page.keyboard.press('ArrowRight');
          await viewer.locator('.frame-id').filter({ hasText: currentId }).waitFor();
          const record = approved.photos.find(photo => photo.id === currentId);
          const high = !approved.protectedPhotoIds.includes(currentId) && record.large;
          const link = viewer.getByRole('link', { name: /^Скачать (4K|· \d+ px)$/ });
          await link.waitFor({ timeout: 5000 });
          assert.equal(await link.getAttribute('href'), base + (high || record.src));
          const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
          assert.equal(download.suggestedFilename(), currentId + '.webp');
          const bytes = await readFile(await download.path());
          assert.equal(createHash('sha256').update(bytes).digest('hex'), high ? record.largeSha256 : record.srcSha256, currentId);
        }
        const details = viewer.locator('.pswp__photo-caption details');
        if (approved.protectedPhotoIds.includes(id)) {
          assert.ok(!await details.isVisible());
          assert.ok(!await viewer.locator('.pswp__original').isVisible());
        } else {
          await details.locator('summary').click();
          assert.match(await details.innerText(), /может попросить войти в Яндекс ID/i);
        }
      }
      console.log('PASS WebP downloads:', width + '×' + height, base);
    } finally { await page.close(); }
  }
}

async function run(browser, base) {
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://rutube.ru/**', route => route.fulfill({ contentType: 'text/html', body: 'Test player' }));
  try {
    await page.goto(base);
    assert.equal(await page.locator('iframe').count(), 0);
    for (const id of ['film','photos','story','videos','downloads']) {
      const section = page.locator('#' + id);
      await section.scrollIntoViewIfNeeded();
      await section.locator(id === 'photos' || id === 'story' || id === 'downloads' ? 'a' : 'button.video-play').first().waitFor({state:'attached'});
    }
    assert.equal(await page.locator('#preview-content img').count(), 12);
    const events = await page.locator('#timeline-content a').evaluateAll(as => as.map(a => a.href));
    assert.equal(events.length,8);
    assert.match(events[2], /119$/);
    for (const href of events) {
      const u = new URL(href);
      assert.ok(u.searchParams.get('album') && u.hash);
    }
    assert.equal(await page.locator('#downloads-content a').first().getAttribute('href'), 'https://disk.yandex.ru/d/r5fUaxpLxL5I6Q');
    assert.match(await page.locator('#downloads-content').innerText(), /может попросить войти в Яндекс ID/i);
    const play = page.locator('#film .video-play');
    for (const width of [320,360,390,430,560,561,600,710,760,761,768,1024,1280,1440,1920,2560,844]) {
      await page.setViewportSize({width,height:width===844?390:900});
      await play.click();
      const f = page.locator('iframe');
      assert.equal(await f.count(),1);
      const box = await f.boundingBox();
      assert.ok(box.width>=319.9 && box.height>=179.9,JSON.stringify({width,box}));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.locator('.video-close:visible').click();
      await f.waitFor({state:'detached'});
    }
    await page.goto(events[2]);
    await page.waitForFunction(()=>document.querySelector('#photo-grid [data-photo-id="photo-119"]'));
    await page.goto(base+'gallery.html');
    await page.waitForFunction(count => document.querySelectorAll('#photo-grid a').length === count, photos.length);
    for (const width of [320,360,390,430,768,1024,1280,1440,1920,2560,844]) {
      await page.setViewportSize({width,height:width===844?390:844});
      const boxes=await page.locator('#photo-grid a').evaluateAll(as=>as.slice(0,3).map(a=>{const r=a.getBoundingClientRect();return [a.dataset.photoId,r.x,r.y]}));
      assert.equal(boxes[0][0],'photo-001');
      assert.equal(boxes[1][0],'photo-002');
      assert.ok(boxes[1][1]>boxes[0][1] && Math.abs(boxes[0][2]-boxes[1][2])<2);
      if(width===844) assert.ok(boxes[0][2]<390,'Landscape photo row out of view');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    await require('./gallery.cjs').checkReleaseGallery(page,base);
    assert.deepEqual(errors,[]);
  } finally {await page.close();}
}
(async()=>{
  const browser=await chromium.launch({channel:process.env.WM_BROWSER||'msedge'});
  try {
    for(const prefix of ['/','/Wedding-Memories/']){
      const server=await serve(prefix);
      try {
        await checkWebDownloads(browser, server.base);
        await run(browser,server.base);
        console.log('PASS',prefix);
      } finally {await server.close();}
    }
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
