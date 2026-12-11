'use strict';
/*
 * 彩蛋：乘著雪橇的聖誕老人
 *  - 出現時機：12 月的自由飛行與無盡生存；或在選單連點 FLYLILY 標誌 5 下（或打字 hohoho）開啟「聖誕模式」後所有空戰任務都會出現
 *  - 行為：魔法飛行（不受氣動限制但有轉彎率上限）、被飛彈追時急轉並丟禮物誘餌、靠近時丟雪球
 *  - 擊落：彩色紙花與禮物散落
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand, approach } = FL;

  FL.AIRCRAFT_TYPES.SLEIGH = {
    name: '聖誕老人的雪橇', mesh: 'sleigh', short: 'SANTA', meshScale: 1.4,
    empty: 600, fuelMax: 1, S: 10, span: 3, len: 12,
    thrMil: 0, thrAB: 0, idle: 0, sfcMil: 0, sfcAB: 0,
    clA: 0.07, clMax: 1.2, aStall: 30, aLimit: 25, aNeg: -10, cd0: 0.05, k: 0.1, cdGear: 0, cdBrake: 0, clFlap: 0,
    gMax: 6, gMin: -2, rollMax: 120, pitchMax: 30, yawMax: 30,
    gearH: 1.0, belly: 0.5, tailStrike: 20,
    eye: [0, 2.2, 1.7], engines: [], flameR: 0, flameL: 0,
    radius: 7, irSig: 0.8, rcs: 0.5,
    gun: { name: '雪球', rate: 3, mv: 170, rounds: 0, dmg: 3, pos: [0, 2.2, 1.6], disp: 0.02, mass: 0 },
    stations: { tip: [], wing: [] }
  };

  /* ---------- 模型 ---------- */
  function mesh() {
    const mb = new FL.models.MeshBuilder();
    const RED = [0.80, 0.08, 0.07, 0.35], GOLD = [0.95, 0.72, 0.20, 0.9], WHITE = [0.96, 0.96, 0.96, 0.1];
    const SKIN = [0.95, 0.74, 0.62, 0.1], BROWN = [0.52, 0.34, 0.19, 0.15], DARK = [0.28, 0.18, 0.10, 0.1];
    const ANTLER = [0.80, 0.70, 0.52, 0.1], BLACK = [0.08, 0.08, 0.08, 0.3], SACK = [0.50, 0.32, 0.18, 0.1];
    const P = (x, y, z) => new Vec3(x, y, z);
    // 繞 x 軸旋轉的方塊
    function obox(cx, cy, cz, hx, hy, hz, rx, col) {
      const c = Math.cos(rx), s = Math.sin(rx);
      const v = (x, y, z) => P(cx + x, cy + y * c - z * s, cz + y * s + z * c);
      const a = [v(-hx, -hy, -hz), v(hx, -hy, -hz), v(hx, hy, -hz), v(-hx, hy, -hz), v(-hx, -hy, hz), v(hx, -hy, hz), v(hx, hy, hz), v(-hx, hy, hz)];
      const f = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
      for (const q of f) mb.quad(a[q[0]], a[q[1]], a[q[2]], a[q[3]], col);
    }
    const box = (cx, cy, cz, hx, hy, hz, col) => obox(cx, cy, cz, hx, hy, hz, 0, col);
    function sphere(cx, cy, cz, r, col) {
      const secs = [];
      for (let i = 0; i <= 6; i++) { const t = -1 + i / 3; const w = r * Math.sqrt(Math.max(0, 1 - t * t)); secs.push([cz + t * r, Math.max(w, 0.001), Math.max(w, 0.001), cy, cx]); }
      mb.loft(secs, 8, () => col);
    }
    function cone(bx, by, bz, r, tx, ty, tz, col) {
      const n = 10, tip = P(tx, ty, tz);
      for (let i = 0; i < n; i++) {
        const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
        mb.tri(P(bx + Math.cos(a0) * r, by, bz + Math.sin(a0) * r), P(bx + Math.cos(a1) * r, by, bz + Math.sin(a1) * r), tip, col);
      }
    }
    // 雪橇
    box(0, 0.85, 1.4, 0.8, 0.45, 1.3, RED);
    obox(0, 1.2, 0.05, 0.8, 0.5, 0.12, -0.5, RED);
    box(0.8, 1.32, 1.4, 0.06, 0.05, 1.3, GOLD); box(-0.8, 1.32, 1.4, 0.06, 0.05, 1.3, GOLD);
    box(0, 0.62, 0.12, 0.82, 0.05, 0.05, GOLD);
    box(0, 1.6, 2.6, 0.8, 0.35, 0.12, RED);
    box(0, 1.97, 2.6, 0.82, 0.05, 0.14, GOLD);
    for (const x of [-0.65, 0.65]) {
      box(x, 0.12, 1.3, 0.05, 0.05, 1.7, GOLD);
      obox(x, 0.38, -0.55, 0.05, 0.05, 0.32, -1.0, GOLD);
      box(x, 0.27, 0.6, 0.04, 0.15, 0.04, GOLD); box(x, 0.27, 2.2, 0.04, 0.15, 0.04, GOLD);
    }
    // 聖誕老人
    box(0, 1.55, 1.8, 0.42, 0.42, 0.32, RED);
    box(0, 1.22, 1.8, 0.44, 0.06, 0.34, BLACK);
    box(0, 1.22, 1.45, 0.1, 0.07, 0.02, GOLD);
    box(0, 1.92, 1.8, 0.44, 0.05, 0.34, WHITE);
    sphere(0, 2.2, 1.72, 0.22, SKIN);
    obox(0, 2.02, 1.52, 0.2, 0.2, 0.08, 0.15, WHITE);
    box(0, 2.38, 1.72, 0.25, 0.05, 0.25, WHITE);
    cone(0, 2.4, 1.74, 0.23, 0, 2.82, 1.98, RED);
    sphere(0, 2.82, 1.98, 0.08, WHITE);
    for (const x of [-0.42, 0.42]) {
      obox(x, 1.62, 1.45, 0.1, 0.1, 0.3, 0.5, RED);
      box(x, 1.48, 1.18, 0.09, 0.09, 0.08, BLACK);
    }
    // 禮物袋
    sphere(0, 1.45, 3.2, 0.62, SACK);
    box(0.18, 2.0, 3.1, 0.16, 0.14, 0.16, [0.15, 0.55, 0.25, 0.3]);
    box(-0.2, 1.98, 3.3, 0.14, 0.14, 0.14, [0.2, 0.35, 0.85, 0.3]);
    box(0, 2.08, 3.25, 0.03, 0.18, 0.17, GOLD);
    // 馴鹿 × 4
    function deer(x, z, phase) {
      box(x, 1.15, z, 0.22, 0.25, 0.62, BROWN);
      box(x, 1.02, z - 0.35, 0.18, 0.12, 0.25, [0.80, 0.70, 0.55, 0.1]);
      obox(x, 1.48, z - 0.62, 0.1, 0.26, 0.1, -0.55, BROWN);
      box(x, 1.74, z - 0.86, 0.1, 0.11, 0.2, BROWN);
      box(x, 1.7, z - 1.07, 0.06, 0.06, 0.04, DARK);
      for (const sx of [-1, 1]) {
        obox(x + sx * 0.08, 2.0, z - 0.76, 0.025, 0.19, 0.025, -0.35, ANTLER);
        obox(x + sx * 0.1, 2.08, z - 0.9, 0.02, 0.1, 0.02, -1.0, ANTLER);
        obox(x + sx * 0.12, 0.72, z - 0.5, 0.05, 0.3, 0.05, -0.6 + phase, DARK);
        obox(x + sx * 0.12, 0.72, z + 0.48, 0.05, 0.3, 0.05, 0.75 - phase, DARK);
      }
      box(x, 1.32, z + 0.64, 0.06, 0.06, 0.05, WHITE);
      box(x, 1.2, z - 0.2, 0.235, 0.04, 0.05, [0.55, 0.08, 0.06, 0.3]);
      box(x, 1.15, z - 0.2, 0.06, 0.06, 0.06, GOLD);
    }
    deer(0.55, -2.4, 0); deer(-0.55, -2.4, 0.3); deer(0.55, -4.5, 0.2); deer(-0.55, -4.5, 0.5);
    // 韁繩
    for (const x of [-0.55, 0.55]) {
      box(x, 1.1, -1.1, 0.02, 0.02, 0.75, DARK);
      box(x, 1.1, -3.45, 0.02, 0.02, 0.45, DARK);
    }
    box(0, 1.55, -0.55, 0.42, 0.015, 0.015, DARK);
    return mb.build();
  }

  /* ---------- 魔法飛行 ---------- */
  class SantaSleigh extends FL.Aircraft {
    constructor(opts) {
      super('SLEIGH', Object.assign({ side: 'red', callsign: 'SANTA', flares: 0, chaff: 0 }, opts || {}));
      this.isSanta = true;
      this.easter = true;
      this.hp = 70;
      this.want = new Vec3(0, 0, -1);
      this.turnRate = 18 * DEG;
      this.speedT = 100;
      this.spd = 100;
      this.bank = 0;
      this.gunRounds = 0;
      this.loadout = [];
      this.radar = null;
    }
    place(pos, hdg, pitch, roll, speed) {
      super.place(pos, hdg, pitch, roll, speed, false);
      this.spd = speed; this.want = this.q.forward();
      this.eng.core = 0.6; this.eng.ab = 0;
    }
    draw(R, tint) {
      const bob = this.alive ? Math.sin(this.time * 2.1) * 0.16 : 0;
      const q = this.q.mul(Quat.axisAngle(new Vec3(0, 0, 1), this.alive ? Math.sin(this.time * 1.7) * 0.05 : 0));
      R.drawObject('sleigh', q, this.pos.clone().add(q.up().scale(bob)), this.t.meshScale, tint);
    }
    step(dt) {
      if (this.crashed) return;
      this.time += dt;
      const atm = FL.atmosphere(this.pos.y);
      if (!this.alive) {
        this.vel.y -= 9.8 * dt;
        this.vel.scale(Math.exp(-0.25 * dt));
        this.pos.addScaled(this.vel, dt);
        this.q.integrate(new Vec3(0.9, 0.4, 1.6), dt);
        if (this.pos.y < FL.terrain.surface(this.pos.x, this.pos.z) + 1) this.crash('雪橇墜落');
        this.updateData(atm, this.vel.len());
        return;
      }
      let cur = this.vel.lenSq() > 1 ? this.vel.clone().normalize() : this.q.forward();
      const want = this.want.clone().normalize();
      const ang = FL.angleBetween(cur, want), maxA = this.turnRate * dt;
      const h0 = Math.atan2(cur.x, -cur.z);
      let dir;
      if (ang <= maxA) dir = want;
      else {
        let ax = cur.cross(want);
        if (ax.lenSq() < 1e-9) ax = new Vec3(0, 1, 0);
        dir = Quat.axisAngle(ax.normalize(), maxA).rotate(cur);
      }
      // 地形保護：永遠離地至少 150 m
      const floor = FL.terrain.surface(this.pos.x, this.pos.z) + 150;
      if (this.pos.y < floor + 100 && dir.y < 0.15) { dir.y = 0.25; dir.normalize(); }
      this.spd = approach(this.spd, this.speedT, 0.9, dt);
      this.vel = dir.clone().scale(this.spd);
      this.pos.addScaled(this.vel, dt);
      if (this.pos.y < floor) this.pos.y = floor;
      const h1 = Math.atan2(dir.x, -dir.z);
      const hdgRate = FL.wrapPi(h1 - h0) / Math.max(dt, 1e-4);
      this.bank = approach(this.bank, clamp(hdgRate * 1.6, -1.1, 1.1), 3, dt);
      this.q = Quat.fromEuler(h1, Math.asin(clamp(dir.y, -1, 1)), this.bank);
      this.nz = 1;
      this.updateData(atm, this.spd);
    }
  }

  /* ---------- 聖誕老人的「AI」 ---------- */
  class SantaPilot {
    constructor(ac, home) {
      this.ac = ac;
      this.home = home.clone();
      this.t = 0; this.lastGift = -9; this.lastSnow = -9; this.evadeT = -9; this.jinkT = -9;
      this.wp = null; this.spotted = false; this.hohoT = -99; this.ac.radar = null;
    }
    update(dt, world) {
      const S = this.ac, P = world.player;
      if (!S.alive) return;
      this.t += dt;
      const hostileP = P && P.side !== S.side;
      const toP = P ? Vec3.sub(P.pos, S.pos) : null;
      const R = toP ? toP.len() : Infinity;
      if (!this.spotted && hostileP && R < 12000) {
        this.spotted = true;
        world.msg('雷達接觸：低速不明目標……等等，那是一台雪橇？！', 'warn', 6);
      }
      const threat = world.missiles.find(m => m.alive && m.target === S && m.pos.dist(S.pos) < 4500);
      const fwd = S.vel.clone().normalize();
      const behind = hostileP && P.alive && R < 1600 && fwd.dot(toP.clone().scale(1 / R)) < -0.4;
      if (threat) {
        // 魔法急轉 + 丟禮物誘餌
        S.turnRate = 80 * DEG; S.speedT = 155;
        if (this.t - this.evadeT > 1.1) {
          const los = Vec3.sub(threat.pos, S.pos).normalize();
          let side = los.cross(new Vec3(0, 1, 0)).normalize();
          if (Math.random() < 0.5) side.scale(-1);
          this.evadeDir = side.add(new Vec3(0, rand(-0.4, 0.6), 0)).normalize();
          this.evadeT = this.t;
        }
        S.want = this.evadeDir;
        if (this.t - this.lastGift > 0.6) { world.dispenseGift(S); this.lastGift = this.t; }
      } else if (behind) {
        S.turnRate = 50 * DEG; S.speedT = 130;
        if (this.t - this.jinkT > 1.4) {
          this.jinkDir = fwd.clone().add(new Vec3(rand(-1, 1), rand(-0.3, 0.6), rand(-1, 1))).normalize();
          this.jinkT = this.t;
        }
        S.want = this.jinkDir;
        if (this.t - this.lastGift > 1.3) { world.dispenseGift(S); this.lastGift = this.t; }
      } else {
        // 在基地附近悠閒繞圈送禮
        S.turnRate = 16 * DEG; S.speedT = 100;
        if (!this.wp || this.wp.dist(S.pos) < 700) {
          const a = rand(0, Math.PI * 2), d = rand(1500, 5000);
          this.wp = new Vec3(this.home.x + Math.cos(a) * d, rand(1600, 3200), this.home.z + Math.sin(a) * d);
          this.wp.y = Math.max(this.wp.y, FL.terrain.surface(this.wp.x, this.wp.z) + 600);
        }
        S.want = Vec3.sub(this.wp, S.pos).normalize();
      }
      // 雪球攻擊
      if (hostileP && P.alive && R < 750 && this.t - this.lastSnow > 0.3) {
        this.lastSnow = this.t;
        const tof = R / 190;
        const aim = Vec3.sub(P.pos.clone().addScaled(P.vel, tof), S.pos);
        aim.y += 0.5 * 9.8 * tof * tof;
        aim.normalize().add(new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(0.03)).normalize();
        const pos = S.toWorld(S.t.gun.pos);
        world.bullets.push({ pos, prev: pos.clone(), vel: S.vel.clone().addScaled(aim, 190), t: 0, owner: S, dmg: 3, snow: true, k: 0.0009 });
        if (this.t - this.hohoT > 14) {
          this.hohoT = this.t;
          world.msg('HO HO HO！聖誕老人在丟雪球！', 'alert', 4);
          world.sound('hoho');
        }
      }
    }
  }

  function festive() {
    try { if (localStorage.getItem('flylily-santa') === 'on') return true; } catch (e) { /* 忽略 */ }
    return false;
  }
  function isDecember() { return new Date().getMonth() === 11; }

  function spawn(world, near, ahead) {
    const P = world.player;
    let pos;
    if (P && ahead) {
      const h = P.data.hdg;
      pos = P.pos.clone().add(new Vec3(Math.sin(h) * ahead + rand(-1500, 1500), 0, -Math.cos(h) * ahead + rand(-1500, 1500)));
      pos.y = clamp(P.pos.y + rand(-300, 300), 1500, 4500);
    } else pos = near.clone();
    pos.y = Math.max(pos.y, FL.terrain.surface(pos.x, pos.z) + 700);
    const S = new SantaSleigh();
    S.place(pos, rand(0, Math.PI * 2), 0, 0, 100);
    world.aircraft.push(S);
    world.ai.set(S, new SantaPilot(S, pos));
    return S;
  }

  FL.santa = { mesh, spawn, festive, isDecember, SantaSleigh, SantaPilot };
})(window.FL);
