'use strict';
/*
 * 彩蛋大全：散佈在全地圖的奇景、會自己發生的事件、特技成就、節慶佈置、神秘頻率（代碼）與塔台閒聊
 *  - SITES2：固定地點。發現 → 圖鑑登錄、給飛行點數；很多地點靠近、低飛、開槍、降落還有不同反應
 *  - STUNTS：飛行動作觸發
 *  - CODES：在機庫圖鑑輸入（或選單直接打字）的神秘頻率，線索藏在各個彩蛋裡
 *  所有任務都有，新手教學除外；模型在 hd_eggs.js / hd_eggs2.js
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand } = FL;
  const TR = FL.terrain, S = TR.SITES, TAU = Math.PI * 2;
  const V = (x, y, z) => new Vec3(x, y, z), AX = V(1, 0, 0), AY = V(0, 1, 0), AZ = V(0, 0, 1), I0 = new Quat(), W1 = [1, 1, 1];
  const hq = (h, p = 0, r = 0) => Quat.fromEuler(h, p, r), rx = (a) => Quat.axisAngle(AX, a), ry = (a) => Quat.axisAngle(AY, a), rz = (a) => Quat.axisAngle(AZ, a);
  const hash = (a, b = 0) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const hd = (p, x, z) => Math.hypot(p.x - x, p.z - z), smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const gy = {}; // 地面高度快取
  const ground = (x, z) => { const k = Math.round(x) + ',' + Math.round(z); return gy[k] === undefined ? (gy[k] = TR.surface(x, z)) : gy[k]; };
  const jet = (P) => P.isJetpack && P.onGround && P.data.gs < 4;
  const heal = (P, n) => { if (P.hp !== undefined) P.hp = Math.min(100, P.hp + n); };
  let D = null;  // FL.eggData（橋、樂園尺寸）；node 測試沒有模型時用同樣的數字
  const data = () => D || (D = FL.eggData || { BR: { L: 1040, T: 520, top: 188, y: 68 }, PARK: { wheel: [0, 38, -70], R: 31, n: 18, ring: [80, 0, 20], coast: () => [0, 10, 0] } });

  /* ================= 狀態與共用動作 ================= */
  function state(w) { return w.wonders || (w.wonders = { t: 0, acc: 0, s: {}, msgs: [], fw: [], fwT: 0, chatT: rand(50, 90), said: {}, stunt: { roll: 0, loop: 0, inv: 0, sun: 0, skim: 0, form: 0, fl: [], prev: null, flares: null }, ev: { paperT: rand(70, 160) } }); }
  const later = (w, t, fn) => state(w).msgs.push({ t, fn });
  function found(w, key, silent) {
    const E = BY[key], st = state(w), first = FL.hangar ? FL.hangar.discover(key, w) : true;
    st.said[key] = true;
    if (!silent) w.sound(first ? 'discover' : 'pickup');
    if (first && E) later(w, 2.2, () => w.msg('✦ 新發現：' + E.name + '　+' + E.pts[0] + ' 點' + progress(), 'ok', 5));
    return first;
  }
  function progress() { if (!FL.hangar) return ''; const L = FL.hangar.EGGS, n = L.filter(e => FL.hangar.data.found[e.key]).length; return '（圖鑑 ' + n + ' / ' + L.length + '）'; }
  // 只發現一次（每趟飛行）；text 為第一句話
  function once(w, key, text, kind = 'warn', sec = 6) { const st = state(w); if (st.said[key]) return false; if (text) w.msg(text, kind, sec); found(w, key); return true; }
  // 本架次內玩家子彈是否打到
  function shot(w, c, r) { for (const b of w.bullets) if (b.owner === w.player) { const dx = b.pos.x - c.x, dy = b.pos.y - c.y, dz = b.pos.z - c.z; if (dx * dx + dy * dy + dz * dz < r * r) return true; } return false; }
  function cool(o, k, w, sec) { if ((o[k] || -1e9) > w.time - sec) return false; o[k] = w.time; return true; }
  // 線段是否穿過直立平面（中心 c、法線朝 yaw a），回傳平面內座標 [橫向, 高度]
  function cross(p, q, c, a) { const nx = Math.sin(a), nz = Math.cos(a), d0 = (p.x - c.x) * nx + (p.z - c.z) * nz, d1 = (q.x - c.x) * nx + (q.z - c.z) * nz; if ((d0 > 0) === (d1 > 0)) return null; const t = d0 / (d0 - d1), x = p.x + (q.x - p.x) * t - c.x, z = p.z + (q.z - p.z) * t - c.z; return [x * nz - z * nx, p.y + (q.y - p.y) * t - c.y]; }
  // 煙火：八種花型。牡丹、環、柳、椰子、雙層、土星、愛心、霹靂
  const FWC = [[1, 0.30, 0.22], [1, 0.76, 0.28], [0.32, 0.66, 1], [0.40, 1, 0.50], [1, 0.40, 0.86], [0.95, 0.95, 1], [0.68, 0.45, 1]];
  function firework(w, p, k = 1, kind = Math.floor(Math.random() * 8)) {
    const pick = () => FWC[Math.floor(Math.random() * FWC.length)], c = pick(), c2 = pick(), gold = [1, 0.72, 0.30], rnd = () => V(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize(), P = w.player, sz = Math.max(1.9 * k, P ? Math.min(P.pos.dist(p), 6000) * 0.0030 : 0) / 1.9;  // 遠看也保持至少兩三個像素
    const star = (d, sp, q, life, o) => w.fx.spawn(Object.assign({ p: p.clone(), v: d.clone().scale(sp * k), life, s0: 1.35 * sz, s1: 0.7 * sz, maxLen: 62 * k, c0: [q[0] * 1.5, q[1] * 1.5, q[2] * 1.5, 1], c1: [q[0], q[1] * 0.62, q[2] * 0.5, 0], add: true, drag: 1.15, g: 5, streak: 0.36, flicker: true, important: true }, o));
    const ball = (n, sp, q, life, o) => { for (let i = 0, m = w.fx.n(n); i < m; i++) star(rnd(), sp * rand(0.90, 1.04), typeof q === 'function' ? q(i) : q, life * rand(0.85, 1.15), o); };
    const ringOf = (n, sp, q, life, t) => { for (let i = 0, m = w.fx.n(n); i < m; i++) star(t.rotate(V(Math.cos(i / m * TAU), 0, Math.sin(i / m * TAU))), sp, q, life); };
    const tilt = hq(rand(0, 6), rand(-0.9, 0.9), 0);
    if (kind === 0) ball(92, 66, (i) => (i % 4 ? c : [1, 1, 0.85]), 2.4);
    else if (kind === 1) { ringOf(46, 66, c, 2.2, tilt); ball(30, 24, c2, 1.8); }
    else if (kind === 2) ball(74, 44, gold, 4.4, { drag: 0.85, g: 7.5, streak: 0.95, s0: 1.1 * sz, s1: 0.7 * sz });
    else if (kind === 3) for (let i = 0; i < 13; i++) { const d = rnd(); for (let j = 0; j < 6; j++) star(d, 74 - j * 7, j < 2 ? [1, 0.95, 0.8] : gold, 2.7 - j * 0.12, { s0: (2.3 - j * 0.22) * sz, streak: 0.42 }); }
    else if (kind === 4) { ball(64, 72, c, 2.4); ball(38, 34, c2, 2.7); }
    else if (kind === 5) { ball(56, 40, c, 2.4); ringOf(44, 78, [1, 0.94, 0.72], 2.2, tilt); }
    else if (kind === 6) { const q = hq(P ? Math.atan2(P.pos.x - p.x, -(P.pos.z - p.z)) : 0); for (let i = 0, m = w.fx.n(64); i < m; i++) { const a = i / m * TAU, x = 16 * Math.sin(a) ** 3 / 17, y = (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 17; star(q.rotate(V(x, y + 0.1, 0)), 66, i % 5 ? [1, 0.28, 0.42] : [1, 0.8, 0.85], 2.7, { g: 2.5 }); } }
    else { ball(40, 58, c, 1.9); for (let i = 0, m = w.fx.n(30); i < m; i++) { const at = p.clone().addScaled(rnd(), rand(28, 60) * k); w.fx.spawn({ p: at, life: rand(0.7, 2.0), s0: 0.1, s1: rand(1.5, 3.4) * sz, c0: [1, 1, 1, 0], c1: [1, 0.97, 0.86, 1.1], add: true, flicker: true, important: true }); } }
    w.fx.spawn({ p: p.clone(), life: 0.34, s0: 10 * k, s1: 74 * k, c0: [1, 0.96, 0.88, 1], c1: [c[0], c[1], c[2], 0], add: true, important: true });
    w.fx.spawn({ p: p.clone(), life: 1.5, s0: 60 * k, s1: 130 * k, c0: [c[0] * 0.5, c[1] * 0.5, c[2] * 0.5, 0.34], c1: [c[0] * 0.4, c[1] * 0.4, c[2] * 0.4, 0], add: true, important: true });
    w.sound('firework', { pos: p.clone() });
  }
  // 升空彈：從地面拖著火花飛上去，到頂點才綻放
  function shell(w, p, T) { const g = Math.max(0, TR.surface(p.x, p.z)), h = p.y - g; w.fx.spawn({ p: V(p.x, g + 2, p.z), v: V(0, h / T, 0), life: T, s0: 1.7, s1: 1.1, c0: [1, 0.86, 0.55, 1], c1: [1, 0.72, 0.40, 1], add: true, streak: 0.13, flicker: true, important: true }); }
  function show(w, x, y, z, n, gap = 0.7, spread = 160) { const st = state(w); for (let i = 0; i < n; i++) st.fw.push({ t: 0.4 + i * gap * rand(0.7, 1.3), p: V(x + rand(-spread, spread), y + rand(0, 110), z + rand(-spread, spread)) }); }
  const O = (R, n, x, y, z, h = 0, s = 1, tint, o) => R.drawObject(n, h ? hq(h) : I0, V(x, y, z), s, tint, 1, o);
  const dark = () => { const T = FL.weather.WEATHER.tod; return T ? Math.max(T[1], T[0] * 0.35) : 0; };   // 夜色濃度：燈光暈染用
  const pool = (parts, x, y, z, r, c, a) => parts.push({ p: V(x, y, z), size: r, col: [c[0], c[1], c[2], a], add: true });
  const lamp = (parts, p, col, size, cam, k = 0.0011) => parts.push({ p, size: Math.max(size, Math.min(p.dist(cam) * k, 5)), col, add: true });

  /* ================= 固定地點 ================= */
  const BX = 7857, BZ = -9300, PK = S.park, FM = S.farm, RK = S.rocket, CT = S.cat, DN = S.dino, HS = S.heads, TS = S.treasure, YT = S.yeti, BE = S.bear, SP = S.spring, RB = S.robot, GL = S.glyph, LT = S.light;
  const ISL = { x: 16500, y: 3900, z: -3000 }, RBW = { x: 10900, z: -6900, k: 13, a: Math.atan2(10900, -6900) }, ARCH = { x: -16500, z: -3200 }, DUCK = { x: -5600, z: -1200 }, BERG = { x: -15500, z: -27500 }, WHL = { x: -14500, z: -7600 }, GHO = { x: 6800, z: -17000 }, BAL = { x: -12200, z: 3800 }, LAN = { x: -7000, z: 3700 };
  const deck = (x) => data().BR.y + 7 * Math.cos(x / data().BR.L * Math.PI / 2);
  // 熱氣球：相對位置、離地高度、花色
  const BALLS = [[0, 0, 520, 2], [420, -260, 640, 0], [-460, 180, 430, 1], [180, 520, 760, 1], [-300, -480, 580, 0], [760, 260, 500, 0], [-760, -160, 700, 1]];
  const ballPos = (i, t) => { const b = BALLS[i]; return V(BAL.x + b[0] + 90 * Math.sin(t * 0.013 + i * 2), 0, BAL.z + b[1] + 70 * Math.cos(t * 0.011 + i)); };
  const ballAt = (i, t) => { const p = ballPos(i, t); p.y = 118 + BALLS[i][2] + 22 * Math.sin(t * 0.07 + i * 1.7); return p; };
  const whale = (i, t) => { // 鯨魚：繞圈游動，定時躍出水面。回傳 位置、航向、俯仰、滾轉、躍出進度
    const T = 27, ph = t + i * 9.3, u = (ph % T) / T, R = [520, 610, 575][i], w = 5.2 / R, a = t * w + i * 0.16, br = u > 0.55 && u < 0.72 ? (u - 0.55) / 0.17 : -1, k = [1.15, 1.35, 0.6][i], x = WHL.x + Math.cos(a) * R, z = WHL.z + Math.sin(a) * R, h = Math.atan2(-Math.sin(a), -Math.cos(a));
    return { p: V(x, br < 0 ? -1.1 * k + 0.7 * Math.sin(ph * 0.9) : -7 * k + 17 * k * Math.sin(Math.PI * br), z), h, pitch: br < 0 ? 0.05 * Math.sin(ph * 0.9 + 1.2) : (68 - 118 * br) * DEG, roll: br < 0 ? 0 : 0.9 * smooth(br * 1.4) * (i % 2 ? -1 : 1), br, k, ph, u };
  };
  const ghost = (s, t) => { const a = t * 0.0068 + (s.ph || 0), x = GHO.x + Math.cos(a) * 1500, z = GHO.z + Math.sin(a) * 1050; return { p: V(x, 0, z), h: Math.atan2(-Math.sin(a) * 1500, -Math.cos(a) * 1050) }; };
  const rocketY = (t) => (t <= 0 ? 0 : 0.5 * 13 * t * t);
  // 恐龍：[繞圈半徑, 起始角, 速度, 倍率]
  const SAU = [[105, 0, 2.0, 2.1], [165, 2.2, 1.8, 2.5], [135, 4.3, 2.6, 1.1]];
  const HEADS = [-54, -36, -18, 0, 18, 36, 54];
  const COWS = [[8, 18, 0.4], [22, 30, 2.1], [34, 16, 4.0], [28, 42, 5.4], [2, 38, 1.2]];

  const A2 = [
    { key: 'duck', cat: '海上', name: '黃色小鴨艦長', hint: '基地西邊的海面上，有個黃黃的大東西', pts: [150, 10], x: DUCK.x, z: DUCK.z, r: 1500, alt: 900, far: 18000,
      say: ['海面上漂著一隻……三十公尺長的黃色小鴨？牠還戴著飛行帽', 'warn'], then: ['鴨艦長：「呱。」（鴨屁股上用油漆寫著代號 DUCK）', 'dim'], snd: 'quack',
      draw(R, s, t) { const k = 1 + 4 * Math.max(0, 1 - (t - (s.wob || -99)) / 5); R.drawObject('eg_duck', hq(0.5 + t * 0.012 + (k > 1 ? Math.sin(t * 2.2) * 0.12 * k : 0), Math.sin(t * 0.7) * 0.035 * k, Math.sin(t * 0.9) * 0.045 * k), V(DUCK.x, -1.6 + Math.sin(t * 0.8) * 0.5 * k, DUCK.z), 1); },
      tick(w, P, s, d, rel) { const c = V(DUCK.x, 14, DUCK.z); if (d < 170 && rel < 75 && P.data.V > 60 && cool(s, 'wob', w, 9)) { w.msg('鴨艦長被你的尾流吹得團團轉：「呱呱呱呱！」', 'warn', 4); w.sound('quack', { pos: c }); }
        if (d < 1600 && shot(w, c, 19) && cool(s, 'hit', w, 1.2)) { s.n = (s.n || 0) + 1; s.wob = w.time; w.sound('quack', { pos: c }); if (s.n === 1) w.msg('子彈從鴨艦長身上彈開了：「呱？」', 'dim', 3); if (s.n === 4) w.msg('鴨艦長非常不高興：「呱！！！」（不要打鴨子啦）', 'warn', 4); } } },
    { key: 'light', cat: '海上', name: '燈塔看守人', hint: '海灣東岸外海的岩岬上，有一道會轉的光', pts: [150, 10], x: LT.x, z: LT.z, r: 1200, alt: 700, far: 26000,
      say: ['岩岬上的燈塔看守人和他的橘貓，坐在長椅上對你揮手', 'ok'], snd: 'horn',
      draw(R, s, t) { const y = ground(LT.x, LT.z); O(R, 'eg_light', LT.x - 14, y, LT.z - 26, 2.4); if (R.drawGlow) for (const k of [0, Math.PI]) R.drawGlow('eg_beam', ry(-t * 0.55 + k), V(LT.x - 14, y + 28.2, LT.z - 26), 1, 1, 1, [1, 0.95, 0.8], 0.45 + 0.75 * dark()); },
      tick(w, P, s, d, rel) { if (d < 220 && rel < 70 && P.data.V > 90 && cool(s, 'hn', w, 25)) { w.msg('燈塔鳴了兩聲霧笛向你致意', 'dim', 4); w.sound('horn', { pos: V(LT.x, 90, LT.z) }); } } },
    { key: 'bridge', cat: '特技', name: '橋下穿越', hint: '燈塔旁的跨海大橋，橋面下方有 60 公尺的空間……', pts: [250, 30], x: BX, z: BZ, r: 0, far: 32000,
      draw(R, s, t) { O(R, 'eg_bridge', BX, 0, BZ); const c = R.cam.pos; if (Math.hypot(c.x - BX, c.z - BZ) < 5200) for (let i = 0; i < 16; i++) { const e = i % 2 ? 1 : -1, x = ((t * (19 + i % 5) + i * 137) % 2060) - 1030, X = e * x, C = [[0.8, 0.12, 0.1], [0.9, 0.9, 0.9], [0.15, 0.3, 0.7], [0.95, 0.75, 0.15], [0.2, 0.2, 0.22], [0.2, 0.55, 0.35]][i % 6]; R.drawObject('eg_car', hq(e > 0 ? Math.PI / 2 : -Math.PI / 2), V(BX + X, deck(X) + 0.06, BZ + e * (i % 4 > 1 ? 3.6 : 9.2)), 1.25, C, 0); } },
      tick(w, P, s, d, rel, q) { if (d > 1500 || !q) return; const c = cross(q, P.pos, V(BX, 0, BZ), 0); if (c && Math.abs(c[0]) < 500 && c[1] < deck(c[0]) - 7 && c[1] > 0) { if (once(w, 'bridge', '從大橋底下鑽過去了！橋上的車都停下來看你', 'ok')) w.sound('cheer', { pos: P.pos.clone() }); else if (cool(s, 'ag', w, 6)) w.msg('又鑽了一次。橋樑管理處：「……」', 'dim', 3); } } },
    { key: 'arch', cat: '特技', name: '穿針引線', hint: '基地西方外海有一座海蝕門，中間的洞看起來飛得過去', pts: [300, 30], x: ARCH.x, z: ARCH.z, r: 0, far: 26000,
      draw(R) { O(R, 'eg_arch', ARCH.x, 0, ARCH.z, 0.55); },
      tick(w, P, s, d, rel, q) { if (d < 1500 && !s.see) { s.see = 1; w.msg('海面上矗立著一座巨大的海蝕門，中間剛好容得下一架飛機……', 'info', 5); } if (d > 900 || !q) return; const c = cross(q, P.pos, V(ARCH.x, 0, ARCH.z), -0.55); if (c && Math.abs(c[0] - 2) < 40 && c[1] > 1 && c[1] < 74) { if (once(w, 'arch', '穿過去了！！！岩壁離翼尖只有幾公尺', 'ok')) w.sound('whoosh'); } } },
    { key: 'ghost', cat: '海上', name: '幽靈船', hint: '海灣東側的霧裡，偶爾會傳來鐘聲', pts: [250, 20], x: GHO.x, z: GHO.z, r: 0, far: 17000,
      draw(R, s, t) { const g = ghost(s, t), k = s.sub ? smooth((t - s.sub) / 3.5) * (1 - smooth((t - s.sub - 48) / 6)) : 0; if (k > 0.98) return; R.drawObject('eg_ghost', hq(g.h, Math.sin(t * 0.5) * 0.03 - k * 0.35, Math.sin(t * 0.37) * 0.06), V(g.p.x, Math.sin(t * 0.6) * 0.5 - k * 46, g.p.z), 1.35, [0.85, 1.05, 0.95]); },
      tick(w, P, s) { const g = ghost(s, w.time), d = hd(P.pos, g.p.x, g.p.z), up = !s.sub || w.time - s.sub > 54; if (s.sub && !s.mv && w.time - s.sub > 30) { s.mv = 1; s.ph = (s.ph || 0) + 2.4; } if (up && s.sub) { s.sub = 0; s.mv = 0; }
        if (d < 7000 && up && Math.random() < 0.55) for (let i = 0; i < 2; i++) { const a = rand(0, TAU), r = rand(10, 90); w.fx.spawn({ p: V(g.p.x + Math.cos(a) * r, rand(0, 10), g.p.z + Math.sin(a) * r), v: V(rand(-1, 1), rand(0, 0.5), rand(-1, 1)), life: rand(7, 11), s0: 16, s1: 46, c0: [0.62, 0.86, 0.74, 0.20], c1: [0.7, 0.85, 0.8, 0], fadeIn: 1.5 }); }
        if (d < 1700 && P.pos.y < 1100 && up && once(w, 'ghost', '濃霧中出現一艘破帆的木船……甲板上沒有半個活人，卻傳來鐘聲', 'alert', 6)) { w.sound('bell', { pos: g.p }); later(w, 5, () => w.msg('骷髏船長舉起帽子：「黑白的世界，比較看得清楚。」（他指著船名：NOIR）', 'dim', 6)); }
        if (d < 420 && P.pos.y < 260 && !s.sub) { s.sub = w.time; w.msg('你一靠近，它就無聲無息地沉進海裡……', 'warn', 5); w.sound('bell', { pos: g.p }); w.fx.waterSplash(g.p.clone()); }
        if (d < 1500 && shot(w, V(g.p.x, 16, g.p.z), 26) && cool(s, 'hit', w, 14)) w.msg('子彈直接穿過船身——什麼都沒打到', 'dim', 4); } },
    { key: 'whale', cat: '海上', name: '鯨魚一家', hint: '海灣西南方，海面上有規律的水柱', pts: [200, 15], x: WHL.x, z: WHL.z, r: 1500, alt: 1100, far: 9000,
      say: ['有鯨魚！媽媽帶著小鯨魚躍出水面', 'ok'], snd: 'whale',
      draw(R, s, t) { for (let i = 0; i < 3; i++) { const o = whale(i, t), q = hq(o.h, o.pitch, o.roll); R.drawObject('eg_whale', q, o.p, o.k); R.drawObject('eg_whale_t', q.mul(rx(0.28 * Math.sin(o.ph * 1.6))).mul(ry(Math.PI)).mul(ry(Math.PI)), q.rotate(V(0, 0.12 * o.k, 4.6 * o.k)).add(o.p), o.k); } },
      tick(w, P, s, d) { if (d > 5000) return; for (let i = 0; i < 3; i++) { const o = whale(i, w.time), z = s['z' + i]; if (o.br < 0 && o.u > 0.25 && o.u < 0.33 && Math.random() < 0.8) for (let k = 0; k < 3; k++) w.fx.spawn({ p: hq(o.h).rotate(V(0, 1.7, -3.7).scale(o.k)).add(o.p), v: V(rand(-1, 1), rand(7, 11) * Math.sqrt(o.k), rand(-1, 1)), life: rand(1.2, 2), s0: 0.6, s1: 3.6, c0: [0.95, 0.97, 1, 0.6], c1: [0.9, 0.95, 1, 0], g: 8, drag: 0.5 }); const near = o.br >= 0 && o.p.y < 1.5; if (near && !z) { w.sound('splash2', { pos: o.p.clone() }); for (let k = 0; k < 5; k++) w.fx.waterSplash(V(o.p.x + rand(-4, 4), 0, o.p.z + rand(-4, 4))); } s['z' + i] = near; } if (d < 1200 && cool(s, 'sg', w, 22)) w.sound('whale', { pos: V(WHL.x, 0, WHL.z) }); } },
    { key: 'berg', cat: '海上', name: '冰山企鵝隊', hint: '海灣最北邊漂來一座冰山，上面黑黑白白的是什麼？', pts: [200, 15], x: BERG.x, z: BERG.z, r: 1400, alt: 900, far: 20000,
      say: ['冰山上有一群企鵝！牠們排成一排，學你張開翅膀', 'ok'], snd: 'squeak',
      draw(R, s, t) { const by = Math.sin(t * 0.3) * 0.4; O(R, 'eg_berg', BERG.x, by, BERG.z); const c = R.cam.pos; if (hd(c, BERG.x, BERG.z) > 3200) return; const ex = s.ex && t - s.ex < 14; for (let i = 0; i < 16; i++) { const x0 = 25 + (i % 8) * 4.3 + hash(i) * 2, z0 = -20 + Math.floor(i / 8) * 7 + hash(i, 2) * 3; let x = x0, z = z0, y = 2.7, f = 0, q = hq(Math.PI * 0.75 + Math.sin(t * 0.4 + i) * 0.5); if (ex) { const u = (t - s.ex - i * 0.35) / 2.6; f = Math.floor(t * 7 + i) % 2; y += Math.abs(Math.sin(t * 6 + i)) * 0.7; if (i % 3 === 0 && u > 0) { if (u > 1.25) continue; x = x0 + 58 * u; z = z0 - 14 * u; y = 2.7 - 7 * u * u; q = hq(Math.PI / 2 - 0.2, -Math.PI / 2 + 0.1, 0); } } R.drawObject('eg_penguin' + f, q, V(BERG.x + x, y + by, BERG.z + z), 2.3); } },
      tick(w, P, s, d, rel) { if (d < 330 && rel < 130 && cool(s, 'ex', w, 20)) { w.msg('企鵝們興奮地拍翅膀，有幾隻用肚子滑進海裡了', 'ok', 4); w.sound('squeak', { pos: V(BERG.x, 5, BERG.z) }); } if (s.ex && w.time - s.ex < 6 && Math.random() < 0.3) w.fx.waterSplash(V(BERG.x + rand(76, 92), 0, BERG.z - rand(20, 40))); } },
    { key: 'heads', cat: '海上', name: '會轉頭的石像', hint: '海灣西北角的小島上，有一排很大的石頭人像', pts: [250, 20], x: HS.x, z: HS.z, r: 1500, alt: 900, far: 15000,
      say: ['小島上排著七尊巨大的石頭人像，看起來很有歷史了', 'info'],
      draw(R, s, t, w) { const y = ground(HS.x, HS.z), a0 = 2.4, B = hq(a0); O(R, 'eg_plinth', HS.x, y, HS.z, a0); const P = w && w.player, hs = s.h || (s.h = HEADS.map(() => a0 + Math.PI)), dt = clamp(t - (s.lt === undefined ? t : s.lt), 0, 0.1); s.lt = t; HEADS.forEach((x, i) => { const p = B.rotate(V(x, 0, 0)).add(V(HS.x, y + 1.4, HS.z)); if (P && P.pos.dist(p) < 5000) { const want = Math.atan2(P.pos.x - p.x, -(P.pos.z - p.z)); let e = want - hs[i]; e -= TAU * Math.round(e / TAU); hs[i] += clamp(e, -dt * (0.5 + 0.12 * i), dt * (0.5 + 0.12 * i)); } R.drawObject(i === 2 || i === 5 ? 'eg_head2' : 'eg_head', hq(hs[i]), p, 1.25 + 0.2 * hash(i)); }); },
      tick(w, P, s, d) { if (state(w).said.heads && !s.b) { s.b = 1; later(w, 7, () => { w.msg('等等……它們剛剛是不是轉頭了？', 'alert', 5); w.sound('stone', { pos: V(HS.x, 10, HS.z) }); }); } if (d < 260 && cool(s, 'st', w, 12)) w.sound('stone', { pos: V(HS.x, 10, HS.z) }); } },
    { key: 'treasure', cat: '海上', name: 'X 標記的沙洲', hint: '海灣東北角的小沙洲上，好像畫了什麼記號', pts: [200, 15], x: TS.x, z: TS.z, r: 1000, alt: 600, far: 12000,
      say: ['小沙洲上畫著一個大大的 X！旁邊插著骷髏旗', 'warn'], then: ['要是能降落下去看看就好了……（噴射背包可以）', 'dim'],
      draw(R) { O(R, 'eg_treasure', TS.x, ground(TS.x, TS.z) - 0.1, TS.z); },
      tick(w, P, s, d) { if (d < 34 && jet(P)) { if (once(w, 'gold', '你打開寶箱——滿滿的金幣！海盜一定會氣死', 'ok', 6)) { w.fx.confetti(P.pos.clone(), V(0, 10, 0)); w.sound('coins'); later(w, 6, () => w.msg('箱底刻著一行字：「神秘頻率 GOLD」', 'warn', 6)); } } } },
    { key: 'gold', cat: '海上', name: '海盜寶藏', hint: '找到 X 之後，用噴射背包降落在寶箱旁邊', pts: [500, 50] },
    { key: 'park', cat: '陸地', name: '海邊遊樂園與夜市', hint: '基地西南方的海岸，有一座很大的摩天輪', pts: [150, 10], x: PK.x, z: PK.z, r: 1500, alt: 1000, far: 22000,
      say: ['下面是遊樂園！摩天輪、雲霄飛車，還有整排的夜市攤位', 'ok'], snd: 'cheer',
      draw(R, s, t) { const y = ground(PK.x, PK.z), K = data().PARK, c = R.cam.pos, d = hd(c, PK.x, PK.z), a = t * 0.12, [wx, wy, wz] = K.wheel; O(R, 'eg_park', PK.x, y, PK.z); R.drawObject('eg_wheel', rz(a), V(PK.x + wx, y + wy, PK.z + wz), 1); if (d > 7000) return; for (let i = 0; i < K.n; i++) { const b = a + i / K.n * TAU, C = [[1, 0.35, 0.4], [1, 0.8, 0.3], [0.4, 0.75, 1], [0.5, 0.9, 0.5]][i % 4]; R.drawObject('eg_gondola', rz(Math.sin(t * 0.9 + i) * 0.05), V(PK.x + wx + Math.cos(b) * K.R, y + wy + Math.sin(b) * K.R, PK.z + wz), 1, C); } R.drawObject('eg_carousel', ry(t * 0.5), V(PK.x + K.ring[0], y + K.ring[1], PK.z + K.ring[2]), 1);
        const u0 = (t * 0.045) % 1; for (let i = 0; i < 6; i++) { const u = u0 - i * 0.0118, p = K.coast(u), q = K.coast(u + 0.006), f = V(q[0] - p[0], q[1] - p[1], q[2] - p[2]).normalize(); R.drawObject('eg_coaster', Quat.lookRotation(f, AY), V(PK.x + p[0], y + p[1] + 0.1, PK.z + p[2]), 1, i ? W1 : [1.5, 0.6, 0.5]); } },
      tick(w, P, s, d, rel) { if (d < 300 && rel < 180 && P.data.V > 70 && cool(s, 'cheer', w, 30)) { w.msg('低空通場！整個遊樂園都在歡呼，還放起了煙火', 'ok', 5); w.sound('cheer', { pos: V(PK.x, 70, PK.z) }); show(w, PK.x, ground(PK.x, PK.z) + 170, PK.z, 14, 0.5); if (!s.code) { s.code = 1; later(w, 6, () => w.msg('煙火在天上排出一串字母：「F-I-R-E-W-O-R-K」', 'dim', 6)); } } } },
    { key: 'lantern', cat: '陸地', name: '天燈', hint: '遊樂園南邊有人在放天燈，飛近一點看看上面寫什麼', pts: [150, 15], x: LAN.x, z: LAN.z, r: 0, far: 9000,
      draw(R, s, t) { const y = ground(LAN.x, LAN.z); for (let i = 0; i < 30; i++) { const p = lantern(i, t, y); R.drawObject('eg_lantern', hq(i, Math.sin(t * 0.8 + i) * 0.08, Math.cos(t * 0.7 + i) * 0.08), p, 2.6, W1, 0); } },
      tick(w, P, s, d) { if (d > 1600) return; const y = ground(LAN.x, LAN.z); for (let i = 0; i < 30; i++) if (P.pos.dist(lantern(i, w.time, y)) < 170) { const L = ['平安喜樂', '考試滿分', '發大財', '世界和平', '早點下班', '遇見你真好', '國泰民安']; if (!once(w, 'lantern', '天燈上寫著：「' + L[i % L.length] + '」', 'ok')) if (cool(s, 'rd', w, 7)) w.msg('另一盞天燈寫著：「' + L[(i + 3) % L.length] + '」', 'dim', 4); break; } } },
    { key: 'crop', cat: '陸地', name: '麥田圈', hint: '基地東北方的農場，麥田要從高一點的地方看', pts: [250, 20], x: FM.x + 6, z: FM.z - 215, r: 0, far: 14000,
      draw(R, s, t) { const y = ground(FM.x, FM.z); O(R, 'eg_crop', FM.x + 6, y, FM.z - 215); void t; },
      tick(w, P, s, d, rel) { if (d < 1000 && rel > 260 && rel < 3600 && once(w, 'crop', '等一下……從這個高度看，麥田上是一張外星人的笑臉！', 'alert')) { w.sound('glitch'); later(w, 5, () => w.msg('農夫：「昨天晚上還沒有這個啊？！」', 'dim', 5)); } } },
    { key: 'cow', cat: '陸地', name: '拯救乳牛', hint: '有東西在基地東北方農場的牧草地上空發光', pts: [250, 25], x: FM.x + 15, z: FM.z + 28, r: 0, far: 9000,
      draw(R, s, t) { const x = FM.x, z = FM.z, y = ground(x, z); O(R, 'eg_farm', x, y, z); R.drawObject('eg_vane', rz(t * 2.2), V(x + 32, y + 15.4, z - 21.6), 1); COWS.forEach(([a, b, h], i) => O(R, 'eg_cow' + (Math.sin(t * 0.35 + i * 2) > 0 ? 1 : 0), x + a, y, z + b, h + 0.3 * Math.sin(t * 0.1 + i), 1.35)); if (!s.free) { const Y = y + 34 + Math.sin(t * 1.3), k = 0.5 + 0.5 * Math.sin(t * 0.5); R.drawObject('ufo', ry(t * 1.4), V(x + 14, Y, z + 28), 0.62, [0.9, 1, 0.95]); R.drawObject('eg_cow0', hq(t * 0.9, 0.3 * Math.sin(t), 0.35 * Math.cos(t * 0.8)), V(x + 14, y + 6 + 17 * k, z + 28), 1.35); if (R.drawGlow) R.drawGlow('eg_tract', I0, V(x + 14, y, z + 28), 1, (Y - y) / 34, 1, [0.5, 1, 0.75], 0.85 + 0.12 * Math.sin(t * 9)); } else { const u = t - s.free, Y = y + 34 + 60 * u + 140 * u * u; if (u < 7) R.drawObject('ufo', ry(t * 8), V(x + 14 + 90 * u * u, Y, z + 28), 0.62, [0.9, 1, 0.95]); const cy = Math.max(0, 22 - 1.9 * u); O(R, 'eg_cow0', x + 14, y + cy, z + 28, t * 0.2 * (cy > 0 ? 1 : 0), 1.35); if (cy > 0) O(R, 'chute', x + 14, y + cy + 1.2, z + 28, 0, 0.8); } },
      tick(w, P, s, d, rel) { if (d < 1500 && rel < 900 && !s.free) { s.free = w.time; w.msg('一架小飛碟正用光束把乳牛吸上去！——牠看到你，丟下乳牛就跑了', 'alert', 6); w.sound('glitch'); later(w, 3.5, () => w.msg('乳牛打開自備的降落傘，平安落地：「哞——」', 'ok', 5)); later(w, 3.6, () => w.sound('moo', { pos: V(FM.x, 180, FM.z) })); found(w, 'cow'); } if (s.free && d < 500 && cool(s, 'mo', w, 16)) w.sound('moo', { pos: V(FM.x, 180, FM.z) }); } },
    { key: 'balloon', cat: '天空', name: '熱氣球嘉年華', hint: '基地西方的平原上空，有很多彩色的圓點', pts: [150, 10], x: BAL.x, z: BAL.z, r: 1900, alt: 2400, far: 20000,
      say: ['是熱氣球嘉年華！乘客都在對你揮手，飛過去的時候溫柔一點', 'ok'], snd: 'cheer',
      draw(R, s, t) { for (let i = 0; i < BALLS.length; i++) { const p = ballAt(i, t), wb = Math.max(0, 1 - (t - ((s.wb || {})[i] || -99)) / 7), q = hq(i + t * 0.02, 0.35 * wb * Math.sin(t * 2.3), 0.35 * wb * Math.cos(t * 2.0)); R.drawObject('eg_balloon' + BALLS[i][3], q, p, 1.25); if (R.drawGlow && Math.sin(t * 0.8 + i * 2.1) > 0.45) R.drawGlow('flame', rx(-Math.PI / 2).mul(ry(0)), p.clone().add(V(0, 4.4, 0)), 0.5, 0.5, 1.5, [1, 0.8, 0.5], 0.9); } },
      tick(w, P, s) { const b = ballAt(0, w.time); s.wb = s.wb || {}; if (P.pos.dist(V(b.x, b.y + 16, b.z)) < 270 && once(w, 'boba', '你飛過珍珠奶茶熱氣球：「老闆，珍奶一杯，半糖少冰！」', 'ok')) { heal(P, 20); w.sound('slurp'); later(w, 4, () => w.msg('精神百倍（體力 +20）。Q 彈。', 'dim', 4)); } for (let i = 0; i < BALLS.length; i++) { const p = ballAt(i, w.time); p.y += 20; const d = P.pos.dist(p); if (d < 90 && P.data.V > 60 && w.time - (s.wb[i] || -99) > 7) { s.wb[i] = w.time; w.msg('熱氣球被你的氣流晃得好厲害！乘客尖叫中', 'warn', 4); w.sound('scream', { pos: p }); } if (d < 1500 && shot(w, p, 13) && cool(s, 'sh', w, 5)) { s.wb[i] = w.time; w.msg('不要打熱氣球啦！！！（還好帆布有補丁）', 'alert', 4); } } } },
    { key: 'boba', cat: '天空', name: '珍珠奶茶熱氣球', hint: '嘉年華裡有一顆長得很好喝的熱氣球，靠近一點', pts: [200, 20] },
    { key: 'rocket', cat: '陸地', name: '火箭發射倒數', hint: '海灣東北岸，有一座紅色的發射塔', pts: [300, 25], x: RK.x, z: RK.z, r: 0, far: 32000,
      draw(R, s, t) { const y = ground(RK.x, RK.z); O(R, 'eg_pad', RK.x, y, RK.z); const h = s.t0 ? rocketY(t - s.t0) : 0; if (h > 26000) return; const lean = s.t0 ? clamp((h - 1500) / 14000, 0, 0.9) : 0, p = V(RK.x + lean * h * 0.25, y + 4.4 + h, RK.z); s.p = p; const q = rz(-lean * 0.7); R.drawObject('eg_rocket', q, p, 1); if (s.t0 && t > s.t0 - 1.5 && R.drawGlow) { const f = 0.9 + Math.random() * 0.2; for (const [dx, dz, k] of [[0, 0, 1.5], [2.8, 2.8, 1], [-2.8, 2.8, 1], [-2.8, -2.8, 1], [2.8, -2.8, 1]]) R.drawGlow('flame', q.mul(rx(-Math.PI / 2)), p.clone().add(q.rotate(V(dx, 0.5, dz))), 2.2 * k, 2.2 * k, 24 * f * k, [1, 0.82, 0.55], 1.5); } },
      tick(w, P, s, d, rel) {
        if (d < 5200 && rel < 5000 && !s.arm) { s.arm = 1; const go = once(w, 'rocket', '火箭發射場！衛星 FLYLILY-1 正準備升空', 'ok', 5); void go; s.cd = w.time + 13; [10, 5, 3, 2, 1].forEach(n => later(w, 13 - n, () => { w.msg(n === 10 ? '發射控制：「倒數十秒，所有系統正常」' : 'T - ' + n, n > 3 ? 'info' : 'warn', n > 3 ? 4 : 1); w.sound('lock'); })); later(w, 13, () => { s.t0 = w.time; w.msg('點火——升空！', 'alert', 4); w.sound('rocket', { pos: V(RK.x, 90, RK.z) }); if (d < 6000) w.shake = Math.max(w.shake || 0, 0.7); }); later(w, 47, () => w.msg('發射控制：「衛星順利入軌！謝謝你的護航，飛行員」', 'ok', 6)); }
        if (!s.t0) return; const u = w.time - s.t0, h = rocketY(u), y = ground(RK.x, RK.z); if (u > 260) { s.t0 = 0; s.arm = 0; return; } { const lean = clamp((h - 1500) / 14000, 0, 0.9); s.p = V(RK.x + lean * h * 0.25, y + 4.4 + h, RK.z); } if (h < 12000) { // 排煙：剛離架時往四周滾，升高後收成一條煙柱
          const dh = Math.max(14, h - rocketY(u - 0.1)), kk = clamp(1 - h / 1100, 0, 1), side = 6 + 62 * kk * kk;
          for (let i = 0, m = w.fx.n(6); i < m; i++) { const a = rand(0, TAU), b = rand(0.74, 1.0), sp = side * rand(0.25, 1), up = kk > 0.05 && i % 2; w.fx.spawn({ p: V(RK.x + (s.p ? s.p.x - RK.x : 0) + rand(-3, 3), y + Math.max(2, up ? rand(0, Math.min(h, 24)) : h - rand(0, dh)), RK.z + rand(-3, 3)), v: V(Math.cos(a) * sp, up ? rand(1, 10) : rand(-16, -3), Math.sin(a) * sp), life: rand(9, 17), s0: 8, s1: rand(30, 58), c0: [b, b * (0.93 + 0.05 * (1 - kk)), b * (0.83 + 0.13 * (1 - kk)), 0.7], c1: [0.80, 0.81, 0.84, 0], drag: 0.75, turb: 1.4, important: i === 0 }); }
          w.fx.spawn({ p: V(RK.x + (s.p ? s.p.x - RK.x : 0), y + h, RK.z), life: 0.14, s0: 20, s1: 34, c0: [1, 0.80, 0.50, 0.75], c1: [1, 0.55, 0.20, 0], add: true });
        }
        if (h > 900 && s.p && P.pos.dist(s.p) < 650) { s.esc = (s.esc || 0) + 0.1; if (s.esc > 1.5) once(w, 'rocket2', '你跟著火箭一起往上衝！控制中心全體起立鼓掌', 'ok'); } } },
    { key: 'rocket2', cat: '特技', name: '火箭伴飛', hint: '火箭升空後，貼著它一起爬升', pts: [400, 40] },
    { key: 'cat', cat: '山區', name: '山頂的巨貓', hint: '基地東南方的山頂上，那團橘橘的不是岩石', pts: [250, 20], x: CT.x, z: CT.z, r: 2000, alt: 1400, far: 24000,
      say: ['山頂上那團毛茸茸的……是一隻正在睡覺的貓？牠有一百公尺長！', 'alert'], then: ['（小聲點，別吵醒牠）', 'dim'], snd: 'purr',
      draw(R, s, t) { const y = ground(CT.x, CT.z), a = -1.15, B = hq(a), at = (x, Y, z) => B.rotate(V(x, Y, z)).add(V(CT.x, y - 1.5, CT.z)), br = 0.5 + 0.5 * Math.sin(t * 1.1), aw = s.aw && t - s.aw < 9, sw = s.sw ? clamp(1 - Math.abs((t - s.sw) / 0.42 - 1), 0, 1) : 0; R.drawObject('eg_cat_body', B, at(0, br * 0.7, 0), 1); R.drawObject('eg_cat_head' + (aw ? 1 : 0), B.mul(ry(aw ? (s.look || 0) : 0.15)).mul(rx(aw ? 0.12 : -0.06 + 0.02 * br)), at(4, 14 + (aw ? 5 : 0) + br * 0.5, -34), 1); R.drawObject('eg_cat_tail', B.mul(rx(0.07 * Math.sin(t * (aw ? 4 : 0.8)))), at(15, 7, 50), 1); R.drawObject('eg_cat_paw', B.mul(rx(sw * 1.15)), at(19, 5.5 + sw * 14, -34), 1); },
      tick(w, P, s, d, rel) { const y = ground(CT.x, CT.z), hdp = hq(-1.15).rotate(V(4, 16, -46)).add(V(CT.x, y, CT.z)), D3 = P.pos.dist(hdp); if (d < 1200 && !s.aw && cool(s, 'pr', w, 9)) w.sound('purr', { pos: hdp }); const hit = d < 1700 && shot(w, V(CT.x, y + 18, CT.z), 52); if ((D3 < 330 && P.data.V > 60 || hit) && (!s.aw || w.time - s.aw > 24)) { s.aw = w.time; const L = hq(-1.15).conj().rotate(V(P.pos.x - hdp.x, 0, P.pos.z - hdp.z)); s.look = clamp(-Math.atan2(L.x, -L.z), -1, 1); w.msg(hit ? '子彈打在貓毛上，牠只覺得癢癢的——牠睜開眼睛了' : '巨貓睜開眼睛，盯著你這隻會叫的小鳥……', 'warn', 4); w.sound('meow', { pos: hdp }); if (!s.code) { s.code = 1; later(w, 6, () => w.msg('貓的項圈吊牌上刻著：GIANT', 'dim', 5)); } }
        if (s.aw && w.time - s.aw > 0.8 && w.time - s.aw < 9 && D3 < 170 && cool(s, 'sw', w, 6)) { w.msg('喵！（巨貓賞了你一掌）', 'alert', 4); w.sound('whoosh'); w.sound('thud', { pos: hdp }); w.shake = Math.max(w.shake || 0, 1); if (P.hp > 25) P.hp = Math.max(25, P.hp - 10); once(w, 'nya', null); } } },
    { key: 'nya', cat: '山區', name: '被貓掌打到', hint: '巨貓醒來的時候，如果你還在牠面前晃來晃去……', pts: [100, 10] },
    { key: 'yeti', cat: '山區', name: '雪怪', hint: '全地圖最高的雪山山頂，雪地上有很大的腳印', pts: [300, 25], x: YT.x, z: YT.z, r: 900, alt: 600, far: 7000,
      say: ['山頂的雪地上，有一隻比房子還高的白毛雪怪在對你揮手！', 'alert'], snd: 'yeti', then: ['雪怪在雪地上踩出幾個大字：X M A S', 'dim'],
      draw(R, s, t, w) { const y = ground(YT.x, YT.z), P = w && w.player, n = P && P.pos.dist(V(YT.x, y, YT.z)) < 1500, h = P ? Math.atan2(P.pos.x - YT.x, -(P.pos.z - YT.z)) : 0; R.drawObject('eg_yeti' + (n ? Math.floor(t * 2.6) % 2 : 0), hq(h), V(YT.x, y + (n ? Math.abs(Math.sin(t * 4)) * 0.4 : 0), YT.z), 1.7); O(R, 'eg_snowman', YT.x + 11, y, YT.z + 5, 0.6, 1.3); O(R, 'eg_snowman', YT.x + 15, y, YT.z - 2, -0.4, 0.8); },
      tick(w, P, s, d, rel) { const y = ground(YT.x, YT.z); if (d < 520 && Math.abs(rel) < 500 && cool(s, 'th', w, 3.5)) { const p = V(YT.x, y + 9, YT.z), T = 1.6, a = Vec3.sub(P.pos.clone().addScaled(P.vel, T), p).scale(1 / T); a.y += 0.5 * 9.8 * T; for (let i = 0; i < 3; i++) w.fx.spawn({ p: p.clone(), v: a.clone().add(V(rand(-5, 5), rand(-4, 4), rand(-5, 5))), life: 2.4, s0: 1.4, s1: 1.4, c0: [1, 1, 1, 1], c1: [1, 1, 1, 0.8], g: 9.8, important: true }); if (!s.sb) { s.sb = 1; w.msg('雪怪朝你丟雪球！牠好像玩得很開心', 'ok', 4); } } if (d < 45 && jet(P) && cool(s, 'hug', w, 60)) { heal(P, 50); w.msg('雪怪給了你一個毛茸茸的擁抱（體力 +50）', 'ok', 5); w.sound('yeti'); } } },
    { key: 'dino', cat: '山區', name: '失落的山谷', hint: '基地正南方，群山圍起來的綠色盆地裡有東西在走動', pts: [350, 30], x: DN.x, z: DN.z, r: 1900, alt: 1300, far: 12000,
      say: ['群山環繞的盆地裡……那是長頸龍？！還有一隻暴龍！', 'alert'], snd: 'roar',
      draw(R, s, t, w) { const Y = ground(DN.x, DN.z), c = R.cam.pos, d = hd(c, DN.x, DN.z); SAU.forEach(([r, a0, v, k], i) => { const a = a0 + t * v / r, x = DN.x + Math.cos(a) * r, z = DN.z + Math.sin(a) * r, h = Math.atan2(-Math.sin(a), -Math.cos(a)), q = hq(h), ph = t * v / k * 0.9, at = (X, y, Z) => q.rotate(V(X * k, y * k, Z * k)).add(V(x, Y, z)), bob = Math.sin(ph * 2) * 0.06; R.drawObject('eg_sau_body', q, at(0, 5 + bob, 0), k); R.drawObject('eg_sau_neck', q.mul(rz(0.10 * Math.sin(t * 0.4 + i))).mul(rx(0.12 * Math.sin(t * 0.31 + i * 2) + (i === 1 ? -0.55 : 0))), at(0, 6.9 + bob, -4.9), k); R.drawObject('eg_sau_tail', q.mul(ry(0.22 * Math.sin(t * 0.6 + i))), at(0, 5.6 + bob, 5.7), k); [[1.6, -2.4, 0], [-1.6, -2.4, Math.PI], [1.7, 2.6, Math.PI * 0.55], [-1.7, 2.6, Math.PI * 1.55]].forEach(([X, Z, p]) => R.drawObject('eg_sau_leg', q.mul(rx(0.30 * Math.sin(ph + p))), at(X, 4.85, Z), k)); }); const P = w && w.player, rh = P ? Math.atan2(P.pos.x - DN.x, -(P.pos.z - DN.z)) : 0.6; R.drawObject('eg_rex' + (s.rr && t - s.rr < 2.2 ? 1 : 0), hq(rh), V(DN.x + 20, Y, DN.z - 14), 2.2); if (d < 5200) for (let i = 0; i < 46; i++) { const a = i * 2.399, r = i < 12 ? 34 + hash(i) * 34 : 215 + hash(i) * 210, x = DN.x + Math.cos(a) * r, z = DN.z + Math.sin(a) * r; if (i < 12 && Math.hypot(x - DN.x - 20, z - DN.z + 14) < 30) continue; O(R, ['tree_a', 'tree_b', 'tree_c'][i % 3], x, ground(x, z) - 0.3, z, i, 1.2 + hash(i, 3) * 1.1); } },
      tick(w, P, s, d, rel) { const p = V(DN.x + 20, ground(DN.x, DN.z) + 8, DN.z - 14); if (d < 600 && rel < 260 && cool(s, 'rr', w, 7)) { w.sound('roar', { pos: p }); if (!s.m) { s.m = 1; w.msg('暴龍抬頭對你怒吼！長頸龍繼續吃樹葉', 'warn', 4); } } if (d < 420 && jet(P) && cool(s, 'ld', w, 90)) { w.msg('你踩在六千五百萬年前的草地上。暴龍聞了聞你，覺得不好吃', 'ok', 6); heal(P, 30); } } },
    { key: 'robot', cat: '山區', name: '沉睡的鐵皮巨人', hint: '基地西南方的森林裡，有個長滿青苔的方方的東西', pts: [200, 15], x: RB.x, z: RB.z, r: 1200, alt: 900, far: 14000,
      say: ['森林裡站著一具四十幾公尺高的鐵皮機器人，身上長滿了青苔', 'warn'], then: ['胸口的銘牌寫著：T-1953……好像還有電？', 'dim'],
      draw(R, s, t) { const y = ground(RB.x, RB.z), a = 0.9, q = hq(a), on = s.on && t > s.on + 0.8, u = s.on ? smooth((t - s.on - 1.5) / 2.5) : 0, at = (x, Y, z) => q.rotate(V(x, Y, z)).add(V(RB.x, y + 1.6, RB.z)); R.drawObject('eg_robot', q, at(0, 0, 0), 1); R.drawObject('eg_robot_head' + (on ? 1 : 0), q.mul(ry(on ? 0.4 * Math.sin(t * 0.7) : 0.12)), at(0, 31.6, 0), 1); R.drawObject('eg_robot_arm', q.mul(rz(0.04)), at(11, 27.6, 0), 1); R.drawObject('eg_robot_arm', q.mul(rz(-0.04 - u * (2.5 + 0.28 * Math.sin(t * 3)))), at(-11, 27.6, 0), 1); },
      tick(w, P, s, d, rel) { if (s.on) return; const near = d < 240 && rel < 170; if (near && !s.nr) s.ps = (s.ps || 0) + 1; s.nr = near; const c = V(RB.x, ground(RB.x, RB.z) + 24, RB.z); if (s.ps >= 2 || d < 60 && jet(P) || d < 1500 && shot(w, c, 20)) { s.on = w.time; w.sound('robot', { pos: c }); w.msg('嗡……機器人的眼睛亮起來了！', 'alert', 4); once(w, 'boot', null); later(w, 4, () => w.msg('T-1953：「嗶……系統重新啟動。上次看到飛機……是七十三年前。」它慢慢舉起手，對你揮了揮', 'ok', 7)); later(w, 11, () => w.msg('T-1953：「我的螢幕只有 320 × 200。代號：PIXEL。」', 'dim', 6)); } else if (s.ps === 1 && !s.h1) { s.h1 = 1; w.msg('你飛過的時候，它的天線好像閃了一下……再飛近一次？', 'info', 5); } } },
    { key: 'boot', cat: '山區', name: '喚醒 T-1953', hint: '從鐵皮巨人身邊再低空飛過一次', pts: [250, 25] },
    { key: 'bear', cat: '山區', name: '台灣黑熊', hint: '露營地東邊的森林空地，有個胸前有 V 字的黑影', pts: [250, 20], x: BE.x, z: BE.z, r: 800, alt: 500, far: 6000,
      say: ['森林空地上有一隻台灣黑熊！胸前的白色 V 字很明顯，牠站起來對你揮手', 'ok'],
      draw(R, s, t, w) { const y = ground(BE.x, BE.z), P = w && w.player, n = P && P.pos.dist(V(BE.x, y, BE.z)) < 1300, h = P ? Math.atan2(P.pos.x - BE.x, -(P.pos.z - BE.z)) : 0.4; R.drawObject('eg_bear' + (n && Math.floor(t * 2) % 2 ? 1 : 0), hq(h), V(BE.x, y, BE.z), 2.4); R.drawObject('eg_bear0', hq(h + 0.4), V(BE.x + 5.5, y, BE.z + 2.5), 1.3); if (hd(R.cam.pos, BE.x, BE.z) < 3500) for (let i = 0; i < 16; i++) { const a = i / 16 * TAU + hash(i), r = 30 + hash(i, 2) * 34; O(R, i % 3 ? 'tree_c' : 'tree_a', BE.x + Math.cos(a) * r, ground(BE.x + Math.cos(a) * r, BE.z + Math.sin(a) * r) - 0.3, BE.z + Math.sin(a) * r, i, 0.9 + hash(i, 3) * 0.6); } },
      tick(w, P, s, d) { if (d < 40 && jet(P) && cool(s, 'hi', w, 60)) { w.msg('黑熊伸出手掌——你們擊掌了！（體力 +30）牠把一罐蜂蜜塞給你', 'ok', 5); heal(P, 30); w.sound('pickup'); } } },
    { key: 'spring', cat: '山區', name: '水豚溫泉', hint: '西南方深山裡，有一小團一直不散的白色蒸氣', pts: [250, 20], x: SP.x, z: SP.z, r: 900, alt: 600, far: 7000,
      say: ['山谷裡有一池溫泉……泡在裡面的是水豚！每隻頭上都頂著一顆橘子', 'ok'], then: ['水豚完全不在意噴射機的聲音。牠們很放鬆。（毛巾上繡著：MINI）', 'dim'],
      draw(R, s, t) { const y = ground(SP.x, SP.z); O(R, 'eg_spring', SP.x, y, SP.z); [[2, -2, 0.3], [-2.6, -1, 1.2], [0.2, 2.6, -0.5], [4.6, 1.2, 2.2], [-4.8, 1.8, 3.6], [-1, -4.4, 0.1]].forEach(([x, z, h], i) => O(R, 'eg_capy', SP.x + x, y - 0.38 + 0.04 * Math.sin(t * 1.1 + i), SP.z + z, h + 0.08 * Math.sin(t * 0.3 + i), 1.35)); },
      tick(w, P, s, d) { if (d < 5000 && Math.random() < 0.35) w.fx.spawn({ p: V(SP.x + rand(-6, 6), ground(SP.x, SP.z) + 1, SP.z + rand(-5, 5)), v: V(rand(-0.4, 0.4), rand(1, 2.2), rand(-0.4, 0.4)), life: rand(7, 12), s0: 3, s1: 15, c0: [1, 1, 1, 0.34], c1: [1, 1, 1, 0], drag: 0.15, fadeIn: 0.8 }); if (d < 26 && jet(P)) { if (once(w, 'onsen', '你脫下噴射背包，跟水豚一起泡湯。啊～～～（體力全滿）', 'ok', 6)) heal(P, 100); } } },
    { key: 'onsen', cat: '山區', name: '跟水豚泡湯', hint: '用噴射背包降落在溫泉旁邊', pts: [300, 40] },
    { key: 'isle', cat: '天空', name: '天空浮島', hint: '東方雲層的上面，有瀑布往下掉', pts: [350, 30], x: ISL.x, z: ISL.z, r: 0, far: 26000,
      draw(R, s, t) { const y = ISL.y + Math.sin(t * 0.13) * 6; O(R, 'eg_isle', ISL.x, y, ISL.z, 0, 1.6); R.drawObject('eg_sails4', rz(t * 0.5), V(ISL.x + 22 * 1.6, y + 19 * 1.6, ISL.z - 32.6 * 1.6), 1.25); },
      tick(w, P, s, d) { const D3 = P.pos.dist(V(ISL.x, ISL.y, ISL.z)); if (D3 < 3000) once(w, 'isle', '雲海上方漂浮著一座小島……有小屋、風車，還有瀑布落進天空裡', 'alert', 7); if (D3 < 6000 && Math.random() < 0.5) w.fx.spawn({ p: V(ISL.x + 112 + rand(-8, 8), ISL.y - 150 + rand(-30, 20), ISL.z + 42 + rand(-9, 9)), v: V(rand(-2, 2), rand(-22, -10), rand(-2, 2)), life: rand(4, 7), s0: 10, s1: 46, c0: [0.95, 0.98, 1, 0.35], c1: [1, 1, 1, 0], drag: 0.4 }); if (D3 < 150 && P.isJetpack && P.data.V < 12 && cool(s, 'pc', w, 90)) { w.msg('你在浮島的野餐墊上坐下來，吃了一顆蘋果，看著雲海（體力全滿）', 'ok', 6); heal(P, 100); } } },
    { key: 'rainbow', cat: '天空', name: '穿越彩虹', hint: '基地東北方的岸邊，一直有一道彩虹', pts: [250, 20], x: RBW.x, z: RBW.z, r: 0, far: 26000,
      draw(R, s, t) { if (R.drawGlow) R.drawGlow('eg_rainbow', ry(RBW.a), V(RBW.x, 40, RBW.z), RBW.k, RBW.k, RBW.k, W1, (0.62 + 0.05 * Math.sin(t * 0.6)) * (1 - 0.72 * dark())); const p = pot(); R.drawObject('eg_pot', I0, p, 2.2); },
      tick(w, P, s, d, rel, q) { if (q && d < 2200) { const c = cross(q, P.pos, V(RBW.x, 40, RBW.z), RBW.a); if (c && Math.hypot(c[0], c[1]) < 1290 && c[1] > 0) { if (once(w, 'rainbow', '你從彩虹底下穿過去了！機身沾上了七種顏色', 'ok')) { later(w, 5, () => w.msg('（彩虹說它的頻率就叫 RAINBOW）', 'dim', 5)); } state(w).rbT = w.time + 14; } } const p = pot(); if (P.pos.dist(p) < 620) once(w, 'pot', '傳說是真的——彩虹的盡頭真的有一罐金幣！', 'ok'); } },
    { key: 'pot', cat: '天空', name: '彩虹盡頭的金壺', hint: '彩虹的兩個腳，其中一個踩在陸地上', pts: [250, 20] },
    { key: 'glyph', cat: '陸地', name: '高原地畫', hint: '東方的黃褐色高原，要飛高一點才看得出來畫的是什麼', pts: [250, 20], x: GL.x, z: GL.z, r: 0, far: 22000,
      draw(R) { O(R, 'eg_glyph', GL.x, ground(GL.x, GL.z), GL.z); },
      tick(w, P, s, d, rel) { if (d < 1700 && rel > 450 && rel < 6000) once(w, 'glyph', '高原上刻著巨大的線條……是一架飛機！旁邊還有太陽和漩渦', 'warn'); } }
  ];
  /* ================= 第三批：風場、鑽油平台、雲鯨、飛機墳場、小火車、天文台、跳傘隊、飛天豬、漁火 ================= */
  const WND = { x: -9500, z: -6000, h: 0.6 }, RIG = { x: -6000, z: -17500, h: 0.4 }, SKW = { x: -22000, z: -9000, y: 6200 }, RL = S.rail, BN = S.bone, DM = S.dome, DZ = { x: -3600, z: 2600 }, SQ = { x: 3000, z: -12500 }, PIG = { x: FM.x + 250, z: FM.z - 150 };
  const HUB = hq(WND.h).rotate(V(0, 97, -5.6));                       // 葉輪中心相對塔基
  const turb = (i) => { const c = Math.cos(WND.h), n = Math.sin(WND.h), u = (i % 4 - 1.5) * 540, v = (Math.floor(i / 4) - 0.5) * 660 + (i % 2) * 70; return V(WND.x + u * c - v * n, 0, WND.z + u * n + v * c); };
  const rigAt = (x, y, z) => hq(RIG.h).rotate(V(x, y, z)).add(V(RIG.x, 0, RIG.z));
  const PADL = (FL.rigData || { pad: [-41, 43.6, -19], padR: 11.5 }), PAD = rigAt(PADL.pad[0], PADL.pad[1], PADL.pad[2]), FLARE = rigAt(64, 54.2, 40);
  // 雲鯨：在雲層上慢慢繞圈
  const skw = (i, t) => { const R0 = [2300, 2750, 2500][i], a = t * (11 / R0) + i * 0.42, k = [9, 11, 5.5][i]; return { p: V(SKW.x + Math.cos(a) * R0, SKW.y + i * 110 + 70 * Math.sin(t * 0.05 + i * 2), SKW.z + Math.sin(a) * R0), h: Math.atan2(-Math.sin(a), -Math.cos(a)), pitch: 0.06 * Math.sin(t * 0.11 + i), roll: 0.10 * Math.sin(t * 0.07 + i * 1.3), k, ph: t * 0.35 + i }; };
  // 飛機墳場：[機型, 排, 列]；大飛機另外擺
  const BONES = []; { const T = ['mig21', 'f16', 'mig21', 'mig29', 'mig21', 'su27', 'f16', 'mig21']; for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) if (hash(r * 7 + c, 5) > 0.12) BONES.push([T[(r * 3 + c * 5) % T.length], -88 + c * 34 + (hash(r, c) - 0.5) * 5, -66 + r * 40 + (hash(c, r + 9) - 0.5) * 6, 0.08 * (hash(r + 3, c) - 0.5), (hash(r, c + 5) - 0.5) * 0.14]); BONES.push(['tu95', 150, -40, 1.57, 0.03], ['tu95', 156, 34, 1.50, -0.04], ['mi24', -140, -50, 0.6, 0], ['mi24', -146, -14, 0.9, 0.2]); }
  const BELLY = { f16: 1.0, mig21: 0.95, mig29: 1.05, su27: 1.2, tu95: 2.4, mi24: 1.5 };
  // 小火車：繞一圈約 160 秒；i = 0 車頭，1…3 車廂
  const RR = () => (FL.railData || { R: 232 }).R, car = (i, t) => { const R0 = RR(), a = t * 9 / R0 - (i ? (7.9 + (i - 1) * 6.5) / R0 : 0); return { a, p: V(RL.x + Math.cos(a) * R0, 0, RL.z + Math.sin(a) * R0), h: a + Math.PI }; };
  // 跳傘隊：八個人錯開高度，繞著一起往下飄；落地後回到最高點
  const DIVE = 8, jumper = (i, t) => { const T = 270, u = (t + i * T / DIVE) % T, a = i * 0.785 + t * 0.045, r = 80 + 34 * Math.sin(u * 0.02 + i), g = ground(DZ.x, DZ.z); return V(DZ.x + Math.cos(a) * r, g + 1.6 + Math.max(0, 1340 - 5 * u), DZ.z + Math.sin(a) * r); };
  const SMK = [[1, 0.25, 0.25], [1, 0.85, 0.2], [0.3, 0.6, 1]];
  // 飛天豬：人字隊形繞著農場上空飛；被嚇到會散開
  const pig = (i, t, s) => { const R0 = 700, a = t * (22 / R0), h = Math.atan2(-Math.sin(a), -Math.cos(a)), row = Math.ceil(i / 2), side = i ? (i % 2 ? 1 : -1) : 0, sc = s && s.scat ? Math.max(0, 1 - (t - s.scat) / 9) : 0, q = hq(h);
    const o = q.rotate(V(side * row * 7 * (1 + 2.4 * sc), 1.3 * Math.sin(t * 2.1 + i * 1.7) + sc * 14 * Math.sin(t * 5 + i * 2.3), row * 6 * (1 + sc)));
    return { p: V(PIG.x + Math.cos(a) * R0 + o.x, ground(PIG.x, PIG.z) + 430 + o.y, PIG.z + Math.sin(a) * R0 + o.z), h: h + sc * 0.9 * Math.sin(t * 3 + i), roll: 0.12 * Math.sin(t * 1.3 + i) + sc * 0.7 * Math.sin(t * 6 + i) }; };
  // 漁船：[相對位置 x, z, 船頭方向]
  const BOATS = [[0, 0, 0.3], [260, -140, 1.2], [-240, 110, -0.5], [120, 300, 2.2], [-330, -260, 0.9], [420, 190, -1.4]];
  const boat = (i, t) => { const b = BOATS[i]; return { p: V(SQ.x + b[0] + 14 * Math.sin(t * 0.02 + i), 0.1 + 0.25 * Math.sin(t * 0.7 + i * 2), SQ.z + b[1] + 14 * Math.cos(t * 0.017 + i * 2)), h: b[2] + 0.2 * Math.sin(t * 0.03 + i), roll: 0.05 * Math.sin(t * 0.8 + i), pitch: 0.03 * Math.sin(t * 0.6 + i * 3) }; };

  A2.push(
    { key: 'wind', cat: '海上', name: '海上風場', hint: '基地西北方的海面上，立著八支很高的白色風車', pts: [150, 10], x: WND.x, z: WND.z, r: 2600, alt: 1800, far: 30000,
      say: ['海面上立著八支一百多公尺高的風力發電機，葉片慢慢地轉', 'ok'], then: ['維修船的船員抬頭看你：「欸，不要從葉片中間鑽過去喔。」（他是不是在暗示什麼）', 'dim'],
      draw(R, s, t) { const q = hq(WND.h), rot = hd(R.cam.pos, WND.x, WND.z) < 16000; for (let i = 0; i < 8; i++) { const p = turb(i); R.drawObject('eg_turb', q, p, 1); if (rot) R.drawObject('eg_turb_r', q.mul(rz(t * 1.15 + i * 1.7)), p.clone().add(HUB), 1); } },
      tick(w, P, s, d, rel, q) {
        if (d > 2600 || !q) return;
        for (let i = 0; i < 8; i++) { const c = cross(q, P.pos, turb(i).add(HUB), -WND.h), r = c ? Math.hypot(c[0], c[1]) : 99;
          if (r < 57 && r > 5) { if (once(w, 'blade', '從轉動的葉片之間鑽過去了！！葉尖離座艙罩只有幾公尺', 'ok')) w.sound('whoosh'); else if (cool(s, 'ag', w, 6)) w.msg('又鑽了一次。風場的保險公司正在打電話找你', 'dim', 3); } }
      } },
    { key: 'blade', cat: '特技', name: '葉片之間', hint: '海上風場的葉片轉得不快，中間的空隙看起來……', pts: [350, 40] },
    { key: 'rig', cat: '海上', name: '海上鑽油平台', hint: '海灣中央偏北；夜裡有一把火在海上燒', pts: [150, 10], x: RIG.x, z: RIG.z, r: 2400, alt: 1600, far: 30000,
      say: ['海上有一座鑽油平台，火炬塔頂燒著一把火，甲板上的工人對你揮安全帽', 'ok'], then: ['直升機坪上漆著大大的 H——噴射背包應該降得上去', 'dim'], snd: 'horn',
      draw(R, s, t) { const q = hq(RIG.h); R.drawObject('eg_rig', q, V(RIG.x, 0, RIG.z), 1); if (hd(R.cam.pos, RIG.x, RIG.z) > 2200) return;
        for (const [n, x, y, z, a] of [['ap_crewB', -8, 30.8, -20, 0.4], ['ap_crewC', 14, 30.8, -24, -0.5], ['sec_surv2' + (1 + (Math.floor(t * 3) % 2)), -35, 43.6, -15, 2.4]]) R.drawObject(n, hq(RIG.h + a), rigAt(x, y, z), n[0] === 'a' ? 1.3 : 1, undefined, 0); },
      tick(w, P, s, d) {
        if (d < 7000) for (let i = 0; i < 2; i++) w.fx.spawn({ p: V(FLARE.x + rand(-0.6, 0.6), FLARE.y + rand(0, 1), FLARE.z + rand(-0.6, 0.6)), v: V(rand(-1.5, 1.5) + 3, rand(7, 12), rand(-1.5, 1.5)), life: rand(0.5, 0.95), s0: rand(3, 4.4), s1: 1.2, c0: [1, 0.66, 0.22, 0.9], c1: [1, 0.22, 0.04, 0], add: true, flicker: true });
        if (jet(P) && hd(P.pos, PAD.x, PAD.z) < PADL.padR + 2 && P.pos.y > PAD.y - 2 && once(w, 'brew', '你降落在直升機坪上。工頭遞來一杯黑到看不見底的咖啡：「喝了這個，三天不用睡。」', 'ok')) { heal(P, 30); w.sound('slurp'); later(w, 5, () => w.msg('心跳 140。視野清晰得不可思議（體力 +30）', 'dim', 4)); }
      } },
    { key: 'brew', cat: '海上', name: '平台上的咖啡', hint: '找到鑽油平台後，用噴射背包降落在直升機坪上', pts: [300, 40] },
    { key: 'skywhale', cat: '天空', name: '雲鯨', hint: '西邊外海的上空，六千公尺的雲層上面，有很大的影子在游', pts: [300, 25], x: SKW.x, z: SKW.z, r: 0, far: 40000,
      draw(R, s, t) { for (let i = 0; i < 3; i++) { const o = skw(i, t), q = hq(o.h, o.pitch, o.roll), T = [0.80, 0.94, 1.12]; R.drawObject('eg_whale', q, o.p, o.k, T, 0); R.drawObject('eg_whale_t', q.mul(rx(0.24 * Math.sin(o.ph * 1.6))), q.rotate(V(0, 0.12 * o.k, 4.6 * o.k)).add(o.p), o.k, T, 0); } },
      tick(w, P, s) {
        let near = 1e9, o0 = null; for (let i = 0; i < 3; i++) { const o = skw(i, w.time), d = P.pos.dist(o.p); if (d < near) { near = d; o0 = o; }
          if (d < 9000 && Math.random() < 0.6) w.fx.spawn({ p: V(o.p.x + rand(-8, 8) * o.k, o.p.y - rand(1, 3) * o.k, o.p.z + rand(-8, 8) * o.k), v: V(rand(-1, 1), rand(-1.5, 0), rand(-1, 1)), life: rand(8, 13), s0: 5 * o.k, s1: 10 * o.k, c0: [0.92, 0.96, 1, 0.16], c1: [0.95, 0.97, 1, 0], fadeIn: 2 }); }
        if (near < 1500 && once(w, 'skywhale', '雲層上面有很大的東西在游……是鯨魚。牠們在天上游', 'alert', 6)) { w.sound('whale', { pos: o0.p.clone() }); later(w, 6, () => w.msg('塔台：「雷達上什麼都沒有。你最近是不是太累了？」', 'dim', 5)); }
        s.by = near < 260 ? (s.by || 0) + 0.1 : 0;
        if (s.by > 4 && cool(s, 'sing', w, 60)) { w.msg('最大的那隻翻了個身，唱了一段很低很低的歌。牠噴出的水霧在你身後變成彩虹', 'ok', 6); w.sound('whale', { pos: o0.p.clone() }); state(w).rbT = w.time + 30; }
      } },
    { key: 'bone', cat: '陸地', name: '飛機墳場', hint: '東方高原地畫的東南邊，草地上整整齊齊排著一大片東西', pts: [200, 15], x: BN.x, z: BN.z, r: 1700, alt: 1100, far: 16000,
      say: ['高原的草地上整整齊齊排著幾十架退役的老飛機，靜靜地曬太陽', 'ok'], then: ['其中一架的座艙罩反光閃了一下，像在跟你眨眼。機身上用粉筆寫著：SEPIA', 'dim'],
      draw(R) { const y = ground(BN.x, BN.z), near = hd(R.cam.pos, BN.x, BN.z) < 5000; for (const [n, x, z, h, r] of BONES) { if (!near && n !== 'tu95') continue; R.drawObject(n, hq(h, -0.035, r), V(BN.x + x, y + (BELLY[n] || 1), BN.z + z), 1, [0.66, 0.60, 0.52], 1); }
        O(R, 'ap_jeep', BN.x - 118, y, BN.z + 96, 0.7); },
      tick(w, P, s, d, rel) { if (d < 260 && rel < 90 && P.data.V > 120 && cool(s, 'dust', w, 12)) { w.msg('你的尾流捲起一大片塵土，老飛機們的襟翼跟著晃了晃', 'dim', 4); for (let i = 0; i < 26; i++) w.fx.spawn({ p: V(P.pos.x + rand(-60, 60), ground(BN.x, BN.z) + 1, P.pos.z + rand(-60, 60)), v: V(rand(-4, 4), rand(1, 4), rand(-4, 4)), life: rand(5, 9), s0: 8, s1: 34, c0: [0.72, 0.62, 0.46, 0.4], c1: [0.75, 0.66, 0.5, 0], fadeIn: 0.6 }); } } },
    { key: 'train', cat: '山區', name: '森林小火車', hint: '基地西南方的森林裡有一圈鐵軌，紅色的蒸汽火車頭一直在繞', pts: [200, 15], x: RL.x, z: RL.z, r: 1400, alt: 900, far: 14000,
      say: ['森林空地上有一圈鐵軌，紅色的蒸汽小火車拉著三節車廂繞圈圈', 'ok'], snd: 'whistle',
      draw(R, s, t) { const y = ground(RL.x, RL.z); O(R, 'eg_track', RL.x, y, RL.z); const near = hd(R.cam.pos, RL.x, RL.z) < 900;
        for (let i = 0; i < 4; i++) { const c = car(i, t); c.p.y = y + 0.43; R.drawObject(i ? 'eg_coach' : 'eg_loco', hq(c.h), c.p, 1, i === 2 ? [1.25, 0.9, 0.55] : undefined);
          if (near && i) for (const k of [-1, 1]) R.drawObject('sec_kid' + (1 + ((Math.floor(t * 3) + i + k) & 1)), hq(c.h + k * 1.57), hq(c.h).rotate(V(k * 0.35, 1.9, k * 0.8 * i - 0.6)).add(c.p), 0.9, undefined, 0); } },
      tick(w, P, s, d, rel) {
        const y = ground(RL.x, RL.z), c = car(0, w.time), top = hq(c.h).rotate(V(0, 3.9, -3.0)).add(c.p); top.y += y;
        if (d < 5000) w.fx.spawn({ p: top, v: V(rand(-0.6, 0.6), rand(3.5, 5), rand(-0.6, 0.6)), life: rand(2.5, 4), s0: 0.8, s1: 4.6, c0: [0.96, 0.96, 0.96, 0.42], c1: [1, 1, 1, 0], drag: 0.5 });
        if (d < 520 && rel < 260 && cool(s, 'toot', w, 22)) { w.sound('whistle', { pos: top.clone() }); w.msg('司機拉了三聲汽笛，車廂裡的小朋友全部擠到同一邊對你揮手', 'ok', 5); }
      } },
    { key: 'dome', cat: '山區', name: '山頂天文台', hint: '基地正南方偏東的高山山頂，有一顆白色的圓頂；夜裡會有一道黃色的光射向天空', pts: [200, 15], x: DM.x, z: DM.z, r: 1600, alt: 1300, far: 34000,
      say: ['山頂上有一座天文台，白色的圓頂慢慢地轉', 'ok'], then: ['門口的告示牌：「夜間觀測中，路過的飛行員請戴夜視鏡——代號 NVG」', 'dim'],
      draw(R, s, t) { const y = ground(DM.x, DM.z); O(R, 'eg_obs', DM.x, y, DM.z, 0.8); R.drawObject('eg_obs_d', hq(0.8 + t * 0.02), V(DM.x, y + 7.2, DM.z), 1); if (R.drawGlow && dark() > 0.3) R.drawGlow('eg_laser', I0, V(DM.x, y + 13, DM.z), 1, 1, 1, [1, 0.8, 0.4], 0.9 * dark()); },
      tick(w, P, s, d, rel) { if (dark() > 0.3 && d < 70 && rel > 25 && once(w, 'laser', '你穿過了那道黃色的雷射光！無線電傳來哀號：「我三個小時的曝光——！！」', 'warn')) later(w, 5, () => w.msg('天文學家：「……算了。至少幫我看看那顆星旁邊有沒有東西在動。」', 'dim', 5)); } },
    { key: 'laser', cat: '山區', name: '天文學家的哀號', hint: '晚上的天文台會朝天空射出一道雷射光。千萬不要飛過去', pts: [300, 30] },
    { key: 'dive', cat: '天空', name: '跳傘俱樂部', hint: '基地西南邊不遠的田野上空，一串彩色的降落傘繞著圈往下飄', pts: [150, 10], x: DZ.x, z: DZ.z, r: 0, far: 7000,
      draw(R, s, t) { const c = R.cam.pos; for (let i = 0; i < DIVE; i++) { const p = jumper(i, t), q = hq(i * 0.785 + t * 0.045 + 1.57, 0, 0.12 * Math.sin(t * 0.9 + i)); R.drawObject('chute', q, p, 1, [[1, 1, 1], [0.5, 0.8, 1.5], [1.2, 1.2, 0.4], [0.6, 1.3, 0.7]][i % 4]); if (p.dist(c) < 1600) R.drawObject('chute_man', q, p, 1); } },
      tick(w, P, s, d) {
        if (d > 6000) return; let near = 1e9, np = null;
        for (let i = 0; i < DIVE; i++) { const p = jumper(i, w.time), dd = P.pos.dist(p); if (dd < near) { near = dd; np = p; } if (i < 3 && d < 4500) w.fx.spawn({ p: V(p.x, p.y - 1.2, p.z), v: V(rand(-0.4, 0.4), rand(0.5, 1.5), rand(-0.4, 0.4)), life: rand(4, 6), s0: 0.7, s1: 3.2, c0: [...SMK[i], 0.45], c1: [...SMK[i], 0], drag: 0.6 }); }
        if (near < 900 && once(w, 'dive', '一串彩色的降落傘繞著圈往下飄——是跳傘俱樂部，腳上還拉著彩煙', 'ok')) later(w, 5.5, () => w.msg('教練的安全帽上綁著一台老攝影機，側面貼著一張貼紙：VHS', 'dim', 6));
        if (near < 110 && P.data.V > 70 && cool(s, 'bz', w, 9)) { w.msg('跳傘教練：「欸欸欸——！！」傘被你的尾流吹得亂晃', 'warn', 4); w.sound('scream', { pos: np }); }
      } },
    { key: 'pigs', cat: '天空', name: '豬在天上飛', hint: '基地東北方農場的上空，有一隊粉紅色的東西排成人字形', pts: [250, 20], x: PIG.x, z: PIG.z, r: 0, far: 6000,
      draw(R, s, t) { for (let i = 0; i < 5; i++) { const o = pig(i, t, s), q = hq(o.h, 0.08, o.roll); R.drawObject('eg_pig', q, o.p, 2.2); R.drawObject('eg_pigw' + ((Math.floor(t * 9 + i * 1.3)) & 1), q, o.p, 2.2); } },
      tick(w, P, s, d) {
        if (d > 3500) return; let near = 1e9, np = null; for (let i = 0; i < 5; i++) { const o = pig(i, w.time, s), dd = P.pos.dist(o.p); if (dd < near) { near = dd; np = o.p; } }
        if (near < 650 && once(w, 'pigs', '農場上空有一隊粉紅色的……豬？牠們長了小翅膀，排成人字形在飛', 'alert')) { w.sound('oink', { pos: np }); later(w, 5.5, () => w.msg('農場主人：「不要問。我也不知道。牠們吃了隔壁麥田圈長出來的東西。」', 'dim', 6)); }
        if (near < 95 && P.data.V > 60 && cool(s, 'sc', w, 14)) { s.scat = w.time; w.sound('oink', { pos: np }); w.msg('豬隊長：「齁——！！」（翻譯：會不會飛啊）隊形整個散開', 'warn', 4); }
      } },
    { key: 'squid', cat: '海上', name: '夜釣小卷的漁火', hint: '基地北邊的海面上有一隊漁船；晚上去，整片海都是綠的', pts: [200, 15], x: SQ.x, z: SQ.z, r: 0, far: 10000,
      draw(R, s, t) { for (let i = 0; i < BOATS.length; i++) { const b = boat(i, t); R.drawObject('eg_boat', hq(b.h, b.pitch, b.roll), b.p, 1); } },
      tick(w, P, s, d, rel) {
        const nt = dark() > 0.3;
        if (d < 1700 && rel < 1100) once(w, 'squid', nt ? '海面上一整片綠光——是夜釣小卷的船隊，集魚燈把海水照得像翡翠' : '一隊漁船在海上作業，漁夫舉起一尾很大的魚給你看（晚上來的話，燈會全部打開）', 'ok');
        if (nt && d < 600 && rel < 130 && cool(s, 'low', w, 40)) { w.msg('船長：「飛那麼低，小卷都被你嚇跑了啦！」……然後丟了一包現燙小卷上來', 'ok', 6); heal(P, 10); w.sound('pickup'); }
      } }
  );

  function lantern(i, t, y) { const T = 330, u = ((t + i * 11.0) % T) / T; return V(LAN.x + (hash(i) - 0.5) * 260 + 60 * u * Math.sin(i + t * 0.05) + 220 * u, y + 3 + 1050 * u, LAN.z + (hash(i, 2) - 0.5) * 260 + 60 * u * Math.cos(i * 2 + t * 0.04) + 70 * u); }
  let potP = null;
  function pot() { if (potP) return potP; const nx = Math.cos(RBW.a), nz = -Math.sin(RBW.a), r = 94 * RBW.k; let b = null; for (const s of [1, -1]) { const x = RBW.x + nx * r * s, z = RBW.z + nz * r * s, h = TR.height(x, z); if (!b || h > b[1]) b = [V(x, Math.max(0, h), z), h]; } return (potP = b[0]); }

  /* ================= 動態事件與特技 ================= */
  const STUNTS = [
    { key: 'dolphin', cat: '海上', name: '海豚護航', hint: '貼著海面飛（低於 25 公尺）撐個幾秒，會有朋友來', pts: [250, 20] },
    { key: 'paper', cat: '天空', name: '小朋友的紙飛機', hint: '任務中偶爾會出現在你前方，陪它飛一段', pts: [250, 25] },
    { key: 'space', cat: '天空', name: '太空邊緣', hint: '一直往上飛，飛過 15,500 公尺', pts: [350, 30] },
    { key: 'mole', cat: '陸地', name: '地下塔台', hint: '平安降落在基地後，在跑道上停一下', pts: [200, 20] },
    { key: 'buzz', cat: '特技', name: '塔台的咖啡', hint: '高速貼著基地塔台飛過去', pts: [150, 15] },
    { key: 'boom', cat: '特技', name: '玻璃全破了', hint: '在基地正上方低空突破音速', pts: [150, 15] },
    { key: 'roll', cat: '特技', name: '暈機袋', hint: '連續橫滾五圈不要停（操控方式要用標準或進階）', pts: [150, 15] },
    { key: 'loop', cat: '特技', name: '完美筋斗', hint: '拉桿、再拉桿，直到又看見地平線', pts: [150, 15] },
    { key: 'invert', cat: '特技', name: '顛倒的世界', hint: '倒著飛 15 秒（操控方式要用進階）', pts: [150, 15] },
    { key: 'angel', cat: '特技', name: '天使之翼', hint: '短時間內連續丟出一大把熱焰彈', pts: [150, 15] },
    { key: 'greet', cat: '特技', name: '倒掛打招呼', hint: '倒飛到敵機正上方，靠近一點跟他打招呼（操控方式要用標準或進階）', pts: [400, 60] },
    { key: 'sun', cat: '特技', name: '伊卡洛斯', hint: '高空中一直朝著太陽飛', pts: [150, 15] },
    { key: 'gcas', cat: '特技', name: '電腦救了你一命', hint: '朝著地面俯衝，然後……什麼都不要做（要開著「自動防撞地」）', pts: [150, 10] },
    { key: 'knife', cat: '特技', name: '刀鋒飛行', hint: '機翼立成 90 度，側著飛 8 秒（簡易操控做不到，請到暫停選單改成標準或進階）', pts: [150, 15] },
    { key: 'lawn', cat: '特技', name: '割草機', hint: '在陸地上空離地 20 公尺以內，高速飛 10 秒（機場不算）', pts: [250, 25] },
    { key: 'vert', cat: '特技', name: '火箭人', hint: '機頭朝正上方，垂直爬升 8 秒', pts: [150, 15] },
    { key: 'mach2', cat: '特技', name: '兩倍音速俱樂部', hint: '高空、後燃器全開，再稍微俯衝一下，衝過 2 馬赫', pts: [300, 30] },
    { key: 'dead', cat: '特技', name: '滑翔回家', hint: '油門收到底不要再碰，滑翔 40 秒以上，然後平安落地', pts: [300, 30] },
    { key: 'tng', cat: '特技', name: '連續起降', hint: '同一趟飛行，在基地跑道上落地再起飛，連續三次', pts: [250, 25] },
    { key: 'aurora', cat: '天空', name: '極光', hint: '夜晚往北飛到三千公尺以上，看看北方的天空', pts: [250, 20] },
    { key: 'wish', cat: '天空', name: '對流星許願', hint: '夜晚的高空偶爾有流星劃過；看到的瞬間丟一顆熱焰彈', pts: [300, 30] },
    { key: 'xmas', cat: '節慶', name: '基地的聖誕樹', hint: '12 月的基地停機坪旁（或收到雪怪的訊息後）', pts: [200, 20] },
    { key: 'fest', cat: '節慶', name: '煙火大會', hint: '聖誕、跨年、農曆新年或國慶，在基地上空；或呼叫 FIREWORK', pts: [200, 20] },
    { key: 'code', cat: '節慶', name: '神秘頻率', hint: '彩蛋裡藏著英文代號，輸入到下面的無線電', pts: [150, 0] }
  ];
  const LIST = A2.concat(STUNTS), BY = {}; for (const e of LIST) BY[e.key] = e;

  function stunts(w, P, st, dt, q) {
    const s = st.stunt, up = P.q.up(), fw = P.q.forward(), A = FL.terrain.AIRPORT, say = (k, t, kd = 'ok') => once(w, k, t, kd);
    if (s.pq) { const r = s.pq.conj().mul(P.q), sg = r.w < 0 ? -2 : 2, wx = r.x * sg, wz = r.z * sg; // 本體座標角增量：俯仰、滾轉
      if (Math.abs(wz) > 0.045) { if (Math.sign(wz) !== Math.sign(s.roll)) s.roll = 0; s.roll += wz; } else s.roll *= 0.72; if (Math.abs(s.roll) > TAU * 5) { s.roll = 0; if (say('roll', '五圈！請自行取用前方椅背的暈機袋')) w.shake = Math.max(w.shake || 0, 0.5); }
      if (wx > 0.012 && Math.abs(wz) < 0.09) s.loop += wx; else s.loop = Math.max(0, s.loop - 0.12); if (s.loop > TAU * 0.97) { s.loop = 0; say('loop', '完美的筋斗！地面的人都在拍手'); }
    } s.pq = P.q.clone();
    s.inv = up.y < -0.75 && !P.onGround ? s.inv + dt : 0; if (s.inv > 15) say('invert', '你已經倒著飛了 15 秒。血液：「我們要去哪裡？」');
    const tw = Math.hypot(P.pos.x - 300, P.pos.y - (A.elev + 32), P.pos.z - 230); if (tw < 95 && P.data.V > 150 && say('buzz', '塔台：「……我的咖啡！！！」', 'warn')) later(w, 4, () => w.msg('塔台：「請到塔台報到，並帶一杯新的拿鐵。」', 'dim', 5));
    if (P.data.mach > 1.02 && P.pos.y - A.elev < 280 && Math.hypot(P.pos.x - 380, P.pos.z) < 900 && say('boom', '轟！！！基地所有的窗戶都破了', 'alert')) { w.sound('boom', { pos: P.pos.clone() }); later(w, 5, () => w.msg('後勤官：「帳單會寄到你的信箱。」', 'dim', 5)); }
    if (s.flares !== null && P.flares < s.flares) for (let i = P.flares; i < s.flares; i++) s.fl.push(w.time); s.flares = P.flares; while (s.fl.length && w.time - s.fl[0] > 7) s.fl.shift(); if (s.fl.length >= 15) { s.fl.length = 0; if (say('angel', '熱焰彈在你身後展開成一對巨大的翅膀……好美')) for (let i = 0; i < 90; i++) { const u = i / 90, e = i % 2 ? 1 : -1, r = P.q.right(); w.fx.spawn({ p: P.pos.clone().addScaled(fw, -30 - u * 40), v: P.vel.clone().scale(0.6).addScaled(r, e * (10 + 55 * u)).addScaled(up, 34 * Math.sin(u * 2.6) - 8), life: rand(4, 7), s0: 3, s1: 14, c0: [1, 0.96, 0.86, 0.8], c1: [1, 1, 1, 0], drag: 0.8, important: true }); } }
    s.sun = P.pos.y > 7000 && fw.dot(FL.weather.WEATHER.sunDir) > 0.985 ? s.sun + dt : 0; if (s.sun > 6) say('sun', '伊卡洛斯，別飛得離太陽太近……（座艙溫度 +3°C）', 'warn');
    if (up.y < -0.5) for (const a of w.aircraft) if (a !== P && a.alive && a.side !== P.side && !a.isBoss && a.pos.dist(P.pos) < 70 && P.pos.y > a.pos.y + 3) { if (say('greet', '你倒掛在敵機座艙正上方，對他比了一個手勢。他也比了一個')) w.sound('lock'); break; }
    // 貼海飛行 → 海豚
    const sea = TR.height(P.pos.x, P.pos.z) < -3; s.skim = sea && P.pos.y < 26 && P.data.V > 70 ? s.skim + dt : Math.max(0, s.skim - dt * 2); if (s.skim > 4.5 && !(st.ev.dol && w.time - st.ev.dol < 26)) { st.ev.dol = w.time; s.skim = 0; w.msg('有海豚！牠們跟在你兩側一起跳', 'ok', 5); w.sound('dolphin'); if (!st.said.dolphin) found(w, 'dolphin'); }
    // 太空邊緣
    if (P.pos.y > 15500 && !st.ev.sp) { st.ev.sp = w.time; w.msg('高度 51,000 呎。天空變成深藍色……咦，有人在外面揮手？', 'alert', 6); later(w, 7, () => w.msg('太空人：「嗨！你飛錯層了。」', 'ok', 5)); if (!st.said.space) found(w, 'space'); }
    // 地鼠塔台
    s.st = P.onGround && !P.isJetpack && P.data.gs < 3 && Math.abs(P.pos.x) < 700 && Math.abs(P.pos.z) < 2000 && w.time > 25 ? (s.st || 0) + dt : 0; if (s.st > 3.5 && !st.ev.mole) { const r = P.q.right(), f = P.q.forward(); const p = P.pos.clone().addScaled(f, 15).addScaled(r, -7); p.y = ground(p.x, p.z); st.ev.mole = { t: w.time, p, h: Math.atan2(P.pos.x - p.x, -(P.pos.z - p.z)) }; w.msg('跑道旁的土堆冒出一隻戴護目鏡的地鼠：「地下塔台呼叫，你停在我家屋頂上。」', 'ok', 7); w.sound('squeak'); if (!st.said.mole) found(w, 'mole'); }
    // 紙飛機
    const ev = st.ev; if (!ev.paper) { ev.paperT -= dt; if (ev.paperT <= 0 && !P.onGround && P.pos.y > 500 && !P.isJetpack) { const h = Math.atan2(fw.x, -fw.z), v = clamp(P.data.V * 0.62, 25, 150); ev.paper = { t: w.time, p: P.pos.clone().add(V(Math.sin(h) * 1100, 60, -Math.cos(h) * 1100)), h, v, near: 0 }; w.msg('前方有個白白的東西在滑翔……是一架超大的紙飛機？', 'info', 5); } }
    else { const p = paperAt(ev.paper, w.time), d = P.pos.dist(p); if (d < 340) { ev.paper.near += dt; if (ev.paper.near > 2.2 && !ev.paper.ok) { ev.paper.ok = 1; w.msg('機翼上用蠟筆寫著：「謝謝你陪我飛　— 小宇，七歲」', 'ok', 7); if (!st.said.paper) found(w, 'paper'); } } if (w.time - ev.paper.t > 90 || d > 9000) { ev.paper = null; ev.paperT = rand(200, 360); } }
    // ----- 第三批特技 -----
    const d = P.data, air = !P.onGround, dt2 = dt;
    if (w.gcasSaves && !st.said.gcas && !st.ev.gc) { st.ev.gc = 1; later(w, 4, () => once(w, 'gcas', '自動防撞地系統：「不客氣。」（電腦剛剛救了你一命）', 'ok')); }
    s.knife = air && Math.abs(up.y) < 0.21 && Math.abs(fw.y) < 0.4 && d.V > 80 ? (s.knife || 0) + dt2 : 0; if (s.knife > 8) say('knife', '側著飛了 8 秒！升力全靠機身和方向舵……還有一點信念');
    const land = TR.height(P.pos.x, P.pos.z) > 2 && Math.hypot(P.pos.x, P.pos.z) > 3200;
    s.lawn = air && land && d.agl < 20 && d.V > 77 && P.gearPos < 0.5 ? (s.lawn || 0) + dt2 : Math.max(0, (s.lawn || 0) - dt2 * 3); if (s.lawn > 10) { s.lawn = 0; say('lawn', '離地不到 20 公尺飛了 10 秒！後面的草被你剪得整整齊齊'); }
    s.vert = air && fw.y > 0.985 && d.V > 60 ? (s.vert || 0) + dt2 : 0; if (s.vert > 8) say('vert', '垂直爬升 8 秒！高度表轉得像電風扇');
    if (d.mach > 2 && say('mach2', '2 馬赫！！歡迎加入兩倍音速俱樂部——現在每秒鐘飛過六座足球場', 'ok')) w.shake = Math.max(w.shake || 0, 0.4);
    // 滑翔回家：油門收到底的時間（落地時結算）；連續起降：跑道上落地又起飛
    s.idle = P.ctl.throttle < 0.03 ? (air ? (s.idle || 0) + dt2 : s.idle || 0) : 0;
    if (s.wasAir && !air && P.alive && !P.crashed && !P.isJetpack) { if (s.idle > 40) say('dead', '沒有動力、一路滑翔回來，還落得這麼漂亮。地勤全部站起來鼓掌'); s.tgT = TR.onRunway(P.pos.x, P.pos.z) ? w.time : 0; }
    if (!s.wasAir && air && s.tgT && w.time - s.tgT < 45) { s.tgN = (s.tgN || 0) + 1; s.tgT = 0; if (s.tgN === 1) w.msg('連續起降 1 / 3', 'dim', 2.5); else if (s.tgN === 2) w.msg('連續起降 2 / 3', 'dim', 2.5); else if (s.tgN >= 3) say('tng', '連續起降三次！塔台：「你是來考執照的嗎？」'); }
    s.wasAir = air;
    void q;
  }
  // 夜空：極光與流星（只有夜晚）
  function nightSky(w, P, st, dt) {
    const nt = dark(), ev = st.ev, s = st.stunt; if (nt < 0.5 || P.onGround) { s.aur = 0; return; }
    const fw = P.q.forward();
    s.aur = P.pos.y > 3000 && fw.z < -0.8 && Math.abs(fw.y) < 0.4 ? (s.aur || 0) + dt : 0;
    if (s.aur > 5) once(w, 'aurora', '北方的夜空掛著一整片綠色的光幕，慢慢地飄動……是極光', 'ok');
    // 流星：從機頭前上方劃過；五秒內丟熱焰彈就是許願
    ev.metT = (ev.metT === undefined ? rand(15, 30) : ev.metT) - dt;
    if (ev.metT <= 0 && P.pos.y > 1500) {
      ev.metT = rand(22, 48); ev.met = w.time; ev.metF = P.flares;
      const h = Math.atan2(fw.x, -fw.z) + rand(-0.5, 0.5), e = rand(-1, 1) < 0 ? -1 : 1, p = P.pos.clone().add(V(Math.sin(h) * 9000, rand(2600, 4200), -Math.cos(h) * 9000));
      const v = V(Math.cos(h) * e * rand(1500, 2300), -rand(500, 900), Math.sin(h) * e * rand(1500, 2300));
      for (let i = 0; i < 14; i++) w.fx.spawn({ p: p.clone().addScaled(v, -i * 0.012), v: v.clone(), life: 1.5 - i * 0.07, s0: 26 - i * 1.5, s1: 3, c0: [1, 1, 0.92, 1 - i * 0.05], c1: [0.6, 0.8, 1, 0], add: true, streak: 0.16, important: true });
    }
    if (ev.met && w.time - ev.met < 5 && P.flares < ev.metF) { ev.met = 0; if (once(w, 'wish', '你對著流星丟了一顆熱焰彈許願。願望是什麼？——不能說，說了就不靈了', 'ok')) later(w, 6, () => w.msg('（塔台偷偷記下來：「希望下次落地不要彈三下」）', 'dim', 5)); }
  }
  const paperAt = (o, t) => { const u = t - o.t; return V(o.p.x + Math.sin(o.h) * o.v * u + 26 * Math.sin(u * 0.5) * Math.cos(o.h), o.p.y + 14 * Math.sin(u * 0.8), o.p.z - Math.cos(o.h) * o.v * u + 26 * Math.sin(u * 0.5) * Math.sin(o.h)); };

  /* ================= 節慶 ================= */
  const LNY = ['2027-02-06', '2028-01-26', '2029-02-13', '2030-02-03', '2031-01-23'];
  function festival(now = new Date()) {
    const m = now.getMonth() + 1, d = now.getDate(), k = m * 100 + d;
    if (k >= 1224 && k <= 1226) return 'xmas'; if (k === 1231 || k === 101) return 'newyear'; if (k === 1010) return 'national';
    for (const s of LNY) { const a = new Date(s + 'T00:00:00'), x = (now - a) / 864e5; if (x >= -1 && x < 6) return 'lunar'; }
    return null;
  }
  const FEST = { xmas: '聖誕快樂！基地正在放煙火', newyear: '新年快樂！基地正在放跨年煙火', national: '國慶煙火開始了！', lunar: '恭喜發財！基地在放開春煙火' };
  const decor = () => new Date().getMonth() === 11 || mode('xmas');
  function festUpdate(w, P, st, dt) {
    const f = mode('firework') ? 'newyear' : festival(), d = hd(P.pos, 300, 0);
    if (f && d < 14000) { st.fwT -= dt; if (st.fwT <= 0) { st.fwT = rand(16, 26); show(w, -420, 420, -200, 7, 0.55, 260); if (d < 9000 && !st.said.fest) { w.msg(FEST[f], 'ok', 6); found(w, 'fest', true); } } }
    if (decor() && d < 1400 && P.pos.y < 700 && w.time > 3 && !st.said.xmas) { w.msg('停機坪旁立起了一棵好大的聖誕樹，雪人戴著飛行員的圍巾', 'ok', 6); found(w, 'xmas'); }
  }

  /* ================= 塔台閒聊 ================= */
  const CHAT = ['塔台：西北外海的風場今天滿載發電。拜託不要有人從葉片中間飛過去', '漁業電台：今晚小卷很多，船都出海了，燈一開整片海都是綠的', '塔台：跳傘俱樂部今天有活動，基地西南邊低空請留意', '民航機：塔台，我們在兩萬呎看到……鯨魚？——塔台：請再說一次？', '塔台：山頂天文台來電抗議，說昨晚有人飛過他們的雷射', '森林鐵路站長：今天 7 號蒸汽機車照常行駛，歡迎從上面看', '塔台：東北邊的農場說他們的豬又不見了。又', '鑽油平台：路過的飛行員，我們的咖啡很濃，直升機坪隨時開放', '氣象官：今晚太陽風很強，北邊的天空可能會有東西', '塔台：今天的便當是排骨飯，先搶先贏', '塔台：提醒各位，機庫裡禁止養羊', '地勤：是誰把我的扳手拿去當書籤？', '塔台：請勿對海鷗按喇叭，牠們會記仇', '氣象官：降雨機率百分之五十。會下，或不會下', '地勤：你的左輪有一片口香糖，我先幫你保密', '塔台：如果你看到一隻穿靴子的貓，請忽略牠', '後勤：熱焰彈一顆很貴，不要拿來烤香腸', '塔台：有人在 3 號機庫養了一窩小貓，起飛請輕聲', '雷達站：我剛剛看到一個很大的橘色目標……應該是夕陽。應該', '塔台：失物招領——一隻左腳的藍白拖', '地勤：引擎聲音怪怪的？沒關係，把收音機開大聲一點', '塔台：西邊海面有鴨子出沒，體型……不好形容', '廚房：珍珠煮好了，要的人舉手', '塔台：誰在頻道裡哼歌？……再大聲一點', '氣象官：東邊有彩虹，請勿撞擊', '雷達站：南邊盆地有緩慢移動的大型目標，時速三公里。大概是乳牛', '塔台：機場的狗狗說你飛得很好', '地勤：我把油加滿了，順便幫你擦了玻璃', '塔台：請問有人看到我的橡皮擦嗎', '後勤：有人用我的影印機印了一架紙飛機', '塔台：提醒，雲不能吃', '燈塔：今晚的光有點亮，因為我換了新燈泡', '塔台：飛行員，你的安全帶夾到外套了', '地勤：你那架飛機的名字我取好了，叫小花', '塔台：本日幸運數字是 36，本日幸運跑道也是', '氣象官：我養的青蛙說今天會放晴', '塔台：不要再問外星人的事了，那是氣象站'];
  function chatter(w, P, st, dt) {
    st.chatT -= dt; if (st.chatT > 0) return; st.chatT = rand(75, 140);
    if (P.onGround && w.time < 20 || w.over || w.missiles.some(m => m.alive && m.target === P) || w.aircraft.some(a => a.alive && a.side !== P.side && a.pos.dist(P.pos) < 9000)) { st.chatT = 25; return; }
    let i; do i = Math.floor(Math.random() * CHAT.length); while (i === st.lastChat); st.lastChat = i; w.msg('📻 ' + CHAT[i], 'dim', 6);
  }

  /* ================= 神秘頻率（代碼） ================= */
  const CODES = {
    gold: ['黃金塗裝', '你的飛機變成閃亮的黃金色'], duck: ['小鴨飛彈', '飛彈全部換成黃色小鴨'], noir: ['黑白電影', '回到 1940 年代的銀幕'], pixel: ['像素模式', 'T-1953 眼中的世界'],
    rainbow: ['彩虹尾跡', '飛到哪裡，彩虹畫到哪裡'], giant: ['巨大化', '敵機變成三倍大（也比較好打）'], mini: ['迷你化', '你的飛機縮成玩具大小'], firework: ['煙火大會', '基地上空一直放煙火'], xmas: ['聖誕佈置', '聖誕樹、雪人和下雪'], disco: ['迪斯可', '整個世界慢慢換顏色……這個沒有提示，你怎麼知道的？'],
    sepia: ['老照片', '飛機墳場的顏色：一切都泛黃了'], nvg: ['夜視鏡', '夜裡看得一清二楚（白天戴會很刺眼）'], vhs: ['錄影帶', '跳傘教練那台老攝影機拍出來的畫面']
  };
  const CK = 'flylily-codes';
  let modes = {}; try { modes = JSON.parse(localStorage.getItem(CK) || '{}') || {}; } catch (e) { modes = {}; }
  const mode = (k) => !!modes[k], saveModes = () => { try { localStorage.setItem(CK, JSON.stringify(modes)); } catch (e) { /* 無痕模式 */ } };
  function setMode(k, on) { modes['k_' + k] = 1; modes[k] = on ? 1 : 0; saveModes(); if (FL.wonders.onMode) FL.wonders.onMode(k, on); }
  // 回傳訊息；沒有這個代碼時回傳 null
  function enter(text) {
    const k = String(text || '').trim().toLowerCase().replace(/[^a-z]/g, ''); if (!k) return null;
    if (k === 'ufo' || k === 'hero') { FL.eggs.setMode(k, !FL.eggs.mode(k)); return { k, on: FL.eggs.mode(k), name: k === 'ufo' ? 'UFO 模式' : '噴射阿伯模式', text: '下次起飛生效' }; }
    if (!CODES[k]) return null;
    const on = !mode(k); setMode(k, on); if (FL.hangar && !FL.hangar.data.found.code) { FL.hangar.discover('code'); FL.hangar.grant(150); } return { k, on, name: CODES[k][0], text: CODES[k][1] };
  }
  const known = () => Object.keys(CODES).filter(k => modes['k_' + k]);

  /* ================= 每步更新 ================= */
  const RBC = [[1, 0.16, 0.16], [1, 0.52, 0.08], [1, 0.90, 0.16], [0.22, 0.85, 0.30], [0.18, 0.58, 1], [0.34, 0.30, 1], [0.72, 0.26, 0.95]];
  function update(w, dt) {
    const st = state(w), P = w.player; st.t += dt; st.acc += dt;
    for (let i = st.msgs.length - 1; i >= 0; i--) { const m = st.msgs[i]; m.t -= dt; if (m.t <= 0) { st.msgs.splice(i, 1); m.fn(); } }
    for (let i = st.fw.length - 1; i >= 0; i--) { const f = st.fw[i]; f.t -= dt; if (!f.up && f.t < 1.5) { f.up = 1; if (f.t > 0.3) shell(w, f.p, f.t); } if (f.t <= 0) { st.fw.splice(i, 1); firework(w, f.p, f.k || 1.9); } }
    if (st.acc < 0.1) return; const h = st.acc; st.acc = 0;
    // 鑽油平台的直升機坪：和航艦甲板一樣可以站上去
    if (!st.deck && TR.decks) { st.deck = { deckY: PAD.y, onDeck: (x, z) => (x - PAD.x) * (x - PAD.x) + (z - PAD.z) * (z - PAD.z) < PADL.padR * PADL.padR }; TR.decks.push(st.deck); }
    if (!P || !P.alive) { st.stunt.prev = null; st.stunt.pq = null; return; }
    const q = st.stunt.prev;
    for (const e of A2) {
      if (e.x === undefined) continue; const s = st.s[e.key] || (st.s[e.key] = {}), d = hd(P.pos, e.x, e.z);
      if (d > 9000 && e.key !== 'ghost') continue; const g = e.gy === undefined ? (e.gy = Math.max(0, TR.height(e.x, e.z))) : e.gy, rel = P.pos.y - g;
      if (e.r && !st.said[e.key] && d < e.r && rel < e.alt) { w.msg(e.say[0], e.say[1], 6); if (e.snd) w.sound(e.snd, { pos: V(e.x, g + 20, e.z) }); found(w, e.key); if (e.then) later(w, 5.5, () => w.msg(e.then[0], e.then[1], 6)); }
      if (e.tick) e.tick(w, P, s, d, rel, q);
    }
    stunts(w, P, st, h, q); nightSky(w, P, st, h); festUpdate(w, P, st, h); chatter(w, P, st, h);
    if ((mode('rainbow') || st.rbT > w.time) && q) { // 彩虹尾跡：每步接一段七色線段
      const d = Vec3.sub(P.pos, q), L = d.len(); st.rbP = P.pos.clone();
      if (L > 3 && L < 90) { d.scale(1 / L); const r = P.q.right(), k = mode('mini') ? 0.4 : 1; for (let i = 0; i < 7; i++) w.fx.spawn({ p: P.pos.clone().addScaled(d, -7 * k).addScaled(r, (i - 3) * 0.62 * k), life: 8, s0: 0.52 * k, s1: 1.5, c0: [...RBC[i], 0.85], c1: [...RBC[i], 0], dir: d.clone(), len: L * 1.25, important: true }); }
    }
    st.stunt.prev = P.pos.clone();
  }

  /* ================= 繪製 ================= */
  const idle = {};
  function draw(R, w, time) {
    const c = R.cam.pos, st = w ? state(w) : null, S0 = st ? st.s : idle;
    pools(R, w);
    for (const e of A2) { if (!e.draw || hd(c, e.x, e.z) > e.far) continue; const s = S0[e.key] || (S0[e.key] = {}); e.draw(R, s, time, w); }
    if (decor() && hd(c, 120, 60) < 9000) { const y = TR.AIRPORT.elev; O(R, 'eg_xmas', 118, y, 70); [[104, 84, 0.6], [131, 86, -0.7], [96, 60, 1.6], [140, 58, -1.8]].forEach(([x, z, h], i) => O(R, 'eg_snowman', x, y, z, h, 1 + 0.25 * (i % 2))); }
    // 極光：永遠掛在北方、接近視野盡頭的地方（跟著鏡頭走，像天空的一部分）；只有夜晚
    if (R.drawGlow && dark() > 0.5) { const D = Math.min(R.cam.far || 60000, 150000) * 0.8; for (let i = 0; i < 3; i++) R.drawGlow('eg_aurora', ry(0.22 * (i - 1) + 0.03 * Math.sin(time * 0.05 + i)), V(c.x + (i - 1) * 0.42 * D + 0.04 * D * Math.sin(time * 0.02 + i), c.y + D * (0.10 + i * 0.03), c.z - D * (0.96 - i * 0.07)), 1.25 * D, D * (0.22 + 0.045 * Math.sin(time * 0.07 + i * 2)), 0.8 * D, [1, 1, 1], 0.6 * dark() * (0.75 + 0.25 * Math.sin(time * 0.13 + i * 1.9))); }
    if (!st) return; const P = w.player, ev = st.ev;
    if (ev.paper) { const p = paperAt(ev.paper, time), u = time - ev.paper.t; R.drawObject('eg_paper', hq(ev.paper.h + 0.12 * Math.cos(u * 0.5), 0.05 * Math.sin(u * 0.8 + 1.5), 0.25 * Math.sin(u * 0.5)), p, 1.1); }
    if (ev.dol && P && time - ev.dol < 13) { const u = time - ev.dol, h = Math.atan2(P.vel.x, -P.vel.z), q0 = hq(h); for (let i = 0; i < 8; i++) { const side = i % 2 ? 1 : -1, k = (u * 0.55 + hash(i)) % 1, y = -1.4 + 5.2 * Math.sin(Math.PI * k) - (u < 1 ? 3 * (1 - u) : u > 11.5 ? 3 * (u - 11.5) : 0), o = q0.rotate(V(side * (13 + (i >> 1) * 5), 0, -16 + (i >> 1) * 7 - 12 * k)); R.drawObject('eg_dolphin', hq(h, (0.5 - k) * 1.7, 0), V(P.pos.x + o.x, y, P.pos.z + o.z), 2.1); } }
    if (ev.sp && P && time - ev.sp < 26) { const u = time - ev.sp, h = Math.atan2(P.vel.x, -P.vel.z), q0 = hq(h), at = (x, y, z) => q0.rotate(V(x, y, z)).add(P.pos); R.drawObject('eg_sat', hq(h + 0.7 + u * 0.05, 0.25, 0.3), at(26 + u * 1.2, 20 + u * 0.5, -95 + u * 1.5), 1.6); R.drawObject('eg_astro' + (Math.floor(time * 2.4) % 2), hq(h + Math.PI + 0.25 * Math.sin(u * 0.6), 0.1 * Math.sin(u), 0.18 * Math.sin(u * 0.7)), at(-5 + u * 0.8, 6 + u * 0.35, -34 - u * 1.2), 2.0); }
    if (ev.mole && time - ev.mole.t < 40) { const u = time - ev.mole.t, y = -2.3 * (1 - smooth(u / 0.6)) - 2.3 * smooth((u - 34) / 1.5); R.drawObject('eg_mole', hq(ev.mole.h, 0, 0.08 * Math.sin(time * 5)), V(ev.mole.p.x, ev.mole.p.y + y, ev.mole.p.z), 1.15); }
  }
  // 夜裡的地面光圈：停機坪、機庫口、樂園、農舍、燈塔小屋、發射台、秘密基地、營火、橋面
  function pools(R, w) {
    const nt = dark(), cam = R.cam.pos, near = (x, z, r) => hd(cam, x, z) < r; if (nt < 0.05 || !R.drawGlow) return;
    const G = (x, y, z, r, c, a) => R.drawGlow('glow_disc', I0, V(x, y + 0.45, z), r, 1, r, c, a * nt), A = TR.AIRPORT.elev, sod = [1, 0.84, 0.58];
    if (near(300, 0, 9000)) { for (const z of [-340, -190, -40, 110]) G(436, A, z, 62, sod, 0.34); for (const z of [-260, -20, 200]) G(234, A, z, 62, sod, 0.34); for (const z of [-300, -150]) G(464, A + 0.2, z, 34, [1, 0.90, 0.70], 0.55); G(384, A, 206, 58, [1, 0.82, 0.52], 0.32); if (decor()) G(118, A, 70, 30, [1, 0.62, 0.42], 0.6); }
    if (near(PK.x, PK.z, 14000)) { const y = ground(PK.x, PK.z) + 0.1; for (let i = 0; i < 6; i++) G(PK.x + 24, y + i * 0.02, PK.z - 24 + i * 12, 24, i % 2 ? [1, 0.45, 0.22] : [1, 0.72, 0.36], 0.42); for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; G(PK.x + Math.cos(a) * 108, y, PK.z + Math.sin(a) * 108, 20, [1, 0.88, 0.62], 0.5); } G(PK.x + 80, y, PK.z + 20, 24, [1, 0.55, 0.72], 0.6); G(PK.x - 20, y, PK.z + 70, 34, [1, 0.72, 0.42], 0.45); G(PK.x, y, PK.z - 70, 46, [0.75, 0.55, 1], 0.5); G(PK.x, y, PK.z + 150, 26, [1, 0.8, 0.4], 0.5); }
    if (near(LT.x, LT.z, 9000)) { const y = ground(LT.x, LT.z); G(LT.x - 14, y, LT.z - 26, 20, [1, 0.80, 0.50], 0.5); } if (near(FM.x, FM.z, 7000)) { const y = ground(FM.x, FM.z); G(FM.x + 6, y, FM.z - 31, 17, [1, 0.75, 0.42], 0.55); if (!(w && w.wonders && w.wonders.s.cow && w.wonders.s.cow.free)) G(FM.x + 14, y, FM.z + 28, 26, [0.45, 1, 0.72], 0.7); }
    if (near(RK.x, RK.z, 14000)) { const y = ground(RK.x, RK.z); G(RK.x, y + 3.4, RK.z, 60, [1, 0.96, 0.86], 0.6); G(RK.x, y, RK.z, 120, [1, 0.96, 0.86], 0.28); }
    const al = S.alien, cp = S.camp; if (near(al.x, al.z, 9000)) { const y = ground(al.x, al.z); for (const [x, z] of [[-44, -44], [44, -44], [44, 44], [-44, 44]]) G(al.x + x, y, al.z + z, 52, [1, 0.96, 0.84], 0.38); G(al.x - 4, y + 0.1, al.z - 26, 18, [0.5, 1, 0.7], 0.6); } if (near(cp.x, cp.z, 5000)) G(cp.x, ground(cp.x, cp.z), cp.z + 3, 17 + Math.random() * 0.8, [1, 0.55, 0.22], 0.75);
    if (near(BX, BZ, 6000)) for (let i = 0; i < 34; i++) { const x = -1010 + i * 61.2; G(BX + x, deck(x) - 0.2, BZ, 15, [1, 0.80, 0.50], 0.5); }
    if (near(SQ.x, SQ.z, 16000)) { const t = w ? w.time : 0; for (let i = 0; i < BOATS.length; i++) { const b = boat(i, t); G(b.p.x, 0, b.p.z, 95, [0.45, 1, 0.70], 0.55); } }
    if (near(RIG.x, RIG.z, 16000)) { G(RIG.x, 0, RIG.z, 120, [1, 0.72, 0.42], 0.30); G(PAD.x, PAD.y, PAD.z, 13, [0.75, 1, 0.8], 0.5); }
    if (near(RL.x, RL.z, 6000)) { const y = ground(RL.x, RL.z); G(RL.x + RR() + 4, y, RL.z, 26, [1, 0.80, 0.52], 0.55); }
    if (near(DM.x, DM.z, 6000)) G(DM.x + 12, ground(DM.x, DM.z), DM.z - 4, 14, [1, 0.5, 0.4], 0.35);
  }
  // 光點（加法粒子）
  function glow(parts, w, time, cam) {
    const near = (x, z, r) => hd(cam, x, z) < r, nt = dark();
    if (nt > 0.05) {   // 燈具本身的光暈（地面光圈在 pools()）
      const A = TR.AIRPORT.elev, H = (x, y, z, r, c, a) => pool(parts, x, y, z, r, c, a * nt);
      if (near(300, 0, 9000)) { for (const z of [-340, -190, -40, 110]) H(452, A + 17, z, 6, [1, 0.95, 0.85], 0.6); for (const z of [-260, -20, 200]) H(217, A + 17, z, 6, [1, 0.95, 0.85], 0.6); H(300, A + 32, 230, 12, [0.65, 1, 0.85], 0.24); if (Math.floor(time * 0.8) % 2) H(300, A + 41, 230, 5, [1, 0.2, 0.12], 0.8); }
      if (near(PK.x, PK.z, 14000)) { const y = ground(PK.x, PK.z); for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; H(PK.x + Math.cos(a) * 108, y + 5.3, PK.z + Math.sin(a) * 108, 4.2, [1, 0.88, 0.62], 0.5); } H(PK.x, y + 38, PK.z - 70, 36, [0.75, 0.55, 1], 0.10); }
      if (near(RK.x, RK.z, 14000)) { const y = ground(RK.x, RK.z); for (const [x, z] of [[-34, -34], [34, -34], [34, 34], [-34, 34]]) H(RK.x + x, y + 60, RK.z + z, 8, [1, 1, 0.92], 0.6); }
      const al = S.alien; if (near(al.x, al.z, 9000)) { const y = ground(al.x, al.z); for (const [x, z] of [[-70, -70], [70, -70], [70, 70], [-70, 70]]) H(al.x + x, y + 12.6, al.z + z, 5, [1, 1, 0.9], 0.65); }
      if (near(BX, BZ, 9000)) for (let i = 0; i < 34; i++) { const x = -1010 + i * 61.2; H(BX + x, deck(x) + 9, BZ, 6, [1, 0.80, 0.50], 0.42); }
    }
    if (near(PK.x, PK.z, 12000)) { const y = ground(PK.x, PK.z), K = data().PARK, a = time * 0.12, C = [[1, 0.4, 0.4], [1, 0.85, 0.35], [0.4, 0.8, 1]]; for (let i = 0; i < K.n; i++) { const b = a + i / K.n * TAU, c = C[(i + Math.floor(time * 2)) % 3]; lamp(parts, V(PK.x + K.wheel[0] + Math.cos(b) * K.R, y + K.wheel[1] + Math.sin(b) * K.R, PK.z + K.wheel[2] - 2.4), [...c, 0.9], 0.9, cam); } }
    if (near(BX, BZ, 22000) && Math.floor(time * 0.9) % 2) for (const x of [-520, 520]) for (const z of [-14.5, 14.5]) lamp(parts, V(BX + x, 190.5, BZ + z), [1, 0.15, 0.1, 1], 2.0, cam);
    if (near(LT.x, LT.z, 26000)) { const f = Math.pow(Math.max(0, Math.cos(-time * 0.55 - Math.atan2(cam.x - LT.x, cam.z - LT.z) + Math.PI)), 40) + Math.pow(Math.max(0, Math.cos(-time * 0.55 - Math.atan2(cam.x - LT.x, cam.z - LT.z))), 40); lamp(parts, V(LT.x - 14, ground(LT.x, LT.z) + 28.2, LT.z - 26), [1, 0.94, 0.72, 0.9], 3 + 26 * f, cam, 0.0016 + 0.006 * f); }
    if (near(RK.x, RK.z, 20000) && Math.floor(time * 1.4) % 2) lamp(parts, V(RK.x + 12, ground(RK.x, RK.z) + 86, RK.z), [1, 0.15, 0.1, 1], 1.8, cam);
    const st = w && w.wonders, pl = w && w.player, rb = st && st.s.robot;
    if (st && st.rbP && pl && pl.alive && (mode('rainbow') || st.rbT > w.time)) { // 最後一段到機尾之間，每格補上
      const d = Vec3.sub(pl.pos, st.rbP), L = d.len(); if (L > 0.3 && L < 60) { d.scale(1 / L); const r = pl.q.right(), k = mode('mini') ? 0.4 : 1; for (let i = 0; i < 7; i++) parts.push({ p: pl.pos.clone().addScaled(d, -7 * k).addScaled(r, (i - 3) * 0.62 * k), size: 0.52 * k, col: [...RBC[i], 0.85], dir: d, len: (L + 6.5) * 1.2 }); }
    } if (rb && rb.on && near(RB.x, RB.z, 9000) && Math.floor(time * 2.2) % 2) lamp(parts, V(RB.x, ground(RB.x, RB.z) + 47.8, RB.z), [1, 0.25, 0.12, 1], 2.4, cam);
    if (near(BAL.x, BAL.z, 9000)) for (let i = 0; i < BALLS.length; i++) if (Math.sin(time * 0.8 + i * 2.1) > 0.45) { const p = ballAt(i, time); lamp(parts, V(p.x, p.y + 5.6, p.z), [1, 0.62, 0.25, 0.9], 2.6, cam, 0.0008); }
    if (near(LAN.x, LAN.z, 7000)) { const y = ground(LAN.x, LAN.z); for (let i = 0; i < 30; i++) { const p = lantern(i, time, y); p.y += 3; lamp(parts, p, [1, 0.55, 0.18, 0.55], 5.5, cam, 0.0007); } }
    if (near(GHO.x, GHO.z, 9000)) { const s = st ? st.s.ghost || {} : {}, g = ghost(s, time); if (!s.sub) { const q = hq(g.h); for (const [x, y, z] of [[5.7, 17.8, 35.5], [-5.7, 17.8, 35.5], [0, 46, 0]]) lamp(parts, q.rotate(V(x, y, z)).add(g.p), [0.35, 1, 0.62, 0.8], 3.4 + Math.sin(time * 3) * 0.5, cam); } }
    if (decor() && near(118, 70, 6000)) lamp(parts, V(118, TR.AIRPORT.elev + 28.6, 70), [1, 0.86, 0.4, 0.9], 4 + Math.sin(time * 3), cam);
    // 第三批：風機與平台的航空障礙燈、火炬、漁火、車頭燈
    const blink = Math.floor(time * 0.9) % 2;
    if (blink && near(WND.x, WND.z, 24000)) for (let i = 0; i < 8; i++) { const p = turb(i); p.y = 100.4; lamp(parts, p, [1, 0.15, 0.1, 1], 2.2, cam); }
    if (near(RIG.x, RIG.z, 26000)) { lamp(parts, V(FLARE.x, FLARE.y + 2.5, FLARE.z), [1, 0.55, 0.16, 0.85], 6 + Math.random() * 2 + 5 * nt, cam, 0.0016); if (blink) lamp(parts, rigAt(9, 81.6, 5), [1, 0.15, 0.1, 1], 2.2, cam); }
    if (nt > 0.05) {
      if (near(SQ.x, SQ.z, 22000)) for (let i = 0; i < BOATS.length; i++) { const b = boat(i, time), q = hq(b.h); for (const z of [3, -2.5, -8]) lamp(parts, q.rotate(V(0, 5.6, z)).add(b.p), [0.62, 1, 0.78, 0.9 * nt], 5.5, cam, 0.0016); }
      if (near(RL.x, RL.z, 9000)) { const c = car(0, time), y = ground(RL.x, RL.z); lamp(parts, hq(c.h).rotate(V(0, 2.72, -3.8)).add(c.p).add(V(0, y + 0.43, 0)), [1, 0.9, 0.62, 0.9 * nt], 2.6, cam); for (const z of [-10, 10]) lamp(parts, V(RL.x + RR() + 2.1, y + 4.35, RL.z + z), [1, 0.86, 0.55, 0.8 * nt], 2.2, cam); }
      if (near(RIG.x, RIG.z, 12000)) for (const [x, z] of [[-30, -25], [30, -25], [30, 25], [-30, 25], [-23, -14]]) lamp(parts, rigAt(x, 33.5, z), [1, 0.95, 0.82, 0.7 * nt], 3.2, cam);
      if (blink && near(DM.x, DM.z, 20000)) lamp(parts, hq(0.8).rotate(V(20, 17.3, 5)).add(V(DM.x, ground(DM.x, DM.z), DM.z)), [1, 0.15, 0.1, 1], 1.8, cam);
    }
  }

  FL.wonders = { SITES: A2, STUNTS, LIST, CODES, update, draw, glow, state, mode, setMode, enter, known, festival, decor, firework, show, onMode: null,
    at: { turb, skw, car, jumper, pig, boat, rigAt, PAD, HUB, WND, RIG, SKW, DZ, SQ, PIG } };   // 會動的東西現在在哪（測試與截圖用）
})(window.FL);
