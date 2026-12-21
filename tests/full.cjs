'use strict';
const assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');
const { serve } = require('./host.cjs');
const photos = require('../docs/data/photos.json');
const live = require('../docs/data/full.json');
const label = 'Скачать в максимальном качестве';
const archive = 'https://disk.yandex.ru/d/test-directory';
const fixtures = Object.fromEntries(photos.map(p=>[p.id, archive + '/test/' + p.id + '.jpg']));
async function check(browser, device, base, expected) {
  const {downloadTarget}=await import('../docs/assets/js/full.js');
  const page = await browser.newPage({...(devices[device]||{viewport:device==='Small'?{width:320,height:568}:{width:1400,height:900}}),reducedMotion:'reduce'});
  page.setDefaultTimeout(9000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try {
    await page.goto(base+'index.html');
    await page.waitForSelector('[data-archive][href]');
    const target=expected.parts?.length>1?'download.html':expected.archive;
    assert.equal(await page.locator('[data-archive]').getAttribute('href'), target);
    assert.ok((await page.locator('#feedback').innerText()).includes('до 26 декабря включительно'));
    if(target==='download.html'){
      await page.goto(base+target);
      await page.waitForSelector('#parts a');
      assert.deepEqual(await page.locator('#parts a').evaluateAll(as=>as.map(a=>a.href)),expected.parts.map(p=>p.href));
      assert.equal(await page.locator('#parts li').count(),expected.parts.reduce((n,p)=>n+p.albums.length,0));
      assert.match(await page.locator('#help').innerText(),/745 фотографий/);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      if(device==='iPhone 13'&&process.env.WM_SHOTS)await page.screenshot({path:process.env.WM_SHOTS+'/parts.jpg',quality:90,fullPage:true,scale:'css'});
    }
    for (const id of ['photo-001','photo-1569','photo-1406','photo-1722','photo-1324']) {
      await page.goto(base+'gallery.html?open=1#'+id,{waitUntil:'domcontentloaded'});
      await page.waitForSelector('.pswp__photo-caption .frame-id');
      const link=page.locator('.full-download');
      assert.equal(await link.textContent(),label);
      assert.equal(await link.getAttribute('href'),downloadTarget(expected.files[id]) || null);
      assert.equal(await link.isVisible(),!!expected.files[id]);
      assert.equal(await page.locator('[data-archive]').getAttribute('href'),target);
      assert.equal(await page.locator('a[download$=".webp"]').count(),0);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&
        [...document.querySelectorAll('.web-actions, .pswp__photo-caption, .gallery-actions')].every(e=>e.scrollWidth<=e.clientWidth+1)));
      if(expected.files[id]){
        if(device==='Small'&&id==='photo-1406'&&process.env.WM_SHOTS)
          await page.screenshot({path:process.env.WM_SHOTS+'/release.jpg',quality:85,scale:'css'});
        assert(await link.evaluate(a=>a.getBoundingClientRect().bottom<=innerHeight+1));
      }
      if(id==='photo-001'){
        await page.keyboard.press('ArrowRight');
        await page.locator('.frame-id').filter({hasText:'photo-002'}).waitFor();
        assert.equal(await link.getAttribute('href'),downloadTarget(expected.files['photo-002'])||null);
      }
    }
    assert.deepEqual(errors,[]);
    console.log(device,'OK');
  } finally { await page.close(); }
}
(async()=>{
  const ready=!!live.archive||!!live.parts?.length;
  const data=ready ? live : {parts:[
    {href:archive,albums:['Поздравления и общие фото'],count:218,bytes:5217737804},
    {href:'https://drive.google.com/drive/folders/test',albums:['Портреты и детали','Регистрация брака','Прогулка молодожёнов','Гости на прогулке','Весёлые моменты в парке','Совместные портреты в парке','Банкет и танцы'],count:527,bytes:10737964108}
  ],files:{...fixtures}};
  if(!ready)delete data.files['photo-002'];
  const overlay=new Map([['data/full.json',JSON.stringify(data)]]);
  const server=await serve('/Wedding-Memories/',overlay);
  const browser=await chromium.launch({channel:process.env.WM_BROWSER||'chrome',headless:true});
  try {
    const {publicLink}=await import('../docs/assets/js/full.js');
    assert.equal(new Set(Object.values(fixtures)).size,745);
    for(const url of Object.values(ready?live.files:fixtures)) assert.equal(publicLink(url),url);
    for(const url of ['assets/photos/1569.webp','https://disk.yandex.ru/d/test/569.webp','https://disk.yandex.ru.bad.org/d/key','https://drive.google.com/file/d/test?access_token=secret','javascript:void(0)'])assert.equal(publicLink(url),null);
    for(const device of ['Desktop','Pixel 7','iPhone 13','Small'])await check(browser,device,server.base,data);
  } finally {await browser.close();await server.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
