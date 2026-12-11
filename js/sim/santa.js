'use strict';
/*
 * 彩蛋：乘著雪橇的聖誕老人
 *  - 出現時機：12 月的自由飛行與無盡生存；或在選單連點 FLYLILY 標誌 5 下（或打字 hohoho）開啟「聖誕模式」後所有空戰任務都會出現
 *  - 行為：魔法飛行（不受氣動限制但有轉彎率上限）、被飛彈追時急轉並丟禮物誘餌、靠近時丟雪球
 *  - 擊落：彩色紙花與禮物散落
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand, approach } = FL;

  FL.AIRCRAFT_TYPES.SLEIGH = {
    name: '聖誕老人的雪橇', mesh: 'sleigh', short: 'SANTA', meshScale: 1.4,
    empty: 600, fuelMax: 1, S: 10, span: 6, len: 17,
    thrMil: 0, thrAB: 0, idle: 0, sfcMil: 0, sfcAB: 0,
    clA: 0.07, clMax: 1.2, aStall: 30, aLimit: 25, aNeg: -10, cd0: 0.05, k: 0.1, cdGear: 0, cdBrake: 0, clFlap: 0,
    gMax: 6, gMin: -2, rollMax: 120, pitchMax: 30, yawMax: 30,
    gearH: 1.0, belly: 0.5, tailStrike: 20,
    eye: [0, 2.2, 1.7], engines: [], flameR: 0, flameL: 0,
    radius: 8.5, irSig: 0.8, rcs: 0.5,
    gun: { name: '雪球', rate: 3, mv: 170, rounds: 0, dmg: 3, pos: [0, 2.2, 1.6], disp: 0.02, mass: 0 },
    stations: { tip: [], wing: [] }
  };

  /* ---------- 模型 ---------- */
  function mesh() {
    const mb = new FL.models.MeshBuilder();
    const RED = [0.80, 0.08, 0.07, 0.35], GOLD = [0.95, 0.72, 0.20, 0.9], WHITE = [0.96, 0.96, 0.96, 0.1];
    const SKIN = [0.95, 0.74, 0.62, 0.1], BROWN = [0.52, 0.34, 0.19, 0.15], DARK = [0.28, 0.18, 0.10, 0.1];
    const ANTLER = [0.80, 0.70, 0.52, 0.1], BLACK = [0.08, 0.08, 0.08, 0.3], SACK = [0.50, 0.32, 0.18, 0.1];
    const P = (x, y, z) => new Vec3(x, y, z);
    // 繞 x 軸旋轉的方塊
    function obox(cx, cy, cz, hx, hy, hz, rx, col) {
      const c = Math.cos(rx), s = Math.sin(rx);
      const v = (x, y, z) => P(cx + x, cy + y * c - z * s, cz + y * s + z * c);
      const a = [v(-hx, -hy, -hz), v(hx, -hy, -hz), v(hx, hy, -hz), v(-hx, hy, -hz), v(-hx, -hy, hz), v(hx, -hy, hz), v(hx, hy, hz), v(-hx, hy, hz)];
      const f = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
      for (const q of f) mb.quad(a[q[0]], a[q[1]], a[q[2]], a[q[3]], col);
    }
    const box = (cx, cy, cz, hx, hy, hz, col) => obox(cx, cy, cz, hx, hy, hz, 0, col);
    function sphere(cx, cy, cz, r, col) {
      const secs = [];
      for (let i = 0; i <= 6; i++) { const t = -1 + i / 3; const w = r * Math.sqrt(Math.max(0, 1 - t * t)); secs.push([cz + t * r, Math.max(w, 0.001), Math.max(w, 0.001), cy, cx]); }
      mb.loft(secs, 8, () => col);
    }
    function cone(bx, by, bz, r, tx, ty, tz, col) {
      const n = 10, tip = P(tx, ty, tz);
      for (let i = 0; i < n; i++) {
        const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
        mb.tri(P(bx + Math.cos(a0) * r, by, bz + Math.sin(a0) * r), P(bx + Math.cos(a1) * r, by, bz + Math.sin(a1) * r), tip, col);
      }
    }
    // 雪橇
    box(0, 0.85, 1.4, 0.8, 0.45, 1.3, RED);
    obox(0, 1.2, 0.05, 0.8, 0.5, 0.12, -0.5, RED);
    box(0.8, 1.32, 1.4, 0.06, 0.05, 1.3, GOLD); box(-0.8, 1.32, 1.4, 0.06, 0.05, 1.3, GOLD);
    box(0, 0.62, 0.12, 0.82, 0.05, 0.05, GOLD);
    box(0, 1.6, 2.6, 0.8, 0.35, 0.12, RED);
    box(0, 1.97, 2.6, 0.82, 0.05, 0.14, GOLD);
    for (const x of [-0.65, 0.65]) {
      box(x, 0.12, 1.3, 0.05, 0.05, 1.7, GOLD);
      obox(x, 0.38, -0.55, 0.05, 0.05, 0.32, -1.0, GOLD);
      box(x, 0.27, 0.6, 0.04, 0.15, 0.04, GOLD); box(x, 0.27, 2.2, 0.04, 0.15, 0.04, GOLD);
    }
    // 聖誕老人
    box(0, 1.55, 1.8, 0.42, 0.42, 0.32, RED);
    box(0, 1.22, 1.8, 0.44, 0.06, 0.34, BLACK);
    box(0, 1.22, 1.45, 0.1, 0.07, 0.02, GOLD);
    box(0, 1.92, 1.8, 0.44, 0.05, 0.34, WHITE);
    sphere(0, 2.2, 1.72, 0.22, SKIN);
    obox(0, 2.02, 1.52, 0.2, 0.2, 0.08, 0.15, WHITE);
    box(0, 2.38, 1.72, 0.25, 0.05, 0.25, WHITE);
    cone(0, 2.4, 1.74, 0.23, 0, 2.82, 1.98, RED);
    sphere(0, 2.82, 1.98, 0.08, WHITE);
    for (const x of [-0.42, 0.42]) {
      obox(x, 1.62, 1.45, 0.1, 0.1, 0.3, 0.5, RED);
      box(x, 1.48, 1.18, 0.09, 0.09, 0.08, BLACK);
    }
    // 禮物袋
    sphere(0, 1.45, 3.2, 0.62, SACK);
    box(0.18, 2.0, 3.1, 0.16, 0.14, 0.16, [0.15, 0.55, 0.25, 0.3]);
    box(-0.2, 1.98, 3.3, 0.14, 0.14, 0.14, [0.2, 0.35, 0.85, 0.3]);
    box(0, 2.08, 3.25, 0.03, 0.18, 0.17, GOLD);
    // 雪橇前方的挽具橫桿（麋鹿隊伍是分節模型，在 drawTeam 裡逐隻踏步繪製）
    box(0, 0.92, -0.55, 0.72, 0.035, 0.035, GOLD);
    for (const x of [-0.72, 0.72]) sphere(x, 0.92, -0.55, 0.07, GOLD);
    return mb.build();
  }


  /* ---------- 麋鹿隊伍：分節模型 + 空中踏步 ----------
   * 4 隻兩列（6 隻會讓整體過長、擋住玩家視角，也拉大命中範圍）。
   * 身體 / 頭頸 / 上下腿 / 尾巴各自成 mesh，drawTeam 以小跑步態逐隻擺動；
   * 玩家雪橇（flyers.js）與 NPC 聖誕老人共用同一套。 */
  const DEER = {
    coat: [0.52, 0.34, 0.19, 0.15], coat2: [0.42, 0.27, 0.15, 0.15], cream: [0.84, 0.74, 0.58, 0.1],
    dark: [0.24, 0.15, 0.09, 0.15], antler: [0.82, 0.72, 0.54, 0.15], black: [0.07, 0.06, 0.06, 0.35],
    red: [0.78, 0.09, 0.08, 0.4], nose: [1.0, 0.12, 0.1, 1.0], gold: [0.98, 0.76, 0.22, 0.9],
    green: [0.12, 0.42, 0.2, 0.25], rein: [0.3, 0.18, 0.1, 0.2]
  };
  const AXv = new Vec3(1, 0, 0), AYv = new Vec3(0, 1, 0), AZv = new Vec3(0, 0, 1);
  // 兩點之間的方柱（鹿角、韁繩段等）
  function dseg(mb, a, b, w, col, w2) {
    const d = Vec3.sub(b, a), L = d.len();
    if (L < 1e-4) return;
    const f = d.clone().scale(1 / L);
    const up = Math.abs(f.y) < 0.9 ? AYv : AXv;
    const sd = f.cross(up).normalize(), ud = f.cross(sd).normalize();
    const wb = w2 === undefined ? w : w2;
    const P = (o, i, j, ww) => o.clone().addScaled(sd, i * ww).addScaled(ud, j * ww);
    const c = [P(a,-1,-1,w),P(a,1,-1,w),P(a,1,1,w),P(a,-1,1,w),P(b,-1,-1,wb),P(b,1,-1,wb),P(b,1,1,wb),P(b,-1,1,wb)];
    for (const q of [[0,1,2,3],[5,4,7,6],[4,0,3,7],[1,5,6,2],[3,2,6,7],[4,5,1,0]]) mb.quad(c[q[0]], c[q[1]], c[q[2]], c[q[3]], col);
  }
  const dbox = (mb, x, y, z, hx, hy, hz, col, rx = 0, ry = 0) => FL.eggs.geo.obox(mb, x, y, z, hx, hy, hz, rx, col, ry);
  const dsph = (mb, x, y, z, r, col) => FL.eggs.geo.sphere(mb, x, y, z, r, col);

  // 身體：原點在軀幹中心，頭朝 -z
  function deerBody() {
    const mb = new FL.models.MeshBuilder();
    mb.loft([[-0.92, 0.2, 0.26, 0.1], [-0.62, 0.34, 0.4, 0.04], [-0.1, 0.38, 0.43, 0], [0.45, 0.37, 0.42, 0.02], [0.85, 0.3, 0.36, 0.08], [1.02, 0.16, 0.22, 0.14]], 12,
      (th) => (Math.cos(th) < -0.45 ? DEER.cream : Math.cos(th) > 0.55 ? DEER.coat2 : DEER.coat));
    // 紅色挽具胸帶 + 金鈴鐺 + 綠色鞍毯
    mb.loft([[-0.56, 0.365, 0.425, 0.04], [-0.42, 0.375, 0.435, 0.03]], 12, () => DEER.red);
    for (const sx of [-1, 1]) { dbox(mb, sx * 0.38, -0.12, -0.49, 0.05, 0.05, 0.05, DEER.gold); dbox(mb, sx * 0.34, -0.34, -0.49, 0.04, 0.04, 0.04, DEER.gold); }
    dbox(mb, 0, -0.46, -0.49, 0.055, 0.055, 0.055, DEER.gold);
    dbox(mb, 0, 0.43, 0.12, 0.3, 0.045, 0.42, DEER.green);
    dbox(mb, 0, 0.47, 0.12, 0.32, 0.02, 0.08, DEER.red);
    return mb.build();
  }
  // 頭頸：原點在頸根，往 -z 上方伸到頭部
  function deerHead(redNose) {
    const mb = new FL.models.MeshBuilder();
    mb.loft([[0.28, 0.24, 0.3, -0.05], [-0.12, 0.22, 0.3, 0.22], [-0.48, 0.19, 0.26, 0.52], [-0.78, 0.2, 0.24, 0.74], [-1.12, 0.17, 0.2, 0.78], [-1.42, 0.11, 0.13, 0.7], [-1.6, 0.055, 0.07, 0.64]], 10,
      (th, z) => (Math.cos(th) < -0.5 && z > -0.9 ? DEER.cream : DEER.coat));
    dbox(mb, 0, 0.66, -1.62, redNose ? 0.09 : 0.065, redNose ? 0.09 : 0.065, redNose ? 0.09 : 0.065, redNose ? DEER.nose : DEER.dark, 0.4, 0.4);   // 鼻子（領頭鹿紅鼻）
    for (const sx of [-1, 1]) {
      dbox(mb, sx * 0.17, 0.86, -1.08, 0.035, 0.045, 0.05, DEER.black);                    // 眼睛
      // 耳朵：往外後方張開的三角片
      mb.tri(new Vec3(sx * 0.14, 0.98, -0.82), new Vec3(sx * 0.42, 1.08, -0.55), new Vec3(sx * 0.16, 0.82, -0.5), DEER.coat2);
      mb.tri(new Vec3(sx * 0.14, 0.98, -0.82), new Vec3(sx * 0.16, 0.82, -0.5), new Vec3(sx * 0.36, 0.9, -0.62), DEER.cream);
      // 鹿角：主樑往上後外彎 + 三根分叉
      const a0 = new Vec3(sx * 0.13, 1.0, -0.85), a1 = new Vec3(sx * 0.3, 1.42, -0.62), a2 = new Vec3(sx * 0.42, 1.78, -0.28), a3 = new Vec3(sx * 0.46, 2.02, 0.12);
      dseg(mb, a0, a1, 0.045, DEER.antler, 0.038); dseg(mb, a1, a2, 0.038, DEER.antler, 0.03); dseg(mb, a2, a3, 0.03, DEER.antler, 0.012);
      dseg(mb, a0.clone().add(new Vec3(0, 0.08, -0.02)), new Vec3(sx * 0.2, 1.34, -1.18), 0.03, DEER.antler, 0.01);   // 眉叉往前
      dseg(mb, a1, new Vec3(sx * 0.52, 1.72, -0.78), 0.026, DEER.antler, 0.01);
      dseg(mb, a2, new Vec3(sx * 0.66, 2.02, -0.34), 0.022, DEER.antler, 0.008);
    }
    // 紅色項圈 + 鈴鐺
    mb.loft([[-0.34, 0.225, 0.3, 0.38], [-0.24, 0.22, 0.3, 0.44]], 10, () => DEER.red);
    dbox(mb, 0, 0.1, -0.3, 0.05, 0.05, 0.05, DEER.gold);
    return mb.build();
  }
  // 上腿：原點在肩/髖，往下到膝（長 0.52）
  function deerUpper() {
    const mb = new FL.models.MeshBuilder();
    dbox(mb, 0, -0.04, 0, 0.14, 0.18, 0.16, DEER.coat, 0.2);
    dseg(mb, new Vec3(0, 0, 0), new Vec3(0, -0.52, 0.03), 0.105, DEER.coat, 0.07);
    return mb.build();
  }
  // 下腿：原點在膝，往下到蹄（長 0.48）
  function deerLower() {
    const mb = new FL.models.MeshBuilder();
    dseg(mb, new Vec3(0, 0, 0), new Vec3(0, -0.42, 0.01), 0.062, DEER.coat2, 0.045);
    dseg(mb, new Vec3(0, -0.34, 0.01), new Vec3(0, -0.46, 0), 0.05, DEER.cream, 0.042);   // 白襪
    dbox(mb, 0, -0.5, -0.05, 0.055, 0.045, 0.1, DEER.black);                              // 蹄
    return mb.build();
  }
  function deerTail() {
    const mb = new FL.models.MeshBuilder();
    dseg(mb, new Vec3(0, 0, 0), new Vec3(0, -0.3, 0.3), 0.075, DEER.coat, 0.045);
    dbox(mb, 0, -0.34, 0.34, 0.08, 0.09, 0.09, DEER.cream, 0.4);
    return mb.build();
  }
  // 韁繩段：長度 1 的細方柱（沿 z），繪製時以長度縮放
  function reinMesh() {
    const mb = new FL.models.MeshBuilder();
    dbox(mb, 0, 0, 0, 0.009, 0.007, 0.5, DEER.rein);
    return mb.build();
  }
  const MESHES = {
    sleigh: mesh, deer_body: deerBody, deer_head: () => deerHead(false), deer_head_red: () => deerHead(true),
    deer_upper: deerUpper, deer_lower: deerLower, deer_tail: deerTail, rein: reinMesh
  };
  // 隊形：前排 z=-4.85（左前領頭紅鼻）、後排 z=-2.55；相位錯開避免四隻完全同步
  const TEAM = [
    { x: -0.72, z: -4.85, ph: 0.0, lead: true }, { x: 0.72, z: -4.85, ph: 0.37 },
    { x: -0.72, z: -2.55, ph: 0.58 }, { x: 0.72, z: -2.55, ph: 0.91 }
  ];
  function initTeam(ac) { ac.trotPh = rand(0, 1); ac.trotAmp = 0; ac.trotHz = 1.4; ac.trotTuck = 0; return ac; }
  // 踏步狀態：頻率/幅度依速度與爬升，俯衝收腿滑翔，地面慢踏或靜止
  function updateTeam(ac, dt, speed, climb, onGround, alive) {
    if (ac.trotPh === undefined) initTeam(ac);
    const dive = alive && !onGround ? clamp((-climb - 8) / 24, 0, 1) : 0;
    const hzT = !alive ? 0.4 : onGround ? (speed > 2 ? clamp(0.55 + speed / 38, 0.6, 1.5) : 0.12)
      : clamp(1.1 + speed / 72 + Math.max(climb, 0) / 60, 1.1, 2.45);
    const ampT = !alive ? 0 : onGround ? (speed > 2 ? 0.4 : 0.06)
      : (1 - dive * 0.82) * clamp(0.55 + speed / 190 + Math.max(climb, 0) / 95, 0.55, 1);
    ac.trotHz = approach(ac.trotHz, hzT, 2.2, dt);
    ac.trotAmp = approach(ac.trotAmp, ampT, 2.0, dt);
    ac.trotTuck = approach(ac.trotTuck, alive ? dive : 0.7, 2.4, dt);
    ac.trotPh = (ac.trotPh + dt * ac.trotHz) % 1;
    return ac;
  }
  // 小跑步態的單腿角度（純函數，供測試）：對角腿同相位
  function legPose(ph, amp, tuck, front) {
    const a = ph * Math.PI * 2;
    const swing = amp * 0.62 * Math.sin(a) - tuck * 0.68;
    const lift = Math.pow(Math.max(0, Math.cos(a)), 1.35);          // 前擺階段抬膝
    const knee = -amp * 0.9 * lift + tuck * 0.8;                    // 膝往後折 / 俯衝收腿往前折
    return { swing: swing + (front ? 0.04 : -0.04), knee };
  }
  function drawRein(R, q, pos, scale, a, b, tint, sway) {
    const mid = a.clone().add(b).scale(0.5); mid.y += sway;
    for (const [p0, p1] of [[a, mid], [mid, b]]) {
      const d = Vec3.sub(p1, p0), L = d.len();
      if (L < 1e-4) continue;
      const rq = q.mul(Quat.lookRotation(d.clone().normalize(), AYv));
      R.drawObject('rein', rq, pos.clone().add(q.rotate(p0.clone().add(p1).scale(0.5 * scale))), scale * L, tint);
    }
  }
  // 畫雪橇 + 麋鹿隊伍。q/pos/scale 為雪橇本體變換，ac 帶 trot 狀態
  function drawTeam(R, q, pos, scale, tint, ac) {
    if (!ac || ac.trotPh === undefined) ac = { trotPh: 0, trotAmp: 0.7, trotTuck: 0 };
    const low = R.qName === 'low';
    R.drawObject('sleigh', q, pos, scale, tint);
    const at = (v) => pos.clone().add(q.rotate(v.clone().scale(scale)));
    const collars = [];
    for (const d of TEAM) {
      const ph = (ac.trotPh + d.ph) % 1, amp = ac.trotAmp, tuck = ac.trotTuck || 0;
      const bob = amp * 0.075 * Math.sin(ph * Math.PI * 4);                       // 每步兩次起伏
      const pitch = amp * 0.05 * Math.sin(ph * Math.PI * 4 + 0.7) - tuck * 0.06;
      const roll = amp * 0.035 * Math.sin(ph * Math.PI * 2);
      const dq = q.mul(Quat.axisAngle(AXv, pitch)).mul(Quat.axisAngle(AZv, roll));
      const c = new Vec3(d.x, 1.08 + bob, d.z);
      R.drawObject('deer_body', dq, at(c), scale, tint);
      // 頭頸點頭（與步態反相）+ 俯衝伸頸
      const nod = amp * 0.11 * Math.sin(ph * Math.PI * 4 - 0.8) - tuck * 0.16;
      const hq = dq.mul(Quat.axisAngle(AXv, nod));
      R.drawObject(d.lead ? 'deer_head_red' : 'deer_head', hq, at(c.clone().add(new Vec3(0, 0.3, -0.72))), scale, tint);
      if (!low) {
        const tq = dq.mul(Quat.axisAngle(AYv, 0.35 * Math.sin(ph * Math.PI * 2 + d.ph * 6)));
        R.drawObject('deer_tail', tq, at(c.clone().add(new Vec3(0, 0.24, 0.95))), scale, tint);
      }
      // 四肢：左前+右後同相位、右前+左後同相位（小跑對角步態）
      for (const leg of [{ sx: -1, front: true, off: 0 }, { sx: 1, front: true, off: 0.5 }, { sx: -1, front: false, off: 0.5 }, { sx: 1, front: false, off: 0 }]) {
        const P = legPose((ph + leg.off) % 1, amp, tuck, leg.front);
        const hip = c.clone().add(new Vec3(leg.sx * 0.2, -0.26, leg.front ? -0.55 : 0.58));
        const uq = dq.mul(Quat.axisAngle(AXv, P.swing));
        R.drawObject('deer_upper', uq, at(hip), scale, tint);
        // 膝位置：上腿方向（雪橇局部座標）旋轉後的偏移
        const off = Quat.axisAngle(AXv, pitch).mul(Quat.axisAngle(AZv, roll)).mul(Quat.axisAngle(AXv, P.swing)).rotate(new Vec3(0, -0.52, 0.03));
        const kneePos = hip.clone().add(off);
        R.drawObject('deer_lower', uq.mul(Quat.axisAngle(AXv, P.knee)), at(kneePos), scale, tint);
      }
      collars.push(c.clone().add(new Vec3(0, 0.18, -0.55)));
    }
    // 韁繩：聖誕老人雙手 → 後排項圈 → 前排項圈；中央挽索連到雪橇橫桿
    const sway = -0.06 + 0.05 * Math.sin(ac.trotPh * Math.PI * 4);
    for (const sx of [-1, 1]) {
      const hand = new Vec3(sx * 0.42, 1.48, 1.18);
      const rear = collars[sx < 0 ? 2 : 3], front = collars[sx < 0 ? 0 : 1];
      drawRein(R, q, pos, scale, hand, rear, tint, sway);
      drawRein(R, q, pos, scale, rear, front, tint, sway * 0.7);
      if (!low) drawRein(R, q, pos, scale, new Vec3(sx * 0.72, 0.92, -0.55), rear.clone().add(new Vec3(0, -0.25, 0.35)), tint, sway * 0.5);
    }
  }

  /* ---------- 魔法飛行 ---------- */
  class SantaSleigh extends FL.Aircraft {
    constructor(opts) {
      super('SLEIGH', Object.assign({ side: 'red', callsign: 'SANTA', flares: 0, chaff: 0 }, opts || {}));
      this.isSanta = true;
      this.easter = true;
      this.hp = 70;
      this.want = new Vec3(0, 0, -1);
      this.turnRate = 18 * DEG;
      this.speedT = 100;
      this.spd = 100;
      this.bank = 0;
      this.gunRounds = 0;
      this.loadout = [];
      this.radar = null;
      initTeam(this);
    }
    place(pos, hdg, pitch, roll, speed) {
      super.place(pos, hdg, pitch, roll, speed, false);
      this.spd = speed; this.want = this.q.forward();
      this.eng.core = 0.6; this.eng.ab = 0;
    }
    draw(R, tint) {
      const bob = this.alive ? Math.sin(this.time * 2.1) * 0.16 : 0;
      const q = this.q.mul(Quat.axisAngle(new Vec3(0, 0, 1), this.alive ? Math.sin(this.time * 1.7) * 0.05 : 0));
      drawTeam(R, q, this.pos.clone().add(q.up().scale(bob)), this.t.meshScale, tint, this);
    }
    glow(parts) {
      if (!this.alive) return;
      const k = this.t.meshScale;
      parts.push({ p: this.pos.clone().add(this.q.rotate(new Vec3(-0.72 * k, 1.78 * k, -6.55 * k))), size: 0.3 + Math.sin(this.time * 6) * 0.06, col: [1, 0.1, 0.08, 1], add: true });
    }
    step(dt) {
      if (this.crashed) return;
      this.time += dt;
      updateTeam(this, dt, this.spd || this.vel.len(), this.vel.y, false, this.alive);
      const atm = FL.atmosphere(this.pos.y);
      if (!this.alive) {
        this.vel.y -= 9.8 * dt;
        this.vel.scale(Math.exp(-0.25 * dt));
        this.pos.addScaled(this.vel, dt);
        this.q.integrate(new Vec3(0.9, 0.4, 1.6), dt);
        if (this.pos.y < FL.terrain.surface(this.pos.x, this.pos.z) + 1) this.crash('雪橇墜落');
        this.updateData(atm, this.vel.len());
        return;
      }
      let cur = this.vel.lenSq() > 1 ? this.vel.clone().normalize() : this.q.forward();
      const want = this.want.clone().normalize();
      const ang = FL.angleBetween(cur, want), maxA = this.turnRate * dt;
      const h0 = Math.atan2(cur.x, -cur.z);
      let dir;
      if (ang <= maxA) dir = want;
      else {
        let ax = cur.cross(want);
        if (ax.lenSq() < 1e-9) ax = new Vec3(0, 1, 0);
        dir = Quat.axisAngle(ax.normalize(), maxA).rotate(cur);
      }
      // 地形保護：永遠離地至少 150 m
      const floor = FL.terrain.surface(this.pos.x, this.pos.z) + 150;
      if (this.pos.y < floor + 100 && dir.y < 0.15) { dir.y = 0.25; dir.normalize(); }
      this.spd = approach(this.spd, this.speedT, 0.9, dt);
      this.vel = dir.clone().scale(this.spd);
      this.pos.addScaled(this.vel, dt);
      if (this.pos.y < floor) this.pos.y = floor;
      const h1 = Math.atan2(dir.x, -dir.z);
      const hdgRate = FL.wrapPi(h1 - h0) / Math.max(dt, 1e-4);
      this.bank = approach(this.bank, clamp(hdgRate * 1.6, -1.1, 1.1), 3, dt);
      this.q = Quat.fromEuler(h1, Math.asin(clamp(dir.y, -1, 1)), this.bank);
      this.nz = 1;
      this.updateData(atm, this.spd);
    }
  }

  /* ---------- 聖誕老人的「AI」 ---------- */
  class SantaPilot {
    constructor(ac, home) {
      this.ac = ac;
      this.home = home.clone();
      this.t = 0; this.lastGift = -9; this.lastSnow = -9; this.evadeT = -9; this.jinkT = -9;
      this.wp = null; this.spotted = false; this.hohoT = -99; this.ac.radar = null;
    }
    update(dt, world) {
      const S = this.ac, P = world.player;
      if (!S.alive) return;
      this.t += dt;
      const hostileP = P && P.side !== S.side;
      const toP = P ? Vec3.sub(P.pos, S.pos) : null;
      const R = toP ? toP.len() : Infinity;
      if (!this.spotted && hostileP && R < 12000) {
        this.spotted = true;
        world.msg('雷達接觸：低速不明目標……等等，那是一台雪橇？！', 'warn', 6);
      }
      const threat = world.missiles.find(m => m.alive && m.target === S && m.pos.dist(S.pos) < 4500);
      const fwd = S.vel.clone().normalize();
      const behind = hostileP && P.alive && R < 1600 && fwd.dot(toP.clone().scale(1 / R)) < -0.4;
      if (threat) {
        // 魔法急轉 + 丟禮物誘餌
        S.turnRate = 80 * DEG; S.speedT = 155;
        if (this.t - this.evadeT > 1.1) {
          const los = Vec3.sub(threat.pos, S.pos).normalize();
          let side = los.cross(new Vec3(0, 1, 0)).normalize();
          if (Math.random() < 0.5) side.scale(-1);
          this.evadeDir = side.add(new Vec3(0, rand(-0.4, 0.6), 0)).normalize();
          this.evadeT = this.t;
        }
        S.want = this.evadeDir;
        if (this.t - this.lastGift > 0.6) { world.dispenseGift(S); this.lastGift = this.t; }
      } else if (behind) {
        S.turnRate = 50 * DEG; S.speedT = 130;
        if (this.t - this.jinkT > 1.4) {
          this.jinkDir = fwd.clone().add(new Vec3(rand(-1, 1), rand(-0.3, 0.6), rand(-1, 1))).normalize();
          this.jinkT = this.t;
        }
        S.want = this.jinkDir;
        if (this.t - this.lastGift > 1.3) { world.dispenseGift(S); this.lastGift = this.t; }
      } else {
        // 在基地附近悠閒繞圈送禮
        S.turnRate = 16 * DEG; S.speedT = 100;
        if (!this.wp || this.wp.dist(S.pos) < 700) {
          const a = rand(0, Math.PI * 2), d = rand(1500, 5000);
          this.wp = new Vec3(this.home.x + Math.cos(a) * d, rand(1600, 3200), this.home.z + Math.sin(a) * d);
          this.wp.y = Math.max(this.wp.y, FL.terrain.surface(this.wp.x, this.wp.z) + 600);
        }
        S.want = Vec3.sub(this.wp, S.pos).normalize();
      }
      // 雪球攻擊
      if (hostileP && P.alive && R < 750 && this.t - this.lastSnow > 0.3) {
        this.lastSnow = this.t;
        const tof = R / 190;
        const aim = Vec3.sub(P.pos.clone().addScaled(P.vel, tof), S.pos);
        aim.y += 0.5 * 9.8 * tof * tof;
        aim.normalize().add(new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(0.03)).normalize();
        const pos = S.toWorld(S.t.gun.pos);
        world.bullets.push({ pos, prev: pos.clone(), vel: S.vel.clone().addScaled(aim, 190), t: 0, owner: S, dmg: 3, snow: true, k: 0.0009 });
        if (this.t - this.hohoT > 14) {
          this.hohoT = this.t;
          world.msg('HO HO HO！聖誕老人在丟雪球！', 'alert', 4);
          world.sound('hoho');
        }
      }
    }
  }

  function festive() {
    try { if (localStorage.getItem('flylily-santa') === 'on') return true; } catch (e) { /* 忽略 */ }
    return false;
  }
  function isDecember() { return new Date().getMonth() === 11; }

  function spawn(world, near, ahead) {
    const P = world.player;
    let pos;
    if (P && ahead) {
      const h = P.data.hdg;
      pos = P.pos.clone().add(new Vec3(Math.sin(h) * ahead + rand(-1500, 1500), 0, -Math.cos(h) * ahead + rand(-1500, 1500)));
      pos.y = clamp(P.pos.y + rand(-300, 300), 1500, 4500);
    } else pos = near.clone();
    pos.y = Math.max(pos.y, FL.terrain.surface(pos.x, pos.z) + 700);
    const S = new SantaSleigh();
    S.place(pos, rand(0, Math.PI * 2), 0, 0, 100);
    world.aircraft.push(S);
    world.ai.set(S, new SantaPilot(S, pos));
    return S;
  }

  FL.santa = { mesh, MESHES, TEAM, initTeam, updateTeam, drawTeam, legPose, spawn, festive, isDecember, SantaSleigh, SantaPilot };
})(window.FL);
