'use strict';
/* 玩家航電：雷達（RWS/STT）、AIM-9X 尋標頭、武器選擇、雷達警告接收器（RWR） */
(function (FL) {
  const { Vec3, DEG, clamp } = FL;

  class Avionics {
    constructor(ac, world) {
      this.ac = ac; this.world = world;
      ac.radar = this.radar = { target: null, contacts: [], rangeKm: 40, mode: 'RWS' };
      const types = [];
      for (const s of ac.loadout) if (!types.includes(s.type)) types.push(s.type);
      types.sort((a, b) => (FL.MISSILES[a].seeker === 'IR') - (FL.MISSILES[b].seeker === 'IR'));
      this.weapons = [...types, 'GUN'];
      this.sel = 0;
      this.seeker = { state: 'off', target: null };
      this.rwr = [];
      this.missileWarn = null;
      this.lastSide = 1;
    }
    get weapon() { return this.weapons[this.sel]; }
    count(type) {
      if (type === 'GUN') return this.ac.gunRounds;
      return this.ac.loadout.filter(s => s.type === type && !s.fired).length;
    }
    cycle() { this.sel = (this.sel + 1) % this.weapons.length; this.world.sound('click'); }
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
      if (w !== 'GUN' && FL.MISSILES[w].seeker === 'IR') {
        const d = FL.MISSILES[w];
        let cand = null;
        if (R.target) {
          const los = Vec3.sub(R.target.pos, ac.pos);
          if (FL.angleBetween(los, fwd) < d.gimbal * DEG && los.len() < d.range * 1.2) cand = R.target;
        }
        if (!cand) {
          let bestA = 6 * DEG;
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

      // RWR
      this.rwr = [];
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
        this.rwr.push({ ac: a, brg, d, locked, sym: a.t.short === 'Su-27' ? '27' : a.t.short === 'MiG-29' ? '29' : 'U' });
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
      if (warn) {
        const rel = ac.q.invRotate(Vec3.sub(warn.pos, ac.pos));
        this.missileWarnBrg = Math.atan2(rel.x, -rel.z);
        this.missileWarnDist = best;
      }
    }

    // 鎖定 / 切換目標
    lock() {
      const R = this.radar;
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
    unlock() { if (this.radar.target) { this.radar.target = null; this.world.sound('unlock'); } }

    fire() {
      const w = this.weapon;
      if (w === 'GUN') return;
      const ac = this.ac;
      const stations = ac.loadout.filter(s => s.type === w && !s.fired);
      if (!stations.length) { this.world.msg('無 ' + w, 'warn'); this.world.sound('click'); return; }
      stations.sort((a, b) => (Math.sign(a.pos[0]) === this.lastSide) - (Math.sign(b.pos[0]) === this.lastSide));
      const st = stations[0];
      this.lastSide = Math.sign(st.pos[0]);
      const d = FL.MISSILES[w];
      let target = null;
      if (d.seeker === 'IR') target = this.seeker.state === 'lock' ? this.seeker.target : null;
      else target = this.radar.target;
      if (target) {
        const rng = target.pos.dist(ac.pos);
        if (rng < d.minRange) this.world.msg('距離過近', 'warn');
      }
      this.world.launchMissile(ac, st, target);
    }
  }

  FL.Avionics = Avionics;
})(window.FL);
