import { deliver, read as stored, save as remember, token } from './delivery.js';

const $ = id => document.getElementById(id);
const modes = [...document.querySelectorAll('[data-mode]')];
const votes = [...document.querySelectorAll('[data-vote]')];
const storageKey = 'wm-family-v1/';
const reviews = new Map(), pending = new Set();
const canvas = $('canvas'), frame = $('frame'), divider = $('divider');
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
let photos, current, index, mode = 'split', request = 0, ready = false;
let cut = 50, zoom = 1, cx = .5, cy = .5, face = -1;
let width, height, imageW, imageH;
let largeRequested = false;
const pointers = new Map();
let gesture = null;

function read(key) {
  try { return localStorage.getItem(storageKey + key); } catch { return null; }
}

function restore(n) {
  try {
    const entry = JSON.parse(read(n));
    if (entry && typeof entry.note === 'string' && ['', 'before', 'after', 'edit'].includes(entry.vote)
        && (entry.vote || entry.note.trim())) {
      reviews.set(n, entry);
      return;
    }
  } catch { /* Skip a damaged entry without affecting any other photograph. */ }
  reviews.delete(n);
}

function showRating() {
  const entry = reviews.get(current.n);
  $('note').value = entry?.note || '';
  for (const button of votes) button.setAttribute('aria-pressed', String(entry?.vote === button.dataset.vote));
  showSaveState();
}

function showSaveState() {
  $('total').textContent = reviews.size;
  $('saved').classList.toggle('error', pending.size > 0);
  $('saved').textContent = pending.size
    ? 'Браузер не сохранил изменения. Отправьте оценки до закрытия страницы.'
    : reviews.has(current.n) ? 'Сохранено в этом браузере' : 'Оценки сохраняются в этом браузере автоматически.';
}

function save(vote) {
  const n = current.n, note = $('note').value;
  if (vote || note.trim()) reviews.set(n, { vote, note });
  else reviews.delete(n);
  try {
    if (reviews.has(n)) localStorage.setItem(storageKey + n, JSON.stringify(reviews.get(n)));
    else localStorage.removeItem(storageKey + n);
    pending.delete(n);
  } catch { pending.add(n); }
  showSaveState();
}
$('note').oninput = () => save(reviews.get(current.n)?.vote || '');
for (const button of votes) button.onclick = () => {
  save(button.getAttribute('aria-pressed') === 'true' ? '' : button.dataset.vote);
  showRating();
};
window.addEventListener('storage', e => {
  if (!current || (e.key && !e.key.startsWith(storageKey))) return;
  for (const {n} of photos) {
    if (e.key && e.key !== storageKey + n) continue;
    if (pending.has(n) || (n === current.n && document.activeElement === $('note'))) continue;
    restore(n);
    if (n === current.n) showRating();
  }
  showSaveState();
});

// Both layers share one transform, including while a higher resolution image loads.
function compare() {
  $('before').hidden = mode === 'after';
  $('after').hidden = mode === 'before';
  $('after').style.clipPath = mode === 'split' ? 'inset(0 0 0 ' + cut + '%)' : '';
  divider.hidden = mode !== 'split';
  divider.style.left = cut + '%';
  divider.setAttribute('aria-valuenow', Math.round(cut));
  divider.setAttribute('aria-valuetext', 'Екатерина ' + Math.round(cut) + '%, финал ' + Math.round(100-cut) + '%');
  frame.classList.toggle('single', mode !== 'split');
  for (const b of modes) b.setAttribute('aria-pressed', String(mode === b.dataset.mode));
}
for (const b of modes) b.onclick = () => {
  if (mode === 'split' && b.dataset.mode === mode) cut = 50;
  mode = b.dataset.mode;
  compare();
  layout();
};
function setCut(value) { cut = clamp(value, 0, 100); compare(); }
divider.onkeydown = e => {
  const steps = { ArrowRight: cut+4, ArrowLeft: cut-4, Home: 0, End: 100 };
  if (!Object.hasOwn(steps, e.key)) return;
  e.stopPropagation();
  e.preventDefault();
  setCut(steps[e.key]);
};

function image(src, alt) {
  const img = new Image();
  img.draggable = false;
  img.alt = alt;
  img.decoding = 'async';
  img.src = src;
  return img;
}
function finalAsset(photo, size) {
  const folder = photo.n >= 324 && photo.n <= 331 ? 'compare-final/' : '';
  return 'assets/' + folder + size + '/' + photo.key + '.webp';
}
function upgrade() {
  if (largeRequested || zoom <= 1.05 || mode === 'before') return;
  largeRequested = true;
  const token = request;
  const big = image(finalAsset(current, 'large'), $('after').firstChild.alt);
  big.decode().then(() => {
    if (request !== token || zoom === 1) return;
    big.style.cssText = $('after').firstChild.style.cssText;
    $('after').replaceChildren(big);
  }).catch(() => { if (token === request) largeRequested = false; })
    .finally(() => { if (token === request && zoom === 1) largeRequested = false; });
}
function layout() {
  if (!ready) return;
  frame.classList.toggle('enlarged', zoom > 1);
  const W = canvas.clientWidth, H = canvas.clientHeight;
  const scale = Math.min(W / current.w, H / current.h);
  imageW = current.w * scale * zoom;
  imageH = current.h * scale * zoom;
  width = Math.min(W, imageW);
  height = Math.min(H, imageH);
  frame.style.width = width + 'px';
  frame.style.height = height + 'px';
  const dx = width / imageW / 2, dy = height / imageH / 2;
  cx = clamp(cx, dx, 1-dx);
  cy = clamp(cy, dy, 1-dy);
  const x = width/2 - cx*imageW, y = height/2 - cy*imageH;
  for (const img of frame.querySelectorAll('img')) {
    img.style.width = imageW + 'px';
    img.style.height = imageH + 'px';
    img.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
  }
  $('minus').disabled = $('fit').disabled = zoom === 1;
  $('plus').disabled = zoom >= 12;
  [...$('faces').querySelectorAll('button')].forEach((el,i) => el.setAttribute('aria-pressed', String(i === face)));
  upgrade();
}
new ResizeObserver(() => requestAnimationFrame(layout)).observe(canvas);
function magnify(value, x = cx, y = cy, i = -1) {
  if (!ready) return;
  zoom = clamp(value, 1, 12);
  cx = x; cy = y;
  face = zoom === 1 ? -1 : i;
  if (zoom === 1) cx = cy = .5;
  layout();
}
$('fit').onclick = () => magnify(1);
$('minus').onclick = () => magnify(zoom / 1.5);
$('plus').onclick = () => magnify(zoom * 1.5);

function startGesture() {
  const rect = frame.getBoundingClientRect();
  const [a,b] = pointers.values();
  const mx = rect.left + rect.width/2, my = rect.top + rect.height/2;
  if (b) {
    const midX = (a.x+b.x)/2, midY = (a.y+b.y)/2;
    gesture = { type:'pinch', distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)), zoom,
      u:cx+(midX-mx)/imageW, v:cy+(midY-my)/imageH, mx, my };
  } else {
    gesture = { type:mode === 'split' && (zoom === 1 || Math.abs(a.x-rect.left-width*cut/100)<24)
      ? 'cut' : 'pan', x:a.x, y:a.y, cx, cy, rect, mx, my };
  }
}
frame.onpointerdown = e => {
  if (!ready || e.button !== 0 || pointers.size >= 2) return;
  frame.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, {x:e.clientX,y:e.clientY});
  startGesture();
};
frame.onpointermove = e => {
  if (!pointers.has(e.pointerId) || !gesture) return;
  pointers.set(e.pointerId, {x:e.clientX,y:e.clientY});
  const [a,b] = pointers.values(), g = gesture;
  if (g.type === 'pinch' && b) {
    zoom = clamp(g.zoom*Math.hypot(a.x-b.x,a.y-b.y)/g.distance, 1, 12);
    face = -1;
    layout();
    cx = g.u-((a.x+b.x)/2-g.mx)/imageW;
    cy = g.v-((a.y+b.y)/2-g.my)/imageH;
    layout();
  } else if (g.type === 'cut') {
    setCut(100*(a.x-g.rect.left)/g.rect.width);
  } else if (g.type === 'pan' && zoom > 1) {
    cx = g.cx - (a.x-g.x)/imageW;
    cy = g.cy - (a.y-g.y)/imageH;
    layout();
  }
};
function endGesture(e) {
  if (!pointers.delete(e.pointerId)) return;
  const g = gesture;
  if (g && e.type === 'pointerup' && !g.ignoreTap && Math.hypot(e.clientX-g.x,e.clientY-g.y)<5) {
    if (g.type === 'cut') setCut(100*(e.clientX-g.rect.left)/g.rect.width);
    else if (g.type === 'pan' && zoom === 1) magnify(3, cx+(g.x-g.mx)/imageW, cy+(g.y-g.my)/imageH);
  }
  gesture = null;
  if (pointers.size) { startGesture(); gesture.ignoreTap = true; }
}
frame.onpointerup = frame.onpointercancel = frame.onlostpointercapture = endGesture;
frame.addEventListener('wheel', e => {
  if (e.ctrlKey || !ready || !e.deltaY) return;
  e.preventDefault();
  const r = frame.getBoundingClientRect();
  const z = clamp(zoom*(e.deltaY<0 ? 1.25 : .8),1,12);
  magnify(z,cx+(e.clientX-r.left-width/2)*(1-zoom/z)/imageW,cy+(e.clientY-r.top-height/2)*(1-zoom/z)/imageH);
}, {passive:false});

function faceButtons() {
  const faces = $('faces');
  faces.replaceChildren();
  if (current.faces.length) {
    const label = document.createElement('span');
    label.textContent = current.faces.length === 1 ? 'Лицо' : 'Лица';
    faces.append(label);
  }
  current.faces.forEach(([x,y],i) => {
    const b = document.createElement('button');
    b.textContent = i+1;
    b.setAttribute('aria-label','Увеличить лицо № ' + (i+1));
    b.onclick = () => {
      if (face === i) { magnify(1); return; }
      if (cut < 20 || cut > 80) setCut(50);
      const fit = Math.min(canvas.clientWidth/current.w,canvas.clientHeight/current.h);
      magnify(Math.max(2.5, 1/fit), x/10000, y/10000, i);
    };
    faces.append(b);
  });
  faces.scrollLeft = 0;
}
async function openPhoto(i) {
  if (!photos[i]) return;
  const token = ++request;
  index = i; current = photos[i];
  pointers.clear(); gesture = null;
  ready = false; largeRequested = false;
  frame.hidden = true;
  $('retry').hidden = true;
  $('loading').textContent = 'Открываем фото…';
  $('loading').hidden = false;
  canvas.classList.toggle('land',current.w > current.h);
  $('before').replaceChildren(); $('after').replaceChildren();
  face = -1; zoom = 1; cx = cy = .5; cut = 50;
  $('prev').disabled = !i;
  $('next').disabled = i === photos.length-1;
  const pos = document.createElement('small');
  pos.textContent = (i+1) + ' из ' + photos.length;
  $('number').replaceChildren('Кадр ' + current.n, pos);
  $('note').setAttribute('aria-label','Замечание к кадру ' + current.n);
  if (canvas.getBoundingClientRect().top < 0) window.scrollTo(0,0);
  for (const control of [...votes, $('note')]) control.disabled = true;
  showRating();
  faceButtons();
  compare();
  for (const button of document.querySelectorAll('.zoom button')) button.disabled = true;
  try { localStorage.setItem(storageKey+'last',current.n); } catch { /* Browsing works without storage. */ }
  history.replaceState(null,'','#'+current.n);
  const a = image('assets/compare/'+current.key+'.webp', 'Екатерина. '+current.alt);
  const b = image(finalAsset(current, 'photos'), 'Final Masterpiece. '+current.alt);
  try {
    await Promise.all([a.decode(),b.decode()]);
    if (token !== request) return;
    $('before').append(a); $('after').append(b);
    $('loading').hidden = true;
    frame.hidden = false;
    ready = true;
    for (const control of [...votes, $('note')]) control.disabled = false;
    for (const button of $('faces').querySelectorAll('button')) button.disabled = false;
    layout();
  } catch {
    if (token !== request) return;
    $('loading').textContent = 'Не удалось открыть обе версии кадра.';
    $('retry').hidden = false;
  }
}
$('prev').onclick = () => openPhoto(index-1);
$('next').onclick = () => openPhoto(index+1);
$('retry').onclick = () => openPhoto(index);

let page = 0;
const perPage = 30;
function list() {
  const q = $('find').value.trim(), chapter = $('chapter').value;
  return photos.filter(p => q ? p.n === Number(q) :
    chapter === 'rated' ? reviews.has(p.n) : chapter === 'empty' ? !reviews.has(p.n) :
    chapter === '' || p.s === Number(chapter));
}
function drawGrid() {
  const subset = list(), pages = Math.ceil(subset.length/perPage);
  page = clamp(page,0,Math.max(0,pages-1));
  $('page').textContent = pages ? 'Страница '+(page+1)+' из '+pages : 'Нет снимков';
  $('previousPage').disabled = !page;
  $('nextPage').disabled = page+1 >= pages;
  $('grid').replaceChildren();
  for (const p of subset.slice(page*perPage,(page+1)*perPage)) {
    const tile = document.createElement('button'), thumb = new Image();
    thumb.loading = 'lazy'; thumb.alt = ''; thumb.src = finalAsset(p, 'thumbs');
    tile.append(thumb,'№ '+p.n);
    if (p === current) tile.setAttribute('aria-current','true');
    if (reviews.has(p.n)) tile.classList.add('rated');
    tile.onclick = () => {
      $('picker').close();
      if (p !== current) openPhoto(photos.indexOf(p));
    };
    $('grid').append(tile);
  }
  $('grid').scrollTop = 0;
}
$('browse').onclick = () => {
  $('chapter').value = ''; $('find').value = '';
  page = Math.floor(index/perPage);
  $('picker').showModal(); drawGrid();
  const active = $('grid').querySelector('[aria-current]');
  if (active) $('grid').scrollTop = active.offsetTop - $('grid').offsetTop - 8;
};
$('previousPage').onclick = () => { page--; drawGrid(); };
$('nextPage').onclick = () => { page++; drawGrid(); };
$('find').oninput = () => { page=0; drawGrid(); };
$('find').onkeydown = e => { if (e.key === 'Enter' && list().length === 1) $('grid').firstChild.click(); };
$('chapter').onchange = () => { $('find').value=''; page=0; drawGrid(); };
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
document.onkeydown = e => {
  if (!current || document.querySelector('dialog[open]') || e.target.matches('input,select,textarea')
      || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === 'ArrowLeft') $('prev').click();
  if (e.key === 'ArrowRight') $('next').click();
  if (e.key === '1') modes[0].click();
  if (e.key === '2') modes[2].click();
  if (e.key === '0' || e.key === 'Escape') $('fit').click();
};

const names = { before:'Екатерина', after:'Финал', edit:'Доработать' };
let reportFile, parts = [];
function telegramLink(text) {
  const link = new URL('https://t.me/share/url');
  link.searchParams.set('url',location.origin + location.pathname);
  link.searchParams.set('text',text);
  return link.href;
}
function messages(text) {
  if (telegramLink(text).length <= 1900) return [text];
  const blocks = [];
  let block = '';
  for (const line of text.split('\n')) {
    if (telegramLink(block+'\n'+line).length > 1740 && block) {
      blocks.push(block);
      block = '';
    }
    // Long comments are split on Unicode characters, without dropping any text.
    if (telegramLink(line).length > 1740) {
      for (const c of line) {
        if (telegramLink(block+c).length > 1740) { blocks.push(block); block = ''; }
        block += c;
      }
    } else block += (block ? '\n' : '')+line;
  }
  if (block) blocks.push(block);
  return blocks.map((part,i) => 'Оценки · '+(i+1)+'/'+blocks.length+'\n'+part);
}
$('parts').onchange = () => {
  const part = parts[Number($('parts').value)];
  $('message').value = part;
  $('telegram').href = telegramLink(part);
  $('status').textContent = '';
};
function report() {
  const lines = ['Виталий и Дарья · 11.09.2026', 'Семейный выбор · кадров с отзывами — ' + reviews.size];
  if ($('reviewer').value.trim()) lines.push($('reviewer').value.trim());
  for (const p of photos) {
    const entry = reviews.get(p.n);
    if (!entry) continue;
    const label = names[entry.vote] || 'Замечание';
    const note = entry.note.trim();
    lines.push('№ ' + p.n + ' — ' + label + (note ? ' · ' + note : ''));
  }
  return lines.join('\n');
}
function textLinks(text) {
  parts = messages(text);
  $('parts').replaceChildren(...parts.map((_,i) => new Option('Часть '+(i+1)+' из '+parts.length,i)));
  $('parts').hidden = parts.length === 1;
  $('parts').value = '0';
  $('parts').onchange();
}
function useParts() {
  $('native').hidden = $('asText').hidden = true;
  $('telegram').hidden = false;
  $('how').textContent = 'Отправьте части по очереди или сохраните все оценки одним файлом и прикрепите его в Telegram.';
  textLinks($('message').value);
}
$('asText').onclick = useParts;
let sending = false;
const reviewer = $('reviewer');
const receipt = $('receipt');
const send = $('deliver');
send.onclick = async () => {
  const name = reviewer.value.trim();
  if (!name) {
    receipt.textContent = 'Укажите имя, чтобы мы узнали ваш отзыв.';
    reviewer.focus();
    return;
  }
  const rows = photos.filter(p => reviews.has(p.n)).map(p => {
    const entry = reviews.get(p.n);
    const id = p.key.startsWith('extra-') ? p.key : 'photo-' + p.key;
    return { type: 'compare', id, name, tags: [names[entry.vote] || 'Замечание'], text: entry.note };
  });
  if (!rows.length || sending) return;
  const salt = stored('review-key') || token();
  remember('review-key', salt);
  remember('name', name);
  sending = reviewer.disabled = send.disabled = true;
  const ok = await deliver(rows, salt, receipt);
  sending = reviewer.disabled = send.disabled = false;
  if (!ok) {
    send.textContent = 'Повторить отправку';
    $('fallback').open = true;
  } else {
    send.hidden = true;
    receipt.textContent += ' Оценки остались в вашем браузере.';
  }
};
reviewer.oninput = () => {
  remember('name',reviewer.value);
  receipt.textContent = '';
  send.hidden = false;
  prepareBackup();
};
function prepareBackup() {
  if ($('file').hasAttribute('href')) URL.revokeObjectURL($('file').href);
  const text = report();
  $('message').value = text;
  reportFile = new File(['\uFEFF', text], 'Wedding-Memories.txt', {type:'text/plain'});
  $('file').href = URL.createObjectURL(reportFile);
  const short = telegramLink(text).length <= 1900;
  const canShareFile = !!(!short && navigator.share && navigator.canShare?.({files:[reportFile]}));
  $('parts').hidden = true;
  $('telegram').hidden = canShareFile;
  $('native').hidden = $('asText').hidden = !canShareFile;
  if (short) {
    textLinks(text);
    $('how').textContent = 'Выберите личный чат Виталия или Дарьи в Telegram и подтвердите отправку.';
  } else if (canShareFile) {
    $('how').textContent = 'Нажмите «Поделиться файлом» и выберите Telegram, чтобы передать весь список сразу.';
  } else useParts();
}
$('results').onclick = () => {
  const count = reviews.size;
  $('empty').hidden = !!count;
  $('output').hidden = !count;
  $('summary').textContent = count ? 'Кадров с отзывами — ' + count + ' из ' + photos.length : '';
  $('status').textContent = '';
  if (count) {
    if (!sending) {
      reviewer.value = stored('name') || '';
      receipt.textContent = 'Передадим все сохранённые здесь оценки и замечания. Их увидят только Виталий и Дарья.';
      send.hidden = false;
      send.textContent = 'Передать оценки Виталию и Дарье';
      $('fallback').open = false;
    }
    prepareBackup();
  }
  $('share').showModal();
};
$('share').onclose = () => {
  if ($('file').hasAttribute('href')) URL.revokeObjectURL($('file').href);
  $('file').removeAttribute('href');
  $('telegram').removeAttribute('href');
  $('message').value = '';
};
$('native').onclick = async () => {
  try {
    await navigator.share({ files:[reportFile] });
  } catch (e) {
    if (e.name !== 'AbortError') $('status').textContent = 'Сохраните файл и прикрепите его к сообщению в Telegram.';
  }
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(report());
    $('status').textContent = 'Скопировано. Вставьте текст в чат Telegram.';
  } catch {
    $('message').value = report();
    $('message').focus(); $('message').select();
    $('message').setSelectionRange(0, $('message').value.length);
    $('status').textContent = 'Текст выделен. Выберите «Копировать» и вставьте его в чат.';
  }
};

window.addEventListener('hashchange', () => {
  if (!current) return;
  const i = photos.findIndex(p => p.n === Number(location.hash.slice(1)));
  if (i < 0) history.replaceState(null,'','#'+current.n);
  else if (index !== i) openPhoto(i);
});

async function init() {
  const response = await fetch('data/compare.json');
  if (!response.ok) throw new Error('Catalog unavailable');
  const data = await response.json();
  photos = data.photos.filter(p => Number.isSafeInteger(p.n) && p.n>0 &&
    /^(extra-)?\d+$/.test(p.key) && Array.isArray(p.faces) && p.w>0 && p.h>0);
  if (!photos.length) throw new Error('Empty catalog');
  data.sections.forEach((title,i) => $('chapter').add(new Option(title,String(i))));
  photos.forEach(p => restore(p.n));
  const target = Number(location.hash.slice(1) || read('last'));
  $('startup').hidden = true;
  document.querySelector('main').hidden = false;
  $('results').disabled = false;
  await openPhoto(Math.max(0,photos.findIndex(p => p.n === target)));
}
init().catch(() => {
  $('startup').hidden = false;
  $('startup').textContent = 'Не удалось открыть список фотографий. Обновите страницу.';
});
