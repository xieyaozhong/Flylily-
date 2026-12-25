'use strict';
/*
 * 特殊飛行單位（機庫購買；操作和噴射背包一樣：↑↓ 升降、←→ 轉向、油門 = 速度）：
 *  - 飛龍：火焰吐息（光束武器，近距離扇形噴火）+ 會追蹤的火球
 *  - 達文西腳踏螺旋飛行器：坐著踩腳踏車曲柄、鏈條帶動後推螺旋槳，慢、靈活、紅外線飛彈很難鎖定，用弩箭射擊
 *  - 聖誕老人雪橇：四隻麋鹿在空中踏步拉橇，雪球機槍 + 會追蹤的禮物炸彈，熱焰彈變成禮物誘餌
 *  - 外星飛碟：極速、懸停自如，內建外星雷射
 *  - 巨鷹：羽箭連射；俯衝掠過敵人時用利爪攻擊，熱焰彈變成發熱羽毛
 * 也定義光束武器（電漿雷射砲、外星雷射、火焰吐息）的參數，由 world.updateBeam 處理。
 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, rand, approach } = FL;
  const T = FL.AIRCRAFT_TYPES;
  const AX = new Vec3(1, 0, 0), AY = new Vec3(0, 1, 0), AZ = new Vec3(0, 0, 1);
  const MIL = () => FL.MIL_DETENT;

  /* ================= 光束武器 ================= */
  const BEAMS = {
    LASER: { key: 'LASER', name: '電漿雷射', kind: 'laser', range: 3000, dps: 55, assist: 3 * DEG, use: 22, regen: 14, delay: 0.8, width: 1.0, col: [0.55, 0.8, 1], glow: [0.75, 0.45, 1] },
    UFO_LASER: { key: 'LASER', name: '外星雷射', kind: 'laser', range: 3500, dps: 70, assist: 4 * DEG, use: 12, regen: 30, delay: 0.4, width: 1.3, col: [0.45, 1, 0.6], glow: [0.3, 1, 0.8] },
    BREATH: { key: 'BREATH', name: '火焰吐息', kind: 'breath', range: 480, dps: 48, assist: 10 * DEG, use: 16, regen: 11, delay: 0.8, width: 5, col: [1, 0.6, 0.2], glow: [1, 0.45, 0.12] }
  };
  FL.BEAMS = BEAMS;
  FL.isBeam = (w) => w === 'LASER' || w === 'BREATH';

  /* ================= 特殊彈藥 ================= */
  // dia 只影響阻力：外觀由 hd_craft.js 的火球 / 禮物模型決定
  FL.MISSILES.FIREBALL = Object.assign({}, FL.MISSILES.RPG, { name: '火球', dmg: 140, lethal: 11, range: 4000, len: 1.2, dia: 0.11, fireball: true, burn: 1.8 });
  FL.MISSILES.GIFT = Object.assign({}, FL.MISSILES.RPG, { name: '禮物炸彈', dmg: 130, lethal: 10, range: 4000, len: 1.0, dia: 0.11, gift: true, burn: 1.8 });

  /* ================= 機型參數 ================= */
  const noGun = { name: '—', rate: 0, mv: 0, rounds: 0, dmg: 0, pos: [0, 0, 0], disp: 0, mass: 0 };
  const base = (o) => Object.assign({}, T.JETPACK, { stations: { tip: [], wing: [] }, engines: [], meshScale: 1, jetpack: true, flameR: 0, flameL: 0 }, o);
  const EK = 6.3;   // 巨鷹的模型倍率（巨鷹王是 28）
  T.WYVERN = base({
    name: '飛龍', short: '飛龍', tag: '飛龍', mesh: 'wy_body', empty: 900, radius: 7, irSig: 0.6, rcs: 2, armor: 1.4,
    eye: [0, 2.7, -8.6], gearH: 2.5, belly: 2.5, vCruise: 95, vBoost: 190, climb: 32, turn: 1.38, acc: 24, accBoost: 16, ceiling: 7000, chaseK: 0.85,
    gun: noGun, beam: 'BREATH', beamPos: [0, 1.55, -10.2], missile: { type: 'FIREBALL', n: 6, pos: [0, 1.6, -10] },
    fuelLabel: '體力', tiredMsg: '飛龍飛累了，張開翅膀慢慢滑翔降落', glideSink: 4.5, engSound: 0.15,
    flap: { hz: 1.1, base: 0.12, amp: 0.55, fold: 1.05, sound: 'wingbeat' },
    tip: '飛龍：↑↓ 升降、←→ 轉向，油門控制速度。按住開火 = 火焰吐息（近距離）；切換武器可發射會追蹤的火球'
  });
  T.DAVINCI = base({
    name: '達文西腳踏螺旋飛行器', short: '腳踏螺旋機', tag: '達文西腳踏螺旋飛行器', mesh: 'dv_body', empty: 170, radius: 6, span: 13.5, len: 8,
    irSig: 0.12, rcs: 0.4, armor: 0.75,
    eye: [0, 1.55, 0.3], gearH: 1.05, belly: 1.05, vCruise: 42, vBoost: 68, climb: 13, turn: 1.55, acc: 9, accBoost: 7, ceiling: 4000, chaseK: 0.42,
    gun: { name: '弩箭', rate: 2.5, mv: 300, rounds: 60, dmg: 16, pos: [0.3, 1.0, -1.25], disp: 0.0015, mass: 0, tracerAll: true },
    fuelLabel: '體力', tiredMsg: '踩不動了！腳踏螺旋飛行器慢慢滑翔降落', glideSink: 3.2, engSound: 0, flowMul: 0.8,
    tip: '達文西腳踏螺旋飛行器：↑↓ 升降、←→ 轉向，油門 = 踩踏速度，鏈條帶動後方螺旋槳。沒有引擎，紅外線飛彈很難鎖定你；開火射弩箭'
  });
  T.SLEIGH_P = base({
    name: '聖誕老人雪橇', short: '雪橇', tag: '聖誕雪橇', mesh: 'sleigh', meshScale: 1.4, empty: 700, radius: 8.5, span: 6, len: 17, irSig: 0.5, rcs: 0.5, armor: 1.1,
    eye: [0, 3.4, 2.6], gearH: 0.28, belly: 0.28, vCruise: 110, vBoost: 220, climb: 32, turn: 1.4, acc: 24, accBoost: 18, ceiling: 9000, chaseK: 0.6,
    gun: { name: '雪球', rate: 8, mv: 320, rounds: 400, dmg: 4.5, pos: [0, 3.0, 1.0], disp: 0.006, mass: 0, snow: true },
    missile: { type: 'GIFT', n: 8, pos: [0, 2.2, 1.6] }, cm: 'gift',
    fuelLabel: '魔法', tiredMsg: '魔法用完了！雪橇慢慢飄落', glideSink: 5, engSound: 0, bells: true,
    tip: '聖誕老人雪橇：↑↓ 升降、←→ 轉向。開火丟雪球，切換武器發射會追蹤的禮物炸彈；熱焰彈會變成禮物誘餌'
  });
  T.SAUCER = base({
    name: '外星飛碟', short: '飛碟', tag: '外星飛碟', mesh: 'ufo', empty: 2000, radius: 9, irSig: 0.2, rcs: 0.3, armor: 1.2,
    eye: [0, 1.7, -2.5], gearH: 1.3, belly: 1.3, vCruise: 160, vBoost: 420, climb: 70, turn: 2.0, acc: 60, accBoost: 60, ceiling: 15000, chaseK: 0.8,
    gun: noGun, beam: 'UFO_LASER', beamPos: [0, -1.3, -6.5],
    fuelLabel: '能量', tiredMsg: '飛碟能量耗盡！反重力場慢慢降落', glideSink: 5, engSound: 0, ufoHum: true, flowMul: 0.6,
    tip: '外星飛碟：↑↓ 升降、←→ 轉向，加力全開時速可達 1,500 公里。按住開火發射外星雷射'
  });
  T.GEAGLE = base({
    name: '巨鷹', short: '巨鷹', tag: '巨鷹', mesh: 'eg_body', meshScale: EK, empty: 300, radius: 5, irSig: 0.35, rcs: 0.6, armor: 1.0,
    eye: [0, 0.62, -2.7], gearH: 1.15, belly: 1.15, vCruise: 85, vBoost: 175, climb: 26, turn: 1.7, acc: 22, accBoost: 18, ceiling: 6000, chaseK: 0.6,
    gun: { name: '羽箭', rate: 6, mv: 520, rounds: 300, dmg: 6, pos: [0, 0.1, -3.0], disp: 0.003, mass: 0 }, cm: 'feather', talon: true,
    fuelLabel: '體力', tiredMsg: '巨鷹飛累了，展翅滑翔降落', glideSink: 4, engSound: 0, flowMul: 0.9,
    flap: { hz: 1.0, base: 0.08, amp: 0.5, fold: 0, sound: 'wingbeat' },
    tip: '巨鷹：↑↓ 升降、←→ 轉向。開火射羽箭；從敵人旁邊俯衝掠過（25 m 內）會用利爪攻擊'
  });

  // 達文西腳踏飛行器的連動關節：曲柄、螺旋槳、髖關節（外觀在 hd_craft.js）
  const DV_CRANK = new Vec3(0, 0.42, -0.05), DV_PROP = new Vec3(0, 0.78, 3.82), DV_HIP_Y = 0.8, DV_HIP_Z = 0.58;

  /* ================= 共用的飛行單位（繼承噴射背包的簡單操作） ================= */
  class Flyer extends FL.Jetpack {
    constructor(key, opts = {}) {
      super(Object.assign({ typeKey: key }, opts));
      this.isFlyer = true;
      this.flapPh = rand(0, 6); this.flapAmp = 0; this.pitchV = 0;
      this.flapPulse = 0; this.turnSm = 0; this.jaw = 0.04;
    }
    // 不對稱拍翅波形：下拍佔 38%（快而有力）、上抬佔 62%（慢而收折），u 為週期比例
    flapShape(u) {
      u = ((u % 1) + 1) % 1;
      return u < 0.38 ? Math.cos(Math.PI * u / 0.38) : -Math.cos(Math.PI * (u - 0.38) / 0.62);
    }
    flapFold(u) {   // 上抬中段收折最明顯
      u = ((u % 1) + 1) % 1;
      return u < 0.38 ? 0 : Math.sin(Math.PI * (u - 0.38) / 0.62);
    }
    // 機身姿態：航向 + 依爬升角俯仰 + 轉彎側傾 + 拍翅時胸口起伏
    bodyQ() {
      const F = this.t.flap, u = this.flapPh / (Math.PI * 2);
      const bobP = F && !this.onGround ? 0.055 * this.flapAmp * this.flapShape(u - 0.14) : 0;
      const chestR = F && !this.onGround ? 0.04 * this.flapAmp * this.flapShape(u - 0.05) : 0;
      return Quat.fromEuler(this.hdg, this.pitchV + bobP, this.bank * 1.35 + chestR);
    }
    bodyPos() {   // 重心隨拍翅上下（下拍時身體被抬起）
      const F = this.t.flap;
      if (!F || this.onGround || this.flapAmp < 0.03) return this.pos;
      const u = this.flapPh / (Math.PI * 2);
      return this.pos.clone().addScaled(this.bodyQ().up(), -0.2 * this.flapAmp * this.flapShape(u - 0.1));
    }
    step(dt, w) {
      super.step(dt, w);
      if (!this.alive) return;
      const hsp = Math.hypot(this.vel.x, this.vel.z);
      const fpa = Math.atan2(this.vel.y, Math.max(hsp, 10));
      this.pitchV = approach(this.pitchV, this.onGround ? 0 : clamp(fpa * 0.8, -0.55, 0.55), 3, dt);
      this.turnSm = approach(this.turnSm, this.turnIn || 0, 3.5, dt);
      this.jaw = approach(this.jaw, this.beamFiring ? 0.55 : this.beamOn ? 0.3 : 0.04, 7, dt);
      const F = this.t.flap;
      if (F) {
        // 拍翅力度：低速 / 爬升 / 加力時大拍，巡航小拍、俯衝幾乎滑翔
        const boost = this.ctl.throttle > MIL() + 0.01;
        const want = this.onGround || this.fuel <= 0 ? 0
          : (this.vel.y > 4 || hsp < 38 || boost) ? 1
          : this.vel.y < -10 ? 0.08
          : (this.vel.y > 0 || hsp < 62) ? 0.72 : 0.3;
        this.flapAmp = approach(this.flapAmp, want, 1.7, dt);
        const hz = F.hz * (0.68 + 0.62 * this.flapAmp) * (1 + clamp(this.vel.y, 0, 30) / 110);
        const prevU = (this.flapPh / (Math.PI * 2)) % 1;
        this.flapPh += dt * hz * Math.PI * 2;
        const u = (this.flapPh / (Math.PI * 2)) % 1;
        // 下拍推力脈衝（供 jetpack 加速度用，手感上拍翅真的在推）
        this.flapPulse = u < 0.38 ? this.flapAmp * Math.sin(Math.PI * u / 0.38) : 0;
        if (w && w.player === this && this.flapAmp > 0.35 && u < prevU) w.sound(F.sound || 'wingbeat', { pos: this.pos.clone() });
      } else this.flapPulse = 0;
      if (this.t.bells && w && w.player === this && Math.random() < dt * 0.8) w.sound('bells', { pos: this.pos.clone() });
    }
    // 翅膀姿勢：內翼 a1、外翼 a2（相位延遲）、後掠 sw（上抬收折）、扭轉 tw
    wingPose() {
      const F = this.t.flap;
      if (this.onGround) return { a1: F.fold, a2: F.fold - 0.75, sw1: 0.55, sw2: 1.3, tw: 0, fold: 1 };
      const u = this.flapPh / (Math.PI * 2), A = this.flapAmp;
      const s = this.flapShape(u), sLag = this.flapShape(u - 0.085), fold = this.flapFold(u) * A;
      const glide = 1 - A;   // 滑翔時翼面略後掠、保持上反角
      return {
        a1: F.base + 0.1 * glide + F.amp * A * s,
        a2: F.base + 0.16 * glide + F.amp * 1.18 * A * sLag,
        sw1: 0.04 + 0.3 * fold + 0.1 * glide,
        sw2: 0.08 + 0.8 * fold + 0.14 * glide,
        tw: -0.2 * A * (this.flapShape(u + 0.04) - this.flapShape(u - 0.04)),
        fold
      };
    }
    wingAngle() { return this.wingPose().a1; }
    drawFlames() { }
  }

  /*
   * 飛龍的護身火：追來的導引飛彈飛進 650 m，飛龍會自己轉頭、等它進到 380 m 就噴一口火把它燒掉。
   *  - 要有 28% 以上的火焰能量（和火焰吐息共用），燒完一枚喘 1.8 秒
   *  - 頭最多往後轉 140°：正後方 ±40° 是死角——飛彈咬在正六點鐘時轉個彎，牠就看得到了
   *  - 火箭、機砲、Boss 的投射物燒不掉
   */
  const WPD = { see: 650, burn: 380, cost: 28, cool: 1.8, arc: 140 * DEG };

  class Wyvern extends Flyer {
    constructor(opts) { super('WYVERN', opts); this.snapYaw = 0; this.snapPitch = 0; this.pdCool = 0; this.pdJaw = 0; }
    step(dt, w) {
      super.step(dt, w);
      this.guard(dt, w);
    }
    guard(dt, w) {
      this.pdCool = Math.max(0, this.pdCool - dt);
      // 剛噴出去的那口火：持續噴 0.35 秒，頭維持對著那個方向
      if (this.puff && this.puff.t > 0 && w && this.alive) {
        const pf = this.puff; pf.t -= dt;
        const H = this.headXform(), mouth = H.headPos.clone().add(H.headQ.rotate(new Vec3(0, -0.28, -3.1))), n = Math.max(1, Math.round(5 * dt * 60));
        for (let i = 0; i < n; i++) {
          const v = pf.dir.clone().add(new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(rand(0, 0.09))).normalize().scale(rand(300, 420)).add(this.vel);
          w.fx.spawn({ p: mouth.clone().addScaled(pf.dir, rand(0.5, 3)), v, life: rand(0.6, 1.0), s0: 0.9, s1: rand(5, 9), c0: [1, 0.55, 0.15, 0.5], c1: [0.6, 0.12, 0.03, 0], add: true, drag: 0.9 });
        }
        this.pdJaw = 0.55;
        return;
      }
      let best = null, bd = WPD.see, blind = null, wy = 0, wp = 0;
      const ready = this.alive && !this.crashed && this.pdCool <= 0 && !this.beamLock && (this.energy || 0) >= WPD.cost;
      if (this.alive && !this.crashed && w && w.missiles && w.missiles.length) {
        const fwd = this.q.forward();
        for (const m of w.missiles) {
          if (!m.alive || m.d.dumb || m.target !== this || m.owner === this || m.dud) continue;
          const dx = m.pos.x - this.pos.x, dy = m.pos.y - this.pos.y, dz = m.pos.z - this.pos.z, R = Math.hypot(dx, dy, dz);
          if (R > 900) continue;
          if ((dx * fwd.x + dy * fwd.y + dz * fwd.z) / Math.max(R, 1) < Math.cos(WPD.arc)) { blind = m; continue; }
          if (R < bd) { bd = R; best = m; }
        }
      }
      if (best && ready) {
        // 飛彈在龍身座標裡的方向 → 頭要轉的偏航 / 俯仰角
        const H = this.headXform(), l = this.q.conj().rotate(Vec3.sub(best.pos, H.neckPos));
        wy = Math.atan2(-l.x, -l.z); wp = Math.atan2(l.y, Math.hypot(l.x, l.z));
      }
      const k = Math.min(1, dt * 14);
      this.snapYaw += (wy - this.snapYaw) * k; this.snapPitch += (wp - this.snapPitch) * k;
      this.pdJaw = approach(this.pdJaw, best && ready ? 0.5 : 0, 6, dt);
      if (!w) return;
      const P = this === w.player;
      if (best && ready && bd < WPD.burn && Math.abs(wy - this.snapYaw) < 0.3 && Math.abs(wp - this.snapPitch) < 0.3) {
        const H = this.headXform(), mouth = H.headPos.clone().add(H.headQ.rotate(new Vec3(0, -0.28, -3.1)));
        const to = Vec3.sub(best.pos, mouth), R = Math.max(to.len(), 1); to.scale(1 / R);
        this.puff = { t: 0.35, dir: to };      // 火焰在接下來的 0.35 秒持續噴出（見上面）
        w.fx.explosion(best.pos, best.vel.clone().scale(0.1), 0.5);
        w.sound('firebreath', { pos: mouth.clone() }); w.sound('boom', { pos: best.pos.clone(), size: 0.5 });
        best.evadeSaid = true;
        if (!best.tallied && w.tallyDodge) w.tallyDodge(best);
        best.alive = false; best.result = 'burned'; best.burned = true;
        this.energy = Math.max(0, this.energy - WPD.cost); this.beamIdle = 0;
        this.pdCool = WPD.cool; this.jaw = 0.6;
        w.stats.burned = (w.stats.burned || 0) + 1;
        if (P) w.msg('飛龍轉頭一口火，燒掉了追來的 ' + best.type + '！', 'ok', 3);
      } else if (P && !best && blind && ready && w.time - (this.blindT || -99) > 14) {
        this.blindT = w.time;
        w.msg('飛彈在正後方——飛龍的頭轉不過去，轉個彎牠才燒得到！', 'warn', 3.5);
      } else if (P && best && !ready && bd < 500 && w.time - (this.tiredT || -99) > 14 && (this.energy || 0) < WPD.cost) {
        this.tiredT = w.time;
        w.msg('火焰能量不夠，飛龍燒不了飛彈——自己閃！', 'warn', 3);
      }
    }
    // 頸與頭的變換（draw 與 glow 共用）：頭部反向補償身體俯仰、轉彎時先看向轉彎方向
    headXform() {
      const q = this.bodyQ(), o = this.bodyPos(), u = this.flapPh / (Math.PI * 2);
      const neckP = this.onGround ? -0.12 : -0.09 * this.flapAmp * this.flapShape(u - 0.16) - this.jaw * 0.1;
      // snapYaw / snapPitch：轉頭燒飛彈（脖子轉一部分、頭再轉剩下的）
      const sy = this.snapYaw || 0, sp = this.snapPitch || 0;
      const neckQ = q.mul(Quat.axisAngle(AY, sy * 0.45)).mul(Quat.axisAngle(AX, neckP + sp * 0.4));
      const neckPos = o.clone().add(q.rotate(new Vec3(0, 0.3, -3.0)));
      const headPos = neckPos.clone().add(neckQ.rotate(new Vec3(0, 1.32, -4.3)));
      const headQ = neckQ.mul(Quat.axisAngle(AY, this.turnSm * 0.28 * (1 - Math.min(1, Math.abs(sy))) + sy * 0.55))
        .mul(Quat.axisAngle(AX, (-this.pitchV * 0.38 + (this.onGround ? 0.1 : 0)) * (1 - Math.min(1, Math.abs(sy))) + sp * 0.6));
      return { q, o, neckQ, neckPos, headQ, headPos };
    }
    draw(R, tint) {
      const H = this.headXform(), q = H.q, o = H.o, P = this.wingPose();
      const u = this.flapPh / (Math.PI * 2);
      R.drawObject('wy_body', q, o, 1, tint);
      R.drawObject('wy_neck', H.neckQ, H.neckPos, 1, tint);
      R.drawObject('wy_head', H.headQ, H.headPos, 1, tint);
      const hinge = H.headPos.clone().add(H.headQ.rotate(new Vec3(0, -0.32, -0.5)));
      R.drawObject('wy_jaw', H.headQ.mul(Quat.axisAngle(AX, -Math.max(this.jaw, this.pdJaw || 0))), hinge, 1, tint);
      // 尾巴三節：波動由根部往尾端傳遞，轉彎時反向擺動平衡
      let tp = o.clone().add(q.rotate(new Vec3(0, 0.22, 4.7)));
      const tailLen = [3.4, 3.4, 3.2];
      for (let i = 0; i < 3; i++) {
        const yaw = -this.turnSm * (0.16 + i * 0.17) + 0.15 * this.flapAmp * Math.sin(this.flapPh - i * 0.85);
        const pit = (this.onGround ? 0.22 : 0.09 * this.flapAmp * Math.sin(this.flapPh - 0.6 - i * 0.7) - 0.03);
        const tq = q.mul(Quat.axisAngle(AY, yaw)).mul(Quat.axisAngle(AX, pit));
        R.drawObject('wy_tail' + (i + 1), tq, tp, 1, tint);
        tp = tp.clone().add(tq.rotate(new Vec3(0, -0.08, tailLen[i])));
      }
      // 後腿：飛行時往後收、落後拍翅一個相位；地面站立
      const legP = this.onGround ? 0.12 : -1.02 + 0.16 * this.flapAmp * Math.sin(this.flapPh - 1.25);
      for (const sx of [1, -1]) {
        R.drawObject('wy_leg', q.mul(Quat.axisAngle(AX, legP)), o.clone().add(q.rotate(new Vec3(sx * 0.85, -0.55, 2.1))), 1, tint);
        // 內外翼分段：外翼相位延遲、上抬收折，轉彎時內側翼壓低
        const a1 = P.a1 - sx * this.turnSm * 0.2 * (0.35 + this.flapAmp);
        const a2 = P.a2 - sx * this.turnSm * 0.26 * (0.35 + this.flapAmp);
        const qa = q.mul(Quat.axisAngle(AY, -sx * P.sw1)).mul(Quat.axisAngle(AZ, sx * a1)).mul(Quat.axisAngle(AX, P.tw));
        const sh = o.clone().add(q.rotate(new Vec3(sx * 1.0, 0.85, -1.2)));
        R.drawObject(sx > 0 ? 'wy_armR' : 'wy_armL', qa, sh, 1, tint);
        const wr = sh.clone().add(qa.rotate(new Vec3(sx * 6.6, 0.28, -0.5)));
        const qh = qa.mul(Quat.axisAngle(AY, -sx * P.sw2)).mul(Quat.axisAngle(AZ, sx * (a2 - a1)));
        R.drawObject(sx > 0 ? 'wy_handR' : 'wy_handL', qh, wr, 1, tint);
      }
      void u;
    }
    glow(parts) {
      if (!this.alive) return;
      const H = this.headXform();
      for (const sx of [-1, 1]) parts.push({ p: H.headPos.clone().add(H.headQ.rotate(new Vec3(sx * 0.46, 0.3, -1.55))), size: 0.35, col: [1, 0.8, 0.2, 0.8], add: true });
      const ready = (this.energy || 0) > 30;
      const mouth = H.headPos.clone().add(H.headQ.rotate(new Vec3(0, -0.28, -3.1)));
      parts.push({ p: mouth, size: (ready ? 0.7 + Math.random() * 0.3 : 0.3) * (1 + this.jaw), col: [1, 0.5, 0.15, 0.7], add: true });
    }
  }

  class DaVinci extends Flyer {
    constructor(opts) {
      super('DAVINCI', opts);
      this.pedalPh = rand(0, 6); this.pedalRate = 0; this.propPh = 0; this.propRate = 0; this.chainT = 0;
    }
    // 踩踏頻率（rad/s）：油門/爬升決定，滑翔慢踩、沒體力靠氣流帶動螺旋槳
    pedalTarget() {
      if (!this.alive) return 0;
      if (this.fuel <= 0) return this.onGround ? 0 : 0.8;
      const thrN = clamp(this.ctl.throttle / MIL(), 0, 1);
      const boost = clamp((this.ctl.throttle - MIL()) / Math.max(1 - MIL(), 0.01), 0, 1);
      if (this.onGround) return thrN * 4.2;
      let t = 2.4 + 5.2 * thrN + 2.6 * boost + clamp(this.vel.y, 0, 15) * 0.12;
      if (this.vel.y < -8 && thrN < 0.25) t = 1.6;      // 俯衝滑翔：慢踩休息
      return t;
    }
    step(dt, w) {
      super.step(dt, w);
      this.pedalRate = approach(this.pedalRate, this.pedalTarget(), 1.8, dt);
      const prev = this.pedalPh;
      this.pedalPh = (this.pedalPh + this.pedalRate * dt) % (Math.PI * 2);
      // 螺旋槳 = 踩踏 × 齒比 3.4 + 高速氣流帶動（滑翔時也會轉）
      const propT = this.pedalRate * 3.4 + (this.onGround ? 0 : Math.max(this.vel.len() - 25, 0) * 0.1);
      this.propRate = approach(this.propRate, propT, 2.2, dt);
      this.propPh = (this.propPh + this.propRate * dt) % (Math.PI * 2);
      // 鏈條聲：每半圈一聲輕響（玩家才聽）
      if (w && w.player === this && this.alive && this.pedalRate > 3 && Math.floor(prev / Math.PI) !== Math.floor((prev + this.pedalRate * dt) / Math.PI))
        w.sound('pedal', { pos: this.pos.clone() });
    }
    // 二連桿解膝：髖 (hy,hz) 到踏板 (py,pz)，大腿/小腿各 0.52，膝取往上前方解
    kneePos(hy, hz, py, pz) {
      const L = 0.52, dy = py - hy, dz = pz - hz;
      const d = clamp(Math.hypot(dy, dz), 0.2, L * 2 - 0.01);
      const a = d / 2, h = Math.sqrt(Math.max(L * L - a * a, 0));
      const uy = dy / (Math.hypot(dy, dz) || 1), uz = dz / (Math.hypot(dy, dz) || 1);
      // 垂直方向取「上前方」（-z 為前）：兩解中 y 較大者
      let ky = hy + uy * a - uz * h, kz = hz + uz * a + uy * h;
      const ky2 = hy + uy * a + uz * h, kz2 = hz + uz * a - uy * h;
      if (ky2 > ky) { ky = ky2; kz = kz2; }
      return [ky, kz];
    }
    draw(R, tint) {
      const q = this.bodyQ(), o = this.bodyPos();
      const at = (v) => o.clone().add(q.rotate(v));
      R.drawObject('dv_body', q, o, 1, tint);
      // 固定翼：只隨載荷微彎，不拍翅
      const flex = this.onGround ? -0.015 : 0.03 + clamp(this.nz - 1, 0, 2) * 0.02 + this.pedalRate * 0.0012;
      for (const sx of [1, -1]) {
        const wq = q.mul(Quat.axisAngle(AZ, sx * flex));
        R.drawObject(sx > 0 ? 'dv_wingR' : 'dv_wingL', wq, at(new Vec3(sx * 0.45, 1.58, -0.95)), 1, tint);
      }
      // 曲柄 + 從動齒盤 + 螺旋槳（齒比連動）
      R.drawObject('dv_crank', q.mul(Quat.axisAngle(AX, this.pedalPh)), at(DV_CRANK), 1, tint);
      R.drawObject('dv_sprocket', q.mul(Quat.axisAngle(AX, this.pedalPh * 2)), at(new Vec3(0.3, 0.72, 3.32)), 1, tint);
      R.drawObject('dv_prop', q.mul(Quat.axisAngle(AZ, this.propPh)), at(DV_PROP), 1, tint);
      // 駕駛員雙腿踩踏板：踏板位置由曲柄相位決定，膝以二連桿解
      for (const sx of [-1, 1]) {
        const ph = this.pedalPh + (sx > 0 ? 0 : Math.PI);
        const py = DV_CRANK.y + Math.cos(ph) * 0.26, pz = DV_CRANK.z + Math.sin(ph) * 0.26;
        const hip = new Vec3(sx * 0.18, DV_HIP_Y, DV_HIP_Z);
        const [ky, kz] = this.kneePos(DV_HIP_Y, DV_HIP_Z, py, pz);
        const knee = new Vec3(sx * 0.24, ky, kz);
        const ang = (dy, dz) => Math.atan2(-dz, -dy);   // 繞 x 軸：把「往下」轉到目標方向
        R.drawObject('dv_thigh', q.mul(Quat.axisAngle(AX, ang(ky - DV_HIP_Y, kz - DV_HIP_Z))), at(hip), 1, tint);
        R.drawObject('dv_shin', q.mul(Quat.axisAngle(AX, ang(py - ky, pz - kz))), at(knee), 1, tint);
      }
    }
    // 螺旋槳旋轉模糊盤（物件階段後以加法低強度繪製，轉速越快越明顯）
    drawFlames(R) {
      if (!this.alive || this.propRate < 6) return;
      const q = this.bodyQ(), o = this.bodyPos();
      const k = clamp((this.propRate - 6) / 22, 0, 1);
      R.drawGlow('dv_prop_disc', q, o.clone().add(q.rotate(DV_PROP.clone().add(new Vec3(0, 0, 0.06)))), 1, 1, 1, [1, 1, 1], 0.25 + k * 0.75);
    }
  }

  class Sleigh extends Flyer {
    constructor(opts) { super('SLEIGH_P', opts); this.dustT = 0; FL.santa.initTeam(this); }
    step(dt, w) {
      super.step(dt, w);
      FL.santa.updateTeam(this, dt, this.vel.len(), this.vel.y, this.onGround, this.alive);
      if (!this.alive || !w || this.onGround) return;
      // 魔法金粉
      this.dustT += dt;
      if (this.dustT > 0.05 && this.fuel > 0) { this.dustT = 0; w.fx.sparkle(this.pos.clone().add(this.bodyQ().rotate(new Vec3(rand(-1, 1), 0.6, rand(1, 4)))), this.vel.clone().scale(0.2)); }
    }
    draw(R, tint) {
      const bob = this.onGround ? 0 : Math.sin(this.time * 2.1) * 0.14;
      const q = this.bodyQ().mul(Quat.axisAngle(AZ, this.onGround ? 0 : Math.sin(this.time * 1.7) * 0.045));
      FL.santa.drawTeam(R, q, this.pos.clone().add(q.up().scale(bob)), this.t.meshScale, [1, 1, 1], this);
    }
    glow(parts) {
      if (!this.alive) return;
      const k = this.t.meshScale;
      parts.push({ p: this.pos.clone().add(this.bodyQ().rotate(new Vec3(-0.72 * k, 1.78 * k, -6.55 * k))), size: 0.3 + Math.sin(this.time * 6) * 0.06, col: [1, 0.1, 0.08, 1], add: true });
    }
  }

  class Saucer extends Flyer {
    constructor(opts) { super('SAUCER', opts); this.spin = 0; }
    bodyQ() { return Quat.fromEuler(this.hdg, this.pitchV * 0.3 - clamp(Math.hypot(this.vel.x, this.vel.z) / 400, 0, 1) * 0.18, this.bank * 0.8); }
    step(dt, w) { super.step(dt, w); this.spin += dt * (1 + this.ctl.throttle * 3); }
    draw(R, tint) { const bob = this.onGround ? 0 : Math.sin(this.time * 1.6) * 0.18; R.drawObject('ufo', this.bodyQ().mul(Quat.axisAngle(AY, this.spin * 0.15)), this.pos.clone().add(new Vec3(0, bob, 0)), 1, tint); }
    glow(parts) {
      if (!this.alive) return;
      const q = this.bodyQ(), t = this.time;
      for (let i = 0; i < 12; i++) {
        const ang = i / 12 * Math.PI * 2 + this.spin;
        const on = (Math.floor(t * 6) + i) % 3 === 0;
        const c = i % 3 === 0 ? [0.4, 1, 0.6, 1] : i % 3 === 1 ? [1, 0.4, 0.9, 1] : [0.5, 0.8, 1, 1];
        parts.push({ p: this.pos.clone().add(q.rotate(new Vec3(Math.cos(ang) * 8.9, -0.05, Math.sin(ang) * 8.9))), size: on ? 1.3 : 0.7, col: c, add: true });
      }
      parts.push({ p: this.pos.clone().add(q.rotate(new Vec3(0, -1.6, 0))), size: 6 + Math.sin(t * 4), col: [0.3, 1, 0.6, 0.5], add: true });
    }
  }

  const MK = FL.geodata.EAGLE;
  class GiantEagle extends Flyer {
    constructor(opts) { super('GEAGLE', opts); this.talonCd = 0; }
    at(q, v) { return this.bodyPos().clone().add(q.rotate(new Vec3(v[0] * EK, v[1] * EK, v[2] * EK))); }
    step(dt, w) {
      super.step(dt, w);
      this.talonCd = Math.max(0, this.talonCd - dt);
      if (!this.alive || !w || this.onGround || this.talonCd > 0 || this.vel.len() < 45) return;
      // 利爪：俯衝掠過敵人
      const hit = (name) => { this.talonCd = 1.5; w.sound('screech', { pos: this.pos.clone() }); w.shake = Math.max(w.shake || 0, 0.3); if (w.player === this) w.msg('利爪命中 ' + name + '！', 'ok', 2.5); };
      for (const a of w.aircraft) {
        if (a === this || !a.alive || a.side === this.side || a.isHero) continue;
        if (a.pos.dist(this.pos) < 25 + a.t.radius * 0.5) {
          const was = a.alive; a.damage(70, '利爪', this.pos.clone(), false);
          w.fx.featherPuff ? w.fx.featherPuff(this.pos.clone(), this.vel) : w.fx.hitSparks(this.pos.clone(), this.vel);
          hit(a.callsign || a.t.name);
          if (was && !a.alive) w.onKill(a, this, '利爪');
          return;
        }
      }
      for (const u of w.groundTargets(this.side)) {
        if (Math.abs(u.pos.x - this.pos.x) > 200 || Math.abs(u.pos.z - this.pos.z) > 200) continue;
        if (u.distTo(this.pos) < 8) {
          if (u.damage(70, '利爪', false, this.pos.clone())) w.onGroundKill(u, this, '利爪');
          w.fx.hitSparks(this.pos.clone(), this.vel);
          hit(u.t.name);
          return;
        }
      }
    }
    pose() {
      if (this.onGround) return { a1: 0.3, a2: 0.35, sw1: 0.9, sw2: 1.7, tw: 0, leg: -0.15 };
      const P = this.wingPose();
      return { a1: P.a1, a2: P.a2, sw1: P.sw1, sw2: P.sw2, tw: P.tw, leg: -1.35 + 0.12 * this.flapAmp * Math.sin(this.flapPh - 1.2) };
    }
    draw(R, tint) {
      const q = this.bodyQ(), P = this.pose();
      R.drawObject('eg_body', q, this.bodyPos(), EK, tint);
      for (const sx of [1, -1]) {
        const a1s = P.a1 - sx * this.turnSm * 0.18 * (0.35 + this.flapAmp), a2s = P.a2 - sx * this.turnSm * 0.24 * (0.35 + this.flapAmp);
        const qa = q.mul(Quat.axisAngle(AY, -sx * P.sw1)).mul(Quat.axisAngle(AZ, sx * a1s)).mul(Quat.axisAngle(AX, P.tw));
        const sh = this.at(q, [sx * MK.sh[0], MK.sh[1], MK.sh[2]]);
        R.drawObject(sx > 0 ? 'eg_armR' : 'eg_armL', qa, sh, EK, tint);
        const el = sh.clone().add(qa.rotate(new Vec3(sx * MK.arm * EK, 0, 0)));
        const qh = qa.mul(Quat.axisAngle(AY, -sx * P.sw2)).mul(Quat.axisAngle(AZ, sx * (a2s - a1s)));
        R.drawObject(sx > 0 ? 'eg_handR' : 'eg_handL', qh, el, EK, tint);
        R.drawObject('eg_leg', q.mul(Quat.axisAngle(AX, P.leg)), this.at(q, [sx * MK.hip[0], MK.hip[1], MK.hip[2]]), EK, tint);
      }
    }
  }

  const CLASSES = { WYVERN: Wyvern, DAVINCI: DaVinci, SLEIGH_P: Sleigh, SAUCER: Saucer, GEAGLE: GiantEagle };
  FL.flyers = { CLASSES, BEAMS, Flyer };
  void DEG;
})(window.FL);
