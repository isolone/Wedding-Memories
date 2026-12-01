import assert from 'node:assert/strict';
import { access, readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { imageURL, downloadURL } from '../docs/assets/js/catalog.js';
import { calendarDays } from '../docs/assets/js/calendar.js';
import { videoRecord } from '../docs/assets/js/video.js';

const base = 'http://127.0.0.1/Wedding-Memories/index.html';
const id = 'a'.repeat(32);

test('local images remain under the site base', () => {
  assert.equal(imageURL('assets/images/кадр.webp', base), new URL('assets/images/кадр.webp', base).href);
  for (const value of ['../other/cover.jpg', '/root.jpg', 'data:text/plain,frame', 'https://other.invalid/img.jpg']) {
    assert.equal(imageURL(value, base), null);
  }
});

test('shared originals require an approved host and HTTPS', () => {
  const hosts = ['store.example'];
  assert.equal(downloadURL('https://store.example/shared/album', hosts, base), 'https://store.example/shared/album');
  for (const value of ['http://store.example/x', 'https://unknown.example/x', 'https://sub.store.example/x']) {
    assert.equal(downloadURL(value, hosts, base), null);
  }
  assert.equal(downloadURL('assets/originals/day.zip', [], base), new URL('assets/originals/day.zip', base).href);
});

test('film accepts a matching RUTUBE video and rejects other embed hosts', () => {
  const row = { title: 'Проверка', embedUrl: 'https://rutube.ru/play/embed/' + id, watchUrl: 'https://rutube.ru/video/' + id + '/' };
  assert.equal(videoRecord(row, base).watchUrl, row.watchUrl);
  assert.equal(videoRecord({ ...row, embedUrl: 'https://other.invalid/play/embed/' + id }, base).embedUrl, undefined);
  assert.equal(videoRecord({ ...row, embedUrl: '', watchUrl: 'https://other.invalid/watch' }, base), null);
});

test('Samara calendar covers midnight, the wedding day, future and invalid dates', () => {
  const wedding = '2026-09-11';
  assert.equal(calendarDays(wedding, new Date('2026-09-10T19:59:59Z')), -1);
  assert.equal(calendarDays(wedding, new Date('2026-09-10T20:00:00Z')), 0);
  assert.equal(calendarDays(wedding, new Date('2026-09-11T20:00:00Z')), 1);
  assert.equal(calendarDays(wedding, new Date('2026-12-01T10:00:00Z')), 81);
  assert.equal(calendarDays('2026-02-31'), null);
});

test('a link-only RUTUBE video keeps its access parameter on the matching player', () => {
  const row = { title: 'Проверка', embedUrl: 'https://rutube.ru/play/embed/' + id,
    watchUrl: 'https://rutube.ru/video/private/' + id + '/?p=sample' };
  const video = videoRecord(row, base);
  assert.equal(video.embedUrl, row.embedUrl + '/?p=sample');
  assert.equal(video.watchUrl, row.watchUrl);
  const different = videoRecord({ ...row, embedUrl: row.embedUrl.replace(id, 'b'.repeat(32)) }, base);
  assert.equal(new URL(different.embedUrl).search, '');
  assert.equal(new URL(different.watchUrl).search, '');
});

test('public catalogues contain the approved media and valid references', async () => {
  const data = async name => JSON.parse(await readFile(new URL('../docs/data/' + name + '.json', import.meta.url), 'utf8'));
  const [site, albums, photos, events, videos] = await Promise.all(['site','albums','photos','timeline','videos'].map(data));
  const ids = new Set(photos.map(photo => photo.id));
  const albumIds = new Set(albums.map(album => album.id));
  const masked = new Set('036 037 038 039 061 062'.split(' ').map(n => 'photo-' + n));
  assert.equal(photos.length, 338);
  assert.equal(ids.size, photos.length);
  assert.equal(albumIds.size, 7);
  assert.equal(site.cover.id, 'photo-243');
  assert.equal(new Set(site.previewPhotoIds).size, 12);
  for (const id of site.previewPhotoIds) assert.ok(ids.has(id));
  assert.deepEqual(site.allowedDownloadHosts, ['disk.yandex.ru']);
  assert.equal(site.downloads.length, 1);
  assert.equal(site.downloads[0].url, 'https://disk.yandex.ru/d/r5fUaxpLxL5I6Q');
  for (const photo of photos) {
    assert.ok(photo.albumIds.length && photo.albumIds.every(id => albumIds.has(id)));
    assert.ok(photo.alt.trim() && !/^Свадебная фотография №/.test(photo.alt));
    if (masked.has(photo.id)) assert.ok(!photo.originalName && !photo.originalUrl);
    else if (photo.id === 'photo-315') assert.equal(photo.originalName, '320');
    else assert.match(photo.originalName, /^[^/\\]+\.jpg$/i);
    for (const file of [photo.thumb, photo.src]) await access(new URL('../docs/' + file, import.meta.url));
  }
  assert.equal(new Set(photos.map(p => p.originalName).filter(Boolean)).size,332);
  for (const [directory, field] of [['photos','src'], ['thumbs','thumb']]) {
    const expected = new Set(photos.map(photo => photo[field].split('/').pop()));
    if (directory === 'thumbs') expected.add('001-240.webp');
    assert.deepEqual(new Set(await readdir(new URL('../docs/assets/' + directory + '/', import.meta.url))), expected);
  }
  for (const photo of photos.filter(p => p.originalUrl)) {
    assert.equal(photo.originalUrl, site.downloads[0].url + '/' + encodeURIComponent(photo.originalName));
  }
  const titles = [videos.film, ...videos.videos].map(row => row.title);
  assert.equal(new Set(titles).size, titles.length);
  for (const title of ['Свадебный фильм', 'Свадебный клип', 'Первый свадебный танец',
    'Мой кумир', 'Любовь объединяет', 'Love Me', 'Утро невесты', 'Невеста и её подруги', 'Свадебная прогулка с друзьями']) {
    assert.ok(titles.includes(title), 'Missing approved video: ' + title);
  }
  for (const album of albums) assert.ok(ids.has(album.coverPhotoId));
  assert.equal(events.length,8);
  for (const event of events) assert.ok(photos.find(p => p.id === event.photoId).albumIds.includes(event.albumId));
  for (const video of [videos.film, ...videos.videos]) {
    assert.ok(videoRecord(video, base)?.embedUrl);
    await access(new URL('../docs/' + video.poster, import.meta.url));
  }
});

test('all public pages opt out of indexing', async () => {
  const docs = new URL('../docs/', import.meta.url);
  for (const name of (await readdir(docs)).filter(name => name.endsWith('.html'))) {
    const html = await readFile(new URL(name, docs), 'utf8');
    assert.match(html.split('</head>')[0], /<meta name="robots" content="noindex, nofollow">/);
  }
});
