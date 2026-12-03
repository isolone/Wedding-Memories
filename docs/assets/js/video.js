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
  const durationSeconds = Number.isFinite(row.durationSeconds) && row.durationSeconds > 0 ? row.durationSeconds : null;
  return { title, author: text(row.author), short: row.short === true, durationSeconds,
    clockDuration: row.clockDuration === true, poster: imageURL(row.poster, base), embedUrl: embed?.url.href, watchUrl };
}

function durationLabel(seconds, clockDuration) {
  if (seconds < 60 && !clockDuration) return seconds.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' с';
  const rounded = Math.round(seconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor(rounded / 60) % 60;
  return (hours ? hours + ':' + String(minutes).padStart(2, '0') : minutes) + ':' + String(rounded % 60).padStart(2, '0');
}

let activePlayer;

function launchPlayer(video, card, play, alternate) {
  activePlayer?.(false);
  const dialog = element('dialog', 'video-dialog');
  dialog.setAttribute('aria-label', video.title + ' — видеоплеер');
  const controls = element('div', 'player-controls');
  const close = element('button', 'video-close', 'Закрыть плеер');
  close.type = 'button';
  close.autofocus = true;
  const retry = element('button', 'video-retry', 'Повторить запуск');
  retry.type = 'button';
  const loading = element('p', 'player-loading', 'Загружаем плеер RUTUBE…');
  loading.setAttribute('role', 'status');
  const stage = element('div', 'player-screen');
  controls.append(close, retry, alternate.cloneNode(true));
  dialog.append(controls, stage, loading);
  card.append(dialog);
  dialog.showModal();
  const rect = stage.getBoundingClientRect();
  if (rect.width < 320 || rect.height < 180) {
    dialog.close();
    dialog.remove();
    alternate.focus();
    return;
  }
  document.documentElement.classList.add('player-open');

  const source = new URL(video.embedUrl);
  source.searchParams.set('autoplay', 'true');
  const hint = 'Если видео не началось, повторите запуск или откройте его на RUTUBE.';
  let frame;
  let timer;

  function showOffline() {
    loading.textContent = 'Соединение потеряно. После восстановления сети повторите запуск.';
  }

  function start() {
    clearTimeout(timer);
    const next = element('iframe');
    next.title = video.title + ' — RUTUBE';
    next.allow = 'autoplay; clipboard-write; picture-in-picture';
    next.allowFullscreen = true;
    next.referrerPolicy = 'strict-origin-when-cross-origin';
    next.addEventListener('load', () => {
      if (frame !== next || !dialog.open) return;
      clearTimeout(timer);
      // The provider may have loaded a playback page or an error document.
      if (navigator.onLine) loading.textContent = hint;
    }, { once: true });
    frame = next;
    if (navigator.onLine) loading.textContent = 'Загружаем плеер RUTUBE…';
    else showOffline();
    next.src = source.href;
    stage.replaceChildren(next);
    timer = setTimeout(() => {
      if (navigator.onLine) loading.textContent = 'Плеер загружается дольше обычного. ' + hint;
    }, 8000);
  }

  function showRestored() {
    loading.textContent = 'Соединение восстановлено. ' + hint;
  }

  const resize = new ResizeObserver(() => {
    if (dialog.open && stage.clientWidth < 320) stop();
  });
  resize.observe(stage);
  window.addEventListener('offline', showOffline);
  window.addEventListener('online', showRestored);
  close.addEventListener('click', () => stop());
  retry.addEventListener('click', start);
  function stop(restoreFocus = true) {
    if (activePlayer !== stop) return;
    activePlayer = null;
    clearTimeout(timer);
    window.removeEventListener('offline', showOffline);
    window.removeEventListener('online', showRestored);
    resize.disconnect();
    frame?.remove();
    if (dialog.open) dialog.close();
    dialog.remove();
    document.documentElement.classList.remove('player-open');
    if (restoreFocus) {
      (getComputedStyle(play).display === 'none' ? alternate : play).focus({ preventScroll: true });
    }
  }
  activePlayer = stop;
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    stop();
  });
  dialog.addEventListener('close', () => stop(), { once: true });
  start();
}

export function videoCard(video, main = false) {
  const card = element('article', video.short ? 'video-card short-video' : 'video-card');
  card.setAttribute('aria-label', video.title);
  const stage = element('div', 'video-stage');
  const details = element('div', 'video-details');
  if (!main) details.append(element('h4', 'video-title', video.title));
  if (video.author) details.append(element('p', 'video-author', 'Автор — ' + video.author));
  if (video.durationSeconds) {
    const duration = element('time', 'video-duration', durationLabel(video.durationSeconds, video.clockDuration));
    duration.dateTime = 'PT' + video.durationSeconds + 'S';
    duration.setAttribute('aria-label', 'Длительность ' + duration.textContent);
    details.append(duration);
  }
  const alternate = element('a', 'video-alternate', 'Открыть на RUTUBE');
  alternate.href = video.watchUrl;
  alternate.setAttribute('aria-label', 'Открыть на RUTUBE — ' + video.title);
  details.append(alternate);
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
  if (video.embedUrl) {
    const play = element('button', 'video-play', 'Смотреть');
    play.type = 'button';
    play.setAttribute('aria-label', 'Смотреть видео — ' + video.title);
    play.setAttribute('aria-haspopup', 'dialog');
    play.addEventListener('click', () => launchPlayer(video, card, play, alternate));
    const note = element('p', 'video-size-note', 'На этом экране запись можно посмотреть на RUTUBE.');
    stage.append(play);
    details.append(note);
  }
  return card;
}
