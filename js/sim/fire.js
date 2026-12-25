'use strict';
/*
 * 森林大火：爆炸、墜機、龍焰、雷射落在森林裡會起火，火勢順著風一格一格蔓延，燒過的地方變成焦土。
 *  - 火場是一張 1024×1024 的格子圖（每格 62.5 m，涵蓋基地周圍 ±32 km）；第一次起火才配置記憶體
 *  - 每格燒 40–70 秒；燒的時候每半秒試著點燃鄰格：樹越密越容易、順風快、逆風慢、上坡快
 *  - 火場裡的車輛會被燒壞（戰車很耐燒）；低空穿過火場的飛機會被烤到
 *  - tex：給地形著色器用的燒痕圖（L = 焦黑程度、A = 正在燒的火光）；dirty / dirtyChunks 告訴繪圖端哪裡變了
 */
(function (FL) {
  const { Vec3, clamp, smoothstep, rand } = FL;
  const N = 1024, CELL = 62.5, ORG = -32000, MAXA = 240, TICK = 0.5, GRASS = 0.14, ROOT_MAX = 700;      // 一場火最多燒 700 格（約 270 公頃）就自己熄了
  const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 0.6], [1, -1, 0.6], [-1, 1, 0.6], [-1, -1, 0.6]];

  let NO = null;
  function noGo() {
    if (NO) return NO; NO = [];
    const T = FL.terrain;
    for (const k in (T.SITES || {})) { const S = T.SITES[k]; NO.push([S.x, S.z, (S.blend || S.flat || 300) + 200]); }
    const W = FL.wonders && FL.wonders.SITES; if (W) for (const e of W) if (e.x !== undefined) NO.push([e.x, e.z, 320]);
    return NO;
  }
  // 這個位置的森林有多密（0–1）：和地形著色器、woods.js 用同一套雜訊，所以畫面上有樹的地方才燒得起來
  function density(x, z) {
    const T = FL.terrain, h = T.height(x, z);
    if (h < 4 || h > 1900) return 0;
    if ((Math.abs(x) < 780 && Math.abs(z) < 1900) || (Math.abs(x) < 170 && Math.abs(z) < 5600)) return 0;      // 基地與跑道延伸線（那裡的樹是佈景，另外算）
    // 農田（村莊都在這裡）和彩蛋、營地附近不燒——那裡有人和動物
    const farm = (1 - smoothstep(150, 400, h)) * smoothstep(0.45, 0.55, T.sampleTex(1, x / 11000, z / 11000));
    if (farm > 0.4) return 0;
    for (const e of noGo()) { const dx = e[0] - x, dz = e[1] - z; if (dx * dx + dz * dz < e[2] * e[2]) return 0; }
    const n1 = T.sampleTex(0, x / 3100, z / 3100), n2 = T.sampleTex(1, x / 420, z / 420);
    let f = smoothstep(0.50, 0.60, n1 * 0.55 + n2 * 0.45) * (1 - smoothstep(1500, 1900, h));
    const sl = Math.hypot(T.height(x + 30, z) - T.height(x - 30, z), T.height(x, z + 30) - T.height(x, z - 30)) / 60;
    f *= 1 - smoothstep(0.55, 0.9, sl);
    if (f >= 0.2) return f;
    // 樹林之間的草地：燒得慢、燒得短，但火可以從這裡爬到下一片樹林。陡坡的岩石不燒
    return h > 1700 || sl > 0.5 ? 0 : GRASS;
  }

  class Field {
    constructor(world) {
      this.w = world; this.st = null; this.dn = null; this.tex = null; this.active = []; this.dirty = []; this.dirtyChunks = [];
      this.nBurnt = 0; this.nLit = 0; this.acc = 0; this.fxT = 0; this.ver = 0; this.msgT = -99; this.fires = 0; this.rootN = [];
    }
    alloc() { if (!this.st) { this.st = new Uint8Array(N * N); this.dn = new Uint8Array(N * N); this.tex = new Uint8Array(N * N * 2); this.full = true; } }
    idx(x, z) { const i = Math.floor((x - ORG) / CELL), j = Math.floor((z - ORG) / CELL); return i < 1 || j < 1 || i >= N - 1 || j >= N - 1 ? -1 : j * N + i; }
    center(k) { return [ORG + ((k % N) + 0.5) * CELL, ORG + (Math.floor(k / N) + 0.5) * CELL]; }
    dens(k) { let d = this.dn[k]; if (!d) { const c = this.center(k); d = this.dn[k] = 1 + Math.round(density(c[0], c[1]) * 250); } return (d - 1) / 250; }
    state(x, z) { if (!this.st) return 0; const k = this.idx(x, z); return k < 0 ? 0 : this.st[k]; }      // 0 沒燒過、1 正在燒、2 燒完了
    burning(x, z) { return this.state(x, z) === 1; }

    // 點火。回傳有沒有點著
    ignite(x, z, owner, sure) {
      if (density(x, z) < (sure ? 0.12 : 0.25)) return false;
      this.alloc();
      const k = this.idx(x, z);
      if (k < 0 || this.st[k] || this.active.length >= MAXA) return false;
      return this.light(k, owner, null);
    }
    light(k, owner, from) {
      const d = this.dens(k);
      this.st[k] = 1; this.nLit++;
      const root = from ? from.root : this.fires++;
      this.rootN[root] = (this.rootN[root] || 0) + 1;
      this.active.push({ k, t: 0, dur: d < 0.2 ? rand(14, 24) : rand(40, 70) * (0.7 + 0.5 * d), d, owner: owner || null, root });
      this.tex[k * 2] = 60; this.tex[k * 2 + 1] = 255; this.dirty.push(k);
      const w = this.w, P = w.player;
      if (!from && P && w.msg) {
        const c = this.center(k), dist = Math.hypot(c[0] - P.pos.x, c[1] - P.pos.z);
        if (dist < 9000 && w.time - this.msgT > 25) { this.msgT = w.time; w.msg(owner === P ? '森林起火了！火勢會順著風蔓延' : '森林起火了（方位 ' + String(Math.round(((Math.atan2(c[0] - P.pos.x, -(c[1] - P.pos.z)) * 180 / Math.PI) + 360) % 360)).padStart(3, '0') + '）', 'warn', 4); }
      }
      return true;
    }
    // 爆炸 / 墜機：落在地面附近、而且在樹林裡，就有機會起火
    blast(pos, R, dmg, owner, ground) {
      const g = FL.terrain.surface(pos.x, pos.z);
      if (pos.y - g > 35 || FL.terrain.height(pos.x, pos.z) < 3) return false;
      const p = clamp(dmg / 240, 0.2, 0.95) * (ground ? 1 : 0.7);
      let lit = false;
      if (Math.random() < p) lit = this.ignite(pos.x, pos.z, owner, false);
      if (R > 30) for (let i = 0; i < 3; i++) if (Math.random() < p * 0.6) lit = this.ignite(pos.x + rand(-R, R), pos.z + rand(-R, R), owner, false) || lit;
      return lit;
    }
    // 持續加熱（龍焰、雷射照在地上）：累積夠了就點著
    heat(pos, amount, owner) {
      this.hq = (this.hq || 0) + amount;
      if (this.hq < 1) return false;
      this.hq = 0;
      return this.ignite(pos.x, pos.z, owner, true);
    }

    update(dt) {
      if (!this.active.length) return;
      this.acc += dt;
      while (this.acc >= TICK) { this.acc -= TICK; this.tick(); }
      this.fxT -= dt;
      if (this.fxT <= 0) { this.fxT = 0.25; this.emit(); }
    }
    tick() {
      const w = this.w, A = this.active, W = w.weather && w.weather.wind ? w.weather.wind : { x: 0, z: 0 }, ws = Math.hypot(W.x, W.z), wx = ws > 0.1 ? W.x / ws : 0, wz = ws > 0.1 ? W.z / ws : 0;
      const wk = clamp(ws / 5, 0, 1.6), T = FL.terrain, P = w.player;
      for (let n = A.length - 1; n >= 0; n--) {
        const a = A[n]; a.t += TICK;
        const k = a.k, i = k % N, j = (k / N) | 0, f = a.t / a.dur;
        if (f >= 1) {
          // 燒完：焦土
          this.st[k] = 2; this.nBurnt++; this.tex[k * 2] = 235; this.tex[k * 2 + 1] = 0; this.dirty.push(k);
          const c = this.center(k); this.dirtyChunks.push(Math.floor(c[0] / 250) * 65536 + Math.floor(c[1] / 250));
          if (a.owner && a.owner === P && w.stats) {
            w.stats.fires = (w.stats.fires || 0) + 1;
            if (w.stats.fires === 40 && w.msg) w.msg('你引發的森林大火已經燒掉 ' + Math.round(40 * CELL * CELL / 10000) + ' 公頃……', 'warn', 5);
          }
          A[n] = A[A.length - 1]; A.pop();
          continue;
        }
        if ((a.t / TICK) % 4 < 1) { this.tex[k * 2] = Math.round(60 + 175 * f); this.tex[k * 2 + 1] = Math.round(255 * Math.min(1, 1.25 - f)); this.dirty.push(k); }
        // 蔓延：燒了幾秒之後才會點燃鄰格，最旺的是中段
        if (a.t < 4 || A.length >= MAXA || this.rootN[a.root] >= ROOT_MAX) continue;
        const heat = Math.sin(Math.min(1, f * 1.15) * Math.PI) * (0.5 + 0.5 * a.d);
        const c0 = this.center(k), h0 = T.height(c0[0], c0[1]);
        for (const [di, dj, dk] of NB) {
          const k2 = (j + dj) * N + i + di;
          if (this.st[k2]) continue;
          const d2 = this.dens(k2);
          if (d2 < 0.12) continue;
          const along = (di * wx + dj * wz) / Math.hypot(di, dj);
          const up = clamp((T.height(c0[0] + di * CELL, c0[1] + dj * CELL) - h0) / CELL, -0.4, 0.5);      // 上坡燒得快
          const p = 0.075 * heat * d2 * dk * Math.max(0.15, 1 + along * wk) * (1 + up * 1.6);
          if (Math.random() < p && A.length < MAXA) this.light(k2, a.owner, a);
        }
      }
      // 火場裡的車輛
      if (w.ground) for (const u of w.ground) {
        if (!u.alive || u.isBoss || u.isMonster || !u.t || u.t.domain !== 'land' || u.hidden) continue;
        if (this.state(u.pos.x, u.pos.z) !== 1) continue;
        const own = this.ownerAt(u.pos.x, u.pos.z);
        if (u.damage(2.2, '森林大火', false, u.pos) && w.onGroundKill) w.onGroundKill(u, own, '森林大火');
      }
      // 低空穿過火場：被熱氣烤到
      if (w.aircraft) for (const ac of w.aircraft) {
        if (!ac.alive || ac.crashed || ac.isBoss || ac.invulnerable) continue;
        const agl = ac.pos.y - T.surface(ac.pos.x, ac.pos.z);
        if (agl > 45 || this.state(ac.pos.x, ac.pos.z) !== 1) continue;
        ac.damage(1.5, '森林大火');
        if (ac === P && w.msg && w.time - (this.hotT || -9) > 4) { this.hotT = w.time; w.msg('穿過火場：機體被烤傷！拉高', 'alert', 2.5); }
      }
    }
    ownerAt(x, z) { const k = this.idx(x, z); for (const a of this.active) if (a.k === k) return a.owner; return null; }

    // 火焰與濃煙：離玩家（或鏡頭）近的畫細一點，遠的只冒煙
    emit() {
      const w = this.w, fx = w.fx, P = w.player; if (!fx || !P) return;
      const px = P.pos.x, pz = P.pos.z, T = FL.terrain, A = this.active;
      const W = w.weather && w.weather.wind ? w.weather.wind : { x: 0, z: 0 };
      const near = [];
      for (const a of A) { const c = this.center(a.k), d = Math.hypot(c[0] - px, c[1] - pz); if (d < 16000) near.push([d, a, c]); }
      near.sort((p, q) => p[0] - q[0]);
      // 粒子預算：火焰只給最近的十幾格（每 0.25 秒各 2 顆、活 1 秒）；濃煙每次最多 6 團（活 10–16 秒，場上約 300 團）
      const nF = fx.n ? fx.n(14) : 14, nS = fx.n ? fx.n(6) : 6;
      for (let n = 0; n < near.length && n < nF; n++) {
        const [d, a, c] = near[n]; if (d > 7000) break;
        const k = Math.sin(Math.min(1, a.t / a.dur * 1.1) * Math.PI);
        for (let q = 0; q < 2; q++) {
          const x = c[0] + rand(-0.5, 0.5) * CELL, z = c[1] + rand(-0.5, 0.5) * CELL, y = T.surface(x, z) + rand(2, 12);
          fx.spawn({ p: new Vec3(x, y, z), v: new Vec3(W.x * 0.3 + rand(-2, 2), rand(5, 13), W.z * 0.3 + rand(-2, 2)), life: rand(0.7, 1.3), s0: rand(7, 12) * (0.5 + k), s1: rand(14, 24) * (0.5 + k),
            c0: [1, 0.55, 0.14, 0.75], c1: [0.75, 0.16, 0.03, 0], add: true, flicker: true, drag: 0.4 });
        }
      }
      for (let q = 0; q < nS && near.length; q++) {
        // 近的格子比較常冒煙（平方分布偏向清單前面）
        const [d, a, c] = near[Math.floor(Math.random() * Math.random() * Math.min(near.length, 60))], k = Math.sin(Math.min(1, a.t / a.dur * 1.1) * Math.PI), far = d > 7000 ? 1.6 : 1;
        const x = c[0] + rand(-0.4, 0.4) * CELL, z = c[1] + rand(-0.4, 0.4) * CELL, y = T.surface(x, z) + rand(10, 25);
        fx.spawn({ p: new Vec3(x, y, z), v: new Vec3(W.x * 0.8 + rand(-1.5, 1.5), rand(7, 12), W.z * 0.8 + rand(-1.5, 1.5)), life: rand(10, 16) * far, s0: 26 * far, s1: rand(110, 160) * far,
          c0: [0.16, 0.14, 0.13, 0.55 * (0.4 + 0.6 * k)], c1: [0.42, 0.41, 0.4, 0], drag: 0.12, g: -0.1, fadeIn: 0.6 });
      }
    }
    // 夜裡的火光（給 main.js 的光暈清單）
    glow(parts, cam) {
      if (!this.active.length) return;
      // 白天只有淡淡的火光，入夜後才是整片紅光
      const tod = FL.weather && FL.weather.WEATHER && FL.weather.WEATHER.tod, dk = 0.3 + 0.7 * (tod ? Math.max(tod[1] || 0, (tod[0] || 0) * 0.6) : 0);
      let n = 0;
      for (const a of this.active) {
        const c = this.center(a.k), d = Math.hypot(c[0] - cam.x, c[1] - cam.z);
        if (d > 12000) continue;
        const k = Math.sin(Math.min(1, a.t / a.dur * 1.1) * Math.PI);
        parts.push({ p: new Vec3(c[0], FL.terrain.surface(c[0], c[1]) + 14, c[1]), size: 70 * (0.5 + k), col: [1, 0.42, 0.1, (0.22 + 0.12 * Math.sin(a.t * 7 + a.k)) * dk], add: true });
        if (++n > 60) break;
      }
    }
  }

  FL.fire = { Field, density, N, CELL, ORG, active: null };
})(window.FL);
