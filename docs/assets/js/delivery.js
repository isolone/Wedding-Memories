// Public write-only web app URL. Never put credentials or the journal URL here.
const endpoint = 'https://script.google.com/macros/s/AKfycbwbcqH7hy2WFPJKODrinv8vBwdL0EigohL3xcgmwFXSsXT3P_nC-_ZVk0r0T0OvuYUjqQ/exec';
const memory = new Map();
const failed = new Set();
const prefix = 'wm-feedback-v2/';
export function read(key) {
  if (failed.has(key)) return memory.get(key);
  try { return JSON.parse(localStorage.getItem(prefix + key)); }
  catch { return memory.get(key); }
}
export function save(key, value) {
  memory.set(key, value);
  try {
    localStorage.setItem(prefix + key, JSON.stringify(value));
    failed.delete(key);
    return true;
  } catch { failed.add(key); return false; }
}

export function token() {
  const values = crypto.getRandomValues(new Uint32Array(4));
  return [...values].map(x => x.toString(16).padStart(8, '0')).join('');
}

async function stamp(row, salt) {
  const bytes = new TextEncoder().encode(JSON.stringify([salt, row]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return { ...row, key: [...hash].map(x => x.toString(16).padStart(2, '0')).join('') };
}

// A lost response must not duplicate a submission on retry, even after reloading.
export async function deliver(rows, salt, status) {
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(endpoint)) {
    status.textContent = 'Прямая отправка пока недоступна. Передайте сообщение лично через Telegram или сохраните файл.';
    return false;
  }
  let done = 0;
  try {
    if (!rows.length) throw Error();
    do {
      status.textContent = rows.length > 1 ? 'Отправляем оценки… Подтверждено ' + done + ' из ' + rows.length : 'Отправляем…';
      const batch = [];
      let size = 0;
      for (const row of rows.slice(done, done + 100)) {
        const part = await stamp(row, salt);
        size += new TextEncoder().encode(JSON.stringify(part)).length + 1;
        if (size > 490000 || row.text.length > 45000) break;
        batch.push(part);
      }
      if (!batch.length) throw Error();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45000);
      try {
        const response = await fetch(endpoint, {
          method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
          body: JSON.stringify({ app: 'wm-family-2', rows: batch })
        });
        if (!response.ok) throw Error();
        const result = await response.json();
        if (result.ok !== true || !Array.isArray(result.keys) || result.keys.length !== batch.length ||
            !batch.every((row, i) => row.key === result.keys[i])) throw Error();
        done += batch.length;
      } finally { clearTimeout(timer); }
    } while (done < rows.length);
    status.textContent = 'Спасибо! Получение подтверждено.' + (done > 1 ? ' Принято оценок — ' + done + '.' : '');
    return true;
  } catch {
    status.textContent = (done ? 'Подтверждено ' + done + ' из ' + rows.length + '. ' : '') +
      'Нет подтверждения доставки. Повторите отправку или выберите другой способ ниже.';
    return false;
  }
}
