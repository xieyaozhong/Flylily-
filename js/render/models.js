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

  /* ---------- F-16C ---------- */
  function f16() {
    const mb = new MeshBuilder();
    const light = [0.60, 0.63, 0.66, 0.25], dark = [0.47, 0.50, 0.54, 0.25];
    const radome = [0.52, 0.53, 0.53, 0.35];
    const camo = (th) => (Math.cos(th) > 0.25 ? dark : light);
    mb.loft([
      [-7.9, 0.02, 0.02, 0.05], [-7.4, 0.14, 0.15, 0.06], [-6.7, 0.32, 0.34, 0.08], [-6.0, 0.46, 0.48, 0.12],
      [-5.0, 0.58, 0.62, 0.16], [-4.0, 0.66, 0.72, 0.17], [-3.0, 0.78, 0.76, 0.10], [-1.8, 0.92, 0.78, 0.02],
      [-0.5, 0.98, 0.80, 0.0], [1.5, 0.98, 0.82, 0.0], [3.5, 0.92, 0.80, 0.0], [5.2, 0.76, 0.70, 0.02],
      [6.4, 0.58, 0.58, 0.05], [7.1, 0.50, 0.50, 0.05]
    ], 14, (th, z) => (z < -6.0 ? radome : camo(th)));
    // 進氣道（機腹）
    mb.loft([
      [-3.3, 0.50, 0.30, -0.78], [-2.6, 0.56, 0.42, -0.80], [-1.0, 0.56, 0.44, -0.72], [1.5, 0.50, 0.40, -0.60], [3.0, 0.4, 0.3, -0.45]
    ], 10, () => light, { square: true });
    // 進氣口黑色
    mb.loft([[-3.31, 0.47, 0.27, -0.78], [-3.0, 0.47, 0.27, -0.78]], 10, () => [0.05, 0.05, 0.06, 0.1], { square: true });
    // 座艙罩
    mb.loft([
      [-5.6, 0.05, 0.05, 0.62], [-5.1, 0.30, 0.30, 0.68], [-4.3, 0.40, 0.44, 0.74], [-3.4, 0.40, 0.44, 0.70],
      [-2.4, 0.32, 0.34, 0.62], [-1.5, 0.12, 0.14, 0.55]
    ], 12, (th) => (Math.cos(th) > -0.2 ? [0.20, 0.18, 0.10, 1.0] : dark));
    // 背脊
    mb.loft([[-1.6, 0.28, 0.20, 0.62], [0.5, 0.42, 0.26, 0.66], [3.2, 0.36, 0.22, 0.62], [5.0, 0.2, 0.15, 0.55]], 8, () => dark);
    // 噴嘴
    mb.loft([[7.0, 0.52, 0.52, 0.05], [7.6, 0.46, 0.46, 0.05], [7.9, 0.42, 0.42, 0.05]], 14,
      () => [0.30, 0.28, 0.26, 0.5], { capEnd: true, capColor: [0.06, 0.05, 0.05, 0.1] });
    // 主翼
    mb.wing({ x: 0.85, y: 0.0, z: -1.4, c: 4.6 }, { x: 4.75, y: 0.0, z: 1.85, c: 1.05 }, 0.045, dark, true, light);
    // 邊條 (LEX)
    mb.wing({ x: 0.70, y: 0.05, z: -4.6, c: 3.4 }, { x: 1.05, y: 0.02, z: -1.6, c: 0.8 }, 0.03, dark, true, light);
    // 水平尾翼（下反角）
    mb.wing({ x: 0.75, y: 0.0, z: 4.6, c: 2.6 }, { x: 3.05, y: -0.38, z: 6.3, c: 1.0 }, 0.05, dark, true, light);
    // 垂直尾翼
    mb.wing({ x: 0.0, y: 0.60, z: 2.7, c: 3.9 }, { x: 0.0, y: 4.1, z: 5.6, c: 1.3 }, 0.05, dark, false);
    mb.wing({ x: 0.0, y: 0.60, z: 2.7, c: 3.9 }, { x: 0.0, y: 4.1, z: 5.6, c: 1.3 }, 0.05, dark, false);
    // 調整垂尾為雙面：上面已產生；再加腹鰭
    mb.wing({ x: 0.55, y: -0.70, z: 3.3, c: 1.6 }, { x: 0.85, y: -1.30, z: 3.8, c: 0.9 }, 0.04, light, true);
    // 翼尖飛彈軌
    mb.box(4.85, 0.0, 1.6, 0.06, 0.06, 1.4, light);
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
    ], 14, (th, z) => (z < -8.6 ? radome : camo(th, z)));
    mb.loft([
      [-7.2, 0.05, 0.05, 0.98], [-6.6, 0.34, 0.32, 1.06], [-5.6, 0.42, 0.46, 1.12], [-4.4, 0.40, 0.42, 1.06],
      [-3.0, 0.30, 0.28, 0.92], [-1.5, 0.12, 0.10, 0.82]
    ], 12, (th) => (Math.cos(th) > -0.2 ? [0.16, 0.18, 0.2, 1.0] : c1));
    // 發動機艙（左右）
    for (const sx of [-1, 1]) {
      mb.loft([
        [-3.4, 0.62, 0.55, -0.55, 1.45 * sx], [-2.0, 0.72, 0.68, -0.52, 1.45 * sx], [2.0, 0.72, 0.68, -0.40, 1.5 * sx],
        [6.5, 0.62, 0.62, -0.25, 1.5 * sx], [9.6, 0.56, 0.56, -0.2, 1.5 * sx]
      ], 12, (th, z) => camo(th, z));
      mb.loft([[9.5, 0.56, 0.56, -0.2, 1.5 * sx], [10.4, 0.5, 0.5, -0.2, 1.5 * sx]], 12, () => [0.32, 0.30, 0.28, 0.5],
        { capEnd: true, capColor: [0.06, 0.05, 0.05, 0.1] });
      mb.loft([[-3.42, 0.58, 0.5, -0.55, 1.45 * sx], [-3.2, 0.58, 0.5, -0.55, 1.45 * sx]], 12, () => [0.05, 0.05, 0.05, 0.1], { square: true });
      // 雙垂尾
      const vt = { x: 1.85 * sx, y: 0.45, z: 4.4, c: 4.0 }, vtt = { x: 2.15 * sx, y: 4.2, z: 7.7, c: 1.5 };
      mb.wing(vt, vtt, 0.05, c2, false);
      mb.wing({ x: vt.x, y: vt.y, z: vt.z, c: vt.c }, { x: vtt.x, y: vtt.y, z: vtt.z, c: vtt.c }, 0.05, c2, false);
    }
    mb.wing({ x: 1.6, y: 0.1, z: -3.2, c: 7.0 }, { x: 7.35, y: -0.15, z: 3.6, c: 1.8 }, 0.04, c1, true, belly);
    mb.wing({ x: 1.0, y: 0.25, z: -7.2, c: 4.5 }, { x: 1.7, y: 0.15, z: -3.2, c: 1.0 }, 0.03, c1, true, belly);
    mb.wing({ x: 2.0, y: -0.2, z: 6.6, c: 3.4 }, { x: 4.9, y: -0.3, z: 9.0, c: 1.3 }, 0.05, c2, true, belly);
    mb.box(7.45, -0.15, 3.4, 0.07, 0.07, 1.6, c1);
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
    ], 14, (th, z) => (z < -7.4 ? [0.80, 0.82, 0.80, 0.3] : camo(th, z)));
    mb.loft([
      [-5.8, 0.05, 0.05, 0.86], [-5.2, 0.32, 0.3, 0.92], [-4.2, 0.38, 0.42, 0.98], [-3.2, 0.36, 0.38, 0.92],
      [-2.0, 0.24, 0.22, 0.80], [-0.8, 0.1, 0.08, 0.7]
    ], 12, (th) => (Math.cos(th) > -0.2 ? [0.16, 0.18, 0.2, 1.0] : g1));
    for (const sx of [-1, 1]) {
      mb.loft([
        [-3.0, 0.55, 0.5, -0.5, 1.2 * sx], [-1.6, 0.62, 0.6, -0.48, 1.22 * sx], [2.0, 0.6, 0.58, -0.35, 1.25 * sx],
        [5.8, 0.52, 0.52, -0.2, 1.25 * sx], [7.6, 0.48, 0.48, -0.18, 1.25 * sx]
      ], 12, (th, z) => camo(th, z));
      mb.loft([[7.5, 0.48, 0.48, -0.18, 1.25 * sx], [8.2, 0.44, 0.44, -0.18, 1.25 * sx]], 12, () => [0.32, 0.30, 0.28, 0.5],
        { capEnd: true, capColor: [0.06, 0.05, 0.05, 0.1] });
      mb.loft([[-3.02, 0.52, 0.46, -0.5, 1.2 * sx], [-2.8, 0.52, 0.46, -0.5, 1.2 * sx]], 12, () => [0.05, 0.05, 0.05, 0.1], { square: true });
      const a = { x: 1.6 * sx, y: 0.4, z: 3.2, c: 3.4 }, b = { x: 2.0 * sx, y: 3.6, z: 6.0, c: 1.2 };
      mb.wing(a, b, 0.05, g2, false);
    }
    mb.wing({ x: 1.4, y: 0.05, z: -2.2, c: 5.6 }, { x: 5.7, y: -0.1, z: 2.6, c: 1.6 }, 0.045, g1, true, belly);
    mb.wing({ x: 0.9, y: 0.2, z: -5.6, c: 3.6 }, { x: 1.5, y: 0.1, z: -2.2, c: 0.9 }, 0.03, g1, true, belly);
    mb.wing({ x: 1.8, y: -0.15, z: 5.2, c: 2.8 }, { x: 3.9, y: -0.25, z: 7.0, c: 1.1 }, 0.05, g2, true, belly);
    return mb.build();
  }

  /* ---------- 飛彈 ---------- */
  function missile(len, dia, finSpan, color) {
    const mb = new MeshBuilder();
    const r = dia / 2, body = color || [0.88, 0.88, 0.86, 0.4], fin = [0.62, 0.64, 0.66, 0.3];
    mb.loft([
      [-len / 2, 0.005, 0.005, 0], [-len / 2 + dia * 1.2, r * 0.75, r * 0.75, 0], [-len / 2 + dia * 2.5, r, r, 0], [len / 2, r, r, 0]
    ], 8, (th, z) => (z < -len / 2 + dia * 1.0 ? [0.3, 0.3, 0.32, 0.8] : body), { capEnd: true, capColor: [0.2, 0.2, 0.2, 0.2] });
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
    const seg = 12;
    const layers = [
      { len: 1.0, r: 0.95, c0: [1.0, 0.55, 0.18, 0.55], c1: [0.9, 0.25, 0.05, 0.0] },
      { len: 0.75, r: 0.80, c0: [1.0, 0.78, 0.40, 0.60], c1: [1.0, 0.45, 0.12, 0.0] },
      { len: 0.40, r: 0.62, c0: [0.85, 0.80, 1.0, 0.55], c1: [0.7, 0.6, 1.0, 0.0] }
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

  FL.models = { MeshBuilder, f16, su27, mig29, missile, flame, airportBuildings };
})(window.FL);
