'use strict';
/*
 * 支線任務用的單位：
 *  - C-130 運輸機（友軍護航目標 / 敵方空運）、空中預警機（同機身加上旋轉雷達罩）
 *  - 巡弋飛彈、自殺無人機：貼地直撲目標，撞上就爆炸
 *  - 預警雷達站（只搜索、不鎖定）、飛彈快艇（沿用巡邏艇船體，跑得快）
 * 飛行物都是「腳本飛行」（types2.js 的 Scripted）：由專屬駕駛邏輯直接設定速度與姿態。
 */
(function (FL) {
  const { Vec3, DEG, clamp, rand, wrapPi } = FL;
  const T = FL.AIRCRAFT_TYPES, T2 = FL.types2, GT = FL.GROUND_TYPES;
  const NOGUN = { name: '—', rate: 0, mv: 0, rounds: 0, dmg: 0, pos: [0, 0, 0], disp: 0, mass: 0 };
  const base = (o) => Object.assign({}, T.UAV, { parts: null, gun: NOGUN }, o);
  const PROPS = [[5.0, 0.72], [10.1, 0.86]].flatMap(([x, y]) => [1, -1].map(s => ({ mesh: 'prop4s', pos: [x * s, y, -5.25], axis: 'z', rate: 14 * s })));

  T.C130 = base({
    name: 'C-130 運輸機', mesh: 'c130', short: 'C-130', tag: 'C-130', empty: 34000, span: 40.4, eye: [0, 1.6, -12],
    engines: [[5.0, 0.6, 0], [-5.0, 0.6, 0], [10.1, 0.75, 0.6], [-10.1, 0.75, 0.6]], radius: 21, irSig: 1.5, rcs: 70, armor: 1.9,
    fall: [0.3, 0.06, 0.5], parts: PROPS
  });
  T.AWACS = Object.assign({}, T.C130, {
    name: '空中預警機', short: '預警機', tag: 'AWACS', armor: 1.7, rcs: 120,
    parts: PROPS.concat([{ mesh: 'rotodome', pos: [0, 5.75, 3.2], axis: 'y', rate: 0.75 }])
  });
  T.CRUISE = base({
    name: '巡弋飛彈', mesh: 'cruise', short: '巡弋飛彈', tag: '巡弋飛彈', empty: 1300, span: 2.7, eye: [0, 0, -2],
    engines: [[0, -0.1, 3.0]], radius: 5.5, irSig: 0.55, rcs: 0.6, armor: 0.42, fall: [0.4, 0.2, 3.5]
  });
  T.KDRONE = base({
    name: '自殺無人機', mesh: 'kdrone', short: '自殺無人機', tag: '自殺機', empty: 200, span: 3.4, eye: [0, 0, -1],
    engines: [[0, 0, 1.7]], radius: 5, irSig: 0.3, rcs: 0.35, armor: 0.3, fall: [1.2, 0.5, 2.6],
    parts: [{ mesh: 'prop2', pos: [0, 0.02, 1.78], axis: 'z', rate: 55 }]
  });

  GT.EWR = { name: '預警雷達站', tag: '雷達站', mesh: 'g_ewr', domain: 'land', hp: 70, armor: 1.0, gunArmor: 2.4, len: 9.5, r: 2.3, h: 8.5, speed: 0,
    radar: { range: 60000, sym: 'E', search: true }, parts: [{ mesh: 'g_ewr_dish', pos: [0, 5.6, -0.4], axis: 'y', rate: 0.9 }] };
  GT.FAC = Object.assign({}, GT.PATROL, { name: '飛彈快艇', tag: '快艇', hp: 45, speed: 21,
    aaa: Object.assign({}, GT.PATROL.aaa, { range: 1700, rate: 18, dmg: 3 }) });

  class Transport extends T2.Scripted { constructor(type, opts) { super(type, opts); this.isTransport = true; } }
  class Kamikaze extends T2.Scripted { constructor(type, opts) { super(type, opts); this.isKamikaze = true; } }

  /*
   * 貼地衝向目標的駕駛（巡弋飛彈、自殺無人機）
   *  goal：Vec3，或有 pos 的單位（會跟著移動的目標走）
   *  agl：離地 / 離海高度；weave：左右蛇行幅度（公尺）；hitR：距離目標多近算命中
   *  onHit(ac, world)：命中時呼叫（爆炸與傷害由呼叫者決定）
   */
  class SeekerPilot {
    constructor(ac, goal, opts = {}) {
      this.ac = ac; this.goal = goal; this.speed = opts.speed || 220; this.agl = opts.agl || 120; this.weave = opts.weave || 0;
      this.hitR = opts.hitR || 180; this.onHit = opts.onHit || null; this.turn = (opts.turn || 12) * DEG; this.ph = rand(0, 6.28); this.time = 0;
      this.dive = opts.dive !== false;
    }
    update(dt, world) {
      const ac = this.ac;
      if (!ac.alive || ac.crashed) return;
      this.time += dt;
      const g = this.goal.pos || this.goal;
      const dx = g.x - ac.pos.x, dz = g.z - ac.pos.z, d = Math.hypot(dx, dz);
      // 末段：對準目標俯衝；否則維持離地高度
      const gy = (this.goal.pos ? g.y : FL.terrain.surface(g.x, g.z)) + 4;
      if (d < this.hitR && Math.abs(ac.pos.y - gy) < this.hitR * 1.5) {
        ac.alive = false; ac.crashed = true; ac.gone = true; ac.hitGoal = true;
        if (this.onHit) this.onHit(ac, world);
        return;
      }
      let want = Math.atan2(dx, -dz);
      if (this.weave && d > 2500) want += Math.sin(this.time * 0.5 + this.ph) * Math.atan2(this.weave, 1500);
      const err = wrapPi(want - ac.hdg), rate = clamp(err * 1.2, -this.turn, this.turn);
      const hdg = ac.hdg + rate * dt, bank = clamp(Math.atan(this.speed * rate / 9.81), -1.0, 1.0);
      // 前方地形預看（避免撞山），再加上想要的離地高度
      const fx = Math.sin(hdg), fz = -Math.cos(hdg), look = this.speed * 3.5;
      const ground = Math.max(FL.terrain.surface(ac.pos.x, ac.pos.z), FL.terrain.surface(ac.pos.x + fx * look * 0.5, ac.pos.z + fz * look * 0.5), FL.terrain.surface(ac.pos.x + fx * look, ac.pos.z + fz * look));
      let wantY = ground + this.agl;
      const diveD = this.dive ? Math.max(600, (ac.pos.y - gy) * 4) : 0;
      if (d < diveD) wantY = gy + (ac.pos.y - gy) * Math.max(0, (d - this.hitR * 0.5) / diveD);
      const vy = clamp((wantY - ac.pos.y) * 0.9, -this.speed * 0.45, this.speed * 0.3);
      ac.setAttitude(hdg, Math.asin(clamp(vy / this.speed, -0.6, 0.6)), bank);
      ac.vel = ac.q.forward().scale(this.speed);
    }
  }

  function despawn(world, ac) {
    ac.alive = false; ac.crashed = true; ac.gone = true;
    const i = world.aircraft.indexOf(ac); if (i >= 0) world.aircraft.splice(i, 1);
    world.ai.delete(ac);
  }
  // 運輸機 / 預警機沿航線飛（沿用轟炸機的駕駛邏輯，沒有尾砲）
  function spawnTransport(world, type, pos, hdg, route, opts = {}) {
    const a = new Transport(type, { side: opts.side || 'red', callsign: opts.callsign || T[type].short });
    a.place(pos, hdg, 0, 0, opts.speed || 150);
    a.gunRounds = 0;
    world.aircraft.push(a);
    world.ai.set(a, new T2.BomberPilot(a, route, Object.assign({ speed: 150, alt: pos.y }, opts)));
    return a;
  }
  // 預警機：在定點上空盤旋
  function spawnOrbiter(world, type, center, opts = {}) {
    const a = new Transport(type, { side: opts.side || 'red', callsign: opts.callsign || T[type].short });
    const ang = opts.ang === undefined ? rand(0, Math.PI * 2) : opts.ang, r = opts.r || 6000;
    a.place(center.clone().add(new Vec3(Math.sin(ang) * r, 0, -Math.cos(ang) * r)), ang + Math.PI / 2, 0, 0, opts.speed || 150);
    a.gunRounds = 0;
    world.aircraft.push(a);
    world.ai.set(a, new T2.UAVPilot(a, center, Object.assign({ r, speed: 150 }, opts)));
    return a;
  }
  function spawnSeeker(world, type, pos, goal, opts = {}) {
    const a = new Kamikaze(type, { side: opts.side || 'red', callsign: opts.callsign || T[type].short });
    const g = goal.pos || goal;
    a.place(pos, Math.atan2(g.x - pos.x, -(g.z - pos.z)), 0, 0, opts.speed || 220);
    a.aaaProof = Math.random() < (opts.proof === undefined ? 0.72 : opts.proof);   // 船艦的近迫武器只攔得到一小部分
    world.aircraft.push(a);
    world.ai.set(a, new SeekerPilot(a, goal, opts));
    return a;
  }

  FL.types3 = { Transport, Kamikaze, SeekerPilot, spawnTransport, spawnOrbiter, spawnSeeker, despawn };
})(window.FL);
