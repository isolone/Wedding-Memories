// All paths in the catalogues are relative to the HTML page, including on Pages.
export function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function readCatalog(name, valid) {
  try {
    const response = await fetch(new URL('data/' + name + '.json', document.baseURI));
    if (!response.ok) return null;
    const value = await response.json();
    return valid(value) ? value : null;
  } catch {
    return null;
  }
}

function localFile(value, extension, base) {
  const path = text(value);
  if (!path || /^[a-z][\w+.-]*:|^\/|[\\?#\u0000-\u001f]|%(?:2f|5c|25)/i.test(path)) return null;
  try {
    const decoded = decodeURIComponent(path);
    if (decoded.split('/').includes('..') || !extension.test(decoded)) return null;
    const root = new URL('./', base);
    const url = new URL(path, root);
    return url.origin === root.origin && url.pathname.startsWith(root.pathname) ? url.href : null;
  } catch {
    return null;
  }
}

export function imageURL(value, base = document.baseURI) {
  return localFile(value, /\.(?:avif|gif|jpe?g|png|svg|webp)$/i, base);
}

export function downloadURL(value, allowedHosts, base = document.baseURI) {
  const local = localFile(value, /\.(?:avif|gif|heic|heif|jpe?g|png|tiff?|webp|m4v|mkv|mov|mp4|webm|7z|zip)$/i, base);
  if (local) return local;
  const raw = text(value);
  if (!/^https:\/\//i.test(raw) || /[\\\u0000-\u001f]/.test(raw) || !Array.isArray(allowedHosts)) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    return allowedHosts.some(host => text(host).toLowerCase() === url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

export function setOriginalLink(link, url) {
  link.href = url;
  if (new URL(url).origin === location.origin) {
    link.download = '';
  } else {
    link.removeAttribute('download');
  }
}

export function validSize(value) {
  return Number.isSafeInteger(value) && value > 0;
}

// These approved web copies conceal private information on documents.
const protectedFrames = new Set(['photo-036', 'photo-037', 'photo-038', 'photo-039', 'photo-061', 'photo-062']);
const maskedCopies = new Set(['photo-036', 'photo-037', 'photo-038', 'photo-039', 'photo-1406', 'photo-1407']);

export function photoCatalog(rows, allowedHosts, base = document.baseURI) {
  const photos = new Map();
  for (const row of rows ?? []) {
    if (!isRecord(row)) continue;
    const id = text(row.id);
    const src = imageURL(row.src, base);
    const alt = text(row.alt);
    if (!id || photos.has(id) || !src || !alt || !validSize(row.width) || !validSize(row.height)) continue;
    const hasThumbSize = validSize(row.thumbWidth) && validSize(row.thumbHeight);
    const protectedOriginal = row.protected === true || protectedFrames.has(id) || maskedCopies.has(id);
    const masked = row.maskedLarge === true && maskedCopies.has(id) && row.large === 'assets/large/' + id.slice(6) + '.webp';
    const large = (!protectedOriginal || masked) && validSize(row.largeWidth) && validSize(row.largeHeight)
      && row.largeWidth > row.width && /^assets\/large\/(extra-)?\d+\.webp$/.test(row.large)
      ? imageURL(row.large, base) : null;
    photos.set(id, {
      id, frame: row.frame ?? id, src, alt, width: row.width, height: row.height, thumb: imageURL(row.thumb, base) || src,
      large, largeWidth: large ? row.largeWidth : row.width, largeHeight: large ? row.largeHeight : row.height,
      thumbWidth: hasThumbSize ? row.thumbWidth : row.width,
      thumbHeight: hasThumbSize ? row.thumbHeight : row.height,
      albumIds: Array.isArray(row.albumIds) ? row.albumIds.map(text).filter(Boolean) : [],
      protected: protectedOriginal,
      extended: row.extended === true,
      originalName: !protectedOriginal && typeof row.originalName === 'string' && /^(?!\.{1,2}$)[^\\/:*?"<>|\u0000-\u001f]{1,255}$/.test(row.originalName)
        ? row.originalName : null,
      originalUrl: protectedOriginal ? null : downloadURL(row.originalUrl, allowedHosts, base)
    });
  }
  return photos;
}

export function albumCatalog(rows) {
  const albums = new Map();
  for (const row of rows ?? []) {
    const id = text(row?.id);
    const title = text(row?.title);
    if (id && title && !albums.has(id)) albums.set(id, title);
  }
  return albums;
}

export function element(tag, className = '', label = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label) node.textContent = label;
  return node;
}

export function showIssue(container, message) {
  const note = element('p', 'catalog-notice', message);
  note.setAttribute('role', 'status');
  container.replaceChildren(note);
}

export function thumbnail(photo, firstOnScreen = false, deferSource = false) {
  const img = element('img');
  img.width = photo.thumbWidth || photo.width;
  img.height = photo.thumbHeight || photo.height;
  img.alt = photo.alt;
  img.loading = firstOnScreen ? 'eager' : 'lazy';
  if (firstOnScreen) img.fetchPriority = 'high';
  img.decoding = 'async';
  handleThumbnailError(img, photo);
  if (!deferSource) img.src = photo.thumb;
  return img;
}

export function handleThumbnailError(img, photo) {
  const onError = () => {
    const missing = element('span', 'missing-photo', 'Миниатюра недоступна');
    missing.setAttribute('role', 'img');
    missing.setAttribute('aria-label', 'Миниатюра недоступна. ' + photo.alt);
    missing.style.aspectRatio = (photo.thumbWidth || photo.width) + ' / ' + (photo.thumbHeight || photo.height);
    img.replaceWith(missing);
  };
  img.addEventListener('error', onError, { once: true });
  if (img.currentSrc && img.complete && !img.naturalWidth) onError();
}

const plurals = new Intl.PluralRules('ru');
export function counted(number, one, few, many) {
  const category = plurals.select(number);
  return number + ' ' + ({ one, few, many }[category] || many);
}
