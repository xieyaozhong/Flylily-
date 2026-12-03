'use strict';
/*
 * 噴氣鎖定飛行（自動追擊）：
 *  - 鎖定目標後由自動駕駛接手駕駛桿與油門（與 AI 使用相同的飛控介面，仍受 G 限制與失速影響）
 *  - 遠距離：純追蹤 + 後燃器 + 噴氣加速（推力倍增、油耗增加），快速拉近距離
 *  - 中距離：前置追蹤，依接近率收油門 / 開減速板，避免衝過頭
 *  - 近距離：機砲前置解算，穩定在射擊位置（開火仍由玩家決定）
 *  - 地面 / 海上目標：保持攻擊高度接近，進入 AGM-65 射程時機頭對準目標，過近時自動拉起脫離
 *  - 動一下駕駛桿（超過一半）即解除
 */
(function (FL) {
  const { Vec3, DEG, clamp, smoothstep, approach } = FL;

  class Pursuit {
    constructor(world, ac, target) {
      this.world = world; this.ac = ac; this.target = target;
      this.ap = Object.create(FL.AIPilot.prototype);   // 借用 AI 的飛控方法，但不覆寫玩家的雷達
      this.ap.ac = ac; this.ap.sk = FL.AI_SKILLS.ace;
      this.state = 'chase'; this.t = 0; this.boost = 1; this.R = target.pos.dist(ac.pos);
      this.flags = {};
      if (!ac.onGround && ac.ctl.gear) { ac.ctl.gear = false; world.sound('gear'); }
    }

    // 選擇追擊目標：已鎖定者優先，否則機頭前方最近的敵機，再其次地面目標
    static pick(world, ac) {
      const av = world.avionics;
      if (av.isAG && av.ag.target && av.ag.target.alive) return av.ag.target;
      if (av.radar.target && av.radar.target.alive) return av.radar.target;
      if (av.seeker && av.seeker.target && av.seeker.target.alive) return av.seeker.target;
      const fwd = ac.q.forward();
      let best = null, bs = Infinity;
      for (const a of world.aircraft) {
        if (!a.alive || a.side === ac.side) continue;
        const los = Vec3.sub(a.pos, ac.pos), R = los.len(), ang = FL.angleBetween(los, fwd);
        if (R > 90000 || ang > 75 * DEG) continue;
        const sc = R * (1 + ang * 1.5);
        if (sc < bs) { bs = sc; best = a; }
      }
      if (best) return best;
      for (const u of world.groundTargets(ac.side)) {
        const los = Vec3.sub(u.pos, ac.pos), R = los.len(), ang = FL.angleBetween(los, fwd);
        if (R > 45000 || ang > 60 * DEG) continue;
        const sc = R * (1 + ang * 1.5);
        if (sc < bs) { bs = sc; best = u; }
      }
      return best;
    }

    // 地形預測：未來 1–4 秒的位置低於安全高度
    terrainDanger(minAGL) {
      const P = this.ac;
      for (const t of [1, 2, 3, 4.5]) {
        const p = P.pos.clone().addScaled(P.vel, t);
        if (p.y < FL.terrain.surface(p.x, p.z) + minAGL * (t < 3 ? 1 : 0.6)) return true;
      }
      return false;
    }

    once(key, text, kind = 'info', dur = 3) { if (!this.flags[key]) { this.flags[key] = true; this.world.msg(text, kind, dur); } }

    // 回傳 false 表示追擊結束（this.endReason 說明原因）
    update(dt) {
      const P = this.ac, T = this.target, w = this.world;
      this.t += dt;
      if (!P.alive) return this.end('');
      if (T && T.hidden) return this.end('目標潛入水中，自動追擊結束');
      if (!T || !T.alive || T.crashed) return this.end(T && T.isGround ? '目標已摧毀，自動追擊結束' : '目標已消失，自動追擊結束');
      const ap = this.ap;
      P.ctl.speedbrake = false;
      let boost = 1;
      if (this.terrainDanger(T.isGround ? 110 : 220) && this.state !== 'egress') {
        // 地形警告優先：改平拉起
        const h = P.vel.clone(); h.y = 0; h.normalize();
        ap.flyDir(h.addScaled(new Vec3(0, 1, 0), 1.2).normalize(), 0.75, 0.5);
        P.ctl.throttle = 1;
        this.pullUp = true;
      } else {
        this.pullUp = false;
        if (T.isGround) boost = this.ground(dt); else boost = this.air(dt);
        if (this.done) return false;
      }
      if (P.fuel < 450) boost = 1;
      // 接近結構限速（約 780 kt 校正空速）時逐漸收掉加速
      boost = 1 + (boost - 1) * (1 - smoothstep(330, 395, P.data.cas));
      this.boost = approach(this.boost, boost, 1.8, dt);
      P.boost = this.boost;
      this.R = T.pos.dist(P.pos);
      void w;
      return true;
    }

    air() {
      const P = this.ac, T = this.target, ap = this.ap;
      const los = Vec3.sub(T.pos, P.pos), R = los.len(), losN = los.clone().scale(1 / R);
      const closure = -Vec3.sub(T.vel, P.vel).dot(losN);
      const fwd = P.q.forward();
      // 期望接近率：依剩餘距離可減速到機砲距離（約 7 m/s² 的減速度）
      const vcDes = R > 650 ? Math.min(Math.sqrt(14 * (R - 650)), 420) : (R - 450) * 0.15;
      let aim, pull, boost = 1;
      if (R > 5000) {
        aim = losN.clone();
        pull = 0.62;
        boost = 1 + 0.9 * smoothstep(5000, 18000, R);
        this.state = 'chase';
      } else if (R > 1300) {
        const tl = clamp(R / 900, 0.3, 2.0);
        aim = Vec3.sub(T.pos.clone().addScaled(T.vel, tl), P.pos).normalize();
        pull = 0.72;
        this.state = 'lead';
      } else {
        const lead = FL.gunLead(P, T, P.t.gun.mv).dir;
        aim = lead;
        pull = 0.75;
        this.state = 'guns';
        if (R < 1100 && FL.angleBetween(lead, fwd) < 2.5 * DEG) this.once('guns', '機砲解算已對準 — 開火！（Space / 開火）', 'ok', 3);
      }
      // 以自身速度控制：需要的沿視線速度 = 期望接近率 + 目標遠離的速度；遠距離時不低於巡航速度
      const V = P.data.V, away = T.vel.dot(losN);
      const vDes = Math.max(vcDes + away, R > 3000 ? 250 : R > 1300 ? 170 : 120);
      if (boost > 1 && V > vDes - 30) boost = 1;
      let thr = clamp(0.8 + (vDes - V) * 0.015, 0.1, 1);
      P.ctl.speedbrake = V > vDes + 60;
      // 即將衝過頭：改為延遲追蹤
      if (R < 900 && closure > 110) {
        aim = Vec3.sub(T.pos.clone().addScaled(T.vel, -1.0), P.pos).normalize();
        thr = 0.1; P.ctl.speedbrake = true;
      }
      // 速度太低時不收油門（避免失速）
      if (P.data.cas < 140) { thr = Math.max(thr, 0.95); P.ctl.speedbrake = false; }
      ap.flyDir(aim, pull, 0.25);
      P.ctl.throttle = thr;
      return boost;
    }

    ground(dt) {
      const P = this.ac, T = this.target, ap = this.ap, w = this.world;
      const to = Vec3.sub(T.pos, P.pos);
      const Rh = Math.hypot(to.x, to.z), R = to.len();
      const hdir = new Vec3(to.x / Rh, 0, to.z / Rh);
      const V = P.data.V;
      let boost = 1;
      if (this.state === 'egress') {
        this.egressT -= dt;
        const h = P.vel.clone(); h.y = 0; h.normalize();
        ap.flyDir(h.addScaled(new Vec3(0, 1, 0), 0.55).normalize(), 0.7, 0.4);
        P.ctl.throttle = 1;
        if (this.egressT <= 0) { this.end('已拉起脫離，自動追擊結束（可再按追擊重新進入）'); }
        return 1;
      }
      const av = w.avionics, wd = av.isAG ? FL.MISSILES[av.weapon] : null;
      let aim;
      if (Rh > 9000) {
        // 接近：保持攻擊高度
        const hDes = T.pos.y + clamp(Rh * 0.11, 700, 1800);
        aim = hdir.clone(); aim.y = clamp((hDes - P.pos.y) / 2500, -0.3, 0.25); aim.normalize();
        boost = 1 + 0.7 * smoothstep(12000, 25000, Rh);
        P.ctl.throttle = clamp(0.8 + (260 - V) * 0.02, 0.5, 1);
        this.state = 'ingress';
      } else {
        // 攻擊：機頭對準目標（最大俯衝角 25°）
        aim = to.clone().normalize();
        if (aim.y < -0.42) { aim.y = -0.42; aim.normalize(); }
        P.ctl.throttle = clamp(0.8 + (230 - V) * 0.02, 0.35, 0.95);
        P.ctl.speedbrake = V > 290;
        this.state = 'attack';
        if (wd && av.ag.target === T && av.ag.state === 'lock' && R < wd.range * 0.85) this.once('rng', av.weapon + ' 已鎖定且在射程內 — 發射！', 'ok', 3);
        else if (!wd && R < 1500) this.once('gunrng', '進入機砲掃射距離 — 開火！', 'ok', 3);
      }
      // 太低時不再往下壓（避免與地形迴避互相拉扯）
      const floorY = clamp((260 - P.data.agl) / 700, -0.42, 0.3);
      if (aim.y < floorY) { aim.y = floorY; aim.normalize(); }
      ap.flyDir(aim, 0.6, 0.3);
      // 太近或太低：拉起脫離（用機砲掃射時可以更靠近）
      const minR = wd ? 1300 : 620, minAgl = wd ? 220 : 110;
      if (R < minR || (P.data.agl < minAgl && Rh < 4000)) {
        this.state = 'egress'; this.egressT = 5;
        w.msg('拉起脫離！', 'warn', 2.5);
      }
      return boost;
    }

    end(reason) {
      this.done = true; this.endReason = reason;
      this.ac.boost = 1; this.ac.ctl.speedbrake = false;
      return false;
    }
  }

  FL.Pursuit = Pursuit;
})(window.FL);
