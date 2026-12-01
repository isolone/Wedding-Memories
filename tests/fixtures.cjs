'use strict';

// These catalogues and pictures exist only in the browser test. The static server serves docs/ read-only.
const videoId = '1234567890abcdef1234567890abcdef';
const extraId = '234567890abcdef1234567890abcdef1';
const assetDir = 'assets/images/qa-fixture/';
const remoteHost = 'downloads.example.org';

function video(id, title) {
  return {
    title,
    embedUrl: 'https://rutube.ru/play/embed/' + id + '/',
    watchUrl: 'https://rutube.ru/video/' + id + '/',
    poster: assetDir + '01-thumb.jpg'
  };
}

function catalogues(site) {
  const photos = Array.from({ length: 14 }, (_, index) => {
    const number = String(index + 1).padStart(2, '0');
    const [width, height] = [[1440, 960], [900, 1350], [1200, 1200], [1440, 900]][index % 4];
    return {
      id: 'qa-' + number, src: assetDir + number + '.jpg', thumb: assetDir + number + '-thumb.jpg',
      width, height, alt: 'Геометрическая тестовая композиция ' + number,
      albumIds: [...(index < 5 ? ['line'] : []), ...(index >= 4 ? ['circle'] : [])]
    };
  });
  photos[0].originalUrl = assetDir + '01-original.jpg';
  photos[1].originalUrl = 'https://' + remoteHost + '/qa-02.jpg';
  return {
    site: {
      ...site,
      previewPhotoIds: photos.slice(0, 8).map(photo => photo.id),
      allowedDownloadHosts: [remoteHost],
      downloads: [{ title: 'Тестовый локальный оригинал', url: photos[0].originalUrl },
        { title: 'Тестовое внешнее хранилище', url: 'https://' + remoteHost + '/qa-archive.zip' }]
    },
    albums: [{ id: 'line', title: 'Линии' }, { id: 'circle', title: 'Окружности' }],
    photos,
    videos: { film: video(videoId, 'Тестовый плеер'), videos: [{
      ...video(extraId, 'Второй тестовый плеер'),
      watchUrl: 'https://rutube.ru/video/private/' + extraId + '/?p=qa-fixture'
    }] },
    timeline: [{ title: 'Тестовая запись', description: 'Проверка хронологии на синтетических данных.',
      time: '12:30', photoId: photos[0].id, albumId: 'line' }]
  };
}

async function makeImages(browser, photos) {
  const page = await browser.newPage();
  const files = new Map();
  try {
    for (const [index, photo] of photos.entries()) {
      for (const kind of ['src', 'thumb']) {
        const jpeg = await page.evaluate(({ index, photo, thumb }) => {
          const ratio = thumb ? Math.min(1, 520 / Math.max(photo.width, photo.height)) : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(photo.width * ratio);
          canvas.height = Math.round(photo.height * ratio);
          const ctx = canvas.getContext('2d');
          const colors = [['#eadcc8', '#76584d'], ['#d3c7b5', '#545e55'],
            ['#c5ced0', '#4b5964'], ['#dfc9c6', '#805d65']];
          const [paper, ink] = colors[index % colors.length];
          const w = canvas.width, h = canvas.height, unit = Math.min(w, h);
          ctx.fillStyle = paper;
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = ink;
          ctx.lineWidth = Math.max(1, unit * 0.006);
          ctx.beginPath();
          if (index % 2 === 0) {
            for (let n = 0; n < 6; n++) {
              ctx.moveTo(w * 0.06, h * (0.32 + n * 0.05));
              ctx.lineTo(w * 0.94, h * (0.08 + n * 0.075));
            }
          } else {
            for (let n = 0; n < 4; n++) {
              const radius = unit * (0.10 + n * 0.055);
              ctx.moveTo(w * 0.5 + radius, h * 0.37);
              ctx.arc(w * 0.5, h * 0.37, radius, 0, Math.PI * 2);
            }
          }
          ctx.stroke();
          ctx.fillStyle = '#26211f';
          ctx.font = '500 ' + Math.round(unit * 0.043) + 'px sans-serif';
          ctx.fillText('ТЕСТОВЫЙ КАДР ' + String(index + 1).padStart(2, '0'), w * 0.06, h * 0.88);
          return canvas.toDataURL('image/jpeg', 0.80).split(',')[1];
        }, { index, photo, thumb: kind === 'thumb' });
        files.set(photo[kind], Buffer.from(jpeg, 'base64'));
      }
    }
    files.set(photos[0].originalUrl, files.get(photos[0].src));
    return files;
  } finally {
    await page.close();
  }
}

module.exports = { catalogues, makeImages, assetDir };
