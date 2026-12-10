// usage: node dev/shot.cjs <out.png> [width] [height] [clip|example|-] [waitMs] [light|dark] [fullPage 1|0]
// Screenshots the app: the home screen, the example report, or the report for a clip.
// env: URL (page to open), CLIPS (folder of clips), MODEL (lite|full|heavy), DSF (pixel ratio), EVAL (script to run before the shot)
const { chromium } = require('playwright');
(async () => {
  const [out, w = '1280', h = '900', clip, wait = '1500', scheme = 'light', full = '1'] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: +(process.env.DSF || 1), colorScheme: scheme });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !t.includes('XNNPACK')) logs.push('[console.error] ' + t.slice(0, 400)); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));
  page.on('requestfailed', r => logs.push('[requestfailed] ' + r.url()));
  const base = process.env.URL || 'http://localhost:8765/docs/index.html';
  await page.goto(base + (process.env.MODEL ? '?model=' + process.env.MODEL : ''));
  await page.waitForTimeout(1200);
  if (clip === 'example') {
    await page.click('#exampleBtn');
  } else if (clip && clip !== '-') {
    await page.setInputFiles('#file', require('node:path').resolve(process.env.CLIPS || 'clips', clip));
    const t0 = Date.now();
    await page.waitForFunction(() => document.body.dataset.mode === 'report' || !document.getElementById('problem').hidden, null, { timeout: 900000 });
    logs.push('analysed in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
    const prob = await page.evaluate(() => document.getElementById('problem').hidden ? null : document.getElementById('problemTitle').textContent);
    if (prob) logs.push('PROBLEM: ' + prob);
  }
  if (process.env.EVAL) logs.push('eval: ' + JSON.stringify(await page.evaluate(process.env.EVAL)));
  await page.waitForTimeout(+wait);
  await page.screenshot({ path: out, fullPage: full === '1' });
  console.log(logs.join('\n') || 'no errors');
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
