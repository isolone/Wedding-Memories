import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

test('gallery opening frame and responsive image sources match the released catalogue', async () => {
  const docs = new URL('../docs/', import.meta.url);
  const [html, raw] = await Promise.all(['gallery.html', 'data/photos.json'].map(file =>
    readFile(new URL(file, docs), 'utf8')));
  const first = JSON.parse(raw)[0];
  const template = html.match(/<template id="initial-photo">([\s\S]*?)<\/template>/)[1];
  function attributes(tag) {
    return Object.fromEntries([...template.match(new RegExp('<' + tag + ' ([^>]+)>'))[1]
      .matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value.replaceAll('&amp;', '&').replaceAll('&quot;', '"')]));
  }
  const link = attributes('a');
  const img = attributes('img');
  assert.equal(first.id, link.id);
  assert.equal(link['data-photo-id'], first.id);
  assert.equal(link['aria-label'], 'Открыть фотографию — ' + first.alt);
  assert.equal(link.href, first.src);
  assert.equal(img.alt, first.alt);
  assert.equal(img.src, first.thumb);
  for (const axis of ['width', 'height']) {
    assert.equal(Number(link['data-pswp-' + axis]), first[axis]);
    assert.equal(Number(img[axis]), first[axis]);
  }
  assert.equal(img.fetchpriority, 'high');
  const choices = img.srcset.split(',').map(part => part.trim().split(/\s+/));
  assert.deepEqual(choices.at(-1), [first.thumb, '427w']);
  assert.ok(img.sizes);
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
