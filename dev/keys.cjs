// usage: node keys.cjs <clip> <outPrefix> — analyse a clip in the app, then screenshot the stage at address/top/impact and print the numbers
const { chromium } = require('playwright');
(async () => {
  const [clip, prefix, w = '1280', h = '1000'] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !t.includes('XNNPACK')) logs.push('[console.error] ' + t.slice(0, 300)); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  await page.goto(process.env.URL || 'http://localhost:8765/docs/index.html');
  await page.waitForTimeout(800);
  if (process.env.DETAIL) await page.selectOption('#optDetail', process.env.DETAIL);
  if (process.env.SLOW) await page.selectOption('#optSlow', process.env.SLOW);
  await page.setInputFiles('#file', require('node:path').resolve(process.env.CLIPS || 'clips', clip));
  const t0 = Date.now();
  await page.waitForFunction(() => (!document.getElementById('result').hidden && document.getElementById('work').hidden && !document.querySelector('.pill.example')) || !document.getElementById('problem').hidden, null, { timeout: 900000 });
  logs.push('analysed in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  const prob = await page.evaluate(() => document.getElementById('problem').hidden ? null : document.getElementById('problemTitle').textContent);
  if (prob) { console.log(logs.join('\n')); console.log('PROBLEM: ' + prob); await browser.close(); return; }
  const info = await page.evaluate(() => ({
    kicker: Array.from(document.querySelectorAll('#kicker .pill')).map(e => e.textContent),
    verdict: document.getElementById('verdict').textContent,
    tempo: document.getElementById('tempoRatio').textContent + ' ' + document.getElementById('tempoSplit').textContent,
    notes: Array.from(document.querySelectorAll('#notes li')).map(e => e.textContent),
    checks: Array.from(document.querySelectorAll('#checks .check')).map(e => e.querySelector('h3').childNodes[0].textContent + ' | ' + e.querySelector('.value').textContent + ' | ' + e.querySelector('.detail').textContent),
    extra: document.getElementById('extra').textContent,
  }));
  console.log(JSON.stringify(info, null, 1));
  const cards = await page.$$('#keys .keycard');
  const names = ['address', 'top', 'impact'];
  for (let i = 0; i < cards.length; i++) {
    await cards[i].click();
    await page.waitForTimeout(900);
    const stage = await page.$('#stage');
    await stage.screenshot({ path: `${prefix}_${names[i]}.png` });
  }
  console.log(logs.join('\n'));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
