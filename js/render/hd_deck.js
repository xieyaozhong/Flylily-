'use strict';
/*
 * 觸控儀表板的立體零件（帶參數的模型：尺寸依手機螢幕即時決定，由 cockpit.js 以 FL.forge.variant 產生）
 *  - ck_deck：面板本體（護墊上緣、各區飾板、顯示器邊框、鍵槽、油門滑槽、搖桿座、開火鈕護框）
 *  - ck_dkey 鍵帽、ck_dfire 開火鈕、ck_dthr 油門握把、ck_dstk 小搖桿
 *  - 座標：x 右、y 上、z 朝飛行員；原點 = 機頭軸線與面板的交點；k = 每像素公尺數、D = 面板到眼睛的距離
 *  - 不依賴 DOM，可在 Web Worker 執行
 */
(function (FL) {
  const F = FL.forge, { mat, tone, hash, lerp } = F, { C } = FL.hd, K = FL.ckParts, { rloop, plate, button, line, lab, knob, toggle, screw, MK, MO, MY, MR } = K;
  const TAU = Math.PI * 2;
  const STY = {
    W: { board: C.plain(0.115, 0.122, 0.134, 0.24), plate: C.plain(0.385, 0.405, 0.430, 0.24), lip: C.plain(0.200, 0.210, 0.226, 0.30), bez: C.plain(0.150, 0.158, 0.172, 0.40), cav: C.plain(0.012, 0.013, 0.015, 0.1), hood: K.HOOD },
    E: { board: C.plain(0.080, 0.160, 0.168, 0.22), plate: C.plain(0.235, 0.545, 0.560, 0.22), lip: C.plain(0.150, 0.160, 0.170, 0.28), bez: C.plain(0.140, 0.150, 0.158, 0.36), cav: C.plain(0.012, 0.014, 0.015, 0.1), hood: C.cloth(0.060, 0.062, 0.066) }
  };
  // 鍵帽底色：n 一般、g 鎖定、a 反制、s 補給、b 降落
  const CAP = {
    W: { n: [0.128, 0.136, 0.150], g: [0.085, 0.165, 0.112], a: [0.215, 0.140, 0.052], s: [0.072, 0.185, 0.105], b: [0.076, 0.122, 0.215] },
    E: { n: [0.112, 0.116, 0.122], g: [0.080, 0.155, 0.105], a: [0.205, 0.132, 0.048], s: [0.068, 0.175, 0.100], b: [0.072, 0.115, 0.205] }
  };
  const SCR = K.SCR, BOLT = K.BOLT, OSB = C.plain(0.075, 0.080, 0.088, 0.30);

  /* ================= 面板本體 ================= */
  F.def('ck_deck', (mb, A) => {
    if (!A) return;                                        // 沒有參數（模型總覽）時不產生
    if (mb.k < 0.3) mb.ao = false;
    const { W, k, D, u, yb, r, port } = A, E = A.st === 'E', T = STY[A.st], px = k * u, hk = A.hk;
    const sc = (z) => k * (D - z) / D, X = (x, z = 0) => (x - W / 2) * sc(z), Y = (y, z = 0) => -(y - yb) * sc(z);
    const P = A.prof, n = P.length - 1, yB = Y(A.H * 1.20), zp = 1.8 * px, stp = mb.k < 0.3 ? 2 : 1, idx = []; for (let i = 0; i <= n; i += stp) idx.push(i); if (idx[idx.length - 1] !== n) idx.push(n); const m = idx.length - 1;
    // 底板（往下收邊、兩側折返）
    mb.grid(m, 1, (a, v, i) => { const p = P[idx[i]]; return [X(p[0]), lerp(yB, Y(p[1]) + px, v), 0]; }, T.board);
    mb.grid(m, 1, (a, v, i) => [X(P[idx[i]][0]), yB, -v * 0.05], T.board, { flip: 1 });
    /* 上緣護墊：滾邊＋往前延伸的檯面＋縫線 */
    const hd = T.hood, R0 = (port ? 8.5 : 8) * px, path = idx.map(i => [X(P[i][0]), Y(P[i][1]) + 1.5 * px, 2.5 * px]), d = A.shelf;
    mb.grid(m, 4, (a, v, i) => { const p = path[i]; return [p[0] * (1 + 0.16 * v), p[1] * (1 + 0.86 * v * d / D) + R0 * 0.80 * (1 - v), p[2] - v * d]; }, hd);
    mb.tube(path, R0, 11, hd, { cap: 0, up: [0, 1, 0] });
    if (mb.fine(0.5)) { // 縫線：一針一針
      const L = [0]; for (let i = 1; i < path.length; i++) L.push(L[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
      const at = (s) => { let i = 1; while (i < L.length - 1 && L[i] < s) i++; const t = (s - L[i - 1]) / (L[i] - L[i - 1] || 1), a = path[i - 1], b = path[i]; return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), a[2]]; };
      const st = 7.5 * px, N = Math.floor(L[L.length - 1] / st), cs = tone(hd, 2.5), q = Math.SQRT1_2; for (let i = 0; i < N; i++) { const a = at(i * st), b = at((i + 0.62) * st); mb.strip([a, b].map(p => [p[0], p[1] + R0 * q, p[2] + R0 * q]), 1.1 * px, cs, [0, q, q], { off: 0.4 * px }); }
    }
    /* 各區飾板 */
    const sec = (x0, y0, x1, y1, e = 2.6 * u, rd = 7) => { x0 -= e; y0 -= e; x1 += e; y1 += e; plate(mb, X((x0 + x1) / 2), Y((y0 + y1) / 2), (x1 - x0) / 2 * k, (y1 - y0) / 2 * k, 0, zp, T.plate, rd * px, 1.1 * px); };
    for (const z of A.zones) sec(z[0], z[1], z[2], z[3]);
    /* 按鍵槽 */
    const cen = (q, z) => [(q.x + q.w / 2 - W / 2) * sc(z), -(q.y + q.h / 2 - yb) * sc(z)];
    for (const q of A.keys) { const [x, y] = cen(q, hk), a = q.w / 2 * sc(hk), b = q.h / 2 * sc(hk), c = 1.5 * px; rloop(mb, x, y, [[a + 0.6 * px, b + 0.6 * px, 6.4 * px, zp - 0.6 * px], [a + 0.5 * px, b + 0.5 * px, 6.4 * px, zp + 1.2 * px], [a - c + 1.0 * px, b - c + 1.0 * px, 5.2 * px, zp + 1.2 * px], [a - c + 0.7 * px, b - c + 0.7 * px, 5.0 * px, zp - 1.0 * px]], T.bez, T.cav, 4); }
    /* 顯示器：內框（畫面）位置與 cockpit.js 的四角一致 */
    const mfd = (q, round) => {
      const z1 = A.zs, [x, y] = cen(q, z1), s = sc(z1), O = q.w / 2 * s, I = (q.w / 2 - 10 * u) * s, v = E ? 12 * px : 6.5 * px;
      if (round) { mb.lathe([x, y, 0], [0, 0, 1], [[O, zp - px], [O, zp + 6 * px], [O - 2 * px, zp + 8 * px], [I + 2.4 * px, zp + 8 * px], [I + 0.3 * px, zp + 5.5 * px], [I, z1]], 40, T.bez, { crease: 0.5 }); mb.lathe([x, y, z1], [0, 0, 1], [[I, 0], [0.0001, 0]], 34, SCR); for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) screw(mb, x + sx * O * 0.80, y + sy * O * 0.80, zp, 2.6 * px); return; }
      rloop(mb, x, y, [[O, O, 7 * px, zp - px], [O, O, 7 * px, zp + v - 1.5 * px], [O - 1.5 * px, O - 1.5 * px, 5.8 * px, zp + v], [I + 2.6 * px, I + 2.6 * px, 3.6 * px, zp + v], [I, I, 2 * px, z1]], T.bez, SCR, 5);
      const c = (O + I) / 2 + 0.7 * px; if (E) { for (const s2 of [-1, 0, 1]) button(mb, x + s2 * I * 0.5, y - c, 5.5 * px, 2.2 * px, OSB, zp + v, 1.6 * px); }
      else for (let i = 0; i < 5; i++) { const t = (i - 2) * I * 0.40; for (const s2 of [-1, 1]) { button(mb, x + t, y + s2 * c, 4.6 * px, 2.5 * px, OSB, zp + v - 0.2 * px, 1.8 * px); button(mb, x + s2 * c, y + t, 2.5 * px, 4.6 * px, OSB, zp + v - 0.2 * px, 1.8 * px); } }
      if (!E) for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) screw(mb, x + sx * c, y + sy * c, zp + v, 2.0 * px);
    };
    if (r.radar) mfd(r.radar, false); if (r.rwr) mfd(r.rwr, E);
    if (r.ded) { const q = r.ded, z1 = A.zs, [x, y] = cen(q, z1), s = sc(z1), a = q.w / 2 * s, b = q.h / 2 * s, i5 = 5 * u * s; rloop(mb, x, y, [[a, b, 5 * px, zp - px], [a, b, 5 * px, zp + 4 * px], [a - 1.3 * px, b - 1.3 * px, 4 * px, zp + 5.2 * px], [a - i5 + 1.6 * px, b - i5 + 1.6 * px, 2.4 * px, zp + 5.2 * px], [a - i5, b - i5, 1.4 * px, z1]], T.bez, SCR, 4); }
    if (r.lamps) { const q = r.lamps, z1 = zp + 1.6 * px, w3 = (q.w - 2 * A.lg) / 3; for (let i = 0; i < 3; i++) { const [x, y] = cen({ x: q.x + i * (w3 + A.lg), y: q.y, w: w3, h: q.h }, z1), a = w3 / 2 * sc(z1), b = q.h / 2 * sc(z1); rloop(mb, x, y, [[a, b, 2.6 * px, zp - px], [a, b, 2.6 * px, zp + 2.0 * px], [a - 1.2 * px, b - 1.2 * px, 1.6 * px, zp + 2.4 * px], [a - 1.7 * px, b - 1.7 * px, 1.2 * px, z1]], T.bez, C.plain(0.030, 0.030, 0.028, 0.6), 3); } }
    /* 油門滑槽：光柱槽、滑軌、刻度 */
    { const q = r.thr, x = (o) => X(q.x + o * u), y0 = Y(q.y + A.tp), y1 = Y(q.y + q.h - A.tp), yc = (y0 + y1) / 2, hh = (y0 - y1) / 2, vy = (v) => lerp(y1, y0, v);
      rloop(mb, x(8), yc, [[5.2 * px, hh + 4 * px, 2.5 * px, zp], [5.2 * px, hh + 4 * px, 2.5 * px, zp + 1.0 * px], [4.2 * px, hh + 3 * px, 1.8 * px, zp + 1.0 * px], [3.8 * px, hh + 2.6 * px, 1.6 * px, zp - 0.6 * px]], T.bez, T.cav, 3);
      rloop(mb, x(33), yc, [[7.0 * px, hh + 9 * px, 6 * px, zp], [7.0 * px, hh + 9 * px, 6 * px, zp + 1.6 * px], [4.6 * px, hh + 6.6 * px, 4.4 * px, zp + 1.6 * px], [3.8 * px, hh + 5.8 * px, 3.8 * px, zp - 3 * px]], K.CHR, T.cav, 5);
      if (mb.fine(0.4)) for (let i = 0; i <= 10; i++) { const v = i / 10; if (Math.abs(v - 0.8) < 0.01) continue; line(mb, x(44), vy(v), x(i % 5 ? 47 : 49.5), vy(v), 1.0 * px, v > 0.8 ? MO : MK, zp + 0.3 * px); }
      line(mb, x(42), vy(A.mil), x(51.5), vy(A.mil), 2.2 * px, MY, zp + 0.3 * px); line(mb, x(15.5), vy(A.mil), x(24), vy(A.mil), 2.2 * px, MY, zp + 0.3 * px); mb.quad([x(49.2), vy(A.mil) + 2 * px, zp + 0.25 * px], [x(51.4), vy(A.mil) + 2 * px, zp + 0.25 * px], [x(51.4), vy(1), zp + 0.25 * px], [x(49.2), vy(1), zp + 0.25 * px], MO); }
    /* 搖桿座：外圈、同心防滑紋、四向箭頭、防塵套 */
    { const q = r.stick, [x, y] = cen(q, zp), R = q.w / 2 * k - 1.5 * px, BK = C.plain(0.050, 0.052, 0.058, 0.22);
      mb.lathe([x, y, 0], [0, 0, 1], [[R, zp - px], [R, zp + 2.6 * px], [R - 1.8 * px, zp + 4.2 * px], [R - 5.5 * px, zp + 4.2 * px], [R - 7.2 * px, zp + 2.0 * px], [R * 0.55, zp - 0.4 * px], [R * 0.44, zp - 0.6 * px]], 54, BK, { crease: 0.7 });
      if (mb.fine(0.5)) for (const f of [0.60, 0.68, 0.76]) mb.lathe([x, y, zp - 0.2 * px], [0, 0, 1], [[R * f + 0.8 * px, (f - 0.55) * 9 * px], [R * f, (f - 0.55) * 9 * px + 0.8 * px], [R * f - 0.8 * px, (f - 0.55) * 9 * px]], 44, tone(BK, 1.5));
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2, s = Math.sin(a), c = Math.cos(a), t = (p, w) => [x + s * p + c * w, y + c * p - s * w, zp + 4.4 * px], e = R - 3.6 * px, w = 4.6 * px, h = 3.0 * px; mb.tri(t(e - h * 0.6, -w * 0.8), t(e - h * 0.6, w * 0.8), t(e + h * 0.62, 0), MK); }
      const RB = C.plain(0.040, 0.040, 0.043, 0.16); mb.lathe([x, y, zp], [0, 0, 1], [[R * 0.46, 0], [R * 0.44, 3.4 * px], [R * 0.37, 4.4 * px], [R * 0.39, 7 * px], [R * 0.30, 8 * px], [R * 0.32, 10.5 * px], [R * 0.23, 11.5 * px], [R * 0.24, 13.5 * px], [R * 0.12, 15 * px]], 30, RB, { crease: 1.2 });
      const cx = q.w / 2 * k - 6 * px; if (q.w > 60) for (const [a, b] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) screw(mb, x + a * cx, y + b * cx, zp, 3.2 * px); }
    /* 開火鈕護框：黑黃斜紋＋金屬環座 */
    { const q = r.Space, [x, y] = cen(q, zp), a = q.w / 2 * k - 1.2 * px, b = q.h / 2 * k - 1.2 * px, t = Math.min(7.5 * px, a * 0.16), z0 = zp + 2.4 * px, R = Math.min(q.w, q.h) * 0.36 * k, YL = C.plain(0.86, 0.60, 0.05, 0.30), BL = C.plain(0.035, 0.036, 0.040, 0.24);
      rloop(mb, x, y, [[a, b, 6 * px, zp - px], [a, b, 6 * px, z0 - px], [a - px, b - px, 5.2 * px, z0], [a - t, b - t, 3.4 * px, z0], [a - t - 1.2 * px, b - t - 1.2 * px, 2.6 * px, zp + 0.8 * px]], YL, tone(T.plate, 0.52), 4);
      const sw = t * 1.15, bar = (len, f) => { const N = Math.floor((len * 2 - t) / (sw * 2)), o = -(N * sw * 2) / 2; for (let i = 0; i < N; i++) { const s0 = o + i * sw * 2 + sw * 0.1; f(s0, s0 + sw, t * 0.9); } };
      if (mb.fine(0.3)) for (const s of [-1, 1]) {
        bar(a - 3 * px, (p0, p1, sk) => { const y0 = y + s * (b - t) , y1 = y + s * (b - px); mb.quad([x + p0, y0, z0 + 0.3 * px], [x + p1, y0, z0 + 0.3 * px], [x + p1 + sk * 0.8, y1, z0 + 0.3 * px], [x + p0 + sk * 0.8, y1, z0 + 0.3 * px], BL); });
        bar(b - 3 * px, (p0, p1, sk) => { const x0 = x + s * (a - t), x1 = x + s * (a - px); mb.quad([x0, y + p0, z0 + 0.3 * px], [x1, y + p0 + sk * 0.8, z0 + 0.3 * px], [x1, y + p1 + sk * 0.8, z0 + 0.3 * px], [x0, y + p1, z0 + 0.3 * px], BL); });
      }
      mb.lathe([x, y, 0], [0, 0, 1], [[R * 1.27, zp], [R * 1.25, zp + 4.6 * px], [R * 1.19, zp + 6.0 * px], [R * 1.10, zp + 6.0 * px], [R * 1.06, zp + 3.4 * px], [R * 1.05, zp - px]], 44, C.metal(0.60, 0.61, 0.64, 0.66, 0.1), { crease: 0.5 }); mb.lathe([x, y, zp], [0, 0, 1], [[R * 1.06, 0], [0.0001, 0]], 30, T.cav); }
    /* 畫面外的兩側：轉頭時才看得到的備用面板 */
    if (mb.fine(0.5)) for (const s of [-1, 1]) { const x = X(W / 2 + s * (W / 2 + 34 * u)), y = Y(port ? A.top + 74 * u : A.side + 60 * u); if (Math.abs(x) + 26 * px > 0.355) continue; plate(mb, x, y, 24 * px, 46 * px, 0, zp, T.plate, 6 * px, px); knob(mb, x, y + 24 * px, 9 * px, 10 * px, { z: zp }); lab(mb, s > 0 ? 'LIGHTS' : 'OXYGEN', x, y + 6 * px, 5 * px, MK, zp + 0.4 * px); toggle(mb, x - 10 * px, y - 14 * px, 1, { z: zp, s: 0.9 }); toggle(mb, x + 10 * px, y - 14 * px, -1, { z: zp, s: 0.9 }); }
    void hash; void MR;
  }, { aoRes: 118, lod: [1, 0.5, 0.25] });

  /* ================= 活動零件 ================= */
  // 鍵帽：正面在 z = hk；四邊磨亮、中央微凹
  F.def('ck_dkey', (mb, A) => {
    if (!A) return;
    const { w, h, hk, px, st, c } = A, a = w / 2, b = h / 2, q = CAP[st][c] || CAP[st].n, m = C.plain(q[0], q[1], q[2], 0.34), e = C.plain(q[0] * 1.9 + 0.02, q[1] * 1.9 + 0.02, q[2] * 1.9 + 0.02, 0.42), r = 4.6 * px;
    rloop(mb, 0, 0, [[a, b, r, -3 * px], [a, b, r, hk - 2.0 * px], [a - 0.5 * px, b - 0.5 * px, r - 0.4 * px, hk - 0.8 * px, e], [a - 1.6 * px, b - 1.6 * px, r - 1.2 * px, hk, e], [a - 3.4 * px, b - 3.4 * px, Math.max(px, r - 2.2 * px), hk - 0.35 * px], [a * 0.60, b * 0.55, r * 0.6, hk - 0.75 * px]], m, m, 5);
  }, { ao: 0.35, lod: [1, 0.7, 0.5] });
  // 開火鈕：紅色蘑菇頭
  F.def('ck_dfire', (mb, A) => {
    if (!A) return;
    const { R, hk, px } = A, RD = mat(0.74, 0.055, 0.040, 0.52, 0, { e: 0.10 }), RE = mat(0.88, 0.16, 0.11, 0.55, 0, { e: 0.10 });
    mb.lathe([0, 0, 0], [0, 0, 1], [[R * 0.86, -4 * px, C.dark], [R * 0.86, hk * 0.30, C.dark], [R * 0.98, hk * 0.32, RD], [R, hk * 0.48, RD], [R * 0.985, hk * 0.68, RE], [R * 0.92, hk * 0.86, RE], [R * 0.80, hk * 0.97, RD], [R * 0.50, hk * 0.985, RD], [0.0001, hk * 0.94, RD]], 48, RD, { crease: 0.8 });
  }, { ao: 0.3, lod: [1, 0.7, 0.5] });
  // 油門握把：滑塊＋防滑溝＋橘色指示線；正面在 z = A.z1
  F.def('ck_dthr', (mb, A) => {
    if (!A) return;
    const { px, z1 } = A, B = C.plain(0.090, 0.095, 0.104, 0.30), e = C.plain(0.215, 0.225, 0.240, 0.40), a = 20 * px, b = 12.4 * px;
    mb.box([0, 0, z1 * 0.30], [4.4 * px, 9 * px, z1 * 0.36], BOLT, { b: px });
    rloop(mb, 0, 0, [[a - 2 * px, b - 1.6 * px, 5 * px, z1 * 0.42], [a, b, 6 * px, z1 * 0.52], [a, b, 6 * px, z1 - 2.6 * px], [a - 0.8 * px, b - 0.8 * px, 5.4 * px, z1 - 1.0 * px, e], [a - 2.2 * px, b - 2.2 * px, 4.4 * px, z1, e], [a - 4 * px, b - 3.6 * px, 3.2 * px, z1 - 0.6 * px]], B, B, 5);
    for (const s of [-1, 1]) { mb.quad([s * (a - 1.9 * px) - 1.3 * px, -px, z1 + 0.15 * px], [s * (a - 1.9 * px) + 1.3 * px, -px, z1 + 0.15 * px], [s * (a - 1.9 * px) + 1.3 * px, px, z1 + 0.15 * px], [s * (a - 1.9 * px) - 1.3 * px, px, z1 + 0.15 * px], MO); if (mb.fine(0.5)) for (let i = 0; i < 3; i++) mb.box([0, s * (b + 0.2 * px), z1 * (0.58 + i * 0.12)], [a * 0.72, 0.5 * px, 0.5 * px], e, { b: 0 }); }
  }, { ao: 0.4, lod: [1, 0.7, 0.5] });
  // 搖桿頭（像手把的類比搖桿）：原點在底部中心，隨手指滑動並微微傾斜
  F.def('ck_dstk', (mb, A) => {
    if (!A) return;
    const { px, R } = A, B = C.plain(0.075, 0.078, 0.086, 0.34), G = C.plain(0.165, 0.172, 0.186, 0.30), H = 12 * px, q = R * 0.45;
    mb.lathe([0, 0, 0], [0, 0, 1], [[q * 0.46, -6 * px, C.rubber], [q * 0.42, H * 0.30, C.rubber], [q * 0.80, H * 0.36, B], [q * 0.97, H * 0.48, B], [q, H * 0.66, B], [q * 0.965, H * 0.88, G], [q * 0.88, H, G], [q * 0.74, H * 0.99, G], [q * 0.40, H * 0.80, G], [0.0001, H * 0.74, G]], 46, B, { crease: 0.75 });
    if (mb.fine(0.4)) {
      for (let i = 0; i < 28; i++) { const a = i / 28 * TAU; mb.box([Math.cos(a) * q * 0.998, Math.sin(a) * q * 0.998, H * 0.66], [q * 0.014, q * 0.020, H * 0.15], G, { r: [0, 0, a], b: 0 }); }
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4, c = Math.cos(a), t = Math.sin(a); line(mb, c * q * 0.24, t * q * 0.24, c * q * 0.58, t * q * 0.58, 1.5 * px, tone(G, 1.9), H * 0.90); }
      mb.lathe([0, 0, H * 0.76], [0, 0, 1], [[q * 0.17 + 0.8 * px, 0], [q * 0.17, 0.9 * px], [q * 0.17 - 0.8 * px, 0]], 26, tone(G, 1.9));
    }
  }, { ao: 0.4, lod: [1, 0.7, 0.5] });
})(typeof window !== 'undefined' ? window.FL : self.FL);
