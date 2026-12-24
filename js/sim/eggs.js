'use strict';
/*
 * 更多彩蛋與友軍：
 *  - 外星飛碟（UFO）：無視物理的瞬間加速、護盾、干擾 HUD，最後垂直離開
 *  - 噴射阿伯（原創角色）：背著噴射背包的阿伯，飛來和你編隊，會幫你打掉來襲飛彈
 *  - 國軍巡邏機（F-16V、IDF 經國號）：在基地附近巡邏，隨機發生機械故障墜毀，飛行員一定安全跳傘
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand, approach } = FL;
  const T = FL.AIRCRAFT_TYPES;

  /* ================= 機型資料 ================= */
  const KINE = { thrMil: 0, thrAB: 0, idle: 0, sfcMil: 0, sfcAB: 0, clA: 0.07, clMax: 1.2, aStall: 30, aLimit: 25, aNeg: -10,
    cd0: 0.05, k: 0.1, cdGear: 0, cdBrake: 0, clFlap: 0, gMax: 9, gMin: -3, rollMax: 200, pitchMax: 30, yawMax: 30,
    gearH: 1, belly: 1, tailStrike: 20, flameR: 0, flameL: 0, fuelMax: 1, S: 10, stations: { tip: [], wing: [] } };
  T.UFO = Object.assign({}, KINE, { name: '不明飛行物', mesh: 'ufo', short: 'UFO', empty: 9000, span: 18, len: 18, eye: [0, 2, 0], engines: [],
    radius: 11, irSig: 0.35, rcs: 0.05, gun: { name: '外星光束', rate: 0, mv: 0, rounds: 0, dmg: 0, pos: [0, 0, 0], disp: 0, mass: 0 } });
  T.HERO = Object.assign({}, KINE, { name: '噴射阿伯', mesh: 'hero', short: '阿伯', meshScale: 2.4, empty: 90, span: 1.2, len: 2, eye: [0, 0.6, 0],
    engines: [[0.13, -0.32, 0.25], [-0.13, -0.32, 0.25]], radius: 3, irSig: 0.6, rcs: 0.02,
    gun: { name: '拳頭', rate: 0, mv: 0, rounds: 0, dmg: 0, pos: [0, 0, 0], disp: 0, mass: 0 } });
  T.F16V = Object.assign({}, T.F16, { name: 'F-16V（國軍）', mesh: 'f16roc', short: 'F-16V' });
  T.IDF = Object.assign({}, T.F16, {
    name: 'F-CK-1 經國號', mesh: 'idf', short: 'IDF', empty: 6500, fuelMax: 2400, S: 24.2, span: 9.0,
    thrMil: 54000, thrAB: 84000, clA: 0.073, clMax: 1.6, gMax: 8, cd0: 0.019,
    eye: [0, 1.0, -4.0], engines: [[0.42, 0.0, 7.4], [-0.42, 0.0, 7.4]], flameR: 0.34, flameL: 3.6, radius: 5.5,
    stations: { tip: [[4.55, 0, 1.6], [-4.55, 0, 1.6]], wing: [[3.2, -0.35, 1.0], [-3.2, -0.35, 1.0]] }
  });

  /* ================= 無視物理的飛行體 ================= */
  class Kinematic extends FL.Aircraft {
    constructor(type, opts) {
      super(type, Object.assign({ flares: 0, chaff: 0 }, opts));
      this.easter = true; this.loadout = []; this.gunRounds = 0; this.radar = null;
      this.visualRoll = 0; this.visualPitch = 0; this.spin = 0;
    }
    place(pos, hdg, pitch, roll, speed) { super.place(pos, hdg, pitch, roll, speed, false); this.eng.core = 0.6; this.eng.ab = 0; }
    // 子類別設定 this.vel；這裡積分並處理墜落
    integrate(dt) {
      const atm = FL.atmosphere(this.pos.y);
      if (!this.alive) {
        this.vel.y -= 9.8 * dt; this.vel.scale(Math.exp(-0.2 * dt));
        this.pos.addScaled(this.vel, dt);
        this.q.integrate(new Vec3(1.2, 0.5, 2.0), dt);
        if (this.pos.y < FL.terrain.surface(this.pos.x, this.pos.z) + 1) this.crash(this.t.name + '墜落');
        this.updateData(atm, this.vel.len());
        return false;
      }
      const floor = FL.terrain.surface(this.pos.x, this.pos.z) + 80;
      this.pos.addScaled(this.vel, dt);
      if (this.pos.y < floor) { this.pos.y = floor; if (this.vel.y < 0) this.vel.y = 0; }
      this.nz = 1;
      this.updateData(atm, this.vel.len());
      return true;
    }
  }

  class UFO extends Kinematic {
    constructor() { super('UFO', { side: 'alien', callsign: 'UFO' }); this.isUFO = true; this.hp = 100; this.shield = 60; }
    step(dt) {
      if (this.crashed) return;
      this.time += dt;
      if (!this.integrate(dt)) return;
      this.spin += dt * 2.2;
      const v = this.vel;
      const tiltX = clamp(-v.z * 0.0015, -0.35, 0.35), tiltZ = clamp(v.x * 0.0015, -0.35, 0.35);
      this.q = Quat.axisAngle(new Vec3(1, 0, 0), tiltX).mul(Quat.axisAngle(new Vec3(0, 0, 1), -tiltZ)).mul(Quat.axisAngle(new Vec3(0, 1, 0), this.spin));
    }
  }

  class UFOPilot {
    constructor(ac) { this.ac = ac; this.t = 0; this.state = 'approach'; this.stateT = 0; this.zapped = false; this.side = rand(0, 1) < 0.5 ? 1 : -1; }
    setState(s) { this.state = s; this.stateT = 0; }
    update(dt, world) {
      const U = this.ac, P = world.player;
      if (!U.alive) return;
      this.t += dt; this.stateT += dt;
      if (!P) return;
      const toP = Vec3.sub(P.pos, U.pos), R = toP.len();
      if (!this.seen && R < 15000) { this.seen = true; world.msg('雷達上出現一個以 3 馬赫移動、又突然靜止的目標……', 'warn', 6); }
      // 飛彈來襲：瞬間閃避
      const m = world.missiles.find(x => x.alive && x.target === U && x.pos.dist(U.pos) < 1500);
      if (m && this.state !== 'leave' && this.state !== 'dodge' && Math.random() < 0.85) {
        this.dodge = U.pos.clone().add(new Vec3(rand(-1, 1), rand(-0.2, 0.6), rand(-1, 1)).normalize().scale(rand(2500, 4500)));
        this.setState('dodge');
        if (!this.dodgeMsg) { this.dodgeMsg = true; world.msg('UFO 以不可能的加速度閃開了飛彈！', 'warn', 4); }
      }
      if (U.hp < 45 && this.state !== 'leave') { this.setState('leave'); world.msg('UFO 受損，正在撤離……', 'ok', 4); }
      if (this.t > 110 && this.state !== 'leave') { this.setState('leave'); world.msg('UFO 以 6 馬赫垂直離開，消失在雷達上', 'warn', 6); }
      const fwd = P.vel.lenSq() > 1 ? P.vel.clone().normalize() : P.q.forward();
      const right = fwd.cross(new Vec3(0, 1, 0)).normalize();
      let target, maxV = 700, k = 1.6;
      switch (this.state) {
        case 'approach':
          target = P.pos.clone().addScaled(right, 260 * this.side).addScaled(fwd, 60).add(new Vec3(0, 70, 0));
          if (target.dist(U.pos) < 150) this.setState('observe');
          break;
        case 'observe':
          target = P.pos.clone().addScaled(right, 240 * this.side).addScaled(fwd, 40 * Math.sin(this.stateT * 0.7)).add(new Vec3(0, 60 + 30 * Math.sin(this.stateT), 0));
          if (!this.zapped && this.stateT > 4) {
            this.zapped = true;
            world.hudGlitchUntil = world.time + 2.8;
            world.msg('一道光束掃過座艙——HUD 受到不明干擾！', 'alert', 4);
            world.sound('glitch');
          }
          if (this.stateT > rand(9, 13)) {
            this.dart = U.pos.clone().add(new Vec3(rand(-1, 1), rand(-0.1, 0.4), rand(-1, 1)).normalize().scale(rand(3000, 6000)));
            this.setState('dart');
          }
          break;
        case 'dart': case 'dodge':
          target = this.state === 'dart' ? this.dart : this.dodge; maxV = 1700; k = 3;
          if (target.dist(U.pos) < 200 || this.stateT > 6) { this.side *= -1; this.setState('approach'); }
          break;
        case 'leave':
          U.vel.y = Math.min(U.vel.y + 900 * dt, 2500); U.vel.x *= 0.98; U.vel.z *= 0.98;
          if (U.pos.y > 30000) { U.crashed = true; U.alive = false; const i = world.aircraft.indexOf(U); if (i >= 0) world.aircraft.splice(i, 1); world.ai.delete(U); }
          return;
      }
      // 臨界阻尼的「瞬移」：直接設定速度
      const d = Vec3.sub(target, U.pos);
      const want = P.vel.clone().scale(this.state === 'observe' || this.state === 'approach' ? 1 : 0).addScaled(d, k);
      const wl = want.len();
      if (wl > maxV) want.scale(maxV / wl);
      U.vel = Vec3.lerp(U.vel, want, 1 - Math.exp(-6 * dt));
      void R;
    }
  }

  class Hero extends Kinematic {
    constructor() { super('HERO', { side: 'blue', callsign: '噴射阿伯' }); this.isHero = true; this.invulnerable = true; this.rollT = 0; }
    step(dt) {
      if (this.crashed) return;
      this.time += dt;
      if (!this.integrate(dt)) return;
      const v = this.vel, sp = v.len();
      const hdg = sp > 5 ? Math.atan2(v.x, -v.z) : this.data.hdg;
      this.visualRoll = this.rollT > 0 ? this.visualRoll + dt * 7 : approach(this.visualRoll, 0, 3, dt);
      if (this.rollT > 0) this.rollT -= dt;
      this.q = Quat.fromEuler(hdg, -0.55, this.visualRoll);
      this.eng.ab = clamp(sp / 400, 0.2, 1);
    }
  }

  class HeroPilot {
    constructor(ac) { this.ac = ac; this.t = 0; this.state = 'join'; this.cool = 0; this.nextRoll = 18; }
    update(dt, world) {
      const H = this.ac, P = world.player;
      if (!P) return;
      this.t += dt; this.cool -= dt;
      const fwd = P.vel.lenSq() > 1 ? P.vel.clone().normalize() : P.q.forward();
      const right = fwd.cross(new Vec3(0, 1, 0)).normalize();
      let target = P.pos.clone().addScaled(right, -38).addScaled(fwd, 6).add(new Vec3(0, 4, 0));
      let maxV = 900, k = 1.8;
      if (this.state === 'join' && target.dist(H.pos) < 80) {
        this.state = 'form';
        world.msg('左翼外面那是……一個人？！背著噴射背包的阿伯正在向你揮手', 'ok', 6);
        if (FL.hangar) FL.hangar.discover('hero', world);
        world.sound('whoosh');
      }
      // 來襲飛彈：攔截
      if (this.state !== 'leave' && this.cool <= 0) {
        const m = world.missiles.find(x => x.alive && x.target === P && x.owner !== P && x.pos.dist(P.pos) < 3500);
        if (m) { this.intercept = m; this.state = 'intercept'; }
      }
      if (this.state === 'intercept') {
        const m = this.intercept;
        if (!m || !m.alive || m.target !== P) { this.state = 'form'; }
        else {
          target = m.pos.clone().addScaled(m.vel, 0.15); maxV = 1600; k = 4;
          if (m.pos.dist(H.pos) < 25) {
            if (Math.random() < 0.75) {
              m.alive = false;
              world.fx.explosion(m.pos, null, 0.4);
              world.sound('boom', { pos: m.pos.clone(), size: 0.5 });
              world.msg('噴射阿伯一拳打爆了來襲的 ' + m.type + '！', 'ok', 4);
            } else world.msg('阿伯撲空了！快丟熱焰彈！', 'warn', 3);
            this.cool = 12; this.state = 'form';
          }
        }
      }
      if (this.state === 'form' && this.t > this.nextRoll) { H.rollT = 0.9; this.nextRoll = this.t + rand(15, 25); }
      if (this.t > 150 && this.state !== 'leave') { this.state = 'leave'; world.msg('阿伯：「要去接孫子放學了，掰掰！」', 'dim', 5); }
      if (this.state === 'leave') {
        target = H.pos.clone().addScaled(fwd, 3000).add(new Vec3(0, 2000, 0)); maxV = 1200;
        if (this.t > 175) { const i = world.aircraft.indexOf(H); if (i >= 0) world.aircraft.splice(i, 1); world.ai.delete(H); H.crashed = true; return; }
      }
      const d = Vec3.sub(target, H.pos);
      const want = (this.state === 'form' || this.state === 'join' ? P.vel.clone() : new Vec3()).addScaled(d, k);
      const wl = want.len();
      if (wl > maxV) want.scale(maxV / wl);
      H.vel = Vec3.lerp(H.vel, want, 1 - Math.exp(-4 * dt));
    }
  }

  /* ================= 國軍巡邏機（會自己墜毀） ================= */
  const FAILURES = [
    ['發動機熄火！嘗試空中重新啟動……', '重新啟動失敗'],
    ['鳥擊！發動機起火', '火勢無法控制'],
    ['液壓系統失效，操縱困難', '飛機失控'],
    ['發電機故障，儀表全黑', '無法維持飛行'],
    ['（無線電一陣雜訊）', '原因不明，調查中']
  ];
  let rocN = 0;
  function spawnROC(world, near) {
    const type = (rocN % 2 === 0) ? 'F16V' : 'IDF';
    const n = ++rocN;
    const ac = new FL.Aircraft(type, { side: 'blue', callsign: '國軍 ' + T[type].short + '（巡邏 ' + n + '）' });
    FL.missionUtil.loadout(ac, [['AIM-9X', 'tip'], ['AIM-9X', 'tip']]);
    const a = rand(0, Math.PI * 2);
    const pos = (near || new Vec3(0, 0, 0)).clone().add(new Vec3(Math.cos(a) * rand(2500, 6000), 0, Math.sin(a) * rand(2500, 6000)));
    pos.y = Math.max(FL.terrain.surface(pos.x, pos.z) + 1200, rand(1500, 2800));
    ac.place(pos, rand(0, Math.PI * 2), 0, 0, 200);
    ac.ctl.throttle = 0.75; ac.eng.core = 0.9;
    ac.isROC = true;
    ac.fate = { t: rand(45, 150), stage: 0 };
    world.addAircraft(ac, 'veteran');
    world.ai.get(ac).patrolAlt = pos.y;
    return ac;
  }

  // 每個 ROC 機的命運：故障 → 跳傘 → 墜毀
  function updateROC(world, dt) {
    for (const ac of world.aircraft) {
      if (!ac.isROC || ac.crashed) continue;
      const f = ac.fate;
      if (!ac.alive && f.stage < 2) {
        // 被擊落或相撞：同樣立刻跳傘
        f.stage = 2;
        eject(world, ac);
        world.msg(ac.callsign + ' 被擊中——飛行員跳傘！', 'alert', 4);
        continue;
      }
      f.t -= dt;
      if (f.stage === 0 && f.t <= 0) {
        f.stage = 1; f.t = rand(5, 9);
        f.fail = FAILURES[Math.floor(Math.random() * FAILURES.length)];
        world.msg(ac.callsign + '：' + f.fail[0], 'warn', 5);
        world.ai.delete(ac);
        ac.fuel = 0; ac.hp = 35;
        ac.ctl.throttle = 0; ac.ctl.pitch = -0.05; ac.ctl.roll = rand(-0.15, 0.15);
      } else if (f.stage === 1) {
        ac.ctl.pitch = 0.05; ac.ctl.roll = clamp(ac.ctl.roll + rand(-0.05, 0.05), -0.4, 0.4);
        if (f.t <= 0 || ac.data.agl < 600) {
          f.stage = 2;
          eject(world, ac);
          world.msg(ac.callsign + '：' + f.fail[1] + '——跳傘！', 'alert', 5);
          ac.damage(1000, f.fail[1]);
        }
      }
    }
  }

  function eject(world, ac) {
    const pos = ac.toWorld([0, 1.5, -4.4]);
    world.chutes = world.chutes || [];
    world.chutes.push({ pos, vel: ac.vel.clone().scale(0.7).addScaled(ac.q.up(), 45), t: 0, phase: 'seat', hdg: rand(0, 6.28), name: ac.callsign });
    for (let i = 0; i < 10; i++) world.fx.burning(pos, ac.vel.clone().scale(0.5), false);
    world.sound('boom', { pos: pos.clone(), size: 0.3 });
  }

  function updateChutes(world, dt) {
    if (!world.chutes) return;
    for (let i = world.chutes.length - 1; i >= 0; i--) {
      const c = world.chutes[i];
      c.t += dt;
      const g = FL.terrain.surface(c.pos.x, c.pos.z);
      if (c.phase === 'seat') {
        c.vel.y -= 9.8 * dt; c.vel.scale(Math.exp(-0.6 * dt));
        world.fx.missileSmoke(c.pos, c.vel);
        if (c.t > 1.6) { c.phase = 'chute'; world.msg(c.name + ' 飛行員傘花正常', 'ok', 4); }
      } else if (c.phase === 'chute') {
        c.vel.x = approach(c.vel.x, world.weather.wind.x, 1.5, dt);
        c.vel.z = approach(c.vel.z, world.weather.wind.z, 1.5, dt);
        c.vel.y = approach(c.vel.y, -6, 2, dt);
        if (c.pos.y <= g + 0.5) {
          c.phase = 'landed'; c.vel.set(0, 0, 0);
          world.msg(c.name + ' 飛行員平安落地' + (FL.terrain.height(c.pos.x, c.pos.z) < 0 ? '（海上，救護直升機已出動）' : ''), 'ok', 5);
        }
      } else if (c.t > 120) { world.chutes.splice(i, 1); continue; }
      c.pos.addScaled(c.vel, dt);
      if (c.pos.y < g) c.pos.y = g;
    }
  }

  /* ================= 開關與出現規則 ================= */
  function mode(name) { try { return localStorage.getItem('flylily-' + name) === 'on'; } catch (e) { return false; } }
  function setMode(name, on) { try { localStorage.setItem('flylily-' + name, on ? 'on' : 'off'); } catch (e) { /* 忽略 */ } }

  function spawnUFO(world) {
    const P = world.player, h = P.data.hdg;
    const pos = P.pos.clone().add(new Vec3(Math.sin(h + 0.6) * 9000, 600, -Math.cos(h + 0.6) * 9000));
    pos.y = Math.max(pos.y, FL.terrain.surface(pos.x, pos.z) + 800);
    const U = new UFO(); U.place(pos, 0, 0, 0, 0);
    world.aircraft.push(U); world.ai.set(U, new UFOPilot(U));
    return U;
  }
  function spawnHero(world) {
    const P = world.player, h = P.data.hdg;
    const pos = P.pos.clone().add(new Vec3(-Math.sin(h) * 2500 - Math.cos(h) * 800, 300, Math.cos(h) * 2500 - Math.sin(h) * 800));
    const Hh = new Hero(); Hh.place(pos, h, 0, 0, 250);
    world.aircraft.push(Hh); world.ai.set(Hh, new HeroPilot(Hh));
    return Hh;
  }

  // 任務每步呼叫：mode = 'free' | 'survival' | 'other'
  function hook(world, M, dt, kind) {
    const E = M.eggs || (M.eggs = { t: 0, ufoRoll: Math.random(), heroRoll: Math.random(), rocT: 4 });
    E.t += dt;
    updateChutes(world, dt);
    updateROC(world, dt);
    const P = world.player;
    if (!P || !P.alive) return;
    // 國軍巡邏機：自由飛行保持 2 架、生存模式 1 架僚機
    if (kind === 'free' || kind === 'survival') {
      const want = kind === 'free' ? 2 : 1;
      const live = world.aircraft.filter(a => a.isROC && a.alive).length;
      if (live < want) {
        E.rocT -= dt;
        if (E.rocT <= 0) {
          const ac = spawnROC(world, kind === 'free' ? new Vec3(0, 0, 0) : P.pos);
          E.rocT = 35;
          if (E.t > 10) world.msg('基地再派一架 ' + ac.t.short + ' 升空巡邏', 'dim', 4);
        }
      }
    }
    if (!E.ufo && (mode('ufo') ? E.t > 30 : (kind === 'free' && E.t > 70 && E.ufoRoll < 0.3))) { E.ufo = true; spawnUFO(world); }
    if (!E.hero && (mode('hero') ? E.t > 15 : (kind === 'free' && E.t > 100 && E.heroRoll < 0.25))) { E.hero = true; spawnHero(world); }
  }

  FL.eggs = { hook, mode, setMode, spawnUFO, spawnHero, spawnROC, updateChutes };
})(window.FL);
