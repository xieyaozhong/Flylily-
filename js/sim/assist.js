'use strict';
/*
 * 玩家的飛行輔助：蓋在線傳飛控之上，只改玩家的駕駛桿指令（敵機、友機不受影響）
 *
 *  FL.assist.easy()  簡易操控：駕駛桿左右 = 轉彎率。飛控自己決定坡度、補足升力（水平轉彎不掉高度），
 *                    放開就改平；前後 = 增減 G。低速時自動限制坡度（不會越轉越掉），快黑視前自動鬆桿。
 *  FL.assist.std()   標準操控：左右 = 滾轉率，放開自動改平（筋斗途中不會被扭回來）
 *  FL.GCAS           自動防撞地系統（Auto-GCAS）：每一刻都在預測「現在才改平拉起」的脫離軌跡，
 *                    再晚就避不開地形時接手——改平、6 G 拉起（不夠就 8.5 G），安全後交還駕駛桿
 */
(function (FL) {
  const { Vec3, DEG, clamp, lerp, smoothstep, wrapPi, approach } = FL;
  const G = 9.80665;

  // 指定攻角能拉出幾 G（與飛行模型用同一組氣動係數）
  function nAvail(ac, aDeg) {
    const t = ac.t, d = ac.data;
    const cl = FL.aero.clCurve(aDeg, t) * FL.aero.machLift(d.mach || 0) + ac.gearPos * t.clFlap;
    return (d.qbar || 0) * t.S * cl / (ac.mass * G);
  }
  // 飛控實際給的最大滾轉率（rad/s）
  function rollMax(ac) {
    const t = ac.t, d = ac.data;
    const aRoll = clamp((Math.abs(d.alpha || 0) / DEG - 15) / 10, 0, 1);
    return t.rollMax * DEG * clamp((d.qbar || 0) / 8000, 0.12, 1) * (1 - 0.65 * aRoll);
  }
  // G 指令 → 駕駛桿位置（飛控：放開 = 1 G，拉滿 = gMax，推滿 = gMin）
  function stickFor(ac, n) {
    const t = ac.t, gMax = ac.gearPos > 0.5 ? 4 : t.gMax;
    return n >= 1 ? (n - 1) / (gMax - 1) : (n - 1) / (1 - t.gMin);
  }
  function state(ac) { return ac.assistS || (ac.assistS = { inv: 0, comp: 1, phiMax: 0, nTop: 9, bank: 0 }); }

  // 姿態分區（bank = 坡度、cosP = 俯仰或爬升角的餘弦）：
  //  接近垂直（> 72°）時坡度沒有意義，回到單純的滾轉率；
  //  倒飛中還在拉桿（筋斗、殷麥曼）就以「倒飛水平」當基準，不把飛機扭回來
  function regime(ac, sy, dt, bank, cosP) {
    const S = state(ac), inv = Math.abs(bank) > 90 * DEG;
    if (inv) S.inv = sy > 0.2 ? 0.4 : Math.max(0, S.inv - dt); else S.inv = 0;
    S.comp = inv ? 0 : Math.min(1, S.comp + 2.6 * dt);
    return { S, lev: smoothstep(Math.cos(72 * DEG), Math.cos(50 * DEG), cosP), ref: inv && S.inv > 0 ? Math.PI : 0 };
  }

  /* ================= 簡易操控 ================= */
  // inp：{ pitch, roll }（已套用曲線，-1…1）；opt.gEffects：是否有黑視
  // 坡度一律用「升力方向」繞速度向量的角度（大攻角時和機身的滾轉角差很多），爬升角用飛行路徑
  function easy(ac, inp, dt, opt = {}) {
    const d = ac.data, t = ac.t, sx = clamp(inp.roll, -1, 1), sy = clamp(inp.pitch, -1, 1);
    const Vg = Math.max(ac.vel.len(), 30), vhat = ac.vel.clone().scale(1 / Vg);
    const sinG = clamp(vhat.y, -1, 1), cosG = Math.sqrt(1 - sinG * sinG), gam = Math.asin(sinG);
    const fwd = ac.q.forward();
    let lift = ac.q.right().cross(vhat);
    if (lift.lenSq() < 1e-8) lift = ac.q.up(); else lift.normalize();
    const side = vhat.clone().cross(lift), mu = Math.atan2(-side.y, lift.y);
    const R = regime(ac, sy, dt, mu, cosG), S = R.S;
    const gear = ac.gearPos > 0.5, gMax = gear ? 4 : t.gMax;

    // --- 可以用的 G ---
    // 駕駛員：快黑視時上限降到 6.3 G，等血壓回來
    const gCap = opt.gEffects && ac.isPlayer ? lerp(gMax, Math.min(gMax, 6.3), smoothstep(0.45, 0.82, ac.gStress || 0)) : gMax;
    // 機翼：大攻角（阻力是平常的四倍）只給短時間——連續超過約 2.5 秒就退到 17° 左右，不讓速度掉光
    const aD = Math.abs(d.alpha || 0) / DEG;
    S.hot = clamp((S.hot || 0) + dt * (aD > 0.72 * t.aLimit ? 0.4 : aD < 0.62 * t.aLimit ? -0.5 : 0), 0, 1.25);
    const aCap = lerp(t.aLimit, 0.68 * t.aLimit, smoothstep(0.8, 1.2, S.hot));
    const nLim = Math.max(nAvail(ac, aCap), 0.3), nTop = Math.min(gCap, nLim);
    // 只推左右時的轉彎：最多 6.5 G、攻角約 15°（升阻比還不錯，軍用推力就撐得住）
    const nSoft = Math.max(nAvail(ac, t.aLimit * 0.6), 0.3);
    const nAuto = Math.min(gear ? 2 : 6.5, nSoft, nTop * 0.92);
    const pull = Math.max(sy, 0);
    const nTurn = Math.max(nAuto + pull * (nTop * 0.985 - nAuto), 0.3);

    // --- 飛行路徑不彎所需的升力（垂直分量）：重力減掉推力幫忙扛的部分 ---
    const tw = (ac.eng.thrust || 0) / (ac.mass * G);
    // 側滑時的側向力（踩舵瞄準時會有）也有垂直分量，一併算進去
    const sideF = -0.9 * (d.beta || 0) * (d.qbar || 0) * t.S / (ac.mass * G);
    const need0 = cosG * cosG - tw * (fwd.y - sinG * fwd.dot(vhat)) - sideF * side.y;
    // 放開前後 = 路徑保持：放開超過 0.35 秒後記住當時的爬升角，進出彎、加減速造成的偏差都會修回來
    const hold = Math.abs(sy) < 0.04 && R.lev > 0.5 && !R.ref && S.comp >= 1;
    S.rel = hold ? (S.rel || 0) + dt : 0;
    if (S.rel < 0.35 || S.gRef === undefined) S.gRef = gam;
    const needF = need0 + clamp((S.gRef - gam) / 1.1 * Vg / G, -0.8, 0.8) * cosG;
    const nv = Math.max(needF / Math.max(cosG, 0.3), 0.05);                 // 換算成「坡度 0 時要幾 G」
    const nKeep = Math.min(nTurn, Math.max(nSoft, 1.03));                   // 放開時最多用到省能量的攻角
    // 連機翼放平都撐不住（太慢）：不硬撐，讓機頭自然落下換速度
    if (nv > nKeep) S.gRef = approach(S.gRef, gam, 2.5, dt);

    // --- 滾轉：左右 = 側向加速度（轉彎率）指令，坡度由飛控決定 ---
    const cMax = clamp(nv / (nTurn * 0.975), 0.05, 0.97), phiMax = Math.acos(cMax);   // 這個 G 值撐得住路徑的最大坡度
    // 總 G = 補償（nv / cos）加上拉桿的份；解出讓「側向加速度 = 推桿量 × 最大值」的坡度
    const nAt = (m) => { const nb = Math.min(nv / Math.cos(m), nTurn); return nb + pull * Math.max(nTop - nb, 0); };
    const aLat = Math.abs(sx) * Math.sin(phiMax) * nAt(phiMax);
    let lo = 0, hi = phiMax;
    for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (Math.sin(m) * nAt(m) < aLat) lo = m; else hi = m; }
    const phiCmd = Math.sign(sx) * (lo + hi) / 2;
    S.phiMax = phiMax; S.nTop = nTop; S.bank = phiCmd;
    const err = R.ref ? wrapPi(Math.PI + sx * 60 * DEG - mu) : wrapPi(phiCmd - mu);
    ac.ctl.roll = lerp(sx * 0.7, clamp((5 * err - 0.10 * (ac.p || 0)) / Math.max(rollMax(ac), 0.2), -0.8, 0.8), R.lev);
    // 順便踩一點舵：機頭先往推桿的方向偏幾度（坡度還沒壓過去之前就有反應，微調瞄準比較直接）
    ac.ctl.yaw = clamp((inp.yaw || 0) + sx * 0.4 * R.lev, -1, 1);

    // --- G：補足路徑保持需要的升力（用滾轉率預估一小段時間後的升力方向，進彎、出彎都不掉高度）---
    const lead = (ac.p || 0) * 0.16;
    const ly = lift.y * Math.cos(lead) + side.y * Math.sin(lead);
    const nHold = ly > 0.02 ? needF / ly : 99;
    const nBase = 1 + S.comp * R.lev * (clamp(nHold, 0, Math.max(nKeep, nTurn)) - 1);
    const n = sy >= 0 ? nBase + sy * Math.max(nTop - nBase, 0) : nBase + sy * (nBase + 2);
    ac.ctl.pitch = clamp(stickFor(ac, n), -1, 1);
    // 低速保護（像客機的 Alpha Floor）：收著油門飛到快失速，請呼叫端自動補油門
    S.floor = !gear && d.cas < 77 && d.agl > 15 ? (d.cas < 64 ? 2 : 1) : 0;
    return S;
  }

  /* ================= 標準操控 ================= */
  function std(ac, inp, dt) {
    const d = ac.data, R = regime(ac, inp.pitch, dt, d.roll, Math.cos(d.pitch));
    if (Math.abs(inp.roll) < 0.06) ac.ctl.roll = clamp(wrapPi(R.ref - d.roll) * 1.4, -0.7, 0.7) * R.lev;
    return R.S;
  }

  /* ================= 自動防撞地 ================= */
  // 升力方向繞速度向量的坡度、爬升角
  function windBank(ac) {
    const V = Math.max(ac.vel.len(), 1), vhat = ac.vel.clone().scale(1 / V);
    let lift = ac.q.right().cross(vhat);
    if (lift.lenSq() < 1e-8) lift = ac.q.up(); else lift.normalize();
    const side = vhat.clone().cross(lift), sinG = clamp(vhat.y, -1, 1);
    return { mu: Math.atan2(-side.y, lift.y), ly: lift.y, gam: Math.asin(sinG), cosG: Math.sqrt(1 - sinG * sinG), V };
  }

  class GCAS {
    constructor() { this.on = false; this.hard = false; this.t = 0; this.scan = 0; this.min = Infinity; this.saves = 0; this.cool = 0; this.gT = 0; }

    // 拉起用的 G（平常 6 G，來不及時 8.5 G；低速時受升力限制）
    nRec(ac, g = this.hard ? 8.5 : 6) { return clamp(Math.min(nAvail(ac, ac.t.aLimit) * 0.9, g), 1.02, g); }
    // 脫離爬升角：速度越快爬得越陡
    climb(ac) { return clamp((ac.data.V - 80) / 200, 0.12, 1) * 40 * DEG; }

    // 脫離軌跡（改平 → 拉起到爬升角 gT → 維持爬升）沿途的最小離地餘裕；t0：已經接手多久（G 已建立了一部分）
    predict(ac, W = windBank(ac), t0 = 0, gT = this.climb(ac)) {
      const V0 = Math.max(W.V, 30), t = ac.t, m = ac.mass;
      let gam = W.gam, V = V0;
      let hx = ac.vel.x, hz = ac.vel.z, hl = Math.hypot(hx, hz);
      if (hl < 1) { const f = ac.q.forward(); hx = f.x; hz = f.z; hl = Math.hypot(hx, hz) || 1; }
      hx /= hl; hz /= hl;
      // 幾乎垂直往下（> 83°）時往哪邊拉都差不多，不必先滾轉
      const phi = W.cosG < 0.12 ? 0 : Math.abs(W.mu), nR = this.nRec(ac), up = phi < 60 * DEG;
      const nv0 = clamp(ac.nz, -3, 9) * W.ly;                                            // 現在升力的垂直分量
      const hard = up && ac.nz >= nR;                                                    // 駕駛員已經在用力拉了：照現況算
      const tLag = hard ? 0 : Math.max(0.6 - t0, 0) + (up ? 0 : (phi - 60 * DEG) / (rollMax(ac) * 0.7));   // 改平 + G 建立的時間
      const nPull = hard ? Math.min(ac.nz, 9) : nR;
      const q0 = (ac.data.qbar || 0) / (V0 * V0), snd = Math.max(ac.data.V / Math.max(ac.data.mach, 0.05), 250), thr = Math.max(ac.eng.thrust || 0, 0);
      let x = ac.pos.x, y = ac.pos.y, z = ac.pos.z, min = Infinity, hold = 0, hPrev = FL.terrain.surface(x, z);
      for (let s = 0; s < 20 && hold < 9;) {
        const ds = s < 4 ? 0.12 : 0.2;
        let nv = s < tLag ? lerp(nv0, up ? nR * Math.max(W.ly, 0.5) : 0, Math.min(1, (s + t0) / 0.6)) : nPull;
        if (gam < gT || s < tLag) gam = Math.min(gam + (nv - Math.cos(gam)) * G / V * ds, s < tLag ? 1.5 : gT); else { hold += ds; nv = Math.cos(gam); }
        // 速度：重力、推力與阻力（大 G 拉起會掉速度，半徑跟著變小）
        const q = q0 * V * V, cL = Math.abs(nv) * m * G / Math.max(q * t.S, 1);
        V = clamp(V + (-G * Math.sin(gam) + (thr - q * t.S * (t.cd0 * FL.aero.machDrag(V / snd) + t.k * cL * cL)) / m) * ds, 60, 700);
        const c = Math.cos(gam) * V * ds;
        x += hx * c; z += hz * c; y += Math.sin(gam) * V * ds; s += ds;
        // 地形迎面升得越快，餘裕要越多（取樣之間可能藏著稜線）
        const h = FL.terrain.surface(x, z), cl = y - h - 0.15 * Math.max(h - hPrev, 0) / ds;
        hPrev = h;
        if (cl < min) min = cl;
        if (cl > 2500 && gam >= 0) break;
      }
      return min;
    }

    // 直線飛下去 6 秒內的最小離地高度（判斷可以交還了沒）
    ahead(ac) {
      let min = Infinity;
      for (let s = 0.5; s <= 6; s += 0.5) { const x = ac.pos.x + ac.vel.x * s, z = ac.pos.z + ac.vel.z * s; min = Math.min(min, ac.pos.y + ac.vel.y * s - FL.terrain.surface(x, z)); }
      return min;
    }

    // 回傳 true 表示系統正在操縱飛機（已寫入 ac.ctl）
    update(ac, dt, on) {
      const d = ac.data;
      const ok = on && ac.alive && !ac.onGround && ac.gearPos < 0.5 && ac.hp > 0 && ac.fuel > 0 && d.cas > 62 && d.qbar > 0;
      if (!ok) { this.on = false; ac.autoFly = false; return false; }
      this.cool = Math.max(0, this.cool - dt);
      // 安全餘裕：平飛時很小（可以貼地飛），下沉越快留越多
      const buf = 8 + 0.02 * d.V + 0.12 * Math.max(-ac.vel.y, 0);
      if (!this.on) {
        this.scan -= dt;
        if (this.scan > 0 || this.cool > 0) return false;
        // 離地很高、又沒有往下衝：不用算
        if (d.agl > 3000 + Math.max(-ac.vel.y, 0) * 12) { this.scan = 0.4; return false; }
        this.hard = false;
        this.min = this.predict(ac);
        // 餘裕越小算得越勤（每秒 2.5～20 次）
        this.scan = clamp((this.min - buf) / (Math.max(-ac.vel.y, 0) + 60) * 0.25, 0.05, 0.4);
        if (this.min < buf && this.min < d.agl - 2) { this.on = true; this.t = 0; this.saves++; this.fresh = true; this.scan = 0; this.gT = this.climb(ac); }
        else return false;
      }
      // ----- 接手：改平、拉到脫離爬升角、維持到前方淨空 -----
      this.t += dt; ac.autoFly = true;
      const W = windBank(ac), steep = W.cosG < 0.12;
      // 途中持續重算：照計畫避不開就加到 8 G、爬更陡
      if ((this.scan -= dt) <= 0) { this.scan = 0.1; if (this.predict(ac, W, this.t, this.gT) < buf * 0.4) { this.hard = true; this.gT = Math.min(this.gT + 12 * DEG, 75 * DEG); } }
      const nR = this.nRec(ac), nKeep = Math.cos(W.gam) + clamp((this.gT - W.gam) * 1.5 * W.V / G, -1, 9);
      ac.ctl.roll = steep ? 0 : clamp(-W.mu * 2.4, -0.85, 0.85);
      ac.ctl.pitch = !steep && Math.abs(W.mu) > 60 * DEG ? stickFor(ac, 0.4) : Math.max(stickFor(ac, Math.min(nR, nKeep)), W.gam < this.gT ? ac.ctl.pitch : -1);
      ac.ctl.yaw = 0; ac.ctl.speedbrake = false;
      ac.ctl.throttle = Math.max(ac.ctl.throttle, FL.MIL_DETENT);
      if ((this.t > 0.9 && W.gam > 2 * DEG && this.ahead(ac) > buf + 30) || this.t > 30) { this.on = false; ac.autoFly = false; this.cool = 0.6; this.scan = 0; return false; }
      return true;
    }
  }

  FL.assist = { easy, std, nAvail, rollMax, stickFor, state, windBank };
  FL.GCAS = GCAS;
})(window.FL);
