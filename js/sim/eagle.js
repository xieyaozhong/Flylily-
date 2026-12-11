'use strict';
/*
 * 巨鷹王（隱藏 Boss）：累計擊落 20 隻鳥（機槍、飛彈爆炸、鳥擊都算）時現身。
 *  - 翼展約 60 m，繞著玩家盤旋，伺機以利爪俯衝攻擊（急轉可以閃開）
 *  - 近距離拍翅掀起強風，會推動戰機
 *  - 紅外線飛彈接近時灑出發熱羽毛干擾（雷達飛彈與機砲不受影響）
 *  - 血量剩 70% / 35% 時發出尖嘯召喚猛禽群；剩一半時狂暴（更快、更常俯衝）
 * 擊敗後再擊落 30 隻鳥會再次出現。
 */
(function (FL) {
  const { Vec3, Quat, clamp, rand, wrapPi } = FL;
  const T = FL.AIRCRAFT_TYPES;
  const MK = (FL.models3 && FL.models3.EAGLE) || { k: 28, sh: [0.085, 0.045, -0.1], arm: 0.4, hand: 0.27, hip: [0.055, -0.075, 0.07] };
  const K = MK.k;
  const AX = new Vec3(1, 0, 0), AY = new Vec3(0, 1, 0), AZ = new Vec3(0, 0, 1);
  const AGAIN = 30;               // 擊敗後再擊落多少隻鳥會再出現
  const STRIKE_R = 32;            // 利爪命中半徑（公尺）
  const GUST_R = 340;             // 拍翅強風範圍

  T.EAGLE = Object.assign({}, T.UAV, {
    name: '巨鷹王', mesh: 'eg_body', short: '巨鷹王', tag: '巨鷹王', empty: 40000, span: 62, eye: [0, 1.5, -12],
    engines: [], radius: 26, irSig: 0.7, rcs: 14, armor: 7, fall: [0.45, 0.8, 1.5], parts: null,
    gun: { name: '利爪', rate: 0, mv: 0, rounds: 0, dmg: 0, pos: [0, 0, 0], disp: 0, mass: 0 }
  });

  const hdgTo = (from, to) => Math.atan2(to.x - from.x, -(to.z - from.z));
  const flatFwd = (ac) => {
    const v = ac.vel.lenSq() > 4 ? new Vec3(ac.vel.x, 0, ac.vel.z) : ac.q.forward().clone();
    v.y = 0; return v.lenSq() > 1e-6 ? v.normalize() : new Vec3(0, 0, -1);
  };

  class Eagle extends FL.types2.Scripted {
    constructor(opts) {
      super('EAGLE', Object.assign({ side: 'red', callsign: '巨鷹王' }, opts || {}));
      this.isEagle = true; this.isBoss = true;
      this.state = 'arrive';
      this.pose = { a1: 0.1, a2: 0.15, sw1: 0.05, sw2: 0.1, leg: -1.35, tw: 0, amp: 0, hz: 0, ph: 0, a2off: 0.05, base: 0.1 };
    }
    get hpFrac() { return Math.max(0, this.hp / 100); }
    get stateLabel() {
      if (!this.alive) return '已擊敗';
      const s = this.state;
      return s === 'dive' || s === 'strike' ? '俯衝攻擊！' : s === 'summon' ? '召喚猛禽' : this.hp < 50 ? '狂暴' : '';
    }
    at(v) { return this.pos.clone().add(this.q.rotate(new Vec3(v[0] * K, v[1] * K, v[2] * K))); }
    // 由 main.js 的 drawScene 呼叫：身體 + 兩段翅膀 + 雙腳，依 pose 擺姿勢
    draw(R, tint) {
      const q = this.q, P = this.pose;
      R.drawObject('eg_body', q, this.pos, K, tint);
      for (const sx of [1, -1]) {
        const qa = q.mul(Quat.axisAngle(AY, -sx * (P.sw1e ?? P.sw1))).mul(Quat.axisAngle(AZ, sx * P.a1)).mul(Quat.axisAngle(AX, P.twe ?? P.tw));
        const sh = this.at([sx * MK.sh[0], MK.sh[1], MK.sh[2]]);
        R.drawObject(sx > 0 ? 'eg_armR' : 'eg_armL', qa, sh, K, tint);
        const el = sh.clone().add(qa.rotate(new Vec3(sx * MK.arm * K, 0, 0)));
        const qh = qa.mul(Quat.axisAngle(AY, -sx * (P.sw2e ?? P.sw2))).mul(Quat.axisAngle(AZ, sx * (P.a2 - P.a1)));
        R.drawObject(sx > 0 ? 'eg_handR' : 'eg_handL', qh, el, K, tint);
        R.drawObject('eg_leg', q.mul(Quat.axisAngle(AX, P.leg)), this.at([sx * MK.hip[0], MK.hip[1], MK.hip[2]]), K, tint);
      }
    }
    // 發光的眼睛
    glow(parts) {
      if (!this.alive) return;
      const c = this.hp < 50 ? [1, 0.25, 0.08, 0.75] : [1, 0.62, 0.15, 0.55];
      for (const sx of [1, -1]) parts.push({ p: this.at([sx * 0.05, 0.064, -0.455]), size: 0.8 + Math.random() * 0.25, col: c, add: true });
    }
  }

  /* ---------- 巨鷹王的飛行與攻擊 ---------- */
  class EaglePilot {
    constructor(ac, world) {
      this.ac = ac; this.w = world; this.t = 0; this.st = 'arrive';
      this.cool = rand(7, 9); this.attacks = 0; this.summoned = {}; this.featherT = 0; this.lastHp = 100;
      this.dir = Math.random() < 0.5 ? 1 : -1; this.bank = 0; this.flapT = 0; this.flapOn = true; this.gustMsg = false; this.featherMsg = false;
      this.minD = 1e9; this.prevRel = null; this.misses = 0; this.dead = false; this.beatPh = 0;
    }
    set(st) { this.st = st; this.t = 0; this.ac.state = st; this.minD = 1e9; this.prevTalon = null; }

    // 以有限轉彎率與加速度飛向期望速度
    fly(vDes, dt, turn, acc) {
      const ac = this.ac;
      const g = FL.terrain.surface(ac.pos.x, ac.pos.z);
      if (ac.pos.y < g + 180) vDes.y = Math.max(vDes.y, (g + 180 - ac.pos.y) * 0.6);
      const V = Math.max(ac.vel.len(), 1), Vd = Math.max(vDes.len(), 1);
      const f = ac.vel.clone().scale(1 / V), fd = vDes.clone().scale(1 / Vd);
      const ang = Math.acos(clamp(f.dot(fd), -1, 1));
      let nf = fd;
      if (ang > turn * dt) { const k = turn * dt / ang; nf = f.clone().scale(1 - k).addScaled(fd, k).normalize(); }
      const nV = V + clamp(Vd - V, -acc * 1.6 * dt, acc * dt);
      ac.vel = nf.scale(nV);
      const hdg = Math.atan2(ac.vel.x, -ac.vel.z), pitch = Math.asin(clamp(ac.vel.y / nV, -0.95, 0.95));
      const rate = wrapPi(hdg - ac.hdg) / Math.max(dt, 1e-3);
      this.bank += (clamp(Math.atan(nV * rate / 9.8), -1.15, 1.15) - this.bank) * Math.min(1, dt * 2.5);
      ac.setAttitude(hdg, pitch, this.bank);
    }

    // 拍翅 / 滑翔 / 俯衝收翅 / 伸爪的姿勢（平滑過渡）
    animate(dt, mode) {
      const P = this.ac.pose;
      const M = {
        glide: { hz: 0.0, amp: 0.0, base: 0.1, sw1: 0.04, sw2: 0.1, leg: -1.35, a2off: 0.06, tw: 0 },
        flap: { hz: 0.62, amp: 0.62, base: 0.12, sw1: 0.04, sw2: 0.12, leg: -1.35, a2off: 0.0, tw: 0.04 },
        hard: { hz: 0.85, amp: 0.78, base: 0.22, sw1: -0.02, sw2: 0.05, leg: -1.1, a2off: 0.0, tw: 0.08 },
        dive: { hz: 0.0, amp: 0.0, base: 0.28, sw1: 0.6, sw2: 1.3, leg: -1.4, a2off: -0.45, tw: -0.05 },
        strike: { hz: 0.0, amp: 0.0, base: 0.85, sw1: -0.2, sw2: 0.25, leg: 0.9, a2off: -0.25, tw: 0.25 },
        summon: { hz: 0.95, amp: 0.8, base: 0.35, sw1: -0.08, sw2: 0.0, leg: -0.3, a2off: 0.0, tw: 0.1 },
        dead: { hz: 0.25, amp: 0.45, base: 0.55, sw1: 0.3, sw2: 0.6, leg: -0.4, a2off: -0.5, tw: 0.3 }
      }[mode];
      const k = Math.min(1, dt * (mode === 'strike' || mode === 'dive' ? 4 : 2.2));
      for (const n of ['hz', 'amp', 'base', 'sw1', 'sw2', 'leg', 'a2off', 'tw']) P[n] += (M[n] - P[n]) * k;
      // 不對稱拍翅：下拍快、上抬收折，外翼延遲（與飛龍共用原則）
      const shape = (u) => { u = ((u % 1) + 1) % 1; return u < 0.38 ? Math.cos(Math.PI * u / 0.38) : -Math.cos(Math.PI * (u - 0.38) / 0.62); };
      const prevU = P.ph;
      P.ph = (P.ph + Math.max(P.hz, P.amp > 0.05 ? 0.3 : 0) * dt) % 1;
      const fold = P.ph < 0.38 ? 0 : Math.sin(Math.PI * (P.ph - 0.38) / 0.62);
      P.a1 = P.base + P.amp * shape(P.ph);
      P.a2 = P.base + P.a2off + P.amp * 1.12 * shape(P.ph - 0.085);
      P.sw1e = P.sw1 + 0.24 * fold * P.amp;
      P.sw2e = P.sw2 + 0.65 * fold * P.amp;
      P.twe = P.tw - 0.15 * P.amp * (shape(P.ph + 0.04) - shape(P.ph - 0.04));
      return P.amp > 0.35 && P.ph < prevU;    // 下拍開始瞬間
    }

    update(dt, w) {
      const ac = this.ac, P = w.player;
      if (!ac.alive) {
        if (!this.dead) {
          this.dead = true;
          if (w.birds) w.birds.nextEagle = w.birds.kills + AGAIN;
        }
        if (!ac.crashed) this.animate(dt, 'dead');
        return;
      }
      this.t += dt;
      const enraged = ac.hp < 50;
      const rel = Vec3.sub(P.pos, ac.pos), d = rel.len();
      // 受傷回饋：大片羽毛散落；跌破一半血量時狂暴
      if (ac.hp < this.lastHp - 7) {
        w.fx.featherBurst(ac.pos, ac.vel, 14);
        if (this.lastHp >= 50 && ac.hp < 50) {
          w.msg('巨鷹王被激怒了！雙眼轉為血紅，攻擊變得更兇猛！', 'alert', 5);
          w.sound('screech', { pos: ac.pos.clone() });
          this.cool = Math.min(this.cool, 2);
        }
        this.lastHp = ac.hp;
      }
      for (const th of [70, 35]) if (ac.hp < th && !this.summoned[th] && this.st !== 'dive' && this.st !== 'strike') { this.summoned[th] = true; this.set('summon'); }
      this.feathers(dt, w, enraged);

      let mode = 'glide', vDes, turn = 0.6, acc = 30;
      const pAlive = P.alive && !P.crashed, pV = pAlive ? P.vel.len() : 0;   // 巨鷹王會配合玩家的速度，甩不掉
      switch (this.st) {
        case 'arrive': {
          const aim = P.pos.clone().add(new Vec3(0, 450, 0));
          vDes = Vec3.sub(aim, ac.pos).normalize().scale(Math.max(130, pV + 40));
          mode = 'flap';
          if (d < 2400 || this.t > 14) this.set('circle');
          break;
        }
        case 'circle': {
          const c = P.pos.clone().addScaled(P.vel, 1.0);
          const r = new Vec3(ac.pos.x - c.x, 0, ac.pos.z - c.z), rl = Math.max(r.len(), 1);
          r.scale(1 / rl);
          const tan = new Vec3(-r.z * this.dir, 0, r.x * this.dir);
          vDes = (pAlive ? P.vel.clone().scale(0.9) : new Vec3()).addScaled(tan, 75).addScaled(r, (1500 - rl) * 0.08);
          const gnd = FL.terrain.surface(ac.pos.x, ac.pos.z);
          vDes.y = (pAlive ? P.vel.y * 0.9 : 0) + clamp((clamp(P.pos.y + 380, gnd + 350, 6500) - ac.pos.y) * 0.3, -40, 50);
          const vmax = Math.max(enraged ? 235 : 205, pV + 25), vl = vDes.len();
          if (vl > vmax) vDes.scale(vmax / vl);
          // 爬升或加速時拍翅，其他時候以滑翔為主
          this.flapT -= dt;
          if (this.flapT <= 0) { this.flapOn = !this.flapOn; this.flapT = this.flapOn ? rand(2.5, 4) : rand(3, 5); }
          mode = vDes.y > 8 || vl > ac.vel.len() + 25 || this.flapOn ? 'flap' : 'glide';
          if (pAlive) this.cool -= dt;
          // 俯衝時機：玩家在前方 70° 內（等太久就硬衝）
          const facing = rel.dot(ac.vel) / Math.max(d * ac.vel.len(), 1) > 0.34;
          if (this.cool <= 0 && d < 5000 && (facing || this.cool < -6)) {
            this.attacks++;
            if (this.attacks % 4 === 0) this.set('summon');
            else {
              this.set('dive');
              w.msg('巨鷹王收起翅膀俯衝而來！', 'warn', 2.5);
              w.sound('screech', { pos: ac.pos.clone() });
            }
            this.cool = enraged ? rand(3.5, 5) : rand(6, 9);
          }
          break;
        }
        case 'dive': {
          const closing = Math.max(60, -Vec3.sub(P.vel, ac.vel).dot(rel) / Math.max(d, 1));
          const tgo = clamp(d / closing, 0, 6);
          const aim = P.pos.clone().addScaled(P.vel, tgo * 0.85);
          vDes = Vec3.sub(aim, ac.pos).normalize().scale(Math.max(enraged ? 330 : 300, pV + (enraged ? 150 : 120)));
          turn = (enraged ? 25 : 19) * Math.PI / 180; acc = 85;
          mode = d < 420 ? 'strike' : 'dive';
          ac.state = mode;
          this.minD = Math.min(this.minD, d);
          if (this.strike(w, P)) { this.set('climb'); break; }
          if ((this.minD < 900 && d > this.minD + 160) || this.t > 11 || !pAlive) {
            this.misses++;
            if (pAlive && this.misses <= 3) w.msg('巨鷹王撲空了！', 'ok', 2);
            this.set('climb');
          }
          break;
        }
        case 'climb': {
          // 抓完 / 撲空後往側上方拉開，避免黏在戰機上
          if (!this.away) { const f = flatFwd(ac), s = Math.random() < 0.5 ? 1 : -1; this.away = new Vec3(f.x * 0.5 - f.z * 0.87 * s, 0, f.z * 0.5 + f.x * 0.87 * s); }
          vDes = this.away.clone().scale(Math.max(140, pV * 0.85)).add(new Vec3(0, ac.pos.y < 6500 ? 60 : 0, 0));
          mode = 'hard';
          if (this.t > 3.5) { this.away = null; this.set('circle'); }
          break;
        }
        case 'summon': {
          const f = ac.vel.clone().normalize();
          vDes = f.scale(70).add(new Vec3(0, 12, 0));
          if (pAlive) vDes.addScaled(P.vel, 0.3);
          mode = 'summon'; acc = 45;
          if (this.t > 0.8 && !this.summonedNow) { this.summonedNow = true; this.summon(w, P, enraged); }
          if (this.t > 2.8) { this.summonedNow = false; this.set('circle'); }
          break;
        }
      }
      this.fly(vDes, dt, turn, acc);
      const beat = this.animate(dt, mode);
      // 拍翅強風：推動附近的戰機
      if (pAlive && d < GUST_R && ac.pose.amp > 0.35) {
        const k = (1 - d / GUST_R) * ac.pose.amp;
        P.vel.addScaled(rel.clone().scale(1 / Math.max(d, 1)), 26 * k * dt);
        w.shake = Math.max(w.shake || 0, 0.5 * k);
        if (!this.gustMsg && k > 0.25) { this.gustMsg = true; w.msg('巨鷹王的翅膀掀起狂風，戰機被吹得晃動！', 'warn', 3); }
      }
      if (beat && d < 1500) w.sound('wingbeat', { pos: ac.pos.clone() });
      this.prevRel = rel;
    }

    // 利爪命中判定：本幀與上一幀的相對位置連線是否掠過玩家
    strike(w, P) {
      const ac = this.ac;
      if (!P.alive || P.crashed) return false;
      const talon = ac.at([0, -0.18, -0.12]);
      const cur = Vec3.sub(talon, P.pos);
      const prev = this.prevTalon || cur;
      this.prevTalon = cur;
      const hit = FL.weapons.segSphere(prev, cur, new Vec3(), STRIKE_R);
      if (!hit) return false;
      this.prevTalon = null;
      ac.bumpT = w.time;            // 同一次掠過不再算相撞
      const dif = w.settings && w.settings.difficulty;
      const dmg = dif === 'rookie' ? 25 : dif === 'ace' ? 45 : 35;
      P.damage(dmg, '巨鷹王的利爪');
      w.fx.featherBurst(P.pos, ac.vel, 10);
      w.fx.hitSparks(P.pos, P.vel);
      w.shake = Math.max(w.shake || 0, 1.6);
      w.sound('hitme'); w.sound('screech', { pos: ac.pos.clone() });
      P.vel.addScaled(ac.vel.clone().normalize(), 18);
      if (P.alive) w.msg('巨鷹王的利爪抓中你的戰機！', 'alert', 3);
      return true;
    }

    // 紅外線飛彈逼近時灑出發熱羽毛
    feathers(dt, w, enraged) {
      const ac = this.ac;
      this.featherT -= dt;
      if (this.featherT > 0) return;
      const inbound = w.missiles.filter(m => m.alive && m.target === ac && m.d.seeker === 'IR' && m.pos.dist(ac.pos) < 2600);
      if (!inbound.length) return;
      this.featherT = enraged ? 2.8 : 4.2;
      const list = [];
      for (let i = 0; i < 5; i++) {
        const v = ac.vel.clone().scale(0.5).add(new Vec3(rand(-25, 25), rand(-10, 15), rand(-25, 25)));
        const f = { pos: ac.at([rand(-0.4, 0.4), 0, rand(0, 0.3)]), vel: v, t: 0, life: 5, alive: true, isFlare: true, isFeather: true, ph: rand(0, 6) };
        w.flares.push(f); list.push(f);
      }
      w.fx.featherBurst(ac.pos, ac.vel, 10);
      for (const m of inbound) {
        if (Math.random() < 0.62 * (1 - m.d.ccm * 0.55)) { m.origTarget = ac; m.target = list[Math.floor(Math.random() * list.length)]; }
      }
      if (!this.featherMsg) { this.featherMsg = true; w.msg('巨鷹王灑出發熱的羽毛，干擾紅外線飛彈！（雷達飛彈與機砲不受影響）', 'warn', 5); }
    }

    // 召喚猛禽群：出現在玩家前方，朝玩家衝過來
    summon(w, P, enraged) {
      const ac = this.ac;
      w.sound('screech', { pos: ac.pos.clone() });
      w.sound('screech', { pos: ac.pos.clone() });
      w.shake = Math.max(w.shake || 0, 0.6);
      if (!w.birds || !P.alive) return;
      const f = flatFwd(P), rt = new Vec3(-f.z, 0, f.x);
      const n = enraged ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const c = P.pos.clone().addScaled(f, rand(1500, 2400)).addScaled(rt, (i - (n - 1) / 2) * 260 + rand(-60, 60));
        c.y = Math.max(P.pos.y + rand(-60, 60), FL.terrain.surface(c.x, c.z) + 60);
        w.birds.spawnFlock('raptor', c, { attack: true, life: 30, R: 60 });
      }
      w.msg('巨鷹王發出尖嘯，召喚猛禽群！小心前方！', 'alert', 4);
    }
  }

  function active(world) { return world.aircraft.some(a => a.isEagle && a.alive); }
  function spawn(world) {
    const P = world.player;
    if (!P || active(world)) return null;
    const f = flatFwd(P), a = rand(-0.7, 0.7);
    const dir = new Vec3(f.x * Math.cos(a) - f.z * Math.sin(a), 0, f.x * Math.sin(a) + f.z * Math.cos(a));
    const pos = P.pos.clone().addScaled(dir, 4800);
    pos.y = Math.max(P.pos.y + 700, FL.terrain.surface(pos.x, pos.z) + 500);
    const e = new Eagle();
    e.place(pos, hdgTo(pos, P.pos), 0, 0, 120);
    world.aircraft.push(e);
    world.ai.set(e, new EaglePilot(e, world));
    if (world.birds) {
      world.birds.nextEagle = Infinity;
      for (const b of world.birds.all()) { b.fleeDir = Vec3.sub(b.pos, e.pos).normalize(); b.fleeT = rand(3, 5); }
    }
    const brg = String(Math.round(((hdgTo(P.pos, pos) * 180 / Math.PI) + 360) % 360)).padStart(3, '0');
    world.msg('天空傳來震耳的鷹嘯……巨鷹王現身！（方位 ' + brg + '）', 'alert', 6);
    world.sound('screech', { pos: pos.clone() });
    world.sound('roar', { pos: pos.clone() });
    return e;
  }

  FL.Eagle = Eagle;
  FL.eagle = { Eagle, EaglePilot, spawn, active, AGAIN };
})(window.FL);
