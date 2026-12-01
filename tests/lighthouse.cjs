'use strict';

// Run after the browser suite. Start the two loopback previews described in project/TESTING.md.
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const auditDir = path.join(root, '.local-audit');
const cli = path.join(auditDir, 'node_modules/lighthouse/cli/index.js');
const cases = {
  home: 'http://127.0.0.1:8765/',
  gallery: 'http://127.0.0.1:8765/gallery.html',
  galleryFixture: 'http://127.0.0.1:8766/Wedding-Memories/gallery.html'
};

async function measure(name, url, iteration) {
  const file = path.join(auditDir, name + '-' + iteration + '.json');
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, url, '--only-categories=performance,accessibility',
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
  const results = [];
  for (const [name, url] of Object.entries(cases)) {
    for (let iteration = 1; iteration <= 3; iteration++) {
      results.push(await measure(name, url, iteration));
    }
  }
  await fs.writeFile(path.join(root, 'project/lighthouse-results.json'), JSON.stringify(results, null, 2) + '\n');
})().catch(err => { console.error(err); process.exitCode = 1; });
