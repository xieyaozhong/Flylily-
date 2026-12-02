'use strict';
/* 確定性梯度雜訊（地形、雲、紋理共用） */
(function (FL) {
  const G = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + 0.3;
    G.push([Math.cos(a), Math.sin(a)]);
  }

  function hash(ix, iy, seed) {
    let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return h >>> 0;
  }

  function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }

  // period > 0 時可無縫平鋪
  function gnoise(x, y, seed = 0, period = 0) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    let x0 = ix, y0 = iy, x1 = ix + 1, y1 = iy + 1;
    if (period > 0) {
      x0 = ((x0 % period) + period) % period; x1 = ((x1 % period) + period) % period;
      y0 = ((y0 % period) + period) % period; y1 = ((y1 % period) + period) % period;
    }
    const g00 = G[hash(x0, y0, seed) & 15], g10 = G[hash(x1, y0, seed) & 15];
    const g01 = G[hash(x0, y1, seed) & 15], g11 = G[hash(x1, y1, seed) & 15];
    const n00 = g00[0] * fx + g00[1] * fy;
    const n10 = g10[0] * (fx - 1) + g10[1] * fy;
    const n01 = g01[0] * fx + g01[1] * (fy - 1);
    const n11 = g11[0] * (fx - 1) + g11[1] * (fy - 1);
    const u = fade(fx), v = fade(fy);
    const a = n00 + (n10 - n00) * u, b = n01 + (n11 - n01) * u;
    return (a + (b - a) * v) * 1.414;
  }

  function fbm(x, y, oct = 4, seed = 0, lac = 2.0, gain = 0.5) {
    let s = 0, amp = 1, norm = 0;
    for (let i = 0; i < oct; i++) {
      s += gnoise(x, y, seed + i * 17) * amp;
      norm += amp;
      amp *= gain; x *= lac; y *= lac;
      // 旋轉以減少網格感
      const nx = x * 0.8 - y * 0.6, ny = x * 0.6 + y * 0.8; x = nx; y = ny;
    }
    return s / norm;
  }

  // 山脊雜訊 0..1
  function ridged(x, y, oct = 5, seed = 100) {
    let s = 0, amp = 0.5, w = 1, norm = 0;
    for (let i = 0; i < oct; i++) {
      let n = 1 - Math.abs(gnoise(x, y, seed + i * 31));
      n *= n;
      n *= w;
      w = FL.clamp(n * 1.6, 0, 1);
      s += n * amp; norm += amp;
      amp *= 0.5; x *= 2.02; y *= 2.02;
      const nx = x * 0.8 - y * 0.6, ny = x * 0.6 + y * 0.8; x = nx; y = ny;
    }
    return s / norm;
  }

  // 可平鋪 fbm（紋理用），x,y 為 0..period
  function tileFbm(x, y, period, oct, seed) {
    let s = 0, amp = 1, norm = 0, p = period;
    for (let i = 0; i < oct; i++) {
      s += gnoise(x, y, seed + i * 13, p) * amp;
      norm += amp; amp *= 0.5; x *= 2; y *= 2; p *= 2;
    }
    return s / norm;
  }

  FL.noise = { hash, gnoise, fbm, ridged, tileFbm };
})(window.FL);
