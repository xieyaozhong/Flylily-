'use strict';
/*
 * 地圖上的隱藏彩蛋（固定地點，所有任務都在，新手教學除外）：
 *  - 山頂秘密基地：南方山區一座被削平的山頂，有機庫、雷達、圍籬；停機坪上停著一架墜毀的飛碟，
 *    穿白袍的研究員正圍著一個綠色小個子。發現後，有機會引來外星同伴（UFO）
 *  - 露營客：西邊山坡上的帳篷、營火、休旅車，低空飛過會對你揮手；飛太低太快會把帳篷吹倒；
 *    用噴射背包降落在營地旁，他們會請你吃烤棉花糖（體力恢復）
 *  - 孤島 SOS：海灣西側的小島，沙灘上用石頭排出 SOS，三名受困者揮手求救、烽火冒著煙柱；
 *    低空通過回報座標（或用噴射背包降落在島上），海巡救難直升機會飛來一個個吊掛救起
 */
(function (FL) {
  const { Vec3, Quat, clamp, rand } = FL;
  const TR = FL.terrain, S = TR.SITES;
  const IDQ = new Quat();

  /* ================= 地點座標 ================= */
  const A = S.alien, C = S.camp, I = S.island;
  let siteH = null;
  function heights() {
    if (!siteH) siteH = { alien: TR.height(A.x, A.z), camp: TR.height(C.x, C.z) };
    return siteH;
  }
  // 孤島：SOS 朝向基地方向的沙灘
  const toBase = new Vec3(-I.x, 0, -I.z).normalize();          // 島 → 基地（radial）
  const right = new Vec3(toBase.z, 0, -toBase.x);               // 從基地看過去的「右手邊」
  const islandAng = Math.atan2(toBase.z, toBase.x);
  const onIsland = (d, da) => new Vec3(I.x + Math.cos(islandAng + da) * d, 0, I.z + Math.sin(islandAng + da) * d);
  const SURV = [-0.034, 0, 0.036].map((da, i) => { const p = onIsland(206 + i * 2, da); p.y = TR.surface(p.x, p.z); return p; });
  const FIRE = (() => { const p = onIsland(214, -0.085); p.y = TR.surface(p.x, p.z); return p; })();
  const CAMPFIRE = () => new Vec3(C.x, heights().camp + 0.3, C.z + 3);
  const BEACON = () => new Vec3(A.x + 45, heights().alien + 31, A.z - 45);
  const UFO_POS = () => new Vec3(A.x + 4, heights().alien + 1.5, A.z - 6);
  const UFO_Q = Quat.fromEuler(0.7, 0.16, -0.1);

  /* ================= 狀態與發現 ================= */
  function state(w) {
    return w.secrets || (w.secrets = { alien: {}, camp: {}, island: { left: 3 }, heli: null, msgs: [], smokeT: 0, campT: 0 });
  }
  function later(st, t, fn) { st.msgs.push({ t, fn }); }
  function hdist(p, x, z) { return Math.hypot(p.x - x, p.z - z); }
  function found(w, key) {
    const first = FL.hangar ? FL.hangar.discover(key, w) : true;
    const s = w.stats.secrets || (w.stats.secrets = {});
    if (!s[key]) s[key] = first ? 'first' : 'again';
    return first;
  }
  function landedNear(P, x, z, r) { return P.isJetpack && P.onGround && P.data.gs < 4 && hdist(P.pos, x, z) < r; }

  function update(w, dt) {
    const st = state(w), P = w.player;
    for (let i = st.msgs.length - 1; i >= 0; i--) { const m = st.msgs[i]; m.t -= dt; if (m.t <= 0) { st.msgs.splice(i, 1); m.fn(); } }
    smoke(w, st, dt);
    updateHeli(w, st, dt);
    if (!P || !P.alive) return;
    const hs = heights();
    /* ---- 山頂秘密基地 ---- */
    const al = st.alien, dA = hdist(P.pos, A.x, A.z), relA = P.pos.y - hs.alien;
    if (!al.found && dA < 900 && relA < 700) {
      al.found = true;
      const first = found(w, 'alien');
      w.msg('下方山頂有一座地圖上沒有的基地……', 'warn', 5);
      w.sound('glitch');
      later(st, 2.5, () => w.msg('停機坪上那是——一架墜毀的飛碟？！穿白袍的研究員正圍著一個綠色的小個子', 'alert', 6));
      later(st, 7, () => w.msg('基地無線電：「這裡是氣象站。你什麼都沒看到。」' + (first ? '（新發現：秘密基地）' : ''), 'dim', 6));
      if (FL.eggs && (FL.eggs.mode('ufo') || Math.random() < 0.4) && !w.aircraft.some(a => a.isUFO)) {
        later(st, 22, () => { if (w.player && w.player.alive && !w.over) { w.msg('雷達：一個不明物體正高速飛向那座山頂——它們來找同伴了！', 'alert', 6); FL.eggs.spawnUFO(w); } });
      }
    }
    if (al.found && !al.alarm && dA < 300 && relA < 130) {
      al.alarm = true;
      w.msg('基地警報大作！地上的人全都抬頭看著你——那個綠色小個子在對你揮手', 'warn', 5);
    }
    if (al.found && !al.visit && landedNear(P, A.x, A.z, 120)) {
      al.visit = true;
      w.msg('衛兵：「平民不得進入！」……綠色小個子偷偷塞給你一顆會發光的石頭', 'ok', 6);
      P.hp = Math.min(100, P.hp + 25);
    }
    /* ---- 露營客 ---- */
    const cp = st.camp, dC = hdist(P.pos, C.x, C.z), relC = P.pos.y - hs.camp;
    if (!cp.found && dC < 700 && relC < 450) {
      cp.found = true;
      const first = found(w, 'camp');
      w.msg('山坡上有人在露營：帳篷、營火、烤肉架——他們正對你揮手！' + (first ? '（新發現：露營客）' : ''), 'ok', 6);
    }
    if (cp.found && !cp.down && dC < 230 && relC < 90 && P.data.V > 110) {
      cp.down = true;
      (w.stats.secrets || (w.stats.secrets = {})).tent = true;
      w.msg('你飛得太低，噴流把帳篷整個吹倒了！露營客氣得跳腳', 'warn', 6);
      w.sound('whoosh');
      for (let i = 0; i < 14; i++) w.fx.dust(new Vec3(C.x + rand(-12, 12), hs.camp + rand(0, 2), C.z + rand(-14, 6)));
    }
    if (!cp.snack && landedNear(P, C.x, C.z, 50)) {
      cp.snack = true;
      if (!cp.found) { cp.found = true; found(w, 'camp'); }
      (w.stats.secrets || (w.stats.secrets = {})).snack = true;
      P.hp = Math.min(100, P.hp + 40);
      w.msg('露營客請你吃烤棉花糖：「噴射背包好酷！」（體力 +40）', 'ok', 6);
      w.sound('pickup');
    }
    /* ---- 孤島 SOS ---- */
    const il = st.island, dI = hdist(P.pos, I.x, I.z);
    if (!il.found && dI < 1600 && P.pos.y < 700) {
      il.found = true;
      const first = found(w, 'island');
      w.msg('小島的沙灘上用石頭排著「SOS」！三個人正對你拚命揮手' + (first ? '（新發現：孤島受困者）' : ''), 'alert', 6);
      if (!il.reported) later(st, 3, () => { if (!il.reported) w.msg('從他們頭上低空通過（150 m 以下）回報座標，救難隊就會出動', 'info', 7); });
    }
    if (il.found && !il.reported && il.left > 0) {
      const dp = hdist(P.pos, SURV[1].x, SURV[1].z);
      if (dp < 450 && P.pos.y < SURV[1].y + 160) report(w, st, '已回報座標！海巡救難直升機出動，約 1 分半後抵達');
      else if (landedNear(P, SURV[1].x, SURV[1].z, 90)) {
        (w.stats.secrets || (w.stats.secrets = {})).isleVisit = true;
        report(w, st, '你降落在小島上：「別擔心，救難直升機馬上就來！」（已回報座標）');
      }
    }
    // 空投補給箱落在島上：送給受困者
    if (il.left > 0 && !il.crate && w.supply) {
      for (const d of w.supply.drops) {
        if (d.landed && hdist(d.pos, I.x, I.z) < 330) {
          il.crate = true; (w.stats.secrets || (w.stats.secrets = {})).crate = true;
          w.msg('受困者收到補給箱，開心地打開了！（水和食物）', 'ok', 5);
          break;
        }
      }
    }
  }

  function report(w, st, text) {
    const il = st.island;
    il.reported = true;
    w.msg(text, 'ok', 6);
    w.sound('lock');
    const from = new Vec3(I.x, 0, I.z).addScaled(toBase, 7000);
    st.heli = { pos: new Vec3(from.x, 320, from.z), hdg: Math.atan2(-toBase.x, toBase.z), phase: 'in', t: 0, rotor: 0, vel: new Vec3(), cable: 0 };
  }

  function updateHeli(w, st, dt) {
    const H = st.heli;
    if (!H) return;
    H.t += dt; H.rotor += dt * 28;
    const il = st.island;
    let target, sp = 70;
    if (H.phase === 'in' || H.phase === 'hoist') {
      const sv = SURV[Math.max(0, 3 - il.left)] || SURV[1];
      target = new Vec3(sv.x, sv.y + 24, sv.z);
      const d = H.pos.dist(target);
      sp = Math.min(70, d * 0.35 + 2);
      if (H.phase === 'in' && d < 25) { H.phase = 'hoist'; H.hoistT = 0; w.msg('救難直升機抵達，開始吊掛救援', 'ok', 4); }
      if (H.phase === 'hoist') {
        H.hoistT += dt;
        H.cable = Math.min(1, H.hoistT / 2.5);
        if (H.hoistT > 5 && d < 30) {
          il.left--; H.hoistT = 0; H.cable = 0;
          w.msg('救起受困者 ' + (3 - il.left) + ' / 3', 'ok', 3);
          w.sound('pickup');
          if (il.left <= 0) {
            H.phase = 'out'; H.t = 0;
            const first = found(w, 'rescue');
            w.msg('受困者全數獲救！海巡：「感謝你的協助，飛行員！」' + (first ? '（新成就：孤島救援）' : ''), 'ok', 7);
          }
        }
      }
    } else {
      target = H.pos.clone().addScaled(toBase, 2000); target.y = 600;
      if (H.t > 50) { st.heli = null; return; }
    }
    const to = Vec3.sub(target, H.pos), dl = to.len();
    const want = dl > 0.5 ? to.scale(Math.min(sp, dl * 2) / dl) : new Vec3();
    H.vel = Vec3.lerp(H.vel, want, 1 - Math.exp(-1.5 * dt));
    H.pos.addScaled(H.vel, dt);
    const hv = Math.hypot(H.vel.x, H.vel.z);
    if (hv > 3) H.hdg = Math.atan2(H.vel.x, -H.vel.z);
    H.pitch = -Math.min(hv / 70, 1) * 0.18;
    const g = TR.surface(H.pos.x, H.pos.z);
    if (H.pos.y < g + 12) H.pos.y = g + 12;
    // 旋翼下洗：低空時海面 / 沙地揚起水霧
    H.washT = (H.washT || 0) + dt;
    if (H.pos.y - g < 45 && H.washT > 0.12) {
      H.washT = 0;
      const p = new Vec3(H.pos.x + rand(-8, 8), g + 0.5, H.pos.z + rand(-8, 8));
      if (TR.height(p.x, p.z) < 0) w.fx.wake(p, 0.6); else w.fx.dust(p);
    }
  }

  function smoke(w, st, dt) {
    const P = w.player;
    if (!P) return;
    st.smokeT += dt; st.campT += dt;
    // 孤島烽火：粗大的煙柱（受困者還在時才有），遠遠就看得到
    if (st.island.left > 0 && st.smokeT > 0.35 && hdist(P.pos, I.x, I.z) < 32000) {
      st.smokeT = 0;
      const W = w.weather.wind;
      w.fx.spawn({ p: FIRE.clone().add(new Vec3(rand(-0.6, 0.6), 1, rand(-0.6, 0.6))), v: new Vec3(W.x * 0.3 + rand(-0.6, 0.6), rand(11, 14), W.z * 0.3 + rand(-0.6, 0.6)),
        life: rand(48, 58), s0: 5, s1: rand(80, 115), c0: [0.58, 0.58, 0.58, 0.62], c1: [0.8, 0.81, 0.84, 0], drag: 0.02, fadeIn: 0.6 });
    }
    // 營火：小小的炊煙
    if (st.campT > 0.45 && hdist(P.pos, C.x, C.z) < 9000) {
      st.campT = 0;
      w.fx.spawn({ p: CAMPFIRE().add(new Vec3(0, 0.4, 0)), v: new Vec3(rand(-0.3, 0.3), rand(1.5, 2.5), rand(-0.3, 0.3)), life: rand(8, 12), s0: 0.6, s1: 7,
        c0: [0.55, 0.55, 0.55, 0.45], c1: [0.75, 0.75, 0.78, 0], drag: 0.2, fadeIn: 0.3 });
    }
  }

  /* ================= 繪製 ================= */
  function frame(time, near) { return near ? 1 + (Math.floor(time * 3) % 2) : 0; }
  function draw(R, w, time) {
    const cam = R.cam.pos, hs = heights(), st = w ? state(w) : null;
    const P = w && w.player, far = 15000;
    // 山頂秘密基地
    if (hdist(cam, A.x, A.z) < far) {
      R.drawObject('sec_base', IDQ, new Vec3(A.x, hs.alien, A.z));
      R.drawObject('ufo', UFO_Q, UFO_POS(), 0.9, [0.85, 0.9, 0.88]);
      // 研究員圍著飛碟、大門衛兵、吉普車
      const y = hs.alien + 0.12, look = (x, z) => Math.atan2(4 - x, z + 6);
      [['ap_sci1', 15, 0], ['ap_sci0', 18, 7], ['ap_sci2', 9, 9], ['ap_sci0', -4, 5], ['ap_sci2', -11, -2]].forEach(([n, x, z], i) => R.drawObject(n, Quat.fromEuler(look(x, z) + 0.12 * Math.sin(time * 0.5 + i * 2), 0, 0), new Vec3(A.x + x, y, A.z + z), 1.3));
      R.drawObject('ap_guard', Quat.fromEuler(Math.PI * 0.62, 0, 0), new Vec3(A.x + 3.8, y - 0.1, A.z + 92.5), 1.3); R.drawObject('ap_guard', Quat.fromEuler(Math.PI * 0.95, 0, 0), new Vec3(A.x + 10, y - 0.1, A.z + 92), 1.3); R.drawObject('ap_guard', Quat.fromEuler(-1.2, 0, 0), new Vec3(A.x - 6, y, A.z - 36), 1.3);
      R.drawObject('ap_jeep', Quat.fromEuler(-0.3, 0, 0), new Vec3(A.x - 22, y, A.z + 28), 1.1); R.drawObject('ap_jeep', Quat.fromEuler(-0.45, 0, 0), new Vec3(A.x - 28, y, A.z + 31), 1.1);
      const near = P && hdist(P.pos, A.x, A.z) < 1500;
      R.drawObject('sec_alien' + frame(time, near), Quat.fromEuler(-1.9, 0, 0), new Vec3(A.x + 12, hs.alien, A.z + 3));
    }
    // 露營客
    if (hdist(cam, C.x, C.z) < far) {
      const o = new Vec3(C.x, hs.camp, C.z);
      R.drawObject('sec_camp', IDQ, o);
      R.drawObject(st && st.camp.down ? 'sec_tents_down' : 'sec_tents', IDQ, o);
      const near = P && hdist(P.pos, C.x, C.z) < 1000;
      const angry = st && st.camp.down;
      const f = angry ? 2 - (Math.floor(time * 6) % 2) : frame(time, near);
      const hop = angry ? Math.abs(Math.sin(time * 8)) * 0.35 : 0;
      R.drawObject('sec_camper0' + f, Quat.fromEuler(2.8, 0, 0), new Vec3(C.x - 1.8, hs.camp + hop, C.z + 5.2));
      R.drawObject('sec_camper1' + f, Quat.fromEuler(-0.9, 0, 0), new Vec3(C.x + 2.2, hs.camp + hop, C.z + 1.4));
      R.drawObject('sec_kid' + frame(time + 0.17, near || angry), Quat.fromEuler(0.4, 0, 0), new Vec3(C.x + 0.6, hs.camp + Math.abs(Math.sin(time * 7)) * (near ? 0.3 : 0), C.z + 6.4));
    }
    // 孤島
    if (hdist(cam, I.x, I.z) < far + 3000) {
      R.drawObject('sec_island', IDQ, new Vec3(I.x, 0, I.z));
      const left = st ? st.island.left : 3, near = P && hdist(P.pos, I.x, I.z) < 3000;
      for (let i = 3 - left; i < 3; i++) {
        const p = SURV[i], f = frame(time + i * 0.21, near);
        const hop = near ? Math.abs(Math.sin(time * 5 + i)) * 0.4 : 0;
        R.drawObject('sec_surv' + i + f, Quat.fromEuler(islandAng + Math.PI / 2 + (i - 1) * 0.3, 0, 0), new Vec3(p.x, p.y + hop, p.z));
      }
    }
    // 救難直升機
    const H = st && st.heli;
    if (H && H.pos.dist(cam) < 20000) {
      const q = Quat.fromEuler(H.hdg, H.pitch || 0, 0);
      R.drawObject('sec_heli', q, H.pos);
      R.drawObject('sec_rotor', q.mul(Quat.axisAngle(new Vec3(0, 1, 0), H.rotor % 6.2832)), H.pos.clone().add(q.rotate(new Vec3(0, 2.15, -0.6))));
    }
  }
  function glow(parts, w, time, camPos) {
    const hs = heights(), st = w ? state(w) : null;
    const L = (p, col, base, k = 0.0012) => { const d = p.dist(camPos); if (d < 16000) parts.push({ p, size: Math.max(base, d * k), col, add: true }); };
    // 雷達塔紅色閃燈、探照燈、飛碟殘骸的綠光
    if (Math.floor(time * 1.5) % 2) L(BEACON(), [1, 0.15, 0.1, 1], 0.9, 0.0016);
    for (const [x, z] of [[-70, -70], [70, -70], [70, 70], [-70, 70]]) L(new Vec3(A.x + x, hs.alien + 11.6, A.z + z), [1, 0.97, 0.85, 0.8], 0.9, 0.0008);
    if (camPos.dist(UFO_POS()) < 5000) parts.push({ p: UFO_POS().add(new Vec3(0, -0.6, 0)), size: 6 + Math.sin(time * 3) * 1.5, col: [0.3, 1, 0.6, 0.45], add: true });
    // 營火
    const cf = CAMPFIRE();
    if (cf.dist(camPos) < 6000) for (let i = 0; i < 3; i++) parts.push({ p: cf.clone().add(new Vec3(rand(-0.25, 0.25), 0.25 + i * 0.25, rand(-0.25, 0.25))), size: 0.9 + Math.random() * 0.7 - i * 0.2, col: [1, 0.55 + Math.random() * 0.2, 0.2, 0.9], add: true });
    // 烽火
    if (!st || st.island.left > 0) {
      if (FIRE.dist(camPos) < 8000) for (let i = 0; i < 3; i++) parts.push({ p: FIRE.clone().add(new Vec3(rand(-0.4, 0.4), 0.5 + i * 0.5, rand(-0.4, 0.4))), size: 1.6 + Math.random() - i * 0.3, col: [1, 0.55, 0.18, 0.9], add: true });
    }
    // 救難直升機：航行燈、閃光燈、吊掛纜繩
    const H = st && st.heli;
    if (H) {
      const q = Quat.fromEuler(H.hdg, H.pitch || 0, 0), at = (v) => H.pos.clone().add(q.rotate(v));
      L(at(new Vec3(1.4, 0, -1)), [0.2, 1, 0.3, 1], 0.4, 0.0009); L(at(new Vec3(-1.4, 0, -1)), [1, 0.2, 0.15, 1], 0.4, 0.0009);
      if (Math.floor(time * 2.2) % 3 === 0) L(at(new Vec3(0, 2.6, 0)), [1, 1, 1, 1], 0.6, 0.0012);
      if (H.cable > 0) {
        const top = at(new Vec3(1.3, 0.4, -1.5)), bot = top.clone(); bot.y -= 22 * H.cable;
        for (let i = 0; i <= 10; i++) parts.push({ p: Vec3.lerp(top, bot, i / 10), size: 0.18, col: [0.2, 0.2, 0.2, 1], add: false });
      }
    }
  }

  FL.secrets = { update, draw, glow, state, later, hdist, found, landedNear, SURV, FIRE, sites: { alien: A, camp: C, island: I } };
})(window.FL);
