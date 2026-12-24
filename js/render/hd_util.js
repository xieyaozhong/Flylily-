'use strict';
/*
 * 高細緻模型共用零件：色票、輪胎、起落架、飛行員與彈射座椅、欄杆、貼花投影、樹木…
 * （不依賴 DOM，可在 Web Worker 執行）
 */
(function (FL) {
  const F = FL.forge, { TY, mat, mix, tone, hash, fbm3, pchip, clamp, lerp } = F, V = F.v3;
  const TAU = Math.PI * 2;

  /* ---------- 色票 ---------- */
  const C = {
    // 飛機塗裝：panel = 面板大小（0.1–1）、camo = 迷彩代碼（0.2 藍、0.4 灰綠、0.6 北約三色、0.8 綠沙、1.0 數位）、nc = 同代碼但不套迷彩（機腹、雷達罩）
    paint: (r, g, b, o = {}) => mat(r, g, b, o.g === undefined ? 0.30 : o.g, TY.PAINT, { p: o.p === undefined ? 0.45 : o.p, m: o.camo || 0, e: o.nc ? 1 : 0 }),
    armor: (r, g, b, camo = 0, g2 = 0.16) => mat(r, g, b, g2, TY.PAINT, { p: 0, m: camo }),
    plain: (r, g, b, gl = 0.2) => mat(r, g, b, gl, TY.PLAIN),
    metal: (r, g, b, gl = 0.62, heat = 0.3, m = 0.85) => mat(r, g, b, gl, TY.METAL, { m, p: heat }),
    glass: (r, g, b, a = 0.25, gl = 0.97) => mat(r, g, b, gl, TY.GLASS, { p: a }),
    light: (r, g, b, e = 1) => mat(r, g, b, 0.6, TY.PLAIN, { e }),
    rubber: mat(0.055, 0.055, 0.06, 0.16, TY.RUBBER),
    black: mat(0.035, 0.037, 0.042, 0.12, TY.PLAIN),
    dark: mat(0.085, 0.09, 0.10, 0.22, TY.PLAIN),
    steel: mat(0.56, 0.57, 0.59, 0.66, TY.METAL, { m: 0.85, p: 0.2 }),
    gun: mat(0.16, 0.165, 0.18, 0.52, TY.METAL, { m: 0.7, p: 0.2 }),
    brass: mat(0.70, 0.52, 0.22, 0.66, TY.METAL, { m: 0.9, p: 0.2 }),
    gold: mat(0.95, 0.70, 0.26, 0.76, TY.METAL, { m: 0.95, p: 0.2 }),
    white: mat(0.86, 0.87, 0.88, 0.36, TY.PLAIN),
    red: mat(0.72, 0.07, 0.06, 0.36, TY.PLAIN),
    yellow: mat(0.90, 0.68, 0.08, 0.32, TY.PLAIN),
    wood: (r = 0.46, g = 0.31, b = 0.18, gl = 0.2) => mat(r, g, b, gl, TY.WOOD),
    cloth: (r, g, b, gl = 0.06) => mat(r, g, b, gl, TY.CLOTH),
    skin: (r = 0.86, g = 0.64, b = 0.50) => mat(r, g, b, 0.26, TY.SKIN),
    rock: (r, g, b, p = 0.4, gl = 0.08) => mat(r, g, b, gl, TY.ROCK, { p }),
    fur: (r, g, b, p = 0.09) => mat(r, g, b, 0.10, TY.FUR, { p }),
    scale: (r, g, b, p = 0.2, gl = 0.42) => mat(r, g, b, gl, TY.SCALE, { p }),
    memb: (r, g, b, p = 0.4) => mat(r, g, b, 0.24, TY.MEMB, { p }),
    sail: (r, g, b, p = 0.5) => mat(r, g, b, 0.08, TY.SAIL, { p }),     // 帆布：透光、織紋
    feather: (r, g, b, p = 0.07) => mat(r, g, b, 0.14, TY.FEATHER, { p }),
    wet: (r, g, b, p = 0.4) => mat(r, g, b, 0.74, TY.WET, { p }),
    hull: (r, g, b, rust = 0.3, gl = 0.22) => mat(r, g, b, gl, TY.HULL, { p: rust }),
    conc: (r = 0.56, g = 0.56, b = 0.54) => mat(r, g, b, 0.08, TY.CONC),
    deck: (r, g, b) => mat(r, g, b, 0.07, TY.DECK),
    leaf: (r, g, b) => mat(r, g, b, 0.10, TY.LEAF),
    snow: mat(0.93, 0.95, 0.99, 0.30, TY.SNOW),
    brick: (r = 0.52, g = 0.24, b = 0.17) => mat(r, g, b, 0.08, TY.BRICK),
    pane: (i = 0) => mat(0.13 + (i % 7) * 0.013, 0.17 + (i % 5) * 0.012, 0.22, 0.9, TY.PANE),
    window: (r, g, b, h = 0.5) => mat(r, g, b, 0.16, TY.WINDOW, { p: h }),
    lava: (p = 0.4) => mat(0.10, 0.085, 0.08, 0.12, TY.LAVA, { p })
  };

  /* ---------- 貼花投影 ---------- */
  // 超橢圓放樣曲面取樣：side(z, y, ±1) → [位置, 法線]；top(z, x) → 上表面
  function sampler(sec) {
    const S = sec.map(s => (Array.isArray(s) ? { z: s[0], w: s[1], h: s[2], y: s[3] || 0, x: s[4] || 0, e: s[5] || 2, b: s[6] === undefined ? s[2] : s[6] } : { z: s.z, w: s.w, h: s.h, y: s.y || 0, x: s.x || 0, e: s.e || 2, b: s.b === undefined ? s.h : s.b }));
    const t = [0]; for (let i = 1; i < S.length; i++) t.push(t[i - 1] + Math.max(1e-4, Math.hypot(S[i].z - S[i - 1].z, S[i].w - S[i - 1].w, S[i].h - S[i - 1].h)));
    const f = {}; for (const k of ['z', 'w', 'h', 'y', 'x', 'e', 'b']) f[k] = pchip(t, S.map(s => s[k]));
    const T = t[t.length - 1], at = (z) => { let a = 0, b = T; const up = S[S.length - 1].z > S[0].z; for (let i = 0; i < 26; i++) { const m = (a + b) / 2; if ((f.z(m) < z) === up) a = m; else b = m; } const o = {}; for (const k in f) o[k] = f[k](a); return o; };
    const sx = (z, y) => { const r = at(z), h = y >= r.y ? r.h : r.b, q = clamp(Math.abs(y - r.y) / h, 0, 1); return r.w * Math.pow(Math.max(0, 1 - Math.pow(q, r.e)), 1 / r.e); };
    const sy = (z, x, up) => { const r = at(z), q = clamp(Math.abs(x - r.x) / r.w, 0, 1), k = Math.pow(Math.max(0, 1 - Math.pow(q, r.e)), 1 / r.e); return up > 0 ? r.y + r.h * k : r.y - r.b * k; };
    const e = 0.01;
    return {
      at,
      side: (z, y, s) => { const c = at(z).x, x = sx(z, y), a = (sx(z, y + e) - sx(z, y - e)) / (2 * e), b = (sx(z + e, y) - sx(z - e, y)) / (2 * e); return [[c + s * x, y, z], V.nrm([s, -a, -b])]; },
      top: (z, x, up = 1) => { const y = sy(z, x, up), a = (sy(z, x + e, up) - sy(z, x - e, up)) / (2 * e), b = (sy(z + e, x, up) - sy(z - e, x, up)) / (2 * e); return [[x, y, z], V.nrm([-a * up, up, -b * up])]; }
    };
  }
  // 翼面取樣：(展向 s, 弦向 f, 上下 ±1) → [位置, 法線]
  function wingMap(R, T, le = 1) {
    const dx = T.x - R.x, dy = T.y - R.y, L = Math.hypot(dx, dy) || 1, us = dx < -Math.abs(dy) * 0.2 ? -1 : 1, n = [-dy / L * us, dx / L * us, 0];
    const th = (f, t) => { const q = 5 * t * (0.2969 * Math.sqrt(Math.max(f, 0)) - 0.126 * f - 0.3516 * f * f + 0.2843 * f * f * f - 0.1036 * f ** 4), w = t * 0.5 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(clamp(f, 0, 1), 0.72))), 0.9); return lerp(w, q, le); };
    return (s, f, side) => { const z = lerp(R.z, T.z, s), c = lerp(R.c, T.c, s), t = lerp(R.t, T.t === undefined ? R.t : T.t, s), y = side * th(f, t) * c; return [[lerp(R.x, T.x, s) + n[0] * y, lerp(R.y, T.y, s) + n[1] * y, z + f * c], [n[0] * side, n[1] * side, 0]]; };
  }
  // 垂直翼面（垂尾、腹鰭）：以 (z, y) 定位，sx = +1 右側面 / −1 左側面；貼合翼型厚度
  function finMap(R, T, zc, yc, sx) {
    const w = wingMap(R, T), dy = T.y - R.y;
    return (u, v) => { const y = yc + v, z = zc - sx * u, s = (y - R.y) / dy, f = clamp((z - lerp(R.z, T.z, s)) / lerp(R.c, T.c, s), 0, 1); return w(s, f, dy > 0 ? -sx : sx); };
  }
  // 貼合曲面的色塊：map(a, b) → [位置, 法線]，a / b 為 0..1
  function patch(mb, map, m, nu = 8, nv = 4, off = 0.006, o) {
    const NU = Math.max(1, mb.seg(nu, 1)), NV = Math.max(1, mb.seg(nv, 1)), c = map(0.5, 0.5)[1], P = (u, v) => { const e = map(u, v); return V.add(e[0], V.mul(e[1], off)); };
    const n = V.cross(V.sub(P(1, 0.5), P(0, 0.5)), V.sub(P(0.5, 1), P(0.5, 0)));
    mb.grid(NU, NV, P, m, Object.assign({ flip: V.dot(n, c) < 0 ? 1 : 0 }, o));
  }
  // 圓形點列
  const circle = (r, n = 24, cx = 0, cy = 0) => { const o = []; for (let i = 0; i < n; i++) { const a = i / n * TAU; o.push([cx + Math.sin(a) * r, cy + Math.cos(a) * r]); } return o; };
  const star = (n, r1, r2, cx = 0, cy = 0, rot = 0) => { const o = []; for (let i = 0; i < n * 2; i++) { const a = i / (n * 2) * TAU + rot, r = i % 2 ? r2 : r1; o.push([cx + Math.sin(a) * r, cy + Math.cos(a) * r]); } return o; };
  const rect = (w, h, cx = 0, cy = 0) => [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];

  /* ---------- 機械零件 ---------- */
  // 輪胎 + 輪圈（軸向 x）
  function wheel(mb, c, r, w, o = {}) {
    const hw = w / 2, rr = o.rim || r * 0.56, t = o.tire || C.rubber, h = o.hub || C.plain(0.62, 0.64, 0.66, 0.4), sg = o.seg || 26;
    mb.lathe(c, [1, 0, 0], [[rr, -hw * 0.86], [r * 0.80, -hw], [r * 0.95, -hw * 0.82], [r, -hw * 0.5], [r, hw * 0.5], [r * 0.95, hw * 0.82], [r * 0.80, hw], [rr, hw * 0.86]], sg, t, { crease: 0.9 });
    for (const s of [-1, 1]) mb.lathe(c, [s, 0, 0], [[rr, hw * 0.86], [rr * 0.90, hw * 0.62], [rr * 0.42, hw * 0.50], [rr * 0.34, hw * 0.92], [0.001, hw * 0.96]], sg, h, { crease: 0.5 });
    if (mb.fine(0.5)) {
      for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; mb.rod([c[0] + s * hw * 0.50, c[1] + Math.cos(a) * rr * 0.66, c[2] + Math.sin(a) * rr * 0.66], [c[0] + s * hw * 0.66, c[1] + Math.cos(a) * rr * 0.66, c[2] + Math.sin(a) * rr * 0.66], rr * 0.09, rr * 0.09, 6, C.dark); }
      if (o.tread) for (let i = 0; i < 22; i++) { const a = i / 22 * TAU; mb.box([c[0], c[1] + Math.cos(a) * r, c[2] + Math.sin(a) * r], [hw * 0.86, r * 0.030, r * 0.07], t, { r: [a, 0, 0], b: 0.004 }); }
      else for (const x of [-0.3, 0, 0.3]) mb.lathe([c[0] + x * w, c[1], c[2]], [1, 0, 0], [[r * 1.002, -w * 0.02], [r * 1.002, w * 0.02]], sg, C.black);
    }
  }
  // 欄杆：沿折線
  function railing(mb, pts, h, m, o = {}) {
    if (mb.k < 0.3) return;
    const r = o.r || 0.025, st = o.step || 2, lv = o.levels || 3;
    for (let l = 1; l <= lv; l++) for (let i = 0; i < pts.length - 1; i++) mb.tube([V.add(pts[i], [0, h * l / lv, 0]), V.add(pts[i + 1], [0, h * l / lv, 0])], r * 0.8, 4, m, { cap: 0 });
    for (let i = 0; i < pts.length - 1; i++) { const d = V.len(V.sub(pts[i + 1], pts[i])), n = Math.max(1, Math.round(d / st)); for (let k = i ? 1 : 0; k <= n; k++) { const p = V.lerp(pts[i], pts[i + 1], k / n); mb.tube([p, V.add(p, [0, h, 0])], r, 4, m, { cap: 0 }); } }
  }
  function ladder(mb, a, b, w, m, side = [1, 0, 0]) {
    const n = Math.max(2, Math.round(V.len(V.sub(b, a)) / 0.32)), s = V.mul(side, w / 2), r = 0.02;
    mb.tube([V.add(a, s), V.add(b, s)], r, 4, m); mb.tube([V.sub(a, s), V.sub(b, s)], r, 4, m);
    if (mb.fine(0.4)) for (let i = 1; i < n; i++) { const p = V.lerp(a, b, i / n); mb.tube([V.add(p, s), V.sub(p, s)], r * 0.8, 4, m, { cap: 0 }); }
  }
  // 桁架（格狀塔 / 吊臂）：a → b，斷面 wa → wb
  function truss(mb, a, b, wa, wb, n, r, m, o = {}) {
    const d = V.nrm(V.sub(b, a)), x = o.up ? V.nrm(V.cross(o.up, d)) : V.perp(d), y = V.cross(d, x), P = (i, k) => { const t = i / n, w = lerp(wa, wb, t) / 2, c = V.lerp(a, b, t), sx = k === 0 || k === 3 ? 1 : -1, sy = k < 2 ? 1 : -1; return V.add(c, V.add(V.mul(x, sx * w), V.mul(y, sy * w))); };
    for (let k = 0; k < 4; k++) mb.tube([P(0, k), P(n, k)], r, 5, m);
    if (mb.k < 0.3) return;
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) { mb.tube([P(i, k), P(i + 1, (k + 1) % 4)], r * 0.55, 4, m, { cap: 0 }); if (mb.fine(0.6)) mb.tube([P(i + 1, k), P(i + 1, (k + 1) % 4)], r * 0.55, 4, m, { cap: 0 }); }
  }

  /* ---------- 飛行員（坐姿）與彈射座椅 ---------- */
  // p：座面中心（骨盆位置）；s：縮放；o：{ suit, helmet, visor, mask, seat }
  function pilot(mb, p, s = 1, o = {}) {
    const suit = o.suit || C.cloth(0.25, 0.30, 0.20), hel = o.helmet || C.plain(0.82, 0.83, 0.84, 0.55), vis = o.visor || mat(0.04, 0.045, 0.06, 0.96), g = o.glove || C.cloth(0.22, 0.22, 0.20), hv = C.cloth(0.33, 0.36, 0.28);
    mb.at({ p, s, r: [o.lean || -0.16, 0, 0] }, () => {
      if (mb.k < 0.3) { mb.ball([0, 0.36, 0], [0.22, 0.34, 0.15], 7, suit); mb.ball([0, 0.80, -0.02], [0.135, 0.155, 0.155], 8, hel); return; }
      mb.blob([
        { c: [0, 0.02, 0], r: [0.19, 0.12, 0.15], m: suit }, { a: [0, 0.10, 0], b: [0, 0.44, -0.01], ra: 0.145, rb: 0.17, m: suit }, { c: [0, 0.45, -0.01], r: [0.225, 0.11, 0.125], m: suit },
        { a: [0.20, 0.47, 0], b: [0.27, 0.22, -0.06], ra: 0.068, rb: 0.056, m: suit }, { a: [0.27, 0.22, -0.06], b: [0.21, 0.15, -0.30], ra: 0.054, rb: 0.042, m: suit },
        { a: [-0.20, 0.47, 0], b: [-0.27, 0.22, -0.06], ra: 0.068, rb: 0.056, m: suit }, { a: [-0.27, 0.22, -0.06], b: [-0.23, 0.14, -0.32], ra: 0.054, rb: 0.042, m: suit },
        { c: [0.20, 0.15, -0.34], r: [0.045, 0.045, 0.055], m: g }, { c: [-0.23, 0.14, -0.36], r: [0.045, 0.045, 0.055], m: g },
        { a: [0.09, 0.02, -0.05], b: [0.13, 0.10, -0.48], ra: 0.088, rb: 0.068, m: suit }, { a: [-0.09, 0.02, -0.05], b: [-0.13, 0.10, -0.48], ra: 0.088, rb: 0.068, m: suit },
        { a: [0.13, 0.10, -0.48], b: [0.12, -0.26, -0.60], ra: 0.064, rb: 0.05, m: suit }, { a: [-0.13, 0.10, -0.48], b: [-0.12, -0.26, -0.60], ra: 0.064, rb: 0.05, m: suit },
        { c: [0, 0.34, -0.12], h: [0.12, 0.13, 0.05], rd: 0.03, m: hv }
      ], { res: 34, k: 0.03 });
      // 頭盔、護目鏡、氧氣面罩與軟管
      mb.ball([0, 0.80, -0.015], [0.132, 0.150, 0.155], 20, hel);
      mb.ball([0, 0.815, -0.045], [0.128, 0.098, 0.142], 18, vis, { a0: Math.PI * 1.12, a1: Math.PI * 1.88, v0: 0.24, v1: 0.80 });
      mb.ball([0, 0.725, -0.125], [0.058, 0.062, 0.062], 12, C.dark);
      if (mb.fine(0.6)) mb.tube([[0.02, 0.68, -0.16], [0.05, 0.56, -0.20], [0.10, 0.42, -0.17], [0.14, 0.30, -0.12]], 0.019, 7, C.dark, { sm: 4 });
      if (mb.fine(0.6)) for (const x of [-1, 1]) mb.strip([[x * 0.10, 0.52, -0.10], [x * 0.085, 0.38, -0.175], [x * 0.06, 0.20, -0.165], [0, 0.10, -0.15]], 0.035, C.cloth(0.45, 0.42, 0.30), (q) => V.nrm([q[0] * 0.6, 0.15, -1]), { off: 0.012 });
    });
  }
  function ejectSeat(mb, p, s = 1, o = {}) {
    const m = o.m || C.plain(0.10, 0.11, 0.12, 0.25), cu = C.cloth(0.20, 0.24, 0.17), red = C.cloth(0.62, 0.10, 0.08);
    mb.at({ p, s, r: [-0.16, 0, 0] }, () => {
      mb.box([0, -0.12, -0.06], [0.24, 0.08, 0.24], m, { b: 0.02 }); mb.box([0, -0.03, -0.08], [0.20, 0.035, 0.20], cu, { b: 0.03 });
      mb.box([0, 0.36, 0.20], [0.22, 0.50, 0.055], m, { b: 0.025 }); mb.box([0, 0.34, 0.145], [0.17, 0.36, 0.03], cu, { b: 0.025 });
      mb.box([0, 0.90, 0.17], [0.15, 0.12, 0.09], m, { b: 0.03 }); mb.box([0, 0.90, 0.075], [0.11, 0.09, 0.02], red, { b: 0.015 });
      if (mb.fine(0.5)) { for (const x of [-1, 1]) { mb.rod([x * 0.20, -0.10, 0.27], [x * 0.17, 0.98, 0.27], 0.03, 0.03, 8, C.steel); mb.box([x * 0.255, 0.0, -0.10], [0.018, 0.05, 0.16], m, { b: 0.01 }); } mb.tube([[-0.05, -0.02, -0.30], [-0.03, 0.06, -0.31], [0.03, 0.06, -0.31], [0.05, -0.02, -0.30]], 0.010, 6, C.yellow, { sm: 3 }); }
    });
  }

  /* ---------- 自然景物 ---------- */
  function palm(mb, p, h, o = {}) {
    const sd = o.seed || 1, lean = [(hash(sd) - 0.5) * h * 0.5, 0, (hash(sd + 9) - 0.5) * h * 0.5], tr = C.wood(0.42, 0.33, 0.23), n = 7, pts = [];
    for (let i = 0; i <= n; i++) { const t = i / n; pts.push([p[0] + lean[0] * t * t, p[1] + h * t, p[2] + lean[2] * t * t]); }
    mb.tube(pts, (t) => h * lerp(0.030, 0.016, t) * (1 + (t < 0.06 ? 0.7 : 0)), 9, tr, { cap: 0 });
    if (mb.fine(0.6)) for (let i = 1; i < 16; i++) { const t = i / 16, q = [p[0] + lean[0] * t * t, p[1] + h * t, p[2] + lean[2] * t * t], r = h * lerp(0.030, 0.016, t); mb.lathe(q, [0, 1, 0], [[r * 0.98, -0.03], [r * 1.12, 0], [r * 0.98, 0.05]], 9, tone(tr, 0.8)); }
    const top = pts[n], nf = mb.k < 0.3 ? 6 : 11;
    for (let i = 0; i < nf; i++) {
      const a = i / nf * TAU + hash(sd + i) * 0.4, el = 0.35 + hash(sd * 3 + i) * 0.6, L = h * (0.40 + hash(sd + i * 7) * 0.12), g = C.leaf(0.20 + hash(i + sd) * 0.08, 0.40 + hash(i * 3) * 0.10, 0.12), d = [Math.cos(a), 0, Math.sin(a)], sd2 = [-d[2], 0, d[0]];
      const P = (t) => [top[0] + d[0] * L * t, top[1] + L * (el * t - (el + 0.55) * t * t), top[2] + d[2] * L * t];
      const m = Math.max(3, mb.seg(9)), W = L * 0.16;
      for (const s of [-1, 1]) mb.grid(1, m, (u, v) => { const c = P(v), w = W * Math.sin(Math.PI * Math.min(1, v * 0.92 + 0.08)) * u; return [c[0] + sd2[0] * w * s, c[1] - w * 0.55, c[2] + sd2[2] * w * s]; }, g, { two: 1 });
      if (mb.fine(0.7)) mb.tube([P(0), P(0.35), P(0.7), P(1)], L * 0.008, 4, C.wood(0.45, 0.45, 0.2), { cap: 0 });
    }
    if (mb.fine(0.4)) for (let i = 0; i < 4; i++) { const a = i * 1.7 + sd; mb.ball([top[0] + Math.cos(a) * 0.22, top[1] - 0.18, top[2] + Math.sin(a) * 0.22], 0.15, 9, C.wood(0.32, 0.22, 0.12)); }
  }
  function pine(mb, p, h, o = {}) {
    const sd = o.seed || 1, col = o.col || C.leaf(0.10, 0.24, 0.12), sn = o.snow, n = mb.k < 0.3 ? 3 : 6;
    mb.tube([p, V.add(p, [0, h * 0.95, 0])], [h * 0.028, h * 0.006], 7, C.wood(0.30, 0.21, 0.14), { cap: 0 });
    for (let i = 0; i < n; i++) {
      const t = i / n, y = p[1] + h * (0.16 + 0.80 * t), r = h * 0.23 * (1 - t * 0.86), hh = h * 0.30 * (1 - t * 0.45), sg = mb.seg(18, 7);
      mb.grid(sg, 3, (u, v, a) => { const an = (a % sg) / sg * TAU + i, wob = 1 + 0.24 * Math.sin(an * 9 + i * 2 + sd) * v, rr = r * v * wob; return [p[0] + Math.cos(an) * rr, y + hh * (1 - v) - hh * 0.18 * v * (0.5 + 0.5 * Math.sin(an * 9 + i * 2 + sd)), p[2] + Math.sin(an) * rr]; }, (u, v, x, yy, z, nx, ny) => (sn && ny > 0.35 && fbm3(x * 1.7, yy * 1.7, z * 1.7, 2) > 0.46 ? C.snow : v < 0.15 ? tone(col, 1.25) : tone(col, 0.85 + 0.3 * hash(i, sd))), { cu: 1, two: 1 });
    }
  }
  function bush(mb, p, r, col, sd = 1) {
    const L = [0, 1, 2, 3].map(i => ({ c: [p[0] + (hash(sd + i) - 0.5) * r, p[1] + r * (0.35 + hash(sd + i * 5) * 0.35), p[2] + (hash(sd * 2 + i) - 0.5) * r], r: r * (0.50 + hash(i + sd * 7) * 0.22), m: col }));
    mb.blob(L, { res: 12, k: r * 0.12, disp: (x, y, z) => (fbm3(x * 3 / r, y * 3 / r, z * 3 / r, 2) - 0.5) * r * 0.42, pad: r * 0.1 }); if (!mb.fine(0.6)) return;
    // 葉片：沿球面散佈的小葉子，邊緣才不會像石頭
    for (let i = 0; i < 90; i++) { const b = L[i % 4], u = hash(i, sd, 1) * TAU, v = hash(i, sd, 2) * 1.5 - 0.35, c = Math.sqrt(Math.max(0, 1 - v * v)), n = [Math.cos(u) * c, v, Math.sin(u) * c], q = V.add(b.c, V.mul(n, b.r * 1.02)), t = V.nrm(V.cross(n, [hash(i, 5) - 0.5, hash(i, 6) - 0.5, hash(i, 7) - 0.5])), w = r * 0.15 * (0.7 + 0.7 * hash(i, 8)), e = V.nrm(V.add(V.mul(n, 0.8), t)), s = V.cross(n, t), m = tone(col, 0.8 + 0.6 * hash(i, 9)); mb.quad(V.sub(q, V.mul(e, w * 0.5)), V.add(q, V.add(V.mul(s, w * 0.42), V.mul(e, w * 0.3))), V.add(q, V.mul(e, w * 1.1)), V.add(q, V.add(V.mul(s, -w * 0.42), V.mul(e, w * 0.3))), m, 1); }
  }
  function rock(mb, p, r, m, sd = 1, o = {}) { const R = Array.isArray(r) ? r : [r, r * 0.75, r], mr = Math.max(...R); if (mb.k < 0.55) { const n = mb.k < 0.3 ? 5 : 9; mb.grid(n, n > 5 ? 5 : 3, (u, v, a) => { const t = (a % n) / n * TAU, f = v * Math.PI, w = 0.86 + 0.3 * hash(a % n, Math.round(v * 9), sd); return [p[0] + Math.sin(f) * Math.cos(t) * R[0] * w, p[1] + Math.cos(f) * R[1] * w, p[2] + Math.sin(f) * Math.sin(t) * R[2] * w]; }, m, { cu: 1, auto: 1 }); return; } mb.blob([{ c: p, r: R, m }, { c: [p[0] + R[0] * 0.4 * (hash(sd) - 0.5) * 2, p[1] - R[1] * 0.2, p[2] + R[2] * 0.5 * (hash(sd + 3) - 0.5) * 2], r: [R[0] * 0.7, R[1] * 0.7, R[2] * 0.7], m }], { res: o.res || 18, k: mr * 0.15, disp: (x, y, z) => (fbm3(x * 1.6 / mr + sd, y * 1.6 / mr, z * 1.6 / mr, 4) - 0.5) * mr * 0.75, pad: mr * 0.2, col: o.col }); }

  FL.hd = { C, sampler, wingMap, finMap, patch, circle, star, rect, wheel, railing, ladder, truss, pilot, ejectSeat, palm, pine, bush, rock };
  void mix;
})(typeof window !== 'undefined' ? window.FL : self.FL);
