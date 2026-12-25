'use strict';
/*
 * 機庫：飛行點數、升級、購買機種與裝備、彩蛋圖鑑（存在這台裝置的 localStorage）
 *  - 每次飛行結束（任務結算、重新開始、返回選單）依表現發放飛行點數
 *  - 升級對所有飛行器都有效：彈藥量、閃避能力、機體裝甲、引擎推力
 *  - 可購買其他機種、噴射背包與手持火箭筒
 *  - 測試用：網址加上 ?save=rich 會使用另一份 99,999 點的測試存檔（不影響正式存檔）
 */
(function (FL) {
  const T = FL.AIRCRAFT_TYPES;
  const TEST = (() => { try { return new URLSearchParams(location.search).get('save') === 'rich'; } catch (e) { return false; } })();
  const KEY = TEST ? 'flylily-hangar-test' : 'flylily-hangar';
  const UP0 = { ammo: 0, evade: 0, armor: 0, engine: 0, fuel: 0, agility: 0, seeker: 0, gunpow: 0, repair: 0, logistics: 0, fpbonus: 0 };
  const DEF = () => ({ fp: TEST ? 99999 : 0, total: 0, flights: 0, owned: ['F16'], equip: [], up: Object.assign({}, UP0), sel: 'F16', found: {} });

  function load() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { d = null; }
    const o = Object.assign(DEF(), d || {});
    o.up = Object.assign({}, UP0, o.up || {});
    o.found = o.found || {}; o.equip = o.equip || [];
    o.off = Array.isArray(o.off) ? o.off : [];                                  // 已買但卸下的裝備
    o.paint = o.paint && Array.isArray(o.paint.owned) ? o.paint : { owned: ['STD'], sel: 'STD' };
    if (!o.paint.owned.includes('STD')) o.paint.owned.unshift('STD');
    if (!o.paint.owned.includes(o.paint.sel)) o.paint.sel = 'STD';
    if (!Array.isArray(o.owned)) o.owned = ['F16'];
    if (!o.owned.includes('F16')) o.owned.unshift('F16');
    if (!o.owned.includes(o.sel)) o.sel = 'F16';
    return o;
  }
  let D = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch (e) { /* 無痕模式等 */ } }

  /* ================= 商品 ================= */
  // st：速度、機動、彈藥、耐打（1–5）
  const CRAFT = [
    { key: 'F16', name: 'F-16C Block 50', price: 0, tag: '原廠配備', st: [4, 4, 4, 3], chaseK: 0.75,
      desc: '均衡的多用途戰機：雷達、飛彈、機砲樣樣好用。' },
    { key: 'MIG21', name: 'MiG-21bis 魚窩', price: 600, tag: '便宜入門', st: [4, 2, 2, 2], chaseK: 0.75,
      desc: '1970 年代的輕型攔截機：直線加速快，但轉彎很掉速，只有 4 個掛點。' },
    { key: 'IDF', name: 'F-CK-1 經國號', price: 1500, tag: '國產戰機', st: [3, 4, 2, 3], chaseK: 0.75,
      desc: '雙發輕型戰機，靈活好飛、起降容易；4 個掛點。' },
    { key: 'M2000', name: '幻象 2000-5（國軍）', price: 3000, tag: '三角翼', st: [5, 4, 3, 3], chaseK: 0.75,
      desc: '無尾三角翼攔截機：爬升快、瞬間轉彎很猛，但大角度轉彎掉速也快，轉一圈就要補速度。8 個掛點、雙 30mm 機砲。' },
    { key: 'A10', name: 'A-10C 雷霆二式', price: 3500, tag: '戰車殺手', st: [1, 3, 5, 5], chaseK: 1, armorBonus: 0.35,
      desc: '對地攻擊機：機鼻 30mm 七管機砲 1,174 發，掃過去戰車也擋不住；鈦合金座艙（傷害再 -35%）、8 個掛點。很慢（極速約 720 km/h）、沒有後燃器，被敵機咬住只能靠急轉和熱焰彈。' },
    { key: 'MIG29', name: 'MiG-29A 支點', price: 2500, tag: '纏鬥高手', st: [4, 5, 3, 3], chaseK: 0.85,
      desc: '推重比高、近距纏鬥很強；30mm 機砲打一發就很痛。' },
    { key: 'SU27', name: 'Su-27 側衛', price: 4000, tag: '重型長程', st: [5, 4, 3, 5], chaseK: 1, armorBonus: 0.15,
      desc: '大型重戰機：油量是 F-16 的 1.7 倍，機身耐打（傷害再 -15%）。' },
    { key: 'F16V', name: 'F-16V（國軍）', price: 6000, tag: '最強改良型', st: [5, 5, 4, 4], chaseK: 0.75, thrMul: 1.12, gunMul: 1.25, evadeBonus: 0.1,
      desc: 'F-16 的最新改良型：推力 +12%、機砲彈藥 +25%、閃避 +10%。' },
    { key: 'JETPACK', name: '噴射背包', price: 2500, tag: '親自上陣', st: [2, 5, 1, 1], evadeBonus: 0.2, arcade: true,
      desc: '背上噴射背包親自飛！上下左右簡單操作：↑ 上升、↓ 下降、← → 轉向，油門控制速度，收到 0 就懸停。可以降落在任何地方；附會自動瞄準的衝鋒槍。' },
    { key: 'DAVINCI', name: '達文西腳踏螺旋飛行器', price: 1200, tag: '文藝復興', st: [1, 5, 1, 1], evadeBonus: 0.15, arcade: true,
      desc: '坐著踩腳踏車曲柄，鏈條帶動後方螺旋槳，木骨架帆布固定翼飛行。很慢、很靈活；沒有引擎，紅外線飛彈幾乎鎖不到你。武器是弩箭。' },
    { key: 'GEAGLE', name: '巨鷹', price: 3500, tag: '猛禽', st: [3, 5, 2, 2], evadeBonus: 0.15, arcade: true,
      desc: '翼展 14 公尺的巨鷹：連射羽箭，從敵人旁邊俯衝掠過會用利爪攻擊；熱焰彈變成發熱羽毛。' },
    { key: 'SLEIGH_P', name: '聖誕老人雪橇', price: 3000, tag: '魔法飛行', st: [3, 4, 3, 3], evadeBonus: 0.15, arcade: true,
      desc: '換你當聖誕老人！四隻麋鹿在空中踏步拉著雪橇灑金粉：雪球機槍、會追蹤的禮物炸彈（炸出彩色紙花），熱焰彈變成禮物誘餌。' },
    { key: 'WYVERN', name: '飛龍', price: 5000, tag: '傳說生物', st: [4, 4, 3, 4], evadeBonus: 0.1, arcade: true,
      desc: '騎上綠色飛龍：近距離的火焰吐息（按住噴火）、會追蹤的火球；鱗片很硬（傷害 -30%）。追來的飛彈靠近時牠會自己轉頭噴火燒掉（正後方是死角）。' },
    { key: 'SAUCER', name: '外星飛碟', price: 8000, tag: '外星科技', st: [5, 5, 3, 4], evadeBonus: 0.25, arcade: true,
      desc: '從秘密基地「借」來的飛碟：懸停自如，全速可達時速 1,500 公里；內建外星雷射，能量回充很快。' }
  ];
  const isArcade = (k) => !!(CRAFT.find(c => c.key === k) || {}).arcade;
  const EQUIP = [
    { key: 'LASER', name: '電漿雷射砲', price: 3500, needs: 'PLANE', needLabel: '戰機',
      desc: '裝在所有戰機上的新武器（Tab 切換）：按住開火射出一道光束，打到就持續傷害，射程 3 km、會微微自動對準。能量用完要等回充，機砲火力升級也會加強它。' },
    { key: 'RPG', name: '手持火箭筒', price: 1500, needs: 'JETPACK', needLabel: '噴射背包',
      desc: '噴射背包專用：扛在肩上的火箭筒，6 發會追蹤的火箭彈（彈藥量升級每級 +3），飛機、戰車、船都打得動。' },
    { key: 'RKT', name: '火箭莢艙', price: 1200, needs: 'PLANE', needLabel: '戰機',
      desc: '兩個莢艙共 38 發 70mm 火箭，沒有導引：把抬頭顯示器上的圓形準星（落點）壓到目標上，按住開火連發。打車隊、防空砲、小艇很過癮。' },
    { key: 'BOMB', name: 'Mk 82 炸彈', price: 1500, needs: 'PLANE', needLabel: '戰機',
      desc: '4 顆 227 公斤炸彈（彈藥量升級每級 +2）。爆炸範圍大，一顆能炸掉擠在一起的好幾台車；看準星投彈，俯衝或低空飛越目標時最準。' },
    { key: 'HARM', name: 'AGM-88 反輻射飛彈', price: 2500, needs: 'PLANE', needLabel: '戰機',
      desc: '2 枚專打雷達的飛彈，射程 36 公里：防空飛彈車、防空砲、雷達站、軍艦都鎖得到。被雷達鎖定時直接發射，它會自己去找鎖你的那一台。' },
    { key: 'ECM', name: '電戰莢艙', price: 2200, needs: 'PLANE', needLabel: '戰機',
      desc: '掛著就有效：敵方雷達導引飛彈有 35% 機率在最後階段直接追丟；防空飛彈車要多花一半時間才能鎖定你。' }
  ];
  // 塗裝：整架飛機換色（所有飛行器通用）。c 是選單色票，tint 是乘在機身顏色上的倍率
  const PAINTS = [
    { key: 'STD', name: '原廠塗裝', price: 0, c: '#8e98a3', tint: null },
    { key: 'SAND', name: '沙漠黃', price: 300, c: '#c9a56a', tint: [1.34, 1.10, 0.70] },
    { key: 'JUNGLE', name: '叢林綠', price: 300, c: '#5f7f4c', tint: [0.66, 0.92, 0.52] },
    { key: 'NAVY', name: '海軍藍', price: 300, c: '#3f5f9a', tint: [0.48, 0.68, 1.14] },
    { key: 'SNOW', name: '雪地白', price: 400, c: '#e8edf2', tint: [1.55, 1.58, 1.62] },
    { key: 'PINK', name: '櫻花粉', price: 400, c: '#e59ab8', tint: [1.58, 0.86, 1.08] },
    { key: 'RED', name: '假想敵紅', price: 500, c: '#c4463c', tint: [1.38, 0.42, 0.36] },
    { key: 'NIGHT', name: '夜襲黑', price: 500, c: '#2b2d33', tint: [0.30, 0.31, 0.35] },
    { key: 'PURPLE', name: '紫電', price: 600, c: '#7b55b8', tint: [0.86, 0.56, 1.38] },
    { key: 'GOLD', name: '黃金獎盃', price: 2000, c: '#d9b23a', tint: [1.78, 1.34, 0.42] }
  ];
  const UPGRADES = [
    { key: 'ammo', name: '彈藥量', prices: [300, 700, 1400],
      eff: (L) => '飛彈 +' + 2 * L + '、機砲 +' + 40 * L + '%、熱焰彈 / 干擾絲 +' + 15 * L },
    { key: 'evade', name: '閃避能力', prices: [400, 900, 1800],
      eff: (L) => Math.round(12 * L) + '% 機率閃過飛彈、熱焰彈誘騙率 +' + 30 * L + '%、機砲傷害 -' + 7 * L + '%' },
    { key: 'armor', name: '機體裝甲', prices: [300, 700, 1400],
      eff: (L) => '受到的傷害 -' + 10 * L + '%' },
    { key: 'engine', name: '引擎推力', prices: [300, 700, 1400],
      eff: (L) => '推力 +' + 6 * L + '%（特殊飛行單位速度 +' + 10 * L + '%）' },
    { key: 'fuel', name: '油箱容量', prices: [250, 600, 1200],
      eff: (L) => '油料 / 體力 +' + 20 * L + '%' },
    { key: 'agility', name: '機動性', prices: [400, 900, 1800],
      eff: (L) => 'G 限制 +' + (0.5 * L) + '、滾轉 / 轉向速度 +' + 10 * L + '%' },
    { key: 'seeker', name: '飛彈導引', prices: [400, 900, 1800],
      eff: (L) => '飛彈射程 +' + 12 * L + '%、轉彎能力 +' + 10 * L + '%、抗干擾 +' + 8 * L + '%' },
    { key: 'gunpow', name: '機砲火力', prices: [350, 800, 1600],
      eff: (L) => '機砲 / 弩箭 / 雪球 / 雷射 / 火焰傷害 +' + 20 * L + '%' },
    { key: 'repair', name: '自動修復', prices: [500, 1100, 2200],
      eff: (L) => '4 秒沒被打中後，每秒修復機體 ' + (0.6 * L).toFixed(1) + '%' },
    { key: 'logistics', name: '後勤支援', prices: [300, 700, 1400],
      eff: (L) => '空投冷卻 -' + 8 * L + ' 秒、地勤整備時間 -' + L + ' 秒' },
    { key: 'fpbonus', name: '點數加成', prices: [600, 1500, 3000],
      eff: (L) => '每次飛行獲得的飛行點數 +' + 10 * L + '%' }
  ];
  const EGGS = [
    { key: 'alien', cat: '山區', name: '山頂秘密基地', hint: '南方山區有一座山頂被削平了……飛低一點看看' },
    { key: 'camp', cat: '山區', name: '山坡露營客', hint: '基地西南方約 16 公里的山坡上，好像有人在烤肉' },
    { key: 'island', cat: '海上', name: '孤島 SOS', hint: '海灣西側有一道煙柱' },
    { key: 'rescue', cat: '海上', name: '孤島救援', hint: '找到受困者後，從他們頭上低空通過' },
    { key: 'hero', cat: '節慶', name: '噴射阿伯', hint: '在選單連點副標題 5 下開啟噴射阿伯模式，再起飛' },
    { key: 'ufo', cat: 'Boss', name: '擊落 UFO', hint: '長按選單標題 FLYLILY 1.2 秒；或在山頂秘密基地附近晃晃' },
    { key: 'santa', cat: 'Boss', name: '擊落聖誕老人', hint: '12 月的天空（或連點選單標題 5 下）' },
    { key: 'eagle', cat: 'Boss', name: '擊敗巨鷹王', hint: '打下 20 隻鳥' },
    { key: 'dragon', cat: 'Boss', name: '擊敗尼格霍格', hint: '戰區作戰的真・最終 Boss' }
  ];
  // 其餘彩蛋（奇景、特技、節慶、神秘頻率）登錄在 wonders.js
  if (FL.wonders) for (const e of FL.wonders.LIST) EGGS.push({ key: e.key, cat: e.cat, name: e.name, hint: e.hint });
  const CATS = ['陸地', '海上', '山區', '天空', '特技', '節慶', 'Boss'];
  // 圖鑑里程碑：[發現數, 獎勵點數]
  const MILES = [[5, 300], [10, 600], [20, 1200], [30, 2500], [40, 4000], [EGGS.length, 10000]];
  const nFound = () => EGGS.filter(e => D.found[e.key]).length;
  const craftOf = (k) => CRAFT.find(c => c.key === k) || CRAFT[0];

  /* ================= 玩家飛行器 ================= */
  // 彈藥量升級多出來的飛彈掛在機腹
  const EXT = [[0.55, -0.85, 0.3], [-0.55, -0.85, 0.3], [0.55, -0.85, 2.3], [-0.55, -0.85, 2.3], [0, -1.0, 1.3], [0, -1.0, -1.0]];
  // 加購武器的掛點（右側；左側鏡射）：harm 反輻射飛彈、pod 火箭莢艙、bomb 炸彈（前後兩排）、ecm 電戰莢艙
  const AUX = {
    F16: { harm: [3.2, -0.5, 1.0], pod: [2.07, -0.74, 0.45], bomb: [[0.3, -1.38, 0.2], [0.3, -1.38, 2.5]], ecm: [0.62, -1.02, -2.3] },
    SU27: { harm: [6.2, -0.42, 2.5], pod: [4.25, -0.74, 1.0], bomb: [[1.5, -1.24, 0.6], [1.5, -1.24, 3.1]], ecm: [0.7, -1.05, -3.2] },
    MIG29: { harm: [3.4, -0.6, 0.65], pod: [4.75, -0.55, 1.6], bomb: [[1.25, -1.2, 0.6], [1.25, -1.2, 2.9]], ecm: [0.62, -1.0, -2.6] },
    MIG21: { harm: [2.25, -0.62, 1.2], pod: [1.15, -0.74, 0.3], bomb: [[0.3, -1.3, 0.5], [0.3, -1.3, 2.7]], ecm: [0.5, -0.85, -2.4] },
    IDF: { harm: [2.3, -0.5, 0.8], pod: [1.45, -0.72, 0.3], bomb: [[0.3, -1.38, 0.2], [0.3, -1.38, 2.5]], ecm: [0.6, -0.98, -2.2] }
  };
  AUX.F16V = AUX.F16;
  AUX.M2000 = { harm: [3.02, -0.58, 2.5], pod: [2.07, -0.76, 1.5], bomb: [[0.3, -1.36, 0.2], [0.3, -1.36, 2.5]], ecm: [0.55, -0.92, -2.4] };
  AUX.A10 = { harm: [3.47, -0.80, 0.2], pod: [7.6, -0.42, 0.3], bomb: [[0.3, -1.36, 0.2], [0.3, -1.36, 2.5]], ecm: [0.95, -0.98, -2.6] };
  const equipped = (k) => D.equip.includes(k) && !D.off.includes(k);
  const paintOf = () => PAINTS.find(x => x.key === D.paint.sel) || PAINTS[0];
  // 把加購的對地武器與莢艙掛上戰機
  function mountExtras(p, key) {
    const A = AUX[key] || AUX.F16, L = D.up;
    p.pods = [];
    const both = (q, f) => { f([q[0], q[1], q[2]]); f([-q[0], q[1], q[2]]); };
    if (equipped('HARM')) both(A.harm, (q) => { p.loadout.push({ type: 'AGM-88', pos: q, fired: false }); p.pods.push({ mesh: 'PYL', pos: [q[0], q[1] + 0.137, q[2]] }); });
    if (equipped('RKT')) both(A.pod, (q) => { p.pods.push({ mesh: 'LAU', pos: q }); for (let i = 0; i < 19; i++) p.loadout.push({ type: 'HYDRA', pos: [q[0], q[1], q[2] - 0.95], fired: false, hide: true }); });
    if (equipped('BOMB')) {
      const slots = []; for (const r of A.bomb) both(r, (q) => slots.push(q));
      const n = 4 + 2 * L.ammo;
      for (let i = 0; i < n; i++) { const q = slots[i % slots.length]; p.loadout.push({ type: 'MK-82', pos: q, fired: false, hide: i >= slots.length }); }
      for (const q of slots) p.pods.push({ mesh: 'PYL', pos: [q[0], q[1] + 0.147, q[2]] });
    }
    if (equipped('ECM')) { p.pods.push({ mesh: 'ECMPOD', pos: A.ecm }); p.ecm = 0.35; }
  }
  function playerType(key) {
    const base = T[key], c = craftOf(key), L = D.up;
    const t = Object.assign({}, base);
    t.gun = Object.assign({}, base.gun, { rounds: Math.round(base.gun.rounds * (1 + 0.4 * L.ammo) * (c.gunMul || 1)) });
    t.gun.dmg = base.gun.dmg * (1 + 0.2 * L.gunpow);
    const k = (1 + 0.06 * L.engine) * (c.thrMul || 1);
    t.thrMil = base.thrMil * k; t.thrAB = base.thrAB * k;
    t.fuelMax = base.fuelMax * (1 + 0.2 * L.fuel);
    if (!c.arcade) { t.gMax = base.gMax + 0.5 * L.agility; t.rollMax = base.rollMax * (1 + 0.1 * L.agility); t.pitchMax = base.pitchMax * (1 + 0.1 * L.agility); }
    t.stations = { tip: base.stations.tip.slice(), wing: base.stations.wing.slice() };
    t.chaseK = base.chaseK || c.chaseK || 1;
    t.playerKey = key;
    const tk = c.arcade ? 'PLAYER_JP' : 'PLAYER';
    T[tk] = t;
    return tk;
  }
  function applyStats(p, key) {
    const c = craftOf(key), L = D.up;
    p.evade = Math.min(0.6, 0.12 * L.evade + (c.evadeBonus || 0));
    p.armorMul = Math.max(0.4, 1 - 0.1 * L.armor - (c.armorBonus || 0));
    p.cmMax = (c.arcade ? 20 + 10 * L.ammo : 30 + 15 * L.ammo);
    p.flares = p.chaff = p.cmMax;
    p.craftKey = key;
    p.agiMul = 1 + 0.1 * L.agility;
    p.mslBoost = L.seeker;
    p.regen = 0.6 * L.repair;
    p.supplyCdMul = Math.max(0.4, 1 - 8 * L.logistics / 40);
    p.groundTMul = Math.max(0.4, 1 - L.logistics / 5);
    // 光束武器：戰機加裝電漿雷射砲；飛龍 / 飛碟內建
    const bm = p.t.beam ? FL.BEAMS[p.t.beam] : (!c.arcade && equipped('LASER') ? FL.BEAMS.LASER : null);
    const pt = paintOf(); if (pt.tint) p.livery = pt.tint;
    if (bm) {
      p.beams = {}; p.beams[bm.key] = Object.assign({}, bm, { dps: bm.dps * (1 + 0.2 * L.gunpow), pos: p.t.beamPos || p.t.gun.pos });
      p.energy = 100;
    }
  }
  function spawnPlayer(world, pos, hdg, speed, ld, onGround) {
    let key = D.owned.includes(D.sel) ? D.sel : 'F16';
    const M = world.mission;
    if (isArcade(key) && M && M.id === 'pattern') { key = 'F16'; world.msg('起降訓練需要飛機：這次改用 F-16C', 'dim', 5); }
    const tk = playerType(key);
    let p;
    if (isArcade(key)) {
      const Cls = key === 'JETPACK' ? FL.Jetpack : FL.flyers.CLASSES[key];
      p = new Cls({ side: 'blue', callsign: key === 'JETPACK' ? 'JET 1' : craftOf(key).name, player: true, typeKey: tk });
      p.spdMul = 1 + 0.1 * D.up.engine;
      p.loadout = [];
      const ms = p.t.missile;
      if (key === 'JETPACK' && equipped('RPG')) {
        const n = 6 + 3 * D.up.ammo;
        for (let i = 0; i < n; i++) p.loadout.push({ type: 'RPG', pos: p.t.rpgPos, fired: false });
      } else if (ms) {
        const n = ms.n + 3 * D.up.ammo;
        for (let i = 0; i < n; i++) p.loadout.push({ type: ms.type, pos: ms.pos, fired: false });
      }
      p.place(pos, hdg, 0, 0, speed, onGround);
    } else {
      p = new FL.Aircraft(tk, { side: 'blue', callsign: 'VIPER 1', player: true });
      FL.missionUtil.loadout(p, ld);
      const extra = 2 * D.up.ammo;
      for (let i = 0; i < extra && ld.length; i++) p.loadout.push({ type: ld[i % ld.length][0], pos: EXT[i], fired: false });
      if (!(M && (M.id === 'pattern' || M.id === 'tutorial'))) mountExtras(p, key);      // 新手教學與起降訓練維持原廠掛載
      if (onGround) pos = new FL.Vec3(pos.x, FL.terrain.surface(pos.x, pos.z) + p.t.gearH, pos.z);      // 地面出發：每種機型的起落架高度不同
      p.place(pos, hdg, 0, 0, speed, onGround);
      if (!onGround) { p.ctl.throttle = 0.72; p.eng.core = 0.9; }
    }
    applyStats(p, key);
    world.setPlayer(p);
    return p;
  }

  /* ================= 飛行點數 ================= */
  const LAND = { '完美': 40, '良好': 25, '航艦降落良好': 50, '偏重': 10 };
  const SECRET_PTS = { alien: [300, 20], camp: [300, 20], island: [300, 20], rescue: [250, 80], hero: [100, 10] };
  if (FL.wonders) for (const e of FL.wonders.LIST) SECRET_PTS[e.key] = e.pts;
  function score(w) {
    const S = w.stats, L = [];
    const add = (label, pts) => { pts = Math.round(pts); if (pts > 0) L.push([label, pts]); };
    const gk = S.groundKills || 0, air = Math.max(0, S.kills - gk);
    add('擊落敵機 ×' + air, air * 25);
    add('摧毀地面 / 海上目標 ×' + gk, gk * 15);
    if (S.minor) add('攔截巡弋飛彈 / 無人機 ×' + S.minor, S.minor * 6);
    if (S.bosses) add('擊倒 Boss ×' + S.bosses, S.bosses * 250);
    if (S.eagle) add('巨鷹王', 250 * S.eagle);
    if (S.dragon) add('尼格霍格', 500 * S.dragon);
    if (S.ufo) add('擊落 UFO', 150);
    if (S.santa) add('擊落聖誕老人', 80);
    if (w.birds && w.birds.kills) add('打下鳥 ×' + w.birds.kills, Math.min(w.birds.kills, 30));
    add('飛行 ' + Math.floor(S.flight / 60) + ' 分 ' + Math.floor(S.flight % 60) + ' 秒', Math.min(90, Math.floor(S.flight / 20)));
    if (S.landing) add('落地（' + S.landing.grade + '）', LAND[S.landing.grade] || 0);
    if (S.sideWon) add('完成支線任務 ×' + S.sideWon, S.sideWon * 40);
    if (S.dodged) add('閃過敵方飛彈 ×' + S.dodged, Math.min(S.dodged, 12) * 5);
    if (S.baitKills) add('借刀殺人 ×' + S.baitKills, S.baitKills * 20);
    if (S.missiles >= 4 && S.missileHits / S.missiles >= 0.6) add('飛彈命中率 ' + Math.round(S.missileHits / S.missiles * 100) + '%', 30);
    const M = w.missionObj, def = w.missionDef;
    if (w.over && w.over.result === 'win') w.fpWin = true;
    if (w.fpWin) add(def && def.tutorial ? '完成新手教學' : '任務完成', def && def.tutorial ? 150 : 100);
    if (w.theater) add('戰區分數 ' + w.theater.score.toLocaleString(), w.theater.score / 20);
    if (M && def && def.id === 'survival') add('撐過 ' + Math.max(0, (M.wave || 0) - 1) + ' 波', Math.max(0, (M.wave || 0) - 1) * 25);
    const sec = S.secrets || {};
    for (const k in SECRET_PTS) if (sec[k]) add((EGGS.find(e => e.key === k) || { name: k }).name + (sec[k] === 'first' ? '（首次發現）' : ''), SECRET_PTS[k][sec[k] === 'first' ? 0 : 1]);
    if (sec.crate) add('空投補給給受困者', 50);
    if (sec.isleVisit) add('登陸孤島', 30);
    if (sec.snack) add('烤棉花糖', 20);
    if (sec.tent) add('吹倒帳篷', 5);
    if (S.ffKills) L.push(['誤擊友軍 ×' + S.ffKills, -40 * S.ffKills]);
    if (S.wrecked) L.push(['炸毀自家基地設施 ×' + S.wrecked, -Math.min(150, 10 * S.wrecked)]);
    let total = Math.max(0, L.reduce((s, x) => s + x[1], 0));
    const diff = w.settings && w.settings.difficulty, mul = diff === 'ace' ? 1.3 : diff === 'rookie' ? 0.8 : 1;
    if (mul !== 1 && total > 0) { const extra = Math.round(total * (mul - 1)); L.push([(mul > 1 ? '王牌難度 ×1.3' : '新手難度 ×0.8'), extra]); total += extra; }
    const fb = D.up.fpbonus;
    if (fb && total > 0) { const extra = Math.round(total * 0.1 * fb); L.push(['點數加成 +' + 10 * fb + '%', extra]); total += extra; }
    return { total, lines: L };
  }
  // 發放（同一趟飛行可多次呼叫，只發增加的部分）
  function award(w) {
    if (!w || w.isDemo || !w.player) return null;
    const r = score(w), given = w.fpGiven || 0;
    const delta = Math.max(0, r.total - given);
    w.fpGiven = Math.max(given, r.total);
    if (delta > 0) { D.fp += delta; D.total += delta; }
    if (!w.fpCounted) { w.fpCounted = true; D.flights++; }
    const S = w.stats;
    w.fpFound = w.fpFound || {};
    for (const [k, f] of [['santa', S.santa], ['ufo', S.ufo], ['eagle', S.eagle], ['dragon', S.dragon]]) {
      if (!f || w.fpFound[k]) continue;
      w.fpFound[k] = true;
      D.found[k] = (D.found[k] || 0) + 1;
    }
    // 生涯：累加戰果、檢查新勳章與晉升（獎勵直接入帳）
    let news = [];
    if (FL.career) { try { news = FL.career.tally(w); } catch (e) { console.error(e); } }
    save();
    notify();
    return { delta, total: r.total, lines: r.lines, fp: D.fp, news };
  }
  function discover(key, w) {
    const first = !D.found[key];
    D.found[key] = (D.found[key] || 0) + 1;
    const n = nFound(), done = D.miles || (D.miles = []);
    for (const [m, pts] of MILES) if (n >= m && !done.includes(m)) { done.push(m); D.fp += pts; D.total += pts; if (w && w.msg) w.msg('🏅 圖鑑達成 ' + m + ' 個彩蛋：獎勵 ' + num(pts) + ' 飛行點數！', 'ok', 6); }
    if (FL.career) { const nw = FL.career.check(); for (const x of nw) if (w && w.msg) w.msg(x.type === 'daily' ? '✔ 每日任務完成：' + x.name + '　+' + num(x.pts) + ' 點' : x.type === 'rank' ? '▲ 晉升「' + x.name + '」　+' + num(x.pts) + ' 點' : '🏅 獲得勳章「' + x.name + '」：' + x.desc + '　+' + num(x.pts) + ' 點', 'ok', 6); }
    save();
    if (w && w.stats) { const s = w.stats.secrets || (w.stats.secrets = {}); if (!s[key]) s[key] = first ? 'first' : 'again'; }
    notify();
    return first;
  }

  /* ================= 購買 ================= */
  function spend(n) { if (D.fp < n) return false; D.fp -= n; return true; }
  // 買東西、發現彩蛋後看看有沒有拿到收藏類勳章；拿到就在機庫頁面上方提示一次
  let flash = null;
  function medalCheck() { if (!FL.career) return; const n = FL.career.check(); if (n.length) flash = (flash || []).concat(n); }
  function buyCraft(k) { const c = craftOf(k); if (D.owned.includes(k) || !spend(c.price)) return false; D.owned.push(k); D.sel = k; medalCheck(); save(); notify(); return true; }
  function select(k) { if (!D.owned.includes(k)) return false; D.sel = k; save(); notify(); return true; }
  function buyEquip(k) { const e = EQUIP.find(x => x.key === k); if (!e || D.equip.includes(k) || !canEquip(e) || !spend(e.price)) return false; D.equip.push(k); medalCheck(); save(); notify(); return true; }
  function canEquip(e) { return e.needs === 'PLANE' || D.owned.includes(e.needs); }
  // 已買的裝備可以卸下 / 裝回（不想帶的武器就不會出現在武器切換裡）
  function toggleEquip(k) { if (!D.equip.includes(k)) return false; const i = D.off.indexOf(k); if (i >= 0) D.off.splice(i, 1); else D.off.push(k); save(); notify(); return true; }
  function buyPaint(k) { const x = PAINTS.find(q => q.key === k); if (!x || D.paint.owned.includes(k) || !spend(x.price)) return false; D.paint.owned.push(k); D.paint.sel = k; medalCheck(); save(); notify(); return true; }
  function selectPaint(k) { if (!D.paint.owned.includes(k)) return false; D.paint.sel = k; save(); notify(); return true; }
  function buyUpgrade(k) {
    const u = UPGRADES.find(x => x.key === k), L = D.up[k];
    if (!u || L >= u.prices.length || !spend(u.prices[L])) return false;
    D.up[k] = L + 1; save(); notify(); return true;
  }
  const listeners = [];
  function notify() { for (const f of listeners) try { f(); } catch (e) { console.error(e); } }

  /* ================= 選單介面 ================= */
  const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const num = (n) => Number(n).toLocaleString('en-US');
  const bars = (n) => '<i class="on"></i>'.repeat(n) + '<i></i>'.repeat(5 - n);
  function html() {
    const fp = D.fp;
    const buyBtn = (attr, price, label) => fp >= price
      ? '<button class="hg-buy" ' + attr + '>' + label + ' <b>' + num(price) + '</b></button>'
      : '<button class="hg-buy poor" disabled>還差 ' + num(price - fp) + ' 點</button>';
    let h = '<div class="hg-fp"><div><span>飛行點數</span><b>' + num(fp) + '</b></div><small>每次飛行依表現獲得：擊落、摧毀目標、完成任務、平穩落地、發現彩蛋…' +
      (TEST ? '<br><em>測試存檔（?save=rich）：不影響正式存檔</em>' : '') + '</small></div>';
    if (flash) h += '<div class="cr-flash">' + flash.map(x => (x.type === 'rank' ? '晉升 <b>' + esc(x.name) + '</b>' : x.type === 'daily' ? '✔ 每日任務 <b>' + esc(x.name) + '</b>' : '🏅 獲得勳章 <b>' + esc(x.name) + '</b>') + '　+' + num(x.pts) + ' 點').join('<br>') + '</div>';
    if (FL.career) h += FL.career.html();
    const card = (c) => {
      const own = D.owned.includes(c.key), on = D.sel === c.key;
      return '<div class="hg-card' + (on ? ' on' : '') + (own ? '' : ' locked') + '"><div class="hg-top"><b>' + esc(c.name) + '</b><small>' + esc(c.tag) + '</small></div>' +
        '<p>' + esc(c.desc) + '</p><div class="hg-st">' + ['速度', '機動', '彈藥', '耐打'].map((n, i) => '<span>' + n + '<em>' + bars(c.st[i]) + '</em></span>').join('') + '</div>' +
        (on ? '<span class="hg-using">✓ 使用中</span>' : own ? '<button class="hg-sel" data-sel="' + c.key + '">選用</button>' : buyBtn('data-buy="' + c.key + '"', c.price, '購買')) + '</div>';
    };
    h += '<h4 class="hg-h">戰機</h4><div class="hg-craft">' + CRAFT.filter(c => !c.arcade).map(card).join('') + '</div>';
    h += '<h4 class="hg-h">特殊飛行單位<small>上下左右簡單操作</small></h4><div class="hg-craft">' + CRAFT.filter(c => c.arcade).map(card).join('');
    h += '</div><h4 class="hg-h">升級<small>所有飛行器通用</small></h4><div class="hg-up">';
    for (const u of UPGRADES) {
      const L = D.up[u.key], max = L >= u.prices.length;
      h += '<div class="hg-row"><div class="hg-name"><b>' + esc(u.name) + '</b><span class="pips">' + '●'.repeat(L) + '○'.repeat(u.prices.length - L) + '</span></div>' +
        '<small>' + (L ? '目前：' + esc(u.eff(L)) : '尚未升級') + (max ? '' : '<br>下一級：' + esc(u.eff(L + 1))) + '</small>' +
        (max ? '<span class="hg-using">已滿級</span>' : buyBtn('data-up="' + u.key + '"', u.prices[L], '升級')) + '</div>';
    }
    h += '</div><h4 class="hg-h">武器與裝備<small>買了就自動掛上；點「已裝備」可以卸下</small></h4><div class="hg-up">';
    for (const e of EQUIP) {
      const own = D.equip.includes(e.key), can = canEquip(e), off = D.off.includes(e.key);
      h += '<div class="hg-row' + (own && off ? ' off' : '') + '"><div class="hg-name"><b>' + esc(e.name) + '</b><span class="pips">' + esc(e.needLabel) + '</span></div><small>' + esc(e.desc) + '</small>' +
        (own ? '<button class="hg-sel hg-tg' + (off ? '' : ' on') + '" data-tg="' + e.key + '" aria-pressed="' + (off ? 'false' : 'true') + '">' + (off ? '已卸下' : '✓ 已裝備') + '</button>'
          : !can ? '<button class="hg-buy poor" disabled>先買' + esc(e.needLabel) + '</button>' : buyBtn('data-eq="' + e.key + '"', e.price, '購買')) + '</div>';
    }
    h += '</div><h4 class="hg-h">塗裝<small>所有飛行器通用</small></h4><div class="hg-paint">';
    for (const x of PAINTS) {
      const own = D.paint.owned.includes(x.key), on = D.paint.sel === x.key, poor = !own && fp < x.price;
      h += '<button class="' + (on ? 'on' : own ? 'own' : poor ? 'poor' : '') + '" data-pt="' + x.key + '"' + (poor ? ' disabled' : '') + '><i style="background:' + x.c + '"></i><b>' + esc(x.name) + '</b><small>' +
        (on ? '使用中' : own ? '選用' : poor ? '還差 ' + num(x.price - fp) : num(x.price) + ' 點') + '</small></button>';
    }
    const nf = nFound(), next = MILES.find(m => nf < m[0]);
    h += '</div><h4 class="hg-h">彩蛋圖鑑<small>' + nf + ' / ' + EGGS.length + (next ? '　再 ' + (next[0] - nf) + ' 個就送 ' + num(next[1]) + ' 點' : '　全部找齊，傳奇飛行員！') + '</small></h4>' +
      '<div class="hg-prog"><i style="width:' + (nf / EGGS.length * 100).toFixed(1) + '%"></i></div>';
    if (FL.wonders) {
      h += '<div class="hg-radio"><b>神秘頻率</b><small>有些彩蛋會告訴你一個英文代號，收到了就輸入到這裡</small>' +
        '<div class="hg-code"><input id="hg-code" maxlength="14" placeholder="代號" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="神秘頻率代號"><button data-code="1">發送</button></div>' +
        (radio ? '<p class="' + (radio.ok ? 'ok' : 'no') + '">' + esc(radio.text) + '</p>' : '') + '<div class="hg-modes">' +
        FL.wonders.known().map(k => '<button data-mode="' + k + '" class="' + (FL.wonders.mode(k) ? 'on' : '') + '">' + esc(FL.wonders.CODES[k][0]) + '<i>' + (FL.wonders.mode(k) ? '開' : '關') + '</i></button>').join('') + '</div></div>';
    }
    for (const c of CATS) {
      const L = EGGS.filter(e => e.cat === c); if (!L.length) continue;
      h += '<details class="hg-cat" data-cat="' + c + '"' + (shut[c] ? '' : ' open') + '><summary>' + c + '<small>' + L.filter(e => D.found[e.key]).length + ' / ' + L.length + '</small></summary><div class="hg-eggs">';
      for (const e of L) {
        const f = D.found[e.key];
        h += '<div class="hg-egg' + (f ? ' found' : '') + '"><b>' + (f ? '✓ ' + esc(e.name) : '？？？') + '</b><small>' + (f ? '已發現 ' + f + ' 次' : '提示：' + esc(e.hint)) + '</small></div>';
      }
      h += '</div></details>';
    }
    h += '<p class="hg-note">總共獲得 ' + num(D.total) + ' 點 · 飛行 ' + num(D.flights) + ' 次</p>';
    return h;
  }
  let root = null, radio = null;
  const shut = {};
  function sendCode() {
    const el = root.querySelector('#hg-code'), v = el ? el.value : '';
    if (!v.trim()) return;
    const r = FL.wonders.enter(v);
    radio = r ? { ok: 1, text: r.name + (r.on ? '：開啟　' : '：關閉　') + (r.on ? r.text : '') } : { ok: 0, text: '沙沙沙……「' + v.trim().toUpperCase().slice(0, 14) + '」沒有回應' };
    if (FL.game && FL.game.audio) { try { FL.game.audio.init(); FL.game.audio.play(r ? 'discover' : 'glitch', {}); } catch (e) { /* 忽略 */ } }
    render();
  }
  function buildUI(el) {
    root = el;
    el.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter' && ev.target.id === 'hg-code') sendCode(); });
    el.addEventListener('toggle', (ev) => { const ds = ev.target.dataset || {}; if (ds.cat) shut[ds.cat] = !ev.target.open; if (ds.cr && FL.career) FL.career.setOpen(ev.target.open); }, true);
    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b || b.disabled) return;
      const d = b.dataset;
      let ok = false;
      flash = null;
      if (d.code) { sendCode(); return; }
      if (d.mode) { FL.wonders.setMode(d.mode, !FL.wonders.mode(d.mode)); radio = null; render(); return; }
      if (d.buy) ok = buyCraft(d.buy);
      else if (d.sel) ok = select(d.sel);
      else if (d.up) ok = buyUpgrade(d.up);
      else if (d.eq) ok = buyEquip(d.eq);
      else if (d.tg) ok = toggleEquip(d.tg);
      else if (d.pt) ok = D.paint.owned.includes(d.pt) ? selectPaint(d.pt) : buyPaint(d.pt);
      if (ok && FL.game && FL.game.audio) { try { FL.game.audio.init(); FL.game.audio.play(d.sel || d.tg || (d.pt && b.classList.contains('own')) ? 'click' : 'pickup', {}); } catch (e) { /* 忽略 */ } }
    });
    listeners.push(render);
    render();
  }
  function render() { if (root) root.innerHTML = html(); }
  function craftLabel() {
    const c = craftOf(D.owned.includes(D.sel) ? D.sel : 'F16');
    const lv = UPGRADES.reduce((n, u) => n + D.up[u.key], 0);
    const ups = lv ? ['已升級 ' + lv + ' 級'] : [];
    const n = c.arcade ? 0 : ['LASER', 'RKT', 'BOMB', 'HARM', 'ECM'].filter(equipped).length;
    return c.name + (c.key === 'JETPACK' && equipped('RPG') ? ' + 火箭筒' : '') + (n === 1 && equipped('LASER') ? ' + 電漿雷射砲' : n ? ' + ' + n + ' 項裝備' : '') + (ups.length ? ' · ' + ups[0] : '');
  }

  FL.hangar = {
    CRAFT, EQUIP, UPGRADES, EGGS, PAINTS, AUX, TEST, isArcade, equipped, toggleEquip, buyPaint, selectPaint,
    get data() { return D; }, get fp() { return D.fp; }, get selected() { return D.owned.includes(D.sel) ? D.sel : 'F16'; },
    reload() { D = load(); notify(); }, commit() { save(); notify(); },
    grant(n) { D.fp += n; D.total += n; save(); notify(); },
    spawnPlayer, playerType, score, award, discover, buyCraft, buyEquip, buyUpgrade, select,
    buildUI, render, craftLabel, onChange(f) { listeners.push(f); }
  };
})(window.FL);
