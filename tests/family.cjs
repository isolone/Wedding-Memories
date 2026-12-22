'use strict';
// Browser regression checks. Transport is intercepted locally, no real feedback is sent.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium, devices } = require('playwright');
const { serve, docs } = require('./host.cjs');
const albums = require('../docs/data/albums.json');
const photos = require('../docs/data/photos.json');
const compare = require('../docs/data/compare.json').photos;
const fake = 'https://script.google.com/macros/s/test/exec';
const js = fs.readFileSync(docs + '/assets/js/delivery.js','utf8').replace(/const endpoint = .*?;/,"const endpoint = '" + fake + "';");
assert.equal(new Set(photos.map(r=>r.id)).size,739);
assert.equal(photos.filter(r=>r.extended).length,50);
assert.equal(new Set(photos.map(r=>r.frame).filter(Number.isInteger)).size,719);
for(const n of [538,539,540,722,723,724,766]) {
  const row=photos.find(r=>r.frame===n);
  assert(row.albumIds.includes('congratulations') && row.albumIds.includes('reception'));
}
assert.equal(compare.length,670);
for(const c of compare) {
  const id = c.key.startsWith('extra-') ? c.key : 'photo-'+c.key;
  assert.equal(photos.find(r=>r.id===id).frame,c.n);
}
const shots = process.env.WM_SHOTS;
async function check(browser, device, prefix) {
  const server = await serve(prefix,new Map([['assets/js/delivery.js',js]]));
  const options = device==='Desktop' ? {viewport:{width:1366,height:850}} :
    device==='Small' ? {...devices['iPhone SE'],viewport:{width:320,height:568}} : devices[device];
  const p = await browser.newPage(options);
  const errors = [], sent = [], loads = [];
  p.setDefaultTimeout(7500);
  p.on('pageerror', e=>errors.push(e.message));
  p.on('response', r=>{if(r.status()>=400) errors.push(r.url()); if(r.url().includes('/thumbs/')) loads.push(r.url());});
  const go = path=>p.goto(server.base+path,{waitUntil:'domcontentloaded'});
  const shot = async name=>{ if (shots) await p.screenshot({path:shots+'/'+device+'-'+name+'.jpg',quality:80,scale:'css'}); };
  let fail = true;
  await p.route('https://rutube.ru/**',r=>r.fulfill({contentType:'text/html',body:'<p>Test player</p>'}));
  await p.route(fake,async r=>{
    const body = r.request().postDataJSON();
    sent.push(body.rows);
    await r.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{ok:true,keys:fail?['unconfirmed']:body.rows.map(row=>row.key)}});
  });
  const click = q=>p.locator(q).first().click();
  const wait = q=>p.locator(q).first().waitFor();
  const noOverflow = async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1 &&
    [...document.querySelectorAll('dialog[open]')].every(d=>d.scrollWidth<=d.clientWidth+1)));
  try {
    let start=Date.now();
    await go('gallery.html');
    await wait('#photo-grid[aria-busy=false] .photo-link');
    assert.equal(await p.locator('#photo-grid a').count(),photos.length);
    await noOverflow();
    console.log(device, prefix, 'grid ms',Date.now()-start,'thumbnails',loads.length);
    assert(loads.length<100);
    await go('gallery.html?view=albums');
    await wait('#album-index a');
    assert.equal(await p.locator('#album-index a').count(),albums.length);
    for(const album of device==='Desktop'?albums:albums.slice(-1)) {
      await go('gallery.html?album='+album.id);
      await wait('#photo-grid[aria-busy=false] .photo-link');
      assert.equal(await p.locator('#photo-grid a').count(),photos.filter(r=>r.albumIds.includes(album.id)).length);
    }
    const open='gallery.html?open=1#photo-1324';
    await go(open);
    await wait('.suggest');
    await p.waitForFunction(()=>document.querySelector('.pswp__item[aria-hidden="false"] img:not(.pswp__img--placeholder)')?.naturalWidth ||
      [...document.querySelectorAll('.pswp__img:not(.pswp__img--placeholder)')].some(i=>i.naturalWidth>0));
    await shot('photo');
    await noOverflow();
    assert.match(await p.innerText('.pswp__photo-caption'),/324 · photo-1324/);
    if(device==='Desktop'){
      await click('.pswp__button--zoom');
      await wait('.pswp--zoomed-in');
      await click('.pswp__button--zoom');
      await p.keyboard.press('ArrowRight');
      await wait('.pswp__photo-caption:has-text("325 · photo-1325")');
      await p.keyboard.press('ArrowLeft');
      await wait('.pswp__photo-caption:has-text("324 · photo-1324")');
    }
    if (device==='Desktop') await click('.suggest');
    else await p.locator('.suggest').tap();
    await noOverflow();
    await shot('form');
    if (device!=='Desktop') {
      const session = await p.context().newCDPSession(p);
      const {width,height}=p.viewportSize();
      for (const fraction of [.78,.68,.58,.48,.38,.28,.18,0]) {
        await session.send('Input.dispatchTouchEvent', {
          type:fraction===.78?'touchStart':fraction?'touchMove':'touchEnd',
          touchPoints:fraction?[{x:width/2,y:height*fraction,id:1}]:[]
        });
        await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
      }
      assert(await p.locator('.letter').evaluate(el=>el.scrollTop>0),'touch scroll failed');
      await session.detach();
    }
    await click('.letter summary');
    assert.equal(await p.locator('.letter li').count(),11);
    await click('.letter summary');
    await p.fill('.letter-label input','Тест');
    await click('.letter-options input');
    await p.locator('.letter-options input').nth(3).check();
    await p.fill('.letter-label textarea','Проверка черновика');
    await p.keyboard.press('ArrowRight');
    assert(p.url().endsWith('#photo-1324'));
    await p.reload();
    await wait('#photo-1324');
    await click('#photo-1324');
    await click('.suggest');
    assert.equal(await p.inputValue('.letter-label textarea'),'Проверка черновика');
    assert.equal(await p.locator('.letter-options input:checked').count(),2);
    await click('.letter-submit');
    await wait('.letter-other[open] textarea');
    assert.match(await p.innerText('.letter-status'),/Нет подтверждения/);
    assert.match(await p.inputValue('.letter-other textarea'),/open=1#photo-1324/);
    assert.match(await p.getAttribute('.letter-other a[target]','href'),/^https:\/\/t.me\/share/);
    assert.match(await p.getAttribute('.letter-other a[download]','href'),/^blob:/);
    fail=false;
    await click('.letter-submit');
    await wait('.letter-status:has-text("подтверждено")');
    assert.equal(sent[0][0].key,sent[1][0].key);
    assert.equal(sent[0][0].id,'photo-1324');
    await click('.letter-head button');
    await click('.pswp__button--close');
    await go('gallery.html?open=1#photo-1722');
    await click('.suggest');
    await p.fill('.letter-label textarea','Проверка нового кадра');
    await click('.letter-submit');
    await wait('.letter-status:has-text("подтверждено")');
    const entry = sent.at(-1)[0];
    assert.equal(entry.type,'general');
    assert.equal(entry.id,'');
    assert.equal(entry.photoId,'photo-1722');
    assert.equal(entry.text,'Кадр 722 · photo-1722\n'+server.base+'gallery.html?open=1#photo-1722\nПроверка нового кадра');
    await click('.letter-head button');
    await click('.pswp__button--close');
    await go('index.html#feedback');
    await wait('[data-letter]');
    await noOverflow();
    await shot('home');
    await click('[data-letter]');
    assert.equal(await p.inputValue('.letter-label input'),'Тест');
    await click('.letter-options label');
    await click('.letter-submit');
    await wait('.letter-status:has-text("подтверждено")');
    assert.equal(sent.at(-1)[0].type,'general');
    await click('.letter-head button');
    for (const id of ['videos','film']) {
      await p.locator('#'+id).scrollIntoViewIfNeeded();
      await wait('#'+id+' .video-card');
    }
    assert.equal(await p.locator('.video-card').count(),13);
    assert.equal(await p.locator('iframe').count(),0);
    if(device==='Desktop') {
      await click('#film .video-play');
      await wait('.video-dialog iframe');
      await click('.video-close');
    }
    assert.equal(await p.locator('a[href*="disk.yandex"]:not([data-archive]), a[href*="compare.html"], a[download$=".webp"]').count(),0);
    await p.evaluate(()=>localStorage.setItem('wm-family-v1/324',JSON.stringify({vote:'before',note:'Прежняя запись'})));
    await go('compare.html#324');
    await wait('#after img');
    assert.match(await p.getAttribute('#after img','src'),/compare-final\/photos\/1324/);
    assert.equal(await p.inputValue('#note'),'Прежняя запись');
    await p.locator('#divider').press('ArrowRight');
    assert.equal(await p.getAttribute('#divider','aria-valuenow'),'54');
    await click('[data-mode=before]');
    assert.equal(await p.locator('#after').isVisible(),false);
    await click('[data-mode=after]');
    await click('#faces button');
    await wait('#after img[src*="compare-final/large/1324"]');
    await click('#fit');
    await click('[data-mode=split]');
    await click('#next');
    await wait('#after img[src*="1325"]');
    await click('[data-vote=after]');
    await click('#results');
    await click('#deliver');
    await wait('#receipt:has-text("подтверждено")');
    assert.deepEqual(sent.at(-1).map(r=>r.id),['photo-1324','photo-1325']);
    assert.equal(sent.at(-1)[0].text,'Прежняя запись');
    await p.reload();
    await wait('#after img');
    assert.equal(await p.innerText('#total'),'2');
    assert.deepEqual(errors,[]);
    console.log(device, 'ok');
  } catch(e) { await shot('failure'); console.log(device,errors,sent.length,p.url());throw e; }
  finally {await p.close();await server.close();}
}
(async()=>{
  const browser=await chromium.launch({channel:process.env.WM_BROWSER||'chrome',headless:true,args:['--disable-gpu','--disable-background-networking']});
  try {
    for(const device of process.argv.length>2?process.argv.slice(2):['Desktop','Pixel 7','iPhone 13','Small'])
      await check(browser,device,device==='Small'||device==='Pixel 7'?'/':'/Wedding-Memories/');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
