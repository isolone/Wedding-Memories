import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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

test('the initial release contains only approved public metadata', async () => {
  const data = async name => JSON.parse(await readFile(new URL('../docs/data/' + name + '.json', import.meta.url), 'utf8'));
  const site = await data('site');
  assert.equal(site.weddingDate, '2026-09-11');
  assert.deepEqual(site.names, ['Виталий', 'Дарья']);
  assert.equal(site.cover, null);
  for (const key of ['previewPhotoIds', 'allowedDownloadHosts', 'downloads']) assert.deepEqual(site[key], []);
  for (const name of ['albums', 'photos', 'timeline']) assert.deepEqual(await data(name), []);
  assert.deepEqual(await data('videos'), { film: null, videos: [] });
});
