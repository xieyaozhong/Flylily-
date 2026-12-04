'use strict';
/* 任務定義 */
(function (FL) {
  const { Vec3, DEG, rand } = FL;
  const KT = 1 / 1.943844;

  function loadout(ac, list) {
    const st = ac.t.stations;
    const slots = { tip: st.tip.slice(), wing: st.wing.slice() };
    ac.loadout = [];
    for (const [type, where] of list) {
      const pos = slots[where].shift();
      if (pos) ac.loadout.push({ type, pos, fired: false });
    }
  }
  const F16_BFM = [['AIM-9X', 'tip'], ['AIM-9X', 'tip']];
  const F16_BVR = [['AIM-9X', 'tip'], ['AIM-9X', 'tip'], ['AIM-120C', 'wing'], ['AIM-120C', 'wing'], ['AIM-120C', 'wing'], ['AIM-120C', 'wing']];
  const F16_MIX = [['AIM-9X', 'tip'], ['AIM-9X', 'tip'], ['AIM-120C', 'wing'], ['AIM-120C', 'wing']];
  const RED_BFM = [['R-73', 'tip'], ['R-73', 'tip']];
  const RED_BVR = [['R-73', 'tip'], ['R-73', 'tip'], ['R-77', 'wing'], ['R-77', 'wing']];
  const F16_FREE = [['AIM-9X', 'tip'], ['AIM-9X', 'tip'], ['AIM-120C', 'wing'], ['AIM-120C', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing']];
  const MIG21_LD = [['R-60', 'tip'], ['R-60', 'tip'], ['R-60', 'wing'], ['R-60', 'wing']];

  function spawnPlayer(world, pos, hdg, speed, ld, onGround) {
    // 機庫：使用玩家選的飛行器與升級
    if (FL.hangar && !world.tutorial) return FL.hangar.spawnPlayer(world, pos, hdg, speed, ld, onGround);
    const p = new FL.Aircraft('F16', { side: 'blue', callsign: 'VIPER 1', player: true });
    loadout(p, ld);
    p.place(pos, hdg, 0, 0, speed, onGround);
    if (!onGround) { p.ctl.throttle = 0.72; p.eng.core = 0.9; }
    world.setPlayer(p);
    return p;
  }

  function spawnEnemy(world, type, pos, hdg, speed, ld, callsign) {
    const e = new FL.Aircraft(type, { side: 'red', callsign });
    loadout(e, ld);
    e.place(pos, hdg, 0, 0, speed);
    e.ctl.throttle = 0.8; e.eng.core = 0.95;
    e.fuel = e.t.fuelMax * 0.7;
    world.addAircraft(e, world.settings.difficulty);
    return e;
  }

  function enemiesLeft(world) { return world.aircraft.filter(a => a.side === 'red' && a.alive && !a.easter).length; }

  // 彩蛋：聖誕老人。自由飛行／生存模式在 12 月自動出現；開啟聖誕模式後所有空戰任務都會出現
  function santaHook(world, M, dt, mode) {
    if (!FL.santa || M.santaDone) return;
    const fest = FL.santa.festive(), dec = FL.santa.isDecember();
    const ok = mode === 'other' ? fest : (fest || dec);
    if (!ok) { M.santaDone = true; return; }
    M.santaT = (M.santaT || 0) + dt;
    if (M.santaT > (mode === 'free' ? 25 : mode === 'survival' ? 50 : 20)) {
      M.santaDone = true;
      FL.santa.spawn(world, null, mode === 'free' ? 7000 : 9000);
    }
  }

  function checkPlayerDead(world, M) {
    const p = world.player;
    if (!p.alive && !world.over) {
      M.deadT = (M.deadT || 0) + 1 / 120;
      if (p.crashed || M.deadT > 6) world.over = { result: 'lose', reason: p.crashReason || ('被' + (p.killCause || '擊落')), t: world.time };
    }
  }

  const MISSIONS = [
    {
      id: 'free', title: '自由飛行', tag: '熟悉操控',
      desc: '以 F-16C 自由飛行，沒有會攻擊你的敵人。基地跑道 36/18 就在正前方約 12 公里。附近有練習用目標：海灣上空盤旋的偵察無人機、海上的貨輪、跑道西南方的卡車。試試自動追擊（K）、瞄準鏡（X）與 AGM-65。',
      setup(world) {
        spawnPlayer(world, new Vec3(0, 3000, 14000), 0, 230, F16_FREE);
        world.msg('自由飛行：基地位於正北方 12 km', 'info', 6);
        // 練習目標（不會反擊）
        if (FL.types2) {
          const u = FL.types2.spawnUAV(world, new Vec3(-4000, 2200, -9000), { r: 2600, speed: 52, callsign: '練習無人機' });
          void u;
        }
        if (FL.ground) {
          const rnd = FL.ground.seeded(7);
          const p = FL.ground.findSpot(-7000, 2600, 900, 'land', rnd);
          for (let i = 0; i < 3; i++) FL.ground.spawn(world, 'TRUCK', p.x + i * 14, p.z + i * 9, 1.1, { passive: true, callsign: '練習卡車 ' + (i + 1) });
          const sp = FL.ground.findSpot(-7000, -13000, 1500, 'sea', rnd, 80);
          FL.ground.spawn(world, 'CARGO', sp.x, sp.z, 1.4, { passive: true, speed: 5, route: [sp, new Vec3(sp.x + 6000, 0, sp.z - 2500)], loop: false, callsign: '練習貨輪' });
        }
        world.msg('練習目標：無人機（海灣上空）、貨輪（海上）、卡車（跑道西南方）', 'dim', 7);
      },
      update(world, dt) { checkPlayerDead(world, this); santaHook(world, this, dt, 'free'); if (FL.eggs) FL.eggs.hook(world, this, dt, 'free'); }
    },
    {
      id: 'pattern', title: '起降訓練', tag: '起飛 → 航線 → 落地',
      desc: '從 36 號跑道起飛，爬升、繞一圈航線後回場落地並完全停止。重點：抬頭速度約 150 kt、進場攻角 13°、下沉率 < 600 fpm。',
      setup(world) {
        const y = FL.terrain.surface(0, 1430) + 2.0;
        spawnPlayer(world, new Vec3(0, y, 1430), 0, 0, F16_BFM, true);
        this.stage = 0; this.airT = 0; this.maxAlt = 0;
        world.msg('油門推到底（R / Shift），放開煞車（B）開始滑跑', 'info', 8);
      },
      update(world, dt) {
        const p = world.player;
        checkPlayerDead(world, this);
        if (!p.alive || world.over) return;
        this.maxAlt = Math.max(this.maxAlt, p.data.agl);
        const steps = [
          () => p.data.cas > 140 * KT ? '抬頭！輕拉桿至俯仰 10°' : null,
          () => !p.onGround && p.data.agl > 15 ? '正爬升 — 收起落架（G）' : null,
          () => p.gearPos < 0.1 ? '爬升至 3,000 ft，向左轉入航線' : null,
          () => p.data.agl > 850 ? '很好！轉回基地，對準跑道延長線，放起落架（G）' : null,
          () => p.gearPos > 0.95 && p.data.agl < 600 ? '進場：保持 13° 攻角（HUD 的 AOA 托架）、對準跑道中線' : null,
          () => p.onGround && this.maxAlt > 400 ? '已接地 — 收油門、踩煞車（B）' : null,
          () => p.onGround && p.data.gs < 2 && FL.terrain.onRunway(p.pos.x, p.pos.z) ? 'done' : null
        ];
        if (this.stage < steps.length) {
          const r = steps[this.stage]();
          if (r === 'done') {
            world.over = { result: 'win', reason: '落地並安全停止', t: world.time };
          } else if (r) {
            world.msg(r, 'info', 7);
            this.stage++;
          }
        }
        if (this.stage >= 6 && p.onGround && p.data.gs < 2 && !FL.terrain.onRunway(p.pos.x, p.pos.z) && !world.over) {
          world.over = { result: 'win', reason: '已停止（不在跑道上）', t: world.time };
        }
      }
    },
    {
      id: 'bfm', title: '近距纏鬥 1v1', tag: '機砲 + AIM-9X',
      desc: '中立態勢迎頭交會：你與一架 Su-27 在 4,500 公尺高度相距 7 公里對頭飛行。只有 2 枚 AIM-9X 與 M61 機砲。管理好能量、別被咬尾。',
      setup(world) {
        spawnPlayer(world, new Vec3(0, 4500, -18000), 0, 240, F16_BFM);
        const e = spawnEnemy(world, 'SU27', new Vec3(400, 4600, -25000), Math.PI, 240, RED_BFM, 'BANDIT 1');
        world.ai.get(e).patrolAlt = 4500;
        world.msg('FIGHT\'S ON！對頭交會，距離 7 km', 'alert', 5);
      },
      update(world, dt) {
        checkPlayerDead(world, this);
        santaHook(world, this, dt, 'other');
        if (FL.eggs) FL.eggs.hook(world, this, dt, 'other');
        if (!world.over && enemiesLeft(world) === 0) world.over = { result: 'win', reason: '擊落敵機', t: world.time };
      }
    },
    {
      id: 'bvr', title: '超視距攔截', tag: '4 架敵機 · AIM-120C',
      desc: '四架敵機（2×Su-27、2×MiG-29）從北方 80 公里處來襲，攜帶 R-77 主動雷達飛彈。用雷達鎖定（T）後發射 AIM-120C，發射後轉向側飛（crank）以避開對方飛彈。',
      setup(world) {
        spawnPlayer(world, new Vec3(0, 8000, -8000), 0, 270, F16_BVR);
        const L = [['SU27', -1500, 9000, -88000, 'BANDIT 1'], ['SU27', 1500, 9100, -89500, 'BANDIT 2'],
          ['MIG29', -6000, 8200, -92000, 'BANDIT 3'], ['MIG29', 6000, 8300, -93000, 'BANDIT 4']];
        for (const [t, x, y, z, cs] of L) {
          const e = spawnEnemy(world, t, new Vec3(x, y, z), Math.PI, 260, RED_BVR, cs);
          const ai = world.ai.get(e);
          ai.wp = new Vec3(x * 0.3, y, -5000); ai.patrolAlt = y;
        }
        world.msg('4 個目標，方位 360，80 km，高度 28,000 ft', 'alert', 6);
      },
      update(world, dt) {
        checkPlayerDead(world, this);
        santaHook(world, this, dt, 'other');
        if (FL.eggs) FL.eggs.hook(world, this, dt, 'other');
        if (!world.over && enemiesLeft(world) === 0) world.over = { result: 'win', reason: '全數擊落', t: world.time };
      }
    },
    {
      id: 'survival', title: '無盡生存', tag: '一波比一波多',
      desc: '敵機一波接一波從四面八方出現，每清空一波就重新掛彈、補油。你能撐過幾波？',
      setup(world) {
        spawnPlayer(world, new Vec3(0, 5000, -15000), 0, 240, F16_MIX);
        this.wave = 0; this.nextT = 3;
      },
      spawnWave(world) {
        this.wave++;
        const n = Math.min(this.wave, 6);
        const p = world.player;
        for (let i = 0; i < n; i++) {
          const a = rand(0, Math.PI * 2), d = rand(14000, 26000);
          const pos = new Vec3(p.pos.x + Math.sin(a) * d, Math.max(3000, p.pos.y + rand(-1500, 1500)), p.pos.z - Math.cos(a) * d);
          const r = Math.random();
          const type = this.wave > 1 && r < 0.25 ? 'MIG21' : r < 0.62 ? 'SU27' : 'MIG29';
          const e = spawnEnemy(world, type, pos, a + Math.PI, 240, type === 'MIG21' ? MIG21_LD : this.wave > 2 ? RED_BVR : RED_BFM, 'BANDIT ' + this.wave + '-' + (i + 1));
          world.ai.get(e).patrolAlt = pos.y;
        }
        world.msg('第 ' + this.wave + ' 波：' + n + ' 架敵機', 'alert', 5);
        this.waveScore = this.wave;
      },
      update(world, dt) {
        checkPlayerDead(world, this);
        santaHook(world, this, dt, 'survival');
        if (FL.eggs) FL.eggs.hook(world, this, dt, 'survival');
        if (world.over) { world.over.reason = '撐過 ' + Math.max(0, this.wave - 1) + ' 波'; return; }
        if (enemiesLeft(world) === 0) {
          if (this.nextT === null) {
            this.nextT = 6;
            const p = world.player;
            for (const st of p.loadout) st.fired = false;
            p.gunRounds = p.t.gun.rounds; p.flares = Math.max(p.flares, p.cmMax || 30); p.chaff = Math.max(p.chaff, p.cmMax || 30);
            p.fuel = Math.min(p.t.fuelMax, p.fuel + p.t.fuelMax * 0.5);
            p.hp = Math.min(100, p.hp + 30);
            if (this.wave > 0) world.msg('波次清除！重新掛彈、補油', 'ok', 5);
          }
          this.nextT -= dt;
          if (this.nextT <= 0) { this.nextT = null; this.spawnWave(world); }
        }
      }
    }
  ];

  FL.MISSIONS = MISSIONS;
  FL.missionUtil = { loadout, spawnPlayer, spawnEnemy, enemiesLeft, checkPlayerDead, santaHook, MIG21_LD, F16_BVR, F16_MIX };
})(window.FL);
