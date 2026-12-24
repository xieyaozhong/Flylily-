'use strict';
/*
 * 地面與海上目標：
 *  - 戰車、補給卡車（可沿道路行進）、SA-8 防空飛彈車、ZSU-23-4 自走防空砲
 *  - 護衛艦（SA-N-7 艦對空飛彈 + 近迫武器）、飛彈巡邏艇（快砲）、貨輪
 * 碰撞體為膠囊（沿車身 / 船身方向的線段 + 半徑）；pos 為瞄準中心點，base 為地面接觸點 / 水線。
 * 防空系統需要目視線（會被地形遮蔽），雷達鎖定會出現在玩家的 RWR 上，干擾絲 / 側向飛行可中斷鎖定。
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand, wrapPi } = FL;
  const G = 9.80665;

  const GTYPES = {
    TANK: { name: 'T-72 主力戰車', tag: '戰車', mesh: 'g_tank', domain: 'land', hp: 100, armor: 1.5, gunArmor: 5, len: 6.9, r: 1.9, h: 2.3, speed: 9 },
    TRUCK: { name: 'Ural 補給卡車', tag: '卡車', mesh: 'g_truck', domain: 'land', hp: 40, armor: 0.8, gunArmor: 1, len: 7.4, r: 1.35, h: 2.9, speed: 13 },
    SAM: { name: 'SA-8 黃蜂防空飛彈車', tag: 'SAM', mesh: 'g_sa8', domain: 'land', hp: 60, armor: 1.1, gunArmor: 2, len: 9.1, r: 1.6, h: 3.6, speed: 0,
      radar: { range: 18000, sym: '8' }, sam: { type: 'SA-8', n: 6, salvo: 9, range: 10500, minRange: 1500, maxAlt: 6000, minAgl: 15, react: 4 },
      parts: [{ mesh: 'g_radar_s', pos: [0, 3.0, 1.5], axis: 'y', rate: 3.2 }], launch: [0, 3.4, 0.6] },
    AAA: { name: 'ZSU-23-4 自走防空砲', tag: 'AAA', mesh: 'g_zsu', domain: 'land', hp: 50, armor: 1.2, gunArmor: 2.5, len: 6.5, r: 1.8, h: 2.6, speed: 0,
      radar: { range: 9000, sym: 'A' }, aaa: { range: 2600, maxAgl: 2200, rate: 30, burst: [1.2, 2.0], rest: [1.6, 2.8], mv: 980, dmg: 5, disp: 0.0045, muzzle: [0, 2.2, -3.2] },
      gun: { name: 'ZSU-23-4 23mm 防空砲' } },
    FRIGATE: { name: '飛彈護衛艦', tag: '護衛艦', mesh: 'g_frigate', domain: 'sea', hp: 100, armor: 2.3, gunArmor: 28, len: 120, r: 7, h: 11, cy: 3, draft: 4, speed: 8,
      radar: { range: 45000, sym: 'SH', minAgl: 25 }, sam: { type: 'SA-N-7', n: 10, salvo: 10, range: 24000, minRange: 2500, maxAlt: 14000, minAgl: 28, react: 5 },
      aaa: { range: 2200, maxAgl: 2500, rate: 45, burst: [1.0, 1.6], rest: [1.2, 2.2], mv: 1100, dmg: 4, disp: 0.004, muzzle: [4.5, 13.5, 26.5] },
      gun: { name: 'AK-630 近迫武器' },
      parts: [{ mesh: 'g_radar_l', pos: [0, 26.5, -9], axis: 'y', rate: 1.6 }], launch: [0, 8, -28] },
    PATROL: { name: '飛彈巡邏艇', tag: '巡邏艇', mesh: 'g_patrol', domain: 'sea', hp: 55, armor: 1.0, gunArmor: 3, len: 40, r: 3.4, h: 6, cy: 1.5, draft: 2, speed: 15,
      radar: { range: 20000, sym: 'P', minAgl: 25 }, aaa: { range: 2000, maxAgl: 1800, rate: 25, burst: [1.0, 1.6], rest: [1.8, 3.0], mv: 1000, dmg: 4, disp: 0.005, muzzle: [0, 4.2, -16] },
      gun: { name: '30mm 艦砲' } },
    CARGO: { name: '貨輪', tag: '貨輪', mesh: 'g_cargo', domain: 'sea', hp: 100, armor: 2.0, gunArmor: 25, len: 140, r: 9, h: 14, cy: 3, draft: 6, speed: 6 }
  };

  let gid = 1;
  class GroundUnit {
    constructor(type, opts = {}) {
      this.id = 'g' + gid++;
      this.isGround = true;
      this.typeKey = type;
      this.t = GTYPES[type];
      this.side = opts.side || 'red';
      this.callsign = opts.callsign || this.t.tag;
      this.base = new Vec3(); this.pos = new Vec3(); this.vel = new Vec3();
      this.q = new Quat(); this.hdg = 0; this.speed = 0;
      this.hp = this.t.hp; this.alive = true; this.crashed = false; this.gone = false;
      this.route = opts.route || null; this.routeI = 0; this.loop = opts.loop !== false; this.routeDir = 1;
      this.maxSpeed = opts.speed !== undefined ? opts.speed : this.t.speed;
      this.radar = this.t.radar ? { target: null } : null;
      this.missiles = this.t.sam ? this.t.sam.n : 0;
      this.time = rand(0, 5); this.thinkT = rand(0, 0.5);
      this.burst = 0; this.rest = rand(0.5, 2); this.gunAcc = 0;
      this.lastLaunch = -99; this.detectT = 0; this.trackT = 0;
      this.deadT = 0; this.sink = 0; this.list = 0; this.roll = 0; this.pitch = 0;
      this.data = { mach: 0, agl: 0 }; this.eng = { ab: 0, core: 0.5 };
      this.passive = !!opts.passive;   // 練習用：不開火
    }
    get radius() { return this.t.len / 2; }

    place(x, z, hdg) {
      this.base.set(x, 0, z);
      this.hdg = hdg || 0;
      this.settle(0);
      return this;
    }
    // 依地形 / 水面更新高度與姿態
    settle(dt) {
      const t = this.t, b = this.base;
      if (t.domain === 'sea') {
        b.y = -this.sink;
        const sw = Math.sin(this.time * 0.6 + this.id.length) * 0.012;
        this.roll = sw + this.list; this.pitch = Math.sin(this.time * 0.45) * 0.006 + this.list * 0.25;
      } else {
        b.y = FL.terrain.height(b.x, b.z);
        const f = new Vec3(Math.sin(this.hdg), 0, -Math.cos(this.hdg)), r = new Vec3(Math.cos(this.hdg), 0, Math.sin(this.hdg));
        const L = t.len * 0.45, W = 1.6;
        const hF = FL.terrain.height(b.x + f.x * L, b.z + f.z * L), hB = FL.terrain.height(b.x - f.x * L, b.z - f.z * L);
        const hR = FL.terrain.height(b.x + r.x * W, b.z + r.z * W), hL = FL.terrain.height(b.x - r.x * W, b.z - r.z * W);
        this.pitch = Math.atan2(hF - hB, 2 * L); this.roll = Math.atan2(hL - hR, 2 * W);
      }
      this.q = Quat.fromEuler(this.hdg, this.pitch, this.roll);
      this.pos.copy(b).addScaled(this.q.up(), t.cy !== undefined ? t.cy : t.h * 0.45);
      void dt;
    }
    toWorld(arr) { return this.q.rotate(new Vec3(arr[0], arr[1], arr[2])).add(this.base); }

    // 點到膠囊表面的距離（在內部為 0）
    distTo(p) {
      const t = this.t, f = this.q.forward();
      const half = Math.max(t.len / 2 - t.r, 0);
      const rel = Vec3.sub(p, this.pos);
      const s = clamp(rel.dot(f), -half, half);
      const d = rel.addScaled(f, -s).len() - t.r;
      return Math.max(d, 0);
    }
    segHit(a, b) {
      const L = a.dist(b), n = Math.max(2, Math.ceil(L / Math.max(this.t.r, 1)));
      for (let i = 0; i <= n; i++) {
        const p = Vec3.lerp(a, b, i / n);
        if (this.distTo(p) <= 0.3) return p;
      }
      return null;
    }

    damage(amount, cause, gun) {
      if (!this.alive) return false;
      this.hp -= amount / (gun ? this.t.gunArmor : this.t.armor);
      this.lastHitT = this.time;
      if (this.hp <= 0) { this.hp = 0; this.alive = false; this.killCause = cause; if (this.radar) this.radar.target = null; return true; }
      return false;
    }

    // 目視線：沿途地形是否遮蔽
    los(p) {
      const a = this.pos, n = 10;
      for (let i = 1; i < n; i++) {
        const k = i / n;
        const x = a.x + (p.x - a.x) * k, y = a.y + (p.y - a.y) * k + 3, z = a.z + (p.z - a.z) * k;
        if (FL.terrain.surface(x, z) > y) return false;
      }
      return true;
    }

    move(dt) {
      const t = this.t;
      if (!this.route || !this.route.length || this.maxSpeed <= 0) { this.speed = 0; this.vel.set(0, 0, 0); return; }
      const wp = this.route[this.routeI];
      const dx = wp.x - this.base.x, dz = wp.z - this.base.z, d = Math.hypot(dx, dz);
      if (d < (t.domain === 'sea' ? 250 : 25)) {
        let ni = this.routeI + this.routeDir;
        if (ni >= this.route.length || ni < 0) {
          if (this.loop) ni = (ni + this.route.length) % this.route.length;
          else { this.routeDir = -this.routeDir; ni = this.routeI + this.routeDir; }
        }
        this.routeI = clamp(ni, 0, this.route.length - 1);
      }
      const want = Math.atan2(dx, -dz);
      const turn = t.domain === 'sea' ? 0.035 : 0.4;
      this.hdg += clamp(wrapPi(want - this.hdg), -turn * dt, turn * dt);
      const vmax = this.maxSpeed * (this.hp < this.t.hp * 0.5 ? 0.5 : 1);
      this.speed += clamp(vmax - this.speed, -3 * dt, (t.domain === 'sea' ? 0.3 : 1.5) * dt);
      const f = new Vec3(Math.sin(this.hdg), 0, -Math.cos(this.hdg));
      const nx = this.base.x + f.x * this.speed * dt, nz = this.base.z + f.z * this.speed * dt;
      // 陸上車輛不下水、船不上岸
      const h = FL.terrain.height(nx, nz);
      if ((t.domain === 'land' && h < 0.5) || (t.domain === 'sea' && h > -4)) { this.speed = 0; this.vel.set(0, 0, 0); return; }
      this.base.x = nx; this.base.z = nz;
      this.vel.copy(f).scale(this.speed);
    }

    update(dt, world) {
      this.time += dt;
      if (this.gone) return;
      if (!this.alive) {
        this.deadT += dt;
        this.vel.set(0, 0, 0);
        if (this.t.domain === 'sea') {
          // 進水下沉、側傾
          this.sink += dt * (0.12 + this.deadT * 0.01) * (this.t.len > 60 ? 1 : 2.2);
          this.list = Math.min(this.list + dt * 0.006, 0.35);
          if (this.sink > this.t.h + this.t.draft + 6) this.gone = true;
        }
        this.settle(dt);
        this.smokeT = (this.smokeT || 0) - dt;
        if (this.deadT < 150 && this.smokeT <= 0) {
          this.smokeT = this.t.len > 60 ? 0.12 : 0.25;
          const top = this.pos.clone(); top.y = Math.max(top.y + this.t.h * 0.4, 0.5);
          world.fx.wreckSmoke(top, this.t.len > 60 ? 2.2 : 1, this.deadT < 25);
        }
        return;
      }
      this.move(dt);
      this.settle(dt);
      // 航跡
      if (this.t.domain === 'sea' && this.speed > 2) {
        this.wakeT = (this.wakeT || 0) - dt;
        if (this.wakeT <= 0) {
          this.wakeT = 0.18;
          world.fx.wake(this.toWorld([0, 0.3, this.t.len * 0.47]), this.t.len > 60 ? 1.6 : 0.9);
          world.fx.wake(this.toWorld([rand(-0.4, 0.4) * this.t.len * 0.1, 0.3, -this.t.len * 0.46]), this.t.len > 60 ? 0.9 : 0.5);
        }
      } else if (this.speed > 3 && Math.random() < dt * 3) world.fx.trailDust(this.toWorld([rand(-1, 1), 0.2, this.t.len * 0.55]));
      if (this.passive) return;
      this.thinkT -= dt;
      if (this.thinkT <= 0) { this.thinkT = 0.4; this.think(world); }
      this.fireSAM(dt, world);
      this.fireAAA(dt, world);
    }

    // 偵測：最近的敵機（雷達作用距離內、有目視線）
    think(world) {
      if (!this.radar) return;
      const R = this.t.radar.range;
      let best = null, bd = R;
      for (const a of world.aircraft) {
        if (!a.alive || a.side === this.side || a.easter) continue;
        const d = a.pos.dist(this.pos);
        if (d > bd) continue;
        const agl = a.pos.y - FL.terrain.surface(a.pos.x, a.pos.z);
        if (agl < (this.t.radar.minAgl || 12)) continue;   // 貼地 / 掠海飛行的目標雷達看不到
        if (!this.los(a.pos)) continue;
        bd = d; best = a;
      }
      if (best && this.breakT && this.time < this.breakT) best = null;   // 被干擾絲中斷鎖定後需要時間重新截獲
      if (best !== this.radar.target) { this.detectT = 0; }
      this.radar.target = best;
    }

    fireSAM(dt, world) {
      const S = this.t.sam;
      if (!S || !this.missiles) return;
      const tg = this.radar.target;
      if (!tg || !tg.alive) { this.trackT = 0; return; }
      this.trackT += dt;
      // 目標掛著電戰莢艙：雷達要多花一半時間才能穩定鎖定
      if (this.trackT < S.react * (world.settings.difficulty === 'rookie' ? 1.6 : world.settings.difficulty === 'ace' ? 0.6 : 1) * (tg.ecm ? 1.5 : 1)) return;
      if (this.time - this.lastLaunch < S.salvo) return;
      const d = tg.pos.dist(this.pos);
      const agl = tg.pos.y - FL.terrain.surface(tg.pos.x, tg.pos.z);
      if (d > S.range || d < S.minRange || tg.pos.y > S.maxAlt || agl < S.minAgl) return;
      if (world.missiles.some(m => m.alive && m.owner === this && m.target === tg)) return;
      this.lastLaunch = this.time;
      this.missiles--;
      world.launchSAM(this, S.type, tg);
    }

    fireAAA(dt, world) {
      const A = this.t.aaa;
      if (!A) return;
      // 防空砲有自己的光學 / 雷達射控：找射程內最近的敵機
      let tg = null, bd = A.range;
      for (const a of world.aircraft) {
        if (!a.alive || a.side === this.side || a.easter) continue;
        const d = a.pos.dist(this.pos);
        if (d > bd) continue;
        if (a.pos.y - FL.terrain.surface(a.pos.x, a.pos.z) > A.maxAgl) continue;
        bd = d; tg = a;
      }
      // 沒有敵機時：對浮出水面的巨怪 / 竄出的觸手開火
      if (!tg) {
        let bm = A.range * 1.3;
        for (const u of world.ground) {
          if (!u.isMonster || !u.alive || u.hidden) continue;
          const ap = u.eyes ? u.head : u.pos;
          const d = ap.dist(this.pos);
          if (d < bm) { bm = d; tg = { pos: ap, vel: u.vel || new Vec3(), monster: u }; }
        }
      }
      this.aaaTarget = tg;
      if (!tg) { this.burst = 0; return; }
      if (this.burst > 0) {
        this.burst -= dt;
        const origin = this.toWorld(A.muzzle);
        if (!this.los(tg.pos)) return;
        const lead = FL.gunLead({ pos: origin, vel: this.vel }, tg, A.mv).dir;
        this.gunAcc += A.rate * dt;
        while (this.gunAcc >= 1) {
          this.gunAcc -= 1;
          this.gunCount = (this.gunCount || 0) + 1;
          const d = lead.clone().add(new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(A.disp)).normalize();
          world.bullets.push({ pos: origin.clone(), prev: origin.clone(), vel: d.scale(A.mv).add(this.vel), t: 0, owner: this, dmg: A.dmg,
            tracer: this.gunCount % 3 === 0, cal30: false, aaa: true, k: 2.6e-4, life: 4.2 });
        }
        this.flashT = (this.flashT || 0) - dt;
        if (this.flashT <= 0) { this.flashT = 0.07; world.fx.muzzle(origin); world.sound('flak', { pos: origin.clone() }); }
      } else {
        this.rest -= dt;
        if (this.rest <= 0) { this.burst = rand(A.burst[0], A.burst[1]); this.rest = rand(A.rest[0], A.rest[1]); }
      }
    }
  }

  /* ---------- 位置工具 ---------- */
  // 以種子產生可重現的亂數
  function seeded(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
  function slope(x, z) {
    const e = 15, H = FL.terrain.height;
    return Math.hypot(H(x + e, z) - H(x - e, z), H(x, z + e) - H(x, z - e)) / (2 * e);
  }
  // 在 (cx, cz) 半徑 r 內找一個適合的位置（陸地：平坦、不在跑道；海上：夠深且周圍都是水）
  function findSpot(cx, cz, r, domain, rnd, size = 10) {
    rnd = rnd || Math.random;
    for (let i = 0; i < 200; i++) {
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * r;
      const x = cx + Math.sin(a) * d, z = cz - Math.cos(a) * d;
      const h = FL.terrain.height(x, z);
      if (domain === 'sea') {
        if (h > -12) continue;
        let ok = true;
        for (let k = 0; k < 8 && ok; k++) { const b = k / 8 * Math.PI * 2; if (FL.terrain.height(x + Math.sin(b) * size, z - Math.cos(b) * size) > -6) ok = false; }
        if (ok) return new Vec3(x, 0, z);
      } else {
        if (h < 2 || slope(x, z) > 0.12 || FL.terrain.onPavement(x, z) || Math.abs(x) < 300 && Math.abs(z) < 1700) continue;
        return new Vec3(x, h, z);
      }
    }
    return new Vec3(cx, Math.max(FL.terrain.height(cx, cz), 0), cz);
  }

  function spawn(world, type, x, z, hdg, opts) {
    const u = new GroundUnit(type, opts);
    u.place(x, z, hdg);
    world.ground.push(u);
    return u;
  }
  // 車隊：沿路線排成一列
  function convoy(world, types, route, opts = {}) {
    const a = route[0], b = route[1];
    const dir = Vec3.sub(b, a); dir.y = 0; dir.normalize();
    const hdg = Math.atan2(dir.x, -dir.z);
    return types.map((t, i) => {
      const p = a.clone().addScaled(dir, -i * (opts.gap || 45));
      const u = spawn(world, t, p.x, p.z, hdg, Object.assign({ route, loop: false, speed: opts.speed || 8 }, opts, { callsign: (opts.name || '車隊') + ' ' + (i + 1) }));
      return u;
    });
  }

  FL.GROUND_TYPES = GTYPES;
  FL.GroundUnit = GroundUnit;
  FL.ground = { spawn, convoy, findSpot, seeded, slope };
})(window.FL);
