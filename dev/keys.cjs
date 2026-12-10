// usage: node dev/keys.cjs <clip> <outPrefix> [width] [height]
// Runs a clip through the app, prints what the report says, and screenshots the video at each position.
// env: URL (page to open), CLIPS (folder of clips), MODEL (lite|full|heavy), SLOW (slow-motion factor), TAKE (which swing, from 1)
const { chromium } = require('playwright');
(async () => {
  const [clip, prefix, w = '1280', h = '1000'] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !t.includes('XNNPACK')) logs.push('[console.error] ' + t.slice(0, 300)); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  const base = process.env.URL || 'http://localhost:8765/docs/index.html';
  await page.goto(base + (process.env.MODEL ? '?model=' + process.env.MODEL : ''));
  await page.waitForTimeout(800);
  await page.setInputFiles('#file', require('node:path').resolve(process.env.CLIPS || 'clips', clip));
  const t0 = Date.now();
  await page.waitForFunction(() => document.body.dataset.mode === 'report' || !document.getElementById('problem').hidden, null, { timeout: 900000 });
  logs.push('analysed in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  const prob = await page.evaluate(() => document.getElementById('problem').hidden ? null : document.getElementById('problemTitle').textContent);
  if (prob) { console.log(logs.join('\n')); console.log('PROBLEM: ' + prob); await browser.close(); return; }
  if (process.env.SLOW) {
    await page.click('#adjustBtn');
    await page.selectOption('#optSlow', process.env.SLOW);
    await page.click('#adjust button[type=submit]');
  }
  if (process.env.TAKE) { // switch to another swing found in the same video
    await page.click(`#takes button:nth-child(${process.env.TAKE})`);
    await page.waitForFunction((n) => document.body.dataset.mode === 'report' && document.querySelector(`#takes button:nth-child(${n})`).getAttribute('aria-pressed') === 'true', process.env.TAKE, { timeout: 900000 });
    logs.push('switched to swing ' + process.env.TAKE);
  }
  const info = await page.evaluate(() => ({
    context: document.getElementById('context').textContent,
    takes: Array.from(document.querySelectorAll('#takes button')).map(e => e.textContent),
    tally: document.getElementById('tally').textContent,
    headline: document.getElementById('headline').textContent,
    notes: Array.from(document.querySelectorAll('#notes li')).map(e => e.textContent),
    findings: Array.from(document.querySelectorAll('.finding[data-id]')).map(e => `${e.dataset.status.padEnd(5)} ${e.dataset.id.padEnd(9)} ${e.querySelector('.name').textContent} | ${Array.from(e.querySelectorAll('.rows b')).map(b => b.textContent).join(' ; ')}`),
    caption: document.getElementById('caption').textContent,
  }));
  console.log(JSON.stringify(info, null, 1));
  for (const b of await page.$$('#jumps button')) {
    await b.click();
    await page.waitForTimeout(900);
    await (await page.$('#stage')).screenshot({ path: `${prefix}_${(await b.textContent()).toLowerCase()}.png` });
  }
  console.log(logs.join('\n'));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
