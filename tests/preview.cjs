'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const { docs, serve } = require('./host.cjs');
const { catalogues, makeImages } = require('./fixtures.cjs');

async function main() {
  const site = JSON.parse(await fs.readFile(path.join(docs, 'data/site.json'), 'utf8'));
  const data = catalogues(site);
  // Human review uses only the local sample original. External player configuration is exercised
  // in acceptance.cjs, where every synthetic RUTUBE request is intercepted before networking.
  data.videos = { film: null, videos: [] };
  data.site.allowedDownloadHosts = [];
  data.site.downloads = data.site.downloads.slice(0, 1);
  delete data.photos[1].originalUrl;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let overlay;
  try {
    overlay = await makeImages(browser, data.photos);
  } finally {
    await browser.close();
  }
  for (const [key, value] of Object.entries(data)) overlay.set('data/' + key + '.json', JSON.stringify(value));
  const server = await serve('/Wedding-Memories/', overlay, Number(process.env.WM_PREVIEW_PORT || 0));
  console.log('Синтетическая галерея для локальной приёмки: ' + server.base + 'gallery.html');
  console.log('Для остановки нажмите Ctrl+C.');
  process.once('SIGINT', async () => { await server.close(); });
}

main().catch(error => { console.error(error); process.exitCode = 1; });
