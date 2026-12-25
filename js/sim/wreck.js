'use strict';
/*
 * 打得壞的基地：機庫、塔台、作戰中心、油槽、機堡、停著的戰機、各種車輛、燈柱、風向袋、三角錐、樹……
 *  - 每個世界各有一份狀態（佈景清單 FL.scenery.list 是共用的；大廳永遠是完好的）
 *  - 爆炸（飛彈 / 火箭 / 炸彈 / 墜機 / 巨石）、機砲、雷射、龍焰都會造成損傷；油槽、油罐車、彈藥車、戰機會殉爆，連環炸
 *  - 戰區作戰：設施被毀會扣基地耐久；反過來，基地耐久因為別的原因下降（轟炸、無人機、巨龍焚燒…）時，
 *    基地裡也真的會有東西被炸掉；耐久回升（補給送達）時工兵會修好幾樣
 *  - 地勤人員不會受傷：附近一出事就跑去躲起來
 */
(function (FL) {
  const { Vec3, Quat, DEG, rand } = FL;
  const K = {
    ap_hangar: { name: '機庫', hp: 420, r: 34, h: 15, base: 4, big: 1.6, fire: 70, sink: 0.55, tilt: 5 },
    ap_hangar2: { name: '機庫', hp: 420, r: 34, h: 15, base: 4, big: 1.6, fire: 70, sink: 0.55, tilt: 5 },
    ap_tower: { name: '塔台', hp: 260, r: 9, h: 32, base: 5, big: 1.3, fire: 50, sink: 0.25, tilt: 38 },
    ap_terminal: { name: '作戰中心', hp: 360, r: 24, h: 10, base: 4, big: 1.4, fire: 60, sink: 0.5, tilt: 4 },
    ap_tank: { name: '油槽', hp: 90, r: 11, h: 12, base: 3, big: 1.8, boom: 60, fire: 90, sink: 0.6, tilt: 8 },
    ap_shelter: { name: '機堡', hp: 600, r: 22, h: 9, base: 2, big: 1.3, fire: 40, sink: 0.45, tilt: 4 },
    ap_light: { name: '燈柱', hp: 14, r: 1.4, h: 14, tilt: 84 },
    ap_sock: { name: '風向袋', hp: 8, r: 1.2, h: 6, tilt: 80 },
    f16: { name: '停放的 F-16', hp: 55, r: 8, h: 5, base: 2, big: 1.1, boom: 26, fire: 50, sink: 1.1, tilt: 9, abs: 1 },
    ap_fuel: { name: '油罐車', hp: 35, r: 5, h: 3.2, base: 1, big: 1.3, boom: 45, fire: 55, tilt: 12 },
    ap_fire: { name: '消防車', hp: 45, r: 5, h: 3.4, base: 0.5, big: 0.8, fire: 25, tilt: 10 },
    ap_jeep: { name: '吉普車', hp: 22, r: 3, h: 2, base: 0.3, big: 0.6, fire: 18, tilt: 16 },
    ap_cart: { name: '彈藥車', hp: 18, r: 2.5, h: 1.6, base: 0.3, big: 0.7, boom: 20, fire: 14, tilt: 20 },
    ap_ladder: { name: '登機梯', hp: 8, r: 1.6, h: 3, tilt: 85 },
    ap_cone: { name: '三角錐', hp: 1, r: 0.7, h: 0.8, gone: 1 },
    tree_a: { name: '樹', hp: 16, r: 3.2, h: 9, tree: 1 }, tree_b: { name: '樹', hp: 16, r: 3.2, h: 9, tree: 1 }, tree_c: { name: '樹', hp: 16, r: 3, h: 10, tree: 1 }
  };
  const CREW = { ap_crewA: 1, ap_crewB: 1, ap_crewC: 1 };
  const CHAR = [0.16, 0.14, 0.13], TREE_CHAR = [0.13, 0.11, 0.1];

  class Props {
    constructor(world) {
      this.w = world; this.map = new Map(); this.list = []; this.crew = []; this.pending = []; this.burning = []; this.fxT = 0; this.debt = 0; this.note = null;
      for (const o of FL.scenery.list) {
        if (CREW[o.n]) { const c = { o, hide: false }; this.crew.push(c); this.map.set(o, c); continue; }
        const k = K[o.n]; if (!k) continue;
        const s = o.s || 1, st = { o, k, hp: k.hp, alive: true, r: k.r * s, h: k.h * s, x: o.p.x, z: o.p.z, y: o.p.y };
        this.list.push(st); this.map.set(o, st);
      }
      this.total = this.list.reduce((a, p) => a + (p.k.base || 0), 0);
    }
    get mission() { const w = this.w; return w.theater && w.mission && w.mission.id === 'theater' ? w.mission : null; }

    near(x, y, z, R) { return Math.abs(x - 300) < 900 + R && Math.abs(z) < 1700 + R && y < FL.terrain.AIRPORT.elev + 80 + R; }

    // 爆炸：範圍內的東西依距離受損
    blast(pos, R, dmg, owner, wname, quiet) {
      if (!this.near(pos.x, pos.y, pos.z, R)) return;
      this.scare(pos.x, pos.z, R + 120);
      for (const p of this.list) {
        if (!p.alive) continue;
        const d = Math.hypot(p.x - pos.x, p.z - pos.z) - p.r;
        if (d > R || pos.y - p.y > p.h + R) continue;
        this.hurt(p, d < 2 ? dmg : dmg * (1 - d / R) * 0.85 + 6, owner, wname, quiet);
      }
    }
    // 子彈 / 光束：線段有沒有穿過哪一個設施（直立圓柱）。回傳命中的設施
    segHit(a, b) {
      const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz;
      // 先看線段離基地夠不夠近（光束很長，不能只看端點）
      { const t = L2 > 1e-6 ? Math.max(0, Math.min(1, ((300 - a.x) * dx + (0 - a.z) * dz) / L2)) : 0, cx = a.x + dx * t - 300, cz = a.z + dz * t; if (cx * cx + cz * cz > 1900 * 1900 || Math.min(a.y, b.y) > FL.terrain.AIRPORT.elev + 90) return null; }
      let best = null, bt = 2;
      for (const p of this.list) {
        if (!p.alive) continue;
        const t = L2 > 1e-6 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2)) : 0;
        const cx = a.x + dx * t - p.x, cz = a.z + dz * t - p.z;
        if (cx * cx + cz * cz > p.r * p.r) continue;
        const y = a.y + (b.y - a.y) * t;
        if (y < p.y - 1 || y > p.y + p.h) continue;
        if (t < bt) { bt = t; best = p; }
      }
      if (best) best.hitAt = new Vec3(a.x + dx * bt, a.y + (b.y - a.y) * bt, a.z + dz * bt);
      return best;
    }
    hurt(p, dmg, owner, wname, quiet) {
      if (!p.alive || dmg <= 0) return false;
      p.hp -= dmg; this.scare(p.x, p.z, 150);
      if (p.hp > 0) return false;
      this.kill(p, owner, wname, quiet ? { quiet: true } : null);
      return true;
    }
    // 附近的地勤人員跑去躲起來
    scare(x, z, R) { for (const c of this.crew) if (!c.hide && Math.hypot(c.o.p.x - x, c.o.p.z - z) < R) c.hide = true; }

    kill(p, owner, wname, opt) {
      opt = opt || {};
      const w = this.w, k = p.k, o = p.o, P = w.player;
      p.alive = false; p.hp = 0; p.deadT = w.time; p.by = owner || null;
      const at = new Vec3(p.x, p.y + Math.min(p.h * 0.5, 6), p.z);
      if (k.gone) { p.hide = true; return; }
      // 殘骸的樣子：歪一邊、陷下去、燒黑
      const tilt = (k.tilt || 0) * DEG * rand(0.75, 1.2), yaw = rand(0, 6.283);
      p.q = Quat.axisAngle(new Vec3(Math.cos(yaw), 0, Math.sin(yaw)), tilt).mul(o.q);
      p.p = new Vec3(o.p.x, o.p.y - (k.abs ? k.sink || 0 : (k.sink || 0) * p.h), o.p.z);
      p.tint = k.tree ? TREE_CHAR : CHAR;
      if (k.tree) { p.s = (o.s || 1) * 0.82; p.fire = 22; }
      else p.fire = k.fire || 0;
      if (p.fire) this.burning.push(p);
      if (w.fx) {
        if (k.tree) w.fx.burning(at, new Vec3(), false);
        else if (k.big) { w.fx.explosion(at, null, k.big); w.fx.groundImpact(new Vec3(p.x, p.y + 1, p.z), k.big * 0.8); }
        else w.fx.groundImpact(new Vec3(p.x, p.y + 1, p.z), 0.4);
      }
      if (k.big && w.sound) w.sound('boom', { pos: at.clone(), size: 0.6 + k.big * 0.6 });
      if (k.big && k.big > 1.2 && P && w.shake !== undefined && Math.hypot(p.x - P.pos.x, p.z - P.pos.z) < 1500) w.shake = Math.max(w.shake || 0, 0.4);
      if (k.boom && !opt.quiet) this.pending.push({ t: w.time + rand(0.15, 0.6), pos: at, R: k.boom, dmg: 170, owner: owner || null, name: k.name + '殉爆' });      // 殉爆（基地耐久換算出來的損壞不連鎖）
      if (k.tree) return;
      // 戰果與基地耐久
      const M = this.mission;
      if (owner && owner === P && w.stats) w.stats.wrecked = (w.stats.wrecked || 0) + 1;
      if (opt.quiet) return;
      if (M && k.base) { this.frac = (this.frac || 0) + k.base; const n = Math.floor(this.frac + 1e-6); this.frac -= n; if (n) M.base = Math.max(0, M.base - n); this.lastBase = M.base; }      // 整數整數地扣（零頭先記著）
      if (M && owner === P && k.base && M.score !== undefined) { M.score = Math.max(0, M.score - Math.round(k.base * 25)); M.lastPts = { pts: -Math.round(k.base * 25), t: w.time }; }
      const n = this.note && w.time - this.note.t < 2.5 && this.note.owner === (owner || null) ? this.note : (this.note = { t: w.time, owner: owner || null, names: [], said: false });
      n.names.push(k.name); n.t = w.time; n.base = M ? M.base : null;
    }

    // 基地耐久因為別的原因掉了（轟炸、無人機、巨龍焚燒…）：真的炸掉幾樣東西
    baseHit(amount, at) {
      this.debt += amount * this.total / 100;
      const alive = this.list.filter(p => p.alive && p.k.base);
      while (alive.length) {
        let i = Math.floor(Math.random() * alive.length);
        if (at) { let bd = Infinity; alive.forEach((p, n) => { const d = Math.hypot(p.x - at.x, p.z - at.z) * rand(0.6, 1.4); if (d < bd) { bd = d; i = n; } }); }
        const p = alive[i];
        if (p.k.base > this.debt + 0.3) { if (alive.every(q => q.k.base > this.debt + 0.3)) break; alive.splice(i, 1); continue; }
        this.debt -= p.k.base; alive.splice(i, 1);
        this.scare(p.x, p.z, 200);
        this.kill(p, null, null, { quiet: true });
      }
    }
    // 基地耐久回升：工兵修好幾樣
    repair(amount) {
      let left = amount * this.total / 100 - Math.max(0, -this.debt), n = 0;
      this.debt = Math.max(0, this.debt - amount * this.total / 100);
      const dead = this.list.filter(p => !p.alive && p.k.base && this.w.time - p.deadT > 20).sort((a, b) => b.k.base - a.k.base);
      for (const p of dead) { if (p.k.base > left + 0.3) continue; left -= p.k.base; this.fix(p); n++; }
      if (n && this.w.msg) this.w.msg('工兵修復了基地的 ' + n + ' 處設施', 'ok', 4);
    }
    fix(p) { p.alive = true; p.hp = p.k.hp; p.q = p.p = p.tint = p.s = null; p.fire = 0; p.hide = false; this.burning = this.burning.filter(b => b !== p); }

    update(dt) {
      const w = this.w, M = this.mission;
      // 殉爆
      for (let i = this.pending.length - 1; i >= 0; i--) {
        const b = this.pending[i]; if (w.time < b.t) continue;
        this.pending.splice(i, 1);
        if (w.fx) w.fx.explosion(b.pos.clone().add(new Vec3(0, 4, 0)), null, 1.4);
        if (w.sound) w.sound('boom', { pos: b.pos.clone(), size: 1.3 });
        this.blast(b.pos, b.R, b.dmg, b.owner, b.name);
        for (const a of w.aircraft) { if (!a.alive || a.crashed || a.invulnerable) continue; const d = a.pos.dist(b.pos); if (d < b.R) { const was = a.alive; a.damage(b.dmg * (1 - d / b.R) * 0.6, b.name); if (was && !a.alive && w.onKill) w.onKill(a, b.owner, b.name); } }
      }
      // 基地耐久的變化 → 看得見的損壞 / 修復
      if (M) {
        if (this.lastBase === undefined) this.lastBase = M.base;
        const d = M.base - this.lastBase; this.lastBase = M.base;
        if (d < -0.001) this.baseHit(-d, this.hitAt || null); else if (d > 0.5) this.repair(d);
      }
      // 訊息：兩秒內連著炸掉的合併成一則
      const n = this.note;
      if (n && !n.said && w.time - n.t > 0.9 && w.msg) {
        n.said = true;
        const P = w.player, what = n.names.length > 2 ? n.names[0] + '等 ' + n.names.length + ' 處設施' : n.names.join('、'), tail = n.base !== null && n.base !== undefined ? '（基地耐久 ' + Math.round(n.base) + '%）' : '';
        if (n.owner && n.owner === P) { w.msg('你炸毀了自家基地的' + what + '！' + tail, 'alert', 6); if (w.sound) w.sound('launchWarn'); }
        else if (n.owner && P && n.owner.side !== P.side) w.msg('敵軍炸毀了基地的' + what + '！' + tail, 'alert', 5);
        else w.msg('基地的' + what + '被炸毀了' + tail, 'warn', 5);
      }
      // 燒著的殘骸：火焰與黑煙；燒著的樹會把旁邊的樹也點著
      this.fxT -= dt;
      const B = this.burning;
      for (let i = B.length - 1; i >= 0; i--) { B[i].fire -= dt; if (B[i].fire <= 0) { B[i] = B[B.length - 1]; B.pop(); } }
      if (this.fxT <= 0 && B.length) {
        this.fxT = 0.2;
        const P = w.player ? w.player.pos : null, show = !!(w.fx && P && Math.abs(P.x - 300) < 9000 && Math.abs(P.z) < 9000);
        let n = 0;
        for (const p of B) {
          const k = p.k, sz = k.tree ? 0.7 : Math.max(0.6, (k.big || 0.6)) * Math.min(1, p.fire / 12 + 0.3);
          if (show && (n++ < 14 || Math.random() < 0.3)) w.fx.wreckSmoke(new Vec3(p.x + rand(-0.3, 0.3) * p.r, p.y + Math.min(p.h * 0.4, 5), p.z + rand(-0.3, 0.3) * p.r), sz, p.fire > 4 && Math.random() < 0.8);
          if (k.tree && Math.random() < 0.06) for (const q of this.list) if (q.alive && q.k.tree && Math.hypot(q.x - p.x, q.z - p.z) < 60 && Math.random() < 0.5) { this.kill(q, p.by, '火'); break; }
        }
      }
    }
    // 給繪圖用：這件佈景現在長什麼樣（沒事回傳 null）
    look(o) { const s = this.map.get(o); return s && (s.hide || s.alive === false) ? s : null; }
  }

  FL.wreck = { Props, KINDS: K };
})(window.FL);
