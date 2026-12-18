import { element } from './catalog.js';
import { deliver, read, save, token } from './delivery.js';

const photoTags = [
  'Ретушь кожи и морщинок', 'Цвет и оттенок кожи', 'Цвет одежды', 'Освещение, тени и блики',
  'Глаза и выражение лица', 'Причёска и волосы', 'Задний план и лишние объекты',
  'Яркость и насыщенность фотографии', 'Вернуть обработку Екатерины', 'Другое'
];
const generalTags = ['Фотографии понравились', 'Впечатления о фотографиях', 'Пожелание молодожёнам',
  'Проблема на сайте', 'Идея для улучшения'];
const examples = [
  'Немного смягчить морщинки на лице у Кати', 'Поправить цвет моего платья, в жизни оно было другого оттенка',
  'Убрать прыщик или покраснение на лице', 'Сделать лицо немного светлее', 'Убрать жёлтый оттенок кожи',
  'Убрать блик с очков', 'Поправить выбившиеся волосы', 'Убрать постороннего человека на заднем плане',
  'Сделать фотографию ярче и насыщеннее', 'Вернуть первоначальную обработку фотографа',
  'Если возможно, исправить прикрытые глаза'
];

function button(title) {
  const b = element('button', '', title);
  b.type = 'button';
  return b;
}

export function feedback(photo) {
  if (document.querySelector('.letter[open]')) return;
  const id = photo?.id || '';
  const key = 'draft/' + (id || 'general');
  const draft = read(key) || {};
  const salt = draft.salt || token();
  const url = new URL(photo ? 'gallery.html?open=1#' + id : './', document.baseURI).href;
  const heading = photo ? 'Предложить исправление' : 'Оставить отзыв или пожелание';
  const subject = photo ? 'Кадр ' + photo.frame + ' · ' + id : 'Виталию и Дарье';
  const dialog = element('dialog', 'letter');
  dialog.setAttribute('aria-labelledby', 'letter-title');
  const head = element('div', 'letter-head');
  const title = element('h2', '', heading);
  title.id = 'letter-title';
  const close = button('×');
  close.setAttribute('aria-label', 'Закрыть');
  close.autofocus = true;
  close.onclick = () => dialog.close();
  head.append(title, close);
  const form = element('form');
  const content = element('fieldset', 'letter-fields');
  const nameLabel = element('label', 'letter-label', 'Ваше имя');
  const name = element('input');
  name.autocomplete = 'given-name';
  name.maxLength = 100;
  name.required = true;
  name.value = draft.name || read('name') || '';
  nameLabel.append(name);
  if (photo) {
    const hints = element('details');
    const list = element('ul');
    for (const line of examples) list.append(element('li', '', line));
    hints.append(element('summary', '', 'Что можно исправить?'),
      element('p', '', 'Если вам хотелось бы что-то изменить на фотографии, оставьте пожелание. Мы постараемся учесть его при окончательной обработке, сохранив естественность снимка и настоящую внешность людей.'), list);
    content.append(hints);
  }
  const options = element('fieldset', 'letter-options');
  options.append(element('legend', '', 'Можно выбрать несколько тем'));
  const boxes = (photo ? photoTags : generalTags).map(tag => {
    const label = element('label');
    const box = element('input');
    box.type = 'checkbox';
    box.value = tag;
    box.checked = draft.tags?.includes(tag) || false;
    label.append(box, tag);
    options.append(label);
    return box;
  });
  const noteLabel = element('label', 'letter-label', photo ? 'Кого и что вы хотели бы поправить?' : 'Ваши слова');
  const note = element('textarea');
  note.rows = 3;
  note.maxLength = 6000;
  note.value = draft.text || '';
  noteLabel.append(note);
  const saved = element('p', 'letter-saved');
  const submit = button('Отправить ' + (photo ? 'пожелание' : 'отзыв'));
  submit.type = 'submit';
  submit.className = 'letter-submit';
  const status = element('p', 'letter-status');
  status.setAttribute('role', 'status');
  content.append(nameLabel, options, noteLabel, saved, submit);
  const other = element('details', 'letter-other');
  const copy = button('Скопировать текст');
  const file = element('a', '', 'Сохранить файл');
  file.download = 'Wedding-' + (id || 'Memories') + '.txt';
  const tg = element('a', '', 'Открыть Telegram');
  tg.target = '_blank';
  tg.rel = 'noopener noreferrer';
  const text = element('textarea');
  text.readOnly = true;
  text.rows = 4;
  text.setAttribute('aria-label', 'Текст для отправки');
  const tip = element('p');
  const copyStatus = element('p');
  copyStatus.setAttribute('role', 'status');
  other.append(element('summary', '', 'Telegram, копия или файл'), text, copy, file, tg, tip, copyStatus);
  const fields = () => ({
    type: photo ? 'photo' : 'general', id, name: name.value.trim(),
    tags: boxes.filter(b => b.checked).map(b => b.value), text: note.value
  });
  const revoke = () => { if (file.hasAttribute('href')) URL.revokeObjectURL(file.href); };
  function backup() {
    revoke();
    const row = fields();
    text.value = [subject, url, row.name, row.tags.join(' · '), row.text].filter(Boolean).join('\n');
    file.href = URL.createObjectURL(new Blob(['\uFEFF', text.value], {type:'text/plain;charset=utf-8'}));
    const link = new URL('https://t.me/share/url');
    link.searchParams.set('url', url);
    link.searchParams.set('text', text.value.replace(url, ''));
    const long = link.href.length > 1900;
    tg.href = long ? 'https://t.me/share/url?url=' + encodeURIComponent(url) : link.href;
    tg.textContent = long ? 'Открыть Telegram со ссылкой' : 'Открыть Telegram';
    tip.textContent = (long ? 'Сначала скопируйте текст и вставьте его в чат или прикрепите файл. ' : '') +
      'Выберите личный чат Виталия или Дарьи и подтвердите отправку в Telegram.';
    copyStatus.textContent = '';
  }
  other.ontoggle = () => { if (other.open) backup(); };
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(text.value); copyStatus.textContent = 'Текст скопирован.'; }
    catch { text.focus(); text.select(); text.setSelectionRange(0, text.value.length); copyStatus.textContent = 'Скопируйте выделенный текст.'; }
  };
  function persist() {
    const row = fields();
    save('name', row.name);
    const ok = save(key, {...row, salt});
    saved.textContent = ok ? 'Черновик сохранён в этом браузере.' : 'Браузер не сохраняет черновик. Сделайте копию перед выходом.';
    if (other.open) backup();
    return ok;
  }
  content.oninput = () => { status.textContent = ''; persist(); };
  if (draft.salt) saved.textContent = 'Мы восстановили ваш черновик.';
  let busy = false;
  form.onsubmit = async e => {
    e.preventDefault();
    if (busy) return;
    const row = fields();
    if (!row.name) { name.focus(); status.textContent = 'Укажите имя.'; return; }
    if (!row.text.trim() && !row.tags.length) { status.textContent = 'Выберите тему или напишите несколько слов.'; return; }
    persist();
    busy = content.disabled = true;
    // The deployed journal validates photo IDs against the first 689 entries.
    // Include a permanent reference on the general channel for later additions.
    const entry = photo?.extended ? {
      ...row, type: 'general', id: '', photoId: id,
      text: [subject, url, row.text].filter(Boolean).join('\n')
    } : row;
    const ok = await deliver([entry], salt, status);
    busy = false;
    if (ok) {
      const current = read(key);
      if (JSON.stringify(current) === JSON.stringify({...row, salt})) save(key, null);
      content.hidden = true;
      other.hidden = true;
      const done = button('Закрыть');
      done.className = 'letter-submit';
      done.onclick = close.onclick;
      form.append(done);
      done.focus();
    } else {
      content.disabled = false;
      submit.textContent = 'Повторить отправку';
      other.open = true;
      status.scrollIntoView({block:'center'});
    }
  };
  form.append(content, status, other);
  dialog.append(head, element('p', 'letter-subject', subject),
    element('p', 'letter-privacy', 'Сообщение увидят Виталий и Дарья. На сайте оно не появится.'), form);
  // Keep the lightbox from handling arrow keys, Escape and zoom shortcuts while typing.
  dialog.onkeydown = e => e.stopPropagation();
  dialog.onclose = () => { revoke(); dialog.remove(); };
  (document.querySelector('.pswp') || document.body).append(dialog);
  dialog.showModal();
}
document.querySelectorAll('[data-letter]').forEach(b => b.onclick = () => feedback());
