'use strict';
/*
 * Boss（皆為原創設計）：
 *  - 深海巨怪：潛伏在海灣、會潛水 / 浮出；觸手會拍打或纏住低空飛機與船隻，口中噴出水彈。
 *    浮出時才能鎖定；眼睛是弱點（×3），觸手可以被打斷。
 *  - 熔岩巨人：約 140 m 高的岩石巨人，從山區走向基地；會投擲巨石、揮手拍擊靠近的飛機。
 *    胸口的熔岩核心（×2.5）與頭部（×2）是弱點，岩石四肢很硬。
 * 兩者都放在 world.ground 中（isGround / isBoss），因此 AGM-65、機砲、瞄準鏡、自動追擊都能直接使用。
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand, wrapPi } = FL;
  const G = 9.80665;
  const M3 = () => FL.geodata;

  // 點到線段的距離
  function segDist(p, a, b) {
    const ab = Vec3.sub(b, a), L2 = ab.lenSq();
    const t = L2 > 0 ? clamp(Vec3.sub(p, a).dot(ab) / L2, 0, 1) : 0;
    return p.dist(a.clone().addScaled(ab, t));
  }

  /* ---------- 共用基底 ---------- */
  class BossBase {
    constructor(t, opts = {}) {
      this.isGround = true; this.isBoss = true;
      this.t = t; this.side = opts.side || 'red'; this.callsign = t.tag;
      this.id = 'b' + Math.floor(Math.random() * 1e6);
      this.base = new Vec3(); this.pos = new Vec3(); this.vel = new Vec3(); this.q = new Quat();
      this.hp = t.hp; this.alive = true; this.crashed = false; this.gone = false; this.hidden = false;
      this.radar = null; this.time = 0; this.parts = []; this.msgT = -9; this.roarT = -9;
      this.data = { mach: 0, agl: 0 }; this.eng = { ab: 0, core: 0 };
    }
    toWorld(arr) { return this.q.rotate(new Vec3(arr[0], arr[1], arr[2])).add(this.base); }
    // 膠囊集合的距離（命中判定用）
    // 點在多個部位內時，以倍率最高的部位（弱點）為準
    nearest(p) {
      let best = Infinity, part = null, inPart = null;
      for (const c of this.parts) {
        if (c.off) continue;
        const d = (c.b ? segDist(p, c.a, c.b) : p.dist(c.a)) - c.r;
        if (d < best) { best = d; part = c; }
        if (d <= 1.5 && (!inPart || c.mult > inPart.mult)) inPart = c;
      }
      return { d: Math.max(best, 0), part: inPart || part };
    }
    distTo(p) { return this.hidden ? Infinity : this.nearest(p).d; }
    segHit(a, b) {
      if (this.hidden) return null;
      const L = a.dist(b), n = Math.max(2, Math.ceil(L / 2.5));
      for (let i = 0; i <= n; i++) { const p = Vec3.lerp(a, b, i / n); if (this.nearest(p).d <= 0.3) return p; }
      return null;
    }
    damage(amount, cause, gun, at) {
      if (!this.alive || this.hidden) return false;
      const part = at ? this.nearest(at).part : null;
      const mult = part ? part.mult : 1;
      const dmg = amount * mult / (gun ? this.t.gunArmor : this.t.armor);
      this.hp -= dmg;
      this.recent = (this.recent || 0) + dmg;
      this.lastHitT = this.time;
      if (part && part.onHit) part.onHit(dmg, gun);
      const w = this.world;
      if (w && part && part.weak && (!gun || this.time - this.msgT > 2.5)) {
        this.msgT = this.time;
        w.msg('命中弱點：' + part.weak + '！（傷害 ×' + mult + '）', 'ok', 2.2);
      }
      if (!gun && w && this.time - this.roarT > 4) { this.roarT = this.time; w.sound('roar', { pos: this.pos.clone() }); }
      if (this.hp <= 0) { this.hp = 0; this.alive = false; this.killCause = cause; this.deathT = 0; return true; }
      return false;
    }
    get hpFrac() { return clamp(this.hp / this.t.hp, 0, 1); }
  }

  /* ---------- Boss 投射物（巨石、水彈） ---------- */
  function fireShot(world, kind, from, target, speed, opts = {}) {
    const P = target;
    // 迭代求攔截點（直線飛行的目標會被打中，機動閃避才躲得掉）
    const lead = opts.lead !== undefined ? opts.lead : 1;
    let tof = clamp(from.dist(P.pos) / speed, 0.5, 16), aim = P.pos.clone();
    for (let k = 0; k < 4; k++) {
      aim = P.pos.clone().addScaled(P.vel, tof * lead);
      tof = clamp(from.dist(aim) / speed, 0.5, 16);
    }
    const g = kind === 'rock' ? 3 : kind === 'fire' ? 0.4 : 1.5;
    const vel = Vec3.sub(aim, from).scale(1 / tof);
    vel.y += 0.5 * g * tof;
    const s = { kind, pos: from.clone(), prev: from.clone(), vel, g, r: kind === 'rock' ? 5 : kind === 'fire' ? 6 : 3.5, dmg: kind === 'rock' ? 30 : kind === 'fire' ? 22 : 18, t: 0, life: tof + 6,
      target: P, homing: opts.homing || 0, owner: opts.owner, spin: new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize(), q: new Quat() };
    world.bossShots.push(s);
    if (P === world.player) {
      if (world.time - (world._shotMsgT || -9) > 5) { world._shotMsgT = world.time; world.msg(kind === 'rock' ? '巨石飛來！注意閃避' : kind === 'fire' ? '冥火球來襲！注意閃避' : '水彈來襲！注意閃避', 'alert', 2); }
      world.sound('whoosh', { pos: from.clone() });
    }
    return s;
  }
  function updateShots(world, dt) {
    const S = world.bossShots, P = world.player;
    for (let i = S.length - 1; i >= 0; i--) {
      const s = S[i];
      s.t += dt;
      s.prev.copy(s.pos);
      if (s.homing && s.target && s.target.alive) {
        // 比例導引式的修正：朝目標的預測位置
        const rel = Vec3.sub(s.target.pos, s.pos), Rr = rel.len();
        const vc = -Vec3.sub(s.target.vel, s.vel).dot(rel) / Math.max(Rr, 1);
        const tgo = Rr / Math.max(vc, 60);
        const want = rel.addScaled(s.target.vel, tgo).add(new Vec3(0, 0.5 * s.g * tgo * tgo, 0)).normalize().scale(s.vel.len());
        s.vel.add(Vec3.sub(want, s.vel).scale(Math.min(1, s.homing * dt)));
      }
      s.vel.y -= s.g * dt;
      s.pos.addScaled(s.vel, dt);
      s.q = s.q.mul(Quat.axisAngle(s.spin, 2.5 * dt));
      // 尾跡
      s.fxT = (s.fxT || 0) - dt;
      if (s.fxT <= 0) { s.fxT = 0.03; if (s.kind === 'rock') world.fx.rockTrail(s.pos); else if (s.kind === 'fire') world.fx.fireTrail(s.pos, s.vel); else world.fx.waterTrail(s.pos, s.vel); }
      if (P) s.closest = Math.min(s.closest || 1e9, s.pos.dist(P.pos));
      let dead = s.t > s.life;
      if (dead && world.shotLog) world.shotLog.push(s.closest);
      // 打其他單位（巨怪對船艦開火）
      const T = s.target, wn = s.kind === 'rock' ? '巨石' : s.kind === 'fire' ? '冥火球' : '水彈', cause = s.kind === 'water' ? '巨怪水彈' : wn;
      if (!dead && T && T !== P && T.alive && T.isGround) {
        if (T.distTo(s.pos) < s.r + 6) {
          dead = true;
          world.fx.waterSplash(s.pos); world.fx.explosion(s.pos, null, 0.4);
          if (T.damage(s.dmg * 1.5, cause) && world.onGroundKill) world.onGroundKill(T, s.owner, wn);
        }
      }
      // 投射物不認人：指定的目標以外，剛好擋在路上的飛機（不分敵我）一樣會被砸中
      if (!dead) for (const a of world.aircraft) {
        if (a === P || a === s.owner || !a.alive || a.crashed || a.hidden || (a !== T && (a.easter || a.invulnerable))) continue;
        if (Math.abs(a.pos.x - s.pos.x) > 500 || Math.abs(a.pos.y - s.pos.y) > 500 || Math.abs(a.pos.z - s.pos.z) > 500) continue;
        if (!(a.segHit ? a.segHit(s.prev, s.pos) : FL.weapons.segSphere(s.prev, s.pos, a.pos, s.r + 9))) continue;
        dead = true;
        if (s.kind === 'water') world.fx.waterSplash(s.pos);
        world.fx.explosion(s.pos, null, s.kind === 'water' ? 0.4 : 0.7);
        const was = a.alive; a.damage(s.dmg, cause);
        if (was && !a.alive) world.onKill(a, s.owner || { t: { gun: { name: wn } } }, wn);
        break;
      }
      if (!dead && P && P.alive && FL.weapons.segSphere(s.prev, s.pos, P.pos, s.r + (s.kind === 'rock' ? 8 : 7))) {
        dead = true;
        world.fx.explosion(s.pos, P.vel.clone().scale(0.3), s.kind === 'rock' ? 0.9 : s.kind === 'fire' ? 0.8 : 0.5);
        if (s.kind === 'water') world.fx.waterSplash(s.pos);
        world.sound('hitme');
        P.damage(s.dmg, s.kind === 'rock' ? '巨石擊中' : s.kind === 'fire' ? '冥火球擊中' : '水彈擊中');
        world.msg(s.kind === 'rock' ? '被巨石擊中！' : s.kind === 'fire' ? '被冥火球擊中！' : '被水彈擊中！', 'alert', 2.5);
      }
      if (!dead) {
        const gy = FL.terrain.surface(s.pos.x, s.pos.z);
        if (s.pos.y < gy) {
          dead = true;
          if (FL.terrain.height(s.pos.x, s.pos.z) < 0) world.fx.waterSplash(s.pos); else world.fx.groundImpact(s.pos, s.kind === 'rock' ? 1.1 : 0.4);
          if (s.kind === 'rock') world.sound('thud', { pos: s.pos.clone() });
          if (s.kind !== 'water' && world.onBlast) world.onBlast(s.pos, s.kind === 'rock' ? 28 : 18, s.kind === 'rock' ? 170 : 120, s.owner, wn, true, s.kind === 'fire');
        }
      }
      if (dead) S.splice(i, 1);
    }
  }

  /* =================== 深海巨怪 =================== */
  const MONSTER_T = { name: '深海巨怪', tag: '巨怪', mesh: 'sm_head', domain: 'sea', hp: 1500, armor: 1, gunArmor: 2, len: 760, r: 50, h: 460, cy: 12 };
  // 所有船艦（不分敵我）都是巨怪的獵物；船艦的防空砲也會對巨怪開火
  function seaPrey(world, from, R) {
    return world.ground.filter(u => u.alive && !u.gone && !u.isMonster && u.t.domain === 'sea' && u.base.dist(from) < R);
  }
  class SeaMonster extends BossBase {
    constructor(opts = {}) {
      super(MONSTER_T, opts);
      this.isMonster = true;
      this.k = opts.scale || 2.5;
      this.maxDepth = 130 * this.k;
      this.state = 'submerged'; this.stateT = opts.surfaceIn || 6; this.depth = this.maxDepth; this.hdg = opts.hdg || 0; this.speed = 0;
      this.hidden = true;
      this.remote = []; this.eruptT = rand(5, 8);
      const n = 8;
      this.tents = [];
      for (let k = 0; k < n; k++) {
        const a = (k + 0.5) / n * Math.PI * 2;
        this.tents.push({ a, hp: 140, alive: true, phase: rand(0, 6.28), joints: [], dirs: [], grab: null, reach: 0, hitT: 0 });
      }
      this.boltT = 4; this.ships = opts.ships || [];
    }
    place(x, z, hdg) { this.base.set(x, 0, z); this.hdg = hdg || 0; this.pose(0); return this; }

    // 依狀態 / 時間計算頭部與觸手位置
    pose(dt) {
      const yOff = -this.depth;
      this.q = Quat.fromEuler(this.hdg, 0, 0);
      const fw = this.q.forward(), up = new Vec3(0, 1, 0);
      this.head = this.base.clone().add(new Vec3(0, yOff, 0));
      const lean = this.alive ? -0.18 + 0.04 * Math.sin(this.time * 0.8) : -0.05;
      this.headQ = Quat.fromEuler(this.hdg, lean, 0.03 * Math.sin(this.time * 0.6));
      const k = this.k;
      const HW = (x, y, z) => this.headQ.rotate(new Vec3(x * k, y * k, z * k)).add(this.head);
      this.pos = HW(0, 8, -6);
      this.eyes = [HW(10, 4, -18.6), HW(-10, 4, -18.6)];
      this.mouth = HW(0, -2, -24);
      const M = M3().TENT, t = this.time;
      this.parts = [
        { a: this.eyes[0], r: 4.2 * k, mult: 3, weak: '眼睛' }, { a: this.eyes[1], r: 4.2 * k, mult: 3, weak: '眼睛' },
        { a: this.head.clone().add(new Vec3(0, -12 * k, 0)), b: this.head.clone().add(new Vec3(0, 26 * k, 0)).addScaled(fw, -6 * k), r: 19 * k, mult: 1.2 }
      ];
      for (const T of this.tents) {
        const out = new Vec3(Math.sin(this.hdg + T.a), 0, -Math.cos(this.hdg + T.a));
        let j = this.head.clone().addScaled(out, 15 * k).add(new Vec3(0, -4 * k, 0));
        const side = up.cross(out).normalize();
        let d = out.clone().scale(0.55).add(new Vec3(0, 0.85, 0)).normalize();
        const n = T.alive ? M.n : 3;
        T.joints = [j.clone()]; T.dirs = [];
        const kk = this.k;
        for (let i = 0; i < n; i++) {
          const k = i / M.n;
          // 擺動：在垂直面上捲曲 + 側向搖擺
          const bend = (0.15 + 0.12 * Math.sin(t * 0.9 + T.phase + i * 0.55)) * (0.4 + k) * (this.alive ? 1 : 0.5);
          const sway = 0.12 * Math.sin(t * 1.3 + T.phase * 2 + i * 0.8);
          d = rot(d, side, bend * 0.55); d = rot(d, up, sway);
          if (T.reach > 0 && T.aim) {
            const to = Vec3.sub(T.aim, j).normalize();
            d = Vec3.lerp(d, to, T.reach * (0.25 + 0.6 * k)).normalize();
          }
          T.dirs.push(d.clone());
          j = j.clone().addScaled(d, M.L * kk);
          T.joints.push(j);
          const tt = T;
          this.parts.push({ a: T.joints[i], b: j, r: M3().tentR(i) * k + 0.6, mult: 0.8, tent: T, onHit: (dmg) => this.hitTentacle(tt, dmg) });
        }
        T.tip = j;
      }
      void dt;
    }
    hitTentacle(T, dmg) {
      if (!T.alive) return;
      T.hp -= dmg;
      if (T.hp <= 0) {
        T.alive = false; this.hp -= 60;
        const w = this.world;
        if (w) { w.msg('打斷一條觸手！', 'ok', 2.5); w.fx.waterSplash(T.joints[3] || this.head); w.sound('roar', { pos: this.pos.clone() }); }
      }
    }

    update(dt, world) {
      this.world = world;
      this.time += dt;
      if (this.gone) return;
      if (!this.alive) return this.dying(dt, world);
      const P = world.player;
      // ---- 狀態機：潛水 → 上浮 → 浮出 → 下潛 ----
      this.stateT -= dt;
      const rage = this.hpFrac < 0.5;
      if (this.state === 'submerged' && this.stateT <= 0) {
        this.state = 'rising'; this.stateT = 3.6;
        world.sound('roar', { pos: this.base.clone() });
        if (P && P.pos.dist(this.base) < 30000) world.msg('深海巨怪浮出水面！', 'alert', 3);
      } else if (this.state === 'rising') {
        this.depth = Math.max(0, this.depth - this.maxDepth / 3.4 * dt);
        if (this.stateT <= 0) { this.state = 'surfaced'; this.stateT = rage ? rand(34, 40) : rand(30, 36); this.depth = 0; }
        if (Math.random() < dt * 14) world.fx.waterSplash(new Vec3(this.base.x + rand(-90, 90), 0.5, this.base.z + rand(-90, 90)));
      } else if (this.state === 'surfaced' && this.stateT <= 0) {
        this.state = 'diving'; this.stateT = 5.5;
        if (P && P.pos.dist(this.base) < 20000) world.msg('巨怪準備潛入水中……', 'dim', 2.5);
      } else if (this.state === 'diving') {
        this.depth = Math.min(this.maxDepth, this.depth + this.maxDepth / 5.5 * dt);
        if (this.stateT <= 0) { this.state = 'submerged'; this.stateT = rage ? rand(4, 6) : rand(5, 8); }
      }
      this.hidden = this.depth > 14 * this.k;
      // 短時間內受到重創：提早潛逃（保護貨輪的方法）
      this.recent = Math.max(0, (this.recent || 0) - dt * 25);
      if (this.state === 'surfaced' && this.recent > 260) {
        this.state = 'diving'; this.stateT = 5.5; this.recent = 0;
        world.msg('巨怪受創，潛入水中！', 'ok', 2.5);
      }
      // ---- 移動：潛水時朝目標（船隻或玩家）游去 ----
      let goal = null;
      const ships = seaPrey(world, this.base, 30000);
      if (P && P.alive && P.pos.dist(this.base) < 7000 && P.data.agl < 1500) goal = P.pos;
      else if (ships.length) {
        const prey = ships.reduce((a, b) => (a.base.dist(this.base) < b.base.dist(this.base) ? a : b));
        goal = prey.base;
        if (prey !== this.prey) { this.prey = prey; if (P && prey.side === 'red' && prey.base.dist(P.pos) < 40000 && this.time > 5) world.msg('巨怪轉向攻擊' + prey.callsign + '！', 'info', 3); }
      }
      const vMax = this.state === 'submerged' ? (rage ? 26 : 22) : this.state === 'surfaced' ? (rage ? 10 : 8) : 10;
      if (goal) {
        const to = Vec3.sub(goal, this.base); to.y = 0;
        const d = to.len();
        const want = Math.atan2(to.x, -to.z);
        this.hdg += clamp(wrapPi(want - this.hdg), -0.25 * dt, 0.25 * dt);
        this.speed += clamp((d > 60 * this.k ? vMax : 0) - this.speed, -3 * dt, 2 * dt);
      } else this.speed = Math.max(0, this.speed - 2 * dt);
      const fw = new Vec3(Math.sin(this.hdg), 0, -Math.cos(this.hdg));
      const nx = this.base.x + fw.x * this.speed * dt, nz = this.base.z + fw.z * this.speed * dt;
      if (FL.terrain.height(nx, nz) < -18) { this.base.x = nx; this.base.z = nz; } else { this.hdg += 0.6 * dt; this.speed *= 0.95; }
      this.vel.copy(fw).scale(this.speed);
      // ---- 觸手攻擊 ----
      const targets = [];
      for (const a of world.aircraft) if (a.alive && !a.easter && a.pos.dist(this.base) < 500 * this.k) targets.push(a);
      for (const s of ships) if (s.base.dist(this.base) < 260 * this.k) targets.push(s);
      for (const T of this.tents) {
        if (!T.alive) { T.reach = 0; continue; }
        T.hitT -= dt;
        let best = null, bd = 135 * this.k;
        if (this.depth < 24) for (const tg of targets) {
          const base = T.joints[0];
          const d = tg.pos.dist(base);
          if (d < bd) { bd = d; best = tg; }
        }
        T.aim = best ? best.pos.clone() : null;
        T.reach += ((best ? 1 : 0) - T.reach) * Math.min(1, dt * 2.2);
        if (best && T.tip && T.hitT <= 0) {
          // 船：觸手伸到就纏住；飛機：要真的被觸手末段掃到
          const dTip = best.isGround ? (T.reach > 0.7 ? 0 : 1e9) : segDist(best.pos, T.joints[Math.max(0, T.joints.length - 4)], T.tip);
          if (dTip < (best.isGround ? 1 : 16)) {
            T.hitT = best.isGround ? 2.5 : 1.2;
            if (best.isGround) grabShip(world, this, best, T.tip);
            else {
              const was = best.alive;
              best.damage(30, '巨怪觸手擊中');
              best.vel.add(new Vec3(rand(-30, 30), 25, rand(-30, 30)));
              world.fx.waterSplash(best.pos);
              if (best === P) { world.msg('被觸手擊中！快拉高！', 'alert', 2.5); world.sound('hitme'); }
              else if (was && !best.alive) world.onKill(best, this, '巨怪觸手');
            }
          }
        }
      }
      // ---- 水彈 ----
      if (this.state === 'surfaced') {
        this.boltT -= dt;
        if (this.boltT <= 0) {
          let tg = null;
          if (P && P.alive) { const d = P.pos.dist(this.mouth); if (d < 4500 && d > 250) tg = P; }
          if (!tg) {
            let bd = 3800;
            for (const a of world.aircraft) { if (!a.alive || a === P || a.easter || a.isEagle) continue; const d = a.pos.dist(this.mouth); if (d < bd && d > 250) { bd = d; tg = a; } }
          }
          if (!tg) { let bd = 3200; for (const s of ships) { const d = s.pos.dist(this.mouth); if (d < bd && d > 300) { bd = d; tg = s; } } }
          if (tg) { this.boltT = rage ? rand(2, 3.2) : rand(3.2, 5); fireShot(world, 'water', this.mouth, tg, 330, { homing: 0.6, owner: this }); }
          else this.boltT = 1;
        }
      }
      this.erupt(dt, world, rage, ships);
      this.pose(dt);
      // 水面效果：潛水時的漩渦白浪，浮出時頭部周圍的浪花
      this.fxT = (this.fxT || 0) - dt;
      if (this.fxT <= 0) {
        this.fxT = 0.07;
        const k = this.k, a = rand(0, Math.PI * 2), r = this.state === 'submerged' ? rand(10, 55) * k : rand(22, 40) * k;
        world.fx.wake(new Vec3(this.base.x + Math.cos(a) * r, 0.4, this.base.z + Math.sin(a) * r), (this.state === 'submerged' ? 2.4 : 1.8) * k / 1.6);
        if (this.speed > 4) { const p = this.base.clone().addScaled(fw, -30 * k); p.y = 0.4; world.fx.wake(p, 2.6 * k / 1.6); }
        if (this.state !== 'submerged' && Math.random() < 0.25) world.fx.waterSplash(new Vec3(this.base.x + rand(-30, 30) * k, 0.5, this.base.z + rand(-30, 30) * k));
      }
    }
    dying(dt, world) {
      this.deathT += dt;
      this.hidden = false;
      if (this.deathT < 4) { this.depth = Math.max(-6, this.depth - 6 * dt); if (Math.random() < dt * 10) world.fx.waterSplash(this.head.clone().add(new Vec3(rand(-30, 30) * this.k, 2, rand(-30, 30) * this.k))); }
      else this.depth += 14 * dt;
      if (Math.random() < dt * 6) world.fx.wake(new Vec3(this.base.x + rand(-60, 60), 0.4, this.base.z + rand(-60, 60)), 2.2);
      for (const T of this.tents) T.reach = 0;
      this.pose(dt);
      for (const r of this.remote) if (!r.gone && r.state !== 'sink') r.sinkNow();
      if (this.depth > this.maxDepth) this.gone = true;
    }

    // 渲染：頭部 + 觸手段
    draw(R, tint) {
      // 水面下的巨大黑影：潛水時也看得到牠在哪裡
      const sh = clamp((this.depth - 6 * this.k) / (30 * this.k), 0, 1) * (this.alive ? 1 : Math.max(0, 1 - this.deathT / 12));
      if (!this.gone && sh > 0.02) R.drawObject('sm_shadow', Quat.fromEuler(this.hdg, 0, 0), new Vec3(this.base.x, 0.9, this.base.z), 50 * this.k * (0.55 + 0.45 * sh), [1, 1, 1], 0);
      if (this.depth > this.maxDepth * 0.82) return;
      R.drawObject('sm_head', this.headQ, this.head, this.k, tint);
      for (const T of this.tents) {
        const up = new Vec3(0, 1, 0);
        for (let i = 0; i < T.dirs.length; i++) {
          const d = T.dirs[i];
          const q = Quat.lookRotation(d, Math.abs(d.y) > 0.95 ? new Vec3(Math.sin(this.hdg + T.a), 0, -Math.cos(this.hdg + T.a)) : up);
          R.drawObject('tseg' + i, q, T.joints[i], this.k, tint);
        }
      }
    }
    glow(parts) {
      if (!this.alive) return;
      // 觸手上的發光吸盤：從很遠就看得到
      const pulse = 0.75 + 0.25 * Math.sin(this.time * 2.2);
      for (const T of this.tents) {
        if (!T.alive) continue;
        for (let i = 2; i < T.joints.length; i += 2) {
          const p = T.joints[i];
          if (p.y < -3) continue;
          parts.push({ p, size: 3.2 * this.k, col: [0.35, 0.95, 1, 0.32 * pulse], add: true });
        }
      }
      if (this.depth > 40) return;
      for (const e of this.eyes) parts.push({ p: e, size: (6 + Math.sin(this.time * 3) * 0.8) * this.k, col: [1, 0.75, 0.2, 0.55], add: true });
    }
  }
  function rot(v, axis, ang) { return Quat.axisAngle(axis, ang).rotate(v.clone()); }

  // 觸手纏住船艦：同一艘船每 1.2 秒最多受一次傷（航艦很大、比較耐打）
  function grabShip(world, owner, ship, at, mult = 1) {
    if (world.time - (ship.grabT || -9) < 1.2) return;
    ship.grabT = world.time;
    const dmg = 6 * mult * (ship.isCarrier ? 0.25 : 1);
    if (ship.damage(dmg, '被巨怪觸手纏住') && world.onGroundKill) world.onGroundKill(ship, owner, '觸手');
    world.fx.waterSplash(at && at.y < 60 ? at : ship.pos);
    const P = world.player;
    if (P && world.time - (ship.grabMsgT || -99) > 12 && ship.base.dist(P.pos) < 40000) {
      ship.grabMsgT = world.time;
      world.msg('巨怪正在攻擊' + (ship.side === 'blue' ? '我方' : '敵方') + ship.callsign + '！', ship.side === 'blue' ? 'alert' : 'info', 3);
    }
  }

  /* ---------- 從海中竄出的觸手（巨怪在附近時，於低空飛機前方或船邊出現） ---------- */
  const TENT_T = { name: '巨怪觸手', tag: '觸手', mesh: 'tseg0', domain: 'sea', hp: 100, armor: 1, gunArmor: 3, len: 600, r: 12, h: 340, cy: 0 };
  class SeaTentacle extends BossBase {
    constructor(monster, at, target, k) {
      super(TENT_T, { side: 'red' });
      this.isBoss = false; this.isMonster = true; this.typeKey = 'TENTACLE'; this.callsign = '觸手';
      this.monster = monster; this.target = target; this.k = k;
      this.base.set(at.x, 0, at.z);
      this.state = 'warn'; this.stateT = 1.7; this.rise = 0; this.reach = 0; this.hidden = true;
      this.phase = rand(0, 6.28); this.hitT = 0; this.joints = []; this.dirs = [];
      this.out = Vec3.sub(target.pos, this.base); this.out.y = 0;
      if (this.out.lenSq() < 1) this.out.set(1, 0, 0);
      this.out.normalize();
      this.pose();
    }
    sinkNow() { if (this.state !== 'sink') { this.state = 'sink'; this.stateT = 2.2; } }
    pose() {
      const M = M3().TENT, k = this.k, t = this.time, up = new Vec3(0, 1, 0);
      const side = up.cross(this.out).normalize();
      let j = this.base.clone().add(new Vec3(0, -M.L * k * M.n * (1 - this.rise) - 8, 0));
      let d = this.out.clone().scale(-0.25).add(new Vec3(0, 1, 0)).normalize();
      this.joints = [j.clone()]; this.dirs = []; this.parts = [];
      const aim = this.target && this.target.alive && (this.state === 'up' || this.state === 'rise') && this.target.pos.dist(this.base) < 900 * this.k ? this.target.pos : null;
      for (let i = 0; i < M.n; i++) {
        const f = i / M.n;
        const bend = (0.16 + 0.14 * Math.sin(t * 1.4 + this.phase + i * 0.6)) * (0.3 + f);
        d = rot(d, side, bend * 0.5); d = rot(d, up, 0.1 * Math.sin(t * 1.7 + i * 0.7));
        if (aim) d = Vec3.lerp(d, Vec3.sub(aim, j).normalize(), this.reach * (0.15 + 0.55 * f)).normalize();
        this.dirs.push(d.clone());
        const nj = j.clone().addScaled(d, M.L * k);
        if (nj.y > -4) this.parts.push({ a: j, b: nj, r: M3().tentR(i) * k + 0.6, mult: i > 5 ? 1.5 : 1 });
        j = nj; this.joints.push(j);
      }
      this.tip = j;
      this.pos = this.joints[Math.min(4, this.joints.length - 1)].clone();
      if (this.pos.y < 5) this.pos.y = 5;
    }
    update(dt, world) {
      this.world = world; this.time += dt;
      if (this.gone) return;
      this.stateT -= dt;
      const B = this.base;
      if (!this.alive && this.state !== 'sink') { this.state = 'sink'; this.stateT = 2.5; }
      if (this.monster && !this.monster.alive && this.state !== 'sink') this.sinkNow();
      if (this.state === 'warn') {
        if (Math.random() < dt * 22) { const a = rand(0, 6.28), r = rand(10, 30) * this.k; world.fx.wake(new Vec3(B.x + Math.cos(a) * r, 0.4, B.z + Math.sin(a) * r), 1.6 * this.k / 1.6); }
        if (this.stateT <= 0) { this.state = 'rise'; this.stateT = 1.2; world.sound('roar', { pos: B.clone() }); }
      } else if (this.state === 'rise') {
        this.rise = Math.min(1, this.rise + dt / 1.2);
        this.reach = Math.min(1, this.reach + dt * 0.8);
        if (Math.random() < dt * 16) world.fx.waterSplash(new Vec3(B.x + rand(-12, 12) * this.k, 0.5, B.z + rand(-12, 12) * this.k));
        if (this.stateT <= 0) { this.state = 'up'; this.stateT = rand(7, 9); this.rise = 1; }
      } else if (this.state === 'up') {
        this.reach = Math.min(1, (this.reach || 0) + dt * 0.9);
        if (this.stateT <= 0) this.sinkNow();
      } else if (this.state === 'sink') {
        this.rise = Math.max(0, this.rise - dt / 2.2);
        if (Math.random() < dt * 8) world.fx.waterSplash(new Vec3(B.x + rand(-10, 10) * this.k, 0.5, B.z + rand(-10, 10) * this.k));
        if (this.rise <= 0) { this.gone = true; return; }
      }
      this.hidden = this.rise < 0.35 || !this.alive;
      this.pose();
      // 掃擊飛機、纏住船艦
      this.hitT -= dt;
      if (this.alive && this.rise > 0.6 && this.hitT <= 0) {
        for (const a of world.aircraft) {
          if (!a.alive || a.easter || a.pos.dist(B) > 400 * this.k) continue;
          let dmin = Infinity;
          for (const p of this.parts) dmin = Math.min(dmin, segDist(a.pos, p.a, p.b) - p.r);
          if (dmin < 18) {
            this.hitT = 1.1;
            const was = a.alive;
            a.monsterBumpT = world.time;          // 同一次掃擊不再另算相撞
            a.damage(25, '海中竄出的觸手');
            a.vel.add(new Vec3(rand(-25, 25), 20, rand(-25, 25)));
            world.fx.waterSplash(a.pos);
            if (a === world.player) { world.msg('被海中竄出的觸手掃中！拉高！', 'alert', 2.5); world.sound('hitme'); world.shake = Math.max(world.shake || 0, 0.8); }
            else if (was && !a.alive) world.onKill(a, this, '巨怪觸手');
          }
        }
        for (const s of world.ground) {
          if (!s.alive || s.isMonster || s.t.domain !== 'sea' || s.base.dist(B) > 90 * this.k) continue;
          grabShip(world, this, s, this.tip, 0.5);
        }
      }
    }
    damage(amount, cause, gun, at) {
      const dead = super.damage(amount, cause, gun, at);
      if (dead) {
        const w = this.world;
        if (this.monster && this.monster.alive) this.monster.hp = Math.max(1, this.monster.hp - 40);
        if (w) { w.msg('斬斷一條海中觸手！（巨怪 −40）', 'ok', 2.5); w.fx.waterSplash(this.joints[4] || this.base); }
      }
      return dead;
    }
    glow(parts) {
      if (!this.alive) return;
      for (let i = 2; i < this.joints.length; i += 2) { const p = this.joints[i]; if (p.y > -3) parts.push({ p, size: 3 * this.k, col: [0.35, 0.95, 1, 0.3], add: true }); }
    }
    draw(R, tint) {
      const up = new Vec3(0, 1, 0);
      for (let i = 0; i < this.dirs.length; i++) {
        if (this.joints[i + 1].y < -10) continue;
        const d = this.dirs[i];
        const q = Quat.lookRotation(d, Math.abs(d.y) > 0.95 ? this.out : up);
        R.drawObject('tseg' + i, q, this.joints[i], this.k, this.alive ? tint : [0.5, 0.45, 0.45]);
      }
    }
  }
  SeaMonster.prototype.erupt = function (dt, world, rage, ships) {
    this.remote = this.remote.filter(r => !r.gone);
    this.eruptT -= dt;
    if (this.eruptT > 0) return;
    this.eruptT = rage ? rand(6, 9) : rand(9, 14);
    if (this.remote.length >= (rage ? 3 : 2)) return;
    const P = world.player, isSea = (x, z) => FL.terrain.height(x, z) < -15;
    let at = null, tg = null;
    // 低空飛過海面的玩家：在前方 2.5 ~ 3.5 秒的航路上竄出
    if (P && P.alive && !P.onGround && P.data.agl < 900 && P.pos.dist(this.base) < 14000) {
      const lead = rand(2.6, 3.4), p = P.pos.clone().addScaled(P.vel, lead);
      const side = new Vec3(-P.vel.z, 0, P.vel.x).normalize().scale(rand(-50, 50));
      p.add(side);
      if (isSea(p.x, p.z)) { at = p; tg = P; }
    }
    if (!at) {
      const near = ships.filter(s => s.base.dist(this.base) < 7000 && !this.remote.some(r => r.target === s));
      if (near.length) {
        tg = near[Math.floor(Math.random() * near.length)];
        const a = rand(0, 6.28), r = tg.t.len * 0.35 + rand(30, 70);
        const p = tg.base.clone().add(new Vec3(Math.cos(a) * r, 0, Math.sin(a) * r));
        if (isSea(p.x, p.z)) at = p;
      }
    }
    if (!at) return;
    const st = new SeaTentacle(this, at, tg, this.k);
    world.ground.push(st); this.remote.push(st);
    if (tg === P) { world.msg('前方海面翻騰！觸手要從海裡竄出 — 拉高！', 'alert', 2.5); world.sound('roar', { pos: at.clone() }); }
  };

  /* =================== 熔岩巨人 =================== */
  const GIANT_T = { name: '熔岩巨人', tag: '巨人', mesh: 'gi_torso', domain: 'land', hp: 1800, armor: 1, gunArmor: 2.5, len: 340, r: 36, h: 260, cy: 140 };
  class Giant extends BossBase {
    constructor(opts = {}) {
      super(GIANT_T, opts);
      this.hdg = 0; this.speed = 0; this.phase = 0; this.goal = opts.goal || new Vec3(0, 0, 0);
      this.throwT = 9; this.throwState = null; this.k = opts.scale || 1.5; this.swipe = 0; this.fall = 0; this.lastStep = 0; this.walk = opts.speed || 8;
    }
    place(x, z, hdg) { this.base.set(x, FL.terrain.height(x, z), z); this.hdg = hdg || 0; this.pose(); return this; }

    pose() {
      const S = M3().GIANT, ph = this.phase;
      this.q = Quat.fromEuler(this.hdg, -this.fall, 0);
      const k = this.k;
      const L = (x, y, z) => this.q.rotate(new Vec3(x * k, y * k, z * k)).add(this.base);
      const Ld = (x, y, z) => this.q.rotate(new Vec3(x, y, z)).normalize();
      const swing = Math.sin(ph) * 0.42 * (this.speed > 0.5 ? 1 : 0.2);
      const hipY = S.thigh + S.shin - 2 - Math.abs(Math.sin(ph)) * 2.5;
      const legs = [];
      for (const side of [1, -1]) {
        const th = swing * side;
        const knee = 0.12 + 0.5 * Math.max(0, Math.cos(ph + (side > 0 ? 0 : Math.PI)) * (this.speed > 0.5 ? 1 : 0.2));
        const hip = new Vec3(side * S.hipW * 0.5, hipY, 0);
        const td = new Vec3(0, -Math.cos(th), -Math.sin(th));
        const kn = hip.clone().addScaled(td, S.thigh);
        const sd = new Vec3(0, -Math.cos(th - knee), -Math.sin(th - knee));
        const ft = kn.clone().addScaled(sd, S.shin);
        legs.push({ hip, kn, ft, td, sd });
      }
      // 腳不穿入地面
      const lift = Math.max(0, ...legs.map(l => -l.ft.y));
      const P = (v) => L(v.x, v.y + lift, v.z);
      const pelvis = new Vec3(0, hipY + lift, 0);
      const lean = 0.08 + (this.swipe ? 0.1 : 0);
      const spine = new Vec3(0, Math.cos(lean), -Math.sin(lean));
      const chest = pelvis.clone().addScaled(spine, 30);
      const neck = pelvis.clone().addScaled(spine, S.torso + 2);
      const fwd = new Vec3(0, 0, -1);
      const arms = [];
      for (const side of [1, -1]) {
        const sh = pelvis.clone().addScaled(spine, S.torso - 6).add(new Vec3(side * S.shoulderW, 0, 0));
        let a = -swing * side * 0.9, out = 0.18;
        let ua = new Vec3(side * Math.sin(out), -Math.cos(a), -Math.sin(a)).normalize();
        let fa = new Vec3(side * 0.12, -Math.cos(a + 0.35), -Math.sin(a + 0.35)).normalize();
        // 投擲動作（右手）
        if (side === 1 && this.throwState) {
          const k = this.throwState.k;
          const raise = new Vec3(0.2, 0.75, 0.62).normalize(), fling = new Vec3(0.15, 0.1, -1).normalize();
          ua = k < 1 ? Vec3.lerp(ua, raise, k).normalize() : Vec3.lerp(raise, fling, Math.min(1, (k - 1) * 2)).normalize();
          fa = k < 1 ? Vec3.lerp(fa, new Vec3(0.1, 0.95, 0.3).normalize(), k).normalize() : Vec3.lerp(new Vec3(0.1, 0.95, 0.3), fling, Math.min(1, (k - 1) * 2)).normalize();
        }
        // 揮手拍擊（左手朝玩家）
        if (side === -1 && this.swipe > 0 && this.swipeDir) {
          ua = Vec3.lerp(ua, this.swipeDir, this.swipe).normalize(); fa = Vec3.lerp(fa, this.swipeDir, this.swipe).normalize();
        }
        const el = sh.clone().addScaled(ua, S.uarm), hd = el.clone().addScaled(fa, S.farm + 6);
        arms.push({ sh, el, hd, ua, fa });
      }
      // 世界座標
      const W = (v) => P(v), D = (v) => Ld(v.x, v.y, v.z);
      const up = D(new Vec3(0, 1, 0)), front = D(fwd);
      this.bones = [];
      const bone = (mesh, a, dir, upHint, len, r, mult, weak) => this.bones.push({ mesh, a: W(a), dir: D(dir), up: upHint, len: len * k, r: r * k, mult, weak });
      bone('gi_pelvis', pelvis, new Vec3(0, 1, 0), front, 10, 16, 0.6);
      bone('gi_torso', pelvis, spine, front, S.torso, 16, 0.6);
      this.headLook = this.headLook || 0;
      const hq = Quat.axisAngle(spine, this.headLook);
      bone('gi_head', neck, spine, D(hq.rotate(fwd.clone())), 18, 10, 2, '頭部');
      for (const l of legs) { bone('gi_thigh', l.hip, l.td, front, S.thigh, 9, 0.5); bone('gi_shin', l.kn, l.sd, front, S.shin, 8, 0.5); }
      for (const a of arms) { bone('gi_uarm', a.sh, a.ua, front, S.uarm, 7.5, 0.5); bone('gi_farm', a.el, a.fa, front, S.farm, 7, 0.5); }
      this.core = W(chest.clone().add(new Vec3(0, 0, -12)));
      this.hands = arms.map(a => W(a.hd));
      this.feet = legs.map(l => W(l.ft));
      this.headPos = W(neck.clone().addScaled(spine, 9));
      this.pos = this.core.clone();
      this.parts = [{ a: this.core, r: 9.5 * k, mult: 2.5, weak: '熔岩核心' }, { a: this.headPos, r: 10 * k, mult: 2, weak: '頭部' }];
      for (const b of this.bones) {
        if (b.mesh === 'gi_head') continue;
        this.parts.push({ a: b.a, b: b.a.clone().addScaled(b.dir, b.len), r: b.r, mult: b.mult });
      }
      for (const h of this.hands) this.parts.push({ a: h, r: 10 * k, mult: 0.5 });
    }

    update(dt, world) {
      this.world = world;
      this.time += dt;
      if (this.gone) return;
      const P = world.player;
      if (!this.alive) {
        this.deathT += dt;
        this.fall = Math.min(1.45, this.fall + dt * (0.15 + this.fall * 0.8));
        this.speed = 0; this.throwState = null; this.swipe = 0;
        if (this.fall < 1.45 && Math.random() < dt * 8) world.fx.wreckSmoke(this.core, 2.5, true);
        if (this.fall >= 1.45 && !this.landed) {
          this.landed = true;
          for (let i = 0; i < 6; i++) world.fx.groundImpact(this.core.clone().add(new Vec3(rand(-60, 60), 0, rand(-60, 60))), 1.6);
          world.sound('boom', { pos: this.core.clone(), size: 3 });
        }
        if (this.landed && Math.random() < dt * 4) world.fx.wreckSmoke(this.core, 3, this.deathT < 20);
        this.pose();
        return;
      }
      const rage = this.hpFrac < 0.45;
      // ---- 行走：朝基地前進 ----
      const to = Vec3.sub(this.goal, this.base); to.y = 0;
      const dGoal = to.len();
      const want = Math.atan2(to.x, -to.z);
      this.hdg += clamp(wrapPi(want - this.hdg), -0.08 * dt, 0.08 * dt);
      const vTarget = (this.swipe > 0.3 ? 0.3 : this.throwState ? 0.65 : 1) * (rage ? this.walk * 1.3 : this.walk);
      this.speed += clamp(vTarget - this.speed, -4 * dt, 2 * dt);
      const fw = new Vec3(Math.sin(this.hdg), 0, -Math.cos(this.hdg));
      this.base.x += fw.x * this.speed * dt; this.base.z += fw.z * this.speed * dt;
      const gh = FL.terrain.height(this.base.x, this.base.z);
      this.base.y += (gh - this.base.y) * Math.min(1, dt * 1.5);
      this.vel.copy(fw).scale(this.speed);
      this.phase += this.speed * dt / (40 * this.k) * Math.PI;
      // 腳步：每半個步伐一次
      const step = Math.floor(this.phase / Math.PI);
      if (step !== this.lastStep && this.speed > 1) {
        this.lastStep = step;
        const foot = this.feet ? this.feet[step % 2 ? 1 : 0] : this.base;
        const fp = foot.clone(); fp.y = FL.terrain.surface(foot.x, foot.z) + 1;
        if (FL.terrain.height(foot.x, foot.z) < 0) world.fx.waterSplash(fp); else world.fx.groundImpact(fp, 0.9);
        world.sound('thud', { pos: foot.clone() });
        if (P && P.alive && P.pos.dist(foot) < 2500) world.shake = Math.max(world.shake || 0, 0.6);
      }
      this.dGoal = dGoal;
      // ---- 看向玩家 ----
      if (P && P.alive) {
        const rel = this.q.invRotate(Vec3.sub(P.pos, this.headPos || this.base));
        this.headLook += clamp(clamp(Math.atan2(-rel.x, -rel.z), -1, 1) - this.headLook, -dt, dt);
      }
      // ---- 投擲巨石 ----
      if (P && P.alive) {
        const d = P.pos.dist(this.core);
        if (this.throwState) {
          const st = this.throwState;
          st.t += dt;
          st.k = st.t < 1.4 ? st.t / 1.4 : 1 + (st.t - 1.4) / 0.6;
          if (!st.released && st.t >= 1.55) {
            st.released = true;
            fireShot(world, 'rock', this.hands[0], P, rage ? 320 : 295, { homing: rage ? 0.65 : 0.58, owner: this });
          }
          if (st.t > 2.1) { this.throwState = null; this.throwT = rage ? rand(5, 7) : rand(8, 11); }
        } else {
          this.throwT -= dt;
          if (this.throwT <= 0 && d < 5500 && d > 300) { this.throwState = { t: 0, k: 0 }; if (rage && Math.random() < 0.5) world.sound('roar', { pos: this.core.clone() }); }
        }
        // ---- 揮手拍擊 ----
        if (d < 300 * this.k) {
          this.swipe = Math.min(1, this.swipe + dt * 2.5);
          this.swipeDir = this.q.invRotate(Vec3.sub(P.pos, this.bones ? this.bones[0].a : this.base)).normalize();
        } else this.swipe = Math.max(0, this.swipe - dt * 1.2);
        if (this.hands) for (const h of this.hands) {
          if (P.pos.dist(h) < 16 * this.k && (this.swatT || 0) < this.time) {
            this.swatT = this.time + 1.5;
            P.damage(45, '巨人拍中');
            P.vel.add(Vec3.sub(P.pos, h).normalize().scale(40));
            world.fx.groundImpact(h, 0.5);
            world.msg('被巨人拍中！', 'alert', 2.5); world.sound('hitme');
          }
        }
      }
      this.pose();
      // 熔岩火星
      this.emberT = (this.emberT || 0) - dt;
      if (this.emberT <= 0) { this.emberT = 0.1; world.fx.ember(this.core.clone().add(new Vec3(rand(-8, 8), rand(-8, 8), rand(-8, 8)))); }
    }

    draw(R, tint) {
      if (!this.bones) return;
      const t2 = this.alive ? tint : [0.5, 0.48, 0.46];
      const gUp = this.q.up();
      for (const b of this.bones) R.drawObject(b.mesh, Quat.lookRotation(b.dir, Math.abs(b.dir.dot(b.up)) > 0.9 ? gUp : b.up), b.a, this.k, t2);
    }
    glow(parts) {
      if (!this.core) return;
      const k = this.alive ? 1 : Math.max(0, 1 - this.deathT / 8);
      if (k <= 0) return;
      parts.push({ p: this.core, size: (16 + Math.sin(this.time * 4) * 2) * k * this.k, col: [1, 0.55, 0.15, 0.55 * k], add: true });
      if (this.headPos && this.alive) {
        const hq = Quat.lookRotation(this.bones[2].dir, this.bones[2].up);
        for (const sx of [3.6, -3.6]) parts.push({ p: hq.rotate(new Vec3(sx * this.k, 7.6 * this.k, -10 * this.k)).add(this.bones[2].a), size: 4 * this.k, col: [1, 0.65, 0.2, 0.7], add: true });
      }
    }
  }

  /* =================== 任務 =================== */
  const U = FL.missionUtil;
  const F16_BOSS = [['AIM-9X', 'tip'], ['AIM-9X', 'tip'], ['AGM-65', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing']];
  const hdgTo = (from, to) => Math.atan2(to.x - from.x, -(to.z - from.z));
  function hooks(world, M, dt) {
    U.checkPlayerDead(world, M);
    U.santaHook(world, M, dt, 'other');
    if (FL.eggs) FL.eggs.hook(world, M, dt, 'other');
  }
  function selectAG(world) { const av = world.avionics, i = av.weapons.indexOf('AGM-65'); if (i >= 0) av.sel = i; }

  const MONSTER_MISSION = {
    id: 'monster', title: '深海巨怪', tag: 'BOSS · 海灣',
    desc: '海灣裡出現一隻巨大的深海怪物，正追著兩艘我方貨輪。牠會潛水、浮出：只有浮出水面時才能鎖定與傷害；觸手會拍打低空飛過的飛機，口中會噴出水彈。瞄準牠的眼睛（弱點 ×3），也可以打斷觸手。彈藥用完時按 N 呼叫空投補給，或回基地降落整備。兩艘貨輪都被拖入海底就任務失敗。',
    setup(world) {
      const p0 = new Vec3(16000, 2400, -3000);
      const C = new Vec3(-3200, 0, -15800);
      U.spawnPlayer(world, p0, hdgTo(p0, C), 240, F16_BOSS);
      selectAG(world);
      const rnd = FL.ground.seeded(77);
      const s1 = FL.ground.findSpot(-1500, -12500, 800, 'sea', rnd, 90), s2 = FL.ground.findSpot(-6500, -13000, 800, 'sea', rnd, 90);
      const route = (s) => [s, new Vec3(s.x + 2000, 0, s.z + 5000)];
      this.ships = [
        FL.ground.spawn(world, 'CARGO', s1.x, s1.z, 2.6, { side: 'blue', passive: true, speed: 2.5, route: route(s1), loop: false, callsign: '貨輪 長榮' }),
        FL.ground.spawn(world, 'CARGO', s2.x, s2.z, 2.6, { side: 'blue', passive: true, speed: 2.5, route: route(s2), loop: false, callsign: '貨輪 陽明' })
      ];
      const mp = FL.ground.findSpot(C.x, C.z, 1500, 'sea', rnd, 80);
      this.boss = new SeaMonster({ ships: this.ships, surfaceIn: 25 });
      this.boss.place(mp.x, mp.z, hdgTo(mp, s1));
      world.ground.push(this.boss);
      world.msg('深海巨怪：方位 ' + String(Math.round(((hdgTo(p0, C) / DEG) + 360) % 360)).padStart(3, '0') + '，約 ' + Math.round(p0.dist(C) / 1000) + ' km，正逼近我方貨輪', 'alert', 7);
      world.msg('牠浮出水面時才能鎖定 — 瞄準眼睛！', 'info', 7);
    },
    update(world, dt) {
      hooks(world, this, dt);
      if (world.over) return;
      if (!this.boss.alive) {
        this.winT = (this.winT || 0) + dt;
        if (this.winT === dt) world.msg('深海巨怪被擊敗了！', 'ok', 6);
        if (this.winT > 6) world.over = { result: 'win', reason: '擊敗深海巨怪', t: world.time };
        return;
      }
      if (this.ships.every(s => !s.alive)) world.over = { result: 'lose', reason: '兩艘貨輪都被拖入海底', t: world.time };
    }
  };

  const GIANT_MISSION = {
    id: 'giant', title: '熔岩巨人', tag: 'BOSS · 保衛基地',
    desc: '一具約 200 公尺高的熔岩巨人從東南方山區走向基地！緊急起飛，在牠抵達基地前擊倒牠。胸口的熔岩核心（×2.5）與頭部（×2）是弱點，岩石四肢非常堅硬。牠會投擲巨石、揮手拍擊靠近的飛機。彈藥打完可以降落回基地整備（牠離基地越近越危險），或按 N 呼叫空投補給。',
    setup(world) {
      const A = FL.terrain.AIRPORT;
      U.spawnPlayer(world, new Vec3(0, A.elev + 1.6, 1350), 0, 0, F16_BOSS, true);
      selectAG(world);
      const start = new Vec3(5400, 0, 6000);
      this.boss = new Giant({ goal: new Vec3(0, 0, 0), speed: 10 });
      this.boss.place(start.x, start.z, hdgTo(start, new Vec3(0, 0, 0)));
      world.ground.push(this.boss);
      world.msg('熔岩巨人正從東南方逼近基地（約 8 km）！緊急起飛！', 'alert', 7);
      world.msg('油門推到底起飛，到 150 kt 拉起；收起落架', 'info', 7);
    },
    update(world, dt) {
      hooks(world, this, dt);
      if (world.over) return;
      const B = this.boss;
      if (!B.alive) {
        this.winT = (this.winT || 0) + dt;
        if (this.winT === dt) world.msg('熔岩巨人倒下了！', 'ok', 6);
        if (this.winT > 7) world.over = { result: 'win', reason: '擊倒熔岩巨人，基地守住了', t: world.time };
        return;
      }
      const d = B.dGoal || 1e9;
      for (const k of [6000, 4000, 2500]) if (d < k && !this['w' + k]) { this['w' + k] = true; world.msg('巨人距離基地 ' + (k / 1000) + ' km！', 'alert', 4); }
      if (d < 1300) world.over = { result: 'lose', reason: '熔岩巨人踏平了基地', t: world.time };
    }
  };

  const L = FL.MISSIONS, i = L.findIndex(m => m.id === 'survival');
  L.splice(i < 0 ? L.length : i, 0, MONSTER_MISSION, GIANT_MISSION);

  FL.bosses = { SeaMonster, SeaTentacle, Giant, fireShot, updateShots, seaPrey };
})(window.FL);
