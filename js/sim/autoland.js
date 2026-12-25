'use strict';
/*
 * 自動降落（降落輔助）：
 *  - 按 J（觸控：「自動降落」）由自動駕駛飛到最近的基地跑道或友軍航艦，自動放起落架、減速、沿 3° 下滑道進場、拉平、觸地、煞車停妥
 *  - 最後 1.5 km 會輕推修正左右與高度誤差，確保對準
 *  - 動駕駛桿（超過一半）即解除，改回手動
 * 停妥後地勤（或甲板人員）會自動開始整備。
 */
(function (FL) {
  const { Vec3, DEG, clamp } = FL;
  const FINAL = 7000;          // 最後進場距離（m）
  const VAPP = 80;             // 進場速度（m/s，約 155 kt）

  // 所有可降落的地點：基地兩條跑道方向 + 友軍航艦
  function landingSpots(world, all) {
    const A = FL.terrain.AIRPORT, out = [];
    // 自動降落只用跑道 18（從北方海面進場）：南方進場路線兩側是高山；手動導引兩個方向都算
    for (const r of A.runways.filter(r => all || r.name === '18')) {
      const dir = new Vec3(r.dir.x, 0, r.dir.z);
      const td = new Vec3(r.thr.x, A.elev, r.thr.z).addScaled(dir, A.tdz);
      out.push({ kind: 'rwy', name: '基地跑道 ' + r.name, td, dir, gs: 3 * DEG, roll: A.rwyHalfLen * 2 - A.tdz });
    }
    for (const u of world.ground) {
      if (!u.isCarrier || !u.friendly || !u.alive) continue;
      const G = u.G, L = G.land;
      const dx = L.x1 - L.x0, dz = L.z1 - L.z0, n = Math.hypot(dx, dz);
      const tz = 128, tx = L.x0 + dx * (tz - L.z0) / dz;
      const td = u.world(tx, G.top, tz);
      const a = u.world(L.x0, 0, L.z0), b = u.world(L.x1, 0, L.z1);
      const dir = Vec3.sub(b, a); dir.y = 0; dir.normalize();
      void n;
      out.push({ kind: 'cv', name: u.callsign || '友軍航艦', td, dir, gs: 3 * DEG, carrier: u, roll: 120 });
    }
    return out;
  }

  class AutoLand {
    constructor(world, ac) {
      this.world = world; this.ac = ac;
      this.ap = Object.create(FL.AIPilot.prototype);
      this.ap.ac = ac; this.ap.sk = FL.AI_SKILLS.ace;
      this.phase = 'route'; this.t = 0; this.flags = {};
      this.spot = AutoLand.pick(world, ac);
      this.endReason = '';
    }
    // 最近的降落點（以觸地點距離計）
    static pick(world, ac) {
      let best = null, bd = Infinity;
      for (const s of landingSpots(world)) {
        const rel = Vec3.sub(ac.pos, s.td);
        const along = rel.dot(s.dir);
        // 已經在某條跑道的進場路徑上就優先用它
        const d = rel.len() + (along > 0 ? 6000 : 0) + (s.kind === 'cv' ? 1500 : 0);
        if (d < bd) { bd = d; best = s; }
      }
      return best;
    }
    once(key, text, kind = 'info', dur = 3) { if (!this.flags[key]) { this.flags[key] = true; this.world.msg(text, kind, dur); } }
    refresh() {
      // 航艦停泊不動，但仍每幀重算（艦體被擊沉就改去基地）
      if (this.spot.kind === 'cv') {
        if (!this.spot.carrier.alive) { this.spot = landingSpots(this.world).find(s => s.kind === 'rwy'); this.world.msg('航艦無法降落，改降基地', 'warn', 3); return; }
        const s = landingSpots(this.world).find(x => x.carrier === this.spot.carrier);
        if (s) { this.spot.td = s.td; this.spot.dir = s.dir; }
      }
    }
    get info() {
      const s = this.spot, P = this.ac;
      const rel = Vec3.sub(P.pos, s.td);
      return { name: s.name, phase: this.phase, dist: Math.max(0, -rel.dot(s.dir)), lat: rel.dot(new Vec3(-s.dir.z, 0, s.dir.x)) };
    }

    // 回傳 false 表示結束
    update(dt) {
      const P = this.ac, w = this.world, s = this.spot, ap = this.ap;
      if (!P.alive || P.crashed) { this.endReason = ''; return false; }
      if (!s) { this.endReason = '附近沒有可降落的地點'; return false; }
      this.t += dt;
      this.refresh();
      const dir = s.dir, perp = new Vec3(-dir.z, 0, dir.x);
      const rel = Vec3.sub(P.pos, s.td);
      const along = rel.dot(dir), lat = rel.dot(perp);
      const V = P.vel.len(), gH = P.t.gearH;
      const slope = Math.tan(s.gs);
      const glideY = (x) => s.td.y + gH + Math.max(0, -x) * slope;

      // ---- 落地後：煞車、保持航向，停妥就結束 ----
      if (P.onGround) {
        this.phase = 'rollout';
        P.ctl.throttle = 0; P.ctl.brake = true; P.ctl.speedbrake = true; P.ctl.pitch = 0;
        const hErr = FL.wrapPi(Math.atan2(dir.x, -dir.z) - P.data.hdg);
        P.ctl.yaw = clamp(hErr * 3 - lat * 0.02, -1, 1); P.ctl.roll = 0;
        if ((P.data.gs || V) < 1.5) {
          P.ctl.speedbrake = false;
          this.endReason = s.kind === 'cv' ? '自動降落完成：已在航艦甲板上停妥' : '自動降落完成：已停妥，地勤開始整備';
          return false;
        }
        return true;
      }

      let tgt, vT, thrBase = 0.45;
      const hiErr = P.pos.y - glideY(along);
      const stable = (-along > 3500 && hiErr < 500) || (V < VAPP + 45 && Math.abs(hiErr) < 120);
      const onFinal = along > -FINAL - 2500 && along < 200 && Math.abs(lat) < Math.max(700, -along * 0.2) && stable;
      const velHdg = Math.atan2(P.vel.x, -P.vel.z), rwHdg = Math.atan2(dir.x, -dir.z);
      const aligned = Math.abs(FL.wrapPi(velHdg - rwHdg));
      if (this.phase === 'route' && onFinal && aligned < 35 * DEG && Math.abs(lat) < 500) {
        this.phase = 'final';
        this.once('final', '自動降落：切入最後進場（' + s.name + '），放下起落架', 'ok', 3);
      }
      if (this.phase !== 'route' && aligned > 75 * DEG) { this.phase = 'route'; this.flags.final = false; }
      if (this.phase === 'route') {
        // 在進場側、側偏不大：沿延長線切入（目標點在中線上、比你更前面一點）；否則先繞到延長線遠端的定位點
        let wp;
        if (this.icpt) { if (along > -2500 || Math.abs(lat) > 5000) this.icpt = false; }
        else if (along < -FINAL * 0.9 && Math.abs(lat) < 3000) this.icpt = true;
        const intercept = this.icpt;
        if (intercept) {
          const x = Math.min(along + Math.max(2500, Math.abs(lat) * 1.3), -2500);
          wp = s.td.clone().addScaled(dir, x);
        } else {
          wp = s.td.clone().addScaled(dir, -(FINAL + 3000));
        }
        const dH = Math.hypot(wp.x - P.pos.x, wp.z - P.pos.z);
        const gnd = FL.terrain.surface(P.pos.x, P.pos.z);
        // 航路上的最高地形（每 1 km 取樣，最多 20 km）
        let terr = gnd;
        const n = Math.min(20, Math.ceil(dH / 1000));
        for (let i = 1; i <= n; i++) { const k = Math.min(1, i * 1000 / Math.max(dH, 1)); terr = Math.max(terr, FL.terrain.surface(P.pos.x + (wp.x - P.pos.x) * k, P.pos.z + (wp.z - P.pos.z) * k)); }
        let wantY = intercept ? glideY(Math.max(along, -FINAL - 6000)) + 40 : (dH > 15000 ? clamp(P.pos.y, gnd + 700, gnd + 3500) : glideY(-FINAL) + 150 + Math.min(dH, 8000) * 0.04);
        wantY = Math.max(wantY, gnd + 300, dH > 2500 ? terr + 450 : 0);
        tgt = new Vec3(wp.x, wantY, wp.z);
        const to = Vec3.sub(tgt, P.pos); const hl = Math.hypot(to.x, to.z);
        to.y = clamp(to.y, -hl * 0.18, hl * 0.25);
        let d = to.normalize();
        // 太低時先直直爬升再轉彎；前方有地形就拉起
        const danger = [1, 2, 3.5, 5].some(t => { const p = P.pos.clone().addScaled(P.vel, t); return p.y < FL.terrain.surface(p.x, p.z) + (t < 3 ? 250 : 150); });
        if (danger || (P.data.agl < 350 && Math.abs(FL.wrapPi(Math.atan2(d.x, -d.z) - velHdg)) > 30 * DEG)) {
          const f = P.vel.clone(); f.y = 0; f.normalize();
          d = f.addScaled(new Vec3(0, 1, 0), danger ? 0.8 : 0.45).normalize();
          if (danger) this.once('pull', '自動降落：前方地形，先拉高', 'warn', 2);
        }
        ap.flyDir(d, danger ? 0.9 : 0.7, 0.3);
        vT = intercept && -along < FINAL + 4000 ? 130 : dH > 12000 ? 220 : 150;
        if (danger) vT = 260;
        this.once('route', '自動降落：前往' + s.name + '（' + (Math.hypot(rel.x, rel.z) / 1000).toFixed(1) + ' km，動駕駛桿即解除）', 'ok', 4);
      } else {
        // ---- 最後進場：對準中線、沿下滑道（以航跡與垂直速度控制，不受攻角影響）----
        const dist = -along;
        // 進場不穩定（太高 / 太快）：重新繞一圈
        if (dist < 2000 && dist > 300 && (V > VAPP + 70 || hiErr > 250)) {
          this.phase = 'route'; this.flags.final = false; this.flags.route = true;
          w.msg('自動降落：進場太高或太快，重新繞一圈', 'warn', 3);
          P.ctl.gear = false;
          return true;
        }
        if (!P.ctl.gear) { P.ctl.gear = true; w.sound('gear'); }
        const hRw = Math.atan2(dir.x, -dir.z);
        const hT = hRw + clamp(-lat / 500, -0.45, 0.45);
        const hErr = FL.wrapPi(hT - Math.atan2(P.vel.x, -P.vel.z));
        const bankT = clamp(hErr * 2.5, -0.5, 0.5);
        P.ctl.roll = clamp((bankT - P.data.roll) * 2.2, -1, 1);
        P.ctl.yaw = 0;
        const Vh = Math.hypot(P.vel.x, P.vel.z);
        const hAbove = P.pos.y - (s.td.y + gH);
        const flare = s.kind === 'rwy' && hAbove < 10 && dist < 900;
        let vsT = -slope * Vh + clamp((glideY(along) - P.pos.y) * 0.3, dist > 2500 ? -14 : -6, 6);
        if (flare) { this.phase = 'flare'; vsT = -0.9 - hAbove * 0.08; thrBase = 0; }
        vsT = Math.max(vsT, dist > 2500 ? -18 : -6);
        P.ctl.pitch = clamp((vsT - P.vel.y) * 0.08 + (1 / Math.max(Math.cos(P.data.roll), 0.5) - 1) * 0.15, -0.35, 0.6);
        vT = VAPP + clamp((dist - 1200) / 4500, 0, 1) * 45;
        // 降落輔助：最後 1.5 km 輕推修正左右與高度，保證對準
        if (dist < 1500 && dist > -100) {
          const k = Math.min(1, dt * (dist < 600 ? 1.6 : 0.8));
          P.pos.addScaled(perp, -lat * k);
          if (!flare) P.pos.y += (glideY(along) - P.pos.y) * Math.min(1, dt * 0.9);
          const vh = new Vec3(P.vel.x, 0, P.vel.z), vl = vh.len();
          if (vl > 1) {
            const vy = P.vel.y;
            const nd = Vec3.lerp(vh.scale(1 / vl), dir, k * 0.8).normalize().scale(vl);
            P.vel.set(nd.x, vy, nd.z);
          }
          if (P.vel.y < -4.5) P.vel.y = -4.5;
        }
        if (along > s.roll * 0.5) { this.endReason = '跑道不夠了——自動降落解除，請全推力重飛'; return false; }
      }
      // 速度控制
      const thr = clamp(thrBase + (vT - V) * 0.05, 0, this.phase === 'route' ? 0.95 : 0.8);
      P.ctl.throttle = this.phase === 'flare' ? 0 : thr;
      P.ctl.speedbrake = V > vT + (this.phase === 'route' ? 25 : 4);
      return true;
    }
    end() {}
  }

  // 手動降落導引：放下起落架、機頭大致對準某條跑道 / 航艦時，回傳相對位置
  function guide(world) {
    const P = world.player;
    if (!P || !P.alive || P.onGround || P.gearPos < 0.5) return null;
    if (world.supply && world.supply.toStage) return null;      // 剛起飛、起落架還沒收：不是要進場
    let best = null;
    for (const s of landingSpots(world, true)) {
      const rel = Vec3.sub(P.pos, s.td), along = -rel.dot(s.dir);
      if (along < 60 || along > 12000) continue;
      const lat = rel.dot(new Vec3(-s.dir.z, 0, s.dir.x));
      const hdgL = Math.atan2(s.dir.x, -s.dir.z);
      if (Math.abs(FL.wrapPi(P.data.hdg - hdgL)) > 60 * DEG || Math.abs(lat) > along * 0.5 + 300) continue;
      const h = P.pos.y - s.td.y - P.t.gearH;
      const g = { title: s.kind === 'cv' ? '航艦進場' : '跑道 ' + s.name.replace('基地跑道 ', '') + ' 進場', along, lat, h, slope: s.gs,
        gsDev: Math.atan2(h, along) / DEG - s.gs / DEG, locDev: Math.atan2(lat, along + 400) / DEG, hdg: hdgL };
      if (!best || g.along < best.along) best = g;
    }
    return best;
  }

  FL.AutoLand = AutoLand;
  FL.autoland = { landingSpots, guide };
})(window.FL);
