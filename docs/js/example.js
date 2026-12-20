// Decode the compact, local example track identically in the page and in Node.
export function unpack(d) {
  const frames = d.lm.map((a, i) => {
    const lm = new Float32Array(132), wl = new Float32Array(132), w = d.wl[i];
    for (let k = 0; k < 33; k++) {
      lm[k * 4] = a[k * 4] / 1e4; lm[k * 4 + 1] = a[k * 4 + 1] / 1e4; lm[k * 4 + 2] = a[k * 4 + 2] / 1e3; lm[k * 4 + 3] = a[k * 4 + 3] / 100;
      wl[k * 4] = w[k * 3] / 1e3; wl[k * 4 + 1] = w[k * 3 + 1] / 1e3; wl[k * 4 + 2] = w[k * 3 + 2] / 1e3;
    }
    return { t: d.t0 + i / d.rate, lm, wl };
  });
  return { frames, width: d.width, height: d.height };
}
