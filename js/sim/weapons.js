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
      this.pos = owner.toWorld(station);
      this.vel = owner.vel.clone();
      if (this.d.seeker === 'ARH') this.vel.addScaled(owner.q.up(), -4);
      if (this.d.rocket) this.vel.addScaled(owner.q.forward(), 30);   // 火箭筒：發射藥把火箭推出筒口（懸停時也能發射）
      this.q = owner.q.clone();
      this.mass = this.d.mass;
      this.t = 0;
      this.alive = true;
      this.motorOn = false;
      this.mode = this.d.seeker === 'ARH' ? (target ? 'datalink' : 'active') : (target ? 'track' : 'boresight');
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
        if ((tgt.isFlare || tgt.isChaff) && o && o.alive && this.canSee(o, rng) && Math.random() < 0.45) {
          this.target = o; this.mode = d.seeker === 'IR' ? 'track' : 'active';
        } else { this.target = null; this.mode = 'lost'; }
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
      } else if (this.t > 0.3) {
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
      // ---- 其他終止條件 ----
      const ground = FL.terrain.surface(this.pos.x, this.pos.z);
      if (this.pos.y < ground) { this.pos.y = ground; this.detonate(world, Infinity, true); return; }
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

  FL.MISSILES = MISSILES;
  FL.Missile = Missile;
  FL.weapons = { stepBullet, segSphere, dlz, missileCd0 };
})(window.FL);
