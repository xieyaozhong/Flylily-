'use strict';
/*
 * 特殊飛行單位（機庫購買；操作和噴射背包一樣：↑↓ 升降、←→ 轉向、油門 = 速度）：
 *  - 飛龍：火焰吐息（光束武器，近距離扇形噴火）+ 會追蹤的火球
 *  - 達文西飛行器：文藝復興時代的撲翼機，慢、靈活、紅外線飛彈很難鎖定（沒有引擎），用弩箭射擊
 *  - 聖誕老人雪橇：雪球機槍 + 會追蹤的禮物炸彈（爆出彩色紙花），熱焰彈變成禮物誘餌
 *  - 外星飛碟：極速、懸停自如，內建外星雷射
 *  - 巨鷹：羽箭連射；俯衝掠過敵人時用利爪攻擊，熱焰彈變成發熱羽毛
 * 也定義光束武器（電漿雷射砲、外星雷射、火焰吐息）的參數，由 world.updateBeam 處理。
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand, approach } = FL;
  const T = FL.AIRCRAFT_TYPES;
  const AX = new Vec3(1, 0, 0), AY = new Vec3(0, 1, 0), AZ = new Vec3(0, 0, 1);
  const geo = () => FL.eggs.geo;
  const seg = (...a) => FL.secrets.seg(...a);
  const MIL = () => FL.MIL_DETENT;

  /* ================= 光束武器 ================= */
  const BEAMS = {
    LASER: { key: 'LASER', name: '電漿雷射', kind: 'laser', range: 3000, dps: 55, assist: 3 * DEG, use: 22, regen: 14, delay: 0.8, width: 1.0, col: [0.55, 0.8, 1], glow: [0.75, 0.45, 1] },
    UFO_LASER: { key: 'LASER', name: '外星雷射', kind: 'laser', range: 3500, dps: 70, assist: 4 * DEG, use: 12, regen: 30, delay: 0.4, width: 1.3, col: [0.45, 1, 0.6], glow: [0.3, 1, 0.8] },
    BREATH: { key: 'BREATH', name: '火焰吐息', kind: 'breath', range: 480, dps: 48, assist: 10 * DEG, use: 16, regen: 11, delay: 0.8, width: 5, col: [1, 0.6, 0.2], glow: [1, 0.45, 0.12] }
  };
  FL.BEAMS = BEAMS;
  FL.isBeam = (w) => w === 'LASER' || w === 'BREATH';

  /* ================= 特殊彈藥 ================= */
  // dia 只影響阻力：外觀由 flyers.MESHES 的火球 / 禮物模型決定
  FL.MISSILES.FIREBALL = Object.assign({}, FL.MISSILES.RPG, { name: '火球', dmg: 140, lethal: 11, range: 4000, len: 1.2, dia: 0.11, fireball: true, burn: 1.8 });
  FL.MISSILES.GIFT = Object.assign({}, FL.MISSILES.RPG, { name: '禮物炸彈', dmg: 130, lethal: 10, range: 4000, len: 1.0, dia: 0.11, gift: true, burn: 1.8 });

  /* ================= 機型參數 ================= */
  const noGun = { name: '—', rate: 0, mv: 0, rounds: 0, dmg: 0, pos: [0, 0, 0], disp: 0, mass: 0 };
  const base = (o) => Object.assign({}, T.JETPACK, { stations: { tip: [], wing: [] }, engines: [], meshScale: 1, jetpack: true, flameR: 0, flameL: 0 }, o);
  const EK = 6.3;   // 巨鷹的模型倍率（巨鷹王是 28）
  T.WYVERN = base({
    name: '飛龍', short: '飛龍', tag: '飛龍', mesh: 'wy_body', empty: 900, radius: 7, irSig: 0.6, rcs: 2, armor: 1.4,
    eye: [0, 2.7, -8.6], gearH: 2.5, belly: 2.5, vCruise: 95, vBoost: 190, climb: 32, turn: 1.38, acc: 24, accBoost: 16, ceiling: 7000, chaseK: 0.85,
    gun: noGun, beam: 'BREATH', beamPos: [0, 1.55, -10.2], missile: { type: 'FIREBALL', n: 6, pos: [0, 1.6, -10] },
    fuelLabel: '體力', tiredMsg: '飛龍飛累了，張開翅膀慢慢滑翔降落', glideSink: 4.5, engSound: 0.15,
    flap: { hz: 1.1, base: 0.12, amp: 0.55, fold: 1.05, sound: 'wingbeat' },
    tip: '飛龍：↑↓ 升降、←→ 轉向，油門控制速度。按住開火 = 火焰吐息（近距離）；切換武器可發射會追蹤的火球'
  });
  T.DAVINCI = base({
    name: '達文西飛行器', short: '撲翼機', tag: '達文西飛行器', mesh: 'dv_body', empty: 160, radius: 5, irSig: 0.12, rcs: 0.4, armor: 0.75,
    eye: [0, 0.8, -2.0], gearH: 0.95, belly: 0.95, vCruise: 38, vBoost: 64, climb: 12, turn: 1.7, acc: 12, accBoost: 8, ceiling: 4000, chaseK: 0.42,
    gun: { name: '弩箭', rate: 2.5, mv: 300, rounds: 60, dmg: 16, pos: [0.25, 0.45, -2.6], disp: 0.0015, mass: 0, tracerAll: true },
    fuelLabel: '體力', tiredMsg: '踩不動了！撲翼機慢慢滑翔降落', glideSink: 4, engSound: 0, flowMul: 0.8,
    flap: { hz: 1.5, base: 0.1, amp: 0.6, fold: 0.5, sound: 'wingbeat' },
    tip: '達文西飛行器：↑↓ 升降、←→ 轉向，油門 = 踩踏速度。沒有引擎，紅外線飛彈很難鎖定你；開火射弩箭'
  });
  T.SLEIGH_P = base({
    name: '聖誕老人雪橇', short: '雪橇', tag: '聖誕雪橇', mesh: 'sleigh', meshScale: 1.4, empty: 700, radius: 7, irSig: 0.5, rcs: 0.5, armor: 1.1,
    eye: [0, 3.1, 2.0], gearH: 0.15, belly: 0.15, vCruise: 110, vBoost: 220, climb: 32, turn: 1.4, acc: 24, accBoost: 18, ceiling: 9000, chaseK: 0.6,
    gun: { name: '雪球', rate: 8, mv: 320, rounds: 400, dmg: 4.5, pos: [0, 3.0, 1.0], disp: 0.006, mass: 0, snow: true },
    missile: { type: 'GIFT', n: 8, pos: [0, 2.2, 1.6] }, cm: 'gift',
    fuelLabel: '魔法', tiredMsg: '魔法用完了！雪橇慢慢飄落', glideSink: 5, engSound: 0, bells: true,
    tip: '聖誕老人雪橇：↑↓ 升降、←→ 轉向。開火丟雪球，切換武器發射會追蹤的禮物炸彈；熱焰彈會變成禮物誘餌'
  });
  T.SAUCER = base({
    name: '外星飛碟', short: '飛碟', tag: '外星飛碟', mesh: 'ufo', empty: 2000, radius: 9, irSig: 0.2, rcs: 0.3, armor: 1.2,
    eye: [0, 1.7, -2.5], gearH: 1.3, belly: 1.3, vCruise: 160, vBoost: 420, climb: 70, turn: 2.0, acc: 60, accBoost: 60, ceiling: 15000, chaseK: 0.8,
    gun: noGun, beam: 'UFO_LASER', beamPos: [0, -1.3, -6.5],
    fuelLabel: '能量', tiredMsg: '飛碟能量耗盡！反重力場慢慢降落', glideSink: 5, engSound: 0, ufoHum: true, flowMul: 0.6,
    tip: '外星飛碟：↑↓ 升降、←→ 轉向，加力全開時速可達 1,500 公里。按住開火發射外星雷射'
  });
  T.GEAGLE = base({
    name: '巨鷹', short: '巨鷹', tag: '巨鷹', mesh: 'eg_body', meshScale: EK, empty: 300, radius: 5, irSig: 0.35, rcs: 0.6, armor: 1.0,
    eye: [0, 0.62, -2.7], gearH: 1.15, belly: 1.15, vCruise: 85, vBoost: 175, climb: 26, turn: 1.7, acc: 22, accBoost: 18, ceiling: 6000, chaseK: 0.6,
    gun: { name: '羽箭', rate: 6, mv: 520, rounds: 300, dmg: 6, pos: [0, 0.1, -3.0], disp: 0.003, mass: 0 }, cm: 'feather', talon: true,
    fuelLabel: '體力', tiredMsg: '巨鷹飛累了，展翅滑翔降落', glideSink: 4, engSound: 0, flowMul: 0.9,
    flap: { hz: 1.0, base: 0.08, amp: 0.5, fold: 0, sound: 'wingbeat' },
    tip: '巨鷹：↑↓ 升降、←→ 轉向。開火射羽箭；從敵人旁邊俯衝掠過（25 m 內）會用利爪攻擊'
  });

  /* ================= 模型 ================= */
  // 飛龍配色：背部鱗片色差、腹甲分節（hash 讓每片鱗略有不同，近看不平塗）
  const WY = {
    sc: [0.2, 0.44, 0.26, 0.5], sc2: [0.15, 0.34, 0.2, 0.5], sc3: [0.27, 0.52, 0.3, 0.55],
    bel: [0.78, 0.7, 0.45, 0.3], bel2: [0.68, 0.6, 0.38, 0.3], horn: [0.9, 0.85, 0.7, 0.4],
    dk: [0.1, 0.1, 0.1, 0.5], eye: [1, 0.85, 0.2, 1], mouth: [0.45, 0.12, 0.1, 0.25],
    bone: [0.16, 0.36, 0.22, 0.5], mem: [0.58, 0.22, 0.17, 0.2], mem2: [0.46, 0.16, 0.13, 0.2], memU: [0.72, 0.38, 0.26, 0.15]
  };
  const wyHash = (a, b) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };
  const wyCol = (th, z) => {
    const c = Math.cos(th);
    if (c < -0.35) return Math.floor(z * 1.6) % 2 ? WY.bel : WY.bel2;   // 腹甲一節一節
    const h = wyHash(Math.round(z * 1.7), Math.round(th * 2.2));
    return h < 0.18 ? WY.sc2 : h > 0.86 ? WY.sc3 : WY.sc;
  };
  function wySpike(mb, y, z, h, len) {
    mb.tri(new Vec3(-0.09, y, z + len * 0.5), new Vec3(0, y + h, z + len * 0.3), new Vec3(0, y, z - len * 0.5), WY.sc2);
    mb.tri(new Vec3(0.09, y, z + len * 0.5), new Vec3(0, y, z - len * 0.5), new Vec3(0, y + h, z + len * 0.3), WY.sc2);
  }
  function wyvernBody() {
    const mb = geo().MB();
    mb.loft([[-3.4, 0.55, 0.65, 0.35], [-2.6, 0.95, 1.0, 0.22], [-1.2, 1.32, 1.32, 0], [0.6, 1.38, 1.34, -0.04], [2.2, 1.18, 1.16, 0.02], [3.6, 0.88, 0.88, 0.12], [5, 0.5, 0.52, 0.22]] , 14, wyCol);
    // 肩胛隆起（翅膀根部的肌肉）
    for (const sx of [-1, 1]) mb.loft([[-2.2, 0.42, 0.5, 0.72, sx * 0.78], [-1.2, 0.55, 0.62, 0.82, sx * 0.95], [0.2, 0.4, 0.45, 0.66, sx * 0.8]], 10, wyCol);
    // 胸口鱗甲（呼吸時微微發亮的喉囊位置以色差標示）
    mb.loft([[-3.1, 0.62, 0.72, 0.1], [-2.2, 0.8, 0.9, -0.12], [-1.2, 0.85, 0.95, -0.3]], 12,
      (th, z) => (Math.cos(th) < -0.55 ? [0.85, 0.55, 0.3, 0.45] : wyCol(th, z)));
    for (let z = -2.4; z < 4.8; z += 1.15) wySpike(mb, 1.28 - Math.max(0, z - 0.6) * 0.13, z, 0.55, 0.95);
    return mb.build();
  }
  // 頸：原點在胸口，往 -z 抬升到頭部
  function wyvernNeck() {
    const mb = geo().MB();
    mb.loft([[0.5, 0.72, 0.8, 0.1], [-0.8, 0.66, 0.74, 0.42], [-2.2, 0.56, 0.62, 0.82], [-3.6, 0.5, 0.56, 1.18], [-4.3, 0.48, 0.52, 1.32]] , 12,
      (th, z) => wyCol(th, z - 4));
    for (let i = 0; i < 4; i++) wySpike(mb, 0.95 + i * 0.28, -0.6 - i * 0.95, 0.42, 0.8);
    return mb.build();
  }
  // 頭：原點在頭部基部，吻部往 -z
  function wyvernHead() {
    const mb = geo().MB();
    mb.loft([[0.7, 0.42, 0.46, 0], [-0.2, 0.6, 0.58, 0.12], [-1.2, 0.62, 0.54, 0.14], [-2.2, 0.42, 0.38, 0.02], [-3.0, 0.2, 0.2, -0.08], [-3.35, 0.05, 0.06, -0.1]] , 12,
      (th, z) => (Math.cos(th) < -0.72 && z < -0.8 ? WY.mouth : wyCol(th, z - 8)));
    for (const sx of [-1, 1]) {
      // 往後彎的雙角 + 眉骨 + 耳鰭 + 頰刺
      seg(mb, new Vec3(sx * 0.34, 0.55, -0.5), new Vec3(sx * 0.58, 1.05, 0.7), 0.1, WY.horn, 0.06);
      seg(mb, new Vec3(sx * 0.58, 1.05, 0.7), new Vec3(sx * 0.66, 1.18, 1.7), 0.06, WY.horn, 0.015);
      seg(mb, new Vec3(sx * 0.5, 0.08, -0.2), new Vec3(sx * 0.85, 0.18, 0.9), 0.06, WY.horn, 0.015);
      geo().obox(mb, sx * 0.42, 0.42, -1.35, 0.16, 0.07, 0.34, 0.15, WY.sc2, -0.3 * sx);
      geo().obox(mb, sx * 0.44, 0.3, -1.5, 0.07, 0.09, 0.11, 0, WY.eye, -0.35 * sx);
      geo().obox(mb, sx * 0.5, 0.3, -1.56, 0.025, 0.07, 0.04, 0, WY.dk, -0.35 * sx);
      geo().obox(mb, sx * 0.16, 0.12, -3.05, 0.045, 0.04, 0.06, 0, WY.dk);   // 鼻孔
      mb.tri(new Vec3(sx * 0.48, 0.35, -0.55), new Vec3(sx * 1.05, 0.62, 0.45), new Vec3(sx * 0.52, -0.12, 0.15), WY.mem2);   // 耳鰭
      mb.tri(new Vec3(sx * 0.48, 0.35, -0.55), new Vec3(sx * 0.52, -0.12, 0.15), new Vec3(sx * 0.95, 0.05, 0.75), WY.mem);
      for (let i = 0; i < 4; i++) {
        const z = -1.7 - i * 0.38, w = 0.42 - i * 0.08;
        mb.tri(new Vec3(sx * w, -0.28, z - 0.09), new Vec3(sx * w, -0.28, z + 0.09), new Vec3(sx * (w - 0.03), -0.52 - (i === 1 ? 0.14 : 0), z), WY.horn);
      }
    }
    wySpike(mb, 0.62, -0.4, 0.34, 0.7);
    return mb.build();
  }
  // 下顎：原點在顎關節，張口時繞 x 軸轉
  function wyvernJaw() {
    const mb = geo().MB();
    mb.loft([[0.5, 0.4, 0.2, -0.05], [-0.6, 0.44, 0.22, -0.12], [-1.8, 0.34, 0.18, -0.16], [-2.8, 0.16, 0.12, -0.14], [-3.15, 0.04, 0.05, -0.1]], 10,
      (th, z) => (Math.cos(th) > 0.55 ? WY.mouth : wyCol(th, z - 8)));
    for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {
      const z = -1.1 - i * 0.42, w = 0.34 - i * 0.06;
      mb.tri(new Vec3(sx * w, 0.02, z - 0.08), new Vec3(sx * w, 0.02, z + 0.08), new Vec3(sx * (w - 0.02), 0.24 + (i === 1 ? 0.1 : 0), z), WY.horn);
    }
    seg(mb, new Vec3(0, -0.18, -2.7), new Vec3(0, -0.42, -2.2), 0.05, WY.horn, 0.015);   // 下巴刺
    return mb.build();
  }
  // 尾巴一節：原點在本節根部，往 +z 延伸
  function wyvernTail(r0, r1, len, last) {
    const mb = geo().MB();
    mb.loft([[-0.35, r0 * 0.92, r0 * 0.9, 0], [len * 0.45, (r0 + r1) / 2, (r0 + r1) / 2 * 0.94, -0.04], [len, r1, r1 * 0.92, -0.1]], 12,
      (th, z) => wyCol(th, z + 6));
    wySpike(mb, r0 * 0.82, len * 0.45, r0 * 0.75, len * 0.55);
    if (last) {
      // 尾鰭：水平菱形 + 中央骨刃（轉彎平衡面）
      mb.tri(new Vec3(0, -0.1, len - 0.4), new Vec3(-1.15, -0.1, len + 1.15), new Vec3(0, -0.1, len + 1.9), WY.mem2);
      mb.tri(new Vec3(0, -0.1, len - 0.4), new Vec3(0, -0.1, len + 1.9), new Vec3(1.15, -0.1, len + 1.15), WY.mem2);
      mb.tri(new Vec3(0, -0.1, len - 0.4), new Vec3(0, 0.75, len + 0.9), new Vec3(0, -0.1, len + 1.9), WY.sc2);
      seg(mb, new Vec3(0, -0.1, len + 1.2), new Vec3(0, -0.05, len + 2.25), 0.07, WY.horn, 0.01);
    }
    return mb.build();
  }
  // 後腿：原點在髖，飛行時往後收、地面時站立
  function wyvernLeg() {
    const mb = geo().MB();
    seg(mb, new Vec3(0, 0.25, -0.2), new Vec3(0, -1.15, 0.75), 0.34, WY.sc, 0.24);
    seg(mb, new Vec3(0, -1.15, 0.75), new Vec3(0, -1.95, 0.05), 0.2, WY.sc2, 0.13);
    for (const dx of [-0.22, 0, 0.22]) {
      seg(mb, new Vec3(dx * 0.5, -1.95, 0.05), new Vec3(dx, -2.12, -0.55), 0.07, WY.sc2, 0.045);
      seg(mb, new Vec3(dx, -2.12, -0.55), new Vec3(dx * 1.25, -2.28, -1.05), 0.045, WY.dk, 0.01);
    }
    seg(mb, new Vec3(0, -1.95, 0.05), new Vec3(0, -2.05, 0.62), 0.06, WY.dk, 0.01);   // 後爪
    return mb.build();
  }
  // 內翼：肩 → 腕（原點在肩，沿 ±x 展開），翼膜連回身體後緣
  function wyvernArm(sx) {
    const mb = geo().MB();
    const V = (x, y, z) => new Vec3(sx * x, y, z);
    const sh = V(0, 0, 0), el = V(3.6, 0.38, 0.9), wr = V(6.6, 0.28, -0.5);
    seg(mb, sh, el, 0.3, WY.bone, 0.22); seg(mb, el, wr, 0.22, WY.bone, 0.15);
    seg(mb, wr, V(7.15, 0.55, -1.25), 0.07, WY.horn, 0.015);   // 腕部拇指爪
    const pts = [wr, V(4.3, -0.02, 6.7), V(1.3, -0.02, 6.5), V(0.25, 0, 2.3)];
    for (let i = 0; i < pts.length - 1; i++) {
      mb.tri(sh, pts[i], pts[i + 1], i % 2 ? WY.mem : WY.mem2);
      const o = new Vec3(0, -0.045, 0);
      mb.tri(sh.clone().add(o), pts[i + 1].clone().add(o), pts[i].clone().add(o), WY.memU);   // 翼膜下表面較亮
    }
    mb.tri(sh, el, wr, WY.mem);
    for (const p of [pts[1], pts[2]]) seg(mb, V(3.4, 0.3, 0.8), p.clone().add(new Vec3(0, 0.04, -0.3)), 0.05, WY.bone, 0.02);   // 翼膜骨脈
    return mb.build();
  }
  // 外翼：腕 → 四根指骨 + 扇貝狀翼膜（原點在腕）
  function wyvernHand(sx) {
    const mb = geo().MB();
    const V = (x, y, z) => new Vec3(sx * x, y, z);
    const tips = [V(4.9, 0, 1.1), V(3.4, -0.03, 4.3), V(1.0, -0.03, 6.9), V(-2.0, -0.03, 8.1)];
    for (const t of tips) {
      const mid = t.clone().scale(0.52).add(new Vec3(0, 0.22, 0));   // 指骨微拱，翼膜有弧面
      seg(mb, V(0, 0, 0), mid, 0.13, WY.bone, 0.09);
      seg(mb, mid, t, 0.09, WY.bone, 0.025);
    }
    const back = V(-2.45, -0.03, 7.25), pts = [];
    for (let i = 0; i < tips.length; i++) {
      pts.push(tips[i]);
      const nx = i < tips.length - 1 ? tips[i + 1] : back;
      pts.push(tips[i].clone().add(nx).scale(0.5).scale(0.8));   // 後緣扇貝內凹
    }
    pts.push(back);
    for (let i = 0; i < pts.length - 1; i++) {
      mb.tri(V(0, 0, 0), pts[i], pts[i + 1], i % 2 ? WY.mem : WY.mem2);
      const o = new Vec3(0, -0.04, 0);
      mb.tri(o, pts[i + 1].clone().add(o), pts[i].clone().add(o), WY.memU);
    }
    return mb.build();
  }

  function davinciBody() {
    const mb = geo().MB();
    const WOOD = [0.55, 0.38, 0.2, 0.2], WOOD2 = [0.45, 0.3, 0.16, 0.2], CAN = [0.9, 0.84, 0.66, 0.1], ROPE = [0.75, 0.68, 0.5, 0.1];
    const TUNIC = [0.6, 0.16, 0.12, 0.15], HOSE = [0.22, 0.18, 0.14, 0.15], SKIN = [0.93, 0.76, 0.62, 0.1], CAP = [0.2, 0.15, 0.3, 0.2];
    const V = (x, y, z) => new Vec3(x, y, z);
    // 木架：兩根縱樑 + 橫木
    for (const sx of [-1, 1]) seg(mb, V(sx * 0.42, 0, -2.6), V(sx * 0.42, 0, 3.2), 0.07, WOOD);
    for (const z of [-2.4, -1.2, 0, 1.2, 2.4]) seg(mb, V(-0.48, 0, z), V(0.48, 0, z), 0.05, WOOD2);
    seg(mb, V(0, 0, 3.2), V(0, 0.1, 4.2), 0.06, WOOD);
    // 桅桿與滑輪架
    seg(mb, V(0, 0, -0.5), V(0, 1.7, -0.5), 0.07, WOOD);
    seg(mb, V(-0.7, 1.6, -0.5), V(0.7, 1.6, -0.5), 0.05, WOOD2);
    for (const sx of [-1, 1]) { seg(mb, V(sx * 0.7, 1.6, -0.5), V(sx * 0.48, 0.92, -0.5), 0.015, ROPE); seg(mb, V(sx * 0.3, 1.6, -0.5), V(sx * 0.18, 0.4, 1.6), 0.012, ROPE); }
    // 趴著的飛行員：紅色上衣、紫色帽子
    seg(mb, V(0, 0.32, -1.55), V(0, 0.32, 0.2), 0.2, TUNIC, 0.18);
    for (const sx of [-1, 1]) {
      seg(mb, V(sx * 0.1, 0.3, 0.2), V(sx * 0.13, 0.25, 1.25), 0.075, HOSE);
      seg(mb, V(sx * 0.13, 0.25, 1.25), V(sx * 0.14, 0.38, 1.7), 0.06, HOSE);
      seg(mb, V(sx * 0.22, 0.4, -1.4), V(sx * 0.3, 0.28, -2.2), 0.05, TUNIC);
      seg(mb, V(sx * 0.3, 0.28, -2.2), V(sx * 0.42, 0.1, -2.4), 0.04, WOOD2);   // 操縱桿
    }
    geo().sphere(mb, 0, 0.5, -1.85, 0.13, SKIN);
    geo().lathe(mb, 0, 0.58, -1.85, [[0.15, 0, CAP], [0.13, 0.06, CAP], [0.001, 0.1, CAP]], 8);
    // 扇形尾翼（帆布 + 木條）
    const tc = V(0, 0.1, 4.2);
    const fan = [V(-1.5, 0.1, 6.2), V(-0.8, 0.1, 6.6), V(0, 0.1, 6.8), V(0.8, 0.1, 6.6), V(1.5, 0.1, 6.2)];
    for (let i = 0; i < fan.length - 1; i++) mb.tri(tc, fan[i], fan[i + 1], CAN);
    for (const f of fan) seg(mb, tc, f, 0.025, WOOD2);
    mb.tri(tc, V(0, 1.1, 6.0), V(0, 0.1, 6.5), CAN);
    seg(mb, tc, V(0, 1.1, 6.0), 0.02, WOOD2);
    return mb.build();
  }
  function davinciWing(sx) {
    const mb = geo().MB();
    const WOOD = [0.5, 0.34, 0.18, 0.2], CAN = [0.92, 0.86, 0.68, 0.1], CAN2 = [0.86, 0.79, 0.6, 0.1];
    const V = (x, y, z) => new Vec3(sx * x, y, z);
    const lead = [V(0, 0, 0), V(1.8, 0.25, -0.35), V(3.6, 0.4, -0.3), V(5.2, 0.42, 0.1), V(6.6, 0.3, 0.8)];
    const trail = [V(0, 0, 2.6), V(1.8, 0.1, 2.9), V(3.6, 0.15, 2.7), V(5.2, 0.15, 2.1), V(6.6, 0.3, 0.8)];
    for (let i = 0; i < lead.length - 1; i++) {
      seg(mb, lead[i], lead[i + 1], 0.06, WOOD, 0.045);
      // 蝙蝠翼的扇形帆布（後緣微微凹進去）
      const mid = Vec3.lerp(trail[i], trail[i + 1], 0.5).add(new Vec3(0, 0.05, -0.35));
      mb.tri(lead[i], lead[i + 1], trail[i], i % 2 ? CAN : CAN2);
      mb.tri(lead[i + 1], trail[i + 1], mid, i % 2 ? CAN : CAN2);
      mb.tri(lead[i + 1], mid, trail[i], i % 2 ? CAN : CAN2);
    }
    for (let i = 1; i < lead.length - 1; i++) seg(mb, lead[i], trail[i], 0.03, WOOD, 0.02);
    return mb.build();
  }
  function fireballMesh() {
    const mb = geo().MB();
    geo().sphere(mb, 0, 0, 0, 0.6, [1, 0.62, 0.18, 0.0]);
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; seg(mb, new Vec3(Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.1), new Vec3(Math.cos(a) * 0.25, Math.sin(a) * 0.25, 1.4), 0.18, [0.95, 0.3, 0.08, 0], 0.02); }
    return mb.build();
  }
  function giftMesh() {
    const mb = geo().MB();
    const RED = [0.85, 0.12, 0.1, 0.4], GOLD = [0.98, 0.78, 0.2, 0.9];
    geo().obox(mb, 0, 0, 0, 0.4, 0.4, 0.4, 0, RED);
    geo().obox(mb, 0, 0, 0, 0.42, 0.42, 0.08, 0, GOLD);
    geo().obox(mb, 0, 0, 0, 0.08, 0.42, 0.42, 0, GOLD);
    seg(mb, new Vec3(0, 0.42, 0), new Vec3(-0.25, 0.62, -0.12), 0.07, GOLD, 0.03);
    seg(mb, new Vec3(0, 0.42, 0), new Vec3(0.25, 0.62, 0.12), 0.07, GOLD, 0.03);
    return mb.build();
  }
  const MESHES = {
    wy_body: wyvernBody, wy_neck: wyvernNeck, wy_head: wyvernHead, wy_jaw: wyvernJaw, wy_leg: wyvernLeg,
    wy_tail1: () => wyvernTail(0.5, 0.34, 3.4, false), wy_tail2: () => wyvernTail(0.34, 0.2, 3.4, false), wy_tail3: () => wyvernTail(0.2, 0.07, 3.2, true),
    wy_armR: () => wyvernArm(1), wy_armL: () => wyvernArm(-1), wy_handR: () => wyvernHand(1), wy_handL: () => wyvernHand(-1),
    dv_body: davinciBody, dv_wingR: () => davinciWing(1), dv_wingL: () => davinciWing(-1),
    FIREBALL: fireballMesh, GIFT: giftMesh
  };

  /* ================= 共用的飛行單位（繼承噴射背包的簡單操作） ================= */
  class Flyer extends FL.Jetpack {
    constructor(key, opts = {}) {
      super(Object.assign({ typeKey: key }, opts));
      this.isFlyer = true;
      this.flapPh = rand(0, 6); this.flapAmp = 0; this.pitchV = 0;
      this.flapPulse = 0; this.turnSm = 0; this.jaw = 0.04;
    }
    // 不對稱拍翅波形：下拍佔 38%（快而有力）、上抬佔 62%（慢而收折），u 為週期比例
    flapShape(u) {
      u = ((u % 1) + 1) % 1;
      return u < 0.38 ? Math.cos(Math.PI * u / 0.38) : -Math.cos(Math.PI * (u - 0.38) / 0.62);
    }
    flapFold(u) {   // 上抬中段收折最明顯
      u = ((u % 1) + 1) % 1;
      return u < 0.38 ? 0 : Math.sin(Math.PI * (u - 0.38) / 0.62);
    }
    // 機身姿態：航向 + 依爬升角俯仰 + 轉彎側傾 + 拍翅時胸口起伏
    bodyQ() {
      const F = this.t.flap, u = this.flapPh / (Math.PI * 2);
      const bobP = F && !this.onGround ? 0.055 * this.flapAmp * this.flapShape(u - 0.14) : 0;
      const chestR = F && !this.onGround ? 0.04 * this.flapAmp * this.flapShape(u - 0.05) : 0;
      return Quat.fromEuler(this.hdg, this.pitchV + bobP, this.bank * 1.35 + chestR);
    }
    bodyPos() {   // 重心隨拍翅上下（下拍時身體被抬起）
      const F = this.t.flap;
      if (!F || this.onGround || this.flapAmp < 0.03) return this.pos;
      const u = this.flapPh / (Math.PI * 2);
      return this.pos.clone().addScaled(this.bodyQ().up(), -0.2 * this.flapAmp * this.flapShape(u - 0.1));
    }
    step(dt, w) {
      super.step(dt, w);
      if (!this.alive) return;
      const hsp = Math.hypot(this.vel.x, this.vel.z);
      const fpa = Math.atan2(this.vel.y, Math.max(hsp, 10));
      this.pitchV = approach(this.pitchV, this.onGround ? 0 : clamp(fpa * 0.8, -0.55, 0.55), 3, dt);
      this.turnSm = approach(this.turnSm, this.turnIn || 0, 3.5, dt);
      this.jaw = approach(this.jaw, this.beamFiring ? 0.55 : this.beamOn ? 0.3 : 0.04, 7, dt);
      const F = this.t.flap;
      if (F) {
        // 拍翅力度：低速 / 爬升 / 加力時大拍，巡航小拍、俯衝幾乎滑翔
        const boost = this.ctl.throttle > MIL() + 0.01;
        const want = this.onGround || this.fuel <= 0 ? 0
          : (this.vel.y > 4 || hsp < 38 || boost) ? 1
          : this.vel.y < -10 ? 0.08
          : (this.vel.y > 0 || hsp < 62) ? 0.72 : 0.3;
        this.flapAmp = approach(this.flapAmp, want, 1.7, dt);
        const hz = F.hz * (0.68 + 0.62 * this.flapAmp) * (1 + clamp(this.vel.y, 0, 30) / 110);
        const prevU = (this.flapPh / (Math.PI * 2)) % 1;
        this.flapPh += dt * hz * Math.PI * 2;
        const u = (this.flapPh / (Math.PI * 2)) % 1;
        // 下拍推力脈衝（供 jetpack 加速度用，手感上拍翅真的在推）
        this.flapPulse = u < 0.38 ? this.flapAmp * Math.sin(Math.PI * u / 0.38) : 0;
        if (w && w.player === this && this.flapAmp > 0.35 && u < prevU) w.sound(F.sound || 'wingbeat', { pos: this.pos.clone() });
      } else this.flapPulse = 0;
      if (this.t.bells && w && w.player === this && Math.random() < dt * 0.8) w.sound('bells', { pos: this.pos.clone() });
    }
    // 翅膀姿勢：內翼 a1、外翼 a2（相位延遲）、後掠 sw（上抬收折）、扭轉 tw
    wingPose() {
      const F = this.t.flap;
      if (this.onGround) return { a1: F.fold, a2: F.fold - 0.75, sw1: 0.55, sw2: 1.3, tw: 0, fold: 1 };
      const u = this.flapPh / (Math.PI * 2), A = this.flapAmp;
      const s = this.flapShape(u), sLag = this.flapShape(u - 0.085), fold = this.flapFold(u) * A;
      const glide = 1 - A;   // 滑翔時翼面略後掠、保持上反角
      return {
        a1: F.base + 0.1 * glide + F.amp * A * s,
        a2: F.base + 0.16 * glide + F.amp * 1.18 * A * sLag,
        sw1: 0.04 + 0.3 * fold + 0.1 * glide,
        sw2: 0.08 + 0.8 * fold + 0.14 * glide,
        tw: -0.2 * A * (this.flapShape(u + 0.04) - this.flapShape(u - 0.04)),
        fold
      };
    }
    wingAngle() { return this.wingPose().a1; }
    drawFlames() { }
  }

  class Wyvern extends Flyer {
    constructor(opts) { super('WYVERN', opts); }
    // 頸與頭的變換（draw 與 glow 共用）：頭部反向補償身體俯仰、轉彎時先看向轉彎方向
    headXform() {
      const q = this.bodyQ(), o = this.bodyPos(), u = this.flapPh / (Math.PI * 2);
      const neckP = this.onGround ? -0.12 : -0.09 * this.flapAmp * this.flapShape(u - 0.16) - this.jaw * 0.1;
      const neckQ = q.mul(Quat.axisAngle(AX, neckP));
      const neckPos = o.clone().add(q.rotate(new Vec3(0, 0.3, -3.0)));
      const headPos = neckPos.clone().add(neckQ.rotate(new Vec3(0, 1.32, -4.3)));
      const headQ = neckQ.mul(Quat.axisAngle(AY, this.turnSm * 0.28))
        .mul(Quat.axisAngle(AX, -this.pitchV * 0.38 + (this.onGround ? 0.1 : 0)));
      return { q, o, neckQ, neckPos, headQ, headPos };
    }
    draw(R, tint) {
      const H = this.headXform(), q = H.q, o = H.o, P = this.wingPose();
      const u = this.flapPh / (Math.PI * 2);
      R.drawObject('wy_body', q, o, 1, tint);
      R.drawObject('wy_neck', H.neckQ, H.neckPos, 1, tint);
      R.drawObject('wy_head', H.headQ, H.headPos, 1, tint);
      const hinge = H.headPos.clone().add(H.headQ.rotate(new Vec3(0, -0.32, -0.5)));
      R.drawObject('wy_jaw', H.headQ.mul(Quat.axisAngle(AX, -this.jaw)), hinge, 1, tint);
      // 尾巴三節：波動由根部往尾端傳遞，轉彎時反向擺動平衡
      let tp = o.clone().add(q.rotate(new Vec3(0, 0.22, 4.7)));
      const tailLen = [3.4, 3.4, 3.2];
      for (let i = 0; i < 3; i++) {
        const yaw = -this.turnSm * (0.16 + i * 0.17) + 0.15 * this.flapAmp * Math.sin(this.flapPh - i * 0.85);
        const pit = (this.onGround ? 0.22 : 0.09 * this.flapAmp * Math.sin(this.flapPh - 0.6 - i * 0.7) - 0.03);
        const tq = q.mul(Quat.axisAngle(AY, yaw)).mul(Quat.axisAngle(AX, pit));
        R.drawObject('wy_tail' + (i + 1), tq, tp, 1, tint);
        tp = tp.clone().add(tq.rotate(new Vec3(0, -0.08, tailLen[i])));
      }
      // 後腿：飛行時往後收、落後拍翅一個相位；地面站立
      const legP = this.onGround ? 0.12 : -1.02 + 0.16 * this.flapAmp * Math.sin(this.flapPh - 1.25);
      for (const sx of [1, -1]) {
        R.drawObject('wy_leg', q.mul(Quat.axisAngle(AX, legP)), o.clone().add(q.rotate(new Vec3(sx * 0.85, -0.55, 2.1))), 1, tint);
        // 內外翼分段：外翼相位延遲、上抬收折，轉彎時內側翼壓低
        const a1 = P.a1 - sx * this.turnSm * 0.2 * (0.35 + this.flapAmp);
        const a2 = P.a2 - sx * this.turnSm * 0.26 * (0.35 + this.flapAmp);
        const qa = q.mul(Quat.axisAngle(AY, -sx * P.sw1)).mul(Quat.axisAngle(AZ, sx * a1)).mul(Quat.axisAngle(AX, P.tw));
        const sh = o.clone().add(q.rotate(new Vec3(sx * 1.0, 0.85, -1.2)));
        R.drawObject(sx > 0 ? 'wy_armR' : 'wy_armL', qa, sh, 1, tint);
        const wr = sh.clone().add(qa.rotate(new Vec3(sx * 6.6, 0.28, -0.5)));
        const qh = qa.mul(Quat.axisAngle(AY, -sx * P.sw2)).mul(Quat.axisAngle(AZ, sx * (a2 - a1)));
        R.drawObject(sx > 0 ? 'wy_handR' : 'wy_handL', qh, wr, 1, tint);
      }
      void u;
    }
    glow(parts) {
      if (!this.alive) return;
      const H = this.headXform();
      for (const sx of [-1, 1]) parts.push({ p: H.headPos.clone().add(H.headQ.rotate(new Vec3(sx * 0.46, 0.3, -1.55))), size: 0.35, col: [1, 0.8, 0.2, 0.8], add: true });
      const ready = (this.energy || 0) > 30;
      const mouth = H.headPos.clone().add(H.headQ.rotate(new Vec3(0, -0.28, -3.1)));
      parts.push({ p: mouth, size: (ready ? 0.7 + Math.random() * 0.3 : 0.3) * (1 + this.jaw), col: [1, 0.5, 0.15, 0.7], add: true });
    }
  }

  class DaVinci extends Flyer {
    constructor(opts) { super('DAVINCI', opts); }
    draw(R, tint) {
      const q = this.bodyQ(), P = this.wingPose(), o = this.bodyPos();
      R.drawObject('dv_body', q, o, 1, tint);
      for (const sx of [1, -1]) {
        const a = P.a1 - sx * this.turnSm * 0.15;
        const wq = q.mul(Quat.axisAngle(AY, -sx * P.sw1 * 0.6)).mul(Quat.axisAngle(AZ, sx * a)).mul(Quat.axisAngle(AX, P.tw * 0.8));
        R.drawObject(sx > 0 ? 'dv_wingR' : 'dv_wingL', wq, o.clone().add(q.rotate(new Vec3(sx * 0.5, 0.92, -0.9))), 1, tint);
      }
    }
  }

  class Sleigh extends Flyer {
    constructor(opts) { super('SLEIGH_P', opts); this.dustT = 0; }
    step(dt, w) {
      super.step(dt, w);
      if (!this.alive || !w || this.onGround) return;
      // 魔法金粉
      this.dustT += dt;
      if (this.dustT > 0.05 && this.fuel > 0) { this.dustT = 0; w.fx.sparkle(this.pos.clone().add(this.bodyQ().rotate(new Vec3(rand(-1, 1), 0.6, rand(1, 4)))), this.vel.clone().scale(0.2)); }
    }
    draw(R, tint) { const bob = this.onGround ? 0 : Math.sin(this.time * 2.1) * 0.14; const q = this.bodyQ().mul(Quat.axisAngle(AZ, this.onGround ? 0 : Math.sin(this.time * 1.7) * 0.045)); R.drawObject('sleigh', q, this.pos.clone().add(q.up().scale(bob)), this.t.meshScale, [1, 1, 1]); }
    glow(parts) {
      if (!this.alive) return;
      const k = this.t.meshScale;
      parts.push({ p: this.pos.clone().add(this.bodyQ().rotate(new Vec3(0.55 * k, 1.7 * k, -5.62 * k))), size: 0.26 + Math.sin(this.time * 6) * 0.05, col: [1, 0.1, 0.08, 1], add: true });
    }
  }

  class Saucer extends Flyer {
    constructor(opts) { super('SAUCER', opts); this.spin = 0; }
    bodyQ() { return Quat.fromEuler(this.hdg, this.pitchV * 0.3 - clamp(Math.hypot(this.vel.x, this.vel.z) / 400, 0, 1) * 0.18, this.bank * 0.8); }
    step(dt, w) { super.step(dt, w); this.spin += dt * (1 + this.ctl.throttle * 3); }
    draw(R, tint) { const bob = this.onGround ? 0 : Math.sin(this.time * 1.6) * 0.18; R.drawObject('ufo', this.bodyQ().mul(Quat.axisAngle(AY, this.spin * 0.15)), this.pos.clone().add(new Vec3(0, bob, 0)), 1, tint); }
    glow(parts) {
      if (!this.alive) return;
      const q = this.bodyQ(), t = this.time;
      for (let i = 0; i < 12; i++) {
        const ang = i / 12 * Math.PI * 2 + this.spin;
        const on = (Math.floor(t * 6) + i) % 3 === 0;
        const c = i % 3 === 0 ? [0.4, 1, 0.6, 1] : i % 3 === 1 ? [1, 0.4, 0.9, 1] : [0.5, 0.8, 1, 1];
        parts.push({ p: this.pos.clone().add(q.rotate(new Vec3(Math.cos(ang) * 8.9, -0.05, Math.sin(ang) * 8.9))), size: on ? 1.3 : 0.7, col: c, add: true });
      }
      parts.push({ p: this.pos.clone().add(q.rotate(new Vec3(0, -1.6, 0))), size: 6 + Math.sin(t * 4), col: [0.3, 1, 0.6, 0.5], add: true });
    }
  }

  const MK = (FL.models3 && FL.models3.EAGLE) || { k: 28, sh: [0.085, 0.045, -0.1], arm: 0.4, hand: 0.27, hip: [0.055, -0.075, 0.07] };
  class GiantEagle extends Flyer {
    constructor(opts) { super('GEAGLE', opts); this.talonCd = 0; }
    at(q, v) { return this.bodyPos().clone().add(q.rotate(new Vec3(v[0] * EK, v[1] * EK, v[2] * EK))); }
    step(dt, w) {
      super.step(dt, w);
      this.talonCd = Math.max(0, this.talonCd - dt);
      if (!this.alive || !w || this.onGround || this.talonCd > 0 || this.vel.len() < 45) return;
      // 利爪：俯衝掠過敵人
      const hit = (name) => { this.talonCd = 1.5; w.sound('screech', { pos: this.pos.clone() }); w.shake = Math.max(w.shake || 0, 0.3); if (w.player === this) w.msg('利爪命中 ' + name + '！', 'ok', 2.5); };
      for (const a of w.aircraft) {
        if (a === this || !a.alive || a.side === this.side || a.isHero) continue;
        if (a.pos.dist(this.pos) < 25 + a.t.radius * 0.5) {
          const was = a.alive; a.damage(70, '利爪', this.pos.clone(), false);
          w.fx.featherPuff ? w.fx.featherPuff(this.pos.clone(), this.vel) : w.fx.hitSparks(this.pos.clone(), this.vel);
          hit(a.callsign || a.t.name);
          if (was && !a.alive) w.onKill(a, this, '利爪');
          return;
        }
      }
      for (const u of w.groundTargets(this.side)) {
        if (Math.abs(u.pos.x - this.pos.x) > 200 || Math.abs(u.pos.z - this.pos.z) > 200) continue;
        if (u.distTo(this.pos) < 8) {
          if (u.damage(70, '利爪', false, this.pos.clone())) w.onGroundKill(u, this, '利爪');
          w.fx.hitSparks(this.pos.clone(), this.vel);
          hit(u.t.name);
          return;
        }
      }
    }
    pose() {
      if (this.onGround) return { a1: 0.3, a2: 0.35, sw1: 0.9, sw2: 1.7, tw: 0, leg: -0.15 };
      const P = this.wingPose();
      return { a1: P.a1, a2: P.a2, sw1: P.sw1, sw2: P.sw2, tw: P.tw, leg: -1.35 + 0.12 * this.flapAmp * Math.sin(this.flapPh - 1.2) };
    }
    draw(R, tint) {
      const q = this.bodyQ(), P = this.pose();
      R.drawObject('eg_body', q, this.bodyPos(), EK, tint);
      for (const sx of [1, -1]) {
        const a1s = P.a1 - sx * this.turnSm * 0.18 * (0.35 + this.flapAmp), a2s = P.a2 - sx * this.turnSm * 0.24 * (0.35 + this.flapAmp);
        const qa = q.mul(Quat.axisAngle(AY, -sx * P.sw1)).mul(Quat.axisAngle(AZ, sx * a1s)).mul(Quat.axisAngle(AX, P.tw));
        const sh = this.at(q, [sx * MK.sh[0], MK.sh[1], MK.sh[2]]);
        R.drawObject(sx > 0 ? 'eg_armR' : 'eg_armL', qa, sh, EK, tint);
        const el = sh.clone().add(qa.rotate(new Vec3(sx * MK.arm * EK, 0, 0)));
        const qh = qa.mul(Quat.axisAngle(AY, -sx * P.sw2)).mul(Quat.axisAngle(AZ, sx * (a2s - a1s)));
        R.drawObject(sx > 0 ? 'eg_handR' : 'eg_handL', qh, el, EK, tint);
        R.drawObject('eg_leg', q.mul(Quat.axisAngle(AX, P.leg)), this.at(q, [sx * MK.hip[0], MK.hip[1], MK.hip[2]]), EK, tint);
      }
    }
  }

  const CLASSES = { WYVERN: Wyvern, DAVINCI: DaVinci, SLEIGH_P: Sleigh, SAUCER: Saucer, GEAGLE: GiantEagle };
  FL.flyers = { MESHES, CLASSES, BEAMS, Flyer };
  void DEG;
})(window.FL);
