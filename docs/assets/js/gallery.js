import {
  albumCatalog, counted, element, isRecord, photoCatalog, readCatalog, setOriginalLink, text, thumbnail
} from './catalog.js';
import { setWeddingDates } from './calendar.js';

const grid = document.getElementById('photo-grid');
const filters = document.getElementById('album-filters');
const count = document.getElementById('photo-count');
const status = document.getElementById('gallery-status');
const empty = document.getElementById('gallery-empty');

function photoLink(photo, firstOnScreen) {
  const link = element('a', 'photo-link');
  link.id = 'photo-' + photo.id;
  link.href = photo.src;
  link.dataset.photoId = photo.id;
  link.dataset.pswpWidth = photo.width;
  link.dataset.pswpHeight = photo.height;
  link.setAttribute('aria-label', 'Открыть фотографию — ' + photo.alt);
  link.append(thumbnail(photo, firstOnScreen));
  return link;
}

async function enableViewer(photos) {
  let PhotoSwipeLightbox, PhotoSwipe;
  try {
    // Load the viewer only after the visitor requests a full-size photograph.
    [{ default: PhotoSwipeLightbox }, { default: PhotoSwipe }] = await Promise.all([
      import('../vendor/photoswipe/photoswipe-lightbox.esm.min.js'),
      import('../vendor/photoswipe/photoswipe.esm.min.js')
    ]);
  } catch {
    status.textContent = 'Фотографии можно открыть отдельно по ссылкам в галерее.';
    return false;
  }
  const viewer = new PhotoSwipeLightbox({
    gallery: grid, children: 'a.photo-link', pswpModule: PhotoSwipe,
    closeTitle: 'Закрыть просмотр', zoomTitle: 'Изменить масштаб',
    arrowPrevTitle: 'Предыдущая фотография', arrowNextTitle: 'Следующая фотография',
    errorMsg: 'Не удалось загрузить фотографию.', indexIndicatorSep: ' из ',
    returnFocus: false, bgOpacity: 0.97, showHideAnimationType: 'none',
    padding: { top: 54, bottom: 56, left: 0, right: 0 }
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
  viewer.on('afterInit', () => {
    viewer.pswp.element.setAttribute('aria-label', 'Просмотр фотографий');
    viewer.pswp.element.setAttribute('aria-modal', 'true');
    document.documentElement.classList.add('viewer-open');
  });
  viewer.on('destroy', () => {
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
      name: 'original', tagName: 'a', order: 8,
      onInit(link) {
        link.textContent = 'Оригинал';
        link.setAttribute('aria-label', 'Открыть оригинал фотографии');
        pswp.on('change', () => {
          const url = currentPhoto()?.originalUrl;
          link.hidden = !url;
          if (url) setOriginalLink(link, url);
          else {
            link.removeAttribute('href');
            link.removeAttribute('download');
          }
        });
      }
    });
    pswp.ui.registerElement({
      name: 'photo-caption', appendTo: 'root',
      onInit(caption) {
        caption.setAttribute('aria-live', 'polite');
        pswp.on('change', () => { caption.textContent = currentPhoto()?.alt || ''; });
      }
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

async function start() {
  const [rows, albumRows, site] = await Promise.all([
    readCatalog('photos', Array.isArray), readCatalog('albums', Array.isArray), readCatalog('site', isRecord)
  ]);
  const photos = photoCatalog(rows, site?.allowedDownloadHosts);
  const albums = albumCatalog(albumRows);
  const buttons = new Map();
  const photoError = rows === null || (rows.length > 0 && !photos.size);
  setWeddingDates(site?.weddingDate, document.querySelectorAll('.gallery-dateline time, .site-footer time'));
  if (Array.isArray(site?.names) && site.names.length === 2 && site.names.every(name => text(name))) {
    const dateline = document.querySelector('.gallery-dateline');
    const date = dateline.querySelector('time');
    dateline.replaceChildren(text(site.names[0]) + ' ', element('i', '', '&'), ' ' + text(site.names[1]), element('br'), date);
  }

  function render() {
    const requested = new URL(location.href).searchParams.get('album');
    const selected = albums.has(requested) ? requested : null;
    const visible = [...photos.values()].filter(photo => !selected || photo.albumIds.includes(selected));
    for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === selected));
    const fragment = document.createDocumentFragment();
    for (const [index, photo] of visible.entries()) fragment.append(photoLink(photo, index === 0));
    grid.replaceChildren(fragment);
    grid.setAttribute('aria-busy', 'false');
    count.textContent = photoError ? '—' : counted(visible.length, 'кадр', 'кадра', 'кадров');
    empty.hidden = Boolean(photos.size || photoError);
    const notices = [];
    if (photoError) notices.push('Не удалось загрузить каталог фотографий.');
    if (albumRows === null) notices.push('Список альбомов недоступен.');
    if (!photoError && selected && !visible.length) notices.push('В этом альбоме пока нет фотографий.');
    status.textContent = notices.join(' ');
  }
  function filterButton(id, title) {
    const button = element('button', 'album-filter', title);
    button.type = 'button';
    button.addEventListener('click', () => {
      const url = new URL(location.href);
      if (id) url.searchParams.set('album', id);
      else url.searchParams.delete('album');
      url.hash = '';
      if (url.href !== location.href) history.pushState(null, '', url);
      render();
    });
    buttons.set(id, button);
    return button;
  }
  const all = filterButton(null, 'Все фотографии');
  const albumButtons = (albumRows ?? []).filter(row => albums.has(row?.id)).map(row => {
    const button = filterButton(row.id, albums.get(row.id));
    const cover = photos.get(row.coverPhotoId);
    if (cover) {
      const image = thumbnail(cover);
      image.alt = '';
      button.prepend(image);
    }
    return button;
  });
  filters.replaceChildren(all, ...albumButtons);
  count.setAttribute('aria-live', 'polite');
  render();
  window.addEventListener('popstate', render);
  if (photos.size) {
    enableOnFirstOpen(photos);
    // The preview links to a particular photograph whose element is created asynchronously.
    if (location.hash.startsWith('#photo-')) {
      try {
        const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'center' });
      } catch {
        // An invalid URL fragment does not affect the gallery.
      }
    }
  }
}

start();
