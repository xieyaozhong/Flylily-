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
  const UP0 = { ammo: 0, evade: 0, armor: 0, engine: 0 };
  const DEF = () => ({ fp: TEST ? 99999 : 0, total: 0, flights: 0, owned: ['F16'], equip: [], up: Object.assign({}, UP0), sel: 'F16', found: {} });

  function load() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { d = null; }
    const o = Object.assign(DEF(), d || {});
    o.up = Object.assign({}, UP0, o.up || {});
    o.found = o.found || {}; o.equip = o.equip || [];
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
    { key: 'MIG29', name: 'MiG-29A 支點', price: 2500, tag: '纏鬥高手', st: [4, 5, 3, 3], chaseK: 0.85,
      desc: '推重比高、近距纏鬥很強；30mm 機砲打一發就很痛。' },
    { key: 'SU27', name: 'Su-27 側衛', price: 4000, tag: '重型長程', st: [5, 4, 3, 5], chaseK: 1, armorBonus: 0.15,
      desc: '大型重戰機：油量是 F-16 的 1.7 倍，機身耐打（傷害再 -15%）。' },
    { key: 'F16V', name: 'F-16V（國軍）', price: 6000, tag: '最強改良型', st: [5, 5, 4, 4], chaseK: 0.75, thrMul: 1.12, gunMul: 1.25, evadeBonus: 0.1,
      desc: 'F-16 的最新改良型：推力 +12%、機砲彈藥 +25%、閃避 +10%。' },
    { key: 'JETPACK', name: '噴射背包', price: 2500, tag: '親自上陣', st: [2, 5, 1, 1], evadeBonus: 0.2,
      desc: '背上噴射背包親自飛！上下左右簡單操作：↑ 上升、↓ 下降、← → 轉向，油門控制速度，收到 0 就懸停。可以降落在任何地方；附會自動瞄準的衝鋒槍。' }
  ];
  const EQUIP = [
    { key: 'RPG', name: '手持火箭筒', price: 1500, needs: 'JETPACK',
      desc: '噴射背包專用：扛在肩上的火箭筒，6 發會追蹤的火箭彈（彈藥量升級每級 +3），飛機、戰車、船都打得動。' }
  ];
  const UPGRADES = [
    { key: 'ammo', name: '彈藥量', prices: [300, 700, 1400],
      eff: (L) => '飛彈 +' + 2 * L + '、機砲 +' + 40 * L + '%、熱焰彈 / 干擾絲 +' + 15 * L },
    { key: 'evade', name: '閃避能力', prices: [400, 900, 1800],
      eff: (L) => Math.round(12 * L) + '% 機率閃過飛彈、熱焰彈誘騙率 +' + 30 * L + '%、機砲傷害 -' + 7 * L + '%' },
    { key: 'armor', name: '機體裝甲', prices: [300, 700, 1400],
      eff: (L) => '受到的傷害 -' + 10 * L + '%' },
    { key: 'engine', name: '引擎推力', prices: [300, 700, 1400],
      eff: (L) => '推力 +' + 6 * L + '%（噴射背包速度 +' + 10 * L + '%）' }
  ];
  const EGGS = [
    { key: 'alien', name: '山頂秘密基地', hint: '南方山區有一座山頂被削平了……飛低一點看看' },
    { key: 'camp', name: '山坡露營客', hint: '基地西南方約 16 公里的山坡上，好像有人在烤肉' },
    { key: 'island', name: '孤島 SOS', hint: '海灣西側有一道煙柱' },
    { key: 'rescue', name: '孤島救援', hint: '找到受困者後，從他們頭上低空通過' },
    { key: 'hero', name: '噴射阿伯', hint: '在選單連點副標題 5 下開啟噴射阿伯模式，再起飛' },
    { key: 'ufo', name: '擊落 UFO', hint: '長按選單標題 FLYLILY 1.2 秒；或在山頂秘密基地附近晃晃' },
    { key: 'santa', name: '擊落聖誕老人', hint: '12 月的天空（或連點選單標題 5 下）' },
    { key: 'eagle', name: '擊敗巨鷹王', hint: '打下 20 隻鳥' },
    { key: 'dragon', name: '擊敗尼格霍格', hint: '戰區作戰的真・最終 Boss' }
  ];
  const craftOf = (k) => CRAFT.find(c => c.key === k) || CRAFT[0];

  /* ================= 玩家飛行器 ================= */
  // 彈藥量升級多出來的飛彈掛在機腹
  const EXT = [[0.55, -0.85, 0.3], [-0.55, -0.85, 0.3], [0.55, -0.85, 2.3], [-0.55, -0.85, 2.3], [0, -1.0, 1.3], [0, -1.0, -1.0]];
  function playerType(key) {
    const base = T[key], c = craftOf(key), L = D.up;
    const t = Object.assign({}, base);
    t.gun = Object.assign({}, base.gun, { rounds: Math.round(base.gun.rounds * (1 + 0.4 * L.ammo) * (c.gunMul || 1)) });
    const k = (1 + 0.06 * L.engine) * (c.thrMul || 1);
    t.thrMil = base.thrMil * k; t.thrAB = base.thrAB * k;
    t.stations = { tip: base.stations.tip.slice(), wing: base.stations.wing.slice() };
    t.chaseK = base.chaseK || c.chaseK || 1;
    t.playerKey = key;
    const tk = key === 'JETPACK' ? 'PLAYER_JP' : 'PLAYER';
    T[tk] = t;
    return tk;
  }
  function applyStats(p, key) {
    const c = craftOf(key), L = D.up;
    p.evade = Math.min(0.6, 0.12 * L.evade + (c.evadeBonus || 0));
    p.armorMul = Math.max(0.4, 1 - 0.1 * L.armor - (c.armorBonus || 0));
    p.cmMax = (key === 'JETPACK' ? 20 + 10 * L.ammo : 30 + 15 * L.ammo);
    p.flares = p.chaff = p.cmMax;
    p.craftKey = key;
  }
  function spawnPlayer(world, pos, hdg, speed, ld, onGround) {
    let key = D.owned.includes(D.sel) ? D.sel : 'F16';
    const M = world.mission;
    if (key === 'JETPACK' && M && M.id === 'pattern') { key = 'F16'; world.msg('起降訓練需要飛機：這次改用 F-16C', 'dim', 5); }
    const tk = playerType(key);
    let p;
    if (key === 'JETPACK') {
      p = new FL.Jetpack({ side: 'blue', callsign: 'JET 1', player: true, typeKey: tk });
      p.spdMul = 1 + 0.1 * D.up.engine;
      p.loadout = [];
      if (D.equip.includes('RPG')) {
        const n = 6 + 3 * D.up.ammo;
        for (let i = 0; i < n; i++) p.loadout.push({ type: 'RPG', pos: p.t.rpgPos, fired: false });
      }
      p.place(pos, hdg, 0, 0, speed, onGround);
    } else {
      p = new FL.Aircraft(tk, { side: 'blue', callsign: 'VIPER 1', player: true });
      FL.missionUtil.loadout(p, ld);
      const extra = 2 * D.up.ammo;
      for (let i = 0; i < extra && ld.length; i++) p.loadout.push({ type: ld[i % ld.length][0], pos: EXT[i], fired: false });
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
  function score(w) {
    const S = w.stats, L = [];
    const add = (label, pts) => { pts = Math.round(pts); if (pts > 0) L.push([label, pts]); };
    const gk = S.groundKills || 0, air = Math.max(0, S.kills - gk);
    add('擊落敵機 ×' + air, air * 25);
    add('摧毀地面 / 海上目標 ×' + gk, gk * 15);
    if (S.bosses) add('擊倒 Boss ×' + S.bosses, S.bosses * 250);
    if (S.eagle) add('巨鷹王', 250 * S.eagle);
    if (S.dragon) add('尼格霍格', 500 * S.dragon);
    if (S.ufo) add('擊落 UFO', 150);
    if (S.santa) add('擊落聖誕老人', 80);
    if (w.birds && w.birds.kills) add('打下鳥 ×' + w.birds.kills, Math.min(w.birds.kills, 30));
    add('飛行 ' + Math.floor(S.flight / 60) + ' 分 ' + Math.floor(S.flight % 60) + ' 秒', Math.min(90, Math.floor(S.flight / 20)));
    if (S.landing) add('落地（' + S.landing.grade + '）', LAND[S.landing.grade] || 0);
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
    let total = L.reduce((s, x) => s + x[1], 0);
    const diff = w.settings && w.settings.difficulty, mul = diff === 'ace' ? 1.3 : diff === 'rookie' ? 0.8 : 1;
    if (mul !== 1 && total > 0) { const extra = Math.round(total * (mul - 1)); L.push([(mul > 1 ? '王牌難度 ×1.3' : '新手難度 ×0.8'), extra]); total += extra; }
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
    save();
    notify();
    return { delta, total: r.total, lines: r.lines, fp: D.fp };
  }
  function discover(key, w) {
    const first = !D.found[key];
    D.found[key] = (D.found[key] || 0) + 1;
    save();
    if (w && w.stats) { const s = w.stats.secrets || (w.stats.secrets = {}); if (!s[key]) s[key] = first ? 'first' : 'again'; }
    notify();
    return first;
  }

  /* ================= 購買 ================= */
  function spend(n) { if (D.fp < n) return false; D.fp -= n; return true; }
  function buyCraft(k) { const c = craftOf(k); if (D.owned.includes(k) || !spend(c.price)) return false; D.owned.push(k); D.sel = k; save(); notify(); return true; }
  function select(k) { if (!D.owned.includes(k)) return false; D.sel = k; save(); notify(); return true; }
  function buyEquip(k) { const e = EQUIP.find(x => x.key === k); if (!e || D.equip.includes(k) || !spend(e.price)) return false; D.equip.push(k); save(); notify(); return true; }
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
    h += '<h4 class="hg-h">飛行器</h4><div class="hg-craft">';
    for (const c of CRAFT) {
      const own = D.owned.includes(c.key), on = D.sel === c.key;
      h += '<div class="hg-card' + (on ? ' on' : '') + (own ? '' : ' locked') + '"><div class="hg-top"><b>' + esc(c.name) + '</b><small>' + esc(c.tag) + '</small></div>' +
        '<p>' + esc(c.desc) + '</p><div class="hg-st">' + ['速度', '機動', '彈藥', '耐打'].map((n, i) => '<span>' + n + '<em>' + bars(c.st[i]) + '</em></span>').join('') + '</div>' +
        (on ? '<span class="hg-using">✓ 使用中</span>' : own ? '<button class="hg-sel" data-sel="' + c.key + '">選用</button>' : buyBtn('data-buy="' + c.key + '"', c.price, '購買')) + '</div>';
    }
    h += '</div><h4 class="hg-h">升級<small>所有飛行器通用</small></h4><div class="hg-up">';
    for (const u of UPGRADES) {
      const L = D.up[u.key], max = L >= u.prices.length;
      h += '<div class="hg-row"><div class="hg-name"><b>' + esc(u.name) + '</b><span class="pips">' + '●'.repeat(L) + '○'.repeat(u.prices.length - L) + '</span></div>' +
        '<small>' + (L ? '目前：' + esc(u.eff(L)) : '尚未升級') + (max ? '' : '<br>下一級：' + esc(u.eff(L + 1))) + '</small>' +
        (max ? '<span class="hg-using">已滿級</span>' : buyBtn('data-up="' + u.key + '"', u.prices[L], '升級')) + '</div>';
    }
    h += '</div><h4 class="hg-h">噴射背包裝備</h4><div class="hg-up">';
    for (const e of EQUIP) {
      const own = D.equip.includes(e.key), can = D.owned.includes(e.needs);
      h += '<div class="hg-row"><div class="hg-name"><b>' + esc(e.name) + '</b></div><small>' + esc(e.desc) + '</small>' +
        (own ? '<span class="hg-using">✓ 已擁有</span>' : !can ? '<button class="hg-buy poor" disabled>先買噴射背包</button>' : buyBtn('data-eq="' + e.key + '"', e.price, '購買')) + '</div>';
    }
    const nf = EGGS.filter(e => D.found[e.key]).length;
    h += '</div><h4 class="hg-h">彩蛋圖鑑<small>' + nf + ' / ' + EGGS.length + '</small></h4><div class="hg-eggs">';
    for (const e of EGGS) {
      const f = D.found[e.key];
      h += '<div class="hg-egg' + (f ? ' found' : '') + '"><b>' + (f ? '✓ ' + esc(e.name) : '？？？') + '</b><small>' + (f ? '已發現 ' + f + ' 次' : '提示：' + esc(e.hint)) + '</small></div>';
    }
    h += '</div><p class="hg-note">總共獲得 ' + num(D.total) + ' 點 · 飛行 ' + num(D.flights) + ' 次</p>';
    return h;
  }
  let root = null;
  function buildUI(el) {
    root = el;
    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b || b.disabled) return;
      const d = b.dataset;
      let ok = false;
      if (d.buy) ok = buyCraft(d.buy);
      else if (d.sel) ok = select(d.sel);
      else if (d.up) ok = buyUpgrade(d.up);
      else if (d.eq) ok = buyEquip(d.eq);
      if (ok && FL.game && FL.game.audio) { try { FL.game.audio.init(); FL.game.audio.play(d.sel ? 'click' : 'pickup', {}); } catch (e) { /* 忽略 */ } }
    });
    listeners.push(render);
    render();
  }
  function render() { if (root) root.innerHTML = html(); }
  function craftLabel() {
    const c = craftOf(D.owned.includes(D.sel) ? D.sel : 'F16');
    const ups = UPGRADES.filter(u => D.up[u.key]).map(u => u.name + ' ' + D.up[u.key]);
    return c.name + (c.key === 'JETPACK' && D.equip.includes('RPG') ? ' + 火箭筒' : '') + (ups.length ? ' · ' + ups.join('、') : '');
  }

  FL.hangar = {
    CRAFT, EQUIP, UPGRADES, EGGS, TEST,
    get data() { return D; }, get fp() { return D.fp; }, get selected() { return D.owned.includes(D.sel) ? D.sel : 'F16'; },
    reload() { D = load(); notify(); },
    spawnPlayer, playerType, score, award, discover, buyCraft, buyEquip, buyUpgrade, select,
    buildUI, render, craftLabel, onChange(f) { listeners.push(f); }
  };
})(window.FL);
