'use strict';
/* 粒子特效：飛彈煙跡、爆炸、熱焰彈、凝結尾、輪胎煙 */
(function (FL) {
  const { Vec3, rand } = FL;

  class Effects {
    constructor() { this.list = []; this.max = 3000; this.pool = []; }
    setMax(n) { this.max = n; }
    // 依畫質粒子上限縮放發射量：低畫質少生、多保留重要特效
    dens() { return this.max <= 1200 ? 0.55 : this.max <= 3000 ? 1 : 1.2; }
    n(base) { return Math.max(1, Math.round(base * this.dens())); }

    spawn(o) {
      if (this.list.length >= this.max) {
        if (!o.important) return;
        const dead = this.list[Math.floor(Math.random() * this.list.length)];
        this.list[this.list.indexOf(dead)] = this.list[this.list.length - 1];
        this.list.pop();
        if (this.pool.length < 600) this.pool.push(dead);
      }
      // 物件池重用，減少 GC（手機上粒子生滅頻繁）
      const q = this.pool.pop() || {};
      for (const k in q) delete q[k];
      Object.assign(q, o);
      q.t = 0; q.seed = Math.random() * 100;
      if (!q.v) q.v = new Vec3();
      this.list.push(q);
    }

    update(dt) {
      const L = this.list;
      for (let i = L.length - 1; i >= 0; i--) {
        const p = L[i];
        p.t += dt;
        if (p.t >= p.life) { L[i] = L[L.length - 1]; L.pop(); if (this.pool.length < 600) this.pool.push(p); continue; }
        if (p.g) p.v.y -= p.g * dt;
        if (p.drag) p.v.scale(Math.exp(-p.drag * dt));
        p.p.addScaled(p.v, dt);
        // 煙霧湍流：緩慢側向漂移，避免煙柱像一串直線圓球
        if (p.turb) {
          const a = p.seed + p.t * 1.7;
          p.p.x += Math.sin(a) * p.turb * dt;
          p.p.z += Math.cos(a * 0.83) * p.turb * dt;
          p.p.y += Math.sin(a * 0.61) * p.turb * 0.35 * dt;
        }
      }
    }

    collect(out) {
      for (const p of this.list) {
        const k = p.t / p.life;
        const s = p.s0 + (p.s1 - p.s0) * Math.sqrt(k);
        const c0 = p.c0, c1 = p.c1 || p.c0;
        const fadeIn = p.fadeIn ? Math.min(1, p.t / p.fadeIn) : 1;
        // 尾段平滑淡出，避免粒子消失時 pop
        const fade = fadeIn * (k > 0.72 ? Math.max(0, 1 - (k - 0.72) / 0.28) ** 0.7 : 1);
        const col = [
          c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k,
          (c0[3] + (c1[3] - c0[3]) * k) * fade
        ];
        if (p.flicker) col[3] *= 0.7 + Math.random() * 0.3;
        const o = { p: p.p, size: s, col, add: !!p.add };
        if (p.streak) {
          const vl = p.v.len();
          if (vl > 0.1) { o.dir = p.v.clone().scale(1 / vl); o.len = Math.min(vl * p.streak, p.maxLen || 40); }
        } else if (p.dir) { o.dir = p.dir; o.len = p.len; }
        out.push(o);
      }
    }

    /* ----- 發射器 ----- */
    missileSmoke(pos, vel) {
      this.spawn({ p: pos.clone(), v: vel.clone().scale(0.05).add(new Vec3(rand(-1, 1), rand(-0.5, 1), rand(-1, 1))),
        life: rand(4, 7), s0: 0.9, s1: rand(7, 11), c0: [0.92, 0.92, 0.92, 0.46], c1: [0.82, 0.83, 0.85, 0], drag: 0.6, g: -0.25, turb: 1.1 });
      // 濃芯：近飛彈處較密的白煙，讓煙跡有層次而非均勻圓球串
      if (Math.random() < 0.55) this.spawn({ p: pos.clone(), v: vel.clone().scale(0.03),
        life: rand(1.6, 2.6), s0: 0.55, s1: rand(2.5, 4), c0: [0.97, 0.97, 0.97, 0.55], c1: [0.9, 0.9, 0.92, 0], drag: 0.8, turb: 0.5 });
    }
    missileFlame(pos, k = 1) {
      this.spawn({ p: pos.clone(), life: 0.05, s0: rand(1.3, 1.8) * k, s1: 0.9 * k, c0: [1.0, 0.82, 0.5, 1.0], add: true, flicker: true });
      this.spawn({ p: pos.clone(), life: 0.04, s0: 0.75 * k, s1: 0.5 * k, c0: [1.0, 0.98, 0.9, 1.0], add: true });
    }
    // 70mm 火箭：細而短的煙跡（一次連發十幾枚，不能像飛彈那樣一團團的大白煙）
    rocketSmoke(pos, vel) {
      this.spawn({ p: pos.clone(), v: vel.clone().scale(0.04).add(new Vec3(rand(-0.5, 0.5), rand(-0.3, 0.6), rand(-0.5, 0.5))),
        life: rand(1.1, 1.9), s0: 0.35, s1: rand(1.5, 2.4), c0: [0.9, 0.9, 0.9, 0.3], c1: [0.82, 0.83, 0.85, 0], drag: 0.7, g: -0.2, turb: 0.6 });
    }
    explosion(pos, vel, scale = 1) {
      const v0 = vel ? vel.clone().scale(0.3) : new Vec3();
      this.spawn({ p: pos.clone(), v: v0.clone(), life: 0.3, s0: 6 * scale, s1: 40 * scale, c0: [1.0, 0.95, 0.8, 1.0], c1: [1.0, 0.6, 0.2, 0], add: true, important: true });
      // 衝擊波：快速擴張的低 alpha 亮殼，給爆炸「推開空氣」的層次
      this.spawn({ p: pos.clone(), v: v0.clone(), life: 0.45, s0: 4 * scale, s1: 85 * scale, c0: [1.0, 0.9, 0.75, 0.34], c1: [1.0, 0.85, 0.7, 0], add: true, important: true });
      for (let i = 0; i < this.n(18 * scale); i++) {
        const d = new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().scale(rand(8, 35) * scale);
        this.spawn({ p: pos.clone(), v: d.add(v0), life: rand(0.5, 1.3), s0: rand(3, 6) * scale, s1: rand(9, 16) * scale,
          c0: [1.0, 0.7, 0.3, 0.95], c1: [0.6, 0.15, 0.05, 0], add: true, drag: 2.0, important: true });
      }
      for (let i = 0; i < this.n(22 * scale); i++) {
        const d = new Vec3(rand(-1, 1), rand(-0.6, 1), rand(-1, 1)).normalize().scale(rand(4, 18) * scale);
        this.spawn({ p: pos.clone(), v: d.add(v0), life: rand(4, 9), s0: rand(4, 8) * scale, s1: rand(22, 38) * scale,
          c0: [0.16, 0.15, 0.14, 0.75], c1: [0.35, 0.34, 0.33, 0], drag: 1.2, g: -0.6, fadeIn: 0.3, turb: 2.2, important: true });
      }
      for (let i = 0; i < this.n(16 * scale); i++) {
        const d = new Vec3(rand(-1, 1), rand(-0.3, 1), rand(-1, 1)).normalize().scale(rand(50, 160));
        this.spawn({ p: pos.clone(), v: d.add(v0), life: rand(1.2, 3.0), s0: 0.6, s1: 0.3, c0: [1.0, 0.7, 0.3, 1], c1: [0.8, 0.2, 0.05, 0],
          add: true, g: 9.8, drag: 0.4, streak: 0.03, important: true });
      }
    }
    groundImpact(pos, scale = 1) {
      this.explosion(pos, null, scale);
      for (let i = 0; i < this.n(12 * scale); i++) {
        const d = new Vec3(rand(-1, 1), rand(0.3, 1.5), rand(-1, 1)).scale(rand(10, 40));
        this.spawn({ p: pos.clone(), v: d, life: rand(3, 6), s0: 6, s1: 25, c0: [0.45, 0.40, 0.33, 0.8], c1: [0.55, 0.5, 0.45, 0], drag: 1.5, g: 2, important: true });
      }
    }
    hitSparks(pos, vel) {
      for (let i = 0; i < this.n(7); i++) {
        const d = new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(rand(20, 70)).add(vel.clone().scale(0.9));
        this.spawn({ p: pos.clone(), v: d, life: rand(0.15, 0.4), s0: 0.5, s1: 0.2, c0: [1, 0.9, 0.5, 1], add: true, streak: 0.02 });
      }
      this.spawn({ p: pos.clone(), v: vel.clone().scale(0.9), life: 0.12, s0: 2.5, s1: 4, c0: [1, 0.85, 0.5, 1], c1: [1, 0.5, 0.2, 0], add: true });
    }
    dust(pos) {
      this.spawn({ p: pos.clone(), v: new Vec3(rand(-2, 2), rand(2, 6), rand(-2, 2)), life: rand(1, 2), s0: 1.5, s1: 5, c0: [0.5, 0.45, 0.38, 0.6], c1: [0.55, 0.5, 0.45, 0], drag: 1.5 });
    }
    waterSplash(pos) {
      for (let i = 0; i < 6; i++) this.spawn({ p: pos.clone(), v: new Vec3(rand(-3, 3), rand(8, 20), rand(-3, 3)), life: rand(1, 2), s0: 1, s1: 4, c0: [0.85, 0.9, 0.95, 0.7], c1: [0.9, 0.92, 0.95, 0], g: 9.8 });
    }
    flare(pos) {
      this.spawn({ p: pos.clone(), life: 0.06, s0: rand(3, 4.5), s1: 3, c0: [1.0, 0.95, 0.8, 1.0], add: true, flicker: true });
      this.spawn({ p: pos.clone(), life: 0.06, s0: rand(6, 8), s1: 6, c0: [1.0, 0.8, 0.45, 0.28], add: true, flicker: true });
      if (Math.random() < 0.5) this.spawn({ p: pos.clone(), v: new Vec3(rand(-1, 1), rand(0, 1), rand(-1, 1)), life: rand(2, 3.5), s0: 0.8, s1: 4, c0: [0.92, 0.92, 0.92, 0.45], c1: [0.9, 0.9, 0.9, 0], drag: 0.8 });
    }
    chaff(pos, vel) {
      for (let i = 0; i < this.n(8); i++) this.spawn({ p: pos.clone(), v: vel.clone().scale(0.2).add(new Vec3(rand(-4, 4), rand(-4, 4), rand(-4, 4))),
        life: rand(1.5, 3), s0: 0.35, s1: 0.25, c0: [0.9, 0.9, 0.95, 0.8], c1: [0.8, 0.8, 0.85, 0], add: true, flicker: true, drag: 2, g: 1 });
    }
    burning(pos, vel, heavy) {
      this.spawn({ p: pos.clone(), v: vel.clone().scale(0.85), life: 0.3, s0: heavy ? 3 : 1.8, s1: heavy ? 5 : 3, c0: [1.0, 0.6, 0.25, 0.9], c1: [0.8, 0.2, 0.05, 0], add: true, drag: 3 });
      this.spawn({ p: pos.clone(), v: vel.clone().scale(0.6).add(new Vec3(rand(-2, 2), rand(0, 2), rand(-2, 2))), life: rand(3, 6), s0: heavy ? 3 : 2, s1: heavy ? 18 : 10,
        c0: [0.12, 0.11, 0.1, heavy ? 0.7 : 0.45], c1: [0.3, 0.3, 0.3, 0], drag: 1.2, g: -0.5, fadeIn: 0.15, turb: 1.6 });
      if (Math.random() < 0.3) this.spawn({ p: pos.clone(), v: vel.clone().scale(0.8).add(new Vec3(rand(-4, 4), rand(-2, 4), rand(-4, 4))),
        life: rand(0.5, 1.1), s0: 0.35, s1: 0.1, c0: [1, 0.65, 0.25, 1], c1: [0.8, 0.25, 0.05, 0], add: true, flicker: true, drag: 1.5 });
    }
    // 車輛行駛揚起的細塵
    trailDust(pos) {
      this.spawn({ p: pos.clone(), v: new Vec3(rand(-0.5, 0.5), rand(0.3, 1.2), rand(-0.5, 0.5)), life: rand(1.5, 2.5), s0: 0.6, s1: 2.6,
        c0: [0.55, 0.5, 0.42, 0.32], c1: [0.6, 0.56, 0.5, 0], drag: 1.2 });
    }
    // 空投補給箱的綠色信號煙與閃光
    supplySmoke(pos, landed) {
      this.spawn({ p: pos.clone(), v: new Vec3(rand(-0.5, 0.5), landed ? rand(2, 4) : rand(-1, 1), rand(-0.5, 0.5)), life: rand(3.5, 5.5), s0: 1.0, s1: landed ? 12 : 6,
        c0: [0.4, 0.95, 0.5, 0.42], c1: [0.65, 0.92, 0.7, 0], drag: 0.8, fadeIn: 0.2 });
      if (Math.random() < 0.35) this.spawn({ p: pos.clone().add(new Vec3(0, 1.5, 0)), life: 0.08, s0: 3, s1: 3, c0: [0.7, 1, 0.75, 1], add: true });
    }
    // 鳥擊羽毛
    feathers(pos, vel, kind) {
      const c = kind === 'eagle' ? [0.45, 0.33, 0.2, 1] : kind === 'goose' ? [0.6, 0.55, 0.48, 1] : [0.95, 0.95, 0.95, 1];
      for (let i = 0; i < 26; i++) {
        this.spawn({ p: pos.clone(), v: vel.clone().scale(rand(0.02, 0.15)).add(new Vec3(rand(-6, 6), rand(-3, 6), rand(-6, 6))), life: rand(1.5, 3.5),
          s0: rand(0.12, 0.3), s1: 0.1, c0: c, c1: [c[0], c[1], c[2], 0], drag: 2.5, g: 0.6 });
      }
    }
    // 尼格霍格的冥火球尾跡
    fireTrail(pos, vel) {
      this.spawn({ p: pos.clone(), v: vel.clone().scale(0.1), life: rand(0.4, 0.8), s0: 9, s1: 18, c0: [1, 0.7, 0.4, 0.8], c1: [0.55, 0.15, 0.85, 0], add: true, flicker: true });
      this.spawn({ p: pos.clone(), v: new Vec3(rand(-2, 2), rand(1, 4), rand(-2, 2)), life: rand(2, 3.5), s0: 6, s1: 20, c0: [0.12, 0.1, 0.14, 0.5], c1: [0.2, 0.2, 0.22, 0], drag: 0.8 });
    }
    // 巨鷹王的大羽毛（受傷、灑羽毛、被擊落）
    featherBurst(pos, vel, n) {
      const cols = [[0.36, 0.25, 0.15, 1], [0.56, 0.41, 0.23, 1], [0.18, 0.13, 0.09, 1], [0.88, 0.64, 0.27, 1]];
      for (let i = 0; i < n; i++) {
        const c = cols[i % 4];
        this.spawn({ p: pos.clone().add(new Vec3(rand(-12, 12), rand(-5, 5), rand(-12, 12))), v: vel.clone().scale(rand(0.05, 0.3)).add(new Vec3(rand(-12, 12), rand(-4, 10), rand(-12, 12))),
          life: rand(4, 8), s0: rand(1.2, 2.6), s1: rand(0.8, 1.6), c0: c, c1: [c[0], c[1], c[2], 0], drag: 1.6, g: 0.25 });
      }
    }
    featherPuff(pos, vel) {
      for (let i = 0; i < 3; i++) {
        const c = Math.random() < 0.5 ? [0.36, 0.25, 0.15, 1] : [0.56, 0.41, 0.23, 1];
        this.spawn({ p: pos.clone(), v: vel.clone().scale(0.6).add(new Vec3(rand(-8, 8), rand(-4, 6), rand(-8, 8))), life: rand(1.5, 3), s0: rand(0.6, 1.2), s1: 0.5, c0: c, c1: [c[0], c[1], c[2], 0], drag: 2, g: 0.3 });
      }
    }
    // 巨石飛行揚塵、水彈水花尾跡
    rockTrail(pos) {
      this.spawn({ p: pos.clone().add(new Vec3(rand(-2, 2), rand(-2, 2), rand(-2, 2))), life: rand(1.2, 2), s0: 3, s1: 9, c0: [0.45, 0.4, 0.35, 0.5], c1: [0.55, 0.5, 0.45, 0], drag: 1 });
      if (Math.random() < 0.3) this.spawn({ p: pos.clone(), life: 0.4, s0: 1.5, s1: 0.5, c0: [1, 0.5, 0.15, 0.9], add: true });
    }
    waterTrail(pos, vel) {
      this.spawn({ p: pos.clone(), life: 0.25, s0: 7, s1: 5, c0: [0.5, 0.85, 1.0, 0.8], add: true });
      this.spawn({ p: pos.clone().add(new Vec3(rand(-1.5, 1.5), rand(-1.5, 1.5), rand(-1.5, 1.5))), v: vel.clone().scale(0.05), life: rand(0.8, 1.4), s0: 2, s1: 6,
        c0: [0.85, 0.94, 1, 0.55], c1: [0.9, 0.95, 1, 0], drag: 1, g: 2 });
    }
    // 熔岩火星
    ember(pos) {
      this.spawn({ p: pos.clone(), v: new Vec3(rand(-3, 3), rand(3, 9), rand(-3, 3)), life: rand(1, 2.2), s0: rand(0.5, 1.2), s1: 0.1, c0: [1, 0.6, 0.15, 1], c1: [1, 0.25, 0.05, 0], add: true, flicker: true, drag: 0.5 });
    }
    // 船隻航跡白浪
    wake(pos, k = 1) {
      this.spawn({ p: pos.clone(), v: new Vec3(rand(-0.6, 0.6), 0, rand(-0.6, 0.6)), life: rand(7, 11) * k, s0: 2.5 * k, s1: 14 * k,
        c0: [0.92, 0.95, 0.97, 0.55], c1: [0.85, 0.9, 0.93, 0], drag: 0.4 });
    }
    // 殘骸黑煙柱（fresh = 剛被擊毀，火光較大）
    wreckSmoke(pos, k = 1, fresh) {
      if (fresh) this.spawn({ p: pos.clone().add(new Vec3(rand(-1, 1) * k, 0, rand(-1, 1) * k)), v: new Vec3(0, rand(2, 5), 0), life: rand(0.3, 0.6),
        s0: 2.5 * k, s1: 4 * k, c0: [1.0, 0.6, 0.22, 0.9], c1: [0.8, 0.2, 0.05, 0], add: true });
      this.spawn({ p: pos.clone().add(new Vec3(rand(-1, 1) * k, 0, rand(-1, 1) * k)), v: new Vec3(rand(-1, 1), rand(4, 8) * Math.sqrt(k), rand(-1, 1)),
        life: rand(8, 14), s0: 3 * k, s1: 22 * k, c0: [0.08, 0.08, 0.08, 0.75], c1: [0.32, 0.32, 0.33, 0], drag: 0.25, g: -0.15, fadeIn: 0.4 });
    }
    // 砲口火光
    muzzle(pos) {
      this.spawn({ p: pos.clone(), life: 0.06, s0: 1.8, s1: 1.2, c0: [1.0, 0.85, 0.5, 1], add: true });
      if (Math.random() < 0.4) this.spawn({ p: pos.clone(), v: new Vec3(rand(-1, 1), rand(1, 3), rand(-1, 1)), life: rand(1, 2), s0: 0.8, s1: 3, c0: [0.7, 0.7, 0.68, 0.4], c1: [0.7, 0.7, 0.7, 0], drag: 1 });
    }
    // 防空飛彈發射時的塵土
    launchDust(pos, water) {
      for (let i = 0; i < 10; i++) {
        this.spawn({ p: pos.clone(), v: new Vec3(rand(-8, 8), rand(1, 6), rand(-8, 8)), life: rand(2, 4), s0: 2, s1: 9,
          c0: water ? [0.9, 0.92, 0.95, 0.6] : [0.6, 0.55, 0.48, 0.6], c1: [0.7, 0.68, 0.65, 0], drag: 1.4 });
      }
    }
    contrail(pos, vel) {
      this.spawn({ p: pos.clone(), v: vel.clone().scale(0.02), life: rand(7, 10), s0: 1.2, s1: 9,
        c0: [0.97, 0.98, 1.0, 0.40], c1: [0.95, 0.96, 1.0, 0], fadeIn: 0.45, drag: 0.3, turb: 0.9 });
    }
    vapor(pos, vel) {
      this.spawn({ p: pos.clone(), v: vel.clone().scale(0.88), life: rand(0.35, 0.65), s0: 0.5, s1: 1.7, c0: [1, 1, 1, 0.30], c1: [1, 1, 1, 0], drag: 2, streak: 0.012, turb: 0.7 });
    }
    // 彩蛋特效
    sparkle(pos, vel) {
      const c = Math.random() < 0.75 ? [1, 0.8, 0.3, 1] : [1, 0.97, 0.85, 1];
      this.spawn({ p: pos.clone().add(new Vec3(rand(-0.6, 0.6), rand(-0.4, 0.4), rand(-0.6, 0.6))), v: vel.clone().scale(0.2).add(new Vec3(0, -1.5, 0)),
        life: rand(0.8, 1.8), s0: rand(0.1, 0.22), s1: 0.03, c0: c, c1: [1, 0.7, 0.2, 0], add: true, flicker: true, drag: 1.5 });
    }
    confetti(pos, vel) {
      const cols = [[0.85, 0.1, 0.1, 1], [0.1, 0.65, 0.2, 1], [1, 0.8, 0.15, 1], [0.95, 0.95, 0.95, 1], [0.2, 0.4, 0.95, 1]];
      const v0 = vel ? vel.clone().scale(0.3) : new Vec3();
      for (let i = 0; i < 120; i++) {
        const c = cols[i % cols.length];
        const d = new Vec3(rand(-1, 1), rand(-0.6, 1), rand(-1, 1)).normalize().scale(rand(10, 45));
        this.spawn({ p: pos.clone(), v: d.add(v0), life: rand(2.5, 6), s0: rand(0.18, 0.4), s1: 0.15, c0: c, c1: [c[0], c[1], c[2], 0.6],
          drag: 1.3, g: 3, important: true });
      }
      for (let i = 0; i < 40; i++) {
        const d = new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().scale(rand(5, 30));
        this.spawn({ p: pos.clone(), v: d.add(v0), life: rand(0.6, 1.6), s0: rand(0.5, 1.2), s1: 0.1, c0: [1, 0.9, 0.5, 1], c1: [1, 0.6, 0.2, 0], add: true, flicker: true, drag: 1.5, important: true });
      }
      this.spawn({ p: pos.clone(), v: v0.clone(), life: 0.35, s0: 4, s1: 26, c0: [1, 0.95, 0.85, 1], c1: [1, 0.8, 0.5, 0], add: true, important: true });
    }
    alienBlast(pos, vel) {
      const v0 = vel ? vel.clone().scale(0.2) : new Vec3();
      for (let i = 0; i < 70; i++) {
        const c = Math.random() < 0.6 ? [0.3, 1, 0.6, 1] : [0.5, 0.9, 1, 1];
        const d = new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().scale(rand(20, 90));
        this.spawn({ p: pos.clone(), v: d.add(v0), life: rand(0.8, 2.2), s0: rand(0.8, 2), s1: 0.2, c0: c, c1: [0.2, 0.6, 1, 0], add: true, drag: 1.2, flicker: true, important: true });
      }
      this.spawn({ p: pos.clone(), v: v0.clone(), life: 0.5, s0: 10, s1: 60, c0: [0.7, 1, 0.8, 1], c1: [0.2, 0.8, 1, 0], add: true, important: true });
    }
    shieldHit(pos, vel) {
      for (let i = 0; i < 4; i++) this.spawn({ p: pos.clone(), v: vel.clone().scale(0.9).add(new Vec3(rand(-20, 20), rand(-20, 20), rand(-20, 20))), life: rand(0.15, 0.35), s0: 1.2, s1: 0.2, c0: [0.4, 1, 0.8, 1], add: true });
    }
    snowPuff(pos, vel) {
      for (let i = 0; i < 6; i++) this.spawn({ p: pos.clone(), v: vel.clone().scale(0.8).add(new Vec3(rand(-5, 5), rand(-5, 5), rand(-5, 5))), life: rand(0.4, 0.9), s0: 0.6, s1: 2.2, c0: [1, 1, 1, 0.85], c1: [1, 1, 1, 0], drag: 2 });
    }
    tireSmoke(pos) {
      for (let i = 0; i < 4; i++) this.spawn({ p: pos.clone(), v: new Vec3(rand(-2, 2), rand(0.5, 3), rand(-2, 2)), life: rand(1.5, 3), s0: 1, s1: 6, c0: [0.75, 0.75, 0.75, 0.65], c1: [0.8, 0.8, 0.8, 0], drag: 1.2 });
    }
  }

  FL.Effects = Effects;
})(window.FL);
