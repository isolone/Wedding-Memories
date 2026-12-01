'use strict';

// The benchmark starts an isolated loopback server and saves results outside docs.
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const auditDir = path.join(root, '.local-audit');
const cli = process.env.WM_LIGHTHOUSE_CLI || path.join(auditDir, 'node_modules/lighthouse/cli/index.js');
const {serve} = require('./host.cjs');

async function measure(name, url, iteration, profile) {
  const file = path.join(auditDir, name + '-' + profile + '-' + iteration + '.json');
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, url, ...(profile === 'desktop' ? ['--preset=desktop'] : []), '--only-categories=performance,accessibility',
      '--chrome-flags=--headless=new --disable-extensions --disable-background-networking',
      '--quiet', '--output=json', '--output-path=' + file], { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error('Lighthouse exit ' + code)));
  });
  const report = JSON.parse(await fs.readFile(file, 'utf8'));
  if (report.runtimeError) throw new Error(report.runtimeError.message);
  const { performance, accessibility } = report.categories;
  const metrics = {
    performance: Math.round(performance.score * 100),
    accessibility: Math.round(accessibility.score * 100),
    lcpMs: Math.round(report.audits['largest-contentful-paint'].numericValue),
    cls: report.audits['cumulative-layout-shift'].numericValue
  };
  console.log(name, iteration, metrics);
  return {
    name, iteration, url, time: report.fetchTime, version: report.lighthouseVersion,
    browser: report.environment?.hostUserAgent, emulation: report.configSettings.formFactor,
    throttlingMethod: report.configSettings.throttlingMethod,
    throttling: report.configSettings.throttling, metrics,
    warnings: report.runWarnings,
    accessibilityFindings: accessibility.auditRefs.map(ref => report.audits[ref.id])
      .filter(audit => typeof audit.score === 'number' && audit.score < 1).map(audit => audit.id)
  };
}

(async () => {
  await fs.mkdir(auditDir, {recursive: true});
  const server = await serve('/Wedding-Memories/');
  const results = [];
  try {
    for (const [name, url] of [['home',server.base],['gallery',server.base+'gallery.html']]) {
      for (const profile of ['mobile','desktop']) {
        for (let iteration = 1; iteration <= 3; iteration++) {
          results.push(await measure(name, url, iteration, profile));
        }
      }
    }
    await fs.writeFile(path.join(auditDir, 'summary.json'), JSON.stringify(results, null, 2));
  } finally { await server.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
