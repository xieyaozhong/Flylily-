'use strict';
/*
 * 巨龍「尼格霍格」（真・最終 Boss）：熔岩巨人倒下後，從牠倒下的地方破土而出。
 *  - 全長約 210 m、翼展約 200 m 的黑龍，頸與尾會蛇行擺動，翅膀分段拍動
 *  - 冥火吐息：鎖定後吸氣蓄力（胸口發光＝弱點 ×3），接著朝前方噴出約 1 km 的火焰
 *  - 冥火球：連發會追蹤的火球
 *  - 你離牠太遠時，會飛去焚燒基地（戰區作戰）
 *  - 頭部 ×2、胸口蓄力時 ×3、翅膀與尾巴 ×0.5；機砲傷害 ×0.35
 *  - 血量低於一半時狂暴：更快、火球更多、冷卻更短
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand, wrapPi } = FL;
  const T = FL.AIRCRAFT_TYPES;
  const D = FL.geodata.DRAGON;
  const AX = new Vec3(1, 0, 0), AY = new Vec3(0, 1, 0), AZ = new Vec3(0, 0, 1);

  T.NIDHOGG = Object.assign({}, T.UAV, {
    name: '尼格霍格', mesh: 'dg_body', short: '尼格霍格', tag: '尼格霍格', empty: 900000, span: 200, eye: [0, 20, -60],
    engines: [], radius: 60, irSig: 2.0, rcs: 60, armor: 12, fall: [0.25, 0.4, 0.7], parts: null,
    gun: { name: '冥火', rate: 0, mv: 0, rounds: 0, dmg: 0, pos: [0, 0, 0], disp: 0, mass: 0 }
  });

  const segDist = (p, a, b) => {
    const ab = Vec3.sub(b, a), t = clamp(Vec3.sub(p, a).dot(ab) / Math.max(ab.lenSq(), 1e-6), 0, 1);
    return p.dist(a.clone().addScaled(ab, t));
  };

  const NECK_ARC = 75 * DEG;                                      // 脖子轉得到的範圍：機頭前方這個角度內
  const PD = { see: 1400, burn: 420, cool: 2.2, coolRage: 1.4 };   // 轉頭燒飛彈：發現距離、火焰燒得到的距離、燒完一枚的喘息時間

  class Dragon extends FL.types2.Scripted {
    constructor(opts) {
      super('NIDHOGG', Object.assign({ side: 'red', callsign: '尼格霍格' }, opts || {}));
      this.isDragon = true; this.isBoss = true; this.hitR = 190;
      this.state = 'emerge'; this.emerging = true;
      this.pose = { a1: 0.9, a2: 0.4, sw1: 0.5, sw2: 1.4, leg: -1.2, tw: 0, amp: 0, hz: 0, ph: 0, a2off: -0.5, base: 0.9, jaw: 0 };
      this.look = null; this.chest = 0; this.t2 = 0;
      this.caps = []; this.neckJ = []; this.tailJ = []; this.headQ = new Quat(); this.mouth = new Vec3();
      this.recent = 0; this.roarT = -9;
    }
    get hpFrac() { return Math.max(0, this.hp / 100); }
    get stateLabel() {
      if (!this.alive) return '已擊敗';
      const s = this.state;
      return s === 'emerge' ? '甦醒中' : s === 'inhale' ? '蓄力吐息 — 打胸口！' : s === 'breath' ? '冥火吐息！' : s === 'volley' ? '冥火球' :
        s === 'raid' ? '飛向基地！' : this.hp < 50 ? '狂暴' : '';
    }
    at(x, y, z) { return this.pos.clone().add(this.q.rotate(new Vec3(x, y, z))); }
    step(dt) {
      if (this.emerging && this.alive) { this.time += dt; this.pos.addScaled(this.vel, dt); this.updateData(FL.atmosphere(Math.max(0, this.pos.y)), this.vel.len()); return; }
      super.step(dt);
    }

    // 依目前姿態算出各節位置與命中膠囊
    buildPose(dt) {
      this.t2 += dt;
      const t = this.t2, q = this.q, P = this.pose;
      const up = q.up();
      const caps = [];
      // 頸：從胸前往頭部，朝 look 方向轉
      const N = D.neck;
      let j = this.at(0, 4, D.body.front);
      const base = q.rotate(new Vec3(0, 0.3, -1).normalize());
      let aim = base;
      if (this.look) {
        const want = Vec3.sub(this.look, j).normalize();
        const cosA = want.dot(q.forward());
        aim = cosA > Math.cos(NECK_ARC) ? want : Vec3.lerp(base, want, 0.5).normalize();
      }
      // 頭不是瞬間甩過去的：平滑轉向（轉頭燒飛彈時甩得比較快）
      if (dt > 0 && this.aimS) aim = Vec3.lerp(this.aimS, aim, 1 - Math.exp(-(this.lookFast ? 12 : 7) * dt)).normalize();
      this.aimS = aim.clone();
      this.neckJ = [j.clone()]; this.neckD = [];
      for (let i = 0; i < N.n; i++) {
        const f = (i + 1) / N.n;
        let d = Vec3.lerp(base, aim, Math.min(1, f * 1.3)).normalize();
        d = Quat.axisAngle(up, 0.1 * Math.sin(t * 1.3 - i * 0.6) + 0.05 * P.amp * Math.sin(P.ph * 6.2832 - 0.8 - i * 0.55)).rotate(d);   // 頸波動落後拍翅
        this.neckD.push(d);
        const nj = j.clone().addScaled(d, N.L);
        caps.push({ a: j, b: nj, r: N.r0 + (N.r1 - N.r0) * f + 0.5, mult: 1, name: '頸部' });
        j = nj; this.neckJ.push(j.clone());
      }
      const hd = this.neckD[N.n - 1];
      this.headQ = Quat.lookRotation(hd, Math.abs(hd.dot(up)) > 0.95 ? q.forward() : up);
      this.headPos = j.clone();
      this.mouth = j.clone().addScaled(hd, D.head - 2).addScaled(this.headQ.up(), -1.5);
      caps.push({ a: j.clone().addScaled(hd, 2), b: j.clone().addScaled(hd, D.head - 2), r: 5.5, mult: 2, name: '頭部' });
      // 身體與胸口（蓄力時是弱點）
      caps.push({ a: this.at(0, -2, -21), b: this.at(0, -2, -7), r: 11.5, mult: this.chest > 0.3 ? 3 : 1, name: '胸口' });
      caps.push({ a: this.at(0, 0, -22), b: this.at(0, 1, 24), r: 12, mult: 1, name: '軀幹' });
      // 尾：蛇行擺動
      const TL = D.tail;
      j = this.at(0, 2, D.body.back);
      const back = q.rotate(new Vec3(0, -0.06, 1).normalize());
      this.tailJ = [j.clone()]; this.tailD = [];
      for (let i = 0; i < TL.n; i++) {
        const f = (i + 1) / TL.n;
        let d = Quat.axisAngle(up, (0.08 + 0.05 * i) * Math.sin(t * 1.6 - i * 0.55) - (this.bankVisual || 0) * (0.1 + i * 0.045) + 0.06 * P.amp * Math.sin(P.ph * 6.2832 - 1.1 - i * 0.5)).rotate(back);   // 尾巴反向平衡轉彎
        d = Quat.axisAngle(q.right(), 0.04 * Math.sin(t * 1.1 - i * 0.4) - (this.alive ? 0 : 0.05 * i)).rotate(d);
        this.tailD.push(d);
        const nj = j.clone().addScaled(d, TL.L);
        caps.push({ a: j, b: nj, r: TL.r0 + (TL.r1 - TL.r0) * f + 0.5, mult: 0.5, name: '尾巴' });
        j = nj; this.tailJ.push(j.clone());
      }
      // 翅膀
      this.wing = [];
      for (const sx of [1, -1]) {
        const qa = q.mul(Quat.axisAngle(AY, -sx * (P.sw1e ?? P.sw1))).mul(Quat.axisAngle(AZ, sx * P.a1)).mul(Quat.axisAngle(AX, P.twe ?? P.tw));
        const sh = this.at(sx * D.sh[0], D.sh[1], D.sh[2]);
        const wr = sh.clone().add(qa.rotate(new Vec3(sx * D.arm, 0, 4)));
        const qh = qa.mul(Quat.axisAngle(AY, -sx * (P.sw2e ?? P.sw2))).mul(Quat.axisAngle(AZ, sx * (P.a2 - P.a1)));
        this.wing.push({ sx, qa, sh, wr, qh });
        caps.push({ a: sh, b: wr, r: 4, mult: 0.5, name: '翅膀' });
        caps.push({ a: sh.clone().add(qa.rotate(new Vec3(sx * 10, 0, 16))), b: sh.clone().add(qa.rotate(new Vec3(sx * 30, 0, 20))), r: 9, mult: 0.5, name: '翅膀' });
        for (const [a, L] of D.fingers) {
          const tip = wr.clone().add(qh.rotate(new Vec3(sx * Math.cos(a) * L, 0, Math.sin(a) * L + 2)));
          caps.push({ a: wr.clone().add(qh.rotate(new Vec3(sx * Math.cos(a) * L * 0.2, 0, Math.sin(a) * L * 0.2))), b: tip, r: 6, mult: 0.5, name: '翅膀' });
        }
      }
      this.caps = caps;
    }
    capAt(p) {
      let best = null, bd = Infinity;
      for (const c of this.caps) { const d = segDist(p, c.a, c.b) - c.r; if (d < bd) { bd = d; best = c; } }
      // 同時在多個部位裡面時，取倍率高的（弱點優先）
      if (best && bd <= 1) for (const c of this.caps) if (c.mult > best.mult && segDist(p, c.a, c.b) - c.r <= 1) best = c;
      return best ? { c: best, d: bd } : null;
    }
    distTo(p) {
      let bd = Infinity;
      for (const c of this.caps) bd = Math.min(bd, segDist(p, c.a, c.b) - c.r);
      return Math.max(0, bd);
    }
    get hitCaps() { return true; }
    segHit(a, b) {
      if (!this.alive) return null;
      const L = a.dist(b), n = Math.max(2, Math.ceil(L / 4));
      for (let i = 0; i <= n; i++) { const p = Vec3.lerp(a, b, i / n); if (this.distTo(p) <= 0) return p; }
      return null;
    }
    // 命中部位倍率；機砲傷害打折
    damage(amount, cause, at, gun) {
      if (!this.alive || this.emerging) return;
      let mult = 1;
      if (at && this.caps.length) { const h = this.capAt(at); if (h && h.d < 25) mult = h.c.mult; }
      if (gun) mult *= 0.35;
      this.recent += amount * mult;
      this.lastPart = mult >= 3 ? 'chest' : mult >= 2 ? 'head' : '';
      super.damage(amount * mult, cause);
    }

    draw(R, tint) {
      const P = this.pose;
      if (!this.caps.length) return;
      R.drawObject('dg_body', this.q, this.pos, 1, tint);
      const up = this.q.up();
      for (let i = 0; i < this.neckD.length; i++) R.drawObject('dg_n' + i, Quat.lookRotation(this.neckD[i], up), this.neckJ[i], 1, tint);
      R.drawObject('dg_head', this.headQ, this.headPos, 1, tint);
      const hinge = this.headPos.clone().add(this.headQ.rotate(new Vec3(0, -2.4, -3)));
      R.drawObject('dg_jaw', this.headQ.mul(Quat.axisAngle(AX, -Math.max(P.jaw, 0.6 * (P.jawPD || 0)))), hinge, 1, tint);      // jawPD：轉頭燒飛彈時張嘴
      for (let i = 0; i < this.tailD.length; i++) R.drawObject('dg_t' + i, Quat.lookRotation(this.tailD[i], up), this.tailJ[i], 1, tint);
      for (const w of this.wing) {
        R.drawObject(w.sx > 0 ? 'dg_armR' : 'dg_armL', w.qa, w.sh, 1, tint);
        R.drawObject(w.sx > 0 ? 'dg_handR' : 'dg_handL', w.qh, w.wr, 1, tint);
        R.drawObject('dg_leg', this.q.mul(Quat.axisAngle(AX, P.leg)), this.at(w.sx * D.hip[0], D.hip[1], D.hip[2]), 1, tint);
      }
    }
    glow(parts) {
      if (!this.alive || !this.caps.length) return;
      const rage = this.hp < 50;
      const eyeC = rage ? [1, 0.35, 0.9, 0.9] : [0.6, 1, 0.35, 0.85];
      for (const sx of [1, -1]) parts.push({ p: this.headPos.clone().add(this.headQ.rotate(new Vec3(sx * 3.9, 2.4, -9.5))), size: 3.2, col: eyeC, add: true });
      // 胸口冥火（蓄力時變亮變大）
      const c = 0.25 + this.chest * 0.75, pulse = 0.85 + 0.15 * Math.sin(this.t2 * 9);
      parts.push({ p: this.at(0, -9, -15), size: (10 + 22 * this.chest) * pulse, col: [0.75, 0.3, 1, 0.35 * c], add: true });
      if (this.chest > 0.3) parts.push({ p: this.at(0, -10, -14), size: 9 * pulse, col: [1, 0.85, 0.5, 0.6 * this.chest], add: true });
      const jw = Math.max(this.pose.jaw, 0.6 * (this.pose.jawPD || 0));
      if (jw > 0.2) parts.push({ p: this.mouth, size: 6 + 10 * jw, col: [0.85, 0.5, 1, 0.5], add: true });
    }
  }

  /* ---------- 尼格霍格的行為 ---------- */
  class DragonPilot {
    constructor(ac, world) {
      this.ac = ac; this.w = world; this.st = 'emerge'; this.t = 0; this.cool = rand(6, 8); this.attacks = 0;
      this.dir = Math.random() < 0.5 ? 1 : -1; this.bank = 0; this.lastHp = 100; this.dead = false; this.burnT = 0;
    }
    set(st) { this.st = st; this.t = 0; this.ac.state = st; this.shots = 0; }
    get theater() { return this.w.theater && this.w.mission && this.w.mission.id === 'theater' ? this.w.theater : null; }

    fly(vDes, dt, turn, acc) {
      const ac = this.ac;
      const g = FL.terrain.surface(ac.pos.x, ac.pos.z);
      if (ac.pos.y < g + 220) vDes.y = Math.max(vDes.y, (g + 220 - ac.pos.y) * 0.5);
      const V = Math.max(ac.vel.len(), 1), Vd = Math.max(vDes.len(), 1);
      const f = ac.vel.clone().scale(1 / V), fd = vDes.clone().scale(1 / Vd);
      const ang = Math.acos(clamp(f.dot(fd), -1, 1));
      let nf = fd;
      if (ang > turn * dt) { const k = turn * dt / ang; nf = f.clone().scale(1 - k).addScaled(fd, k).normalize(); }
      const nV = V + clamp(Vd - V, -acc * 1.5 * dt, acc * dt);
      ac.vel = nf.scale(nV);
      const hdg = Math.atan2(ac.vel.x, -ac.vel.z), pitch = Math.asin(clamp(ac.vel.y / nV, -0.9, 0.9));
      const rate = wrapPi(hdg - ac.hdg) / Math.max(dt, 1e-3);
      this.bank += (clamp(Math.atan(nV * rate / 9.8), -0.9, 0.9) - this.bank) * Math.min(1, dt * 1.8);
      ac.bankVisual = this.bank; ac.setAttitude(hdg, pitch, this.bank);
    }
    animate(dt, mode) {
      const P = this.ac.pose;
      const M = {
        glide: { hz: 0.0, amp: 0.0, base: 0.06, sw1: 0.05, sw2: 0.15, leg: -1.25, a2off: 0.05, tw: 0, jaw: 0.04 },
        flap: { hz: 0.32, amp: 0.55, base: 0.1, sw1: 0.05, sw2: 0.15, leg: -1.25, a2off: 0.0, tw: 0.04, jaw: 0.04 },
        hard: { hz: 0.42, amp: 0.7, base: 0.2, sw1: 0.0, sw2: 0.08, leg: -1.0, a2off: 0.0, tw: 0.08, jaw: 0.1 },
        emerge: { hz: 0.0, amp: 0.0, base: 1.1, sw1: 0.6, sw2: 1.5, leg: -0.2, a2off: -0.7, tw: 0, jaw: 0.5 },
        inhale: { hz: 0.25, amp: 0.35, base: 0.35, sw1: -0.1, sw2: 0.0, leg: -0.6, a2off: 0.1, tw: 0.15, jaw: 0.25 },
        breath: { hz: 0.0, amp: 0.0, base: 0.25, sw1: -0.15, sw2: -0.05, leg: -0.6, a2off: 0.05, tw: 0.1, jaw: 0.62 },
        volley: { hz: 0.3, amp: 0.4, base: 0.2, sw1: 0.0, sw2: 0.1, leg: -0.9, a2off: 0.0, tw: 0.08, jaw: 0.5 },
        dive: { hz: 0.0, amp: 0.0, base: 0.3, sw1: 0.55, sw2: 1.2, leg: -1.3, a2off: -0.4, tw: -0.05, jaw: 0.1 },
        dead: { hz: 0.15, amp: 0.35, base: 0.6, sw1: 0.3, sw2: 0.7, leg: -0.3, a2off: -0.6, tw: 0.3, jaw: 0.5 }
      }[mode];
      const k = Math.min(1, dt * 1.8);
      for (const n of ['hz', 'amp', 'base', 'sw1', 'sw2', 'leg', 'a2off', 'tw', 'jaw']) P[n] += (M[n] - P[n]) * k;
      // 不對稱拍翅：下拍 38% 快而有力、上抬 62% 慢而收折；外翼相位延遲
      const shape = (u) => { u = ((u % 1) + 1) % 1; return u < 0.38 ? Math.cos(Math.PI * u / 0.38) : -Math.cos(Math.PI * (u - 0.38) / 0.62); };
      const prevU = P.ph;
      P.ph = (P.ph + Math.max(P.hz, P.amp > 0.05 ? 0.2 : 0) * dt) % 1;
      const fold = P.ph < 0.38 ? 0 : Math.sin(Math.PI * (P.ph - 0.38) / 0.62);
      P.a1 = P.base + P.amp * shape(P.ph);
      P.a2 = P.base + P.a2off + P.amp * 1.15 * shape(P.ph - 0.085);
      P.sw1e = P.sw1 + 0.28 * fold * P.amp;
      P.sw2e = P.sw2 + 0.75 * fold * P.amp;
      P.twe = P.tw - 0.16 * P.amp * (shape(P.ph + 0.04) - shape(P.ph - 0.04));
      return P.amp > 0.3 && P.ph < prevU;   // 下拍開始瞬間
    }

    update(dt, w) {
      const ac = this.ac, P = w.player;
      if (!ac.alive) {
        if (!this.dead) { this.dead = true; ac.look = null; ac.chest = 0; }
        if (!ac.crashed) {
          this.animate(dt, 'dead'); ac.buildPose(dt);
          if (Math.random() < dt * 20) w.fx.spawn({ p: ac.at(rand(-10, 10), rand(-5, 5), rand(-20, 20)), v: new Vec3(rand(-5, 5), rand(5, 15), rand(-5, 5)), life: rand(3, 6), s0: 8, s1: 30, c0: [0.12, 0.1, 0.14, 0.7], c1: [0.2, 0.2, 0.22, 0], drag: 1, g: -1 });
        }
        return;
      }
      this.t += dt;
      const rage = ac.hp < 50, pAlive = P.alive && !P.crashed, pV = pAlive ? P.vel.len() : 0;
      const rel = Vec3.sub(P.pos, ac.pos), d = rel.len();
      const TH = this.theater;
      // 受創回饋
      ac.recent = Math.max(0, ac.recent - dt * 4);
      if (ac.hp < this.lastHp - 6) {
        if (ac.lastPart === 'chest') w.msg('命中尼格霍格的胸口！', 'ok', 2);
        if (this.lastHp >= 50 && ac.hp < 50) {
          w.msg('尼格霍格狂暴了！冥火轉為血紅，攻擊更加猛烈！', 'alert', 5);
          w.sound('roar', { pos: ac.pos.clone() }); w.shake = Math.max(w.shake || 0, 1);
          this.cool = Math.min(this.cool, 2);
        }
        if (this.lastHp >= 25 && ac.hp < 25) {
          // 最終階段：攻擊更頻繁，但深吸氣預告仍保留給玩家反應窗口
          w.msg('尼格霍格瀕死掙扎！牠的攻擊將更加瘋狂——把握深吸氣的弱點！', 'alert', 5);
          w.sound('roar', { pos: ac.pos.clone() }); w.shake = Math.max(w.shake || 0, 1.2);
          this.cool = Math.min(this.cool, 1.2);
        }
        this.lastHp = ac.hp;
      }

      let mode = 'glide', vDes, turn = 16 * DEG, acc = 25;
      ac.look = pAlive && d < 6000 ? P.pos.clone() : null;
      ac.chest = Math.max(0, ac.chest - dt * 0.8);
      switch (this.st) {
        case 'emerge': {
          // 破土而出：直直往上衝，碎石與熔岩四濺
          ac.vel.set(0, 38, 0); mode = 'emerge';
          const g = FL.terrain.surface(ac.pos.x, ac.pos.z);
          if (Math.random() < dt * 25) {
            const p = new Vec3(ac.pos.x + rand(-60, 60), g + 2, ac.pos.z + rand(-60, 60));
            w.fx.spawn({ p, v: new Vec3(rand(-20, 20), rand(20, 60), rand(-20, 20)), life: rand(2, 4), s0: 6, s1: 22, c0: [0.4, 0.34, 0.28, 0.8], c1: [0.5, 0.45, 0.4, 0], drag: 0.8, g: 6 });
            w.fx.spawn({ p: p.clone(), v: new Vec3(rand(-30, 30), rand(30, 80), rand(-30, 30)), life: rand(1, 2), s0: 2, s1: 1, c0: [1, 0.6, 0.2, 1], c1: [0.8, 0.2, 0.1, 0], add: true, g: 9.8, streak: 0.03 });
          }
          w.shake = Math.max(w.shake || 0, 0.6);
          ac.setAttitude(ac.hdg, 80 * DEG, 0);
          if (ac.pos.y > g + 60 && ac.emerging) { ac.emerging = false; ac.pos.y = Math.max(ac.pos.y, g + 61); }
          if (ac.pos.y > g + 260) {
            ac.vel = new Vec3(Math.sin(ac.hdg), 0.3, -Math.cos(ac.hdg)).normalize().scale(90);
            w.sound('roar', { pos: ac.pos.clone() }); w.sound('roar', { pos: ac.pos.clone() });
            w.msg('尼格霍格展開雙翼！', 'alert', 3);
            this.set('circle');
          }
          this.animate(dt, mode); ac.buildPose(dt);
          return;
        }
        case 'circle': {
          const c = P.pos.clone().addScaled(P.vel, 1.0);
          const r = new Vec3(ac.pos.x - c.x, 0, ac.pos.z - c.z), rl = Math.max(r.len(), 1); r.scale(1 / rl);
          const tan = new Vec3(-r.z * this.dir, 0, r.x * this.dir);
          vDes = (pAlive ? P.vel.clone().scale(0.85) : new Vec3()).addScaled(tan, 70).addScaled(r, (2600 - rl) * 0.06);
          const gnd = FL.terrain.surface(ac.pos.x, ac.pos.z);
          vDes.y = (pAlive ? P.vel.y * 0.8 : 0) + clamp((clamp(P.pos.y + 300, gnd + 450, 7000) - ac.pos.y) * 0.25, -35, 40);
          const vmax = Math.min(Math.max(rage ? 200 : 175, pV + 20), 290), vl = vDes.len();
          if (vl > vmax) vDes.scale(vmax / vl);
          mode = vDes.y > 6 || vl > ac.vel.len() + 20 ? 'flap' : (Math.sin(this.t * 0.4) > 0 ? 'flap' : 'glide');
          if (pAlive || TH) this.cool -= dt;
          if (this.cool <= 0) {
            this.attacks++;
            this.cool = ac.hp < 25 ? rand(2.2, 3.8) : rage ? rand(3, 5) : rand(5.5, 8);
            const far = !pAlive || d > 8000;
            if (TH && TH.base > 0 && (far || this.attacks % 4 === 0)) { this.set('raid'); w.msg('尼格霍格轉向飛往基地！快攔住牠！', 'alert', 4); }
            else if (!pAlive) this.cool = 2;
            else if (Math.random() < 0.55) this.set('approach');
            else this.set('volley');
          }
          break;
        }
        case 'approach': {
          // 逼近到 1.1 km 內準備吐息
          const aim = P.pos.clone().addScaled(P.vel, clamp(d / 400, 0, 3));
          vDes = Vec3.sub(aim, ac.pos).normalize().scale(Math.min(Math.max(rage ? 210 : 185, pV + 30), 310));
          turn = (rage ? 20 : 16) * DEG; acc = 40; mode = 'hard';
          if (d < 1100 && rel.dot(ac.q.forward()) > d * 0.5) { this.set('inhale'); w.sound('roar', { pos: ac.pos.clone() }); w.msg('尼格霍格深吸一口氣——胸口發光！（弱點）', 'warn', 2.5); }
          else if (this.t > 14 || !pAlive) this.set('circle');
          break;
        }
        case 'inhale': {
          vDes = ac.vel.clone().normalize().scale(Math.max(130, pV * 0.8));
          if (pAlive) vDes.add(Vec3.sub(P.pos, ac.pos).normalize().scale(40));
          ac.chest = Math.min(1, ac.chest + dt * 1.6);
          turn = 14 * DEG; mode = 'inhale';
          if (this.t > (rage ? 1.2 : 1.6)) { this.set('breath'); w.sound('firebreath', { pos: ac.pos.clone() }); }
          break;
        }
        case 'breath': {
          vDes = ac.vel.clone().normalize().scale(Math.max(140, pV * 0.85));
          if (pAlive) vDes.add(Vec3.sub(P.pos, ac.pos).normalize().scale(50));
          ac.chest = Math.max(ac.chest, 0.6);
          turn = 12 * DEG; mode = 'breath';
          this.breathe(dt, w, rage, null);
          if (this.t > 3.2) this.set('climb');
          break;
        }
        case 'volley': {
          vDes = ac.vel.clone().normalize().scale(Math.max(150, pV * 0.85));
          if (pAlive) vDes.add(Vec3.sub(P.pos, ac.pos).normalize().scale(40));
          mode = 'volley'; turn = 14 * DEG;
          const n = rage ? 5 : 3;
          if (this.t > 1.0 + this.shots * 0.4 && this.shots < n && pAlive && d < 7000) {
            this.shots++;
            FL.bosses.fireShot(w, 'fire', ac.mouth, P, rage ? 300 : 270, { homing: 0.9, owner: ac });
            w.sound('whoosh', { pos: ac.mouth.clone() });
          }
          if (this.t > 1.0 + n * 0.4 + 0.6) this.set('climb');
          break;
        }
        case 'raid': {
          // 飛往基地焚燒
          const B = new Vec3(0, 0, 0), gnd = FL.terrain.surface(B.x, B.z);
          const tgt = new Vec3(B.x, gnd + 380, B.z);
          const hd = Math.hypot(ac.pos.x - B.x, ac.pos.z - B.z);
          vDes = Vec3.sub(tgt, ac.pos).normalize().scale(hd < 3000 ? 170 : rage ? 260 : 240);
          turn = 22 * DEG; acc = 35; mode = hd < 1800 ? 'breath' : 'flap';
          ac.look = hd < 2500 ? B.clone().add(new Vec3(0, gnd, 0)) : ac.look;
          if (hd < 1600) {
            this.burnT += dt;
            this.breathe(dt, w, rage, B);
            if (TH) TH.base = Math.max(0, TH.base - dt * 3);
            if (this.burnT > 0.1 && !this.raidMsg) { this.raidMsg = true; w.msg('尼格霍格正在焚燒基地！基地耐久持續下降！', 'alert', 4); w.sound('firebreath', { pos: ac.pos.clone() }); }
          }
          if (this.burnT > 4 || this.t > 100 || (pAlive && d < 2500 && this.t > 5)) { this.burnT = 0; this.raidMsg = false; this.set('climb'); }
          break;
        }
        case 'climb': {
          if (!this.away) { const f = ac.vel.clone(); f.y = 0; f.normalize(); const s = Math.random() < 0.5 ? 1 : -1; this.away = new Vec3(f.x * 0.6 - f.z * 0.8 * s, 0, f.z * 0.6 + f.x * 0.8 * s); }
          vDes = this.away.clone().scale(Math.max(160, pV * 0.85)).add(new Vec3(0, ac.pos.y < 6500 ? 45 : 0, 0));
          mode = 'hard';
          if (this.t > 4) { this.away = null; this.set('circle'); }
          break;
        }
      }
      this.defend(dt, w, rage);
      this.fly(vDes, dt, turn, acc);
      const beat = this.animate(dt, mode);
      ac.buildPose(dt);
      if (beat && d < 2500) w.sound('wingbeat', { pos: ac.pos.clone() });
      // 近距離被翅膀 / 尾巴掃到
      if (pAlive && d < 260 && w.time - (ac.swipeT || -9) > 1.5) {
        const dd = ac.distTo(P.pos);
        if (dd < 10) {
          ac.swipeT = w.time; ac.bumpT = w.time;
          P.damage(30, '被尼格霍格掃中'); P.vel.add(Vec3.sub(P.pos, ac.pos).normalize().scale(25));
          w.shake = Math.max(w.shake || 0, 1.2); w.sound('hitme');
          w.msg('被尼格霍格的' + (ac.capAt(P.pos).c.name || '身體') + '掃中！', 'alert', 2.5);
        }
      }
    }

    /*
     * 轉頭燒飛彈：導引飛彈飛進 1.4 km、而且在脖子轉得到的範圍（機頭前方 75° 內），牠會把頭甩過去，
     * 等飛彈進到 420 m 就噴一口冥火把它燒掉。破解方法：
     *   - 從側後方 / 背後射（脖子轉不過去）
     *   - 趁牠深吸氣、吐息、吐火球的時候射（嘴巴正忙——這也是胸口弱點露出來的時候）
     *   - 連射兩枚（燒完一枚要喘 2.2 秒、狂暴後 1.4 秒）
     * 機砲、火箭、炸彈不受影響。
     */
    defend(dt, w, rage) {
      const ac = this.ac;
      this.pdCool = Math.max(0, (this.pdCool || 0) - dt);
      ac.lookFast = false;
      // 剛噴出去的那口火：持續噴 0.45 秒，頭維持對著飛彈被燒掉的方向
      if (this.puff && this.puff.t > 0) {
        const pf = this.puff; pf.t -= dt;
        const mouth = ac.mouth, n = Math.max(1, Math.round(6 * dt * 60));
        const core = rage ? [1, 0.45, 0.35, 0.3] : [1, 0.7, 0.4, 0.28], outer = rage ? [0.7, 0.05, 0.15, 0] : [0.45, 0.1, 0.8, 0];
        for (let i = 0; i < n; i++) {
          const v = pf.dir.clone().add(new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(rand(0, 0.1))).normalize().scale(rand(600, 820)).add(ac.vel);
          w.fx.spawn({ p: mouth.clone().addScaled(pf.dir, rand(0, 8)), v, life: rand(0.5, 0.8), s0: rand(4, 7), s1: rand(26, 44), c0: core, c1: outer, add: true, drag: 0.5, flicker: true });
        }
        ac.look = mouth.clone().addScaled(pf.dir, 400); ac.lookFast = true; ac.pose.jawPD = 1;
        return;
      }
      const st = this.st, busy = st === 'inhale' || st === 'breath' || st === 'volley' || st === 'emerge' || (st === 'raid' && this.burnT > 0);
      let pd = this.pd;
      if (pd && (!pd.m.alive || busy || pd.m.target !== ac)) pd = this.pd = null;
      const head = ac.neckJ && ac.neckJ[0] ? ac.neckJ[0] : ac.pos, fwd = ac.q.forward();
      const inArc = (m) => { const r = Vec3.sub(m.pos, head), R = r.len(); return R < PD.see && r.dot(fwd) / Math.max(R, 1) > Math.cos(NECK_ARC) ? R : 0; };
      if (!pd && !busy && this.pdCool <= 0) {
        let best = null, bd = Infinity;
        for (const m of w.missiles) {
          if (!m.alive || m.d.dumb || m.target !== ac || m.owner === ac) continue;
          const R = inArc(m);
          if (R && R < bd) { bd = R; best = m; }
        }
        if (best) pd = this.pd = { m: best, t: 0, react: rage ? 0.22 : 0.4 };
      }
      if (!pd) { ac.pose.jawPD = Math.max(0, (ac.pose.jawPD || 0) - dt * 3); return; }
      pd.t += dt;
      const m = pd.m;
      if (!inArc(m)) { this.pd = null; return; }      // 飛彈繞到脖子轉不到的地方了
      ac.look = m.pos.clone(); ac.lookFast = true;
      ac.pose.jawPD = Math.min(1, pd.t / Math.max(pd.react, 0.05));
      if (pd.t < pd.react) return;
      const mouth = ac.mouth, r = Vec3.sub(m.pos, mouth), R = r.len(), dir = ac.headQ.forward();
      if (R > PD.burn || r.dot(dir) / Math.max(R, 1) < Math.cos(16 * DEG)) return;     // 還沒進火焰範圍、或頭還沒對準
      // 一口冥火（火焰在接下來的 0.45 秒持續噴出，見上面）
      this.puff = { t: 0.45, dir: r.clone().scale(1 / Math.max(R, 1)) };
      w.fx.explosion(m.pos, m.vel.clone().scale(0.1), 0.6);
      w.sound('firebreath', { pos: mouth.clone() }); w.sound('boom', { pos: m.pos.clone(), size: 0.6 });
      m.alive = false; m.result = 'burned'; m.burned = true;
      this.pd = null; this.pdCool = rage ? PD.coolRage : PD.cool;
      this.burned = (this.burned || 0) + 1;
      w.stats.dragonBurns = (w.stats.dragonBurns || 0) + 1;
      if (m.owner === w.player) {
        if (this.burned === 1 || this.burned % 4 === 0) w.msg('尼格霍格轉頭一口冥火，把 ' + m.type + ' 燒掉了！從牠側後方、或趁牠吐息時再射', 'warn', 5);
        else w.msg(m.type + ' 被冥火燒掉了', 'warn', 2.5);
      }
    }

    // 冥火吐息：從嘴巴往頭部朝向噴出火焰；打到錐形範圍內的飛機
    breathe(dt, w, rage, ground) {
      const ac = this.ac, m = ac.mouth, dir = ac.headQ.forward();
      const n = Math.max(1, Math.round(7 * dt * 60));
      const core = rage ? [1, 0.45, 0.35, 0.26] : [1, 0.7, 0.4, 0.24];
      const outer = rage ? [0.7, 0.05, 0.15, 0] : [0.45, 0.1, 0.8, 0];
      for (let i = 0; i < n; i++) {
        const spread = new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(rand(0, 0.12));
        const v = dir.clone().add(spread).normalize().scale(rand(700, 850)).add(ac.vel);
        w.fx.spawn({ p: m.clone().addScaled(dir, rand(0, 8)), v, life: rand(1.2, 1.8), s0: rand(4, 7), s1: rand(34, 56), c0: core, c1: outer, add: true, drag: 0.45, flicker: true });
      }
      if (Math.random() < dt * 6) w.fx.spawn({ p: m.clone().addScaled(dir, 500), v: dir.clone().scale(160), life: 2.5, s0: 30, s1: 70, c0: [0.15, 0.1, 0.18, 0.5], c1: [0.2, 0.2, 0.22, 0], drag: 0.6, g: -2 });
      // 焚燒地面
      if (ground && Math.random() < dt * 20) {
        const x = ground.x + rand(-600, 600), z = ground.z + rand(-600, 600), g = FL.terrain.surface(x, z) + 2;
        if (w.fire) w.fire.ignite(x, z, ac, true);
        if (w.props) { w.props.hitAt = new Vec3(x, g, z); w.props.scare(x, z, 300); }      // 基地耐久下降時，就近燒掉這附近的設施
        for (let i = 0; i < 3; i++) w.fx.spawn({ p: new Vec3(x + rand(-15, 15), g, z + rand(-15, 15)), v: new Vec3(rand(-4, 4), rand(8, 25), rand(-4, 4)), life: rand(0.8, 1.6), s0: 8, s1: 22, c0: core, c1: outer, add: true, flicker: true });
        w.fx.spawn({ p: new Vec3(x, g + 10, z), v: new Vec3(rand(-3, 3), rand(6, 12), rand(-3, 3)), life: rand(4, 7), s0: 15, s1: 50, c0: [0.1, 0.09, 0.1, 0.6], c1: [0.25, 0.24, 0.25, 0], drag: 0.5, g: -1 });
      }
      const RNG = 950, COS = Math.cos(10 * DEG);
      for (const a of w.aircraft) {
        if (a === ac || !a.alive || a.easter) continue;
        const r = Vec3.sub(a.pos, m), dl = r.len();
        if (dl > RNG || dl < 1) continue;
        if (r.dot(dir) / dl < COS) continue;
        const dmg = (rage ? 34 : 26) * (1 - dl / (RNG * 1.2)) * dt;
        const was = a.alive;
        a.damage(dmg, '尼格霍格的冥火吐息');
        if (Math.random() < dt * 20) w.fx.hitSparks(a.pos, a.vel);
        if (a === w.player) {
          w.shake = Math.max(w.shake || 0, 0.5);
          if (w.time - (this.burnMsgT || -9) > 2) { this.burnMsgT = w.time; w.msg('被冥火吞沒！快脫離火焰範圍！', 'alert', 2); w.sound('hitme'); }
        } else if (was && !a.alive) w.onKill(a, ac, '冥火吐息');
      }
    }
  }

  function active(world) { return world.aircraft.some(a => a.isDragon && a.alive); }
  // 從 at 的地底破土而出
  function spawn(world, at) {
    const g = FL.terrain.surface(at.x, at.z);
    const e = new Dragon();
    const P = world.player;
    const hdg = P ? Math.atan2(P.pos.x - at.x, -(P.pos.z - at.z)) : 0;
    e.place(new Vec3(at.x, g - 140, at.z), hdg, 0, 0, 0);
    e.emerging = true; e.vel.set(0, 38, 0);
    world.aircraft.push(e);
    world.ai.set(e, new DragonPilot(e, world));
    e.buildPose(0);
    world.msg('大地裂開了……從世界樹的根部，巨龍「尼格霍格」破土而出！', 'alert', 7);
    world.sound('roar', { pos: at.clone() }); world.sound('thud', { pos: at.clone() });
    world.shake = Math.max(world.shake || 0, 1.5);
    return e;
  }

  FL.Dragon = Dragon;
  FL.dragon = { Dragon, DragonPilot, spawn, active };
})(window.FL);
