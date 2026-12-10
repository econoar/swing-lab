// Builds swing-lab.html: the whole app in one file that runs when opened from disk.
// usage: node dev/build-single.mjs <path to esbuild binary>
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const root = new URL('..', import.meta.url).pathname;
const js = execFileSync(process.argv[2], [root + 'docs/js/app.js', '--bundle', '--format=esm', '--target=es2022', '--log-level=warning'], { maxBuffer: 1 << 26 }).toString();
const example = fs.readFileSync(root + 'docs/example.json', 'utf8');
const safe = (text) => text.replace(/<\/script/gi, '<\\/script');
let html = fs.readFileSync(root + 'docs/index.html', 'utf8');
const tag = '<script type="module" src="js/app.js"></script>';
if (!html.includes(tag)) throw new Error('script tag not found');
html = html.replace(tag, () => `<script type="application/json" id="exampleData">${safe(example)}</script>\n<script type="module">\n${safe(js)}</script>`);
fs.writeFileSync(root + 'swing-lab.html', html);
console.log('swing-lab.html', (html.length / 1024).toFixed(0) + ' KB');
