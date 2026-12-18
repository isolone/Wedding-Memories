import { feedback } from './feedback.js';
import {
  albumCatalog, counted, element, handleThumbnailError, isRecord,
  photoCatalog, readCatalog, text, thumbnail
} from './catalog.js';
import { setWeddingDates } from './calendar.js';
import { justifiedWidths } from './gallery-layout.js';

const byId = id => document.getElementById(id);
const grid = byId('photo-grid');
const index = byId('album-index');
const jump = byId('photo-jump');
const number = byId('jump-number');
const jumpToggle = byId('jump-toggle');
const status = byId('gallery-status');
let closeViewer;

function setJump(open) {
  jumpToggle.setAttribute('aria-expanded', String(open));
  jump.hidden = !open;
  if (open) number.focus();
}

document.querySelector('.gallery-toolbar').addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (jump.hidden) return;
  setJump(false);
  jumpToggle.focus();
  event.preventDefault();
});

function loadViewerStyles() {
  return new Promise((resolve, reject) => {
    const stylesheet = element('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = 'assets/vendor/photoswipe/photoswipe.css';
    stylesheet.onload = resolve;
    stylesheet.onerror = reject;
    document.head.append(stylesheet);
  });
}

function updateFrameUrl(id) {
  const url = new URL(location.href);
  url.hash = id;
  if (url.href !== location.href) history.replaceState(null, '', url);
}

function viewerCaption(caption, pswp, currentPhoto) {
  const description = element('p');
  description.setAttribute('aria-live', 'polite');
  const privacy = element('p', 'privacy-note', 'Персональные сведения на документе закрыты.');
  const suggest = element('button', 'suggest', 'Предложить исправление');
  suggest.type = 'button';
  suggest.onclick = () => feedback(currentPhoto());
  const download = element('a');
  const actions = element('div', 'web-actions');
  actions.append(suggest, download);
  caption.append(description, actions, privacy);
  pswp.on('change', () => {
    const photo = currentPhoto();
    if (!photo) return;
    updateFrameUrl(photo.id);
    description.replaceChildren('Кадр ' + photo.frame + ' · ', element('span', 'frame-id', photo.id));
    privacy.hidden = !photo.protected;
    download.hidden = photo.protected || !photo.src.startsWith(new URL('assets/photos/', document.baseURI).href);
    download.href = photo.large || photo.src;
    download.download = photo.id + '.webp';
    download.textContent = Math.max(photo.largeWidth, photo.largeHeight) === 3840 ? 'Скачать 4K' : 'Скачать · ' + Math.max(photo.largeWidth, photo.largeHeight) + ' px';
  });
}

async function enableViewer(photos) {
  let PhotoSwipeLightbox, PhotoSwipe;
  try {
    [{ default: PhotoSwipeLightbox }, { default: PhotoSwipe }] = await Promise.all([
      import('../vendor/photoswipe/photoswipe-lightbox.esm.min.js'),
      import('../vendor/photoswipe/photoswipe.esm.min.js'),
      loadViewerStyles()
    ]);
  } catch {
    status.textContent = 'Фотографии можно открыть отдельно по ссылкам в галерее.';
    return false;
  }
  const viewer = new PhotoSwipeLightbox({
    gallery: grid, children: 'a.photo-link', pswpModule: PhotoSwipe,
    secondaryZoomLevel: 1,
    closeTitle: 'Закрыть просмотр', zoomTitle: 'Изменить масштаб',
    arrowPrevTitle: 'Предыдущая фотография', arrowNextTitle: 'Следующая фотография',
    errorMsg: 'Не удалось загрузить фотографию.', indexIndicatorSep: ' из ',
    returnFocus: false, bgOpacity: 0.97, showHideAnimationType: 'none',
    paddingFn: viewport => ({ top: 54, bottom: viewport.y < 480 ? 52 : 96, left: 0, right: 0 })
  });
  let trigger, scrollX, scrollY;
  grid.addEventListener('click', event => {
    trigger = event.target.closest('a.photo-link');
    scrollX = window.scrollX;
    scrollY = window.scrollY;
  }, true);
  viewer.addFilter('domItemData', (item, node) => {
    item.alt = photos.get(node.dataset.photoId)?.alt || '';
    return item;
  });
  viewer.addFilter('srcsetSizesWidth', (width, content) => {
    const photo = photos.get(content.data.element?.dataset.photoId);
    if (!photo?.large || width > window.innerWidth || window.innerWidth > 600) return width;
    // Keep the fitted view light on high-density phones. Zoom can request the full file.
    return Math.min(width, Math.floor(photo.width / (window.devicePixelRatio || 1)));
  });
  viewer.on('afterInit', () => {
    viewer.pswp.element.setAttribute('aria-label', 'Просмотр фотографий');
    viewer.pswp.element.setAttribute('aria-modal', 'true');
    document.documentElement.classList.add('viewer-open');
    closeViewer = () => viewer.pswp?.close();
  });
  viewer.on('destroy', () => {
    closeViewer = null;
    document.documentElement.classList.remove('viewer-open');
    queueMicrotask(() => {
      if (!trigger?.isConnected) return;
      trigger.focus({ preventScroll: true });
      window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
    });
  });
  viewer.on('uiRegister', () => {
    const pswp = viewer.pswp;
    const currentPhoto = () => photos.get(pswp.currSlide?.data.element?.dataset.photoId);
    pswp.ui.registerElement({
      name: 'photo-caption', appendTo: 'root',
      onInit(caption) { viewerCaption(caption, pswp, currentPhoto); }
    });
  });
  viewer.init();
  return true;
}

function enableOnFirstOpen(photos) {
  let initializing;
  let latestLink;
  async function open(event) {
    const link = event.target.closest('a.photo-link');
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    latestLink = link;
    initializing ??= enableViewer(photos);
    const ready = await initializing;
    if (latestLink !== link) return;
    latestLink = null;
    grid.removeEventListener('click', open);
    if (!link.isConnected) return;
    if (ready) link.click();
    else location.assign(link.href);
  }
  grid.addEventListener('click', open);
}

function resolveFrame(raw, photos) {
  const value = raw.trim().toLowerCase();
  if (photos.has(value)) return photos.get(value);
  // Links from the original archive added a second "photo-" to every catalogue ID.
  if (value.startsWith('photo-') && photos.has(value.slice(6))) return photos.get(value.slice(6));
  const parts = /^(?:(photo|extra)-)?(\d+)$/.exec(value);
  return parts && photos.get((parts[1] || 'photo') + '-' + parts[2].padStart(3, '0'));
}

function setViewerSize(link, photo) {
  link.dataset.pswpWidth = photo.largeWidth;
  link.dataset.pswpHeight = photo.largeHeight;
  // PhotoSwipe adjusts sizes as the visitor zooms in.
  if (photo.large) {
    link.dataset.pswpSrcset = photo.src + ' ' + photo.width + 'w, ' + photo.large + ' ' + photo.largeWidth + 'w';
  }
}

function photoLink(photo, priority, observer) {
  const link = element('a', 'photo-link');
  link.id = photo.id;
  link.href = photo.src;
  link.dataset.photoId = photo.id;
  setViewerSize(link, photo);
  link.style.aspectRatio = photo.thumbWidth + ' / ' + photo.thumbHeight;
  link.setAttribute('aria-label', 'Открыть фотографию — ' + photo.alt);
  const image = thumbnail(photo, priority, true);
  link.append(image);
  if (!observer || priority) image.src = photo.thumb;
  else observer.observe(link);
  return link;
}

async function start() {
  let openingLinks = [...grid.children];
  const [rows, albumRows, site] = await Promise.all([
    readCatalog('photos', Array.isArray), readCatalog('albums', Array.isArray), readCatalog('site', isRecord)
  ]);
  const photos = photoCatalog(rows, site?.allowedDownloadHosts);
  const albums = albumCatalog(albumRows);
  const photoError = rows === null || (rows.length > 0 && !photos.size);
  let visible = [];
  let previousLayout = '';
  const compactScreen = matchMedia('(max-width: 600px), (max-width: 1000px) and (max-height: 510px)');
  function fitRows() {
    if (grid.hidden || !visible.length) return;
    const width = grid.getBoundingClientRect().width;
    const gap = parseFloat(getComputedStyle(grid).columnGap);
    const key = [width, gap, compactScreen.matches].join('/');
    if (previousLayout === key) return;
    previousLayout = key;
    const widths = justifiedWidths(visible, width, gap, compactScreen.matches);
    const links = grid.children;
    for (let i = 0; i < widths.length; i++) links[i].style.width = widths[i] + 'px';
  }
  if ('ResizeObserver' in window) new ResizeObserver(fitRows).observe(grid);
  window.addEventListener('resize', fitRows);
  const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      const image = target.querySelector('img');
      if (image && !image.hasAttribute('src')) image.src = photos.get(target.dataset.photoId).thumb;
      observer.unobserve(target);
    }
  }) : null;

  setWeddingDates(site?.weddingDate, document.querySelectorAll('.gallery-dateline time, .site-footer time'));
  if (Array.isArray(site?.names) && site.names.length === 2 && site.names.every(name => text(name))) {
    const dateline = document.querySelector('.gallery-dateline');
    const date = dateline.querySelector('time');
    dateline.replaceChildren(text(site.names[0]) + ' ', element('i', '', '&'), ' ' + text(site.names[1]), element('br'), date);
  }

  function renderAlbumIndex() {
    if (index.childElementCount) return;
    const covers = new Map((albumRows ?? []).map(row => [row?.id, row?.coverPhotoId]));
    const all = [...photos.values()];
    for (const [id, title] of albums) {
      const members = all.filter(photo => photo.albumIds.includes(id));
      const cover = members.find(photo => photo.id === covers.get(id)) ?? members[0];
      const card = element('a', 'album-card');
      card.dataset.albumId = id;
      card.href = 'gallery.html?album=' + encodeURIComponent(id);
      if (cover) {
        const first = index.childElementCount === 0;
        card.dataset.photoId = cover.id;
        const image = thumbnail(cover, first, observer && !first);
        image.alt = '';
        card.append(image);
        if (first && cover.thumbHeight > cover.thumbWidth) card.classList.add('album-card-lead');
      }
      const caption = element('div', 'album-card-caption');
      caption.append(element('h2', '', title), element('span', 'count', counted(members.length, 'кадр', 'кадра', 'кадров')));
      card.append(caption);
      index.append(card);
    }
  }

  function render() {
    observer?.disconnect();
    const url = new URL(location.href);
    const requested = url.searchParams.get('album');
    let selected = albums.has(requested) ? requested : null;
    let fragmentId = '';
    try { fragmentId = decodeURIComponent(url.hash.slice(1)); } catch { /* Invalid fragment. */ }
    const target = resolveFrame(fragmentId, photos);
    if (target) {
      if (!target.albumIds.includes(selected)) selected = target.albumIds.find(id => albums.has(id)) || null;
      if (selected) url.searchParams.set('album', selected);
      else url.searchParams.delete('album');
      url.searchParams.delete('view');
      url.hash = target.id;
      if (url.href !== location.href) history.replaceState(null, '', url);
    }
    const showIndex = !selected && !target && url.searchParams.get('view') === 'albums';
    index.hidden = !showIndex;
    grid.hidden = showIndex;
    if (showIndex) {
      renderAlbumIndex();
      for (const image of index.querySelectorAll('img:not([src])')) observer?.observe(image.parentElement);
    }
    for (const [id, active] of [['albums-mode', showIndex || Boolean(selected)], ['photos-mode', !showIndex && !selected]]) {
      const link = byId(id);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }

    visible = showIndex ? [] : [...photos.values()].filter(photo => !selected || photo.albumIds.includes(selected));
    const keepOpening = !selected && !target && openingLinks.length > 0 && openingLinks.every((link, i) => {
      const photo = visible[i];
      return photo && link.id === photo.id && link.href === photo.src && link.querySelector('img').src === photo.thumb;
    });
    const fragment = document.createDocumentFragment();
    for (const [i, photo] of visible.entries()) {
      const priority = target ? target.id === photo.id : i === 0;
      if (keepOpening && i < openingLinks.length) {
        // Keep already painted nodes in place while the rest of the catalog is attached.
        const link = openingLinks[i];
        setViewerSize(link, photo);
        const image = link.querySelector('img');
        image.alt = photo.alt;
        link.setAttribute('aria-label', 'Открыть фотографию — ' + photo.alt);
        link.style.aspectRatio = photo.thumbWidth + ' / ' + photo.thumbHeight;
        handleThumbnailError(image, photo);
      } else {
        fragment.append(photoLink(photo, priority, observer));
      }
    }
    if (keepOpening) grid.append(fragment);
    else grid.replaceChildren(fragment);
    openingLinks = [];
    previousLayout = '';
    fitRows();
    grid.setAttribute('aria-busy', 'false');
    byId('album-title').hidden = !selected;
    byId('album-title').textContent = albums.get(selected) || '';
    byId('photo-count').textContent = showIndex ? counted(albums.size, 'альбом', 'альбома', 'альбомов')
      : photoError ? '—' : counted(visible.length, 'кадр', 'кадра', 'кадров');
    byId('gallery-empty').hidden = Boolean(photos.size || photoError || showIndex);
    const notices = [];
    if (photoError) notices.push('Не удалось загрузить каталог фотографий.');
    if (albumRows === null) notices.push('Список альбомов недоступен.');
    if (showIndex && albumRows && !albums.size) notices.push('Альбомов пока нет.');
    if (!photoError && selected && !visible.length) notices.push('В этом альбоме пока нет фотографий.');
    if (!photoError && /^(?:photo-|extra-)/i.test(fragmentId) && !target) notices.push('Фотография не найдена.');
    status.textContent = notices.join(' ');
    if (target) {
      const link = byId(target.id);
      link?.focus({ preventScroll: true });
      link?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }

  jumpToggle.disabled = !photos.size;
  jumpToggle.addEventListener('click', () => setJump(jump.hidden));
  number.addEventListener('input', () => {
    byId('jump-result').textContent = '';
    number.removeAttribute('aria-invalid');
  });
  jump.addEventListener('submit', event => {
    event.preventDefault();
    const raw = number.value.trim();
    const seriesNumber = /^\d+$/.test(raw) && Number(raw) <= 776;
    const target = seriesNumber
      ? [...photos.values()].find(p => p.frame === Number(raw))
      : resolveFrame(raw, photos);
    if (!target) {
      number.setAttribute('aria-invalid', 'true');
      byId('jump-result').textContent = 'Фотография не найдена. Проверьте номер кадра.';
      number.focus();
      return;
    }
    const url = new URL(location.href);
    const album = target.albumIds.find(id => albums.has(id));
    if (album) url.searchParams.set('album', album);
    else url.searchParams.delete('album');
    url.hash = target.id;
    if (url.href !== location.href) history.pushState(null, '', url);
    setJump(false);
    render();
  });
  render();
  window.addEventListener('popstate', () => {
    closeViewer?.();
    setJump(false);

    render();
  });
  if (photos.size) {
    enableOnFirstOpen(photos);
    const initial = new URL(location.href);
    if (initial.searchParams.get('open') === '1') {
      initial.searchParams.delete('open');
      history.replaceState(null, '', initial);
      const link = byId(initial.hash.slice(1));
      if (link && grid.contains(link)) link.click();
    }
  }
}

start();
