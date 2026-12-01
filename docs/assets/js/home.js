import {
  albumCatalog, element, imageURL, downloadURL, isRecord, photoCatalog, readCatalog,
  setOriginalLink, showIssue, text, thumbnail, validSize
} from './catalog.js';
import { setWeddingDates, startCounter } from './calendar.js';
import { videoCard, videoRecord } from './video.js';

const byId = id => document.getElementById(id);

function renderSite(site) {
  const dateNode = byId('hero-date');
  const weddingDate = site?.weddingDate ?? dateNode.dateTime;
  startCounter(byId('family-count'), weddingDate);
  if (!site) return;
  if (Array.isArray(site.names) && site.names.length === 2 && site.names.every(name => text(name))) {
    const first = element('span', 'hero-first', text(site.names[0]));
    const second = element('span', 'hero-second');
    second.append(element('i', '', '&'), ' ' + text(site.names[1]));
    byId('hero-names').replaceChildren(first, ' ', second);
  }
  if (text(site.subtitle)) byId('hero-subtitle').textContent = text(site.subtitle);
  setWeddingDates(weddingDate, document.querySelectorAll('#hero-date, .site-footer time'));
  const cover = site.cover;
  const src = imageURL(cover?.src);
  if (src && validSize(cover.width) && validSize(cover.height)) {
    const img = byId('hero-cover');
    img.width = cover.width;
    img.height = cover.height;
    img.alt = text(cover.alt);
    if (img.src !== src) {
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
      img.src = src;
    }
  }
}

function renderDownloads(site) {
  const target = byId('downloads-content');
  if (!Array.isArray(site?.downloads)) {
    showIssue(target, 'Не удалось загрузить список материалов для скачивания.');
    return;
  }
  const list = element('ul', 'download-list');
  for (const row of site.downloads) {
    const url = downloadURL(row?.url, site.allowedDownloadHosts);
    if (!url || !text(row?.title)) continue;
    const item = element('li');
    const link = element('a', 'download-link', text(row.title));
    setOriginalLink(link, url);
    item.append(link);
    list.append(item);
  }
  if (list.childElementCount) target.replaceChildren(list);
}

function renderPreview(site, photos) {
  const target = byId('preview-content');
  if (!site || !photos) {
    showIssue(target, 'Не удалось загрузить избранные фотографии.');
    return;
  }
  const grid = element('div', 'preview-grid');
  for (const id of new Set(Array.isArray(site.previewPhotoIds) ? site.previewPhotoIds : [])) {
    const photo = photos.get(id);
    if (!photo) continue;
    const link = element('a');
    link.href = 'gallery.html#photo-' + encodeURIComponent(id);
    link.setAttribute('aria-label', 'Посмотреть в галерее — ' + photo.alt);
    link.append(thumbnail(photo));
    grid.append(link);
    if (grid.childElementCount === 12) break;
  }
  if (grid.childElementCount) target.replaceChildren(grid);
}

function renderTimeline(rows, photos, albums) {
  const target = byId('timeline-content');
  if (!rows) {
    showIssue(target, 'Не удалось загрузить историю свадебного дня.');
    return;
  }
  const list = element('ol', 'timeline-list');
  for (const row of rows) {
    if (!text(row?.title)) continue;
    const entry = element('li', 'timeline-event');
    if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text(row.time))) {
      const time = element('time', 'event-time', row.time);
      time.dateTime = row.time;
      entry.append(time);
    }
    entry.append(element('h3', 'event-title', text(row.title)));
    if (text(row.description)) entry.append(element('p', '', text(row.description)));
    const photo = photos?.get(row.photoId);
    if (photo) entry.append(thumbnail(photo));
    if (albums.has(row.albumId)) {
      const link = element('a', 'event-album', 'Альбом «' + albums.get(row.albumId) + '»');
      link.href = 'gallery.html?album=' + encodeURIComponent(row.albumId);
      entry.append(link);
    }
    list.append(entry);
  }
  if (list.childElementCount) target.replaceChildren(list);
}

function renderVideos(catalog) {
  const filmTarget = byId('film-content');
  const archive = byId('videos-content');
  if (!catalog || !Object.hasOwn(catalog, 'film')) {
    showIssue(filmTarget, 'Не удалось загрузить сведения о свадебном фильме.');
  } else if (catalog.film !== null) {
    const film = videoRecord(catalog.film);
    if (film) filmTarget.replaceChildren(videoCard(film));
    else showIssue(filmTarget, 'Ссылка на свадебный фильм недоступна.');
  }
  if (!Array.isArray(catalog?.videos)) {
    showIssue(archive, 'Не удалось загрузить видеоархив.');
    return;
  }
  const videos = catalog.videos.map(row => videoRecord(row)).filter(Boolean);
  if (videos.length) {
    archive.replaceChildren();
    for (const short of [false, true]) {
      const group = videos.filter(video => video.short === short);
      if (!group.length) continue;
      const heading = element('h3', 'video-group-title', short ? 'Короткие моменты' : 'Свадебные видео');
      const grid = element('div', short ? 'short-video-grid' : 'wedding-video-grid');
      grid.append(...group.map(videoCard));
      archive.append(heading, grid);
    }
  }
  else if (catalog.videos.length) showIssue(archive, 'Ссылки на видеозаписи недоступны.');
}

const siteReady = readCatalog('site', isRecord);
const photoRows = readCatalog('photos', Array.isArray);
const albumRows = readCatalog('albums', Array.isArray);
const timeline = readCatalog('timeline', Array.isArray);
readCatalog('videos', isRecord).then(renderVideos);
siteReady.then(site => {
  renderSite(site);
  renderDownloads(site);
});
const photosReady = photoRows.then(rows => rows && photoCatalog(rows, []));
Promise.all([siteReady, photosReady]).then(([site, photos]) => renderPreview(site, photos));
Promise.all([timeline, photosReady, albumRows]).then(([rows, photos, albums]) => {
  renderTimeline(rows, photos, albumCatalog(albums));
});
