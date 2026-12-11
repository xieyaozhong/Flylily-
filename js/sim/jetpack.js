'use strict';
/*
 * 噴射背包（玩家可購買的「飛行器」）：
 *  - 上下左右簡單操作：↑ 上升、↓ 下降、← → 轉向；油門 = 前進速度（MIL 以上是加力衝刺），油門收到 0 就原地懸停
 *  - 可以降落在任何地方（跑道上停下來一樣會整備），碰到海面會自動保持在水面上方
 *  - 武器：衝鋒槍（會自動修正瞄準附近的敵人）；另購「手持火箭筒」後可發射會追蹤的火箭彈（空中、地面、海上目標都能打）
 *  - 沒油時自動張開降落傘慢慢降落
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, approach, wrapPi, rand } = FL;
  const T = FL.AIRCRAFT_TYPES;
  const SC = 1.6;   // 模型放大倍率（真實比例在天空中太小了）
  const MIL = () => FL.MIL_DETENT;

  T.JETPACK = {
    name: '噴射背包', mesh: 'jetman', short: '噴射背包', tag: '噴射背包', jetpack: true, meshScale: SC,
    empty: 110, fuelMax: 100, S: 1, span: 1.3 * SC, len: 1.8 * SC,
    thrMil: 0, thrAB: 0, idle: 0, sfcMil: 0, sfcAB: 0, clA: 0.07, clMax: 1, aStall: 30, aLimit: 25, aNeg: -10,
    cd0: 0.5, k: 0.1, cdGear: 0, cdBrake: 0, clFlap: 0, gMax: 6, gMin: -3, rollMax: 200, pitchMax: 60, yawMax: 60,
    gearH: 0.86 * SC, belly: 0.86 * SC, tailStrike: 90,
    eye: [0, 0.6 * SC, -0.16 * SC], engines: [[0.13 * SC, -0.32 * SC, 0.25 * SC], [-0.13 * SC, -0.32 * SC, 0.25 * SC]], flameR: 0.1, flameL: 0.8,
    radius: 2.2, irSig: 0.4, rcs: 0.03, chaseK: 0.32,
    gun: { name: '衝鋒槍', rate: 12, mv: 560, rounds: 360, dmg: 3.6, pos: [0.3 * SC, 0.22 * SC, -0.75 * SC], disp: 0.0035, mass: 0 },
    stations: { tip: [], wing: [] },
    vCruise: 75, vBoost: 165, climb: 26, ceiling: 6000, turn: 1.3, acc: 20, accBoost: 14,
    fuelLabel: '燃料', tiredMsg: '噴射背包沒油了！自動張開降落傘', glideSink: 7,
    rpgPos: [0.3 * SC, 0.66 * SC, -0.95 * SC]
  };

  // 手持火箭筒的火箭彈：紅外線 / 光電複合尋標（可追空中、地面、海上目標），射程短、彈頭大
  FL.MISSILES.RPG = {
    name: '火箭彈', rocket: true, seeker: 'IR', mass: 9, prop: 3.2, thrust: 2700, burn: 1.4, ignite: 0.02,
    dia: 0.1, len: 1.0, fin: 0.12, maxG: 32, gimbal: 45, range: 3500, minRange: 25,
    ccm: 0.8, life: 9, N: 4, fuse: 5, lethal: 9, dmg: 150, minV: 45
  };

  /* ================= 模型 ================= */
  function geo() { return FL.eggs.geo; }
  function jetmanMesh() {
    const G = geo(), mb = G.MB(), seg = FL.secrets.seg;
    const SUIT = [0.2, 0.3, 0.45, 0.3], STRIPE = [0.96, 0.76, 0.1, 0.2], HELM = [0.95, 0.95, 0.95, 0.7], VISOR = [0.08, 0.1, 0.14, 1.0];
    const PACK = [0.66, 0.68, 0.7, 0.9], DARK = [0.18, 0.18, 0.2, 0.5], BOOT = [0.12, 0.1, 0.09, 0.4], GLOVE = [0.15, 0.15, 0.16, 0.3];
    const V = (x, y, z) => new Vec3(x, y, z);
    G.obox(mb, 0, 0.05, 0, 0.22, 0.32, 0.14, 0, SUIT);
    G.obox(mb, 0, 0.12, -0.143, 0.05, 0.22, 0.005, 0, STRIPE);
    G.obox(mb, 0, -0.25, 0, 0.23, 0.05, 0.15, 0, DARK);
    G.sphere(mb, 0, 0.55, -0.01, 0.16, HELM);
    G.obox(mb, 0, 0.56, -0.13, 0.12, 0.06, 0.04, 0, VISOR);
    // 腿（往後微彎的飛行姿勢）
    for (const sx of [-1, 1]) {
      seg(mb, V(sx * 0.1, -0.26, 0.02), V(sx * 0.11, -0.56, 0.1), 0.075, SUIT);
      seg(mb, V(sx * 0.11, -0.56, 0.1), V(sx * 0.11, -0.8, 0.17), 0.07, SUIT);
      G.obox(mb, sx * 0.11, -0.84, 0.13, 0.075, 0.06, 0.13, 0.25, BOOT);
      // 噴射背包：兩支推進筒 + 中央油箱
      G.lathe(mb, sx * 0.13, -0.2, 0.25, [[0.085, 0.0, PACK], [0.1, 0.22, PACK], [0.1, 0.46, PACK], [0.05, 0.56, PACK]], 10);
      G.lathe(mb, sx * 0.13, -0.33, 0.25, [[0.065, 0.0, DARK], [0.09, 0.13, DARK]], 10);
      G.lathe(mb, sx * 0.13, -0.2, 0.25, [[0.102, 0.0, STRIPE], [0.102, 0.04, STRIPE]], 10);
    }
    G.obox(mb, 0, 0.12, 0.22, 0.09, 0.2, 0.07, 0, DARK);
    // 手臂：往前握武器
    seg(mb, V(0.25, 0.3, 0), V(0.27, 0.12, -0.22), 0.055, SUIT); seg(mb, V(0.27, 0.12, -0.22), V(0.24, 0.22, -0.42), 0.05, SUIT);
    seg(mb, V(-0.25, 0.3, 0), V(-0.15, 0.1, -0.25), 0.055, SUIT); seg(mb, V(-0.15, 0.1, -0.25), V(0.12, 0.2, -0.46), 0.05, SUIT);
    G.sphere(mb, 0.24, 0.22, -0.44, 0.05, GLOVE); G.sphere(mb, 0.12, 0.2, -0.48, 0.05, GLOVE);
    return mb.build();
  }
  // 火箭筒：沿 -z 的長筒（以肩膀為原點）
  function rpgMesh() {
    const mb = geo().MB(), OL = [0.36, 0.42, 0.26, 0.3], DK = [0.14, 0.14, 0.15, 0.5], WARN = [0.85, 0.7, 0.15, 0.3];
    mb.loft([[-0.62, 0.068, 0.068, 0], [-0.58, 0.075, 0.075, 0], [0.4, 0.075, 0.075, 0], [0.48, 0.09, 0.09, 0], [0.52, 0.09, 0.09, 0]], 10, (th, z) => (z < -0.5 || z > 0.42 ? DK : OL));
    mb.loft([[-0.66, 0.035, 0.035, 0], [-0.62, 0.06, 0.06, 0]], 10, () => WARN);
    geo().obox(mb, 0, -0.14, -0.15, 0.025, 0.08, 0.035, 0.2, DK);
    geo().obox(mb, -0.07, 0.07, -0.25, 0.02, 0.04, 0.06, 0, DK);
    return mb.build();
  }
  function smgMesh() {
    const mb = geo().MB(), DK = [0.13, 0.13, 0.14, 0.6];
    geo().obox(mb, 0, 0, 0, 0.035, 0.06, 0.2, 0, DK);
    geo().obox(mb, 0, -0.1, 0.02, 0.025, 0.07, 0.03, 0.15, DK);
    geo().obox(mb, 0, 0.0, -0.28, 0.012, 0.012, 0.09, 0, DK);
    geo().obox(mb, 0, -0.08, 0.14, 0.022, 0.06, 0.025, -0.3, DK);
    return mb.build();
  }
  const MESHES = { jetman: jetmanMesh, jet_rpg: rpgMesh, jet_smg: smgMesh };

  /* ================= 噴射背包本體 ================= */
  class Jetpack extends FL.Aircraft {
    constructor(opts = {}) {
      super(opts.typeKey || 'JETPACK', Object.assign({ flares: 20, chaff: 20 }, opts));
      this.isJetpack = true;
      this.hdg = 0; this.lean = 0; this.bank = 0; this.aimPitch = 0;
      this.spdMul = 1; this.turnIn = 0; this.chuteMsg = false;
      this.gunDir = null;
    }
    get mass() { return this.t.empty + this.fuel; }
    speedFor(thr) {
      const t = this.t, M = MIL(), k = this.spdMul;
      return thr <= M ? thr / M * t.vCruise * k : (t.vCruise + (thr - M) / (1 - M) * (t.vBoost - t.vCruise)) * k;
    }
    place(pos, hdg, pitch, roll, speed, onGround = false) {
      this.pos.copy(pos);
      this.hdg = hdg;
      const v = onGround ? 0 : Math.min(speed || 0, this.t.vCruise * this.spdMul);
      this.vel = new Vec3(Math.sin(hdg) * v, 0, -Math.cos(hdg) * v);
      this.onGround = onGround;
      this.gearPos = 0; this.ctl.gear = false; this.ctl.brake = false;
      this.ctl.throttle = onGround ? 0 : clamp(v / (this.t.vCruise * this.spdMul) * MIL(), 0, MIL());
      this.eng.core = 0.6; this.eng.ab = 0; this.eng.rpm = 0.7;
      if (onGround) this.pos.y = FL.terrain.surface(pos.x, pos.z) + this.t.gearH;
      this.q = Quat.fromEuler(hdg, 0, 0);
      this.updateData(FL.atmosphere(this.pos.y), v);
      this.data.gs = v;
    }
    bodyQ() { return Quat.fromEuler(this.hdg, this.lean, this.bank); }

    step(dt, world) {
      if (this.crashed) return;
      this.time += dt;
      const t = this.t, c = this.ctl, atm = FL.atmosphere(this.pos.y);
      if (!this.alive) {
        // 被擊落：翻滾墜落
        this.vel.y -= 9.8 * dt; this.vel.x *= Math.exp(-0.4 * dt); this.vel.z *= Math.exp(-0.4 * dt);
        this.pos.addScaled(this.vel, dt);
        this.lean += dt * 3; this.bank += dt * 2;
        if (this.pos.y < FL.terrain.surface(this.pos.x, this.pos.z) + 0.6) this.crash(this.killCause ? '被' + this.killCause + '擊落' : '噴射背包墜落');
        this.updateData(atm, this.vel.len());
        return;
      }
      const M = MIL(), fuelOK = this.fuel > 0;
      const thr = fuelOK ? c.throttle : 0, boost = thr > M + 0.01;
      // ← → 轉向（地面上也能原地轉）
      const turn = clamp(c.roll + c.yaw * 0.6, -1, 1);
      this.turnIn = turn;
      // 拍翅單位（飛龍 / 巨鷹 / 撲翼機）低速靠翅膀與尾巴轉向，比高速更靈活
      const hsp0 = Math.hypot(this.vel.x, this.vel.z);
      const lowBoost = t.flap && !this.onGround ? 1 + 0.38 * clamp(1 - hsp0 / 75, 0, 1) : 1;
      const yawRate = turn * (this.onGround ? 1.6 : (t.turn || 1.3) * lowBoost) * (this.agiMul || 1);
      this.hdg = wrapPi(this.hdg + yawRate * dt);
      // ↑ ↓ 升降（c.pitch：往下拉為正 → 往上推 = 上升）
      const climbIn = clamp(-c.pitch, -1, 1);
      const fwd = new Vec3(Math.sin(this.hdg), 0, -Math.cos(this.hdg));
      const vF = fuelOK ? this.speedFor(thr) : 0;
      let vY;
      if (fuelOK) vY = climbIn * t.climb * this.spdMul * (boost ? 1.3 : 1);
      else {
        vY = -(t.glideSink || 7);    // 沒油 / 沒體力：降落傘或滑翔
        if (!this.chuteMsg && world && world.player === this) { this.chuteMsg = true; world.msg(t.tiredMsg || '沒油了！慢慢降落', 'warn', 5); }
      }
      if (fuelOK) this.chuteMsg = false;
      // 落地輔助：接近地面時自動放慢下降速度，按住 ↓ 也能輕輕著陸
      if (vY < 0) {
        const TRn = FL.terrain, ahead = this.pos.clone().addScaled(this.vel, 0.6);
        const gnd = Math.max(TRn.surface(this.pos.x, this.pos.z), TRn.surface(ahead.x, ahead.z));
        const agl = this.pos.y - t.gearH - gnd;
        vY = Math.max(vY, -(2.5 + Math.max(0, agl) * 0.6));
      }
      if (this.pos.y > t.ceiling && vY > 0) {
        vY = 0;
        if (world && world.player === this && this.time - (this.ceilT || -99) > 12) { this.ceilT = this.time; world.msg('太高了，飛不上去了（上限 ' + t.ceiling.toLocaleString() + ' m）', 'dim', 3); }
      }
      // 速度追向目標（像直升機一樣靈活）
      const want = fwd.clone().scale(vF); want.y = vY;
      const dv = Vec3.sub(want, this.vel), dl = dv.len();
      const acc = ((this.onGround ? 16 : (t.acc || 20)) + (boost ? (t.accBoost || 14) : 0)) * (1 + 0.28 * (this.flapPulse || 0));   // 下拍瞬間推力脈衝
      if (dl > acc * dt) dv.scale(acc * dt / dl);
      this.vel.add(dv);
      if (this.onGround && climbIn > 0.05) this.vel.y = Math.max(this.vel.y, 3);
      this.pos.addScaled(this.vel, dt);
      // 地面 / 水面
      const TR = FL.terrain, surf = TR.surface(this.pos.x, this.pos.z);
      const deck = TR.deckAt ? TR.deckAt(this.pos.x, this.pos.z) : null;
      const water = TR.height(this.pos.x, this.pos.z) < 0 && !deck;
      const feet = t.gearH;
      if (water) {
        // 海面：自動保持在水面上方，濺起水花
        if (this.pos.y < surf + feet + 2.5) {
          this.pos.y = surf + feet + 2.5;
          if (this.vel.y < 0) this.vel.y = 0;
          this.splashT = (this.splashT || 0) + dt;
          if (world && this.splashT > 0.08) { this.splashT = 0; world.fx.wake(new Vec3(this.pos.x, 0.3, this.pos.z), 0.35); }
        }
        if (this.onGround) this.onGround = false;
      } else if (this.pos.y - feet <= surf) {
        // 地表法線：只有「撞向地面」的速度分量會造成傷害，貼地滑行沒事
        const s = 2, x = this.pos.x, z = this.pos.z;
        const n = new Vec3(TR.surface(x - s, z) - TR.surface(x + s, z), 2 * s, TR.surface(x, z - s) - TR.surface(x, z + s)).normalize();
        const vn = -this.vel.dot(n);
        if (!this.onGround) {
          if (vn > 20) { this.damage((vn - 20) * 3, '撞上地面'); if (world) { world.fx.dust(this.pos.clone()); if (world.player === this) world.msg('撞上地面！', 'alert', 2.5); } }
          this.onGround = true;
          if (world && vn <= 20 && world.player === this && this.time - (this.landMsgT || -99) > 20) { this.landMsgT = this.time; world.msg('著陸（推 ↑ 再起飛）', 'dim', 2.5); }
        }
        this.pos.y = surf + feet;
        if (vn > 0) this.vel.addScaled(n, vn);   // 沿坡面滑開
        if (vF < 3) { this.vel.x *= Math.exp(-6 * dt); this.vel.z *= Math.exp(-6 * dt); }
      } else if (this.onGround && this.pos.y - feet > surf + 0.3) this.onGround = false;
      // 油耗（kg/s；滿油 100 kg：懸停約 25 分、巡航約 9 分、衝刺約 4 分）
      const parked = this.onGround && thr < 0.05 && Math.abs(climbIn) < 0.05;
      this.eng.flow = (parked ? 0.004 : 0.065 + 0.12 * Math.min(thr, M) / M + (boost ? 0.25 * (thr - M) / (1 - M) : 0)) * (t.flowMul || 1);
      this.fuel = Math.max(0, this.fuel - this.eng.flow * dt);
      this.eng.rpm = parked ? 0.32 : (fuelOK ? 0.66 + 0.34 * Math.min(1, thr / M) : 0.2);
      this.eng.core = parked ? 0.1 : 0.75; this.eng.ab = boost ? (thr - M) / (1 - M) : 0;
      // 瞄準方向（相機與武器用）：航向 + 隨爬升角微仰
      const hsp = Math.hypot(this.vel.x, this.vel.z);
      const fpa = Math.atan2(this.vel.y, Math.max(hsp, 18));
      this.aimPitch = approach(this.aimPitch, clamp(fpa * 0.55, -0.32, 0.32), 4, dt);
      this.q = Quat.fromEuler(this.hdg, this.aimPitch, 0);
      // 身體姿勢：越快越往前傾、轉彎時側傾
      this.lean = approach(this.lean, this.onGround ? 0 : -clamp(hsp / 120, 0, 1) * 0.95 - 0.06, 3, dt);
      this.bank = approach(this.bank, this.onGround ? 0 : turn * 0.5 * clamp(hsp / 45, 0.25, 1), 4, dt);
      this.nz = 1 + Math.abs(yawRate * hsp) / 9.8;
      this.maxG = Math.max(this.maxG, this.nz);
      // 衝鋒槍自動修正瞄準
      this.gunDir = this.trigger && world ? this.aimAssist(world) : null;
      const V = this.vel.len();
      this.updateData(atm, V);
      this.data.gs = V; this.data.alpha = 0; this.data.beta = 0; this.data.qbar = 0.5 * atm.rho * V * V;
    }

    aimAssist(world) {
      const fwd = this.q.forward(), mv = this.t.gun.mv;
      let best = null, ba = 11 * DEG;
      for (const a of world.aircraft) {
        if (!a.alive || a === this || a.side === this.side || a.isHero) continue;
        const los = Vec3.sub(a.pos, this.pos), R = los.len();
        if (R > 1500) continue;
        const ang = FL.angleBetween(los, fwd);
        if (ang < ba) { ba = ang; best = a; }
      }
      for (const u of world.groundTargets(this.side)) {
        const los = Vec3.sub(u.pos, this.pos), R = los.len();
        if (R > 1200) continue;
        const ang = FL.angleBetween(los, fwd);
        if (ang < ba) { ba = ang; best = u; }
      }
      if (!best) return null;
      // 從槍口算前置量 + 重力下墜 + 空氣阻力（弩箭、雪球比較慢，差很多）
      const mz = this.toWorld(this.t.gun.pos), kv = 3.7e-4 * mv;
      let t = best.pos.dist(mz) / mv, aim = null;
      for (let i = 0; i < 4; i++) {
        aim = Vec3.sub(best.pos, mz).addScaled(Vec3.sub(best.vel || new Vec3(), this.vel), t);
        aim.y += 0.5 * 9.81 * t * t;
        t = aim.len() / mv * (1 + kv * t * 0.5);
      }
      return aim.normalize();
    }

    // 由 main.js 的物件繪製階段呼叫
    draw(R, tint) {
      const bq = this.bodyQ(), sc = this.t.meshScale;
      const bob = this.onGround || !this.alive ? 0 : Math.sin(this.time * 3.2) * 0.03 * (0.4 + this.ctl.throttle);
      R.drawObject('jetman', bq, this.pos.clone().add(bq.up().scale(bob)), sc, tint);
      const hasRpg = this.loadout.length > 0;
      const at = (v) => this.pos.clone().add(bq.rotate(new Vec3(v[0] * sc, v[1] * sc, v[2] * sc)));
      if (hasRpg) R.drawObject('jet_rpg', this.q, at([0.2, 0.43, -0.12]), sc, tint);
      else R.drawObject('jet_smg', this.q, at([0.22, 0.2, -0.46]), sc, tint);
    }
    drawFlames(R) {
      const bq = this.bodyQ(), sc = this.t.meshScale;
      const qf = bq.mul(Quat.axisAngle(new Vec3(1, 0, 0), 82 * DEG));
      const flick = 0.85 + Math.random() * 0.3;
      const ab = this.eng.ab, idle = this.onGround && this.ctl.throttle < 0.05;
      if (this.fuel <= 0) return;
      for (const en of this.t.engines) {
        const pos = this.pos.clone().add(bq.rotate(new Vec3(en[0], en[1], en[2])));
        R.drawGlow('flame', qf, pos, 0.16 * sc / 1.6, 0.16 * sc / 1.6, (idle ? 0.35 : 0.9 + ab * 1.8) * flick, [1, 0.9, 0.7], idle ? 0.5 : 1.1 + ab * 0.6);
      }
    }
  }

  FL.Jetpack = Jetpack;
  FL.jetpack = { MESHES, SC };
  void rand;
})(window.FL);
