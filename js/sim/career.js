'use strict';
/*
 * 生涯：軍階與勳章（存在機庫存檔裡）
 *  - 軍階看「累計獲得的飛行點數」，晉升時另外發一筆獎金
 *  - 勳章看生涯統計（擊落、摧毀、落地、戰區成績…）與收藏（機種、塗裝、裝備），拿到時發一次點數
 *  - 每趟飛行結束時 hangar.award() 會呼叫 tally()：把這趟的戰果累加進生涯統計，再檢查新勳章與晉升
 */
(function (FL) {
  const H = FL.hangar;
  // [名稱, 需要的累計點數, 晉升獎金, 階級章（尉官槓、校官梅花、將官星）]
  const RANKS = [['少尉', 0, 0, '▬'], ['中尉', 500, 150, '▬▬'], ['上尉', 1500, 300, '▬▬▬'], ['少校', 3500, 500, '✿'], ['中校', 7000, 800, '✿✿'], ['上校', 12000, 1200, '✿✿✿'],
    ['少將', 20000, 2000, '★'], ['中將', 32000, 3000, '★★'], ['上將', 50000, 5000, '★★★']];
  const C0 = { kills: 0, ground: 0, gun: 0, strafe: 0, harm: 0, dumb: 0, cvr: 0, boss: 0, eagle: 0, dragon: 0, minor: 0, land: 0, perfect: 0, deck: 0, dodge: 0, side: 0, secs: 0,
    bestKills: 0, bestSecs: 0, thLevel: 0, thScore: 0, thWin: 0, tut: 0, bait: 0, burn: 0, wreck: 0, fire: 0 };
  const own = (D, keys) => keys.filter(k => D.equip.includes(k)).length;
  const eggs = (D) => Object.keys(D.found || {}).filter(k => D.found[k]).length;
  // need(C, D) → [目前, 目標]
  const MEDALS = [
    { key: 'first', cat: '空戰', name: '初次擊落', desc: '擊落第一架敵機', pts: 100, need: (C) => [C.kills, 1] },
    { key: 'ace', cat: '空戰', name: '王牌飛行員', desc: '累計擊落 5 架敵機', pts: 200, need: (C) => [C.kills, 5] },
    { key: 'ace2', cat: '空戰', name: '雙料王牌', desc: '累計擊落 25 架敵機', pts: 500, need: (C) => [C.kills, 25] },
    { key: 'ace3', cat: '空戰', name: '空中傳奇', desc: '累計擊落 100 架敵機', pts: 1500, need: (C) => [C.kills, 100] },
    { key: 'five', cat: '空戰', name: '一趟五殺', desc: '單趟飛行擊落 5 架敵機', pts: 400, need: (C) => [C.bestKills, 5] },
    { key: 'gun', cat: '空戰', name: '神槍手', desc: '用機砲擊落 10 架敵機', pts: 400, need: (C) => [C.gun, 10] },
    { key: 'net', cat: '空戰', name: '攔截網', desc: '攔截 30 枚巡弋飛彈或無人機', pts: 300, need: (C) => [C.minor, 30] },
    { key: 'dodge', cat: '空戰', name: '閃電反應', desc: '累計閃過 30 枚敵方飛彈', pts: 300, need: (C) => [C.dodge, 30] },
    { key: 'bait', cat: '空戰', name: '借刀殺人', desc: '讓敵人射向你的飛彈打下他們自己人', pts: 150, need: (C) => [C.bait, 1] },
    { key: 'bait5', cat: '空戰', name: '挑撥離間', desc: '借刀殺人 15 次', pts: 400, need: (C) => [C.bait, 15] },
    { key: 'pdfire', cat: '空戰', name: '護身火', desc: '騎飛龍燒掉 10 枚追來的飛彈', pts: 400, need: (C) => [C.burn, 10] },
    { key: 'g1', cat: '對地', name: '對地攻擊', desc: '摧毀 10 個地面 / 海上目標', pts: 150, need: (C) => [C.ground, 10] },
    { key: 'g2', cat: '對地', name: '戰車殺手', desc: '摧毀 50 個地面 / 海上目標', pts: 500, need: (C) => [C.ground, 50] },
    { key: 'g3', cat: '對地', name: '拆除大隊', desc: '摧毀 150 個地面 / 海上目標', pts: 1200, need: (C) => [C.ground, 150] },
    { key: 'weasel', cat: '對地', name: '野鼬', desc: '用 AGM-88 摧毀 5 個有雷達的目標', pts: 400, need: (C) => [C.harm, 5] },
    { key: 'rain', cat: '對地', name: '鐵雨', desc: '用火箭或炸彈摧毀 15 個目標', pts: 400, need: (C) => [C.dumb, 15] },
    { key: 'strafe', cat: '對地', name: '掃射高手', desc: '用機砲摧毀 10 個地面 / 海上目標', pts: 400, need: (C) => [C.strafe, 10] },
    { key: 'cvr', cat: '對地', name: '擊沉航艦', desc: '擊沉敵方航空母艦', pts: 500, need: (C) => [C.cvr, 1] },
    { key: 'wildfire', cat: '對地', name: '星火燎原', desc: '引發的森林大火累計燒掉 200 格（約 78 公頃）', pts: 300, need: (C) => [C.fire, 200] },
    { key: 'boss', cat: 'Boss', name: 'Boss 獵人', desc: '擊倒任何一隻 Boss', pts: 400, need: (C) => [C.boss + C.eagle + C.dragon, 1] },
    { key: 'eagle', cat: 'Boss', name: '獵鷹人', desc: '擊敗巨鷹王', pts: 400, need: (C) => [C.eagle, 1] },
    { key: 'dragon', cat: 'Boss', name: '屠龍者', desc: '擊敗尼格霍格', pts: 1000, need: (C) => [C.dragon, 1] },
    { key: 'land', cat: '飛行', name: '平安落地', desc: '完成第一次落地', pts: 100, need: (C) => [C.land, 1] },
    { key: 'perfect', cat: '飛行', name: '蝴蝶落地', desc: '完美落地 5 次', pts: 300, need: (C) => [C.perfect, 5] },
    { key: 'deck', cat: '飛行', name: '艦載機飛行員', desc: '在航空母艦上降落', pts: 300, need: (C) => [C.deck, 1] },
    { key: 'long', cat: '飛行', name: '長程巡航', desc: '單趟飛行超過 20 分鐘', pts: 200, need: (C) => [Math.floor(C.bestSecs / 60), 20], unit: ' 分' },
    { key: 'f10', cat: '飛行', name: '常客', desc: '出擊 10 次', pts: 100, need: (C, D) => [D.flights, 10] },
    { key: 'f100', cat: '飛行', name: '百次出擊', desc: '出擊 100 次', pts: 1000, need: (C, D) => [D.flights, 100] },
    { key: 'tut', cat: '戰區', name: '結訓', desc: '完成新手教學', pts: 100, need: (C) => [C.tut, 1] },
    { key: 'th3', cat: '戰區', name: '守住防線', desc: '戰區作戰打到戰況 3', pts: 150, need: (C) => [C.thLevel, 3] },
    { key: 'th6', cat: '戰區', name: '決戰時刻', desc: '戰區作戰打到戰況 6', pts: 500, need: (C) => [C.thLevel, 6] },
    { key: 'score', cat: '戰區', name: '高分飛行員', desc: '戰區作戰單場拿到 5,000 分', pts: 500, need: (C) => [C.thScore, 5000] },
    { key: 'thwin', cat: '戰區', name: '戰區英雄', desc: '戰區作戰獲勝', pts: 1500, need: (C) => [C.thWin, 1] },
    { key: 'side', cat: '戰區', name: '使命必達', desc: '完成 10 件支線任務', pts: 400, need: (C) => [C.side, 10] },
    { key: 'fleet', cat: '收藏', name: '機隊', desc: '擁有 6 種飛行器', pts: 300, need: (C, D) => [D.owned.length, 6] },
    { key: 'museum', cat: '收藏', name: '航空博物館', desc: '擁有全部飛行器', pts: 2000, need: (C, D) => [D.owned.length, H.CRAFT.length] },
    { key: 'paint', cat: '收藏', name: '調色盤', desc: '擁有 5 種塗裝', pts: 200, need: (C, D) => [D.paint.owned.length, 5] },
    { key: 'armed', cat: '收藏', name: '全副武裝', desc: '買齊火箭、炸彈、反輻射飛彈與電戰莢艙', pts: 300, need: (C, D) => [own(D, ['RKT', 'BOMB', 'HARM', 'ECM']), 4] },
    { key: 'eggs', cat: '收藏', name: '探險家', desc: '發現 15 個彩蛋', pts: 300, need: (C, D) => [eggs(D), 15] }
  ];
  const CATS = ['空戰', '對地', 'Boss', '飛行', '戰區', '收藏'];
  // 每日任務：每天從這裡抽三個（依日期固定），看當天生涯統計增加了多少；needs 是要先擁有的裝備
  const DAILY = [
    { k: 'kills', n: 3, text: '擊落 3 架敵機', pts: 120 }, { k: 'kills', n: 6, text: '擊落 6 架敵機', pts: 220 },
    { k: 'ground', n: 5, text: '摧毀 5 個地面 / 海上目標', pts: 120 }, { k: 'ground', n: 10, text: '摧毀 10 個地面 / 海上目標', pts: 220 },
    { k: 'gun', n: 1, text: '用機砲擊落 1 架敵機', pts: 150 }, { k: 'strafe', n: 2, text: '用機砲摧毀 2 個地面 / 海上目標', pts: 150 },
    { k: 'dumb', n: 3, text: '用火箭或炸彈摧毀 3 個目標', pts: 150, needs: ['RKT', 'BOMB'] }, { k: 'harm', n: 1, text: '用 AGM-88 摧毀 1 個有雷達的目標', pts: 150, needs: ['HARM'] },
    { k: 'side', n: 2, text: '完成 2 件支線任務', pts: 180 }, { k: 'minor', n: 5, text: '攔截 5 枚巡弋飛彈或無人機', pts: 120 },
    { k: 'dodge', n: 5, text: '閃過 5 枚敵方飛彈', pts: 100 }, { k: 'land', n: 1, text: '平安落地 1 次', pts: 100 },
    { k: 'perfect', n: 1, text: '完美落地 1 次', pts: 180 }, { k: 'secs', n: 600, text: '飛行 10 分鐘', pts: 80, unit: 60 }
  ];
  let today = () => { const d = new Date(), z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); };
  const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

  function data() {
    const D = H.data;
    D.cr = Object.assign({}, C0, D.cr || {});
    if (!D.medals || typeof D.medals !== 'object') D.medals = {};
    if (typeof D.rank !== 'number') D.rank = 0;
    return D;
  }
  // 今天的三個每日任務（換日就重抽，並記下當時的生涯統計當基準）
  function daily() {
    const D = data(), day = today();
    if (!D.daily || D.daily.day !== day || !Array.isArray(D.daily.ids)) {
      const pool = DAILY.map((t, i) => i).filter(i => !DAILY[i].needs || DAILY[i].needs.some(k => D.equip.includes(k)));
      let h = hash(day); const ids = [];
      while (ids.length < 3 && pool.length) {
        h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
        const i = pool.splice(h % pool.length, 1)[0];
        if (!ids.some(j => DAILY[j].k === DAILY[i].k)) ids.push(i);      // 同一種統計一天只出一題
      }
      D.daily = { day, ids, base: Object.assign({}, D.cr), done: ids.map(() => 0) };
    }
    return D.daily.ids.map((id, j) => { const t = DAILY[id], cur = Math.max(0, (D.cr[t.k] || 0) - (D.daily.base[t.k] || 0)); return { j, t, cur: Math.min(cur, t.n), done: !!D.daily.done[j] }; });
  }
  const rankIdx = (total) => { let i = 0; while (i + 1 < RANKS.length && total >= RANKS[i + 1][1]) i++; return i; };
  const rank = () => { const D = data(), i = rankIdx(D.total), nx = RANKS[i + 1] || null; return { i, name: RANKS[i][0], mark: RANKS[i][3], next: nx ? nx[0] : null, need: nx ? nx[1] - D.total : 0, frac: nx ? (D.total - RANKS[i][1]) / (nx[1] - RANKS[i][1]) : 1 }; };

  // 檢查新勳章與晉升：直接把獎勵加到點數（不算進累計，免得獎金再推升軍階）；回傳這次新拿到的
  function check() {
    const D = data(), C = D.cr, news = [];
    for (let guard = 0; guard < 4; guard++) {
      let any = false;
      for (const m of MEDALS) {
        if (D.medals[m.key]) continue;
        const [a, b] = m.need(C, D);
        if (a >= b) { D.medals[m.key] = 1; D.fp += m.pts; news.push({ type: 'medal', key: m.key, name: m.name, desc: m.desc, pts: m.pts }); any = true; }
      }
      for (const q of daily()) if (!q.done && q.cur >= q.t.n) { D.daily.done[q.j] = 1; D.fp += q.t.pts; news.push({ type: 'daily', name: q.t.text, pts: q.t.pts }); any = true; }
      const r = rankIdx(D.total);
      while (D.rank < r) { D.rank++; D.fp += RANKS[D.rank][2]; news.push({ type: 'rank', name: RANKS[D.rank][0], mark: RANKS[D.rank][3], pts: RANKS[D.rank][2] }); any = true; }
      if (!any) break;
    }
    return news;
  }
  // 把這趟飛行的戰果累加進生涯統計（同一趟可多次呼叫，只加增加的部分）
  function tally(w) {
    const D = data(), C = D.cr, S = w.stats || {}, seen = w.crSeen || (w.crSeen = {});
    const inc = (k, v) => { v = Math.floor(v || 0); const d = v - (seen[k] || 0); if (d > 0) { C[k] += d; seen[k] = v; } };
    const air = Math.max(0, (S.kills || 0) - (S.groundKills || 0));
    inc('kills', air); inc('ground', S.groundKills); inc('gun', S.gunKills); inc('strafe', S.strafeKills); inc('harm', S.harmKills); inc('dumb', S.dumbKills); inc('cvr', S.cvrKills);
    inc('boss', S.bosses); inc('eagle', S.eagle); inc('dragon', S.dragon); inc('minor', S.minor); inc('dodge', S.dodged); inc('bait', S.baitKills); inc('burn', S.burned); inc('wreck', S.wrecked); inc('fire', S.fires); inc('side', S.sideWon); inc('secs', S.flight);
    const g = S.landing ? String(S.landing.grade || '') : '';
    inc('land', S.landing ? 1 : 0); inc('perfect', g === '完美' ? 1 : 0); inc('deck', g.indexOf('航艦') === 0 ? 1 : 0);
    const win = !!(w.fpWin || (w.over && w.over.result === 'win')), def = w.missionDef;
    if (win && def && def.tutorial) inc('tut', 1);
    if (w.theater) { C.thLevel = Math.max(C.thLevel, w.theater.level || 0); C.thScore = Math.max(C.thScore, w.theater.score || 0); if (win) inc('thWin', 1); }
    C.bestKills = Math.max(C.bestKills, air); C.bestSecs = Math.max(C.bestSecs, Math.floor(S.flight || 0));
    const news = check();
    if (news.length) w.crNews = (w.crNews || []).concat(news);
    return w.crNews || [];
  }

  // 飛行中每隔幾秒看一次：拿到勳章當場報喜（點數立刻入帳；軍階要等結算才會變）
  function live(w) {
    if (!w || w.isDemo || !w.player || w.over) return;
    const n0 = (w.crNews || []).length; tally(w);
    const nw = (w.crNews || []).slice(n0);
    if (!nw.length) return;
    for (const x of nw) if (w.msg) w.msg(x.type === 'daily' ? '✔ 每日任務完成：' + x.name + '　+' + num(x.pts) + ' 點' : x.type === 'rank' ? '▲ 晉升「' + x.name + '」　+' + num(x.pts) + ' 點' : '🏅 獲得勳章「' + x.name + '」：' + x.desc + '　+' + num(x.pts) + ' 點', 'ok', 7);
    if (w.sound) w.sound('discover');
    H.commit();
  }

  /* ---------- 機庫頁面最上方的生涯區塊 ---------- */
  const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const num = (n) => Number(n).toLocaleString('en-US');
  let open = false;
  function html() {
    const D = data(), C = D.cr, R = rank(), got = MEDALS.filter(m => D.medals[m.key]).length;
    const hrs = Math.floor(C.secs / 3600), min = Math.floor(C.secs % 3600 / 60);
    let h = '<div class="cr-card"><div class="cr-rank"><i class="cr-ins">' + R.mark + '</i><div><b>' + R.name + '</b><small>' +
      (R.next ? '<span class="nw">累計 ' + num(D.total) + ' 點</span> · <span class="nw">再 ' + num(R.need) + ' 點升' + R.next + '</span>' : '累計 ' + num(D.total) + ' 點 · 最高軍階') + '</small></div></div>' +
      '<div class="hg-prog"><i style="width:' + (R.frac * 100).toFixed(1) + '%"></i></div>' +
      '<div class="cr-stats"><span>擊落 <b>' + num(C.kills) + '</b></span><span>摧毀 <b>' + num(C.ground) + '</b></span><span>出擊 <b>' + num(D.flights) + '</b></span><span>落地 <b>' + num(C.land) + '</b></span><span>飛行 <b>' + (hrs ? hrs + ' 時 ' : '') + min + ' 分</b></span></div></div>';
    const card = (m) => {
      const ok = !!D.medals[m.key], [a, b] = m.need(C, D), f = Math.max(0, Math.min(1, a / b));
      return '<div class="cr-medal' + (ok ? ' got' : '') + '"><b>' + (ok ? '🏅 ' : '') + esc(m.name) + '</b><small>' + esc(m.desc) + '</small>' +
        (ok ? '<em>已獲得</em>' : '<em>' + (b > 1 ? num(Math.min(a, b)) + ' / ' + num(b) + (m.unit || '') + ' · ' : '') + '+' + num(m.pts) + '</em><span class="cr-bar"><i style="width:' + (f * 100).toFixed(0) + '%"></i></span>') + '</div>';
    };
    // 每日任務
    const dq = daily();
    h += '<h4 class="hg-h">每日任務<small>每天換三個 · 完成 ' + dq.filter(q => q.done).length + ' / ' + dq.length + '</small></h4><div class="cr-medals">' + dq.map(q => {
      const u = q.t.unit || 1, f = q.cur / q.t.n;
      return '<div class="cr-medal' + (q.done ? ' got' : '') + '"><b>' + (q.done ? '✔ ' : '') + esc(q.t.text) + '</b>' + (q.done ? '<em>已完成 · +' + num(q.t.pts) + '</em>'
        : '<em>' + Math.floor(q.cur / u) + ' / ' + Math.floor(q.t.n / u) + ' · +' + num(q.t.pts) + '</em><span class="cr-bar"><i style="width:' + (f * 100).toFixed(0) + '%"></i></span>') + '</div>';
    }).join('') + '</div>';
    // 快拿到的三面
    const near = MEDALS.filter(m => !D.medals[m.key]).map(m => { const [a, b] = m.need(C, D); return [a / b, m]; }).sort((x, y) => y[0] - x[0]).slice(0, 3).map(x => x[1]);
    h += '<h4 class="hg-h">勳章<small>' + got + ' / ' + MEDALS.length + (near.length ? '　下一個目標' : '　全部到手！') + '</small></h4>';
    if (near.length) h += '<div class="cr-medals">' + near.map(card).join('') + '</div>';
    h += '<details class="hg-cat cr-all" data-cr="1"' + (open ? ' open' : '') + '><summary>全部勳章<small>' + got + ' / ' + MEDALS.length + '</small></summary>';
    for (const c of CATS) h += '<h5 class="cr-cat">' + c + '</h5><div class="cr-medals">' + MEDALS.filter(m => m.cat === c).map(card).join('') + '</div>';
    return h + '</details>';
  }
  const setOpen = (v) => { open = !!v; };

  FL.career = { RANKS, MEDALS, CATS, DAILY, data, rank, rankIdx, daily, check, tally, live, html, setOpen, setToday(f) { today = f; } };
})(window.FL);
