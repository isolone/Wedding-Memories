import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

test('the opening pair matches the catalog and both thumbnails are discoverable before JSON', async () => {
  const docs = new URL('../docs/', import.meta.url);
  const [html, raw] = await Promise.all(['gallery.html', 'data/photos.json'].map(file =>
    readFile(new URL(file, docs), 'utf8')));
  const photos = JSON.parse(raw);
  const template = html.match(/<template id="initial-photos">([\s\S]*?)<\/template>/)[1];
  const anchors = [...template.matchAll(/<a [\s\S]*?<\/a>/g)].map(match => match[0]);
  assert.equal(anchors.length, 2);
  function attributes(anchor, tag) {
    return Object.fromEntries([...anchor.match(new RegExp('<' + tag + ' ([^>]+)>'))[1]
      .matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value.replaceAll('&amp;', '&').replaceAll('&quot;', '"')]));
  }
  for (const [i, anchor] of anchors.entries()) {
    const photo = photos[i], link = attributes(anchor, 'a'), img = attributes(anchor, 'img');
    assert.equal(link.id, photo.id);
    assert.equal(link['data-photo-id'], photo.id);
    assert.equal(link['aria-label'], 'Открыть фотографию — ' + photo.alt);
    assert.equal(link.href, photo.src);
    assert.equal(img.alt, photo.alt);
    assert.equal(img.src, photo.thumb);
    assert.equal(img.loading, 'eager');
    assert.equal(img.fetchpriority, 'high');
    for (const axis of ['width', 'height']) {
      assert.equal(Number(link['data-pswp-' + axis]), photo[axis]);
      assert.equal(Number(img[axis]), photo[axis]);
    }
  }
  const first = attributes(anchors[0], 'img');
  const choices = first.srcset.split(',').map(part => part.trim().split(/\s+/));
  assert.deepEqual(choices.at(-1), [photos[0].thumb, '427w']);
  assert.ok(first.sizes);
  const sizes = await Promise.all(choices.map(async ([file]) => (await stat(new URL(file, docs))).size));
  assert.ok(sizes[0] < sizes.at(-1));
});

test('individual original links correspond to verified files in the approved guest folder', async () => {
  const photos = JSON.parse(await readFile(new URL('../docs/data/photos.json', import.meta.url), 'utf8'));
  const verified = ['photo-001','photo-144','photo-166','photo-182','photo-214','photo-314','photo-315','extra-001'];
  const linked = photos.filter(photo => photo.originalUrl);
  const guestFolder = 'https://disk.yandex.ru/d/r5fUaxpLxL5I6Q';
  assert.deepEqual(new Set(linked.map(photo => photo.id)), new Set(verified));
  for (const photo of linked) {
    assert.ok(photo.originalName);
    assert.equal(photo.originalUrl, guestFolder + '/' + encodeURIComponent(photo.originalName));
  }
});
