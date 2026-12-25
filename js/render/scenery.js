'use strict';
/*
 * 基地佈景：機庫、塔台、作戰中心、油槽、掩體、停放的戰機、勤務車輛與地勤人員、樹木、燈柱
 *  每件都是獨立模型，依距離各自切換細節層；座標對齊跑道 / 停機坪地面繪製（terrain.js、shaders.js）
 */
(function (FL) {
  const { Vec3, Quat, DEG } = FL;
  const E = FL.terrain.AIRPORT.elev, L = [];
  // 名稱、x、z、航向（度，0 = 朝北 −z）、高度修正、倍率
  const put = (n, x, z, h = 0, y = 0, s = 1, o = {}) => L.push(Object.assign({ n, q: Quat.fromEuler(h * DEG, 0, 0), p: new Vec3(x, E + y, z), s }, o));
  for (let i = 0; i < 4; i++) put(i % 2 ? 'ap_hangar2' : 'ap_hangar', 505, -300 + i * 75, 270);
  put('ap_tower', 300, 230); put('ap_terminal', 380, 236);
  for (let i = 0; i < 3; i++) put('ap_tank', 600 + i * 28, 120);
  for (let i = 0; i < 3; i++) put('ap_shelter', 330, 700 + i * 110, 270);
  for (const z of [-338, -190, -40, 110]) put('ap_light', z < -300 ? 474 : 455, z, 270); for (const z of [-260, -20, 200]) put('ap_light', 214, z, 90);      // 最北那支靠機庫一點，讓出大廳停機位的鏡頭
  put('ap_sock', 62, 1230); put('ap_sock', 62, -1230); put('ap_sock', -58, 0);
  // 停機坪上的戰機（起落架放下）＋地勤作業
  for (let i = 0; i < 3; i++) {
    const z = -150 + i * 35; put('f16', 400, z, 270, 2.0, 1, { rig: { p: 0, r: 0, y: 0, g: 1, sb: 0, nz: 0.55 } });
    put('ap_ladder', 395.6, z + 1.5, 180); put('ap_cart', 405, z + 7.5, 250 + i * 25);
  }
  put('ap_fuel', 414, -98, 200); put('ap_fire', 322, 196, 0); put('ap_fire', 330, 196, 0); put('ap_jeep', 352, 200, 80); put('ap_jeep', 436, -196, 300); put('ap_cart', 470, -205, 40); put('ap_cart', 474, -201, 90);
  put('ap_crewA', 384, -150, 90); put('ap_crewA', 384, -80, 90); put('ap_crewB', 397, -113, 310); put('ap_crewC', 409, -106, 230); put('ap_crewB', 404.5, -141, 120); put('ap_crewC', 368, 200, 20);
  // 大廳停機位：1 號機庫（大門開著）正前方。選單畫面把你選的飛機停在這裡展示（main.js）
  const LOBBY = { x: 436, z: -300, hdg: 270 };
  put('ap_stand', LOBBY.x, LOBBY.z, LOBBY.hdg);
  put('ap_crewA', 414.5, -297.5, 96); put('ap_cart', 441, -281, 255); put('ap_crewB', 443.5, -283.5, 200); put('ap_crewC', 438.2, -282.6, 130); put('ap_ladder', 447, -279.5, 30);
  put('ap_jeep', 466, -322, 240);
  for (const [dx, dz] of [[-14.6, -9], [-14.6, 9], [14.6, -9], [14.6, 9]]) put('ap_cone', LOBBY.x + dx, LOBBY.z + dz, 0);
  // 樹木：基地外圍的樹林與行道樹（固定亂數，每次都一樣）
  { let s = 7; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, T = ['tree_a', 'tree_b', 'tree_c', 'tree_a'];
    for (let i = 0; i < 26; i++) put(T[Math.floor(rnd() * 4)], 575 + rnd() * 150, -420 + i * 21 + rnd() * 12, rnd() * 360, 0, 0.75 + rnd() * 0.5, { far: 2600 });
    for (let i = 0; i < 10; i++) put(T[i % 2], 262 + i * 24, 284 + rnd() * 6, rnd() * 360, 0, 0.7 + rnd() * 0.25, { far: 2600 });
    for (let i = 0; i < 16; i++) put(T[Math.floor(rnd() * 4)], 390 + rnd() * 110, 640 + i * 24, rnd() * 360, 0, 0.8 + rnd() * 0.5, { far: 2600 });
    for (let i = 0; i < 18; i++) put(T[Math.floor(rnd() * 4)], -250 - rnd() * 160, -900 + i * 105 + rnd() * 60, rnd() * 360, 0, 0.8 + rnd() * 0.6, { far: 2600 }); }
  const WH = [1, 1, 1];
  function draw(R) {
    const c = R.cam.pos;
    if (Math.abs(c.x - 300) > 26000 || Math.abs(c.z) > 26000) return;
    const S = FL.scenery.state;      // 這個世界的損壞狀態（wreck.js）；大廳是 null = 全部完好
    for (const o of L) {
      if (o.far && (Math.abs(c.x - o.p.x) > o.far || Math.abs(c.z - o.p.z) > o.far)) continue;
      const w = S ? S.look(o) : null;
      if (w) {
        if (w.hide) continue;      // 躲起來的地勤、被炸飛的三角錐
        // 殘骸：歪倒、下陷、燒黑
        if (o.rig) FL.rigs.draw(R, o.n, w.q, w.p, o.s, w.tint, DEAD_RIG); else R.drawObject(o.n, w.q, w.p, w.s || o.s, w.tint);
        continue;
      }
      if (o.rig) FL.rigs.draw(R, o.n, o.q, o.p, o.s, WH, o.rig); else R.drawObject(o.n, o.q, o.p, o.s);
    }
  }
  const DEAD_RIG = { p: 0, r: 0, y: 0, g: 0, sb: 0, nz: 0 };
  FL.scenery = { list: L, draw, put, LOBBY, state: null };
})(window.FL);
