'use strict';
/*
 * 可動部件：依飛行狀態擺放舵面、起落架、艙門、減速板、噴嘴、機砲塔…
 * 最粗的細節層已把部件併入機身，這裡只在近距離（LOD 0 / 1）繪製。
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, approach } = FL;
  const H = () => FL.hdAir.HINGE;

  // 每種機型的部件：[網格, 鉸鏈名, 角度函式(s) → 弧度, 條件?, 額外]
  // s: { p, r, y（桿舵 −1..1）, g 起落架 0..1, sb 減速板, nz 噴嘴開度, a 攻角 }
  const door = (k) => (s) => k * Math.min(1, s.g * 2.2) * 95 * DEG;
  const gear = (k) => (s) => k * (1 - s.g) * DEG;
  const down = (s) => s.g > 0.02;
  // 左右對稱舵面：平尾（升降 + 差動滾轉）、襟副翼、方向舵
  function fighter(pre, o) {
    const L = [], h = H(), A = (n, key, f, cond, ex) => { if (h[key] || (ex && ex.p)) L.push([pre + n, h[key], f, cond, ex]); };
    A('_stR', pre + '_st', (s) => (-s.p * 16 + s.r * 6) * DEG); A('_stL', pre + '_st', (s) => (s.p * 16 + s.r * 6) * DEG, null, { mir: 1 });
    A('_flR', pre + '_fl', (s) => (s.r * 16 + s.g * 20) * DEG); A('_flL', pre + '_fl', (s) => (s.r * 16 - s.g * 20) * DEG, null, { mir: 1 });
    if (o.twin) { A('_ruR', pre + '_ru', (s) => -s.y * 24 * DEG); A('_ruL', pre + '_ru', (s) => -s.y * 24 * DEG, null, { mirP: 1 }); } else A('_ru', pre + '_ru', (s) => -s.y * 24 * DEG);
    A('_well', null, null, down, { p: [0, 0, 0] });
    A('_gn', pre + '_gn', gear(o.nose === undefined ? 100 : o.nose), down); A('_gmR', pre + '_gmR', gear(o.main || -96), down); A('_gmL', pre + '_gmL', gear((o.main || -96) * (o.side ? -1 : 1)), down);
    A('_dn', pre + '_dn', door(o.dn || 1), down); A('_dmR', pre + '_dmR', door(-1), down); A('_dmL', pre + '_dmL', door(1), down);
    for (const p of o.noz) L.push([pre + '_noz', { p, ax: [1, 0, 0] }, null, null, { morph: (s) => (s.nz - 0.25) * 0.26 }]);
    for (const x of o.extra || []) L.push(x);
    return L;
  }
  const defs = {
    f16: () => fighter('f16', { nose: -100, main: 96, noz: [[0, 0.05, 6.95]], extra: [['f16_sbU', H().f16_sbU, (s) => -s.sb * 55 * DEG, (s) => s.sb > 0.02], ['f16_sbD', H().f16_sbD, (s) => s.sb * 55 * DEG, (s) => s.sb > 0.02]] }),
    f16roc: () => defs.f16(),
    su27: () => fighter('su27', { twin: 1, nose: 100, main: 96, noz: [[1.5, -0.2, 9.27], [-1.5, -0.2, 9.27]], extra: [['su27_sbU', H().su27_sbU, (s) => -s.sb * 54 * DEG, (s) => s.sb > 0.02]] }),
    mig29: () => fighter('mig29', { twin: 1, nose: -100, main: 96, noz: [[1.25, -0.18, 7.36], [-1.25, -0.18, 7.36]] }),
    idf: () => fighter('idf', { nose: 100, main: 96, noz: [[0.42, 0, 6.76], [-0.42, 0, 6.76]] }),
    mig21: () => fighter('mig21', { nose: 100, main: 96, noz: [[0, 0, 6.72]] }),
    m2000: () => fighter('m2000', { nose: 100, main: 96, noz: [[0, 0, 6.42]] }),
    a10: () => fighter('a10', { twin: 1, nose: -100, main: -100, side: 1, noz: [[1.48, 1.02, 5.42], [-1.48, 1.02, 5.42]] })
  };
  const cache = {};
  const rig = (n) => (cache[n] !== undefined ? cache[n] : (cache[n] = defs[n] ? defs[n]() : null));

  // 平滑後的操縱狀態（舵面有作動速度，不會瞬間跳動）
  function state(a, dt) {
    const s = a._rig || (a._rig = { p: 0, r: 0, y: 0, g: 0, sb: 0, nz: 0.5 }), c = a.ctl || {};
    const k = Math.min(0.1, dt || 0.016);
    s.p = approach(s.p, clamp(c.pitch || 0, -1, 1), 9, k); s.r = approach(s.r, clamp(c.roll || 0, -1, 1), 9, k); s.y = approach(s.y, clamp(c.yaw || 0, -1, 1), 7, k);
    s.g = a.gearPos || 0; s.sb = a.sbPos || 0;
    const e = a.eng || {}; // 慢車與後燃器時噴嘴張開、軍推時收小
    s.nz = approach(s.nz, e.ab > 0.03 ? 0.55 + 0.45 * e.ab : clamp(0.75 - (e.core || 0) * 0.75, 0, 1), 3, k);
    return s;
  }

  const TV = new Vec3();
  // 畫機身＋部件；s 為 state() 或自訂姿勢
  function draw(R, name, q, pos, scale, tint, s) {
    const fin = s && s.fin ? 1 : 0, l = R.drawObject(name, q, pos, scale, tint, 1, fin ? { fin } : undefined);
    const rg = rig(name);
    if (!rg || l === undefined) return l;
    if (l >= 2 && !(s && s.g > 0.02)) return l;
    for (const [mesh, h, f, cond, ex] of rg) {
      if (cond && !cond(s)) continue;
      if (l >= 2 && !/_g[nm]/.test(mesh)) continue;
      const m = ex && (ex.mir || ex.mirP), P = (ex && ex.p) || h.p;
      TV.set(m ? -P[0] : P[0], P[1], P[2]);
      const at = q.rotate(TV).scale(scale).add(pos);
      let qq = q;
      if (f) { const A = h.ax; qq = q.mul(Quat.axisAngle(new Vec3(A[0], m ? -A[1] : A[1], m ? -A[2] : A[2]), f(s) * (m && ex.mir ? 1 : 1))); }
      R.drawObject(mesh, qq, at, scale, tint, 1, { lod: l, fin, morph: ex && ex.morph ? ex.morph(s) : 0 });
    }
    return l;
  }
  /* ---------- 地面與艦艇砲塔 ---------- 位置為砲塔座圈中心；gun 為砲管（隨砲塔轉、另加俯仰） */
  const TUR = {
    g_tank: [{ t: 'g_tank_t', p: [0, 1.36, 0.15], g: 'g_tank_g', gp: [0, 0.36, -1.20], el: [-8, 20], rate: 0.5 }],
    g_zsu: [{ t: 'g_zsu_t', p: [0, 1.38, 0.25], g: 'g_zsu_g', gp: [0, 0.54, -1.30], el: [-4, 85], rate: 1.6 }],
    g_sa8: [{ t: 'g_sa8_t', p: [0, 2.06, 0.6], rate: 1.0 }],
    g_frigate: [{ t: 'g_frigate_gun', p: [0, 7.3, -38], rate: 0.8 }, { t: 'g_ciws', p: [4.5, 11.6, 26.5], rate: 2.2, back: 1 }, { t: 'g_ciws', p: [-4.5, 11.6, 26.5], rate: 2.2, back: 1 }],
    g_patrol: [{ t: 'g_patrol_gun', p: [0, 3.65, -13], rate: 0.9 }]
  };
  const wrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
  function ground(R, u, tint, dt) {
    const l = R.drawObject(u.t.mesh, u.q, u.base, 1, tint), T = TUR[u.t.mesh];
    if (!T || l === undefined || l >= 2) return l;
    const S = u._tur || (u._tur = T.map((t) => ({ y: t.back ? Math.PI : 0, e: 0, idle: Math.random() * 6.28 })));
    const tg = u.alive && u.radar ? u.radar.target : null, inv = u.q.conj ? u.q.conj() : new Quat(-u.q.x, -u.q.y, -u.q.z, u.q.w), k = Math.min(0.1, dt || 0.016);
    T.forEach((t, i) => {
      const s = S[i], at = u.q.rotate(new Vec3(t.p[0], t.p[1], t.p[2])).add(u.base);
      let y = t.back ? Math.PI : Math.sin(performance.now() / 5200 + s.idle) * 0.35, e = 0;
      if (tg) { const d = inv.rotate(Vec3.sub(tg.pos, at)); y = Math.atan2(-d.x, -d.z); e = Math.atan2(d.y, Math.hypot(d.x, d.z)); }
      if (u.alive) { const dy = wrap(y - s.y), m = t.rate * k; s.y += clamp(dy, -m, m); s.e = approach(s.e, t.el ? clamp(e, t.el[0] * DEG, t.el[1] * DEG) : 0, 4, k); } else s.e = approach(s.e, -0.1, 1, k);
      const q = u.q.mul(Quat.axisAngle(new Vec3(0, 1, 0), s.y));
      R.drawObject(t.t, q, at, 1, tint, 1, { lod: l });
      if (t.g) R.drawObject(t.g, q.mul(Quat.axisAngle(new Vec3(1, 0, 0), s.e)), at.clone().add(q.rotate(new Vec3(t.gp[0], t.gp[1], t.gp[2]))), 1, tint, 1, { lod: l });
    });
    return l;
  }
  FL.rigs = { defs, state, draw, rig, ground, fighter, down, door, gear };
  FL.rigDraw = (R, name, pos, s) => draw(R, name, new Quat(), pos, 1, [1, 1, 1], Object.assign({ p: 0, r: 0, y: 0, g: 0, sb: 0, nz: 0.4 }, s));
})(window.FL);
