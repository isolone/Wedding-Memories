import { counted } from './catalog.js';

const dayLength = 86400000;
const samara = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Samara', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

function parts(date) {
  return Object.fromEntries(samara.formatToParts(date).map(part => [part.type, part.value]));
}

export function calendarDays(date, now = new Date()) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const wedding = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(wedding.getTime()) || wedding.toISOString().slice(0, 10) !== date) return null;
  const { year, month, day } = parts(now);
  return (Date.UTC(+year, +month - 1, +day) - wedding.getTime()) / dayLength;
}

export function setWeddingDates(date, nodes) {
  if (calendarDays(date) === null) return;
  const format = new Intl.DateTimeFormat('ru', {
    timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric'
  });
  const label = format.formatToParts(new Date(date + 'T00:00:00Z'))
    .filter(part => part.type !== 'literal').map(part => part.value).join(' ');
  for (const node of nodes) {
    node.dateTime = date;
    node.textContent = label;
  }
}

export function startCounter(node, date) {
  let timer;
  function update() {
    clearTimeout(timer);
    const now = new Date();
    const days = calendarDays(date, now);
    if (days === null) {
      node.textContent = 'Дата свадьбы недоступна';
      return;
    }
    if (days === 0) {
      node.textContent = 'Сегодня день нашей свадьбы';
    } else {
      const interval = counted(Math.abs(days), 'день', 'дня', 'дней');
      node.textContent = days > 0 ? 'Мы женаты ' + interval : 'До свадьбы ' + interval;
    }
    const { hour, minute, second } = parts(now);
    const elapsed = ((+hour * 60 + +minute) * 60 + +second) * 1000 + now.getMilliseconds();
    timer = setTimeout(update, dayLength - elapsed + 10);
  }
  update();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) update();
  });
  window.addEventListener('pageshow', update);
}
