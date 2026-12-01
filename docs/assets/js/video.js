import { element, imageURL, text } from './catalog.js';

function rutubeURL(value, kind) {
  const raw = text(value);
  if (!/^https:\/\//i.test(raw) || /[\\\u0000-\u001f]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.origin !== 'https://rutube.ru' || url.username || url.password) return null;
    const pattern = kind === 'embed' ? /^\/play\/embed\/([0-9a-f]{32})\/?$/i
      : /^\/video\/(?:private\/)?([0-9a-f]{32})\/?$/i;
    const id = url.pathname.match(pattern)?.[1];
    if (!id) return null;
    const key = url.searchParams.get('p');
    url.search = '';
    url.hash = '';
    if (key && /^[a-z0-9_-]+$/i.test(key)) url.searchParams.set('p', key);
    return { url, id };
  } catch {
    return null;
  }
}

export function videoRecord(row, base = document.baseURI) {
  const title = text(row?.title);
  if (!title) return null;
  const embed = rutubeURL(row.embedUrl, 'embed');
  const watch = rutubeURL(row.watchUrl, 'watch');
  if (!embed && !watch) return null;
  // Studio can omit the access parameter from its embed code. It belongs to one video only.
  if (embed && watch && embed.id.toLowerCase() === watch.id.toLowerCase()) {
    const key = embed.url.searchParams.get('p') || watch.url.searchParams.get('p');
    if (key) {
      embed.url.pathname = '/play/embed/' + embed.id + '/';
      embed.url.searchParams.set('p', key);
      watch.url.pathname = '/video/private/' + watch.id + '/';
      watch.url.searchParams.set('p', key);
    }
  }
  let watchUrl = watch?.url.href;
  if (embed && (!watch || embed.id.toLowerCase() !== watch.id.toLowerCase())) {
    const path = embed.url.searchParams.has('p') ? 'video/private/' : 'video/';
    watchUrl = 'https://rutube.ru/' + path + embed.id + '/' + embed.url.search;
  }
  return { title, short: row.short === true, poster: imageURL(row.poster, base), embedUrl: embed?.url.href, watchUrl };
}

let stopActivePlayer;

export function videoCard(video) {
  const card = element('article', video.short ? 'video-card short-video' : 'video-card');
  const stage = element('div', 'video-stage');
  const details = element('div', 'video-details');
  const title = element('h3', 'video-title', video.title);
  const alternate = element('a', 'video-alternate', 'Открыть на RUTUBE');
  alternate.href = video.watchUrl;
  alternate.setAttribute('aria-label', 'Открыть на RUTUBE — ' + video.title);
  const detailsNote = element('p', 'video-size-note');
  details.append(title, alternate, detailsNote);
  card.append(stage, details);

  if (video.poster) {
    const img = element('img', 'video-poster');
    img.alt = '';
    img.width = 1280;
    img.height = video.short ? 2276 : 720;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => img.remove(), { once: true });
    img.src = video.poster;
    stage.append(img);
  }
  if (!video.embedUrl) {
    detailsNote.textContent = 'Запись доступна по ссылке на RUTUBE.';
    return card;
  }

  const play = element('button', 'video-play', 'Смотреть');
  play.type = 'button';
  play.hidden = true;
  play.setAttribute('aria-label', 'Смотреть видео — ' + video.title);
  stage.append(play);
  let frame;

  function fits() {
    if (video.short && !frame) return card.parentElement?.clientWidth >= 320;
    const rect = stage.getBoundingClientRect();
    return rect.width >= 320 && rect.height >= 180;
  }
  function updateSize() {
    const available = fits();
    if (!available && frame) {
      if (document.activeElement === frame) alternate.focus({ preventScroll: true });
      stop();
    }
    play.hidden = !available || Boolean(frame);
    detailsNote.hidden = available;
    detailsNote.textContent = available ? '' : 'Для этого размера экрана откройте видео на RUTUBE.';
  }
  function stop() {
    frame?.remove();
    frame = null;
    card.classList.remove('is-playing');
    play.hidden = !fits();
    if (stopActivePlayer === stop) stopActivePlayer = null;
  }
  play.addEventListener('click', () => {
    if (!fits()) {
      updateSize();
      alternate.focus({ preventScroll: true });
      return;
    }
    stopActivePlayer?.();
    stopActivePlayer = stop;
    card.classList.add('is-playing');
    frame = element('iframe');
    frame.title = video.title + ' — RUTUBE';
    frame.allow = 'autoplay; clipboard-write; picture-in-picture';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    const source = new URL(video.embedUrl);
    source.searchParams.set('autoplay', 'true');
    frame.src = source.href;
    play.hidden = true;
    stage.append(frame);
    if (video.short) card.scrollIntoView({ block: 'nearest' });
    frame.focus({ preventScroll: true });
  });
  new ResizeObserver(updateSize).observe(stage);
  return card;
}
