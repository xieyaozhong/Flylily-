'use strict';
/*
 * 武器：
 *  - 飛彈：火箭推力 + 隨馬赫數變化的阻力 + 機動誘導阻力；比例導引（PN, N=4）＋重力補償；
 *          紅外線（IR）尋標器 / 主動雷達（ARH，含資料鏈中段導引、主動尋標 Pitbull、爬升 loft）
 *  - 反制：熱焰彈對 IR、干擾絲對雷達（目標進入都卜勒 notch 時效果最佳）
 *  - 機砲：彈道含重力與空氣阻力，曳光彈每 5 發一發
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, smoothstep } = FL;
  const G = 9.80665;

  const MISSILES = {
    'AIM-9X': {
      name: 'AIM-9X', seeker: 'IR', mass: 85, prop: 30, thrust: 14000, burn: 5.0, ignite: 0.05,
      dia: 0.127, len: 3.02, fin: 0.16, maxG: 50, gimbal: 90, range: 18000, minRange: 300,
      ccm: 0.65, life: 32, N: 4, fuse: 9, lethal: 13, dmg: 140
    },
    'AIM-120C': {
      name: 'AIM-120C', seeker: 'ARH', mass: 157, prop: 52, thrust: 16000, burn: 8.0, ignite: 0.4,
      dia: 0.178, len: 3.66, fin: 0.2, maxG: 40, gimbal: 60, active: 16000, range: 75000, minRange: 1500,
      ccm: 0.5, life: 90, N: 4, fuse: 12, lethal: 15, dmg: 140, loft: true
    },
    'R-73': {
      name: 'R-73', seeker: 'IR', mass: 105, prop: 32, thrust: 15500, burn: 4.8, ignite: 0.05,
      dia: 0.17, len: 2.9, fin: 0.24, maxG: 40, gimbal: 60, range: 15000, minRange: 300,
      ccm: 0.3, life: 30, N: 4, fuse: 9, lethal: 12, dmg: 130
    },
    'R-77': {
      name: 'R-77', seeker: 'ARH', mass: 175, prop: 55, thrust: 16500, burn: 8.0, ignite: 0.4,
      dia: 0.2, len: 3.6, fin: 0.28, maxG: 35, gimbal: 50, active: 15000, range: 60000, minRange: 1500,
      ccm: 0.4, life: 80, N: 4, fuse: 12, lethal: 15, dmg: 135, loft: true
    },
    // 舊式紅外線短程飛彈（MiG-21、Mi-24 掛載）：尋標視角窄、抗干擾差
    'R-60': {
      name: 'R-60', seeker: 'IR', mass: 44, prop: 12, thrust: 6800, burn: 3.4, ignite: 0.05,
      dia: 0.12, len: 2.09, fin: 0.2, maxG: 40, gimbal: 20, range: 8000, minRange: 250,
      ccm: 0.15, life: 21, N: 4, fuse: 6, lethal: 9, dmg: 115
    },
    // AGM-65 小牛：光電（電視/紅外線成像）尋標、射後不理的空對地飛彈
    'AGM-65': {
      name: 'AGM-65', seeker: 'EO', ag: true, mass: 210, prop: 28, thrust: 10500, burn: 3.8, ignite: 0.15,
      dia: 0.305, len: 2.49, fin: 0.36, maxG: 16, gimbal: 50, lockCone: 20, range: 22000, minRange: 600,
      ccm: 1, life: 75, N: 3, fuse: 3, lethal: 10, dmg: 165, minV: 90
    },
    // AGM-88 反輻射飛彈：只鎖會發射雷達波的地面 / 海上目標（防空飛彈車、防空砲、雷達站、軍艦），射程遠、速度快
    'AGM-88': {
      name: 'AGM-88', seeker: 'EO', arm: true, ag: true, mass: 355, prop: 127, thrust: 46000, burn: 6.5, ignite: 0.25,
      dia: 0.254, len: 4.17, fin: 0.45, maxG: 20, gimbal: 60, lockCone: 32, range: 36000, minRange: 1500,
      ccm: 1, life: 80, N: 3.5, fuse: 3, lethal: 13, dmg: 150, minV: 120
    },
    // 無導引武器（dumb）：沒有尋標器，射出去就是彈道飛行；落地時炸傷 lethal 半徑內的地面 / 海上目標
    // 70mm 火箭：按住連發（ripple = 連發間隔秒數）
    'HYDRA': {
      name: '70mm 火箭', seeker: 'NONE', dumb: true, ag: true, ripple: 0.13, mass: 10.6, prop: 3.2, thrust: 6400, burn: 1.05, ignite: 0,
      dia: 0.07, len: 1.3, fin: 0.1, maxG: 0, gimbal: 0, range: 5000, minRange: 150,
      ccm: 1, life: 16, N: 0, fuse: 2, lethal: 14, dmg: 50, light: true, minV: 1, blast: 0.55
    },
    // Mk 82 炸彈：自由落體，爆炸半徑大
    'MK-82': {
      name: 'Mk 82 炸彈', seeker: 'NONE', dumb: true, bomb: true, ag: true, mass: 227, prop: 0, thrust: 0, burn: 0.01, ignite: 999,
      dia: 0.273, len: 2.2, fin: 0.35, maxG: 0, gimbal: 0, range: 8000, minRange: 100,
      ccm: 1, life: 70, N: 0, fuse: 3, lethal: 42, dmg: 200, minV: 1, blast: 1.7
    },
    // 陸基 SA-8 與艦載 SA-N-7：由發射平台的雷達以指令導引（以資料鏈模式表示），末段主動
    'SA-8': {
      name: 'SA-8', seeker: 'ARH', sam: true, mass: 128, prop: 40, thrust: 15500, burn: 5.5, ignite: 0.05,
      dia: 0.21, len: 3.16, fin: 0.3, maxG: 26, gimbal: 55, active: 4500, range: 11000, minRange: 1500,
      ccm: 0.35, life: 28, N: 4, fuse: 10, lethal: 13, dmg: 125
    },
    'SA-N-7': {
      name: 'SA-N-7', seeker: 'ARH', sam: true, mass: 690, prop: 220, thrust: 62000, burn: 9, ignite: 0.05,
      dia: 0.4, len: 5.55, fin: 0.5, maxG: 22, gimbal: 55, active: 7000, range: 26000, minRange: 2500,
      ccm: 0.4, life: 45, N: 4, fuse: 14, lethal: 17, dmg: 135
    }
  };

  /*
   * 閃避難度：敵方飛彈「追玩家」時的讓步，依難度分級（越低階越好躲）。只影響打向玩家的飛彈，
   * 玩家自己射出去的飛彈、電腦之間互射的都照舊。
   *  flare  每顆熱焰彈騙走紅外線飛彈的基礎機率（再乘上 1 − 飛彈的抗干擾能力）
   *  ab     開著後燃器時的折扣（尾焰太熱，熱焰彈比較騙不過）
   *  near   飛彈已經貼到 nearR 公尺內才丟的折扣
   *  chaff  每包干擾絲騙走主動雷達飛彈的基礎機率 [側飛（都卜勒 notch）, 其他方向]
   *  reacq  誘餌燒完後，飛彈重新抓回玩家的機率
   *  turn   撞擊前 win 秒內持續急轉，每秒甩開飛彈的機率強度（轉得越急、撐得越久越容易甩開）
   */
  const DODGE = {
    rookie: { flare: 0.85, ab: 0.75, near: 0.6, nearR: 400, chaff: [0.55, 0.32], reacq: 0.15, turn: 0.3, win: 2.4 },
    veteran: { flare: 0.7, ab: 0.65, near: 0.55, nearR: 500, chaff: [0.48, 0.18], reacq: 0.28, turn: 0.2, win: 2.2 },
    ace: { flare: 0.56, ab: 0.55, near: 0.5, nearR: 600, chaff: [0.42, 0.08], reacq: 0.4, turn: 0.12, win: 1.8 }
  };

  function missileCd0(M) {
    if (M < 0.8) return 0.30;
    if (M < 1.1) return 0.30 + 0.25 * smoothstep(0.8, 1.1, M);
    return Math.max(0.55 - 0.13 * (M - 1.1), 0.26);
  }

  let mid = 1;
  class Missile {
    constructor(type, owner, target, station) {
      this.id = mid++;
      this.type = type;
      this.d = MISSILES[type];
      this.owner = owner;
      this.target = target || null;
      this.origTarget = this.target;
      this.firstTarget = this.target;      // 發射時瞄的是誰（之後被誘餌騙走、被別架飛機吸走都不會變）
      this.pos = owner.toWorld(station);
      this.vel = owner.vel.clone();
      if (this.d.seeker === 'ARH') this.vel.addScaled(owner.q.up(), -4);
      if (this.d.rocket) this.vel.addScaled(owner.q.forward(), 30);   // 火箭筒：發射藥把火箭推出筒口（懸停時也能發射）
      this.q = owner.q.clone();
      this.mass = this.d.mass;
      this.t = 0;
      this.alive = true;
      this.motorOn = false;
      this.mode = this.d.dumb ? 'dumb' : this.d.seeker === 'ARH' ? (target ? 'datalink' : 'active') : (target ? 'track' : 'boresight');
      this.known = target ? { pos: target.pos.clone(), vel: target.vel.clone() } : null;
      this.closest = Infinity;
      this.smokeAcc = 0;
      this.result = null;
      this.timeToGo = 0;
      this.launchRange = target ? target.pos.dist(owner.pos) : 0;
    }

    canSee(tgt, maxRange) {
      const los = Vec3.sub(tgt.pos, this.pos);
      const R = los.len();
      if (R > maxRange) return false;
      const fwd = this.vel.clone().normalize();
      return Math.acos(clamp(los.dot(fwd) / R, -1, 1)) < this.d.gimbal * DEG;
    }

    update(dt, world) {
      const d = this.d;
      this.t += dt;
      const burning = this.t > d.ignite && this.t < d.ignite + d.burn;
      this.motorOn = burning;
      if (burning) this.mass -= d.prop / d.burn * dt;
      const atm = FL.atmosphere(this.pos.y);
      let V = this.vel.len();
      if (V < 1) V = 1;
      const vhat = this.vel.clone().scale(1 / V);
      const M = V / atm.a, qbar = 0.5 * atm.rho * V * V;
      const S = Math.PI * d.dia * d.dia / 4;

      // ---- 尋標 / 導引資料 ----
      let tp = null, tv = null;
      const tgt = this.target;
      if (tgt && tgt.hidden) { this.mode = 'lost'; this.target = null; }
      if (tgt && tgt.alive !== false && !tgt.crashed && !tgt.hidden) {
        if (d.seeker === 'EO') {
          // 光電尋標：只要目標在尋標視野內就持續追蹤（地面目標不會投放熱焰彈）
          if (this.canSee(tgt, d.range * 1.5)) { this.mode = 'track'; this.known = { pos: tgt.pos.clone(), vel: tgt.vel.clone() }; }
          else if (this.known && tgt.pos.dist(this.pos) < 900) this.known.pos.addScaled(this.known.vel, dt);   // 末段短暫失鎖：依最後位置慣性導引
          else { this.mode = 'lost'; this.target = null; }
        } else if (d.seeker === 'IR') {
          if (this.canSee(tgt, d.range * 1.25)) { this.mode = 'track'; this.known = { pos: tgt.pos.clone(), vel: tgt.vel.clone() }; }
          else { this.mode = 'lost'; this.target = null; }
          if (this.target === tgt && world && world.seekerCapture) world.seekerCapture(this, dt);
        } else {
          const R = tgt.pos.dist(this.pos);
          if (this.mode === 'datalink') {
            const o = this.owner;
            if (o.alive && o.radar && o.radar.target === tgt) this.known = { pos: tgt.pos.clone(), vel: tgt.vel.clone() };
            else if (this.known) this.known.pos.addScaled(this.known.vel, dt);
            if (this.known && this.known.pos.dist(this.pos) < d.active) {
              this.mode = 'active';
              world && world.onPitbull && world.onPitbull(this);
            }
          }
          if (this.mode === 'active') {
            if (this.canSee(tgt, d.active * 1.3)) this.known = { pos: tgt.pos.clone(), vel: tgt.vel.clone() };
            else if (R < 2000) { this.mode = 'lost'; this.target = null; }
            if (this.target === tgt && world && world.seekerCapture) world.seekerCapture(this, dt);
          }
          void R;
        }
      } else if (this.mode === 'boresight' || (this.mode === 'active' && !tgt)) {
        // 發射後鎖定（LOAL）：搜尋前方
        const cand = world ? world.findSeekerTarget(this) : null;
        if (cand) { this.target = cand; this.mode = d.seeker === 'ARH' ? 'active' : 'track'; this.known = { pos: cand.pos.clone(), vel: cand.vel.clone() }; }
      } else if (tgt && (tgt.alive === false || tgt.crashed)) {
        // 誘餌燃盡：若原目標仍在尋標視野內，有機會重新捕獲
        const o = this.origTarget;
        const rng = d.seeker === 'IR' ? d.range : d.active;
        const ez = o && o.isPlayer && world && world.dodge;
        if ((tgt.isFlare || tgt.isChaff) && o && o.alive && this.canSee(o, rng) && Math.random() < (ez ? ez.reacq : 0.45)) {
          this.target = o; this.mode = d.seeker === 'IR' ? 'track' : 'active';
          if (ez && world.onReacquire) world.onReacquire(this);
        } else {
          // 尋標器不認敵我：誘餌燒完、或原本的目標已經被打掉，視野裡的另一架飛機（不管哪一邊）都可能被咬上
          const s = world && world.findStray ? world.findStray(this, tgt, o) : null;
          if (s) { this.target = s; this.origTarget = s; this.mode = d.seeker === 'IR' ? 'track' : 'active'; this.known = { pos: s.pos.clone(), vel: s.vel.clone() }; }
          else { this.target = null; this.mode = 'lost'; }
        }
      }
      if (this.known && this.mode !== 'lost') { tp = this.known.pos.clone(); tv = this.known.vel.clone(); }

      // ---- 比例導引 ----
      const aCmd = new Vec3();
      if (tp && this.t > 0.3) {
        const r = Vec3.sub(tp, this.pos);
        const R = r.len();
        if (d.loft && this.mode === 'datalink' && R > 14000) {
          r.y += Math.min(R * 0.22, 9000);
          tp.y += Math.min(R * 0.22, 9000);
        }
        const Rl = r.len();
        const vr = Vec3.sub(tv, this.vel);
        const omega = r.cross(vr).scale(1 / (Rl * Rl));
        const Vc = -r.dot(vr) / Rl;
        const rh = r.clone().scale(1 / Rl);
        aCmd.copy(omega.cross(rh).scale(d.N * Math.max(Vc, 150)));
        aCmd.y += G; // 重力補償
        this.timeToGo = Vc > 1 ? R / Vc : 99;
        // 末段急轉甩開（只對追玩家的飛彈）：撞擊前幾秒內轉得越急、撐得越久，尋標器越容易追丟。
        // 追丟後飛彈直直衝過去，在身後自毀。
        const T = this.target, ez = world && world.dodge;
        if (ez && T && T.isPlayer && !this.dud && this.timeToGo < ez.win && this.timeToGo > 0.25 && world.pTurnF > 0) {
          if (this.beatAt === undefined) this.beatAt = -Math.log(1 - Math.random());
          this.beat = (this.beat || 0) + ez.turn * (1 + (T.evade || 0) * 1.5) * world.pTurnF * dt;
          if (this.beat >= this.beatAt) {
            this.beaten = true; this.beatT = this.t; this.beatLife = clamp(this.timeToGo + 0.3, 0.5, 3.2);
            this.mode = 'lost'; this.target = null;
            if (world.onEvade) world.onEvade(this, 'turn');
          }
        }
      } else if (this.t > 0.3 && !d.dumb) {
        aCmd.y += G * 0.6;
      }
      aCmd.addScaled(vhat, -aCmd.dot(vhat));
      const aMax = Math.min(d.maxG * G, qbar * S * 25 / this.mass);
      const am = aCmd.len();
      if (am > aMax) aCmd.scale(aMax / am);

      // ---- 力 ----
      const CL = this.mass * aCmd.len() / Math.max(qbar * S, 1);
      const CD = missileCd0(M) * (burning ? 0.75 : 1) + 0.025 * CL * CL;
      const drag = qbar * S * CD;
      const thrust = burning ? d.thrust : 0;
      const acc = vhat.clone().scale((thrust - drag) / this.mass).add(aCmd);
      acc.y -= G;
      const prev = this.pos.clone();
      this.vel.addScaled(acc, dt);
      this.pos.addScaled(this.vel, dt);
      if (this.vel.lenSq() > 1) this.q = Quat.lookRotation(this.vel.clone().normalize(), new Vec3(0, 1, 0));

      // ---- 近炸引信 ----
      if (this.target && (this.target.isGround || this.target.hitCaps) && this.t > 0.6) {
        // 地面 / 水面目標：撞擊引信（接觸車體或船體即引爆）
        const T = this.target;
        const dHit = Math.min(T.distTo(this.pos), T.distTo(prev), T.distTo(prev.clone().add(this.pos).scale(0.5)));
        this.closest = Math.min(this.closest, dHit);
        if (dHit < d.fuse * 0.5) { this.detonate(world, dHit); return; }
      } else if (this.target && this.t > 0.6) {
        const T = this.target;
        const rel0 = Vec3.sub(T.pos, prev);
        const vrel = Vec3.sub(T.vel, this.vel);
        const tt = clamp(-rel0.dot(vrel) / Math.max(vrel.lenSq(), 1e-6), 0, dt);
        const cp = rel0.clone().addScaled(vrel, tt);
        const dist = cp.len();
        this.closest = Math.min(this.closest, dist);
        // 引信：在最接近點（本步內達到最近距離）或極近距離時引爆
        if ((dist < d.fuse && tt < dt) || dist < 2.5) {
          this.pos = Vec3.sub(T.pos, cp);
          this.detonate(world, dist);
          return;
        }
        // 錯過：距離開始增加且已很近
        if (rel0.len() < 60 && rel0.dot(vrel) > 0 && Vec3.sub(T.pos, this.pos).len() > rel0.len()) {
          this.detonate(world, rel0.len());
          return;
        }
      }
      // ---- 近炸引信不認敵我：飛行路徑擦過任何一架飛機都會引爆 ----
      if (!d.dumb && !d.ag && this.t > 1.0 && !this.beaten && !this.dud && world && world.fuzeOther) {
        const h = world.fuzeOther(this, prev, dt);
        if (h) { this.pos.copy(h); this.detonate(world, this.target && this.target.pos ? this.target.pos.dist(h) : Infinity); return; }
      }
      // ---- 無導引武器：直接撞上車輛、船艦或飛機就引爆 ----
      if (d.dumb && this.t > 0.2 && world && world.dumbHit) {
        const h = world.dumbHit(this, prev);
        if (h) { this.pos.copy(h); this.detonate(world, 0); return; }
      }
      // ---- 其他終止條件 ----
      const ground = FL.terrain.surface(this.pos.x, this.pos.z);
      if (this.pos.y < ground) {
        if (d.dumb) {      // 火箭很快：一步可以飛十幾公尺，內插回真正的落點
          const h0 = prev.y - FL.terrain.surface(prev.x, prev.z), f = clamp(h0 / Math.max(h0 + ground - this.pos.y, 1e-6), 0, 1);
          this.pos.set(prev.x + (this.pos.x - prev.x) * f, 0, prev.z + (this.pos.z - prev.z) * f); this.pos.y = FL.terrain.surface(this.pos.x, this.pos.z);
        } else this.pos.y = ground;
        this.detonate(world, Infinity, true); return;
      }
      if (this.beaten && this.t - this.beatT > this.beatLife) { this.detonate(world, Infinity); return; }
      if (this.t > d.life || (this.t > d.ignite + d.burn + 2 && V < (d.minV || 180))) { this.detonate(world, Infinity); return; }
    }

    detonate(world, dist, ground) {
      this.alive = false;
      if (ground && this.target && this.target.isGround) dist = this.target.distTo(this.pos);
      this.result = dist < this.d.lethal ? 'hit' : 'miss';
      if (world) world.onMissileDetonate(this, dist, ground);
    }
  }

  // 機砲彈：簡化 20/30mm 彈道（k = 0.5ρCdA/m）
  function stepBullet(b, dt) {
    const rho = FL.atmosphere(b.pos.y).rho;
    const V = b.vel.len();
    const k = (b.k || 4.6e-4 * (b.cal30 ? 0.8 : 1)) * rho / 1.225;
    b.prev.copy(b.pos);
    b.vel.scale(1 / (1 + k * V * dt));
    b.vel.y -= G * dt;
    b.pos.addScaled(b.vel, dt);
    b.t += dt;
  }

  // 線段與球體最近距離
  function segSphere(a, b, c, r) {
    const ab = Vec3.sub(b, a), ac = Vec3.sub(c, a);
    const L2 = ab.lenSq();
    const t = L2 > 0 ? clamp(ac.dot(ab) / L2, 0, 1) : 0;
    const p = a.clone().addScaled(ab, t);
    return p.dist(c) < r ? p : null;
  }

  // 估算有效射程（DLZ）：依高度、接近速度、目標方位
  function dlz(type, shooter, target) {
    const d = MISSILES[type];
    const altKm = Math.max(0, (shooter.pos.y + target.pos.y) / 2000);
    const los = Vec3.sub(target.pos, shooter.pos).normalize();
    const vc = shooter.vel.dot(los) - target.vel.dot(los);
    const sp = shooter.data.mach;
    let rmax;
    if (d.seeker === 'IR') rmax = (6500 + 900 * altKm) * (0.75 + 0.25 * sp) * clamp(0.75 + vc / 900, 0.4, 1.6);
    else rmax = (22000 + 4200 * altKm) * (0.7 + 0.3 * sp) * clamp(0.75 + vc / 900, 0.35, 1.6);
    rmax = Math.min(rmax, d.range);
    const rne = rmax * (d.seeker === 'IR' ? 0.45 : 0.35);
    return { rmin: d.minRange, rmax, rne, vc };
  }

  // 無導引武器的落點預估（CCIP）：和 Missile.update 同一套推力 / 阻力 / 重力，從掛點積分到落地
  function impactPoint(type, pos, vel) {
    const d = MISSILES[type], p = pos.clone(), v = vel.clone(), S = Math.PI * d.dia * d.dia / 4, tb = d.ignite + d.burn;
    let m = d.mass, t = 0, g0 = FL.terrain.surface(p.x, p.z);
    for (let i = 0; i < 900 && t < 45; i++) {
      // 火箭馬達燃燒時用和模擬一樣的 1/60 秒步長（加速度很大，步長不同落點會差十幾公尺），之後放寬
      const dt = d.thrust > 0 && t < tb + 0.05 ? 1 / 60 : p.y - g0 > 900 ? 0.1 : 0.05;
      t += dt;
      const burning = t > d.ignite && t < tb;
      if (burning) m -= d.prop / d.burn * dt;
      const atm = FL.atmosphere(p.y), V = Math.max(v.len(), 1), q = 0.5 * atm.rho * V * V;
      const a = ((burning ? d.thrust : 0) - q * S * missileCd0(V / atm.a) * (burning ? 0.75 : 1)) / m;
      v.addScaled(v, a * dt / V); v.y -= G * dt;
      const h0 = p.y - g0, px = p.x, pz = p.z;
      p.addScaled(v, dt);
      if (p.y > 3800) continue;                    // 比最高的山還高：不用查地形
      const g = FL.terrain.surface(p.x, p.z);
      if (p.y < g) {      // 這一步穿過地面：內插出真正的落點
        const f = clamp(h0 / Math.max(h0 + g - p.y, 1e-6), 0, 1);
        p.set(px + (p.x - px) * f, 0, pz + (p.z - pz) * f); p.y = FL.terrain.surface(p.x, p.z);
        return { pos: p, t: t - dt * (1 - f) };
      }
      g0 = g;
    }
    return null;
  }

  FL.MISSILES = MISSILES;
  FL.DODGE = DODGE;
  FL.Missile = Missile;
  FL.weapons = { stepBullet, segSphere, dlz, missileCd0, impactPoint };
})(window.FL);
