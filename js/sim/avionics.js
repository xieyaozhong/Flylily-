'use strict';
/* 玩家航電：雷達（RWS/STT）、AIM-9X 尋標頭、武器選擇、雷達警告接收器（RWR） */
(function (FL) {
  const { Vec3, DEG, clamp } = FL;
  const isBeam = (w) => w === 'LASER' || w === 'BREATH';
  const isMsl = (w) => w !== 'GUN' && !isBeam(w);

  class Avionics {
    constructor(ac, world) {
      this.ac = ac; this.world = world;
      ac.radar = this.radar = { target: null, contacts: [], rangeKm: 40, mode: 'RWS' };
      const types = [];
      for (const s of ac.loadout) if (!types.includes(s.type)) types.push(s.type);
      const ord = { ARH: 0, IR: 1, EO: 2, NONE: 4 }, rank = (t) => { const d = FL.MISSILES[t]; return d.arm ? 3 : d.bomb ? 5 : ord[d.seeker] === undefined ? 6 : ord[d.seeker]; };
      types.sort((a, b) => rank(a) - rank(b));
      // 光束武器（電漿雷射 / 火焰吐息）；沒有機砲彈的飛行單位不列 GUN
      const beams = ac.beams ? Object.keys(ac.beams) : [];
      const gun = ac.t.gun && ac.t.gun.rounds > 0 ? ['GUN'] : [];
      this.weapons = ac.isJetpack ? [...beams, ...gun, ...types] : [...types, ...beams, ...gun];
      if (!this.weapons.length) this.weapons = ['GUN'];
      this.sel = 0;
      this.seeker = { state: 'off', target: null };
      this.ag = { target: null, state: 'off' };   // 空對地：光電尋標鎖定的地面目標
      this.rwr = [];
      this.missileWarn = null;
      this.lastSide = 1;
    }
    get weapon() { return this.weapons[this.sel]; }
    get isAG() { const w = this.weapon; return isMsl(w) && !!FL.MISSILES[w].ag; }
    get isDumb() { const w = this.weapon; return isMsl(w) && !!FL.MISSILES[w].dumb; }      // 無導引：火箭、炸彈（看 CCIP 準星投射）
    count(type) {
      if (type === 'GUN') return this.ac.gunRounds;
      if (isBeam(type)) return Math.round(this.ac.energy || 0) + '%';
      return this.ac.loadout.filter(s => s.type === type && !s.fired).length;
    }
    cycle() { this.sel = (this.sel + 1) % this.weapons.length; this.world.sound('click'); if (this.isDumb) this.world.msg(FL.MISSILES[this.weapon].bomb ? '炸彈：把地面上的準星（落點）壓到目標上再投彈' : '火箭：把準星壓到目標上，按住開火連發', 'dim', 3); else if (this.isAG && FL.MISSILES[this.weapon].arm && !this.ag.target) this.world.msg('反輻射飛彈：' + (this.world.ui && this.world.ui.touch ? '點「鎖定」' : '按 T ') + '鎖定雷達（防空飛彈、防空砲、雷達站、軍艦）', 'dim', 3); else if (this.isAG && !this.ag.target) this.world.msg('空對地模式：' + (this.world.ui && this.world.ui.touch ? '點「鎖定」' : '按 T ') + '鎖定地面目標', 'dim', 2.5); }
    select(type) { const i = this.weapons.indexOf(type); if (i >= 0) { this.sel = i; this.world.sound('click'); } }

    hostiles() { return this.world.aircraft.filter(a => a.side !== this.ac.side && a.alive); }

    update(dt) {
      const ac = this.ac, fwd = ac.q.forward();
      const R = this.radar;
      R.contacts = [];
      for (const h of this.hostiles()) {
        const los = Vec3.sub(h.pos, ac.pos);
        const d = los.len();
        const ang = FL.angleBetween(los, fwd);
        if (d < 150000 && ang < 60 * DEG) R.contacts.push({ ac: h, R: d, ang });
      }
      if (R.target) {
        const t = R.target;
        const los = Vec3.sub(t.pos, ac.pos);
        if (!t.alive || los.len() > 160000 || FL.angleBetween(los, fwd) > 65 * DEG || t.chaffBreak) {
          if (t.chaffBreak) t.chaffBreak = false;
          R.target = null;
          this.world.msg('雷達鎖定中斷', 'warn');
          this.world.sound('unlock');
        }
      }
      R.mode = R.target ? 'STT' : 'RWS';

      // AIM-9X 尋標頭
      const w = this.weapon;
      const S = this.seeker;
      if (isMsl(w) && FL.MISSILES[w].seeker === 'IR') {
        const d = FL.MISSILES[w];
        let cand = null;
        if (R.target) {
          const los = Vec3.sub(R.target.pos, ac.pos);
          if (FL.angleBetween(los, fwd) < d.gimbal * DEG && los.len() < d.range * 1.2) cand = R.target;
        }
        if (!cand) {
          let bestA = (d.rocket ? 15 : 6) * DEG;
          for (const h of this.hostiles()) {
            const los = Vec3.sub(h.pos, ac.pos);
            const a = FL.angleBetween(los, fwd);
            if (a < bestA && los.len() < d.range) { bestA = a; cand = h; }
          }
        }
        if (cand) {
          const acq = this.world.irAcqRange(ac, cand, d.range);
          S.target = cand;
          S.state = cand.pos.dist(ac.pos) < acq ? 'lock' : 'track';
        } else { S.target = null; S.state = 'search'; }
      } else { S.state = 'off'; S.target = null; }

      // 空對地（AGM-65）：光電尋標頭
      const A = this.ag;
      if (A.target && (!A.target.alive || A.target.hidden || A.target.pos.dist(ac.pos) > 60000)) {
        this.world.msg(A.target.alive && A.target.hidden ? '目標潛入水中，失去鎖定' : '地面目標已失效', 'dim', 2);
        A.target = null;
      }
      if (this.isAG) {
        const d = FL.MISSILES[w];
        if (!A.target) {
          // 自動截獲：機頭前方 6° 內最近的地面目標（反輻射飛彈：前方 14° 內的雷達）
          let best = null, ba = (d.arm ? 14 : 6) * DEG;
          for (const u of this.world.groundTargets(ac.side)) {
            if (d.arm && !u.radar) continue;
            const los = Vec3.sub(u.pos, ac.pos);
            if (los.len() > d.range * 1.3) continue;
            const a = FL.angleBetween(los, fwd);
            if (a < ba) { ba = a; best = u; }
          }
          if (best) A.target = best;
        }
        if (A.target && d.arm && !A.target.radar) A.target = null;      // 換到反輻射飛彈時，原本鎖的不是雷達就放掉
        if (A.target) {
          const los = Vec3.sub(A.target.pos, ac.pos);
          A.state = FL.angleBetween(los, fwd) < (d.lockCone || d.gimbal * 0.6) * DEG && los.len() < d.range * 1.15 ? 'lock' : 'track';
        } else A.state = 'search';
      } else A.state = A.target ? 'track' : 'off';

      // RWR
      this.rwr = [];
      for (const u of this.world.ground) {
        if (!u.alive || !u.radar || u.side === ac.side) continue;
        const los = Vec3.sub(ac.pos, u.pos), d = los.len();
        if (d > u.t.radar.range * 1.4) continue;
        const rel = ac.q.invRotate(los.clone().scale(-1));
        this.rwr.push({ ac: u, brg: Math.atan2(rel.x, -rel.z), d: Math.min(d, 100000), locked: u.radar.target === ac, sym: u.t.radar.sym, ground: true });
      }
      for (const a of this.world.aircraft) {
        if (a.side === ac.side || !a.alive || !a.radar) continue;
        const los = Vec3.sub(ac.pos, a.pos);
        const d = los.len();
        if (d > 110000) continue;
        const ang = FL.angleBetween(los, a.q.forward());
        if (ang > 65 * DEG) continue;
        const rel = ac.q.invRotate(los.clone().scale(-1));
        const brg = Math.atan2(rel.x, -rel.z);
        const locked = a.radar && a.radar.target === ac;
        this.rwr.push({ ac: a, brg, d, locked, sym: a.t.rwr || 'U' });
      }
      // 飛彈警告
      let warn = null, best = Infinity;
      for (const m of this.world.missiles) {
        if (!m.alive || m.target !== ac || m.owner === ac) continue;
        const d = m.pos.dist(ac.pos);
        const visible = m.d.seeker === 'ARH' || (this.world.settings.maws && d < 8000);
        if (!visible) continue;
        if (d < best) { best = d; warn = m; }
      }
      this.missileWarn = warn;
      this.missileWarnHot = false; this.missileWarnTtg = 99;
      if (warn) {
        const rel = ac.q.invRotate(Vec3.sub(warn.pos, ac.pos));
        this.missileWarnBrg = Math.atan2(rel.x, -rel.z);
        this.missileWarnDist = best;
        // 末段（該急轉、投放反制的時機）：估計幾秒後撞擊；雷達飛彈要等它開了主動尋標，干擾絲才騙得到
        const vc = Vec3.sub(warn.vel, ac.vel).dot(Vec3.sub(ac.pos, warn.pos)) / Math.max(best, 1);
        const ttg = this.missileWarnTtg = vc > 40 ? best / vc : 99;
        this.missileWarnHot = ttg < 3.5 || (ttg < 6 && (warn.d.seeker !== 'ARH' || warn.mode === 'active'));
      }
    }

    // 鎖定 / 切換目標
    lock() {
      if (this.isAG) return this.lockGround();
      const R = this.radar;
      const md = isMsl(this.weapon) && FL.MISSILES[this.weapon];
      if (md && md.rocket && !R.contacts.length) return this.lockGround();   // 火箭筒：沒有空中目標時改鎖地面
      if (!R.contacts.length) { this.world.msg('雷達無目標', 'dim'); return; }
      const list = R.contacts.slice().sort((a, b) => a.ang - b.ang || a.R - b.R);
      let idx = 0;
      if (R.target) {
        const cur = list.findIndex(c => c.ac === R.target);
        idx = (cur + 1) % list.length;
        if (list.length === 1) { R.target = null; this.world.msg('解除鎖定', 'dim'); this.world.sound('unlock'); return; }
      }
      R.target = list[idx].ac;
      this.world.msg('鎖定 ' + R.target.callsign, 'ok');
      this.world.sound('lock');
    }
    unlock() {
      if (this.isAG && this.ag.target) { this.ag.target = null; this.world.sound('unlock'); return; }
      if (this.radar.target) { this.radar.target = null; this.world.sound('unlock'); }
    }
    // 地面目標：依離機頭的角度循環選擇（前方 45°、40 km 內）
    lockGround() {
      const ac = this.ac, fwd = ac.q.forward();
      const arm = isMsl(this.weapon) && FL.MISSILES[this.weapon].arm;
      const list = this.world.groundTargets(ac.side).filter(u => !arm || u.radar).map(u => {
        const los = Vec3.sub(u.pos, ac.pos);
        return { u, R: los.len(), ang: FL.angleBetween(los, fwd) };
      }).filter(c => c.R < 40000 && c.ang < 45 * DEG).sort((a, b) => a.ang - b.ang);
      if (!list.length) { this.world.msg(arm ? '前方沒有雷達訊號' : '前方沒有地面目標', 'dim'); return; }
      const cur = list.findIndex(c => c.u === this.ag.target);
      const next = list[(cur + 1) % list.length].u;
      this.ag.target = next;
      this.world.msg('鎖定地面目標：' + next.t.name, 'ok');
      this.world.sound('lock');
    }
    // 由瞄準鏡等外部指定目標（空中 → 雷達鎖定；地面 → 光電鎖定，必要時切換到空對地武器）
    designate(t) {
      if (!t || !t.alive) return;
      if (t.isGround) {
        this.ag.target = t;
        if (!this.isAG) { const w = this.weapons.find(x => isMsl(x) && FL.MISSILES[x].ag); if (w) this.sel = this.weapons.indexOf(w); }
        this.world.msg('鎖定地面目標：' + t.t.name, 'ok');
      } else {
        this.radar.target = t;
        if (this.isAG) { const i = this.weapons.findIndex(x => !isMsl(x) || !FL.MISSILES[x].ag); if (i >= 0) this.sel = i; }
        this.world.msg('鎖定 ' + t.callsign, 'ok');
      }
      this.world.sound('lock');
    }

    fire() {
      const w = this.weapon;
      if (!isMsl(w)) return;
      const ac = this.ac;
      const stations = ac.loadout.filter(s => s.type === w && !s.fired);
      if (!stations.length) { if (!FL.MISSILES[w].ripple || this.world.time - (this.emptyT || -9) > 1.5) { this.emptyT = this.world.time; this.world.msg('無 ' + (FL.MISSILES[w].rocket || FL.MISSILES[w].dumb ? FL.MISSILES[w].name : w), 'warn'); this.world.sound('click'); } return; }
      stations.sort((a, b) => (Math.sign(a.pos[0]) === this.lastSide) - (Math.sign(b.pos[0]) === this.lastSide));
      const st = stations[0];
      this.lastSide = Math.sign(st.pos[0]);
      const d = FL.MISSILES[w];
      let target = null;
      if (d.dumb) target = null;
      else if (d.ag) {
        // 反輻射飛彈沒鎖定時：自動打正在鎖定你的雷達（前方 70° 內最近的）
        if (d.arm && this.ag.state !== 'lock') {
          let bd = d.range;
          for (const u of this.world.groundTargets(ac.side)) {
            if (!u.radar || u.radar.target !== ac) continue;
            const los = Vec3.sub(u.pos, ac.pos), R = los.len();
            if (R < bd && FL.angleBetween(los, ac.q.forward()) < 70 * DEG) { bd = R; target = u; }
          }
        }
        if (target) { /* 已自動選定 */ } else if (this.ag.state !== 'lock') {
          this.world.msg(this.ag.target ? w + '：目標超出尋標範圍（機頭對準目標）' : w + ' 未鎖定：' + (this.world.ui && this.world.ui.touch ? '點「鎖定」' : '按 T ') + '鎖定地面目標', 'warn', 2.5);
          this.world.sound('click');
          return;
        } else target = this.ag.target;
      } else if (d.seeker === 'IR') target = this.seeker.state === 'lock' ? this.seeker.target : null;
      else target = this.radar.target;
      // 火箭筒：沒有空中鎖定時，追蹤前方（或已鎖定）的地面 / 海上目標
      if (d.rocket && !target) {
        const fwd = ac.q.forward(), ok = (u) => u && u.alive && !u.hidden && u.pos.dist(ac.pos) < d.range * 1.1 && FL.angleBetween(Vec3.sub(u.pos, ac.pos), fwd) < 30 * DEG;
        if (ok(this.ag.target)) target = this.ag.target;
        else {
          let ba = 16 * DEG;
          for (const u of this.world.groundTargets(ac.side)) {
            const los = Vec3.sub(u.pos, ac.pos);
            if (los.len() > d.range) continue;
            const a = FL.angleBetween(los, fwd);
            if (a < ba) { ba = a; target = u; }
          }
        }
      }
      if (target) {
        const rng = target.pos.dist(ac.pos);
        if (rng < d.minRange) this.world.msg('距離過近', 'warn');
      }
      this.world.launchMissile(ac, st, target);
    }
  }

  FL.Avionics = Avionics;
})(window.FL);
