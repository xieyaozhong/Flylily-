'use strict';
/*
 * 高細緻戰機：F-16C、Su-27、MiG-29、IDF 經國號、MiG-21
 *  - 機身為多段超橢圓放樣、真實翼型機翼、可見座艙（座椅、飛行員、儀表、HUD）、進氣道內部、噴嘴魚鱗片
 *  - 可動部件（舵面、起落架、減速板、噴嘴）另做網格，由 rigs.js 依飛行狀態擺姿勢；最粗的一層直接併進機身
 *  - 掛點、噴嘴、座艙視點與 aircraft.js 的數值一致
 */
(function (FL) {
  const F = FL.forge, { def, mat, mix, tone, TY, sstep, lerp, clamp } = F, V = F.v3, H = FL.hd, C = H.C, TAU = Math.PI * 2;
  const LOW = 0.3;     // 低於此細節倍率＝最粗層：不做小零件、可動部件併入機身
  const W = (x, y, z, c, t = 0.045, tw = 0, cam = 0) => ({ x, y, z, c, t, tw, cam });
  const flipX = (p) => Object.assign({}, p, { x: -p.x });
  const NOZ = (r, g, b, gl = 0.55) => (u, v) => [r, g, b, gl, 0.75, 0, 22, v];

  /* ================= 共用戰機零件 ================= */
  // 座艙罩：透明罩、框條、內部（儀表板、HUD、座椅、飛行員）
  function canopy(mb, S, o) {
    const tint = o.glass || C.glass(0.30, 0.26, 0.16, 0.25), fr = o.frame || C.dark, s = H.sampler(S), z0 = S[0][0], z1 = S[S.length - 1][0];
    if (mb.k < LOW) { mb.loft(S, 10, mat(0.10, 0.12, 0.15, 0.96), { sub: 1 }); return; }
    mb.loft(S, o.seg || 36, tint, { sub: 4 });
    const hoop = (z, r) => { const p = [], q = s.at(z), n = mb.seg(18, 8); for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + i / n * Math.PI, c = Math.max(0, Math.cos(a)), sn = Math.sin(a); p.push([Math.sign(sn) * q.w * 1.004 * Math.pow(Math.abs(sn), 2 / q.e), q.y + q.h * 1.004 * Math.pow(c, 2 / q.e), z]); } mb.tube(p, r, 7, fr, { cap: 0, up: [0, 0, 1], sx: 1.7, sy: 0.55 }); };
    for (const [z, r] of o.hoops || []) hoop(z, r);
    for (const sx of [-1, 1]) { const p = [], n = 14; for (let i = 0; i <= n; i++) { const z = lerp(z0 + 0.03, z1 - 0.02, i / n), q = s.at(z); p.push([sx * q.w * 1.01, q.y + 0.012, z]); } mb.tube(p, 0.024, 6, fr, { sm: 2, cap: 0 }); }
    const y = o.sill, pz = o.panel, w = o.w || 0.33;
    // 遮光罩與儀表板
    mb.loft([[pz - 0.44, 0.05, 0.03, y - 0.02], [pz - 0.24, w * 0.62, 0.10, y - 0.01], [pz, w * 0.86, 0.15, y, 0, 3]], 20, C.black, { cap1: C.dark });
    if (mb.fine(0.5)) {
      const scr = [[-0.56, 0.0], [0.56, 0.0], [0, -0.06]];
      for (const [a, b] of scr) { mb.box([a * w * 0.9, y + b, pz + 0.012], [w * 0.20, w * 0.20, 0.01], C.gun, { b: 0.006 }); mb.box([a * w * 0.9, y + b, pz + 0.024], [w * 0.155, w * 0.155, 0.003], C.light(0.10, 0.42, 0.30, 0.35), { b: 0 }); }
      for (let i = 0; i < 5; i++) mb.lathe([lerp(-0.8, 0.8, i / 4) * w * 0.85, y - 0.16, pz + 0.004], [0, 0, 1], [[w * 0.075, 0], [w * 0.075, 0.012], [0.001, 0.013]], 12, C.dark);
      mb.box([w * 0.86, y - 0.10, pz + 0.55], [0.055, 0.05, 0.46], C.dark, { b: 0.01 }); mb.box([-w * 0.86, y - 0.10, pz + 0.55], [0.055, 0.05, 0.46], C.dark, { b: 0.01 });
      for (let i = 0; i < 14; i++) mb.box([(i % 2 ? 1 : -1) * w * 0.86, y - 0.045, pz + 0.18 + i * 0.05], [0.032, 0.006, 0.016], i % 5 === 0 ? C.red : C.plain(0.5, 0.52, 0.5), { b: 0 });
      mb.rod([-w * 0.80, y - 0.04, pz + 0.50], [-w * 0.76, y + 0.06, pz + 0.46], 0.018, 0.026, 8, C.black, { cap: 'round' });
      if (!o.sideStick) mb.rod([0, y - 0.38, pz + 0.42], [0, y - 0.05, pz + 0.36], 0.014, 0.022, 8, C.black, { cap: 'round' }); else mb.rod([w * 0.82, y - 0.04, pz + 0.44], [w * 0.80, y + 0.08, pz + 0.41], 0.018, 0.026, 8, C.black, { cap: 'round' });
    }
    // HUD 合成玻璃
    if (o.hud !== 0) { const hz = pz + 0.02; for (const x of [-1, 1]) mb.box([x * 0.095, y + 0.21, hz], [0.005, 0.065, 0.028], C.gun, { r: [-0.45, 0, 0], b: 0.002 }); mb.quad([-0.09, y + 0.15, hz + 0.04], [0.09, y + 0.15, hz + 0.04], [0.085, y + 0.33, hz - 0.05], [-0.085, y + 0.33, hz - 0.05], C.glass(0.35, 0.60, 0.45, 0.22), 1); mb.box([0, y + 0.13, hz - 0.02], [0.09, 0.03, 0.09], C.black, { b: 0.01 }); }
    for (const e of o.crew || [[o.eye, 1]]) {
      const [p, k] = e; H.ejectSeat(mb, [0, p[1] - 0.80 * k, p[2] + 0.10], k); H.pilot(mb, [0, p[1] - 0.78 * k, p[2] + 0.06], k, o.pilot || {});
    }
  }
  // 進氣道：外唇 → 唇緣 → 內壁一氣呵成；內端加壓縮機葉片
  function duct(mb, lip, o) {
    const [z, w, h, y, x, e, b] = lip, k = o.th || 0.94, L = o.len || 1.8, m = o.m, din = C.plain(0.60, 0.61, 0.62, 0.3), n = mb.k < LOW ? 10 : 32, sl = o.slant || 0;
    const S = (dz, s, dy = 0) => ({ z: z + dz, w: w * s, h: h * s, b: b * s, y: y + dy, x, e });
    const rows = [S(0.10, 1.002), S(0.0, 1.0), S(-0.022, 0.988), S(-0.028, 0.965), S(0.0, k)], col = (t, zz) => (zz > z + 0.02 ? mix(din, C.black, sstep(0, L * 0.7, zz - z)) : m);
    const sk = (R) => R;
    mb.at(sl ? { p: [0, 0, 0] } : {}, () => {
      const b0 = mb.nv;
      mb.loft(rows.map(sk), n, o.lipM || m, { sub: 1, g: { auto: 0, flip: 0 } });
      mb.loft([S(0.0, k), S(L * 0.25, k * 0.99, o.rise * 0.1 || 0), S(L * 0.6, k * 0.93, (o.rise || 0) * 0.5), S(L, k * 0.86, o.rise || 0)], n, col, { sub: 3, g: { auto: 0, flip: 0 } });
      if (sl) for (let i = b0; i < mb.nv; i++) { const d = z + L * 0.5 - mb.P[i * 3 + 2]; if (d > 0) mb.P[i * 3 + 2] += (mb.P[i * 3 + 1] - y) * sl * Math.min(1, d / (L * 0.5)); }
    });
    const fr = Math.min(w, (h + b) / 2) * k * 0.86, c = [x, y + (h - b) / 2 * 0.86 + (o.rise || 0), z + L * 0.98];
    mb.lathe(c, [0, 0, -1], [[fr * 1.35, 0], [fr * 0.3, 0.01], [fr * 0.26, 0.10], [0.001, 0.24]], 20, C.black);
    if (mb.fine(0.6)) for (let i = 0; i < 18; i++) { const a = i / 18 * TAU; mb.quad([c[0] + Math.cos(a) * fr * 0.26, c[1] + Math.sin(a) * fr * 0.26, c[2] - 0.03], [c[0] + Math.cos(a + 0.10) * fr * 0.26, c[1] + Math.sin(a + 0.10) * fr * 0.26, c[2] - 0.06], [c[0] + Math.cos(a + 0.22) * fr * 1.25, c[1] + Math.sin(a + 0.22) * fr * 1.25, c[2] - 0.05], [c[0] + Math.cos(a + 0.02) * fr * 1.25, c[1] + Math.sin(a + 0.02) * fr * 1.25, c[2] - 0.02], C.steel, 1); }
  }
  // 收斂擴張噴嘴（原點在鉸鏈環中心、往 +z）；morph 變形由著色器處理（TY 22，param = 開合權重）
  function nozzle(mb, r0, r1, L, o = {}) {
    const n = o.n || 14, a = NOZ(...(o.c1 || [0.46, 0.43, 0.41])), b = NOZ(...(o.c2 || [0.29, 0.275, 0.265])), hot = NOZ(0.24, 0.15, 0.11, 0.3), sg = mb.k < LOW ? 12 : n * 4;
    const R = (t) => lerp(r0, r1, Math.pow(t, 1.25));
    mb.grid(sg, mb.k < LOW ? 1 : 4, (u, v, i) => { const th = (i % sg) / sg * TAU, q = (i % 4), bump = mb.k < LOW ? 0 : (q === 0 ? -0.022 : q === 2 ? 0.012 : 0.006) * r0 * (0.3 + v); return [Math.sin(th) * (R(v) + bump), Math.cos(th) * (R(v) + bump), v * L]; }, (u, v) => (Math.floor(u * n + 0.5) % 2 ? a : b)(u, v), { cu: 1, auto: 1 });
    // 尾緣鋸齒與內壁
    mb.grid(sg, 3, (u, v, i) => { const th = (i % sg) / sg * TAU, r = lerp(R(1) * 0.985, r0 * 0.80, v); return [Math.sin(th) * r, Math.cos(th) * r, L * (1 - v * 0.95)]; }, (u, v) => mix(hot(u, 1 - v), C.black, v).map((x, k) => (k === 6 ? 22 : k === 7 ? 1 - v : x)), { cu: 1, auto: 1, inside: 1 });
    if (mb.k < LOW) { mb.lathe([0, 0, L * 0.1], [0, 0, 1], [[r0 * 0.82, 0], [0.001, 0.01]], 10, mat(0.16, 0.07, 0.05, 0.2)); return; }
    // 火焰穩定環
    mb.lathe([0, 0, -L * 0.25], [0, 0, 1], [[r0 * 0.86, 0], [0.001, 0.02]], 26, mat(0.10, 0.06, 0.05, 0.2, 0, { e: 0.03 }));
    for (const q of [0.70, 0.46, 0.22]) mb.tube(Array.from({ length: 21 }, (_, i) => [Math.cos(i / 20 * TAU) * r0 * q, Math.sin(i / 20 * TAU) * r0 * q, -L * 0.14]), r0 * 0.028, 5, C.gun, { cap: 0 });
    if (mb.fine(0.6)) for (let i = 0; i < 10; i++) { const t = i / 10 * TAU; mb.rod([Math.cos(t) * r0 * 0.12, Math.sin(t) * r0 * 0.12, -L * 0.15], [Math.cos(t) * r0 * 0.82, Math.sin(t) * r0 * 0.82, -L * 0.15], r0 * 0.02, r0 * 0.02, 4, C.gun, { cap: 0 }); }
    mb.lathe([0, 0, -L * 0.22], [0, 0, 1], [[r0 * 0.20, 0], [r0 * 0.15, L * 0.18], [0.001, L * 0.36]], 16, C.metal(0.35, 0.30, 0.27, 0.5, 0.8));
    // 致動環
    mb.lathe([0, 0, 0], [0, 0, 1], [[r0 * 1.015, -0.05], [r0 * 1.03, -0.02], [r0 * 1.03, 0.03], [r0 * 1.0, 0.05]], 40, C.metal(0.42, 0.40, 0.39, 0.5, 0.7));
  }
  // 掛架（側面輪廓擠出）＋發射導軌
  function pylon(mb, x, top, bot, z, L, m, o = {}) {
    if (mb.k < LOW) { mb.box([x, (top + bot) / 2, z], [0.05, (top - bot) / 2, L / 2], m, { b: 0 }); return; }
    const h = top - bot, rail = Math.min(0.07, h * 0.4), y1 = bot + rail;
    mb.prism([[-L / 2 + h * 0.9, top], [L / 2 - h * 0.25, top], [L / 2, y1], [-L / 2 + h * 0.15, y1]], o.th || 0.10, m, { p: [x, 0, z], M: [0, 0, 1, 0, 1, 0, 1, 0, 0].map((v, i) => (i === 2 ? -1 : v)), b: 0.03 });
    mb.box([x, bot + rail / 2, z], [0.036, rail / 2, L * 0.56], tone(m, 0.86), { b: 0.012 });
    if (mb.fine(0.6)) { mb.box([x, bot + rail / 2, z - L * 0.60], [0.024, rail * 0.35, 0.05], C.gun, { b: 0.008 }); for (const t of [-0.3, 0.3]) mb.box([x, bot + 0.004, z + t * L], [0.05, 0.008, 0.035], C.gun, { b: 0.003 }); }
  }
  function tipRail(mb, x, y, z, L, m) {
    mb.loft([[z - L * 0.5, 0.012, 0.012, y, x], [z - L * 0.42, 0.045, 0.05, y, x, 3], [z + L * 0.40, 0.05, 0.055, y, x, 3], [z + L * 0.5, 0.02, 0.035, y, x, 3]], 14, m, { sub: 1, cap1: true });
    if (mb.fine(0.6)) for (const t of [-0.25, 0.05, 0.3]) mb.box([x + Math.sign(x) * 0.055, y, z + t * L], [0.012, 0.022, 0.05], C.gun, { b: 0.004 });
  }
  // 編隊燈條（微微發綠光）、航行燈、閃光燈
  const FORM = C.plain(0.66, 0.72, 0.50, 0.3);
  function lamp(mb, p, r, m, d = [0, 1, 0]) { if (mb.k < LOW) return; mb.lathe(p, d, [[r * 1.25, 0], [r * 1.2, r * 0.25], [r, r * 0.5], [r * 0.7, r * 1.1], [0.001, r * 1.35]], 12, m); }
  const RED = mat(1, 0.10, 0.06, 0.8, 0, { e: 0.9 }), GRN = mat(0.10, 1, 0.30, 0.8, 0, { e: 0.9 }), WHT = mat(1, 0.98, 0.9, 0.8, 0, { e: 0.9 });
  // 天線葉片
  const blade = (mb, x, y, z, h, c, m, up = 1, lean = 0) => { if (mb.k >= LOW) mb.wing(W(x, y, z, c, 0.12), W(x + lean, y + h * up, z + c * 0.45, c * 0.55, 0.10), m, { ns: 2, nc: 6 }); };
  // 沿側面的文字：dir=+1 右側（從右邊看，機頭在右）
  const sideMap = (S, z, y, s) => (u, v) => S.side(z - s * u, y + v, s);
  const planMap = (x, y, z, s) => (u, v) => [[x, y + v, z - s * u], [s, 0, 0]];
  // 主翼：切出舵面開口；parts: [{ s0, s1, c0, c1 }] 為挖空區
  function wingWithGaps(mb, R, T, m, gaps, o = {}) {
    if (mb.k < LOW) { mb.wing(R, T, m, Object.assign({ nc: 6, ns: 2 }, o)); return; }
    const cut = [0, 1]; for (const g of gaps) cut.push(g.s0, g.s1); const u = [...new Set(cut)].sort((a, b) => a - b);
    for (let i = 0; i < u.length - 1; i++) {
      const a = u[i], b = u[i + 1], mid = (a + b) / 2; let c0 = 0, c1 = 1;
      for (const g of gaps) if (mid > g.s0 && mid < g.s1) { if (g.c1 >= 0.999) c1 = Math.min(c1, g.c0 - 0.004); else if (g.c0 <= 0.001) c0 = Math.max(c0, g.c1 + 0.004); }
      mb.wing(R, T, m, Object.assign({ nc: 18, ns: 12 }, o, { s0: a, s1: b, c0, c1, root: a === 0 ? 0 : 1, tip: b === 1 ? (o.tip === undefined ? 1 : o.tip) : 0 }));
    }
  }
  // 舵面：以鉸鏈點為原點
  function surfPart(name, R, T, g, m, o = {}) {
    const f = (mb, sx) => { const r = sx < 0 ? flipX(R) : R, t = sx < 0 ? flipX(T) : T; mb.wing(r, t, typeof m === 'function' && o.sided ? m(sx) : m, Object.assign({ nc: 12, ns: 10, tip: 0 }, o, { s0: g.s0 + 0.003, s1: g.s1 - 0.003, c0: g.c0, c1: g.c1 })); if (o.extra) o.extra(mb, sx); };
    const hp = (s) => [lerp(R.x, T.x, s), lerp(R.y, T.y, s), lerp(R.z, T.z, s) + lerp(R.c, T.c, s) * (g.h === undefined ? (g.c0 > 0 ? g.c0 : g.c1) : g.h)], a = hp(g.s0), b = hp(g.s1), ax = V.nrm(V.sub(b, a));
    for (const sx of o.one ? [1] : [1, -1]) { const p = [a[0] * sx, a[1], a[2]]; def(name + (o.one ? '' : sx > 0 ? 'R' : 'L'), (mb) => mb.at({ p: V.mul(p, -1) }, () => f(mb, sx)), { lod: [1, 0.45, 0.2] }); }
    return { p: a, ax, f };
  }
  const HINGE = {};      // 給 rigs.js 用：部件名 → { p, ax }

  // 起落架腿：a（鉸接點）→ b（輪軸中心）；o: r 輪徑, w 輪寬, side 輪子偏移, n 輪數, drag 斜撐點
  function gearLeg(mb, b, o) {
    const wm = C.plain(0.80, 0.81, 0.82, 0.45), r = o.r, w = o.w, off = o.off || 0, kn = V.lerp([0, 0, 0], b, 0.55);
    if (mb.k < LOW) { mb.tube([[0, 0, 0], b], 0.05, 5, wm); for (const x of o.wheels || [off]) mb.lathe([b[0] + x, b[1], b[2]], [1, 0, 0], [[0.001, -w / 2], [r, -w / 2], [r, w / 2], [0.001, w / 2]], 9, C.rubber); return; }
    mb.tube([[0, 0.05, 0], kn], o.t || 0.062, 14, wm); mb.tube([kn, V.lerp([0, 0, 0], b, 0.62)], (o.t || 0.062) * 1.15, 14, C.steel);
    mb.tube([kn, b], (o.t || 0.062) * 0.68, 12, C.metal(0.86, 0.87, 0.88, 0.9, 0));
    const hub = C.plain(0.78, 0.79, 0.80, 0.42);
    for (const x of o.wheels || [off]) { mb.tube([b, [b[0] + x, b[1], b[2]]], (o.t || 0.062) * 0.6, 8, wm); H.wheel(mb, [b[0] + x, b[1], b[2]], r, w, { hub, tread: 0 }); }
    if (o.drag) mb.tube([V.lerp([0, 0, 0], b, 0.45), o.drag], (o.t || 0.062) * 0.55, 8, wm);
    if (o.drag2) mb.tube([V.lerp([0, 0, 0], b, 0.45), o.drag2], (o.t || 0.062) * 0.5, 8, wm);
    if (mb.fine(0.6)) {
      // 扭力連桿、煞車管線、檢查標籤
      const q0 = V.lerp([0, 0, 0], b, 0.50), q1 = V.lerp([0, 0, 0], b, 0.92), md = V.add(V.lerp(q0, q1, 0.5), [0, 0, o.link || 0.16]);
      mb.tube([V.add(q0, [0, 0, 0.05]), md], 0.018, 6, wm); mb.tube([md, V.add(q1, [0, 0, 0.03])], 0.018, 6, wm);
      mb.tube([[0.05, 0, 0.03], V.add(V.lerp([0, 0, 0], b, 0.4), [0.07, 0, 0.05]), V.add(V.lerp([0, 0, 0], b, 0.8), [0.06, 0, 0.06]), V.add(b, [0.03, 0.05, 0.02])], 0.009, 5, C.black, { sm: 3 });
      mb.lathe(V.lerp([0, 0, 0], b, 0.66), V.nrm(b), [[(o.t || 0.062) * 0.9, -0.02], [(o.t || 0.062) * 0.9, 0.02]], 14, C.red);
    }
    if (o.lamp) { mb.lathe([0.10, b[1] * 0.42, -0.07], [0, 0, -1], [[0.02, -0.08], [0.075, 0], [0.078, 0.02]], 16, wm); mb.lathe([0.10, b[1] * 0.42, -0.085], [0, 0, -1], [[0.07, 0], [0.001, 0.012]], 16, mat(1, 0.98, 0.88, 0.95, 0, { e: 0.8 })); }
  }

  /* ================= F-16C ================= */
  const f16A = C.paint(0.335, 0.365, 0.395), f16B = C.paint(0.475, 0.505, 0.535), f16C = C.paint(0.64, 0.665, 0.685), f16R = C.paint(0.43, 0.455, 0.48, { p: 0, g: 0.36 });
  const F16S = [[-7.55, 0.012, 0.012, 0.13], [-7.3, 0.086, 0.086, 0.13], [-6.9, 0.196, 0.20, 0.135], [-6.4, 0.302, 0.306, 0.145], [-5.85, 0.396, 0.385, 0.155], [-5.3, 0.465, 0.43, 0.165, 0, 2.1, 0.42], [-4.6, 0.52, 0.47, 0.175, 0, 2.2, 0.48],
    [-3.9, 0.56, 0.50, 0.18, 0, 2.3, 0.52], [-3.2, 0.60, 0.55, 0.18, 0, 2.3, 0.55], [-2.4, 0.66, 0.63, 0.17, 0, 2.2, 0.58], [-1.4, 0.74, 0.68, 0.15, 0, 2.2, 0.62], [-0.2, 0.81, 0.70, 0.12, 0, 2.1, 0.66], [1.2, 0.85, 0.69, 0.09, 0, 2.1, 0.68], [2.8, 0.85, 0.68, 0.07, 0, 2, 0.68], [4.2, 0.80, 0.66, 0.06, 0, 2, 0.67], [5.4, 0.74, 0.64, 0.05], [6.4, 0.68, 0.63, 0.05], [6.95, 0.635, 0.61, 0.05]];
  const F16D = [[-3.5, 0.60, 0.235, -0.655, 0, 2.9, 0.36], [-3.0, 0.64, 0.26, -0.66, 0, 2.8, 0.40], [-2.0, 0.69, 0.30, -0.66, 0, 2.6, 0.43], [-0.6, 0.74, 0.36, -0.62, 0, 2.5, 0.46], [1.0, 0.76, 0.42, -0.56, 0, 2.4, 0.46], [2.6, 0.74, 0.46, -0.48, 0, 2.3, 0.44], [4.2, 0.70, 0.46, -0.36, 0, 2.2, 0.42], [5.6, 0.66, 0.46, -0.22, 0, 2.1, 0.42], [6.7, 0.62, 0.50, -0.05, 0, 2, 0.53]];
  const F16SH = [[-4.6, 0.49, 0.012, 0.07, 0, 1.6], [-3.9, 0.62, 0.03, 0.055, 0, 1.5], [-3.0, 0.80, 0.05, 0.045, 0, 1.45], [-2.0, 1.02, 0.075, 0.03, 0, 1.45], [-1.1, 1.20, 0.10, 0.01, 0, 1.45], [-0.4, 1.28, 0.13, 0, 0, 1.5], [1, 1.28, 0.17, -0.01, 0, 1.5], [3.1, 1.22, 0.17, -0.02, 0, 1.5], [4.4, 1.13, 0.14, -0.02, 0, 1.5], [5.6, 1.08, 0.11, -0.02, 0, 1.6], [6.55, 1.03, 0.06, -0.02, 0, 1.8]];
  const F16W = [W(1.05, -0.01, -1.15, 4.25, 0.042), W(4.74, -0.01, 2.06, 1.0, 0.038)], F16G = [{ s0: 0.115, s1: 0.735, c0: 0.785, c1: 1 }];
  const F16H = [W(1.0, -0.03, 4.72, 2.35, 0.05), W(2.92, -0.34, 6.18, 1.02, 0.035)];
  const F16V = [W(0, 0.70, 2.95, 3.55, 0.052), W(0, 4.06, 5.62, 1.32, 0.034)], F16VR = { s0: 0.10, s1: 0.93, c0: 0.74, c1: 1 };
  const f16top = (s, f, side) => (side > 0 ? mix(f16A, f16B, sstep(0.62, 0.72, s + 0.05 * Math.sin(f * 9))) : f16C);
  const f16tail = (s) => mix(f16A, f16B, sstep(0.05, 0.4, s));
  // 垂尾色帶：紅底白邊（貼合翼面，邊緣俐落）；f0..f1 為弦向範圍
  const tailBand = (mb, R, T, s0, s1, f0, f1, m, off) => { const w = H.wingMap(R, T); for (const sd of [1, -1]) H.patch(mb, (u, v) => w(lerp(s0, s1, v), lerp(f0, f1, u), sd), m, 10, 1, off); };
  const f16band = (mb, f0, f1) => { if (mb.k < LOW) return; tailBand(mb, F16V[0], F16V[1], 0.795, 0.945, f0, f1, C.plain(0.86, 0.86, 0.84, 0.3), 0.005); tailBand(mb, F16V[0], F16V[1], 0.812, 0.928, f0, f1, C.plain(0.58, 0.09, 0.08, 0.34), 0.008); };
  HINGE.f16_fl = surfPart('f16_fl', F16W[0], F16W[1], F16G[0], f16top);
  HINGE.f16_st = surfPart('f16_st', F16H[0], F16H[1], { s0: 0, s1: 1, c0: 0, c1: 1, h: 0.52 }, (s, f, side) => (side > 0 ? f16A : f16C), { tip: 1, nc: 16 });
  HINGE.f16_ru = surfPart('f16_ru', F16V[0], F16V[1], F16VR, f16tail, { one: 1, extra: (mb) => f16band(mb, 0.745, 0.985) });

  function f16Body(mb, v) {
    const S = H.sampler(F16S), D = H.sampler(F16D), lo = mb.k < LOW;
    const skin = (th, z) => { const c = Math.cos(th); if (z < -5.88) return f16R; if (c > 0.80 && z > -5.5 && z < -2.5) return z > -3.4 ? C.dark : C.black; const top = sstep(0.30, 0.52, c) * sstep(-3.4, -2.4, z + 0.3 * Math.sin(th * 2)), bot = sstep(-0.25, -0.5, c); return mix(mix(f16B, f16A, top), f16C, bot); };
    mb.loft(F16S, lo ? 14 : 48, skin, { sub: 4, cap1: C.black });
    mb.loft(F16D, lo ? 12 : 44, (th, z) => (z > 5.2 ? mix(f16C, C.metal(0.45, 0.42, 0.40, 0.4), sstep(5.6, 6.6, z)) : f16C), { sub: 4 });
    mb.loft(F16SH, lo ? 10 : 36, (th) => (Math.cos(th) > 0 ? f16A : f16C), { sub: 3, cap1: true });
    duct(mb, F16D[0], { m: f16C, lipM: C.paint(0.70, 0.72, 0.73, { p: 0 }), len: 2.0, rise: 0.10 });
    // 隔板（機身與進氣口之間的邊界層縫）
    mb.prism([[-0.30, -4.02], [0.30, -4.02], [0.47, -3.5], [0.50, -2.4], [-0.50, -2.4], [-0.47, -3.5]], 0.028, f16C, { p: [0, -0.408, 0], M: [1, 0, 0, 0, 0, 1, 0, 1, 0], b: 0.01 }); mb.box([0, -0.36, -2.55], [0.34, 0.06, 0.55], C.dark, { b: 0.03 });
    // 背脊與垂尾根部整流罩
    mb.loft([[-2.45, 0.28, 0.16, 0.72], [-1.6, 0.31, 0.20, 0.70], [0.5, 0.40, 0.22, 0.66], [2.6, 0.36, 0.22, 0.63], [4.2, 0.26, 0.24, 0.60], [5.8, 0.20, 0.26, 0.58], [6.9, 0.16, 0.24, 0.56], [7.25, 0.10, 0.18, 0.56]], lo ? 8 : 28, f16A, { sub: 3, cap1: true });
    if (!lo) { mb.loft([[2.2, 0.03, 0.03, 0.86], [3.0, 0.10, 0.14, 0.86], [5.0, 0.13, 0.17, 0.85], [6.8, 0.12, 0.16, 0.84], [7.42, 0.09, 0.12, 0.84]], 18, f16A, { sub: 3, cap1: C.dark }); }
    canopy(mb, [[-5.98, 0.05, 0.02, 0.53, 0, 2, 0.02], [-5.6, 0.255, 0.20, 0.55, 0, 2, 0.02], [-5.1, 0.355, 0.47, 0.58, 0, 2.1, 0.02], [-4.5, 0.415, 0.72, 0.60, 0, 2.1, 0.02], [-3.9, 0.428, 0.78, 0.62, 0, 2.1, 0.02], [-3.3, 0.415, 0.69, 0.65, 0, 2.1, 0.02], [-2.7, 0.375, 0.48, 0.68, 0, 2, 0.02], [-2.1, 0.29, 0.26, 0.70, 0, 2, 0.02]],
      { glass: C.glass(0.36, 0.29, 0.15, 0.25), frame: f16B, hoops: [[-3.12, 0.030], [-2.30, 0.022]], sill: 0.60, panel: -5.02, w: 0.36, eye: [0, 1.05, -4.42], sideStick: 1 });
    // 主翼
    mb.mir(() => {
      wingWithGaps(mb, F16W[0], F16W[1], f16top, F16G);
      if (lo) { mb.wing(F16H[0], F16H[1], (s, f, side) => (side > 0 ? f16A : f16C), { nc: 6, ns: 2 }); }
      // 腹鰭
      mb.wing(W(0.56, -0.62, 3.75, 1.75, 0.045), W(0.90, -1.32, 4.45, 0.95, 0.04), f16C, { nc: 10, ns: 4 });
      tipRail(mb, 4.83, -0.005, 1.6, 2.9, f16B);
      pylon(mb, 3.85, -0.03, -0.262, 1.25, 1.9, f16C); pylon(mb, 2.55, -0.04, -0.362, 0.75, 2.1, f16C); pylon(mb, 1.6, -0.06, -0.532, 0.4, 2.3, f16C);
      // 平尾根部整流與減速板邊框
      mb.loft([[4.5, 0.04, 0.03, -0.03, 1.02], [5.2, 0.10, 0.085, -0.03, 1.03], [6.6, 0.09, 0.075, -0.03, 1.03]], 14, f16B, { sub: 2 });
      if (lo) return;
      const wm = H.wingMap(F16W[0], F16W[1]);
      for (const sd of [1, -1]) { const p = (s, f) => V.add(wm(s, f, sd)[0], [0, sd * 0.003, 0]), cl = sd > 0 ? tone(f16A, 0.62) : tone(f16C, 0.7);
        mb.strip([p(0.02, 0.16), p(0.5, 0.17), p(0.99, 0.19)], 0.014, cl, [0, sd, 0]);                                             // 前緣襟翼縫
        for (const s of [0.115, 0.735]) mb.strip([p(s, 0.80), p(s, 0.90), p(s, 0.995)], 0.012, C.black, [0, sd, 0]); }
      for (const s of [0.18, 0.44, 0.70]) { const q = wm(s, 0.76, -1)[0]; mb.loft([[q[2] - 0.35, 0.02, 0.02, q[1] - 0.01, q[0]], [q[2] - 0.1, 0.045, 0.05, q[1] - 0.015, q[0]], [q[2] + 0.35, 0.03, 0.03, q[1] + 0.005, q[0]]], 10, f16C, { sub: 2 }); }  // 舵機整流罩
      // 防滑走道與加油口標線
      const wk = (s, f) => wm(s, f, 1)[0];
      mb.strip([wk(0.03, 0.30), wk(0.03, 0.72)], 0.30, C.plain(0.24, 0.26, 0.28, 0.06), [0, 1, 0], { off: 0.006 });
      // 進氣口側面：航行燈、救援箭頭
            mb.strip([[0.965 * 0.9, 0.30, 5.55], [0.90, 0.30, 6.25]], 0.07, FORM, [1, 0.35, 0]);
      const fs = (z) => S.side(z, 0.13, 1); mb.strip([fs(-5.55)[0], fs(-5.2)[0], fs(-4.85)[0]], 0.075, FORM, (q) => S.side(q[2], 0.13, 1)[1], { off: 0.006 });
      blade(mb, 0.10, S.at(-5.5).y + 0.36, -5.72, 0.13, 0.16, f16B, 1, 0.03);
      // 攻角探針
      const a = S.side(-6.5, 0.16, 1); mb.rod(a[0], V.add(a[0], [0.11, 0, 0.02]), 0.012, 0.007, 7, C.gun); mb.rod(V.add(a[0], [0.07, 0, 0.01]), V.add(a[0], [0.07, 0, 0.10]), 0.006, 0.004, 6, C.gun);
    });
    // 左右燈色不同：左紅右綠；機砲口在左側
    if (!lo) {
      for (const s of [1, -1]) { lamp(mb, [s * 4.90, 0.0, 2.42], 0.030, s > 0 ? GRN : RED, [s, 0, 0]); }
      for (const s of [1, -1]) lamp(mb, D.side(-2.35, -0.66, s)[0], 0.03, s > 0 ? GRN : RED, [s, 0, 0]);
      // M61 砲口與導煙槽
      const g = S.side(-3.05, 0.34, -1); mb.at({ p: V.add(g[0], [-0.015, 0, 0]) }, () => { mb.loft([[-1.0, 0.012, 0.02, 0.0], [-0.55, 0.035, 0.055, 0.0], [0.0, 0.05, 0.075, 0], [0.55, 0.02, 0.05, 0]], 14, tone(f16B, 0.8), { sub: 2 }); mb.lathe([-0.012, 0.0, -0.36], [0, 0, -1], [[0.036, -0.03], [0.040, 0.10], [0.030, 0.105], [0.026, 0.0], [0.001, -0.02]], 14, C.gun); });
      // 皮托管、垂尾部件
      mb.lathe([0, 0.13, -7.53], [0, 0, -1], [[0.022, -0.02], [0.018, 0.08], [0.012, 0.32], [0.010, 0.70], [0.004, 0.78]], 10, C.steel); mb.box([0, 0.13, -7.92], [0.03, 0.004, 0.02], C.steel, { b: 0 });
      mb.box([0, 4.10, 6.25], [0.045, 0.06, 0.60], f16B, { b: 0.03 }); lamp(mb, [0, 4.15, 6.1], 0.035, RED); lamp(mb, [0, 0.85, 7.41], 0.022, WHT, [0, 0, 1]);
      mb.loft([[5.6, 0.02, 0.03, 3.05], [5.85, 0.055, 0.075, 3.05], [6.3, 0.05, 0.07, 3.05], [6.45, 0.03, 0.04, 3.05]], 12, f16B, { sub: 2 });
      const ink = C.plain(0.15, 0.16, 0.17, 0.2);
      const S2 = (s) => sideMap(S, 2.2, 0.36, s);
      f16band(mb, 0.02, 0.735);
      for (const s of [1, -1]) { const T = (z, y) => H.finMap(F16V[0], F16V[1], z, y, s); if (v === 'ROC') { FL.hdAir.roundel(mb, S2(s), 0.27); mb.text('6626', 0.24, T(5.25, 2.25), ink); } else { mb.text('FL', 0.46, T(5.32, 2.42), ink); mb.text('AF 26-224', 0.15, T(5.18, 2.12), ink); } const f = T(5.45, 3.10); H.patch(mb, (u, v) => f((u - 0.5) * 0.62, (v - 0.5) * 0.06), FORM, 3, 1); }
      for (const s of [1, -1]) {
        mb.text(v === 'ROC' ? 'VIPER' : 'CAPT LILY', 0.075, sideMap(S, -4.75, 0.42, s), C.plain(0.12, 0.13, 0.14, 0.2), { off: 0.008 });
        mb.text('RESCUE', 0.07, sideMap(S, -3.55, 0.05, s), C.yellow, { off: 0.008 });
        mb.badge([[[[-0.10, 0], [0.10, 0.07], [0.10, -0.07]], C.yellow]], sideMap(S, -3.95, 0.07, s), 0.008);
        mb.text('DANGER', 0.07, (u, v) => D.side(-3.10 - s * u, -0.655 + v, s), C.red, { off: 0.008 }); mb.text('INTAKE', 0.07, (u, v) => D.side(-3.10 - s * u, -0.765 + v, s), C.red, { off: 0.008 });
        mb.badge([[[[0, 0.10], [0.115, -0.08], [-0.115, -0.08]], C.red], [[[0, 0.055], [0.07, -0.055], [-0.07, -0.055]], C.white]], (u, v) => D.side(-2.72 - s * u, -0.70 + v, s), 0.008);
      }
      // 背部空中加油口、天線、尾鉤、機腹天線
      mb.strip([[0, 0.895, -0.6], [0, 0.90, 0.35]], 0.34, tone(f16A, 0.82), [0, 1, 0], { off: 0.012 }); for (const x of [-0.17, 0.17]) mb.strip([[x, 0.885, -0.6], [x, 0.885, 0.35]], 0.016, C.white, [0, 1, 0], { off: 0.016 });
      blade(mb, 0, 0.84, -1.75, 0.16, 0.26, f16A); blade(mb, 0, -1.10, -1.6, 0.17, 0.24, f16C, -1); blade(mb, 0.16, -1.08, -0.2, 0.12, 0.20, f16C, -1);
      mb.tube([[0, -0.86, 3.4], [0, -0.78, 5.0], [0, -0.70, 6.0]], 0.030, 8, C.steel, { sm: 2 }); mb.box([0, -0.69, 6.08], [0.055, 0.035, 0.07], C.gun, { b: 0.015 });
      // 右側進氣口下標定莢艙
      mb.at({ p: [0.60, -1.12, -2.15] }, () => { mb.loft([[-0.95, 0.10, 0.10, 0], [-0.86, 0.125, 0.125, 0], [0.75, 0.125, 0.125, 0], [1.0, 0.07, 0.07, 0]], 22, C.paint(0.34, 0.36, 0.38, { p: 0.12 }), { sub: 2, cap1: true }); mb.ball([0, 0, -0.93], 0.112, 18, mat(0.05, 0.06, 0.09, 0.97)); mb.box([-0.03, 0.17, 0], [0.035, 0.07, 0.42], f16C, { b: 0.015 }); for (const z of [-0.66, -0.2, 0.5]) mb.lathe([0, 0, z], [0, 0, 1], [[0.127, -0.012], [0.127, 0.012]], 22, C.gun); });
      // 減速板縫
      for (const s of [1, -1]) mb.strip([[s * 0.82, 0.075, 5.75], [s * 1.03, 0.03, 5.75]], 0.014, C.black, [0, 1, 0], { off: 0.012 });
    }
    // 垂尾
    if (lo) { mb.wing(F16V[0], F16V[1], f16tail, { nc: 6, ns: 3 }); mb.at({ p: [0, 0.05, 6.95] }, () => nozzle(mb, 0.61, 0.46, 0.98)); }
    else wingWithGaps(mb, F16V[0], F16V[1], f16tail, [F16VR], { ns: 16 });
  }
  def('f16', f16Body);
  def('f16_noz', (mb) => nozzle(mb, 0.61, 0.46, 0.98, { n: 14 }));
  // 減速板（上下各一對）
  for (const s of [1, -1]) def(s > 0 ? 'f16_sbU' : 'f16_sbD', (mb) => mb.mir(() => mb.prism([[0.80, 0], [1.02, 0], [1.0, 0.72], [0.80, 0.78]], 0.035, s > 0 ? f16A : f16C, { p: [0, s * 0.045, 0], M: [1, 0, 0, 0, 0, 1, 0, 1, 0], back: C.plain(0.55, 0.12, 0.10, 0.2) })));
  HINGE.f16_sbU = { p: [0, -0.02, 5.78], ax: [1, 0, 0] }; HINGE.f16_sbD = HINGE.f16_sbU;
  // 起落架（輪子觸地面 = 機體座標 y −2.0）
  def('f16_gn', (mb) => { gearLeg(mb, [0, -0.90, -0.05], { r: 0.225, w: 0.15, off: 0, t: 0.055, drag: [0, -0.02, 0.62], lamp: 1, link: -0.15 }); if (!(mb.k < LOW)) for (const x of [-1, 1]) mb.box([x * 0.10, -0.86, -0.05], [0.014, 0.10, 0.03], C.plain(0.8, 0.81, 0.82), { b: 0.006 }); });
  def('f16_gmR', (mb) => gearLeg(mb, [0.62, -0.96, 0.10], { r: 0.335, w: 0.21, off: 0.13, t: 0.066, drag: [0.02, -0.02, -0.75], drag2: [-0.10, 0.20, 0.30] }));
  def('f16_gmL', (mb) => mb.at({ s: [-1, 1, 1] }, () => gearLeg(mb, [0.62, -0.96, 0.10], { r: 0.335, w: 0.21, off: 0.13, t: 0.066, drag: [0.02, -0.02, -0.75], drag2: [-0.10, 0.20, 0.30] })));
  HINGE.f16_gn = { p: [0, -0.875, -2.45], ax: [1, 0, 0] }; HINGE.f16_gmR = { p: [0.50, -0.705, 1.10], ax: [1, 0, 0] }; HINGE.f16_gmL = { p: [-0.50, -0.705, 1.10], ax: [1, 0, 0] };
  // 輪艙與艙門
  def('f16_well', (mb) => {
    const D = H.sampler(F16D), dk = C.plain(0.10, 0.105, 0.11, 0.1), g = (x0, x1, z0, z1) => mb.grid(6, 6, (u, v) => { const p = D.top(lerp(z0, z1, v), lerp(x0, x1, u), -1)[0]; return [p[0], p[1] - 0.006, p[2]]; }, dk, { two: 1 });
    g(-0.20, 0.20, -2.6, -1.35); g(0.10, 0.60, 0.35, 1.75); g(-0.60, -0.10, 0.35, 1.75);
  }, { ao: 0 });
  const door = (mb, w, l, t = 0.022) => mb.prism([[0, -l / 2], [w, -l / 2 + 0.05], [w, l / 2 - 0.05], [0, l / 2]], t, C.white, { M: [1, 0, 0, 0, 0, 1, 0, 1, 0], back: f16C, edge: C.plain(0.55, 0.08, 0.07, 0.2) });
  def('f16_dn', (mb) => door(mb, 0.40, 1.2)); def('f16_dmR', (mb) => door(mb, 0.52, 1.4)); def('f16_dmL', (mb) => mb.at({ s: [-1, 1, 1] }, () => door(mb, 0.52, 1.4)));
  HINGE.f16_dn = { p: [-0.21, -1.07, -1.98], ax: [0, 0, 1] }; HINGE.f16_dmR = { p: [0.60, -0.90, 1.05], ax: [0, 0, 1] }; HINGE.f16_dmL = { p: [-0.60, -0.90, 1.05], ax: [0, 0, 1] };

  FL.hdAir = { HINGE, canopy, duct, nozzle, pylon, tipRail, lamp, blade, sideMap, planMap, wingWithGaps, surfPart, gearLeg, W, flipX, LOW, RED, GRN, WHT, FORM, f16Body };
  void TY; void clamp;
})(typeof window !== 'undefined' ? window.FL : self.FL);
