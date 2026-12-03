'use strict';
/*
 * 補充彈藥：
 *  1. 地勤整備：在基地的跑道 / 滑行道 / 停機坪上停妥、收油門，約 8 秒後補滿飛彈、機砲、熱焰彈 / 干擾絲、油料並修復機體
 *  2. 空投補給：按 N（觸控：「呼叫補給」）在前方約 3.5 km 投下掛降落傘、冒綠煙的補給箱，飛過去（40 m 內）即可補給
 *     （補滿飛彈與機砲、熱焰彈 / 干擾絲，油料 +40%、機體 +20%），冷卻 60 秒
 */
(function (FL) {
  const { Vec3, clamp, rand } = FL;
  const GROUND_T = 8, COOLDOWN = 60, PICK_R = 40;

  function rearm(ac, kind) {
    for (const s of ac.loadout) s.fired = false;
    ac.gunRounds = ac.t.gun.rounds;
    ac.flares = Math.max(ac.flares, 30); ac.chaff = Math.max(ac.chaff, 30);
    if (kind === 'ground') { ac.fuel = ac.t.fuelMax; ac.hp = 100; }
    else { ac.fuel = Math.min(ac.t.fuelMax, ac.fuel + ac.t.fuelMax * 0.4); ac.hp = Math.min(100, ac.hp + 20); }
  }

  class Supply {
    constructor(world) {
      this.world = world;
      this.groundT = 0; this.drops = []; this.cooldown = 0; this.count = 0;
      this.idleWarnT = 0;
    }
    // 需要補給嗎？（任何飛彈已發射、機砲 < 60%、熱焰彈 < 10、油料 < 35%、機體受損）
    needs(ac) {
      if (!ac) return false;
      return ac.loadout.some(s => s.fired) || ac.gunRounds < ac.t.gun.rounds * 0.6 || ac.flares < 10 || ac.chaff < 10 ||
        ac.fuel < ac.t.fuelMax * 0.35 || ac.hp < 70;
    }
    needsGround(ac) { return this.needs(ac) || ac.fuel < ac.t.fuelMax * 0.95 || ac.hp < 100 || ac.gunRounds < ac.t.gun.rounds; }
    get canCall() { const P = this.world.player; return !!(P && P.alive && !P.onGround && this.cooldown <= 0 && !this.drops.length && !this.world.tutorial); }

    call() {
      const w = this.world, P = w.player;
      if (!P || !P.alive) return;
      if (w.tutorial) { w.msg('教學中無法呼叫補給', 'dim', 2); return; }
      if (P.onGround) { w.msg('在地面上：停在跑道或滑行道並收油門，地勤會為你整備', 'info', 3.5); return; }
      if (this.drops.length) { w.msg('補給箱已在空中，跟著綠色標記飛過去', 'dim', 2.5); return; }
      if (this.cooldown > 0) { w.msg('補給機整備中：' + Math.ceil(this.cooldown) + ' 秒後可再呼叫', 'dim', 2.5); return; }
      const h = P.vel.clone(); h.y = 0;
      if (h.lenSq() < 1) h.set(Math.sin(P.data.hdg || 0), 0, -Math.cos(P.data.hdg || 0));
      h.normalize();
      const pos = P.pos.clone().addScaled(h, 3500).add(new Vec3(rand(-150, 150), 0, rand(-150, 150)));
      const floor = FL.terrain.surface(pos.x, pos.z) + 450;
      pos.y = Math.max(P.pos.y - 80, floor);
      this.drops.push({ pos, t: 0, fall: 5.5, landed: false, smokeT: 0 });
      this.cooldown = COOLDOWN;
      this.count++;
      w.msg('空投補給已投放：前方 3.5 km（綠色煙霧）— 飛過補給箱即可補給', 'ok', 5);
      w.sound('lock');
    }

    update(dt) {
      const w = this.world, P = w.player;
      this.cooldown = Math.max(0, this.cooldown - dt);
      if (!P || w.tutorial) return;
      // ---- 地勤整備 ----
      const onPave = P.alive && P.onGround && FL.terrain.onPavement(P.pos.x, P.pos.z);
      const gs = P.data.gs !== undefined ? P.data.gs : P.data.V;   // 地速（不受風影響）
      const parked = onPave && gs < 2;
      const deck = onPave && FL.terrain.deckAt && FL.terrain.deckAt(P.pos.x, P.pos.z);
      const crew = deck ? '甲板人員' : '地勤';
      this.onDeck = !!deck;
      if (onPave && !parked && gs < 25 && this.needsGround(P)) {
        this.groundT = 0;
        this.idleWarnT -= dt;
        if (this.idleWarnT <= 0) { this.idleWarnT = 8; w.msg(crew + '待命：收油門、按 B 煞車停妥即開始整備', 'info', 3.5); }
      } else if (parked && this.needsGround(P)) {
        if (P.ctl.throttle > 0.45) {
          this.groundT = 0;
          this.idleWarnT -= dt;
          if (this.idleWarnT <= 0) { this.idleWarnT = 6; w.msg(crew + '待命：收油門到慢車即開始整備', 'info', 3); }
        } else {
          if (this.groundT === 0) { w.msg(crew + '整備中：掛彈、加油、檢修（約 ' + GROUND_T + ' 秒）', 'info', 3); w.sound('click'); }
          this.groundT += dt;
          if (this.groundT >= GROUND_T) {
            rearm(P, 'ground');
            this.groundT = 0; this.count++;
            w.msg('整備完成：彈藥、油料補滿，機體修復' + (deck ? '。推到全推力即可彈射起飛' : ''), 'ok', 4);
            w.sound('pickup');
          }
        }
      } else if (!onPave) { this.groundT = 0; this.idleWarnT = 0; }
      else this.groundT = 0;
      // ---- 彈藥用盡提示 ----
      if (P.alive && !P.onGround && !w.tutorial && this.canCall) {
        const empty = P.loadout.length && P.loadout.every(st => st.fired);
        const low = empty || P.gunRounds < P.t.gun.rounds * 0.15 || P.fuel < P.t.fuelMax * 0.2;
        if (low && w.time - (this.hintT || -99) > 45) {
          this.hintT = w.time;
          w.msg((empty ? '飛彈用完了' : P.fuel < P.t.fuelMax * 0.2 ? '油料不足' : '機砲彈藥不足') + '：' + (w.ui && w.ui.touch ? '點「呼叫補給」' : '按 N') + ' 呼叫空投，或降落在基地 / 友軍航艦整備', 'warn', 5);
        }
      }
      // ---- 空投補給箱 ----
      for (let i = this.drops.length - 1; i >= 0; i--) {
        const d = this.drops[i];
        d.t += dt;
        const ground = FL.terrain.surface(d.pos.x, d.pos.z);
        if (!d.landed) {
          const wind = w.windAt ? w.windAt(d.pos, w.time) : null;
          if (wind) d.pos.addScaled(wind, dt * 0.6);
          d.pos.y -= d.fall * dt;
          if (d.pos.y < ground + 1.2) { d.pos.y = ground + 1.2; d.landed = true; d.landT = d.t; }
        }
        d.smokeT -= dt;
        if (d.smokeT <= 0) { d.smokeT = 0.12; w.fx.supplySmoke(d.pos.clone().add(new Vec3(0, -0.8, 0)), d.landed); }
        // 飛過即取得（線段與球體，避免高速穿過漏判）
        if (P.alive && !d.landed) {
          const prev = P.pos.clone().addScaled(P.vel, -dt);
          const hit = FL.weapons.segSphere(prev, P.pos, d.pos, PICK_R);
          if (hit) {
            rearm(P, 'drop');
            this.drops.splice(i, 1);
            w.fx.sparkle(d.pos, P.vel.clone().scale(0.3));
            w.msg('取得空投補給：飛彈、機砲、熱焰彈補滿，油料 +40%', 'ok', 4);
            w.sound('pickup');
            continue;
          }
        }
        if (d.t > 160 || (d.landed && d.t - d.landT > 25)) {
          if (d.landed) w.msg('補給箱已落地，可再次呼叫補給', 'dim', 3);
          this.drops.splice(i, 1);
          if (d.landed) this.cooldown = Math.min(this.cooldown, 5);
        }
      }
    }
  }

  FL.Supply = Supply;
  FL.supply = { rearm, GROUND_T, COOLDOWN, PICK_R };
})(window.FL);
