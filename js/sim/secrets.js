'use strict';
/*
 * 地圖上的隱藏彩蛋（固定地點，所有任務都在，新手教學除外）：
 *  - 山頂秘密基地：南方山區一座被削平的山頂，有機庫、雷達、圍籬；停機坪上停著一架墜毀的飛碟，
 *    穿白袍的研究員正圍著一個綠色小個子。發現後，有機會引來外星同伴（UFO）
 *  - 露營客：西邊山坡上的帳篷、營火、休旅車，低空飛過會對你揮手；飛太低太快會把帳篷吹倒；
 *    用噴射背包降落在營地旁，他們會請你吃烤棉花糖（體力恢復）
 *  - 孤島 SOS：海灣西側的小島，沙灘上用石頭排出 SOS，三名受困者揮手求救、烽火冒著煙柱；
 *    低空通過回報座標（或用噴射背包降落在島上），海巡救難直升機會飛來一個個吊掛救起
 */
(function (FL) {
  const { Vec3, Quat, clamp, rand } = FL;
  const TR = FL.terrain, S = TR.SITES;
  const geo = () => FL.eggs.geo;
  const IDQ = new Quat();
  const PK = 1.3;   // 人物放大一點，從空中比較看得到
  const xyz = (v) => [v.x, v.y, v.z];

  /* ================= 幾何工具 ================= */
  // 兩點之間的方柱（四肢、欄杆、樹幹）
  const FACES = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
  function seg(mb, a, b, w, col, w2) {
    const d = Vec3.sub(b, a), L = d.len();
    if (L < 1e-4) return;
    const f = d.clone().scale(1 / L);
    const up = Math.abs(f.y) < 0.9 ? new Vec3(0, 1, 0) : new Vec3(1, 0, 0);
    const s = f.cross(up).normalize(), u = f.cross(s).normalize();
    const wb = w2 === undefined ? w : w2;
    const P = (o, i, j, ww) => o.clone().addScaled(s, i * ww).addScaled(u, j * ww);
    const c = [P(a, -1, -1, w), P(a, 1, -1, w), P(a, 1, 1, w), P(a, -1, 1, w), P(b, -1, -1, wb), P(b, 1, -1, wb), P(b, 1, 1, wb), P(b, -1, 1, wb)];
    for (const q of FACES) mb.quad(c[q[0]], c[q[1]], c[q[2]], c[q[3]], col);
  }
  function box(mb, x, y, z, hx, hy, hz, col, ry = 0, rx = 0) { geo().obox(mb, x, y, z, hx, hy, hz, rx, col, ry); }
  function disc(mb, x, y, z, r, col, n = 16) {
    for (let i = 0; i < n; i++) {
      const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
      mb.tri(new Vec3(x, y, z), new Vec3(x + Math.cos(a0) * r, y, z + Math.sin(a0) * r), new Vec3(x + Math.cos(a1) * r, y, z + Math.sin(a1) * r), col);
    }
  }
  // 三角帳篷（沿 z 軸的三稜柱），可壓扁（倒塌）
  function prismTent(mb, x, z, ry, w, h, l, col, down) {
    const c = Math.cos(ry), s = Math.sin(ry);
    const P = (lx, ly, lz) => new Vec3(x + lx * c + lz * s, ly, z - lx * s + lz * c);
    const hh = down ? 0.28 : h, ww = down ? w * 1.25 : w;
    const a = P(-ww / 2, 0.02, -l / 2), b = P(ww / 2, 0.02, -l / 2), t = P(0, hh, -l / 2);
    const a2 = P(-ww / 2, 0.02, l / 2), b2 = P(ww / 2, 0.02, l / 2), t2 = P(0, hh, l / 2);
    mb.quad(a, t, t2, a2, col); mb.quad(b, t, t2, b2, col);
    const dark = [col[0] * 0.55, col[1] * 0.55, col[2] * 0.55, 0.1];
    mb.tri(a, b, t, down ? col : dark); mb.tri(a2, b2, t2, col);
  }
  // 人物（腳在 y=0、面向 -z）。frame：0 手放下、1 / 2 揮手兩格
  const SKIN = [0.93, 0.76, 0.62, 0.1];
  function person(mb, o) {
    const k = (o.k || 1) * PK, c = Math.cos(o.ry || 0), s = Math.sin(o.ry || 0);
    const R = (lx, ly, lz) => new Vec3(o.x + (lx * c + lz * s) * k, o.y + ly * k, o.z + (-lx * s + lz * c) * k);
    const limb = (a, b, w, col, w2) => seg(mb, R(...a), R(...b), w * k, col, w2 === undefined ? undefined : w2 * k);
    limb([0.1, 0, 0], [0.1, 0.84, 0], 0.075, o.pa); limb([-0.1, 0, 0], [-0.1, 0.84, 0], 0.075, o.pa);
    limb([0, 0.82, 0], [0, 1.42, 0], 0.19, o.sh, 0.21);
    if (o.coat) limb([0, 0.42, 0], [0, 0.9, 0], 0.2, o.coat, 0.19);
    geo().sphere(mb, ...xyz(R(0, 1.61, 0)), 0.13 * k, o.sk || SKIN);
    if (o.hat) geo().lathe(mb, ...xyz(R(0, 1.68, 0)), [[0.17 * k, 0, o.hat], [0.14 * k, 0.03 * k, o.hat], [0.12 * k, 0.1 * k, o.hat], [0.001, 0.13 * k, o.hat]], 8);
    else if (o.hair) geo().lathe(mb, ...xyz(R(0, 1.63, 0.01)), [[0.14 * k, 0, o.hair], [0.12 * k, 0.07 * k, o.hair], [0.001, 0.12 * k, o.hair]], 8);
    const f = o.frame || 0;
    for (const sx of [-1, 1]) {
      const sh = [sx * 0.25, 1.38, 0];
      const hand = f === 0 ? [sx * 0.29, 0.84, 0.02] : f === 1 ? [sx * 0.62, 1.95, 0] : [sx * 0.34, 2.06, -0.05];
      limb(sh, hand, 0.05, o.arm || o.sh);
    }
  }
  // 綠色小個子（外星人）
  function alien(mb, o) {
    const k = (o.k || 1) * PK, c = Math.cos(o.ry || 0), s = Math.sin(o.ry || 0);
    const R = (lx, ly, lz) => new Vec3(o.x + (lx * c + lz * s) * k, o.y + ly * k, o.z + (-lx * s + lz * c) * k);
    const GR = [0.45, 0.82, 0.4, 0.5], EYE = [0.03, 0.03, 0.04, 1.0];
    const limb = (a, b, w, col) => seg(mb, R(...a), R(...b), w * k, col);
    limb([0.07, 0, 0], [0.07, 0.42, 0], 0.04, GR); limb([-0.07, 0, 0], [-0.07, 0.42, 0], 0.04, GR);
    limb([0, 0.4, 0], [0, 0.78, 0], 0.11, GR, 0.12);
    geo().sphere(mb, ...xyz(R(0, 1.02, 0)), 0.26 * k, GR);
    for (const sx of [-1, 1]) {
      box(mb, ...xyz(R(sx * 0.1, 1.04, -0.22)), 0.075 * k, 0.045 * k, 0.03 * k, EYE, (o.ry || 0) + sx * 0.35);
      const f = o.frame || 0;
      const hand = f === 0 ? [sx * 0.2, 0.42, 0] : f === 1 ? [sx * 0.42, 1.0, 0] : [sx * 0.22, 1.1, -0.05];
      limb([sx * 0.12, 0.74, 0], hand, 0.03, GR);
    }
  }

  /* ================= 地點座標 ================= */
  const A = S.alien, C = S.camp, I = S.island;
  let siteH = null;
  function heights() {
    if (!siteH) siteH = { alien: TR.height(A.x, A.z), camp: TR.height(C.x, C.z) };
    return siteH;
  }
  // 孤島：SOS 朝向基地方向的沙灘
  const toBase = new Vec3(-I.x, 0, -I.z).normalize();          // 島 → 基地（radial）
  const right = new Vec3(toBase.z, 0, -toBase.x);               // 從基地看過去的「右手邊」
  const islandAng = Math.atan2(toBase.z, toBase.x);
  const onIsland = (d, da) => new Vec3(I.x + Math.cos(islandAng + da) * d, 0, I.z + Math.sin(islandAng + da) * d);
  const SURV = [-0.034, 0, 0.036].map((da, i) => { const p = onIsland(206 + i * 2, da); p.y = TR.surface(p.x, p.z); return p; });
  const FIRE = (() => { const p = onIsland(214, -0.085); p.y = TR.surface(p.x, p.z); return p; })();
  const CAMPFIRE = () => new Vec3(C.x, heights().camp + 0.3, C.z + 3);
  const BEACON = () => new Vec3(A.x + 45, heights().alien + 31, A.z - 45);
  const UFO_POS = () => new Vec3(A.x + 4, heights().alien + 1.5, A.z - 6);
  const UFO_Q = Quat.fromEuler(0.7, 0.16, -0.1);

  /* ================= 模型 ================= */
  function baseMesh() {
    const mb = geo().MB();
    const CON = [0.52, 0.52, 0.5, 0.15], MET = [0.55, 0.58, 0.52, 0.5], DARK = [0.12, 0.12, 0.13, 0.1], WH = [0.88, 0.88, 0.86, 0.3];
    const OL = [0.33, 0.37, 0.24, 0.25], RED = [0.75, 0.15, 0.12, 0.3], STEEL = [0.62, 0.64, 0.66, 0.7], YEL = [0.92, 0.76, 0.12, 0.2];
    // 混凝土停機坪
    mb.quad(new Vec3(-80, 0.12, -80), new Vec3(80, 0.12, -80), new Vec3(80, 0.12, 80), new Vec3(-80, 0.12, 80), CON);
    // 拱形機庫（朝東開口）
    const hx = -32, hz = -26, R = 14, L = 23, n = 12;
    for (let i = 0; i < n; i++) {
      const a0 = i / n * Math.PI, a1 = (i + 1) / n * Math.PI;
      const p = (a, x) => new Vec3(hx + x, Math.sin(a) * R, hz + Math.cos(a) * R);
      mb.quad(p(a0, -L), p(a1, -L), p(a1, L), p(a0, L), MET);
      mb.tri(new Vec3(hx - L, 0, hz), p(a0, -L), p(a1, -L), MET);
      mb.quad(p(a0, L - 0.4), p(a1, L - 0.4), p(a1, L - 1.2), p(a0, L - 1.2), DARK);
    }
    mb.quad(new Vec3(hx - L, 0.15, hz - R), new Vec3(hx + L, 0.15, hz - R), new Vec3(hx + L, 0.15, hz + R), new Vec3(hx - L, 0.15, hz + R), DARK);
    // 雷達塔與碟形天線
    const rx = 45, rz = -45;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) seg(mb, new Vec3(rx + sx * 2.4, 0, rz + sz * 2.4), new Vec3(rx + sx * 0.7, 28, rz + sz * 0.7), 0.18, STEEL);
    for (let y = 5; y < 28; y += 5.5) {
      const w = 2.4 - y / 28 * 1.7;
      seg(mb, new Vec3(rx - w, y, rz - w), new Vec3(rx + w, y, rz - w), 0.08, STEEL); seg(mb, new Vec3(rx - w, y, rz + w), new Vec3(rx + w, y, rz + w), 0.08, STEEL);
      seg(mb, new Vec3(rx - w, y, rz - w), new Vec3(rx - w, y, rz + w), 0.08, STEEL); seg(mb, new Vec3(rx + w, y, rz - w), new Vec3(rx + w, y, rz + w), 0.08, STEEL);
    }
    geo().lathe(mb, rx, 28.5, rz, [[0.4, 0, WH], [3.5, 1.2, WH], [5.5, 2.6, WH], [5.6, 2.8, WH], [0.3, 1.0, WH]], 14);
    seg(mb, new Vec3(rx, 28, rz), new Vec3(rx, 33, rz), 0.12, STEEL);
    // 實驗室貨櫃屋
    for (const z of [18, 30]) {
      box(mb, 32, 1.7, z, 7, 1.6, 2.2, WH);
      for (const x of [27, 31, 35]) box(mb, x, 2.1, z - 2.25, 0.9, 0.5, 0.05, DARK);
      box(mb, 25.4, 1.4, z, 0.6, 1.3, 1.0, DARK);
    }
    // 直升機坪
    disc(mb, -6, 0.2, 46, 11, [0.22, 0.24, 0.25, 0.1], 20);
    box(mb, -9, 0.26, 46, 0.7, 0.04, 4, WH); box(mb, -3, 0.26, 46, 0.7, 0.04, 4, WH); box(mb, -6, 0.26, 46, 2.3, 0.04, 0.6, WH);
    // 圍籬
    const FR = 98, posts = 52;
    for (let i = 0; i < posts; i++) {
      const a = i / posts * Math.PI * 2, b = (i + 1) / posts * Math.PI * 2;
      if (i === 13 || i === 12) continue;   // 大門
      const pa = new Vec3(Math.cos(a) * FR, 0, Math.sin(a) * FR), pb = new Vec3(Math.cos(b) * FR, 0, Math.sin(b) * FR);
      seg(mb, pa, pa.clone().add(new Vec3(0, 2.6, 0)), 0.07, STEEL);
      for (const y of [1.1, 2.4]) seg(mb, pa.clone().add(new Vec3(0, y, 0)), pb.clone().add(new Vec3(0, y, 0)), 0.025, STEEL);
    }
    // 大門與警衛亭
    const ga = 12.5 / posts * Math.PI * 2, gp = new Vec3(Math.cos(ga) * FR, 0, Math.sin(ga) * FR);
    box(mb, gp.x - 6, 1.4, gp.z, 1.4, 1.4, 1.4, WH);
    seg(mb, gp.clone().add(new Vec3(-4, 1.1, 0)), gp.clone().add(new Vec3(5, 1.1, 0)), 0.1, RED);
    // 探照燈柱
    for (const [x, z] of [[-70, -70], [70, -70], [70, 70], [-70, 70]]) {
      seg(mb, new Vec3(x, 0, z), new Vec3(x, 12, z), 0.15, STEEL);
      box(mb, x, 12.3, z, 0.8, 0.5, 0.8, DARK);
    }
    // 吉普車
    for (const [x, z, ry] of [[-12, 30, 0.3], [-18, 34, 0.2]]) {
      box(mb, x, 1.0, z, 1.0, 0.55, 2.2, OL, ry); box(mb, x, 1.75, z + 0.4, 0.95, 0.35, 1.0, OL, ry);
      for (const [wx, wz] of [[-1, -1.4], [1, -1.4], [-1, 1.4], [1, 1.4]]) box(mb, x + wx * Math.cos(ry) + wz * Math.sin(ry), 0.45, z - wx * Math.sin(ry) + wz * Math.cos(ry), 0.18, 0.45, 0.45, DARK, ry);
    }
    // 飛碟周圍的警戒線與工作燈
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2, b = (i + 1) / 10 * Math.PI * 2, r = 17;
      const pa = new Vec3(4 + Math.cos(a) * r, 0, -6 + Math.sin(a) * r), pb = new Vec3(4 + Math.cos(b) * r, 0, -6 + Math.sin(b) * r);
      seg(mb, pa, pa.clone().add(new Vec3(0, 1.0, 0)), 0.05, YEL);
      seg(mb, pa.clone().add(new Vec3(0, 0.95, 0)), pb.clone().add(new Vec3(0, 0.95, 0)), 0.02, YEL);
    }
    // 研究員（白袍）與衛兵
    const sci = { sh: WH, coat: WH, pa: [0.2, 0.22, 0.28, 0.2], hair: [0.25, 0.18, 0.12, 0.2] };
    person(mb, Object.assign({ x: 15, y: 0, z: 0, ry: -1.3 }, sci));
    person(mb, Object.assign({ x: 18, y: 0, z: 7, ry: -2.2 }, sci));
    person(mb, Object.assign({ x: 9, y: 0, z: 9, ry: 2.6 }, sci, { hair: [0.6, 0.6, 0.6, 0.2] }));
    person(mb, Object.assign({ x: -4, y: 0, z: 5, ry: 0.8 }, sci, { frame: 0 }));
    const sold = { sh: OL, pa: OL, hat: [0.26, 0.3, 0.18, 0.3] };
    person(mb, Object.assign({ x: gp.x - 2, y: 0, z: gp.z - 3, ry: Math.PI }, sold));
    person(mb, Object.assign({ x: gp.x + 3, y: 0, z: gp.z - 3, ry: Math.PI }, sold));
    return mb.build();
  }

  function campMesh() {
    const mb = geo().MB();
    const STONE = [0.5, 0.5, 0.48, 0.1], LOG = [0.38, 0.25, 0.14, 0.1], ASH = [0.12, 0.1, 0.09, 0.1];
    const RED = [0.78, 0.14, 0.12, 0.6], DARK = [0.1, 0.1, 0.11, 0.3], GLASS = [0.2, 0.28, 0.34, 0.9], WOOD = [0.6, 0.45, 0.28, 0.2];
    // 營火
    disc(mb, 0, 0.05, 3, 0.75, ASH, 10);
    for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2; box(mb, Math.cos(a) * 0.85, 0.12, 3 + Math.sin(a) * 0.85, 0.16, 0.12, 0.13, STONE, a); }
    seg(mb, new Vec3(-0.5, 0.1, 2.7), new Vec3(0.5, 0.35, 3.3), 0.07, LOG); seg(mb, new Vec3(0.5, 0.1, 2.7), new Vec3(-0.4, 0.35, 3.3), 0.07, LOG);
    // 坐的木頭
    seg(mb, new Vec3(-2.6, 0.2, 2.0), new Vec3(-2.3, 0.2, 4.4), 0.2, LOG);
    seg(mb, new Vec3(1.7, 0.2, 5.0), new Vec3(3.0, 0.2, 3.2), 0.2, LOG);
    // 折疊桌、烤肉架、冰桶
    box(mb, 6, 0.75, 6, 0.9, 0.04, 0.5, WOOD);
    for (const [x, z] of [[-0.8, -0.4], [0.8, -0.4], [-0.8, 0.4], [0.8, 0.4]]) seg(mb, new Vec3(6 + x, 0, 6 + z), new Vec3(6 + x, 0.74, 6 + z), 0.025, DARK);
    box(mb, 7.8, 0.75, 4.4, 0.4, 0.12, 0.3, DARK); seg(mb, new Vec3(7.8, 0, 4.4), new Vec3(7.8, 0.65, 4.4), 0.04, DARK);
    box(mb, 4.6, 0.25, 7.2, 0.35, 0.25, 0.25, [0.15, 0.45, 0.85, 0.5]);
    // 紅色休旅車
    const cx = -12, cz = 9, ry = 0.6, c = Math.cos(ry), s = Math.sin(ry);
    const P = (lx, lz) => [cx + lx * c + lz * s, cz - lx * s + lz * c];
    box(mb, P(0, 0)[0], 0.95, P(0, 0)[1], 0.95, 0.5, 2.3, RED, ry);
    box(mb, P(0, 0.35)[0], 1.72, P(0, 0.35)[1], 0.9, 0.3, 1.55, RED, ry);
    box(mb, P(0, -1.22)[0], 1.7, P(0, -1.22)[1], 0.86, 0.26, 0.04, GLASS, ry);
    for (const sx of [-1, 1]) box(mb, P(sx * 0.91, 0.35)[0], 1.72, P(sx * 0.91, 0.35)[1], 0.03, 0.22, 1.3, GLASS, ry);
    for (const [wx, wz] of [[-1, -1.5], [1, -1.5], [-1, 1.5], [1, 1.5]]) box(mb, P(wx * 0.95, wz)[0], 0.4, P(wx * 0.95, wz)[1], 0.16, 0.4, 0.4, DARK, ry);
    box(mb, P(0, 0.35)[0], 2.12, P(0, 0.35)[1], 0.7, 0.12, 1.0, [0.2, 0.3, 0.6, 0.3], ry);   // 車頂行李箱
    return mb.build();
  }
  function tentsMesh(down) {
    const mb = geo().MB();
    prismTent(mb, -7, -4, 0.3, 2.6, 1.8, 3.2, [0.95, 0.5, 0.12, 0.25], down);
    prismTent(mb, -1, -11, -0.4, 2.2, 1.5, 2.8, [0.25, 0.55, 0.3, 0.25], down);
    const B = [0.2, 0.45, 0.9, 0.3];
    if (down) geo().lathe(mb, 5, 0, -7, [[1.9, 0, B], [1.6, 0.2, B], [0.001, 0.3, B]], 12);
    else geo().lathe(mb, 5, 0, -7, [[1.6, 0, B], [1.5, 0.6, B], [1.1, 1.15, B], [0.001, 1.45, B]], 12);
    return mb.build();
  }

  const LETTERS = { S: [[1, 1], [0, 1], [0, 0.5], [1, 0.5], [1, 0], [0, 0]], O: [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]] };
  function islandMesh() {
    const mb = geo().MB();
    const STONE = [0.94, 0.94, 0.9, 0.15], TRUNK = [0.45, 0.32, 0.2, 0.1], LEAF = [0.2, 0.55, 0.18, 0.2], LEAF2 = [0.28, 0.62, 0.22, 0.2];
    const WOOD = [0.55, 0.4, 0.25, 0.1], HULL = [0.85, 0.85, 0.82, 0.3], ASH = [0.12, 0.1, 0.09, 0.1], LOG = [0.38, 0.25, 0.14, 0.1];
    const L = (wx, wz) => new Vec3(wx - I.x, TR.surface(wx, wz), wz - I.z);
    // SOS：每個字 13 m 寬、22 m 高，字頭朝島中央
    const W = 13, H = 22, GAP = 6, total = W * 3 + GAP * 2;
    const C0 = new Vec3(I.x, 0, I.z).addScaled(toBase, 252);
    ['S', 'O', 'S'].forEach((ch, li) => {
      const u0 = -total / 2 + li * (W + GAP);
      const pts = LETTERS[ch].map(([px, py]) => C0.clone().addScaled(right, u0 + px * W).addScaled(toBase, -(py - 0.5) * H));
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.round(a.dist(b) / 2.3));
        for (let k = 0; k < n; k++) {
          const p = Vec3.lerp(a, b, k / n), q = L(p.x, p.z);
          box(mb, q.x, q.y + 0.25, q.z, 0.85, 0.32, 0.85, STONE, Math.random() * 3);
        }
      }
      const q = L(pts[pts.length - 1].x, pts[pts.length - 1].z);
      box(mb, q.x, q.y + 0.25, q.z, 0.85, 0.32, 0.85, STONE, 0.5);
    });
    // 椰子樹
    for (const [d, da, h] of [[60, 0.6, 9], [40, -1.4, 8], [95, 2.5, 10], [130, -0.4, 7.5]]) {
      const p = onIsland(d, da), b = L(p.x, p.z);
      const lean = new Vec3(Math.cos(da * 3), 0, Math.sin(da * 3)).scale(0.35);
      let prev = b.clone();
      for (let i = 1; i <= 4; i++) {
        const t = i / 4, q = b.clone().add(new Vec3(lean.x * h * t * t, h * t, lean.z * h * t * t));
        seg(mb, prev, q, 0.22 - t * 0.08, TRUNK); prev = q;
      }
      for (let i = 0; i < 7; i++) {
        const a = i / 7 * Math.PI * 2, dir = new Vec3(Math.cos(a), 0, Math.sin(a));
        const mid = prev.clone().addScaled(dir, 2.4).add(new Vec3(0, 0.6, 0)), tip = prev.clone().addScaled(dir, 4.6).add(new Vec3(0, -1.6, 0));
        const side = new Vec3(-dir.z, 0, dir.x).scale(0.7);
        mb.tri(prev, mid.clone().add(side), mid.clone().sub(side), i % 2 ? LEAF : LEAF2);
        mb.tri(mid.clone().add(side), tip, mid.clone().sub(side), i % 2 ? LEAF : LEAF2);
      }
    }
    // 簡易遮棚（兩根柱子 + 斜頂）
    { const p = onIsland(188, 0.12), b = L(p.x, p.z), r = right.clone().scale(2.2), f = toBase.clone().scale(1.8);
      const a1 = b.clone().add(r).add(f), a2 = b.clone().sub(r).add(f);
      seg(mb, a1, a1.clone().add(new Vec3(0, 2.2, 0)), 0.08, WOOD); seg(mb, a2, a2.clone().add(new Vec3(0, 2.2, 0)), 0.08, WOOD);
      mb.quad(a1.clone().add(new Vec3(0, 2.2, 0)), a2.clone().add(new Vec3(0, 2.2, 0)), b.clone().sub(r).sub(f).add(new Vec3(0, 0.3, 0)), b.clone().add(r).sub(f).add(new Vec3(0, 0.3, 0)), LEAF); }
    // 擱淺的小船
    { const p = onIsland(292, 0.32), b = L(p.x, p.z), ry = islandAng + 1.2;
      box(mb, b.x, b.y + 0.4, b.z, 0.9, 0.4, 2.6, HULL, ry, 0.12); box(mb, b.x, b.y + 0.85, b.z, 0.75, 0.06, 2.3, [0.15, 0.35, 0.6, 0.3], ry, 0.12); }
    // 烽火堆
    { const b = new Vec3(FIRE.x - I.x, FIRE.y, FIRE.z - I.z);
      disc(mb, b.x, b.y + 0.05, b.z, 1.1, ASH, 10);
      for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI; seg(mb, b.clone().add(new Vec3(Math.cos(a) * 1.1, 0.05, Math.sin(a) * 1.1)), b.clone().add(new Vec3(-Math.cos(a) * 0.4, 0.9, -Math.sin(a) * 0.4)), 0.08, LOG); } }
    return mb.build();
  }

  // 救難直升機（白底橘紅條紋）
  function heliMesh() {
    const mb = geo().MB();
    const WH = [0.92, 0.92, 0.9, 0.5], OR = [0.92, 0.32, 0.12, 0.5], GL = [0.15, 0.22, 0.28, 1.0], DK = [0.2, 0.2, 0.22, 0.4];
    mb.loft([[-5.2, 0.05, 0.05, 0.6], [-4.9, 0.8, 0.8, 0.5], [-4.0, 1.25, 1.2, 0.35], [-2.0, 1.4, 1.35, 0.3], [0.5, 1.4, 1.3, 0.35], [2.4, 1.1, 1.0, 0.55], [3.6, 0.55, 0.5, 0.8], [8.8, 0.24, 0.26, 1.1], [9.6, 0.2, 0.22, 1.2]], 12,
      (th, z) => (z < -3.6 && Math.cos(th) > -0.1 ? GL : (z > -1.5 && z < 1.2 && Math.abs(Math.cos(th)) < 0.4) ? OR : WH));
    mb.wing({ x: 0, y: 1.2, z: 8.2, c: 1.6 }, { x: 0, y: 3.4, z: 9.6, c: 0.9 }, 0.08, OR, false);
    for (const sx of [-1, 1]) {
      seg(mb, new Vec3(sx * 1.1, -1.0, -3.4), new Vec3(sx * 1.25, -1.55, -3.4), 0.06, DK);
      seg(mb, new Vec3(sx * 1.1, -1.0, 1.0), new Vec3(sx * 1.25, -1.55, 1.0), 0.06, DK);
      seg(mb, new Vec3(sx * 1.25, -1.6, -4.6), new Vec3(sx * 1.25, -1.6, 2.2), 0.07, DK);
    }
    seg(mb, new Vec3(0, 1.3, -0.6), new Vec3(0, 2.1, -0.6), 0.18, DK);
    return mb.build();
  }
  function rotorMesh() {
    const mb = geo().MB(), DK = [0.15, 0.15, 0.16, 0.4];
    for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2; seg(mb, new Vec3(0, 0, 0), new Vec3(Math.cos(a) * 7, 0, Math.sin(a) * 7), 0.14, DK, 0.1); }
    return mb.build();
  }

  const MESHES = { sec_base: baseMesh, sec_camp: campMesh, sec_tents: () => tentsMesh(false), sec_tents_down: () => tentsMesh(true), sec_island: islandMesh, sec_heli: heliMesh, sec_rotor: rotorMesh };
  const KINDS = {
    camper0: { sh: [0.85, 0.2, 0.18, 0.2], pa: [0.2, 0.25, 0.4, 0.2], hair: [0.18, 0.12, 0.08, 0.2] },
    camper1: { sh: [0.95, 0.8, 0.2, 0.2], pa: [0.35, 0.3, 0.22, 0.2], hat: [0.2, 0.45, 0.25, 0.2] },
    kid: { sh: [0.3, 0.75, 0.4, 0.2], pa: [0.25, 0.25, 0.5, 0.2], hair: [0.1, 0.08, 0.06, 0.2], k: 0.7 },
    surv0: { sh: [0.85, 0.83, 0.78, 0.1], pa: [0.4, 0.38, 0.34, 0.1], hair: [0.15, 0.1, 0.06, 0.2], arm: SKIN },
    surv1: { sh: [0.3, 0.45, 0.7, 0.1], pa: [0.55, 0.5, 0.4, 0.1], hair: [0.7, 0.55, 0.3, 0.2], arm: SKIN },
    surv2: { sh: [0.75, 0.3, 0.25, 0.1], pa: [0.3, 0.3, 0.32, 0.1], hat: [0.85, 0.8, 0.6, 0.1], arm: SKIN }
  };
  for (const k in KINDS) for (let f = 0; f < 3; f++) MESHES['sec_' + k + f] = () => { const mb = geo().MB(); person(mb, Object.assign({ x: 0, y: 0, z: 0, ry: 0, frame: f }, KINDS[k])); return mb.build(); };
  for (let f = 0; f < 3; f++) MESHES['sec_alien' + f] = () => { const mb = geo().MB(); alien(mb, { x: 0, y: 0, z: 0, ry: 0, frame: f }); return mb.build(); };

  /* ================= 狀態與發現 ================= */
  function state(w) {
    return w.secrets || (w.secrets = { alien: {}, camp: {}, island: { left: 3 }, heli: null, msgs: [], smokeT: 0, campT: 0 });
  }
  function later(st, t, fn) { st.msgs.push({ t, fn }); }
  function hdist(p, x, z) { return Math.hypot(p.x - x, p.z - z); }
  function found(w, key) {
    const first = FL.hangar ? FL.hangar.discover(key, w) : true;
    const s = w.stats.secrets || (w.stats.secrets = {});
    if (!s[key]) s[key] = first ? 'first' : 'again';
    return first;
  }
  function landedNear(P, x, z, r) { return P.isJetpack && P.onGround && P.data.gs < 4 && hdist(P.pos, x, z) < r; }

  function update(w, dt) {
    const st = state(w), P = w.player;
    for (let i = st.msgs.length - 1; i >= 0; i--) { const m = st.msgs[i]; m.t -= dt; if (m.t <= 0) { st.msgs.splice(i, 1); m.fn(); } }
    smoke(w, st, dt);
    updateHeli(w, st, dt);
    if (!P || !P.alive) return;
    const hs = heights();
    /* ---- 山頂秘密基地 ---- */
    const al = st.alien, dA = hdist(P.pos, A.x, A.z), relA = P.pos.y - hs.alien;
    if (!al.found && dA < 900 && relA < 700) {
      al.found = true;
      const first = found(w, 'alien');
      w.msg('下方山頂有一座地圖上沒有的基地……', 'warn', 5);
      w.sound('glitch');
      later(st, 2.5, () => w.msg('停機坪上那是——一架墜毀的飛碟？！穿白袍的研究員正圍著一個綠色的小個子', 'alert', 6));
      later(st, 7, () => w.msg('基地無線電：「這裡是氣象站。你什麼都沒看到。」' + (first ? '（新發現：秘密基地）' : ''), 'dim', 6));
      if (FL.eggs && (FL.eggs.mode('ufo') || Math.random() < 0.4) && !w.aircraft.some(a => a.isUFO)) {
        later(st, 22, () => { if (w.player && w.player.alive && !w.over) { w.msg('雷達：一個不明物體正高速飛向那座山頂——它們來找同伴了！', 'alert', 6); FL.eggs.spawnUFO(w); } });
      }
    }
    if (al.found && !al.alarm && dA < 300 && relA < 130) {
      al.alarm = true;
      w.msg('基地警報大作！地上的人全都抬頭看著你——那個綠色小個子在對你揮手', 'warn', 5);
    }
    if (al.found && !al.visit && landedNear(P, A.x, A.z, 120)) {
      al.visit = true;
      w.msg('衛兵：「平民不得進入！」……綠色小個子偷偷塞給你一顆會發光的石頭', 'ok', 6);
      P.hp = Math.min(100, P.hp + 25);
    }
    /* ---- 露營客 ---- */
    const cp = st.camp, dC = hdist(P.pos, C.x, C.z), relC = P.pos.y - hs.camp;
    if (!cp.found && dC < 700 && relC < 450) {
      cp.found = true;
      const first = found(w, 'camp');
      w.msg('山坡上有人在露營：帳篷、營火、烤肉架——他們正對你揮手！' + (first ? '（新發現：露營客）' : ''), 'ok', 6);
    }
    if (cp.found && !cp.down && dC < 230 && relC < 90 && P.data.V > 110) {
      cp.down = true;
      (w.stats.secrets || (w.stats.secrets = {})).tent = true;
      w.msg('你飛得太低，噴流把帳篷整個吹倒了！露營客氣得跳腳', 'warn', 6);
      w.sound('whoosh');
      for (let i = 0; i < 14; i++) w.fx.dust(new Vec3(C.x + rand(-12, 12), hs.camp + rand(0, 2), C.z + rand(-14, 6)));
    }
    if (!cp.snack && landedNear(P, C.x, C.z, 50)) {
      cp.snack = true;
      if (!cp.found) { cp.found = true; found(w, 'camp'); }
      (w.stats.secrets || (w.stats.secrets = {})).snack = true;
      P.hp = Math.min(100, P.hp + 40);
      w.msg('露營客請你吃烤棉花糖：「噴射背包好酷！」（體力 +40）', 'ok', 6);
      w.sound('pickup');
    }
    /* ---- 孤島 SOS ---- */
    const il = st.island, dI = hdist(P.pos, I.x, I.z);
    if (!il.found && dI < 1600 && P.pos.y < 700) {
      il.found = true;
      const first = found(w, 'island');
      w.msg('小島的沙灘上用石頭排著「SOS」！三個人正對你拚命揮手' + (first ? '（新發現：孤島受困者）' : ''), 'alert', 6);
      if (!il.reported) later(st, 3, () => { if (!il.reported) w.msg('從他們頭上低空通過（150 m 以下）回報座標，救難隊就會出動', 'info', 7); });
    }
    if (il.found && !il.reported && il.left > 0) {
      const dp = hdist(P.pos, SURV[1].x, SURV[1].z);
      if (dp < 450 && P.pos.y < SURV[1].y + 160) report(w, st, '已回報座標！海巡救難直升機出動，約 1 分半後抵達');
      else if (landedNear(P, SURV[1].x, SURV[1].z, 90)) {
        (w.stats.secrets || (w.stats.secrets = {})).isleVisit = true;
        report(w, st, '你降落在小島上：「別擔心，救難直升機馬上就來！」（已回報座標）');
      }
    }
    // 空投補給箱落在島上：送給受困者
    if (il.left > 0 && !il.crate && w.supply) {
      for (const d of w.supply.drops) {
        if (d.landed && hdist(d.pos, I.x, I.z) < 330) {
          il.crate = true; (w.stats.secrets || (w.stats.secrets = {})).crate = true;
          w.msg('受困者收到補給箱，開心地打開了！（水和食物）', 'ok', 5);
          break;
        }
      }
    }
  }

  function report(w, st, text) {
    const il = st.island;
    il.reported = true;
    w.msg(text, 'ok', 6);
    w.sound('lock');
    const from = new Vec3(I.x, 0, I.z).addScaled(toBase, 7000);
    st.heli = { pos: new Vec3(from.x, 320, from.z), hdg: Math.atan2(-toBase.x, toBase.z), phase: 'in', t: 0, rotor: 0, vel: new Vec3(), cable: 0 };
  }

  function updateHeli(w, st, dt) {
    const H = st.heli;
    if (!H) return;
    H.t += dt; H.rotor += dt * 28;
    const il = st.island;
    let target, sp = 70;
    if (H.phase === 'in' || H.phase === 'hoist') {
      const sv = SURV[Math.max(0, 3 - il.left)] || SURV[1];
      target = new Vec3(sv.x, sv.y + 24, sv.z);
      const d = H.pos.dist(target);
      sp = Math.min(70, d * 0.35 + 2);
      if (H.phase === 'in' && d < 25) { H.phase = 'hoist'; H.hoistT = 0; w.msg('救難直升機抵達，開始吊掛救援', 'ok', 4); }
      if (H.phase === 'hoist') {
        H.hoistT += dt;
        H.cable = Math.min(1, H.hoistT / 2.5);
        if (H.hoistT > 5 && d < 30) {
          il.left--; H.hoistT = 0; H.cable = 0;
          w.msg('救起受困者 ' + (3 - il.left) + ' / 3', 'ok', 3);
          w.sound('pickup');
          if (il.left <= 0) {
            H.phase = 'out'; H.t = 0;
            const first = found(w, 'rescue');
            w.msg('受困者全數獲救！海巡：「感謝你的協助，飛行員！」' + (first ? '（新成就：孤島救援）' : ''), 'ok', 7);
          }
        }
      }
    } else {
      target = H.pos.clone().addScaled(toBase, 2000); target.y = 600;
      if (H.t > 50) { st.heli = null; return; }
    }
    const to = Vec3.sub(target, H.pos), dl = to.len();
    const want = dl > 0.5 ? to.scale(Math.min(sp, dl * 2) / dl) : new Vec3();
    H.vel = Vec3.lerp(H.vel, want, 1 - Math.exp(-1.5 * dt));
    H.pos.addScaled(H.vel, dt);
    const hv = Math.hypot(H.vel.x, H.vel.z);
    if (hv > 3) H.hdg = Math.atan2(H.vel.x, -H.vel.z);
    H.pitch = -Math.min(hv / 70, 1) * 0.18;
    const g = TR.surface(H.pos.x, H.pos.z);
    if (H.pos.y < g + 12) H.pos.y = g + 12;
    // 旋翼下洗：低空時海面 / 沙地揚起水霧
    H.washT = (H.washT || 0) + dt;
    if (H.pos.y - g < 45 && H.washT > 0.12) {
      H.washT = 0;
      const p = new Vec3(H.pos.x + rand(-8, 8), g + 0.5, H.pos.z + rand(-8, 8));
      if (TR.height(p.x, p.z) < 0) w.fx.wake(p, 0.6); else w.fx.dust(p);
    }
  }

  function smoke(w, st, dt) {
    const P = w.player;
    if (!P) return;
    st.smokeT += dt; st.campT += dt;
    // 孤島烽火：粗大的煙柱（受困者還在時才有），遠遠就看得到
    if (st.island.left > 0 && st.smokeT > 0.35 && hdist(P.pos, I.x, I.z) < 32000) {
      st.smokeT = 0;
      const W = w.weather.wind;
      w.fx.spawn({ p: FIRE.clone().add(new Vec3(rand(-0.6, 0.6), 1, rand(-0.6, 0.6))), v: new Vec3(W.x * 0.3 + rand(-0.6, 0.6), rand(11, 14), W.z * 0.3 + rand(-0.6, 0.6)),
        life: rand(48, 58), s0: 5, s1: rand(80, 115), c0: [0.58, 0.58, 0.58, 0.62], c1: [0.8, 0.81, 0.84, 0], drag: 0.02, fadeIn: 0.6 });
    }
    // 營火：小小的炊煙
    if (st.campT > 0.45 && hdist(P.pos, C.x, C.z) < 9000) {
      st.campT = 0;
      w.fx.spawn({ p: CAMPFIRE().add(new Vec3(0, 0.4, 0)), v: new Vec3(rand(-0.3, 0.3), rand(1.5, 2.5), rand(-0.3, 0.3)), life: rand(8, 12), s0: 0.6, s1: 7,
        c0: [0.55, 0.55, 0.55, 0.45], c1: [0.75, 0.75, 0.78, 0], drag: 0.2, fadeIn: 0.3 });
    }
  }

  /* ================= 繪製 ================= */
  function frame(time, near) { return near ? 1 + (Math.floor(time * 3) % 2) : 0; }
  function draw(R, w, time) {
    const cam = R.cam.pos, hs = heights(), st = w ? state(w) : null;
    const P = w && w.player, far = 15000;
    // 山頂秘密基地
    if (hdist(cam, A.x, A.z) < far) {
      R.drawObject('sec_base', IDQ, new Vec3(A.x, hs.alien, A.z));
      R.drawObject('ufo', UFO_Q, UFO_POS(), 0.9, [0.85, 0.9, 0.88]);
      const near = P && hdist(P.pos, A.x, A.z) < 1500;
      R.drawObject('sec_alien' + frame(time, near), Quat.fromEuler(-1.9, 0, 0), new Vec3(A.x + 12, hs.alien, A.z + 3));
    }
    // 露營客
    if (hdist(cam, C.x, C.z) < far) {
      const o = new Vec3(C.x, hs.camp, C.z);
      R.drawObject('sec_camp', IDQ, o);
      R.drawObject(st && st.camp.down ? 'sec_tents_down' : 'sec_tents', IDQ, o);
      const near = P && hdist(P.pos, C.x, C.z) < 1000;
      const angry = st && st.camp.down;
      const f = angry ? 2 - (Math.floor(time * 6) % 2) : frame(time, near);
      const hop = angry ? Math.abs(Math.sin(time * 8)) * 0.35 : 0;
      R.drawObject('sec_camper0' + f, Quat.fromEuler(2.8, 0, 0), new Vec3(C.x - 1.8, hs.camp + hop, C.z + 5.2));
      R.drawObject('sec_camper1' + f, Quat.fromEuler(-0.9, 0, 0), new Vec3(C.x + 2.2, hs.camp + hop, C.z + 1.4));
      R.drawObject('sec_kid' + frame(time + 0.17, near || angry), Quat.fromEuler(0.4, 0, 0), new Vec3(C.x + 0.6, hs.camp + Math.abs(Math.sin(time * 7)) * (near ? 0.3 : 0), C.z + 6.4));
    }
    // 孤島
    if (hdist(cam, I.x, I.z) < far + 3000) {
      R.drawObject('sec_island', IDQ, new Vec3(I.x, 0, I.z));
      const left = st ? st.island.left : 3, near = P && hdist(P.pos, I.x, I.z) < 3000;
      for (let i = 3 - left; i < 3; i++) {
        const p = SURV[i], f = frame(time + i * 0.21, near);
        const hop = near ? Math.abs(Math.sin(time * 5 + i)) * 0.4 : 0;
        R.drawObject('sec_surv' + i + f, Quat.fromEuler(islandAng + Math.PI / 2 + (i - 1) * 0.3, 0, 0), new Vec3(p.x, p.y + hop, p.z));
      }
    }
    // 救難直升機
    const H = st && st.heli;
    if (H && H.pos.dist(cam) < 20000) {
      const q = Quat.fromEuler(H.hdg, H.pitch || 0, 0);
      R.drawObject('sec_heli', q, H.pos);
      R.drawObject('sec_rotor', q.mul(Quat.axisAngle(new Vec3(0, 1, 0), H.rotor % 6.2832)), H.pos.clone().add(q.rotate(new Vec3(0, 2.15, -0.6))));
    }
  }
  function glow(parts, w, time, camPos) {
    const hs = heights(), st = w ? state(w) : null;
    const L = (p, col, base, k = 0.0012) => { const d = p.dist(camPos); if (d < 16000) parts.push({ p, size: Math.max(base, d * k), col, add: true }); };
    // 雷達塔紅色閃燈、探照燈、飛碟殘骸的綠光
    if (Math.floor(time * 1.5) % 2) L(BEACON(), [1, 0.15, 0.1, 1], 0.9, 0.0016);
    for (const [x, z] of [[-70, -70], [70, -70], [70, 70], [-70, 70]]) L(new Vec3(A.x + x, hs.alien + 11.6, A.z + z), [1, 0.97, 0.85, 0.8], 0.9, 0.0008);
    if (camPos.dist(UFO_POS()) < 5000) parts.push({ p: UFO_POS().add(new Vec3(0, -0.6, 0)), size: 6 + Math.sin(time * 3) * 1.5, col: [0.3, 1, 0.6, 0.45], add: true });
    // 營火
    const cf = CAMPFIRE();
    if (cf.dist(camPos) < 6000) for (let i = 0; i < 3; i++) parts.push({ p: cf.clone().add(new Vec3(rand(-0.25, 0.25), 0.25 + i * 0.25, rand(-0.25, 0.25))), size: 0.9 + Math.random() * 0.7 - i * 0.2, col: [1, 0.55 + Math.random() * 0.2, 0.2, 0.9], add: true });
    // 烽火
    if (!st || st.island.left > 0) {
      if (FIRE.dist(camPos) < 8000) for (let i = 0; i < 3; i++) parts.push({ p: FIRE.clone().add(new Vec3(rand(-0.4, 0.4), 0.5 + i * 0.5, rand(-0.4, 0.4))), size: 1.6 + Math.random() - i * 0.3, col: [1, 0.55, 0.18, 0.9], add: true });
    }
    // 救難直升機：航行燈、閃光燈、吊掛纜繩
    const H = st && st.heli;
    if (H) {
      const q = Quat.fromEuler(H.hdg, H.pitch || 0, 0), at = (v) => H.pos.clone().add(q.rotate(v));
      L(at(new Vec3(1.4, 0, -1)), [0.2, 1, 0.3, 1], 0.4, 0.0009); L(at(new Vec3(-1.4, 0, -1)), [1, 0.2, 0.15, 1], 0.4, 0.0009);
      if (Math.floor(time * 2.2) % 3 === 0) L(at(new Vec3(0, 2.6, 0)), [1, 1, 1, 1], 0.6, 0.0012);
      if (H.cable > 0) {
        const top = at(new Vec3(1.3, 0.4, -1.5)), bot = top.clone(); bot.y -= 22 * H.cable;
        for (let i = 0; i <= 10; i++) parts.push({ p: Vec3.lerp(top, bot, i / 10), size: 0.18, col: [0.2, 0.2, 0.2, 1], add: false });
      }
    }
  }

  FL.secrets = { MESHES, update, draw, glow, state, seg, SURV, FIRE, sites: { alien: A, camp: C, island: I } };
})(window.FL);
