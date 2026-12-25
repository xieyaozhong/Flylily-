'use strict';
/* 抬頭顯示器（F-16 風格）、雷達 MFD、RWR、警告與 G 視覺效應 */
(function (FL) {
  const { Vec3, DEG, clamp, smoothstep } = FL;
  const KT = 1.943844, FT = 3.28084;

  function dirAt(p, h) { return new Vec3(Math.cos(p) * Math.sin(h), Math.sin(p), -Math.cos(p) * Math.cos(h)); }
  function fmt(n, d = 0) { return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); }

  // 折行（最多三行）：盡量在標點後面斷開
  function wrap(g, t, w) {
    const out = [];
    while (t && out.length < 3) {
      let k = t.length; if (out.length < 2) { while (k > 1 && g.measureText(t.slice(0, k)).width > w) k--; if (k < t.length) for (let i = k; i > k * 0.6; i--) if ('，。；：、）!！?？ '.includes(t[i - 1]) && !'，。；：、）'.includes(t[i])) { k = i; break; } }
      out.push(t.slice(0, k).trim()); t = t.slice(k).trim();
    }
    return out;
  }

  class HUD {
    constructor(canvas) {
      this.c = canvas;
      this.g = canvas.getContext('2d');
      this.metric = false;
      this.labels = true;
      this.color = '#74ff98';
      this.blink = 0;
      this.rangeScale = 40;
      this.compact = false;
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = this.c.clientWidth, h = this.c.clientHeight;
      if (this.c.width !== Math.floor(w * dpr) || this.c.height !== Math.floor(h * dpr)) {
        this.c.width = Math.floor(w * dpr); this.c.height = Math.floor(h * dpr);
      }
      this.dpr = dpr; this.W = w; this.H = h;
    }

    clear() { this.resize(); this.g.setTransform(1, 0, 0, 1, 0, 0); this.g.clearRect(0, 0, this.c.width, this.c.height); }

    draw(game) {
      this.resize();
      const g = this.g, W = this.W, H = this.H;
      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const world = game.world, P = world && world.player;
      if (!P) return;
      this.blink = (game.time * 2.5) % 1 < 0.6;
      this.short = H < 420;
      this.s = clamp(Math.min(W, H) / 760, H < 330 ? 0.55 : 0.62, 1.5);
      this.compact = W < 760 || H < 480;
      this.safe = game.safe || { t: 0, r: 0, b: 0, l: 0 };
      this.game = game; this.P = P; this.world = world; this.av = world.avionics; this.R = game.renderer;
      this.f = (H / 2) / Math.tan(game.cam.fov / 2);
      g.lineCap = 'round'; g.lineJoin = 'round';
      // 觸控版面：ax / ay = 視線中心、vb(x) = 窗外可視範圍的下緣（儀表板或按鈕以上）
      const DK = this.dk = game.deck || null, pan = this.pan = !!(DK && DK.panel && game.cockpit);
      this.ax = W / 2; this.ay = DK ? DK.yb : H / 2; this.vb = pan ? (x) => FL.deck.topAt(DK, x) - 4 : () => (DK ? DK.free : H);

      this.sx = W / 2; this.sw = W - 16; this.sy0 = 0;   // 上方資訊堆疊的中心、寬度與起點
      this.mx = this.safe.l + 10; this.my = 0; this.mw = 0;
      if (pan && !DK.port) { this.mw = W / 2 - DK.hudR * 0.95 - 50 * this.s - this.mx; this.my = this.safe.t + 60; }     // 橫式：訊息排在暫停鈕下面、抬頭顯示器左邊
      if (pan && !DK.port && DK.yb - DK.hudR * 0.93 - this.safe.t < 80 * this.s) { const x0 = this.safe.l + 62, x1 = W / 2 - DK.hudR * 0.95 - 50 * this.s; this.sw = x1 - x0; this.sx = (x0 + x1) / 2; if (game.scopeView) this.sy0 = game.scopeView.rect.y + game.scopeView.rect.h; }

      this.anchors = {};
      const glitch = world.hudGlitchUntil && world.hudGlitchUntil > world.time;
      this.screens();
      if (pan) { g.save(); g.beginPath(); g.moveTo(0, 0); g.lineTo(W, 0); for (let i = 40; i >= 0; i--) g.lineTo(W * i / 40, FL.deck.topAt(DK, W * i / 40) - 2); g.closePath(); g.clip(); }
      if (glitch) { g.save(); g.translate((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 8); }
      if (game.hudOn) {
        if (game.view === 'cockpit' && !game.lookingAway) this.conformal();
        else this.external();
        if (this.labels) { this.targetLabels(); this.groundMarkers(); this.offscreenArrows(); }
        this.mfd();
        this.rwr();
        this.status();
      }
      if (glitch) {
        g.restore();
        g.globalAlpha = 1; g.shadowBlur = 0;
        for (let i = 0; i < 9; i++) {
          g.fillStyle = Math.random() < 0.5 ? 'rgba(116,255,152,0.18)' : 'rgba(0,0,0,0.35)';
          g.fillRect(0, Math.random() * H, W, 2 + Math.random() * 14);
        }
        g.fillStyle = '#7dffb0'; g.font = `bold ${Math.round(18 * this.s)}px "B612", monospace`; g.textAlign = 'center';
        if (Math.random() < 0.7) g.fillText('HUD ERR ▒▒ 0x' + Math.floor(Math.random() * 65535).toString(16).toUpperCase(), W / 2, H * 0.22);
      }
      if (pan && game.scopeView && game.scopeView.rect.mini) { g.restore(); if (game.hudOn) this.scopeOverlay(game.scopeView); g.save(); }
      else if (game.hudOn && game.scopeView) this.scopeOverlay(game.scopeView);
      this.stackY = this.noStat() ? this.safe.t + 6 * this.s : game.touchUI ? Math.max(this.safe.t, this.sy0) + 30 * this.s : 12 * this.s;   // 畫面上方中央的資訊堆疊
      // 直向時教學卡片幾乎佔滿上方寬度：狀態列與橫幅堆疊要排在卡片下方，不要被遮住
      if (game.touchUI && H > W && game.msgTop) this.stackY = Math.max(this.stackY, game.msgTop + 30 * this.s);
      if (game.hudOn) this.theaterInfo();
      if (game.hudOn && game.pursuit) this.pursuitInfo(game.pursuit);
      if (game.hudOn && game.autoland) this.autolandInfo(game.autoland);
      if (game.hudOn) { this.bossBar(); this.supplyMarkers(); this.sideMarkers(); this.threatMarkers(); this.rearmBar(); this.carrierGuide(); }
      this.messages();
      this.warnings();
      if (pan) g.restore();
      if (game.tutPoint) this.pointer(game.tutPoint);
      this.vision();
    }

    // 儀表板上已經有油量、推力時，不再畫上方狀態列
    noStat() { return !!(this.pan && this.dk.r.ded); }

    // 教學用：在 HUD 元素上畫脈動黃圈
    pointer(name) {
      const g = this.g, s = this.s;
      let a = this.anchors[name];
      if (name === 'target') {
        const t = this.av.radar.target || this.world.aircraft.find(x => x.side !== this.P.side && x.alive);
        if (t) { const p = this.R.project(t.pos); if (p && p.x > 0 && p.y > 0 && p.x < this.W && p.y < this.H) a = { x: p.x, y: p.y, r: 22 }; }
      }
      if (name === 'status' && this.dk) {      // 油門步驟指到油門；整備時指到進度條
        const T = this.world.tutorial, q = this.dk.r.thr;
        if (T && T.key === 'thr') a = { x: q.x + q.w / 2, y: q.y + q.h / 2, r: q.w * 0.62 / s };
        else if (this.world.supply && this.world.supply.groundT > 0) a = { x: this.W / 2, y: Math.min(this.H * 0.62, this.vb(this.W / 2) - 26 * s), r: 40 };
      }
      if (name === 'stickzone' && this.dk) { const q = this.dk.r.stick; a = { x: q.x + q.w / 2, y: q.y + q.h / 2, r: q.w / 2 / s + 4 }; }
      else if (name === 'stickzone') a = { x: Math.min(this.W * 0.2, 170), y: this.H * 0.68, r: 60 };
      if (name === 'supplyBtn' || name === 'landBtn') {
        const el = document.querySelector(name === 'supplyBtn' ? '#t-supply' : '#t-land');
        if (el && (el.classList.contains('show') || FL.deck.docked)) { const r = el.getBoundingClientRect(); a = { x: r.left + r.width / 2, y: r.top + r.height / 2, r: Math.max(r.width, r.height) / 2 / this.s + 6 }; }
        else a = this.anchors.status;
      }
      if (name === 'crate') {
        const d = this.world.supply && this.world.supply.drops[0];
        const p = d && this.R.project(d.pos);
        if (p && p.x > 0 && p.y > 0 && p.x < this.W && p.y < this.H) a = { x: p.x, y: p.y, r: 24 };
      }
      if (!a) return;
      const k = (this.game.time * 1.6) % 1;
      const r = (a.r || 26) * s * (1 + k * 0.5);
      g.save();
      g.shadowBlur = 0;
      g.globalAlpha = 1 - k;
      g.strokeStyle = '#f5c518'; g.lineWidth = 3 * s;
      g.beginPath(); g.arc(a.x, a.y, r, 0, Math.PI * 2); g.stroke();
      g.globalAlpha = 0.9; g.lineWidth = 2 * s;
      g.beginPath(); g.arc(a.x, a.y, (a.r || 26) * s, 0, Math.PI * 2); g.stroke();
      g.restore();
    }

    // 畫面外敵機：在螢幕邊緣顯示方向箭頭與距離
    offscreenArrows() {
      const g = this.g, s = this.s, P = this.P, cam = this.game.cam;
      const list = this.world.aircraft.filter(a => a.side !== P.side && a.alive)
        .map(a => ({ a, d: a.pos.dist(P.pos) })).filter(o => o.d < 50000).sort((x, y) => x.d - y.d).slice(0, 4);
      const gl = this.world.groundTargets(P.side).map(a => ({ a, d: a.pos.dist(P.pos), gnd: true })).filter(o => o.d < 45000).sort((x, y) => x.d - y.d).slice(0, 2);
      list.push(...gl);
      const cx = this.ax, cy = this.ay, bot = this.dk ? Math.min(this.vb(40), this.vb(this.W - 40), this.vb(cx)) : this.H;
      const ex = this.W / 2 - 34 * s, eu = cy - 34 * s, ed = bot - cy - 34 * s;
      for (const { a, d, gnd } of list) {
        const p = this.R.project(a.pos);
        if (p && p.x > 10 && p.y > 10 && p.x < this.W - 10 && p.y < this.vb(p.x) - 10) continue;
        const col = gnd ? '#ff9a4a' : '#ff6b5e';
        const rel = cam.q.invRotate(Vec3.sub(a.pos, cam.pos));
        let dx = rel.x, dy = -rel.y;
        if (Math.hypot(dx, dy) < 1e-3) dy = 1;
        const ang = Math.atan2(dy, dx);
        const t = 1 / Math.max(Math.abs(Math.cos(ang)) / ex, Math.abs(Math.sin(ang)) / Math.max(20, Math.sin(ang) > 0 ? ed : eu));
        const x = cx + Math.cos(ang) * t, y = cy + Math.sin(ang) * t;
        g.save();
        g.translate(x, y); g.rotate(ang);
        g.globalAlpha = 0.9; g.shadowBlur = 0; g.fillStyle = col;
        if (gnd) { g.fillRect(-5 * s, -5 * s, 10 * s, 10 * s); } else { g.beginPath(); g.moveTo(12 * s, 0); g.lineTo(-6 * s, -8 * s); g.lineTo(-6 * s, 8 * s); g.closePath(); g.fill(); }
        g.restore();
        g.globalAlpha = 0.9; g.fillStyle = col;
        g.font = `${Math.round(11 * s)}px "B612", monospace`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(this.metric ? (d / 1000).toFixed(1) + 'km' : (d / 1852).toFixed(1) + 'nm', x - Math.cos(ang) * 24 * s, y - Math.sin(ang) * 18 * s);
      }
      g.globalAlpha = 1;
    }

    pen(alpha = 1, w = 1.6) {
      const g = this.g;
      g.strokeStyle = this.color; g.fillStyle = this.color;
      g.globalAlpha = alpha;
      g.lineWidth = w * this.s;
      g.shadowColor = 'rgba(40,255,90,0.6)'; g.shadowBlur = 4 * this.s;
    }
    text(t, x, y, size = 15, align = 'center', base = 'middle') {
      const g = this.g;
      g.font = `${Math.round(size * this.s)}px "B612", "B612 Mono", "Consolas", monospace`;
      g.textAlign = align; g.textBaseline = base;
      g.fillText(t, x, y);
    }
    line(x1, y1, x2, y2) { const g = this.g; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
    pd(d) { return this.R.projectDir(d); }

    /* ================= 座艙 HUD ================= */
    conformal() {
      const g = this.g, s = this.s, P = this.P, d = P.data, W = this.W, H = this.H;
      const bs = this.pd(P.q.forward()) || { x: W / 2, y: H / 2 };
      let hudR = Math.min(W * (this.game.touchUI ? 0.27 : 0.36), H * 0.42);
      if (this.game.touchUI) hudR = Math.min(hudR, (bs.y - 58 * this.s - this.safe.t) / 0.93);
      if (this.game.cockpit && !this.game.touchUI) hudR = Math.min(hudR, H * 0.335);   // 配合座艙的抬頭顯示器玻璃
      hudR = Math.max(this.pan ? this.dk.hudR : hudR, 60);
      this.kb = this.pan ? clamp((this.vb(bs.x) - bs.y - 16 * s) / (hudR * 1.02), 0.55, 0.98) : this.game.cockpit ? (this.game.touchUI ? 0.66 : 0.70) : 1;    // 有座艙內裝時，下半部的符號往上收，不壓在儀表板上
      this.pen();
      // 機砲十字 / 水平基準
      this.line(bs.x - 14 * s, bs.y, bs.x - 5 * s, bs.y); this.line(bs.x + 5 * s, bs.y, bs.x + 14 * s, bs.y);
      this.line(bs.x, bs.y - 14 * s, bs.x, bs.y - 5 * s);

      // 飛行路徑標記
      const vel = P.vel.clone();
      const vlen = vel.len();
      let fpm = vlen > 25 ? this.pd(vel.clone().scale(1 / vlen)) : { x: bs.x, y: bs.y };
      let caged = false;
      if (!fpm || Math.hypot(fpm.x - bs.x, fpm.y - bs.y) > hudR) {
        caged = true;
        if (fpm) {
          const a = Math.atan2(fpm.y - bs.y, fpm.x - bs.x);
          fpm = { x: bs.x + Math.cos(a) * hudR, y: bs.y + Math.sin(a) * hudR };
        } else fpm = { x: bs.x, y: bs.y + hudR * 0.5 };
      }
      this.fpm = fpm;
      this.anchors.fpm = { x: fpm.x, y: fpm.y, r: 24 };
      this.anchors.bank = { x: bs.x, y: bs.y + hudR * 0.93 * this.kb, r: 30 };
      this.anchors.heading = { x: bs.x, y: bs.y - hudR * 0.93 + 4 * this.s, r: 34 };
      this.anchors.weapon = { x: bs.x, y: bs.y + hudR * 0.82 * this.kb, r: 34 };
      this.ladder(P, fpm, vel, hudR, bs);
      this.drawFPM(fpm, caged);
      if (P.gearPos > 0.5 && d.V > 30) this.aoaBracket(fpm, d.alpha);
      this.headingTape(bs, d, hudR);
      this.speedAlt(bs, d, hudR, P);
      this.bankScale(bs, d, hudR);
      this.weaponSymbology(bs, hudR, P);
      if (P.gearPos > 0.5) this.ils(bs, P, hudR);
    }

    drawFPM(p, caged) {
      const s = this.s, r = 7 * s;
      this.pen(1, 1.8);
      const g = this.g;
      g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.stroke();
      this.line(p.x - r, p.y, p.x - r * 2.6, p.y); this.line(p.x + r, p.y, p.x + r * 2.6, p.y);
      this.line(p.x, p.y - r, p.x, p.y - r * 2.0);
      if (caged && this.blink) { this.line(p.x - r, p.y - r, p.x + r, p.y + r); this.line(p.x + r, p.y - r, p.x - r, p.y + r); }
    }

    ladder(P, fpm, vel, hudR, bs) {
      const g = this.g, s = this.s;
      const hv = Math.atan2(vel.x, -vel.z);
      const fp = Math.asin(clamp(vel.y / Math.max(vel.len(), 1), -1, 1));
      g.save();
      g.beginPath(); g.arc(bs.x, bs.y, hudR * 0.78, 0, Math.PI * 2); g.clip();
      for (let deg = -90; deg <= 90; deg += 5) {
        const p = deg * DEG;
        if (Math.abs(p - fp) > 32 * DEG) continue;
        const c = this.pd(dirAt(p, hv)), a = this.pd(dirAt(p, hv + 0.02)), up = this.pd(dirAt(p + 0.02, hv));
        if (!c || !a || !up) continue;
        let ux = a.x - c.x, uy = a.y - c.y; const ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul;
        let nx = up.x - c.x, ny = up.y - c.y; const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
        // 以 FPM 為橫向中心
        const t = (fpm.x - c.x) * ux + (fpm.y - c.y) * uy;
        const cx = c.x + ux * t, cy = c.y + uy * t;
        const L = (deg === 0 ? 250 : 68) * s, gap = (deg === 0 ? 30 : 22) * s;
        this.pen(1, deg === 0 ? 1.8 : 1.5);
        for (const sd of [-1, 1]) {
          const x1 = cx + ux * gap * sd, y1 = cy + uy * gap * sd, x2 = cx + ux * L * sd, y2 = cy + uy * L * sd;
          if (deg < 0) g.setLineDash([7 * s, 5 * s]); else g.setLineDash([]);
          this.line(x1, y1, x2, y2);
          g.setLineDash([]);
          if (deg !== 0) {
            const tk = 9 * s * (deg > 0 ? -1 : 1);
            this.line(x2, y2, x2 + nx * tk, y2 + ny * tk);
            this.text(String(Math.abs(deg)), x2 + ux * 16 * s * sd, y2 + uy * 16 * s * sd, 13);
          }
        }
      }
      // 降落模式：-2.5° 下滑線
      if (P.gearPos > 0.5) {
        const c = this.pd(dirAt(-2.5 * DEG, hv)), a = this.pd(dirAt(-2.5 * DEG, hv + 0.02));
        if (c && a) {
          let ux = a.x - c.x, uy = a.y - c.y; const ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul;
          this.pen(0.8, 1.2); g.setLineDash([10 * s, 8 * s]);
          this.line(c.x - ux * 120 * s, c.y - uy * 120 * s, c.x + ux * 120 * s, c.y + uy * 120 * s);
          g.setLineDash([]);
        }
      }
      g.restore();
    }

    aoaBracket(fpm, alpha) {
      const s = this.s, k = this.f * DEG;
      const y = fpm.y - (alpha / DEG - 13) * k;
      const x = fpm.x - 30 * s;
      this.pen(1, 1.6);
      const h = 2 * k;
      this.line(x, y - h, x, y + h);
      this.line(x, y - h, x + 6 * s, y - h); this.line(x, y + h, x + 6 * s, y + h);
    }

    headingTape(bs, d, hudR) {
      const s = this.s, cx = bs.x, y = bs.y - hudR * 0.93;
      const hdg = d.hdg / DEG, ppd = 6.5 * s;
      this.pen(1, 1.4);
      for (let k = Math.floor((hdg - 25) / 5) * 5; k <= hdg + 25; k += 5) {
        const x = cx + (k - hdg) * ppd;
        const big = k % 10 === 0;
        this.line(x, y, x, y - (big ? 10 : 5) * s);
        if (big) {
          const v = ((k % 360) + 360) % 360 / 10;
          this.text(String(Math.round(v)).padStart(2, '0'), x, y - 20 * s, 13);
        }
      }
      this.line(cx, y + 3 * s, cx - 5 * s, y + 10 * s); this.line(cx, y + 3 * s, cx + 5 * s, y + 10 * s);
      this.box(cx, y + 22 * s, 46 * s, 20 * s, String(Math.round(hdg) % 360 || 360).padStart(3, '0'));
    }

    speedAlt(bs, d, hudR, P) {
      const g = this.g, s = this.s;
      const lx = bs.x - hudR * 0.95, rx = bs.x + hudR * 0.95, cy = bs.y;
      const spd = this.metric ? d.cas * 3.6 : d.cas * KT;
      const alt = this.metric ? d.alt : d.alt * FT;
      const short = this.short;
      const th = (short ? 70 : 110) * s; // 刻度帶半高
      // 空速帶
      g.save();
      g.beginPath(); g.rect(lx - 60 * s, cy - th, 70 * s, th * 2); g.clip();
      this.pen(1, 1.3);
      const pps = 2.2 * s;
      for (let k = Math.floor((spd - 60) / 10) * 10; k <= spd + 60; k += 10) {
        if (k < 0) continue;
        const y = cy - (k - spd) * pps;
        this.line(lx, y, lx - (k % 50 === 0 ? 10 : 5) * s, y);
        if (k % 50 === 0) this.text(String(k), lx - 14 * s, y, 12, 'right');
      }
      g.restore();
      this.box(lx - 46 * s, cy, 56 * s, 22 * s, fmt(Math.round(spd)));
      this.text(this.metric ? 'KM/H' : 'CAS', lx - 18 * s, cy - th - 10 * s, 11);
      // 高度帶
      g.save();
      g.beginPath(); g.rect(rx - 10 * s, cy - th, 80 * s, th * 2); g.clip();
      this.pen(1, 1.3);
      const unit = this.metric ? 20 : 100, ppa = (this.metric ? 0.9 : 0.18) * s;
      const span = (th + 5 * s) / ppa;
      for (let k = Math.floor((alt - span) / unit) * unit; k <= alt + span; k += unit) {
        const y = cy - (k - alt) * ppa;
        const big = k % (unit * 5) === 0;
        this.line(rx, y, rx + (big ? 10 : 5) * s, y);
        if (big) this.text(fmt(k), rx + 14 * s, y, 12, 'left');
      }
      g.restore();
      this.box(rx + 40 * s, cy, 70 * s, 22 * s, fmt(Math.round(alt / (this.metric ? 1 : 10)) * (this.metric ? 1 : 10)));
      this.text(this.metric ? 'M' : 'ALT', rx + 30 * s, cy - th - 10 * s, 11);
      const vv = this.metric ? d.vs : d.vs * 196.85;
      const vvTxt = (vv >= 0 ? '+' : '') + fmt(Math.round(vv / (this.metric ? 1 : 10)) * (this.metric ? 1 : 10)) + (this.metric ? ' m/s' : '');
      // 左側資料（矮螢幕時放在空速帶正下方）
      const ly = short ? cy + th + 16 * s : this.kb < 1 ? cy + th + 14 * s : cy + Math.max(hudR * 0.42, 140 * s);
      const lxT = short ? lx - 72 * s : lx - 40 * s;
      const step = short ? 16 * s : 20 * s;
      this.anchors.g = { x: lxT + 26 * s, y: ly + step, r: 30 };
      this.anchors.speed = { x: lx - 18 * s, y: cy, r: 34 };
      this.text('M ' + d.mach.toFixed(2), lxT, ly, 14, 'left');
      this.text('G ' + P.nz.toFixed(1) + (short ? '  ' + P.maxG.toFixed(1) : ''), lxT, ly + step, 14, 'left');
      if (!short) this.text('  ' + P.maxG.toFixed(1), lxT, ly + 38 * s, 12, 'left');
      this.text('α ' + (d.V > 25 ? (d.alpha / DEG).toFixed(1) : '--'), lxT, ly + (short ? step * 2 : 58 * s), 14, 'left');
      // 右側資料
      const rxT = short ? (this.pan ? rx + 4 * s : rx + 6 * s) : rx + 70 * s;
      const al = short && !this.pan ? 'left' : 'right';
      let ry = short ? cy + th + 16 * s : this.kb < 1 ? cy + th + 34 * s : cy + Math.max(hudR * 0.42, 140 * s);
      if (short) { this.text(vvTxt, rxT, ry, 13, al); ry += step; }
      else this.text(vvTxt, rx + 40 * s, cy + (this.kb < 1 ? th + 14 * s : 124 * s), 12);
      const ra = Math.max(0, d.agl - P.t.gearH + 0.3);
      const aglFt = this.metric ? ra : ra * FT;
      if (aglFt < (this.metric ? 1500 : 5000)) { this.text('R ' + fmt(Math.round(aglFt / 10) * 10), rxT, ry, 14, al); ry += step; }
      if (P.sbPos > 0.05) { this.text('SB', rxT, ry, 14, al); ry += step; }
      if (P.gearPos > 0.02) {
        if (P.gearPos > 0.98 || this.blink) this.text(P.gearPos > 0.98 ? 'GEAR DN' : 'GEAR', rxT, ry, 14, al);
        ry += step;
      }
      if (P.ctl.brake && P.onGround) { this.text('BRAKE', rxT, ry, 14, al); ry += step; }
    }

    cue(t, x, y) {
      const g = this.g, s = this.s; if (t === 'SHOOT') this.shootT = this.game.time;
      g.save(); g.shadowBlur = 0; g.globalAlpha = 0.6; g.fillStyle = '#061008';
      g.fillRect(x - 40 * s, y - 13 * s, 80 * s, 26 * s); g.restore();
      this.pen(1); this.text(t, x, y + 1 * s, 18);
    }
    box(x, y, w, h, t) {
      const g = this.g, s = this.s;
      g.save(); g.shadowBlur = 0; g.globalAlpha = 0.55; g.fillStyle = '#061008';
      g.fillRect(x - w / 2, y - h / 2, w, h); g.restore();
      this.pen(1, 1.5);
      g.strokeRect(x - w / 2, y - h / 2, w, h);
      this.text(t, x, y + 1 * s, 15);
    }

    bankScale(bs, d, hudR) {
      const g = this.g, s = this.s, cx = bs.x, cy = bs.y + hudR * 0.15 * this.kb, r = hudR * 0.78 * this.kb;
      this.pen(0.9, 1.3);
      for (const a of [0, 10, 20, 30, 45, 60]) {
        for (const sd of a ? [-1, 1] : [1]) {
          const ang = Math.PI / 2 + sd * a * DEG;
          const L = (a % 30 === 0 ? 12 : 7) * s;
          this.line(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, cx + Math.cos(ang) * (r + L), cy + Math.sin(ang) * (r + L));
        }
      }
      const ang = Math.PI / 2 - clamp(d.roll, -70 * DEG, 70 * DEG);
      const px = cx + Math.cos(ang) * (r - 2 * s), py = cy + Math.sin(ang) * (r - 2 * s);
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(px + Math.cos(ang + 2.6) * 10 * s, py + Math.sin(ang + 2.6) * 10 * s);
      g.lineTo(px + Math.cos(ang - 2.6) * 10 * s, py + Math.sin(ang - 2.6) * 10 * s);
      g.closePath(); g.stroke();
    }

    ils(bs, P, hudR) {
      const s = this.s;
      const cg = FL.carrier && FL.carrier.guide(this.world);
      if (cg) {
        // 航艦進場：下滑道 3.5°、對準斜角甲板
        const k = 70 * s;
        this.pen(0.95, 2);
        const lx = bs.x - clamp(cg.locDev / 2.5, -1, 1) * k * 1.4, gy = bs.y + clamp(cg.gsDev / 0.7, -1, 1) * k;
        this.line(lx, bs.y - k, lx, bs.y + k);
        this.line(bs.x - k, gy, bs.x + k, gy);
        this.text('CV ' + (this.metric ? (cg.along / 1000).toFixed(1) + ' KM' : (cg.along / 1852).toFixed(1) + ' NM'), bs.x, bs.y - hudR * 0.93 + 46 * s, 13);
        return;
      }
      let best = null;
      for (const rw of FL.terrain.AIRPORT.runways) {
        const dx = P.pos.x - rw.thr.x, dz = P.pos.z - rw.thr.z;
        const along = -(dx * rw.dir.x + dz * rw.dir.z);
        const lat = -dx * rw.dir.z + dz * rw.dir.x; // 正值 = 位於跑道中線右側
        if (along < 300 || along > 28000) continue;
        const hdgErr = Math.abs(FL.wrapPi(P.data.hdg - rw.hdg));
        if (hdgErr > 60 * DEG) continue;
        best = { rw, along, lat };
      }
      if (!best) return;
      const td = best.along + FL.terrain.AIRPORT.tdz;
      const h = P.pos.y - FL.terrain.AIRPORT.elev - P.t.gearH;
      const gsDev = Math.atan2(h, td) / DEG - 3;
      const locDev = Math.atan2(best.lat, td + 3000) / DEG;
      const k = 70 * s;
      this.pen(0.95, 2);
      const lx = bs.x - clamp(locDev / 2.5, -1, 1) * k * 1.4;
      const gy = bs.y + clamp(gsDev / 0.7, -1, 1) * k;
      this.line(lx, bs.y - k, lx, bs.y + k);
      this.line(bs.x - k, gy, bs.x + k, gy);
      this.text('ILS ' + best.rw.name + '   ' + (this.metric ? (best.along / 1000).toFixed(1) + ' KM' : (best.along / 1852).toFixed(1) + ' NM'),
        bs.x, bs.y - hudR * 0.93 + 46 * s, 13);
    }

    weaponSymbology(bs, hudR, P) {
      const g = this.g, s = this.s, av = this.av, W = this.W;
      const w = av.weapon, R = av.radar;
      const tg = R.target;
      // 武器狀態
      const wy = bs.y + hudR * 0.82 * this.kb;
      const name = this.wname(w, true);
      this.pen(1);
      this.text(name + '  ' + av.count(w), bs.x, wy, 16);
      if (!this.compact && this.kb === 1) this.text(av.isAG ? 'A-G' : R.mode, bs.x - hudR * 0.95, wy, 13, 'left');
      if (av.isDumb) { this.ccipSymbology(bs, hudR, P, w); this.inFlight(bs, wy, P); return; }
      if (av.isAG) { this.agSymbology(bs, hudR, P, w); if (tg) { const p = this.R.project(tg.pos); if (p) { this.pen(0.7, 1.4); g.strokeRect(p.x - 10 * s, p.y - 10 * s, 20 * s, 20 * s); } } this.inFlight(bs, wy, P); return; }
      // 鎖定目標
      if (tg) {
        const p = this.R.project(tg.pos);
        const box = 13 * s;
        if (p && Math.abs(p.x - bs.x) < W && p.z > 0) {
          this.pen(1, 1.8);
          g.strokeRect(p.x - box, p.y - box, box * 2, box * 2);
        }
        if (!p || Math.hypot(p.x - bs.x, p.y - bs.y) > hudR) {
          // 目標指示線
          const rel = P.q.invRotate(Vec3.sub(tg.pos, P.pos));
          const a = Math.atan2(-rel.y, rel.x);
          const ang = Math.acos(clamp(-rel.z / rel.len(), -1, 1)) / DEG;
          this.pen(1, 1.8);
          const L = 60 * s;
          this.line(bs.x, bs.y, bs.x + Math.cos(a) * L, bs.y + Math.sin(a) * L);
          this.text(Math.round(ang) + '°', bs.x + Math.cos(a) * (L + 18 * s), bs.y + Math.sin(a) * (L + 18 * s), 13);
        }
        const rng = tg.pos.dist(P.pos);
        const los = Vec3.sub(tg.pos, P.pos).normalize();
        const vc = -Vec3.sub(tg.vel, P.vel).dot(los);
        const tx = bs.x + hudR * 0.95, ty = bs.y + hudR * 0.82 * this.kb;
        this.text((this.metric ? (rng / 1000).toFixed(1) + ' KM' : (rng / 1852).toFixed(1) + ' NM'), tx + 70 * s, ty - 40 * s, 14, 'right');
        this.text((vc >= 0 ? '+' : '') + Math.round(this.metric ? vc * 3.6 : vc * KT) + (this.metric ? ' KMH' : ' KT'), tx + 70 * s, ty - 20 * s, 13, 'right');
        this.text(tg.callsign, tx + 70 * s, ty, 12, 'right');
      }

      if (w === 'GUN') this.gunSight(bs, P, tg);
      else if (FL.isBeam(w)) this.beamSight(bs, hudR, P);
      else {
        const d = FL.MISSILES[w];
        if (d.seeker === 'IR') this.irSeeker(bs, hudR);
        if (tg) this.dlzScale(bs, hudR, w, P, tg);
      }
      this.inFlight(bs, wy, P);
    }

    // 光束武器：準星圈 + 能量條（過熱時閃爍）
    beamSight(bs, hudR, P) {
      const g = this.g, s = this.s, cfg = P.beams && P.beams[this.av.weapon];
      if (!cfg) return;
      const r = Math.tan(cfg.assist) * this.f;
      this.pen(1, 1.6);
      g.beginPath(); g.arc(bs.x, bs.y, Math.max(r, 10 * s), 0, Math.PI * 2); g.stroke();
      this.line(bs.x - 4 * s, bs.y, bs.x + 4 * s, bs.y); this.line(bs.x, bs.y - 4 * s, bs.x, bs.y + 4 * s);
      const e = (P.energy || 0) / 100, w = 120 * s, h = 7 * s, x = bs.x - w / 2, y = bs.y + hudR * 0.5 * this.kb;
      g.strokeRect(x, y, w, h);
      if (!P.beamLock || this.blink) g.fillRect(x, y, w * e, h);
      this.text(P.beamLock ? '過熱 · 回充中' : (cfg.kind === 'breath' ? '火焰' : '能量') + ' ' + Math.round(e * 100) + '%', bs.x, y + h + 14 * s, 12);
      if (P.beamVis && P.beamVis.hit && this.blink) this.cue('HIT', bs.x, bs.y - hudR * 0.3);
    }

    // 飛行中飛彈：剩餘時間
    inFlight(bs, wy, P) {
      const s = this.s;
      const mine = this.world.missiles.filter(m => m.owner === P && m.alive && m.target);
      if (mine.length) {
        const m = mine[mine.length - 1];
        let label;
        if (m.d.seeker === 'ARH' && m.mode === 'datalink') {
          const dist = m.known ? m.known.pos.dist(m.pos) : 0;
          label = 'A ' + Math.max(0, Math.round((dist - m.d.active) / Math.max(m.vel.len(), 100)));
        } else label = 'T ' + Math.round(m.timeToGo);
        this.text(label, bs.x, wy + 20 * s, 14);
      }
    }

    // 空對地（AGM-65）：目標指示框（TD box）、尋標鎖定菱形、射程刻度
    // 無導引武器（火箭 / 炸彈）的落點準星（CCIP）：算出現在投射會落在哪裡，在那個地面位置畫圈；
    // 從飛行路徑標記拉一條下墜線到準星。落點在視野外（機腹下方）時提示壓機頭。
    ccipPoint(w) {
      const P = this.P, d = FL.MISSILES[w];
      this._ccN = (this._ccN || 0) + 1;
      if (!this._cc || this._ccW !== w || this._ccN % 3 === 0) {      // 落點每 3 格重算一次
        const st = P.loadout.find(x => x.type === w && !x.fired), v = P.vel.clone();
        if (d.bomb) v.addScaled(P.q.up(), -3);
        this._cc = { I: st ? FL.weapons.impactPoint(w, P.toWorld(st.pos), v) : null }; this._ccW = w;
      }
      return this._cc.I;
    }
    // 準星本體：圓圈＋中心點＋距離與飛行時間；回傳是否畫在畫面內
    ccipMark(I, w, lim) {
      const g = this.g, s = this.s, P = this.P;
      const p = this.R.project(I.pos);
      if (!p || p.y > lim || p.x < 10 || p.x > this.W - 10 || p.y < 10) return null;
      const r = 13 * s, rng = I.pos.dist(P.pos);
      this.pen(1, 2);
      g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.stroke();
      g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(p.x, p.y, 2.2 * s, 0, Math.PI * 2); g.fill();
      for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) this.line(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, p.x + Math.cos(a) * (r + 6 * s), p.y + Math.sin(a) * (r + 6 * s));
      this.pen(1);
      this.text((this.metric ? (rng / 1000).toFixed(1) + ' KM' : (rng / 1852).toFixed(1) + ' NM') + '  ' + I.t.toFixed(0) + 's', p.x, p.y + r + 16 * s, 12);
      return { x: p.x, y: p.y, r, rng };
    }
    ccipSymbology(bs, hudR, P, w) {
      const g = this.g, s = this.s, d = FL.MISSILES[w], A = this.av.ag, n = this.av.count(w), yT = bs.y + hudR * 0.62 * this.kb;
      if (!n) { this.text('無彈藥', bs.x, yT, 13); return; }
      const I = this.ccipPoint(w);
      // 自動截獲的地面目標：畫方框幫忙對準
      if (A.target) { const q = this.R.project(A.target.pos); if (q) { this.pen(0.75, 1.4); const b = 12 * s; g.strokeRect(q.x - b, q.y - b, b * 2, b * 2); } }
      if (!I) { this.text('落點太遠', bs.x, yT, 13); return; }
      const lim = (this.dk ? this.vb(bs.x) : this.H) - 10 * s, f = this.fpm || bs;
      const m = this.ccipMark(I, w, lim);
      if (m) {
        const dx = m.x - f.x, dy = m.y - f.y, L = Math.hypot(dx, dy);
        if (L > m.r + 14 * s) { this.pen(0.8, 1.4); this.line(f.x + dx / L * 12 * s, f.y + dy / L * 12 * s, m.x - dx / L * m.r, m.y - dy / L * m.r); }
        if (m.rng < d.range) { if (!d.bomb || this.blink || m.rng < d.range * 0.6) this.cue('SHOOT', bs.x, bs.y + hudR * 0.66 * this.kb); }
        else this.text('太遠', bs.x, yT, 13);
      } else {
        // 落點在畫面下方：從飛行路徑標記往下畫虛線
        this.pen(0.9, 1.6); g.setLineDash([6 * s, 5 * s]); this.line(f.x, f.y + 12 * s, f.x, Math.min(lim, f.y + hudR * 0.6)); g.setLineDash([]);
        this.text(d.bomb ? '落點在機腹下方：壓機頭' : '壓機頭對準地面', bs.x, yT, 13);
      }
    }
    agSymbology(bs, hudR, P, w) {
      const g = this.g, s = this.s, A = this.av.ag, d = FL.MISSILES[w], T = A.target;
      if (!T) {
        this.pen(0.8, 1.4);
        g.setLineDash([5 * s, 5 * s]);
        g.beginPath(); g.arc(bs.x, bs.y, Math.tan(6 * DEG) * this.f, 0, Math.PI * 2); g.stroke();
        g.setLineDash([]);
        this.text('NO TGT  ·  T 鎖定', bs.x, bs.y + hudR * 0.62 * this.kb, 13);
        return;
      }
      const p = this.R.project(T.pos), b = 15 * s;
      const rng = T.pos.dist(P.pos);
      if (p && p.x > -50 && p.x < this.W + 50) {
        this.pen(1, 1.8);
        g.strokeRect(p.x - b, p.y - b, b * 2, b * 2);
        this.line(p.x - b * 1.6, p.y, p.x - b * 0.5, p.y); this.line(p.x + b * 0.5, p.y, p.x + b * 1.6, p.y);
        this.line(p.x, p.y + b * 0.5, p.x, p.y + b * 1.6);
        if (A.state === 'lock' && this.blink) {
          const r = b * 0.75;
          g.beginPath(); g.moveTo(p.x, p.y - r); g.lineTo(p.x + r, p.y); g.lineTo(p.x, p.y + r); g.lineTo(p.x - r, p.y); g.closePath(); g.stroke();
        }
      }
      if (!p || Math.hypot(p.x - bs.x, p.y - bs.y) > hudR) {
        const rel = P.q.invRotate(Vec3.sub(T.pos, P.pos));
        const a = Math.atan2(-rel.y, rel.x);
        const ang = Math.acos(clamp(-rel.z / rel.len(), -1, 1)) / DEG;
        this.pen(1, 1.8);
        const L = 60 * s;
        this.line(bs.x, bs.y, bs.x + Math.cos(a) * L, bs.y + Math.sin(a) * L);
        this.text(Math.round(ang) + '°', bs.x + Math.cos(a) * (L + 18 * s), bs.y + Math.sin(a) * (L + 18 * s), 13);
      }
      const tx = bs.x + hudR * 0.95 + 70 * s, ty = bs.y + hudR * 0.82 * this.kb;
      this.pen(1);
      this.text(this.metric ? (rng / 1000).toFixed(1) + ' KM' : (rng / 1852).toFixed(1) + ' NM', tx, ty - 40 * s, 14, 'right');
      this.text('TOF ' + Math.round(rng / 290), tx, ty - 20 * s, 13, 'right');
      this.text(T.t.tag, tx, ty, 12, 'right');
      // 射程刻度
      const x = bs.x + hudR * 0.66, y0 = bs.y + hudR * 0.45, h = hudR * 0.75, top = d.range * 1.25;
      const Y = (r) => y0 - clamp(r / top, 0, 1) * h;
      this.pen(1, 1.6);
      this.line(x, Y(d.minRange), x, Y(d.range));
      this.line(x, Y(d.range), x + 8 * s, Y(d.range)); this.line(x, Y(d.minRange), x + 8 * s, Y(d.minRange));
      g.fillRect(x - 3 * s, Y(d.range * 0.55) - 2 * s, 11 * s, 4 * s);
      const ry = Y(rng);
      g.beginPath(); g.moveTo(x - 4 * s, ry); g.lineTo(x - 14 * s, ry - 6 * s); g.lineTo(x - 14 * s, ry + 6 * s); g.closePath(); g.stroke();
      if (A.state === 'lock' && rng < d.range && rng > d.minRange) { if (rng < d.range * 0.55 || this.blink) this.cue('SHOOT', bs.x, bs.y + hudR * 0.66 * this.kb); }
      else if (A.state === 'track') this.text('機頭對準目標', bs.x, bs.y + hudR * 0.62 * this.kb, 13);
    }

    // 地面 / 海上目標標記
    groundMarkers() {
      const g = this.g, s = this.s, P = this.P, av = this.av;
      for (const u of this.world.ground) {
        if (u.gone || u === av.ag.target) continue;
        const rng = u.pos.dist(P.pos);
        if (rng > 40000 || (!u.alive && rng > 9000)) continue;
        const p = this.R.project(u.pos);
        if (!p || p.x < 0 || p.y < 0 || p.x > this.W || p.y > this.H || this.inScope(p)) continue;
        const hostile = u.side !== P.side;
        g.globalAlpha = u.alive ? 0.85 : 0.35; g.shadowBlur = 0;
        g.strokeStyle = !u.alive ? '#9aa39e' : hostile ? '#ff8a5e' : '#7fc8ff'; g.fillStyle = g.strokeStyle;
        g.lineWidth = 1.4 * s;
        const r = 7 * s, y = p.y - 6 * s;
        if (u.alive) { g.beginPath(); g.moveTo(p.x - r, y - r); g.lineTo(p.x + r, y - r); g.lineTo(p.x, y + r * 0.4); g.closePath(); g.stroke(); }
        else { this.line(p.x - r * 0.7, y - r * 0.7, p.x + r * 0.7, y + r * 0.7); this.line(p.x + r * 0.7, y - r * 0.7, p.x - r * 0.7, y + r * 0.7); }
        if (rng < 30000 && u.alive) {
          g.font = `${Math.round(11 * s)}px "B612", "PingFang TC", "Noto Sans TC", monospace`; g.textAlign = 'center'; g.textBaseline = 'bottom';
          const tag = u.isMonster && u.hidden ? (u.eyes ? '巨怪（水下）' : '⚠ 觸手竄出') : u.t.tag;
          g.fillText(tag + ' ' + (this.metric ? (rng / 1000).toFixed(1) + 'km' : (rng / 1852).toFixed(1) + 'nm'), p.x, y - r - 2 * s);
        }
      }
      g.globalAlpha = 1;
    }
    inScope(p) {
      const v = this.game.scopeView;
      return !!(v && p.x > v.rect.x && p.x < v.rect.x + v.rect.w && p.y > v.rect.y && p.y < v.rect.y + v.rect.h);
    }

    // 自動追擊狀態列
    autolandInfo(AL) {
      const g = this.g, s = this.s, I = AL.info, P = this.P;
      const st = { route: '前往進場點', final: '最後進場', flare: '拉平', rollout: '減速停妥' }[I.phase] || '';
      const kt = Math.round((P.data.V || P.vel.len()) * 1.944);
      const txt = '🛬 自動降落 ' + I.name + '  ' + st + '  ' + (I.phase === 'route' ? '' : (I.dist / 1000).toFixed(1) + ' km  ') + kt + ' kt';
      const y = this.stackY + 12 * s;
      this.stackY += 28 * s;
      g.globalAlpha = 1; g.shadowBlur = 0;
      g.font = `700 ${Math.round(13 * s)}px "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      const w = Math.min(g.measureText(txt).width + 22 * s, this.sw);
      g.fillStyle = 'rgba(6,18,34,0.75)'; g.fillRect(this.sx - w / 2, y - 12 * s, w, 24 * s);
      g.strokeStyle = '#8cc8ff'; g.lineWidth = 1.2; g.strokeRect(this.sx - w / 2, y - 12 * s, w, 24 * s);
      g.fillStyle = '#d6ecff';
      g.fillText(txt, this.sx, y, w - 12 * s);
    }

    pursuitInfo(Pu) {
      const g = this.g, s = this.s, T = Pu.target, P = this.P;
      if (!T) return;
      const st = { chase: '追蹤', lead: '前置追擊', guns: '機砲位置', ingress: '接近目標區', attack: '攻擊航線', egress: '拉起脫離' }[Pu.state] || '';
      const R = T.pos.dist(P.pos);
      const name = T.isGround ? T.t.tag : T.callsign;
      const txt = '◆ 自動追擊 ' + name + '  ' + (this.metric ? (R / 1000).toFixed(1) + ' km' : (R / 1852).toFixed(1) + ' nm') + '  ' + st +
        (Pu.boost > 1.05 ? '  噴氣加速 ×' + Pu.boost.toFixed(1) : '') + (Pu.pullUp ? '  地形迴避' : '');
      const y = this.stackY + 12 * s;
      this.stackY += 28 * s;
      g.globalAlpha = 1; g.shadowBlur = 0;
      g.font = `700 ${Math.round(13 * s)}px "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      const w = Math.min(g.measureText(txt).width + 22 * s, this.sw);
      g.fillStyle = 'rgba(30,24,4,0.72)'; g.fillRect(this.sx - w / 2, y - 12 * s, w, 24 * s);
      g.strokeStyle = '#f5c518'; g.lineWidth = 1.2; g.strokeRect(this.sx - w / 2, y - 12 * s, w, 24 * s);
      g.fillStyle = Pu.boost > 1.05 ? '#ffcf6b' : '#f5e08a';
      g.fillText(txt, this.sx, y, w - 12 * s);
      // 目標上的追擊圈
      const p = this.R.project(T.pos);
      if (p && p.x > 0 && p.x < this.W && p.y > 0 && p.y < this.H) {
        g.strokeStyle = '#f5c518'; g.lineWidth = 1.6 * s; g.globalAlpha = 0.9;
        g.setLineDash([4 * s, 4 * s]);
        g.beginPath(); g.arc(p.x, p.y, 22 * s + Math.sin(this.game.time * 6) * 2 * s, 0, Math.PI * 2); g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;
      }
    }

    // 戰區作戰：戰況、分數、基地耐久、備用機、主要威脅
    theaterInfo() {
      const T = this.world.theater;
      if (!T || this.world.mission !== T) return;
      const g = this.g, s = this.s;
      const parts = ['戰況 ' + T.level + '/6', '分數 ' + T.score.toLocaleString(), '基地 ' + Math.round(T.base) + '%', '備用機 ×' + T.lives];
      const th = T.threats();
      const line = parts.join('  ·  ');
      g.save(); g.globalAlpha = 1; g.shadowBlur = 0;
      g.font = `700 ${Math.round(12 * s)}px "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      const y = this.stackY + 9 * s;
      const w = Math.min(g.measureText(line).width + 18 * s, this.sw);
      g.fillStyle = 'rgba(6,10,14,0.62)'; g.fillRect(this.sx - w / 2, y - 9 * s, w, 18 * s);
      g.fillStyle = T.base < 50 ? '#ffb08a' : '#d9ecff';
      g.fillText(line, this.sx, y, w - 10 * s);
      // 剛得分
      if (T.lastPts && this.world.time - T.lastPts.t < 2) {
        g.fillStyle = T.lastPts.pts > 0 ? '#8dffa8' : '#ff6b5e';
        g.textAlign = 'left';
        g.fillText((T.lastPts.pts > 0 ? '+' : '') + T.lastPts.pts, this.sx + w / 2 + 6 * s, y);
        g.textAlign = 'center';
      }
      this.stackY += 20 * s;
      // 支線任務：名稱＋進度（黃色橫幅）
      const sq = FL.sidequests && FL.sidequests.info(T, this.world);
      if (sq) {
        const t3 = '◆ ' + sq.name + '：' + sq.text, y3 = this.stackY + 8 * s, w3 = Math.min(g.measureText(t3).width + 16 * s, this.sw);
        g.fillStyle = 'rgba(34,26,4,0.66)'; g.fillRect(this.sx - w3 / 2, y3 - 8 * s, w3, 16 * s);
        g.fillStyle = '#ffd35a'; g.fillText(t3, this.sx, y3, w3 - 10 * s);
        this.stackY += 18 * s;
      }
      if (th.length) {
        const t2 = '⚠ ' + th.join('  ·  ');
        const y2 = this.stackY + 8 * s;
        const w2 = Math.min(g.measureText(t2).width + 16 * s, this.sw);
        g.fillStyle = 'rgba(40,6,4,0.62)'; g.fillRect(this.sx - w2 / 2, y2 - 8 * s, w2, 16 * s);
        g.fillStyle = this.blink ? '#ff8a6a' : '#ffc0a8';
        g.fillText(t2, this.sx, y2, w2 - 10 * s);
        this.stackY += 18 * s;
      }
      g.restore();
    }

    // Boss 血條
    bossBar() {
      const W = this.world;
      const B = W.ground.find(u => u.isBoss && u.alive && !u.gone) || W.aircraft.find(a => a.isBoss && a.alive) ||
        W.ground.find(u => u.isBoss && !u.gone) || W.aircraft.find(a => a.isBoss && !a.crashed);
      if (!B) return;
      const g = this.g, s = this.s;
      const w = Math.min(this.W * 0.42, 420 * s, this.sw), h = 9 * s;
      const y = this.stackY + 16 * s;
      this.stackY += 30 * s;
      const x = this.sx - w / 2;
      g.save(); g.globalAlpha = 1; g.shadowBlur = 0;
      g.font = `700 ${Math.round(13 * s)}px "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif`;
      g.textAlign = 'left'; g.textBaseline = 'bottom';
      g.fillStyle = '#ffd7c2';
      const st = B.stateLabel !== undefined ? B.stateLabel : !B.alive ? '已擊敗' : B.hidden ? '潛水中（無法鎖定）' : B.state === 'diving' ? '即將潛水' : B.state === 'rising' ? '浮出中' : B.hpFrac < 0.45 ? '狂暴' : '';
      g.fillText(B.t.name + (st ? '  ·  ' + st : ''), x, y - 2 * s);
      g.textAlign = 'right';
      g.fillText(Math.ceil(B.hpFrac * 100) + '%', x + w, y - 2 * s);
      g.fillStyle = 'rgba(20,6,4,0.7)'; g.fillRect(x, y, w, h);
      const col = B.hpFrac < 0.45 ? '#ff5a2a' : '#ff9a3a';
      g.fillStyle = B.hidden ? 'rgba(255,154,58,0.35)' : col; g.fillRect(x + 1, y + 1, (w - 2) * B.hpFrac, h - 2);
      g.strokeStyle = 'rgba(255,200,170,0.8)'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      g.restore();
    }
    // 空投補給箱位置
    supplyMarkers() {
      const S = this.world.supply;
      if (!S || !S.drops.length) return;
      const g = this.g, s = this.s, P = this.P;
      for (const d of S.drops) {
        const R = d.pos.dist(P.pos), p = this.R.project(d.pos);
        g.save(); g.shadowBlur = 0; g.globalAlpha = 0.95;
        g.strokeStyle = '#7dff9a'; g.fillStyle = '#7dff9a'; g.lineWidth = 2 * s;
        g.font = `700 ${Math.round(12 * s)}px "PingFang TC", "Noto Sans TC", sans-serif`; g.textAlign = 'center';
        const txt = '補給 ' + (this.metric ? (R / 1000).toFixed(1) + ' km' : (R / 1852).toFixed(1) + ' nm');
        if (p && p.x > 20 && p.y > 20 && p.x < this.W - 20 && p.y < this.vb(p.x) - 20) {
          const b = 11 * s;
          g.strokeRect(p.x - b, p.y - b, b * 2, b * 2);
          this.line(p.x, p.y - b, p.x, p.y - b * 1.8);
          g.textBaseline = 'bottom'; g.fillText(txt, p.x, p.y - b * 2);
        } else {
          const rel = P.q.invRotate(Vec3.sub(d.pos, P.pos));
          const a = Math.atan2(-rel.y, rel.x), cx = this.ax, cy = this.ay, rr = this.dk ? Math.min(this.W / 2, cy, this.vb(cx) - cy) * 0.80 : Math.min(this.W, this.H) * 0.38;
          const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
          g.translate(x, y); g.rotate(a);
          g.beginPath(); g.moveTo(12 * s, 0); g.lineTo(-6 * s, -8 * s); g.lineTo(-6 * s, 8 * s); g.closePath(); g.fill();
          g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
          g.textBaseline = 'top'; g.fillText(txt, x, y + 12 * s);
        }
        g.restore();
      }
    }
    // 支線任務目標：黃色方框＋名稱與距離；在畫面外時在視野邊緣畫箭頭
    sideMarkers() {
      const T = this.world.theater;
      if (!T || this.world.mission !== T || !FL.sidequests) return;
      const L = FL.sidequests.marks(T, this.world);
      if (!L.length) return;
      const g = this.g, s = this.s, P = this.P;
      for (const m of L) {
        const R = m.pos.dist(P.pos), p = this.R.project(m.pos), col = m.ok ? '#7fe0ff' : '#ffd35a';
        const txt = m.label + ' ' + (this.metric ? (R / 1000).toFixed(1) + ' km' : (R / 1852).toFixed(1) + ' nm');
        g.save(); g.shadowBlur = 0; g.globalAlpha = 0.95; g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 2 * s;
        g.font = `700 ${Math.round(12 * s)}px "PingFang TC", "Noto Sans TC", sans-serif`; g.textAlign = 'center';
        if (p && p.x > 20 && p.y > 20 && p.x < this.W - 20 && p.y < this.vb(p.x) - 20) {
          if (!this.inScope(p)) {
            const b = 13 * s, c = 5 * s;
            g.beginPath(); for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { g.moveTo(p.x + sx * b, p.y + sy * (b - c)); g.lineTo(p.x + sx * b, p.y + sy * b); g.lineTo(p.x + sx * (b - c), p.y + sy * b); } g.stroke();
            g.textBaseline = 'bottom'; g.fillText(txt, p.x, p.y - b - 2 * s);
          }
        } else {
          const rel = P.q.invRotate(Vec3.sub(m.pos, P.pos));
          const a = Math.atan2(-rel.y, rel.x), cx = this.ax, cy = this.ay, rr = this.dk ? Math.min(this.W / 2, cy, this.vb(cx) - cy) * 0.86 : Math.min(this.W, this.H) * 0.41;
          const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
          g.translate(x, y); g.rotate(a);
          g.beginPath(); g.moveTo(13 * s, 0); g.lineTo(-6 * s, -8 * s); g.lineTo(-2 * s, 0); g.lineTo(-6 * s, 8 * s); g.closePath(); g.fill();
          g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
          g.textBaseline = y > cy ? 'bottom' : 'top'; g.fillText(txt, clamp(x, 60 * s, this.W - 60 * s), y + (y > cy ? -12 : 12) * s);
        }
        g.restore();
      }
    }
    // 來襲的巨石 / 水彈：在畫面上標記，畫面外顯示方向
    threatMarkers() {
      const B = this.world.bossShots;
      if (!B || !B.length) return;
      const g = this.g, s = this.s, P = this.P;
      for (const sh of B) {
        if (sh.target !== P) continue;
        const R = sh.pos.dist(P.pos);
        if (R > 6000) continue;
        const p = this.R.project(sh.pos);
        g.save(); g.shadowBlur = 0; g.globalAlpha = this.blink || R < 1500 ? 1 : 0.6;
        g.strokeStyle = '#ff7a3a'; g.fillStyle = '#ff7a3a'; g.lineWidth = 2 * s;
        if (p && p.x > 10 && p.y > 10 && p.x < this.W - 10 && p.y < this.vb(p.x) - 10) {
          const r = 14 * s;
          g.beginPath(); g.moveTo(p.x, p.y - r); g.lineTo(p.x + r, p.y); g.lineTo(p.x, p.y + r); g.lineTo(p.x - r, p.y); g.closePath(); g.stroke();
          g.font = `700 ${Math.round(11 * s)}px "PingFang TC", "Noto Sans TC", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'top';
          g.fillText((sh.kind === 'rock' ? '巨石 ' : '水彈 ') + (R / 1000).toFixed(1), p.x, p.y + r + 2 * s);
        } else {
          const rel = P.q.invRotate(Vec3.sub(sh.pos, P.pos));
          const a = Math.atan2(-rel.y, rel.x), cx = this.ax, cy = this.ay, rr = this.dk ? Math.min(this.W / 2, cy, this.vb(cx) - cy) * 0.72 : Math.min(this.W, this.H) * 0.3;
          g.translate(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); g.rotate(a);
          g.beginPath(); g.moveTo(14 * s, 0); g.lineTo(-6 * s, -9 * s); g.lineTo(-6 * s, 9 * s); g.closePath(); g.fill();
        }
        g.restore();
      }
    }
    // 地勤整備進度
    rearmBar() {
      const S = this.world.supply;
      if (!S || S.groundT <= 0) return;
      const g = this.g, s = this.s, k = Math.min(1, S.groundT / (FL.supply.GROUND_T * (this.P.groundTMul || 1)));
      const w = 240 * s, h = 12 * s, x = this.W / 2 - w / 2, y = this.dk ? Math.min(this.H * 0.62, this.vb(this.W / 2) - h - 14 * s) : this.H * 0.62;
      g.save(); g.shadowBlur = 0; g.globalAlpha = 1;
      g.fillStyle = 'rgba(6,14,8,0.72)'; g.fillRect(x - 10 * s, y - 26 * s, w + 20 * s, h + 36 * s);
      g.font = `700 ${Math.round(13 * s)}px "PingFang TC", "Noto Sans TC", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'bottom';
      g.fillStyle = '#c8ffd4';
      g.fillText((S.onDeck ? '甲板整備中：' : '地勤整備中：') + (k < 0.4 ? '掛載飛彈' : k < 0.75 ? '加油' : '檢修機體') + '  ' + Math.round(k * 100) + '%', this.W / 2, y - 4 * s);
      g.fillStyle = 'rgba(120,255,160,0.2)'; g.fillRect(x, y, w, h);
      g.fillStyle = '#7dff9a'; g.fillRect(x, y, w * k, h);
      g.restore();
    }

    // 航艦進場指引（駕駛艙與外部視角都顯示）：距離、甲板上方高度、下滑道光球、左右修正
    carrierGuide() {
      if (this.game.autoland || (this.pan && this.dk.r.radar)) return;      // 有儀表板：改在顯示器上顯示進場頁
      const cg = (FL.autoland && FL.autoland.guide(this.world)) || (FL.carrier && FL.carrier.guide(this.world));
      if (!cg || cg.along > 9000) return;
      const g = this.g, s = this.s, P = this.P;
      const want = Math.tan(cg.slope || 3.5 * DEG) * cg.along;
      const w = 340 * s, h = 64 * s, x = this.W / 2 - w / 2, lim = this.dk ? this.vb(this.W / 2) - h - 6 * s : 1e9;
      // 駕駛艙視角：說明框放到機頭下緣以下，不要蓋住跑道
      const y0 = this.game.view === 'cockpit' && !this.game.lookingAway ? Math.min(this.H - h - 26 * s, Math.max(this.H * 0.7, this.H / 2 + this.f * 0.33)) : this.H * (this.compact ? 0.66 : 0.7), y = Math.min(y0, lim);
      g.save(); g.shadowBlur = 0; g.globalAlpha = 1;
      g.fillStyle = 'rgba(6,14,8,0.66)'; g.fillRect(x, y, w, h);
      g.font = `700 ${Math.round(12.5 * s)}px "PingFang TC", "Noto Sans TC", sans-serif`; g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillStyle = '#c8ffd4';
      const kt = Math.round((P.data.V || P.vel.len()) * 1.944);
      g.fillText((cg.title || '航艦進場') + ' ' + (cg.along / 1000).toFixed(1) + ' km　離地 ' + Math.round(cg.h) + ' m（理想 ' + Math.round(want) + '）', x + 10 * s, y + 7 * s);
      const spd = kt > 175 ? '太快' : kt < 125 ? '太慢' : '正常';
      const lat = Math.abs(cg.locDev) < 1 ? '對準' : cg.locDev > 0 ? '偏右 → 往左修' : '偏左 → 往右修';
      g.fillStyle = spd === '正常' ? '#c8ffd4' : '#ffd479';
      g.fillText(kt + ' kt（' + spd + '，建議 135–165）', x + 10 * s, y + 25 * s);
      g.fillStyle = lat === '對準' ? '#c8ffd4' : '#ffd479';
      g.fillText(lat + (P.gearPos < 0.98 ? '　放下起落架！' : '') + (this.game.touchUI ? '　（可點「自動降落」）' : '　（J：自動降落）'), x + 10 * s, y + 43 * s);
      // 光學助降鏡：中間綠色基準線，光球在上 = 太高、在下 = 太低
      const bx = x + w - 28 * s, bh = h - 12 * s, by = y + 6 * s;
      g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(bx - 9 * s, by, 18 * s, bh);
      g.fillStyle = '#7dff9a'; g.fillRect(bx - 16 * s, by + bh / 2 - 1.5 * s, 8 * s, 3 * s); g.fillRect(bx + 8 * s, by + bh / 2 - 1.5 * s, 8 * s, 3 * s);
      const dev = clamp(cg.gsDev / 1.5, -1, 1);
      g.fillStyle = dev < -0.66 ? '#ff5a4a' : '#ffb347';
      g.beginPath(); g.arc(bx, by + bh / 2 - dev * bh * 0.42, 6 * s, 0, Math.PI * 2); g.fill();
      g.restore();
    }

    // 瞄準鏡子畫面外框與資訊
    scopeOverlay(v) {
      const g = this.g, s = this.s, P = this.P, r = v.rect, T = v.target;
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      g.save();
      g.globalAlpha = 1; g.shadowBlur = 0;
      g.strokeStyle = 'rgba(160,255,190,0.9)'; g.lineWidth = 1.5;
      g.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      // 十字線
      const gap = 10 * s, L = Math.min(r.w, r.h) * 0.22;
      g.strokeStyle = 'rgba(160,255,190,0.85)'; g.lineWidth = 1.2;
      this.line(cx - L, cy, cx - gap, cy); this.line(cx + gap, cy, cx + L, cy);
      this.line(cx, cy - L, cx, cy - gap); this.line(cx, cy + gap, cx, cy + L);
      if (T) {
        const k = 16 * s;
        g.lineWidth = 1.8; g.strokeStyle = v.locked ? '#ffffff' : 'rgba(160,255,190,0.95)';
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          this.line(cx + sx * k, cy + sy * k, cx + sx * k * 0.55, cy + sy * k);
          this.line(cx + sx * k, cy + sy * k, cx + sx * k, cy + sy * k * 0.55);
        }
      }
      // 文字
      const fs = r.mini ? 9 : Math.round(clamp(r.w / 26, 10, 13));
      g.font = `600 ${fs}px "B612", "PingFang TC", "Noto Sans TC", monospace`;
      g.textBaseline = 'top'; g.textAlign = 'left';
      const pad = r.mini ? 3 : 6;
      const top = [(r.mini ? '×' : 'SCOPE ×') + v.zoom.toFixed(v.zoom < 10 ? 1 : 0)];
      g.fillStyle = 'rgba(4,10,8,0.55)'; g.fillRect(r.x + 1, r.y + 1, r.w - 2, fs + 8);
      g.fillStyle = '#a8ffc0';
      g.fillText(top[0], r.x + pad, r.y + 4);
      g.textAlign = 'right';
      g.fillStyle = v.locked ? '#ffffff' : '#ffd35a';
      g.fillText(T ? (v.locked ? (v.pursuit ? '追擊中' : 'LOCKED') : (r.mini ? '點我鎖定' : this.game.touchUI ? '點擊畫面鎖定' : '點擊鎖定')) : 'NO TGT', r.x + r.w - pad, r.y + 4);
      if (T) {
        const lines = [];
        const R = T.pos.dist(P.pos);
        const rng = this.metric ? (R / 1000).toFixed(1) + ' km' : (R / 1852).toFixed(1) + ' nm';
        if (T.isGround) {
          const sp = T.vel.len();
          lines.push(T.t.name);
          lines.push(rng + '  ' + (!T.alive ? '已摧毀' : sp > 0.5 ? '移動 ' + Math.round(sp * 3.6) + ' km/h' : '靜止') + (T.alive && T.radar && T.radar.target === P ? '  ⚠雷達鎖定你' : ''));
        } else {
          const los = Vec3.sub(T.pos, P.pos).normalize();
          const vc = -Vec3.sub(T.vel, P.vel).dot(los);
          const hdg = String(Math.round(((Math.atan2(T.vel.x, -T.vel.z) / DEG) + 360) % 360)).padStart(3, '0');
          const spd = this.metric ? Math.round(T.vel.len() * 3.6) + 'km/h' : Math.round(T.vel.len() * KT) + 'kt';
          const alt = this.metric ? fmt(Math.round(T.pos.y)) + 'm' : fmt(Math.round(T.pos.y * FT / 100) * 100) + 'ft';
          lines.push((T.t.name || T.callsign) + (T.callsign && T.t.name !== T.callsign ? '  ' + T.callsign : ''));
          lines.push(rng + '  ' + spd + '  ' + alt);
          lines.push('航向 ' + hdg + '  接近 ' + (vc >= 0 ? '+' : '') + Math.round(this.metric ? vc * 3.6 : vc * KT) + (this.metric ? 'km/h' : 'kt') + (T.radar && T.radar.target === P ? '  ⚠鎖定你' : ''));
        }
        if (r.mini) { const sp = T.vel ? T.vel.len() : 0; lines.length = 0; lines.push(rng + '  ' + (!T.alive ? '已摧毀' : T.isGround && sp < 0.5 ? '靜止' : this.metric ? Math.round(sp * 3.6) + 'km/h' : Math.round(sp * KT) + 'kt')); }
        const lh = fs + 4, h = lines.length * lh + (r.mini ? 4 : 8);
        g.fillStyle = 'rgba(4,10,8,0.55)'; g.fillRect(r.x + 1, r.y + r.h - h - 1, r.w - 2, h);
        g.textAlign = 'left'; g.fillStyle = '#d8ffe4';
        lines.forEach((t, i) => g.fillText(t, r.x + pad, r.y + r.h - h + 4 + i * lh, r.w - pad * 2));
      } else {
        g.textAlign = 'center'; g.fillStyle = 'rgba(200,255,215,0.8)';
        g.fillText(r.mini ? '沒有目標' : '機頭方向（沒有目標）', cx, r.y + r.h - fs - (r.mini ? 4 : 8));
      }
      g.restore();
    }

    gunSight(bs, P, tg) {
      const g = this.g, s = this.s;
      const mv = P.t.gun.mv, fwd = P.q.forward();
      const k = 4.6e-4 * FL.atmosphere(P.pos.y).rho / 1.225;
      const V0 = mv;
      const tAt = (r) => (Math.exp(k * r) - 1) / (k * V0);
      // EEGS 漏斗：翼展 10 m 在各距離的寬度
      this.pen(0.9, 1.4);
      const pts = [];
      for (const r of [200, 350, 500, 700, 900, 1200]) {
        const t = tAt(r);
        const p = fwd.clone().scale(r);
        p.y -= 0.5 * 9.81 * t * t;
        const sp = this.pd(p.clone().normalize());
        if (!sp) continue;
        const half = 5 / r * this.f;
        pts.push({ x: sp.x, y: sp.y, h: half });
      }
      if (pts.length > 1) {
        for (const sd of [-1, 1]) {
          g.beginPath();
          pts.forEach((p, i) => { const x = p.x + sd * p.h; if (i) g.lineTo(x, p.y); else g.moveTo(x, p.y); });
          g.stroke();
        }
      }
      // 前置瞄準點（有鎖定時考慮目標運動）
      let rng = 600, pipDir;
      if (tg) {
        rng = tg.pos.dist(P.pos);
        const t = tAt(Math.min(rng, 2500));
        const pb = fwd.clone().scale(Math.min(rng, 2500));
        pb.y -= 0.5 * 9.81 * t * t;
        pb.addScaled(Vec3.sub(P.vel, tg.vel), t);
        pipDir = pb.normalize();
      } else {
        const t = tAt(rng);
        const pb = fwd.clone().scale(rng); pb.y -= 0.5 * 9.81 * t * t;
        pipDir = pb.normalize();
      }
      const pp = this.pd(pipDir);
      if (pp) {
        this.pen(1, 1.8);
        const r = 18 * s;
        g.beginPath(); g.arc(pp.x, pp.y, r, 0, Math.PI * 2); g.stroke();
        g.beginPath(); g.arc(pp.x, pp.y, 1.8 * s, 0, Math.PI * 2); g.fill();
        if (tg) {
          const frac = clamp(rng / 3600, 0, 1);
          g.lineWidth = 3.2 * s;
          g.beginPath(); g.arc(pp.x, pp.y, r - 4 * s, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2); g.stroke();
          if (rng < 1100 && this.blink) this.text('IN RNG', pp.x, pp.y + r + 14 * s, 12);
        }
      }
    }

    irSeeker(bs, hudR) {
      const g = this.g, s = this.s, S = this.av.seeker;
      let p = { x: bs.x, y: bs.y };
      if (S.target) { const q = this.R.project(S.target.pos); if (q) p = q; }
      const r = 15 * s;
      this.pen(1, 1.8);
      if (S.state === 'search') {
        g.setLineDash([4 * s, 4 * s]);
        g.beginPath(); g.arc(bs.x, bs.y, hudR * 0.18, 0, Math.PI * 2); g.stroke();
        g.setLineDash([]);
      }
      if (S.state === 'track' || (S.state === 'lock' && this.blink)) {
        g.beginPath(); g.moveTo(p.x, p.y - r); g.lineTo(p.x + r, p.y); g.lineTo(p.x, p.y + r); g.lineTo(p.x - r, p.y); g.closePath(); g.stroke();
      }
      if (S.state === 'lock') this.cue('SHOOT', bs.x, bs.y + hudR * 0.66 * this.kb);
    }

    dlzScale(bs, hudR, w, P, tg) {
      const g = this.g, s = this.s;
      const z = FL.weapons.dlz(w, P, tg);
      const rng = tg.pos.dist(P.pos);
      const top = z.rmax * 1.25;
      const x = bs.x + hudR * 0.66, y0 = bs.y + hudR * 0.45, h = hudR * 0.75;
      const Y = (r) => y0 - clamp(r / top, 0, 1) * h;
      this.pen(1, 1.6);
      this.line(x, Y(z.rmin), x, Y(z.rmax));
      this.line(x, Y(z.rmax), x + 8 * s, Y(z.rmax));
      this.line(x, Y(z.rmin), x + 8 * s, Y(z.rmin));
      g.fillRect(x - 3 * s, Y(z.rne) - 2 * s, 11 * s, 4 * s);
      const ry = Y(rng);
      g.beginPath(); g.moveTo(x - 4 * s, ry); g.lineTo(x - 14 * s, ry - 6 * s); g.lineTo(x - 14 * s, ry + 6 * s); g.closePath(); g.stroke();
      const inRange = rng < z.rmax && rng > z.rmin;
      // ASE 圈（AIM-120）
      if (FL.MISSILES[w].seeker === 'ARH') {
        const r = hudR * (inRange ? 0.32 : 0.16);
        g.beginPath(); g.arc(bs.x, bs.y, r, 0, Math.PI * 2); g.stroke();
        const lead = Vec3.sub(tg.pos.clone().addScaled(tg.vel, Math.min(rng / 900, 30)), P.pos).normalize();
        const sp = this.pd(lead);
        if (sp) {
          const dx = clamp(sp.x - bs.x, -hudR * 0.6, hudR * 0.6), dy = clamp(sp.y - bs.y, -hudR * 0.6, hudR * 0.6);
          g.beginPath(); g.arc(bs.x + dx, bs.y + dy, 4 * s, 0, Math.PI * 2); g.fill();
        }
      }
      if (inRange && (rng > z.rne || this.blink)) this.cue('SHOOT', bs.x, bs.y + hudR * 0.66 * this.kb);
    }

    /* ================= 外部視角 ================= */
    external() {
      const s = this.s, P = this.P, d = P.data, W = this.W;
      const wide = this.pan && !this.dk.port;      // 橫式儀表板轉頭時：左上是訊息，資料框放右上
      const x = wide ? this.W - this.safe.r - 172 * s : 22 * s, y = wide ? this.safe.t + 30 * s : Math.max(this.H * 0.3, 150 * s);
      const g = this.g;
      g.globalAlpha = 1; g.shadowBlur = 0;
      g.fillStyle = 'rgba(10,16,14,0.45)';
      g.fillRect(x - 8 * s, y - 20 * s, 168 * s, 128 * s);
      this.pen(1);
      const spd = this.metric ? Math.round(d.cas * 3.6) + ' km/h' : Math.round(d.cas * KT) + ' kt';
      const alt = this.metric ? fmt(Math.round(d.alt)) + ' m' : fmt(Math.round(d.alt * FT / 10) * 10) + ' ft';
      this.text('SPD ' + spd, x, y, 14, 'left');
      this.text('ALT ' + alt, x, y + 20 * s, 14, 'left');
      this.anchors.g = { x: x + 60 * s, y: y + 40 * s, r: 30 };
      this.anchors.weapon = { x: x + 50 * s, y: y + 80 * s, r: 30 };
      this.text('M ' + d.mach.toFixed(2) + '   G ' + P.nz.toFixed(1), x, y + 40 * s, 14, 'left');
      this.text('HDG ' + String(Math.round(d.hdg / DEG) % 360).padStart(3, '0'), x, y + 60 * s, 14, 'left');
      const w = this.av.weapon;
      this.text(this.wname(w) + (FL.isBeam(w) ? (this.P.beamLock ? ' 過熱' : ' ') : ' ×') + this.av.count(w), x, y + 80 * s, 14, 'left');
      // 外部視角也畫火箭 / 炸彈的落點準星
      if (this.av.isDumb && this.av.count(w)) { const I = this.ccipPoint(w); if (I) this.ccipMark(I, w, this.H - 10 * s); }
      const tg = this.av.isAG ? this.av.ag.target : this.av.radar.target;
      if (tg) {
        const p = this.R.project(tg.pos);
        if (p && p.x > 0 && p.x < W && p.y > 0 && p.y < this.H) {
          const b = 13 * s;
          this.pen(1, 1.8);
          g.strokeRect(p.x - b, p.y - b, b * 2, b * 2);
          const rng = tg.pos.dist(P.pos);
          this.text((tg.isGround ? tg.t.tag : tg.callsign) + '  ' + (this.metric ? (rng / 1000).toFixed(1) + 'km' : (rng / 1852).toFixed(1) + 'nm'), p.x, p.y + b + 12 * s, 12);
        }
      }
    }

    targetLabels() {
      const g = this.g, s = this.s, P = this.P;
      for (const a of this.world.aircraft) {
        if (a === P || a.crashed) continue;
        const rng = a.pos.dist(P.pos);
        if (rng > 60000) continue;
        const p = this.R.project(a.pos);
        if (!p || p.x < 0 || p.y < 0 || p.x > this.W || p.y > this.H || this.inScope(p)) continue;
        const hostile = a.side !== P.side;
        g.globalAlpha = a.alive ? 0.85 : 0.35; g.shadowBlur = 0;
        g.strokeStyle = a.isSanta ? '#ffd35a' : a.isUFO ? '#7dffb0' : a.isHero ? '#ffb46b' : hostile ? '#ff6b5e' : '#7fc8ff'; g.fillStyle = g.strokeStyle;
        g.lineWidth = 1.4 * s;
        const r = 9 * s;
        if (this.av.radar.target === a) continue;
        g.beginPath(); g.moveTo(p.x, p.y - r); g.lineTo(p.x + r, p.y); g.lineTo(p.x, p.y + r); g.lineTo(p.x - r, p.y); g.closePath(); g.stroke();
        g.font = `${Math.round(11 * s)}px "B612", monospace`; g.textAlign = 'center'; g.textBaseline = 'top';
        const tag = a.isSanta ? 'SANTA ' : a.isUFO ? 'UFO ' : a.isHero ? '阿伯 ' : a.isROC ? a.t.short + ' ' : a.t.tag ? a.t.tag + ' ' : '';
        g.fillText(tag + (this.metric ? (rng / 1000).toFixed(1) + 'km' : (rng / 1852).toFixed(1) + 'nm'), p.x, p.y + r + 3 * s);
      }
      // 飛彈
      for (const m of this.world.missiles) {
        if (!m.alive || m.owner === P) continue;
        const p = this.R.project(m.pos);
        if (!p) continue;
        const rng = m.pos.dist(P.pos);
        if (rng > 15000) continue;
        g.globalAlpha = 0.9; g.strokeStyle = '#ffb04a'; g.lineWidth = 1.5 * s;
        g.beginPath(); g.arc(p.x, p.y, 7 * s, 0, Math.PI * 2); g.stroke();
      }
      g.globalAlpha = 1;
    }

    /* ================= 雷達 MFD ================= */
    // 座艙螢幕：把 200×200 的虛擬畫面以仿射變換貼到 3D 顯示器上；看不到或太小時回傳 false
    onScreen(quad, fn, vw = 200, vh = 200) {
      if (!quad) return false;
      const p = quad.map(v => this.R.projectIn(v)); if (p.some(q => !q)) return false;
      const cx = (p[0].x + p[1].x + p[2].x + p[3].x) / 4, cy = (p[0].y + p[1].y + p[2].y + p[3].y) / 4;
      const ax = (p[1].x - p[0].x + p[2].x - p[3].x) / 2, ay = (p[1].y - p[0].y + p[2].y - p[3].y) / 2, bx = (p[3].x - p[0].x + p[2].x - p[1].x) / 2, by = (p[3].y - p[0].y + p[2].y - p[1].y) / 2;
      const w = Math.hypot(ax, ay), h = Math.hypot(bx, by);
      if (cx < -w || cx > this.W + w || cy - h * 0.18 > this.H || cy < -h || ax * by - ay * bx < 40) return false;
      const g = this.g, d = this.dpr, sv = [this.s, this.color];
      g.save(); g.setTransform(d * ax / vw, d * ay / vw, d * bx / vh, d * by / vh, d * (cx - ax / 2 - bx / 2), d * (cy - ay / 2 - by / 2));
      g.beginPath(); g.rect(0, 0, vw, vh); g.clip(); this.s = 1.25; g.globalAlpha = 1; g.shadowBlur = 0;
      fn(); g.restore(); this.s = sv[0]; this.color = sv[1];
      return true;
    }
    // 座艙顯示器：左 = 雷達、右 = 威脅警告、中央 = 資料顯示窗
    screens() {
      const C = this.game.cockpit; this.inCk = null; if (!C) return;
      if (C.deck) { FL.deck.paint(this, C); this.inCk = { radar: true, rwr: !!C.deck.rwr }; return; }
      const a = this.onScreen(C.radar, () => { this.g.fillStyle = '#04120c'; this.g.fillRect(0, 0, 200, 200); this.mfd({ x0: 0, y0: 0, size: 200 }); });
      const b = this.onScreen(C.rwr, () => { this.g.fillStyle = '#04120c'; this.g.fillRect(0, 0, 200, 200); this.rwr({ cx: 100, cy: 100, r: C.st === 'E' ? 92 : 84 }); });
      if (C.ded) this.onScreen(C.ded, () => this.dedPage(), 240, 66);
      this.inCk = { radar: a, rwr: b };
    }
    // 資料顯示窗：基地方位 / 距離、油量、時間
    dedPage() {
      const g = this.g, P = this.P, dx = -P.pos.x, dz = -P.pos.z, km = Math.hypot(dx, dz) / 1000, brg = Math.round(((Math.atan2(dx, -dz) / DEG) + 360) % 360), t = new Date(), z = (n) => String(n).padStart(2, '0');
      g.fillStyle = '#071008'; g.fillRect(0, 0, 240, 66); g.fillStyle = '#9dff8f'; g.font = 'bold 15px "B612 Mono", "Consolas", monospace'; g.textBaseline = 'middle'; g.textAlign = 'left';
      g.fillText('BASE ' + String(brg || 360).padStart(3, '0') + '\u00b0 ' + (this.metric ? km.toFixed(1) + 'KM' : (km / 1.852).toFixed(1) + 'NM'), 8, 15);
      g.fillText('FUEL ' + (this.metric ? Math.round(P.fuel) + 'KG' : fmt(Math.round(P.fuel * 2.20462 / 10) * 10) + 'LB'), 8, 34); g.fillText('M ' + (P.data.mach || 0).toFixed(2) + '  G ' + (P.nz || 0).toFixed(1), 8, 53);
      g.textAlign = 'right'; g.fillText(z(t.getHours()) + ':' + z(t.getMinutes()), 232, 53); g.fillText(P.gearPos > 0.5 ? 'GEAR' : this.wname(this.av.weapon || 'GUN', true), 232, 34);
    }

    mfd(box) {
      const g = this.g, s = this.s, P = this.P, R = this.av.radar;
      if (!box && this.inCk && this.inCk.radar) return;      // 已經畫在座艙螢幕上
      const size = box ? box.size : clamp(Math.min(this.W, this.H) * (this.compact ? 0.2 : 0.25), 96, 230);
      const x0 = box ? box.x0 : this.dk ? this.W - this.safe.r - size - 12 * s : 12 * s, y0 = box ? box.y0 : this.dk ? this.safe.t + 160 * s : this.H - size - 12 * s;
      if (!box && this.game.touchUI && this.compact) return this.miniRadar(size);
      g.globalAlpha = 1; g.shadowBlur = 0;
      if (!box) { g.fillStyle = 'rgba(6,12,10,0.72)'; g.fillRect(x0, y0, size, size); }
      g.strokeStyle = 'rgba(120,255,150,0.35)'; g.lineWidth = 1; g.strokeRect(x0, y0, size, size);
      // 自動距離刻度
      let scale = this.rangeScale;
      if (R.target) {
        const rkm = R.target.pos.dist(P.pos) / 1000;
        if (rkm > scale * 0.9) scale = rkm < 75 ? 80 : 160;
        else if (rkm < scale * 0.35 && scale > 20) scale = scale / 2;
        this.rangeScale = scale;
      }
      const X = (az) => x0 + size / 2 + az / (60 * DEG) * size * 0.46;
      const Y = (r) => y0 + size - 8 - r / (scale * 1000) * (size - 20);
      g.strokeStyle = 'rgba(120,255,150,0.18)';
      for (let i = 1; i < 4; i++) { const yy = Y(scale * 1000 * i / 4); this.line(x0 + 4, yy, x0 + size - 4, yy); }
      for (const a of [-30, 0, 30]) this.line(X(a * DEG), y0 + 12, X(a * DEG), y0 + size - 8);
      g.fillStyle = '#9fffb8';
      g.font = `${Math.round(10 * s + 1)}px "B612", monospace`; g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillText(String(scale) + (this.metric ? 'km' : 'km'), x0 + 4, y0 + 3);
      g.textAlign = 'right'; g.fillText(R.mode, x0 + size - 4, y0 + 3);
      for (const c of R.contacts) {
        const rel = P.q.invRotate(Vec3.sub(c.ac.pos, P.pos));
        const az = Math.atan2(rel.x, -rel.z);
        if (c.R > scale * 1000) continue;
        const x = X(az), y = Y(c.R);
        const locked = R.target === c.ac;
        g.fillStyle = locked ? '#ffffff' : '#9fffb8';
        const b = locked ? 5 : 3.5;
        g.fillRect(x - b, y - b, b * 2, b * 2);
        // 目標航向線
        const tr = P.q.invRotate(c.ac.vel.clone().normalize());
        g.strokeStyle = g.fillStyle; g.lineWidth = 1.2;
        this.line(x, y, x + tr.x * 12, y + tr.z * 12);
        if (locked) {
          g.font = `${Math.round(10 * s + 1)}px "B612", monospace`; g.textAlign = 'left'; g.textBaseline = 'middle';
          g.fillText(String(Math.round(c.ac.pos.y * (this.metric ? 0.001 : FT / 1000))), x + 8, y);
        }
      }
      // 自機飛彈
      for (const m of this.world.missiles) {
        if (m.owner !== P || !m.alive) continue;
        const rel = P.q.invRotate(Vec3.sub(m.pos, P.pos));
        const az = Math.atan2(rel.x, -rel.z), r = rel.len();
        if (Math.abs(az) > 60 * DEG || r > scale * 1000) continue;
        g.fillStyle = '#ffffff'; g.fillRect(X(az) - 1.5, Y(r) - 1.5, 3, 3);
      }
    }

    miniRadar(size) { void size; }

    /* ================= RWR ================= */
    rwr(box) {
      const g = this.g, s = this.s, av = this.av;
      const touch = this.game.touchUI && !box, sf = this.safe;
      if (!box && this.inCk && this.inCk.rwr && (!touch || this.pan)) return;
      const r = box ? box.r : touch ? clamp(Math.min(this.W, this.H) * 0.12, 28, 56) : clamp(Math.min(this.W, this.H) * (this.compact ? 0.1 : 0.12), 46, 100);
      const portrait = this.H > this.W;
      // 觸控：貼齊右上角（油門與按鈕都在下方），直向時避開教學卡片
      const cx = box ? box.cx : touch ? this.W - sf.r - 10 - r : this.W - r - 16 * s;
      const cy = box ? box.cy : touch ? (portrait ? Math.max(sf.t + 8 + r, (this.game.msgTop || 0) + r + 12) : sf.t + 6 + r) : this.H - r - 16 * s;
      g.globalAlpha = 1; g.shadowBlur = 0;
      g.fillStyle = 'rgba(6,12,10,0.72)';
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(120,255,150,0.35)'; g.lineWidth = 1;
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(cx, cy, r * 0.5, 0, Math.PI * 2); g.stroke();
      this.line(cx - 4, cy, cx + 4, cy); this.line(cx, cy - 4, cx, cy + 4);
      g.font = `bold ${Math.round(r * 0.2)}px "B612", monospace`; g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const t of av.rwr) {
        const rr = r * clamp(0.35 + t.d / 110000, 0.3, 0.88);
        const x = cx + Math.sin(t.brg) * rr, y = cy - Math.cos(t.brg) * rr;
        g.fillStyle = t.locked ? '#ffd35a' : '#9fffb8';
        g.fillText(t.sym, x, y);
        if (t.locked) {
          g.strokeStyle = '#ffd35a'; g.lineWidth = 1.4;
          const b = r * 0.16;
          g.beginPath(); g.moveTo(x, y - b); g.lineTo(x + b, y); g.lineTo(x, y + b); g.lineTo(x - b, y); g.closePath(); g.stroke();
        }
      }
      if (av.missileWarn) {
        const b = av.missileWarnBrg;
        const x = cx + Math.sin(b) * r * 0.7, y = cy - Math.cos(b) * r * 0.7;
        if (this.blink) { g.fillStyle = '#ff4b3e'; g.fillText('M', x, y); }
        g.strokeStyle = '#ff4b3e'; g.lineWidth = 2;
        this.line(cx, cy, cx + Math.sin(b) * r * 0.95, cy - Math.cos(b) * r * 0.95);
      }
      g.fillStyle = '#9fffb8'; g.font = `${Math.round(10 * s + 1)}px "B612", monospace`;
      if (touch) { g.textAlign = 'right'; g.fillText('FLR ' + this.P.flares + ' CHF ' + this.P.chaff, this.W - sf.r - 8, cy + r + 9 * s); }
      else if (box) { g.font = 'bold 13px "B612", monospace'; g.textAlign = 'left'; const k = box.k || 200; g.fillText('F' + this.P.flares, 5, k - 10); g.textAlign = 'right'; g.fillText('C' + this.P.chaff, k - 5, k - 10); }
      else g.fillText('FLR ' + this.P.flares + '  CHF ' + this.P.chaff, cx, cy - r - 10 * s);
    }

    /* ================= 狀態列 ================= */
    status() {
      if (this.noStat()) return;
      const g = this.g, s = this.s, P = this.P;
      const e = P.eng;
      const thr = P.ctl.throttle;
      const ab = e.ab > 0.02 ? 'AB' + Math.max(1, Math.ceil(e.ab * 5)) : (thr > FL.MIL_DETENT - 0.01 ? 'MIL' : Math.round(thr / FL.MIL_DETENT * 100) + '%');
      const fuel = this.metric ? fmt(Math.round(P.fuel)) + ' kg' : fmt(Math.round(P.fuel * 2.20462 / 10) * 10) + ' lb';
      const ff = this.metric ? (e.flow * 60).toFixed(0) + ' kg/min' : fmt(Math.round(e.flow * 3600 * 2.20462 / 100) * 100) + ' pph';
      let line = this.compact || this.pan ? ab + '  FF ' + ff + '  ' + fuel : 'RPM ' + Math.round(e.rpm * 100) + '%   ' + ab + '   FF ' + ff + '   FUEL ' + fuel;
      if (P.isJetpack) {
        const pw = e.ab > 0.02 ? '衝刺 ' + Math.round(e.ab * 100) + '%' : thr < 0.02 ? '懸停' : '推力 ' + Math.round(thr / FL.MIL_DETENT * 100) + '%';
        line = P.t.name + '  ' + pw + '   ' + (P.t.fuelLabel || '燃料') + ' ' + Math.round(P.fuel / P.t.fuelMax * 100) + '%' + (P.onGround ? '   著陸中' : '');
      }
      const y = this.game.touchUI
        ? (this.H > this.W && this.game.msgTop ? this.game.msgTop + 14 * s : Math.max(this.safe.t, this.sy0) + 12 * s)
        : this.H - 14 * s;
      this.anchors.status = { x: this.sx, y, r: 34 };
      g.globalAlpha = 0.95; g.shadowBlur = 0;
      g.font = `${Math.round(12 * s)}px "B612", monospace`; g.textAlign = 'center'; g.textBaseline = 'middle';
      const w = Math.min(g.measureText(line).width + 20, this.sw);
      g.fillStyle = 'rgba(6,12,10,0.6)'; g.fillRect(this.sx - w / 2, y - 11 * s, w, 22 * s);
      g.fillStyle = e.ab > 0.02 ? '#ffcf6b' : '#bfffcf';
      g.fillText(line, this.sx, y, w - 8);
      // 油門條
      const bx = this.sx + w / 2 + 8, bh = 18 * s;
      if (!this.game.touchUI) {
        g.fillStyle = 'rgba(6,12,10,0.6)'; g.fillRect(bx, y - bh / 2, 8 * s, bh);
        g.fillStyle = thr > FL.MIL_DETENT ? '#ffcf6b' : '#bfffcf';
        g.fillRect(bx, y + bh / 2 - bh * thr, 8 * s, bh * thr);
      }
    }

    // 武器顯示名稱（噴射背包：衝鋒槍 / 火箭筒）
    wname(w, short) {
      const P = this.P;
      if (w === 'GUN') return P && P.isJetpack ? (P.t.gun.name === '衝鋒槍' && short ? 'SMG' : P.t.gun.name) : 'GUN';
      if (w === 'RPG') return short ? 'RPG' : '火箭筒';
      if (w === 'LASER') return short ? 'LASER' : (P && P.beams && P.beams.LASER ? P.beams.LASER.name : '電漿雷射');
      if (w === 'BREATH') return short ? 'FIRE' : '火焰吐息';
      if (FL.MISSILES[w] && FL.MISSILES[w].rocket) return FL.MISSILES[w].name;
      if (w === 'HYDRA') return short ? 'RKT' : '70mm 火箭';
      if (w === 'MK-82') return short ? 'MK82' : 'Mk 82 炸彈';
      if (w === 'AGM-88') return short ? 'HARM' : 'AGM-88';
      return short ? w.replace('AIM-', '') : w;
    }

    /* ================= 訊息 ================= */
    messages() {
      const g = this.g, s = this.s, w = this.world;
      const now = w.time;
      const list = w.messages.filter(m => now - m.t < m.dur).slice(this.sy0 ? -2 : this.pan ? -3 : -4);
      const x0 = this.mw ? this.mx : this.game.touchUI ? Math.max(62, this.safe.l + 62) : 14 * s;
      // 訊息排在上方橫幅堆疊（戰況／追擊／自動降落）之後，避免 FOX·SPLASH 與橫幅疊字
      let y = Math.max(this.game.msgTop ? this.game.msgTop + 16 * s : (this.game.touchUI ? 24 : 22) * s,
        (this.stackY || 0) + 14 * s, (this.my || 0) + 12 * s);
      g.shadowBlur = 0; g.textAlign = 'left'; g.textBaseline = 'middle';
      const mw = this.mw || this.W - x0 - 8;      // 橫式儀表板：太長就折成兩行
      for (const m of list) {
        const age = now - m.t;
        const a = clamp(Math.min(age * 6, (m.dur - age) * 2), 0, 1);
        const col = { ok: '#8dffa8', warn: '#ffd35a', alert: '#ff6b5e', dim: '#b9c6bf', info: '#ffffff' }[m.kind] || '#fff';
        g.font = `600 ${Math.round(14 * s)}px "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif`;
        const full = g.measureText(m.text).width, two = !!this.mw && full + 20 * s > mw, L = two ? wrap(g, m.text, mw - 20 * s) : [m.text];
        const tw = Math.min((two ? Math.max(...L.map(t => g.measureText(t).width)) : full) + 20 * s, mw), h = 24 * s + (L.length - 1) * 19 * s;
        g.globalAlpha = a * 0.6; g.fillStyle = '#05090a';
        g.fillRect(x0, y - 12 * s, tw, h);
        g.globalAlpha = a; g.fillStyle = col;
        L.forEach((t, i) => g.fillText(t, x0 + 10 * s, y + i * 19 * s, tw - 16 * s));
        y += h + 4 * s;
      }
      g.globalAlpha = 1;
    }

    /* ================= 警告 ================= */
    warnings() {
      const g = this.g, s = this.s, P = this.P, d = P.data, av = this.av;
      const list = [];
      if (P.alive && !P.onGround && !P.isJetpack) {
        let ttg = Infinity;
        for (const t of [0.5, 1, 2, 3, 4, 5]) {
          const p = P.pos.clone().addScaled(P.vel, t);
          if (p.y < FL.terrain.surface(p.x, p.z) + 15) { ttg = t; break; }
        }
        const landing = P.gearPos > 0.9 && d.vs > -6 && Math.abs(d.roll) < 20 * DEG;
        if (ttg < 5 && !landing) list.push(['PULL UP', '#ff4b3e', true]);
        if (d.cas * KT < 130 && P.gearPos < 0.5 && d.agl > 30) list.push(['LOW SPEED', '#ffd35a', true]);
        if (P.gearPos < 0.5 && d.agl < 250 && d.cas * KT < 200 && d.vs < -2) list.push(['GEAR', '#ffd35a', true]);
        if (d.cas * KT > 800) list.push(['OVERSPEED', '#ffd35a', true]);
        if (P.gearPos > 0.2 && d.cas * KT > 300) list.push(['GEAR SPEED', '#ffd35a', true]);
        this.pullUp = ttg < 5 && !landing;
      } else this.pullUp = false;
      // 自動防撞地接手中：兩個向內的箭頭夾住機頭（F-16 Auto-GCAS 的拉起提示）
      if (this.gcasOn && P.alive) {
        const cx = this.ax, cy = this.ay, a = 44 * s, b = 24 * s;
        g.save(); g.shadowBlur = 0; g.strokeStyle = '#ff4b3e'; g.lineWidth = 3.2 * s; g.lineJoin = 'miter'; g.globalAlpha = this.blink ? 1 : 0.5;
        g.beginPath(); for (const k of [-1, 1]) { g.moveTo(cx + k * (a + b), cy - b); g.lineTo(cx + k * a, cy); g.lineTo(cx + k * (a + b), cy + b); } g.stroke(); g.restore();
        list.length = 0; list.push(['FLYUP 自動拉起', '#ff4b3e', false]);
      }
      const bingo = Math.min(700, P.t.fuelMax * 0.2);
      if (P.fuel < bingo && P.alive) list.push([P.fuel <= 0 ? 'FUEL OUT' : 'BINGO FUEL', '#ffd35a', P.fuel < bingo * 0.43]);
      if (av.missileWarn && P.alive) {
        list.push(['MISSILE ' + (av.missileWarnDist / 1000).toFixed(1) + 'km', '#ff4b3e', true]);
        if (av.missileWarnHot) {
          // 飛彈快到了：提示該做什麼，畫面邊緣紅光緩緩脈動（越近越快，最快每秒 3 次；關靜音也看得到）
          list.push([P.flares > 0 || P.chaff > 0 ? '急轉＋熱焰！' : '急轉！', '#ffd35a', false]);
          const W = this.W, yb = this.dk ? this.vb(W / 2) : this.H, b = Math.min(W, yb) * 0.2, t0 = this.safe.t || 0;
          const k = 0.5 + 0.5 * Math.sin(this.game.time * (av.missileWarnTtg < 2.5 ? 3 : 2) * 6.2832), a = (0.2 + 0.26 * k).toFixed(3);
          const band = (x0, y0, x1, y1, rx, ry, rw, rh) => { const gr = g.createLinearGradient(x0, y0, x1, y1); gr.addColorStop(0, 'rgba(255,40,24,' + a + ')'); gr.addColorStop(1, 'rgba(255,40,24,0)'); g.fillStyle = gr; g.fillRect(rx, ry, rw, rh); };
          g.save(); g.shadowBlur = 0; g.globalAlpha = 1;
          band(0, 0, b, 0, 0, 0, b, yb); band(W, 0, W - b, 0, W - b, 0, b, yb); band(0, t0, 0, t0 + b * 0.8, 0, 0, W, t0 + b * 0.8);
          if (!this.pan) band(0, yb, 0, yb - b * 0.8, 0, yb - b * 0.8, W, b * 0.8);
          g.restore();
        }
      }
      if (P.hp < 50 && P.alive) list.push(['DAMAGE ' + Math.round(P.hp) + '%', '#ff8b5e', false]);
      g.shadowBlur = 0; g.textAlign = 'center'; g.textBaseline = 'middle';
      let y = this.pan ? this.ay - this.dk.hudR * 0.52 : this.H * 0.3;
      for (const [t, c, bl] of list) {
        if (bl && !this.blink) { y += 34 * s; continue; }
        g.font = `bold ${Math.round(24 * s)}px "B612", monospace`;
        g.globalAlpha = 0.95; g.fillStyle = c;
        g.fillText(t, this.W / 2, y);
        y += 34 * s;
      }
      g.globalAlpha = 1;
    }

    /* ================= G 視覺 / 雲中 ================= */
    vision() {
      const g = this.g, P = this.P, W = this.W, H = this.H;
      const grey = smoothstep(0.42, 1.0, P.gStress);
      const red = smoothstep(0.4, 1.0, P.redStress);
      if (P.gloc > 0) {
        g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
        g.fillStyle = '#556'; g.font = `${Math.round(16 * this.s)}px "PingFang TC", sans-serif`; g.textAlign = 'center';
        g.fillText('G-LOC … 失去意識 ' + P.gloc.toFixed(1) + ' s', W / 2, H / 2);
        return;
      }
      const vig = (col, k) => {
        const r0 = Math.max(W, H) * (0.75 - 0.6 * k), r1 = Math.max(W, H) * (0.95 - 0.35 * k);
        const grd = g.createRadialGradient(W / 2, H / 2, Math.max(r0, 1), W / 2, H / 2, Math.max(r1, r0 + 1));
        grd.addColorStop(0, col.replace('A', '0'));
        grd.addColorStop(1, col.replace('A', String(Math.min(1, k * 1.2))));
        g.globalAlpha = 1; g.fillStyle = grd; g.fillRect(0, 0, W, H);
        g.fillStyle = col.replace('A', String(k * k * 0.75)); g.fillRect(0, 0, W, H);
      };
      if (grey > 0) vig('rgba(8,8,10,A)', grey);
      if (red > 0) vig('rgba(140,0,0,A)', red);
      const hitT = P.time - (P.lastHitT === undefined ? -9 : P.lastHitT);
      if (hitT < 0.4) { g.globalAlpha = (0.4 - hitT) * 0.8; g.fillStyle = '#ff2a1a'; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
    }
  }

  FL.HUD = HUD;
})(window.FL);
