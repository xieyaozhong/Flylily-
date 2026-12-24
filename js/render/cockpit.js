'use strict';
/*
 * 3D 座艙：把內裝模型擺在飛行員眼睛周圍，指針、姿態球、航向盤、桿與油門都依實際飛行數據轉動
 *  - 在主場景之後另開一個近距離投影畫（清掉深度），陰影貼圖跟著重算 → 陽光會隨著滾轉掃過儀表板
 *  - screens：顯示器四角的世界座標，HUD 用來把雷達與威脅畫面貼上去
 *  - 找到的彩蛋會變成儀表板上的小擺飾；左邊的平安符會跟著 G 力搖晃
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp } = FL;
  const V = (x, y, z) => new Vec3(x, y, z), AX = V(1, 0, 0), AY = V(0, 1, 0), AZ = V(0, 0, 1), W1 = [1, 1, 1];
  const rx = (a) => Quat.axisAngle(AX, a), ry = (a) => Quat.axisAngle(AY, a), rz = (a) => Quat.axisAngle(AZ, a);
  const STYLE = { f16: 'W', f16roc: 'W', idf: 'W', mig21: 'E', mig29: 'E', su27: 'E' };
  const style = (P) => (P && P.t && STYLE[P.t.mesh]) || null;
  const lerp = (a, b, t) => a + (b - a) * t;

  // 目前是否要畫座艙內裝
  function active(g) {
    const w = g.world, P = w && w.player;
    return !!(g.settings.cockpit3d !== false && g.view === 'cockpit' && (g.state === 'playing' || g.state === 'debrief') && P && !P.crashed && !g.camOverride && style(P));
  }

  /* ---------- 擺飾：找到的彩蛋（每天換一批） ---------- */
  const TOYS = [['duck', 'eg_duck'], ['yeti', 'eg_yeti'], ['robot', 'eg_robot'], ['bear', 'eg_bear'], ['dino', 'eg_dino'], ['xmas', 'eg_snowman'], ['rocket', 'eg_rocket'], ['ufo', 'ufo'], ['cow', 'eg_cow'], ['whale', 'eg_whale']];
  let toys = null, toyKey = '';
  function toyList(R) {
    const F = FL.hangar && FL.hangar.data.found; if (!F) return [];
    const key = Object.keys(F).length + '/' + new Date().getDate(); if (toys && key === toyKey) return toys;
    const L = TOYS.filter(([k, m]) => F[k] && FL.forge.MODELS[m]), d = new Date().getDate(), n = L.length; toyKey = key; toys = [];
    for (let i = 0; i < Math.min(4, n); i++) toys.push(L[(i + d) % n]);
    void R; return toys;
  }

  /* ---------- 每位玩家的平滑狀態 ---------- */
  function state(P) { return P._ck || (P._ck = { thr: P.ctl ? P.ctl.throttle : 0.7, gear: P.gearPos || 0, ch: V(0, -1, 0), cv: V(0, 0, 0), hx: 0, hy: 0, hz: 0, pq: P.q.clone(), k: {} }); }
  // 指針有慣性
  const ease = (S, k, v, r, dt) => { const o = S.k[k]; return (S.k[k] = o === undefined ? v : o + (v - o) * (1 - Math.exp(-r * dt))); };

  // 選單閒置時先把座艙建好，起飛第一秒就是精細版
  const KEY = { F16: 'W', F16V: 'W', IDF: 'W', MIG21: 'E', MIG29: 'E', SU27: 'E' };
  function preload(R, key) {
    const st = KEY[key]; if (!st) return; const L = ['ck_panel', 'ck_tub', 'ck_hud', 'ck_glass', 'ck_adi', 'ck_stick'].map(n => n + st).concat(['ck_ndl', 'ck_ndl2', 'ck_ndlO', 'ck_hsi', 'ck_lamp', 'ck_gearW', 'ck_charm', 'ck_thr', 'ck_arm', 'ck_uarm', 'ck_body']);
    R.depot.preload(L, 1, 500); R.depot.preload(L, 0, 300);
  }
  const O = { screens: null, active, style, draw, off, preload };
  function off() { O.screens = null; }

  function draw(R, g, dt) {
    const w = g.world, P = w.player, st = style(P), D = FL.cockpitData[st], S = state(P), d = P.data, cam = R.cam, q = P.q, KT = 1.943844, FT = 3.28084;
    dt = Math.min(0.1, dt || 0.016);
    const rs = FL.rigs.state(P, dt), night = ((R.weather && R.weather.tod) || [0, 0])[1], T = 1 + night * 0.9, tint = [T, T, T * 0.96];

    /* 頭部位移：拉 G 往下沉、轉頭時側身 */
    const f = q.invRotate(cam.q.forward()), yaw = Math.atan2(-f.x, -f.z), pit = Math.asin(clamp(f.y, -1, 1)), k = 1 - Math.exp(-6 * dt);
    S.hx += (-Math.sin(yaw) * 0.055 - S.hx) * k; const ld = P.gearPos || 0;   // 放起落架時坐高一點、往前靠，跑道才不會被遮光罩擋住
    S.hy += (clamp(-(P.nz - 1) * 0.0042, -0.022, 0.012) + ld * 0.034 - S.hy) * k; S.hz += (-(1 - Math.cos(yaw)) * 0.045 - ld * 0.030 + (pit < -0.3 ? (pit + 0.3) * 0.06 : 0) - S.hz) * k;
    const org = cam.pos.clone().sub(q.rotate(V(S.hx, S.hy, S.hz))), at = (x, y, z) => q.rotate(V(x, y, z)).add(org);
    const qP = q.mul(rx(-D.tilt)), p0 = at(D.P0[0], D.P0[1], D.P0[2]), pa = (x, y, z) => qP.rotate(V(x, y, z)).add(p0);

    R.beginInterior(0.035, 30);
    const o = (n, qq, p, s, t, x) => R.drawObject(n, qq, p, s === undefined ? 1 : s, t || tint, 1, x);
    const gold = FL.wonders && FL.wonders.mode('gold') ? { fin: 1 } : undefined;
    o('ck_panel' + st, q, org); o('ck_tub' + st, q, org); o('ck_hud' + st, q, org, 1, tint, gold); if (R.qName !== 'low') o('ck_glass' + st, q, org);
    const lookDown = pit - cam.fov / 2 < -36 * DEG || Math.abs(yaw) > 1.2; if (lookDown) o('ck_body', q, org);     // 平視時看不到身體，省下來

    /* 指針 */
    const G = D.dial, ndl = (n, key, deg, s = 1, z = 0.0016) => { const c = G[key]; o(n, qP.mul(rz(-deg * DEG)), pa(c[0], c[1], z), c[2] * s); };
    const kt = ease(S, 'ias', d.cas, 5, dt), alt = Math.max(0, d.alt), e = P.eng || {}, core = e.core || 0, ab = e.ab || 0, rpm = ease(S, 'rpm', (e.rpm === undefined ? core : e.rpm) * 100, 4, dt), dead = P.fuel <= 0 ? 0.2 : 1;
    if (st === 'W') {
      ndl('ck_ndl', 'asi', clamp(kt * KT / 900, 0, 1) * 324); const ft = alt * FT; ndl('ck_ndl2', 'alt', (ft / 10000) * 360, 1, 0.0014); ndl('ck_ndl', 'alt', (ft % 1000) / 1000 * 360, 1, 0.0022);
      ndl('ck_ndl', 'vvi', -90 + clamp(ease(S, 'vs', d.vs * 196.85 / 6000, 3, dt), -1, 1) * 150); ndl('ck_ndl', 'fuel', -140 + clamp(P.fuel * 2.20462 / 7000, 0, 1) * 280);
    } else {
      ndl('ck_ndl', 'asi', -150 + clamp(kt * 3.6 / 1600, 0, 1) * 300); ndl('ck_ndl2', 'alt', (alt / 10000) * 360, 1, 0.0014); ndl('ck_ndl', 'alt', (alt % 1000) / 1000 * 360, 1, 0.0022);
      const vs = ease(S, 'vs', d.vs, 3, dt), av = Math.abs(vs); ndl('ck_ndl', 'vvi', -90 + Math.sign(vs) * Math.min(150, av < 100 ? av : 100 + (av - 100) * 0.5)); ndl('ck_ndl', 'fuel', -140 + clamp(P.fuel / 7000, 0, 1) * 280);
    }
    ndl('ck_ndl', 'aoa', -140 + clamp((d.V > 25 ? ease(S, 'aoa', d.alpha / DEG, 6, dt) : 0) / 5 + 1, 0, 7) * 40);
    ndl('ck_ndl', 'rpm', -140 + clamp(rpm * dead, 0, 120) * 2); ndl('ck_ndl', 'ftit', -140 + clamp((320 + core * 420 + ab * 150) * dead - 200, 0, 700) * 0.4); ndl('ck_ndl', 'noz', -140 + clamp(rs.nz * 100, 0, 120) * 2); ndl('ck_ndl', 'oil', -140 + clamp(22 + rpm * 0.26 + Math.sin(w.time * 2.1) * 0.6, 0, 100) * dead * 2);
    { const t = new Date(), m = t.getMinutes() + t.getSeconds() / 60, h = t.getHours() % 12 + m / 60; ndl('ck_ndl2', 'clk', h * 30, 1, 0.0014); ndl('ck_ndl', 'clk', m * 6, 0.95, 0.0022); }
    /* 姿態球、航向盤、回家方向 */
    { const r = q.right(), u = q.up(), fw = q.forward(), roll = Math.atan2(-r.y, u.y), pitch = Math.asin(clamp(fw.y, -1, 1)), c = G.adi, R1 = c[2] * 1.10; o('ck_adi' + st, qP.mul(rz(roll)).mul(rx(pitch)), pa(c[0], c[1], 0.0045 - R1), R1); }
    { const c = G.hsi; o('ck_hsi', qP.mul(rz(d.hdg)), pa(c[0], c[1], 0.0012), c[2]); const b = Math.atan2(-P.pos.x, P.pos.z) - d.hdg; o('ck_ndlO', qP.mul(rz(-b)), pa(c[0], c[1], 0.0022), c[2]); }

    /* 警示燈 */
    const av = w.avionics, bl = (w.time * 2.4) % 1 < 0.55, lamp = (key, col, on) => { if (!on) return; const c = D.lamp[key]; const p = pa(c[0], c[1], key[0] === 'g' ? 0.0036 : 0.0047); R.drawObject('ck_lamp', qP, p, c[3], col, 1); if (c[2] > c[3] * 1.2) for (const s of [-1, 1]) R.drawObject('ck_lamp', qP, pa(c[0] + s * (c[2] - c[3]), c[1], 0.0047), c[3], col, 1); };
    lamp('msl', [1, 0.10, 0.06], av && av.missileWarn && bl); lamp('lock', [0.20, 1, 0.42], av && av.radar && av.radar.target); lamp('caution', [1, 0.62, 0.10], P.hp < 70 && (P.hp > 35 || bl) || P.fuel < Math.min(700, P.t.fuelMax * 0.2)); lamp('fuel', [1, 0.62, 0.10], P.fuel < Math.min(700, P.t.fuelMax * 0.2));
    const gp = P.gearPos || 0; for (const n of ['g1', 'g2', 'g3']) lamp(n, gp > 0.98 ? [0.18, 1, 0.36] : [1, 0.22, 0.10], gp > 0.98 || gp > 0.02 && bl);
    S.gear += ((P.ctl.gear ? 1 : 0) - S.gear) * (1 - Math.exp(-9 * dt)); { const c = D.gear; o('ck_gearW', qP, pa(c[0], c[1] + lerp(c[2], -c[2], S.gear), 0.003)); }

    /* 桿、油門與手臂 */
    S.thr += (clamp(P.ctl.throttle, 0, 1) - S.thr) * (1 - Math.exp(-10 * dt));
    const E = st === 'E', kp = E ? 0.15 : 0.10, kr = E ? 0.13 : 0.10, qs = q.mul(rx(rs.p * kp)).mul(rz(-rs.r * kr)), sb = D.stick, ps = at(sb[0], sb[1], sb[2]), tz = D.thr[2] + 0.062 - 0.124 * S.thr, pt = at(D.thr[0], D.thr[1], tz);
    o('ck_stick' + st, qs, ps, 1, tint, gold); o('ck_thr', q, pt, 1, tint, gold);
    const up = q.up(), limb = (n, a, b, L) => { const dl = Vec3.sub(b, a), l = dl.len(); o(n, Quat.lookRotation(dl.scale(1 / l), up), a, clamp(l / L, 0.7, 1.35)); };
    const wr = qs.rotate(E ? V(0.020, 0.443, 0.110) : V(0.020, 0.042, 0.085)).add(ps), wl = at(D.thr[0] - 0.039, D.thr[1] + 0.091, tz + 0.092), er = E ? at(0.262, -0.505, 0.020) : at(0.318, -0.478, 0.100), el = at(-0.345, -0.485, 0.100 + (0.5 - S.thr) * 0.05);
    limb('ck_uarm', at(0.190, -0.290, 0.108), er, 0.235); limb('ck_arm', er, wr, 0.245); limb('ck_uarm', at(-0.190, -0.290, 0.108), el, 0.235); limb('ck_arm', el, wl, 0.245);

    /* 平安符：機體座標裡的小單擺 */
    { const dq = S.pq.conj().mul(q), sg = dq.w < 0 ? -2 : 2, om = V(dq.x * sg / dt, dq.y * sg / dt, dq.z * sg / dt), n = clamp(P.nz === undefined ? 1 : P.nz, -3, 9), h = Math.min(dt, 0.033); S.pq = q.clone();
      const a = V(clamp(om.z, -4, 4) * 5.5 + clamp(om.y, -2, 2) * 5 + Math.sin(w.time * 1.3) * 0.5, -(Math.abs(n) < 0.3 ? 0.3 * Math.sign(n || 1) : n) * 9.8, -clamp(om.x, -3, 3) * 4 + Math.sin(w.time * 1.7 + 1) * 0.4 - (S.thr - S.k.lt || 0) * 40); S.k.lt = S.thr;
      for (let i = 0; i < 2; i++) { S.cv.addScaled(a, h * 0.5 * 3.2).scale(Math.exp(-1.5 * h * 0.5)); S.ch.addScaled(S.cv, h * 0.5); const l = S.ch.len() || 1; S.ch.scale(1 / l); const vr = S.cv.dot(S.ch); S.cv.addScaled(S.ch, -vr); }
      const c = S.ch, qq = q.mul(rz(Math.atan2(c.x, -c.y))).mul(rx(-Math.asin(clamp(c.z, -1, 1)))), hook = D.charm; o('ck_charm', qq, at(hook[0], hook[1], hook[2]), hook[3]); }

    /* 小擺飾、蠟筆畫、珍珠奶茶 */
    toyList(R).forEach(([, m], i) => { const s = D.slots[i]; if (!s) return; const rec = R.ensureInfo(m); if (!rec) return; const wob = 0.10 * Math.sin(w.time * 5 + i * 2) * clamp(Math.abs(P.nz - 1) * 0.25, 0.05, 1); o(m, q.mul(ry(Math.PI + s[3])).mul(rz(wob)), at(s[0], s[1] - rec.bot * rec.k, s[2]), rec.k); });
    const F = FL.hangar ? FL.hangar.data.found : {}; if (F.paper) o('ck_draw', q.mul(ry(Math.PI / 2 - 0.10)), at(-0.388, -0.285, -0.115), 1); if (F.boba) o('ck_boba', q, at(0.330, D.stick[1] > -0.6 ? D.stick[1] + 0.004 : -0.449, 0.105), 0.9);
    /* 受損：座艙罩裂痕 */
    if (P.hp < 58) o('ck_crack', q.mul(ry(0.42)).mul(rx(0.30)), at(-0.255, 0.165, -0.555), 0.10); if (P.hp < 30) o('ck_crack', q.mul(ry(-0.55)).mul(rx(0.18)).mul(rz(2)), at(0.300, 0.090, -0.500), 0.12);

    if (R.shTex) R.drawShadows(cam.pos.clone().addScaled(q.forward(), 0.36).addScaled(up, -0.25), 0.80, 1.5);
    R.endInterior();
    // 顯示器四角（世界座標）
    const quad = (c, hx, hy, z) => [pa(c[0] - hx, c[1] + hy, z), pa(c[0] + hx, c[1] + hy, z), pa(c[0] + hx, c[1] - hy, z), pa(c[0] - hx, c[1] - hy, z)];
    O.screens = { st, radar: quad(D.mfdL, D.mfdL[2], D.mfdL[2], 0.0074), rwr: quad(D.mfdR, D.mfdR[2], D.mfdR[2], st === 'E' ? 0.0030 : 0.0074), ded: D.ded ? quad(D.ded, D.ded[2], D.ded[3], 0.0048) : null };
  }

  FL.cockpit = O;
})(window.FL);
