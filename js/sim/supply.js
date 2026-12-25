'use strict';
/*
 * 補充彈藥：
 *  1. 地勤整備：在基地的跑道 / 滑行道 / 停機坪（或友軍航艦甲板）上停下，約 5 秒後補滿飛彈、機砲、熱焰彈 / 干擾絲、油料並修復機體
 *     （落地後油門在一半以下會自動煞車；推油門超過六成就放開煞車起飛）
 *  2. 空投補給：按 N（觸控：「呼叫補給」）在正前方約 3 km、同高度投下掛降落傘、冒綠煙的補給箱，
 *     維持航向飛過去（120 m 內）即可補給（補滿飛彈與機砲、熱焰彈 / 干擾絲，油料 +40%、機體 +20%），冷卻 40 秒
 */
(function (FL) {
  const { Vec3, clamp, rand } = FL;
  const GROUND_T = 5, COOLDOWN = 40, PICK_R = 120;
  const CLIMB_AGL = 90, CLIMB_PATH = 7 * FL.DEG;            // 簡易操控的起飛：離地後至少保持 7° 爬升，到離地 90 m 為止

  // 抬頭速度：機翼在離地姿態（攻角約 10°）撐得起全機重量的速度，再留一點餘裕
  function rotateSpeed(ac) {
    const t = ac.t, cl = t.clA * 10 + (t.clFlap || 0);
    return Math.sqrt(2 * ac.mass * 9.81 / (1.19 * t.S * Math.max(cl, 0.3))) * 0.9;
  }

  function rearm(ac, kind) {
    for (const s of ac.loadout) s.fired = false;
    ac.gunRounds = ac.t.gun.rounds;
    ac.flares = Math.max(ac.flares, ac.cmMax || 30); ac.chaff = Math.max(ac.chaff, ac.cmMax || 30);
    if (ac.beams) { ac.energy = 100; ac.beamLock = false; }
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
    get canCall() { const w = this.world, P = w.player; return !!(P && P.alive && !P.onGround && this.cooldown <= 0 && !this.drops.length && (!w.tutorial || w.tutorialSupply)); }

    call() {
      const w = this.world, P = w.player;
      if (!P || !P.alive) return;
      if (w.tutorial && !w.tutorialSupply) { w.msg('教學中無法呼叫補給', 'dim', 2); return; }
      if (P.onGround) { w.msg('在地面上：停在跑道或滑行道並收油門，地勤會為你整備', 'info', 3.5); return; }
      if (this.drops.length) { w.msg('補給箱已在空中，跟著綠色標記飛過去', 'dim', 2.5); return; }
      if (this.cooldown > 0) { w.msg('補給機整備中：' + Math.ceil(this.cooldown) + ' 秒後可再呼叫', 'dim', 2.5); return; }
      const h = P.vel.clone(); h.y = 0;
      if (h.lenSq() < 1) h.set(Math.sin(P.data.hdg || 0), 0, -Math.cos(P.data.hdg || 0));
      h.normalize();
      // 投在正前方的航路上、同高度：維持航向就會飛過去
      const pos = P.pos.clone().addScaled(h, 3000).add(new Vec3(rand(-25, 25), 0, rand(-25, 25)));
      const floor = FL.terrain.surface(pos.x, pos.z) + 300;
      pos.y = Math.max(P.pos.y + 15, floor);
      this.drops.push({ pos, t: 0, fall: 3, landed: false, smokeT: 0 });
      this.cooldown = COOLDOWN * (P.supplyCdMul || 1);   // 機庫升級：後勤支援
      this.count++;
      w.msg('空投補給已投放：正前方 3 km（綠色煙霧）— 保持航向飛過去就能拿到', 'ok', 5);
      w.sound('lock');
    }

    // 起飛輔助：滑跑到抬頭速度時提醒拉桿；離地爬升後自動收起落架（進階操控只提醒，不代勞）
    //  簡易操控再多兩件事，由呼叫端（main.js 的輸入處理）照旗標去做：
    //   autoRotate：過了抬頭速度還沒拉桿，幫忙把機頭帶起來
    //   autoClimb ：離地後放開搖桿也保持爬升，不會貼著跑道飛
    takeoff(dt) {
      const w = this.world, P = w.player, d = P.data, ui = w.ui || {};
      this.autoRotate = false; this.autoClimb = false;
      if (!P.alive || P.isJetpack) { this.toStage = 0; return; }
      if (P.onGround) {
        const gs = d.gs !== undefined ? d.gs : d.V;
        if (!(P.ctl.throttle > 0.6 && gs > 12)) { if (gs < 5) this.toStage = 0; return; }
        this.toAir = 0; this.toGear = false;
        if (FL.terrain.deckAt && FL.terrain.deckAt(P.pos.x, P.pos.z)) { this.toStage = 4; return; }      // 航艦彈射：不用抬頭提示，離艦後一樣自動收起落架
        if (!this.toStage || this.toStage === 4) this.toStage = 1;
        const vr = rotateSpeed(P), cas = d.cas || 0;
        if (this.toStage === 1 && cas >= vr) {
          this.toStage = 2;
          w.msg('速度夠了：輕輕' + (ui.touch ? '把搖桿往下拉' : '拉桿') + '，機頭抬起來就會離地', 'info', 5);
          w.sound('click');
        }
        if (this.toStage === 2 && cas >= vr * 1.12) {
          this.toStage = 3;
          if (ui.ctrl === 'easy') w.msg('簡易操控：幫你抬頭起飛', 'dim', 3);
          else { w.msg('拉桿！再不離地就要衝出跑道了', 'alert', 4); w.sound('rwrNew'); }
        }
        this.autoRotate = this.toStage === 3 && ui.ctrl === 'easy';
      } else if (this.toStage) {
        const agl = d.agl || 0, deck = this.toStage === 4;
        this.toAir = (this.toAir || 0) + dt;
        this.autoClimb = ui.ctrl === 'easy' && agl < CLIMB_AGL;
        if (!this.toGear && P.ctl.gear && agl > 20 && P.vel.y > 1.5 && this.toAir > 1.5) {
          this.toGear = true;
          if (ui.ctrl === 'pro') { if (!deck) w.msg('正爬升：收起落架（' + (ui.touch ? '儀表板的「起落架」' : 'G') + '）', 'info', 5); }
          else { P.ctl.gear = false; w.sound('gear'); w.msg(deck ? '起落架自動收起' : '離地了！起落架自動收起', 'ok', 3); }
        }
        if (this.toAir > 45 || agl >= CLIMB_AGL && (this.toGear || !P.ctl.gear)) { this.toStage = 0; this.autoClimb = false; }
      }
    }

    update(dt) {
      const w = this.world, P = w.player;
      this.cooldown = Math.max(0, this.cooldown - dt);
      if (P) this.takeoff(dt);
      if (!P || (w.tutorial && !w.tutorialSupply)) return;
      // ---- 地勤整備 ----
      const onPave = P.alive && P.onGround && FL.terrain.onPavement(P.pos.x, P.pos.z);
      const gs = P.data.gs !== undefined ? P.data.gs : P.data.V;   // 地速（不受風影響）
      const parked = onPave && gs < 3;
      // 自動煞車：落地後油門在一半以下就煞車；推油門超過六成放開（起飛）
      if (P.alive && P.onGround && !P.isCatapult) { if (P.ctl.throttle < 0.5) P.ctl.brake = true; else if (P.ctl.throttle > 0.6) P.ctl.brake = false; }
      const deck = onPave && FL.terrain.deckAt && FL.terrain.deckAt(P.pos.x, P.pos.z);
      const crew = deck ? '甲板人員' : '地勤';
      this.onDeck = !!deck;
      if (onPave && !parked && gs < 25 && this.needsGround(P)) {
        this.groundT = 0;
        this.idleWarnT -= dt;
        if (this.idleWarnT <= 0) { this.idleWarnT = 8; w.msg(crew + '待命：收油門到一半以下會自動煞車，停下就開始整備', 'info', 3.5); }
      } else if (parked && this.needsGround(P)) {
        if (P.ctl.throttle > 0.6) {
          this.groundT = 0;
          this.idleWarnT -= dt;
          if (this.idleWarnT <= 0) { this.idleWarnT = 6; w.msg(crew + '待命：油門收到一半以下即開始整備', 'info', 3); }
        } else {
          const GT = GROUND_T * (P.groundTMul || 1);
          if (this.groundT === 0) { w.msg(crew + '整備中：掛彈、加油、檢修（約 ' + Math.round(GT) + ' 秒）', 'info', 3); w.sound('click'); }
          this.groundT += dt;
          if (this.groundT >= GT) {
            rearm(P, 'ground');
            this.groundT = 0; this.count++; this.groundDone = (this.groundDone || 0) + 1;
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
        // 導向傘：補給箱在機頭前方約 30° 內、1.5 km 內時，會自己往你的航路上靠
        if (P.alive && !P.onGround && !d.landed) {
          const rel = Vec3.sub(d.pos, P.pos), dist = rel.len(), V = P.vel.len();
          if (V > 20 && dist < 1500) {
            const fwd = P.vel.clone().scale(1 / V), ahead = rel.dot(fwd);
            if (ahead > 0 && ahead / dist > 0.85) {
              const off = Vec3.sub(P.pos.clone().addScaled(fwd, ahead), d.pos), ol = off.len();
              if (ol > 1) d.pos.addScaled(off, Math.min(1, 45 * dt / ol));
            }
          }
        }
        d.smokeT -= dt;
        if (d.smokeT <= 0) { d.smokeT = 0.12; w.fx.supplySmoke(d.pos.clone().add(new Vec3(0, -0.8, 0)), d.landed); }
        // 飛過即取得（線段與球體，避免高速穿過漏判）；落地後低空飛過也能拿
        if (P.alive) {
          const prev = P.pos.clone().addScaled(P.vel, -dt);
          const hit = FL.weapons.segSphere(prev, P.pos, d.pos, PICK_R);
          if (hit) {
            rearm(P, 'drop');
            this.drops.splice(i, 1); this.picks = (this.picks || 0) + 1;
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
  FL.supply = { rearm, rotateSpeed, GROUND_T, COOLDOWN, PICK_R, CLIMB_PATH };
})(window.FL);
