'use strict';

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');

const docs = path.resolve(__dirname, '../docs');
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.mjs': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon'
};

async function serve(prefix, overlay = new Map(), port = 0) {
  // Two independent origins reveal accidental root-relative paths even if both layouts are tested together.
  const missingPage = await fs.readFile(path.join(docs, '404.html'));
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (!pathname.startsWith(prefix)) throw new Error('Unserved prefix');
      const relative = pathname.slice(prefix.length);
      const file = path.resolve(docs, relative || 'index.html');
      if (!file.startsWith(docs + path.sep)) throw new Error('Unserved path');
      const bytes = overlay.has(relative) ? overlay.get(relative) : await fs.readFile(file);
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store' }).end(bytes);
    } catch {
      const documentRequest = req.headers['sec-fetch-dest'] === 'document' ||
        (req.headers.accept || '').includes('text/html');
      res.writeHead(404, { 'Content-Type': documentRequest ? types['.html'] : 'text/plain; charset=utf-8' })
        .end(documentRequest ? missingPage : 'Missing');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    base: 'http://127.0.0.1:' + server.address().port + prefix,
    close: () => new Promise(resolve => server.close(resolve))
  };
}

module.exports = { docs, serve };
