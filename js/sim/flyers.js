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
    eye: [0, 2.7, -8.6], gearH: 2.5, belly: 2.5, vCruise: 95, vBoost: 190, climb: 30, turn: 1.25, acc: 22, accBoost: 16, ceiling: 7000, chaseK: 0.85,
    gun: noGun, beam: 'BREATH', beamPos: [0, 1.55, -10.2], missile: { type: 'FIREBALL', n: 6, pos: [0, 1.6, -10] },
    fuelLabel: '體力', tiredMsg: '飛龍飛累了，張開翅膀慢慢滑翔降落', glideSink: 6, engSound: 0.15,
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
  function wyvernBody() {
    const mb = geo().MB();
    const SC = [0.2, 0.44, 0.26, 0.5], SC2 = [0.15, 0.34, 0.2, 0.5], BEL = [0.78, 0.7, 0.45, 0.3], HORN = [0.9, 0.85, 0.7, 0.4], DK = [0.1, 0.1, 0.1, 0.5], EYE = [1, 0.85, 0.2, 1];
    const col = (th) => (Math.cos(th) < -0.35 ? BEL : Math.cos(th) > 0.6 ? SC2 : SC);
    mb.loft([[-3.2, 0.8, 0.9, 0.35], [-1.2, 1.3, 1.3, 0], [1.4, 1.2, 1.2, 0], [3.4, 0.72, 0.78, 0.1], [5, 0.42, 0.46, 0.2]], 12, col);
    mb.loft([[-3.2, 0.78, 0.86, 0.35], [-5, 0.56, 0.62, 0.95], [-7, 0.5, 0.56, 1.6]], 10, col);
    mb.loft([[-7, 0.52, 0.58, 1.62], [-8.2, 0.62, 0.56, 1.78], [-9.4, 0.36, 0.32, 1.62], [-10.1, 0.13, 0.13, 1.55], [-10.15, 0.01, 0.01, 1.55]], 10, col);
    mb.loft([[5, 0.42, 0.46, 0.2], [8, 0.28, 0.3, 0.05], [11, 0.17, 0.19, -0.2], [14, 0.05, 0.05, -0.45], [14.1, 0.01, 0.01, -0.45]], 8, col);
    mb.tri(new Vec3(0, -0.45, 13.6), new Vec3(-1.1, -0.45, 15.2), new Vec3(1.1, -0.45, 15.2), SC2);
    mb.tri(new Vec3(0, -0.45, 13.6), new Vec3(1.1, -0.45, 15.2), new Vec3(0, -0.45, 16.0), SC2);
    mb.tri(new Vec3(0, -0.45, 13.6), new Vec3(-1.1, -0.45, 15.2), new Vec3(0, -0.45, 16.0), SC2);
    // 背脊尖刺
    for (let z = -6.5; z < 12; z += 1.4) {
      const y = z < -3 ? 1.6 + (z + 6.5) * -0.35 + 0.55 : z < 5 ? 1.35 - Math.max(0, z - 1.4) * 0.12 : 0.65 - (z - 5) * 0.09;
      const h = z < 5 ? 0.55 : 0.35;
      mb.tri(new Vec3(0, y, z - 0.45), new Vec3(0, y, z + 0.45), new Vec3(0, y + h, z + 0.35), SC2);
    }
    // 角、眼睛、牙
    for (const sx of [-1, 1]) {
      seg(mb, new Vec3(sx * 0.32, 2.2, -7.9), new Vec3(sx * 0.62, 2.85, -6.3), 0.09, HORN, 0.02);
      geo().obox(mb, sx * 0.4, 1.98, -8.75, 0.08, 0.06, 0.1, 0, EYE);
      for (let i = 0; i < 3; i++) mb.tri(new Vec3(sx * 0.25, 1.36, -9.2 - i * 0.3), new Vec3(sx * 0.25, 1.36, -9.35 - i * 0.3), new Vec3(sx * 0.25, 1.15, -9.27 - i * 0.3), HORN);
      // 後腿（收在身體下）
      seg(mb, new Vec3(sx * 0.8, -0.5, 2.0), new Vec3(sx * 0.95, -1.7, 2.9), 0.28, SC, 0.2);
      seg(mb, new Vec3(sx * 0.95, -1.7, 2.9), new Vec3(sx * 0.95, -2.35, 2.0), 0.18, SC, 0.12);
      for (const dx of [-0.18, 0, 0.18]) seg(mb, new Vec3(sx * 0.95 + dx, -2.35, 2.0), new Vec3(sx * 0.95 + dx * 1.6, -2.5, 1.5), 0.05, DK, 0.01);
    }
    return mb.build();
  }
  // 翅膀：原點在肩膀，沿 ±x 展開
  function wyvernWing(sx) {
    const mb = geo().MB();
    const BONE = [0.16, 0.36, 0.22, 0.5], MEM = [0.55, 0.2, 0.16, 0.2], MEM2 = [0.45, 0.16, 0.13, 0.2];
    const V = (x, y, z) => new Vec3(sx * x, y, z);
    const sh = V(0, 0, 0), el = V(3.6, 0.35, 0.9), wr = V(6.6, 0.25, -0.5);
    const tips = [V(11.5, 0, 0.6), V(10, -0.05, 3.8), V(7.6, -0.05, 6.4), V(4.6, -0.05, 7.6)];
    seg(mb, sh, el, 0.26, BONE, 0.2); seg(mb, el, wr, 0.2, BONE, 0.14);
    for (const t of tips.slice(0, 3)) seg(mb, wr, t, 0.1, BONE, 0.03);
    const pts = [wr, ...tips, V(1.4, -0.05, 7.0), V(0.3, 0, 2.4)];
    for (let i = 0; i < pts.length - 1; i++) mb.tri(sh, pts[i], pts[i + 1], i % 2 ? MEM : MEM2);
    mb.tri(sh, el, wr, MEM);
    // 翼膜後緣的凹弧
    for (let i = 0; i < 3; i++) { const a = tips[i], b = tips[i + 1], m = Vec3.lerp(a, b, 0.5); mb.tri(a, b, Vec3.lerp(m, wr, 0.25), MEM2); }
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
    wy_body: wyvernBody, wy_wingR: () => wyvernWing(1), wy_wingL: () => wyvernWing(-1),
    dv_body: davinciBody, dv_wingR: () => davinciWing(1), dv_wingL: () => davinciWing(-1),
    FIREBALL: fireballMesh, GIFT: giftMesh
  };

  /* ================= 共用的飛行單位（繼承噴射背包的簡單操作） ================= */
  class Flyer extends FL.Jetpack {
    constructor(key, opts = {}) {
      super(Object.assign({ typeKey: key }, opts));
      this.isFlyer = true;
      this.flapPh = rand(0, 6); this.flapAmp = 0; this.pitchV = 0;
    }
    // 機身姿態：航向 + 依爬升角俯仰 + 轉彎側傾（不像人會往前傾）
    bodyQ() { return Quat.fromEuler(this.hdg, this.pitchV, this.bank * 1.35); }
    step(dt, w) {
      super.step(dt, w);
      if (!this.alive) return;
      const hsp = Math.hypot(this.vel.x, this.vel.z);
      const fpa = Math.atan2(this.vel.y, Math.max(hsp, 10));
      this.pitchV = approach(this.pitchV, this.onGround ? 0 : clamp(fpa * 0.8, -0.55, 0.55), 3, dt);
      const F = this.t.flap;
      if (F) {
        const work = this.vel.y > 3 || hsp < 40 || this.ctl.throttle > MIL() + 0.01;
        const want = this.onGround || this.fuel <= 0 ? 0 : work ? 1 : 0.5;
        this.flapAmp = approach(this.flapAmp, want, 2, dt);
        const prev = this.flapPh;
        this.flapPh += dt * F.hz * (0.75 + 0.6 * this.flapAmp) * Math.PI * 2;
        if (w && w.player === this && this.flapAmp > 0.35 && Math.floor(prev / 6.2832) !== Math.floor(this.flapPh / 6.2832)) w.sound(F.sound || 'wingbeat', { pos: this.pos.clone() });
      }
      if (this.t.bells && w && w.player === this && Math.random() < dt * 0.8) w.sound('bells', { pos: this.pos.clone() });
    }
    wingAngle() {
      const F = this.t.flap;
      if (this.onGround) return F.fold;
      return F.base + F.amp * this.flapAmp * Math.sin(this.flapPh);
    }
    drawFlames() { }
  }

  class Wyvern extends Flyer {
    constructor(opts) { super('WYVERN', opts); }
    draw(R, tint) {
      const q = this.bodyQ(), a = this.wingAngle(), sweep = this.onGround ? 1.0 : 0.12 * Math.cos(this.flapPh);
      R.drawObject('wy_body', q, this.pos, 1, tint);
      for (const sx of [1, -1]) {
        const wq = q.mul(Quat.axisAngle(AY, -sx * sweep)).mul(Quat.axisAngle(AZ, sx * a));
        R.drawObject(sx > 0 ? 'wy_wingR' : 'wy_wingL', wq, this.pos.clone().add(q.rotate(new Vec3(sx * 1.0, 0.8, -1.2))), 1, tint);
      }
    }
    glow(parts) {
      if (!this.alive) return;
      const q = this.bodyQ();
      for (const sx of [-1, 1]) parts.push({ p: this.pos.clone().add(q.rotate(new Vec3(sx * 0.42, 1.98, -8.8))), size: 0.35, col: [1, 0.8, 0.2, 0.8], add: true });
      const ready = (this.energy || 0) > 30;
      parts.push({ p: this.pos.clone().add(q.rotate(new Vec3(0, 1.45, -10.1))), size: ready ? 0.7 + Math.random() * 0.3 : 0.3, col: [1, 0.5, 0.15, 0.7], add: true });
    }
  }

  class DaVinci extends Flyer {
    constructor(opts) { super('DAVINCI', opts); }
    draw(R, tint) {
      const q = this.bodyQ(), a = this.wingAngle();
      R.drawObject('dv_body', q, this.pos, 1, tint);
      for (const sx of [1, -1]) {
        const wq = q.mul(Quat.axisAngle(AZ, sx * a)).mul(Quat.axisAngle(AX, -0.15 * Math.cos(this.flapPh) * this.flapAmp));
        R.drawObject(sx > 0 ? 'dv_wingR' : 'dv_wingL', wq, this.pos.clone().add(q.rotate(new Vec3(sx * 0.5, 0.92, -0.9))), 1, tint);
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
    draw(R, tint) { R.drawObject('sleigh', this.bodyQ(), this.pos, this.t.meshScale, [1, 1, 1]); }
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
    draw(R, tint) { R.drawObject('ufo', this.bodyQ().mul(Quat.axisAngle(AY, this.spin * 0.15)), this.pos, 1, tint); }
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
    at(q, v) { return this.pos.clone().add(q.rotate(new Vec3(v[0] * EK, v[1] * EK, v[2] * EK))); }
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
      const ph = this.flapPh, A = this.flapAmp;
      const a1 = 0.08 + 0.5 * A * Math.sin(ph);
      return { a1, a2: a1 + 0.1 + 0.28 * A * Math.sin(ph - 0.7), sw1: 0.05, sw2: 0.1 + 0.1 * A * Math.cos(ph), tw: 0.12 * A * Math.cos(ph), leg: -1.35 };
    }
    draw(R, tint) {
      const q = this.bodyQ(), P = this.pose();
      R.drawObject('eg_body', q, this.pos, EK, tint);
      for (const sx of [1, -1]) {
        const qa = q.mul(Quat.axisAngle(AY, -sx * P.sw1)).mul(Quat.axisAngle(AZ, sx * P.a1)).mul(Quat.axisAngle(AX, P.tw));
        const sh = this.at(q, [sx * MK.sh[0], MK.sh[1], MK.sh[2]]);
        R.drawObject(sx > 0 ? 'eg_armR' : 'eg_armL', qa, sh, EK, tint);
        const el = sh.clone().add(qa.rotate(new Vec3(sx * MK.arm * EK, 0, 0)));
        const qh = qa.mul(Quat.axisAngle(AY, -sx * P.sw2)).mul(Quat.axisAngle(AZ, sx * (P.a2 - P.a1)));
        R.drawObject(sx > 0 ? 'eg_handR' : 'eg_handL', qh, el, EK, tint);
        R.drawObject('eg_leg', q.mul(Quat.axisAngle(AX, P.leg)), this.at(q, [sx * MK.hip[0], MK.hip[1], MK.hip[2]]), EK, tint);
      }
    }
  }

  const CLASSES = { WYVERN: Wyvern, DAVINCI: DaVinci, SLEIGH_P: Sleigh, SAUCER: Saucer, GEAGLE: GiantEagle };
  FL.flyers = { MESHES, CLASSES, BEAMS, Flyer };
  void DEG;
})(window.FL);
