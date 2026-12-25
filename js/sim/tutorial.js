'use strict';
/*
 * 新手教學：互動式逐步引導。每一步檢查真實飛行狀態，完成後自動進入下一步。
 * 教學中玩家無敵、燃油無限、不會 G-LOC；墜機會自動重來該步驟。
 */
(function (FL) {
  const { Vec3, DEG, clamp } = FL;

  // 依輸入裝置挑選文字：{ k: 鍵盤, t: 觸控, g: 手把 } 或字串；
  // 簡易操控（左右 = 轉彎）另有 ke / te / ge 版本
  function pick(world, s) {
    if (typeof s === 'string') return s;
    const ui = world.ui || {}, e = ui.ctrl === 'easy';
    const dev = ui.pad && s.g ? 'g' : ui.touch && s.t ? 't' : 'k';
    return (e && s[dev + 'e']) || s[dev];
  }

  // 持續滿足條件一段時間
  function holdFor(M, cond, dt, sec) {
    M.hold = cond ? (M.hold || 0) + dt : 0;
    return M.hold >= sec;
  }

  function fpa(P) { return Math.asin(clamp(P.vel.y / Math.max(P.vel.len(), 1), -1, 1)); }

  // 靶機簡易自動駕駛：維持航向、高度、速度
  function droneFly(ac, hdg, alt, speed) {
    if (!ac.alive) return;
    const d = ac.data;
    const hErr = FL.wrapPi(hdg - d.hdg);
    const bankT = clamp(hErr * 2.5, -0.5, 0.5);
    ac.ctl.roll = clamp((bankT - d.roll) * 2, -1, 1);
    const vsT = clamp((alt - ac.pos.y) * 0.05, -12, 12);
    ac.ctl.pitch = clamp((vsT - ac.vel.y) * 0.05 + (1 / Math.max(Math.cos(d.roll), 0.5) - 1) * 0.12, -0.3, 0.5);
    ac.ctl.throttle = clamp(0.62 + (speed - d.V) * 0.02, 0.2, 0.79);
  }

  function spawnDrone(world, P, dist, side, up, speed, name) {
    const h = P.data.hdg;
    const f = new Vec3(Math.sin(h), 0, -Math.cos(h)), r = new Vec3(Math.cos(h), 0, Math.sin(h));
    const pos = P.pos.clone().addScaled(f, dist).addScaled(r, side);
    pos.y += up;
    const d = new FL.Aircraft('MIG29', { side: 'red', callsign: name, flares: 0, chaff: 0 });
    d.loadout = []; d.gunRounds = 0;
    d.place(pos, h, 0, 0, speed);
    d.ctl.throttle = 0.7; d.eng.core = 0.9;
    d.drone = { hdg: h, alt: pos.y, speed };
    world.addAircraft(d);
    return d;
  }

  function removeDrone(world, d) {
    if (!d) return;
    const i = world.aircraft.indexOf(d);
    if (i >= 0) world.aircraft.splice(i, 1);
    if (world.avionics && world.avionics.radar.target === d) world.avionics.radar.target = null;
    d.alive = false; d.crashed = true;
  }

  // 虛擬發射者（訓練飛彈用）
  function launcher(pos, vel, q) {
    return { pos, vel, q, side: 'red', alive: true, callsign: '教官', radar: null, toWorld() { return this.pos.clone(); } };
  }

  const STEPS = [
    {
      title: '歡迎登機', manual: true, point: 'fpm',
      text: {
        k: '這是 F-16 的抬頭顯示器（HUD）。黃圈標示的<b>帶翅膀小圓圈</b>是「飛行路徑標記」，代表飛機<b>真正前進的方向</b>；橫跨畫面的長線是<b>地平線</b>。<br>按 <kbd>Enter</kbd> 或點「繼續」。',
        t: '這是 F-16 的抬頭顯示器（HUD）。黃圈標示的<b>帶翅膀小圓圈</b>代表飛機<b>真正前進的方向</b>；橫跨畫面的長線是<b>地平線</b>。<br>點「繼續」。'
      }
    },
    {
      title: '操縱桿在哪裡', manual: true, point: 'stickzone', touchOnly: true,
      text: {
        t: '<b>左手</b>：按住左下角的<b>搖桿</b>拖曳，就是駕駛桿。<br><b>右手</b>：最右邊的滑桿是<b>油門</b>，紅色大鈕是<b>開火</b>，其他按鍵都在儀表板上，亮燈就是啟用中。<br>設定裡可以改成<b>傾斜手機</b>操控。',
        te: '<b>左手</b>：按住左下角的<b>搖桿</b>拖曳——<b>往哪邊推，飛機就往哪邊轉</b>，放開會自己改平；往下拉是抬頭、往上推是低頭。<br><b>右手</b>：最右邊的滑桿是<b>油門</b>，紅色大鈕是<b>開火</b>，其他按鍵都在儀表板上，亮燈就是啟用中。<br>想自己控制滾轉，暫停選單可以把操控方式改成「標準」或「進階」。'
      }
    },
    {
      title: '向右滾轉', point: 'bank',
      text: {
        k: '按住 <kbd>D</kbd> 或 <kbd>→</kbd>，讓飛機向右傾斜到 <b>45°</b>（看 HUD 下方的坡度刻度）。',
        t: '按住搖桿<b>往右</b>拖，讓飛機向右傾斜到 <b>45°</b>（看 HUD 下方的坡度刻度）。',
        g: '左搖桿<b>往右</b>推，讓飛機向右傾斜到 <b>45°</b>。',
        ke: '按住 <kbd>D</kbd> 或 <kbd>→</kbd>：飛機會向右傾斜並開始轉彎，按越久壓得越斜。讓坡度超過 <b>45°</b>（看 HUD 下方的坡度刻度）。',
        te: '搖桿<b>往右推</b>（推一半就夠）：飛機會向右傾斜並開始轉彎，推越多壓得越斜。讓坡度超過 <b>45°</b>（看 HUD 下方的坡度刻度）。',
        ge: '左搖桿<b>往右</b>推：飛機會向右傾斜並開始轉彎。讓坡度超過 <b>45°</b>。'
      },
      check(w) { return w.player.data.roll > 40 * DEG; },
      progress(w) { return '坡度 ' + Math.round(w.player.data.roll / DEG) + '° / 45°'; }
    },
    {
      title: '改平', point: 'bank',
      text: {
        k: '輕按 <kbd>A</kbd> 把機翼拉回水平（坡度 ±10° 內）。操控方式選「標準」時，放開按鍵就會自動改平。',
        t: '往左拖，讓坡度回到 ±10° 內（操控方式選「標準」時，放開手指就會自動改平）。',
        g: '放開或往左推，讓坡度回到 ±10° 內。',
        ke: '<b>放開按鍵</b>，飛機會自己把機翼改平。',
        te: '<b>放開手指</b>，飛機會自己把機翼改平。',
        ge: '<b>放開搖桿</b>，飛機會自己把機翼改平。'
      },
      check(w, dt) { return holdFor(this, Math.abs(w.player.data.roll) < 10 * DEG, dt, 1.0); },
      progress(w) { return '坡度 ' + Math.round(w.player.data.roll / DEG) + '°'; }
    },
    {
      title: '拉桿爬升', point: 'fpm',
      text: {
        k: '按住 <kbd>S</kbd> 或 <kbd>↓</kbd> 拉桿，讓飛行路徑標記升到地平線上方 <b>10°</b>（俯仰梯上的「10」）。',
        t: '搖桿<b>往下拉</b>（就像把駕駛桿往後拉），讓路徑標記升到地平線上方 <b>10°</b>。',
        g: '左搖桿<b>往後拉</b>，讓路徑標記升到地平線上方 <b>10°</b>。'
      },
      check(w) { return fpa(w.player) > 9 * DEG; },
      progress(w) { return '爬升角 ' + Math.round(fpa(w.player) / DEG) + '° / 10°'; }
    },
    {
      title: '推桿改平', point: 'fpm',
      text: {
        k: '按 <kbd>W</kbd> 或 <kbd>↑</kbd> 推桿，讓路徑標記回到地平線附近並保持 2 秒。',
        t: '<b>往上推</b>，讓路徑標記回到地平線附近並保持 2 秒。',
        g: '左搖桿<b>往前推</b>，讓路徑標記回到地平線附近並保持 2 秒。',
        ke: '放開時飛機會<b>維持現在的爬升角</b>。按 <kbd>W</kbd> 或 <kbd>↑</kbd> 推桿，讓路徑標記回到地平線附近，放開保持 2 秒。',
        te: '放開時飛機會<b>維持現在的爬升角</b>。<b>往上推</b>，讓路徑標記回到地平線附近，放開保持 2 秒。',
        ge: '放開時飛機會<b>維持現在的爬升角</b>。左搖桿<b>往前推</b>，讓路徑標記回到地平線附近，放開保持 2 秒。'
      },
      check(w, dt) { return holdFor(this, Math.abs(fpa(w.player)) < 3 * DEG, dt, 2.0); },
      progress(w) { return '爬升角 ' + (fpa(w.player) / DEG).toFixed(1) + '°'; }
    },
    {
      title: '轉彎', point: 'heading',
      text: {
        k: '先按 <kbd>A</kbd> 向左傾斜約 <b>60°</b>，再按住 <kbd>S</kbd> 拉桿轉彎。看上方航向帶，轉到 <b>270</b> 後改平。',
        t: '先往左拖讓飛機傾斜約 <b>60°</b>，再<b>往左下</b>拉住轉彎。看上方航向帶，轉到 <b>270</b> 後放開改平。',
        g: '左搖桿往左傾斜約 60°，再往後拉轉彎，轉到航向 <b>270</b> 後改平。',
        ke: '<b>按住 <kbd>A</kbd></b>：飛控會自己壓坡度、補升力，水平地向左轉（同時按 <kbd>S</kbd> 會轉得更急）。看上方航向帶，轉到 <b>270</b> 後放開。',
        te: '搖桿<b>往左推住</b>：飛控會自己壓坡度、補升力，水平地向左轉——推越多轉越急，同時往下拉還能更急。看上方航向帶，轉到 <b>270</b> 後放開。',
        ge: '左搖桿<b>往左推住</b>：飛控會自己壓坡度、補升力，水平地向左轉。轉到航向 <b>270</b> 後放開。'
      },
      check(w) {
        // 機頭航向或實際前進方向其中之一對準就算（大坡度轉彎時機頭會指向彎內，改平後才擺回來）
        const P = w.player, d = P.data, trk = Math.atan2(P.vel.x, -P.vel.z);
        return (Math.abs(FL.wrapPi(d.hdg - 270 * DEG)) < 20 * DEG || Math.abs(FL.wrapPi(trk - 270 * DEG)) < 16 * DEG) && Math.abs(d.roll) < 25 * DEG;
      },
      progress(w) { return '航向 ' + String(Math.round(w.player.data.hdg / DEG) % 360).padStart(3, '0') + ' → 270'; }
    },
    {
      title: '後燃器', point: 'status', key: 'thr',
      text: {
        k: '按住 <kbd>R</kbd>（或 <kbd>Shift</kbd>）推油門。油門會先停在 <b>MIL</b>（最大軍用推力），<b>放開再按一次</b>才會點燃後燃器，下方狀態列會顯示 <b>AB</b>。',
        t: '把最右邊的<b>油門</b>推到<b>黃線以上</b>點燃後燃器：油門上會顯示 <b>AB</b>。',
        g: '右搖桿往前推到底，點燃後燃器（狀態列顯示 AB）。'
      },
      check(w) { return w.player.eng.ab > 0.15; },
      progress(w) { const t = w.player.ctl.throttle, M = FL.MIL_DETENT; return '油門 ' + (w.player.eng.ab > 0.02 ? 'AB' : t >= M - 0.005 ? 'MIL' : Math.round(t / M * 100) + '%'); }
    },
    {
      title: '收油門', point: 'status', key: 'thr',
      text: {
        k: '後燃器推力大但<b>非常耗油</b>（看 FF 油耗數字）。按住 <kbd>F</kbd> 把油門收回 MIL 以下。',
        t: '後燃器推力大但<b>非常耗油</b>（看 FF 油耗數字）。把油門滑桿拉回<b>黃線以下</b>。',
        g: '後燃器非常耗油。右搖桿往後，把油門收回 MIL 以下。'
      },
      check(w) { return w.player.ctl.throttle < FL.MIL_DETENT - 0.01 && w.player.eng.ab < 0.05; }
    },
    {
      title: 'G 力與能量', manual: true, point: 'g',
      text: 'F-16 的駕駛桿是「<b>G 指令</b>」：放開時維持 1 G，拉越多轉越急，最多 9 G。但大 G 轉彎會讓<b>速度快速下降</b>——注意左邊的 G 值與空速。空戰就是在管理能量。'
    },
    {
      title: '雷達鎖定', point: 'target', key: 'KeyT',
      enter(w) {
        const P = w.player;
        this.drone1 = spawnDrone(w, P, 5500, 500, 0, 185, '靶機 1');
        w.msg('前方 5.5 km 出現靶機', 'info', 4);
      },
      text: {
        k: '前方出現一架<b>無人靶機</b>（紅色菱形）。按 <kbd>T</kbd> 用雷達鎖定，HUD 上會出現方框。',
        t: '前方出現一架<b>無人靶機</b>（紅色菱形）。點「<b>鎖定</b>」用雷達鎖定，HUD 上會出現方框。',
        g: '前方出現一架<b>無人靶機</b>。按 <b>A</b> 鍵用雷達鎖定。'
      },
      check(w) { return w.avionics.radar.target === this.drone1; }
    },
    {
      title: '發射響尾蛇飛彈', point: 'target', key: 'Space',
      enter(w) { w.avionics.select('AIM-9X'); this.m0 = w.stats.missiles; },
      text: {
        k: '把方框轉到 HUD 中央附近，聽到<b>高音</b>、看到 <b>SHOOT</b> 時按 <kbd>Space</kbd> 發射 AIM-9X。',
        t: '把方框轉到 HUD 中央附近，看到 <b>SHOOT</b> 時點「<b>開火</b>」發射 AIM-9X。',
        g: '把方框轉到 HUD 中央，看到 <b>SHOOT</b> 時按 <b>RT</b> 發射。'
      },
      check(w) { return w.stats.missiles > this.m0; },
      progress(w) {
        const s = w.avionics.seeker.state;
        return s === 'lock' ? '尋標頭鎖定 — 可以發射！' : s === 'track' ? '尋標頭追蹤中，再靠近一點' : '把目標放進 HUD 中央';
      }
    },
    {
      title: '命中確認',
      text: '紅外線飛彈會自己追蹤熱源，發射後你可以自由機動（"射後不理"）。',
      check(w) {
        if (!this.drone1.alive) return true;
        const mine = w.missiles.some(m => m.alive && m.owner === w.player);
        if (!mine && this.t > 2) return 'retry';
        return false;
      },
      retryTo: 11,
      retryMsg: '沒打中——再靠近一點、等 SHOOT 再發射',
      onRetry(w) {
        const st = w.player.loadout.find(s => s.type === 'AIM-9X' && s.fired);
        if (st) st.fired = false;
      }
    },
    {
      title: '切換機砲', point: 'weapon', key: 'Tab',
      enter(w) {
        const P = w.player;
        this.drone2 = spawnDrone(w, P, 1300, 60, 40, Math.max(170, P.data.V - 20), '靶機 2');
        w.msg('靶機 2 在正前方 1.3 km', 'info', 4);
      },
      text: {
        k: '第二架靶機很近。按 <kbd>Tab</kbd> 切換到<b>機砲（GUN）</b>，HUD 下方會顯示 GUN。',
        t: '第二架靶機很近。點「<b>武器</b>」切換到<b>機砲（GUN）</b>。',
        g: '按 <b>B</b> 鍵切換到<b>機砲（GUN）</b>。'
      },
      check(w) { return w.avionics.weapon === 'GUN'; }
    },
    {
      title: '機砲射擊', point: 'target', key: 'Space',
      enter(w) { w.avionics.radar.target = this.drone2; },
      text: {
        k: '雷達已鎖定。把<b>瞄準環</b>（大圓圈）壓在靶機上——它已經算好前置量——然後<b>按住</b> <kbd>Space</kbd> 開火。',
        t: '雷達已鎖定。把<b>瞄準環</b>（大圓圈）壓在靶機上，然後<b>按住</b>「<b>開火</b>」。',
        g: '把<b>瞄準環</b>壓在靶機上，按住 <b>RT</b> 開火。'
      },
      check(w) {
        if (!this.drone2.alive) return true;
        if (this.drone2.pos.dist(w.player.pos) > 6000 && this.t > 5) return 'retry';
        return false;
      },
      retryTo: 13,
      retryMsg: '靶機跑太遠了，換一架新的',
      progress(w) { return '距離 ' + (this.drone2.pos.dist(w.player.pos) / 1000).toFixed(2) + ' km'; }
    },
    {
      title: '躲避飛彈', key: 'KeyC',
      enter(w) {
        const P = w.player;
        const back = P.q.forward().scale(-1), right = P.q.right();
        const pos = P.pos.clone().addScaled(back, 3200).addScaled(right, -700).add(new Vec3(0, -200, 0));
        const L = launcher(pos, P.vel.clone(), P.q.clone());
        const m = new FL.Missile('R-73', L, P, [0, 0, 0]);
        m.dud = true;
        w.missiles.push(m);
        this.tm = m;
        w.msg('飛彈發射！（訓練彈）', 'alert', 4);
        w.sound('launchWarn');
      },
      text: {
        k: '<b>飛彈警告！</b>一枚訓練飛彈從後方逼近（不會造成傷害）。按 <kbd>C</kbd> 投放熱焰彈，同時大角度轉彎。',
        t: '<b>飛彈警告！</b>一枚訓練飛彈從後方逼近（不會造成傷害）。點「<b>熱焰</b>」投放熱焰彈，同時大角度轉彎。',
        g: '<b>飛彈警告！</b>按 <b>LT</b> 投放熱焰彈，同時大角度轉彎。'
      },
      check(w) {
        const m = this.tm;
        if (m.target && m.target !== w.player) return true;
        if (!m.alive) return m.result === 'hit' ? 'retry' : true;
        return false;
      },
      retryTo: 15,
      retryMsg: '被命中了！實戰中這是致命的——再試一次，記得投熱焰彈',
      progress(w) { return this.tm.alive ? '飛彈距離 ' + (this.tm.pos.dist(w.player.pos) / 1000).toFixed(1) + ' km' : ''; }
    },
    {
      title: '呼叫空投補給', key: 'KeyN', point: 'supplyBtn',
      enter(w) {
        w.tutorialSupply = true;
        const P = w.player;
        if (!P.loadout.some(s => s.fired) && P.loadout[0]) P.loadout[0].fired = true;
        w.supply.cooldown = 0; w.supply.drops.length = 0;
      },
      text: {
        k: '剛剛用掉了飛彈。按 <kbd>N</kbd> 呼叫<b>空投補給</b>：補給箱會出現在<b>正前方約 3 km、同樣的高度</b>，掛著降落傘、冒綠色煙。',
        t: '剛剛用掉了飛彈。點亮起來的綠色「<b>呼叫補給</b>」：補給箱會出現在<b>正前方約 3 km、同樣的高度</b>，掛著降落傘、冒綠色煙。',
        g: '剛剛用掉了飛彈。呼叫<b>空投補給</b>（鍵盤 N）：補給箱會出現在正前方約 3 km。'
      },
      check(w) { return w.supply.drops.length > 0; }
    },
    {
      title: '接補給箱', point: 'crate',
      enter(w) { this.p0 = w.supply.picks || 0; },
      text: '<b>保持航向直直飛</b>，從補給箱旁邊 <b>120 m</b> 內飛過就會拿到（綠色標記就是它）。飛彈、機砲、熱焰彈會補滿，油料與機體也會補一些。',
      check(w) {
        if ((w.supply.picks || 0) > this.p0) return true;
        if (!w.supply.drops.length) return 'retry';
        return false;
      },
      retryTo: 16,
      retryMsg: '沒接到——再呼叫一次，這次保持航向直直飛過去',
      progress(w) { const d = w.supply.drops[0]; return d ? '補給箱距離 ' + (d.pos.dist(w.player.pos) / 1000).toFixed(2) + ' km' : ''; }
    },
    {
      title: '自動降落', key: 'KeyJ', point: 'landBtn',
      enter(w) {
        // 教官把你帶回基地南方的進場航線上
        w.tutorialLand = true;
        const P = w.player;
        P.place(new Vec3(-250, 520, -9000), Math.PI, 0, 0, 115);
        P.ctl.gear = false; P.gearPos = 0; P.ctl.throttle = 0.6; P.hp = 75;
        if (w.ui && w.ui.syncThrottle) w.ui.syncThrottle(0.6);
        w.msg('教官把你帶到基地北方 7 km 的海面上：正前方就是跑道', 'info', 4);
      },
      text: {
        k: '機體受了點傷，回基地整備吧。按 <kbd>J</kbd> 開啟<b>自動降落</b>：自動駕駛會放起落架、減速、對準跑道、觸地、煞車停妥。<br>（想自己飛也可以：按 <kbd>G</kbd> 放起落架，跟著畫面下方的「進場」提示飛。）',
        t: '機體受了點傷，回基地整備吧。點亮起來的藍色「<b>自動降落</b>」：自動駕駛會放起落架、減速、對準跑道、觸地、煞車停妥。<br>（想自己飛也可以：點「起落架」後跟著「進場」提示飛。）',
        g: '機體受了點傷，回基地整備吧。開啟<b>自動降落</b>（鍵盤 J），自動駕駛會帶你降落停妥。'
      },
      check(w) { return w.autolandActive || w.player.ctl.gear; }
    },
    {
      title: '降落', respawnTo: 18,
      text: '自動駕駛正在進場：看上方的狀態列。<b>動駕駛桿就會解除</b>改回手動。觸地後油門在一半以下會<b>自動煞車</b>停下。',
      check(w) {
        const P = w.player;
        return P.onGround && (P.data.gs || 0) < 3 && FL.terrain.onPavement(P.pos.x, P.pos.z);
      },
      progress(w) {
        const P = w.player;
        if (P.onGround) return '滑行減速中…';
        const d = Math.hypot(P.pos.x - 0, P.pos.z + 1200);
        return '距離跑道 ' + (d / 1000).toFixed(1) + ' km · 高度 ' + Math.round(P.data.agl || 0) + ' m';
      }
    },
    {
      title: '地勤整備', point: 'status',
      enter(w) { this.g0 = w.supply.groundDone || 0; },
      text: '停在跑道（或滑行道、停機坪、友軍航艦甲板）上，油門在一半以下，<b>地勤約 5 秒</b>就會補滿飛彈、機砲、油料並修好機體——看畫面上的整備進度條。',
      check(w) { return (w.supply.groundDone || 0) > this.g0; },
      progress(w) { return w.supply.groundT > 0 ? '整備中 ' + Math.round(w.supply.groundT / 5 * 100) + '%' : (w.player.ctl.throttle > 0.6 ? '把油門收到一半以下' : ''); }
    },
    {
      title: '起飛', point: 'status', key: 'thr',
      enter(w) {
        // 地勤把飛機拖到 36 號跑道頭：之後每次出擊都從這裡開始
        const P = w.player, A = FL.terrain.AIRPORT;
        w.tutorialSupply = true;
        FL.supply.rearm(P, 'ground'); this.fullFuel = true;      // 加滿再出發：滑跑時地勤才不會又跳出來說要整備
        P.place(new Vec3(0, A.elev + P.t.gearH, 1430), 0, 0, 0, 0, true);
        P.ctl.speedbrake = false;
        if (w.ui && w.ui.syncThrottle) w.ui.syncThrottle(0);
        w.msg('地勤把你拖到 36 號跑道頭', 'info', 4);
      },
      text: {
        k: '最後學<b>起飛</b>——以後每次出擊都從跑道頭開始。按住 <kbd>R</kbd>（或 <kbd>Shift</kbd>）把<b>油門推到底</b>，煞車會自動放開開始滑跑；畫面提示「速度夠了」時輕輕拉桿 <kbd>S</kbd>/<kbd>↓</kbd>，機頭抬起來就離地，<b>起落架會自動收起</b>。',
        ke: '最後學<b>起飛</b>——以後每次出擊都從跑道頭開始。按住 <kbd>R</kbd>（或 <kbd>Shift</kbd>）把<b>油門推到底</b>，煞車會自動放開開始滑跑；畫面提示「速度夠了」時輕輕拉桿 <kbd>S</kbd>/<kbd>↓</kbd> 就離地。<br>簡易操控：忘了拉也沒關係，飛機會<b>自己抬頭起飛</b>、自動收起落架。',
        t: '最後學<b>起飛</b>——以後每次出擊都從跑道頭開始。把右邊的<b>油門滑桿推到頂</b>，煞車會自動放開開始滑跑；畫面提示「速度夠了」時把搖桿輕輕<b>往下拉</b>，機頭抬起來就離地，<b>起落架會自動收起</b>。',
        te: '最後學<b>起飛</b>——以後每次出擊都從跑道頭開始。把右邊的<b>油門滑桿推到頂</b>，煞車會自動放開開始滑跑；畫面提示「速度夠了」時把搖桿輕輕<b>往下拉</b>就離地。<br>簡易操控：忘了拉也沒關係，飛機會<b>自己抬頭起飛</b>、自動收起落架。',
        g: '最後學<b>起飛</b>——以後每次出擊都從跑道頭開始。把<b>油門推到底</b>，煞車會自動放開開始滑跑；畫面提示「速度夠了」時輕輕拉桿，機頭抬起來就離地，<b>起落架會自動收起</b>。'
      },
      check(w) { const P = w.player; return !P.onGround && (P.data.agl || 0) > 60; },
      progress(w) {
        const P = w.player;
        if (!P.onGround) return '離地了！繼續爬升… 高度 ' + Math.round(P.data.agl || 0) + ' m';
        return P.ctl.throttle < 0.6 ? '把油門推到底' : (P.data.gs || 0) < 3 ? '引擎加速中…' : '滑跑加速中…';
      }
    },
    {
      title: '教學完成', manual: true, last: true,
      text: '恭喜！你學會了飛行、鎖定、飛彈、機砲、反制，還有<b>空投補給</b>、<b>降落整備</b>與<b>起飛</b>。<br>戰鬥中彈藥不夠就呼叫補給；受傷或想全部補滿就用「自動降落」回基地或友軍航艦。<br>接下來進入<b>戰區作戰</b>：你會從基地跑道出發，所有敵人都在同一個戰區，依戰況陸續出動。'
    }
  ];

  const TUTORIAL = {
    id: 'tutorial', title: '新手教學', tag: '一步步學會飛行與空戰',
    desc: '跟著提示操作：認識 HUD、滾轉、爬升、轉彎、後燃器，再用雷達鎖定靶機、發射飛彈、用機砲射擊、用熱焰彈甩開飛彈，最後學會呼叫空投補給、自動降落、地勤整備，再從跑道起飛。教學中不會被擊落，墜機也會自動重來。',
    tutorial: true,
    setup(world) {
      const P = new FL.Aircraft('F16', { side: 'blue', callsign: 'VIPER 1', player: true });
      FL.missionUtil.loadout(P, [['AIM-9X', 'tip'], ['AIM-9X', 'tip']]);
      P.place(new Vec3(0, 4000, -14000), 0, 0, 0, 220);
      P.ctl.throttle = 0.7; P.eng.core = 0.88;
      P.invulnerable = true;
      world.setPlayer(P);
      world.gEffects = false;
      world.settings.maws = true;
      world.tutorialSupply = false; world.tutorialLand = false;
      this.steps = STEPS.filter(s => !s.touchOnly || (world.ui && world.ui.touch));
      this.i = -1; this.fullFuel = false;
      this.next(world);
    },
    next(world) {
      this.i++;
      this.t = 0; this.hold = 0; this.doneT = null;
      const s = this.steps[this.i];
      if (!s) return;
      if (s.enter) s.enter.call(this, world);
      world.tutorial = {
        i: this.i, n: this.steps.length, title: s.title, html: pick(world, s.text),
        manual: !!s.manual, last: !!s.last, point: s.point || null, key: s.key || null, done: false, progress: ''
      };
    },
    goto(world, idx) {
      // idx 為原始 STEPS 索引，換算成過濾後的索引
      const target = STEPS[idx];
      const j = this.steps.indexOf(target);
      this.i = (j >= 0 ? j : this.i) - 1;
      this.next(world);
    },
    respawn(world) {
      const P = world.player;
      const hdg = P.data.hdg || 0;
      P.crashed = false; P.alive = true; P.hp = 100; P.gloc = 0; P.gStress = 0;
      P.place(new Vec3(P.pos.x, Math.max(4000, FL.terrain.surface(P.pos.x, P.pos.z) + 3000), P.pos.z), hdg, 0, 0, 220);
      P.ctl.gear = false; P.gearPos = 0;
      world.msg('別擔心——教學中墜機會自動重來', 'warn', 4);
      const cur = this.steps[this.i];
      if (cur && cur.respawnTo !== undefined) { this.goto(world, cur.respawnTo); return; }
      this.i--; this.next(world);
    },
    update(world, dt) {
      const P = world.player;
      if (world.over) return;
      if (P.crashed || !P.alive) { this.respawn(world); return; }
      P.fuel = P.t.fuelMax * (this.fullFuel ? 1 : 0.8);
      for (const a of world.aircraft) if (a.drone) droneFly(a, a.drone.hdg, a.drone.alt, a.drone.speed);
      const s = this.steps[this.i];
      const T = world.tutorial;
      if (!s || !T) return;
      this.t += dt;
      if (world.tutorialSkip) {
        world.tutorialSkip = false;
        if (s.last) { world.over = { result: 'win', reason: '完成新手教學', t: world.time }; return; }
        // 跳過需要目標的步驟時，確保後續步驟有東西可打
        // 跳過時替玩家完成必要狀態，讓後續步驟能繼續
        if (s === STEPS[10]) world.avionics.radar.target = this.drone1;
        if (s === STEPS[11] || s === STEPS[12]) { removeDrone(world, this.drone1); this.goto(world, 13); return; }
        if (s === STEPS[13]) world.avionics.select('GUN');
        if (s === STEPS[14]) { removeDrone(world, this.drone2); this.goto(world, 15); return; }
        if (s === STEPS[15] && this.tm) this.tm.alive = false;
        if (s === STEPS[16]) { this.goto(world, 18); return; }
        if (s === STEPS[17]) { world.supply.drops.length = 0; FL.supply.rearm(world.player, 'drop'); }
        if (s === STEPS[19]) {
          const P = world.player, A = FL.terrain.AIRPORT;
          P.place(new Vec3(0, A.elev + P.t.gearH, 600), 0, 0, 0, 0, true);
          P.ctl.gear = true; P.gearPos = 1; P.onGround = true; P.ctl.throttle = 0; P.ctl.brake = true;
          if (world.ui && world.ui.syncThrottle) world.ui.syncThrottle(0);
        }
        if (s === STEPS[20]) FL.supply.rearm(world.player, 'ground');
        this.next(world);
        return;
      }
      if (this.doneT !== null) {
        this.doneT -= dt;
        if (this.doneT <= 0) {
          if (s.last) world.over = { result: 'win', reason: '完成新手教學', t: world.time };
          else this.next(world);
        }
        return;
      }
      if (s.manual) {
        if (world.tutorialNext) { world.tutorialNext = false; T.done = true; this.doneT = s.last ? 0.01 : 0.25; }
        return;
      }
      world.tutorialNext = false;
      const r = s.check.call(this, world, dt);
      if (r === 'retry') {
        world.msg(s.retryMsg || '再試一次', 'warn', 4);
        if (s.onRetry) s.onRetry.call(this, world);
        if (s === STEPS[14]) removeDrone(world, this.drone2);
        this.goto(world, s.retryTo);
        return;
      }
      if (r) {
        T.done = true;
        this.doneT = 1.1;
        world.sound('splash');
        return;
      }
      T.progress = s.progress ? s.progress.call(this, world) : '';
    }
  };

  FL.MISSIONS.unshift(TUTORIAL);
  FL.tutorial = { STEPS, pick };
})(window.FL);
