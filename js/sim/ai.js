'use strict';
/*
 * 敵機 AI：與玩家使用相同的飛行模型，只能透過駕駛桿/油門操縱。
 * 狀態：巡邏 → 接戰（純追/前置/延遲追擊）→ 防禦（側向規避 beam/notch + 熱焰彈/干擾絲 + 急轉）
 */
(function (FL) {
  const { Vec3, DEG, clamp, rand } = FL;
  const G = 9.80665;

  const SKILLS = {
    rookie: { stick: 0.62, react: 1.1, aim: 0.022, cm: 0.5, maws: 2500, fire: 0.45, gun: 650, notch: false, label: '新手' },
    veteran: { stick: 0.85, react: 0.55, aim: 0.011, cm: 0.85, maws: 5000, fire: 0.7, gun: 850, notch: true, label: '老手' },
    ace: { stick: 1.0, react: 0.25, aim: 0.005, cm: 1.0, maws: 8000, fire: 0.9, gun: 1000, notch: true, label: '王牌' }
  };

  // 機砲前置點（考慮彈道下墜與相對速度）
  function gunLead(shooter, target, mv) {
    const p0 = shooter.pos;
    let t = target.pos.dist(p0) / mv;
    let aim = null;
    for (let i = 0; i < 3; i++) {
      aim = Vec3.sub(target.pos, p0).addScaled(Vec3.sub(target.vel, shooter.vel), t);
      aim.y += 0.5 * G * t * t;
      t = aim.len() / mv * (1 + 0.25 * t); // 粗略考慮空氣阻力
    }
    return { dir: aim.normalize(), tof: t };
  }

  class AIPilot {
    constructor(ac, skill = 'veteran') {
      this.ac = ac;
      this.sk = SKILLS[skill] || SKILLS.veteran;
      this.state = 'patrol';
      this.target = null;
      this.thinkT = rand(0, 0.3);
      this.lastIR = -99; this.lastRadar = -99; this.lastCM = -99;
      this.threat = null;
      this.defendSide = 1;
      this.wp = null;
      this.time = 0;
      this.jink = 0;
      this.ac.radar = { target: null };
      this.reactDelay = 0;
    }

    hostiles(world) { return world.aircraft.filter(a => a.side !== this.ac.side && a.alive && !a.easter); }

    think(world) {
      const ac = this.ac;
      // 目標選擇：最近的敵機
      let best = null, bd = Infinity;
      for (const h of this.hostiles(world)) {
        const d = h.pos.dist(ac.pos);
        if (d < bd) { bd = d; best = h; }
      }
      this.target = best && bd < 120000 ? best : null;
      // 雷達鎖定（機頭 ±60°、70 km）
      const tg = this.target;
      ac.radar.target = null;
      if (tg) {
        const los = Vec3.sub(tg.pos, ac.pos);
        const ang = FL.angleBetween(los, ac.q.forward());
        if (los.len() < 70000 && ang < 60 * DEG) ac.radar.target = tg;
      }
      // 威脅偵測
      let threat = null, tmin = Infinity;
      for (const m of world.missiles) {
        if (!m.alive || m.target !== ac) continue;
        const R = m.pos.dist(ac.pos);
        const seen = m.d.seeker === 'ARH' ? (m.mode === 'active' || R < this.sk.maws * 2) : R < this.sk.maws;
        if (!seen) continue;
        const ttg = m.timeToGo || R / 600;
        if (ttg < tmin) { tmin = ttg; threat = m; }
      }
      if (threat && !this.threat) {
        this.reactDelay = this.sk.react;
        const rel = ac.q.invRotate(Vec3.sub(threat.pos, ac.pos));
        this.defendSide = rel.x > 0 ? 1 : -1;
      }
      this.threat = threat;
      if (this.threat && this.reactDelay <= 0) this.state = 'defend';
      else if (this.target) this.state = 'engage';
      else this.state = 'patrol';
    }

    // 以駕駛桿飛向某方向
    flyDir(dir, maxPull, levelBias = 0) {
      const ac = this.ac;
      const db = ac.q.invRotate(dir);
      const fwdC = -db.z, upC = db.y, rtC = db.x;
      const off = Math.acos(clamp(fwdC, -1, 1));
      const rollErr = Math.atan2(rtC, upC);
      let roll, pitch;
      if (off < 7 * DEG) {
        roll = clamp(rtC * 9, -0.7, 0.7) - ac.data.roll * levelBias;
        pitch = clamp(upC * 14, -0.25, maxPull);
      } else {
        roll = clamp(rollErr * 1.9, -1, 1);
        const inPlane = Math.cos(rollErr);
        pitch = inPlane > 0.2 ? clamp(off * 2.6, 0.08, maxPull) * inPlane : 0.04;
      }
      ac.ctl.roll = clamp(roll, -1, 1);
      ac.ctl.pitch = clamp(pitch, -0.5, maxPull);
      ac.ctl.yaw = off < 4 * DEG ? clamp(rtC * 25, -0.6, 0.6) : 0;
      return off;
    }

    // 地形迴避：預測 2–8 秒
    terrainCheck() {
      const ac = this.ac;
      const minAGL = 350;
      for (const t of [1.5, 3, 5, 8]) {
        const p = ac.pos.clone().addScaled(ac.vel, t);
        const h = FL.terrain.surface(p.x, p.z);
        if (p.y < h + minAGL * (t < 4 ? 1 : 0.7)) return true;
      }
      return ac.data.agl < 250 && ac.vel.y < 5;
    }

    speedControl(targetV) {
      const ac = this.ac;
      const e = targetV - ac.data.V;
      ac.ctl.throttle = clamp(0.8 + e * 0.02, 0.35, 1.0);
      ac.ctl.speedbrake = e < -60;
    }

    update(dt, world) {
      const ac = this.ac;
      this.time += dt;
      if (!ac.alive) return;
      this.thinkT -= dt;
      this.reactDelay -= dt;
      if (this.thinkT <= 0) { this.think(world); this.thinkT = 0.2 + Math.random() * 0.15; }
      ac.trigger = false;

      // 剛從航艦彈射：先爬升到安全高度
      if (ac.launchT > 0) {
        ac.launchT -= dt;
        const h = ac.vel.clone(); h.y = 0; if (h.lenSq() < 1) h.set(0, 0, -1); h.normalize();
        this.flyDir(h.addScaled(new Vec3(0, 1, 0), 0.4).normalize(), this.sk.stick, 0.5);
        ac.ctl.throttle = 1;
        return;
      }

      if (this.terrainCheck()) {
        const h = ac.vel.clone(); h.y = 0; h.normalize();
        const dir = h.addScaled(new Vec3(0, 1, 0), 1.2).normalize();
        this.flyDir(dir, this.sk.stick, 0.5);
        ac.ctl.throttle = 1;
        return;
      }

      if (this.state === 'defend' && this.threat && this.threat.alive) this.defend(dt, world);
      else if (this.state === 'engage' && this.target) this.engage(dt, world);
      else this.patrol(dt, world);
    }

    patrol() {
      const ac = this.ac;
      let dir;
      if (this.wp) {
        dir = Vec3.sub(this.wp, ac.pos);
        if (dir.len() < 3000) this.wp = null;
        dir.normalize();
      } else {
        dir = ac.q.forward(); dir.y = 0; dir.normalize();
        dir.y = clamp((this.patrolAlt || 6000) - ac.pos.y, -800, 800) / 4000;
        dir.normalize();
      }
      this.flyDir(dir, 0.35, 1.2);
      this.speedControl(240);
    }

    engage(dt, world) {
      const ac = this.ac, tg = this.target, sk = this.sk;
      const los = Vec3.sub(tg.pos, ac.pos);
      const R = los.len();
      const losN = los.clone().scale(1 / R);
      const fwd = ac.q.forward();
      const off = Math.acos(clamp(losN.dot(fwd), -1, 1));
      const closure = -Vec3.sub(tg.vel, ac.vel).dot(losN);
      let aimDir, pull = sk.stick, vT = 230;
      if (R > 12000) {
        // 遠距：純追 + 爬升至有利高度
        aimDir = losN.clone();
        aimDir.y += clamp((tg.pos.y + 1000 - ac.pos.y) / R, -0.15, 0.25);
        aimDir.normalize();
        pull = 0.4; vT = 290;
      } else if (R < 1400 && off < 25 * DEG) {
        // 機砲距離：前置追擊
        const lead = gunLead(ac, tg, ac.t.gun.mv);
        aimDir = lead.dir;
        aimDir.add(new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(sk.aim));
        aimDir.normalize();
        if (closure > 120) { vT = tg.data.V; ac.ctl.speedbrake = true; }
        const err = FL.angleBetween(aimDir, fwd);
        if (R < sk.gun && err < 1.4 * DEG && ac.gunRounds > 0) ac.trigger = true;
      } else if (R < 3000 && closure > 150) {
        // 延遲追擊，避免衝過頭
        aimDir = Vec3.sub(tg.pos.clone().addScaled(tg.vel, -1.2), ac.pos).normalize();
        vT = 200;
      } else {
        // 前置追擊（轉彎戰）
        const tl = clamp(R / 900, 0.3, 2.0);
        aimDir = Vec3.sub(tg.pos.clone().addScaled(tg.vel, tl), ac.pos).normalize();
      }
      // 被咬尾時隨機機動
      const tgFwd = tg.q.forward();
      const tgLos = Vec3.sub(ac.pos, tg.pos).normalize();
      if (R < 1500 && Math.acos(clamp(tgFwd.dot(tgLos), -1, 1)) < 12 * DEG) {
        this.jink -= dt;
        if (this.jink <= 0) { this.jinkDir = new Vec3(rand(-1, 1), rand(-0.5, 1), rand(-1, 1)).normalize(); this.jink = rand(0.8, 1.6); }
        aimDir = aimDir.clone().scale(0.3).add(this.jinkDir).normalize();
        pull = sk.stick;
      }
      this.flyDir(aimDir, pull, 0.2);
      this.speedControl(vT);

      // ---- 武器 ----
      const t = this.time;
      const irType = ac.loadout.find(s => !s.fired && FL.MISSILES[s.type].seeker === 'IR');
      const rdType = ac.loadout.find(s => !s.fired && FL.MISSILES[s.type].seeker === 'ARH');
      const inFlight = world.missiles.some(m => m.alive && m.owner === ac && m.target === tg);
      if (rdType && ac.radar.target === tg && !inFlight && t - this.lastRadar > 14) {
        const z = FL.weapons.dlz(rdType.type, ac, tg);
        if (R < z.rmax * 0.75 && R > 4000 && off < 25 * DEG && Math.random() < sk.fire * 0.3) {
          world.launchMissile(ac, rdType, tg);
          this.lastRadar = t;
        }
      }
      if (irType && t - this.lastIR > 7) {
        const d = FL.MISSILES[irType.type];
        const z = FL.weapons.dlz(irType.type, ac, tg);
        const acq = world.irAcqRange(ac, tg, d.range);
        if (R < Math.min(z.rmax * 0.85, acq) && R > d.minRange * 2 && off < Math.min(d.gimbal * 0.6, 35) * DEG && !inFlight && Math.random() < sk.fire * 0.25) {
          world.launchMissile(ac, irType, tg);
          this.lastIR = t;
        }
      }
    }

    defend(dt, world) {
      const ac = this.ac, m = this.threat, sk = this.sk;
      const toM = Vec3.sub(m.pos, ac.pos);
      const R = toM.len();
      const losN = toM.clone().scale(1 / R);
      let dir;
      if (R < 2200) {
        // 最後階段：急轉（朝飛彈方向的垂直面）
        const up = new Vec3(0, 1, 0);
        const side = losN.cross(up).normalize().scale(this.defendSide);
        dir = side.addScaled(new Vec3(0, -0.25, 0), 1).normalize();
      } else if (sk.notch && m.d.seeker === 'ARH') {
        // 側向（beam）讓目標落入都卜勒 notch，同時下降
        const h = new Vec3(losN.x, 0, losN.z).normalize();
        const beam = new Vec3(-h.z, 0, h.x).scale(this.defendSide);
        dir = beam.addScaled(new Vec3(0, -1, 0), ac.data.agl > 1500 ? 0.25 : 0).normalize();
      } else {
        // 背向飛彈拖延（drag）
        dir = losN.clone().scale(-1);
        dir.y = Math.min(dir.y, -0.1);
        dir.normalize();
      }
      this.flyDir(dir, sk.stick, 0.3);
      ac.ctl.throttle = R < 2500 && m.d.seeker === 'IR' ? 0.75 : 1.0; // IR 威脅時收後燃器
      ac.ctl.speedbrake = false;
      // 反制措施
      if (this.time - this.lastCM > rand(0.35, 0.7) && R < 7000 && Math.random() < sk.cm) {
        world.dispense(ac, m.d.seeker === 'IR' ? 'flare' : 'chaff');
        if (Math.random() < 0.4) world.dispense(ac, m.d.seeker === 'IR' ? 'chaff' : 'flare');
        this.lastCM = this.time;
      }
    }
  }

  FL.AIPilot = AIPilot;
  FL.AI_SKILLS = SKILLS;
  FL.gunLead = gunLead;
})(window.FL);
