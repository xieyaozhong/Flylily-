'use strict';
/*
 * 更多飛行物：
 *  - Tu-95MS 熊式轟炸機：沿航線巡航，尾砲塔會對後方來犯者開火，很耐打
 *  - Mi-24 雌鹿攻擊直升機：低空貼地飛行、懸停轉向，機鼻機槍可轉向射擊，帶 R-60
 *  - 偵察無人機：慢速盤旋、不帶武器
 * 轟炸機 / 直升機 / 無人機為「腳本飛行」：由專屬駕駛邏輯直接設定速度與姿態（不是彩蛋，會被 AI 與任務計入）
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand, approach, wrapPi } = FL;
  const T = FL.AIRCRAFT_TYPES;
  const G = 9.80665;

  // 腳本飛行的共用欄位（推力為 0：由駕駛邏輯直接決定速度）
  const SBASE = { thrMil: 0, thrAB: 0, idle: 0, sfcMil: 0, sfcAB: 0, clA: 0.07, clMax: 1.2, aStall: 30, aLimit: 25, aNeg: -10,
    cd0: 0.05, k: 0.1, cdGear: 0, cdBrake: 0, clFlap: 0, gMax: 3, gMin: -1, rollMax: 60, pitchMax: 10, yawMax: 10,
    gearH: 1, belly: 1, tailStrike: 20, flameR: 0, flameL: 0, fuelMax: 1, S: 10, stations: { tip: [], wing: [] } };
  T.TU95 = Object.assign({}, SBASE, {
    name: 'Tu-95MS 熊式轟炸機', mesh: 'tu95', short: 'Tu-95', tag: 'Tu-95', empty: 90000, span: 50, eye: [0, 1.2, -20],
    engines: [[7.5, -0.55, 3], [-7.5, -0.55, 3], [15.5, -0.35, 8], [-15.5, -0.35, 8]], radius: 30, irSig: 1.9, rcs: 100, armor: 2.3,
    fall: [0.25, 0.05, 0.4], parts: FL.models2 && FL.models2.TU95_PROPS,
    gun: { name: 'AM-23 尾砲', rate: 18, mv: 690, rounds: 700, dmg: 8, pos: [0, 0.55, 24.6], disp: 0.0045, mass: 0 }
  });
  T.MI24 = Object.assign({}, SBASE, {
    name: 'Mi-24 雌鹿攻擊直升機', mesh: 'mi24', short: 'Mi-24', tag: 'Mi-24', empty: 8500, span: 17.3, eye: [0, 0.6, -6],
    engines: [[0.6, 1.5, 2.5], [-0.6, 1.5, 2.5]], radius: 9, irSig: 0.55, rcs: 8, armor: 1.6, heli: true,
    fall: [0.3, 3.2, 0.5], parts: FL.models2 && FL.models2.MI24_PARTS,
    gun: { name: 'YakB 12.7mm 機槍', rate: 22, mv: 820, rounds: 1400, dmg: 4, pos: [0, -0.85, -9.4], disp: 0.003, mass: 0 },
    stations: { tip: [[3.4, -0.45, -1.4], [-3.4, -0.45, -1.4]], wing: [] }
  });
  T.UAV = Object.assign({}, SBASE, {
    name: '偵察無人機', mesh: 'uav', short: 'UAV', tag: 'UAV', empty: 1100, span: 16.4, eye: [0, 0, -3],
    engines: [[0, 0, 3.6]], radius: 7, irSig: 0.25, rcs: 0.6, armor: 0.7,
    fall: [1.5, 0.6, 2.4], parts: FL.models2 && FL.models2.UAV_PARTS,
    gun: { name: '—', rate: 0, mv: 0, rounds: 0, dmg: 0, pos: [0, 0, 0], disp: 0, mass: 0 }
  });

  /* ---------- 腳本飛行基底 ---------- */
  class Scripted extends FL.Aircraft {
    constructor(type, opts) {
      super(type, Object.assign({ flares: 0, chaff: 0 }, opts));
      this.scripted = true; this.loadout = []; this.radar = null;
      this.hdg = 0; this.bank = 0; this.pitchV = 0;
    }
    place(pos, hdg, pitch, roll, speed) {
      super.place(pos, hdg, pitch, roll, speed, false);
      this.hdg = hdg; this.eng.core = 0.9; this.eng.ab = 0; this.eng.rpm = 0.95; this.ctl.throttle = 0.7;
    }
    setAttitude(hdg, pitch, bank) {
      this.hdg = hdg; this.pitchV = pitch; this.bank = bank;
      this.q = Quat.fromEuler(hdg, pitch, bank);
    }
    step(dt) {
      if (this.crashed) return;
      this.time += dt;
      const atm = FL.atmosphere(this.pos.y);
      if (!this.alive) {
        // 失去控制：重力 + 打轉墜落
        const f = this.t.fall || [1, 0.5, 2];
        this.vel.y -= G * dt * (this.t.heli ? 1 : 0.7);
        this.vel.scale(Math.exp(-0.15 * dt));
        this.pos.addScaled(this.vel, dt);
        this.q.integrate(new Vec3(f[0], f[1], f[2]), dt);
        if (this.pos.y < FL.terrain.surface(this.pos.x, this.pos.z) + 1) this.crash(this.t.short + ' 墜毀');
        this.updateData(atm, this.vel.len());
        return;
      }
      this.pos.addScaled(this.vel, dt);
      const floor = FL.terrain.surface(this.pos.x, this.pos.z) + (this.t.heli ? 6 : 60);
      if (this.pos.y < floor) { this.pos.y = floor; if (this.vel.y < 0) this.vel.y = 0; }
      this.nz = 1;
      this.updateData(atm, this.vel.len());
    }
  }
  class Bomber extends Scripted { constructor(opts) { super('TU95', opts); this.isBomber = true; } }
  class Heli extends Scripted { constructor(opts) { super('MI24', opts); this.isHeli = true; } }
  class Drone extends Scripted { constructor(opts) { super('UAV', opts); this.isUAV = true; } }

  // 以有限轉彎率把航向轉向目標方向，回傳 [新航向, 協調轉彎坡度]
  function steer(cur, want, maxRate, V, dt) {
    const err = wrapPi(want - cur);
    const rate = clamp(err * 0.6, -maxRate, maxRate);
    return [cur + rate * dt, Math.atan(V * rate / G)];
  }
  function hostilesOf(ac, world) { return world.aircraft.filter(a => a.side !== ac.side && a.alive && !a.easter); }
  function fireBullet(world, ac, origin, dir, g, tracerEvery) {
    ac.gunCount = (ac.gunCount || 0) + 1;
    world.bullets.push({ pos: origin.clone(), prev: origin.clone(), vel: ac.vel.clone().addScaled(dir, g.mv), t: 0, owner: ac, dmg: g.dmg,
      tracer: ac.gunCount % (tracerEvery || 3) === 0, cal30: false });
  }

  /* ---------- 轟炸機駕駛：沿航線巡航，尾砲自衛 ---------- */
  class BomberPilot {
    constructor(ac, route, opts = {}) {
      this.ac = ac; this.route = route || []; this.i = 0; this.speed = opts.speed || 190; this.alt = opts.alt || ac.pos.y;
      this.burst = 0; this.rest = rand(0, 1); this.gunAcc = 0; this.time = 0;
    }
    update(dt, world) {
      const ac = this.ac;
      if (!ac.alive) return;
      this.time += dt;
      const V = ac.hp < 50 ? this.speed * 0.85 : this.speed;
      let want = ac.hdg;
      const wp = this.route[this.i];
      if (wp) {
        const dx = wp.x - ac.pos.x, dz = wp.z - ac.pos.z;
        if (Math.hypot(dx, dz) < 2500 && this.i < this.route.length - 1) this.i++;
        want = Math.atan2(dx, -dz);
      }
      const [h, bank] = steer(ac.hdg, want, 1.6 * DEG, V, dt);
      const alt = ac.hp < 50 ? this.alt - 1500 : this.alt;
      const vy = clamp((alt - ac.pos.y) * 0.05, -12, 8);
      const pitch = Math.asin(clamp(vy / V, -0.3, 0.3));
      ac.setAttitude(h, pitch, clamp(bank, -0.45, 0.45));
      ac.vel = ac.q.forward().scale(V);
      // 尾砲：對後方 1.6 km、60° 圓錐內的敵機開火
      let tgt = null, best = 1600;
      for (const e of hostilesOf(ac, world)) {
        const rel = Vec3.sub(e.pos, ac.pos), d = rel.len();
        if (d > best) continue;
        if (rel.dot(ac.q.forward()) / d > -0.5) continue;
        tgt = e; best = d;
      }
      const g = ac.t.gun;
      if (tgt && ac.gunRounds > 0) {
        if (this.burst > 0) {
          this.burst -= dt;
          this.gunAcc += g.rate * dt;
          const origin = ac.toWorld(g.pos);
          const lead = FL.gunLead({ pos: origin, vel: ac.vel }, tgt, g.mv).dir;
          while (this.gunAcc >= 1 && ac.gunRounds > 0) {
            this.gunAcc -= 1; ac.gunRounds--;
            const d = lead.clone().add(new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(g.disp * 2.5)).normalize();
            fireBullet(world, ac, origin, d, g, 3);
          }
          ac.firing = true;
        } else {
          ac.firing = false;
          this.rest -= dt;
          if (this.rest <= 0) { this.burst = rand(1.2, 2.0); this.rest = rand(1.5, 2.8); }
        }
      } else ac.firing = false;
    }
  }

  /* ---------- 攻擊直升機駕駛：貼地巡邏，發現敵機就轉向射擊 ---------- */
  class HeloPilot {
    constructor(ac, home, opts = {}) {
      this.ac = ac; this.home = home.clone(); this.agl = opts.agl || 140; this.r = opts.r || 1400;
      this.ang = rand(0, Math.PI * 2); this.dir = Math.random() < 0.5 ? 1 : -1;
      this.time = 0; this.burst = 0; this.rest = 0; this.gunAcc = 0; this.lastMsl = -10; this.state = 'patrol';
      this.yaw = ac.hdg;
    }
    update(dt, world) {
      const ac = this.ac;
      if (!ac.alive) return;
      this.time += dt;
      // 目標：6 km 內、離地 3,500 m 以下的敵機
      let tgt = null, bd = 6000;
      for (const e of hostilesOf(ac, world)) {
        const d = e.pos.dist(ac.pos);
        if (d < bd && e.data.agl < 3500) { bd = d; tgt = e; }
      }
      this.state = tgt ? 'attack' : 'patrol';
      let wantV, faceDir;
      if (!tgt) {
        this.ang += this.dir * 40 / this.r * dt;
        const p = this.home.clone().add(new Vec3(Math.sin(this.ang) * this.r, 0, -Math.cos(this.ang) * this.r));
        const to = Vec3.sub(p, ac.pos); to.y = 0;
        wantV = to.clone().normalize().scale(Math.min(48, to.len() * 0.2 + 25));
        faceDir = wantV;
      } else {
        const to = Vec3.sub(tgt.pos, ac.pos);
        const h = new Vec3(to.x, 0, to.z), dh = h.len();
        // 保持 1.5–3 km 距離並側移，避免被機砲咬住
        const side = new Vec3(-h.z, 0, h.x).normalize().scale(this.dir * 30);
        const rad = dh > 3000 ? h.clone().normalize().scale(45) : dh < 1500 ? h.clone().normalize().scale(-25) : new Vec3();
        wantV = side.add(rad);
        if (Vec3.sub(ac.pos, this.home).len() > this.r * 3) wantV = Vec3.sub(this.home, ac.pos).normalize().scale(50);
        faceDir = h;
      }
      // 高度：貼地飛行；有目標時可爬升一些
      const ground = FL.terrain.surface(ac.pos.x, ac.pos.z);
      const ahead = FL.terrain.surface(ac.pos.x + ac.vel.x * 4, ac.pos.z + ac.vel.z * 4);
      const tgtAlt = Math.max(ground, ahead) + this.agl + (tgt ? clamp((tgt.pos.y - ac.pos.y) * 0.15, 0, 400) : 0);
      wantV.y = clamp((tgtAlt - ac.pos.y) * 0.25, -8, 10);
      // 加速度限制
      const dv = Vec3.sub(wantV, ac.vel), dl = dv.len(), aMax = 5 * dt;
      const acc = dl > aMax ? dv.scale(aMax / dl) : dv;
      ac.vel.add(acc);
      // 姿態：機頭朝面向方向，前飛時低頭、側移時傾斜
      if (faceDir.lenSq() > 1) {
        const want = Math.atan2(faceDir.x, -faceDir.z);
        this.yaw += clamp(wrapPi(want - this.yaw), -0.55 * dt, 0.55 * dt);
      }
      const fwd = new Vec3(Math.sin(this.yaw), 0, -Math.cos(this.yaw)), rt = new Vec3(Math.cos(this.yaw), 0, Math.sin(this.yaw));
      const vf = ac.vel.dot(fwd), vr = ac.vel.dot(rt);
      const pitch = clamp(-vf * 0.0042 - acc.dot(fwd) / dt * 0.02, -0.3, 0.2);
      const bank = clamp(vr * 0.006 + acc.dot(rt) / dt * 0.03, -0.4, 0.4);
      ac.bankS = approach(ac.bankS || 0, bank, 3, dt); ac.pitchS = approach(ac.pitchS || 0, pitch, 3, dt);
      ac.setAttitude(this.yaw, ac.pitchS, ac.bankS);
      ac.firing = false;
      if (!tgt) return;
      // 機鼻機槍（可轉向 ±50°）
      const g = ac.t.gun;
      const origin = ac.toWorld(g.pos);
      const lead = FL.gunLead({ pos: origin, vel: ac.vel }, tgt, g.mv);
      const off = FL.angleBetween(lead.dir, ac.q.forward());
      if (bd < 2000 && off < 50 * DEG && ac.gunRounds > 0) {
        if (this.burst > 0) {
          this.burst -= dt; this.gunAcc += g.rate * dt;
          while (this.gunAcc >= 1 && ac.gunRounds > 0) {
            this.gunAcc -= 1; ac.gunRounds--;
            const d = lead.dir.clone().add(new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(g.disp * 2)).normalize();
            fireBullet(world, ac, origin, d, g, 4);
          }
          ac.firing = true;
        } else { this.rest -= dt; if (this.rest <= 0) { this.burst = rand(1.0, 1.8); this.rest = rand(1.5, 3); } }
      }
      // R-60：機頭對準、在紅外線截獲距離內
      const st = ac.loadout.find(s => !s.fired);
      if (st && this.time - this.lastMsl > 18 && bd > 900 && bd < 5000) {
        const losA = FL.angleBetween(Vec3.sub(tgt.pos, ac.pos), ac.q.forward());
        if (losA < 18 * DEG && bd < world.irAcqRange(ac, tgt, FL.MISSILES[st.type].range) && Math.random() < 0.02) {
          world.launchMissile(ac, st, tgt);
          this.lastMsl = this.time;
        }
      }
    }
  }

  /* ---------- 無人機：定點盤旋偵察 ---------- */
  class UAVPilot {
    constructor(ac, center, opts = {}) {
      this.ac = ac; this.c = center.clone(); this.r = opts.r || 2500; this.speed = opts.speed || 55; this.dir = opts.dir || 1;
    }
    update(dt) {
      const ac = this.ac;
      if (!ac.alive) return;
      const rel = Vec3.sub(ac.pos, this.c); rel.y = 0;
      const d = rel.len() || 1;
      // 切線方向 + 徑向修正
      const tang = new Vec3(-rel.z, 0, rel.x).scale(this.dir / d);
      const want = tang.addScaled(rel, -(d - this.r) / (d * 600)).normalize();
      const [h, bank] = steer(ac.hdg, Math.atan2(want.x, -want.z), 6 * DEG, this.speed, dt);
      const vy = clamp((this.c.y - ac.pos.y) * 0.05, -4, 4);
      ac.setAttitude(h, Math.asin(vy / this.speed), clamp(bank, -0.5, 0.5));
      ac.vel = ac.q.forward().scale(this.speed);
    }
  }

  /* ---------- 生成 ---------- */
  function spawnBomber(world, pos, hdg, route, opts = {}) {
    const b = new Bomber({ side: opts.side || 'red', callsign: opts.callsign || 'BEAR' });
    b.place(pos, hdg, 0, 0, opts.speed || 190);
    world.aircraft.push(b);
    world.ai.set(b, new BomberPilot(b, route, opts));
    return b;
  }
  function spawnHeli(world, pos, hdg, opts = {}) {
    const h = new Heli({ side: opts.side || 'red', callsign: opts.callsign || 'HIND' });
    const p = pos.clone(); p.y = Math.max(p.y, FL.terrain.surface(p.x, p.z) + (opts.agl || 140));
    h.place(p, hdg, 0, 0, 30);
    if (opts.missiles !== false) FL.missionUtil.loadout(h, [['R-60', 'tip'], ['R-60', 'tip']]);
    world.aircraft.push(h);
    world.ai.set(h, new HeloPilot(h, opts.home || p, opts));
    return h;
  }
  function spawnUAV(world, center, opts = {}) {
    const u = new Drone({ side: opts.side || 'red', callsign: opts.callsign || 'DRONE' });
    const a = rand(0, Math.PI * 2), r = opts.r || 2500;
    const p = center.clone().add(new Vec3(Math.sin(a) * r, 0, -Math.cos(a) * r));
    u.place(p, a + Math.PI / 2, 0, 0, opts.speed || 55);
    world.aircraft.push(u);
    world.ai.set(u, new UAVPilot(u, center, opts));
    return u;
  }

  FL.types2 = { Scripted, Bomber, Heli, Drone, BomberPilot, HeloPilot, UAVPilot, spawnBomber, spawnHeli, spawnUAV };
})(window.FL);
