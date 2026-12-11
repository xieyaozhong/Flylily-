'use strict';
/* 程序化低多邊形模型（單位：公尺；機頭朝 -z） */
(function (FL) {
  const { Vec3 } = FL;

  class MeshBuilder {
    constructor() { this.v = []; }
    _push(p, n, c) { this.v.push(p.x, p.y, p.z, n.x, n.y, n.z, c[0], c[1], c[2], c[3] === undefined ? 0.2 : c[3]); }
    tri(a, b, c, col) {
      const n = Vec3.sub(b, a).cross(Vec3.sub(c, a)).normalize();
      this._push(a, n, col); this._push(b, n, col); this._push(c, n, col);
    }
    triN(a, b, c, na, nb, nc, col) { this._push(a, na, col); this._push(b, nb, col); this._push(c, nc, col); }
    quad(a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
    // 橢圓截面放樣。sections: [z, halfW, halfH, yOffset]；colFn(theta, z) 回傳顏色
    loft(sections, seg, colFn, opts = {}) {
      const rings = sections.map(([z, w, h, y, x = 0]) => {
        const pts = [], nrm = [];
        for (let i = 0; i <= seg; i++) {
          const th = (i / seg) * Math.PI * 2;
          const s = Math.sin(th), c = Math.cos(th);
          const pw = opts.square ? Math.sign(s) * Math.pow(Math.abs(s), 0.6) : s;
          const ph = opts.square ? Math.sign(c) * Math.pow(Math.abs(c), 0.6) : c;
          pts.push(new Vec3(x + w * pw, y + h * ph, z));
          nrm.push(new Vec3(s / Math.max(w, 1e-3), c / Math.max(h, 1e-3), 0).normalize());
        }
        return { pts, nrm, z };
      });
      for (let r = 0; r < rings.length - 1; r++) {
        const A = rings[r], B = rings[r + 1];
        for (let i = 0; i < seg; i++) {
          const th = ((i + 0.5) / seg) * Math.PI * 2;
          const col = colFn(th, (A.z + B.z) / 2);
          this.triN(A.pts[i], B.pts[i], B.pts[i + 1], A.nrm[i], B.nrm[i], B.nrm[i + 1], col);
          this.triN(A.pts[i], B.pts[i + 1], A.pts[i + 1], A.nrm[i], B.nrm[i + 1], A.nrm[i + 1], col);
        }
      }
      if (opts.capEnd) {
        const E = rings[rings.length - 1];
        const c = new Vec3(0, 0, 0); E.pts.forEach(p => c.add(p)); c.scale(1 / E.pts.length);
        const col = opts.capColor || colFn(0, E.z);
        for (let i = 0; i < seg; i++) this.tri(c, E.pts[i + 1], E.pts[i], col);
      }
    }
    // 翼面：root/tip = {x,y,z(前緣), c(弦長)}，t = 厚度比
    wing(root, tip, t, col, mirror = true, colBottom) {
      const prof = (s) => {
        const th = s.c * t;
        return [
          new Vec3(s.x, s.y, s.z),
          new Vec3(s.x, s.y + th * 0.5, s.z + s.c * 0.4),
          new Vec3(s.x, s.y, s.z + s.c),
          new Vec3(s.x, s.y - th * 0.5, s.z + s.c * 0.4)
        ];
      };
      const sides = mirror ? [1, -1] : [1];
      for (const sx of sides) {
        const m = (p) => new Vec3(p.x * sx, p.y, p.z);
        const R = prof(root).map(m), T = prof(tip).map(m);
        const add = (a, b, c, d, cl) => { if (sx > 0) this.quad(a, b, c, d, cl); else this.quad(a, d, c, b, cl); };
        add(R[0], T[0], T[1], R[1], col);
        add(R[1], T[1], T[2], R[2], col);
        add(R[2], T[2], T[3], R[3], colBottom || col);
        add(R[3], T[3], T[0], R[0], colBottom || col);
        // 翼尖封口
        if (sx > 0) { this.tri(T[0], T[3], T[2], col); this.tri(T[0], T[2], T[1], col); }
        else { this.tri(T[0], T[2], T[3], col); this.tri(T[0], T[1], T[2], col); }
      }
    }
    box(cx, cy, cz, sx, sy, sz, col, colTop) {
      const x0 = cx - sx, x1 = cx + sx, y0 = cy - sy, y1 = cy + sy, z0 = cz - sz, z1 = cz + sz;
      const P = (x, y, z) => new Vec3(x, y, z);
      this.quad(P(x0, y1, z0), P(x0, y1, z1), P(x1, y1, z1), P(x1, y1, z0), colTop || col);
      this.quad(P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1), col);
      this.quad(P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1), col);
      this.quad(P(x0, y0, z0), P(x0, y1, z0), P(x1, y1, z0), P(x1, y0, z0), col);
      this.quad(P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1), col);
      this.quad(P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0), col);
    }
    build() { return new Float32Array(this.v); }
  }

  /* ---------- 共用細節（借鑑成熟飛行遊戲的材質分區原則，程序化實現） ---------- */
  const NAV_R = [1.9, 0.14, 0.10, 1.0], NAV_G = [0.12, 1.7, 0.38, 1.0], NAV_W = [1.7, 1.7, 1.6, 1.0];
  // 航行燈：右翼綠、左翼紅、尾白（顏色 >1 讓它在日光下也醒目）
  function navLights(mb, tipX, tipY, tipZ, tailY, tailZ) {
    mb.box(tipX, tipY, tipZ, 0.09, 0.07, 0.22, NAV_G);
    mb.box(-tipX, tipY, tipZ, 0.09, 0.07, 0.22, NAV_R);
    if (tailZ !== undefined) mb.box(0, tailY, tailZ, 0.07, 0.07, 0.10, NAV_W);
  }
  // 噴嘴花瓣（turkey feathers）：沿圓周交替深淺金屬色
  function petals(seg, a, b) {
    return (th) => (Math.floor(th / (Math.PI * 2) * seg) % 2 ? a : b);
  }
  // 座艙罩框：略大於罩體的短 loft 環帶（消光深色）
  function canopyFrame(mb, z, w, h, y) {
    mb.loft([[z - 0.07, w, h, y], [z + 0.07, w, h, y]], 16, () => [0.16, 0.17, 0.18, 0.35]);
  }

  /* ---------- F-16C ---------- */
  function f16() {
    const mb = new MeshBuilder();
    const light = [0.60, 0.63, 0.66, 0.25], dark = [0.47, 0.50, 0.54, 0.25];
    const radome = [0.52, 0.53, 0.53, 0.35];
    const antiGlare = [0.30, 0.32, 0.34, 0.15];
    // 迷彩改柔和過渡（取代硬邊色塊）；機鼻上方加防眩板
    const camo = (th, z) => {
      if (z < -6.0) return radome;
      if (z < -3.2 && Math.cos(th) > 0.72) return antiGlare;
      const k = 0.5 + 0.5 * Math.tanh((Math.cos(th) - 0.18 + Math.sin(z * 0.55) * 0.10) * 3.2);
      return [light[0] + (dark[0] - light[0]) * k, light[1] + (dark[1] - light[1]) * k, light[2] + (dark[2] - light[2]) * k, 0.25];
    };
    mb.loft([
      [-7.9, 0.02, 0.02, 0.05], [-7.4, 0.14, 0.15, 0.06], [-6.7, 0.32, 0.34, 0.08], [-6.0, 0.46, 0.48, 0.12],
      [-5.0, 0.58, 0.62, 0.16], [-4.0, 0.66, 0.72, 0.17], [-3.0, 0.78, 0.76, 0.10], [-1.8, 0.92, 0.78, 0.02],
      [-0.5, 0.98, 0.80, 0.0], [1.5, 0.98, 0.82, 0.0], [3.5, 0.92, 0.80, 0.0], [5.2, 0.76, 0.70, 0.02],
      [6.4, 0.58, 0.58, 0.05], [7.1, 0.50, 0.50, 0.05]
    ], 20, camo);
    // 機鼻空速管
    mb.loft([[-8.55, 0.012, 0.012, 0.05], [-7.85, 0.03, 0.03, 0.05]], 6, () => [0.35, 0.35, 0.36, 0.6]);
    // 進氣道（機腹）
    mb.loft([
      [-3.3, 0.50, 0.30, -0.78], [-2.6, 0.56, 0.42, -0.80], [-1.0, 0.56, 0.44, -0.72], [1.5, 0.50, 0.40, -0.60], [3.0, 0.4, 0.3, -0.45]
    ], 12, () => light, { square: true });
    // 進氣唇口（亮金屬邊）+ 內部風扇面（深色漸層 + 中央錐）
    mb.loft([[-3.36, 0.52, 0.32, -0.78], [-3.28, 0.50, 0.30, -0.78]], 12, () => [0.72, 0.74, 0.76, 0.7], { square: true });
    mb.loft([[-3.30, 0.47, 0.27, -0.78], [-2.95, 0.44, 0.25, -0.78]], 12,
      (th, z) => (z < -3.12 ? [0.10, 0.10, 0.11, 0.3] : [0.04, 0.04, 0.05, 0.1]), { square: true, capEnd: true, capColor: [0.08, 0.08, 0.09, 0.4] });
    mb.loft([[-3.02, 0.10, 0.10, -0.78], [-2.88, 0.02, 0.02, -0.78]], 8, () => [0.30, 0.30, 0.32, 0.6]);
    // 座艙罩（金色鍍膜：上方偏金、下緣偏深，gloss=1 走強 Fresnel）
    mb.loft([
      [-5.6, 0.05, 0.05, 0.62], [-5.1, 0.30, 0.30, 0.68], [-4.3, 0.40, 0.44, 0.74], [-3.4, 0.40, 0.44, 0.70],
      [-2.4, 0.32, 0.34, 0.62], [-1.5, 0.12, 0.14, 0.55]
    ], 16, (th) => {
      const c = Math.cos(th);
      if (c <= -0.2) return dark;
      const k = 0.5 + 0.5 * c;
      return [0.14 + 0.16 * k, 0.13 + 0.12 * k, 0.09 + 0.03 * k, 1.0];
    });
    canopyFrame(mb, -5.05, 0.325, 0.325, 0.68);
    canopyFrame(mb, -2.05, 0.30, 0.315, 0.60);
    // 背脊
    mb.loft([[-1.6, 0.28, 0.20, 0.62], [0.5, 0.42, 0.26, 0.66], [3.2, 0.36, 0.22, 0.62], [5.0, 0.2, 0.15, 0.55]], 8, () => dark);
    // 噴嘴（花瓣交替色 + 內部暗紅餘熱面）
    mb.loft([[7.0, 0.52, 0.52, 0.05], [7.6, 0.46, 0.46, 0.05], [7.9, 0.42, 0.42, 0.05]], 18,
      petals(18, [0.36, 0.33, 0.30, 0.65], [0.24, 0.22, 0.20, 0.5]),
      { capEnd: true, capColor: [0.16, 0.07, 0.05, 0.2] });
    mb.loft([[7.88, 0.20, 0.20, 0.05], [7.98, 0.03, 0.03, 0.05]], 10, () => [0.28, 0.24, 0.22, 0.6]);
    // 主翼
    mb.wing({ x: 0.85, y: 0.0, z: -1.4, c: 4.6 }, { x: 4.75, y: 0.0, z: 1.85, c: 1.05 }, 0.045, dark, true, light);
    // 翼面控制面鉸鏈線（襟副翼）+ 翼根防滑走道
    for (const sx of [1, -1]) {
      mb.box(sx * 2.9, 0.055, 2.02, 1.75, 0.012, 0.035, [0.28, 0.30, 0.33, 0.2]);
      mb.box(sx * 1.25, 0.075, 0.4, 0.38, 0.012, 1.15, [0.34, 0.36, 0.38, 0.15]);
      // 翼下掛架（對齊 stations 位置，讓掛載看起來有連接）
      mb.box(sx * 3.85, -0.20, 1.2, 0.07, 0.16, 0.85, light);
      mb.box(sx * 2.55, -0.28, 0.6, 0.07, 0.18, 0.95, light);
      mb.box(sx * 1.6, -0.42, 0.3, 0.07, 0.20, 1.0, light);
    }
    // 邊條 (LEX)
    mb.wing({ x: 0.70, y: 0.05, z: -4.6, c: 3.4 }, { x: 1.05, y: 0.02, z: -1.6, c: 0.8 }, 0.03, dark, true, light);
    // 水平尾翼（下反角）
    mb.wing({ x: 0.75, y: 0.0, z: 4.6, c: 2.6 }, { x: 3.05, y: -0.38, z: 6.3, c: 1.0 }, 0.05, dark, true, light);
    // 垂直尾翼（單次產生，cull 關閉故雙面可見；舊版重複產生會 z-fighting）
    mb.wing({ x: 0.0, y: 0.60, z: 2.7, c: 3.9 }, { x: 0.0, y: 4.1, z: 5.6, c: 1.3 }, 0.05, dark, false);
    // 垂尾色帶 + 方向舵鉸鏈線（兩側）
    for (const sx of [1, -1]) {
      mb.box(sx * 0.10, 3.55, 5.55, 0.02, 0.30, 0.85, [0.55, 0.16, 0.14, 0.3]);
      mb.box(sx * 0.10, 2.2, 5.95, 0.02, 1.45, 0.035, [0.28, 0.30, 0.33, 0.2]);
    }
    // 腹鰭
    mb.wing({ x: 0.55, y: -0.70, z: 3.3, c: 1.6 }, { x: 0.85, y: -1.30, z: 3.8, c: 0.9 }, 0.04, light, true);
    // 翼尖飛彈軌（左右對稱，舊版只有右邊）
    mb.box(4.85, 0.0, 1.6, 0.06, 0.06, 1.4, light);
    mb.box(-4.85, 0.0, 1.6, 0.06, 0.06, 1.4, light);
    navLights(mb, 4.92, 0.02, 2.35, 0.05, 7.95);
    return mb.build();
  }

  /* ---------- Su-27 ---------- */
  function su27() {
    const mb = new MeshBuilder();
    const c1 = [0.63, 0.71, 0.79, 0.25], c2 = [0.42, 0.53, 0.66, 0.25], belly = [0.72, 0.76, 0.80, 0.25];
    const radome = [0.82, 0.84, 0.84, 0.3];
    const camo = (th, z) => (Math.cos(th) < -0.3 ? belly : (Math.sin(z * 0.9 + th * 2) > 0.2 ? c2 : c1));
    mb.loft([
      [-11.2, 0.02, 0.02, 0.2], [-10.4, 0.25, 0.26, 0.22], [-9.2, 0.52, 0.54, 0.28], [-7.8, 0.70, 0.74, 0.36],
      [-6.4, 0.82, 0.84, 0.40], [-5.0, 0.92, 0.82, 0.32], [-3.0, 1.10, 0.72, 0.22], [0.0, 1.25, 0.62, 0.18],
      [3.0, 1.15, 0.55, 0.15], [6.0, 0.8, 0.45, 0.15], [8.5, 0.5, 0.35, 0.18], [10.0, 0.25, 0.2, 0.2]
    ], 20, (th, z) => (z < -8.6 ? radome : camo(th, z)));
    mb.loft([
      [-7.2, 0.05, 0.05, 0.98], [-6.6, 0.34, 0.32, 1.06], [-5.6, 0.42, 0.46, 1.12], [-4.4, 0.40, 0.42, 1.06],
      [-3.0, 0.30, 0.28, 0.92], [-1.5, 0.12, 0.10, 0.82]
    ], 16, (th) => (Math.cos(th) > -0.2 ? [0.13, 0.17, 0.22, 1.0] : c1));
    canopyFrame(mb, -6.55, 0.36, 0.34, 1.06);
    canopyFrame(mb, -3.6, 0.36, 0.34, 0.98);
    // 發動機艙（左右）
    for (const sx of [-1, 1]) {
      mb.loft([
        [-3.4, 0.62, 0.55, -0.55, 1.45 * sx], [-2.0, 0.72, 0.68, -0.52, 1.45 * sx], [2.0, 0.72, 0.68, -0.40, 1.5 * sx],
        [6.5, 0.62, 0.62, -0.25, 1.5 * sx], [9.6, 0.56, 0.56, -0.2, 1.5 * sx]
      ], 16, (th, z) => camo(th, z));
      mb.loft([[9.5, 0.56, 0.56, -0.2, 1.5 * sx], [10.4, 0.5, 0.5, -0.2, 1.5 * sx]], 16,
        petals(16, [0.38, 0.35, 0.32, 0.65], [0.25, 0.23, 0.21, 0.5]),
        { capEnd: true, capColor: [0.16, 0.07, 0.05, 0.2] });
      mb.loft([[-3.48, 0.60, 0.52, -0.55, 1.45 * sx], [-3.40, 0.58, 0.50, -0.55, 1.45 * sx]], 12, () => [0.74, 0.78, 0.82, 0.7], { square: true });
      mb.loft([[-3.42, 0.58, 0.5, -0.55, 1.45 * sx], [-3.2, 0.58, 0.5, -0.55, 1.45 * sx]], 12, () => [0.05, 0.05, 0.05, 0.1], { square: true });
      // 雙垂尾
      const vt = { x: 1.85 * sx, y: 0.45, z: 4.4, c: 4.0 }, vtt = { x: 2.15 * sx, y: 4.2, z: 7.7, c: 1.5 };
      mb.wing(vt, vtt, 0.05, c2, false);
      mb.box(vtt.x + 0.10 * sx, 3.6, 8.05, 0.02, 0.34, 0.9, [0.30, 0.45, 0.68, 0.3]);
    }
    mb.wing({ x: 1.6, y: 0.1, z: -3.2, c: 7.0 }, { x: 7.35, y: -0.15, z: 3.6, c: 1.8 }, 0.04, c1, true, belly);
    mb.wing({ x: 1.0, y: 0.25, z: -7.2, c: 4.5 }, { x: 1.7, y: 0.15, z: -3.2, c: 1.0 }, 0.03, c1, true, belly);
    mb.wing({ x: 2.0, y: -0.2, z: 6.6, c: 3.4 }, { x: 4.9, y: -0.3, z: 9.0, c: 1.3 }, 0.05, c2, true, belly);
    mb.box(7.45, -0.15, 3.4, 0.07, 0.07, 1.6, c1);
    mb.box(-7.45, -0.15, 3.4, 0.07, 0.07, 1.6, c1);
    for (const sx of [1, -1]) { // 翼下掛架
      mb.box(sx * 5.1, -0.30, 1.6, 0.08, 0.18, 1.0, c1);
      mb.box(sx * 3.4, -0.38, 0.4, 0.08, 0.20, 1.1, c1);
    }
    navLights(mb, 7.45, -0.13, 4.15, 0.2, 10.05);
    return mb.build();
  }

  /* ---------- MiG-29 ---------- */
  function mig29() {
    const mb = new MeshBuilder();
    const g1 = [0.58, 0.62, 0.62, 0.25], g2 = [0.44, 0.50, 0.52, 0.25], belly = [0.70, 0.72, 0.74, 0.25];
    const camo = (th, z) => (Math.cos(th) < -0.3 ? belly : (Math.sin(z * 1.3 - th * 3) > 0.3 ? g2 : g1));
    mb.loft([
      [-9.0, 0.02, 0.02, 0.15], [-8.3, 0.24, 0.25, 0.18], [-7.2, 0.48, 0.50, 0.24], [-5.8, 0.64, 0.68, 0.30],
      [-4.4, 0.72, 0.72, 0.28], [-2.6, 0.95, 0.62, 0.18], [0.0, 1.05, 0.55, 0.12], [3.0, 0.95, 0.48, 0.1],
      [6.0, 0.6, 0.38, 0.12], [7.6, 0.3, 0.2, 0.15]
    ], 20, (th, z) => (z < -7.4 ? [0.80, 0.82, 0.80, 0.3] : camo(th, z)));
    mb.loft([
      [-5.8, 0.05, 0.05, 0.86], [-5.2, 0.32, 0.3, 0.92], [-4.2, 0.38, 0.42, 0.98], [-3.2, 0.36, 0.38, 0.92],
      [-2.0, 0.24, 0.22, 0.80], [-0.8, 0.1, 0.08, 0.7]
    ], 16, (th) => (Math.cos(th) > -0.2 ? [0.13, 0.17, 0.20, 1.0] : g1));
    canopyFrame(mb, -5.15, 0.34, 0.32, 0.92);
    canopyFrame(mb, -2.6, 0.32, 0.30, 0.86);
    for (const sx of [-1, 1]) {
      mb.loft([
        [-3.0, 0.55, 0.5, -0.5, 1.2 * sx], [-1.6, 0.62, 0.6, -0.48, 1.22 * sx], [2.0, 0.6, 0.58, -0.35, 1.25 * sx],
        [5.8, 0.52, 0.52, -0.2, 1.25 * sx], [7.6, 0.48, 0.48, -0.18, 1.25 * sx]
      ], 16, (th, z) => camo(th, z));
      mb.loft([[7.5, 0.48, 0.48, -0.18, 1.25 * sx], [8.2, 0.44, 0.44, -0.18, 1.25 * sx]], 16,
        petals(16, [0.38, 0.35, 0.32, 0.65], [0.25, 0.23, 0.21, 0.5]),
        { capEnd: true, capColor: [0.16, 0.07, 0.05, 0.2] });
      mb.loft([[-3.08, 0.54, 0.48, -0.5, 1.2 * sx], [-3.00, 0.52, 0.46, -0.5, 1.2 * sx]], 12, () => [0.72, 0.74, 0.74, 0.7], { square: true });
      mb.loft([[-3.02, 0.52, 0.46, -0.5, 1.2 * sx], [-2.8, 0.52, 0.46, -0.5, 1.2 * sx]], 12, () => [0.05, 0.05, 0.05, 0.1], { square: true });
      const a = { x: 1.6 * sx, y: 0.4, z: 3.2, c: 3.4 }, b = { x: 2.0 * sx, y: 3.6, z: 6.0, c: 1.2 };
      mb.wing(a, b, 0.05, g2, false);
    }
    mb.wing({ x: 1.4, y: 0.05, z: -2.2, c: 5.6 }, { x: 5.7, y: -0.1, z: 2.6, c: 1.6 }, 0.045, g1, true, belly);
    mb.wing({ x: 0.9, y: 0.2, z: -5.6, c: 3.6 }, { x: 1.5, y: 0.1, z: -2.2, c: 0.9 }, 0.03, g1, true, belly);
    mb.wing({ x: 1.8, y: -0.15, z: 5.2, c: 2.8 }, { x: 3.9, y: -0.25, z: 7.0, c: 1.1 }, 0.05, g2, true, belly);
    for (const sx of [1, -1]) {
      mb.box(sx * 4.0, -0.30, 1.0, 0.08, 0.18, 1.0, g1);
      mb.box(sx * 2.8, -0.35, 0.3, 0.08, 0.20, 1.1, g1);
      mb.box(sx * 5.55, -0.25, 2.2, 0.06, 0.06, 1.3, g1);
    }
    navLights(mb, 5.72, -0.22, 2.75, 0.15, 7.65);
    return mb.build();
  }

  /* ---------- 飛彈 ---------- */
  function missile(len, dia, finSpan, color) {
    const mb = new MeshBuilder();
    const r = dia / 2, body = color || [0.88, 0.88, 0.86, 0.4], fin = [0.62, 0.64, 0.66, 0.3];
    // 導引頭玻璃 + 彈體色帶（黃/棕標示帶為成熟飛彈建模的常見識別細節）
    mb.loft([
      [-len / 2, 0.005, 0.005, 0], [-len / 2 + dia * 1.2, r * 0.75, r * 0.75, 0], [-len / 2 + dia * 2.5, r, r, 0],
      [-len * 0.18, r, r, 0], [-len * 0.18 + dia * 0.55, r * 1.01, r * 1.01, 0], [len * 0.28, r, r, 0],
      [len * 0.28 + dia * 0.55, r * 1.01, r * 1.01, 0], [len / 2, r, r, 0]
    ], 12, (th, z) => {
      if (z < -len / 2 + dia * 1.0) return [0.16, 0.20, 0.26, 1.0];
      if (z > -len * 0.18 && z < -len * 0.18 + dia * 0.55) return [0.85, 0.68, 0.16, 0.4];
      if (z > len * 0.28 && z < len * 0.28 + dia * 0.55) return [0.45, 0.30, 0.18, 0.4];
      return body;
    }, { capEnd: true, capColor: [0.2, 0.2, 0.2, 0.2] });
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2 + Math.PI / 4;
      const dx = Math.cos(a), dy = Math.sin(a);
      const fmb = (s, z, c) => ({ x: dx * s, y: dy * s, z, c });
      // 用小三角片模擬鰭
      const p0 = new Vec3(dx * r, dy * r, len / 2 - 0.45), p1 = new Vec3(dx * r, dy * r, len / 2 - 0.02);
      const p2 = new Vec3(dx * (r + finSpan), dy * (r + finSpan), len / 2 - 0.06);
      mb.tri(p0, p1, p2, fin); mb.tri(p0, p2, p1, fin);
      const q0 = new Vec3(dx * r, dy * r, -len / 2 + dia * 3), q1 = new Vec3(dx * r, dy * r, -len / 2 + dia * 3 + 0.25);
      const q2 = new Vec3(dx * (r + finSpan * 0.6), dy * (r + finSpan * 0.6), -len / 2 + dia * 3 + 0.18);
      mb.tri(q0, q1, q2, fin); mb.tri(q0, q2, q1, fin);
      void fmb;
    }
    return mb.build();
  }

  /* ---------- 後燃器火焰（加法混合） ---------- */
  function flame() {
    const mb = new MeshBuilder();
    const seg = 16;
    const layers = [
      { len: 1.0, r: 0.95, c0: [1.0, 0.55, 0.18, 0.50], c1: [0.9, 0.25, 0.05, 0.0] },
      { len: 0.78, r: 0.78, c0: [1.0, 0.76, 0.38, 0.58], c1: [1.0, 0.45, 0.12, 0.0] },
      { len: 0.52, r: 0.58, c0: [0.80, 0.82, 1.0, 0.60], c1: [0.65, 0.60, 1.0, 0.0] },
      { len: 0.30, r: 0.38, c0: [0.95, 0.97, 1.0, 0.65], c1: [0.80, 0.85, 1.0, 0.0] }
    ];
    for (const L of layers) {
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const b0 = new Vec3(Math.cos(a0) * L.r, Math.sin(a0) * L.r, 0);
        const b1 = new Vec3(Math.cos(a1) * L.r, Math.sin(a1) * L.r, 0);
        const tip = new Vec3(0, 0, L.len);
        const n0 = new Vec3(Math.cos(a0), Math.sin(a0), 0.2).normalize();
        const n1 = new Vec3(Math.cos(a1), Math.sin(a1), 0.2).normalize();
        mb._push(b0, n0, L.c0); mb._push(b1, n1, L.c0); mb._push(tip, new Vec3(0, 0, 1), L.c1);
      }
    }
    // shock diamonds：尾焰內的馬赫盤亮節（成熟飛行遊戲的後燃器標誌性細節）
    for (let d = 0; d < 3; d++) {
      const z0 = 0.16 + d * 0.20, rr = 0.34 - d * 0.07;
      const c = [0.75, 0.85, 1.0, 0.50 - d * 0.12];
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const n0 = new Vec3(Math.cos(a0), Math.sin(a0), 0), n1 = new Vec3(Math.cos(a1), Math.sin(a1), 0);
        mb._push(new Vec3(0, 0, z0 - 0.07), n0, [c[0], c[1], c[2], 0]);
        mb._push(new Vec3(Math.cos(a1) * rr, Math.sin(a1) * rr, z0), n1, c);
        mb._push(new Vec3(Math.cos(a0) * rr, Math.sin(a0) * rr, z0), n0, c);
        mb._push(new Vec3(Math.cos(a0) * rr, Math.sin(a0) * rr, z0), n0, c);
        mb._push(new Vec3(Math.cos(a1) * rr, Math.sin(a1) * rr, z0), n1, c);
        mb._push(new Vec3(0, 0, z0 + 0.09), n0, [c[0], c[1], c[2], 0]);
      }
    }
    return mb.build();
  }

  /* ---------- 機場建築 ---------- */
  function airportBuildings() {
    const mb = new MeshBuilder();
    const wall = [0.62, 0.60, 0.55, 0.1], roof = [0.36, 0.38, 0.38, 0.3], door = [0.30, 0.32, 0.30, 0.2];
    // 機庫
    for (let i = 0; i < 4; i++) {
      const z = -300 + i * 75;
      mb.box(505, 9, z, 28, 9, 30, wall, roof);
      mb.box(476.8, 7, z, 0.4, 7, 26, door);
      // 弧頂
      for (let k = 0; k < 6; k++) {
        const a0 = Math.PI * k / 6, a1 = Math.PI * (k + 1) / 6;
        const R = 28, cy = 18;
        const p = (a, zz) => new Vec3(505 + Math.cos(a) * R, cy + Math.sin(a) * 5, zz);
        mb.quad(p(a0, z - 30), p(a1, z - 30), p(a1, z + 30), p(a0, z + 30), roof);
      }
    }
    // 塔台
    mb.box(300, 14, 230, 5, 14, 5, wall, wall);
    mb.box(300, 30, 230, 7.5, 2.4, 7.5, [0.15, 0.2, 0.25, 1.0], roof);
    mb.box(300, 32.8, 230, 8.2, 0.4, 8.2, roof);
    // 航站 / 營舍
    mb.box(380, 6, 230, 50, 6, 18, [0.70, 0.68, 0.62, 0.1], [0.45, 0.45, 0.45, 0.2]);
    // 油槽
    for (let i = 0; i < 3; i++) {
      const cx = 600 + i * 28, cz = 120;
      const seg = 12, R = 10, H = 12;
      for (let k = 0; k < seg; k++) {
        const a0 = k / seg * Math.PI * 2, a1 = (k + 1) / seg * Math.PI * 2;
        const p = (a, y) => new Vec3(cx + Math.cos(a) * R, y, cz + Math.sin(a) * R);
        mb.quad(p(a0, 0), p(a1, 0), p(a1, H), p(a0, H), [0.82, 0.82, 0.8, 0.3]);
        mb.tri(new Vec3(cx, H + 1.5, cz), p(a1, H), p(a0, H), [0.7, 0.7, 0.7, 0.3]);
      }
    }
    // 掩體
    for (let i = 0; i < 3; i++) {
      const z = 700 + i * 110, x = 330;
      const R = 14;
      for (let k = 0; k < 8; k++) {
        const a0 = Math.PI * k / 8, a1 = Math.PI * (k + 1) / 8;
        const p = (a, zz) => new Vec3(x + Math.cos(a) * R, Math.sin(a) * 9, zz);
        mb.quad(p(a0, z - 18), p(a1, z - 18), p(a1, z + 18), p(a0, z + 18), [0.5, 0.5, 0.45, 0.1]);
      }
    }
    return mb.build();
  }

  FL.models = { MeshBuilder, f16, su27, mig29, missile, flame, airportBuildings, navLights, petals, canopyFrame };
})(window.FL);
