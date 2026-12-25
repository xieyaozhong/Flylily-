'use strict';
/*
 * 航空母艦：
 *  - 友軍航艦（停泊）：可降落在斜角甲板上（觸艦後自動勾住攔截索），停妥收油門由甲板人員整備（彈藥、油料、機體），
 *    整備後推到全推力即由彈射器彈射起飛。有近迫武器（CIWS）會對來襲敵機與巨怪開火。
 *  - 敵方航艦（巡航）：定期以彈射器放出艦載機（Su-27 系列），有艦對空飛彈與近迫武器。用 AGM-65 擊沉（約 4 枚）。
 * 甲板會加入地形表面（FL.terrain.surface / onPavement），因此飛機能像在跑道上一樣在甲板上滑行與整備。
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand } = FL;
  const GEO = FL.geodata.CARRIER;
  const GT = FL.GROUND_TYPES;

  GT.CVN = { name: '友軍航空母艦', tag: '航艦', mesh: 'g_cvn', domain: 'sea', hp: 100, armor: 6, gunArmor: 80, len: 334, r: 22, h: 60, cy: 10, draft: 11, speed: 0,
    aaa: { range: 2400, maxAgl: 2500, rate: 50, burst: [1.0, 1.8], rest: [1.0, 2.0], mv: 1100, dmg: 4, disp: 0.004, muzzle: [22, 21.7, -150] },
    gun: { name: 'CIWS 方陣快砲' },
    parts: [{ mesh: 'g_radar_l', pos: [17, 52.5, 6], axis: 'y', rate: 1.2 }] };
  GT.CVR = { name: '敵方航空母艦', tag: '敵航艦', mesh: 'g_cvr', domain: 'sea', hp: 100, armor: 6, gunArmor: 80, len: 306, r: 22, h: 60, cy: 10, draft: 10, speed: 6,
    radar: { range: 50000, sym: 'CV', minAgl: 25 }, sam: { type: 'SA-N-7', n: 16, salvo: 9, range: 20000, minRange: 2500, maxAlt: 14000, minAgl: 28, react: 5 },
    aaa: { range: 2200, maxAgl: 2500, rate: 45, burst: [1.0, 1.6], rest: [1.2, 2.2], mv: 1100, dmg: 4, disp: 0.004, muzzle: [20, 21.7, -112] },
    gun: { name: 'AK-630 近迫武器' },
    parts: [{ mesh: 'g_radar_l', pos: [16.5, 47.5, 2], axis: 'y', rate: 1.5 }], launch: [0, 23, -100] };

  /* ---------- 甲板加入地形表面 ---------- */
  const TR = FL.terrain;
  const surf0 = TR.surface, pave0 = TR.onPavement;
  TR.decks = [];
  TR.surfaceNoDeck = surf0;
  TR.deckAt = (x, z) => { for (const c of TR.decks) if (c.onDeck(x, z)) return c; return null; };
  TR.surface = (x, z) => { const s = surf0(x, z); if (!TR.decks.length) return s; const c = TR.deckAt(x, z); return c ? Math.max(s, c.deckY) : s; };
  TR.onPavement = (x, z) => pave0(x, z) || (TR.decks.length > 0 && !!TR.deckAt(x, z));

  function boxDist(l, b) {
    const dx = Math.max(b[0] - l.x, 0, l.x - b[1]), dy = Math.max(b[4] - l.y, 0, l.y - b[5]), dz = Math.max(b[2] - l.z, 0, l.z - b[3]);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  class Carrier extends FL.GroundUnit {
    constructor(type, opts = {}) {
      super(type, opts);
      this.isCarrier = true; this.G = GEO[type]; this.friendly = type === 'CVN';
      this.boxes = [this.G.hull, this.G.island].concat(this.G.rects.map(r => [r[0], r[1], r[2], r[3], this.G.bottom, this.G.top]));
      if (this.G.skiZ) this.boxes.push([-20, 20, this.G.skiZ[0], this.G.skiZ[1], this.G.bottom, this.G.top + this.G.ramp * 0.6]);
      this.wing = []; this.queue = []; this.launchT = opts.firstLaunch !== undefined ? opts.firstLaunch : 30; this.launches = 0;
      this.onLaunch = opts.onLaunch || null;
      this.arrest = false; this.cat = null; this.pOn = false;
      if (opts.deck) TR.decks.push(this);
    }
    get deckY() { return this.base.y + this.G.top; }
    // 世界 → 本地（x 右舷、z 往船艉為正、y 相對水線）
    local(p) {
      const dx = p.x - this.base.x, dz = p.z - this.base.z, c = Math.cos(this.hdg), s = Math.sin(this.hdg);
      return { x: dx * c + dz * s, y: p.y - this.base.y, z: -dx * s + dz * c };
    }
    world(lx, ly, lz) {
      const c = Math.cos(this.hdg), s = Math.sin(this.hdg);
      return new Vec3(this.base.x + lx * c - lz * s, this.base.y + ly, this.base.z + lx * s + lz * c);
    }
    onDeck(x, z) {
      if (!this.alive || this.sink > 0.4) return false;
      const dx = x - this.base.x, dz = z - this.base.z;
      if (dx * dx + dz * dz > 180 * 180) return false;
      const l = this.local({ x, y: 0, z });
      for (const r of this.G.rects) if (l.x >= r[0] && l.x <= r[1] && l.z >= r[2] && l.z <= r[3]) return true;
      return false;
    }
    // 艦體不會隨浪搖晃（甲板保持水平，方便降落）
    settle() {
      const b = this.base;
      b.y = -this.sink;
      this.roll = this.list; this.pitch = this.list * 0.25;
      this.q = Quat.fromEuler(this.hdg, this.pitch, this.roll);
      this.pos.copy(b).addScaled(this.q.up(), this.t.cy);
    }
    distTo(p) {
      const l = this.local(p);
      let d = Infinity;
      for (const b of this.boxes) d = Math.min(d, boxDist(l, b));
      return d;
    }
    segHit(a, b) {
      const L = a.dist(b), n = Math.max(2, Math.ceil(L / 3));
      for (let i = 0; i <= n; i++) { const p = Vec3.lerp(a, b, i / n); if (this.distTo(p) <= 0.3) return p; }
      return null;
    }
    // 目視線：不算自己的甲板
    los(p) {
      const a = this.world(0, 45, 0), n = 10;
      for (let i = 1; i < n; i++) {
        const k = i / n;
        if (surf0(a.x + (p.x - a.x) * k, a.z + (p.z - a.z) * k) > a.y + (p.y - a.y) * k) return false;
      }
      return true;
    }

    update(dt, world) {
      super.update(dt, world);
      if (this.gone) return;
      if (this.friendly) this.deckOps(dt, world); else this.airOps(dt, world);
    }

    /* ---------- 友軍航艦：攔截索、彈射器 ---------- */
    deckOps(dt, w) {
      const P = w.player, G = this.G;
      if (!P || !this.alive || P.isJetpack) { this.cat = null; this.arrest = false; return; }   // 噴射背包直接降落在甲板上，不用攔截索 / 彈射器
      const onThis = P.alive && P.onGround && TR.deckAt(P.pos.x, P.pos.z) === this;
      const l = this.local(P.pos);
      if (onThis && !this.pOn && !this.cat) {
        const gs = P.data.gs || P.vel.len();
        if (l.z > 60 && gs > 15) {
          let wi = 0, bd = 1e9;
          G.wires.forEach((z, i) => { const d = Math.abs(l.z - z); if (d < bd) { bd = d; wi = i; } });
          this.arrest = true;
          w.msg('勾住第 ' + (wi + 1) + ' 條攔截索！', 'ok', 3);
          w.sound('thud', { pos: P.pos.clone() });
          w.shake = Math.max(w.shake || 0, 0.5);
        } else if (gs > 25) w.msg('沒勾到攔截索！全推力重飛（Bolter）', 'alert', 3);
      }
      if (this.arrest) {
        if (!onThis) this.arrest = false;
        else {
          const v = P.vel.len(), nv = Math.max(0, v - 34 * dt);
          P.vel.scale(v > 0 ? nv / v : 0);
          if (nv < 0.6) {
            this.arrest = false; P.vel.set(0, 0, 0); P.ctl.brake = true;
            w.msg('攔截成功！收油門停妥，甲板人員會為你整備；整備後推到全推力即可彈射起飛', 'ok', 6);
          }
        }
      }
      // 彈射器：停在甲板上推全推力
      if (onThis && !this.cat && !this.arrest && (P.data.gs || 0) < 2 && P.ctl.throttle >= 0.9) {
        this.cat = { t: 0, v: 0, start: this.world(G.catX, G.top + P.t.gearH, G.catZ0) };
        w.msg('彈射器就位：保持全推力……', 'info', 2);
      }
      if (this.cat) {
        const c = this.cat, f = new Vec3(Math.sin(this.hdg), 0, -Math.cos(this.hdg));
        if (!P.alive) this.cat = null;
        else if (c.t < 1.8) {
          c.t += dt;
          P.pos.copy(c.start); P.vel.set(0, 0, 0); P.q = Quat.fromEuler(this.hdg, 0, 0);
          if (Math.random() < dt * 14) w.fx.wake(c.start.clone().addScaled(f, rand(5, 40)).add(new Vec3(rand(-2, 2), -1.5, 0)), 0.6);
          if (P.ctl.throttle < 0.85) { this.cat = null; w.msg('彈射取消', 'dim', 2); }
          else if (c.t >= 1.8) { w.msg('彈射！', 'ok', 1.5); w.sound('whoosh', { pos: P.pos.clone() }); w.shake = Math.max(w.shake || 0, 0.7); }
        } else {
          c.v += 30 * dt;
          const lz = this.local(P.pos).z;
          const along = c.start.clone().addScaled(f, G.catZ0 - lz);
          P.pos.x = along.x; P.pos.z = along.z;
          P.vel = f.clone().scale(c.v);
          P.q = Quat.fromEuler(this.hdg, 0, 0);
          if (lz < G.catZ1 + 2 || !onThis) {
            P.pos.addScaled(f, 3); P.pos.y = this.deckY + P.t.gearH + 0.5;
            P.q = Quat.fromEuler(this.hdg, 9 * DEG, 0);
            P.vel = f.clone().scale(c.v); P.vel.y = 4;
            P.onGround = false; P.ctl.brake = false;
            this.cat = null;
            w.msg('彈射升空！' + Math.round(c.v * 1.944) + ' kt — 收起落架', 'ok', 3);
          }
        }
      }
      this.pOn = onThis;
    }

    // 進場導引：回傳相對於降落點的位置（HUD 用）
    guide(P) {
      if (!this.alive || !P || !P.alive || P.onGround) return null;
      const G = this.G, L = G.land;
      const dx = L.x1 - L.x0, dz = L.z1 - L.z0, n = Math.hypot(dx, dz), ux = dx / n, uz = dz / n;
      const tz = 125, tx = L.x0 + dx * (tz - L.z0) / dz;
      const l = this.local(P.pos);
      const rx = l.x - tx, rz = l.z - tz;
      const along = -(rx * ux + rz * uz);                  // 降落點後方的距離
      const lat = rx * uz - rz * ux;                       // 正值 = 偏右
      if (along < 60 || along > 12000) return null;
      const h = l.y - G.top - P.t.gearH;
      const hdgL = this.hdg + Math.atan2(ux, -uz);
      return { along, lat, h, gsDev: Math.atan2(h, along) / DEG - 3.5, locDev: Math.atan2(lat, along + 400) / DEG, hdg: hdgL, carrier: this };
    }

    /* ---------- 敵方航艦：定期彈射艦載機 ---------- */
    airOps(dt, w) {
      if (!this.alive) { this.queue.length = 0; return; }
      this.wing = this.wing.filter(a => a.alive && !a.crashed);
      const dif = w.settings.difficulty;
      const maxW = dif === 'rookie' ? 2 : dif === 'ace' ? 6 : 4;
      this.launchT -= dt;
      if (this.launchT <= 0 && !this.queue.length) {
        this.launchT = dif === 'rookie' ? 140 : dif === 'ace' ? 80 : 105;
        if (this.wing.length <= maxW - 2 && this.onLaunch) { this.queue.push({ t: 0 }, { t: -4.5 }); this.launches++; this.announce = true; }
      }
      const G = this.G, f = new Vec3(Math.sin(this.hdg), 0, -Math.cos(this.hdg));
      for (let i = this.queue.length - 1; i >= 0; i--) {
        const q = this.queue[i];
        q.t += dt;
        if (q.t < 0) continue;
        if (!q.ac) {
          const p = this.world(0, G.top + 3, G.catZ0);
          q.ac = this.onLaunch(p, this.hdg, this);
          if (!q.ac) { this.queue.splice(i, 1); continue; }
          q.ac.launchT = 9; q.v = 15;
          this.wing.push(q.ac);
          if (this.announce && w.player) {
            this.announce = false;
            const d = w.player.pos.dist(this.pos);
            if (d < 70000) w.msg('敵航艦正在彈射艦載機！（方位 ' + String(Math.round(((Math.atan2(this.pos.x - w.player.pos.x, -(this.pos.z - w.player.pos.z)) / DEG) + 360) % 360)).padStart(3, '0') + '，' + (d / 1000).toFixed(0) + ' km）', 'alert', 4);
          }
        }
        const ac = q.ac;
        if (!ac.alive) { this.queue.splice(i, 1); continue; }
        // 沿甲板加速（含滑躍甲板的上揚）
        q.v += 34 * dt;
        const lz = this.local(ac.pos).z;
        const k = G.skiZ ? clamp((G.skiZ[1] - lz) / (G.skiZ[1] - G.skiZ[0]), 0, 1) : 0;
        const p = this.world(0, G.top + 3 + (G.ramp || 0) * k * k, lz);
        ac.pos.copy(p).addScaled(f, q.v * dt);
        ac.vel = f.clone().scale(q.v).addScaled(this.vel, 1);
        ac.q = Quat.fromEuler(this.hdg, (k * 12) * DEG, 0);
        if (Math.random() < dt * 10) w.fx.wake(ac.pos.clone().addScaled(f, 12).add(new Vec3(0, -2, 0)), 0.5);
        if (lz < G.catZ1) {
          ac.vel.y = 8; ac.q = Quat.fromEuler(this.hdg, 12 * DEG, 0);
          ac.ctl.throttle = 1; ac.launchT = 6;
          this.queue.splice(i, 1);
        }
      }
    }
  }

  // 降落導引：找最近的友軍航艦
  function guide(world) {
    const P = world.player;
    if (!P || !P.alive || P.onGround || P.gearPos < 0.5) return null;
    if (world.supply && world.supply.toStage) return null;      // 剛起飛、起落架還沒收：不是要進場
    let best = null;
    for (const u of world.ground) {
      if (!u.isCarrier || !u.friendly || !u.alive) continue;
      const g = u.guide(P);
      if (!g || Math.abs(FL.wrapPi(P.data.hdg - g.hdg)) > 70 * DEG) continue;
      if (!best || g.along < best.along) best = g;
    }
    return best;
  }

  function spawn(world, type, x, z, hdg, opts = {}) {
    const c = new Carrier(type, Object.assign({ deck: type === 'CVN' }, opts));
    c.place(x, z, hdg);
    world.ground.push(c);
    return c;
  }

  FL.Carrier = Carrier;
  FL.carrier = { spawn, guide, Carrier };
})(window.FL);
