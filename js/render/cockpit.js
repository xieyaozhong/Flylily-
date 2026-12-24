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
  const STYLE = { f16: 'W', f16roc: 'W', idf: 'W', m2000: 'W', a10: 'W', mig21: 'E', mig29: 'E', su27: 'E' };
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
  const KEY = { F16: 'W', F16V: 'W', IDF: 'W', M2000: 'W', A10: 'W', MIG21: 'E', MIG29: 'E', SU27: 'E' };
  function preload(R, key) {
    const st = KEY[key]; if (!st) return;
    if (FL.deck && FL.game && FL.game.touchUI) { const N = ['ck_hud' + st, 'ck_hood' + st, 'ck_glass' + st, 'ck_charm']; R.depot.preload(N, 1, 520); R.depot.preload(N, 0, 480); if (FL.game.state !== 'playing') deckModels(R, FL.deck.plan(FL.game), st); return; }
    const L = ['ck_panel', 'ck_tub', 'ck_hud', 'ck_glass', 'ck_adi', 'ck_stick'].map(n => n + st).concat(['ck_ndl', 'ck_ndl2', 'ck_ndlO', 'ck_hsi', 'ck_lamp', 'ck_gearW', 'ck_charm', 'ck_thr', 'ck_arm', 'ck_uarm', 'ck_body']);
    R.depot.preload(L, 1, 500); R.depot.preload(L, 0, 300);
  }
  const O = { screens: null, active, style, draw, off, preload };
  function off() { O.screens = null; }

  // 平安符：機體座標裡的小單擺
  function charm(S, P, w, q, dt, at, o, hook) {
    const dq = S.pq.conj().mul(q), sg = dq.w < 0 ? -2 : 2, om = V(dq.x * sg / dt, dq.y * sg / dt, dq.z * sg / dt), n = clamp(P.nz === undefined ? 1 : P.nz, -3, 9), h = Math.min(dt, 0.033); S.pq = q.clone();
    const a = V(clamp(om.z, -4, 4) * 5.5 + clamp(om.y, -2, 2) * 5 + Math.sin(w.time * 1.3) * 0.5, -(Math.abs(n) < 0.3 ? 0.3 * Math.sign(n || 1) : n) * 9.8, -clamp(om.x, -3, 3) * 4 + Math.sin(w.time * 1.7 + 1) * 0.4 - (S.thr - S.k.lt || 0) * 40); S.k.lt = S.thr;
    for (let i = 0; i < 2; i++) { S.cv.addScaled(a, h * 0.5 * 3.2).scale(Math.exp(-1.5 * h * 0.5)); S.ch.addScaled(S.cv, h * 0.5); const l = S.ch.len() || 1; S.ch.scale(1 / l); const vr = S.cv.dot(S.ch); S.cv.addScaled(S.ch, -vr); }
    const c = S.ch, qq = q.mul(rz(Math.atan2(c.x, -c.y))).mul(rx(-Math.asin(clamp(c.z, -1, 1)))); o('ck_charm', qq, at(hook[0], hook[1], hook[2]), hook[3]);
  }
  // 桿、油門與手臂
  function crew(S, P, D, st, rs, q, dt, at, o, tint, gold) {
    S.thr += (clamp(P.ctl.throttle, 0, 1) - S.thr) * (1 - Math.exp(-10 * dt));
    const E = st === 'E', kp = E ? 0.15 : 0.10, kr = E ? 0.13 : 0.10, qs = q.mul(rx(rs.p * kp)).mul(rz(-rs.r * kr)), sb = D.stick, ps = at(sb[0], sb[1], sb[2]), tz = D.thr[2] + 0.062 - 0.124 * S.thr, pt = at(D.thr[0], D.thr[1], tz);
    o('ck_stick' + st, qs, ps, 1, tint, gold); o('ck_thr', q, pt, 1, tint, gold);
    const up = q.up(), limb = (n, a, b, L) => { const dl = Vec3.sub(b, a), l = dl.len(); o(n, Quat.lookRotation(dl.scale(1 / l), up), a, clamp(l / L, 0.7, 1.35)); };
    const wr = qs.rotate(E ? V(0.020, 0.443, 0.110) : V(0.020, 0.042, 0.085)).add(ps), wl = at(D.thr[0] - 0.039, D.thr[1] + 0.091, tz + 0.092), er = E ? at(0.262, -0.505, 0.020) : at(0.318, -0.478, 0.100), el = at(-0.345, -0.485, 0.100 + (0.5 - S.thr) * 0.05);
    limb('ck_uarm', at(0.190, -0.290, 0.108), er, 0.235); limb('ck_arm', er, wr, 0.245); limb('ck_uarm', at(-0.190, -0.290, 0.108), el, 0.235); limb('ck_arm', el, wl, 0.245);
  }


  function draw(R, g, dt) {
    const w = g.world, P = w.player, st = style(P), D = FL.cockpitData[st], S = state(P), d = P.data, cam = R.cam, q = P.q, KT = 1.943844, FT = 3.28084;
    dt = Math.min(0.1, dt || 0.016);
    if (g.touchUI && FL.deck && FL.deck.L && FL.deck.L.panel) { drawDeck(R, g, dt, FL.deck.L); return; }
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

    crew(S, P, D, st, rs, q, dt, at, o, tint, gold); const up = q.up();

    charm(S, P, w, q, dt, at, o, D.charm);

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

  /* ================= 觸控儀表板：依螢幕尺寸即時產生，按鍵都是實體零件 ================= */
  const dk = { id: '', names: [], caps: {} };
  function deckModels(R, L, st) {
    const id = st + '_' + L.id; if (dk.id === id) return dk;
    for (const n of dk.names) R.depot.drop(n);
    const u = L.u, D0 = L.D, k = D0 / L.fi, px = k * u, hk = 6.6 * px, sc = k * (D0 - hk) / D0, r = L.r; dk.id = id; dk.names = []; dk.caps = {};
    const reg = (base, tag, arg) => { const n = base + '#' + tag; if (!FL.forge.MODELS[n]) { FL.forge.variant(n, base, arg); dk.names.push(n); } return n; };
    const N = L.prof ? 84 : 40, xm = Math.max(L.W * 0.56, Math.min(0.365 / k, L.W * 1.1)), prof = []; for (let i = 0; i <= N; i++) { const x = L.W / 2 + (i / N * 2 - 1) * xm; prof.push([x, FL.deck.topAt(L, x)]); }
    const keys = Object.keys(FL.deck.KEYS).filter(n => n !== 'Space' && r[n]);
    dk.deck = reg('ck_deck', id, { st, W: L.W, H: L.H, u, yb: L.yb, k, D: D0, hk, port: L.port, top: L.top, side: L.side, zs: 3.8 * px, shelf: 0.135, lg: L.g * 0.75, tp: FL.deck.THR_PAD * u, mil: FL.MIL_DETENT, zones: L.zones, prof, keys: keys.map(n => r[n]), r: { radar: r.radar, rwr: r.rwr, ded: r.ded, lamps: r.lamps, thr: r.thr, stick: r.stick, Space: r.Space } });
    for (const n of keys) { const w = (r[n].w - 3 * u) * sc, h = (r[n].h - 3 * u) * sc, c = FL.deck.KEYS[n].c || 'n'; dk.caps[n] = reg('ck_dkey', [st, c, Math.round(w * 1e6), Math.round(h * 1e6), Math.round(px * 1e7)].join('_'), { w, h, hk, px, st, c }); }
    dk.fire = reg('ck_dfire', id, { R: Math.min(r.Space.w, r.Space.h) * 0.36 * k, hk: 11 * px, px }); dk.lever = reg('ck_dthr', id, { px, z1: 11 * px }); dk.stk = reg('ck_dstk', id, { px, R: r.stick.w / 2 * k - 1.5 * px });
    R.depot.preload(dk.names, 0, 900); return dk;
  }
  function drawDeck(R, g, dt, L) {
    const w = g.world, P = w.player, st = style(P), D = FL.cockpitData[st], S = state(P), cam = R.cam, q = P.q, night = ((R.weather && R.weather.tod) || [0, 0])[1], T = 1 + night * 0.9, tint = [T, T, T * 0.96], rs = FL.rigs.state(P, dt), DB = 1.55 - night * 0.35, dt1 = [T * DB, T * DB, T * DB * 0.98];
    const f = q.invRotate(cam.q.forward()), yaw = Math.atan2(-f.x, -f.z), pit = Math.asin(clamp(f.y, -1, 1)), th = Math.acos(clamp(-f.z, -1, 1)), kk = 1 - Math.exp(-6 * dt), look = th > 2.2 * DEG;
    // 頭只有很小的晃動，按鍵才不會離開觸控區；轉頭時座艙焦距漸漸回到和外面一樣
    S.hx += (-Math.sin(yaw) * 0.055 - S.hx) * kk; S.hy += (clamp(-(P.nz - 1) * 0.0009, -0.0045, 0.0025) - S.hy) * kk; S.hz += (-(1 - Math.cos(yaw)) * 0.045 - S.hz) * kk;
    const t0 = clamp((th - 4 * DEG) / (26 * DEG), 0, 1), lk = t0 * t0 * (3 - 2 * t0), fi = lerp(L.fi, Math.min(L.fi, L.H / 2 / Math.tan(L.fovW / 2)), lk);
    const org = cam.pos.clone().sub(q.rotate(V(S.hx, S.hy, S.hz))), at = (x, y, z) => q.rotate(V(x, y, z)).add(org), up = q.up();
    R.beginInterior(0.035, 30, 2 * Math.atan(L.H / 2 / fi));
    const o = (n, qq, p, s, t, x) => R.drawObject(n, qq, p, s === undefined ? 1 : s, t || tint, 1, x), gold = FL.wonders && FL.wonders.mode('gold') ? { fin: 1 } : undefined;
    const ld = L.port ? P.gearPos || 0 : 0, orgH = ld > 0.01 ? at(0, -0.036 * ld, 0.012 * ld) : org; o('ck_hud' + st, q, orgH, 1, tint, gold); if (L.port || look) o('ck_hood' + st, q, orgH); if (R.qName !== 'low') o('ck_glass' + st, q, org);
    if (look) { o('ck_tub' + st, q, org); if (pit - cam.fov / 2 < -36 * DEG || Math.abs(yaw) > 1.0) o('ck_body', q, org); crew(S, P, D, st, rs, q, dt, at, o, tint, gold); } else S.thr += (clamp(P.ctl.throttle, 0, 1) - S.thr) * (1 - Math.exp(-14 * dt));

    /* 面板與活動零件；z = 離面板的高度（公尺），sc(z) = 該高度上每像素的公尺數 */
    const M = deckModels(R, L, st), D0 = L.D, k0 = D0 / L.fi, u = L.u, px = k0 * u, hk = 6.6 * px, zp = 1.8 * px, W2 = L.W / 2, yb = L.yb, r = L.r, soft = FL.deck.S.soft, sc = (z) => k0 * (D0 - z) / D0, lod0 = { lod: 0 };
    const pt = (x, y, z) => at((x - W2) * sc(z), -(y - yb) * sc(z), z - D0), rect = (q0, i, z) => [pt(q0.x + i, q0.y + i, z), pt(q0.x + q0.w - i, q0.y + i, z), pt(q0.x + q0.w - i, q0.y + q0.h - i, z), pt(q0.x + i, q0.y + q0.h - i, z)];
    const Q = { keys: {} }; o(M.deck, q, at(0, 0, -D0), 1, dt1, gold ? { fin: 1, lod: 0 } : lod0);
    for (const n in M.caps) {
      const b = r[n], pr = soft[n] || 0, s = sc(hk), z = -pr * 3.8 * px, d = 1 - pr * 0.22;
      o(M.caps[n], q, at((b.x + b.w / 2 - W2) * s, -(b.y + b.h / 2 - yb) * s, z - D0), 1, pr > 0.02 ? dt1.map(c => c * d) : dt1, lod0);
      const e = hk + z - D0, X0 = (b.x - W2) * s, X1 = (b.x + b.w - W2) * s, Y0 = -(b.y - yb) * s, Y1 = -(b.y + b.h - yb) * s; Q.keys[n] = [at(X0, Y0, e), at(X1, Y0, e), at(X1, Y1, e), at(X0, Y1, e)];
    }
    { const b = r.Space, pr = soft.Space || 0, X = (b.x + b.w / 2 - W2) * sc(zp), Y = -(b.y + b.h / 2 - yb) * sc(zp), z = zp - pr * 5 * px, d = 1 + pr * 0.35; o(M.fire, q, at(X, Y, z - D0), 1, [T * d * 1.15, T * d * 1.15, T * d * 1.15], lod0); const e = z + 10.6 * px - D0, a = b.w / 2 * k0, c = b.h / 2 * k0; Q.keys.Space = [at(X - a, Y + c, e), at(X + a, Y + c, e), at(X + a, Y - c, e), at(X - a, Y - c, e)]; }
    { const b = r.thr, tp = FL.deck.THR_PAD * u, z1 = 11 * px, s = sc(z1 * 0.5), X = (b.x + 33 * u - W2) * s, Y = -(b.y + b.h - tp - S.thr * (b.h - 2 * tp) - yb) * s, e = z1 - D0, a = 20 * px, c = 12 * px; o(M.lever, q, at(X, Y, -D0), 1, dt1, lod0); Q.lever = [at(X - a, Y + c, e), at(X + a, Y + c, e), at(X + a, Y - c, e), at(X - a, Y - c, e)]; Q.thr = rect(b, 0, 0); }
    { const b = r.stick, I = g.input.touch, on = I.stickOn, cx = on ? I.stickX : clamp(P.ctl.roll || 0, -1, 1), cy = on ? I.stickY : clamp(P.ctl.pitch || 0, -1, 1), e = 1 - Math.exp(-22 * dt); S.sx = (S.sx || 0) + (cx - (S.sx || 0)) * e; S.sy = (S.sy || 0) + (cy - (S.sy || 0)) * e;
      const z = 11 * px, R0 = b.w / 2 * 0.40; o(M.stk, q.mul(ry(S.sx * 0.30)).mul(rx(S.sy * 0.30)), at((b.x + b.w / 2 + S.sx * R0 - W2) * sc(z), -(b.y + b.h / 2 + S.sy * R0 - yb) * sc(z), zp + 2 * px - D0), 1, dt1, lod0); Q.stick = rect(b, 0, zp); }
    if (r.radar) Q.radar = rect(r.radar, 10 * u, 3.8 * px); if (r.rwr) Q.rwr = rect(r.rwr, 10 * u, 3.8 * px); if (r.ded) Q.ded = rect(r.ded, 5 * u, 3.8 * px);
    if (r.lamps) { const b = r.lamps, lg = L.g * 0.75, w3 = (b.w - 2 * lg) / 3; Q.lamps = [0, 1, 2].map(i => rect({ x: b.x + i * (w3 + lg), y: b.y, w: w3, h: b.h }, 1.7 * u, zp + 1.6 * px)); }

    /* 平安符、小擺飾（站在護墊上）、裂痕 */
    { const x = r.radar ? r.radar.x + r.radar.w + 4 * u : L.port ? 15 * u : r.tut ? r.tut.x + 8 * u : W2, y = FL.deck.topAt(L, x) - 2 * u; charm(S, P, w, q, dt, at, o, [(x - W2) * k0, -(y - yb) * k0, 0.012 - D0, (L.port ? 0.62 : 0.54) * k0 * u / 0.00091]); }
    const xs = L.port ? [W2 - 158 * u, W2 + 158 * u] : [L.W * 0.055, L.W * 0.945, L.W * 0.20, L.W * 0.80];
    toyList(R).forEach(([, m], i) => { if (i >= xs.length) return; const c = R.ensureInfo(m); if (!c) return; const x = xs[i], v = 0.24, X = (x - W2) * k0, Y = -(FL.deck.topAt(L, x) - yb) * k0, s = c.k * 0.70, wob = 0.10 * Math.sin(w.time * 5 + i * 2) * clamp(Math.abs(P.nz - 1) * 0.25, 0.05, 1); o(m, q.mul(ry(Math.PI + (x < W2 ? 0.45 : -0.45))).mul(rz(wob)), at(X * (1 + 0.16 * v), (Y + 1.5 * px) * (1 + 0.86 * v * 0.135 / D0) + 8 * px * 0.8 * (1 - v) - c.bot * s, -D0 - v * 0.135), s); });
    if (P.hp < 58) o('ck_crack', q.mul(ry(0.42)).mul(rx(0.30)), at(-0.155, 0.115, -0.555), 0.10); if (P.hp < 30) o('ck_crack', q.mul(ry(-0.55)).mul(rx(0.18)).mul(rz(2)), at(0.170, 0.070, -0.500), 0.12);
    if (R.shTex) R.drawShadows(cam.pos.clone().addScaled(q.forward(), 0.36).addScaled(up, -0.16), 0.62, 1.5);
    R.endInterior();
    O.screens = { st, deck: Q };
  }

  FL.cockpit = O;
})(window.FL);
