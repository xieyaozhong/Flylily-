'use strict';
/*
 * 觸控儀表板：按鍵、油門、搖桿、開火都做在座艙儀表板上
 *  - 版面先以「好按的螢幕尺寸」排好（直式 / 橫式各一套），cockpit.js 再反投影到儀表板平面 → 立體鍵帽與觸控區永遠重疊
 *  - 鏡頭平移：機頭對準點往上移（L.yb），下半部留給儀表板，抬頭顯示器前方不會有任何按鈕
 *  - 轉頭、看目標、外部視角、沒有座艙的機種：同樣的位置改成半透明浮動按鈕
 */
(function (FL) {
  const { clamp, DEG } = FL;
  const R = (x, y, w, h) => ({ x, y, w, h });
  const KT = 1.943844;

  /* ================= 按鍵：文字、英文小字、鍵帽色調 ================= */
  const KEYS = {
    KeyV: { t: '視角', e: 'VIEW' }, KeyG: { t: '起落架', e: 'GEAR' }, KeyB: { t: '減速板', e: 'SPD BRK' }, KeyZ: { t: '放大', e: 'ZOOM' },
    KeyL: { t: '看目標', e: 'PADLOCK' }, KeyX: { t: '瞄準鏡', e: 'SCOPE' }, KeyK: { t: '追擊', e: 'PURSUIT' }, KeyT: { t: '鎖定', e: 'LOCK', c: 'g' },
    Tab: { t: '武器', e: 'GUN' }, KeyC: { t: '熱焰', e: 'FLARE', c: 'a' }, KeyN: { t: '呼叫補給', e: 'RESUPPLY', c: 's' }, KeyJ: { t: '自動降落', e: 'AUTOLAND', c: 'b' }, Space: { t: '開火', e: '' }
  };
  const FONT = '"PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif', MONO = '"B612", "B612 Mono", "Consolas", monospace';

  /* ================= 版面 ================= */
  // o：{ panel 3D 儀表板, tut 教學卡片放在儀表板中央, jp 噴射背包 / 飛龍等（沒有起落架與追擊） }
  function layout(W, H, sf, o) {
    const port = H > W * 1.05, r = {}, L = { W, H, port, r, panel: !!o.panel, tut: !!(o.tut && o.panel), jp: !!o.jp };
    if (port) portrait(L, r, sf); else landscape(L, r, sf);
    // 抬頭顯示器大小 → 座艙焦距（像素）；儀表板上緣必須蓋住遮光罩後緣
    const s = clamp(Math.min(W, H) / 760, H < 330 ? 0.55 : 0.62, 1.5), hr = Math.max(60, Math.min(W * 0.27, H * 0.42, (L.yb - 58 * s - sf.t) / 0.93));
    L.hudR = hr; L.fi = Math.max(hr * 4.55, (L.top - L.yb) / (port ? 0.275 : 0.25));
    L.D = Math.min(0.44, 0.34 * L.fi / (W / 2));       // 面板到眼睛的距離：整個螢幕寬度要落在座艙兩側壁之間
    L.fovI = 2 * Math.atan(H / 2 / L.fi); L.shift = 1 - 2 * L.yb / H;
    L.fovW = port && L.panel ? 2 * Math.atan(H / 2 / Math.min(L.fi, W * 1.237, (L.top - L.yb) / 0.272)) : 62 * DEG;
    return L;
  }

  function portrait(L, r, sf) {
    const { W, H, panel } = L, u = L.u = clamp(Math.min(W / 393, H / 640), 0.8, 1.25), g = L.g = 6 * u, gx = 8 * u;
    const sl = Math.max(gx, sf.l), sr = Math.max(gx, sf.r), bot = Math.max(gx, sf.b), xr = W - sr;
    const pt = 15 * u, M0 = (L.tut ? 128 : 112) * u, K0 = 42 * u, S0 = 118 * u, fix = pt + 3 * g + bot, nat = M0 + 2 * K0 + S0;
    const Hd = Math.min(Math.max(fix + nat, 0.47 * H), fix + nat * 1.2, (L.tut ? 0.57 : 0.545) * H), q = (Hd - fix) / nat;
    const K = Math.max(K0 * q, Math.min(K0, 38 * u)), S = S0 * q, M = Math.max(0, Hd - fix - 2 * K - S);
    const yS = H - bot - S, y2 = yS - g - K, y1 = y2 - g - K, yM = y1 - g - M, tw = 54 * u, xt = xr - tw;
    r.thr = R(xt, y1, tw, H - bot - y1);
    (L.jp ? [['KeyV', 'KeyB', 'KeyZ'], ['KeyL', 'KeyX', 'KeyT']] : [['KeyV', 'KeyG', 'KeyB', 'KeyZ'], ['KeyL', 'KeyX', 'KeyK', 'KeyT']]).forEach((row, j) => { const n = row.length, kw = (xt - gx - sl - (n - 1) * g) / n; row.forEach((k, i) => { r[k] = R(sl + i * (kw + g), j ? y2 : y1, kw, K); }); });
    const ps = Math.min(S, 132 * u); r.stick = R(sl, yS + (S - ps) / 2, ps, ps);
    const xa = sl + ps + gx, wa = xt - gx - xa, ww = clamp(wa * 0.34, 52 * u, 84 * u), kh = (S - g) / 2;
    const fw = Math.min(wa - ww - g, S * 1.45), wr = wa - fw - g;
    if (wr > 170 * u) { const w2 = (wr - g) / 2; r.Tab = R(xa, yS, w2, S); r.KeyC = R(xa + w2 + g, yS, w2, S); } else { r.Tab = R(xa, yS, wr, kh); r.KeyC = R(xa, yS + kh + g, wr, kh); }
    r.Space = R(xt - gx - fw, yS, fw, S);
    L.rows = y1; L.bot = bot; L.zones = [[sl, y1, xt - gx, y2 + K], [sl, yS, sl + ps, yS + S], [xa, yS, xt - gx, yS + S], [xt, y1, xr, H - bot]];
    if (panel) {
      L.top = H - Hd; L.yb = L.top - Math.min(0.385 * L.top, 150 * u); L.side = L.top; L.droop = 7 * u;
      if (L.tut) {
        const cw = 64 * u, h2 = (M - g) / 2; r.tut = R(sl, yM, xr - sl - cw - g, M); r.KeyN = R(xr - cw, yM, cw, h2); r.KeyJ = R(xr - cw, yM + h2 + g, cw, h2);
      } else {
        const m = Math.min(M, (xr - sl - 2 * gx - 104 * u) / 2), cx = sl + m + gx, cw = xr - m - gx - cx, dh = M * 0.42, lh = 14 * u, g2 = g * 0.75, ky = yM + dh + lh + 2 * g2, kh2 = yM + M - ky, k2 = (cw - g) / 2;
        r.radar = R(sl, yM + (M - m) / 2, m, m); r.rwr = R(xr - m, yM + (M - m) / 2, m, m);
        r.ded = R(cx, yM, cw, dh); r.lamps = R(cx, yM + dh + g2, cw, lh); r.KeyN = R(cx, ky, k2, kh2); r.KeyJ = R(cx + k2 + g, ky, k2, kh2);
      }
      L.zones.push([sl, yM, xr, yM + M]); L.free = L.top - 6 * u;
    } else {
      const cw = 118 * u, ch = 40 * u, y = y1 - g * 1.6 - ch; r.KeyN = R(W / 2 - cw - g / 2, y, cw, ch); r.KeyJ = R(W / 2 + g / 2, y, cw, ch);
      L.top = y1 - g; L.yb = y1 * 0.5; L.free = y - g;
    }
  }

  function landscape(L, r, sf) {
    const { W, H, panel } = L, x0 = Math.max(8, sf.l), xr = W - Math.max(8, sf.r), us = xr - x0;
    const uw = clamp(us / 760, 0.74, 1.25), uh = clamp(H / 390, 0.66, 1.3), u = L.u = Math.min(uw, uh), g = L.g = 6 * u, gx = 8 * uw, pt = 15 * u;
    const bot = Math.max(7 * uh, sf.b * 0.75), K = clamp((0.445 * H - pt - bot - 2 * g) / 3, 29, 46 * uw), B = 3 * K + 2 * g;
    const y3 = H - bot - K, y2 = y3 - g - K, y1 = y2 - g - K, tw = 50 * uw, kw = 56 * uw, fw = 74 * uw, xt = xr - tw, xc = xt - gx - fw, xb = xc - g - kw, xa = xb - g - kw;
    r.thr = R(xt, y1, tw, B);
    r.KeyT = R(xa, y1, kw, K); r.KeyL = R(xa, y2, kw, K); r.KeyX = R(xa, y3, kw, K);
    r.Tab = R(xb, y1, kw, K); r.KeyK = R(xb, y2, kw, K); r.KeyZ = R(xb, y3, kw, K);
    r.KeyC = R(xc, y1, fw, K); r.Space = R(xc, y2, fw, 2 * K + g);
    const ps = Math.min(B, 134 * uw), xk = x0 + ps + gx, c0 = xk + kw, gc = 12 * uw, cl = c0 + gc, cr = xa - gc, cw = cr - cl;
    r.stick = R(x0, H - bot - ps, ps, ps); r.KeyV = R(xk, y1, kw, K); r.KeyG = R(xk, y2, kw, K); r.KeyB = R(xk, y3, kw, K);
    if (L.jp) { delete r.KeyG; delete r.KeyK; r.KeyV = R(xk, y2, kw, K); r.KeyZ = R(xb, y2, kw, K); r.KeyX = R(xa, y3, 2 * kw + g, K); }
    L.rows = y1; L.bot = bot; L.zones = [[x0, H - bot - ps, x0 + ps, H - bot], [xk, y1, c0, H - bot], [xa, y1, xc + fw, H - bot], [xt, y1, xr, H - bot]];
    if (panel) {
      const Mh = Math.min(B * 0.72, 96 * uw), yM = H - bot - Mh, kx = 94 * uw;
      L.side = y1 - pt; L.top = yM - pt; L.prof = [c0 + gc * 0.1, cl - gc * 0.1, cr + gc * 0.1, xa - gc * 0.1]; L.droop = 0;
      if (L.tut) {
        const w2 = 60 * uw, h2 = (Mh - g) / 2; r.tut = R(cl, yM, cw - w2 - g, Mh); r.KeyN = R(cr - w2, yM, w2, h2); r.KeyJ = R(cr - w2, yM + h2 + g, w2, h2);
      } else {
        let m = Math.min(Mh, (cw - kx - 2 * gx) / 2); const one = m < 80;      // 兩具顯示器太小就只留雷達，威脅警告改在右上角 if (one) m = Math.min(Mh, cw - kx - gx);
        const dw = cw - kx - (one ? 1 : 2) * (m + gx) - gx, ded = dw >= 104 * uw, span = kx + (one ? 1 : 2) * (m + gx) + (ded ? dw + gx : 0); let x = cl + (cw - span) / 2;
        if (m >= 44 * uw) { r.radar = R(x, yM + (Mh - m) / 2, m, m); x += m + gx; }
        if (ded) { r.ded = R(x, yM, dw, Mh); x += dw + gx; }
        const lh = 13 * uw, g2 = g * 0.7, kh = (Mh - lh - 2 * g2) / 2; r.KeyN = R(x, yM, kx, kh); r.KeyJ = R(x, yM + kh + g2, kx, kh); r.lamps = R(x, yM + 2 * (kh + g2), kx, lh); x += kx + gx;
        if (!one) r.rwr = R(x, yM + (Mh - m) / 2, m, m);
      }
      L.zones.push([cl + gc * 0.5, yM, cr - gc * 0.5, H - bot]);
      L.yb = L.top * 0.56; L.free = L.top - 6 * u;
    } else {
      const bw = Math.min(118 * uw, (cw - g) / 2), ch = Math.min(K, 40), mx = (cl + cr) / 2; r.KeyN = R(mx - bw - g / 2, y3 + K - ch, bw, ch); r.KeyJ = R(mx + g / 2, y3 + K - ch, bw, ch);
      L.top = H; L.yb = H * 0.42; L.free = H - bot - ch - g;
    }
  }
  // 儀表板上緣（像素）：橫式兩側高、中間低；直式兩側微微下垂
  function topAt(L, x) {
    if (L.prof) { const p = L.prof, sm = (a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }; return L.side + (L.top - L.side) * Math.min(sm(p[0] - 14 * L.u, p[1] + 6 * L.u), 1 - sm(p[2] - 6 * L.u, p[3] + 14 * L.u)); }
    return L.top + (L.droop || 0) * Math.pow(Math.min(1.3, Math.abs(x - L.W / 2) / (L.W / 2)), 2.4);
  }

  /* ================= 狀態 ================= */
  const S = { L: null, docked: false, press: {}, soft: {}, key: '', el: null };
  let G = null;

  const idOf = (W, H, sf, panel, tut, jp) => [W, H, sf.t, sf.r, sf.b, sf.l, panel ? 1 : 0, tut ? 1 : 0, jp ? 1 : 0].map(v => Math.round(v * 10) / 10).join('_');
  // 選單閒置時先算好版面（讓 3D 零件在起飛前就建好）
  function plan(g, tut) { const c = g.renderer.canvas, W = c.clientWidth || window.innerWidth, H = c.clientHeight || window.innerHeight, sf = g.safe || { t: 0, r: 0, b: 0, l: 0 }, L = layout(W, H, sf, { panel: true, tut }); L.id = idOf(W, H, sf, true, tut); return L; }
  // 每幀在相機之前呼叫：需要時重新排版，回傳目前版面（非觸控或不在飛行中時為 null）
  function update(g) {
    G = g;
    if (!g.touchUI || !(g.state === 'playing' || g.state === 'debrief') || !g.world) { if (S.L) { S.L = null; S.key = ''; undock(); } return null; }
    const c = g.renderer.canvas, W = c.clientWidth || window.innerWidth, H = c.clientHeight || window.innerHeight, sf = g.safe || { t: 0, r: 0, b: 0, l: 0 };
    const panel = !!(FL.cockpit && FL.cockpit.active(g)), tut = !!(g.world.tutorial && g.state === 'playing'), jp = !!(g.world.player && g.world.player.isJetpack), key = idOf(W, H, sf, panel, tut, jp);
    if (key !== S.key) { S.key = key; S.L = layout(W, H, sf, { panel, tut, jp }); S.L.id = key; place(); }
    return S.L;
  }
  // 相機算完後呼叫：頭朝正前方時按鍵「長在」儀表板上，否則改成浮動按鈕
  function sync(g) {
    const L = S.L, P = g.world && g.world.player; let on = false;
    if (L && L.panel && P && !P.crashed) { const th = FL.angleBetween(g.cam.q.forward(), P.q.forward()); S.th = th; on = th < (S.docked ? 2.8 : 1.4) * DEG; } else S.th = 9;
    g.cam.clipB = on && !g.camOverride ? clamp(1 - (Math.max(L.top, L.side) + 34 * L.u) / L.H, 0, 0.9) : 0;      // 儀表板後面的世界不用畫
    if (on !== S.docked) { S.docked = on; document.body.classList.toggle('deck', on); }
    for (const k in S.press) { const v = S.soft[k] || 0, t = S.press[k] ? 1 : 0; S.soft[k] = v + (t - v) * (1 - Math.exp(-(t ? 45 : 18) * (g.lastDt || 0.016))); }
  }
  function undock() { S.docked = false; document.body.classList.remove('deck', 'dash'); }
  const press = (key, on) => { S.press[key] = on; if (S.soft[key] === undefined) S.soft[key] = 0; };

  // 把 DOM 觸控區擺到版面算出的位置
  const box = (el, q) => { const s = el.style; s.left = q.x.toFixed(1) + 'px'; s.top = q.y.toFixed(1) + 'px'; s.width = q.w.toFixed(1) + 'px'; s.height = q.h.toFixed(1) + 'px'; };
  function place() {
    const L = S.L, $ = (s) => document.querySelector(s); if (!L) return;
    if (!S.el) S.el = { b: [...document.querySelectorAll('#touch button[data-key]')], thr: $('#t-thr'), st: $('#t-stick'), bd: $('#t-deck') };
    for (const b of S.el.b) { const q = L.r[b.dataset.key]; if (q) { box(b, q); b.style.fontSize = (q.w < 60 * L.u ? 12.5 : q.h > 80 ? 18 : 13.5) * clamp(L.u, 0.9, 1.2) + 'px'; } }
    box(S.el.thr, L.r.thr);
    // 搖桿區：貼齊左下角，比看得到的底座大一圈
    const q = L.r.stick, st = S.el.st.style, g2 = L.g * 0.7;
    const zw = L.panel ? (L.port ? q.x + q.w + g2 : L.r.KeyV.x - g2) : L.W * (L.port ? 0.5 : 0.42), zy = L.panel ? (L.port ? q.y - g2 : L.side - 70 * L.u) : L.H * (L.port ? 0.42 : 0.28);
    st.width = zw + 'px'; st.height = (L.H - zy) + 'px';
    const v = (k, x) => S.el.st.style.setProperty(k, x.toFixed(1) + 'px'); v('--px', q.x); v('--pb', L.H - q.y - q.h); v('--pd', q.w);
    if (S.el.bd) { const t = L.panel ? Math.min(L.side, L.top) : L.H; S.el.bd.style.top = t + 'px'; }
    document.body.classList.toggle('dash', L.panel);
    help(L);
  }
  // 第一次觸控說明：框線直接對準實際位置
  function help(L) {
    const $ = (s) => document.querySelector(s), r = L.r, a = $('.th-stick'); if (!a) return;
    const at = (s, x, y, w, h) => { const e = $(s); if (e) { box(e, R(x, y, w, h)); e.style.right = e.style.bottom = 'auto'; e.style.maxWidth = 'none'; } };
    const k0 = L.port ? r.KeyV : r.KeyT, u = L.u, ok = $('.th-ok'), my = (r.radar || r.tut || r.KeyN), cy = L.port ? my.y + my.h / 2 : L.H - L.bot - 46 * u;
    if (ok) Object.assign(ok.style, { top: (cy - 24) + 'px', bottom: 'auto', left: (L.port ? L.W / 2 : (r.KeyV.x + r.KeyV.w + r.KeyT.x) / 2) + 'px', width: Math.min(260, L.port ? L.W * 0.6 : r.KeyT.x - r.KeyV.x - r.KeyV.w - 16) + 'px' });
    at('.th-stick', r.stick.x, r.stick.y, r.stick.w, r.stick.h);
    if (L.port) { at('.th-btn', k0.x, k0.y, r.thr.x - k0.x - 8 * u, r.KeyT.y + r.KeyT.h - k0.y); at('.th-thr', r.Tab.x, r.Tab.y, r.thr.x - r.Tab.x - 8 * u, r.stick.h); at('.th-look', 56 * u, L.yb - 62 * u, L.W - 112 * u, 92 * u); }
    else { at('.th-btn', r.KeyT.x, r.KeyT.y, r.Tab.x + r.Tab.w - r.KeyT.x, r.thr.h); at('.th-thr', r.KeyC.x, r.KeyC.y, r.thr.x - r.KeyC.x - 6, r.thr.h); at('.th-look', L.W / 2 - 130, Math.max(10, L.yb - 80 * u), 260, 74 * u); }
  }

  /* ================= 按鍵目前狀態 ================= */
  // 回傳 { on 亮燈強度, col 燈色, sub 小字, t 文字, dim 不可用, hot 醒目 }
  const GRN = '#6dff9a', AMB = '#ffb83d', RED = '#ff5a48', BLU = '#7fc4ff', WHT = '#eaf2ea';
  function state(k) {
    const g = G, w = g.world, P = w.player, av = w.avionics, bl = (g.time * 3) % 1 < 0.55, K = KEYS[k], o = { on: 0, col: GRN, sub: K.e, t: K.t, dim: false, hot: false };
    if (k === 'KeyG') { const p = P.gearPos || 0; if (p > 0.98) { o.on = 1; o.sub = 'DOWN'; } else if (p > 0.02) { o.on = bl ? 1 : 0; o.col = AMB; o.sub = '. . .'; } else o.sub = 'GEAR UP'; }
    else if (k === 'KeyB') { const out = P.onGround ? P.ctl.brake : P.ctl.speedbrake; if (P.onGround) o.t = '煞車'; if (out) { o.on = 1; o.col = AMB; } o.sub = P.onGround ? 'BRAKE' : out ? 'OPEN' : K.e; }
    else if (k === 'KeyZ') { if (g.zoom) { o.on = 1; o.sub = '×3'; } }
    else if (k === 'KeyL') { if (g.padlock) o.on = 1; }
    else if (k === 'KeyX') { if (g.scope) { o.on = 1; o.sub = 'ON'; } }
    else if (k === 'KeyK') { if (g.pursuit) { o.on = 1; o.col = AMB; o.sub = 'ON'; } }
    else if (k === 'KeyT') { const T = av.isAG ? av.ag.target : av.radar.target; if (T && T.alive !== false) { o.on = 1; const d = T.pos.dist(P.pos); o.sub = g.hud.metric ? (d / 1000).toFixed(1) + ' km' : (d / 1852).toFixed(1) + ' nm'; } }
    else if (k === 'Tab') { const wn = av.weapon || 'GUN', n = av.count(wn); o.sub = g.hud.wname(wn, true) + (FL.isBeam(wn) ? ' ' : ' ×') + n; o.sc = n === 0 || n === '0' ? RED : GRN; }
    else if (k === 'KeyC') { const n = P.flares || 0, ch = P.chaff || 0; o.sub = 'F' + n + ' C' + ch; if (n <= 0 && ch <= 0) { o.sc = RED; o.dim = true; } else if (n <= 0) o.sc = RED; else if (n <= 8) o.sc = AMB; if (av.missileWarn && P.alive) { o.on = bl ? 1 : 0.15; o.col = RED; o.hot = true; o.alarm = av.missileWarnHot ? 2 : 1; } }
    else if (k === 'KeyN') { const U = w.supply, can = !!(U && U.canCall); o.dim = !can; if (can && (U.needs(P) || w.tutorialSupply)) { o.on = 0.55 + 0.45 * Math.sin(g.time * 4); o.hot = true; o.sub = 'READY'; } else if (U && U.drops && U.drops.length) { o.on = 1; o.dim = false; o.sub = '空投中'; } else if (U && U.cooldown > 0) o.sub = Math.ceil(U.cooldown) + ' s'; }
    else if (k === 'KeyJ') { const can = P.alive && !P.onGround; o.col = BLU; if (g.autoland) { o.on = 1; o.col = AMB; o.t = '解除降落'; o.sub = 'ACTIVE'; } else { const want = can && !(w.supply && w.supply.toStage) && (w.tutorialLand || P.ctl.gear || (w.supply && w.supply.needs(P))); o.dim = !can; if (want) { o.on = 0.55 + 0.45 * Math.sin(g.time * 4 + 1); o.hot = true; o.sub = 'READY'; } } }
    return o;
  }

  /* ================= 背光字、燈號、顯示器內容（畫在 HUD 畫布上，貼在 3D 面上） ================= */
  const rrect = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
  function paint(hud, C) {
    const L = S.L, Q = C.deck, c = hud.g; if (!L || !Q) return;
    const g = G, w = g.world, P = w.player, av = w.avionics, u = L.u, nt = (FL.weather.WEATHER.tod || [0, 0])[1], live = S.docked, bl = hud.blink;
    /* 顯示器 */
    const scr = (q, vw, vh, fn) => hud.onScreen(q, () => { c.fillStyle = '#04120c'; c.fillRect(0, 0, vw, vh); fn(); }, vw, vh);
    const cg = !g.autoland && ((FL.autoland && FL.autoland.guide(w)) || (FL.carrier && FL.carrier.guide(w))), land = cg && cg.along < 9000 ? cg : null;
    if (Q.radar && !(L.port && g.scope && live)) scr(Q.radar, 144, 144, () => (land && !Q.rwr ? landPage(hud, land) : hud.mfd({ x0: 0, y0: 0, size: 144 })));
    if (Q.rwr) hud.onScreen(Q.rwr, () => { if (C.st === 'E' && !land) { c.beginPath(); c.arc(72, 72, 71, 0, 7); c.clip(); } c.fillStyle = '#04120c'; c.fillRect(0, 0, 144, 144); if (land) landPage(hud, land); else hud.rwr({ cx: 72, cy: C.st === 'E' ? 72 : 67, r: C.st === 'E' ? 66 : 60, k: 144 }); }, 144, 144);
    if (Q.ded) { const q = L.r.ded, vw = (q.w - 10 * u) / u, vh = (q.h - 10 * u) / u; scr(Q.ded, vw, vh, () => dedPage(hud, vw, vh)); }
    if (Q.lamps) { const q = L.r.lamps; lamps(hud, Q.lamps, av, P, bl, ((q.w - 2 * L.g * 0.75) / 3 - 3.4 * u) / u, q.h / u - 3.4); }
    /* 鍵帽 */
    // 稍微偏頭時字先隱藏（避免和浮動按鈕重影），頭轉開之後鍵帽上照樣看得到字
    const fade = live ? 1 : clamp((S.th / DEG - 9) / 9, 0, 1);
    if (fade > 0) for (const k in Q.keys) { const q = L.r[k], vw = q.w / u, vh = q.h / u; hud.onScreen(Q.keys[k], () => { ka = fade; cap(c, k, vw, vh, nt); ka = 1; }, vw, vh); }
    /* 油門：左側光柱與刻度、握把上的數字 */
    if (Q.thr) {
      const q = L.r.thr, vw = q.w / u, vh = q.h / u, v = P.ctl.throttle, pad = THR_PAD, h = vh - pad * 2, MIL = FL.MIL_DETENT, n = Math.max(12, Math.round(h / 8));
      hud.onScreen(Q.thr, () => { for (let i = 0; i < n; i++) { const a = (i + 0.5) / n, y = vh - pad - a * h, ab = a > MIL, lit = a <= v + 0.004; c.fillStyle = lit ? (ab ? '#ff9a2e' : '#5dff8c') : ab ? 'rgba(255,150,40,0.17)' : 'rgba(110,255,150,0.13)'; c.fillRect(5.2, y - h / n * 0.34, 5.6, h / n * 0.68); } }, vw, vh);
      if (live && Q.lever) { const e = P.eng || {}, t = e.ab > 0.02 ? 'AB' : v >= MIL - 0.005 ? 'MIL' : Math.round(v / MIL * 100) + '%'; hud.onScreen(Q.lever, () => { c.fillStyle = e.ab > 0.02 ? '#ffb45a' : '#e9f5ea'; c.font = '700 12px ' + MONO; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, 20, 12.5); }, 40, 24); }
      const el = document.getElementById('t-thr'); hud.anchors.status = { x: q.x + q.w / 2, y: q.y + q.h * 0.4, r: 34 }; void el;
    }
    /* 搖桿座標示 */
    if (live && Q.stick) { const T = g.input.touch, a = T.stickOn ? 0 : 0.55; if (a) hud.onScreen(Q.stick, () => { c.globalAlpha = a; c.fillStyle = WHT; c.font = '600 10.5px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('搖桿', 60, 111); }, 120, 120); }
  }
  const THR_PAD = 17; let ka = 1;      // ka：整顆鍵帽文字的透明度
  function cap(c, k, vw, vh, nt) {
    if (k === 'Space') { fire(c, vw, vh, nt); return; }
    const o = state(k), K = KEYS[k], two = vh >= 30, big = vh > 56, cx = vw / 2;
    if (o.alarm) { // 飛彈來襲：整顆鍵帽閃紅（末段更亮、更快），一眼就知道該按哪裡
      const p = o.alarm > 1 ? 0.5 + 0.5 * Math.sin(G.time * 18.85) : o.on > 0.5 ? 1 : 0;
      c.globalAlpha = ka * (o.alarm > 1 ? 0.42 + 0.4 * p : 0.2 + 0.3 * p); c.fillStyle = '#ff2a18'; rrect(c, 2.5, 2.5, vw - 5, vh - 5, 5); c.fill();
      c.globalAlpha = ka * (0.35 + 0.65 * p); c.strokeStyle = '#ffd0c8'; c.lineWidth = 1.6; rrect(c, 3.3, 3.3, vw - 6.6, vh - 6.6, 4.4); c.stroke();
    } else if (o.on > 0.02) { // 整顆鍵帽透出燈色
      c.globalAlpha = ka * ((0.13 + 0.12 * o.on) * Math.min(1, o.on + 0.3)); c.fillStyle = o.col; rrect(c, 2.5, 2.5, vw - 5, vh - 5, 5); c.fill();
    }
    // 燈條
    c.globalAlpha = ka; const lw = Math.min(26, vw * 0.36), ly = big ? 8 : 4.6; c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(cx - lw / 2 - 1, ly - 1, lw + 2, 4.4); c.fillStyle = 'rgba(255,255,255,0.10)'; c.fillRect(cx - lw / 2, ly, lw, 2.4);
    if (o.on > 0.02) { c.globalAlpha = ka * (o.on); c.shadowColor = o.col; c.shadowBlur = 7; c.fillStyle = o.col; c.fillRect(cx - lw / 2, ly, lw, 2.4); c.shadowBlur = 0; }
    // 文字：主要中文＋下方英文或即時數值
    const pr = S.press[k], n = o.t.length, fs = Math.min(big ? 17 : 15, (vw - 9) / n), y0 = two ? (big ? vh / 2 - 5 : vh * 0.50) : vh * 0.62;
    c.globalAlpha = ka * (o.dim ? 0.36 : 1); c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '700 ' + fs.toFixed(1) + 'px ' + FONT;
    c.fillStyle = 'rgba(0,0,0,0.8)'; c.fillText(o.t, cx, y0 + 1); if (nt > 0.5 && !o.dim) { c.shadowColor = '#9dffb8'; c.shadowBlur = 5; }
    c.fillStyle = pr ? '#fff3b8' : o.on > 0.6 && o.hot ? '#ffffff' : nt > 0.5 ? '#d5ffdd' : WHT; c.fillText(o.t, cx, y0); c.shadowBlur = 0;
    if (two) { const s = String(o.sub), f2 = Math.min(big ? 10.5 : 8.6, (vw - 6) / (s.length * 0.62)); c.font = '700 ' + f2.toFixed(1) + 'px ' + (/[^\x00-\xff×]/.test(s) ? FONT : MONO); c.fillStyle = o.alarm ? '#ffe9e4' : o.sc || (o.on > 0.3 ? o.col : '#93a79a'); c.globalAlpha = ka * (o.dim && !o.alarm ? 0.45 : o.alarm || o.sc || o.on > 0.3 ? 1 : 0.85); c.fillText(s, cx, big ? y0 + fs * 0.5 + 11 : vh * 0.815); }
    c.globalAlpha = ka; void K;
  }
  function fire(c, vw, vh, nt) {
    const w = G.world, P = w.player, av = w.avionics, wn = av.weapon || 'GUN', n = av.count(wn), none = n === 0 || n === '0', sh = G.hud.shootT !== undefined && G.time - G.hud.shootT < 0.25, cx = vw / 2, cy = vh / 2, r = Math.min(vw, vh) * 0.36, pr = S.press.Space;
    if (sh || pr) { c.globalAlpha = ka * (pr ? 0.35 : 0.25 + 0.2 * Math.sin(G.time * 14)); c.fillStyle = pr ? '#ffd9a0' : '#ff7a50'; c.beginPath(); c.arc(cx, cy, r * 0.98, 0, 7); c.fill(); }
    c.globalAlpha = ka * (none ? 0.5 : 1); c.textAlign = 'center'; c.textBaseline = 'middle'; const fs = clamp(r * 0.56, 13, 24); c.font = '800 ' + fs.toFixed(1) + 'px ' + FONT; c.fillStyle = 'rgba(40,0,0,0.75)'; c.fillText('開火', cx, cy + 1.2); if (nt > 0.5) { c.shadowColor = '#ff9070'; c.shadowBlur = 6; } c.fillStyle = '#fff'; c.fillText('開火', cx, cy); c.shadowBlur = 0;
    if (sh && P.alive) { c.font = '700 ' + (fs * 0.46).toFixed(1) + 'px ' + MONO; c.fillStyle = '#ffe9a0'; c.fillText('SHOOT', cx, cy + fs * 0.92); }
    c.globalAlpha = ka;
  }
  function lamps(hud, quads, av, P, bl, vw, vh) {
    const c = hud.g, L = [['飛彈', RED, av.missileWarn && P.alive, bl], ['油量', AMB, P.fuel < Math.min(700, P.t.fuelMax * 0.2), true], ['受損', P.hp < 35 ? RED : AMB, P.hp < 70, P.hp >= 35 || bl]];
    L.forEach(([t, col, on, b], i) => hud.onScreen(quads[i], () => { const lit = on && b; c.fillStyle = lit ? col : 'rgba(255,255,255,0.035)'; c.fillRect(0, 0, vw, vh); c.font = '700 ' + Math.min(9.5, vh * 0.86).toFixed(1) + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = lit ? '#1a0a04' : 'rgba(210,225,214,0.30)'; c.fillText(t, vw / 2, vh * 0.54); }, vw, vh));
  }
  // 資料顯示窗：基地方位距離、油量、油耗、時間
  function dedPage(hud, vw, vh) {
    const c = hud.g, P = G.world.player, m = hud.metric, dx = -P.pos.x, dz = -P.pos.z, km = Math.hypot(dx, dz) / 1000, brg = Math.round(((Math.atan2(dx, -dz) / DEG) + 360) % 360) || 360, t = new Date(), z = (n) => String(n).padStart(2, '0'), e = P.eng || {}, f = (n) => Math.round(n).toLocaleString('en-US');
    const rows = [['BASE ' + z(brg).padStart(3, '0') + '\u00b0', m ? km.toFixed(1) + ' km' : (km / 1.852).toFixed(1) + ' nm'], ['FUEL', m ? f(P.fuel) + ' kg' : f(Math.round(P.fuel * 2.20462 / 10) * 10) + ' lb'], [z(t.getHours()) + ':' + z(t.getMinutes()), 'FF ' + (m ? f((e.flow || 0) * 60) : f(Math.round((e.flow || 0) * 3600 * 2.20462 / 100) * 100))]];
    const tall = vh > 60, n = rows.length, st = vh / n; c.fillStyle = '#071008'; c.fillRect(0, 0, vw, vh); c.fillStyle = '#9dff8f'; c.textBaseline = 'middle'; const fs = Math.min(tall ? 13 : 11.5, st * 0.80, (vw - 8) / 11.2);
    c.font = 'bold ' + fs.toFixed(1) + 'px "B612 Mono", "Consolas", monospace'; rows.forEach(([a, b], i) => { const y = st * (i + 0.53), low = i === 1 && P.fuel < Math.min(700, P.t.fuelMax * 0.2); c.fillStyle = low && hud.blink ? '#ffb83d' : '#9dff8f'; c.textAlign = 'left'; c.fillText(a, 4, y); c.textAlign = 'right'; c.fillText(b, vw - 4, y); });
  }
  // 進場頁：距離、高度、速度、左右修正、下滑道光球
  function landPage(hud, cg) {
    const c = hud.g, P = G.world.player, want = Math.tan(cg.slope || 3.5 * DEG) * cg.along, kt = Math.round((P.data.V || P.vel.len()) * KT), ok = '#b9ffc8', no = '#ffd479';
    const spd = kt > 175 ? '太快' : kt < 125 ? '太慢' : '正常', lat = Math.abs(cg.locDev) < 1 ? '對準跑道' : cg.locDev > 0 ? '◀ 往左修' : '往右修 ▶', dh = cg.h - want;
    const rows = [[(cg.title || '航艦進場').replace(/（.*/, ''), '#7fe0ff'], [(cg.along / 1000).toFixed(1) + ' km', ok], ['高 ' + Math.round(cg.h) + (Math.abs(dh) < 25 ? '' : dh > 0 ? ' ↓' : ' ↑'), Math.abs(dh) < 40 ? ok : no], [kt + ' kt ' + spd, spd === '正常' ? ok : no], [lat, Math.abs(cg.locDev) < 1 ? ok : no]];
    if (P.gearPos < 0.98) rows[0] = ['放起落架！', hud.blink ? '#ff8a6a' : '#7a3a2a'];
    c.textAlign = 'left'; c.textBaseline = 'middle'; rows.forEach(([t, col], i) => { c.font = '700 ' + (i ? 17 : 16) + 'px ' + FONT; c.fillStyle = col; c.fillText(t, 8, 17 + i * 27, 104); });
    const bx = 126, by = 72, k = 54, dev = clamp(cg.gsDev / 1.5, -1, 1); c.strokeStyle = 'rgba(120,255,150,0.4)'; c.lineWidth = 1; c.strokeRect(bx - 9, by - k - 6, 18, k * 2 + 12); c.fillStyle = '#7dff9a'; c.fillRect(bx - 16, by - 1.5, 6, 3); c.fillRect(bx + 10, by - 1.5, 6, 3); c.fillStyle = dev < -0.66 ? '#ff5a4a' : '#ffb347'; c.beginPath(); c.arc(bx, by - dev * k, 7, 0, 7); c.fill();
  }

  FL.deck = { S, KEYS, THR_PAD, layout, plan, topAt, update, sync, press, state, paint, get L() { return S.L; }, get docked() { return S.docked; } };
})(window.FL);
