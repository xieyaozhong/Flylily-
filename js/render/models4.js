'use strict';
/*
 * 第四批程序化模型：航空母艦（友軍：斜角甲板 + 彈射器；敵方：滑躍甲板）、巨怪的水下陰影。
 * 單位公尺；船艏朝 -z；原點在水線。甲板範圍與 carrier.js 的碰撞 / 降落判定共用 CARRIER_GEO。
 */
(function (FL) {
  const { Vec3 } = FL;
  const MB = () => new FL.models.MeshBuilder();
  const M2 = () => FL.models2;

  // 甲板幾何（本地座標：x 右舷、z 往船艉為正）
  const CARRIER_GEO = {
    CVN: {
      top: 19.5, bottom: 15.5, len: 334,
      rects: [[-22, 24, -150, 162], [-14, 16, -166, -150], [-37, -22, -40, 110]],     // [x0, x1, z0, z1]
      hull: [-20, 20, -164, 158, -11, 15.5],                                          // [x0, x1, z0, z1, y0, y1]
      island: [12, 22, -22, 30, 19.5, 50],
      wires: [112, 124, 136, 148], wireX: -14,                                        // 攔截索（斜角甲板）
      catX: -4, catZ0: -30, catZ1: -164,                                             // 彈射器軌道
      land: { x0: -6, z0: 160, x1: -30, z1: -30 }                                      // 斜角降落區中線（船艉 → 船艏）
    },
    CVR: {
      top: 19.5, bottom: 15.5, len: 306, ramp: 7.5,
      rects: [[-20, 20, -120, 152], [-33, -20, -30, 100]],
      skiZ: [-152, -120],
      hull: [-19, 19, -150, 148, -10, 15.5],
      island: [12, 21, -12, 46, 19.5, 58],
      catZ0: -40, catZ1: -150
    }
  };

  const C = {
    hull: [0.5, 0.53, 0.56, 0.25], hull2: [0.44, 0.47, 0.5, 0.25], red: [0.48, 0.17, 0.13, 0.2],
    deck: [0.25, 0.26, 0.27, 0.12], deckE: [0.2, 0.21, 0.22, 0.12], white: [0.86, 0.87, 0.85, 0.15], yellow: [0.9, 0.74, 0.2, 0.15],
    dark: [0.1, 0.11, 0.12, 0.3], win: [0.08, 0.12, 0.16, 0.9], jet: [0.62, 0.64, 0.66, 0.35], jetR: [0.46, 0.5, 0.53, 0.35],
    rhull: [0.36, 0.39, 0.44, 0.25], rhull2: [0.31, 0.34, 0.38, 0.25], rdeck: [0.21, 0.22, 0.24, 0.12], rmark: [0.85, 0.3, 0.2, 0.15]
  };

  // 平放在甲板上的細長條（標線、攔截索、彈射軌道）
  function stripe(mb, y, x0, z0, x1, z1, w, col) {
    const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz) || 1, nx = -dz / L * w / 2, nz = dx / L * w / 2;
    mb.quad(new Vec3(x0 - nx, y, z0 - nz), new Vec3(x1 - nx, y, z1 - nz), new Vec3(x1 + nx, y, z1 + nz), new Vec3(x0 + nx, y, z0 + nz), col);
  }
  function dashed(mb, y, x0, z0, x1, z1, w, col, dash, gap) {
    const L = Math.hypot(x1 - x0, z1 - z0);
    for (let s = 0; s < L; s += dash + gap) {
      const a = s / L, b = Math.min(1, (s + dash) / L);
      stripe(mb, y, x0 + (x1 - x0) * a, z0 + (z1 - z0) * a, x0 + (x1 - x0) * b, z0 + (z1 - z0) * b, w, col);
    }
  }
  // 甲板板塊（頂面 + 四周 + 底面）
  function slab(mb, x0, x1, z0, z1, y0, y1, top, side) {
    M2().obox(mb, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2, side, 0, 0, top);
  }
  // 停在甲板上的艦載機（機翼折起）
  function deckJet(mb, x, y, z, ry, col, folded) {
    const O = M2().obox;
    O(mb, x, y + 1.3, z, 0.75, 0.75, 7.5, col, 0, ry);                    // 機身
    O(mb, x, y + 1.9, z, 0.55, 0.35, 3.0, C.win, 0, ry);                    // 座艙
    const c = Math.cos(ry), s = Math.sin(ry);
    const P = (lx, ly, lz) => new Vec3(x + lx * c + lz * s, y + ly, z - lx * s + lz * c);
    const span = folded ? 3.2 : 5.2;
    for (const sx of [1, -1]) {
      mb.tri(P(0.6 * sx, 1.1, -1.5), P(span * sx, 1.1, 3.0), P(0.6 * sx, 1.1, 4.5), col);
      mb.tri(P(0.5 * sx, 1.4, 5.5), P(2.6 * sx, 1.4, 7.4), P(0.5 * sx, 1.4, 7.6), col);
      mb.tri(P(0.8 * sx, 1.8, 4.8), P(1.3 * sx, 5.0, 7.2), P(0.9 * sx, 1.8, 7.6), col);
    }
    for (const sx of [1, -1]) O(mb, x + 0.5 * sx * c, y + 0.35, z - 0.5 * sx * s, 0.15, 0.35, 0.15, C.dark);
  }

  function cvn() {
    const mb = MB(), G = CARRIER_GEO.CVN, Y = G.top;
    // 船殼：水線下紅色防污漆
    mb.loft([[-168, 2.5, 11.5, 5], [-152, 10, 12.5, 3.5], [-120, 17, 13.25, 2.25], [-60, 20, 13.25, 2.25], [118, 20, 13.25, 2.25], [148, 18.5, 12.5, 3], [159, 17, 12, 3.5]], 16,
      (th) => (Math.cos(th) < -0.55 ? C.red : C.hull), { square: true, capEnd: true });
    // 飛行甲板
    for (const r of G.rects) slab(mb, r[0], r[1], r[2], r[3], G.bottom, Y, C.deck, C.hull2);
    const y = Y + 0.06;
    // 斜角降落區：邊線、虛線中線、攔截索
    const L = G.land, dx = L.x1 - L.x0, dz = L.z1 - L.z0, n = Math.hypot(dx, dz), px = -dz / n, pz = dx / n;
    for (const off of [-12, 12]) stripe(mb, y, L.x0 + px * off, L.z0 + pz * off, L.x1 + px * off, L.z1 + pz * off, 0.7, C.white);
    dashed(mb, y + 0.01, L.x0, L.z0, L.x1, L.z1, 0.8, C.white, 9, 7);
    for (const wz of G.wires) {
      const t = (wz - L.z0) / dz, cx = L.x0 + dx * t;
      stripe(mb, y + 0.03, cx - px * 13, wz - pz * 13, cx + px * 13, wz + pz * 13, 0.45, C.dark);
    }
    stripe(mb, y, L.x0 - 9, 158, L.x0 + 9, 158, 1.2, C.white);          // 船艉 ramp 標線
    // 彈射器軌道（兩條）+ 噴流擋板
    for (const cx of [G.catX, 10]) {
      stripe(mb, y + 0.02, cx, G.catZ0, cx, G.catZ1 + 4, 0.6, C.dark);
      stripe(mb, y + 0.01, cx - 1.6, G.catZ0 + 2, cx - 1.6, G.catZ1 + 6, 0.25, C.yellow);
      M2().obox(mb, cx, Y + 1.6, G.catZ0 + 9, 6, 0.2, 1.6, C.hull2, -1.0, 0);
    }
    // 艦艏中線、右舷安全線、升降機外框
    dashed(mb, y, 4, -164, 4, -40, 0.5, C.white, 6, 6);
    stripe(mb, y, 11, -140, 11, 150, 0.4, C.yellow);
    for (const [ex, ez] of [[24, -70], [24, 40], [24, 85]]) {
      stripe(mb, y, ex - 18, ez - 9, ex, ez - 9, 0.35, C.white); stripe(mb, y, ex - 18, ez + 9, ex, ez + 9, 0.35, C.white);
      stripe(mb, y, ex - 18, ez - 9, ex - 18, ez + 9, 0.35, C.white);
    }
    // 艦島
    const I = G.island, O = M2().obox;
    O(mb, 17, Y + 11, 4, 4.8, 11, 24, C.hull, 0, 0, C.hull2);
    O(mb, 17, Y + 24.5, -4, 5.4, 2.6, 14, C.hull, 0, 0, C.hull2);
    O(mb, 17, Y + 24.8, -18.1, 5.2, 1.0, 0.1, C.win);
    for (const sx of [1, -1]) O(mb, 17 + 5.5 * sx, Y + 24.8, -4, 0.1, 1.0, 12, C.win);
    O(mb, 17, Y + 30, 4, 3.2, 3, 7, C.hull2);
    O(mb, 17, Y + 38, 6, 0.6, 7.5, 0.6, C.hull2);                         // 桅杆
    O(mb, 17, Y + 41, 6, 3.4, 0.25, 0.25, C.hull2);
    for (const sx of [1, -1]) O(mb, 17 + 5.0 * sx, Y + 15, 18, 0.15, 3.2, 3.2, [0.78, 0.8, 0.8, 0.3]);   // 相位陣列雷達面板
    void I;
    // 近迫武器（CIWS）
    for (const [x, z] of [[22, -150], [-34, 100], [21, 150], [-20, -148]]) M2().sphere(mb, x, Y + 2.2, z, 1.6, [0.86, 0.87, 0.86, 0.3], 8);
    // 甲板上的艦載機
    const jets = [[17, 44, 0.9], [17, 60, 0.9], [17, 76, 0.9], [17, 92, 0.9], [16, 110, 0.9], [15, -96, -0.6], [15, -116, -0.6], [-2, 38, 1.6], [-10, -10, 2.4]];
    for (const [x, z, r] of jets) deckJet(mb, x, Y, z, r, C.jet, true);
    deckJet(mb, 10, Y, -20, 0, C.jet, false);                               // 在彈射器上待命
    return mb.build();
  }

  function cvr() {
    const mb = MB(), G = CARRIER_GEO.CVR, Y = G.top, O = M2().obox;
    mb.loft([[-156, 2.5, 11, 5], [-140, 10, 12.5, 3], [-110, 16.5, 12.75, 2.75], [-40, 19, 12.75, 2.75], [110, 19, 12.75, 2.75], [140, 17, 12, 3.5], [149, 15.5, 11.5, 4]], 16,
      (th) => (Math.cos(th) < -0.55 ? C.red : C.rhull), { square: true, capEnd: true });
    for (const r of G.rects) slab(mb, r[0], r[1], r[2], r[3], G.bottom, Y, C.rdeck, C.rhull2);
    // 滑躍甲板（上翹的艦艏）
    const [z0, z1] = G.skiZ, n = 6;
    for (let i = 0; i < n; i++) {
      const a = i / n, b = (i + 1) / n;
      const za = z1 + (z0 - z1) * a, zb = z1 + (z0 - z1) * b;
      const ya = Y + G.ramp * a * a, yb = Y + G.ramp * b * b;
      const wa = 20 - 7 * a, wb = 20 - 7 * b;
      mb.quad(new Vec3(-wa, ya, za), new Vec3(wa, ya, za), new Vec3(wb, yb, zb), new Vec3(-wb, yb, zb), C.rdeck);
      for (const sx of [1, -1]) mb.quad(new Vec3(wa * sx, ya, za), new Vec3(wb * sx, yb, zb), new Vec3(wb * sx, G.bottom, zb), new Vec3(wa * sx, G.bottom, za), C.rhull2);
    }
    mb.quad(new Vec3(-13, Y + G.ramp, z0), new Vec3(13, Y + G.ramp, z0), new Vec3(13, G.bottom, z0), new Vec3(-13, G.bottom, z0), C.rhull2);
    const y = Y + 0.06;
    // 標線：斜角降落區、起飛跑道中線
    stripe(mb, y, -6, 150, -26, -26, 0.7, C.rmark);
    dashed(mb, y, 0, -120, 0, 40, 0.6, C.white, 8, 7);
    for (const wz of [110, 122, 134]) stripe(mb, y + 0.02, -18, wz - 3, 4, wz + 1, 0.45, C.dark);
    // 艦島（較高、帶煙囪）
    O(mb, 16.5, Y + 12, 16, 4.5, 12, 28, C.rhull, 0, 0, C.rhull2);
    O(mb, 16.5, Y + 26, 6, 5, 3, 14, C.rhull, 0, 0, C.rhull2);
    O(mb, 16.5, Y + 26.2, -8.1, 4.8, 1.0, 0.1, C.win);
    O(mb, 16.5, Y + 28, 30, 3.6, 5, 6, C.rhull2);                          // 煙囪
    O(mb, 16.5, Y + 33.2, 30, 3.4, 0.3, 5.6, C.dark);
    O(mb, 16.5, Y + 36, 2, 0.6, 8, 0.6, C.rhull2);
    O(mb, 16.5, Y + 39, 2, 3.2, 0.25, 0.25, C.rhull2);
    // 艦艏垂直發射器與近迫武器
    for (let i = 0; i < 3; i++) O(mb, -8 + i * 8, Y + 0.25, -100, 3, 0.25, 6, [0.3, 0.32, 0.34, 0.3]);
    for (const [x, z] of [[20, -112], [-19, -110], [19, 140], [-31, 96]]) M2().sphere(mb, x, Y + 2.2, z, 1.6, [0.75, 0.77, 0.78, 0.3], 8);
    const jets = [[14, 60, 0.9], [14, 76, 0.9], [14, 92, 0.9], [14, 108, 0.9], [-26, 40, -0.9], [-26, 58, -0.9], [8, -60, 0], [-8, -60, 0]];
    for (const [x, z, r] of jets) deckJet(mb, x, Y, z, r, C.jetR, Math.abs(r) > 0.1);
    return mb.build();
  }

  // 巨怪在水下的巨大黑影（半徑 1，繪製時縮放）
  function smShadow() {
    const mb = MB(), n = 28, col = [0.05, 0.13, 0.17, 0.0];
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2, r = 1 + 0.18 * Math.sin(a * 4) + 0.1 * Math.cos(a * 7);
      pts.push(new Vec3(Math.cos(a) * r, 0, Math.sin(a) * r * 1.25));
    }
    const c = new Vec3(0, 0, 0);
    for (let i = 0; i < n; i++) mb.tri(c, pts[(i + 1) % n], pts[i], col);
    return mb.build();
  }

  const MESHES = { g_cvn: cvn, g_cvr: cvr, sm_shadow: smShadow };
  FL.models4 = { MESHES, CARRIER_GEO };
})(window.FL);
