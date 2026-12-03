'use strict';
/*
 * 第三批程序化模型：鳥類（多個拍翅影格）、空投補給箱、巨石、Boss 部件（深海巨怪、熔岩巨人，皆為原創設計）。
 * 機頭 / 前方朝 -z。Boss 肢體網格沿 -z 方向延伸（由關節往末端），+y 為「前方 / 正面」。
 */
(function (FL) {
  const { Vec3 } = FL;
  const MB = () => new FL.models.MeshBuilder();
  const M2 = () => FL.models2;

  // 可重現的雜湊亂數 [0,1)
  function hash(a, b, c) {
    const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
    return s - Math.floor(s);
  }

  /* ================= 鳥類 ================= */
  const BIRDS = {
    gull: { L: 0.44, W: 0.085, span: 0.66, chord: 0.17, body: [0.95, 0.95, 0.95, 0.3], top: [0.63, 0.67, 0.72, 0.3], tip: [0.1, 0.1, 0.1, 0.3],
      beak: [0.96, 0.76, 0.12, 0.3], head: [0.98, 0.98, 0.98, 0.3], glide: 0.04 },
    eagle: { L: 0.62, W: 0.12, span: 0.98, chord: 0.33, body: [0.4, 0.28, 0.17, 0.2], top: [0.33, 0.23, 0.14, 0.2], tip: [0.13, 0.1, 0.07, 0.2],
      beak: [0.86, 0.72, 0.2, 0.3], head: [0.6, 0.49, 0.34, 0.2], glide: 0.14 },
    goose: { L: 0.72, W: 0.12, span: 0.82, chord: 0.22, body: [0.55, 0.5, 0.43, 0.2], top: [0.44, 0.4, 0.34, 0.2], tip: [0.24, 0.21, 0.19, 0.2],
      beak: [0.08, 0.08, 0.08, 0.3], head: [0.08, 0.08, 0.08, 0.2], neck: true, glide: 0.0 }
  };
  const FLAPS = [0.62, 0.25, -0.18, -0.48];
  function bird(kind, frame) {
    const K = BIRDS[kind], mb = MB();
    const L = K.L, W = K.W;
    const a1 = frame === 4 ? K.glide : FLAPS[frame], a2 = frame === 4 ? K.glide * 0.5 : a1 * 1.5;
    mb.loft([[-L * 0.38, W * 0.45, W * 0.5, 0], [-L * 0.2, W, W * 1.05, 0], [L * 0.1, W * 0.9, W * 0.9, 0.0], [L * 0.38, W * 0.35, W * 0.28, 0.01]], 8,
      (th) => (Math.cos(th) < -0.2 ? K.body : K.top));
    if (K.neck) {
      mb.loft([[-L * 0.36, W * 0.4, W * 0.42, 0.01], [-L * 0.75, W * 0.28, W * 0.3, 0.03], [-L * 0.86, W * 0.34, W * 0.36, 0.04]], 6, () => K.head);
      mb.loft([[-L * 0.86, W * 0.25, W * 0.2, 0.035], [-L * 1.0, W * 0.04, W * 0.04, 0.03]], 5, () => K.beak);
    } else {
      mb.loft([[-L * 0.36, W * 0.6, W * 0.65, 0.02], [-L * 0.5, W * 0.62, W * 0.66, 0.03], [-L * 0.6, W * 0.35, W * 0.38, 0.025]], 6, () => K.head);
      mb.loft([[-L * 0.6, W * 0.2, W * 0.2, 0.015], [-L * 0.72, W * 0.03, W * 0.05, 0.0]], 5, () => K.beak);
    }
    // 雙翼：內段、外段、翼尖
    const c = K.chord, s = K.span;
    const sh = { x: W * 0.7, y: W * 0.35, z: -L * 0.16, c };
    const s1 = s * 0.42, s2 = s * 0.36, s3 = s * 0.22;
    const mid = { x: sh.x + s1 * Math.cos(a1), y: sh.y + s1 * Math.sin(a1), z: sh.z + c * 0.04, c: c * 0.96 };
    const out = { x: mid.x + s2 * Math.cos(a2), y: mid.y + s2 * Math.sin(a2), z: mid.z + c * 0.12, c: c * 0.78 };
    const tip = { x: out.x + s3 * Math.cos(a2 * 1.1), y: out.y + s3 * Math.sin(a2 * 1.1), z: out.z + c * (kind === 'eagle' ? 0.05 : 0.35), c: c * (kind === 'eagle' ? 0.62 : 0.3) };
    mb.wing(sh, mid, 0.06, K.top, true, K.body);
    mb.wing(mid, out, 0.05, K.top, true, K.body);
    mb.wing(out, tip, 0.04, kind === 'gull' ? K.tip : kind === 'eagle' ? K.tip : K.top, true, kind === 'goose' ? K.tip : K.body);
    // 尾羽
    mb.wing({ x: 0, y: 0.005, z: L * 0.3, c: L * (kind === 'eagle' ? 0.34 : 0.22) }, { x: W * (kind === 'eagle' ? 1.6 : 1.1), y: 0.005, z: L * 0.42, c: L * 0.16 }, 0.02, K.top, true, K.body);
    return mb.build();
  }

  /* ================= 空投補給箱 ================= */
  function crate() {
    const mb = MB(), ob = M2().obox;
    const wood = [0.36, 0.4, 0.24, 0.15], strap = [0.12, 0.12, 0.1, 0.2], panel = [0.92, 0.92, 0.88, 0.2];
    ob(mb, 0, 0, 0, 0.8, 0.65, 0.8, wood);
    ob(mb, 0, 0, 0, 0.82, 0.67, 0.1, strap); ob(mb, 0, 0, 0, 0.1, 0.67, 0.82, strap);
    ob(mb, 0.4, 0.2, -0.81, 0.25, 0.18, 0.02, panel); ob(mb, -0.4, 0.2, 0.81, 0.25, 0.18, 0.02, panel);
    return mb.build();
  }

  /* ================= 岩塊：擾動的球 / 肢體 ================= */
  const ROCK = [0.25, 0.22, 0.21, 0.12], ROCK2 = [0.33, 0.29, 0.26, 0.12], LAVA = [1.0, 0.46, 0.08, 0.6], LAVA2 = [1.0, 0.72, 0.22, 0.7];
  function rockColor(z, a, seed, lava) {
    const v = Math.sin(z * 0.23 + a * 3 + seed) + Math.sin(z * 0.11 - a * 5 + seed * 2.3);
    if (lava && Math.abs(v) < 0.13) return Math.abs(v) < 0.05 ? LAVA2 : LAVA;
    return hash(z, a, seed) < 0.5 ? ROCK : ROCK2;
  }
  // 沿 -z 的不規則岩石肢體：prof = [[z, 半徑], ...]（z 為正數長度，往 -z 長），sx/sy 為橫截面縮放
  function rockLimb(mb, prof, seg, seed, opts = {}) {
    const sx = opts.sx || 1, sy = opts.sy || 1, jag = opts.jag !== undefined ? opts.jag : 0.16;
    const ox = opts.ox || 0, oy = opts.oy || 0, oz = opts.oz || 0;
    const ring = (k) => {
      const [z, r] = prof[k], pts = [];
      for (let i = 0; i <= seg; i++) {
        const a = i / seg * Math.PI * 2, ii = i % seg;
        const rr = r * (1 + (hash(k, ii, seed) - 0.5) * jag * 2);
        pts.push({ p: new Vec3(ox + Math.cos(a) * rr * sx, oy + Math.sin(a) * rr * sy, oz - z), a });
      }
      return pts;
    };
    let prev = ring(0);
    for (let k = 1; k < prof.length; k++) {
      const cur = ring(k);
      for (let i = 0; i < seg; i++) {
        const col = rockColor(prof[k][0], prev[i].a, seed, opts.lava !== false);
        mb.quad(prev[i].p, cur[i].p, cur[i + 1].p, prev[i + 1].p, col);
      }
      prev = cur;
    }
    // 兩端封口
    const capAt = (pts, z) => { const c = new Vec3(ox, oy, oz - z); for (let i = 0; i < seg; i++) mb.tri(c, pts[i].p, pts[i + 1].p, ROCK); };
    capAt(ring(0), prof[0][0]); capAt(prev, prof[prof.length - 1][0]);
  }
  function rockBall(mb, cx, cy, cz, r, seed, col, lava) {
    const rings = 7, seg = 9;
    const P = (k, i) => {
      const th = Math.PI * k / rings, a = (i % seg) / seg * Math.PI * 2;
      const rr = k === 0 || k === rings ? r : r * (1 + (hash(k, i % seg, seed) - 0.5) * 0.35);
      return new Vec3(cx + Math.sin(th) * Math.cos(a) * rr, cy - Math.cos(th) * rr, cz + Math.sin(th) * Math.sin(a) * rr);
    };
    for (let k = 0; k < rings; k++) for (let i = 0; i < seg; i++) {
      const cc = col || rockColor(k * 3, i / seg * 6.28, seed, lava);
      mb.quad(P(k, i), P(k + 1, i), P(k + 1, i + 1), P(k, i + 1), cc);
    }
  }
  function boulder() { const mb = MB(); rockBall(mb, 0, 0, 0, 4, 7, null, true); return mb.build(); }

  /* ================= 熔岩巨人（原創） ================= */
  // 各部位尺寸（公尺）
  const GIANT = { thigh: 34, shin: 34, uarm: 30, farm: 32, torso: 46, hipW: 14, shoulderW: 27, neck: 4 };
  function gTorso() {
    const mb = MB();
    rockLimb(mb, [[0, 11], [6, 14], [16, 17], [28, 21], [38, 22], [44, 17], [47, 9]], 12, 3, { sx: 1.25, sy: 0.72 });
    rockBall(mb, 0, 11.5, -30, 5.5, 31, [1.0, 0.62, 0.15, 0.8]);     // 熔岩核心（胸口，+y 為正面）
    rockBall(mb, 0, 12.5, -30, 3.2, 32, [1.0, 0.9, 0.5, 0.9]);
    rockBall(mb, 21, 0, -41, 9, 33, null, true); rockBall(mb, -21, 0, -41, 9, 34, null, true);   // 肩甲
    return mb.build();
  }
  function gPelvis() { const mb = MB(); rockLimb(mb, [[-6, 9], [-2, 15], [4, 16], [9, 12], [11, 6]], 10, 5, { sx: 1.2, sy: 0.8 }); return mb.build(); }
  function gHead() {
    const mb = MB();
    rockLimb(mb, [[0, 5], [3, 8.5], [10, 9.5], [16, 7.5], [19, 3]], 10, 9, { sx: 1.0, sy: 0.9 });
    rockBall(mb, 3.6, 7.6, -10, 1.7, 41, [1.0, 0.68, 0.15, 0.9]); rockBall(mb, -3.6, 7.6, -10, 1.7, 42, [1.0, 0.68, 0.15, 0.9]);   // 眼睛
    rockBall(mb, 0, 6.5, -4.5, 3.0, 43, [0.15, 0.06, 0.03, 0.2]);   // 口
    return mb.build();
  }
  function gLimb(L, r0, r1, seed, endR) {
    const mb = MB();
    rockLimb(mb, [[-2, r0 * 0.8], [0, r0], [L * 0.35, r0 * 0.95], [L * 0.7, (r0 + r1) / 2], [L, r1], [L + 2, r1 * 0.7]], 9, seed);
    if (endR) rockBall(mb, 0, 0, -L - endR * 0.6, endR, seed + 11, null, true);
    return mb.build();
  }
  function gShin() {
    const mb = MB();
    rockLimb(mb, [[-2, 7], [0, 8], [12, 7.5], [26, 6.5], [34, 7], [36, 5]], 9, 61);
    // 腳掌（往 +y 前方延伸）
    rockLimb(mb, [[30, 4], [33, 9], [37, 9.5], [39, 5]], 8, 62, { sx: 1.0, sy: 1.6, oy: 5 });
    return mb.build();
  }

  /* ================= 深海巨怪（原創） ================= */
  const TENT = { n: 9, L: 12.5, r0: 4.2 };
  function tentR(i) { return TENT.r0 * Math.pow(1 - i / (TENT.n + 0.6), 1.15); }
  function tSeg(i) {
    const mb = MB();
    const r0 = tentR(i), r1 = tentR(i + 1), L = TENT.L + 0.8;
    const top = [0.34, 0.1, 0.18, 0.5], top2 = [0.42, 0.14, 0.22, 0.5], sucker = [0.86, 0.56, 0.6, 0.4], sucker2 = [0.7, 0.4, 0.46, 0.4];
    const rings = 4, seg = 10;
    for (let k = 0; k < rings; k++) for (let j = 0; j < seg; j++) {
      const z0 = -L * k / rings, z1 = -L * (k + 1) / rings, ra = r0 + (r1 - r0) * k / rings, rb = r0 + (r1 - r0) * (k + 1) / rings;
      const a0 = j / seg * Math.PI * 2, a1 = (j + 1) / seg * Math.PI * 2;
      const P = (r, z, a) => new Vec3(Math.cos(a) * r, Math.sin(a) * r, z);
      const under = Math.sin((a0 + a1) / 2) < -0.35;
      const col = under ? ((k + j) % 2 ? sucker : sucker2) : ((k + i) % 3 === 0 ? top2 : top);
      mb.quad(P(ra, z0, a0), P(rb, z1, a0), P(rb, z1, a1), P(ra, z0, a1), col);
    }
    if (i === TENT.n - 1) mb.loft([[L - 0.1, r1, r1, 0], [L + 2.5, 0.05, 0.05, 0]], 8, () => top);
    return mb.build();
  }
  function smHead() {
    const mb = MB(), L2 = M2();
    const skin = [0.34, 0.1, 0.19, 0.55], spot = [0.5, 0.18, 0.27, 0.5], belly = [0.6, 0.32, 0.38, 0.4];
    // 外套膜（往上、略往後）
    const prof = [[17, -26], [21, -10], [22, 2], [20.5, 14], [17, 25], [12, 35], [6, 42], [0, 44]];
    for (let k = 0; k < prof.length - 1; k++) {
      const [r0, y0] = prof[k], [r1, y1] = prof[k + 1];
      for (let i = 0; i < 16; i++) {
        const a0 = i / 16 * Math.PI * 2, a1 = (i + 1) / 16 * Math.PI * 2;
        const back = (y) => Math.max(0, y) * 0.22;   // 上半部往後（+z）彎
        const P = (r, y, a) => new Vec3(Math.cos(a) * r, y, Math.sin(a) * r + back(y));
        const col = k < 2 ? belly : hash(k, i, 3) < 0.25 ? spot : skin;
        mb.quad(P(r0, y0, a0), P(r1, y1, a0), P(r1, y1, a1), P(r0, y0, a1), col);
      }
    }
    // 眼睛（弱點）
    for (const sx of [1, -1]) {
      L2.sphere(mb, 10 * sx, 4, -18.6, 3.6, [1.0, 0.82, 0.18, 0.9], 10);
      L2.obox(mb, 10 * sx, 4, -22.1, 0.55, 2.6, 0.3, [0.05, 0.03, 0.02, 0.9]);
      L2.sphere(mb, 10 * sx, 6.2, -17.5, 2.6, skin, 8);   // 眉骨
    }
    // 嘴（觸手之間的喙）
    L2.lathe(mb, 0, -8, -16, [[3.5, 0], [2.2, 2.5], [0, 4]], 8, [0.12, 0.08, 0.08, 0.5]);
    return mb.build();
  }


  /* ================= 巨鷹王 =================
   * 以真實金鵰的比例建模（單位：公尺），繪製時放大 EAGLE.k 倍（翼展約 60 m）。
   * 身體、左右內翼、左右外翼（含分岔的初級飛羽）、雙腳分開建模，由 eagle.js 依拍翅相位擺姿勢。
   */
  const EAGLE = { k: 28, sh: [0.085, 0.045, -0.1], arm: 0.4, hand: 0.27, hip: [0.055, -0.075, 0.07] };
  const EC = {
    back: [0.3, 0.2, 0.12, 0.18], back2: [0.37, 0.26, 0.15, 0.18], belly: [0.25, 0.17, 0.1, 0.15], belly2: [0.4, 0.29, 0.18, 0.15],
    nape: [0.88, 0.64, 0.27, 0.3], face: [0.33, 0.23, 0.14, 0.2], covert: [0.56, 0.41, 0.23, 0.2], covert2: [0.46, 0.33, 0.19, 0.2],
    flight: [0.17, 0.12, 0.08, 0.2], flight2: [0.22, 0.16, 0.1, 0.2], under: [0.38, 0.29, 0.2, 0.15], under2: [0.3, 0.23, 0.16, 0.15],
    tipc: [0.07, 0.06, 0.05, 0.2], gold: [1.0, 0.78, 0.24, 0.9], gold2: [0.95, 0.62, 0.16, 0.9], cere: [0.98, 0.8, 0.2, 0.4],
    beak: [0.24, 0.22, 0.21, 0.55], eye: [1.0, 0.56, 0.08, 0.95], pupil: [0.02, 0.02, 0.02, 0.9], brow: [0.2, 0.14, 0.09, 0.2],
    foot: [0.95, 0.76, 0.2, 0.35], claw: [0.07, 0.06, 0.06, 0.6], tail: [0.35, 0.25, 0.15, 0.2], band: [0.11, 0.08, 0.06, 0.2]
  };
  // 兩點之間的錐管
  function tube(mb, p0, p1, r0, r1, seg, col) {
    const d = Vec3.sub(p1, p0).normalize();
    const ref = Math.abs(d.y) < 0.9 ? new Vec3(0, 1, 0) : new Vec3(1, 0, 0);
    const u = ref.cross(d).normalize(), v = d.cross(u).normalize();
    const ring = (c, r) => { const o = []; for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2; o.push(c.clone().addScaled(u, Math.cos(a) * r).addScaled(v, Math.sin(a) * r)); } return o; };
    const A = ring(p0, r0), B = ring(p1, r1);
    for (let i = 0; i < seg; i++) mb.quad(A[i], B[i], B[i + 1], A[i + 1], typeof col === 'function' ? col(i / seg) : col);
    if (r1 < 0.002) return;
    for (let i = 0; i < seg; i++) mb.tri(p1, B[i + 1], B[i], typeof col === 'function' ? col(1) : col);
  }
  // 一根羽毛：沿 dir 伸出、往 side 方向展開寬度（前窄後寬的不對稱羽片），nrm 為厚度 / 上捲方向
  function feather(mb, base, dir, side, nrm, len, w0, w1, curl, col, colBot, colTip) {
    const ts = [0, 0.35, 0.7, 0.9, 1];
    const pts = ts.map(t => {
      const w = t < 1 ? w0 + (w1 - w0) * t : w1 * 0.35;
      const c = base.clone().addScaled(dir, len * t).addScaled(nrm, curl * t * t);
      return { L: c.clone().addScaled(side, -w * 0.32), C: c.clone().addScaled(nrm, len * 0.012 + w * 0.06), Cb: c.clone().addScaled(nrm, -w * 0.05), T: c.clone().addScaled(side, w * 0.68), t };
    });
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const ct = colTip && b.t > 0.8 ? colTip : col, cb = colTip && b.t > 0.8 ? colTip : (colBot || col);
      mb.quad(a.L, b.L, b.C, a.C, ct); mb.quad(a.C, b.C, b.T, a.T, ct);
      mb.quad(a.L, a.Cb, b.Cb, b.L, cb); mb.quad(a.Cb, a.T, b.T, b.Cb, cb);
    }
  }
  function egBody() {
    const mb = MB(), L2 = M2();
    // 軀幹：背部深褐、腹部帶淺色縱紋
    mb.loft([[-0.29, 0.055, 0.06, 0.035], [-0.22, 0.09, 0.095, 0.02], [-0.12, 0.125, 0.13, 0.0], [0.0, 0.135, 0.135, -0.01],
      [0.12, 0.115, 0.11, 0.0], [0.24, 0.07, 0.065, 0.015], [0.32, 0.042, 0.032, 0.02]], 16, (th, z) => {
      const h = hash(Math.round(z * 40), Math.round(th * 2.6), 3), c = Math.cos(th);
      if (c < -0.25) return h < 0.3 ? EC.belly2 : EC.belly;
      return h < 0.22 ? EC.back2 : EC.back;
    });
    // 頸與頭：金色後頸是「王冠」
    mb.loft([[-0.27, 0.06, 0.068, 0.04], [-0.33, 0.07, 0.077, 0.05], [-0.4, 0.072, 0.074, 0.056], [-0.45, 0.056, 0.057, 0.05], [-0.48, 0.034, 0.036, 0.042]], 14,
      (th, z) => { const c = Math.cos(th); return c > 0.1 || (z > -0.4 && c > -0.4) ? (hash(Math.round(z * 60), Math.round(th * 3), 5) < 0.3 ? EC.gold2 : EC.nape) : EC.face; });
    // 喙：黃色蠟膜 + 深色鉤嘴
    mb.loft([[-0.476, 0.032, 0.03, 0.042], [-0.498, 0.025, 0.027, 0.038]], 10, () => EC.cere);
    mb.loft([[-0.497, 0.024, 0.026, 0.037], [-0.525, 0.017, 0.021, 0.031], [-0.548, 0.009, 0.013, 0.017], [-0.56, 0.004, 0.006, 0.0], [-0.562, 0.001, 0.002, -0.012]], 10, () => EC.beak);
    mb.loft([[-0.49, 0.018, 0.009, 0.014], [-0.535, 0.01, 0.006, 0.012], [-0.548, 0.002, 0.002, 0.012]], 8, () => EC.beak);
    // 眼睛與眉骨（兇猛的表情）
    for (const sx of [1, -1]) {
      L2.sphere(mb, 0.044 * sx, 0.064, -0.447, 0.0115, EC.eye, 10);
      L2.sphere(mb, 0.053 * sx, 0.064, -0.452, 0.0052, EC.pupil, 8);
      L2.obox(mb, 0.043 * sx, 0.079, -0.448, 0.017, 0.0055, 0.022, EC.brow, 0.25, -0.35 * sx);
    }
    // 金色冠羽
    for (let i = -2; i <= 2; i++) {
      const base = new Vec3(i * 0.014, 0.118 - Math.abs(i) * 0.006, -0.405);
      const dir = new Vec3(i * 0.32, 0.62, 0.72).normalize();
      const side = new Vec3(1, 0, 0), nrm = dir.cross(side).normalize();
      feather(mb, base, dir, side, nrm, 0.13 - Math.abs(i) * 0.018, 0.022, 0.016, -0.02, EC.gold, EC.gold2);
    }
    // 尾羽扇
    for (let i = 0; i < 11; i++) {
      const a = (i - 5) / 5 * 0.36;
      const dir = new Vec3(Math.sin(a), 0.05, Math.cos(a)).normalize(), side = new Vec3(Math.cos(a), 0, -Math.sin(a));
      const base = new Vec3(Math.sin(a) * 0.03, 0.022 - Math.abs(i - 5) * 0.0015, 0.26);
      feather(mb, base, dir, side.scale(i < 5 ? -1 : 1), new Vec3(0, 1, 0), 0.33 - Math.abs(i - 5) * 0.008, 0.032, 0.05, 0.01, i % 2 ? EC.tail : EC.back2, EC.under2, EC.band);
    }
    // 尾上覆羽
    mb.loft([[0.2, 0.08, 0.04, 0.035], [0.3, 0.07, 0.025, 0.03], [0.38, 0.03, 0.01, 0.026]], 10, (th) => (Math.cos(th) > 0 ? EC.back2 : EC.under2));
    return mb.build();
  }
  // 內翼：肩到肘（原點在肩，往 sx 方向伸出）。覆羽 + 次級飛羽
  function egArm(sx) {
    const mb = MB(), A = EAGLE.arm;
    const X = (x) => x * sx;
    mb.wing({ x: 0, y: 0.006, z: -0.03, c: 0.17 }, { x: X(A), y: 0.006, z: -0.02, c: 0.15 }, 0.16, EC.covert, false, EC.under);
    mb.wing({ x: 0, y: 0.003, z: 0.07, c: 0.1 }, { x: X(A), y: 0.003, z: 0.07, c: 0.09 }, 0.06, EC.covert2, false, EC.under2);
    for (let i = 0; i < 10; i++) {
      const x0 = 0.01 + i * A / 10, len = 0.25 + (hash(i, 1, sx) - 0.5) * 0.03;
      feather(mb, new Vec3(X(x0 + 0.02), 0, 0.09), new Vec3(sx * 0.04, 0, 1).normalize(), new Vec3(sx, 0, 0), new Vec3(0, 1, 0), len, 0.05, 0.052, -0.006,
        i % 2 ? EC.flight : EC.flight2, EC.under2, EC.tipc);
    }
    return mb.build();
  }
  // 外翼：肘到腕 + 分岔的初級飛羽（原點在肘）
  function egHand(sx) {
    const mb = MB(), H = EAGLE.hand;
    const X = (x) => x * sx;
    mb.wing({ x: 0, y: 0.006, z: -0.02, c: 0.15 }, { x: X(H), y: 0.006, z: 0.02, c: 0.1 }, 0.14, EC.covert, false, EC.under);
    mb.wing({ x: 0, y: 0.003, z: 0.07, c: 0.09 }, { x: X(H * 0.9), y: 0.003, z: 0.08, c: 0.07 }, 0.06, EC.covert2, false, EC.under2);
    for (let i = 0; i < 5; i++) {
      const x0 = 0.01 + i * H * 0.16, len = 0.24 - i * 0.012;
      feather(mb, new Vec3(X(x0 + 0.02), 0, 0.09), new Vec3(sx * (0.06 + i * 0.05), 0, 1).normalize(), new Vec3(sx, 0, 0), new Vec3(0, 1, 0), len, 0.05, 0.05, -0.006,
        i % 2 ? EC.flight : EC.flight2, EC.under2, EC.tipc);
    }
    // 7 根分岔的初級飛羽（鷹的「手指」）
    const LEN = [0.25, 0.33, 0.39, 0.4, 0.38, 0.34, 0.29];
    for (let i = 0; i < 7; i++) {
      const a = -0.14 + i * 0.2;                     // 0 = 正向外，越後面越往後掃
      const dir = new Vec3(sx * Math.cos(a), 0, Math.sin(a)).normalize();
      const side = new Vec3(-Math.sin(a) * sx, 0, Math.cos(a)).scale(1);
      const base = new Vec3(X(H - 0.02 - i * 0.012), 0.002 * i, 0.0 + i * 0.03);
      feather(mb, base, dir, side, new Vec3(0, 1, 0), LEN[i], 0.07, 0.04, 0.035, EC.flight, EC.under2, EC.tipc);
    }
    return mb.build();
  }
  // 腳：原點在髖，預設往 -y 伸出；羽毛「褲子」+ 黃色腳 + 黑色利爪
  function egLeg() {
    const mb = MB();
    tube(mb, new Vec3(0, 0.02, 0), new Vec3(0, -0.1, 0.005), 0.042, 0.036, 10, (u) => (hash(Math.round(u * 10), 2, 9) < 0.3 ? EC.belly2 : EC.belly));
    tube(mb, new Vec3(0, -0.095, 0.005), new Vec3(0, -0.13, 0.0), 0.04, 0.02, 10, EC.belly2);
    tube(mb, new Vec3(0, -0.12, 0), new Vec3(0, -0.2, -0.004), 0.017, 0.015, 8, EC.foot);
    const F = new Vec3(0, -0.2, -0.004);
    const toes = [[-0.34, -1, 0.07], [0, -1, 0.08], [0.34, -1, 0.07], [0, 1, 0.055]];
    for (const [a, fz, L] of toes) {
      const d1 = new Vec3(Math.sin(a), -0.15, fz * Math.cos(a)).normalize();
      const j = F.clone().addScaled(d1, L * 0.55), e = j.clone().addScaled(new Vec3(d1.x, -0.6, d1.z).normalize(), L * 0.45);
      tube(mb, F, j, 0.011, 0.009, 6, EC.foot);
      tube(mb, j, e, 0.009, 0.007, 6, EC.foot);
      // 利爪：往下彎的黑色錐
      const c1 = e.clone().addScaled(new Vec3(d1.x * 0.6, -0.4, d1.z * 0.6).normalize(), 0.022);
      const c2 = c1.clone().addScaled(new Vec3(d1.x * 0.1, -1, d1.z * 0.1).normalize(), 0.02);
      tube(mb, e, c1, 0.007, 0.004, 6, EC.claw);
      tube(mb, c1, c2, 0.004, 0.0005, 6, EC.claw);
    }
    return mb.build();
  }
  // 巨鷹王灑出的發熱羽毛（干擾紅外線飛彈）：一根約 6 m 的大羽毛
  function featherBig() {
    const mb = MB();
    feather(mb, new Vec3(0, 0, -3), new Vec3(0, 0, 1), new Vec3(1, 0, 0), new Vec3(0, 1, 0), 6, 1.0, 1.3, 0.4, [0.62, 0.45, 0.25, 0.4], [0.5, 0.36, 0.2, 0.3], [0.2, 0.14, 0.09, 0.3]);
    return mb.build();
  }

  const MESHES = {
    crate, boulder,
    gi_torso: gTorso, gi_pelvis: gPelvis, gi_head: gHead,
    gi_uarm: () => gLimb(GIANT.uarm, 7, 6, 71),
    gi_farm: () => gLimb(GIANT.farm, 6, 6.5, 73, 9.5),
    gi_thigh: () => gLimb(GIANT.thigh, 9.5, 8, 81),
    gi_shin: gShin,
    sm_head: smHead,
    eg_body: egBody, eg_armR: () => egArm(1), eg_armL: () => egArm(-1), eg_handR: () => egHand(1), eg_handL: () => egHand(-1), eg_leg: egLeg,
    feather_big: featherBig
  };
  for (const k of Object.keys(BIRDS)) for (let f = 0; f < 5; f++) MESHES['bird_' + k + f] = ((kk, ff) => () => bird(kk, ff))(k, f);
  for (let i = 0; i < TENT.n; i++) MESHES['tseg' + i] = ((ii) => () => tSeg(ii))(i);

  FL.models3 = { MESHES, BIRDS, GIANT, TENT, EAGLE, tentR, hash };
})(window.FL);
