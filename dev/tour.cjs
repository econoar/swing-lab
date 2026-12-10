// usage: node dev/tour.cjs <clip|example> <outPrefix> [width] [height]
// Opens a report, taps every finding in turn and screenshots the video with that finding's evidence
// drawn on it, then screenshots the whole page. env: URL, CLIPS, MODEL, SCHEME (light|dark), MISS (slice|hook|fat|thin)
const { chromium } = require('playwright');
(async () => {
  const [clip, prefix, w = '1280', h = '900'] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2, colorScheme: process.env.SCHEME || 'light' });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !t.includes('XNNPACK')) logs.push('[console.error] ' + t.slice(0, 300)); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  const base = process.env.URL || 'http://localhost:8765/docs/index.html';
  await page.goto(base + (process.env.MODEL ? '?model=' + process.env.MODEL : ''));
  await page.waitForTimeout(800);
  if (clip === 'example') await page.click('#exampleBtn');
  else await page.setInputFiles('#file', require('node:path').resolve(process.env.CLIPS || 'clips', clip));
  await page.waitForFunction(() => document.body.dataset.mode === 'report' || !document.getElementById('problem').hidden, null, { timeout: 900000 });
  if (await page.evaluate(() => !document.getElementById('problem').hidden)) { console.log('PROBLEM: ' + await page.textContent('#problemTitle')); await browser.close(); return; }
  if (process.env.MISS) await page.click(`#miss [data-miss="${process.env.MISS}"]`);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${prefix}_page.png`, fullPage: true });
  await page.screenshot({ path: `${prefix}_fold.png`, fullPage: false });
  const ids = await page.$$eval('.finding[data-id]', (els) => els.map((e) => e.dataset.id));
  for (const id of ids) {
    await page.click(`.finding[data-id="${id}"] .fhead`);
    await page.waitForTimeout(700);
    await (await page.$('#stage')).screenshot({ path: `${prefix}_${id}.png` });
    console.log(id.padEnd(10), await page.textContent('#caption'));
  }
  console.log(logs.join('\n') || 'no errors');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
