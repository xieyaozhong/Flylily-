'use strict';
/*
 * 鳥類：在玩家附近依地形動態生成鳥群
 *  - 海鷗：成群在海面 / 海岸低空遊蕩，拍翅與滑翔交替
 *  - 老鷹：在山區上升氣流中盤旋，大多在滑翔
 *  - 雁群：V 字隊形在中高空直線飛過
 * 戰機接近時會驚飛四散；撞上就是「鳥擊」，速度越快傷害越大。
 */
(function (FL) {
  const { Vec3, clamp, rand, wrapPi } = FL;
  const G = 9.80665;
  const KINDS = {
    gull: { name: '海鷗', speed: 10.5, vmax: 15, flapHz: 4.2, glide: [1.5, 4], flapDur: [0.8, 2], span: 1.3, dmg: 7, flock: [6, 13] },
    eagle: { name: '老鷹', speed: 12.5, vmax: 18, flapHz: 2.2, glide: [6, 14], flapDur: [0.6, 1.4], span: 1.95, dmg: 13, flock: [1, 3] },
    goose: { name: '野雁', speed: 18, vmax: 22, flapHz: 3.1, glide: [0, 0], flapDur: [99, 99], span: 1.6, dmg: 10, flock: [7, 15] },
    // 巨鷹召喚的猛禽：會主動衝向玩家
    raptor: { name: '猛禽', mesh: 'eagle', scale: 1.25, tint: [0.62, 0.55, 0.55], speed: 34, vmax: 46, flapHz: 3.4, glide: [0, 0], flapDur: [99, 99], span: 1.9, dmg: 9, flock: [5, 8] }
  };
  const EAGLE_AT = 20;        // 擊落這麼多隻鳥會引來巨鷹王
  const HIT_R = { gull: 2.0, eagle: 2.4, goose: 2.2, raptor: 2.6 };   // 機砲對鳥的命中半徑（含彈幕散布）

  class Birds {
    constructor(world) {
      this.world = world;
      this.flocks = [];
      this.spawnT = 1;
      const q = world.settings && world.settings.quality;
      this.max = q === 'high' ? 75 : q === 'med' ? 52 : 30;
      this.strikes = 0;
      this.kills = 0; this.nextEagle = EAGLE_AT; this.falling = []; this.killMsgT = -9; this.killBatch = 0;
    }
    get count() { let n = 0; for (const f of this.flocks) n += f.birds.length; return n; }
    *all() { for (const f of this.flocks) for (const b of f.birds) yield b; }

    spawnFlock(kind, center, opts = {}) {
      const K = KINDS[kind];
      const n = opts.n || Math.round(rand(K.flock[0], K.flock[1]));
      const f = { kind, K, c: center.clone(), hdg: opts.hdg !== undefined ? opts.hdg : rand(0, Math.PI * 2), alt: center.y, t: 0, birds: [],
        R: opts.R || rand(70, 160), turn: rand(-0.15, 0.15), attack: !!opts.attack, life: opts.life || 0 };
      for (let i = 0; i < n; i++) {
        const b = { kind, f, i, pos: null, vel: new Vec3(), hdg: f.hdg, pitch: 0, bank: 0, phase: rand(0, 1), glideT: rand(0, 3), flapping: Math.random() < 0.5,
          off: new Vec3(rand(-22, 22), rand(-6, 6), rand(-22, 22)), ang: rand(0, Math.PI * 2), fleeT: 0, fleeDir: null, w: rand(0.3, 0.8) };
        b.pos = this.target(b).add(new Vec3(rand(-5, 5), rand(-2, 2), rand(-5, 5)));
        const fw = new Vec3(Math.sin(f.hdg), 0, -Math.cos(f.hdg));
        b.vel = fw.scale(K.speed);
        f.birds.push(b);
      }
      this.flocks.push(f);
      return f;
    }

    // 鳥在鳥群中的目標位置
    target(b) {
      const f = b.f;
      if (b.kind === 'eagle') {
        return new Vec3(f.c.x + Math.cos(b.ang) * f.R * (1 + b.i * 0.25), f.alt + Math.sin(f.t * 0.13 + b.i) * 25 + b.i * 18, f.c.z + Math.sin(b.ang) * f.R * (1 + b.i * 0.25));
      }
      if (b.kind === 'goose') {
        const rank = Math.ceil(b.i / 2), side = b.i % 2 ? 1 : -1;
        const fw = new Vec3(Math.sin(f.hdg), 0, -Math.cos(f.hdg)), rt = new Vec3(Math.cos(f.hdg), 0, Math.sin(f.hdg));
        return f.c.clone().addScaled(fw, -rank * 3.2).addScaled(rt, side * rank * 2.6).add(new Vec3(0, Math.sin(f.t * 0.8 + b.i) * 0.6, 0));
      }
      const wob = new Vec3(Math.sin(f.t * b.w + b.i), Math.sin(f.t * b.w * 0.7 + b.i * 2) * 0.4, Math.cos(f.t * b.w * 0.9 + b.i * 3)).scale(6);
      return f.c.clone().add(b.off).add(wob);
    }

    trySpawn() {
      const w = this.world, P = w.player;
      if (!P || w.tutorial || this.count >= this.max) return;
      const agl = P.data.agl;
      if (agl > 3000) return;
      if (P.onGround || (w.mission && w.mission.hold)) return;      // 還在地面上（開場等起飛、滑跑中）：不在正前方的離場航道上放新的鳥群
      const fw = P.vel.lenSq() > 4 ? Math.atan2(P.vel.x, -P.vel.z) : P.data.hdg;
      for (let tries = 0; tries < 4; tries++) {
        const a = fw + rand(-1.3, 1.3), d = rand(1500, 5500);
        const x = P.pos.x + Math.sin(a) * d, z = P.pos.z - Math.cos(a) * d;
        const h = FL.terrain.height(x, z);
        let kind, y;
        if (h < 6) { kind = 'gull'; y = Math.max(h, 0) + rand(18, 150); }
        else if (h > 220) { kind = 'eagle'; y = h + rand(140, 650); }
        else if (Math.random() < 0.45) { kind = 'goose'; y = Math.max(h, 0) + rand(450, 1500); }
        else { kind = Math.random() < 0.5 ? 'eagle' : 'gull'; y = h + (kind === 'eagle' ? rand(120, 450) : rand(25, 120)); }
        if (Math.abs(y - P.pos.y) > 2200) continue;
        this.spawnFlock(kind, new Vec3(x, y, z));
        return;
      }
    }

    update(dt) {
      const w = this.world, P = w.player;
      if (!P) return;
      this.spawnT -= dt;
      if (this.spawnT <= 0) { this.spawnT = 2.2; this.trySpawn(); }
      const prev = P.pos.clone().addScaled(P.vel, -dt);
      for (let fi = this.flocks.length - 1; fi >= 0; fi--) {
        const f = this.flocks[fi], K = f.K;
        f.t += dt;
        // 鳥群中心移動
        if (f.kind === 'gull') {
          f.turn = clamp(f.turn + rand(-0.4, 0.4) * dt, -0.25, 0.25);
          const ahead = FL.terrain.height(f.c.x + Math.sin(f.hdg) * 300, f.c.z - Math.cos(f.hdg) * 300);
          f.hdg += (ahead > 40 ? 0.35 : f.turn) * dt;
          f.c.x += Math.sin(f.hdg) * K.speed * 0.7 * dt; f.c.z -= Math.cos(f.hdg) * K.speed * 0.7 * dt;
        } else if (f.attack) {
          // 猛禽群：朝玩家衝過去
          const tgt = P.alive ? P.pos.clone().addScaled(P.vel, 1.2) : f.c;
          const to = Vec3.sub(tgt, f.c), dl = to.len();
          if (dl > 1) f.c.addScaled(to, Math.min(1, K.speed * dt / dl));
          f.hdg = Math.atan2(to.x, -to.z);
          if (f.life && f.t > f.life) f.attack = false;
        } else if (f.kind === 'goose') {
          f.c.x += Math.sin(f.hdg) * K.speed * dt; f.c.z -= Math.cos(f.hdg) * K.speed * dt;
          const g = FL.terrain.surface(f.c.x, f.c.z);
          if (f.alt < g + 250) f.alt += 6 * dt;
          f.c.y = f.alt;
        } else {
          const wind = w.windAt ? w.windAt(f.c, w.time) : null;
          if (wind) { f.c.x += wind.x * 0.3 * dt; f.c.z += wind.z * 0.3 * dt; }
        }
        if (Math.hypot(f.c.x - P.pos.x, f.c.z - P.pos.z) > 8000 || !f.birds.length) { this.flocks.splice(fi, 1); continue; }
        for (let bi = f.birds.length - 1; bi >= 0; bi--) {
          const b = f.birds[bi];
          if (f.kind === 'eagle') b.ang += K.speed / (f.R * (1 + b.i * 0.25)) * dt * (b.i % 2 ? 1 : 1);
          // 驚飛：戰機正朝自己飛來
          const rel = Vec3.sub(b.pos, P.pos), d2 = rel.lenSq();
          if (b.fleeT <= 0 && d2 < 220 * 220 && P.alive && !f.attack) {
            const v = P.vel.len();
            if (v > 5 && rel.dot(P.vel) > 0) {
              const along = rel.dot(P.vel) / v, lat = Math.sqrt(Math.max(0, d2 - along * along));
              if (lat < 70) {
                const perp = rel.clone().addScaled(P.vel, -along / v);
                if (perp.lenSq() < 1) perp.set(rand(-1, 1), 0, rand(-1, 1));
                b.fleeDir = perp.normalize().add(new Vec3(0, rand(-0.6, 0.4), 0)).normalize();
                b.fleeT = rand(2, 3.5); b.flapping = true;
              }
            }
          }
          let vDes, aBoost = 1;
          if (b.fleeT > 0) { b.fleeT -= dt; vDes = b.fleeDir.clone().scale(K.vmax * 1.2); }
          else if (f.attack && P.alive && d2 < 700 * 700) {
            // 猛禽：瞄準戰機前方的攔截點撲過去
            const tgo = Math.sqrt(d2) / Math.max(60, P.vel.len());
            vDes = Vec3.sub(P.pos.clone().addScaled(P.vel, tgo), b.pos).normalize().scale(K.vmax);
            aBoost = 4; b.flapping = true;
          }
          else {
            const tgt = this.target(b);
            vDes = Vec3.sub(tgt, b.pos).scale(0.6);
            if (f.kind === 'eagle') vDes.add(new Vec3(-Math.sin(b.ang), 0, Math.cos(b.ang)).scale(K.speed));
            else vDes.add(new Vec3(Math.sin(f.hdg), 0, -Math.cos(f.hdg)).scale(K.speed * (f.kind === 'gull' ? 0.7 : 1)));
            const vl = vDes.len(); if (vl > K.vmax) vDes.scale(K.vmax / vl); else if (vl < K.speed * 0.6) vDes.scale(K.speed * 0.6 / Math.max(vl, 0.01));
          }
          const dv = Vec3.sub(vDes, b.vel), dl = dv.len(), aMax = (b.fleeT > 0 ? 14 : 5) * aBoost * dt;
          if (dl > aMax) dv.scale(aMax / dl);
          b.vel.add(dv);
          b.pos.addScaled(b.vel, dt);
          const gnd = FL.terrain.surface(b.pos.x, b.pos.z) + 4;
          if (b.pos.y < gnd) { b.pos.y = gnd; if (b.vel.y < 0) b.vel.y = 0; }
          // 姿態
          const V = b.vel.len() || 1, nh = Math.atan2(b.vel.x, -b.vel.z);
          const rate = wrapPi(nh - b.hdg) / Math.max(dt, 1e-3);
          b.hdg = nh; b.pitch = Math.asin(clamp(b.vel.y / V, -0.8, 0.8));
          b.bank += (clamp(Math.atan(V * rate / G), -0.9, 0.9) - b.bank) * Math.min(1, dt * 3);
          // 拍翅 / 滑翔
          b.glideT -= dt;
          if (b.glideT <= 0) {
            b.flapping = !b.flapping;
            b.glideT = b.flapping ? rand(K.flapDur[0], K.flapDur[1]) : rand(K.glide[0], K.glide[1]);
          }
          const flap = b.flapping || b.fleeT > 0 || b.vel.y > 1.5 || f.kind === 'goose' || f.kind === 'raptor';
          b.phase = (b.phase + (flap ? K.flapHz * (b.fleeT > 0 ? 1.5 : 1) : 0) * dt) % 1;
          b.frame = flap ? Math.floor(b.phase * 4) % 4 : 4;
          // 鳥擊
          if (P.alive && d2 < 3600) {
            const hit = FL.weapons.segSphere(prev, P.pos, b.pos, 2.2 + K.span * 0.5);
            if (hit) { f.birds.splice(bi, 1); this.strike(b, hit); }
          }
        }
      }
      // 被擊落的鳥往下掉
      for (let i = this.falling.length - 1; i >= 0; i--) {
        const d = this.falling[i];
        d.t += dt;
        d.vel.y -= 9.8 * dt; d.vel.scale(Math.exp(-0.6 * dt));
        d.pos.addScaled(d.vel, dt);
        d.q = d.q.mul(FL.Quat.axisAngle(d.spin, 7 * dt));
        const g = FL.terrain.surface(d.pos.x, d.pos.z);
        if (d.pos.y < g + 0.3 || d.t > 30) {
          if (d.pos.y < g + 0.3 && FL.terrain.height(d.pos.x, d.pos.z) < 0 && w.fx.waterSplash) w.fx.waterSplash(d.pos);
          this.falling.splice(i, 1);
        }
      }
      // 擊落計數訊息（合併連續擊落）
      if (this.killBatch && w.time - this.killMsgT > 1.2) {
        const goal = isFinite(this.nextEagle) && FL.eagle ? '（' + this.kills + ' / ' + this.nextEagle + '）' : '（累計 ' + this.kills + '）';
        w.msg('擊落 ' + this.killBatch + ' 隻鳥' + goal, 'dim', 2);
        this.killBatch = 0; this.killMsgT = w.time;
      }
    }

    // 子彈線段命中測試：回傳被打中的鳥
    hitTest(a, b) {
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
      for (const f of this.flocks) {
        if (Math.abs(f.c.x - mx) > 260 || Math.abs(f.c.z - mz) > 260) continue;
        for (const bd of f.birds) {
          if (Math.abs(bd.pos.y - b.y) > 40) continue;
          if (FL.weapons.segSphere(a, b, bd.pos, HIT_R[bd.kind] || 1.4)) return bd;
        }
      }
      return null;
    }
    // 爆炸範圍內的鳥全部擊落
    blast(pos, r, byPlayer) {
      let n = 0;
      for (const f of this.flocks) {
        if (Math.abs(f.c.x - pos.x) > r + 200 || Math.abs(f.c.z - pos.z) > r + 200) continue;
        for (const bd of f.birds.slice()) if (bd.pos.dist(pos) < r) { this.kill(bd, byPlayer, 'blast'); n++; }
      }
      return n;
    }
    // 擊落一隻鳥：羽毛、往下掉、計數（玩家擊落才算）
    kill(b, byPlayer, how) {
      const f = b.f, i = f.birds.indexOf(b);
      if (i < 0) return;
      f.birds.splice(i, 1);
      const w = this.world;
      w.fx.feathers(b.pos, b.vel, b.kind === 'raptor' ? 'eagle' : b.kind);
      this.falling.push({ kind: b.kind, pos: b.pos.clone(), vel: b.vel.clone().add(new Vec3(rand(-3, 3), rand(0, 3), rand(-3, 3))),
        q: FL.Quat.fromEuler(b.hdg, b.pitch, b.bank), spin: new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize(), t: 0 });
      // 其他鳥受驚
      for (const o of f.birds) if (!f.attack && o.pos.dist(b.pos) < 60) { o.fleeDir = Vec3.sub(o.pos, b.pos).normalize().add(new Vec3(0, rand(0, 0.6), 0)).normalize(); o.fleeT = rand(2, 3); }
      if (!byPlayer) return;
      this.kills++; this.killBatch++;
      const left = this.nextEagle - this.kills;
      if (FL.eagle && !FL.eagle.active(w)) {
        if (left === Math.round(EAGLE_AT * 0.6) || left === 5) { w.msg(left === 5 ? '天空傳來刺耳的鷹嘯……（再 5 隻）' : '鳥群開始騷動，遠方有巨大的影子在盤旋……', 'warn', 4); w.sound('screech', { pos: w.player.pos.clone().add(new Vec3(0, 600, -2000)) }); }
        if (left <= 0) FL.eagle.spawn(w);
      }
    }

    strike(b, at) {
      const w = this.world, P = w.player, K = KINDS[b.kind];
      const k = clamp((P.data.V / 200) ** 2, 0.25, 2.5);
      const dmg = Math.round(K.dmg * k);
      this.strikes++;
      this.kills++; this.killBatch++;
      w.fx.feathers(at, P.vel, b.kind === 'raptor' ? 'eagle' : b.kind);
      this.falling.push({ kind: b.kind, pos: at.clone(), vel: P.vel.clone().scale(0.3), q: FL.Quat.fromEuler(b.hdg, 0, 0), spin: new Vec3(1, 0.3, 0.5).normalize(), t: 0 });
      if (FL.eagle && !FL.eagle.active(w) && this.kills >= this.nextEagle) FL.eagle.spawn(w);
      w.sound('birdstrike');
      if (P.invulnerable) { w.msg('鳥擊！撞上一隻' + K.name, 'warn', 2.5); return; }
      P.damage(dmg, '鳥擊');
      w.msg('鳥擊！撞上一隻' + K.name + '（機體 ' + Math.max(0, Math.round(P.hp)) + '%）', 'warn', 3);
    }
  }

  FL.Birds = Birds;
  FL.BIRD_KINDS = KINDS;
  FL.BIRD_EAGLE_AT = EAGLE_AT;
})(window.FL);
