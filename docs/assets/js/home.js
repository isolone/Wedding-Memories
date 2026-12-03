import {
  albumCatalog, counted, element, imageURL, downloadURL, isRecord, photoCatalog, readCatalog,
  setOriginalLink, showIssue, text, thumbnail, validSize
} from './catalog.js';
import { setWeddingDates, startCounter } from './calendar.js';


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

function renderDownloads(site, photos) {
  const target = byId('downloads-content');
  if (!Array.isArray(site?.downloads)) {
    showIssue(target, 'Не удалось загрузить список материалов для скачивания.');
    return;
  }
  const originalCount = photos && new Set([...photos.values()].map(photo => photo.originalName).filter(Boolean)).size;
  const list = element('ul', 'download-list');
  for (const row of site.downloads) {
    const url = downloadURL(row?.url, site.allowedDownloadHosts);
    if (!url || !text(row?.title)) continue;
    const item = element('li');
    const hasGuestTotals = validSize(originalCount) && validSize(row.originalBytes);
    const summary = hasGuestTotals
      ? counted(originalCount, 'оригинал', 'оригинала', 'оригиналов') + ' · ' +
        new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(row.originalBytes / 1e9) + ' ГБ · Яндекс Диск'
      : text(row.summary);
    if (summary) item.append(element('p', 'download-summary', summary));
    if (text(row.note)) item.append(element('p', 'download-note', text(row.note)));
    const link = element('a', 'download-link', text(row.title));
    setOriginalLink(link, url);
    item.append(link);
    if (text(row.destinationNote)) item.append(element('small', 'download-destination', text(row.destinationNote)));
    list.append(item);
  }
  if (list.childElementCount) target.replaceChildren(list);
  else showIssue(target, 'Материалов для скачивания пока нет.');
}

function photoLink(photo, albumId) {
  const url = new URL('gallery.html', document.baseURI);
  if (albumId) url.searchParams.set('album', albumId);
  url.hash = encodeURIComponent(photo.id);
  return url.href;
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
    link.href = photoLink(photo);
    link.setAttribute('aria-label', 'Посмотреть в галерее — ' + photo.alt);
    link.append(thumbnail(photo));
    grid.append(link);
    if (grid.childElementCount === 12) break;
  }
  if (grid.childElementCount) target.replaceChildren(grid);
  else showIssue(target, 'В подборке пока нет фотографий.');
}

function renderTimeline(rows, photos, albums) {
  const target = byId('timeline-content');
  if (!rows || !photos || !albums) {
    showIssue(target, 'Не удалось загрузить историю свадебного дня.');
    return;
  }
  const list = element('ol', 'timeline-list');
  for (const row of rows) {
    const title = text(row?.title);
    if (!title) continue;
    const entry = element('li', 'timeline-event');
    const photo = photos.get(row.photoId);
    const album = albums.get(row.albumId);
    const heading = element('h3', 'event-title', title);
    if (photo) {
      const link = element('a', 'event-photo');
      link.href = photoLink(photo, album ? row.albumId : null);
      link.setAttribute('aria-label', title + ' — открыть фотографию' + (album ? ' в альбоме «' + album + '»' : ''));
      link.append(thumbnail(photo), heading);
      entry.append(link);
    } else {
      entry.append(heading);
    }
    if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text(row.time))) {
      const time = element('time', 'event-time', row.time);
      time.dateTime = row.time;
      entry.append(time);
    }
    if (text(row.description)) entry.append(element('p', '', text(row.description)));
    list.append(entry);
  }
  if (list.childElementCount) target.replaceChildren(list);
  else showIssue(target, 'В истории дня пока нет эпизодов.');
}

function renderFilm(catalog, { videoCard, videoRecord }) {
  const target = byId('film-content');
  if (!catalog || !Object.hasOwn(catalog, 'film')) {
    showIssue(target, 'Не удалось загрузить сведения о свадебном фильме.');
  } else if (catalog.film === null) {
    showIssue(target, 'Свадебный фильм пока не добавлен.');
  } else {
    const film = videoRecord(catalog.film);
    if (film) target.replaceChildren(videoCard(film, true));
    else showIssue(target, 'Ссылка на свадебный фильм недоступна.');
  }
}

function renderArchive(catalog, { videoCard, videoRecord }) {
  const target = byId('videos-content');
  if (!Array.isArray(catalog?.videos)) {
    showIssue(target, 'Не удалось загрузить видеоархив.');
    return;
  }
  const videos = catalog.videos.map(row => videoRecord(row)).filter(Boolean);
  const evening = (Array.isArray(catalog.evening) ? catalog.evening : [])
    .filter(row => row?.verified === true)
    .map(row => videoRecord(row))
    .filter(video => video?.embedUrl);
  if (!videos.length && !evening.length) {
    showIssue(target, catalog.videos.length ? 'Ссылки на видеозаписи недоступны.' : 'Дополнительных видеозаписей пока нет.');
    return;
  }
  target.replaceChildren();
  const groups = [
    { title: 'Свадебные видео', layout: 'wedding-video-grid', recordings: videos.filter(video => !video.short) },
    { title: 'Свадебный вечер', layout: 'wedding-video-grid', recordings: evening },
    { title: 'Короткие моменты', layout: 'short-video-grid', recordings: videos.filter(video => video.short) }
  ];
  for (const { title, layout, recordings } of groups) {
    if (!recordings.length) continue;
    const heading = element('h3', 'video-group-title', title);
    const grid = element('div', layout);
    grid.append(...recordings.map(video => videoCard(video)));
    target.append(heading, grid);
  }
}

const siteReady = readCatalog('site', isRecord);
siteReady.then(renderSite);

let photosReady, videosReady;
function loadPhotos() {
  return photosReady ??= readCatalog('photos', Array.isArray).then(rows => rows && photoCatalog(rows, []));
}
function loadVideos() {
  return videosReady ??= Promise.all([readCatalog('videos', isRecord), import('./video.js')]);
}

// Observe each content area separately so viewing the film never downloads the archive's posters.
function onApproach(id, render) {
  const target = byId(id);
  async function load() {
    try {
      await render();
    } catch {
      showIssue(target, 'Не удалось загрузить раздел. Обновите страницу, чтобы повторить.');
    } finally {
      target.removeAttribute('aria-busy');
    }
  }
  if (!('IntersectionObserver' in window)) {
    load();
    return;
  }
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      observer.disconnect();
      load();
    }
  });
  observer.observe(target);
}

onApproach('film-content', async () => renderFilm(...await loadVideos()));
onApproach('videos-content', async () => renderArchive(...await loadVideos()));
onApproach('downloads-content', async () => {
  const site = await siteReady;
  const hasGuestTotals = Array.isArray(site?.downloads) && site.downloads.some(row => validSize(row?.originalBytes));
  renderDownloads(site, hasGuestTotals ? await loadPhotos() : null);
});
onApproach('preview-content', async () => {
  const [site, photos] = await Promise.all([siteReady, loadPhotos()]);
  renderPreview(site, photos);
});
onApproach('timeline-content', async () => {
  const [rows, photos, albums] = await Promise.all([
    readCatalog('timeline', Array.isArray), loadPhotos(), readCatalog('albums', Array.isArray)
  ]);
  renderTimeline(rows, photos, albums && albumCatalog(albums));
});
