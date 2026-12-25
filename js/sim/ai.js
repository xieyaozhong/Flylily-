'use strict';
/*
 * 敵機 AI：與玩家使用相同的飛行模型，只能透過駕駛桿/油門操縱（不作弊物理）。
 * 狀態：巡邏 → 接戰（依幾何/能量選機動）→ 防禦（beam/notch + 反制 + 末段急轉）
 *       → 發射後 crank → 受損/彈盡時脫離重整 → 能量回復
 * 難度分級靠反應延遲、射擊決策時間、精度、規避品質與失誤率，不靠自瞄或物理上限。
 */
(function (FL) {
  const { Vec3, DEG, clamp, rand } = FL;
  const G = 9.80665;

  const SKILLS = {
    rookie: { stick: 0.58, react: 1.15, aim: 0.030, cm: 0.7, cmGap: [0.65, 1.05], maws: 2500, fire: 0.45, gun: 600, notch: false, label: '新手',
      shotDelay: [1.6, 2.8], irFrac: 0.65, rdFrac: 0.62, irCd: 11, rdCd: 20, salvoCap: 1, salvoGap: 4.5,
      crank: 0, energyFloor: 148, egressHp: 42, burst: [0.35, 1.6], think: 0.34, disc: 0.35 },
    veteran: { stick: 0.82, react: 0.55, aim: 0.013, cm: 0.9, cmGap: [0.45, 0.75], maws: 5000, fire: 0.7, gun: 830, notch: true, label: '老手',
      shotDelay: [0.7, 1.3], irFrac: 0.75, rdFrac: 0.70, irCd: 8, rdCd: 15, salvoCap: 2, salvoGap: 2.6,
      crank: 0.65, energyFloor: 168, egressHp: 28, burst: [0.7, 0.9], think: 0.27, disc: 0.8 },
    ace: { stick: 0.97, react: 0.3, aim: 0.006, cm: 0.97, cmGap: [0.35, 0.6], maws: 8000, fire: 0.9, gun: 980, notch: true, label: '王牌',
      shotDelay: [0.3, 0.7], irFrac: 0.85, rdFrac: 0.78, irCd: 6, rdCd: 12, salvoCap: 2, salvoGap: 1.9,
      crank: 1, energyFloor: 186, egressHp: 16, burst: [1.1, 0.55], think: 0.22, disc: 0.97 }
  };

  // 機砲前置點（考慮彈道下墜與相對速度）
  function gunLead(shooter, target, mv) {
    const p0 = shooter.pos;
    let t = target.pos.dist(p0) / mv;
    let aim = null;
    for (let i = 0; i < 3; i++) {
      aim = Vec3.sub(target.pos, p0).addScaled(Vec3.sub(target.vel, shooter.vel), t);
      aim.y += 0.5 * G * t * t;
      t = aim.len() / mv * (1 + 0.25 * t);
    }
    return { dir: aim.normalize(), tof: t };
  }

  let nextSlot = 0;
  class AIPilot {
    constructor(ac, skill = 'veteran') {
      this.ac = ac;
      this.skillName = SKILLS[skill] ? skill : 'veteran';
      this.sk = SKILLS[this.skillName];
      this.state = 'patrol';
      this.target = null;
      this.slot = nextSlot++;            // 編隊槽位：錯開攻擊軸與齊射時機
      this.thinkT = rand(0, 0.35);       // 決策錯峰，避免同幀全員思考
      this.lastIR = -99; this.lastRadar = -99; this.lastCM = -99;
      this.threat = null;
      this.defendSide = 1;
      this.wp = null;
      this.time = 0;
      this.jink = 0;
      this.ac.radar = { target: null };
      this.reactDelay = 0;
      this.shotAt = null;                // 射擊決策完成時刻（預告窗口）
      this.crankT = 0; this.crankSide = 1;
      this.egressT = 0; this.egressCd = 0;
      this.maneuver = 'lead'; this.maneuverT = 0;
      this.burstT = 0; this.burstOn = false; this.aimErr = new Vec3();
      this.cmNext = 0;
      this.recover = false;
    }

    hostiles(world) { return world.aircraft.filter(a => a.side !== this.ac.side && a.alive && !a.easter); }

    think(world) {
      const ac = this.ac;
      // 目標選擇：最近敵機，但保留現有目標（黏性），避免多機反覆換目標/同角度集火
      let best = null, bd = Infinity;
      for (const h of this.hostiles(world)) {
        const d = h.pos.dist(ac.pos);
        if (d < bd) { bd = d; best = h; }
      }
      const cur = this.target;
      // 指定的優先目標（支線任務：攔截機衝著運輸機去）：只要它還活著就不換
      if (this.focus) { if (this.focus.alive && !this.focus.gone) { best = this.focus; bd = best.pos.dist(ac.pos); } else this.focus = null; }
      if (this.focus) {
        if (this.target !== best) { this.target = best; this.shotAt = null; }
      } else if (cur && cur.alive && cur.pos.dist(ac.pos) < 120000 && best && best !== cur && bd > cur.pos.dist(ac.pos) * 0.72) {
        // 現有目標仍合理：不換
      } else {
        this.target = best && bd < 120000 ? best : null;
        if (this.target !== cur) this.shotAt = null;
      }
      const tg = this.target;
      ac.radar.target = null;
      if (tg) {
        const los = Vec3.sub(tg.pos, ac.pos);
        const ang = FL.angleBetween(los, ac.q.forward());
        if (los.len() < 70000 && ang < 60 * DEG) ac.radar.target = tg;
      }
      // 威脅偵測（MAWS 距離依難度）
      let threat = null, tmin = Infinity;
      for (const m of world.missiles) {
        if (!m.alive || m.target !== ac) continue;
        const R = m.pos.dist(ac.pos);
        const seen = m.d.seeker === 'ARH' ? (m.mode === 'active' || R < this.sk.maws * 2) : R < this.sk.maws;
        if (!seen) continue;
        const ttg = m.timeToGo || R / 600;
        if (ttg < tmin) { tmin = ttg; threat = m; }
      }
      if (threat && threat !== this.threat) {
        this.reactDelay = this.sk.react * rand(0.85, 1.2);
        const rel = ac.q.invRotate(Vec3.sub(threat.pos, ac.pos));
        this.defendSide = rel.x > 0 ? 1 : -1;
      }
      this.threat = threat;
      // 狀態決策
      const weaponsLeft = ac.loadout.some(s => !s.fired) || ac.gunRounds > 40;
      if (this.threat && this.reactDelay <= 0) this.state = 'defend';
      else if (this.egressT > 0) this.state = 'egress';
      else if (this.target && this.egressCd <= 0 && (ac.hp < this.sk.egressHp || !weaponsLeft) && ac.hp > 0) {
        // 受損或彈盡：脫離重整一段時間再回來（不是逃跑到底，任務仍可完成）
        this.egressT = rand(14, 20); this.state = 'egress';
      }
      else if (this.crankT > 0 && this.target) this.state = 'crank';
      else if (this.target) this.state = 'engage';
      else this.state = 'patrol';
    }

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

    terrainCheck() {
      const ac = this.ac;
      const minAGL = 320;
      for (const t of [1.5, 3, 5, 8]) {
        const p = ac.pos.clone().addScaled(ac.vel, t);
        const h = FL.terrain.surface(p.x, p.z);
        if (p.y < h + minAGL * (t < 4 ? 1 : 0.7)) return true;
      }
      return ac.data.agl < 230 && ac.vel.y < 5;
    }

    speedControl(targetV) {
      const ac = this.ac;
      const e = targetV - ac.data.V;
      ac.ctl.throttle = clamp(0.82 + e * 0.02, 0.35, 1.0);
      ac.ctl.speedbrake = e < -70;
    }

    update(dt, world) {
      const ac = this.ac;
      this.time += dt;
      if (!ac.alive) return;
      this.thinkT -= dt;
      this.reactDelay -= dt;
      this.crankT = Math.max(0, this.crankT - dt);
      this.egressT = Math.max(0, this.egressT - dt);
      this.egressCd = Math.max(0, this.egressCd - dt);
      if (this.egressT > 0 && this.egressT - dt <= 0) this.egressCd = 45; // 重整後至少再戰 45 秒
      this.maneuverT -= dt;
      // 決策降頻：敵機越多，單機思考間隔越長（分攤成本）
      if (this.thinkT <= 0) {
        this.think(world);
        const n = world.ai ? world.ai.size : 4;
        this.thinkT = this.sk.think * (n > 8 ? 1.7 : n > 5 ? 1.3 : 1) + Math.random() * 0.08;
      }
      ac.trigger = false;

      if (ac.launchT > 0) {
        ac.launchT -= dt;
        const h = ac.vel.clone(); h.y = 0; if (h.lenSq() < 1) h.set(0, 0, -1); h.normalize();
        this.flyDir(h.addScaled(new Vec3(0, 1, 0), 0.4).normalize(), this.sk.stick, 0.5);
        ac.ctl.throttle = 1;
        return;
      }
      if (this.terrainCheck()) {
        const h = ac.vel.clone(); h.y = 0; if (h.lenSq() < 1) h.set(0, 0, -1); h.normalize();
        const dir = h.addScaled(new Vec3(0, 1, 0), 1.25).normalize();
        this.flyDir(dir, Math.max(this.sk.stick, 0.7), 0.5);
        ac.ctl.throttle = 1; ac.ctl.speedbrake = false;
        return;
      }
      // 能量回復：速度太低時卸載加速，避免變成慢速靶機（新手較晚才反應）
      if (ac.data.V < this.sk.energyFloor) this.recover = true;
      else if (ac.data.V > this.sk.energyFloor + 55) this.recover = false;
      if (this.recover && this.state !== 'defend') {
        const h = ac.vel.clone(); h.y = 0; if (h.lenSq() < 1) h.set(0, 0, -1); h.normalize();
        const sink = ac.data.agl > 1200 ? -0.12 : 0.18;
        this.flyDir(h.addScaled(new Vec3(0, 1, 0), sink).normalize(), 0.32, 0.9);
        ac.ctl.throttle = 1; ac.ctl.speedbrake = false;
        return;
      }

      if (this.state === 'defend' && this.threat && this.threat.alive) this.defend(dt, world);
      else if (this.state === 'egress') this.egress(dt, world);
      else if (this.state === 'crank' && this.target) this.crank(dt, world);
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

    egress(dt, world) {
      // 脫離重整：背向目標爬升加速，拉開距離後由計時器帶回戰場
      const ac = this.ac, tg = this.target;
      let dir;
      if (tg) {
        dir = Vec3.sub(ac.pos, tg.pos); dir.y = 0;
        if (dir.lenSq() < 1) dir.set(0, 0, 1);
        dir.normalize(); dir.y = 0.35; dir.normalize();
      } else {
        dir = ac.q.forward(); dir.y = 0.25; dir.normalize();
      }
      this.flyDir(dir, 0.45, 0.7);
      ac.ctl.throttle = 1; ac.ctl.speedbrake = false;
      void world;
    }

    crank(dt, world) {
      // 發射雷達飛彈後側飛（crank）：保持雷達照射角，同時降低接近率
      const ac = this.ac, tg = this.target;
      const los = Vec3.sub(tg.pos, ac.pos);
      const R = los.len(), losN = los.clone().scale(1 / R);
      const h = new Vec3(losN.x, 0, losN.z);
      if (h.lenSq() < 0.01) h.set(0, 0, -1); h.normalize();
      const side = new Vec3(-h.z, 0, h.x).scale(this.crankSide);
      const dir = h.scale(0.55).addScaled(side, 0.85);
      dir.y = clamp((tg.pos.y + 600 - ac.pos.y) / Math.max(R, 1000), -0.1, 0.2);
      dir.normalize();
      this.flyDir(dir, 0.55, 0.3);
      this.speedControl(265);
      // crank 期間仍可補射，但受齊射節流約束
      this.tryWeapons(dt, world, R, Math.acos(clamp(losN.dot(ac.q.forward()), -1, 1)));
    }

    // 團隊齊射節流：同目標同時在空飛彈數與發射間隔依難度，避免四機同幀集火
    salvoOK(world, tg) {
      const sk = this.sk;
      let inFlight = 0;
      for (const m of world.missiles) {
        if (m.alive && m.target === tg && m.owner && m.owner.side === this.ac.side) inFlight++;
      }
      if (inFlight >= sk.salvoCap) return false;
      const key = this.ac.side;
      const last = (world.aiSalvoT && world.aiSalvoT[key]) || -99;
      return world.time - last >= sk.salvoGap;
    }
    noteLaunch(world) {
      if (!world.aiSalvoT) world.aiSalvoT = {};
      world.aiSalvoT[this.ac.side] = world.time;
    }

    // 射擊紀律：射界裡（瞄準線 cone 弧度內、range 公尺內）有沒有自己人。
    // 子彈和飛彈都不認敵我——王牌看到自己人擋在前面會忍住不開火，新手常常照打不誤（sk.disc = 忍住的機率）
    friendInFire(world, dir, range, cone) {
      const ac = this.ac, tg = this.target;
      for (const a of world.aircraft) {
        if (a === ac || a === tg || !a.alive || a.crashed || a.side !== ac.side) continue;
        const dx = a.pos.x - ac.pos.x, dy = a.pos.y - ac.pos.y, dz = a.pos.z - ac.pos.z, R = Math.hypot(dx, dy, dz);
        if (R > range || R < 5) continue;
        const ang = Math.acos(clamp((dx * dir.x + dy * dir.y + dz * dir.z) / R, -1, 1));
        if (ang < Math.max(cone, Math.atan2(a.t.radius * 1.5, R))) return a;
      }
      return null;
    }

    tryWeapons(dt, world, R, off) {
      const ac = this.ac, tg = this.target, sk = this.sk, t = this.time;
      const irType = ac.loadout.find(s => !s.fired && FL.MISSILES[s.type].seeker === 'IR');
      const rdType = ac.loadout.find(s => !s.fired && FL.MISSILES[s.type].seeker === 'ARH');
      const ownInFlight = world.missiles.some(m => m.alive && m.owner === ac && m.target === tg);
      let want = null;
      if (rdType && ac.radar.target === tg && !ownInFlight && t - this.lastRadar > sk.rdCd) {
        const z = FL.weapons.dlz(rdType.type, ac, tg);
        if (R < z.rmax * sk.rdFrac && R > 4200 && off < 24 * DEG) want = { st: rdType, kind: 'rd' };
      }
      if (!want && irType && t - this.lastIR > sk.irCd && !ownInFlight) {
        const d = FL.MISSILES[irType.type];
        const z = FL.weapons.dlz(irType.type, ac, tg);
        const acq = world.irAcqRange(ac, tg, d.range);
        if (R < Math.min(z.rmax * sk.irFrac, acq) && R > d.minRange * 2 && off < Math.min(d.gimbal * 0.55, 32) * DEG) want = { st: irType, kind: 'ir' };
      }
      if (!want) { this.shotAt = null; return; }
      // 射擊決策延遲：條件成立後還要等一段時間（給玩家反應窗口），條件中斷就重來
      if (this.shotAt === null) {
        this.shotAt = t + rand(sk.shotDelay[0], sk.shotDelay[1]) + (this.slot % 3) * 0.35;
        return;
      }
      if (t < this.shotAt) return;
      if (!this.salvoOK(world, tg)) { this.shotAt = t + 0.4; return; }
      // 自己人擋在飛彈和目標之間：有紀律的飛行員會等（飛彈的尋標器可能改咬擋在中間的那一架）
      if (R > 1 && this.friendInFire(world, Vec3.sub(tg.pos, ac.pos).scale(1 / R), R, 5 * DEG) && Math.random() < sk.disc) { this.shotAt = t + rand(0.8, 1.6); this.held = (this.held || 0) + 1; return; }
      world.launchMissile(ac, want.st, tg);
      this.noteLaunch(world);
      this.shotAt = null;
      if (want.kind === 'rd') {
        this.lastRadar = t;
        if (Math.random() < sk.crank) { this.crankT = rand(6, 10); this.crankSide = this.slot % 2 ? 1 : -1; }
      } else this.lastIR = t;
      void dt;
    }

    engage(dt, world) {
      const ac = this.ac, tg = this.target, sk = this.sk;
      const los = Vec3.sub(tg.pos, ac.pos);
      const R = los.len();
      const losN = los.clone().scale(1 / R);
      const fwd = ac.q.forward();
      const off = Math.acos(clamp(losN.dot(fwd), -1, 1));
      const closure = -Vec3.sub(tg.vel, ac.vel).dot(losN);
      const tgFwd = tg.q.forward();
      const aspect = Math.acos(clamp(tgFwd.dot(Vec3.sub(ac.pos, tg.pos).normalize()), -1, 1)); // 小=被咬尾
      const bitten = R < 1800 && aspect < 16 * DEG;
      // 機動選擇（決策層，每 1.2–2.5 秒重選，避免無限同招）
      if (this.maneuverT <= 0) {
        this.maneuverT = rand(1.2, 2.5);
        if (bitten) this.maneuver = Math.random() < 0.6 ? 'break' : 'scissors';
        else if (R > 12000) this.maneuver = 'intercept';
        else if (closure > 160 && R < 3500) this.maneuver = 'lag';
        else if (off > 70 * DEG && R < 4000) this.maneuver = Math.random() < 0.5 ? 'vertical' : 'lead';
        else this.maneuver = 'lead';
        this.maneuverSide = Math.random() < 0.5 ? 1 : -1;
      }
      let aimDir, pull = sk.stick, vT = 235;
      const slotOff = ((this.slot % 4) - 1.5) * 500; // 編隊錯開攻擊軸
      if (this.maneuver === 'intercept' || R > 12000) {
        aimDir = Vec3.sub(tg.pos.clone().add(new Vec3(slotOff, 0, slotOff * 0.5)), ac.pos).normalize();
        aimDir.y += clamp((tg.pos.y + 900 - ac.pos.y) / R, -0.15, 0.25);
        aimDir.normalize();
        pull = 0.42; vT = 290;
      } else if (R < 1400 && off < 25 * DEG && !bitten) {
        const lead = gunLead(ac, tg, ac.t.gun.mv);
        // 瞄準誤差在一次點放內固定（不是逐幀抖動），點放節奏依難度
        this.burstT -= dt;
        if (this.burstT <= 0) {
          this.burstOn = !this.burstOn;
          this.burstT = this.burstOn ? sk.burst[0] * rand(0.7, 1.3) : sk.burst[1] * rand(0.7, 1.4);
          this.aimErr = new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(sk.aim);
          this.discRoll = Math.random();
        }
        aimDir = lead.dir.clone().add(this.aimErr).normalize();
        if (closure > 120) { vT = Math.max(tg.data.V, 170); ac.ctl.speedbrake = true; }
        const err = FL.angleBetween(aimDir, fwd);
        if (this.burstOn && R < sk.gun && err < 1.5 * DEG && ac.gunRounds > 0) {
          // 自己人在射界裡（目標前後都算——子彈會飛過頭）：這次點放擲到「守紀律」就不扣扳機
          if (!((this.discRoll || 0) < sk.disc && this.friendInFire(world, fwd, R + 600, 2.5 * DEG))) ac.trigger = true;
          else this.held = (this.held || 0) + 1;
        }
      } else if (this.maneuver === 'break') {
        // 被咬尾：持續急轉＋垂直分量（方向固定一段時間，不亂抖）
        const side = new Vec3(-losN.z, 0, losN.x).scale(this.maneuverSide || 1);
        aimDir = side.addScaled(new Vec3(0, 1, 0), ac.data.agl > 900 ? rand(-0.1, 0.45) : 0.5).normalize();
        pull = sk.stick; vT = 220;
      } else if (this.maneuver === 'scissors') {
        // 剪刀：朝目標後方交叉，逼對方衝過頭
        const back = tg.pos.clone().addScaled(tg.vel, -0.9);
        back.x += (this.maneuverSide || 1) * 350;
        aimDir = Vec3.sub(back, ac.pos).normalize();
        if (closure > 90) ac.ctl.speedbrake = true;
        vT = 190;
      } else if (this.maneuver === 'vertical') {
        // 垂直機動：用高度換轉彎半徑
        aimDir = losN.clone();
        aimDir.y += ac.data.V > 230 ? 0.55 : -0.25;
        aimDir.normalize();
        vT = 245;
      } else if (this.maneuver === 'lag' || (R < 3000 && closure > 150)) {
        aimDir = Vec3.sub(tg.pos.clone().addScaled(tg.vel, -1.2), ac.pos).normalize();
        vT = 205;
      } else {
        const tl = clamp(R / 900, 0.3, 2.0);
        aimDir = Vec3.sub(tg.pos.clone().addScaled(tg.vel, tl), ac.pos).normalize();
      }
      // 友機間隔：太近就側向避開，避免編隊相撞/同角度重疊
      for (const a of world.aircraft) {
        if (a === ac || a.side !== ac.side || !a.alive) continue;
        const d = a.pos.dist(ac.pos);
        if (d < 260 && d > 1) {
          const away = Vec3.sub(ac.pos, a.pos).normalize();
          aimDir = aimDir.clone().addScaled(away, (260 - d) / 260 * 0.9).normalize();
        }
      }
      this.flyDir(aimDir, pull, 0.2);
      this.speedControl(vT);
      this.tryWeapons(dt, world, R, off);
    }

    defend(dt, world) {
      const ac = this.ac, m = this.threat, sk = this.sk;
      const toM = Vec3.sub(m.pos, ac.pos);
      const R = toM.len();
      const losN = toM.clone().scale(1 / R);
      const ttg = m.timeToGo || R / 600;
      let dir;
      if (ttg < 2.3 || R < 2000) {
        // 末段急轉：朝飛彈視線的垂直面，帶下降或爬升（依高度）
        const up = new Vec3(0, 1, 0);
        let side = losN.cross(up);
        if (side.lenSq() < 0.01) side.set(1, 0, 0);
        side.normalize().scale(this.defendSide);
        dir = side.addScaled(new Vec3(0, 1, 0), ac.data.agl > 1100 ? -0.3 : 0.45).normalize();
      } else if (sk.notch && m.d.seeker === 'ARH') {
        const h = new Vec3(losN.x, 0, losN.z);
        if (h.lenSq() < 0.01) h.set(0, 0, -1); h.normalize();
        const beam = new Vec3(-h.z, 0, h.x).scale(this.defendSide);
        dir = beam.addScaled(new Vec3(0, -1, 0), ac.data.agl > 1500 ? 0.25 : 0).normalize();
      } else {
        // 新手/紅外威脅：背向拖延，偶爾笨拙地側轉（失誤率）
        dir = losN.clone().scale(-1);
        if (this.skillName === 'rookie' && Math.random() < dt * 0.25) this.defendSide *= -1;
        dir.x += this.defendSide * 0.35;
        dir.y = Math.min(dir.y, ac.data.agl > 900 ? -0.12 : 0.15);
        dir.normalize();
      }
      this.flyDir(dir, sk.stick, 0.3);
      ac.ctl.throttle = R < 2500 && m.d.seeker === 'IR' ? 0.72 : 1.0;
      ac.ctl.speedbrake = false;
      // 反制紀律：排程間隔、只在有效窗口施放，不再逐幀亂灑
      if (this.time >= this.cmNext && R < 7500 && ttg < 8) {
        this.cmNext = this.time + rand(sk.cmGap[0], sk.cmGap[1]);
        if (Math.random() < sk.cm) {
          world.dispense(ac, m.d.seeker === 'IR' ? 'flare' : 'chaff');
          if (this.skillName === 'ace' && Math.random() < 0.35) world.dispense(ac, m.d.seeker === 'IR' ? 'chaff' : 'flare');
        }
      }
      void dt;
    }
  }

  FL.AIPilot = AIPilot;
  FL.AI_SKILLS = SKILLS;
  FL.gunLead = gunLead;
})(window.FL);
