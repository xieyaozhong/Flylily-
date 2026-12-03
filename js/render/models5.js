'use strict';
/*
 * 第五批程序化模型：巨龍「尼格霍格」（北歐神話中啃食世界樹根的黑龍；造型為原創設計）。
 * 單位公尺，直接以實際大小建模（全長約 210 m、翼展約 200 m）。
 * 身體、頭、下顎、頸 / 尾的每一節、左右內翼 / 外翼、後腳都是獨立的網格，由 dragon.js 依姿勢組合。
 */
(function (FL) {
  const { Vec3 } = FL;
  const MB = () => new FL.models.MeshBuilder();
  const hash = (a, b, c) => { const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return s - Math.floor(s); };

  // 骨架尺寸（dragon.js 共用）
  const DRAGON = {
    neck: { n: 5, L: 12, r0: 6.8, r1: 4.4 },
    tail: { n: 10, L: 10, r0: 7.4, r1: 0.9 },
    body: { front: -26, back: 26 },
    head: 25,
    sh: [8.5, 7, -12], arm: 40, hip: [7, -6, 14],
    fingers: [[-0.16, 54], [0.2, 50], [0.52, 44], [0.86, 36]]   // [角度（0 = 正向外，越大越往後）, 長度]
  };
  const C = {
    scale: [0.11, 0.1, 0.13, 0.35], scale2: [0.16, 0.13, 0.18, 0.35], scale3: [0.08, 0.07, 0.09, 0.35],
    belly: [0.34, 0.25, 0.22, 0.25], belly2: [0.28, 0.2, 0.19, 0.25], bone: [0.62, 0.57, 0.5, 0.3], horn: [0.42, 0.38, 0.34, 0.4],
    memb: [0.24, 0.07, 0.11, 0.15], memb2: [0.3, 0.09, 0.14, 0.15], vein: [0.14, 0.05, 0.08, 0.15], fang: [0.92, 0.9, 0.82, 0.5],
    mouth: [0.35, 0.06, 0.12, 0.2], eye: [0.65, 1.0, 0.35, 0.95], ember: [0.5, 0.12, 0.42, 0.6], claw: [0.06, 0.05, 0.06, 0.6]
  };
  const scaleCol = (th, z, s) => {
    const c = Math.cos(th);
    if (c < -0.4) return hash(Math.round(z * 0.6), 1, s) < 0.5 ? C.belly : C.belly2;     // 腹甲
    const h = hash(Math.round(z * 0.9), Math.round(th * 3), s);
    return h < 0.2 ? C.scale2 : h > 0.88 ? C.scale3 : C.scale;
  };
  function tube(mb, p0, p1, r0, r1, seg, col) {
    const d = Vec3.sub(p1, p0).normalize();
    const ref = Math.abs(d.y) < 0.9 ? new Vec3(0, 1, 0) : new Vec3(1, 0, 0);
    const u = ref.cross(d).normalize(), v = d.cross(u).normalize();
    const ring = (c, r) => { const o = []; for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2; o.push(c.clone().addScaled(u, Math.cos(a) * r).addScaled(v, Math.sin(a) * r)); } return o; };
    const A = ring(p0, r0), B = ring(p1, r1);
    for (let i = 0; i < seg; i++) mb.quad(A[i], B[i], B[i + 1], A[i + 1], col);
    if (r1 > 0.05) for (let i = 0; i < seg; i++) mb.tri(p1, B[i + 1], B[i], col);
  }
  // 彎曲的錐（角、爪）：沿控制點串接
  function hornChain(mb, pts, r0, r1, col) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = i / (pts.length - 1), b = (i + 1) / (pts.length - 1);
      tube(mb, pts[i], pts[i + 1], r0 + (r1 - r0) * a, r0 + (r1 - r0) * b, 7, col);
    }
  }
  // 背脊上的骨刺
  function spike(mb, x, y, z, h, len, col) {
    mb.tri(new Vec3(x - 0.6, y, z + len * 0.5), new Vec3(x, y + h, z + len * 0.35), new Vec3(x, y, z - len * 0.5), col);
    mb.tri(new Vec3(x + 0.6, y, z + len * 0.5), new Vec3(x, y + h, z + len * 0.35), new Vec3(x, y, z - len * 0.5), col);
  }

  // 頸 / 尾的一節：原點在本節根部，往 -z 延伸 L
  function segment(L, r0, r1, idx, isTail, last) {
    const mb = MB(), rm = (r0 + r1) / 2;
    mb.loft([[r0 * 0.6, r0 * 0.45, r0 * 0.4, 0], [r0 * 0.35, r0 * 0.92, r0 * 0.86, 0], [-L * 0.5, rm * 1.02, rm * 0.9, 0], [-L - r1 * 0.3, r1 * 0.92, r1 * 0.84, 0]], 12,
      (th, z) => scaleCol(th, z + idx * 17, isTail ? 7 : 3), { capEnd: !!last });
    spike(mb, 0, rm * 0.86, -L * 0.45, rm * (isTail ? 0.7 : 0.9) + 0.6, L * 0.55, C.bone);
    if (isTail && last) {
      // 尾端的骨刃
      for (const sx of [1, -1]) mb.tri(new Vec3(0, 0, -L * 0.3), new Vec3(sx * 5.5, 0, -L * 0.9), new Vec3(0, 0, -L - 6), C.horn);
      mb.tri(new Vec3(0, 0, -L * 0.3), new Vec3(0, 4.5, -L * 0.8), new Vec3(0, 0, -L - 6), C.horn);
    }
    return mb.build();
  }

  function body() {
    const mb = MB();
    mb.loft([[-31, 2.5, 2.5, 3], [-28, 7.0, 7.0, 3], [-20, 11, 11.5, 1.5], [-10, 13, 13, 0], [2, 12.4, 11.8, 0], [12, 10.5, 9.2, 1], [21, 8.4, 7.2, 2], [28, 7.4, 6.6, 2.2], [31, 2.5, 2.5, 2.2]], 16,
      (th, z) => {
        const c = Math.cos(th);
        // 胸口：發出冥火的鱗縫（蓄力吐息時是弱點）
        if (c < -0.55 && z > -22 && z < -6 && hash(Math.round(z * 0.8), Math.round(th * 4), 2) < 0.55) return C.ember;
        return scaleCol(th, z, 1);
      });
    for (let z = -24; z <= 24; z += 4) spike(mb, 0, 11.5 - Math.abs(z + 4) * 0.14, z, 4.5 - Math.abs(z) * 0.06, 4.2, C.bone);
    // 肩胛隆起（翅膀根部）
    for (const sx of [1, -1]) mb.loft([[-18, 4, 4, 6.5, sx * 7], [-12, 5.2, 4.6, 7.5, sx * 8.5], [-5, 3.5, 3.4, 6, sx * 7]], 10, (th, z) => scaleCol(th, z, 4));
    return mb.build();
  }

  function head() {
    const mb = MB();
    mb.loft([[5, 1.8, 1.8, 0], [3, 4.6, 4.6, 0], [-3, 5.8, 5.2, 0.8], [-9, 5.3, 4.4, 0.6], [-15, 3.9, 3.2, -0.2], [-21, 2.6, 2.2, -0.8], [-25, 1.3, 1.3, -1.1]], 14,
      (th, z) => (Math.cos(th) < -0.7 && z < -4 ? C.mouth : scaleCol(th, z * 2, 9)), { capEnd: true });
    // 眉骨、鼻孔
    for (const sx of [1, -1]) {
      mb.loft([[-6, 1.5, 0.9, 4.6, sx * 3.2], [-11, 1.2, 0.7, 3.9, sx * 3.0], [-14, 0.5, 0.4, 3.0, sx * 2.6]], 6, () => C.scale3);
      FL.models2.sphere(mb, sx * 1.3, 0.6, -24.2, 0.45, [0.02, 0.02, 0.02, 0.2], 6);
      FL.models2.sphere(mb, sx * 3.75, 2.4, -9.5, 1.0, C.eye, 8);
    }
    // 兩對往後彎的角
    for (const sx of [1, -1]) {
      hornChain(mb, [new Vec3(sx * 3.2, 3.6, 0), new Vec3(sx * 4.8, 6.4, 6), new Vec3(sx * 5.8, 7.6, 13), new Vec3(sx * 6.0, 6.4, 19)], 1.7, 0.15, C.horn);
      hornChain(mb, [new Vec3(sx * 4.6, 0.8, -1), new Vec3(sx * 7.2, 1.0, 4), new Vec3(sx * 8.4, 0.2, 9)], 1.0, 0.1, C.horn);
      for (let i = 0; i < 4; i++) spike(mb, sx * (2.2 + i * 0.7), 4.6 - i * 0.8, 2 + i * 1.8, 2.4 - i * 0.4, 2.4, C.bone);
    }
    // 上排獠牙
    for (const sx of [1, -1]) for (let i = 0; i < 7; i++) {
      const z = -6 - i * 2.6, w = 4.4 - i * 0.42, y = -1.6 + i * 0.03 - (i > 4 ? 0.3 : 0), h = i === 2 ? 3.2 : 1.6;
      mb.tri(new Vec3(sx * w, y, z - 0.6), new Vec3(sx * (w - 0.25), y - h, z), new Vec3(sx * w, y, z + 0.6), C.fang);
    }
    return mb.build();
  }
  // 下顎：原點在顎關節
  function jaw() {
    const mb = MB();
    mb.loft([[1.5, 1.5, 0.8, 0], [0, 3.9, 1.6, 0], [-8, 3.6, 1.5, -0.2], [-15, 2.6, 1.2, -0.3], [-20, 1.3, 0.9, -0.5]], 10,
      (th, z) => (Math.cos(th) > 0.6 ? C.mouth : scaleCol(th, z * 2, 11)), { capEnd: true });
    for (const sx of [1, -1]) for (let i = 0; i < 6; i++) {
      const z = -3 - i * 2.6, w = 3.5 - i * 0.38, h = i === 1 ? 2.6 : 1.3;
      mb.tri(new Vec3(sx * w, 1.1, z - 0.55), new Vec3(sx * (w - 0.2), 1.1 + h, z), new Vec3(sx * w, 1.1, z + 0.55), C.fang);
    }
    return mb.build();
  }

  // 翼膜（雙面），扇形從 a 到 b、往內縮出扇貝狀後緣
  function membrane(mb, root, pts, col, col2) {
    for (let i = 0; i < pts.length - 1; i++) mb.tri(root, pts[i], pts[i + 1], (i % 2 ? col : col2));
  }
  // 內翼：肩 → 腕（原點在肩，往 sx 方向）
  function arm(sx) {
    const mb = MB(), A = DRAGON.arm, X = (x) => x * sx;
    tube(mb, new Vec3(0, 0, 0), new Vec3(X(A * 0.5), 0.8, 1), 3.0, 2.4, 8, C.scale);
    tube(mb, new Vec3(X(A * 0.5), 0.8, 1), new Vec3(X(A), 0, 4), 2.4, 1.9, 8, C.scale);
    hornChain(mb, [new Vec3(X(A), 0.5, 3), new Vec3(X(A + 3), 1.5, -1), new Vec3(X(A + 4), 0.5, -4)], 0.9, 0.1, C.horn);   // 拇指爪
    const tr = [new Vec3(X(A), 0, 4), new Vec3(X(A - 4), 0, 22), new Vec3(X(A - 8), 0, 34), new Vec3(X(28), 0, 30), new Vec3(X(18), 0, 31), new Vec3(X(9), 0, 28), new Vec3(0, 0, 26)];
    membrane(mb, new Vec3(0, 0, 0), tr, C.memb, C.memb2);
    // 翼膜上的骨脈
    for (const p of [tr[2], tr[4]]) tube(mb, new Vec3(X(A * 0.6), 0.2, 2), new Vec3(p.x, 0.15, p.z - 2), 0.45, 0.2, 5, C.vein);
    return mb.build();
  }
  // 外翼：腕 → 四根指骨與翼膜（原點在腕）
  function hand(sx) {
    const mb = MB();
    const tips = DRAGON.fingers.map(([a, L]) => new Vec3(sx * Math.cos(a) * L, 0, Math.sin(a) * L + 2));
    for (const t of tips) {
      const mid = t.clone().scale(0.5).add(new Vec3(0, 1.4, 0));
      tube(mb, new Vec3(0, 0, 0), mid, 1.8, 1.1, 7, C.scale);
      tube(mb, mid, t, 1.1, 0.25, 7, C.scale);
    }
    const back = new Vec3(sx * -8, 0, 30);
    const pts = [];
    for (let i = 0; i < tips.length; i++) {
      pts.push(tips[i]);
      const nx = i < tips.length - 1 ? tips[i + 1] : back;
      pts.push(tips[i].clone().add(nx).scale(0.5).scale(0.78));                 // 扇貝狀內凹
    }
    pts.push(back);
    membrane(mb, new Vec3(0, 0, 0), pts, C.memb, C.memb2);
    return mb.build();
  }
  // 後腳：原點在髖，預設往 -y
  function leg() {
    const mb = MB();
    tube(mb, new Vec3(0, 2, 0), new Vec3(0, -9, 3), 4.6, 3.0, 10, C.scale);
    tube(mb, new Vec3(0, -9, 3), new Vec3(0, -16, -1), 2.8, 1.8, 8, C.scale2);
    const F = new Vec3(0, -16, -1);
    for (const [a, fz, L] of [[-0.4, -1, 6], [0, -1, 7], [0.4, -1, 6], [0, 1, 4.5]]) {
      const d = new Vec3(Math.sin(a), -0.2, fz * Math.cos(a)).normalize();
      const j = F.clone().addScaled(d, L * 0.6);
      tube(mb, F, j, 1.2, 0.9, 6, C.scale2);
      hornChain(mb, [j, j.clone().addScaled(d, L * 0.35).add(new Vec3(0, -0.8, 0)), j.clone().addScaled(d, L * 0.55).add(new Vec3(0, -2.6, 0))], 0.8, 0.05, C.claw);
    }
    return mb.build();
  }

  const MESHES = {
    dg_body: body, dg_head: head, dg_jaw: jaw, dg_armR: () => arm(1), dg_armL: () => arm(-1), dg_handR: () => hand(1), dg_handL: () => hand(-1), dg_leg: leg
  };
  const N = DRAGON.neck, T = DRAGON.tail;
  for (let i = 0; i < N.n; i++) { const a = i / N.n, b = (i + 1) / N.n; MESHES['dg_n' + i] = () => segment(N.L, N.r0 + (N.r1 - N.r0) * a, N.r0 + (N.r1 - N.r0) * b, i, false, false); }
  for (let i = 0; i < T.n; i++) { const a = i / T.n, b = (i + 1) / T.n; MESHES['dg_t' + i] = () => segment(T.L, T.r0 + (T.r1 - T.r0) * a, T.r0 + (T.r1 - T.r0) * b, i, true, i === T.n - 1); }

  FL.models5 = { MESHES, DRAGON };
})(window.FL);
