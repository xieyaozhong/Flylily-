'use strict';
/* 新任務：對地攻擊、反艦作戰、攔截轟炸機 */
(function (FL) {
  const { Vec3, DEG } = FL;
  const U = FL.missionUtil, GR = FL.ground, T2 = FL.types2;
  const F16_STRIKE = [['AIM-9X', 'tip'], ['AIM-9X', 'tip'], ['AGM-65', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing']];
  const hdgTo = (from, to) => Math.atan2(to.x - from.x, -(to.z - from.z));
  const alive = (list) => list.filter(u => u.alive).length;
  function hooks(world, M, dt) {
    U.checkPlayerDead(world, M);
    U.santaHook(world, M, dt, 'other');
    if (FL.eggs) FL.eggs.hook(world, M, dt, 'other');
  }
  function selectAG(world) {
    const av = world.avionics, i = av.weapons.indexOf('AGM-65');
    if (i >= 0) av.sel = i;
  }

  const STRIKE = {
    id: 'strike', title: '對地攻擊', tag: 'AGM-65 · 車隊 + 防空陣地',
    desc: '海灣東岸平原上有一支敵方補給車隊，由 SA-8 防空飛彈車與兩輛 ZSU-23-4 防空砲掩護，附近還有 Mi-24 攻擊直升機巡邏。用 AGM-65 小牛飛彈（T 鎖定地面目標）與機砲摧毀全部地面目標。SA-8 射程約 10 km、防空砲約 2.5 km：先拔除防空，或貼地飛行躲在山後接近。',
    setup(world) {
      const C = new Vec3(15500, 0, -14500);
      const p0 = new Vec3(3000, 3200, 6000);
      U.spawnPlayer(world, p0, hdgTo(p0, C), 235, F16_STRIKE);
      selectAG(world);
      const rnd = GR.seeded(21);
      const road = [new Vec3(15000, 0, -10600), new Vec3(15100, 0, -14500), new Vec3(14900, 0, -18800)];
      this.targets = GR.convoy(world, ['TANK', 'TRUCK', 'TRUCK', 'TRUCK'], road, { speed: 7, gap: 40, name: '車隊' });
      const sam = GR.findSpot(17300, -14200, 700, 'land', rnd);
      this.targets.push(GR.spawn(world, 'SAM', sam.x, sam.z, 4.2, { callsign: 'SA-8' }));
      for (const [x, z] of [[14200, -12600], [16300, -17300]]) {
        const p = GR.findSpot(x, z, 500, 'land', rnd);
        this.targets.push(GR.spawn(world, 'AAA', p.x, p.z, rnd() * 6, { callsign: 'ZSU-23-4' }));
      }
      this.helos = [T2.spawnHeli(world, new Vec3(15200, 0, -13800), 2.5, { callsign: 'HIND 1', home: new Vec3(15200, 0, -13800), r: 1600 }),
        T2.spawnHeli(world, new Vec3(16200, 0, -15800), 0.8, { callsign: 'HIND 2', home: new Vec3(16000, 0, -15800), r: 1300, agl: 180 })];
      this.capT = 100; this.capDone = false;
      world.msg('目標區：方位 ' + String(Math.round(((hdgTo(p0, C) / DEG) + 360) % 360)).padStart(3, '0') + '，約 ' + Math.round(p0.dist(C) / 1000) + ' km。摧毀全部 7 個地面目標', 'alert', 7);
      world.msg('已選擇 AGM-65：機頭對準目標後按 T 鎖定、按 Space 發射', 'info', 7);
    },
    update(world, dt) {
      hooks(world, this, dt);
      if (world.over) return;
      // 一段時間後敵方派出 MiG-21 支援
      this.capT -= dt;
      if (!this.capDone && this.capT <= 0) {
        this.capDone = true;
        const P = world.player;
        const pos = new Vec3(P.pos.x + 30000, 5000, P.pos.z - 26000);
        const e = U.spawnEnemy(world, 'MIG21', pos, hdgTo(pos, P.pos), 240, U.MIG21_LD, 'FISHBED 1');
        world.ai.get(e).patrolAlt = 5000;
        world.msg('一架 MiG-21 從東北方起飛攔截！', 'alert', 5);
      }
      const left = alive(this.targets);
      if (left !== this.left) {
        if (this.left !== undefined && left > 0) world.msg('剩餘地面目標：' + left, 'info', 3);
        this.left = left;
      }
      if (left === 0) world.over = { result: 'win', reason: '地面目標全數摧毀', t: world.time };
    }
  };

  const ANTISHIP = {
    id: 'antiship', title: '反艦作戰', tag: '擊沉護衛艦 + 2 艘巡邏艇',
    desc: '一支敵方艦隊進入海灣：一艘配備 SA-N-7 艦對空飛彈（射程約 24 km）與近迫武器的護衛艦、兩艘飛彈巡邏艇，以及一艘貨輪。擊沉護衛艦與兩艘巡邏艇。護衛艦需要兩到三枚 AGM-65。提示：雷達看不到貼著海面（約 25 m 以下）飛行的飛機——低空掠海接近，再拉起發射。',
    setup(world) {
      const C = new Vec3(-3000, 0, -19000);
      const p0 = new Vec3(21000, 2200, -5000);
      U.spawnPlayer(world, p0, hdgTo(p0, C), 240, F16_STRIKE);
      selectAG(world);
      const rnd = GR.seeded(33);
      const loop = [new Vec3(-2000, 0, -21000), new Vec3(-9000, 0, -21500), new Vec3(-10000, 0, -15500), new Vec3(-3000, 0, -14500)];
      const fp = GR.findSpot(C.x, C.z, 600, 'sea', rnd, 90);
      const frig = GR.spawn(world, 'FRIGATE', fp.x, fp.z, 4.6, { route: loop, speed: 7, callsign: '護衛艦' });
      const pts = [GR.findSpot(C.x + 2200, C.z + 1800, 700, 'sea', rnd, 40), GR.findSpot(C.x - 2500, C.z + 2600, 700, 'sea', rnd, 40)];
      const boats = pts.map((p, i) => GR.spawn(world, 'PATROL', p.x, p.z, 4.6, { route: loop.map(v => v.clone().add(new Vec3(i ? -1800 : 1800, 0, i ? 1500 : 1200))), speed: 9, callsign: '巡邏艇 ' + (i + 1) }));
      const cp = GR.findSpot(C.x - 6000, C.z - 3000, 1500, 'sea', rnd, 90);
      this.cargo = GR.spawn(world, 'CARGO', cp.x, cp.z, 1.5, { route: [cp, new Vec3(cp.x + 9000, 0, cp.z + 1000)], loop: false, speed: 5, callsign: '貨輪' });
      this.targets = [frig, ...boats];
      world.msg('艦隊位置：方位 ' + String(Math.round(((hdgTo(p0, C) / DEG) + 360) % 360)).padStart(3, '0') + '，約 ' + Math.round(p0.dist(C) / 1000) + ' km', 'alert', 7);
      world.msg('護衛艦防空飛彈射程 24 km：貼海面低飛接近可躲過雷達', 'info', 8);
    },
    update(world, dt) {
      hooks(world, this, dt);
      if (world.over) return;
      const left = alive(this.targets);
      if (left !== this.left) {
        if (this.left !== undefined && left > 0) world.msg('剩餘目標艦：' + left, 'info', 3);
        this.left = left;
      }
      if (left === 0) world.over = { result: 'win', reason: '敵方艦隊已被擊沉' + (this.cargo.alive ? '' : '（連貨輪也沒放過）'), t: world.time };
    }
  };

  const BOMBER = {
    id: 'bomber', title: '攔截轟炸機', tag: '2 架 Tu-95 + MiG-21 護航',
    desc: '兩架 Tu-95 轟炸機在 2 架 MiG-21 護航下從北方 80 公里處直撲基地。必須在牠們飛抵基地 8 公里內之前擊落兩架轟炸機。Tu-95 很耐打（約需 2 枚飛彈），尾部有機砲塔，不要從正後方近距離接近。',
    setup(world) {
      U.spawnPlayer(world, new Vec3(0, 7500, -6000), 0, 260, U.F16_BVR);
      const route = [new Vec3(0, 0, -30000), new Vec3(0, 0, 0)];
      this.bombers = [
        T2.spawnBomber(world, new Vec3(-3500, 9400, -82000), Math.PI, route.map(v => v.clone().add(new Vec3(-1500, 0, 0))), { callsign: 'BEAR 1', alt: 9400 }),
        T2.spawnBomber(world, new Vec3(2500, 9100, -85000), Math.PI, route.map(v => v.clone().add(new Vec3(1500, 0, 0))), { callsign: 'BEAR 2', alt: 9100 })
      ];
      for (const [x, z, cs] of [[-2500, -76000, 'FISHBED 1'], [2800, -78000, 'FISHBED 2']]) {
        const e = U.spawnEnemy(world, 'MIG21', new Vec3(x, 9800, z), Math.PI, 250, U.MIG21_LD, cs);
        const ai = world.ai.get(e); ai.patrolAlt = 9800; ai.wp = new Vec3(x, 9800, -20000);
      }
      world.msg('2 架轟炸機 + 2 架護航機，方位 360，約 80 km，高度 31,000 ft', 'alert', 7);
      world.msg('轟炸機飛抵基地 8 km 內任務就失敗', 'warn', 7);
    },
    update(world, dt) {
      hooks(world, this, dt);
      if (world.over) return;
      let minD = Infinity;
      for (const b of this.bombers) if (b.alive) minD = Math.min(minD, Math.hypot(b.pos.x, b.pos.z));
      if (minD < 8000) { world.over = { result: 'lose', reason: '轟炸機飛抵基地上空', t: world.time }; return; }
      for (const k of [40000, 25000, 15000]) {
        if (minD < k && !this['w' + k]) { this['w' + k] = true; world.msg('轟炸機距離基地 ' + Math.round(minD / 1000) + ' km！', 'alert', 4); }
      }
      if (alive(this.bombers) === 0) world.over = { result: 'win', reason: '轟炸機全數擊落', t: world.time };
    }
  };

  const L = FL.MISSIONS, i = L.findIndex(m => m.id === 'survival');
  L.splice(i < 0 ? L.length : i, 0, STRIKE, ANTISHIP, BOMBER);
})(window.FL);
