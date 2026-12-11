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

  /* ================= 模型工具 ================= */
  function MB() { return new FL.models.MeshBuilder(); }
  // 繞 y 軸旋轉的旋轉體；prof: [[r, y, col], ...]
  function lathe(mb, cx, cy, cz, prof, seg, colFn) {
    for (let k = 0; k < prof.length - 1; k++) {
      const [r0, y0] = prof[k], [r1, y1] = prof[k + 1];
      for (let i = 0; i < seg; i++) {
        const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
        const P = (r, y, a) => new Vec3(cx + Math.cos(a) * r, cy + y, cz + Math.sin(a) * r);
        const col = colFn ? colFn(k, i) : prof[k][2];
        mb.quad(P(r0, y0, a0), P(r0, y0, a1), P(r1, y1, a1), P(r1, y1, a0), col);
      }
    }
  }
  function obox(mb, cx, cy, cz, hx, hy, hz, rx, col, ry = 0) {
    const cxr = Math.cos(rx), sxr = Math.sin(rx), cyr = Math.cos(ry), syr = Math.sin(ry);
    const v = (x, y, z) => {
      const y1 = y * cxr - z * sxr, z1 = y * sxr + z * cxr;
      const x2 = x * cyr + z1 * syr, z2 = -x * syr + z1 * cyr;
      return new Vec3(cx + x2, cy + y1, cz + z2);
    };
    const a = [v(-hx, -hy, -hz), v(hx, -hy, -hz), v(hx, hy, -hz), v(-hx, hy, -hz), v(-hx, -hy, hz), v(hx, -hy, hz), v(hx, hy, hz), v(-hx, hy, hz)];
    for (const q of [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]]) mb.quad(a[q[0]], a[q[1]], a[q[2]], a[q[3]], col);
  }
  function sphere(mb, cx, cy, cz, r, col) {
    const prof = [];
    for (let i = 0; i <= 6; i++) { const t = Math.PI * i / 6; prof.push([Math.sin(t) * r, Math.cos(t) * r, col]); }
    lathe(mb, cx, cy, cz, prof, 10);
  }
  // 青天白日機徽（平放在 y 平面上）
  function roundel(mb, cx, cy, cz, r) {
    const B = [0.10, 0.22, 0.58, 0.3], W = [0.96, 0.96, 0.96, 0.3];
    const P = (x, y, z) => new Vec3(x, y, z);
    const disc = (y, rr, col) => {
      for (let i = 0; i < 24; i++) {
        const a0 = i / 24 * Math.PI * 2, a1 = (i + 1) / 24 * Math.PI * 2;
        mb.tri(P(cx, y, cz), P(cx + Math.cos(a0) * rr, y, cz + Math.sin(a0) * rr), P(cx + Math.cos(a1) * rr, y, cz + Math.sin(a1) * rr), col);
      }
    };
    disc(cy, r, B);
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2 - Math.PI / 2, w = Math.PI / 12;
      mb.tri(P(cx + Math.cos(a - w) * r * 0.45, cy + 0.004, cz + Math.sin(a - w) * r * 0.45),
        P(cx + Math.cos(a) * r * 0.84, cy + 0.004, cz + Math.sin(a) * r * 0.84),
        P(cx + Math.cos(a + w) * r * 0.45, cy + 0.004, cz + Math.sin(a + w) * r * 0.45), W);
    }
    disc(cy + 0.008, r * 0.48, B);
    disc(cy + 0.012, r * 0.4, W);
  }

  /* ---------- 外星飛碟 ---------- */
  function ufoMesh() {
    const mb = MB();
    const DOME = [0.45, 0.95, 0.85, 1.0], HULL = [0.78, 0.80, 0.84, 0.9], RIM = [0.32, 0.34, 0.38, 0.6], UNDER = [0.46, 0.48, 0.52, 0.4];
    lathe(mb, 0, 0, 0, [
      [0.001, 2.3, DOME], [1.6, 2.1, DOME], [2.7, 1.5, DOME], [3.2, 0.85, HULL], [6.0, 0.5, HULL], [9.0, 0.05, RIM],
      [8.6, -0.35, UNDER], [5.6, -0.9, UNDER], [2.6, -1.2, [0.3, 0.9, 0.6, 0.8]], [0.001, -1.25, UNDER]
    ], 24);
    return mb.build();
  }

  /* ---------- 噴射阿伯（原創角色） ---------- */
  function heroMesh() {
    const mb = MB();
    const SUIT = [0.95, 0.48, 0.10, 0.25], SKIN = [0.93, 0.74, 0.60, 0.1], CAP = [0.42, 0.26, 0.14, 0.4];
    const GOG = [0.10, 0.12, 0.14, 1.0], WHITE = [0.97, 0.97, 0.97, 0.1], BOOT = [0.12, 0.10, 0.09, 0.4];
    const PACK = [0.62, 0.64, 0.66, 0.9], DARK = [0.2, 0.2, 0.22, 0.6];
    obox(mb, 0, 0.05, 0, 0.23, 0.33, 0.15, 0, SUIT);
    obox(mb, 0, -0.25, 0, 0.24, 0.05, 0.16, 0, DARK);
    sphere(mb, 0, 0.55, -0.01, 0.15, SKIN);
    lathe(mb, 0, 0.6, -0.01, [[0.17, 0.0, CAP], [0.155, 0.07, CAP], [0.1, 0.13, CAP], [0.001, 0.16, CAP]], 10);
    obox(mb, 0, 0.57, -0.14, 0.13, 0.04, 0.03, 0, GOG);
    obox(mb, 0, 0.47, -0.15, 0.07, 0.02, 0.02, 0, WHITE);
    obox(mb, 0, 0.38, 0.12, 0.05, 0.03, 0.22, 0.35, WHITE);
    obox(mb, 0.03, 0.33, 0.42, 0.05, 0.02, 0.15, 0.1, WHITE, 0.3);
    for (const sx of [-1, 1]) {
      obox(mb, sx * 0.1, -0.55, 0.06, 0.08, 0.27, 0.08, 0.35, SUIT);
      obox(mb, sx * 0.1, -0.83, 0.18, 0.08, 0.06, 0.13, 0.35, BOOT);
      lathe(mb, sx * 0.13, -0.2, 0.25, [[0.09, 0.0, PACK], [0.1, 0.25, PACK], [0.1, 0.45, PACK], [0.05, 0.55, PACK]], 10);
      lathe(mb, sx * 0.13, -0.32, 0.25, [[0.07, 0.0, DARK], [0.09, 0.12, DARK]], 10);
    }
    obox(mb, 0.3, 0.32, -0.02, 0.06, 0.26, 0.06, 0.25, SUIT, 0);
    obox(mb, 0.36, 0.62, -0.06, 0.06, 0.06, 0.06, 0, SKIN);
    obox(mb, -0.3, -0.02, -0.08, 0.06, 0.24, 0.06, -0.5, SUIT);
    return mb.build();
  }

  /* ---------- 國軍機：F-16V（加機徽）與 IDF 經國號 ---------- */
  function f16rocMesh() {
    const base = FL.models.f16();
    const mb = MB();
    roundel(mb, 3.05, 0.085, 1.45, 0.52);
    roundel(mb, -3.05, 0.085, 1.45, 0.52);
    const extra = mb.build();
    const out = new Float32Array(base.length + extra.length);
    out.set(base); out.set(extra, base.length);
    return out;
  }
  function idfMesh() {
    const mb = new FL.models.MeshBuilder();
    const g1 = [0.56, 0.59, 0.63, 0.25], g2 = [0.46, 0.49, 0.53, 0.25], radome = [0.48, 0.49, 0.5, 0.35];
    const camo = (th) => (Math.cos(th) > 0.2 ? g2 : g1);
    mb.loft([
      [-7.2, 0.02, 0.02, 0.05], [-6.6, 0.2, 0.2, 0.06], [-5.8, 0.4, 0.42, 0.1], [-4.8, 0.55, 0.58, 0.14],
      [-3.6, 0.62, 0.66, 0.15], [-2.2, 0.72, 0.68, 0.08], [0.0, 0.85, 0.7, 0.05], [2.5, 0.85, 0.66, 0.05],
      [4.6, 0.8, 0.6, 0.05], [6.2, 0.7, 0.5, 0.05], [6.9, 0.66, 0.46, 0.05]
    ], 20, (th, z) => (z < -5.6 ? radome : camo(th)));
    mb.loft([[-4.9, 0.05, 0.05, 0.6], [-4.4, 0.3, 0.3, 0.68], [-3.6, 0.38, 0.42, 0.74], [-2.6, 0.36, 0.38, 0.7], [-1.6, 0.25, 0.22, 0.6], [-0.6, 0.1, 0.08, 0.52]],
      16, (th) => (Math.cos(th) > -0.2 ? [0.2, 0.18, 0.1, 1.0] : g2));
    FL.models.canopyFrame(mb, -4.35, 0.32, 0.34, 0.68);
    FL.models.canopyFrame(mb, -1.95, 0.30, 0.30, 0.65);
    for (const sx of [-1, 1]) {
      // 機身兩側進氣口
      mb.loft([[-3.0, 0.32, 0.42, -0.1, 0.95 * sx], [-1.5, 0.34, 0.45, -0.1, 0.98 * sx], [1.5, 0.3, 0.4, -0.05, 0.85 * sx], [3.0, 0.2, 0.3, 0, 0.7 * sx]],
        10, () => g1, { square: true });
      mb.loft([[-3.02, 0.29, 0.39, -0.1, 0.95 * sx], [-2.8, 0.29, 0.39, -0.1, 0.95 * sx]], 10, () => [0.05, 0.05, 0.05, 0.1], { square: true });
      mb.loft([[-3.08, 0.34, 0.44, -0.1, 0.95 * sx], [-3.0, 0.32, 0.42, -0.1, 0.95 * sx]], 10, () => [0.72, 0.74, 0.76, 0.7], { square: true });
      mb.loft([[6.8, 0.36, 0.36, 0.0, 0.42 * sx], [7.4, 0.32, 0.32, 0.0, 0.42 * sx]], 14,
        FL.models.petals(14, [0.38, 0.35, 0.32, 0.65], [0.25, 0.23, 0.21, 0.5]),
        { capEnd: true, capColor: [0.16, 0.07, 0.05, 0.2] });
    }
    mb.wing({ x: 0.8, y: 0.0, z: -1.2, c: 4.0 }, { x: 4.5, y: -0.05, z: 1.7, c: 1.1 }, 0.045, g2, true, g1);
    mb.wing({ x: 0.6, y: 0.08, z: -4.0, c: 3.0 }, { x: 0.95, y: 0.04, z: -1.2, c: 0.6 }, 0.03, g2, true, g1);
    mb.wing({ x: 0.75, y: 0.0, z: 4.4, c: 2.4 }, { x: 2.9, y: -0.2, z: 6.1, c: 0.9 }, 0.05, g2, true, g1);
    mb.wing({ x: 0.0, y: 0.6, z: 2.6, c: 3.6 }, { x: 0.0, y: 3.9, z: 5.4, c: 1.3 }, 0.05, g2, false);
    roundel(mb, 2.75, 0.07, 1.25, 0.48);
    roundel(mb, -2.75, 0.07, 1.25, 0.48);
    FL.models.navLights(mb, 4.55, -0.03, 2.55, 0.05, 6.95);
    return mb.build();
  }

  /* ---------- 降落傘 ---------- */
  function chuteMesh() {
    const mb = MB();
    const O = [0.95, 0.45, 0.1, 0.1], Wt = [0.96, 0.96, 0.94, 0.1], LINE = [0.2, 0.2, 0.2, 0.1], SUIT = [0.38, 0.42, 0.3, 0.2];
    lathe(mb, 0, 0, 0, [[0.3, 7.0], [1.8, 6.7], [3.0, 6.0], [3.7, 5.0], [3.9, 4.6]], 12, (k, i) => (i % 2 ? O : Wt));
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      const x = Math.cos(a) * 3.8, z = Math.sin(a) * 3.8;
      const len = Math.hypot(x, 4.2, z);
      const mid = new Vec3(x / 2, 2.55, z / 2);
      const q = Quat.lookRotation(new Vec3(x, 4.2, z).normalize(), new Vec3(0, 0, 1));
      const hx = 0.02, hz = len / 2;
      const c = [[-hx, -hx, -hz], [hx, -hx, -hz], [hx, hx, -hz], [-hx, hx, -hz], [-hx, -hx, hz], [hx, -hx, hz], [hx, hx, hz], [-hx, hx, hz]]
        .map(([a1, b1, c1]) => q.rotate(new Vec3(a1, b1, c1)).add(mid));
      for (const f of [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2]]) mb.quad(c[f[0]], c[f[1]], c[f[2]], c[f[3]], LINE);
    }
    obox(mb, 0, 0.0, 0, 0.22, 0.45, 0.15, 0, SUIT);
    sphere(mb, 0, 0.6, 0, 0.16, [0.9, 0.9, 0.9, 0.6]);
    return mb.build();
  }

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

  FL.eggs = { ufoMesh, heroMesh, f16rocMesh, idfMesh, chuteMesh, hook, mode, setMode, spawnUFO, spawnHero, spawnROC, updateChutes,
    geo: { MB, lathe, obox, sphere } };
})(window.FL);
