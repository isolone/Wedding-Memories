import { isRecord, readCatalog } from './catalog.js';

// Only verified public links belong here. Never infer a download from a preview.
export function publicLink(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return null;
    if (/\.(webp|avif|png)$/i.test(url.pathname)) return null;
    if (url.hostname === 'github.com' && /^\/isolone\/Wedding-Memories\/releases\/(tag|download)\//.test(url.pathname) && !url.search) return url.href;
    if (['disk.yandex.ru','disk.yandex.com','yadi.sk'].includes(url.hostname) &&
        /^\/d\/[\w-]+/.test(url.pathname) && !url.search) return url.href;
    if (url.hostname === 'drive.google.com' && /^\/(file\/d|drive\/folders)\/[\w-]+/.test(url.pathname) && !url.search) return url.href;
  } catch { return null; }
  return null;
}

export function setDownload(link, href) {
  link.hidden = !href;
  if (!href) {
    link.removeAttribute('href');
    return;
  }
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
}

export async function fullDownloads() {
  const release = await readCatalog('full', isRecord);
  const files = new Map(), seen = new Map();
  const archive = publicLink(release?.archive);
  if (isRecord(release?.files)) {
    for (const [id, raw] of Object.entries(release.files)) {
      const url = publicLink(raw);
      if (!/^(photo|extra)-\d{3,}$/.test(id) || !url || url === archive) continue;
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
