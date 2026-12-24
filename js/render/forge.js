'use strict';
/*
 * 鍛造廠：高細緻度程序化建模工具（所有模型共用；不依賴 DOM，可在 Web Worker 執行）
 *  - 索引化網格、平滑法線、斜角方塊、超橢圓放樣、真實翼型、沿路徑圓管、旋轉體、擠出多邊形
 *  - 有機曲面：以平滑聯集的距離場 + surface nets 產生（人物、動物、怪獸、岩石）
 *  - 烘焙環境光遮蔽（體素錐形取樣）、筆畫字型貼花、鏡射 / 變換 / 複製
 *  - 細節倍率 k：同一份模型程式可產生多層細節（1 = 最精細）
 * 座標：公尺，機頭 / 前方朝 -z，+y 為上。正面為逆時針（法線朝外）。
 */
(function (FL) {
  const { Vec3 } = FL;
  const TAU = Math.PI * 2;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  /* ================= 材質 =================
   * 材質陣列：[r, g, b, 光澤, 金屬度, 自發光, 紋理類型, 參數] */
  const TY = { PLAIN: 0, PAINT: 1, METAL: 2, RUBBER: 3, GLASS: 4, SCALE: 5, FUR: 6, ROCK: 7, WOOD: 8, CLOTH: 9, SKIN: 10, HULL: 11, CONC: 12, LEAF: 13, DECK: 14, LAVA: 15, BRICK: 16, FEATHER: 17, MEMB: 18, SNOW: 19, WINDOW: 20, WET: 21, NOZ: 22, SAIL: 23, PANE: 24 };
  function mat(r, g, b, gloss = 0.2, type = 0, o) { return [r, g, b, gloss, (o && o.m) || 0, (o && o.e) || 0, type, o && o.p !== undefined ? o.p : 0.5]; }
  function mix(a, b, t) {
    const o = new Array(8);
    for (let i = 0; i < 8; i++) { const x = a[i] === undefined ? (i === 3 ? 0.2 : i === 7 ? 0.5 : 0) : a[i], y = b[i] === undefined ? (i === 3 ? 0.2 : i === 7 ? 0.5 : 0) : b[i]; o[i] = i === 6 ? (t < 0.5 ? x : y) : x + (y - x) * t; }
    if (o[6] === 1 && (a[4] || b[4])) o[4] = a[6] === 1 && a[4] ? a[4] : b[4];      // 塗裝：迷彩代碼不內插（強度存在第 6 欄）
    return o;
  }
  function tone(a, k) { const o = a.slice(); o[0] *= k; o[1] *= k; o[2] *= k; return o; }

  /* ================= 雜訊 ================= */
  const hash = (a, b = 0, c = 0) => { const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return s - Math.floor(s); };
  function ihash(x, y, z) { let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
  function noise3(x, y, z) {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    let fx = x - X, fy = y - Y, fz = z - Z;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(ihash(X, Y, Z), ihash(X + 1, Y, Z), fx), l(ihash(X, Y + 1, Z), ihash(X + 1, Y + 1, Z), fx), fy),
      l(l(ihash(X, Y, Z + 1), ihash(X + 1, Y, Z + 1), fx), l(ihash(X, Y + 1, Z + 1), ihash(X + 1, Y + 1, Z + 1), fx), fy), fz);
  }
  function fbm3(x, y, z, oct = 4) { let s = 0, a = 0.5, n = 0; for (let i = 0; i < oct; i++) { s += a * noise3(x, y, z); n += a; a *= 0.5; x = x * 2.03 + 7.1; y = y * 2.03 + 3.7; z = z * 2.03 + 1.3; } return s / n; }

  /* ================= 小工具 ================= */
  const arr = (p) => (Array.isArray(p) ? p : [p.x, p.y, p.z]);
  const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len3 = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
  const nrm3 = (a) => { const l = len3(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const perp3 = (d) => { const r = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]; return nrm3(cross3(r, d)); };
  // 旋轉矩陣：先繞 z、再繞 x、最後繞 y（弧度）
  function rotM(rx = 0, ry = 0, rz = 0) {
    const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), f = Math.sin(rz);
    return [c * e + d * b * f, -c * f + d * b * e, d * a, a * f, a * e, -b, -d * e + c * b * f, d * f + c * b * e, c * a];
  }
  const mv = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  const detM = (m) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  // 把 +z 轉到 d 方向（u 為參考上方）的基底，欄向量為 x, y, z
  function basisM(d, u) {
    const z = nrm3(d); let x = cross3(u || [0, 1, 0], z);
    if (len3(x) < 1e-4) x = cross3([1, 0, 0], z);
    x = nrm3(x); const y = cross3(z, x);
    return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
  }
  // 保形三次插值（PCHIP）：通過所有控制點且不會過衝
  function pchip(xs, ys) {
    const n = xs.length, h = [], d = [], m = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i] || 1e-9; d[i] = (ys[i + 1] - ys[i]) / h[i]; }
    for (let i = 1; i < n - 1; i++) if (d[i - 1] * d[i] > 0) { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
    m[0] = n > 1 ? d[0] : 0; m[n - 1] = n > 1 ? d[n - 2] : 0;
    return (x) => {
      let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
      const t = clamp((x - xs[i]) / h[i], 0, 1), t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
    };
  }
  // Catmull-Rom 平滑折線
  function smoothPath(pts, sub) {
    if (sub < 2 || pts.length < 3) return pts;
    const out = [], n = pts.length;
    for (let i = 0; i < n - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)];
      for (let s = 0; s < sub; s++) {
        const t = s / sub, t2 = t * t, t3 = t2 * t, q = [];
        for (let a = 0; a < 3; a++) q[a] = 0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2 + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t3);
        out.push(q);
      }
    }
    out.push(pts[n - 1]);
    return out;
  }
  // 簡單多邊形三角化（耳切法）；回傳頂點索引三元組
  function earcut(poly) {
    const n = poly.length, idx = []; for (let i = 0; i < n; i++) idx.push(i);
    let A = 0; for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; A += a[0] * b[1] - b[0] * a[1]; }
    if (A < 0) idx.reverse();
    const out = [], cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let guard = 0;
    while (idx.length > 3 && guard++ < 2000) {
      let ok = false;
      for (let i = 0; i < idx.length; i++) {
        const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length], a = poly[ia], b = poly[ib], c = poly[ic];
        if (cr(a, b, c) <= 1e-12) continue;
        let hit = false;
        for (const j of idx) { if (j === ia || j === ib || j === ic) continue; const p = poly[j]; if (cr(a, b, p) >= -1e-12 && cr(b, c, p) >= -1e-12 && cr(c, a, p) >= -1e-12) { hit = true; break; } }
        if (hit) continue;
        out.push([ia, ib, ic]); idx.splice(i, 1); ok = true; break;
      }
      if (!ok) break;
    }
    if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
    return out;
  }

  /* ================= 筆畫字型（貼花、招牌、機號） ================= */
  const FONT = {
    A: '0,0 2,6 4,0|0.8,2.3 3.2,2.3', B: '0,0 0,6 2.8,6 3.8,5.3 3.8,3.8 2.8,3.1 0,3.1|2.8,3.1 4,2.3 4,0.8 3,0 0,0', C: '4,1.2 2.8,0 1.2,0 0,1.4 0,4.6 1.2,6 2.8,6 4,4.8',
    D: '0,0 0,6 2.4,6 4,4.5 4,1.5 2.4,0 0,0', E: '4,0 0,0 0,6 4,6|0,3.1 3,3.1', F: '0,0 0,6 4,6|0,3.1 3,3.1', G: '4,4.8 2.8,6 1.2,6 0,4.6 0,1.4 1.2,0 2.8,0 4,1.2 4,2.8 2.4,2.8',
    H: '0,0 0,6|4,0 4,6|0,3 4,3', I: '2,0 2,6|1,0 3,0|1,6 3,6', J: '0,1.4 1.2,0 2.4,0 3.4,1.2 3.4,6', K: '0,0 0,6|4,6 0,2.4|1.4,3.6 4,0', L: '0,6 0,0 4,0', M: '0,0 0,6 2,2.6 4,6 4,0', N: '0,0 0,6 4,0 4,6',
    O: '1.2,0 0,1.4 0,4.6 1.2,6 2.8,6 4,4.6 4,1.4 2.8,0 1.2,0', P: '0,0 0,6 2.8,6 4,5 4,3.8 2.8,2.8 0,2.8', Q: '1.2,0 0,1.4 0,4.6 1.2,6 2.8,6 4,4.6 4,1.4 2.8,0 1.2,0|2.4,1.6 4.2,-0.4', R: '0,0 0,6 2.8,6 4,5 4,3.8 2.8,2.8 0,2.8|2,2.8 4,0',
    S: '0,1 1.2,0 2.8,0 4,1.2 4,2.2 3,3 1,3.2 0,4 0,4.9 1.2,6 2.8,6 4,5', T: '2,0 2,6|0,6 4,6', U: '0,6 0,1.4 1.2,0 2.8,0 4,1.4 4,6', V: '0,6 2,0 4,6', W: '0,6 1,0 2,3.6 3,0 4,6', X: '0,0 4,6|0,6 4,0', Y: '0,6 2,3 4,6|2,3 2,0', Z: '0,6 4,6 0,0 4,0',
    0: '1.2,0 0,1.4 0,4.6 1.2,6 2.8,6 4,4.6 4,1.4 2.8,0 1.2,0', 1: '0.8,4.8 2,6 2,0|0.8,0 3.2,0', 2: '0,4.8 1.2,6 2.8,6 4,4.8 4,3.8 0,0 4,0', 3: '0,5 1.2,6 2.8,6 4,5 4,3.9 2.8,3.1 1.6,3.1|2.8,3.1 4,2.3 4,1.1 2.8,0 1.2,0 0,1',
    4: '3,0 3,6 0,2 4,2', 5: '4,6 0.4,6 0,3.3 1.2,3.8 2.8,3.8 4,2.7 4,1.2 2.8,0 1.2,0 0,1', 6: '3.8,5.2 2.8,6 1.2,6 0,4.6 0,1.4 1.2,0 2.8,0 4,1.2 4,2.4 2.8,3.5 1.2,3.5 0,2.4', 7: '0,6 4,6 1.4,0',
    8: '1.2,3.2 0,4 0,5 1.2,6 2.8,6 4,5 4,4 2.8,3.2 1.2,3.2 0,2.2 0,1.1 1.2,0 2.8,0 4,1.1 4,2.2 2.8,3.2', 9: '0.2,0.8 1.2,0 2.8,0 4,1.4 4,4.6 2.8,6 1.2,6 0,4.8 0,3.6 1.2,2.5 2.8,2.5 4,3.6',
    '-': '0.6,3 3.4,3', '!': '2,6 2,2|2,0.5 2,0', '.': '1.8,0 2.2,0', '/': '0,0 4,6', '?': '0,4.8 1.2,6 2.8,6 4,4.8 4,3.8 2,2.8 2,1.8|2,0.4 2,0', '+': '2,1 2,5|0,3 4,3', ':': '2,1.4 2,1.8|2,4.2 2,4.6', ' ': ''
  };
  const GLYPH = {};
  function glyph(ch) {
    if (!GLYPH[ch]) GLYPH[ch] = (FONT[ch] || '').split('|').filter(Boolean).map(s => s.split(' ').map(p => p.split(',').map(Number)));
    return GLYPH[ch];
  }

  const isGlass = (m) => !!m && m[6] % 32 === TY.GLASS;
  /* ================= 網格建構器 ================= */
  class Forge {
    constructor(k = 1) {
      this.k = k;
      this.P = []; this.N = []; this.A = []; this.T = []; this.I = []; this.G = []; this.nv = 0;
      this.ao = true; this.aoRes = 0; this.aoK = 1;
    }
    seg(n, min = 3) { return Math.max(min, Math.round(n * this.k)); }
    even(n, min = 4) { return Math.max(min, Math.round(n * this.k / 2) * 2); }
    fine(t = 0.6) { return this.k >= t; }          // 只在夠精細的層級才做的小零件

    v(x, y, z, a, b, c, m, u = 0, w = 0) {
      this.P.push(x, y, z); this.N.push(a, b, c);
      this.A.push(m[0], m[1], m[2], m[3] === undefined ? 0.2 : m[3], m[4] || 0, m[5] || 0, m[6] || 0, m[7] === undefined ? 0.5 : m[7]);
      this.T.push(u, w);
      return this.nv++;
    }
    f(a, b, c) { (this.A[a * 8 + 6] % 32 === TY.GLASS ? this.G : this.I).push(a, b, c); }

    /* ---------- 平面三角 / 四邊形 ---------- */
    tri(a, b, c, m, two) {
      a = arr(a); b = arr(b); c = arr(c);
      const n = nrm3(cross3(sub3(b, a), sub3(c, a))), L = len3(sub3(b, a));
      const e = (s) => {
        const i = this.v(a[0], a[1], a[2], n[0] * s, n[1] * s, n[2] * s, m, 0, 0), j = this.v(b[0], b[1], b[2], n[0] * s, n[1] * s, n[2] * s, m, L, 0);
        const d = sub3(c, a), x = nrm3(sub3(b, a)), u = dot3(d, x), w = len3(sub3(d, mul3(x, u)));
        const k = this.v(c[0], c[1], c[2], n[0] * s, n[1] * s, n[2] * s, m, u, w);
        if (s > 0) this.f(i, j, k); else this.f(i, k, j);
      };
      e(1); if (two && isGlass(m)) e(-1);
      return this;
    }
    quad(a, b, c, d, m, two) {
      a = arr(a); b = arr(b); c = arr(c); d = arr(d);
      const n = nrm3(cross3(sub3(c, a), sub3(d, b))), U = len3(sub3(b, a)), W = len3(sub3(d, a));
      const e = (s) => {
        const V = (p, u, w) => this.v(p[0], p[1], p[2], n[0] * s, n[1] * s, n[2] * s, m, u, w);
        const i = V(a, 0, 0), j = V(b, U, 0), k = V(c, U, W), l = V(d, 0, W);
        if (s > 0) { this.f(i, j, k); this.f(i, k, l); } else { this.f(i, k, j); this.f(i, l, k); }
      };
      e(1); if (two && isGlass(m)) e(-1);
      return this;
    }

    /* ---------- 參數曲面：fn(u, v, i, j) → [x, y, z] ----------
     * o.cu / o.cv：封閉；o.auto：依有號體積自動判斷朝外；o.inside：朝內；o.flip；o.two：雙面；o.flat：逐面法線；o.hard：逐格顏色 */
    grid(nu, nv, fn, m, o = {}) {
      const W = nu + 1, H = nv + 1, P = new Float64Array(W * H * 3), N = new Float64Array(W * H * 3);
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const p = fn(i / nu, j / nv, i, j), k = (j * W + i) * 3; P[k] = p[0]; P[k + 1] = p[1]; P[k + 2] = p[2]; }
      const at = (i, j) => (j * W + i) * 3;
      const fa = (a, b, c) => {
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
        for (const k of [a, b, c]) { N[k] += x; N[k + 1] += y; N[k + 2] += z; }
      };
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1); fa(a, b, c); fa(a, c, d); }
      const share = (list) => { let x = 0, y = 0, z = 0; for (const k of list) { x += N[k]; y += N[k + 1]; z += N[k + 2]; } for (const k of list) { N[k] = x; N[k + 1] = y; N[k + 2] = z; } };
      if (o.cu) for (let j = 0; j < H; j++) share([at(0, j), at(nu, j)]);
      if (o.cv) for (let i = 0; i < W; i++) share([at(i, 0), at(i, nv)]);
      // 極點（整列重合）共用法線
      const pole = (list) => { const a = list[0]; for (const k of list) if (Math.abs(P[k] - P[a]) + Math.abs(P[k + 1] - P[a + 1]) + Math.abs(P[k + 2] - P[a + 2]) > 1e-5) return; share(list); };
      for (const j of [0, nv]) { const l = []; for (let i = 0; i < W; i++) l.push(at(i, j)); pole(l); }
      for (const i of [0, nu]) { const l = []; for (let j = 0; j < H; j++) l.push(at(i, j)); pole(l); }
      let flip = !!o.flip;
      if (o.auto) {
        let cx = 0, cy = 0, cz = 0; const n = W * H;
        for (let k = 0; k < n * 3; k += 3) { cx += P[k]; cy += P[k + 1]; cz += P[k + 2]; } cx /= n; cy /= n; cz /= n;
        let vol = 0; for (let k = 0; k < n * 3; k += 3) vol += (P[k] - cx) * N[k] + (P[k + 1] - cy) * N[k + 1] + (P[k + 2] - cz) * N[k + 2];
        if (vol < 0) flip = !flip;
      }
      if (o.inside) flip = !flip;
      // 貼圖座標（公尺）：u 用平均列長，v 用平均累積長
      let Lu = 0; for (let j = 0; j < H; j++) for (let i = 0; i < nu; i++) { const a = at(i, j), b = at(i + 1, j); Lu += Math.hypot(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]); } Lu /= H;
      const cv = new Float64Array(H); for (let j = 0; j < nv; j++) { let s = 0; for (let i = 0; i < W; i++) { const a = at(i, j), b = at(i, j + 1); s += Math.hypot(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]); } cv[j + 1] = cv[j] + s / W; }
      const su = o.uv ? o.uv[0] : 1, sv = o.uv ? o.uv[1] : 1, ou = o.uv ? o.uv[2] || 0 : 0, ov = o.uv ? o.uv[3] || 0 : 0;
      const fnM = typeof m === 'function' ? m : null;
      const side = (sg) => {
        const fl = sg < 0 ? !flip : flip, s = fl ? -1 : 1, off = sg < 0 && o.th ? -o.th : 0;
        const emit = (k, i, j, mm, nx, ny, nz) => {
          if (nx === undefined) { const l = Math.sqrt(N[k] * N[k] + N[k + 1] * N[k + 1] + N[k + 2] * N[k + 2]) || 1; nx = N[k] / l * s; ny = N[k + 1] / l * s; nz = N[k + 2] / l * s; }
          const x = P[k] - (off ? nx * off : 0), y = P[k + 1] - (off ? ny * off : 0), z = P[k + 2] - (off ? nz * off : 0);
          return this.v(x, y, z, nx, ny, nz, mm || (fnM ? fnM(i / nu, j / nv, x, y, z, nx, ny, nz, sg) : m), i / nu * Lu * su + ou, cv[j] * sv + ov);
        };
        const face = (a, b, c, d) => { if (fl) { this.f(a, c, b); this.f(a, d, c); } else { this.f(a, b, c); this.f(a, c, d); } };
        if (o.flat || o.hard) {
          for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
            const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
            const x = (P[a] + P[c]) / 2, y = (P[a + 1] + P[c + 1]) / 2, z = (P[a + 2] + P[c + 2]) / 2;
            let n; if (o.flat) { n = nrm3(cross3([P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]], [P[d] - P[b], P[d + 1] - P[b + 1], P[d + 2] - P[b + 2]])); n = mul3(n, s); }
            const mm = fnM ? fnM((i + 0.5) / nu, (j + 0.5) / nv, x, y, z, n ? n[0] : 0, n ? n[1] : 0, n ? n[2] : 0, sg) : m;
            if (n) face(emit(a, i, j, mm, n[0], n[1], n[2]), emit(b, i + 1, j, mm, n[0], n[1], n[2]), emit(c, i + 1, j + 1, mm, n[0], n[1], n[2]), emit(d, i, j + 1, mm, n[0], n[1], n[2]));
            else face(emit(a, i, j, mm), emit(b, i + 1, j, mm), emit(c, i + 1, j + 1, mm), emit(d, i, j + 1, mm));
          }
          return;
        }
        const b0 = this.nv;
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) emit(at(i, j), i, j);
        for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = b0 + j * W + i; face(a, a + 1, a + W + 1, a + W); }
      };
      side(1); if (o.two && (o.th || isGlass(fnM ? fnM(0.5, 0.5, 0, 0, 0, 0, 1, 0, 1) : m))) side(-1);
      return this;
    }
    // 依圓周點列封口
    fan(ring, c, n, m) {
      const base = this.v(c[0], c[1], c[2], n[0], n[1], n[2], m, 0, 0), t = perp3(n), b = cross3(n, t), ids = [];
      for (const p of ring) { const d = sub3(p, c); ids.push(this.v(p[0], p[1], p[2], n[0], n[1], n[2], m, dot3(d, t), dot3(d, b))); }
      const ck = dot3(cross3(sub3(ring[0], c), sub3(ring[1], c)), n) > 0;
      for (let i = 0; i < ids.length - 1; i++) if (ck) this.f(base, ids[i], ids[i + 1]); else this.f(base, ids[i + 1], ids[i]);
      return this;
    }

    /* ---------- 超橢圓放樣（機身、艇身） ----------
     * 斷面：[z, 半寬, 上半高, y, x, 指數 e, 下半高] 或物件 {z,w,h,y,x,e,b,c}；c=1 為硬邊。
     * m：材質或 (θ, z, x, y) → 材質（θ=0 在正上方、往 +x 遞增） */
    loft(sec, seg, m, o = {}) {
      const S = sec.map(s => (Array.isArray(s) ? { z: s[0], w: s[1], h: s[2], y: s[3] || 0, x: s[4] || 0, e: s[5] || 2, b: s[6] === undefined ? s[2] : s[6], c: s[7] } : { z: s.z, w: s.w, h: s.h, y: s.y || 0, x: s.x || 0, e: s.e || 2, b: s.b === undefined ? s.h : s.b, c: s.c }));
      const nu = o.raw ? seg : this.even(seg, o.min || 6);
      const sub = o.sub !== undefined ? Math.max(1, Math.round(o.sub * Math.min(1, this.k * 1.1))) : Math.max(1, Math.round(4 * this.k));
      const pt = (r, th) => {
        const s = Math.sin(th), c = Math.cos(th), q = 2 / r.e;
        const px = s === 0 ? 0 : Math.sign(s) * Math.pow(Math.abs(s), q), py = Math.abs(c) < 1e-12 ? 0 : Math.sign(c) * Math.pow(Math.abs(c), q);
        return [r.x + r.w * px, r.y + (c >= 0 ? r.h : r.b) * py, r.z];
      };
      const fnM = typeof m === 'function';
      const M = fnM ? (u, v, x, y, z) => m(u * TAU, z, x, y) : m;
      let a = 0;
      const pieces = [];
      for (let i = 1; i < S.length; i++) if (S[i].c || i === S.length - 1) { pieces.push(S.slice(a, i + 1)); a = i; }
      let vo = 0;
      for (const Q of pieces) {
        const t = [0]; for (let i = 1; i < Q.length; i++) t.push(t[i - 1] + Math.max(1e-4, Math.hypot(Q[i].z - Q[i - 1].z, Q[i].w - Q[i - 1].w, Q[i].h - Q[i - 1].h)));
        const keys = ['z', 'w', 'h', 'y', 'x', 'e', 'b'], fns = {}; for (const k of keys) fns[k] = pchip(t, Q.map(q => q[k]));
        const rows = [];
        for (let i = 0; i < Q.length - 1; i++) for (let s = 0; s < sub; s++) { const x = lerp(t[i], t[i + 1], s / sub), r = {}; for (const k of keys) r[k] = fns[k](x); rows.push(r); }
        rows.push(Q[Q.length - 1]);
        this.grid(nu, rows.length - 1, (u, v, i, j) => pt(rows[j], (i % nu) / nu * TAU), M, Object.assign({ cu: 1, auto: 1, uv: [1, 1, 0, vo] }, o.g || {}, o.inside ? { inside: 1 } : {}));
        vo += t[t.length - 1];
      }
      const cap = (r, dir, cm) => { const ring = []; for (let i = 0; i <= nu; i++) ring.push(pt(r, (i % nu) / nu * TAU)); this.fan(ring, [r.x, r.y + (r.h - r.b) * 0.5, r.z], [0, 0, dir], cm); };
      const z0 = S[0], z1 = S[S.length - 1], sg = Math.sign(z1.z - z0.z) || 1;
      if (o.cap0) cap(z0, -sg * (o.inside ? -1 : 1), o.cap0 === true ? (fnM ? m(0, z0.z, z0.x, z0.y) : m) : o.cap0);
      if (o.cap1) cap(z1, sg * (o.inside ? -1 : 1), o.cap1 === true ? (fnM ? m(0, z1.z, z1.x, z1.y) : m) : o.cap1);
      return this;
    }

    /* ---------- 沿路徑圓管 ---------- r：數字 / 陣列 / (t)=>r；o.sm 平滑細分；o.cap：'round' | 'flat' | 0；o.sx, o.sy 截面壓扁 */
    tube(path, r, seg, m, o = {}) {
      let p = path.map(arr);
            if (o.sm) p = smoothPath(p, Math.max(1, Math.round(o.sm * this.k)));
      const n = p.length, rf = typeof r === 'function' ? r : Array.isArray(r) ? (t) => { const m = r.length - 1, x = t * m, i = Math.min(m - 1, Math.floor(x)); return lerp(r[i], r[i + 1], x - i); } : () => r;
      const T = []; for (let i = 0; i < n; i++) T.push(nrm3(sub3(p[Math.min(n - 1, i + 1)], p[Math.max(0, i - 1)])));
      let u = o.up ? nrm3(sub3(o.up, mul3(T[0], dot3(o.up, T[0])))) : perp3(T[0]);
      const U = [u]; for (let i = 1; i < n; i++) { u = nrm3(sub3(u, mul3(T[i], dot3(u, T[i])))); U.push(u); }
      const rows = [], sx = o.sx || 1, sy = o.sy || 1, cap = o.cap === undefined ? 'flat' : o.cap, nc = cap === 'round' ? Math.max(2, this.seg(4, 2)) : 0;
      const row = (c, t, q, rad) => rows.push({ c, u: q, v: cross3(t, q), r: rad });
      if (nc) for (let a = 0; a < nc; a++) { const h = (1 - a / nc) * Math.PI / 2, R = rf(0); row(add3(p[0], mul3(T[0], -Math.sin(h) * R)), T[0], U[0], Math.cos(h) * R); }
      for (let i = 0; i < n; i++) row(p[i], T[i], U[i], rf(i / (n - 1)));
      if (nc) for (let a = 1; a <= nc; a++) { const h = a / nc * Math.PI / 2, R = rf(1); row(add3(p[n - 1], mul3(T[n - 1], Math.sin(h) * R)), T[n - 1], U[n - 1], Math.cos(h) * R); }
      const nu = o.raw ? seg : this.seg(seg, o.min || 4);
      const pt = (q, th) => { const a = Math.cos(th) * q.r * sx, b = Math.sin(th) * q.r * sy; return [q.c[0] + q.u[0] * a + q.v[0] * b, q.c[1] + q.u[1] * a + q.v[1] * b, q.c[2] + q.u[2] * a + q.v[2] * b]; };
      this.grid(nu, rows.length - 1, (a, b, i, j) => pt(rows[j], (i % nu) / nu * TAU), typeof m === 'function' ? (a, b, x, y, z) => m(b, a, x, y, z) : m, Object.assign({ cu: 1, auto: 1 }, o.g || {}, o.inside ? { inside: 1 } : {}));
      if (cap === 'flat') for (const [q, s, i] of [[rows[0], -1, 0], [rows[rows.length - 1], 1, n - 1]]) {
        if (q.r < 1e-3) continue;
        const ring = []; for (let k = 0; k <= nu; k++) ring.push(pt(q, (k % nu) / nu * TAU));
        this.fan(ring, q.c, mul3(T[i], s), o.capM || (typeof m === 'function' ? m(s < 0 ? 0 : 1, 0, q.c[0], q.c[1], q.c[2]) : m));
      }
      return this;
    }
    // 兩點之間的圓柱 / 圓錐
    rod(a, b, r0, r1, seg, m, o) { return this.tube([a, b], r1 === r0 ? r0 : [r0, r1], seg, m, o); }

    /* ---------- 旋轉體 ---------- c：原點、ax：軸向 [x,y,z]、prof：[[半徑, 沿軸距離, 材質?]…]（沿軸遞增＝外表面、折返向內＝內壁）；轉角大於 crease 自動成硬邊 */
    lathe(c, ax, prof, seg, m, o = {}) {
      const A = nrm3(ax), U = o.up ? nrm3(sub3(o.up, mul3(A, dot3(o.up, A)))) : perp3(A), V = cross3(A, U), nu = o.raw ? seg : this.seg(seg, o.min || 5);
      const crease = o.crease === undefined ? 0.6 : o.crease, n = prof.length;
      const d = []; for (let i = 0; i < n - 1; i++) { const x = prof[i + 1][0] - prof[i][0], y = prof[i + 1][1] - prof[i][1], l = Math.hypot(x, y) || 1; d.push([x / l, y / l]); }
      let a = 0, vo = 0;
      const a0 = o.a0 || 0, a1 = o.a1 === undefined ? TAU : o.a1, full = Math.abs(a1 - a0 - TAU) < 1e-6;
      for (let i = 1; i < n; i++) {
        const last = i === n - 1, brk = last || Math.acos(clamp(d[i - 1][0] * d[i][0] + d[i - 1][1] * d[i][1], -1, 1)) > crease || (prof[i][2] && prof[i][2] !== prof[i - 1][2] && !o.blend);
        if (!brk) continue;
        const Q = prof.slice(a, i + 1), mm = Q[0][2] || m;
        const fnM = typeof mm === 'function' ? (u, v, x, y, z) => mm(u, v, x, y, z) : o.blend ? (u, v) => { const x = v * (Q.length - 1), j = Math.min(Q.length - 2, Math.floor(x)); return mix(Q[j][2] || m, Q[j + 1][2] || m, x - j); } : mm;
        this.grid(nu, Q.length - 1, (u, v, ii, j) => { const th = full ? a0 + (ii % nu) / nu * TAU : lerp(a0, a1, u), r = Q[j][0], t = Q[j][1], x = Math.cos(th) * r, y = Math.sin(th) * r; return [c[0] + A[0] * t + U[0] * x + V[0] * y, c[1] + A[1] * t + U[1] * x + V[1] * y, c[2] + A[2] * t + U[2] * x + V[2] * y]; },
          fnM, Object.assign({ cu: full ? 1 : 0, uv: [1, 1, 0, vo] }, o.g || {}, o.inside ? { inside: 1 } : {}));
        a = i;
      }
      return this;
    }
    // 橢球；o.r 旋轉、o.v0 / o.v1 緯度範圍（0 = -y 極、1 = +y 極）、o.a0 / o.a1 經度範圍
    ball(c, r, seg, m, o = {}) {
      const R = Array.isArray(r) ? r : [r, r, r], q = o.r ? rotM(o.r[0], o.r[1], o.r[2]) : null, nu = o.raw ? seg : this.seg(seg, o.min || 5), nv = Math.max(3, Math.round(nu * 0.6));
      const v0 = o.v0 || 0, v1 = o.v1 === undefined ? 1 : o.v1, a0 = o.a0 || 0, a1 = o.a1 === undefined ? TAU : o.a1, full = Math.abs(a1 - a0 - TAU) < 1e-6;
      return this.grid(nu, nv, (u, v, i) => {
        const th = lerp(v0, v1, v) * Math.PI, a = full ? (i % nu) / nu * TAU : lerp(a0, a1, u), s = Math.sin(th);
        let p = [Math.cos(a) * s * R[0], -Math.cos(th) * R[1], Math.sin(a) * s * R[2]]; if (q) p = mv(q, p);
        return [c[0] + p[0], c[1] + p[1], c[2] + p[2]];
      }, m, Object.assign({ cu: full ? 1 : 0, flip: 1 }, o.g || {}));
    }

    /* ---------- 斜角方塊 ---------- o.b 斜角、o.r 旋轉 [rx, ry, rz]、o.M 旋轉矩陣、o.top / o.bot 頂底材質 */
    box(c, h, m, o = {}) {
      const R = o.M || (o.r ? rotM(o.r[0], o.r[1], o.r[2]) : null);
      const b = this.k < 0.3 ? 0 : Math.min(o.b === undefined ? Math.min(h[0], h[1], h[2]) * 0.12 : o.b, Math.min(h[0], h[1], h[2]) * 0.98);
      const tr = (p) => { const q = R ? mv(R, p) : p; return [c[0] + q[0], c[1] + q[1], c[2] + q[2]]; };
      const id = {}, fnM = typeof m === 'function' ? m : null;
      const mf = (ax, s) => (ax === 1 && s > 0 && o.top ? o.top : ax === 1 && s < 0 && o.bot ? o.bot : ax === 2 && s < 0 && o.front ? o.front : ax === 2 && s > 0 && o.back ? o.back : m);
      const S = [-1, 1];
      for (let ax = 0; ax < 3; ax++) for (const s of S) {
        const u = (ax + 1) % 3, w = (ax + 2) % 3, n = [0, 0, 0]; n[ax] = s; const N = R ? mv(R, n) : n, mm = mf(ax, s);
        for (const a of S) for (const e of S) {
          const p = [0, 0, 0]; p[ax] = s * h[ax]; p[u] = a * (h[u] - b); p[w] = e * (h[w] - b);
          const q = tr(p);
          id[ax + ',' + s + ',' + a + ',' + e] = this.v(q[0], q[1], q[2], N[0], N[1], N[2], fnM && mm === m ? fnM(q[0], q[1], q[2], N, p) : mm, ax === 1 ? p[2] : p[u === 1 ? w : u], ax === 1 ? p[0] : p[1]);
        }
        const g = (a, e) => id[ax + ',' + s + ',' + a + ',' + e];
        if (s > 0) { this.f(g(-1, -1), g(1, -1), g(1, 1)); this.f(g(-1, -1), g(1, 1), g(-1, 1)); } else { this.f(g(-1, -1), g(1, 1), g(1, -1)); this.f(g(-1, -1), g(-1, 1), g(1, 1)); }
      }
      if (!b) return this;
      // 稜邊：相鄰兩面之間的斜面（共用兩面的法線 → 看起來是圓角）
      const at = (ax, sg) => { const u = (ax + 1) % 3, w = (ax + 2) % 3; return id[ax + ',' + sg[ax] + ',' + sg[u] + ',' + sg[w]]; };
      const addQ = (a, b1, c1, d) => { const A = this.pt(a), B = this.pt(b1), C = this.pt(c1), n = cross3(sub3(B, A), sub3(C, A)), nn = [this.N[a * 3] + this.N[b1 * 3] + this.N[c1 * 3], this.N[a * 3 + 1] + this.N[b1 * 3 + 1] + this.N[c1 * 3 + 1], this.N[a * 3 + 2] + this.N[b1 * 3 + 2] + this.N[c1 * 3 + 2]]; if (dot3(n, nn) > 0) { this.f(a, b1, c1); if (d !== undefined) this.f(a, c1, d); } else { this.f(a, c1, b1); if (d !== undefined) this.f(a, d, c1); } };
      for (let ax = 0; ax < 3; ax++) { const u = (ax + 1) % 3, w = (ax + 2) % 3; for (const a of S) for (const e of S) { const p = [0, 0, 0], q = [0, 0, 0]; p[u] = q[u] = a; p[w] = q[w] = e; p[ax] = -1; q[ax] = 1; addQ(at(u, p), at(u, q), at(w, q), at(w, p)); } }
      for (const a of S) for (const e of S) for (const g of S) { const s = [a, e, g]; addQ(at(0, s), at(1, s), at(2, s)); }
      return this;
    }
    pt(i) { return [this.P[i * 3], this.P[i * 3 + 1], this.P[i * 3 + 2]]; }

    /* ---------- 擠出多邊形 ---------- poly：[[a, b]…]（區域 xy 平面，沿 z 擠出厚度 th）；o.p / o.r / o.M 擺放、o.b 斜角 */
    prism(poly, th, m, o = {}) {
      const R = o.M || (o.r ? rotM(o.r[0], o.r[1], o.r[2]) : null), c = o.p || [0, 0, 0], h = th / 2, n = poly.length;
      let A = 0; for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; A += a[0] * b[1] - b[0] * a[1]; }
      const P = A < 0 ? poly.slice().reverse() : poly, b = this.k < 0.3 ? 0 : Math.min(o.b === undefined ? th * 0.2 : o.b, h * 0.95);
      const en = P.map((p, i) => { const q = P[(i + 1) % n], x = q[0] - p[0], y = q[1] - p[1], l = Math.hypot(x, y) || 1; return [y / l, -x / l]; });
      const ins = P.map((p, i) => { const a = en[(i + n - 1) % n], e = en[i], x = a[0] + e[0], y = a[1] + e[1], q = Math.max(0.35, (x * x + y * y) / 2); return [p[0] - x / q * b * 0.5 * (o.ins || 1) * 1, p[1] - y / q * b * 0.5 * (o.ins || 1)]; });
      const m0 = this.mark();
      const T = (p, z) => { const q = R ? mv(R, [p[0], p[1], z]) : [p[0], p[1], z]; return [c[0] + q[0], c[1] + q[1], c[2] + q[2]]; }, D = (x, y, z) => (R ? mv(R, [x, y, z]) : [x, y, z]);
      const tris = earcut(P), fid = {};
      for (const s of [1, -1]) {
        const N = D(0, 0, s), mm = s < 0 && o.back ? o.back : m;
        fid[s] = ins.map(p => { const q = T(p, h * s); return this.v(q[0], q[1], q[2], N[0], N[1], N[2], mm, p[0], p[1]); });
        for (const [i, j, k] of tris) if (s > 0) this.f(fid[s][i], fid[s][j], fid[s][k]); else this.f(fid[s][i], fid[s][k], fid[s][j]);
      }
      const em = o.edge || m, sm = o.round;
      let run = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, p = P[i], q = P[j], e = en[i], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const na = sm ? nrm3([en[(i + n - 1) % n][0] + e[0], en[(i + n - 1) % n][1] + e[1], 0]) : [e[0], e[1], 0], nb = sm ? nrm3([e[0] + en[j][0], e[1] + en[j][1], 0]) : [e[0], e[1], 0];
        const Na = D(na[0], na[1], 0), Nb = D(nb[0], nb[1], 0);
        const V = (pp, z, N, u) => { const x = T(pp, z); return this.v(x[0], x[1], x[2], N[0], N[1], N[2], em, u, z); };
        const a0 = V(p, -(h - b), Na, run), a1 = V(p, h - b, Na, run), b0 = V(q, -(h - b), Nb, run + l), b1 = V(q, h - b, Nb, run + l);
        this.f(a0, b0, b1); this.f(a0, b1, a1);
        if (b) { this.f(a1, b1, fid[1][j]); this.f(a1, fid[1][j], fid[1][i]); this.f(b0, a0, fid[-1][i]); this.f(b0, fid[-1][i], fid[-1][j]); }
        run += l;
      }
      if (R && detM(R) < 0) this.flipFrom(m0);
      return this;
    }
    // 翻轉某個標記之後的三角形繞序
    flipFrom(b) { for (const [L, s0] of [[this.I, b.i], [this.G, b.g]]) for (let i = s0; i < L.length; i += 3) { const x = L[i + 1]; L[i + 1] = L[i + 2]; L[i + 2] = x; } }

    /* ---------- 真實翼型機翼 ----------
     * R / T：翼根 / 翼尖 {x, y, z（前緣）, c 弦長, t 厚度比, tw 扭轉}；o.s0..s1 翼展區段、o.c0..c1 弦向區段（切出舵面用）
     * m：材質或 (s, f, side, x, y, z)；o.tip：圓角翼尖；o.le：前緣圓鈍度（1 = NACA）；o.gap：端面內縮 */
    wing(R, T, m, o = {}) {
      const s0 = o.s0 || 0, s1 = o.s1 === undefined ? 1 : o.s1, c0 = o.c0 || 0, c1 = o.c1 === undefined ? 1 : o.c1;
      const nc = this.even(o.nc || 14, 4), ns = Math.max(1, Math.round((o.ns || 8) * (s1 - s0) * this.k)), le = o.le === undefined ? 1 : o.le;
      const dx = T.x - R.x, dy = T.y - R.y, L = Math.hypot(dx, dy) || 1, us = dx < -Math.abs(dy) * 0.2 ? -1 : 1, n = [-dy / L * us, dx / L * us, 0], sp = [dx / L, dy / L, 0];   // n：上表面方向（左右翼都朝上）
      const plan = o.plan, th = (f, t) => { // 上下半厚：前緣圓、後緣尖
        const q = 5 * t * (0.2969 * Math.sqrt(Math.max(f, 0)) - 0.126 * f - 0.3516 * f * f + 0.2843 * f * f * f - 0.1036 * f * f * f * f);
        const w = t * 0.5 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(clamp(f, 0, 1), 0.72))), 0.9);
        return lerp(w, q, le) + (o.te || 0.0015) * f * 0.5;
      };
      const S = (s) => {
        let q = { x: lerp(R.x, T.x, s), y: lerp(R.y, T.y, s), z: lerp(R.z, T.z, s), c: lerp(R.c, T.c, s), t: lerp(R.t, T.t === undefined ? R.t : T.t, s), tw: lerp(R.tw || 0, T.tw || 0, s), cam: lerp(R.cam || 0, T.cam || 0, s) };
        if (plan) q = Object.assign(q, plan(s, q)); return q;
      };
      const P = (s, f, side, tk = 1, ex = 0, cs = 1) => {
        const q = S(s), ff = 0.5 + (f - 0.5) * cs, y = side * th(f, q.t) * q.c * tk + q.cam * q.c * 4 * f * (1 - f), z = ff * q.c;
        const a = q.tw, zz = z * Math.cos(a) + y * Math.sin(a), yy = y * Math.cos(a) - z * Math.sin(a);
        return [q.x + n[0] * yy + sp[0] * ex, q.y + n[1] * yy + sp[1] * ex, q.z + zz];
      };
      const fnM = typeof m === 'function', M = fnM ? m : () => m;
      // 展向列（含圓角翼尖）
      const rows = []; for (let i = 0; i <= ns; i++) rows.push([lerp(s0, s1, i / ns), 1, 0, 1]);
      const rt = o.tip !== undefined ? o.tip : (s1 === 1 ? 1 : 0);
      if (rt && this.k >= 0.3) { const q = S(s1), w = q.t * q.c * 0.5 * rt, na = Math.max(2, this.seg(4, 2)); for (let a = 1; a <= na; a++) { const h = a / na * Math.PI / 2; rows.push([s1, Math.max(0.02, Math.cos(h)), Math.sin(h) * w, 1 - 0.04 * (1 - Math.cos(h))]); } }
      const nv = rows.length - 1, cosF = (u) => (1 - Math.cos(u * Math.PI)) / 2;
      if (c0 === 0) {
        // 上表面後緣 → 前緣 → 下表面後緣，一整片（前緣平滑）
        this.grid(nc * 2, nv, (u, v, i, j) => { const w = i / nc - 1, f = Math.pow(Math.abs(w), 1.6) * c1, r = rows[j]; return P(r[0], f, w < 0 ? 1 : -1, r[1], r[2], r[3]); },
          (u, v, x, y, z) => { const w = u * 2 - 1, r = rows[Math.round(v * nv)]; return M(r[0], Math.pow(Math.abs(w), 1.6) * c1, w < 0 ? 1 : -1, x, y, z); }, { auto: 1 });
      } else for (const sd of [1, -1]) {
        const e = 1e-3, sm = (s0 + s1) / 2, fm = (c0 + c1) / 2, p0 = P(sm, fm, sd), k = dot3(cross3(sub3(P(sm, fm + e, sd), p0), sub3(P(sm + e, fm, sd), p0)), n) * sd;
        this.grid(nc, nv, (u, v, i, j) => { const r = rows[j]; return P(r[0], lerp(c0, c1, cosF(u)), sd, r[1], r[2], r[3]); },
          (u, v, x, y, z) => M(rows[Math.round(v * nv)][0], lerp(c0, c1, cosF(u)), sd, x, y, z), { flip: k < 0 ? 1 : 0 });
      }
      const em = o.edge || (fnM ? null : m), E = (s, f, a, b, c) => em || M(s, f, 1, a, b, c);
      // 前後端面
      const wall = (f, dir) => {
        const w = o.wall || em, sm = (s0 + s1) / 2, k = cross3(sub3(P(sm, f, -1), P(sm, f, 1)), sub3(P(sm + 1e-2, f, 1), P(sm, f, 1)))[2] * dir;
        this.grid(1, ns, (u, v) => P(lerp(s0, s1, v), f, u < 0.5 ? 1 : -1), w || ((u, v, x, y, z) => M(lerp(s0, s1, v), f, 1, x, y, z)), { flip: k < 0 ? 1 : 0 });
      };
      if (c0 > 0) wall(c0, -1);
      wall(c1, 1);
      // 兩端封口
      const cap = (s, dir) => { const nn = this.seg(8, 3), top = [], bot = []; for (let i = 0; i <= nn; i++) { const f = lerp(c0, c1, cosF(i / nn)); top.push(P(s, f, 1)); bot.push(P(s, f, -1)); }
        const nrm = mul3(sp, dir), mm = o.capM || E(s, 0.5, ...top[1]), ids = [];
        for (const a of [top, bot]) ids.push(a.map(p => this.v(p[0], p[1], p[2], nrm[0], nrm[1], nrm[2], mm, p[2], p[1])));
        for (let i = 0; i < nn; i++) { const a = ids[0][i], b = ids[0][i + 1], c = ids[1][i + 1], d = ids[1][i], k = dot3(cross3(sub3(this.pt(b), this.pt(a)), sub3(this.pt(c), this.pt(a))), nrm) > 0; if (k) { this.f(a, b, c); this.f(a, c, d); } else { this.f(a, c, b); this.f(a, d, c); } } };
      if (o.root !== 0) cap(s0, -1);
      if (!(rt && this.k >= 0.3)) cap(s1, 1);
      return this;
    }

    /* ---------- 貼花 ---------- */
    // 沿折線的扁平帶（標線、面板線、條紋）；nrm 固定或 (p) → 法線；o.off 浮出距離
    strip(path, w, m, nrm, o = {}) {
      const p = path.map(arr), n = p.length, off = o.off === undefined ? 0.004 : o.off, nf = typeof nrm === 'function' ? nrm : () => nrm;
      const rows = p.map((q, i) => { const N = nrm3(nf(q)), a = p[Math.max(0, i - 1)], b = p[Math.min(n - 1, i + 1)], s = nrm3(cross3(N, sub3(b, a))), ww = typeof w === 'function' ? w(i / (n - 1)) : w; return [add3(add3(q, mul3(N, off)), mul3(s, ww / 2)), add3(add3(q, mul3(N, off)), mul3(s, -ww / 2)), N]; });
      const b0 = this.nv; let L = 0;
      rows.forEach((r, i) => { if (i) L += len3(sub3(p[i], p[i - 1])); this.v(...r[0], ...r[2], m, L, 0); this.v(...r[1], ...r[2], m, L, 0.1); });
      for (let i = 0; i < n - 1; i++) { const a = b0 + i * 2; const k = dot3(cross3(sub3(this.pt(a + 2), this.pt(a)), sub3(this.pt(a + 1), this.pt(a))), rows[i][2]) > 0; if (k) { this.f(a, a + 2, a + 1); this.f(a + 1, a + 2, a + 3); } else { this.f(a, a + 1, a + 2); this.f(a + 1, a + 3, a + 2); } }
      return this;
    }
    // 文字貼花：map(x, y) → [位置, 法線]（x 向右、y 向上，單位公尺）；size 為字高
    text(str, size, map, m, o = {}) {
      if (this.k < (o.min || 0.55)) return this;
      const s = size / 6, adv = 5.2 * s, W = str.length * adv - 1.2 * s, lw = (o.w || 0.9) * s, x0 = o.left ? 0 : -W / 2;
      [...str].forEach((ch, i) => {
        for (const line of glyph(ch)) {
          const pts = []; for (let a = 0; a < line.length; a++) { if (a && o.sub) { const p = line[a - 1], q = line[a]; for (let t = 1; t < o.sub; t++) pts.push([lerp(p[0], q[0], t / o.sub), lerp(p[1], q[1], t / o.sub)]); } pts.push(line[a]); }
          for (let a = 0; a < pts.length - 1; a++) {
            const p = pts[a], q = pts[a + 1], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1, ex = dx / l * lw / s * 0.42, ey = dy / l * lw / s * 0.42, nx = -dy / l * lw / 2, ny = dx / l * lw / 2;
            const C = [[p[0] - ex, p[1] - ey, 1], [q[0] + ex, q[1] + ey, 1], [q[0] + ex, q[1] + ey, -1], [p[0] - ex, p[1] - ey, -1]].map(e => map(x0 + i * adv + e[0] * s + nx * e[2], e[1] * s + ny * e[2]));
            const id = C.map(e => { const q2 = add3(e[0], mul3(e[1], o.off === undefined ? 0.006 : o.off)); return this.v(...q2, ...e[1], m, 0, 0); });
            const k = dot3(cross3(sub3(this.pt(id[1]), this.pt(id[0])), sub3(this.pt(id[2]), this.pt(id[0]))), C[0][1]) > 0;
            if (k) { this.f(id[0], id[1], id[2]); this.f(id[0], id[2], id[3]); } else { this.f(id[0], id[2], id[1]); this.f(id[0], id[3], id[2]); }
          }
        }
      });
      return this;
    }
    // 圓形 / 多邊形徽章：shapes: [[多邊形點, 材質]…]，map 同上
    badge(polys, map, off = 0.006) {
      polys.forEach(([poly, m], z) => {
        const ids = poly.map(p => { const e = map(p[0], p[1]), q = add3(e[0], mul3(e[1], off * (1 + z * 0.6))); return [this.v(...q, ...e[1], m, p[0], p[1]), e[1]]; });
        for (const [a, b, c] of earcut(poly)) { const k = dot3(cross3(sub3(this.pt(ids[b][0]), this.pt(ids[a][0])), sub3(this.pt(ids[c][0]), this.pt(ids[a][0]))), ids[a][1]) > 0; if (k) this.f(ids[a][0], ids[b][0], ids[c][0]); else this.f(ids[a][0], ids[c][0], ids[b][0]); }
      });
      return this;
    }

    /* ---------- 變換 / 鏡射 / 複製 ---------- */
    mark() { return { v: this.nv, i: this.I.length, g: this.G.length }; }
    // 對 fn 內產生的幾何套用：縮放 → 旋轉 → 平移
    at(t, fn) {
      const b = this.mark(); fn(this);
      const R = t.M || (t.r ? rotM(t.r[0], t.r[1], t.r[2]) : null), s = t.s === undefined ? [1, 1, 1] : Array.isArray(t.s) ? t.s : [t.s, t.s, t.s], p = t.p || [0, 0, 0];
      const P = this.P, N = this.N, det = s[0] * s[1] * s[2] < 0;
      for (let i = b.v; i < this.nv; i++) {
        const k = i * 3; let q = [P[k] * s[0], P[k + 1] * s[1], P[k + 2] * s[2]], n = [N[k] / s[0], N[k + 1] / s[1], N[k + 2] / s[2]];
        if (R) { q = mv(R, q); n = mv(R, n); } n = nrm3(n);
        P[k] = q[0] + p[0]; P[k + 1] = q[1] + p[1]; P[k + 2] = q[2] + p[2]; N[k] = n[0]; N[k + 1] = n[1]; N[k + 2] = n[2];
      }
      if (det !== (!!R && detM(R) < 0)) this.flipFrom(b);
      return this;
    }
    // 左右鏡射：fn 畫右側（+x），自動複製到左側
    mir(fn) {
      const b = this.mark(); fn(this);
      const e = this.mark(), d = e.v - b.v, P = this.P, N = this.N;
      for (let i = b.v; i < e.v; i++) { const k = i * 3; P.push(-P[k], P[k + 1], P[k + 2]); N.push(-N[k], N[k + 1], N[k + 2]); for (let a = 0; a < 8; a++) this.A.push(this.A[i * 8 + a]); this.T.push(this.T[i * 2], this.T[i * 2 + 1]); }
      this.nv += d;
      for (const [L, s0, s1] of [[this.I, b.i, e.i], [this.G, b.g, e.g]]) for (let i = s0; i < s1; i += 3) L.push(L[i] + d, L[i + 2] + d, L[i + 1] + d);
      return this;
    }
    // 把 fn 產生的幾何複製多份：list = [{p, r, s, tint}]
    copies(list, fn) {
      const b = this.mark(); fn(this); const e = this.mark();
      const P = this.P.slice(b.v * 3, e.v * 3), N = this.N.slice(b.v * 3, e.v * 3), A = this.A.slice(b.v * 8, e.v * 8), T = this.T.slice(b.v * 2, e.v * 2), I = this.I.slice(b.i, e.i), G = this.G.slice(b.g, e.g);
      this.P.length = b.v * 3; this.N.length = b.v * 3; this.A.length = b.v * 8; this.T.length = b.v * 2; this.I.length = b.i; this.G.length = b.g; this.nv = b.v;
      const n = e.v - b.v;
      for (const t of list) this.at(t, () => {
        const o = this.nv - b.v, c = t.tint, cm = t.mat;
        for (let i = 0; i < P.length; i++) { this.P.push(P[i]); this.N.push(N[i]); }
        for (let i = 0; i < n; i++) { const q = i * 8; if (cm && A[q + 5] === 0 && A[q + 7] === 0.77) this.A.push(cm[0] * A[q], cm[1] * A[q + 1], cm[2] * A[q + 2], A[q + 3], A[q + 4], A[q + 5], A[q + 6], 0.5); else this.A.push(A[q] * (c ? c[0] : 1), A[q + 1] * (c ? c[1] : 1), A[q + 2] * (c ? c[2] : 1), A[q + 3], A[q + 4], A[q + 5], A[q + 6], A[q + 7]); }
        for (let i = 0; i < T.length; i++) this.T.push(T[i]);
        for (const x of I) this.I.push(x + o); for (const x of G) this.G.push(x + o);
        this.nv += n;
      });
      return this;
    }

    /* ---------- 有機曲面 ----------
     * prims：{a, b, ra, rb, m, k}（圓錐膠囊）、{c, r:[x,y,z] | 數字, R:[rx,ry,rz], m, k}（橢球）、{c, h:[x,y,z], rd, R, m, k}（圓角方塊）、sub:1 為挖除
     * o.res 格數（最長邊）、o.disp(x,y,z) 位移、o.col(x,y,z,nx,ny,nz,m) 改色、o.k 預設融合半徑 */
    blob(prims, o = {}) {
      const dk = o.k === undefined ? 0.05 : o.k;
      const Q = prims.map(p => {
        const q = { k: p.k === undefined ? dk : p.k, m: p.m || o.m, sub: p.sub };
        if (p.a) { q.t = 0; q.a = arr(p.a); q.ab = sub3(arr(p.b), q.a); q.l2 = dot3(q.ab, q.ab) || 1e-9; q.ra = p.ra === undefined ? p.r : p.ra; q.rb = p.rb === undefined ? q.ra : p.rb; q.fx = p.fx || 0; const R = Math.max(q.ra, q.rb); q.lo = [0, 1, 2].map(i => Math.min(q.a[i], arr(p.b)[i]) - R); q.hi = [0, 1, 2].map(i => Math.max(q.a[i], arr(p.b)[i]) + R); }
        else { q.c = arr(p.c); q.M = p.R ? rotM(...p.R) : null; if (p.h) { q.t = 2; q.h = p.h; q.rd = p.rd || 0.01; } else { q.t = 1; q.r = Array.isArray(p.r) ? p.r : [p.r, p.r, p.r]; q.mr = Math.min(...q.r); } const R = p.h ? len3(p.h) : Math.max(...q.r), e = q.M ? [R, R, R] : (p.h || q.r); q.lo = q.c.map((x, i) => x - e[i]); q.hi = q.c.map((x, i) => x + e[i]); }
        return q;
      });
      const D = (q, x, y, z) => {
        if (q.t === 0) { const px = x - q.a[0], py = y - q.a[1], pz = z - q.a[2], t = clamp((px * q.ab[0] + py * q.ab[1] + pz * q.ab[2]) / q.l2, 0, 1), dx = px - q.ab[0] * t, dy = py - q.ab[1] * t, dz = pz - q.ab[2] * t; return Math.sqrt(dx * dx + dy * dy + dz * dz) - (q.ra + (q.rb - q.ra) * t); }
        let px = x - q.c[0], py = y - q.c[1], pz = z - q.c[2];
        if (q.M) { const m = q.M, a = m[0] * px + m[3] * py + m[6] * pz, b = m[1] * px + m[4] * py + m[7] * pz, c = m[2] * px + m[5] * py + m[8] * pz; px = a; py = b; pz = c; }
        if (q.t === 1) { const a = px / q.r[0], b = py / q.r[1], c = pz / q.r[2], k0 = Math.sqrt(a * a + b * b + c * c), a2 = a / q.r[0], b2 = b / q.r[1], c2 = c / q.r[2], k1 = Math.sqrt(a2 * a2 + b2 * b2 + c2 * c2); return k1 < 1e-9 ? -q.mr : k0 * (k0 - 1) / k1; }
        const a = Math.abs(px) - q.h[0] + q.rd, b = Math.abs(py) - q.h[1] + q.rd, c = Math.abs(pz) - q.h[2] + q.rd;
        return Math.sqrt(Math.max(a, 0) ** 2 + Math.max(b, 0) ** 2 + Math.max(c, 0) ** 2) + Math.min(Math.max(a, b, c), 0) - q.rd;
      };
      const disp = o.disp;
      const sdf = (x, y, z, list) => {
        let d = 1e9;
        for (const q of list) { const e = D(q, x, y, z); if (q.sub) { const h = clamp(0.5 - 0.5 * (d + e) / q.k, 0, 1); d = d + (-e - d) * h + q.k * h * (1 - h); } else if (d > 1e8) d = e; else { const h = clamp(0.5 + 0.5 * (e - d) / q.k, 0, 1); d = e + (d - e) * h - q.k * h * (1 - h); } }
        return disp ? d + disp(x, y, z) : d;
      };
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (const q of Q) if (!q.sub) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], q.lo[i]); hi[i] = Math.max(hi[i], q.hi[i]); }
      const ext = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), res = Math.max(10, Math.round((o.res || 48) * this.k)), s = ext / res, pad = (o.pad || 0) + s * 1.6;
      for (let i = 0; i < 3; i++) { lo[i] -= pad; hi[i] += pad; }
      const nx = Math.ceil((hi[0] - lo[0]) / s) + 1, ny = Math.ceil((hi[1] - lo[1]) / s) + 1, nz = Math.ceil((hi[2] - lo[2]) / s) + 1, F = new Float32Array(nx * ny * nz).fill(9), B = 6, near = s * B * 0.95;
      const lists = new Map();
      for (let bz = 0; bz < nz; bz += B) for (let by = 0; by < ny; by += B) for (let bx = 0; bx < nx; bx += B) {
        const cx = lo[0] + (bx + B / 2) * s, cy = lo[1] + (by + B / 2) * s, cz = lo[2] + (bz + B / 2) * s, L = [];
        let mn = 1e9; for (const q of Q) { const d = D(q, cx, cy, cz); if (!q.sub) mn = Math.min(mn, d); if (d < near + q.k * 2 + (o.pad || 0)) L.push(q); }
        if (mn > near + (o.pad || 0) + dk || !L.some(q => !q.sub)) continue;
        lists.set(((bz / B) * 512 + by / B) * 512 + bx / B, L);
        for (let z = bz; z < Math.min(nz, bz + B); z++) for (let y = by; y < Math.min(ny, by + B); y++) for (let x = bx; x < Math.min(nx, bx + B); x++) F[(z * ny + y) * nx + x] = sdf(lo[0] + x * s, lo[1] + y * s, lo[2] + z * s, L);
      }
      const vid = new Int32Array(nx * ny * nz).fill(-1), E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]], e = s * 0.35;
      const lst = (x, y, z) => lists.get((Math.floor(z / B) * 512 + Math.floor(y / B)) * 512 + Math.floor(x / B)) || Q;
      for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
        const i0 = (z * ny + y) * nx + x, c = [F[i0], F[i0 + 1], F[i0 + nx], F[i0 + nx + 1], F[i0 + nx * ny], F[i0 + nx * ny + 1], F[i0 + nx * ny + nx], F[i0 + nx * ny + nx + 1]];
        let neg = 0; for (let i = 0; i < 8; i++) if (c[i] < 0) neg++; if (neg === 0 || neg === 8) continue;
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (const [a, b] of E) { if ((c[a] < 0) === (c[b] < 0)) continue; const t = c[a] / (c[a] - c[b]); sx += (a & 1) + ((b & 1) - (a & 1)) * t; sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t; n++; }
        let px = lo[0] + (x + sx / n) * s, py = lo[1] + (y + sy / n) * s, pz = lo[2] + (z + sz / n) * s;
        const L = lst(x, y, z), g = (a, b, c1) => { const u = [sdf(a + e, b, c1, L) - sdf(a - e, b, c1, L), sdf(a, b + e, c1, L) - sdf(a, b - e, c1, L), sdf(a, b, c1 + e, L) - sdf(a, b, c1 - e, L)]; return u; };
        let N = g(px, py, pz), gl = len3(N) || 1; const d0 = sdf(px, py, pz, L), st = clamp(d0 * 2 * e / gl, -s * 0.5, s * 0.5); N = [N[0] / gl, N[1] / gl, N[2] / gl];
        px -= N[0] * st; py -= N[1] * st; pz -= N[2] * st;
        // 顏色：依距離加權混合
        let W = 0, C = null, best = 1e9, bm = null;
        for (const q of L) { if (q.sub) { continue; } const d = D(q, px, py, pz); if (d < best) { best = d; bm = q.m; } }
        C = [0, 0, 0, 0, 0, 0, bm[6] || 0, 0];
        for (const q of L) { if (q.sub) continue; const d = D(q, px, py, pz) - best, w = Math.exp(-d / (q.k * (o.blend || 0.35) + 1e-6)); if (w < 0.01) continue; W += w; const m = q.m; for (const i of [0, 1, 2, 3, 4, 5, 7]) C[i] += w * (m[i] === undefined ? (i === 3 ? 0.2 : i === 7 ? 0.5 : 0) : m[i]); }
        for (const i of [0, 1, 2, 3, 4, 5, 7]) C[i] /= W;
        if (o.col) C = o.col(px, py, pz, N[0], N[1], N[2], C) || C;
        C[6] = (C[6] % 32) + 32;
        vid[i0] = this.v(px, py, pz, N[0], N[1], N[2], C, 0, 0);
      }
      const A = this.A, dup = new Map();
      const same = (i, ty) => { if (A[i * 8 + 6] === ty) return i; const key = i * 64 + ty; let j = dup.get(key); if (j === undefined) { const m = A.slice(i * 8, i * 8 + 8); m[6] = ty; j = this.v(this.P[i * 3], this.P[i * 3 + 1], this.P[i * 3 + 2], this.N[i * 3], this.N[i * 3 + 1], this.N[i * 3 + 2], m, 0, 0); dup.set(key, j); } return j; };
      const qd = (a, b, c, d, fl) => { a = vid[a]; b = vid[b]; c = vid[c]; d = vid[d]; if (a < 0 || b < 0 || c < 0 || d < 0) return; const ty = A[a * 8 + 6]; b = same(b, ty); c = same(c, ty); d = same(d, ty); if (fl) { this.f(a, b, c); this.f(a, c, d); } else { this.f(a, c, b); this.f(a, d, c); } };
      const X = 1, Y = nx, Z = nx * ny;
      for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
        const i = (z * ny + y) * nx + x, a = F[i] < 0;
        if (a !== F[i + X] < 0) qd(i, i - Y, i - Y - Z, i - Z, a);
        if (a !== F[i + Y] < 0) qd(i, i - Z, i - Z - X, i - X, a);
        if (a !== F[i + Z] < 0) qd(i, i - X, i - X - Y, i - Y, a);
      }
      return this;
    }

    /* ---------- 環境光遮蔽烘焙 ---------- */
    bakeAO() {
      const n = this.nv, ao = new Float32Array(n).fill(1);
      if (!this.ao || this.k < 0.3 || !n) return ao;
      const P = this.P, N = this.N, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (let i = 0; i < n * 3; i++) { const a = i % 3; if (P[i] < lo[a]) lo[a] = P[i]; if (P[i] > hi[a]) hi[a] = P[i]; }
      const ext = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), res = this.aoRes || Math.round(56 + 56 * Math.min(1, this.k)), c = ext / res;
      for (let a = 0; a < 3; a++) { lo[a] -= c * 3; }
      const dim = [0, 1, 2].map(a => Math.ceil((hi[a] - lo[a]) / c) + 4), [dx, dy, dz] = dim;
      if (dx * dy * dz > 4e6) return ao;
      const g0 = new Uint8Array(dx * dy * dz), I = this.I;
      for (let t = 0; t < I.length; t += 3) {
        const a = I[t] * 3, b = I[t + 1] * 3, d = I[t + 2] * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2];
        const m = Math.max(1, Math.ceil(Math.max(Math.abs(ux) + Math.abs(uy) + Math.abs(uz), Math.abs(vx) + Math.abs(vy) + Math.abs(vz)) / (c * 0.8)));
        for (let i = 0; i <= m; i++) for (let j = 0; j <= m - i; j++) { const s = i / m, w = j / m, x = ((P[a] + ux * s + vx * w - lo[0]) / c) | 0, y = ((P[a + 1] + uy * s + vy * w - lo[1]) / c) | 0, z = ((P[a + 2] + uz * s + vz * w - lo[2]) / c) | 0; g0[(z * dy + y) * dx + x] = 255; }
      }
      const mips = [{ g: g0, x: dx, y: dy, z: dz }];
      for (let l = 0; l < 3; l++) {
        const q = mips[l], x2 = Math.ceil(q.x / 2), y2 = Math.ceil(q.y / 2), z2 = Math.ceil(q.z / 2), g = new Uint8Array(x2 * y2 * z2);
        for (let z = 0; z < z2; z++) for (let y = 0; y < y2; y++) for (let x = 0; x < x2; x++) { let s = 0; for (let a = 0; a < 8; a++) { const X = x * 2 + (a & 1), Y = y * 2 + ((a >> 1) & 1), Z = z * 2 + (a >> 2); if (X < q.x && Y < q.y && Z < q.z) s += q.g[(Z * q.y + Y) * q.x + X]; } g[(z * y2 + y) * x2 + x] = Math.min(255, s / (l ? 6 : 3.2)); }
        mips.push({ g, x: x2, y: y2, z: z2 });
      }
      const dirs = []; for (let i = 0; i < 12; i++) { const h = 0.18 + 0.82 * (i + 0.5) / 12, r = Math.sqrt(1 - h * h), a = i * 2.39996; dirs.push([Math.cos(a) * r, h, Math.sin(a) * r, 0.4 + 0.6 * h]); }
      const sw = [[1.0, 0, 0.9], [2.6, 1, 0.8], [5.5, 2, 0.6], [11, 3, 0.35]]; let tw = 0; for (const d of dirs) tw += d[3];
      for (let i = 0; i < n; i++) {
        const k = i * 3, nx = N[k], ny = N[k + 1], nz = N[k + 2];
        let tx, ty, tz; if (Math.abs(ny) < 0.9) { const l = Math.hypot(nz, nx) || 1; tx = nz / l; ty = 0; tz = -nx / l; } else { const l = Math.hypot(ny, nz) || 1; tx = 0; ty = nz / l; tz = -ny / l; }
        const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
        const ox = (P[k] - lo[0]) / c + nx * 1.75, oy = (P[k + 1] - lo[1]) / c + ny * 1.75, oz = (P[k + 2] - lo[2]) / c + nz * 1.75;
        let occ = 0;
        for (const d of dirs) {
          const x = tx * d[0] + nx * d[1] + bx * d[2], y = ty * d[0] + ny * d[1] + by * d[2], z = tz * d[0] + nz * d[1] + bz * d[2];
          let a = 0;
          for (const [t, l, w] of sw) { const q = mips[l], sc = 1 / (1 << l), X = ((ox + x * t) * sc) | 0, Y = ((oy + y * t) * sc) | 0, Z = ((oz + z * t) * sc) | 0; if (X < 0 || Y < 0 || Z < 0 || X >= q.x || Y >= q.y || Z >= q.z) break; a += (1 - a) * q.g[(Z * q.y + Y) * q.x + X] / 255 * w; if (a > 0.95) break; }
          occ += a * d[3];
        }
        ao[i] = 1 - occ / tw;
      }
      // 沿三角形平滑一次，去除體素斑塊
      const s = new Float32Array(n), w = new Float32Array(n);
      for (let t = 0; t < I.length; t += 3) { const a = I[t], b = I[t + 1], d = I[t + 2], m = (ao[a] + ao[b] + ao[d]) / 3; s[a] += m; s[b] += m; s[d] += m; w[a]++; w[b]++; w[d]++; }
      for (let i = 0; i < n; i++) { const m = w[i] ? ao[i] * 0.45 + s[i] / w[i] * 0.55 : ao[i]; ao[i] = clamp(1 - (1 - Math.pow(m, 1.15)) * this.aoK, 0.12, 1); }
      return ao;
    }

    /* ---------- 打包成 GPU 格式（每頂點 28 位元組） ---------- */
    pack() {
      const n = this.nv, ao = this.bakeAO(), P = this.P, N = this.N, A = this.A, T = this.T;
      const buf = new ArrayBuffer(n * 28), f = new Float32Array(buf), b = new Int8Array(buf), u = new Uint8Array(buf), s = new Int16Array(buf);
      const bb = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; let r2 = 0, um = 1e-3;
      for (let i = 0; i < n * 2; i++) um = Math.max(um, Math.abs(T[i]));
      const us = 32000 / um, c8 = (x) => clamp(Math.round(x * 255), 0, 255), n8 = (x) => clamp(Math.round(x * 127), -127, 127);
      for (let i = 0; i < n; i++) {
        const o = i * 28, p = i * 3, a = i * 8, x = P[p], y = P[p + 1], z = P[p + 2];
        f[i * 7] = x; f[i * 7 + 1] = y; f[i * 7 + 2] = z;
        b[o + 12] = n8(N[p]); b[o + 13] = n8(N[p + 1]); b[o + 14] = n8(N[p + 2]); b[o + 15] = A[a + 6];
        // 顏色大於 1：轉成自發光
        let R = A[a], G = A[a + 1], B = A[a + 2], E = A[a + 5]; const mx = Math.max(R, G, B); if (mx > 1) { E = Math.max(E, Math.min(1, (mx - 1) * 0.6 + 0.4)); R /= mx; G /= mx; B /= mx; }
        u[o + 16] = c8(R); u[o + 17] = c8(G); u[o + 18] = c8(B); u[o + 19] = c8(A[a + 3]);
        u[o + 20] = c8(A[a + 4]); u[o + 21] = c8(E); u[o + 22] = c8(ao[i]); u[o + 23] = c8(A[a + 7]);
        s[i * 14 + 12] = T[i * 2] * us; s[i * 14 + 13] = T[i * 2 + 1] * us;
        if (x < bb[0]) bb[0] = x; if (y < bb[1]) bb[1] = y; if (z < bb[2]) bb[2] = z; if (x > bb[3]) bb[3] = x; if (y > bb[4]) bb[4] = y; if (z > bb[5]) bb[5] = z;
        r2 = Math.max(r2, x * x + y * y + z * z);
      }
      const nI = this.I.length, nG = this.G.length, ib = n > 65535 ? new Uint32Array(nI + nG) : new Uint16Array(nI + nG);
      for (let i = 0; i < nI; i++) ib[i] = this.I[i]; for (let i = 0; i < nG; i++) ib[nI + i] = this.G[i];
      return { vb: buf, ib, nI, nG, nv: n, bb, r: Math.sqrt(r2), us: 1 / us };
    }
  }

  /* ================= 模型登錄 ================= */
  // def(name, fn(mb), opts)：opts.lod = [近, 中, 遠] 的細節倍率；opts.glow：只供加法發光繪製
  const MODELS = {};
  function def(name, fn, opts) { MODELS[name] = { fn, o: opts || {} }; }
  // 帶參數的模型：同一支建模程式依 arg 產生不同尺寸（觸控儀表板、按鍵…），名稱要能唯一代表參數
  function variant(name, base, arg) { const B = MODELS[base]; if (!B) return null; return MODELS[name] || (MODELS[name] = { fn: B.fn, o: B.o, base, arg }); }
  const LODS = [1, 0.45, 0.2];
  // 依細節等級產生一份打包好的網格（主執行緒與 Worker 共用）
  function build(name, lod, q = 1) {
    const M = MODELS[name]; if (!M) return null;
    const ks = M.o.lod || LODS, mb = new Forge(Math.max(0.12, ks[Math.min(lod, ks.length - 1)] * (lod === 0 ? q : Math.min(1, q * 1.15))));
    if (M.o.ao !== undefined) { mb.aoK = M.o.ao; if (!M.o.ao) mb.ao = false; }
    if (M.o.aoRes) mb.aoRes = M.o.aoRes;
    M.fn(mb, M.arg);
    return mb.pack();
  }

  FL.forge = { Forge, TY, mat, mix, tone, hash, noise3, fbm3, MODELS, LODS, def, variant, build, clamp, lerp, sstep, TAU,
    v3: { arr, sub: sub3, add: add3, mul: mul3, dot: dot3, cross: cross3, len: len3, nrm: nrm3, lerp: lerp3, perp: perp3, rotM, mv, basisM }, pchip, smoothPath, earcut };
  void Vec3;
})(typeof window !== 'undefined' ? window.FL : self.FL);
