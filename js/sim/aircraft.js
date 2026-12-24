'use strict';
/*
 * 飛行模型
 *  - 平移：完整六自由度力學（升力、阻力、側力、推力、重力）以 120 Hz 積分
 *  - 轉動：模擬線傳飛控（FBW）：駕駛桿 = G 指令（F-16 式），含攻角限制器、G 限制器、
 *          繞速度向量滾轉、側滑歸零；舵面效能隨動壓下降
 *  - 發動機：轉速延遲、後燃器點火延遲、推力隨密度與馬赫數變化、真實油耗
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, lerp, smoothstep, approach, moveToward } = FL;
  const G = 9.80665;
  const MIL = 0.8; // 油門軍用推力檔位（之上為後燃器）

  const TYPES = {
    F16: {
      name: 'F-16C Block 50', mesh: 'f16', short: 'F-16C',
      empty: 8900, fuelMax: 3175, S: 27.87, span: 9.96,
      thrMil: 76300, thrAB: 129000, idle: 0.045,        // F110-GE-129
      sfcMil: 2.12e-5, sfcAB: 8.0e-5,                   // kg/(N·s)；全後燃器約 63,000 lb/h
      clA: 0.072, clMax: 1.62, aStall: 31, aLimit: 25.5, aNeg: -15,
      cd0: 0.0185, k: 0.135, cdGear: 0.022, cdBrake: 0.05, clFlap: 0.12,
      gMax: 9, gMin: -3, rollMax: 280, pitchMax: 34, yawMax: 25,
      gearH: 2.0, belly: 1.0, tailStrike: 14,
      eye: [0, 1.05, -4.55], engines: [[0, 0.05, 7.9]], flameR: 0.42, flameL: 4.2,
      radius: 6, irSig: 1.0, rcs: 1.2,
      gun: { name: 'M61A1 20mm', rate: 100, mv: 1030, rounds: 511, dmg: 9, pos: [-0.95, 0.35, -3.0], disp: 0.0016, mass: 0.26 },
      stations: {
        tip: [[4.92, 0.0, 1.5], [-4.92, 0.0, 1.5]],
        wing: [[3.85, -0.35, 1.2], [-3.85, -0.35, 1.2], [2.55, -0.45, 0.6], [-2.55, -0.45, 0.6], [1.6, -0.62, 0.3], [-1.6, -0.62, 0.3]]
      }
    },
    SU27: {
      name: 'Su-27 Flanker-B', mesh: 'su27', short: 'Su-27',
      empty: 16400, fuelMax: 5500, S: 62.0, span: 14.7,
      thrMil: 149000, thrAB: 245000, idle: 0.045,       // 2 × AL-31F
      sfcMil: 2.17e-5, sfcAB: 8.5e-5,
      clA: 0.074, clMax: 1.75, aStall: 33, aLimit: 27, aNeg: -15,
      cd0: 0.0150, k: 0.13, cdGear: 0.02, cdBrake: 0.045, clFlap: 0.12,
      gMax: 9, gMin: -3, rollMax: 230, pitchMax: 30, yawMax: 22,
      gearH: 2.3, belly: 1.2, tailStrike: 15,
      eye: [0, 1.45, -6.4], engines: [[-1.5, -0.2, 10.4], [1.5, -0.2, 10.4]], flameR: 0.5, flameL: 4.6,
      radius: 8, irSig: 1.45, rcs: 10, rwr: '27',
      gun: { name: 'GSh-30-1 30mm', rate: 25, mv: 860, rounds: 150, dmg: 22, pos: [1.25, 0.3, -5.2], disp: 0.0022, mass: 0.83 },
      stations: {
        tip: [[7.35, -0.15, 3.3], [-7.35, -0.15, 3.3]],
        wing: [[5.1, -0.45, 1.6], [-5.1, -0.45, 1.6], [3.4, -0.55, 0.4], [-3.4, -0.55, 0.4]]
      }
    },
    MIG29: {
      name: 'MiG-29A Fulcrum', mesh: 'mig29', short: 'MiG-29',
      empty: 11000, fuelMax: 3400, S: 38.0, span: 11.4,
      thrMil: 98800, thrAB: 162800, idle: 0.045,        // 2 × RD-33
      sfcMil: 2.2e-5, sfcAB: 8.5e-5,
      clA: 0.073, clMax: 1.70, aStall: 32, aLimit: 26, aNeg: -15,
      cd0: 0.0165, k: 0.13, cdGear: 0.02, cdBrake: 0.045, clFlap: 0.12,
      gMax: 9, gMin: -3, rollMax: 240, pitchMax: 32, yawMax: 24,
      gearH: 2.0, belly: 1.0, tailStrike: 15,
      eye: [0, 1.25, -5.0], engines: [[-1.25, -0.18, 8.2], [1.25, -0.18, 8.2]], flameR: 0.44, flameL: 4.2,
      radius: 7, irSig: 1.25, rcs: 5, rwr: '29',
      gun: { name: 'GSh-30-1 30mm', rate: 25, mv: 860, rounds: 150, dmg: 22, pos: [1.1, 0.3, -4.2], disp: 0.0022, mass: 0.83 },
      stations: {
        tip: [[5.5, -0.25, 2.2], [-5.5, -0.25, 2.2]],
        wing: [[4.0, -0.45, 1.0], [-4.0, -0.45, 1.0], [2.8, -0.5, 0.3], [-2.8, -0.5, 0.3]]
      }
    },
    // 1970 年代的輕型攔截機：三角翼、推力小、誘導阻力大（轉彎掉速快）
    MIG21: {
      name: 'MiG-21bis 魚窩', mesh: 'mig21', short: 'MiG-21', rwr: '21',
      empty: 5460, fuelMax: 2280, S: 23.0, span: 7.15,
      thrMil: 40200, thrAB: 69600, idle: 0.05,
      sfcMil: 2.6e-5, sfcAB: 9.5e-5,
      clA: 0.06, clMax: 1.35, aStall: 28, aLimit: 22, aNeg: -12,
      cd0: 0.0205, k: 0.19, cdGear: 0.02, cdBrake: 0.04, clFlap: 0.1,
      gMax: 8.5, gMin: -3, rollMax: 200, pitchMax: 26, yawMax: 20,
      gearH: 1.9, belly: 0.9, tailStrike: 15,
      eye: [0, 1.0, -3.4], engines: [[0, 0, 7.2]], flameR: 0.42, flameL: 3.8,
      radius: 6, irSig: 1.0, rcs: 3,
      gun: { name: 'GSh-23L 23mm', rate: 57, mv: 715, rounds: 200, dmg: 12, pos: [0, -0.7, -2.5], disp: 0.0024, mass: 0.32 },
      stations: { tip: [[2.75, -0.35, 1.6], [-2.75, -0.35, 1.6]], wing: [[1.75, -0.45, 0.6], [-1.75, -0.45, 0.6]] }
    },
    // 無尾三角翼：翼面積大、瞬間轉彎很猛，但展弦比小、誘導阻力大（大攻角轉彎掉速快）
    M2000: {
      name: '幻象 2000-5', mesh: 'm2000', short: 'M2000', rwr: 'M2',
      empty: 7500, fuelMax: 3160, S: 41.0, span: 9.13,
      thrMil: 64300, thrAB: 95100, idle: 0.05,          // SNECMA M53-P2
      sfcMil: 2.5e-5, sfcAB: 5.9e-5,
      clA: 0.052, clMax: 1.28, aStall: 34, aLimit: 27, aNeg: -13,
      cd0: 0.0115, k: 0.25, cdGear: 0.02, cdBrake: 0.045, clFlap: 0.06,
      gMax: 9, gMin: -3.2, rollMax: 270, pitchMax: 34, yawMax: 22,
      gearH: 2.02, belly: 0.95, tailStrike: 13,
      eye: [0, 0.95, -3.95], engines: [[0, 0, 7.1]], flameR: 0.44, flameL: 4.0,
      radius: 6, irSig: 1.0, rcs: 2,
      gun: { name: 'DEFA 554 30mm ×2', rate: 60, mv: 820, rounds: 250, dmg: 20, pos: [0.56, -0.50, -3.0], disp: 0.0022, mass: 0.53 },
      stations: {
        tip: [[3.5, -0.50, 3.0], [-3.5, -0.50, 3.0]],
        wing: [[2.55, -0.56, 2.0], [-2.55, -0.56, 2.0], [1.6, -0.63, 0.9], [-1.6, -0.63, 0.9]]
      }
    },
    // 平直翼攻擊機：兩具高旁通比渦扇（沒有後燃器、速度一快推力就掉）、機鼻 30mm 七管機砲
    A10: {
      name: 'A-10C 雷霆二式', mesh: 'a10', short: 'A-10C', rwr: 'A',
      empty: 11320, fuelMax: 4850, S: 47.0, span: 17.53,
      thrMil: 80600, thrAB: 80600, idle: 0.06, noAB: true, byp: 1.15,  // 2 × TF34-GE-100A
      sfcMil: 1.05e-5, sfcAB: 1.05e-5,
      clA: 0.105, clMax: 1.60, aStall: 18, aLimit: 13, aNeg: -8,
      cd0: 0.042, k: 0.052, cdGear: 0.02, cdBrake: 0.07, clFlap: 0.32,
      gMax: 7.3, gMin: -3, rollMax: 115, pitchMax: 22, yawMax: 18,
      gearH: 2.36, belly: 0.78, tailStrike: 13,
      eye: [0, 1.05, -4.9], engines: [[-1.48, 1.02, 5.8], [1.48, 1.02, 5.8]], flameR: 0, flameL: 0,
      radius: 8, irSig: 0.55, rcs: 12,
      gun: { name: 'GAU-8/A 30mm', rate: 65, mv: 1010, rounds: 1174, dmg: 24, pos: [-0.07, -0.47, -8.3], disp: 0.0021, mass: 0.39 },
      stations: {
        tip: [[6.6, -0.44, 0.2], [-6.6, -0.44, 0.2]],
        wing: [[5.4, -0.60, 0.2], [-5.4, -0.60, 0.2], [4.2, -0.70, 0.2], [-4.2, -0.70, 0.2], [1.75, -0.95, 0.2], [-1.75, -0.95, 0.2]]
      }
    }
  };

  /* ---------- 氣動係數 ---------- */
  function clCurve(aDeg, t) {
    const neg = aDeg < 0;
    const a = Math.abs(aDeg);
    const clMax = neg ? t.clMax * 0.75 : t.clMax;
    const aSt = neg ? t.aStall * 0.8 : t.aStall;
    const a1 = 2 * clMax / t.clA - aSt;
    let cl;
    if (a <= a1) cl = t.clA * a;
    else if (a <= aSt) {
      const c = t.clA / (2 * (aSt - a1)), d = a - a1;
      cl = t.clA * a1 + t.clA * d - c * d * d;
    } else {
      const fp = 1.15 * Math.sin(2 * a * DEG);
      cl = lerp(clMax * (1 - 0.012 * (a - aSt)), fp, smoothstep(aSt, aSt + 18, a));
    }
    return neg ? -cl : cl;
  }

  function invCL(cl, t) {
    let lo, hi;
    if (cl >= 0) { if (cl >= t.clMax) return t.aStall; lo = 0; hi = t.aStall; }
    else { if (cl <= -t.clMax * 0.75) return -t.aStall * 0.8; lo = -t.aStall * 0.8; hi = 0; }
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (clCurve(mid, t) < cl) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  // 穿音速阻力上升
  function machDrag(M) {
    if (M < 0.82) return 1;
    if (M < 1.08) return 1 + 1.9 * smoothstep(0.82, 1.08, M);
    return Math.max(2.9 - 0.75 * (M - 1.08), 2.05);
  }
  function machLift(M) {
    if (M < 0.9) return 1 + 0.15 * (M / 0.9) * (M / 0.9);
    if (M < 1.2) return 1.15;
    return 1.15 * Math.pow(1.2 / M, 0.9);
  }

  let nextId = 1;

  class Aircraft {
    constructor(typeKey, opts = {}) {
      this.id = nextId++;
      this.typeKey = typeKey;
      this.t = TYPES[typeKey];
      this.side = opts.side || 'blue';
      this.callsign = opts.callsign || this.t.short;
      this.isPlayer = !!opts.player;
      this.pos = new Vec3(); this.vel = new Vec3(); this.q = new Quat();
      this.p = 0; this.qr = 0; this.r = 0;
      this.fuel = this.t.fuelMax * (opts.fuelFrac !== undefined ? opts.fuelFrac : 1);
      this.eng = { core: 0.75, ab: 0, abT: 0, rpm: 0.9, thrust: 0, flow: 0 };
      this.ctl = { pitch: 0, roll: 0, yaw: 0, throttle: 0.75, brake: false, gear: false, speedbrake: false };
      this.gearPos = 0; this.sbPos = 0;
      this.onGround = false;
      this.alive = true; this.crashed = false; this.hp = 100;
      this.nz = 1; this.maxG = 1;
      this.gStress = 0; this.redStress = 0; this.gloc = 0;
      this.loadout = [];
      this.gunRounds = this.t.gun.rounds;
      this.flares = opts.flares !== undefined ? opts.flares : 30;
      this.chaff = opts.chaff !== undefined ? opts.chaff : 30;
      this.data = { V: 0, cas: 0, mach: 0, alpha: 0, beta: 0, qbar: 0, agl: 0, vs: 0, hdg: 0, pitch: 0, roll: 0 };
      this.events = [];
      this.time = 0;
      this.spin = new Vec3();
    }

    get mass() {
      let m = this.t.empty + this.fuel + this.gunRounds * this.t.gun.mass;
      for (const s of this.loadout) if (!s.fired) m += FL.MISSILES[s.type].mass;
      return m;
    }

    place(pos, hdg, pitch, roll, speed, onGround = false) {
      this.pos.copy(pos);
      this.q = Quat.fromEuler(hdg, pitch, roll);
      this.vel = this.q.forward().scale(speed);
      this.onGround = onGround;
      this.gearPos = onGround ? 1 : 0;
      this.ctl.gear = onGround;
      if (onGround) { this.eng.core = 0; this.ctl.throttle = 0; this.ctl.brake = true; }
      else {
        // 依速度預設油門
        this.eng.core = 0.8; this.ctl.throttle = 0.68;
      }
      this.updateData(FL.atmosphere(pos.y), speed);
    }

    updateEngine(dt) {
      const t = this.t, e = this.eng;
      const dmgOK = this.hp > 0 && this.alive;
      const thr = this.fuel > 0 && dmgOK ? this.ctl.throttle : 0;
      const tgtCore = clamp(thr / MIL, 0, 1);
      const rate = tgtCore > e.core ? (0.22 + 0.6 * e.core) : 0.55;
      e.core = moveToward(e.core, tgtCore, rate * dt);
      const tgtAB = !t.noAB && thr > MIL + 0.001 ? (thr - MIL) / (1 - MIL) : 0;      // 沒有後燃器的機型：油門推過軍用推力檔位也不會再增加
      if (tgtAB > 0 && e.core > 0.93) {
        e.abT += dt;
        if (e.abT > 0.4) e.ab = moveToward(e.ab, Math.max(tgtAB, 0.2), 1.2 * dt);
      } else {
        e.abT = 0;
        e.ab = moveToward(e.ab, 0, 3 * dt);
      }
      if (this.fuel <= 0 || !dmgOK) { e.ab = 0; e.core = moveToward(e.core, 0, 0.15 * dt); }
      e.rpm = this.fuel > 0 && dmgOK ? 0.68 + 0.32 * e.core : e.core * 0.68;
    }

    computeThrust(atm, M) {
      const t = this.t, e = this.eng;
      if (this.fuel <= 0 || !this.alive) { e.thrust = 0; e.flow = 0; return 0; }
      const lapse = Math.pow(atm.rho / 1.225, 0.8);
      const ramMil = Math.max(1 + 0.18 * M - 0.12 * M * M, 0.35) / (1 + (t.byp || 0) * M);      // 高旁通比渦扇：速度越快推力掉越多
      const ramAB = 1 + 0.30 * M - 0.04 * M * M;
      const milFrac = t.idle + (1 - t.idle) * Math.pow(e.core, 1.6);
      const Tmil = t.thrMil * milFrac * ramMil * lapse;
      const Tab = e.ab > 0 ? Math.max(t.thrAB * ramAB - t.thrMil * ramMil, 0) * lapse * e.ab : 0;
      const dmg = this.hp < 40 ? 0.55 : 1;
      // 噴氣加速（自動追擊時的額外推力）：推力倍增，油耗也跟著增加
      const boost = this.boost || 1;
      e.thrust = (Tmil + Tab) * dmg * boost;
      e.flow = (t.sfcMil * Tmil + t.sfcAB * Tab) * (1 + (boost - 1) * 0.6) + 0.04;
      return e.thrust;
    }

    updateData(atm, V) {
      const d = this.data;
      const e = this.q.euler();
      d.V = V; d.tas = V; d.mach = V / atm.a;
      d.cas = FL.tasToCas(V, atm);
      d.hdg = e.hdg; d.pitch = e.pitch; d.roll = e.roll;
      d.vs = this.vel.y;
      d.alt = this.pos.y;
      d.agl = this.pos.y - FL.terrain.surface(this.pos.x, this.pos.z);
    }

    step(dt, env) {
      const t = this.t;
      if (this.crashed) return;
      this.time += dt;
      this.gearPos = moveToward(this.gearPos, this.ctl.gear ? 1 : 0, dt / 4.5);
      this.sbPos = moveToward(this.sbPos, this.ctl.speedbrake ? 1 : 0, dt / 1.2);
      this.updateEngine(dt);

      const atm = FL.atmosphere(this.pos.y);
      const wind = env && env.windAt ? env.windAt(this.pos, this.time) : new Vec3();
      const vAir = Vec3.sub(this.vel, wind);
      const V = Math.max(vAir.len(), 0.5);
      const vhat = vAir.clone().scale(1 / V);
      const M = V / atm.a, qbar = 0.5 * atm.rho * V * V;
      const vb = this.q.invRotate(vAir);
      const u = -vb.z, w = vb.y, v = vb.x;
      const alpha = Math.atan2(-w, u);
      const beta = Math.asin(clamp(v / V, -1, 1));
      const absA = Math.abs(alpha);
      const aDeg = alpha / DEG;

      // 氣動係數
      const mL = machLift(M);
      const flap = this.gearPos * t.clFlap;
      let CL = clCurve(aDeg, t) * mL + (absA < 40 * DEG ? flap : 0);
      if (!this.alive) CL *= 0.4; // 結構損毀
      const gy = FL.terrain.surface(this.pos.x, this.pos.z);
      const agl = this.pos.y - gy;
      const hb = Math.max(agl - t.gearH + 1.0, 0.3) / t.span;
      const ge = hb < 1 ? (16 * hb * hb) / (1 + 16 * hb * hb) : 1; // 地面效應
      const suction = smoothstep(10 * DEG, 24 * DEG, absA);
      const cdi = lerp(t.k * CL * CL * ge, Math.abs(CL * Math.tan(Math.min(absA, 1.3))), suction);
      let CD = t.cd0 * machDrag(M) + cdi + this.gearPos * t.cdGear + this.sbPos * t.cdBrake;
      if (absA > t.aStall * DEG) CD += 1.3 * Math.pow(Math.sin(absA), 2);
      const CY = -0.9 * beta;

      // 力（世界座標）
      const right = this.q.right(), up = this.q.up(), fwd = this.q.forward();
      let liftDir = right.cross(vhat);
      if (liftDir.lenSq() < 1e-8) liftDir = up.clone(); else liftDir.normalize();
      const sideDir = vhat.cross(liftDir);
      const qS = qbar * t.S;
      const T = this.computeThrust(atm, M);
      const m = this.mass;
      const F = new Vec3();
      F.addScaled(liftDir, qS * CL);
      F.addScaled(vhat, -qS * CD);
      F.addScaled(sideDir, qS * CY);
      F.addScaled(fwd, T);
      const aNG = F.clone().scale(1 / m);
      const acc = aNG.clone(); acc.y -= G;
      this.nz = aNG.dot(up) / G;
      if (this.alive) this.maxG = Math.max(this.maxG, this.nz);
      this.liftVert = qS * CL * liftDir.y;

      // 油耗
      this.fuel = Math.max(0, this.fuel - this.eng.flow * dt);

      // ----- 線傳飛控 -----
      if (!this.onGround) {
        const auth = clamp(qbar / 5000, 0.08, 1);
        const wvPitch = acc.dot(liftDir) / V;
        const wvYaw = acc.dot(sideDir) / V;
        let sp = this.ctl.pitch, sr = this.ctl.roll, sy = this.ctl.yaw;
        if (this.gloc > 0 && !this.autoFly) { sp = 0; sr = 0; sy = 0; }   // 昏迷時自動防撞地系統仍可操縱
        if (!this.alive) { sp = 0.3; sr = Math.sin(this.time * 0.7) * 0.6; sy = 0.2; }
        const gearCfg = this.gearPos > 0.5;
        const gMax = gearCfg ? 4 : t.gMax;
        let nCmd = sp >= 0 ? 1 + sp * (gMax - 1) : 1 + sp * (1 - t.gMin);
        const clReq = nCmd * m * G / Math.max(qS, 1);
        let aReq = invCL(clReq / mL - flap, t);
        aReq = clamp(aReq, t.aNeg, t.aLimit);
        let qCmd = wvPitch + 3.2 * (aReq * DEG - alpha);
        qCmd = clamp(qCmd, -t.pitchMax * DEG * auth, t.pitchMax * DEG * 1.3 * auth);
        const aRoll = clamp((absA / DEG - 15) / 10, 0, 1);
        const rollMax = t.rollMax * DEG * clamp(qbar / 8000, 0.12, 1) * (1 - 0.65 * aRoll);
        const pCmd = sr * rollMax;
        const betaCmd = -sy * 8 * DEG * clamp(qbar / 8000, 0.3, 1);
        let rCmd = wvYaw + 2.6 * (beta - betaCmd);
        rCmd = clamp(rCmd, -t.yawMax * DEG, t.yawMax * DEG);
        if (!this.alive) { this.spin.x += (Math.random() - 0.5) * dt; }

        this.qr = moveToward(this.qr, approach(this.qr, qCmd, 12, dt), 200 * DEG * auth * dt);
        // 滾轉：放開（或反向）時副翼反打，停得比起滾快一倍——坡度比較抓得準
        const stop = Math.abs(pCmd) < Math.abs(this.p) || pCmd * this.p < 0;
        this.p = moveToward(this.p, approach(this.p, pCmd, stop ? 12 : 7, dt), (stop ? 1500 : 800) * DEG * Math.max(auth, 0.2) * dt);
        this.r = moveToward(this.r, approach(this.r, rCmd, 5, dt), 90 * DEG * auth * dt);

        const rollAxis = this.q.invRotate(vhat).normalize();
        const omega = new Vec3(this.qr, -this.r, 0).addScaled(rollAxis, this.p);
        this.q.integrate(omega, dt);
      }

      // ----- 積分 -----
      this.vel.addScaled(acc, dt);
      this.pos.addScaled(this.vel, dt);

      // ----- 地面 -----
      const surf = FL.terrain.surface(this.pos.x, this.pos.z);
      const gearDown = this.gearPos > 0.98 && this.alive;
      const bottom = gearDown ? t.gearH : t.belly;
      if (this.pos.y - bottom <= surf) {
        if (!this.onGround) {
          const fail = this.checkTouchdown(gearDown, surf);
          if (fail) { this.crash(fail); return; }
          this.onGround = true;
          this.events.push({ type: 'touchdown', sink: -this.vel.y });
        }
        this.groundStep(dt, surf, qbar, m);
      } else if (this.onGround) {
        this.onGround = false;
        this.events.push({ type: 'liftoff' });
      }

      // 駕駛員 G 耐受
      if (this.isPlayer && env && env.gEffects) this.updatePilot(dt);
      const Vg = this.vel.len();
      this.updateData(atm, V);
      this.data.alpha = alpha; this.data.beta = beta; this.data.qbar = qbar; this.data.agl = agl;
      this.data.gs = Vg;
    }

    checkTouchdown(gearDown, surf) {
      const e = this.q.euler();
      const sink = -this.vel.y;
      const h = FL.terrain.height(this.pos.x, this.pos.z);
      if (!this.alive) return '墜毀';
      const deck = FL.terrain.deckAt ? FL.terrain.deckAt(this.pos.x, this.pos.z) : null;
      if (h < 0 && !deck) return '墜海';
      if (sink > 12 || this.data.gs > 125) return '撞擊地面（' + Math.round(this.data.gs * 1.944) + ' kt，下沉率 ' + Math.round(sink * 196.85).toLocaleString() + ' fpm）';
      if (!gearDown) return this.gearPos > 0.05 ? '起落架未完全放下' : '機腹觸地（未放起落架）';
      // 降落容許值放寬：下沉率 6.5 m/s（約 1,280 fpm）、坡度 20°、低頭 8°
      if (sink > 6.5) return '重落地，起落架斷裂（下沉率 ' + Math.round(sink * 196.85) + ' fpm）';
      if (Math.abs(e.roll) > 20 * DEG) return '翼尖觸地';
      if (e.pitch < -8 * DEG && sink > 1) return '前輪先著地，起落架斷裂';
      const paved = FL.terrain.onPavement(this.pos.x, this.pos.z);
      if (!paved) {
        const s = 6;
        const slope = Math.hypot(FL.terrain.surface(this.pos.x + s, this.pos.z) - FL.terrain.surface(this.pos.x - s, this.pos.z),
          FL.terrain.surface(this.pos.x, this.pos.z + s) - FL.terrain.surface(this.pos.x, this.pos.z - s)) / (2 * s);
        if (slope > 0.12) return '迫降於崎嶇地形';
        if (this.data.gs > 95) return '高速衝出跑道外';
      }
      void surf;
      return null;
    }

    groundStep(dt, surf, qbar, m) {
      const t = this.t;
      this.pos.y = surf + t.gearH;
      const e = this.q.euler();
      let hdg = e.hdg, pitch = e.pitch;
      const fwdH = new Vec3(Math.sin(hdg), 0, -Math.cos(hdg));
      let vF = this.vel.x * fwdH.x + this.vel.z * fwdH.z;
      const N = Math.max(0, m * G - (this.liftVert || 0));
      const paved = FL.terrain.onPavement(this.pos.x, this.pos.z);
      const mu = (paved ? 0.018 : 0.08) + (this.ctl.brake ? (paved ? 0.5 : 0.25) : 0);
      const dec = mu * N / m * dt;
      vF = Math.abs(vF) <= dec ? 0 : vF - Math.sign(vF) * dec;
      if (!paved && Math.abs(vF) > 25) {
        this.hp -= dt * (Math.abs(vF) - 25) * 0.04; // 高速衝出跑道：草地顛簸損傷
      }
      this.vel.x = fwdH.x * vF; this.vel.z = fwdH.z * vF;
      if (this.vel.y < 0) this.vel.y = 0;
      const av = Math.abs(vF);
      const steer = clamp(av / 6, 0, 1) * lerp(1, 0.08, smoothstep(15, 40, av)); // 高速時前輪轉向受限（約 2°/s）
      const steerIn = clamp(this.ctl.yaw + this.ctl.roll * 0.6, -1, 1); // 前輪轉向：方向舵或滾轉輸入皆可
      hdg += steerIn * 0.45 * steer * dt * (vF >= 0 ? 1 : -1);
      const rotAuth = clamp((qbar - 1500) / 2000, 0, 1);
      if (this.ctl.pitch > 0.05 && rotAuth > 0) pitch += this.ctl.pitch * 10 * DEG * rotAuth * dt;
      else if (this.vel.y <= 0.01) pitch -= 4 * DEG * dt;
      if (pitch > t.tailStrike * DEG) {
        pitch = t.tailStrike * DEG;
        if (vF > 30) { this.hp -= 15 * dt; this.events.push({ type: 'tailstrike' }); }
      }
      pitch = Math.max(pitch, 0);
      this.q = Quat.fromEuler(hdg, pitch, 0);
      this.qr = 0; this.p = 0; this.r = 0;
      this.nz = 1;
      if (this.hp <= 0) this.crash('地面損毀');
    }

    updatePilot(dt) {
      const n = this.nz;
      if (n > 6.5) this.gStress += (n - 6.5) * 0.055 * dt;
      else this.gStress = Math.max(0, this.gStress - (n < 4 ? 0.2 : 0.07) * dt);
      if (n < -1.5) this.redStress += (-1.5 - n) * 0.25 * dt;
      else this.redStress = Math.max(0, this.redStress - 0.3 * dt);
      if (this.gloc <= 0 && (this.gStress > 1.0 || this.redStress > 1.0)) {
        this.gloc = 5.0;
        this.events.push({ type: 'gloc' });
      }
      if (this.gloc > 0) {
        this.gloc -= dt;
        if (this.gloc <= 0) { this.gStress = 0.55; this.redStress = 0; }
      }
    }

    damage(amount, cause, at, isGun) {
      if (!this.alive) return;
      if (this.invulnerable) { this.lastHitT = this.time; return; }
      // 機庫升級：閃避能力（有機率閃過飛彈、減輕機砲傷害）與機體裝甲
      if (this.evade && !this.onGround) {
        if (isGun) amount *= 1 - this.evade * 0.6;
        else if (FL.MISSILES && FL.MISSILES[cause] && Math.random() < this.evade) { this.events.push({ type: 'evaded', cause }); return; }
      }
      if (this.armorMul) amount *= this.armorMul;
      amount /= this.t.armor || 1;   // 大型機（轟炸機）、裝甲直升機較耐打
      this.hp -= amount;
      this.lastHitT = this.time;
      this.events.push({ type: 'hit', amount, cause });
      if (this.hp <= 0) {
        this.hp = 0;
        this.alive = false;
        this.killCause = cause;
        this.events.push({ type: 'destroyed', cause });
      }
    }

    crash(reason) {
      this.crashed = true;
      this.alive = false;
      this.crashReason = reason;
      this.vel.set(0, 0, 0);
      this.events.push({ type: 'crash', reason });
    }

    // 機體座標點 → 世界
    toWorld(arr) {
      return this.q.rotate(new Vec3(arr[0], arr[1], arr[2])).add(this.pos);
    }
  }

  FL.Aircraft = Aircraft;
  FL.AIRCRAFT_TYPES = TYPES;
  FL.MIL_DETENT = MIL;
  FL.aero = { clCurve, invCL, machDrag, machLift };
})(window.FL);
