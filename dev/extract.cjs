// usage: node extract.mjs <clip> <model> [out.json] [jsonOpts]
const { chromium } = require('playwright');
const fs = require('node:fs');
(async () => {
const [clip, model = 'heavy', out, optsJson] = process.argv.slice(2);
const opts = optsJson ? JSON.parse(optsJson) : {};
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'error' || process.env.VERBOSE) console.log('[console]', m.type(), m.text().slice(0, 300)); });
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.goto('http://localhost:8765/dev/extract.html');
await page.waitForFunction('window.__ready === true', null, { timeout: 30000 });
const res = await page.evaluate(([c, m, o]) => window.__run(c, m, o), ['/dev/clips/' + clip, model, opts]);
const got = res.frames.filter(f => f.lm).length;
console.log(JSON.stringify({ clip, model, delegate: res.delegate, fps: res.fps, rate: res.rate, size: res.width + 'x' + res.height, dur: res.duration, n: res.n, tracked: got, loadMs: res.loadMs, trackMs: res.trackMs, msPerFrame: +(res.trackMs / res.n).toFixed(1) }));
if (out) fs.writeFileSync(out, JSON.stringify(res));
await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
