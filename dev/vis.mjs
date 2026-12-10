import fs from 'node:fs';
import { analyze } from '../docs/js/analysis.js';
for (const f of process.argv.slice(2)) {
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  const r = analyze({ frames: d.frames, width: d.width, height: d.height }, {});
  for (const sw of r.swings) {
    const P = r.P, top = sw.idx.top, L = sw.lead === 'L' ? [11, 13, 15] : [12, 14, 16], T = sw.lead === 'L' ? [12, 14, 16] : [11, 13, 15];
    const v = (k, i) => P.vis[k][i].toFixed(2);
    console.log(f.split('/').pop(), sw.view, 'top', top, 'lead sh/el/wr vis', L.map(k => v(k, top)).join(' '), '| trail', T.map(k => v(k, top)).join(' '), '| armLead', sw.key.top.armLead.toFixed(0),
      '| knees vis lead', v(sw.lead === 'L' ? 25 : 26, top), 'trail', v(sw.lead === 'L' ? 26 : 25, top), '| addr lead knee vis', v(sw.lead === 'L' ? 25 : 26, sw.idx.a1), 'ank', v(sw.lead === 'L' ? 27 : 28, sw.idx.a1));
  }
}
