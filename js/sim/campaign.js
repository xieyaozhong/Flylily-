'use strict';
/*
 * 戰區作戰：把所有模式整合成一個開放戰區（新手教學除外）。
 * 由「戰況等級」與各種條件決定每種敵人何時出動：
 *   自由飛行 / 起降（回基地整備）/ 空戰 / 超視距 / 對地攻擊 / 反艦 / 攔截轟炸機 / 兩隻 Boss / 生存（敵機波次）
 * 目標：保住基地（耐久 100%）、擊倒最終 Boss 熔岩巨人。被擊落時有備用機（兩架）。
 */
(function (FL) {
  const { Vec3, DEG, clamp, rand } = FL;
  const U = FL.missionUtil, GR = FL.ground, T2 = FL.types2, BS = FL.bosses;

  const RED_BFM = [['R-73', 'tip'], ['R-73', 'tip']];
  const RED_BVR = [['R-73', 'tip'], ['R-73', 'tip'], ['R-77', 'wing'], ['R-77', 'wing']];
  const PLAYER_LD = [['AIM-9X', 'tip'], ['AIM-9X', 'tip'], ['AIM-120C', 'wing'], ['AIM-120C', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing'], ['AGM-65', 'wing']];
  const BASE = new Vec3(0, 0, 0);
  const CONVOY_C = new Vec3(15500, 0, -14500);
  const BAY = new Vec3(-3000, 0, -19000);
  const CVN_POS = new Vec3(-8500, 0, -6500);                 // 友軍航艦停泊點（船艏朝北，從南方進場）
  const START = new Vec3(0, 0, 1430), HOLD_MAX = 90;         // 開場位置：36 號跑道頭（朝北）；在地面上最多等 90 秒戰況才開始
  const CVR_ROUTE = [new Vec3(-10000, 0, -27500), new Vec3(2000, 0, -28000), new Vec3(2000, 0, -24000), new Vec3(-10000, 0, -23500)];
  const hdgTo = (from, to) => Math.atan2(to.x - from.x, -(to.z - from.z));
  const brg = (from, to) => String(Math.round(((hdgTo(from, to) / DEG) + 360) % 360)).padStart(3, '0');
  const km = (a, b) => (Math.hypot(a.x - b.x, a.z - b.z) / 1000).toFixed(0);

  const SCORE = { SU27: 100, MIG29: 100, MIG21: 80, MI24: 60, UAV: 40, TU95: 250, TANK: 60, TRUCK: 30, SAM: 120, AAA: 90, FRIGATE: 300, PATROL: 120, CARGO: 50,
    UFO: 300, MONSTER: 1500, GIANT: 2500, EAGLE: 800, CVR: 1000, TENTACLE: 60, NIDHOGG: 5000 };
  // 戰況等級：時間（秒）或分數，先達到者升級
  const LEVELS = [null, { t: 0, s: 0 }, { t: 150, s: 300 }, { t: 360, s: 900 }, { t: 600, s: 1800 }, { t: 840, s: 2800 }, { t: 1200, s: 4200 }];
  const LV_NAME = ['', '偵察', '巡邏', '交戰', '空襲', '海怪', '決戰'];

  // 每種敵人的出發條件（也顯示在選單簡報）
  const RULES = [
    ['偵察無人機', '開場即在海灣上空盤旋；被擊落 90 秒後補上（戰況 3 起最多 2 架）。無人機還在空中時，敵方戰鬥機出動速度加倍'],
    ['補給車隊 + SA-8 + 2 × ZSU-23-4', '開場即部署在海灣東岸平原；全數摧毀 3 分鐘後重新部署'],
    ['Mi-24 攻擊直升機 × 2', '你飛進車隊 15 km 內時起飛護衛（每批車隊一次）'],
    ['MiG-21 巡邏 × 2', '戰況 2，或你摧毀第一個地面目標時；被全數擊落 150 秒後再派'],
    ['Su-27 / MiG-29 戰鬥機群', '戰況 3 起，空中沒有敵方戰鬥機 50 秒後出動；戰況越高數量越多，戰況 5 起帶 R-77 中程飛彈'],
    ['友軍航空母艦', '開場即停泊在基地西北方 10 km 的海灣（船艏朝北，從南方進場）。降落斜角甲板會自動勾住攔截索，停妥收油門即由甲板人員整備（彈藥、油料、機體），整備後推到全推力彈射起飛。被擊沉時基地耐久 −20%'],
    ['敵方艦隊（護衛艦 + 2 巡邏艇）', '戰況 3 起駛入海灣；全數擊沉 6 分鐘後重新集結'],
    ['敵方航空母艦', '戰況 3 起在海灣北方外海巡航；約每 105 秒彈射 2 架艦載機（空中同時最多 4 架；新手 2、王牌 6）。約 4 枚 AGM-65 可擊沉，擊沉 8 分鐘後新的航艦會再來'],
    ['Tu-95 轟炸機 × 2（MiG-21 護航）', '戰況 4 起，每 6 分鐘一波從北方 80 km 來襲；飛抵基地 8 km 內投彈，基地耐久 −30%'],
    ['深海巨怪（Boss）', '戰況 5；出現在海灣追擊兩艘我方貨輪，每艘被拖入海底基地耐久 −15%。牠會攻擊所有船艦（包括敵方艦隊與兩邊的航艦），船艦的防空砲也會對牠開火'],
    ['巨怪觸手', '巨怪出現後，每 9–14 秒從海中竄出觸手：在低空（900 m 以下）飛越海面的飛機前方，或船艦旁邊；可以打斷（巨怪 −40）'],
    ['熔岩巨人', '戰況 6，或擊敗深海巨怪後；從東南山區走向基地，走到就基地全毀'],
    ['巨龍「尼格霍格」（真・最終 Boss）', '擊倒熔岩巨人約 6 秒後，從牠倒下的地方破土而出。擊敗牠才算戰區勝利；你離牠超過 8 km 時（或每 4 次攻擊一次）會飛去焚燒基地，每秒基地耐久 −3%'],
    ['巨鷹王（隱藏 Boss）', '任何時候累計擊落 20 隻鳥（機砲、飛彈爆炸、鳥擊都算）就會現身；擊敗後再擊落 30 隻鳥會再出現'],
    ['流彈不分敵我', '飛彈會被擋在中間的飛機吸走，敵機可能打下自己人（借刀殺人：半價計分）；你也打得到友軍（−100 分）。尼格霍格會轉頭燒掉正面射來的飛彈——從側後方、或趁牠吐息時射'],
    ['打得壞的基地', '機庫、塔台、油槽、停著的戰機、車輛都打得壞，油槽和彈藥車會殉爆；設施被毀扣基地耐久（自己炸的還扣分）。基地耐久下降時，基地裡真的會有東西被炸掉'],
    ['森林大火', '爆炸、墜機、火球、龍焰落在樹林裡會起火，順風蔓延、燒成焦土；火場裡的車輛會被燒壞，低空穿越會被烤傷']
  ];
  const LEVEL_RULE = '戰況等級依時間或分數升級（先到者）：2 級 2.5 分鐘 / 300 分、3 級 6 分鐘 / 900 分、4 級 10 分鐘 / 1,800 分、5 級 14 分鐘 / 2,800 分、6 級 20 分鐘 / 4,200 分（新手難度時間 ×1.35、王牌 ×0.75）。';

  // 測試存檔：網址加 ?save=<key> 時，戰區作戰直接從存檔的戰況開始（main.js 設定 FL.testSave）
  const SAVES = {
    dragon: {
      title: '巨龍測試存檔',
      note: '戰況 6、分數 9,000；熔岩巨人已經倒下，約 3 秒後巨龍「尼格霍格」從東南方山區破土而出。你在基地東南方 3,000 m 高空朝牠飛去，飛彈已補滿；其他敵機延後出動。',
      apply(M, w) {
        M.level = 6; M.t = LEVELS[6].t * M.pace; M.score = 9000;
        M.capOn = true; M.capT = 0; M.fleetOn = true; M.fleetT = 0; M.raids = 1; M.raidT = 0; M.waveT = 240;
        M.monster = { alive: false, gone: true, base: new Vec3(-3200, 0, -15800) };
        M.giant = { alive: false, gone: true, base: new Vec3(5400, 0, 6000) };
        M.dragonT = 3.01;
        w.player.place(new Vec3(1500, 3000, 1500), Math.atan2(5400 - 1500, -(6000 - 1500)), 0, 0, 230);
        w.player.ctl.throttle = 0.85;
        w.msg('已載入巨龍測試存檔：熔岩巨人已倒下……', 'ok', 6);
      }
    },
    boss: {
      title: '雙 Boss 測試存檔',
      note: '戰況 6、分數 4,200；深海巨怪（約 8 秒後浮出水面）與熔岩巨人都已出現，敵方航艦也在北方外海。你在基地北方上空朝北飛：海怪在前方海灣追貨輪，巨人在後方東南山區走向基地，友軍航艦在左前方可降落整備。其他敵機要 1.5 分鐘以上才陸續出動。',
      apply(M, w) {
        M.level = 6; M.t = LEVELS[6].t * M.pace; M.score = LEVELS[6].s;
        // 其他兵力延後，先專心打 Boss
        M.capOn = true; M.capT = 0; M.fleetOn = true; M.fleetT = 0; M.raids = 1; M.raidT = 0; M.waveT = 180;
        w.player.place(new Vec3(0, 2500, -1500), 0, 0, 0, 230);
        w.player.ctl.throttle = 0.85;
        M.spawnMonster(8);
        M.spawnGiant();
        M.spawnCVR(); M.cvr.launchT = 100;
        w.msg('已載入測試存檔：戰況 6，深海巨怪與熔岩巨人都已出現', 'ok', 7);
      }
    }
  };

  const THEATER = {
    id: 'theater', title: '戰區作戰', tag: '全部敵人 · 開放戰區',
    desc: '所有模式整合在同一個戰區：你從基地的 36 號跑道起飛，可以自由飛行、回基地起降整備、攔截敵機、攻擊地面車隊與艦隊、擋下轟炸機，最後迎戰兩隻 Boss。敵人會依戰況與條件陸續出動（見下方），擊落 / 摧毀敵人得分，分數越高戰況升級越快。保住基地（耐久 100%）並擊倒最終 Boss 熔岩巨人即勝利；被擊落時有兩架備用機。彈藥用完按 N 呼叫空投，或降落回基地整備。',
    rules: RULES, levelRule: LEVEL_RULE,

    setup(world) {
      this.w = world; world.theater = this;
      this.t = 0; this.score = 0; this.level = 1; this.base = 100; this.lives = 2; this.deadT = 0;
      const d = world.settings.difficulty;
      this.pace = d === 'rookie' ? 1.35 : d === 'ace' ? 0.75 : 1;
      this.uavs = []; this.uavT = [0, 0];
      this.site = []; this.siteT = 0; this.siteGen = 0; this.helos = []; this.helosGen = -1;
      this.cap = []; this.capT = 0; this.capOn = false;
      this.fighters = []; this.waveT = 50; this.waves = 0;
      this.fleet = []; this.fleetT = 0; this.fleetOn = false;
      this.raid = []; this.raidT = 0; this.raids = 0;
      this.monster = null; this.ships = []; this.giant = null; this.winT = 0;
      this.cvn = null; this.cvr = null; this.cvrT = 0; this.cvrs = 0;
      const save = FL.testSave && SAVES[FL.testSave], ground = !save && !FL.testAir;
      // 開場停在基地 36 號跑道頭，自己推油門起飛；戰況的時鐘等你離地才開始走
      //（測試存檔、網址加 ?air=1 的測試用開場直接在空中）
      this.hold = ground; this.holdT = 0;
      this.spawnPlayer(ground);
      // 計分：包裝擊落 / 摧毀的處理
      const self = this, ok = world.onKill.bind(world), og = world.onGroundKill.bind(world);
      world.onKill = function (v, k, wpn) { ok(v, k, wpn); if (k && k.isPlayer) self.addScore(v); else if (v.baited) self.addScore(v, 0.5); };      // 借刀殺人（引開的飛彈打下敵人自己人）：半價
      world.onGroundKill = function (u, k, wpn) { og(u, k, wpn); if (k && k.isPlayer) self.addScore(u); else if (u.baited) self.addScore(u, 0.5); if (k && k.isPlayer && !u.isBoss) self.firstGround = true; };
      // 開場兵力
      this.spawnCVN();
      this.spawnUAV(0);
      this.spawnSite();
      if (save) { this.save = FL.testSave; save.apply(this, world); return; }
      world.msg('戰區作戰：保衛基地，擊倒所有來犯之敵', 'alert', 6);
      if (!ground) { this.brief(); return; }
      const P = world.player, ui = world.ui || {};
      if (P.isJetpack) world.msg('你在基地 36 號跑道頭：' + (ui.touch ? '搖桿往上推' : '按住 ↑') + '就能離地', 'info', 9);
      else world.msg('你在基地 36 號跑道頭：' + (ui.touch ? '油門滑桿推到頂' : '油門推到底（R / Shift）') + (ui.ctrl === 'easy' ? '就會起飛' : '開始滑跑，速度夠了再輕拉桿離地'), 'info', 12);
    },

    // 離地後才報戰區情資（滑跑時畫面不要塞滿字）
    brief() {
      const world = this.w, at = world.player.pos;
      world.msg('偵察無人機在海灣上空（方位 ' + brg(at, new Vec3(-4000, 0, -9000)) + '）；敵方車隊在海灣東岸（方位 ' + brg(at, CONVOY_C) + '，' + km(at, CONVOY_C) + ' km）', 'info', 9);
      world.msg('友軍航艦停泊在海灣（方位 ' + brg(at, CVN_POS) + '，' + km(at, CVN_POS) + ' km）：可降落甲板整備', 'ok', 8);
    },

    // ground：開場停在 36 號跑道頭；備用機（被擊落後）在基地南方 14 km 的空中接手
    spawnPlayer(ground) {
      const P = ground ? U.spawnPlayer(this.w, new Vec3(START.x, 0, START.z), 0, 0, PLAYER_LD, true) : U.spawnPlayer(this.w, new Vec3(0, 3000, 14000), 0, 230, PLAYER_LD);
      P.callsign = 'VIPER ' + (3 - this.lives);
      return P;
    },

    addScore(v, mul = 1) {
      const key = v.isUFO ? 'UFO' : v.isEagle ? 'EAGLE' : v.isDragon ? 'NIDHOGG' : v.isBoss ? (v instanceof BS.Giant ? 'GIANT' : 'MONSTER') : v.typeKey;
      let pts = SCORE[key] || 0;
      if (v.side === 'blue') pts = mul === 1 ? -100 : 0;      // 誤擊友軍：扣分
      if (v.isSanta) pts = 0;
      pts = Math.round(pts * mul);
      if (!pts) return;
      // 連續擊落加成：20 秒內連殺，每連 +10%（上限 +50%），鼓勵積極進攻
      const now = this.w.time;
      this.streak = (now - (this.streakT || -99) < 20) ? (this.streak || 0) + 1 : 1;
      this.streakT = now;
      const bonus = pts > 0 ? Math.round(pts * Math.min(0.5, (this.streak - 1) * 0.1)) : 0;
      this.score = Math.max(0, this.score + pts + bonus);
      this.lastPts = { pts: pts + bonus, t: now };
      if (bonus > 0) this.w.msg('連續擊落 ×' + this.streak + '！連段加成 +' + bonus + ' 分', 'ok', 3);
    },

    /* ---------- 各種敵人的生成 ---------- */
    spawnUAV(i) {
      const C = i === 0 ? new Vec3(-4000, 2200, -9000) : new Vec3(9000, 2600, -6500);
      this.uavs[i] = T2.spawnUAV(this.w, C, { r: 2600, speed: 52, callsign: '無人機 ' + (i + 1), dir: i ? -1 : 1 });
    },
    spawnSite() {
      const w = this.w, rnd = GR.seeded(21 + this.siteGen * 7);
      const road = [new Vec3(15000, 0, -10600), new Vec3(15100, 0, -14500), new Vec3(14900, 0, -18800)];
      const site = GR.convoy(w, ['TANK', 'TRUCK', 'TRUCK', 'TRUCK'], road, { speed: 7, gap: 40, name: '車隊' });
      const sam = GR.findSpot(17300, -14200, 700, 'land', rnd);
      site.push(GR.spawn(w, 'SAM', sam.x, sam.z, 4.2, { callsign: 'SA-8' }));
      for (const [x, z] of [[14200, -12600], [16300, -17300]]) {
        const p = GR.findSpot(x, z, 500, 'land', rnd);
        site.push(GR.spawn(w, 'AAA', p.x, p.z, rnd() * 6, { callsign: 'ZSU-23-4' }));
      }
      this.site = site; this.siteGen++;
    },
    spawnHelos() {
      this.helos = [T2.spawnHeli(this.w, new Vec3(15200, 0, -13800), 2.5, { callsign: 'HIND 1', home: new Vec3(15200, 0, -13800), r: 1600 }),
        T2.spawnHeli(this.w, new Vec3(16200, 0, -15800), 0.8, { callsign: 'HIND 2', home: new Vec3(16000, 0, -15800), r: 1300, agl: 180 })];
      this.helosGen = this.siteGen;
      this.w.msg('兩架 Mi-24 攻擊直升機從車隊起飛護衛！', 'alert', 4);
    },
    spawnCAP() {
      const w = this.w, P = w.player;
      const base = new Vec3(P.pos.x + 26000, 5000, P.pos.z - 24000);
      this.cap = [0, 1].map(i => {
        const pos = base.clone().add(new Vec3(i * 1200, i * 300, i * 900));
        const e = U.spawnEnemy(w, 'MIG21', pos, hdgTo(pos, P.pos), 240, U.MIG21_LD, 'FISHBED ' + (i + 1));
        w.ai.get(e).patrolAlt = 5000;
        return e;
      });
      this.capOn = true;
      w.msg('兩架 MiG-21 從東北方起飛巡邏（方位 ' + brg(P.pos, base) + '）', 'alert', 4);
    },
    spawnWave() {
      const w = this.w, P = w.player;
      this.waves++;
      const bossUp = (this.monster && this.monster.alive) || (this.giant && this.giant.alive) || (FL.eagle && FL.eagle.active(w)) || (this.dragon && this.dragon.alive);
      let n = [0, 1, 1, 2, 2, 3, 4][this.level];
      if (bossUp) n = Math.min(n, 2);
      const a0 = rand(-1.6, 1.0), dist = rand(19000, 27000);
      const c = new Vec3(P.pos.x + Math.sin(a0) * dist, clamp(P.pos.y + rand(-600, 1500), 2000, 9000), P.pos.z - Math.cos(a0) * dist);
      const ld = this.level >= 5 ? RED_BVR : RED_BFM;
      this.fighters = [];
      for (let i = 0; i < n; i++) {
        const pos = c.clone().add(new Vec3(rand(-1500, 1500), rand(-300, 300), rand(-1500, 1500)));
        const type = Math.random() < 0.5 ? 'SU27' : 'MIG29';
        this.fighters.push(U.spawnEnemy(w, type, pos, hdgTo(pos, P.pos), 250, ld, 'BANDIT ' + this.waves + '-' + (i + 1)));
      }
      w.msg('第 ' + this.waves + ' 波敵機：' + n + ' 架戰鬥機，方位 ' + brg(P.pos, c) + '，' + km(P.pos, c) + ' km', 'alert', 5);
    },
    spawnFleet() {
      const w = this.w, rnd = GR.seeded(33 + this.fleetT | 0);
      const loop = [new Vec3(-2000, 0, -21000), new Vec3(-9000, 0, -21500), new Vec3(-10000, 0, -15500), new Vec3(-3000, 0, -14500)];
      const fp = GR.findSpot(BAY.x, BAY.z, 600, 'sea', rnd, 90);
      const frig = GR.spawn(w, 'FRIGATE', fp.x, fp.z, 4.6, { route: loop, speed: 7, callsign: '護衛艦' });
      const pts = [GR.findSpot(BAY.x + 2200, BAY.z + 1800, 700, 'sea', rnd, 40), GR.findSpot(BAY.x - 2500, BAY.z + 2600, 700, 'sea', rnd, 40)];
      const boats = pts.map((p, i) => GR.spawn(w, 'PATROL', p.x, p.z, 4.6, { route: loop.map(v => v.clone().add(new Vec3(i ? -1800 : 1800, 0, i ? 1500 : 1200))), speed: 9, callsign: '巡邏艇 ' + (i + 1) }));
      this.fleet = [frig, ...boats]; this.fleetOn = true;
      w.msg('敵方艦隊駛入海灣（方位 ' + brg(w.player.pos, BAY) + '，' + km(w.player.pos, BAY) + ' km）：護衛艦防空飛彈射程 24 km', 'alert', 6);
    },
    spawnRaid() {
      const w = this.w;
      this.raids++;
      const route = [new Vec3(0, 0, -30000), new Vec3(0, 0, 0)];
      const b = [
        T2.spawnBomber(w, new Vec3(-3500, 9400, -80000), Math.PI, route.map(v => v.clone().add(new Vec3(-1500, 0, 0))), { callsign: 'BEAR ' + (this.raids * 2 - 1), alt: 9400 }),
        T2.spawnBomber(w, new Vec3(2500, 9100, -83000), Math.PI, route.map(v => v.clone().add(new Vec3(1500, 0, 0))), { callsign: 'BEAR ' + (this.raids * 2), alt: 9100 })
      ];
      for (const [x, z, i] of [[-2500, -76000, 1], [2800, -78000, 2]]) {
        const e = U.spawnEnemy(w, 'MIG21', new Vec3(x, 9800, z), Math.PI, 250, U.MIG21_LD, 'ESCORT ' + i);
        const ai = w.ai.get(e); ai.patrolAlt = 9800; ai.wp = new Vec3(x, 9800, -20000);
      }
      this.raid = b;
      w.msg('空襲警報！兩架 Tu-95 轟炸機從北方 80 km 直撲基地（MiG-21 護航）', 'alert', 6);
      w.sound('launchWarn');
    },
    spawnCVN() {
      this.cvn = FL.carrier.spawn(this.w, 'CVN', CVN_POS.x, CVN_POS.z, 0, { side: 'blue', callsign: '航艦 曙光號' });
    },
    spawnCVR() {
      const w = this.w, self = this;
      this.cvrs++;
      const p = CVR_ROUTE[0];
      this.cvr = FL.carrier.spawn(w, 'CVR', p.x, p.z, Math.PI / 2, { side: 'red', route: CVR_ROUTE, speed: 6, callsign: '敵航艦', firstLaunch: 25,
        onLaunch(pos, hdg, cv) {
          cv.launched = (cv.launched || 0) + 1;
          return U.spawnEnemy(w, 'SU27', pos, hdg, 20, self.level >= 5 ? RED_BVR : RED_BFM, '艦載機 ' + self.cvrs + '-' + cv.launched);
        } });
      w.msg('敵方航空母艦出現在海灣北方外海（方位 ' + brg(w.player.pos, p) + '，' + km(w.player.pos, p) + ' km）：會定期彈射艦載機', 'alert', 6);
    },
    spawnMonster(surfaceIn) {
      const w = this.w, rnd = GR.seeded(77);
      const s1 = GR.findSpot(-1500, -12500, 800, 'sea', rnd, 90), s2 = GR.findSpot(-6500, -13000, 800, 'sea', rnd, 90);
      const route = (s) => [s, new Vec3(s.x + 2000, 0, s.z + 5000)];
      this.ships = [
        GR.spawn(w, 'CARGO', s1.x, s1.z, 2.6, { side: 'blue', passive: true, speed: 2.5, route: route(s1), loop: false, callsign: '貨輪 長榮' }),
        GR.spawn(w, 'CARGO', s2.x, s2.z, 2.6, { side: 'blue', passive: true, speed: 2.5, route: route(s2), loop: false, callsign: '貨輪 陽明' })
      ];
      const mp = GR.findSpot(-3200, -15800, 1500, 'sea', rnd, 80);
      this.monster = new BS.SeaMonster({ ships: this.ships, surfaceIn: surfaceIn || 20 });
      this.monster.place(mp.x, mp.z, hdgTo(mp, s1));
      w.ground.push(this.monster);
      w.msg('海灣出現巨大的海怪！牠正追著兩艘我方貨輪（方位 ' + brg(w.player.pos, mp) + '）', 'alert', 7);
      w.sound('roar', { pos: mp.clone() });
    },
    spawnDragon(at) {
      this.dragon = FL.dragon.spawn(this.w, at || new Vec3(5400, 0, 6000));
    },
    spawnGiant() {
      const w = this.w;
      const start = new Vec3(5400, 0, 6000);
      this.giant = new BS.Giant({ goal: BASE.clone(), speed: 10 });
      this.giant.place(start.x, start.z, hdgTo(start, BASE));
      w.ground.push(this.giant);
      w.msg('最終警報：熔岩巨人從東南方山區走向基地（約 8 km）！', 'alert', 8);
      w.sound('roar', { pos: start.clone() });
    },

    /* ---------- 每幀 ---------- */
    update(world, dt) {
      const w = world;
      this.t += dt;
      U.santaHook(w, this, dt, 'free');
      if (FL.eggs) FL.eggs.hook(w, this, dt, 'other');
      if (this.handlePlayer(dt) || w.over) return;
      const P = w.player;
      // 開場還在跑道上：戰況、敵軍增援、支線的時鐘都先不走（最多等 90 秒）
      if (this.hold) {
        this.holdT += dt;
        if (!P.onGround && (P.data.agl || 0) > 40 || this.holdT > HOLD_MAX) { this.hold = false; this.brief(); }
        else { this.t -= dt; return; }
      }
      // 戰況升級
      const nx = LEVELS[this.level + 1];
      if (nx && (this.t >= nx.t * this.pace || this.score >= nx.s) || (this.level === 5 && this.monster && !this.monster.alive)) {
        this.level++;
        w.msg('戰況升級：第 ' + this.level + ' 級「' + LV_NAME[this.level] + '」', 'warn', 4);
      }
      const alive = (list) => list.filter(a => a && a.alive && !a.gone);
      // 無人機
      for (let i = 0; i < (this.level >= 3 ? 2 : 1); i++) {
        const u = this.uavs[i];
        if (!u || !u.alive) { this.uavT[i] += dt; if (this.uavT[i] > (u ? 90 : 0)) { this.uavT[i] = 0; this.spawnUAV(i); } }
      }
      const uavUp = alive(this.uavs).length > 0;
      // 地面車隊與防空陣地
      if (!alive(this.site).length) {
        this.siteT += dt;
        if (this.siteT > 180) { this.siteT = 0; this.spawnSite(); w.msg('敵方在海灣東岸重新部署車隊與防空陣地', 'warn', 4); }
      }
      // 直升機：接近車隊時起飛
      if (this.helosGen !== this.siteGen && alive(this.site).length && Math.hypot(P.pos.x - CONVOY_C.x, P.pos.z - CONVOY_C.z) < 15000) this.spawnHelos();
      // MiG-21 巡邏
      if (!this.capOn && (this.level >= 2 || this.firstGround)) this.spawnCAP();
      else if (this.capOn && !alive(this.cap).length) { this.capT += dt; if (this.capT > 150) { this.capT = 0; this.spawnCAP(); } }
      // 戰鬥機波次
      if (this.level >= 3 && !alive(this.fighters).length) {
        this.waveT -= dt * (uavUp ? 2 : 1);
        if (this.waveT < 10 && !this.waveWarned) {
          this.waveWarned = true;
          w.msg('雷達警告：下一波敵機即將抵達' + (uavUp ? '（無人機還在空中，出動加速）' : ''), 'warn', 4);
        }
        if (this.waveT <= 0) { this.waveT = 50; this.waveWarned = false; this.spawnWave(); }
      }
      // 補給提示：飛彈打完或機體受損時提醒一次（每 90 秒最多一次）
      if (P.alive && this.t - (this.supplyHintT || -99) > 90) {
        const mslLeft = P.loadout.some(s2 => !s2.fired);
        if (!mslLeft || P.hp < 45) {
          this.supplyHintT = this.t; const call = w.ui && w.ui.touch ? '點「呼叫補給」' : '按 N 呼叫補給';
          if (P.hp < 45) w.msg('機體受損嚴重：' + call + '，或回基地整備', 'warn', 5);
          else if (!(w.supply && w.supply.canCall)) w.msg('飛彈已用完：稍後可' + call + '，或降落回基地 / 航艦整備', 'warn', 5);      // 可以呼叫時由 supply.js 提示
        }
      }
      // 艦隊
      if (this.level >= 3) {
        if (!this.fleetOn) this.spawnFleet();
        else if (!alive(this.fleet).length) { this.fleetT += dt; if (this.fleetT > 360) { this.fleetT = 0; this.spawnFleet(); } }
      }
      // 敵方航艦
      if (this.level >= 3) {
        if (!this.cvr) this.spawnCVR();
        else if (!this.cvr.alive) { this.cvrT += dt; if (this.cvrT > 480) { this.cvrT = 0; this.spawnCVR(); } }
      }
      if (this.cvn && !this.cvn.alive && !this.cvnLost) {
        this.cvnLost = true; this.base = Math.max(0, this.base - 20);
        w.msg('友軍航艦被擊沉了！基地耐久 ' + Math.round(this.base) + '%', 'alert', 6);
      }
      // 轟炸機
      if (this.level >= 4) {
        const raidUp = alive(this.raid).some(b => !b.bombed);
        if (!this.raids) this.spawnRaid();
        else if (!raidUp) { this.raidT += dt; if (this.raidT > 360) { this.raidT = 0; this.spawnRaid(); } }
        for (const b of this.raid) {
          if (!b.alive || b.bombed) continue;
          const d = Math.hypot(b.pos.x, b.pos.z);
          if (d < 8000) {
            b.bombed = true;
            this.base = Math.max(0, this.base - 30);
            for (let i = 0; i < 6; i++) w.fx.groundImpact(new Vec3(rand(-500, 700), FL.terrain.surface(0, 0), rand(-1400, 1400)), 1.3);
            w.sound('boom', { pos: new Vec3(0, 30, 0), size: 2 });
            w.msg(b.callsign + ' 對基地投彈！基地耐久 ' + Math.round(this.base) + '%', 'alert', 5);
            const ai = w.ai.get(b); if (ai) { ai.route = [new Vec3(b.pos.x, 0, -120000)]; ai.i = 0; }
          }
          const ahead = this.bomberWarn || {};
          for (const k of [40000, 20000]) if (d < k && !ahead[this.raids + '_' + k]) { ahead[this.raids + '_' + k] = 1; w.msg('轟炸機距離基地 ' + (k / 1000) + ' km！', 'alert', 4); }
          this.bomberWarn = ahead;
        }
        // 投完彈飛遠的轟炸機移除
        for (const b of this.raid) {
          if (b.bombed && b.alive && Math.hypot(b.pos.x, b.pos.z) > 70000) {
            b.alive = false; b.crashed = true; b.gone = true;
            const i = w.aircraft.indexOf(b); if (i >= 0) w.aircraft.splice(i, 1);
            w.ai.delete(b);
          }
        }
      }
      // 深海巨怪
      if (this.level >= 5 && !this.monster) this.spawnMonster();
      for (const s of this.ships) {
        if (!s.alive && !s.counted) { s.counted = true; this.base = Math.max(0, this.base - 15); w.msg(s.callsign + ' 被拖入海底！基地耐久 ' + Math.round(this.base) + '%', 'alert', 5); }
      }
      // 熔岩巨人（最終 Boss）
      if (!this.giant && (this.level >= 6 || (this.monster && !this.monster.alive))) this.spawnGiant();
      if (this.giant) {
        const G = this.giant;
        if (G.alive) {
          const d = G.dGoal || 1e9;
          for (const k of [6000, 4000, 2500]) if (d < k && !this['gw' + k]) { this['gw' + k] = true; w.msg('巨人距離基地 ' + (k / 1000) + ' km！', 'alert', 4); }
          if (d < 1300) { this.base = 0; w.over = { result: 'lose', reason: '熔岩巨人踏平了基地', t: w.time }; return; }
        } else if (!this.dragon) {
          // 巨人倒下 → 尼格霍格從同一個地方破土而出
          this.dragonT = (this.dragonT || 0) + dt;
          if (this.dragonT - dt <= 0) w.msg('熔岩巨人倒下了！……但大地還在震動', 'ok', 5);
          if (this.dragonT > 3 && this.dragonT - dt <= 3) { w.msg('地底傳來啃咬樹根的聲音……', 'warn', 3); w.shake = Math.max(w.shake || 0, 0.8); }
          if (this.dragonT > 6) this.spawnDragon(G.base);
        }
      }
      // 巨龍尼格霍格（真・最終 Boss）
      if (this.dragon && !this.dragon.alive) {
        this.winT += dt;
        if (this.winT > 8) { w.over = { result: 'win', reason: '戰區勝利：擊敗巨龍尼格霍格，基地守住了（分數 ' + this.score.toLocaleString() + '）', t: w.time }; return; }
      }
      if (this.base <= 0) w.over = { result: 'lose', reason: '基地被摧毀', t: w.time };
    },

    // 玩家被擊落：備用機升空；回傳 true 表示這一步不做其他處理
    handlePlayer(dt) {
      const w = this.w, P = w.player;
      if (P.alive && !P.crashed) { this.deadT = 0; return false; }
      this.deadT += dt;
      if ((P.crashed && this.deadT > 4) || this.deadT > 8) {
        if (this.lives > 0) {
          this.lives--;
          this.deadT = 0;
          this.hold = false;
          this.spawnPlayer();
          w.msg('備用機升空（剩餘 ' + this.lives + ' 架）', 'ok', 4);
        } else if (!w.over) {
          w.over = { result: 'lose', reason: (P.crashReason || ('被' + (P.killCause || '擊落'))) + '，備用機已用完', t: w.time };
        }
      }
      return true;
    },

    // HUD 用的威脅摘要
    threats() {
      const out = [], P = this.w.player;
      const raid = this.raid.filter(b => b.alive && !b.bombed);
      if (raid.length) out.push('轟炸機 ×' + raid.length + ' 距基地 ' + (Math.min(...raid.map(b => Math.hypot(b.pos.x, b.pos.z))) / 1000).toFixed(0) + ' km');
      if (this.dragon && this.dragon.alive && P) out.push('尼格霍格 ' + km(P.pos, this.dragon.pos) + ' km');
      if (this.giant && this.giant.alive) out.push('巨人距基地 ' + ((this.giant.dGoal || Math.hypot(this.giant.base.x - BASE.x, this.giant.base.z - BASE.z)) / 1000).toFixed(1) + ' km');
      const ships = this.ships.filter(s => s.alive);
      if (this.monster && this.monster.alive && ships.length) out.push('貨輪 ' + ships.length + '/2');
      if (this.cvr && this.cvr.alive && P) out.push('敵航艦 ' + km(P.pos, this.cvr.pos) + ' km');
      if (this.cvn && this.cvn.alive && this.cvn.hp < 100) out.push('我方航艦 ' + Math.round(this.cvn.hp) + '%');
      void P;
      return out;
    }
  };

  // 選單只保留：新手教學（tutorial.js 會插到最前面）+ 戰區作戰
  FL.MISSIONS.length = 0;
  FL.MISSIONS.push(THEATER);
  FL.theater = { THEATER, RULES, LEVELS, SCORE, SAVES, START, PLAYER_LD };
})(window.FL);
