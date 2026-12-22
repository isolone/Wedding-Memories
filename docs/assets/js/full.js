import { isRecord, readCatalog } from './catalog.js';

// Only verified public links belong here. Never infer a download from a preview.
export function publicLink(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return null;
    if (/\.(webp|avif|png)$/i.test(url.pathname)) return null;
    if (['disk.yandex.ru','disk.yandex.com','yadi.sk'].includes(url.hostname) &&
        /^\/d\/[\w-]+(?:\/[^/]+)*$/.test(url.pathname) && !url.search) return url.href;
    if (url.hostname === 'drive.google.com' && /^\/(file\/d\/[\w-]+(?:\/view)?|drive\/folders\/[\w-]+)$/.test(url.pathname) && !url.search) return url.href;
  } catch { return null; }
  return null;
}

export function downloadTarget(href) {
  const file = /^https:\/\/drive\.google\.com\/file\/d\/([\w-]+)(?:\/view)?$/.exec(href);
  return file ? 'https://drive.usercontent.google.com/download?export=download&id=' + file[1] : href;
}

// Keep the public path in the catalogue. The CDN URL is temporary and is
// requested without account credentials only when the guest clicks.
async function downloadPublic(event) {
  event.preventDefault();
  const a = event.currentTarget;
  if (a.hasAttribute('aria-busy')) return;
  const url = new URL(a.href);
  const [, , key, ...path] = url.pathname.split('/');
  const api = new URL('https://cloud-api.yandex.net/v1/disk/public/resources/download');
  api.searchParams.set('public_key', url.origin + '/d/' + key);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 20000);
  a.setAttribute('aria-busy', 'true');
  try {
    if (path.length) api.searchParams.set('path', '/' + path.map(decodeURIComponent).join('/'));
    const response = await fetch(api, {credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: abort.signal});
    if (!response.ok) throw new Error('Public download unavailable');
    const dest = new URL((await response.json()).href);
    if (dest.protocol !== 'https:' || dest.username || dest.password || dest.port ||
        !/^downloader\.disk\.yandex\.(ru|com|net)$/.test(dest.hostname)) throw new Error('Invalid download URL');
    if (a.href === url.href) {
      const request = document.createElement('a');
      request.href = dest.href;
      request.rel = 'noreferrer';
      request.referrerPolicy = 'no-referrer';
      request.click();
    }
  } catch {
    if (a.href === url.href) {
      const label = a.querySelector('strong') || a;
      const original = label.textContent;
      label.textContent = 'Не удалось скачать. Повторите попытку';
      setTimeout(() => { if (label.textContent === 'Не удалось скачать. Повторите попытку') label.textContent = original; }, 4000);
    }
  } finally {
    clearTimeout(timer);
    if (a.href === url.href) a.removeAttribute('aria-busy');
  }
}

export function setDownload(link, href) {
  link.removeEventListener('click', downloadPublic);
  link.removeAttribute('aria-busy');
  link.hidden = !href;
  if (!href) {
    link.removeAttribute('href');
    return;
  }
  link.href = downloadTarget(href);
  if (/^https:\/\/(?:disk\.yandex\.(?:ru|com)|yadi\.sk)\/d\//.test(href)) link.addEventListener('click', downloadPublic);
  link.target = href.includes('/file/d/') ? '_self' : '_blank';
  link.rel = 'noopener noreferrer';
}

export function archiveParts(release) {
  const parts = release?.parts;
  if (!Array.isArray(parts) || !parts.length || parts.length > 8) return [];
  if (!parts.every(p => isRecord(p) && publicLink(p.href) &&
      !p.href.includes('/file/d/') && Array.isArray(p.albums) && p.albums.length &&
      p.albums.every(a => typeof a === 'string' && a.trim()) &&
      Number.isSafeInteger(p.count) && p.count > 0 && Number.isSafeInteger(p.bytes) && p.bytes > 0)) return [];
  if (new Set(parts.map(p => p.href)).size !== parts.length) return [];
  return parts;
}

export async function fullDownloads() {
  const release = await readCatalog('full', isRecord);
  const files = new Map(), seen = new Map();
  const parts = archiveParts(release);
  const archive = parts.length > 1 ? 'download.html' : parts[0]?.href || publicLink(release?.archive);
  if (isRecord(release?.files)) {
    for (const [id, raw] of Object.entries(release.files)) {
      const url = publicLink(raw);
      if (!/^(photo|extra)-\d{3,}$/.test(id) || !url || url === archive ||
          parts.some(p => p.href === url) || url.includes('/drive/folders/')) continue;
      if (seen.has(url)) {
        files.delete(seen.get(url));
        continue;
      }
      seen.set(url, id);
      files.set(id, url);
    }
  }
  const ready = Boolean(files.size && archive);
  document.querySelectorAll('[data-archive]').forEach(a => setDownload(a, ready ? archive : null));
  document.querySelectorAll('[data-full-note]').forEach(el => { el.hidden = !ready; });
  return files;
}
