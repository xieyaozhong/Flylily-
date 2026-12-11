'use strict';
/*
 * 第二批程序化模型：MiG-21、Tu-95 轟炸機、Mi-24 攻擊直升機、偵察無人機（原創設計）、
 * 旋翼/螺旋槳（獨立網格，渲染時旋轉），以及地面車輛與艦船。
 * 單位公尺；機頭（船艏）朝 -z；地面單位原點在地面接觸點 / 水線。
 */
(function (FL) {
  const { Vec3 } = FL;
  const MB = () => new FL.models.MeshBuilder();

  /* ---------------- 共用幾何工具 ---------------- */
  // 繞 y 軸的旋轉體：prof = [[半徑, 高度], ...]
  function lathe(mb, cx, cy, cz, prof, seg, col) {
    for (let k = 0; k < prof.length - 1; k++) {
      const [r0, y0] = prof[k], [r1, y1] = prof[k + 1];
      for (let i = 0; i < seg; i++) {
        const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
        const P = (r, y, a) => new Vec3(cx + Math.cos(a) * r, cy + y, cz + Math.sin(a) * r);
        mb.quad(P(r0, y0, a0), P(r1, y1, a0), P(r1, y1, a1), P(r0, y0, a1), col);
      }
    }
  }
  function sphere(mb, cx, cy, cz, r, col, seg = 10) {
    const prof = [];
    for (let i = 0; i <= 6; i++) { const t = Math.PI * i / 6; prof.push([Math.sin(t) * r, -Math.cos(t) * r]); }
    lathe(mb, cx, cy, cz, prof, seg, col);
  }
  // 可旋轉的方塊（rx：繞 x 軸俯仰，ry：繞 y 軸偏航）
  function obox(mb, cx, cy, cz, hx, hy, hz, col, rx = 0, ry = 0, colTop) {
    const cxr = Math.cos(rx), sxr = Math.sin(rx), cyr = Math.cos(ry), syr = Math.sin(ry);
    const v = (x, y, z) => {
      const y1 = y * cxr - z * sxr, z1 = y * sxr + z * cxr;
      const x2 = x * cyr + z1 * syr, z2 = -x * syr + z1 * cyr;
      return new Vec3(cx + x2, cy + y1, cz + z2);
    };
    const a = [v(-hx, -hy, -hz), v(hx, -hy, -hz), v(hx, hy, -hz), v(-hx, hy, -hz), v(-hx, -hy, hz), v(hx, -hy, hz), v(hx, hy, hz), v(-hx, hy, hz)];
    const faces = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
    faces.forEach((q, i) => mb.quad(a[q[0]], a[q[1]], a[q[2]], a[q[3]], i === 4 && colTop ? colTop : col));
  }
  // 沿 z 軸的圓管（砲管、飛彈發射筒）
  function tubeZ(mb, x, y, z0, z1, r, col, seg = 8) {
    mb.loft([[z0, r, r, y, x], [z1, r, r, y, x]], seg, () => col, { capEnd: true });
  }
  // 平放的葉片（在 x-z 平面，從軸心往 +x 延伸），之後再旋轉複製
  function blade(mb, r0, r1, chord, th, col, rotY, pitch = 0.12, plane = 'xz') {
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const P = (r, w, h) => {
      // 本地：x=徑向，z=弦向，y=厚度（帶槳距扭轉）
      const zz = w * Math.cos(pitch) - h * Math.sin(pitch), yy = w * Math.sin(pitch) + h * Math.cos(pitch);
      let X = r * c - zz * s, Z = r * s + zz * c, Y = yy;
      if (plane === 'xy') { const t = Y; Y = Z; Z = -t; }   // 螺旋槳：在 x-y 平面，繞 z 軸轉
      if (plane === 'yz') { const t = X; X = Y; Y = t; }    // 尾旋翼：在 y-z 平面，繞 x 軸轉
      return new Vec3(X, Y, Z);
    };
    const hw = chord / 2, ht = th / 2;
    const A = P(r0, -hw, ht), B = P(r1, -hw * 0.8, ht), C = P(r1, hw * 0.8, ht), D = P(r0, hw, ht);
    const A2 = P(r0, -hw, -ht), B2 = P(r1, -hw * 0.8, -ht), C2 = P(r1, hw * 0.8, -ht), D2 = P(r0, hw, -ht);
    mb.quad(A, B, C, D, col); mb.quad(D2, C2, B2, A2, col);
    mb.quad(A, A2, B2, B, col); mb.quad(D, C, C2, D2, col); mb.quad(B, B2, C2, C, col);
  }
  function rotorGeneric(n, R, chord, col, plane, hubR) {
    const mb = MB();
    for (let i = 0; i < n; i++) blade(mb, hubR * 0.6, R, chord, Math.max(chord * 0.12, 0.04), col, i / n * Math.PI * 2, 0.12, plane);
    if (plane === 'xz') lathe(mb, 0, 0, 0, [[0, -0.25], [hubR, -0.2], [hubR, 0.15], [hubR * 0.5, 0.35], [0, 0.4]], 10, [0.25, 0.26, 0.27, 0.4]);
    else if (plane === 'xy') mb.loft([[-hubR * 1.6, 0.02, 0.02, 0], [-hubR * 0.8, hubR * 0.8, hubR * 0.8, 0], [0, hubR, hubR, 0], [hubR * 0.6, hubR, hubR, 0]], 10, () => [0.2, 0.2, 0.22, 0.4], { capEnd: true });
    else obox(mb, 0, 0, 0, 0.18, hubR, hubR, [0.25, 0.26, 0.27, 0.4]);
    return mb.build();
  }

  /* ================= MiG-21 ================= */
  function mig21() {
    const mb = MB();
    const metal = [0.70, 0.72, 0.74, 0.55], dark = [0.55, 0.57, 0.6, 0.5], glass = [0.18, 0.2, 0.16, 1.0];
    mb.loft([[-7.0, 0.45, 0.45, 0.1], [-6.0, 0.52, 0.54, 0.12], [-4.0, 0.62, 0.68, 0.15], [-2.5, 0.66, 0.73, 0.15],
      [0, 0.66, 0.7, 0.1], [3.0, 0.62, 0.62, 0.05], [5.5, 0.55, 0.55, 0.02], [6.8, 0.48, 0.48, 0]], 18,
      (th, z) => (Math.cos(th) > 0.55 && z > 1.5 ? dark : metal)); // 背部深色面板區
    mb.loft([[-7.9, 0.02, 0.02, 0.1], [-7.4, 0.2, 0.2, 0.1], [-6.9, 0.3, 0.3, 0.1]], 10, () => dark);  // 進氣錐
    mb.loft([[-7.0, 0.44, 0.44, 0.1], [-6.8, 0.42, 0.42, 0.1]], 12, () => [0.04, 0.04, 0.05, 0.1]);
    mb.loft([[-3.3, 0.22, 0.18, 0.72], [-1.0, 0.32, 0.22, 0.78], [2.5, 0.25, 0.18, 0.68], [4.5, 0.12, 0.1, 0.55]], 8, () => metal);
    mb.loft([[-4.5, 0.05, 0.05, 0.7], [-4.0, 0.27, 0.3, 0.74], [-3.3, 0.32, 0.36, 0.8], [-2.6, 0.27, 0.3, 0.78], [-2.2, 0.1, 0.12, 0.72]], 14,
      (th) => (Math.cos(th) > -0.1 ? glass : metal));
    FL.models.canopyFrame(mb, -3.95, 0.29, 0.32, 0.74);
    FL.models.canopyFrame(mb, -2.55, 0.28, 0.31, 0.78);
    mb.loft([[6.8, 0.48, 0.48, 0], [7.3, 0.44, 0.44, 0]], 16, FL.models.petals(16, [0.38, 0.35, 0.32, 0.65], [0.25, 0.23, 0.21, 0.5]), { capEnd: true, capColor: [0.16, 0.07, 0.05, 0.2] });
    mb.wing({ x: 0.55, y: -0.12, z: -1.9, c: 5.3 }, { x: 3.58, y: -0.22, z: 2.6, c: 0.7 }, 0.04, metal, true, dark);
    mb.wing({ x: 0.5, y: 0.05, z: 4.5, c: 1.9 }, { x: 2.15, y: 0.05, z: 6.2, c: 0.6 }, 0.05, metal, true, dark);
    mb.wing({ x: 0.0, y: 0.6, z: 2.3, c: 3.7 }, { x: 0.0, y: 3.1, z: 5.9, c: 1.1 }, 0.05, metal, false);
    mb.wing({ x: 0.0, y: -0.55, z: 4.4, c: 1.7 }, { x: 0.0, y: -1.25, z: 5.6, c: 0.9 }, 0.05, metal, false);
    // 垂尾紅星（簡化為紅色方塊）
    obox(mb, 0, 1.9, 4.4, 0.03, 0.32, 0.32, [0.75, 0.1, 0.08, 0.3]);
    FL.models.navLights(mb, 3.58, -0.20, 2.85, 0, 7.35);
    return mb.build();
  }

  /* ================= Tu-95 熊式轟炸機 ================= */
  const TU95_NAC = [[7.5, -0.55], [15.5, -0.35]];   // 發動機艙 x 位置、y
  function tu95LE(x) { return -4 + (x - 1.2) * (16 / 23.8); }
  function tu95() {
    const mb = MB();
    const silver = [0.70, 0.72, 0.73, 0.5], under = [0.62, 0.64, 0.66, 0.45], dark = [0.2, 0.22, 0.24, 0.6], glass = [0.15, 0.18, 0.2, 1.0];
    mb.loft([[-23.2, 0.1, 0.1, -0.2], [-22.4, 0.85, 0.85, -0.1], [-20.5, 1.35, 1.4, 0], [-16, 1.5, 1.55, 0], [10, 1.5, 1.55, 0],
      [16, 1.2, 1.3, 0.25], [20, 0.8, 0.9, 0.5], [22.6, 0.45, 0.55, 0.7]], 14, (th) => (Math.cos(th) < -0.3 ? under : silver));
    mb.loft([[-21.5, 0.1, 0.1, 0.9], [-20.6, 0.75, 0.55, 1.0], [-19, 0.85, 0.55, 1.15], [-17.6, 0.3, 0.2, 1.25]], 10, () => glass);
    mb.loft([[-23.25, 0.05, 0.05, -0.2], [-23.0, 0.3, 0.3, -0.2]], 8, () => glass);
    sphere(mb, 0, 0.6, 23.1, 0.6, dark);                                    // 尾砲塔
    tubeZ(mb, 0.15, 0.55, 23.4, 24.6, 0.05, dark, 5); tubeZ(mb, -0.15, 0.55, 23.4, 24.6, 0.05, dark, 5);
    mb.wing({ x: 1.2, y: -0.5, z: -4, c: 7.6 }, { x: 25, y: 0.7, z: 12, c: 2.6 }, 0.1, silver, true, under);
    mb.wing({ x: 0.0, y: 1.3, z: 11.5, c: 9.2 }, { x: 0.0, y: 12.2, z: 19.5, c: 4.0 }, 0.07, silver, false);
    mb.wing({ x: 1.0, y: 0.7, z: 14.5, c: 6.4 }, { x: 10.6, y: 0.7, z: 20.2, c: 2.6 }, 0.07, silver, true, under);
    for (const [nx, ny] of TU95_NAC) {
      for (const sx of [1, -1]) {
        const z0 = tu95LE(nx), x = nx * sx;
        mb.loft([[z0 - 4.2, 0.25, 0.25, ny, x], [z0 - 3.6, 0.78, 0.82, ny, x], [z0 - 1, 0.95, 1.05, ny - 0.05, x],
          [z0 + 4, 0.82, 0.95, ny, x], [z0 + 7.5, 0.35, 0.45, ny + 0.1, x]], 10, () => silver);
      }
    }
    return mb.build();
  }
  // 螺旋槳位置（左右各兩具，同軸反轉）
  const TU95_PROPS = [];
  for (const [nx, ny] of TU95_NAC) for (const sx of [1, -1]) {
    const z0 = tu95LE(nx);
    TU95_PROPS.push({ mesh: 'prop4', pos: [nx * sx, ny, z0 - 4.5], axis: 'z', rate: 9 });
    TU95_PROPS.push({ mesh: 'prop4', pos: [nx * sx, ny, z0 - 3.9], axis: 'z', rate: -9 });
  }

  /* ================= Mi-24 雌鹿 ================= */
  function mi24() {
    const mb = MB();
    const g1 = [0.40, 0.43, 0.30, 0.25], g2 = [0.56, 0.51, 0.37, 0.25], belly = [0.62, 0.66, 0.68, 0.25];
    const glass = [0.2, 0.24, 0.22, 1.0], dark = [0.16, 0.17, 0.17, 0.4];
    const camo = (th, z) => (Math.cos(th) < -0.35 ? belly : (Math.sin(th * 2 + z * 0.7) > 0 ? g1 : g2));
    mb.loft([[-9.2, 0.08, 0.08, -0.35], [-8.7, 0.5, 0.55, -0.25], [-7.6, 0.72, 0.82, -0.1], [-6.0, 0.85, 1.0, 0.05], [-3.5, 1.02, 1.25, 0.25],
      [0, 1.05, 1.3, 0.3], [2.6, 0.92, 1.0, 0.45], [4.2, 0.45, 0.62, 0.75], [8.0, 0.24, 0.36, 0.95], [9.4, 0.2, 0.32, 1.0]], 12, camo);
    mb.loft([[-8.4, 0.05, 0.05, 0.35], [-8.0, 0.42, 0.38, 0.45], [-7.1, 0.5, 0.48, 0.55], [-6.6, 0.3, 0.3, 0.55]], 10, () => glass);   // 前座（射手）
    mb.loft([[-6.6, 0.05, 0.05, 0.9], [-6.2, 0.48, 0.4, 1.0], [-5.1, 0.55, 0.5, 1.1], [-4.4, 0.35, 0.3, 1.1]], 10, () => glass);     // 後座（駕駛）
    mb.loft([[-3.6, 0.4, 0.25, 1.4], [-1.2, 0.8, 0.5, 1.55], [2.0, 0.65, 0.45, 1.5], [3.2, 0.3, 0.3, 1.4]], 10, camo);               // 發動機艙
    lathe(mb, 0, 1.9, -0.6, [[0.3, 0], [0.22, 0.45]], 8, dark);                                                                    // 旋翼軸
    mb.wing({ x: 0.9, y: 0.25, z: -1.6, c: 1.9 }, { x: 3.4, y: -0.35, z: -1.3, c: 1.4 }, 0.12, g1, true, belly);                    // 短翼（下反）
    for (const sx of [1, -1]) {
      for (const [x, y] of [[2.0, -0.35], [3.0, -0.6]]) tubeZ(mb, x * sx, y, -2.2, 0.2, 0.22, [0.3, 0.32, 0.25, 0.3], 8);           // 火箭莢艙
    }
    mb.wing({ x: 0, y: 0.95, z: 7.8, c: 1.9 }, { x: 0, y: 3.0, z: 9.2, c: 1.0 }, 0.08, g1, false);                                  // 垂尾
    mb.wing({ x: 0.2, y: 0.85, z: 7.4, c: 1.0 }, { x: 1.7, y: 0.85, z: 7.7, c: 0.7 }, 0.08, g1, true);                              // 水平尾
    sphere(mb, 0, -0.75, -8.4, 0.32, dark, 8);                                                                                       // 機鼻砲塔
    tubeZ(mb, 0, -0.85, -9.9, -8.5, 0.05, dark, 5);
    for (const sx of [1, -1]) tubeZ(mb, 0.95 * sx, -0.95, -1.2, -0.4, 0.28, dark, 8);                                               // 收起的主輪艙
    return mb.build();
  }
  const MI24_PARTS = [{ mesh: 'rotor5', pos: [0, 2.4, -0.6], axis: 'y', rate: -25 }, { mesh: 'trotor3', pos: [0.4, 2.3, 9.0], axis: 'x', rate: 60 }];

  /* ================= 偵察無人機（原創設計） ================= */
  function uav() {
    const mb = MB();
    const grey = [0.78, 0.8, 0.82, 0.4], dk = [0.62, 0.64, 0.66, 0.4], dark = [0.12, 0.13, 0.14, 0.8];
    mb.loft([[-4.0, 0.05, 0.05, 0.05], [-3.6, 0.38, 0.42, 0.12], [-2.6, 0.5, 0.56, 0.18], [-1.0, 0.5, 0.5, 0.1], [1.5, 0.38, 0.38, 0], [3.4, 0.18, 0.18, 0], [3.75, 0.1, 0.1, 0]], 12,
      (th) => (Math.cos(th) < -0.4 ? dk : grey));
    mb.wing({ x: 0.4, y: 0.28, z: -0.85, c: 1.15 }, { x: 8.2, y: 0.42, z: -0.5, c: 0.55 }, 0.12, grey, true, dk);
    mb.wing({ x: 0.15, y: -0.1, z: 2.3, c: 1.05 }, { x: 1.7, y: -1.35, z: 3.25, c: 0.5 }, 0.08, grey, true, dk);   // 倒 V 尾翼
    sphere(mb, 0, -0.5, -2.9, 0.27, dark, 8);                                                                    // 光電球
    return mb.build();
  }
  const UAV_PARTS = [{ mesh: 'prop2', pos: [0, 0, 3.85], axis: 'z', rate: 40 }];

  /* ================= 地面車輛 ================= */
  const OLIVE = [0.34, 0.37, 0.23, 0.2], OLIVE2 = [0.28, 0.31, 0.19, 0.2], TRACK = [0.12, 0.12, 0.11, 0.3], SAND = [0.62, 0.56, 0.4, 0.15];
  function tank() {
    const mb = MB();
    obox(mb, 0, 0.95, 0, 1.6, 0.48, 3.35, OLIVE, 0, 0, OLIVE2);                 // 車體
    obox(mb, 0, 0.98, -3.25, 1.55, 0.35, 0.25, OLIVE, 0.6);                     // 前斜板
    for (const sx of [1, -1]) {
      obox(mb, 1.55 * sx, 0.5, 0, 0.32, 0.46, 3.3, TRACK);                       // 履帶
      obox(mb, 1.62 * sx, 1.0, -0.2, 0.28, 0.05, 3.0, OLIVE2);                   // 擋泥板
    }
    lathe(mb, 0, 1.42, 0.35, [[1.45, 0], [1.35, 0.35], [1.05, 0.62], [0.5, 0.75], [0, 0.78]], 12, OLIVE);   // 砲塔
    tubeZ(mb, 0, 1.78, -6.3, -1.0, 0.085, OLIVE2, 6);                           // 125mm 主砲
    tubeZ(mb, 0, 1.78, -4.2, -3.6, 0.14, OLIVE2, 6);                            // 抽煙器
    obox(mb, -0.6, 2.25, 0.8, 0.22, 0.1, 0.3, OLIVE2);
    return mb.build();
  }
  function truck() {
    const mb = MB();
    const cab = [0.33, 0.37, 0.24, 0.25], canvas = [0.42, 0.42, 0.3, 0.1], glass = [0.15, 0.18, 0.2, 1];
    obox(mb, 0, 1.75, -2.75, 1.15, 0.85, 0.85, cab);
    obox(mb, 0, 2.15, -3.62, 1.0, 0.35, 0.03, glass);
    obox(mb, 0, 1.15, -3.6, 1.1, 0.3, 0.3, cab);                                 // 引擎蓋
    obox(mb, 0, 1.2, 0.95, 1.22, 0.18, 2.5, OLIVE2);                            // 車斗
    obox(mb, 0, 2.15, 0.95, 1.2, 0.8, 2.45, canvas);                             // 帆布
    for (const z of [-2.8, 0.2, 1.8]) for (const sx of [1, -1]) obox(mb, 1.05 * sx, 0.55, z, 0.22, 0.55, 0.55, TRACK);
    return mb.build();
  }
  function sa8() {
    const mb = MB();
    obox(mb, 0, 1.45, 0, 1.4, 0.75, 4.55, OLIVE, 0, 0, OLIVE2);
    obox(mb, 0, 1.3, -4.5, 1.35, 0.5, 0.25, OLIVE, -0.7);
    for (const z of [-2.8, 0, 2.8]) for (const sx of [1, -1]) obox(mb, 1.35 * sx, 0.6, z, 0.25, 0.6, 0.6, TRACK);
    obox(mb, 0, 2.55, 0.6, 1.0, 0.35, 1.3, OLIVE2);                              // 砲塔座
    for (const sx of [1, -1]) for (const dy of [0, 0.55]) {
      obox(mb, 1.25 * sx, 2.75 + dy, 0.9, 0.2, 0.2, 1.6, [0.82, 0.82, 0.78, 0.3], -0.35);   // 飛彈（白）
    }
    return mb.build();
  }
  // 可旋轉的搜索雷達天線
  function radarAntenna(w, h, col) {
    const mb = MB();
    lathe(mb, 0, 0, 0, [[0.12, 0], [0.1, 0.6]], 6, [0.2, 0.2, 0.2, 0.3]);
    obox(mb, 0, 0.6 + h / 2, 0, w / 2, h / 2, 0.06, col || [0.75, 0.76, 0.74, 0.3], -0.25);
    return mb.build();
  }
  function zsu() {
    const mb = MB();
    obox(mb, 0, 0.9, 0, 1.5, 0.45, 3.2, OLIVE, 0, 0, OLIVE2);
    for (const sx of [1, -1]) obox(mb, 1.45 * sx, 0.48, 0, 0.3, 0.45, 3.1, TRACK);
    obox(mb, 0, 1.85, 0.3, 1.35, 0.5, 1.5, OLIVE, 0, 0, OLIVE2);                // 大型砲塔
    for (const sx of [1, -1]) for (const dy of [0.12, 0.42]) tubeZ(mb, 0.55 * sx, 1.85 + dy, -3.3, -1.0, 0.045, OLIVE2, 5);
    return mb.build();
  }
  /* ================= 艦船 ================= */
  const NAVY = [0.55, 0.58, 0.61, 0.25], NAVY2 = [0.46, 0.49, 0.52, 0.25], DECK = [0.36, 0.38, 0.39, 0.15];
  function hull(mb, L, B, draft, free, colFn, bowRise = 1.2) {
    const H = (draft + free) / 2, yc = (free - draft) / 2;
    mb.loft([[-L / 2, B * 0.03, H * 0.9, yc + bowRise * 0.6], [-L * 0.44, B * 0.26, H, yc + bowRise * 0.4], [-L * 0.34, B * 0.43, H, yc + bowRise * 0.15],
      [-L * 0.18, B / 2, H, yc], [L * 0.3, B / 2, H, yc], [L * 0.45, B * 0.46, H * 0.97, yc + 0.05], [L / 2, B * 0.42, H * 0.95, yc + 0.1]], 14, colFn,
    { square: true, capEnd: true });
    // 甲板
    const y = free - 0.05;
    const S = [[-L * 0.44, B * 0.24], [-L * 0.34, B * 0.41], [-L * 0.18, B * 0.48], [L * 0.3, B * 0.48], [L * 0.45, B * 0.44], [L * 0.495, B * 0.4]];
    for (let i = 0; i < S.length - 1; i++) {
      const [z0, w0] = S[i], [z1, w1] = S[i + 1];
      mb.quad(new Vec3(-w0, y, z0), new Vec3(-w1, y, z1), new Vec3(w1, y, z1), new Vec3(w0, y, z0), DECK);
    }
  }
  function frigate() {
    const mb = MB();
    hull(mb, 120, 14, 4, 6.5, (th) => (Math.cos(th) < -0.55 ? [0.5, 0.18, 0.14, 0.2] : NAVY), 2.2);
    obox(mb, 0, 9.5, -10, 5.6, 3.2, 9, NAVY, 0, 0, NAVY2);                       // 艦橋 + 上層結構
    obox(mb, 0, 13.6, -14, 4.2, 1.2, 3.5, NAVY2);
    obox(mb, 0, 14.4, -17.2, 3.8, 0.6, 0.2, [0.12, 0.14, 0.16, 1]);              // 艦橋窗
    obox(mb, 0, 20, -9, 0.9, 6.5, 0.9, NAVY2);                                   // 桅杆
    obox(mb, 0, 9.3, 13, 3.0, 3.0, 3.2, NAVY);                                   // 煙囪
    obox(mb, 0, 12.6, 13.6, 2.6, 0.5, 2.6, [0.18, 0.18, 0.18, 0.3]);
    obox(mb, 0, 9.0, 31, 6.0, 2.6, 8, NAVY, 0, 0, NAVY2);                        // 機庫
    sphere(mb, 4.5, 12.4, 26.5, 1.4, [0.86, 0.87, 0.86, 0.3], 8);                // 近迫武器系統（CIWS）
    sphere(mb, -4.5, 12.4, 26.5, 1.4, [0.86, 0.87, 0.86, 0.3], 8);
    lathe(mb, 0, 6.4, -38, [[2.4, 0], [2.2, 1.1], [1.2, 1.9], [0, 2.0]], 10, NAVY);   // 艦砲
    tubeZ(mb, 0, 7.6, -45, -39, 0.15, NAVY2, 6);
    obox(mb, 0, 7.1, -28, 3.6, 0.6, 3.2, [0.3, 0.32, 0.33, 0.3]);               // 垂直發射器
    return mb.build();
  }
  function patrol() {
    const mb = MB();
    hull(mb, 40, 7.6, 2, 3.2, (th) => (Math.cos(th) < -0.55 ? [0.5, 0.18, 0.14, 0.2] : NAVY), 1);
    obox(mb, 0, 5.0, -3, 2.6, 1.8, 5, NAVY, 0, 0, NAVY2);
    obox(mb, 0, 6.3, -7.6, 2.3, 0.4, 0.1, [0.12, 0.14, 0.16, 1]);
    obox(mb, 0, 9, -2, 0.4, 2.5, 0.4, NAVY2);
    for (const sx of [1, -1]) for (const dx of [0, 1.3]) obox(mb, (1.4 + dx) * sx, 4.6, 9.5, 0.55, 0.55, 3.2, [0.4, 0.43, 0.45, 0.3], -0.15, 0.12 * sx);  // 反艦飛彈箱
    lathe(mb, 0, 3.2, -13, [[1.3, 0], [1.1, 0.7], [0, 1.0]], 8, NAVY);          // 艦砲
    tubeZ(mb, 0, 3.8, -17, -13.5, 0.09, NAVY2, 5);
    return mb.build();
  }
  function cargo() {
    const mb = MB();
    hull(mb, 140, 20, 6, 8, (th) => (Math.cos(th) < -0.5 ? [0.55, 0.15, 0.12, 0.2] : [0.12, 0.14, 0.18, 0.3]), 1.5);
    obox(mb, 0, 15, 52, 9, 7, 7, [0.9, 0.9, 0.88, 0.3]);                         // 船艉生活區
    obox(mb, 0, 22.5, 50, 10, 0.4, 3, [0.9, 0.9, 0.88, 0.3]);
    obox(mb, 0, 20.5, 46.8, 8.5, 1, 0.1, [0.1, 0.12, 0.15, 1]);
    obox(mb, 0, 25, 58, 1.6, 4, 1.6, [0.8, 0.25, 0.15, 0.3]);                    // 煙囪
    const cols = [[0.72, 0.2, 0.15, 0.2], [0.18, 0.35, 0.62, 0.2], [0.85, 0.6, 0.18, 0.2], [0.2, 0.5, 0.3, 0.2], [0.6, 0.6, 0.6, 0.2]];
    let k = 0;
    for (let z = -50; z <= 36; z += 6.5) {
      const rows = z < -40 ? 2 : 3;
      for (let i = 0; i < rows; i++) for (const x of [-6, -2, 2, 6]) {
        if (z < -40 && Math.abs(x) > 4) continue;
        obox(mb, x, 9.3 + i * 2.6, z, 1.95, 1.3, 3.05, cols[(k++ * 7 + i * 3) % cols.length]);
      }
    }
    return mb.build();
  }

  const MESHES = {
    mig21, tu95, mi24, uav,
    rotor5: () => rotorGeneric(5, 8.6, 0.55, [0.2, 0.21, 0.2, 0.3], 'xz', 0.55),
    trotor3: () => rotorGeneric(3, 1.95, 0.3, [0.25, 0.26, 0.25, 0.3], 'yz', 0.2),
    prop4: () => rotorGeneric(4, 2.8, 0.38, [0.18, 0.18, 0.19, 0.4], 'xy', 0.35),
    prop2: () => rotorGeneric(2, 0.85, 0.16, [0.2, 0.2, 0.22, 0.4], 'xy', 0.12),
    g_tank: tank, g_truck: truck, g_sa8: sa8, g_zsu: zsu, g_frigate: frigate, g_patrol: patrol, g_cargo: cargo,
    g_radar_s: () => radarAntenna(1.8, 0.7),
    g_radar_l: () => radarAntenna(5.5, 1.3, [0.82, 0.83, 0.82, 0.3])
  };

  FL.models2 = { MESHES, TU95_PROPS, MI24_PARTS, UAV_PARTS, lathe, obox, sphere };
})(window.FL);
