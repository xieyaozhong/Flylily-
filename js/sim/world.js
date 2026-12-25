'use strict';
/* 世界：管理所有實體、武器結算、反制措施、碰撞與事件 */
(function (FL) {
  const { Vec3, DEG, clamp, rand } = FL;
  const G = 9.80665;
  const TMPV = new Vec3(), TMPD = new Vec3();

  class World {
    constructor(settings) {
      this.settings = Object.assign({ difficulty: 'veteran', gEffects: true, maws: true }, settings || {});
      this.aircraft = [];
      this.ai = new Map();
      this.missiles = [];
      this.bullets = [];
      this.flares = [];
      this.decoys = [];
      this.ground = [];           // 地面 / 海上單位（含 Boss）
      if (FL.terrain.decks) FL.terrain.decks.length = 0;   // 航艦甲板（carrier.js）
      this.bossShots = [];        // Boss 投射物（巨石、水彈）
      this.shake = 0;             // 鏡頭震動（巨人腳步等）
      this.birds = FL.Birds ? new FL.Birds(this) : null;
      this.supply = FL.Supply ? new FL.Supply(this) : null;
      this.fx = new FL.Effects();
      this.time = 0;
      this.messages = [];
      this.soundQ = [];
      this.player = null;
      this.avionics = null;
      this.stats = { kills: 0, groundKills: 0, missiles: 0, missileHits: 0, rounds: 0, gunHits: 0, maxG: 1, flight: 0, landing: null, dodged: 0 };
      // 閃避難度（熱焰彈 / 干擾絲的效果、急轉甩開飛彈的機率）：見 weapons.js 的 DODGE
      this.dodge = FL.DODGE[this.settings.difficulty] || FL.DODGE.veteran;
      this.pTurn = 0; this.pTurnF = 0;
      this.mission = null;
      this.over = null;
      this.weather = FL.weather.WEATHER;
      this.gEffects = this.settings.gEffects;
      this.turb = new Vec3();
      this.fire = FL.fire ? new FL.fire.Field(this) : null;                       // 森林大火（fire.js）
      this.props = FL.wreck && FL.scenery ? new FL.wreck.Props(this) : null;      // 打得壞的基地設施（wreck.js）
    }

    // 爆炸波及場景：基地設施受損、森林起火（hot = 火球之類本來就帶火的）
    onBlast(pos, R, dmg, owner, wname, ground, hot) {
      if (this.props) this.props.blast(pos, R, dmg, owner, wname);
      if (this.fire) { if (hot) this.fire.ignite(pos.x, pos.z, owner, true); else this.fire.blast(pos, R, dmg, owner, ground); }
    }

    msg(text, kind = 'info', dur = 3.5) {
      this.messages.push({ text, kind, t: this.time, dur });
      if (this.messages.length > 6) this.messages.shift();
    }
    sound(name, opts) { this.soundQ.push({ name, opts: opts || {} }); }

    windAt(pos, t) {
      const W = this.weather.wind;
      const k = clamp(1 + pos.y / 2500, 1, 5);
      const w = new Vec3(W.x * k, 0, W.z * k);
      const agl = pos.y - FL.terrain.surface(pos.x, pos.z);
      if (agl < 900) {
        const a = (1 - agl / 900) * 1.8;
        const n = FL.noise.gnoise;
        w.x += n(t * 0.8, pos.x * 0.003, 3) * a;
        w.y += n(t * 1.1, pos.z * 0.003, 5) * a * 0.7;
        w.z += n(t * 0.9, pos.y * 0.01, 7) * a;
      }
      return w;
    }

    addAircraft(ac, skill) {
      this.aircraft.push(ac);
      if (skill) this.ai.set(ac, new FL.AIPilot(ac, skill));
      return ac;
    }
    setPlayer(ac) {
      this.player = ac;
      this._pv = null; this.pTurn = 0; this.pTurnF = 0;
      ac.isPlayer = true;
      if (!this.aircraft.includes(ac)) this.aircraft.push(ac);
      this.avionics = new FL.Avionics(ac, this);
    }

    /* ---------- 武器 ---------- */
    launchMissile(ac, station, target) {
      if (station.fired || !ac.alive) return null;
      station.fired = true;
      const m = new FL.Missile(station.type, ac, target, station.pos);
      if (ac.mslBoost) {   // 機庫升級：飛彈導引
        const L = ac.mslBoost, d = m.d;
        m.d = Object.assign({}, d, { range: d.range * (1 + 0.12 * L), maxG: d.maxG * (1 + 0.1 * L), ccm: Math.min(0.97, (d.ccm || 0) + 0.08 * L) });
      }
      this.missiles.push(m);
      const isIR = m.d.seeker === 'IR';
      if (m.d.dumb) {
        // 無導引：火箭有一點散布；炸彈離架時略微往下推開
        if (m.d.bomb) m.vel.addScaled(ac.q.up(), -3);
        else { const V = m.vel.len(); m.vel.addScaled(ac.q.right(), rand(-0.003, 0.003) * V).addScaled(ac.q.up(), rand(-0.0015, 0.0015) * V); }      // 上下散布小一點：淺角度俯衝時，上下誤差會被拉長成前後好幾十公尺
        if (ac === this.player && m.d.bomb) this.msg('投彈！', 'ok', 1.5);
      } else if (ac === this.player) {
        this.stats.missiles++;
        if (m.d.rocket) this.msg(m.d.name + '發射！' + (target ? '' : '（未鎖定，直射）'), 'ok', 2);
        else if (m.d.arm) this.msg('MAGNUM — ' + m.type + (target ? ' → ' + target.t.tag : '（無鎖定）'), 'ok');
        else this.msg((isIR ? 'FOX 2 — ' : 'FOX 3 — ') + m.type + (target ? '' : '（無鎖定）'), 'ok');
      } else if (target === this.player && !isIR) {
        this.msg('飛彈發射！' + m.type, 'alert', 4);
        this.sound('launchWarn');
      }
      if (m.d.bomb) this.sound('click');                                  // 炸彈離架：只有掛架的喀一聲
      else if (m.d.ripple) { if (this.time - (this.rktSndT || -9) > 0.1) { this.rktSndT = this.time; this.sound('launch', { pos: m.pos.clone(), own: ac === this.player, rocket: true }); } }
      else this.sound('launch', { pos: m.pos.clone(), own: ac === this.player });
      return m;
    }

    // 地面 / 艦艇發射防空飛彈：近乎垂直的升空後轉向目標
    launchSAM(unit, type, target) {
      const st = { pos: unit.t.launch || [0, unit.t.h, 0], fired: false };
      const m = new FL.Missile(type, unit, target, st.pos);
      const to = Vec3.sub(target.pos, m.pos).normalize();
      const dir = to.clone(); dir.y = Math.max(dir.y, 0) + 1.2; dir.normalize();
      m.vel = dir.scale(45);
      m.q = FL.Quat.lookRotation(m.vel.clone().normalize(), new Vec3(0, 1, 0));
      this.missiles.push(m);
      this.fx.launchDust(unit.base.clone().add(new Vec3(0, 1, 0)), unit.t.domain === 'sea');
      this.sound('launch', { pos: m.pos.clone(), own: false });
      if (target === this.player) {
        this.msg((unit.t.domain === 'sea' ? '艦對空飛彈發射！' : '地對空飛彈發射！') + ' ' + type, 'alert', 4);
        this.sound('launchWarn');
      }
      return m;
    }

    dispense(ac, kind) {
      if (!ac.alive) return;
      const back = ac.q.forward().scale(-1);
      const pos = ac.pos.clone().addScaled(back, ac.t.radius * 0.6).addScaled(ac.q.up(), -0.8);
      if (kind === 'flare') {
        if (ac.flares <= 0) return;
        ac.flares--;
        const v = ac.vel.clone().scale(0.92).addScaled(ac.q.up(), -18).addScaled(ac.q.right(), rand(-8, 8));
        const f = { pos, vel: v, t: 0, life: 4.2, alive: true, isFlare: true };
        // 特殊飛行單位：巨鷹灑發熱羽毛、聖誕雪橇丟禮物誘餌
        if (ac.t.cm === 'feather') { f.isFeather = true; f.ph = rand(0, 6); f.life = 5; }
        else if (ac.t.cm === 'gift') { const cols = [[0.85, 0.1, 0.1, 1], [0.1, 0.6, 0.2, 1], [0.2, 0.4, 0.95, 1], [1, 0.8, 0.15, 1]]; f.isGift = true; f.col = cols[Math.floor(Math.random() * cols.length)]; f.life = 6; }
        this.flares.push(f);
        for (const m of this.missiles) {
          if (!m.alive || m.target !== ac || m.d.seeker !== 'IR') continue;
          const ez = ac === this.player ? this.dodge : null;   // 玩家的熱焰彈依難度比較有效；電腦的照舊
          let p = m.dud ? 0.85 : (ez ? ez.flare : 0.5) * (1 - m.d.ccm) * (ac.eng.ab > 0.05 ? (ez ? ez.ab : 0.5) : 1);
          if (m.pos.dist(ac.pos) < (ez ? ez.nearR : 600)) p *= ez ? ez.near : 0.5;
          if (ac.evade) p = Math.min(0.95, p * (1 + ac.evade * 2.5));   // 閃避能力升級：熱焰彈更有效
          if (Math.random() < p) { m.origTarget = ac; m.target = f; if (ez) this.onEvade(m, 'flare'); }
        }
      } else {
        if (ac.chaff <= 0) return;
        ac.chaff--;
        ac.lastChaffT = this.time;
        this.fx.chaff(pos, ac.vel);
        const dcy = { pos, vel: ac.vel.clone().scale(0.15), t: 0, life: 3, alive: true, isChaff: true };
        this.decoys.push(dcy);
        const notch = (from) => {
          const los = Vec3.sub(ac.pos, from).normalize();
          return Math.abs(ac.vel.dot(los)) < 65;
        };
        for (const m of this.missiles) {
          if (!m.alive || m.target !== ac || m.d.seeker !== 'ARH') continue;
          if (m.mode !== 'active' || (m.lastChaffT !== undefined && this.time - m.lastChaffT < 1.0)) continue;
          m.lastChaffT = this.time;
          const k = ac === this.player ? this.dodge.chaff : null;   // 玩家的干擾絲依難度比較有效
          const p = (notch(m.pos) ? (k ? k[0] : 0.42) : (k ? k[1] : 0.06)) * (1 - m.d.ccm) * 2;
          if (Math.random() < p) { m.origTarget = ac; m.target = dcy; if (k) this.onEvade(m, 'chaff'); }
        }
        for (const a of this.aircraft) {
          if (a.side === ac.side || !a.alive || !a.radar || a.radar.target !== ac) continue;
          if (Math.random() < (notch(a.pos) ? 0.55 : 0.08)) {
            a.radar.target = null;
            if (a === this.player) ac.chaffBreak = true;
          }
        }
        // 地面 / 艦艇雷達：干擾絲 + 側向飛行（都卜勒 notch）可中斷鎖定
        for (const u of this.ground) {
          if (!u.alive || !u.radar || u.radar.target !== ac) continue;
          if (Math.random() < (notch(u.pos) ? 0.5 : 0.1)) {
            u.radar.target = null; u.breakT = u.time + rand(2.5, 4.5);
            if (ac === this.player) this.msg('雷達鎖定被干擾', 'ok', 2);
          }
        }
      }
      if (ac === this.player) this.sound('cm');
    }

    // 干擾絲現在丟有沒有用：有主動雷達飛彈正在追（而且不在剛被干擾過的冷卻中），或正被雷達鎖定。
    // 反制鍵靠它決定要不要連干擾絲一起丟——沒有雷達威脅時只丟熱焰彈，按住不放也不會把干擾絲白白灑光。
    // hold：按住連發時，為了「解除雷達鎖定」而丟的干擾絲每 1.5 秒最多一包。
    chaffUseful(ac, hold) {
      for (const m of this.missiles) {
        if (m.alive && m.target === ac && m.d.seeker === 'ARH' && m.mode === 'active' && (m.lastChaffT === undefined || this.time - m.lastChaffT >= 1.0)) return true;
      }
      if (hold && ac.lastChaffT !== undefined && this.time - ac.lastChaffT < 1.5) return false;
      for (const a of this.aircraft) if (a.side !== ac.side && a.alive && a.radar && a.radar.target === ac) return true;
      for (const u of this.ground) if (u.alive && u.radar && u.radar.target === ac) return true;
      return false;
    }

    // 熱焰彈現在丟有沒有用：偵測到的來襲飛彈全是雷達導引的，丟了也是浪費（按住連發時用來省熱焰彈）。
    // 沒開飛彈接近警告（MAWS）就看不到紅外線飛彈，那就一律照丟。
    flareUseless(ac) {
      if (!this.settings.maws) return false;
      let radar = false;
      for (const m of this.missiles) {
        if (!m.alive || m.target !== ac || m.owner === ac) continue;
        if (m.d.seeker === 'ARH') radar = true;
        else if (m.pos.dist(ac.pos) < 8000) return false;
      }
      return radar;
    }

    // 統計：追過玩家、最後沒打中的敵方飛彈算一次成功閃避（每枚只算一次）
    tallyDodge(m) {
      m.tallied = true;
      const pl = this.player;
      if (!pl || !pl.alive || m.dud || m.origTarget !== pl || m.owner === pl) return;
      if (!pl.invulnerable) this.stats.dodged = (this.stats.dodged || 0) + 1;
      // 沒靠誘餌也沒觸發急轉判定，飛彈自己追丟了（目標跑出尋標器視野）：近距離才提示，遠處追丟的不吵玩家
      if (m.mode === 'lost' && m.alive && !m.evadeSaid && m.pos.dist(pl.pos) < 8000) this.onEvade(m, 'lost');
    }

    // 玩家騙走 / 甩開了一枚飛彈：明確告訴玩家哪一招奏效
    onEvade(m, how) {
      if (m.dud) return;   // 教學用的訓練彈由教學流程自己說明
      m.evadeSaid = true;
      const text = how === 'flare' ? '飛彈被熱焰彈騙走了！' : how === 'chaff' ? '飛彈被干擾絲騙走了！' : how === 'turn' ? '急轉甩開了飛彈！' : '飛彈追丟了！';
      if (this._evText === text && this.time - this._evT < 0.4) return;   // 一顆誘餌同時騙走兩枚：訊息只說一次
      this._evText = text; this._evT = this.time;
      this.msg(text, 'ok', how === 'turn' ? 3 : 2.5);
      if (how === 'turn') this.sound('whoosh');
    }
    onReacquire(m) {
      if (m.dud || !m.target || m.target !== this.player) return;
      this.msg('飛彈又追上來了！', 'alert', 2.5);
    }

    // 聖誕老人的禮物：同時是熱焰彈與干擾絲（魔法）
    dispenseGift(ac) {
      const cols = [[0.85, 0.12, 0.1, 1], [0.12, 0.6, 0.22, 1], [0.95, 0.75, 0.15, 1], [0.25, 0.45, 0.95, 1]];
      const pos = ac.toWorld([0, 1.4, 3.4]);
      const v = ac.vel.clone().scale(0.5).add(new Vec3(rand(-6, 6), rand(2, 6), rand(-6, 6)));
      const f = { pos, vel: v, t: 0, life: 6, alive: true, isFlare: true, isChaff: false, isGift: true, col: cols[Math.floor(Math.random() * cols.length)] };
      this.flares.push(f);
      for (const m of this.missiles) {
        if (!m.alive || m.target !== ac) continue;
        if (Math.random() < (m.d.seeker === 'IR' ? 0.26 : 0.2)) { m.origTarget = ac; m.target = f; }
      }
      this.sound('bells', { pos: pos.clone() });
    }

    irAcqRange(shooter, tgt, maxR) {
      const toS = Vec3.sub(shooter.pos, tgt.pos).normalize();
      const tail = tgt.q.forward().scale(-1);
      const c = (toS.dot(tail) + 1) / 2;
      const aspect = 0.42 + 0.58 * Math.pow(c, 1.5);
      const heat = tgt.eng.ab > 0.05 ? 1.5 : (tgt.eng.core > 0.8 ? 1.0 : 0.75);
      return Math.min(maxR, 11000 * aspect * heat * tgt.t.irSig);
    }

    findSeekerTarget(m) {
      const fwd = m.vel.clone().normalize();
      let best = null, bd = Infinity;
      // 尋標器不認敵我：沒鎖定就射出去的飛彈，會咬上視野裡最近的目標——不管是哪一邊的
      if (m.d.seeker === 'EO') {
        for (const u of this.ground) {
          if (!u.alive || u === m.owner || u.hidden) continue;
          const los = Vec3.sub(u.pos, m.pos), R = los.len();
          if (R > m.d.range || FL.angleBetween(los, fwd) > 8 * DEG) continue;
          if (R < bd) { bd = R; best = u; }
        }
        return best;
      }
      for (const a of this.aircraft) {
        if (!a.alive || a === m.owner || a.crashed || a.hidden || this.neutral(a, m.owner)) continue;
        const los = Vec3.sub(a.pos, m.pos);
        const R = los.len();
        const ang = FL.angleBetween(los, fwd);
        if (m.d.seeker === 'IR') {
          if (ang > 20 * DEG || R > this.irAcqRange(m.owner, a, m.d.range)) continue;
        } else if (ang > 22 * DEG || R > m.d.active) continue;
        if (R < bd) { bd = R; best = a; }
      }
      return best;
    }

    // 不會被流彈咬上的中立單位（彩蛋、打不壞的加油機…）：對方陣營本來就能鎖定的不算
    neutral(a, by) { return !!(a.invulnerable || a.isHero || (a.easter && !(by && by.side !== a.side && (a.isUFO || a.isSanta)))); }

    // Boss 不會被自己那一邊的飛彈炸傷（擋得住，但打不痛）——免得最終 Boss 被敵軍的流彈收掉、功勞不算你的
    bossKin(a, by) { return !!(a.isBoss && by && by !== this.player && by.side === a.side); }

    // 追蹤途中被「吸走」：另一架飛機剛好擋在飛彈和目標之間（視線幾乎重疊、而且比較近），
    // 尋標器分不出敵我，有機會改咬它。抗干擾能力好的新型飛彈比較不會認錯。
    seekerCapture(m, dt) {
      const T = m.target;
      if (!T || T.isGround || T.isFlare || T.isChaff || m.dud || m.t < 0.8) return;
      m.capT = (m.capT || 0) - dt;
      if (m.capT > 0) return;
      m.capT = 0.1;
      const ir = m.d.seeker === 'IR', cone = (ir ? 4 : 3) * DEG;
      const lx = T.pos.x - m.pos.x, ly = T.pos.y - m.pos.y, lz = T.pos.z - m.pos.z, RT = Math.hypot(lx, ly, lz);
      if (RT < 200) return;                                   // 末段已經咬死，不會再換目標
      let best = null, ba = cone;
      for (const a of this.aircraft) {
        if (a === T || a === m.owner || !a.alive || a.crashed || a.hidden || this.neutral(a)) continue;
        const dx = a.pos.x - m.pos.x, dy = a.pos.y - m.pos.y, dz = a.pos.z - m.pos.z, R = Math.hypot(dx, dy, dz);
        if (R > RT - 60 || R < 80) continue;
        const ang = Math.acos(clamp((dx * lx + dy * ly + dz * lz) / (R * RT), -1, 1));
        if (ang >= ba) continue;
        if (ir && R > this.irAcqRange(m, a, m.d.range)) continue;
        ba = ang; best = a;
      }
      if (!best) return;
      const rate = (ir ? 1.5 : 0.9) * (1 - 0.6 * (m.d.ccm || 0)) * (1 - ba / cone);
      if (Math.random() > rate * 0.1) return;
      this.onStray(m, T, best, 'capture');
      m.target = best; m.origTarget = best;
      m.known = { pos: best.pos.clone(), vel: best.vel.clone() };
    }

    // 誘餌燒完、或目標已經被打掉：尋標視野裡最近的另一架飛機（不管哪一邊）可能被它咬上。
    // orig 是原本的目標——它已經照難度擲過「重新捕獲」的骰子，這裡不會再給第二次機會。
    findStray(m, old, orig) {
      if (m.d.seeker === 'EO' || m.dud || (m.strays || 0) >= 2 || !(old && (old.isFlare || old.isChaff || old.t))) return null;
      if (old.isGround || Math.random() > 0.5) return null;
      const fwd = m.vel.clone().normalize(), ir = m.d.seeker === 'IR';
      let best = null, bd = Infinity;
      for (const a of this.aircraft) {
        if (a === old || a === orig || a === m.owner || !a.alive || a.crashed || a.hidden || this.neutral(a)) continue;
        const los = Vec3.sub(a.pos, m.pos), R = los.len(), ang = FL.angleBetween(los, fwd);
        if (ir) { if (ang > 20 * DEG || R > this.irAcqRange(m, a, m.d.range)) continue; }
        else if (ang > 22 * DEG || R > m.d.active) continue;
        if (R < bd) { bd = R; best = a; }
      }
      if (best) { m.strays = (m.strays || 0) + 1; this.onStray(m, old, best, 'stray'); }
      return best;
    }

    // 飛彈換了目標：和玩家有關的才說
    onStray(m, from, to, how) {
      const P = this.player;
      this.stats.strays = (this.stats.strays || 0) + 1;
      if (!P) return;
      const friend = (a) => a && a.side === P.side && a !== P;
      if (from === P) {
        // 追你的飛彈被別人吸走：算一次閃避
        if (!m.tallied) this.tallyDodge(m);
        m.evadeSaid = true;
        if (this.time - (this.strayMsgT || -9) > 2.5) { this.strayMsgT = this.time; this.msg('追你的飛彈被 ' + to.callsign + ' 吸走了！', 'ok', 3); }      // 同時好幾枚只說一次
      } else if (to === P) {
        this.msg((m.owner && m.owner.side === P.side ? '友軍' : '敵方') + '流彈轉向你！' + m.type, 'alert', 4);
        this.sound('launchWarn');
      } else if (m.owner === P) {
        if (friend(to)) { this.msg('⚠ 你的 ' + m.type + ' 咬上了友軍 ' + to.callsign + '！', 'alert', 5); this.sound('launchWarn'); }
        else this.msg(m.type + ' 改追 ' + to.callsign, 'dim', 2.5);
      }
      void how;
    }

    // 近炸引信不認敵我：這一步的飛行路徑有沒有擦過「目標以外」的飛機。回傳引爆位置
    fuzeOther(m, prev, dt) {
      const T = m.target, p = m.pos, pl = this.player, R0 = m.d.fuse * 0.7;
      for (const a of this.aircraft) {
        if (a === T || !a.alive || a.crashed || a.hidden || (a === m.owner && m.t < 2.5)) continue;
        if (a === pl && m.firstTarget === pl) continue;       // 你已經騙走 / 甩開的飛彈，不會因為從旁邊擦過又炸到你（閃避難度不變）
        const dx = a.pos.x - p.x, dy = a.pos.y - p.y, dz = a.pos.z - p.z, far = (a.hitR || 60) + 400;
        if (Math.abs(dx) > far || Math.abs(dy) > far || Math.abs(dz) > far) continue;
        if (a.distTo) {
          TMPV.copy(prev).add(p).scale(0.5);
          if (Math.min(a.distTo(prev), a.distTo(TMPV), a.distTo(p)) < m.d.fuse * 0.5) return p.clone();
          continue;
        }
        // 相對運動的最接近點（這一步之內）
        const rx = a.pos.x - prev.x, ry = a.pos.y - prev.y, rz = a.pos.z - prev.z;
        const vx = a.vel.x - m.vel.x, vy = a.vel.y - m.vel.y, vz = a.vel.z - m.vel.z;
        const tt = clamp(-(rx * vx + ry * vy + rz * vz) / Math.max(vx * vx + vy * vy + vz * vz, 1e-6), 0, dt);
        const cx = rx + vx * tt, cy = ry + vy * tt, cz = rz + vz * tt;
        if (Math.hypot(cx, cy, cz) - a.t.radius * 0.25 < R0) return new Vec3(a.pos.x - cx, a.pos.y - cy, a.pos.z - cz);
      }
      return null;
    }

    // 無導引武器的碰撞：這一步的飛行路徑有沒有穿過車輛、船艦或飛機（不分敵我；只有發射的人自己不算）
    dumbHit(m, prev) {
      const p = m.pos;
      for (const u of this.ground) {
        if (!u.alive || u === m.owner || (m.owner && m.t < 1.2 && u.side === m.owner.side && m.owner.onGround)) continue;
        const R = (u.t.len || 20) * 0.5 + 60;
        if (Math.abs(u.pos.x - p.x) > R || Math.abs(u.pos.z - p.z) > R || Math.abs(u.pos.y - p.y) > R + 40) continue;
        // 近炸：從目標上方擦過 2.5 公尺內就引爆（淺角度俯衝時，瞄得稍微遠一點也炸得到）
        const L = prev.dist(p), n = Math.max(2, Math.ceil(L / 2));
        for (let i = 0; i <= n; i++) { TMPV.copy(prev).addScaled(TMPD.copy(p).sub(prev), i / n); if (u.distTo(TMPV) <= 2.5) return TMPV.clone(); }
      }
      for (const a of this.aircraft) {
        if (!a.alive || a === m.owner) continue;
        if (Math.abs(a.pos.x - p.x) > 400 || Math.abs(a.pos.z - p.z) > 400 || Math.abs(a.pos.y - p.y) > 400) continue;
        const h = a.segHit ? a.segHit(prev, p) : FL.weapons.segSphere(prev, p, a.pos, a.t.radius * 0.6);
        if (h) return h;
      }
      return null;
    }
    onPitbull(m) {
      if (m.owner === this.player) this.msg('PITBULL — ' + m.type + ' 主動導引', 'dim', 2.5);
      if (m.target === this.player) {
        // 電戰莢艙：雷達飛彈開主動尋標的那一刻，有機會直接被干擾到失去目標
        if (this.player.ecm && !m.dud && Math.random() < this.player.ecm) { m.mode = 'lost'; m.target = null; m.evadeSaid = true; this.msg('電戰莢艙干擾成功：飛彈失去目標', 'ok', 3); return; }
        this.msg('飛彈主動鎖定！', 'alert', 3); this.sound('launchWarn');
      }
    }

    onMissileDetonate(m, dist, ground) {
      const bl = m.d.blast || 0;     // 火箭 / 炸彈的爆炸規模
      if (ground) {
        const h = FL.terrain.height(m.pos.x, m.pos.z);
        if (h < 0) this.fx.waterSplash(m.pos); else this.fx.groundImpact(m.pos, bl ? bl * 0.9 : 0.4);
        if (bl) { this.fx.explosion(m.pos.clone().add(new Vec3(0, 2 + bl * 3, 0)), null, bl); if (bl > 1 && this.player && m.pos.dist(this.player.pos) < 1500) this.shake = Math.max(this.shake || 0, 0.35); }
      } else this.fx.explosion(m.pos, m.vel.clone().scale(0.15), bl ? Math.max(0.55, bl) : 0.55);
      if (m.d.gift) this.fx.confetti(m.pos, m.vel);
      this.sound('boom', { pos: m.pos.clone(), size: bl ? 0.5 + bl * 0.7 : 0.6 });
      if (m.dud) { if (m.target === this.player) this.msg('訓練飛彈引爆（無傷害）', 'dim', 2.5); return; }
      if (m.beaten) return;   // 被急轉甩開後的自毀：不造成傷害
      const pl = this.player, hp0 = pl ? pl.hp : 0;
      if (this.birds) this.birds.blast(m.pos, m.d.lethal * 1.5, m.owner === this.player);
      this.onBlast(m.pos, m.d.lethal, m.d.dmg, m.owner, m.d.rocket || m.d.dumb ? m.d.name : m.type, ground, !!m.d.fireball && (ground || m.pos.y - FL.terrain.surface(m.pos.x, m.pos.z) < 30));
      // 這枚飛彈原本是射向玩家的：之後不管炸到誰，都算玩家「借刀殺人」
      this._bait = !!(pl && m.firstTarget === pl && m.owner !== pl);
      try { this.blastDamage(m, dist, pl, hp0); } finally { this._bait = false; }
    }
    blastDamage(m, dist, pl, hp0) {
      let hitAny = false;
      const dumb = m.d.dumb, wname = m.d.rocket || dumb ? m.d.name : m.type;
      for (const u of this.ground) {
        if (!u.alive || (u === m.owner && m.t < 3)) continue;
        const d = u.distTo(m.pos);
        if (d > m.d.lethal) continue;
        let dmg = d < 2 ? m.d.dmg : m.d.dmg * (1 - (d - 2) / (m.d.lethal - 2)) * 0.85 + 10;
        // 小彈頭（火箭）：打卡車、防空砲、小艇很有效，打大船的厚鋼板效果差（介於飛彈和機砲之間）
        if (m.d.light && u.t.armor > 0 && u.t.gunArmor > 0) dmg *= Math.sqrt(u.t.armor / u.t.gunArmor);
        hitAny = true;
        this.noteFF(m.owner, u, wname);
        if (u.damage(dmg, m.type, false, m.pos)) this.onGroundKill(u, m.owner, wname);
        else if (m.owner === this.player && u.side !== this.player.side && !u.isBoss && (!m.d.ripple || this.time - (this.rktMsgT || -9) > 1.2)) { this.rktMsgT = this.time; this.msg(wname + ' 命中 ' + u.t.tag + '（受損 ' + Math.round((1 - u.hp / u.t.hp) * 100) + '%）', 'ok', 3); }
      }
      if (dumb) {
        // 無導引武器也炸得到飛機（低飛的直升機、停在地面的飛機…）——不分敵我，只有投彈的人自己不算
        for (const a of this.aircraft) {
          if (!a.alive || a === m.owner || (a.isUFO && a.shield > 0) || this.bossKin(a, m.owner)) continue;
          const d = a.distTo ? a.distTo(m.pos) : Math.max(0, a.pos.dist(m.pos) - a.t.radius * 0.6);
          if (d > m.d.lethal) continue;
          const wasAlive = a.alive;
          a.damage(d < 3 ? m.d.dmg : m.d.dmg * (1 - (d - 3) / Math.max(m.d.lethal - 3, 1)) * 0.85 + 8, m.type, m.pos);
          hitAny = true;
          this.noteFF(m.owner, a, wname);
          if (wasAlive && !a.alive) this.onKill(a, m.owner, wname);
        }
        if (m.owner === this.player && hitAny) this.stats.dumbHits = (this.stats.dumbHits || 0) + 1;
        return;
      }
      if ((m.target && m.target.isGround) || m.d.ag) {
        if (m.owner === this.player && !m.d.dumb) {
          if (hitAny) this.stats.missileHits++;
          else if (m.target) this.msg(m.type + ' 未命中', 'dim', 2);
        }
        return;
      }
      for (const a of this.aircraft) {
        if (!a.alive) continue;
        const d = a === m.target ? dist : a.distTo ? a.distTo(m.pos) : a.pos.dist(m.pos);
        if (d > m.d.lethal) continue;
        if (a === m.owner && m.t < 2) continue;
        if (this.bossKin(a, m.owner)) continue;
        if (a.isUFO && a.shield > 0) {
          a.shield = 0;
          this.fx.shieldHit(m.pos, a.vel);
          if (m.owner === this.player) this.msg(m.type + ' 打在 UFO 的護盾上——護盾閃爍後消失了！', 'warn', 4);
          continue;
        }
        const dmg = d < 6 ? m.d.dmg : m.d.dmg * (1 - (d - 6) / (m.d.lethal - 6)) * 0.9 + 15;
        const wasAlive = a.alive;
        a.damage(dmg, m.type, m.pos);
        hitAny = true;
        this.noteFF(m.owner, a, m.type);
        if (wasAlive && !a.alive) this.onKill(a, m.owner, m.d.rocket ? m.d.name : m.type);
        else if (a === this.player) this.msg('機體受損！', 'alert');
      }
      if (!m.tallied && pl && pl.hp >= hp0) this.tallyDodge(m);   // 在誘餌旁引爆、或純粹沒追上
      if (m.owner === this.player) {
        if (hitAny) this.stats.missileHits++;
        else if (m.target && !m.target.isFlare && !m.target.isChaff) this.msg(m.type + ' 未命中', 'dim', 2);
        else if (m.target && m.target.isGift) this.msg(m.type + ' 被禮物騙走了！聖誕老人的魔法……試試機砲', 'warn', 4);
        else if (m.target) this.msg(m.type + ' 被誘餌欺騙', 'dim', 2);
      }
    }

    // 自己人打到自己人（不是擊毀）：和玩家有關的才提醒，而且不洗版
    noteFF(by, v, weapon) {
      const P = this.player;
      if (!P || !by || by === v || by.side !== v.side || by.isBoss || by.isMonster || this.neutral(v) || v.isKamikaze) return;
      if (by !== P && v !== P) return;
      if (this.time - (this.ffMsgT || -9) < 3) return;
      this.ffMsgT = this.time;
      if (by === P) { this.stats.ffHits = (this.stats.ffHits || 0) + 1; this.msg('⚠ 你打到友軍 ' + (v.callsign || v.t.tag) + ' 了！停火！', 'alert', 3.5); }
      else this.msg('⚠ 被友軍 ' + (by.callsign || by.t.tag) + ' 的 ' + weapon + ' 誤擊！', 'alert', 3.5);
    }
    // 擊毀的是不是自己人？回傳 'mine'（玩家打掉友軍）、'red'（敵人打掉敵人）、'blue'（友軍打掉友軍）或 null
    ffKill(victim, killer, weapon) {
      const P = this.player;
      if (!P || !killer || killer === victim || victim.isKamikaze) return null;
      const S = this.stats, vn = victim.callsign || victim.t.name, kn = (killer.isGround && !killer.isBoss && killer.t && killer.t.name) || killer.callsign || (killer.t && killer.t.tag) || '';      // 地面單位用全名（「SA-8 黃蜂防空飛彈車 的 SA-8」）
      if (killer.isBoss || killer.isMonster || victim.isBoss) {
        // Boss 六親不認：牠打下別的飛機（不管哪一邊）也報一聲
        if (!(killer.isBoss || killer.isMonster) || victim === P || victim.isBoss || victim.isGround) return null;
        this.msg(kn + ' 的 ' + weapon + ' 打下了 ' + vn + '！', victim.side === P.side ? 'warn' : 'ok', 5);
        return 'boss';
      }
      if (!killer.side || killer.side !== victim.side) return null;
      if (killer === P) {
        S.ffKills = (S.ffKills || 0) + 1;
        this.msg('誤擊！你' + (victim.isGround ? (victim.t.domain === 'sea' ? '擊沉' : '摧毀') : '擊落') + '了友軍 ' + vn + '（' + weapon + '）', 'alert', 7);
        this.sound('launchWarn');
        return 'mine';
      }
      if (victim === P) { this.msg('你被友軍 ' + kn + ' 的 ' + weapon + ' 誤擊擊落', 'alert', 7); return 'blue'; }
      if (victim.side !== P.side) {
        S.redFF = (S.redFF || 0) + 1;
        if (this._bait) { S.baitKills = (S.baitKills || 0) + 1; victim.baited = true; }
        this.msg('敵軍誤擊！' + kn + ' 的 ' + weapon + ' 打' + (victim.isGround ? '壞' : '下') + '了自己人 ' + vn + (this._bait ? '——借刀殺人！' : ''), 'ok', 6);
        if (this._bait) this.sound('splash');
        return 'red';
      }
      S.blueFF = (S.blueFF || 0) + 1;
      this.msg('友軍誤擊：' + kn + ' 的 ' + weapon + ' 打' + (victim.isGround ? '壞' : '下') + '了自己人 ' + vn, 'warn', 6);
      return 'blue';
    }

    onKill(victim, killer, weapon) {
      victim.killer = killer;
      if (victim.isDragon) {
        this.fx.explosion(victim.pos, victim.vel.clone().scale(0.3), 2.5);
        for (let i = 0; i < 6; i++) this.fx.explosion(victim.pos.clone().add(new Vec3(rand(-60, 60), rand(-20, 20), rand(-60, 60))), null, 1.2);
        this.sound('roar', { pos: victim.pos.clone() }); this.sound('boom', { pos: victim.pos.clone(), size: 1.5 });
        this.shake = Math.max(this.shake || 0, 1.6);
        if (killer === this.player) { this.stats.kills++; this.stats.dragon = (this.stats.dragon || 0) + 1; }
        this.msg('尼格霍格發出最後的咆哮，從空中墜落！（' + weapon + '）', 'ok', 7);
        return;
      }
      if (victim.isEagle) {
        this.fx.featherBurst(victim.pos, victim.vel, 60);
        this.fx.explosion(victim.pos, victim.vel.clone().scale(0.3), 0.5);
        this.sound('screech', { pos: victim.pos.clone() });
        this.sound('boom', { pos: victim.pos.clone(), size: 0.8 });
        this.shake = Math.max(this.shake || 0, 0.8);
        if (killer === this.player) {
          this.stats.kills++; this.stats.eagle = (this.stats.eagle || 0) + 1;
          this.msg('巨鷹王被擊落了！漫天羽毛緩緩飄落……（' + weapon + '）', 'ok', 7);
          this.sound('splash');
        } else this.msg('巨鷹王墜落了！', 'ok', 5);
        return;
      }
      if (victim.isUFO) {
        this.fx.alienBlast(victim.pos, victim.vel);
        this.sound('boom', { pos: victim.pos.clone(), size: 1.0 });
        if (killer === this.player) {
          this.stats.kills++; this.stats.ufo = true;
          this.msg('你擊落了一架 UFO！希望外星人不會回來報仇……', 'ok', 7);
          this.sound('splash');
        }
        return;
      }
      if (victim.isSanta) {
        this.fx.confetti(victim.pos, victim.vel);
        for (let i = 0; i < 6; i++) this.dispenseGift(victim);
        this.sound('bells', { pos: victim.pos.clone() });
        this.sound('boom', { pos: victim.pos.clone(), size: 0.5 });
        if (killer === this.player) {
          this.stats.kills++; this.stats.santa = true;
          this.msg('你擊落了聖誕老人！今年的禮物要延期了……（' + weapon + '）', 'ok', 7);
          this.sound('splash');
        }
        return;
      }
      this.fx.explosion(victim.pos, victim.vel.clone().scale(0.5), 1.0);
      this.sound('boom', { pos: victim.pos.clone(), size: 1.2 });
      if (this.ffKill(victim, killer, weapon)) return;
      if (killer === this.player) {
        // 巡弋飛彈、自殺無人機數量多又好打：另外計數，不算進「擊落敵機」
        if (victim.isKamikaze) this.stats.minor = (this.stats.minor || 0) + 1; else this.stats.kills++;
        if (!victim.isKamikaze && killer.t && killer.t.gun && weapon === killer.t.gun.name) this.stats.gunKills = (this.stats.gunKills || 0) + 1;      // 生涯統計：機砲擊落
        this.msg((victim.isKamikaze ? '攔截 ' : 'SPLASH！擊落 ') + victim.callsign + '（' + weapon + '）', 'ok', 4);
        this.sound('splash');
      }
      if (victim === this.player) this.msg('你被 ' + (killer ? killer.callsign : '') + ' 擊落', 'alert', 6);
    }

    onGroundKill(u, killer, weapon) {
      u.killer = killer;
      if (u.isBoss) {
        this.fx.explosion(u.pos, null, 2.5);
        this.sound('roar', { pos: u.pos.clone() });
        this.sound('boom', { pos: u.pos.clone(), size: 3 });
        if (killer === this.player) { this.stats.kills++; this.stats.groundKills++; this.stats.bosses = (this.stats.bosses || 0) + 1; this.msg('擊敗 ' + u.t.name + '！（' + weapon + '）', 'ok', 5); this.sound('splash'); }
        return;
      }
      const sea = u.t.domain === 'sea';
      if (sea) { this.fx.explosion(u.pos, null, u.t.len > 60 ? 1.6 : 1.1); this.fx.waterSplash(u.pos); }
      else this.fx.groundImpact(u.pos, u.t.mesh === 'g_truck' ? 0.8 : 1.0);
      this.sound('boom', { pos: u.pos.clone(), size: sea ? 1.6 : 1.1 });
      if (this.ffKill(u, killer, weapon)) return;
      if (killer === this.player) {
        const S = this.stats, M = FL.MISSILES;
        S.kills++; S.groundKills++;
        // 生涯統計：用什麼打掉的
        if (killer.t && killer.t.gun && weapon === killer.t.gun.name) S.strafeKills = (S.strafeKills || 0) + 1;
        else if (weapon === 'AGM-88') S.harmKills = (S.harmKills || 0) + 1;
        else if (weapon === M.HYDRA.name || weapon === M['MK-82'].name) S.dumbKills = (S.dumbKills || 0) + 1;
        if (u.typeKey === 'CVR') S.cvrKills = (S.cvrKills || 0) + 1;
        this.msg((sea ? '擊沉 ' : '摧毀 ') + u.t.name + '（' + weapon + '）', 'ok', 4);
        this.sound('splash');
      }
    }
    groundTargets(side) { return this.ground.filter(u => u.alive && u.side !== side && !u.hidden); }

    updateGun(ac, dt) {
      const g = ac.t.gun;
      ac.gunSpin = ac.gunSpin || 0;
      if (ac.trigger && ac.gunRounds > 0 && ac.alive && (!ac.onGround || ac.isJetpack)) {
        ac.gunSpin = Math.min(1, ac.gunSpin + dt * 3.5);
        ac.gunAcc = (ac.gunAcc || 0) + g.rate * ac.gunSpin * dt;
        const fwd = ac.gunDir || ac.q.forward(), up = ac.q.up(), right = ac.q.right();   // gunDir：噴射背包衝鋒槍的自動瞄準
        while (ac.gunAcc >= 1 && ac.gunRounds > 0) {
          ac.gunAcc -= 1;
          ac.gunRounds--;
          ac.gunCount = (ac.gunCount || 0) + 1;
          const dir = fwd.clone().addScaled(up, rand(-1, 1) * g.disp).addScaled(right, rand(-1, 1) * g.disp).normalize();
          const pos = ac.toWorld(g.pos).addScaled(ac.vel, rand(0, dt));
          this.bullets.push({ pos, prev: pos.clone(), vel: ac.vel.clone().addScaled(dir, g.mv), t: 0, owner: ac, dmg: g.dmg,
            tracer: g.tracerAll || ac.gunCount % 5 === 0, cal30: g.mv < 900, snow: !!g.snow, life: g.snow ? 2.2 : undefined });
          if (ac === this.player) this.stats.rounds++;
        }
        ac.firing = true;
      } else {
        ac.gunSpin = Math.max(0, ac.gunSpin - dt * 2);
        ac.firing = false;
      }
    }

    /* ---------- 光束武器：電漿雷射砲 / 外星雷射 / 火焰吐息 ---------- */
    updateBeam(ac, dt) {
      const cfg = ac.beams[ac.beamType] || ac.beams[Object.keys(ac.beams)[0]];
      ac.beamFiring = false;
      if (!cfg) return;
      const firing = ac.beamOn && ac.alive && !ac.beamLock && ac.energy > 0;
      if (!firing) {
        ac.beamIdle = (ac.beamIdle || 0) + dt;
        if (ac.beamIdle > cfg.delay) ac.energy = Math.min(100, ac.energy + cfg.regen * dt);
        if (ac.beamLock && ac.energy >= 35) { ac.beamLock = false; if (ac === this.player) this.msg(cfg.name + '能量回充完畢', 'dim', 2); }
        ac.beamVis = null;
        return;
      }
      ac.beamIdle = 0;
      ac.energy = Math.max(0, ac.energy - cfg.use * dt);
      if (ac.energy <= 0) { ac.beamLock = true; if (ac === this.player) { this.msg(cfg.kind === 'breath' ? '喘口氣！火焰要等一下才能再噴' : cfg.name + '過熱！等能量回充到 35%', 'warn', 2.5); this.sound('unlock'); } }
      ac.beamFiring = true;
      const from = ac.toWorld(cfg.pos), fwd = ac.q.forward();
      // 自動對準：準星附近最近的敵人
      let dir = fwd, best = null, ba = cfg.assist;
      const hostile = (a) => a !== ac && a.alive && a.side !== ac.side && !a.isHero && !(a.easter && !a.isUFO && !a.isSanta);
      for (const a of this.aircraft) {
        if (!hostile(a)) continue;
        const los = Vec3.sub(a.pos, from), R = los.len();
        if (R > cfg.range) continue;
        const ang = FL.angleBetween(los, fwd);
        if (ang < ba) { ba = ang; best = a; }
      }
      for (const u of this.groundTargets(ac.side)) {
        const los = Vec3.sub(u.pos, from), R = los.len();
        if (R > cfg.range) continue;
        const ang = FL.angleBetween(los, fwd);
        if (ang < ba) { ba = ang; best = u; }
      }
      if (best) dir = Vec3.sub(best.pos, from).normalize();
      // 光束長度：地形
      let len = cfg.range;
      for (let d = 20; d < len; d += 20) {
        const p = from.clone().addScaled(dir, d);
        if (p.y < FL.terrain.surface(p.x, p.z)) { len = Math.max(0, d - 10); break; }
      }
      const end = () => from.clone().addScaled(dir, len);
      let hitA = null, hitU = null, hitP = null;
      const wide = cfg.kind === 'breath' ? cfg.width : cfg.width + 1;
      for (const a of this.aircraft) {
        if (a === ac || a.crashed || !a.alive || a.hidden) continue;      // 光束 / 火焰不認敵我：擋在路上的都會被掃到
        const rel = Vec3.sub(a.pos, from), tc = rel.dot(dir);
        if (tc < 0 || tc > len + 60) continue;
        const r = (a.t.radius || 6) * 0.7 + wide * (cfg.kind === 'breath' ? tc / cfg.range : 1);
        let h = null;
        if (a.segHit) { const R0 = Math.max(0, tc - 80), R1 = Math.min(len, tc + 80); h = a.segHit(from.clone().addScaled(dir, R0), from.clone().addScaled(dir, R1)); }
        else if (rel.clone().addScaled(dir, -tc).len() < r) h = from.clone().addScaled(dir, Math.max(0, tc - (a.t.radius || 6) * 0.5));
        if (h) { const d = h.dist(from); if (d <= len) { len = d; hitA = a; hitU = null; hitP = h; } }
      }
      for (const u of this.ground) {
        if (!u.alive || u.hidden || (u.side === ac.side && (ac.onGround || (u.t.len || 0) > 100 && u.distTo(from) < 30))) continue;      // 停在自家甲板上不會燒到腳下的船
        const rel = Vec3.sub(u.pos, from), tc = rel.dot(dir), R = (u.t.len || 20) / 2 + 40;
        if (tc < -R || tc > len + R) continue;
        if (rel.clone().addScaled(dir, -tc).len() > R + (cfg.kind === 'breath' ? wide : 0)) continue;
        const h = u.segHit(from.clone().addScaled(dir, Math.max(0, tc - R)), from.clone().addScaled(dir, Math.min(len, tc + R)));
        if (h) { const d = h.dist(from); if (d <= len) { len = d; hitU = u; hitA = null; hitP = h; } }
      }
      let hitProp = null;
      if (this.props) { const pr = this.props.segHit(from, end()); if (pr) { const d = pr.hitAt.dist(from); if (d <= len) { len = d; hitProp = pr; hitA = hitU = null; hitP = pr.hitAt; } } }
      if (!hitP && this.birds && this.birds.flocks.length) {
        const bd = this.birds.hitTest(from, end());
        if (bd) this.birds.kill(bd, ac === this.player, 'gun');
      }
      const dmg = cfg.dps * dt;
      ac.beamFx = (ac.beamFx || 0) + dt;
      const spark = ac.beamFx > 0.06;
      if (spark) ac.beamFx = 0;
      if (hitA) {
        if (hitA.isUFO && hitA.shield > 0) {
          hitA.shieldAcc = (hitA.shieldAcc || 0) + dt;
          if (hitA.shieldAcc > 0.15) { hitA.shieldAcc = 0; hitA.shield--; if (hitA.shield <= 0 && ac === this.player) this.msg('UFO 護盾崩潰！繼續照射！', 'ok', 3); }
          if (spark) this.fx.shieldHit(hitP, hitA.vel);
        } else {
          const was = hitA.alive;
          hitA.damage(dmg, cfg.name, hitP, false);
          this.noteFF(ac, hitA, cfg.name);
          if (spark) { if (cfg.kind === 'breath') this.fx.burning(hitP, hitA.vel, false); else this.fx.hitSparks(hitP, hitA.vel); }
          if (was && !hitA.alive) this.onKill(hitA, ac, cfg.name);
        }
        if (ac === this.player && spark) { this.stats.beamHits = (this.stats.beamHits || 0) + 1; }
      } else if (hitU) {
        this.noteFF(ac, hitU, cfg.name);
        if (hitU.damage(dmg, cfg.name, false, hitP)) this.onGroundKill(hitU, ac, cfg.name);
        if (spark) { if (cfg.kind === 'breath') this.fx.burning(hitP, new Vec3(), false); else this.fx.hitSparks(hitP, new Vec3()); }
      } else if (hitProp) {
        this.props.hurt(hitProp, dmg * (cfg.kind === 'breath' ? 1.6 : 1), ac, cfg.name);
        if (spark) { if (cfg.kind === 'breath') this.fx.burning(hitP, new Vec3(), false); else this.fx.hitSparks(hitP, new Vec3()); }
      } else if (len < cfg.range - 5) {
        const p = end();
        if (spark) { if (FL.terrain.height(p.x, p.z) < 0) this.fx.waterSplash(p); else this.fx.dust(p); }
        if (this.fire) this.fire.heat(p, dt * (cfg.kind === 'breath' ? 2.5 : 0.9), ac);      // 龍焰 / 雷射照在樹林上：燒起來
      }
      // 火焰吐息：往前噴的火焰粒子
      if (cfg.kind === 'breath') {
        ac.breathT = (ac.breathT || 0) + dt;
        while (ac.breathT > 0.012) {
          ac.breathT -= 0.012;
          const sp = new Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).scale(20);
          this.fx.spawn({ p: from.clone().addScaled(dir, rand(1, 4)), v: ac.vel.clone().addScaled(dir, rand(240, 300)).add(sp), life: rand(1.1, 1.6), s0: 0.9, s1: rand(5, 8),
            c0: [1, 0.55, 0.15, 0.42], c1: [0.6, 0.12, 0.03, 0], add: true, drag: 0.9 });
        }
      }
      ac.beamVis = { from, to: from.clone().addScaled(dir, len), cfg, hit: !!hitP };
    }

    updateBullets(dt) {
      const B = this.bullets;
      for (let i = B.length - 1; i >= 0; i--) {
        const b = B[i];
        FL.weapons.stepBullet(b, dt);
        let dead = b.t > (b.life || 3.2);
        if (!dead) {
          for (const a of this.aircraft) {
            if (a === b.owner || a.crashed) continue;
            if (b.aaa && a.aaaProof) continue;      // 艦砲 / 防空砲攔不到的貼海小目標（多數巡弋飛彈、自殺無人機）：看得到曳光彈，但主要得靠玩家
            const dx = a.pos.x - b.pos.x, dy = a.pos.y - b.pos.y, dz = a.pos.z - b.pos.z, hr = a.hitR || 50;
            if (dx * dx + dy * dy + dz * dz > hr * hr) continue;
            const hit = a.segHit ? a.segHit(b.prev, b.pos) : FL.weapons.segSphere(b.prev, b.pos, a.pos, a.t.radius * 0.6);
            if (hit && a.isUFO && a.shield > 0) {
              a.shield--;
              this.fx.shieldHit(hit, a.vel);
              if (a.shield <= 0 && b.owner === this.player) this.msg('UFO 護盾崩潰！繼續射擊！', 'ok', 3);
              dead = true;
              break;
            }
            if (hit) {
              if (b.snow) this.fx.snowPuff(hit, a.vel); else if (a.isHero) this.fx.shieldHit(hit, a.vel); else if (a.isEagle) this.fx.featherPuff(hit, a.vel); else this.fx.hitSparks(hit, a.vel);
              const wasAlive = a.alive;
              if (a.alive) a.damage(b.dmg, b.owner.t.gun.name, hit, true);
              this.noteFF(b.owner, a, b.owner.t.gun.name);
              if (b.owner === this.player) { this.stats.gunHits++; this.sound('hit'); }
              if (a === this.player) this.sound(b.snow ? 'cm' : 'hitme');
              if (wasAlive && !a.alive) this.onKill(a, b.owner, b.owner.t.gun.name);
              dead = true;
              break;
            }
          }
        }
        if (!dead && this.ground.length) {
          for (const u of this.ground) {
            if (u === b.owner || !u.alive || (b.aaa && !u.isMonster)) continue;
            const dx = u.pos.x - b.pos.x, dz = u.pos.z - b.pos.z, R = u.t.len / 2 + 12;
            if (dx * dx + dz * dz > R * R || Math.abs(u.pos.y - b.pos.y) > u.t.h + 12) continue;
            const hit = u.segHit(b.prev, b.pos);
            if (!hit) continue;
            this.fx.hitSparks(hit, new Vec3());
            if (b.owner === this.player) { this.stats.gunHits++; this.sound('hit'); }
            this.noteFF(b.owner, u, b.owner.t.gun.name);
            if (u.damage(b.aaa ? b.dmg * 0.12 : b.dmg, b.owner.t.gun.name, true, hit)) this.onGroundKill(u, b.owner, b.owner.t.gun.name);
            dead = true;
            break;
          }
        }
        if (!dead && this.birds && this.birds.flocks.length && !b.aaa) {
          const bd = this.birds.hitTest(b.prev, b.pos);
          if (bd) { this.birds.kill(bd, b.owner === this.player, 'gun'); dead = true; }
        }
        if (!dead && this.props) {
          const pr = this.props.segHit(b.prev, b.pos);
          if (pr) { this.fx.hitSparks(pr.hitAt, new Vec3()); if (b.owner === this.player) this.sound('hit'); this.props.hurt(pr, b.aaa ? b.dmg * 0.2 : b.dmg, b.owner, b.owner.t.gun.name); dead = true; }
        }
        if (!dead) {
          const s = FL.terrain.surface(b.pos.x, b.pos.z);
          if (b.pos.y < s) {
            dead = true;
            if (Math.random() < 0.3) {
              if (FL.terrain.height(b.pos.x, b.pos.z) < 0) this.fx.waterSplash(b.pos); else this.fx.dust(b.pos);
            }
          }
        }
        if (dead) { B[i] = B[B.length - 1]; B.pop(); }
      }
    }

    updateCM(dt) {
      for (const list of [this.flares, this.decoys]) {
        for (let i = list.length - 1; i >= 0; i--) {
          const f = list[i];
          f.t += dt;
          f.vel.scale(Math.exp(-(f.isGift ? 0.4 : f.isFeather ? 1.1 : f.isFlare ? 1.4 : 3.0) * dt));
          f.vel.y -= G * (f.isGift ? 0.8 : f.isFeather ? 0.12 : f.isFlare ? 0.35 : 0.05) * dt;
          f.pos.addScaled(f.vel, dt);
          if (f.isFeather) { /* 巨鷹王的發熱羽毛：由 main.js 畫成大羽毛 */ }
          else if (f.isGift) { f.fxAcc = (f.fxAcc || 0) + dt; if (f.fxAcc > 0.08) { f.fxAcc = 0; this.fx.sparkle(f.pos, f.vel); } }
          else if (f.isFlare) { f.fxAcc = (f.fxAcc || 0) + dt; if (f.fxAcc > 0.03) { f.fxAcc = 0; this.fx.flare(f.pos); } }
          if (f.t > f.life) { f.alive = false; list[i] = list[list.length - 1]; list.pop(); }
        }
      }
    }

    emitFx(ac, dt) {
      ac.fxAcc = (ac.fxAcc || 0) + dt;
      if (ac.fxAcc < 0.03) return;
      ac.fxAcc = 0;
      if (ac.crashed) return;
      const engines = ac.t.engines;
      if (ac.isSanta) {
        // 魔法金粉尾跡
        this.fx.sparkle(ac.toWorld([0, 0.6, 3.2]), ac.vel);
        if (Math.random() < 0.5) this.fx.sparkle(ac.toWorld([0, 1.2, -4.6]), ac.vel);
        return;
      }
      if (!ac.alive || ac.hp < 30) for (const e of engines) this.fx.burning(ac.toWorld(e), ac.vel, !ac.alive);
      else if (ac.hp < 70 && Math.random() < 0.5) for (const e of engines) this.fx.burning(ac.toWorld([e[0], e[1] + 0.5, e[2] - 2]), ac.vel, false);
      if (ac.alive && ac.pos.y > 8300 && ac.eng.core > 0.3) {
        for (const e of engines) this.fx.contrail(ac.toWorld([e[0], e[1], e[2] + 2]), ac.vel);
      }
      if (ac.alive && ac.nz > 4.8 && ac.pos.y < 7000 && ac.data.V > 125) {
        const s = ac.t.span / 2;
        this.fx.vapor(ac.toWorld([s, 0, 1.5]), ac.vel);
        this.fx.vapor(ac.toWorld([-s, 0, 1.5]), ac.vel);
      }
      // 穿音速蒸氣錐：Mach 0.92–1.08 低空時機身周圍凝結霧
      if (ac.alive && ac.data.mach > 0.92 && ac.data.mach < 1.08 && ac.pos.y < 7500 && Math.random() < 0.75) {
        this.fx.vapor(ac.toWorld([rand(-2.5, 2.5), rand(-0.5, 1), rand(0, 3)]), ac.vel);
        this.fx.vapor(ac.toWorld([rand(-3.5, 3.5), 0, rand(2, 5)]), ac.vel);
      }
    }

    handleEvents(ac) {
      for (const ev of ac.events.splice(0)) {
        const isP = ac === this.player;
        switch (ev.type) {
          case 'touchdown':
            if (ac.data.gs > 40) for (const sx of [-1.2, 1.2]) this.fx.tireSmoke(ac.toWorld([sx, -ac.t.gearH, 0.6]));
            if (isP) {
              const fpm = Math.round(ev.sink * 196.85);
              const deckLand = FL.terrain.deckAt && FL.terrain.deckAt(ac.pos.x, ac.pos.z);
              const grade = deckLand ? (fpm < 950 ? '航艦降落良好' : '偏重') : fpm < 200 ? '完美' : fpm < 450 ? '良好' : fpm < 800 ? '偏重' : '重落地';
              this.msg('接地：下沉率 ' + fpm + ' fpm（' + grade + '）', fpm < 600 ? 'ok' : 'warn', 5);
              this.stats.landing = { fpm, grade, onRunway: FL.terrain.onRunway(ac.pos.x, ac.pos.z) };
              this.sound('touchdown');
            }
            break;
          case 'liftoff': if (isP) this.msg('離地', 'dim', 2); break;
          case 'evaded': if (isP) { this.msg('閃避成功！' + (ev.cause || '飛彈') + ' 在身後爆炸', 'ok', 3); this.sound('whoosh'); } break;
          case 'crash':
            if (!ac.isSanta && !ac.isEagle) this.onBlast(ac.pos, ac.isDragon ? 90 : 32, ac.isDragon ? 260 : 150, ac.killer || null, '墜機', true, ac.isDragon);
            if (ac.isUFO) { this.fx.alienBlast(ac.pos, null); this.msg('UFO 殘骸墜地……現場已被不明人士封鎖', 'dim', 5); break; }
            if (ac.isDragon) {
              this.fx.groundImpact(ac.pos, 3); this.fx.explosion(ac.pos, null, 2);
              if (FL.terrain.height(ac.pos.x, ac.pos.z) < 0) for (let i = 0; i < 6; i++) this.fx.waterSplash(ac.pos.clone().add(new Vec3(rand(-40, 40), 0, rand(-40, 40))));
              this.sound('thud', { pos: ac.pos.clone() }); this.shake = Math.max(this.shake || 0, 1.4);
              this.msg('巨龍的身軀重重摔落，大地為之震動', 'dim', 5);
              break;
            }
            if (ac.isEagle) {
              if (FL.terrain.height(ac.pos.x, ac.pos.z) < 0) this.fx.waterSplash(ac.pos); else this.fx.groundImpact(ac.pos, 1.0);
              this.fx.featherBurst(ac.pos, new Vec3(0, 8, 0), 40);
              this.sound('thud', { pos: ac.pos.clone() });
              break;
            }
            if (ac.isROC) {
              if (FL.terrain.height(ac.pos.x, ac.pos.z) < 0) { this.fx.waterSplash(ac.pos); this.fx.explosion(ac.pos, null, 0.8); }
              else this.fx.groundImpact(ac.pos, 1.2);
              this.sound('boom', { pos: ac.pos.clone(), size: 1.3 });
              this.msg(ac.callsign + ' 墜毀，飛行員已跳傘', 'dim', 4);
              break;
            }
            if (ac.isSanta) { this.fx.confetti(ac.pos, null); this.msg('聖誕老人平安迫降，禮物散落一地', 'dim', 5); break; }
            if (FL.terrain.height(ac.pos.x, ac.pos.z) < 0) { this.fx.waterSplash(ac.pos); this.fx.explosion(ac.pos, null, 0.8); }
            else this.fx.groundImpact(ac.pos, 1.3);
            this.sound('boom', { pos: ac.pos.clone(), size: 1.5 });
            if (isP) this.msg('墜毀：' + ev.reason, 'alert', 8);
            else if (!ac.killer && ac.side !== this.player?.side) {
              // 敵機自己撞地也算（機動殺）
              this.stats.kills++;
              this.msg(ac.callsign + ' 撞地（機動擊殺）', 'ok', 4);
            }
            break;
          case 'gloc': if (isP) this.msg('G-LOC！失去意識', 'alert', 4); break;
          case 'tailstrike': if (isP && !ac._tsMsg) { ac._tsMsg = true; this.msg('機尾擦地！', 'warn'); } break;
          case 'destroyed': if (isP) this.sound('boom', { size: 1.5 }); break;
        }
      }
    }

    checkCollisions() {
      const A = this.aircraft;
      for (let i = 0; i < A.length; i++) {
        const a = A[i]; if (a.crashed) continue;
        for (let j = i + 1; j < A.length; j++) {
          const b = A[j]; if (b.crashed) continue;
          const r = (a.t.radius + b.t.radius) * 0.45;
          if (a.pos.dist(b.pos) > Math.max(a.hitR || 0, b.hitR || 0, r) + 30) continue;
          const dd = a.distTo ? a.distTo(b.pos) - b.t.radius * 0.35 : b.distTo ? b.distTo(a.pos) - a.t.radius * 0.35 : a.pos.dist(b.pos) - r;
          if (dd < 0) {
            if (!a.alive || !b.alive) continue;            // 已被擊毀的殘骸不再重複相撞
            const boss = a.isBoss ? a : b.isBoss ? b : null;
            if (boss) { if (this.time - (boss.bumpT || -9) < 2) continue; boss.bumpT = this.time; }
            this.fx.explosion(a.pos, a.vel.clone().scale(0.3), 1.2);
            // 撞上巨鷹王：被翅膀撞開（重傷但不一定致命）；Boss 本身只受輕傷
            const dmgTo = (x, o) => (x.isBoss ? 40 : o.isEagle || o.isDragon ? 60 : 500);
            const cz = (o) => (o.isEagle ? '撞上巨鷹王' : o.isDragon ? '撞上尼格霍格' : '空中相撞');
            a.damage(dmgTo(a, b), cz(b)); b.damage(dmgTo(b, a), cz(a));
            if (a === this.player || b === this.player) this.msg('空中相撞！', 'alert', 5);
            else if (!boss && this.player && a.pos.dist(this.player.pos) < 9000 && !a.isKamikaze && !b.isKamikaze) {
              if (a.side === b.side) { a.killer = a.killer || b; b.killer = b.killer || a; this.stats[a.side === this.player.side ? 'blueFF' : 'redFF'] = (this.stats[a.side === this.player.side ? 'blueFF' : 'redFF'] || 0) + 1; }
              this.msg(a.callsign + ' 和 ' + b.callsign + ' 空中相撞！', a.side === this.player.side || b.side === this.player.side ? 'warn' : 'ok', 5);
            }
          }
        }
      }
    }

    step(dt) {
      this.time += dt;
      if (FL.career && this.player && !this.isDemo && this.time - (this.crT || 0) > 2) { this.crT = this.time; FL.career.live(this); }      // 生涯勳章：飛行中拿到就當場通知
      for (const [ac, ai] of this.ai) ai.update(dt, this);
      for (const ac of this.aircraft) {
        if (ac.crashed) continue;
        ac.step(dt, this);
        this.updateGun(ac, dt);
        if (ac.beams) this.updateBeam(ac, dt);
        // 機庫升級：自動修復（4 秒沒被打中後慢慢修復）
        if (ac.regen && ac.alive && ac.hp < 100 && ac.time - (ac.lastHitT || -99) > 4) ac.hp = Math.min(100, ac.hp + ac.regen * dt);
        this.emitFx(ac, dt);
        this.handleEvents(ac);
      }
      // 玩家的急轉程度：速度向量的轉向率，4°/s 以下不算、10°/s 以上算滿（末段甩開飛彈用）。
      // 簡易操控推滿側桿、或壓大坡度拉滿桿，在多數速度下都有 10°/s 以上；輕輕帶桿的緩轉不算
      const pl = this.player;
      if (pl && pl.alive && !pl.onGround) {
        const v = pl.vel, pv = this._pv || (this._pv = v.clone());
        const w = Math.min(1.2, Vec3.sub(v, pv).cross(v).len() / (Math.max(v.lenSq(), 900) * dt));   // 上限防瞬間移動（重生、傳送）造成的假急轉
        this.pTurn += (w - this.pTurn) * Math.min(1, dt / 0.3);
        pv.copy(v);
        this.pTurnF = clamp((this.pTurn / DEG - 4) / 6, 0, 1);
      } else { this.pTurn = 0; this.pTurnF = 0; this._pv = null; }
      for (let i = this.missiles.length - 1; i >= 0; i--) {
        const m = this.missiles[i];
        if (!m.alive) { this.missiles.splice(i, 1); continue; }
        m.update(dt, this);
        if (m.mode === 'lost' && !m.tallied) this.tallyDodge(m);   // 追丟了（被誘餌騙走後沒再抓回來、被急轉甩開、目標跑出尋標視野）
        m.fxAcc = (m.fxAcc || 0) + dt;
        if (m.d.gift || m.d.fireball) {
          // 禮物炸彈灑金粉、火球拖著火焰
          if (m.fxAcc > 0.03) { m.fxAcc = 0; if (m.d.gift) this.fx.sparkle(m.pos, m.vel); else this.fx.spawn({ p: m.pos.clone(), v: m.vel.clone().scale(0.1), life: rand(0.3, 0.6), s0: 1.6, s1: 3.5, c0: [1, 0.6, 0.2, 0.9], c1: [0.6, 0.15, 0.05, 0], add: true, drag: 2 }); }
        } else if (m.motorOn) {
          const tail = m.pos.clone().addScaled(m.q.forward(), -m.d.len * 0.55);
          if (m.d.ripple) { if (m.fxAcc > 0.04) { m.fxAcc = 0; this.fx.rocketSmoke(tail, m.vel); } this.fx.missileFlame(tail, 0.5); }
          else { if (m.fxAcc > 0.022) { m.fxAcc = 0; this.fx.missileSmoke(tail, m.vel); } this.fx.missileFlame(tail); }
        }
      }
      for (const u of this.ground) u.update(dt, this);
      // 縮回海裡的觸手從清單移除
      if (this.ground.some(u => u.gone && u.typeKey === 'TENTACLE')) this.ground = this.ground.filter(u => !(u.gone && u.typeKey === 'TENTACLE'));
      if (this.bossShots.length) FL.bosses.updateShots(this, dt);
      if (this.birds && this.player) this.birds.update(dt);
      if (this.supply) this.supply.update(dt);
      if (this.props) this.props.update(dt);
      if (this.fire) this.fire.update(dt);
      if (FL.secrets && !this.isDemo && !this.tutorial && this.player) { FL.secrets.update(this, dt); if (FL.wonders) FL.wonders.update(this, dt); }
      this.updateBullets(dt);
      this.updateCM(dt);
      this.checkCollisions();
      if (this.player && this.player.alive && this.ground.length) {
        const p = this.player;
        for (const u of this.ground) {
          if (u.gone || Math.abs(u.pos.x - p.pos.x) > u.t.len || Math.abs(u.pos.z - p.pos.z) > u.t.len) continue;
          if (u.distTo(p.pos) >= 1.5) continue;
          if (u.isMonster) {
            // 撞上巨怪 / 觸手：被拍開（重傷但不一定致命）
            if (this.time - (p.monsterBumpT || -9) < 1.2) continue;
            p.monsterBumpT = this.time;
            p.damage(35, '撞上' + u.t.tag);
            p.vel.add(Vec3.sub(p.pos, u.pos).normalize().scale(25)).add(new Vec3(0, 15, 0));
            this.fx.waterSplash(p.pos); this.shake = Math.max(this.shake || 0, 1);
            this.msg('撞上' + u.t.tag + '！', 'alert', 3);
            continue;
          }
          this.fx.explosion(p.pos, null, 1.2); p.damage(500, '撞上' + (u.isCarrier ? u.t.tag + '艦體' : u.t.tag)); this.msg('撞上' + u.t.tag + '！', 'alert', 5);
        }
      }
      if (this.player) {
        const p = this.player;
        if (p.alive) { this.stats.flight += dt; this.stats.maxG = Math.max(this.stats.maxG, p.nz); }
        if (this.avionics) this.avionics.update(dt);
      }
      if (this.mission && this.mission.update) this.mission.update(this, dt);
    }
  }

  FL.World = World;
})(window.FL);
