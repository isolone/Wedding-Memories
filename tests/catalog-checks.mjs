import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { imageURL, downloadURL, photoCatalog } from '../docs/assets/js/catalog.js';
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

test('document protection suppresses originals even when a catalog supplies them', () => {
  const values = ['photo-036', 'photo-1000'].map(id => ({
    id, src: 'assets/photos/001.webp', thumb: 'assets/thumbs/001.webp', width: 10, height: 20,
    alt: 'Документ закрыт', protected: id === 'photo-1000',
    large: 'assets/large/001.webp', largeWidth: 100, largeHeight: 200,
    originalName: 'Кадр.JPG', originalUrl: 'https://store.example/shared/file.jpg'
  }));
  const records = photoCatalog(values, ['store.example'], base);
  for (const record of records.values()) {
    assert.equal(record.protected, true);
    assert.equal(record.large, null);
    assert.equal(record.originalName, null);
    assert.equal(record.originalUrl, null);
  }
  assert.equal(records.size, 1);
  assert.equal(records.has('photo-036'), false);
});

const docs = new URL('../docs/', import.meta.url);
const data = async name => JSON.parse(await readFile(new URL('data/' + name + '.json', docs), 'utf8'));
const approved = JSON.parse(await readFile(new URL('./approved-media.json', import.meta.url), 'utf8'));
const [site, albums, photos, events, videos] = await Promise.all(['site','albums','photos','timeline','videos'].map(data));
const records = [videos.film, ...videos.videos, ...(videos.evening ?? [])];
const albumIds = new Set(albums.map(row => row.id));
const photoById = new Map(photos.map(row => [row.id, row]));
const originalNames = photos.filter(row => row.originalName).map(row => row.originalName);
const originalLinks = photos.filter(row => row.originalUrl);
const requiredProtection = new Set(approved.protectedPhotoIds);
const catalogPhotoId = /^(photo|extra)-\d{3,}$/;
const idFromVideo = url => new URL(url).pathname.split('/').filter(Boolean).at(-1);

test('only published photos have full JPEG links, including in the comparison set', async () => {
  const { files, parts } = await data('full');
  const comparison = await data('compare');
  assert.deepEqual(new Set(Object.keys(files)), new Set(photoById.keys()));
  assert.equal(new Set(Object.values(files)).size, photos.length);
    const assigned = new Set();
    for (const part of parts) {
    const root = new URL(part.href);
      const ids = part.ids ?? Object.keys(files).filter(id => new URL(files[id]).hostname === root.hostname);
      const links = ids.map(id => {
        assert.ok(Object.hasOwn(files,id) && !assigned.has(id), id);
        assigned.add(id);
        assert.equal(new URL(files[id]).hostname,root.hostname);
        return files[id];
      });
    assert.equal(links.length, part.count);
    for (const link of links) {
      if (root.hostname === 'drive.google.com') assert.match(link, /^https:\/\/drive\.google\.com\/file\/d\/[\w-]+\/view$/);
      else assert.ok(link.startsWith(part.href + '/') && link.endsWith('.jpg'));
    }
  }
    assert.deepEqual(assigned, new Set(Object.keys(files)));
    assert.equal(parts.reduce((sum, p) => sum + p.count, 0), photos.length);
  for (const {key, n} of comparison.photos) {
    const id = key.startsWith('extra-') ? key : 'photo-' + key;
    assert.equal(photoById.get(id)?.frame, n);
  }
  for (const id of ['photo-036','photo-037','photo-038','photo-039','photo-1406','photo-1407']) {
    assert.equal(photoById.has(id), false);
  }
});

async function localAsset(file, label) {
  const url = imageURL(file, base);
  assert.ok(url, label + ': expected a site-relative image');
  const relative = decodeURIComponent(new URL(url).pathname.slice('/Wedding-Memories/'.length));
  const parts = relative.split('/');
  const name = parts.pop();
  assert.ok((await readdir(new URL(parts.join('/') + '/', docs))).includes(name), label + ': missing file or wrong case');
}

test('photo, album, cover, featured and timeline references are structurally valid', async () => {
  assert.equal(photos.length, photoById.size);
  assert.equal(albums.length, albumIds.size);
  const files = { photos: new Set(), thumbs: new Set(Object.keys(approved.gallerySeedThumbs).map(file => file.split('/').at(-1))) };
  files.large = new Set();
  for (const row of photos) {
    assert.match(row.id, catalogPhotoId);
    assert.ok(Number.isSafeInteger(row.width) && Number.isSafeInteger(row.height) && row.width > 0 && row.height > 0, row.id);
    if (row.thumbWidth !== undefined || row.thumbHeight !== undefined) {
      assert.ok(Number.isSafeInteger(row.thumbWidth) && Number.isSafeInteger(row.thumbHeight) && row.thumbWidth > 0 && row.thumbHeight > 0, row.id);
    }
    assert.ok(row.albumIds.length && new Set(row.albumIds).size === row.albumIds.length &&
      row.albumIds.every(album => albumIds.has(album)), row.id);
    assert.ok(row.alt.trim() && !/^Свадебная фотография №/.test(row.alt), row.id);
    assert.ok(row.protected === undefined || row.protected === true || row.protected === false, row.id);
    for (const [dir, field] of [['photos','src'], ['thumbs','thumb'], ['large','large']]) {
      const prefix = 'assets/' + dir + '/';
      const basename = row[field].slice(prefix.length);
      assert.ok(row[field].startsWith(prefix) && /^[a-z0-9-]+\.webp$/.test(basename), row.id);
      assert.ok(!files[dir].has(basename), 'Repeated image file at ' + row.id);
      files[dir].add(basename);
    }
  }
  for (const [directory, expected] of Object.entries(files)) {
    assert.deepEqual(new Set(await readdir(new URL('assets/' + directory + '/', docs))), expected);
  }
  for (const album of albums) {
    assert.match(album.id, /^[a-z0-9-]+$/);
    assert.ok(album.title.trim() && photoById.get(album.coverPhotoId)?.albumIds.includes(album.id), album.id);
  }
  const coverPhoto = photoById.get(site.cover.id);
  assert.ok(coverPhoto && site.cover.src === coverPhoto.src && site.cover.width === coverPhoto.width &&
    site.cover.height === coverPhoto.height, 'Cover differs from its photo');
  assert.equal(site.previewPhotoIds.length, new Set(site.previewPhotoIds).size);
  for (const id of site.previewPhotoIds) assert.ok(photoById.has(id), id);
  for (const event of events) assert.ok(photoById.get(event.photoId)?.albumIds.includes(event.albumId), event.title);
});

test('family edition contains no guest folder or original links', () => {
  assert.deepEqual(site.allowedDownloadHosts, []);
  assert.deepEqual(site.downloads, []);
  assert.equal(originalLinks.length, 0);
  assert.equal(originalNames.length, new Set(originalNames).size);
  for (const row of photos) {
    if (requiredProtection.has(row.id)) assert.equal(row.protected, true, row.id);
    if (row.protected || requiredProtection.has(row.id)) {
      assert.ok(row.originalName === undefined && row.originalUrl === undefined, row.id);
      continue;
    }
    if (row.originalName !== undefined) {
      assert.match(row.originalName, /^(?!\.{1,2}$)[^\\/:*?"<>|\u0000-\u001f]{1,255}$/u);
    }
    assert.equal(row.originalUrl, undefined);
  }
});

test('video entries use unique RUTUBE IDs and matched watch and player parameters', async () => {
  const ids = new Set();
  for (const row of records) {
    assert.ok(row.title.trim());
    const label = row.title;
    assert.ok(videoRecord(row, base)?.embedUrl, label);
    const watch = new URL(row.watchUrl);
    const embed = new URL(row.embedUrl);
    const id = idFromVideo(row.watchUrl);
    assert.match(id, /^[0-9a-f]{32}$/);
    assert.ok(!ids.has(id), 'Video repeated: ' + label);
    ids.add(id);
    assert.ok([watch, embed].every(url => url.origin === 'https://rutube.ru' && !url.username && !url.password &&
      !url.hash && [...url.searchParams].every(([key]) => key === 'p') && url.searchParams.getAll('p').length <= 1), label);
    assert.ok(['/video/', '/video/private/'].some(prefix => watch.pathname === prefix + id + '/'), label);
    assert.equal(embed.pathname, '/play/embed/' + id + '/', label);
    assert.equal(watch.searchParams.get('p'), embed.searchParams.get('p'), label);
    if (watch.pathname.startsWith('/video/private/')) assert.ok(watch.searchParams.get('p'), label);
    if (row.verified !== undefined) assert.equal(row.verified, true, label);
    await localAsset(row.poster, label);
  }
});

test('approved photographs remain in order with the same files and SHA-256', async () => {
  const approvedIds = new Set(approved.photos.map(row => row.id));
  assert.deepEqual(photos.filter(row => approvedIds.has(row.id)).map(row => row.id), [...approvedIds]);
  const reservedThrough = new Map();
  for (const id of approvedIds) {
    const [prefix, serial] = id.split('-');
    reservedThrough.set(prefix, Math.max(reservedThrough.get(prefix) || 0, Number(serial)));
  }
  for (const row of photos) {
    if (approvedIds.has(row.id)) continue;
    const [prefix, serial] = row.id.split('-');
    assert.ok(Number(serial) > reservedThrough.get(prefix), 'Reused archive ID ' + row.id);
  }
  const sha256 = async file => createHash('sha256').update(await readFile(new URL(file, docs))).digest('hex');
  for (const row of approved.photos) {
    const current = photoById.get(row.id);
    assert.equal(current.src, row.src, row.id);
    assert.equal(current.thumb, row.thumb, row.id);
    assert.deepEqual(current.albumIds, row.albumIds, row.id);
    assert.equal(await sha256(row.src), row.srcSha256, row.src);
    assert.equal(await sha256(row.thumb), row.thumbSha256, row.thumb);
    assert.equal(current.large, row.large, row.id);
    assert.equal(await sha256(row.large), row.largeSha256, row.large);
  }
  for (const [file, hash] of Object.entries(approved.gallerySeedThumbs)) assert.equal(await sha256(file), hash, file);
  for (const id of approved.albums) assert.ok(albumIds.has(id), id);
  assert.equal(site.cover.id, approved.cover);
  assert.deepEqual(site.previewPhotoIds, approved.previewPhotoIds);
  assert.deepEqual(events.map(event => event.photoId), approved.timeline);
  const videoIds = new Set(records.map(row => idFromVideo(row.watchUrl)));
  for (const id of approved.videoIds) assert.ok(videoIds.has(id), 'Previously approved video is missing');
});

const releaseFile = process.env.WM_RELEASE_MANIFEST;
test('release counts match its explicitly selected manifest', { skip: !releaseFile }, async () => {
  const { release, ...counts } = JSON.parse(await readFile(releaseFile, 'utf8'));
  assert.match(release, /^v\d+\.\d+\.\d+$/);
  assert.deepEqual(counts, { photos: photos.length, albums: albums.length, originals: originalNames.length,
    originalLinks: originalLinks.length, videos: records.length, timeline: events.length, featured: site.previewPhotoIds.length });
});

test('all public pages opt out of indexing', async () => {
  const docs = new URL('../docs/', import.meta.url);
  for (const name of (await readdir(docs)).filter(name => name.endsWith('.html'))) {
    const html = await readFile(new URL(name, docs), 'utf8');
    assert.match(html.split('</head>')[0], /<meta name="robots" content="noindex, nofollow">/);
  }
});
