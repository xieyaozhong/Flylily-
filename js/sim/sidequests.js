'use strict';
/*
 * 戰區作戰的「支線任務」：每隔一陣子塔台會呼叫一件突發狀況，做完有分數與獎勵，不做也不會直接輸。
 * 一次只會有一個支線任務；種類隨戰況等級增加，同一種不會連續出現。
 *   護航運輸機、搜救飛行員、攔截巡弋飛彈、無人機蜂群、摧毀雷達站、飛彈快艇突襲、獵殺預警機、敵方王牌、攔截空運、
 *   阻止戰車縱隊、低空偵察、空中加油
 * 每個任務是一個物件：can / start / update（回傳 'win'、'part'、'lose' 或 null）/ status / marks / draw。
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand } = FL;
  const U = FL.missionUtil, GR = FL.ground, T3 = FL.types3, TH = FL.theater;
  const BASE = new Vec3(0, 0, 0);
  const RED_BFM = [['R-73', 'tip'], ['R-73', 'tip']], RED_BVR = [['R-73', 'tip'], ['R-73', 'tip'], ['R-77', 'wing'], ['R-77', 'wing']];
  const hdgTo = (a, b) => Math.atan2(b.x - a.x, -(b.z - a.z));
  const brg = (a, b) => String(Math.round(((hdgTo(a, b) / DEG) + 360) % 360)).padStart(3, '0');
  const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const km = (a, b) => (dist2(a, b) / 1000).toFixed(0);
  const at = (bearingDeg, d, y = 0, c = BASE) => new Vec3(c.x + Math.sin(bearingDeg * DEG) * d, y, c.z - Math.cos(bearingDeg * DEG) * d);
  const live = (L) => L.filter(a => a && a.alive && !a.gone);
  const mmss = (t) => { t = Math.max(0, Math.ceil(t)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
  const fighter = (lv) => (lv >= 3 ? (Math.random() < 0.5 ? 'SU27' : 'MIG29') : 'MIG21');
  const loadFor = (type, lv) => (type === 'MIG21' ? U.MIG21_LD : lv >= 5 ? RED_BVR : RED_BFM);
  const boom = (w, p, k) => { w.fx.explosion(p, null, k); w.sound('boom', { pos: p.clone(), size: k }); };
  // 撞上目標、或被打下來墜毀的巡弋飛彈 / 無人機：從世界移除（數量多，不留殘骸在清單裡）
  const sweep = (w, L) => { for (const c of L) if ((c.hitGoal || c.crashed) && !c.rm) { c.rm = true; T3.despawn(w, c); } };
  // 海上位置：確定是深水（findSpot 找不到時會退回中心點，可能在陸地上）；seaPath：兩點之間全程是可航行的深水
  const deep = (x, z) => FL.terrain.height(x, z) < -8;
  function seaSpot(cx, cz, r, rnd, size) {
    for (let k = 0; k < 5; k++) { const p = GR.findSpot(cx, cz, r * (1 + k * 0.7), 'sea', rnd, size); if (deep(p.x, p.z)) return p; }
    return null;
  }
  function seaPath(a, b) {
    for (let i = 0; i <= 24; i++) { const k = i / 24; if (FL.terrain.height(a.x + (b.x - a.x) * k, a.z + (b.z - a.z) * k) > -6) return false; }
    return true;
  }

  // 戰區計分表：新單位
  Object.assign(TH.SCORE, { C130: 150, AWACS: 400, CRUISE: 80, KDRONE: 30, EWR: 150, FAC: 100 });

  const ACES = [
    { cs: '赤鳶', type: 'SU27', tint: [1.35, 0.42, 0.38], say: '「這片天空是我的獵場。」' },
    { cs: '白梟', type: 'MIG29', tint: [1.5, 1.5, 1.55], say: '「你飛得不錯——可惜今天遇到我。」' },
    { cs: '黑鴉', type: 'SU27', tint: [0.3, 0.3, 0.34], say: '「別眨眼。」' },
    { cs: '金鵰', type: 'MIG29', tint: [1.55, 1.2, 0.42], say: '「讓我看看你值不值得我的飛彈。」' },
    { cs: '藍鬼', type: 'MIG21', tint: [0.5, 0.75, 1.6], say: '「老飛機，老飛行員。小心了，年輕人。」' }
  ];

  /* ================= 任務定義 ================= */
  const Q = {};

  // ---- 護航運輸機：把載著補給的 C-130 平安送到基地 ----
  Q.escort = {
    name: '護航運輸機', minLv: 1, pts: 400,
    start(M, w, S) {
      const p0 = at(rand(150, 235), rand(27000, 32000), 2300);
      S.tr = T3.spawnTransport(w, 'C130', p0, hdgTo(p0, BASE), [at(180, 9000), at(180, 2600), at(0, 1200)], { side: 'blue', callsign: '運輸機 天鵝 ' + (M.sq.n % 9 + 1), alt: 2300, speed: 135 });
      S.tr.t = Object.assign({}, S.tr.t, { armor: 2.6 });      // 載著補給的友軍運輸機比較耐打（約 3 枚飛彈）
      S.tr.flares = 24; S.atkT = w.settings.difficulty === 'rookie' ? 70 : 55; S.atk = []; S.flT = 0; S.wave = 0;
      S.waves = M.level >= 4 ? 2 : 1;
      return ['塔台：運輸機「' + S.tr.callsign.slice(4) + '」請求護航（方位 ' + brg(w.player.pos, p0) + '，' + km(w.player.pos, p0) + ' km）', '把來攔截的敵機打下來，護送它降落'];
    },
    spawnAtk(M, w, S) {
      const tr = S.tr, n = w.settings.difficulty === 'rookie' && M.level < 4 ? 1 : 2, a0 = rand(-70, 70);
      for (let i = 0; i < n; i++) {
        const type = fighter(M.level), pos = at(a0 + i * 9, rand(22000, 26000), tr.pos.y + rand(300, 1200), tr.pos);
        const e = U.spawnEnemy(w, type, pos, hdgTo(pos, tr.pos), 250, loadFor(type, M.level), '攔截機 ' + (S.wave + 1) + '-' + (i + 1));
        const ai = w.ai.get(e); ai.focus = tr; ai.patrolAlt = pos.y;
        S.atk.push(e);
      }
      S.wave++;
      w.msg('敵機衝著運輸機來了！' + n + ' 架，方位 ' + brg(w.player.pos, S.atk[S.atk.length - 1].pos) + '，' + km(w.player.pos, S.atk[S.atk.length - 1].pos) + ' km', 'alert', 5);
    },
    update(M, w, S, dt) {
      const tr = S.tr, d = dist2(tr.pos, BASE);
      if (!tr.alive) return 'lose';
      // 進場下降：離基地越近飛得越低、越慢
      const ai = w.ai.get(tr);
      if (ai) { ai.alt = FL.terrain.surface(tr.pos.x, tr.pos.z) + clamp(d / 22000, 0.05, 1) * 2300; ai.speed = d < 6000 ? 95 : 135; }
      if (d < 1700) { S.landed = true; T3.despawn(w, tr); M.sq.parked = true; return 'win'; }
      S.atkT -= dt;
      if (S.atkT <= 0 && S.wave < S.waves && d > 9000) { this.spawnAtk(M, w, S); S.atkT = 75; }
      // 運輸機的自衛熱焰彈：紅外線飛彈進到 3.5 km 內就開始丟
      S.flT -= dt;
      if (S.flT <= 0 && tr.flares > 0 && w.missiles.some(m => m.alive && m.target === tr && m.d.seeker === 'IR' && m.pos.dist(tr.pos) < 3500)) { S.flT = 0.6; w.dispense(tr, 'flare'); }
      if (tr.hp < 60 && !S.hurt) { S.hurt = true; w.msg(tr.callsign + '：「我們中彈了！還撐得住，快把他們趕走！」', 'alert', 5); }
      return null;
    },
    status(M, w, S) { return '距基地 ' + km(S.tr.pos, BASE) + ' km' + (S.tr.hp < 100 ? ' · 機體 ' + Math.round(S.tr.hp) + '%' : '') + (live(S.atk).length ? ' · 攔截機 ×' + live(S.atk).length : ''); },
    marks(M, w, S) { return [{ pos: S.tr.pos, label: '運輸機', ok: true }]; },
    win(M, w) { M.base = Math.min(100, M.base + 10); return '運輸機安全降落，補給送達：基地耐久 +10%（' + M.base + '%）'; },
    lose() { return '運輸機被擊落了……'; },
    end(M, w, S) { for (const e of S.atk) { const ai = w.ai.get(e); if (ai) ai.focus = null; } }
  };

  // ---- 搜救：飛行員跳傘落海，敵方快艇要來抓人 ----
  Q.rescue = {
    name: '搜救飛行員', minLv: 1, pts: 300,
    start(M, w, S) {
      const rnd = GR.seeded(900 + M.sq.n * 13), c = M.cvn && M.cvn.alive ? M.cvn.pos : new Vec3(-6000, 0, -9000);
      let raft = null, bp = null;
      for (let k = 0; k < 8 && !bp; k++) {
        raft = seaSpot(c.x + rand(-5000, 3000), c.z - rand(3500, 8000), 1800, rnd, 60);
        if (!raft || (M.cvn && dist2(raft, M.cvn.pos) < 1500)) continue;
        for (let j = 0; j < 6 && !bp; j++) { const q = seaSpot(raft.x + rand(-2500, 2500), raft.z - rand(3600, 4600), 800, rnd, 40); if (q && seaPath(q, raft)) bp = q; }
      }
      if (!bp) return false;
      S.raft = raft; S.raft.y = 0.4;
      S.boat = GR.spawn(w, 'FAC', bp.x, bp.z, hdgTo(bp, S.raft), { route: [S.raft.clone()], loop: false, speed: 19, callsign: '敵方快艇' }); S.boat.speed = 14;
      S.kit = 0; S.smT = 0; S.flareT = 4;
      return ['塔台：飛行員落海，在救生筏上發信號（方位 ' + brg(w.player.pos, S.raft) + '，' + km(w.player.pos, S.raft) + ' km）', '300 m 以下低飛通過投救生包；敵方快艇正趕去抓人'];
    },
    update(M, w, S, dt) {
      const P = w.player, b = S.boat;
      // 信號煙與信號彈
      S.smT -= dt; if (S.smT <= 0) { S.smT = 0.14; w.fx.spawn({ p: new Vec3(S.raft.x + 1.4, 1.0, S.raft.z + 0.6), v: new Vec3(rand(1.5, 3.5), rand(7, 11), rand(-0.8, 0.8)), life: rand(7, 10), s0: 0.9, s1: 20, c0: [1, 0.42, 0.08, 0.36], c1: [1, 0.62, 0.32, 0], drag: 0.25, fadeIn: 0.25 }); }
      S.flareT -= dt; if (S.flareT <= 0) { S.flareT = 9; w.flares.push({ pos: new Vec3(S.raft.x, 2, S.raft.z), vel: new Vec3(rand(-3, 3), 62, rand(-3, 3)), t: 0, life: 5, alive: true, isFlare: true }); }
      if (b.alive && dist2(b.base, S.raft) < 260) return 'lose';
      if (!S.kit) {
        if (P.alive && dist2(P.pos, S.raft) < 320 && P.pos.y < 320) {
          S.kit = 1; S.wait = b.alive ? 40 : 12;
          w.msg('救生包投下！救援隊已出發，再守住 ' + S.wait + ' 秒', 'ok', 5); w.sound('pickup');
          S.crate = { pos: new Vec3(P.pos.x, P.pos.y - 4, P.pos.z), vy: 0 };
        }
      } else {
        if (S.crate) { S.crate.vy = Math.max(S.crate.vy - 9.8 * dt, -14); S.crate.pos.y += S.crate.vy * dt; S.crate.pos.x += (S.raft.x + 6 - S.crate.pos.x) * dt; S.crate.pos.z += (S.raft.z - S.crate.pos.z) * dt; if (S.crate.pos.y < 0.5) { w.fx.waterSplash(S.crate.pos); S.crate = null; } }
        S.wait -= dt * (b.alive ? 1 : 3);
        if (S.wait <= 0) return 'win';
      }
      if (b.alive && !S.near && dist2(b.base, S.raft) < 1800) { S.near = true; w.msg('敵方快艇離救生筏不到 2 km 了！', 'alert', 4); }
      return null;
    },
    status(M, w, S) { return (S.kit ? '救援趕來中 ' + Math.ceil(S.wait) + ' 秒' : '低飛通過救生筏') + (S.boat.alive ? ' · 快艇距離 ' + (dist2(S.boat.base, S.raft) / 1000).toFixed(1) + ' km' : ' · 快艇已擊沉'); },
    marks(M, w, S) { const L = [{ pos: S.raft, label: S.kit ? '救生筏' : '救生筏（低飛通過）', ok: true }]; if (S.boat.alive) L.push({ pos: S.boat.pos, label: '快艇' }); return L; },
    draw(R, M, w, S, time) {
      R.drawObject('sq_raft', Quat.fromEuler(time * 0.07, Math.sin(time * 1.3) * 0.05, Math.sin(time * 0.9) * 0.06), new Vec3(S.raft.x, Math.sin(time * 1.1) * 0.15, S.raft.z), 1);
      if (S.crate) { R.drawObject('crate', Quat.fromEuler(time * 0.4, 0, 0), S.crate.pos, 0.5); R.drawObject('chute', Quat.fromEuler(time * 0.4, 0, 0), S.crate.pos.clone().add(new Vec3(0, 0.3, 0)), 0.65); }
    },
    win(M) { const more = M.lives < 3; if (more) M.lives++; return '飛行員獲救！' + (more ? '他歸隊後多了一架備用機（備用機 ×' + M.lives + '）' : '（備用機已滿）'); },
    lose() { return '飛行員被敵方快艇抓走了……'; },
    end(M, w, S) { if (S.boat.alive) { S.boat.route = [new Vec3(S.boat.base.x, 0, S.boat.base.z - 40000)]; S.boat.routeI = 0; S.boat.maxSpeed = 21; S.boat.leaveT = w.time; M.sq.leaving.push(S.boat); } }
  };

  // ---- 攔截巡弋飛彈：貼海飛向基地 ----
  Q.cruise = {
    name: '攔截巡弋飛彈', minLv: 2, pts: 350,
    start(M, w, S) {
      const n = M.level >= 5 ? 4 : w.settings.difficulty === 'rookie' ? 2 : 3, b0 = rand(295, 345), goal = new Vec3(320, 0, -60);
      S.all = []; S.hits = 0; S.n = n;
      for (let i = 0; i < n; i++) {
        const p = at(b0 + (i - (n - 1) / 2) * 4, 34000 + i * 1700, 140);
        S.all.push(T3.spawnSeeker(w, 'CRUISE', p, goal, { speed: 205, agl: 95, weave: 320, hitR: 220, callsign: '巡弋飛彈 ' + (i + 1), onHit: (ac) => {
          S.hits++; M.base = Math.max(0, M.base - 4);
          const gp = new Vec3(goal.x + rand(-180, 180), FL.terrain.surface(goal.x, goal.z) + 2, goal.z + rand(-260, 260));
          boom(w, gp, 2.2); w.fx.groundImpact(gp, 1.6); w.shake = Math.max(w.shake || 0, 0.5);
          w.msg(ac.callsign + ' 擊中基地！基地耐久 ' + M.base + '%', 'alert', 5);
        } }));
      }
      return ['警報：' + n + ' 枚巡弋飛彈貼海飛向基地！方位 ' + brg(w.player.pos, S.all[0].pos) + '，' + km(w.player.pos, S.all[0].pos) + ' km', '用飛彈或機砲攔截；每枚命中基地 −4%'];
    },
    update(M, w, S) {
      sweep(w, S.all);
      if (S.all.some(c => c.alive)) return null;
      return S.hits === 0 ? 'win' : S.hits < S.n ? 'part' : 'lose';
    },
    status(M, w, S) { const L = live(S.all); return '剩 ' + L.length + ' 枚' + (L.length ? ' · 最近的距基地 ' + (Math.min(...L.map(c => dist2(c.pos, BASE))) / 1000).toFixed(0) + ' km' : '') + (S.hits ? ' · 已命中 ' + S.hits : ''); },
    marks(M, w, S) { return live(S.all).map(c => ({ pos: c.pos, label: '巡弋飛彈' })); },
    win() { return '巡弋飛彈全數攔截！'; },
    part(M, w, S) { return '攔下 ' + (S.n - S.hits) + ' 枚，' + S.hits + ' 枚擊中基地'; },
    lose() { return '巡弋飛彈全部命中基地……'; }
  };

  // ---- 無人機蜂群：慢吞吞但數量多，撞航艦或基地 ----
  Q.swarm = {
    name: '無人機蜂群', minLv: 2, pts: 300,
    start(M, w, S) {
      const n = w.settings.difficulty === 'rookie' ? 6 : M.level >= 4 ? 10 : 8, cv = M.cvn && M.cvn.alive && Math.random() < 0.5 ? M.cvn : null;
      S.goal = cv; S.all = []; S.hits = 0; S.n = n;
      const c = cv ? cv.pos : new Vec3(330, 0, 40), b0 = cv ? rand(300, 390) : rand(40, 120), c0 = at(b0, cv ? 13500 : 15000, 0, c);
      for (let i = 0; i < n; i++) {
        const p = new Vec3(c0.x + rand(-1300, 1300), 0, c0.z + rand(-1300, 1300)); p.y = FL.terrain.surface(p.x, p.z) + rand(220, 420);
        S.all.push(T3.spawnSeeker(w, 'KDRONE', p, cv || new Vec3(c.x + rand(-250, 250), 0, c.z + rand(-300, 300)), { speed: rand(52, 60), agl: rand(200, 380), weave: 500, hitR: cv ? 150 : 170, turn: 25, callsign: '自殺無人機 ' + (i + 1), onHit: (ac) => {
          S.hits++;
          if (cv) { if (cv.alive) cv.damage(15, '自殺無人機'); boom(w, ac.pos.clone(), 1.2); w.msg('自殺無人機撞上我方航艦！（航艦 ' + Math.round(cv.hp) + '%）', 'alert', 4); }
          else { M.base = Math.max(0, M.base - 1); const gp = new Vec3(ac.pos.x, FL.terrain.surface(ac.pos.x, ac.pos.z) + 1, ac.pos.z); boom(w, gp, 1.3); w.fx.groundImpact(gp, 1); w.msg('自殺無人機撞進基地！基地耐久 ' + M.base + '%', 'alert', 4); }
        } }));
      }
      return ['警報：' + n + ' 架自殺無人機飛向' + (cv ? '我方航艦' : '基地') + '！方位 ' + brg(w.player.pos, c0) + '，' + km(w.player.pos, c0) + ' km', '飛得很慢（約 110 kt）：收油門用機砲最划算'];
    },
    update(M, w, S) {
      sweep(w, S.all);
      if (S.all.some(c => c.alive)) return null;
      return S.hits === 0 ? 'win' : S.hits <= S.n * 0.4 ? 'part' : 'lose';
    },
    status(M, w, S) { const L = live(S.all), g = S.goal ? S.goal.pos : BASE; return '剩 ' + L.length + ' 架' + (L.length ? ' · 最近的還有 ' + (Math.min(...L.map(c => dist2(c.pos, g))) / 1000).toFixed(1) + ' km' : '') + (S.hits ? ' · 已撞上 ' + S.hits : ''); },
    marks(M, w, S) { const L = live(S.all); if (!L.length) return []; const c = new Vec3(); for (const a of L) c.add(a.pos); return [{ pos: c.scale(1 / L.length), label: '無人機群 ×' + L.length }]; },
    win() { return '無人機蜂群全數擊落！'; },
    part(M, w, S) { return '打下 ' + (S.n - S.hits) + ' 架，' + S.hits + ' 架撞上目標'; },
    lose(M, w, S) { return '太多無人機突破防線（' + S.hits + ' 架）'; }
  };

  // ---- 摧毀雷達站：開著的時候敵機來得更快 ----
  Q.radar = {
    name: '摧毀預警雷達站', minLv: 2, pts: 300, time: 330,
    can() { return true; },
    start(M, w, S) {
      const rnd = GR.seeded(500 + M.sq.n * 17), C = [[10500, -4500], [12500, 3500], [8500, -9500], [-9500, 7500], [14500, -8000]];
      let p = null;
      for (let i = 0; i < C.length && !p; i++) { const c = C[(M.sq.n + i) % C.length], q = GR.findSpot(c[0], c[1], 1800, 'land', rnd); if (q.y > 3 && dist2(q, BASE) > 6000) p = q; }
      p = p || GR.findSpot(11000, -3000, 4000, 'land', rnd);
      S.ewr = GR.spawn(w, 'EWR', p.x, p.z, rnd() * 6, { callsign: '預警雷達站' });
      S.guard = [];
      for (let i = 0; i < 2; i++) { const g = GR.findSpot(p.x + (i ? 260 : -240), p.z + (i ? -220 : 250), 160, 'land', rnd); S.guard.push(GR.spawn(w, 'AAA', g.x, g.z, rnd() * 6, { callsign: 'ZSU-23-4' })); }
      return ['塔台：敵方架起預警雷達站（方位 ' + brg(w.player.pos, p) + '，' + km(w.player.pos, p) + ' km），有兩輛防空砲', '雷達開著時敵機來得更快：' + mmss(this.time) + ' 內摧毀它'];
    },
    update(M, w, S, dt) {
      if (!S.ewr.alive) return 'win';
      if (M.level >= 3 && !live(M.fighters).length) M.waveT -= dt * 0.5;     // 戰鬥機波次倒數加快 50%
      if (S.t > this.time) return 'lose';
      return null;
    },
    status(M, w, S) { return '剩 ' + mmss(this.time - S.t) + ' · 雷達 ' + Math.round(S.ewr.hp / S.ewr.t.hp * 100) + '%' + (live(S.guard).length ? ' · 防空砲 ×' + live(S.guard).length : ''); },
    marks(M, w, S) { return [{ pos: S.ewr.pos, label: '雷達站' }]; },
    win(M) { M.waveT += 45; return '雷達站摧毀！敵方失去預警，下一波敵機延後'; },
    lose(M) { M.waveT = Math.min(M.waveT, 8); return '雷達站完成任務後撤離：敵機已經在路上了'; },
    end(M, w, S) { if (S.ewr.alive) { S.ewr.alive = false; S.ewr.gone = true; if (S.ewr.radar) S.ewr.radar.target = null; } for (const g of S.guard) if (g.alive) { g.leaveT = w.time - 50; M.sq.leaving.push(g); } }
  };

  // ---- 飛彈快艇突襲：衝向我方航艦發射反艦飛彈 ----
  Q.boats = {
    name: '飛彈快艇突襲', minLv: 2, pts: 350,
    can(M) { return !!(M.cvn && M.cvn.alive); },
    start(M, w, S) {
      const cv = M.cvn, rnd = GR.seeded(700 + M.sq.n * 11), n = M.level >= 4 ? 4 : 3;
      let pts = null;
      for (let k = 0; k < 10 && !pts; k++) {
        const b0 = rand(300, 400), L = [];
        for (let i = 0; i < n; i++) { const c = at(b0 + (i - (n - 1) / 2) * 7, 7700 + (i % 2) * 450, 0, cv.pos), p = seaSpot(c.x, c.z, 400, rnd, 40); if (p && seaPath(p, cv.pos)) L.push(p); }
        if (L.length === n) pts = L;
      }
      if (!pts) return false;
      S.boats = []; S.msl = []; S.hits = 0; S.n = n; S.shot = 0;
      pts.forEach((p, i) => S.boats.push(GR.spawn(w, 'FAC', p.x, p.z, hdgTo(p, cv.pos), { route: [new Vec3(cv.pos.x, 0, cv.pos.z)], loop: false, speed: 21, callsign: '飛彈快艇 ' + (i + 1) })));
      return ['警報：' + n + ' 艘飛彈快艇衝向我方航艦！方位 ' + brg(w.player.pos, S.boats[0].pos) + '，' + km(w.player.pos, S.boats[0].pos) + ' km', '3.5 km 內會發射反艦飛彈：先擊沉，或把飛彈打下來'];
    },
    update(M, w, S) {
      const cv = M.cvn;
      for (const b of S.boats) {
        if (!b.alive || b.fired) continue;
        if (cv.alive && dist2(b.base, cv.pos) < 3500) {
          b.fired = true; S.shot++;
          const p = b.toWorld([0, 5, -8]);
          S.msl.push(T3.spawnSeeker(w, 'CRUISE', p, cv, { speed: 190, agl: 62, hitR: 140, callsign: '反艦飛彈', onHit: (ac) => { S.hits++; if (cv.alive) cv.damage(42, '反艦飛彈'); boom(w, ac.pos.clone(), 2); w.shake = Math.max(w.shake || 0, 0.4); w.msg('反艦飛彈命中我方航艦！（航艦 ' + Math.round(cv.hp) + '%）', 'alert', 5); } }));
          w.fx.launchDust(p, true); w.sound('launch', { pos: p.clone(), own: false });
          w.msg(b.callsign + ' 發射反艦飛彈！', 'alert', 4);
          // 射完掉頭撤退
          b.route = [new Vec3(b.base.x + (b.base.x - cv.pos.x) * 12, 0, b.base.z + (b.base.z - cv.pos.z) * 12)]; b.routeI = 0;
        }
      }
      sweep(w, S.msl);
      if (!cv.alive) return 'lose';
      if (S.msl.some(c => c.alive)) return null;
      if (S.boats.some(b => b.alive && !b.fired)) return null;
      return S.hits === 0 ? 'win' : 'lose';
    },
    status(M, w, S) { const L = S.boats.filter(b => b.alive && !b.fired), m = live(S.msl); return (L.length ? '快艇 ×' + L.length + ' · 最近的距航艦 ' + (Math.min(...L.map(b => dist2(b.base, M.cvn.pos))) / 1000).toFixed(1) + ' km' : '快艇已清除') + (m.length ? ' · 反艦飛彈 ×' + m.length : ''); },
    marks(M, w, S) { return S.boats.filter(b => b.alive && !b.fired).map(b => ({ pos: b.pos, label: '快艇' })).concat(live(S.msl).map(c => ({ pos: c.pos, label: '反艦飛彈' }))); },
    win(M, w, S) { return S.shot ? '航艦毫髮無傷：射出來的反艦飛彈全被攔下！' : '快艇全數擊沉，航艦平安！'; },
    lose(M) { return M.cvn.alive ? '反艦飛彈命中我方航艦（航艦 ' + Math.round(M.cvn.hp) + '%）' : '我方航艦被擊沉了……'; },
    end(M, w, S) { for (const b of S.boats) if (b.alive) { b.leaveT = w.time; M.sq.leaving.push(b); } }
  };

  // ---- 獵殺預警機：牠在天上的時候，敵機來得更快 ----
  Q.awacs = {
    name: '獵殺空中預警機', minLv: 3, pts: 500, time: 360,
    start(M, w, S) {
      const c = at(rand(-25, 40), rand(38000, 44000), 8200);
      S.aw = T3.spawnOrbiter(w, 'AWACS', c, { r: 6500, speed: 140, callsign: '預警機', side: 'red' });
      S.esc = [];
      for (let i = 0; i < 2; i++) {
        const type = fighter(M.level), pos = S.aw.pos.clone().add(new Vec3(rand(-2500, 2500), 500 + i * 300, rand(-2500, 2500)));
        const e = U.spawnEnemy(w, type, pos, hdgTo(pos, w.player.pos), 240, loadFor(type, M.level), '護衛 ' + (i + 1));
        w.ai.get(e).patrolAlt = 8500; S.esc.push(e);
      }
      return ['塔台：敵方預警機出現在北方（方位 ' + brg(w.player.pos, c) + '，' + km(w.player.pos, c) + ' km，27,000 ft）', '牠在天上時敵機來得更快：' + mmss(this.time) + ' 內擊落（約需 2 枚飛彈）'];
    },
    update(M, w, S, dt) {
      const a = S.aw;
      if (!a.alive) return 'win';
      if (M.level >= 3 && !live(M.fighters).length) M.waveT -= dt * 0.6;
      if (S.t > this.time && !S.leave) { S.leave = true; const ai = w.ai.get(a); if (ai) { ai.c = new Vec3(a.pos.x, a.pos.y, a.pos.z - 90000); ai.r = 3000; } w.msg('預警機開始往北撤離……', 'warn', 4); }
      if (S.leave && (S.t > this.time + 70 || dist2(a.pos, BASE) > 75000)) { T3.despawn(w, a); return 'lose'; }
      return null;
    },
    status(M, w, S) { return (S.leave ? '撤離中' : '剩 ' + mmss(this.time - S.t)) + ' · 預警機 ' + Math.round(S.aw.hp) + '%' + (live(S.esc).length ? ' · 護衛 ×' + live(S.esc).length : ''); },
    marks(M, w, S) { return [{ pos: S.aw.pos, label: '預警機' }]; },
    win(M) { M.waveT += 60; return '預警機擊落！敵方的眼睛瞎了，下一波敵機延後'; },
    lose() { return '預警機完成任務後返航'; }
  };

  // ---- 敵方王牌：特殊塗裝、王牌身手、比較耐打 ----
  Q.ace = {
    name: '敵方王牌', minLv: 3, pts: 600, time: 420,
    start(M, w, S) {
      const A = ACES[M.sq.aceN++ % ACES.length], P = w.player;
      const pos = at(rand(0, 360), rand(24000, 29000), clamp(P.pos.y + rand(-500, 1500), 2500, 8000), P.pos);
      // 身手比玩家選的難度高一級（新手 → 老手，其他 → 王牌）；新手難度與戰況 4 以下只帶短程飛彈
      const d = w.settings.difficulty, bvr = d === 'ace' || (d !== 'rookie' && M.level >= 5);
      const e = U.spawnEnemy(w, A.type, pos, hdgTo(pos, P.pos), 260, A.type === 'MIG21' ? U.MIG21_LD : bvr ? RED_BVR : RED_BFM, '王牌 ' + A.cs);
      e.t = Object.assign({}, e.t, { tag: '王牌 ' + A.cs, armor: (e.t.armor || 1) * 1.7 });
      e.livery = A.tint; e.flares = 40; e.chaff = 40; e.isAce = true;
      const ai = new FL.AIPilot(e, d === 'rookie' ? 'veteran' : 'ace'); ai.patrolAlt = pos.y; ai.lastRadar = 10; ai.lastIR = 4; w.ai.set(e, ai);     // 剛進場先不開火：給玩家反應時間
      S.ace = e; S.A = A;
      return ['警告：敵方王牌「' + A.cs + '」進入戰區！方位 ' + brg(P.pos, pos) + '，' + km(P.pos, pos) + ' km', A.cs + '：' + A.say];
    },
    update(M, w, S) {
      const e = S.ace;
      if (!e.alive) return 'win';
      if (S.t > this.time) {
        if (!S.leave) { S.leave = true; const ai = w.ai.get(e); if (ai) { ai.focus = null; } w.msg(S.A.cs + '：「今天就到這裡。下次見。」', 'warn', 4); S.leaveT = S.t; e.easter = true; w.ai.set(e, { update(dt) { e.ctl.roll = clamp(-e.data.roll * 2, -1, 1); e.ctl.pitch = clamp((0.12 - e.data.pitch) * 2, -0.4, 0.6); e.ctl.throttle = 1; } }); }
        if (S.t > S.leaveT + 25 || e.pos.dist(w.player.pos) > 28000) { T3.despawn(w, e); return 'lose'; }
      }
      return null;
    },
    status(M, w, S) { return (S.leave ? '脫離中' : '剩 ' + mmss(this.time - S.t)) + ' · ' + S.A.cs + ' ' + Math.round(Math.max(0, S.ace.hp)) + '% · ' + km(S.ace.pos, w.player.pos) + ' km'; },
    marks(M, w, S) { return [{ pos: S.ace.pos, label: '王牌 ' + S.A.cs }]; },
    win(M, w, S) { return '擊落王牌「' + S.A.cs + '」！'; },
    lose(M, w, S) { return '王牌「' + S.A.cs + '」脫離戰區'; }
  };

  // ---- 攔截空運：兩架敵方運輸機橫越北方 ----
  Q.airlift = {
    name: '攔截敵方空運', minLv: 3, pts: 450,
    start(M, w, S) {
      const dir = Math.random() < 0.5 ? 1 : -1, z = -rand(22000, 28000), y = 4200;
      const p0 = new Vec3(dir * 27000, y, z), p1 = new Vec3(-dir * 60000, y, z - 4000);
      S.all = [0, 1].map(i => T3.spawnTransport(w, 'C130', p0.clone().add(new Vec3(dir * i * 1500, i * 150, i * 900)), hdgTo(p0, p1), [p1.clone()], { side: 'red', callsign: '敵運輸機 ' + (i + 1), alt: y + i * 150, speed: 140 }));
      S.esc = [];
      for (let i = 0; i < 2; i++) {
        const type = fighter(M.level), pos = p0.clone().add(new Vec3(-dir * 1500 + i * 800, 600, -1500 + i * 3000));
        const e = U.spawnEnemy(w, type, pos, hdgTo(p0, p1), 240, loadFor(type, M.level), '空運護衛 ' + (i + 1));
        w.ai.get(e).patrolAlt = y + 600; S.esc.push(e);
      }
      S.exitX = -dir * 27000; S.dir = dir; S.out = 0;
      return ['塔台：兩架敵方運輸機橫越北方（方位 ' + brg(w.player.pos, p0) + '，' + km(w.player.pos, p0) + ' km，14,000 ft）', '飛出戰區前擊落；放走的話下一波敵機會變多'];
    },
    update(M, w, S) {
      for (const a of S.all) if (a.alive && (a.pos.x - S.exitX) * -S.dir > 0 && !a.out) { a.out = true; S.out++; T3.despawn(w, a); }
      if (S.all.some(a => a.alive)) return null;
      return S.out === 0 ? 'win' : S.out === 1 ? 'part' : 'lose';
    },
    status(M, w, S) { const L = live(S.all); return '運輸機 ×' + L.length + (L.length ? ' · 還有 ' + (Math.min(...L.map(a => Math.abs(a.pos.x - S.exitX))) / 1000).toFixed(0) + ' km 飛出戰區' : '') + (live(S.esc).length ? ' · 護衛 ×' + live(S.esc).length : ''); },
    marks(M, w, S) { return live(S.all).map(a => ({ pos: a.pos, label: '敵運輸機' })); },
    win() { return '敵方空運全數擊落，增援泡湯！'; },
    part(M) { M.sq.extra = (M.sq.extra || 0) + 1; return '擊落一架，另一架逃走：下一波敵機 +1 架'; },
    lose(M) { M.sq.extra = (M.sq.extra || 0) + 2; return '敵方增援抵達：下一波敵機 +2 架'; }
  };

  // 兩點之間全程是車輛開得過去的陸地（不涉水、不爬陡坡）
  function landPath(a, b) {
    for (let i = 0; i <= 36; i++) { const k = i / 36, x = a.x + (b.x - a.x) * k, z = a.z + (b.z - a.z) * k; if (FL.terrain.height(x, z) < 1.5 || GR.slope(x, z) > 0.32) return false; }
    return true;
  }

  // ---- 阻止戰車縱隊：敵方戰車沿陸路朝基地推進 ----
  Q.cas = {
    name: '阻止戰車縱隊', minLv: 2, pts: 350, time: 300,
    start(M, w, S) {
      const rnd = GR.seeded(900 + M.sq.n * 31);
      let a = null, b = null;
      for (let i = 0; i < 24 && !a; i++) {
        const bearing = rnd() * 360, p = at(bearing, 6000 + rnd() * 1000), q = at(bearing, 2300);
        if (FL.terrain.height(p.x, p.z) > 2 && landPath(p, q)) { a = p; b = q; }
      }
      if (!a) return false;
      const n = M.level >= 4 ? 4 : 3, types = [];
      for (let i = 0; i < n; i++) types.push('TANK');
      if (w.settings.difficulty !== 'rookie') types.splice(1, 0, 'AAA');      // 縱隊裡夾一輛自走防空砲
      S.col = GR.convoy(w, types, [a, b], { speed: 13, gap: 42, name: '戰車縱隊', loop: false });
      S.tanks = S.col.filter(u => u.typeKey === 'TANK'); S.n = S.tanks.length; S.d = dist2(a, BASE);
      return ['塔台：敵方戰車縱隊逼近基地（方位 ' + brg(w.player.pos, a) + '，' + km(w.player.pos, a) + ' km）',
        S.n + ' 輛戰車' + (types.length > n ? '＋防空砲' : '') + '：開到基地 2.5 km 前全部摧毀'];
    },
    update(M, w, S, dt) {
      const L = live(S.tanks);
      if (!L.length) return 'win';
      S.d = Math.min(...L.map(u => dist2(u.pos, BASE)));
      if (S.d < 2500 || S.t > this.time) return S.n - L.length >= S.n / 2 ? 'part' : 'lose';
      return null;
    },
    status(M, w, S) { return '剩 ' + mmss(this.time - S.t) + ' · 戰車 ×' + live(S.tanks).length + ' · 離基地 ' + (S.d / 1000).toFixed(1) + ' km'; },
    marks(M, w, S) { const L = live(S.tanks); return L.length ? [{ pos: L[0].pos, label: '戰車縱隊' }] : []; },
    win(M) { M.base = Math.min(100, M.base + 5); return '戰車縱隊被擋下來了！基地耐久 +5%'; },
    part(M) { M.base = Math.max(1, M.base - 4); return '漏掉的戰車砲擊了基地外圍（基地 −4%）'; },
    lose(M) { M.base = Math.max(1, M.base - 8); return '戰車縱隊開到基地外圍開火（基地 −8%）'; },
    end(M, w, S) { for (const u of S.col) if (u.alive) { u.maxSpeed = 0; u.leaveT = w.time - 60; M.sq.leaving.push(u); } }
  };

  // ---- 低空偵察：飛過三個敵方據點上空拍照 ----
  Q.recon = {
    name: '低空偵察', minLv: 1, pts: 300, time: 300,
    start(M, w, S) {
      const rnd = GR.seeded(1300 + M.sq.n * 13), pts = [];
      const C = [[9000, -6000], [12500, 2500], [7000, 9000], [-8000, 8500], [13500, -10000], [-10500, -4000], [5000, -12000], [-6000, 12000]];
      for (let i = 0; i < C.length && pts.length < 3; i++) {
        const c = C[(M.sq.n * 3 + i) % C.length], q = GR.findSpot(c[0], c[1], 1500, 'land', rnd);
        if (q.y > 3 && dist2(q, BASE) > 5000 && pts.every(o => dist2(o, q) > 3000)) pts.push(q);
      }
      if (pts.length < 3) return false;
      S.pts = pts.map(p => ({ pos: new Vec3(p.x, p.y + 15, p.z), gy: p.y, done: false })); S.units = [];
      for (const p of pts) {
        // 每個據點有兩輛卡車（拍照的對象，也可以順手炸掉）；戰況 3 起多一輛防空砲
        for (let k = 0; k < 2; k++) { const g = GR.findSpot(p.x + (k ? 40 : -35), p.z + (k ? 25 : -30), 60, 'land', rnd); S.units.push(GR.spawn(w, 'TRUCK', g.x, g.z, rnd() * 6, { callsign: '補給據點' })); }
        if (M.level >= 3) { const g = GR.findSpot(p.x + 190, p.z - 170, 120, 'land', rnd); S.units.push(GR.spawn(w, 'AAA', g.x, g.z, rnd() * 6, { callsign: 'ZSU-23-4' })); }
      }
      return ['塔台：需要三個敵方據點的低空照片' + (M.level >= 3 ? '（有防空砲）' : ''), '從標記上空 450 m 以下飛過：' + mmss(this.time) + ' 內拍完'];
    },
    update(M, w, S, dt) {
      const P = w.player;
      if (P.alive) for (const q of S.pts) {
        if (q.done || dist2(P.pos, q.pos) > 700 || P.pos.y - q.gy > 450) continue;
        q.done = true; w.msg('📷 拍到了（' + S.pts.filter(x => x.done).length + ' / 3）', 'ok', 3); w.sound('click');
      }
      const n = S.pts.filter(x => x.done).length;
      if (n === 3) return 'win';
      if (S.t > this.time) return n ? 'part' : 'lose';
      return null;
    },
    status(M, w, S) { return '剩 ' + mmss(this.time - S.t) + ' · 已拍 ' + S.pts.filter(x => x.done).length + ' / 3 · 低於 450 m'; },
    marks(M, w, S) { return S.pts.filter(q => !q.done).map(q => ({ pos: q.pos, label: '偵察點' })); },
    win(M) { M.waveT += 40; return '照片回傳成功！掌握敵方動向，下一波敵機延後'; },
    part() { return '只拍到一部分照片'; },
    lose() { return '沒拍到照片，偵察任務取消'; },
    end(M, w, S) { for (const u of S.units) if (u.alive) { u.leaveT = w.time - 50; M.sq.leaving.push(u); } }
  };

  // ---- 空中加油：跟在加油機後面保持位置 ----
  Q.tanker = {
    name: '空中加油', minLv: 1, pts: 250, time: 300, need: 8,      // 5 分鐘：最慢的 A-10 從 15 km 外追上去也來得及
    // 只有戰機能加油（噴射背包、飛龍等特殊飛行單位不出這個任務）
    can(M, w) { const P = w.player; return !!(P && P.alive && !P.isJetpack && !(P.t && P.t.jetpack)); },
    start(M, w, S) {
      // 盤旋航線要避開山區：整圈（含內外 800 m）的地形都比航高低 900 m 以上；找不到就到海灣上空
      const ringMax = (q, r) => { let m = -1e9; for (const rr of [r - 800, r, r + 800]) for (let i = 0; i < 32; i++) { const a = i / 32 * Math.PI * 2; m = Math.max(m, FL.terrain.height(q.x + Math.sin(a) * rr, q.z + Math.cos(a) * rr)); } return m; };
      let c = null;
      for (let i = 0; i < 16 && !c; i++) { const q = at(rand(0, 360), rand(8000, 11000), 2600); if (ringMax(q, 4500) < 1700) c = q; }
      c = c || new Vec3(-3000, 2600, -19000);
      S.tk = T3.spawnOrbiter(w, 'C130', c, { side: 'blue', callsign: '加油機 鵜鶘', r: 4500, speed: 125 });
      S.tk.easter = true; S.tk.invulnerable = true;      // 敵機與防空武器不會瞄準它，流彈也打不壞（不會因為別人的砲火害任務失敗）
      S.hold = 0; S.d = S.tk.pos.dist(w.player.pos);
      return ['塔台：加油機在附近盤旋（方位 ' + brg(w.player.pos, S.tk.pos) + '，' + km(w.player.pos, S.tk.pos) + ' km）',
        '貼到它機尾後方保持 ' + this.need + ' 秒：補滿油料與熱焰彈'];
    },
    update(M, w, S, dt) {
      const P = w.player, k = S.tk;
      if (!k.alive) return 'lose';
      if (S.t > this.time && S.hold <= 0) return 'lose';
      if (!P.alive) { S.hold = 0; S.in = false; return null; }
      // 受油位置：加油機後方 70 m、下方 12 m
      const f = k.q.forward(), slot = k.pos.clone().addScaled(f, -70); slot.y -= 12;
      S.d = P.pos.dist(slot);
      S.in = S.d < 300 && Vec3.sub(P.vel, k.vel).len() < 75 && Vec3.sub(P.pos, k.pos).dot(f) < 25;
      if (S.in) {
        S.hold += dt; P.fuel = Math.min(P.t.fuelMax, P.fuel + P.t.fuelMax * 0.08 * dt);
        if (!S.said) { S.said = true; w.msg('加油機：「接上了，保持位置。」', 'ok', 4); }
      } else S.hold = Math.max(0, S.hold - dt * 0.6);
      return S.hold >= this.need ? 'win' : null;
    },
    status(M, w, S) {
      if (S.in) return '加油中 ' + Math.round(S.hold / this.need * 100) + '%：保持位置';
      return '剩 ' + mmss(this.time - S.t) + ' · 離受油位置 ' + (S.d > 950 ? (S.d / 1000).toFixed(1) + ' km' : Math.round(S.d) + ' m' + (S.d < 300 ? '：速度跟上' : ''));
    },
    marks(M, w, S) { return S.tk.alive ? [{ pos: S.tk.pos, label: '加油機', ok: true }] : []; },
    win(M, w) { const P = w.player; P.fuel = P.t.fuelMax; if (P.cmMax) { P.flares = P.cmMax; P.chaff = P.cmMax; } return '加油完成：油料、熱焰彈、干擾絲全滿'; },
    lose(M, w, S) { return S.tk.alive ? '加油機返航了' : '加油機被擊落'; },
    // 結束後加油機飛離戰區（往南），飛遠了再移除
    end(M, w, S) { const k = S.tk; if (!k.alive) return; const ai = w.ai.get(k); if (ai && ai.c) { ai.c = at(180, 90000, 3200); ai.r = 3000; } M.sq.away.push({ a: k, t: w.time + 150 }); }
  };

  const ORDER = ['escort', 'rescue', 'cruise', 'swarm', 'radar', 'boats', 'awacs', 'ace', 'airlift', 'cas', 'recon', 'tanker'];
  for (const k of ORDER) Q[k].key = k;

  /* ================= 排程 ================= */
  function init(M, w) {
    const d = w.settings.difficulty;
    M.sq = { cur: null, next: d === 'rookie' ? 50 : 38, n: 0, aceN: Math.floor(Math.random() * ACES.length), last: null, won: 0, part: 0, lost: 0, extra: 0, leaving: [], wrecks: [], away: [], parked: false, log: [] };
    w.stats.sideWon = 0; w.stats.sideTried = 0;
  }
  function eligible(M, w) {
    return ORDER.filter(k => { const q = Q[k]; return M.level >= q.minLv && k !== M.sq.last && (!q.can || q.can(M, w)); });
  }
  function start(M, w, key) {
    const sq = M.sq, q = Q[key];
    if (!q || sq.cur) return null;
    if (q.can && !q.can(M, w)) return null;
    const S = { key, t: 0, q };
    const lines = q.start(M, w, S);
    if (lines === false) return null;      // 這次找不到合適的位置：換別的
    sq.cur = S; sq.last = key; sq.n++; w.stats.sideTried = (w.stats.sideTried || 0) + 1;
    w.sound('rwrNew');
    w.msg('◆ 支線任務：' + q.name, 'warn', 6);
    (lines || []).forEach((t, i) => w.msg(t, i ? 'info' : 'alert', 8));
    return S;
  }
  function finish(M, w, r) {
    const sq = M.sq, S = sq.cur, q = S.q;
    const text = (q[r] ? q[r](M, w, S) : '') || '';
    if (q.end) q.end(M, w, S);
    for (const c of (S.all || []).concat(S.msl || [])) if (c.isKamikaze && !c.rm) sq.wrecks.push(c);     // 還在往下掉的殘骸：墜毀後再移除
    const pts = r === 'win' ? q.pts : r === 'part' ? Math.round(q.pts * 0.35) : 0;
    if (pts) { M.score += pts; M.lastPts = { pts, t: w.time }; }
    if (r === 'win') { sq.won++; w.stats.sideWon = sq.won; w.sound('cheer'); } else if (r === 'part') sq.part++; else sq.lost++;
    w.msg((r === 'win' ? '◆ 支線完成：' : r === 'part' ? '◆ 支線部分完成：' : '◆ 支線失敗：') + text + (pts ? '（+' + pts + ' 分）' : ''), r === 'win' ? 'ok' : r === 'part' ? 'warn' : 'alert', 7);
    sq.log.push({ key: S.key, r, t: w.time });
    sq.cur = null;
    sq.next = rand(60, 95) * (w.settings.difficulty === 'ace' ? 0.8 : 1);
  }
  function update(M, w, dt) {
    const sq = M.sq;
    if (!sq) return;
    // 撤離的敵方單位：離開一陣子後消失
    for (let i = sq.leaving.length - 1; i >= 0; i--) { const u = sq.leaving[i]; if (!u.alive || w.time - u.leaveT > 110) { if (u.alive) { u.alive = false; u.gone = true; if (u.radar) u.radar.target = null; } sq.leaving.splice(i, 1); } }
    if (sq.wrecks.length) { sweep(w, sq.wrecks); sq.wrecks = sq.wrecks.filter(c => !c.rm); }
    // 飛離戰區的友機（加油機）：時間到或飛遠了就移除
    for (let i = sq.away.length - 1; i >= 0; i--) { const o = sq.away[i]; if (!o.a.alive || w.time > o.t || dist2(o.a.pos, BASE) > 45000) { if (o.a.alive) T3.despawn(w, o.a); sq.away.splice(i, 1); } }
    const S = sq.cur;
    if (S) {
      S.t += dt;
      const r = S.q.update(M, w, S, dt) || (S.t > 600 ? 'lose' : null);     // 保險：任何任務最長 10 分鐘
      if (r) finish(M, w, r);
      return;
    }
    // 決戰（巨龍）期間不再派新的支線
    if (M.dragon && M.dragon.alive) return;
    sq.next -= dt;
    if (sq.next > 0) return;
    const L = eligible(M, w);
    if (!L.length || !start(M, w, L[Math.floor(Math.random() * L.length)])) sq.next = 15;
  }
  // HUD：橫幅文字與目標標記
  function info(M, w) {
    const S = M.sq && M.sq.cur;
    return S ? { name: S.q.name, text: S.q.status(M, w, S) } : null;
  }
  function marks(M, w) {
    const S = M.sq && M.sq.cur;
    return S && S.q.marks ? S.q.marks(M, w, S) : [];
  }
  function draw(R, w, time) {
    const M = w && w.theater;
    if (!M || !M.sq || w.mission !== M) return;
    const S = M.sq.cur;
    if (S && S.q.draw) S.q.draw(R, M, w, S, time);
    // 護航成功後，運輸機停在停機坪上卸貨
    if (M.sq.parked) R.drawObject('c130', Quat.fromEuler(-Math.PI / 2, 0.035, 0), new Vec3(455, FL.terrain.surface(455, 150) + 3.5, 150), 1);
  }

  /* ---------- 掛進戰區作戰 ---------- */
  const T = TH.THEATER, setup0 = T.setup, update0 = T.update, wave0 = T.spawnWave;
  T.setup = function (world) { setup0.call(this, world); init(this, world); };
  T.update = function (world, dt) { update0.call(this, world, dt); if (!world.over && this.sq && !this.hold) update(this, world, dt); };      // 還在跑道上等起飛時，支線的時鐘也不走
  // 放走敵方空運：下一波多幾架
  T.spawnWave = function () {
    wave0.call(this);
    const sq = this.sq, n = sq ? Math.min(2, sq.extra || 0) : 0;
    if (!n) return;
    sq.extra = 0;
    const w = this.w, P = w.player, lead = this.fighters[0];
    for (let i = 0; i < n; i++) {
      const pos = (lead ? lead.pos : at(0, 22000, 5000, P.pos)).clone().add(new Vec3(rand(-1800, 1800), rand(-200, 400), rand(-1800, 1800)));
      this.fighters.push(U.spawnEnemy(w, Math.random() < 0.5 ? 'SU27' : 'MIG29', pos, hdgTo(pos, P.pos), 250, this.level >= 5 ? RED_BVR : RED_BFM, '增援 ' + this.waves + '-' + (i + 1)));
    }
    w.msg('敵方增援加入這一波：多了 ' + n + ' 架', 'warn', 4);
  };
  TH.RULES.push(['支線任務', '起飛約 40 秒後開始，之後每隔一分多鐘塔台會呼叫一件突發狀況（一次一件）：護航運輸機、搜救落海飛行員、低空偵察、空中加油；戰況 2 起有巡弋飛彈、無人機蜂群、預警雷達站、飛彈快艇、戰車縱隊；戰況 3 起有空中預警機、敵方王牌、敵方空運。完成有分數與獎勵（基地耐久、備用機、延後敵機），失敗不會直接輸']);

  FL.sidequests = { Q, ORDER, ACES, init, start, finish, update, info, marks, draw, eligible };
})(window.FL);
