'use strict';
/* 主程式：遊戲迴圈、相機、渲染順序、選單與觸控 */
(function (FL) {
  const { Vec3, Quat, DEG, clamp, approach } = FL;
  const STEP = 1 / 120;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];

  // 新玩家預設「新手」難度；已儲存過設定的玩家會由 loadSettings 以儲存值覆蓋，不受影響
  const DEFAULTS = { difficulty: 'rookie', quality: null, weather: 'scattered', tod: 'day', gEffects: true, maws: true, labels: true, cockpit3d: true, invert: false, metric: false, volume: 0.8, assist: null, ctrl: null, gcas: true, tilt: false };
  const WEATHER = { clear: { cover: 2.0, fog: 0.00005 }, scattered: { cover: 0.56, fog: 0.00007 }, broken: { cover: 0.47, fog: 0.00009 } };
  const VIEWS = ['cockpit', 'chase', 'target', 'flyby', 'orbit'];
  const VIEW_NAMES = { cockpit: '座艙', chase: '追蹤', target: '目標', flyby: '低空通過', orbit: '環繞' };

  const game = {
    state: 'loading', paused: false, time: 0, frame: 0,
    view: 'cockpit', hudOn: true, zoom: false, padlock: false, lookingAway: false,
    cam: { pos: new Vec3(0, 500, 3000), q: new Quat(), fov: 60 * DEG, near: 1.5 },
    camRel: null, flybyPos: null, orbitDist: 40,
    touchUI: false, settings: {}, mission: null, world: null, demo: null,
    overT: null, lastCM: 0, cmWas: false, allowPortrait: false, touchLook: null, frameEma: 1 / 60, dynT: 0, tutI: -1, msgTop: 0, tutBottom: 0,
    pursuit: null, autoland: null, scope: false, scopeView: null, scopeDir: null, scopeFov: null, lastDt: 1 / 60
  };
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 忽略 */ } }
  };
  function vib(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* 忽略 */ } }
  function isPortrait() { return window.innerHeight > window.innerWidth * 1.05; }
  // 瀏海、動態島、Home 指示條的安全區域
  function readSafe() {
    const el = document.getElementById('safe-probe');
    if (!el) return;
    const cs = getComputedStyle(el);
    game.safe = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
  }
  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function isStandalone() {
    try {
      return !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches);
    } catch (e) { return false; }
  }
  function inFrame() { try { return window.self !== window.top; } catch (e) { return true; } }
  const IOS_BROWSER = IOS && !isStandalone() && !inFrame();
  // 「加入主畫面」提示只對 iOS Safari 有意義；其他 iOS 瀏覽器（Chrome/Firefox 等）不要顯示
  const IOS_SAFARI = IOS_BROWSER && /Safari\//.test(navigator.userAgent) && !/(CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser|DuckDuckGo)/.test(navigator.userAgent);
  FL.game = game;

  function loadSettings() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem('flylily-settings') || '{}'); } catch (e) { s = {}; }
    game.settings = Object.assign({}, DEFAULTS, s);
    if (!game.settings.quality) game.settings.quality = game.touchUI ? 'low' : 'med';
    // 操控方式（簡易 / 標準 / 進階）：舊版的「輔助操控」開著的人改用簡易，關著的維持完全手動
    if (!['easy', 'std', 'pro'].includes(game.settings.ctrl)) game.settings.ctrl = (game.settings.assist === null ? game.touchUI : game.settings.assist) ? 'easy' : 'pro';
  }
  function saveSettings() { try { localStorage.setItem('flylily-settings', JSON.stringify(game.settings)); } catch (e) { /* 忽略 */ } }

  function applySettings() {
    const S = game.settings;
    const wx = WEATHER[S.weather] || WEATHER.scattered;
    FL.weather.WEATHER.cover = wx.cover;
    FL.weather.WEATHER.fogDensity = wx.fog;
    // 天色：黃昏太陽壓低；夜晚用同一個方向當月光
    const hr = new Date().getHours() + new Date().getMinutes() / 60, td = S.tod === 'auto' ? (hr >= 18.6 || hr < 5.2 ? 'night' : hr >= 16.8 || hr < 6.4 ? 'dusk' : 'day') : S.tod;
    FL.weather.WEATHER.tod = td === 'night' ? [0, 1] : td === 'dusk' ? [1, 0] : [0, 0];
    FL.weather.WEATHER.sunDir = (td === 'dusk' ? new Vec3(0.60, 0.20, -0.78) : new Vec3(0.45, 0.62, -0.64)).normalize();
    document.body.classList.toggle('night', td === 'night'); document.body.classList.toggle('dusk', td === 'dusk');
    if (game.renderer) game.renderer.setQuality(S.quality);
    if (game.renderer) game.world && game.world.fx.setMax(game.renderer.q.particles);
    game.hud.metric = S.metric; game.hud.labels = S.labels;
    game.input.invert = S.invert;
    game.input.ctrl = S.ctrl;
    game.input.setTilt(!!(S.tilt && game.touchUI));
    document.body.classList.toggle('tilt', !!(S.tilt && game.touchUI));
    game.audio.setVolume(S.volume);
    if (game.world) { game.world.settings.maws = S.maws; game.world.gEffects = S.gEffects; }
  }

  /* ---------- 初始化 ---------- */
  function setLoad(p, t) { $('#loadbar').style.width = (p * 100).toFixed(0) + '%'; if (t) $('#loadtxt').textContent = t; }

  function init() {
    game.touchUI = (window.matchMedia && matchMedia('(pointer: coarse)').matches) || ('ontouchstart' in window && navigator.maxTouchPoints > 0);
    if (game.touchUI) document.body.classList.add('touch');
    game.allowPortrait = !!store.get('flylily-portrait');
    game.input = new FL.Input();
    game.audio = new FL.Audio();
    game.hud = new FL.HUD($('#hud'));
    loadSettings();
    try {
      game.renderer = new FL.Renderer($('#gl'));
      // 大廳停機位上方的投光燈：夜晚時那一圈照得到（選單、任務中都一樣）
      { const L = FL.scenery.LOBBY; game.renderer.lamp = { x: L.x, y: FL.terrain.AIRPORT.elev + 9, z: L.z, k: 0.92 }; }
    } catch (e) {
      console.error(e);
      $('#loading').classList.remove('show');
      $('#errtxt').textContent = '這個遊戲需要支援 WebGL 的瀏覽器（' + e.message.split('\n')[0] + '）。';
      $('#err').classList.add('show');
      return;
    }
    const R = game.renderer;
    R.onLost = () => {
      game.settings.quality = 'low'; saveSettings();
      hideAll();
      $('#errtxt').innerHTML = '顯示晶片的繪圖資源用完了（常見於手機）。畫質已自動改為「低」，請重新整理頁面。<br><br><button class="primary" onclick="location.reload()">重新整理</button>';
      $('#err').classList.add('show');
    };
    // 模型在背景執行緒逐步精細化：先用粗略層頂著，靠近才建細節
    const ver = (([...document.scripts].map(x => x.getAttribute('src') || '').find(x => /js\/main\.js/.test(x)) || '').split('v=')[1] || '').split('&')[0];
    R.depot.startWorker(ver);
    const HERO = ['f16', 'f16_stR', 'f16_stL', 'f16_flR', 'f16_flL', 'f16_ru', 'f16_noz', 'AIM-9X', 'AIM-120C'];
    R.depot.preload(HERO, 1, 900); R.depot.preload(HERO, 0, 800);
    R.depot.preload(['ap_hangar', 'ap_stand', 'ap_crewA', 'ap_crewB', 'ap_crewC', 'ap_cart', 'ap_ladder', 'ap_cone', 'ap_jeep', 'ap_hangar2', 'ap_light'], 1, 700);      // 大廳停機位周圍的佈景
    if (game.settings.cockpit3d !== false) FL.cockpit.preload(R, FL.hangar.selected);
    game.input.attachLook($('#gl'));
    applySettings();
    // 測試存檔：?save=boss（或 #boss）
    try {
      const q = new URLSearchParams(location.search).get('save') || location.hash.replace('#', '');
      FL.testSave = q && FL.theater && FL.theater.SAVES[q] ? q : null;
      FL.testAir = new URLSearchParams(location.search).get('air') === '1';      // 測試用：?air=1 戰區作戰直接從空中開始（不用起飛）
    } catch (e) { FL.testSave = null; }
    buildMenu();
    setupEasterEgg();
    setupTouch();
    setupButtons();
    readSafe();
    window.addEventListener('resize', () => { R.resize(); readSafe(); });
    if (IOS_SAFARI) $('#ios-tip').hidden = false;
    document.addEventListener('gesturestart', e => e.preventDefault());
    document.addEventListener('visibilitychange', () => { if (document.hidden && game.state === 'playing' && !game.paused) setPause(true); });
    // 選單背景：大廳（停機坪上的座機）
    startDemo();
    setLoad(0.3, '正在產生地形…');
    let n = 0;
    const warm = () => {
      updateCamera(0.016);
      R.begin(game.cam, 0, weatherState());
      R.depot.tick(performance.now() / 1000, 30);
      R.drawTerrain(++game.frame, 40, n > 2);
      n++;
      setLoad(0.3 + n * 0.12);
      if (n < 6) requestAnimationFrame(warm);
      else {
        $('#loading').classList.remove('show');
        showMenu();
        game.last = performance.now();
        requestAnimationFrame(loop);
      }
    };
    requestAnimationFrame(warm);
  }

  function weatherState() {
    const W = FL.weather.WEATHER;
    return { sunDir: W.sunDir, cover: W.cover, cloudBase: W.cloudBase, cloudTop: W.cloudTop, wind: W.wind, fogDensity: W.fogDensity || 0.00007, tod: W.tod };
  }

  /* ---------- 大廳（選單背景）：你選的飛機停在基地 1 號機庫前的停機位 ---------- */
  // 機種、塗裝、裝備開關、彈藥量（掛幾枚）有變，展示機就要重擺
  function lobbySig() { const D = FL.hangar.data; return [FL.hangar.selected, D.paint && D.paint.sel, (D.equip || []).join(), (D.off || []).join(), D.up && D.up.ammo].join('|'); }
  function startDemo() {
    const w = new FL.World({ difficulty: 'ace' });
    w.isDemo = true;
    // 僚機在基地附近的空中巡邏
    const a = new FL.Aircraft('F16', { side: 'blue', callsign: 'VIPER 2' });
    FL.missionUtil.loadout(a, [['AIM-9X', 'tip'], ['AIM-9X', 'tip'], ['AIM-120C', 'wing'], ['AIM-120C', 'wing']]);
    a.place(new Vec3(-2500, 900, 5000), 20 * DEG, 0, 0, 200);
    w.addAircraft(a, 'ace');
    w.ai.get(a).patrolAlt = 900;
    // az：鏡頭方位（0 = 機頭正前方，往右為正）、el：仰角、zoom：遠近倍率、idle：多久沒拖曳
    game.demo = { world: w, wing: a, ac: null, t: 0, wpI: 0, sig: '', az: -0.95, el: 0.2, zoom: 1, idle: 99, d: 0, nx: 0, ny: 0 };
    game.world = null;
    parkLobby();
    // 一開始站在太陽照得到的那一側（看亮面，不是背光的剪影）
    { const D = game.demo, h = FL.scenery.LOBBY.hdg * DEG, sun = FL.weather.WEATHER.sunDir, side = (az) => (Math.sin(h) * Math.cos(az) + Math.cos(h) * Math.sin(az)) * sun.x + (-Math.cos(h) * Math.cos(az) + Math.sin(h) * Math.sin(az)) * sun.z;
      if (side(-D.az) > side(D.az)) D.az = -D.az; }
    if (FL.santa.festive()) { const S = FL.santa.spawn(w, a.pos.clone().add(new Vec3(-600, 150, -900))); S.side = 'blue'; }
  }
  // 把機庫裡選的飛機（含塗裝、掛載）停到大廳停機位
  function parkLobby() {
    const D = game.demo, w = D.world, L = FL.scenery.LOBBY;
    if (D.ac) { const i = w.aircraft.indexOf(D.ac); if (i >= 0) w.aircraft.splice(i, 1); w.ai.delete(D.ac); }
    D.sig = lobbySig();
    const p = FL.hangar.spawnPlayer(w, new Vec3(L.x, 0, L.z), L.hdg * DEG, 0, FL.theater.PLAYER_LD, true);
    p.invulnerable = true;
    D.ac = p;
    w.messages.length = 0;
  }
  function stepDemo(dt) {
    const D = game.demo, w = D.world, a = D.wing;
    if (D.sig !== lobbySig()) parkLobby();
    const ai = w.ai.get(a);
    const wps = [new Vec3(3000, 900, -6000), new Vec3(-2500, 1000, -5000), new Vec3(-4500, 900, 1000), new Vec3(-1500, 1000, 4200)];
    if (ai && !ai.wp) { ai.wp = wps[D.wpI % wps.length].clone(); D.wpI++; }
    if (a.crashed || !a.alive) { a.crashed = false; a.alive = true; a.hp = 100; a.place(new Vec3(-2500, 900, 5000), 20 * DEG, 0, 0, 200); if (ai) ai.wp = null; }
    // 展示機：熄火、煞車，停著不動
    const p = D.ac;
    p.ctl.throttle = 0; p.ctl.brake = true; p.ctl.pitch = 0; p.ctl.roll = 0; p.ctl.yaw = 0; p.trigger = false;
    let acc = Math.min(dt, 0.05);
    while (acc > 0) { w.step(STEP); acc -= STEP; }
    w.fx.update(dt);
    w.messages.length = 0; w.soundQ.length = 0;
    D.t += dt;
  }
  // 大廳畫面上沒被介面蓋住的那一塊（像素）：飛機要擺在這一塊的正中央
  //  直向：標題列以下、底部面板以上；橫向：左側欄（或面板）的右邊
  function lobbyRect() {
    const now = performance.now(), L = game.lobbyBox;
    if (L && !L.dirty && now - L.at < 300 && now >= L.at) return L;
    const W = window.innerWidth, H = window.innerHeight, m = $('#menu');
    const port = window.matchMedia('(orientation: portrait)').matches, lobby = m.classList.contains('lobby');
    let x0 = 0, y0 = 0, x1 = W, y1 = H;
    const box = (sel) => { const e = $(sel), r = e && e.getBoundingClientRect(); return r && r.width > 0 ? r : null; };
    if (lobby) {
      if (port) { const t = box('#menu .title'), d = box('#menu .lb-dock'); if (t) y0 = t.bottom; if (d) y1 = d.top; }
      else { const c = box('#menu .col-left'); if (c) x0 = c.right; }
    } else {
      const c = box('#menu .col-right');
      if (c) { if (port) y1 = c.top; else x0 = c.right; }
    }
    if (x1 - x0 < 120) { x0 = 0; x1 = W; }      // 介面把畫面蓋滿了（很窄的視窗）：就擺中間
    if (y1 - y0 < 90) { y0 = 0; y1 = H; }
    return (game.lobbyBox = { at: now, dirty: false, x: x0, y: y0, w: x1 - x0, h: y1 - y0, W, H });
  }
  function lobbyDirty() { if (game.lobbyBox) game.lobbyBox.dirty = true; }

  /* ---------- 任務 ---------- */
  function tryFullscreen() {
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement && document.fullscreenEnabled && el.requestFullscreen) {
        el.requestFullscreen({ navigationUI: 'hide' }).then(() => {
          if (!(game.allowPortrait && isPortrait()) && screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});   // 選了直向玩就不鎖橫向
        }).catch(() => {});
      }
    } catch (e) { /* 不支援全螢幕（例如 iPhone Safari） */ }
  }

  function startMission(def) {
    game.audio.init();
    applySettings();
    if (game.touchUI) {
      tryFullscreen();
      if (game.settings.tilt) {
        game.input.requestTilt().then(ok => { if (ok) setTimeout(() => game.input.calibrateTilt(), 400); });
      }
    }
    const w = new FL.World({ difficulty: game.settings.difficulty, gEffects: game.settings.gEffects, maws: game.settings.maws });
    w.fx.setMax(game.renderer.q.particles);
    w.ui = { touch: game.touchUI, pad: game.input.lastDevice === 'gp', syncThrottle: (v) => game.input.syncThrottle(v), get ctrl() { return game.settings.ctrl; } };
    game.gcas = new FL.GCAS(); game.floorT = -99;
    const M = Object.create(def);
    w.mission = M; w.missionObj = M; w.missionDef = def;
    M.setup(w);
    game.world = w;
    game.mission = def;
    game.input.syncThrottle(w.player.ctl.throttle);
    game.view = w.player.isJetpack ? 'chase' : 'cockpit'; game.padlock = false; game.zoom = false;
    setJetpackUI(w.player.isJetpack);
    if (w.player.isJetpack) {
      const PT = w.player.t;
      w.msg(PT.tip || (PT.name + '：' + (game.touchUI ? '搖桿往上 / 往下 = 上升 / 下降、左右 = 轉向' : '↑ / ↓ 上升下降、← / → 轉向') + '，油門控制速度（收到 0 就懸停）'), 'info', 9);
      if (w.player.loadout.length && w.player.loadout[0].type === 'RPG') w.msg('手持火箭筒：' + (game.touchUI ? '「武器」' : 'Tab') + ' 切換，對準目標發射，火箭彈會自動追蹤', 'dim', 9);
    }
    if (w.player.beams && w.player.beams.LASER && !w.player.isJetpack) w.msg('電漿雷射砲已裝載：' + (game.touchUI ? '「武器」' : 'Tab') + ' 切換到 LASER，按住開火', 'dim', 7);
    game.pursuit = null; game.autoland = null; game.scope = false; game.scopeView = null; game.scopeDir = null;
    game.input.look.yaw = 0; game.input.look.pitch = 0;
    game.camRel = null; game.flybyPos = null;
    game.overT = null; game.lastCM = -9; game.cmWas = false;
    game.state = 'playing';
    game.acc = 0;
    game.tutI = -1;
    setPause(false);
    hideAll();
    document.body.classList.add('playing');
    if (IOS_SAFARI && window.innerHeight < 340) {
      w.msg('畫面被 Safari 網址列擠小了：分享 →「加入主畫面」後從主畫面開啟可全螢幕', 'warn', 9);
    }
    if (game.touchUI && !def.tutorial && !store.get('flylily-touchhelp')) {
      $('#touchhelp').classList.add('show');
      game.paused = true;
    }
    // 操控方式改版後第一次起飛：說明一次新的簡易操控（教學裡會自己教）
    if (!def.tutorial && game.settings.ctrl === 'easy' && !w.player.isJetpack && !store.get('flylily-ctrl-note')) {
      store.set('flylily-ctrl-note', '1');
      w.msg('新的簡易操控：' + (game.touchUI ? '搖桿' : '方向鍵') + '往哪邊推，飛機就往哪邊轉，放開自動改平', 'info', 9);
      w.msg('想自己控制滾轉（做橫滾、倒飛）：暫停選單把操控方式改成「標準」或「進階」', 'dim', 9);
    }
  }

  // 飛行點數：中途離開也照表現發放
  function awardFlight() {
    if (game.world && FL.hangar) { try { FL.hangar.award(game.world); } catch (e) { console.error(e); } }
  }
  // 噴射背包：隱藏用不到的觸控按鈕，「減速板」改成「懸停」
  function setJetpackUI(on) {
    document.body.classList.toggle('jetpack', !!on);
    const b = document.querySelector('#touch [data-key="KeyB"]');
    if (b) b.textContent = on ? '懸停' : '減速板';
  }
  function endMission() {
    awardFlight();
    setJetpackUI(false);
    game.pursuit = null; game.autoland = null; game.scopeView = null;
    game.state = 'menu';
    game.world = null;
    document.body.classList.remove('playing');
    game.audio.update(null);
    showMenu();
  }

  function setPause(p) {
    game.paused = p;
    $('#pause').classList.toggle('show', p && game.state === 'playing');
    if (p) game.audio.update(null);
  }

  function showDebrief() {
    const w = game.world, o = w.over, S = w.stats;
    const win = o.result === 'win';
    const D = $('#debrief');
    D.classList.remove('win', 'lose'); D.classList.add(win ? 'win' : 'lose');
    $('#d-title').textContent = win ? '任務完成' : '任務失敗';
    $('#d-reason').textContent = o.reason;
    const mm = Math.floor(S.flight / 60), ss = Math.floor(S.flight % 60);
    const rows = [
      ['任務', game.mission.title],
      ...(w.theater ? [['分數', w.theater.score.toLocaleString()], ['戰況等級', w.theater.level + ' / 6'], ['基地耐久', Math.round(w.theater.base) + '%'], ['剩餘備用機', String(w.theater.lives)], ...(w.theater.save ? [['開局', FL.theater.SAVES[w.theater.save].title]] : [])] : []),
      ['飛行時間', mm + ':' + String(ss).padStart(2, '0')],
      ['擊落', String(S.kills - (S.groundKills || 0))],
      ['飛彈 發射 / 命中', S.missiles + ' / ' + S.missileHits],
      ['機砲 發射 / 命中', S.rounds + ' / ' + S.gunHits],
      ['最大 G', S.maxG.toFixed(1) + ' G'],
      ['剩餘燃油', Math.round(w.player.fuel * 2.20462).toLocaleString() + ' lb']
    ];
    if (S.groundKills) rows.splice(3, 0, ['摧毀地面 / 海上目標', String(S.groundKills)]);
    if (S.minor) rows.push(['攔截巡弋飛彈 / 無人機', String(S.minor)]);
    if (S.sideTried) rows.push(['支線任務 完成 / 出現', (S.sideWon || 0) + ' / ' + S.sideTried]);
    if (S.dodged) rows.push(['閃過敵方飛彈', S.dodged + ' 枚']);
    if (S.landing) rows.push(['落地', S.landing.fpm + ' fpm（' + S.landing.grade + '）']);
    if (S.santa) rows.push(['彩蛋', '擊落聖誕老人 ✓']);
    if (S.ufo) rows.push(['彩蛋', '擊落 UFO ✓']);
    if (w.birds && w.birds.kills) rows.push(['擊落鳥類', String(w.birds.kills)]);
    if (S.eagle) rows.push(['隱藏 Boss', '擊敗巨鷹王' + (S.eagle > 1 ? ' ×' + S.eagle : '') + ' ✓']);
    if (S.dragon) rows.push(['真・最終 Boss', '擊敗尼格霍格 ✓']);
    const sec = S.secrets || {}, SN = {}; for (const e of FL.hangar.EGGS) SN[e.key] = e.name;
    const found = Object.keys(SN).filter(k => sec[k]).map(k => SN[k] + (sec[k] === 'first' ? '（新！）' : ''));
    if (found.length) rows.push(['隱藏彩蛋', found.join('、')]);
    $('#d-stats').innerHTML = rows.map(r => '<tr><td>' + r[0] + '</td><td>' + String(r[1]).replace(/[<>&]/g, '') + '</td></tr>').join('');
    // 飛行點數
    const fpBox = $('#d-fp');
    const fp = FL.hangar ? FL.hangar.award(w) : null;
    if (fpBox) {
      if (fp) {
        const esc = (t) => String(t).replace(/[<>&]/g, '');
        fpBox.innerHTML = '<div class="d-fp-head"><span>飛行點數</span><b>+' + fp.delta.toLocaleString() + '</b><small>累計 ' + fp.fp.toLocaleString() + ' 點 · 到大廳的「機庫」兌換升級與新機種</small></div>' +
          '<div class="d-fp-list">' + fp.lines.map(l => '<span>' + esc(l[0]) + ' <b>' + (l[1] < 0 ? '−' + (-l[1]) : '+' + l[1]) + '</b></span>').join('') + '</div>' +
          // 這趟拿到的勳章與晉升
          (fp.news && fp.news.length ? '<div class="d-fp-news">' + fp.news.map(x => '<span>' + (x.type === 'rank' ? '<i>' + esc(x.mark) + '</i> 晉升 <b>' + esc(x.name) + '</b>' : x.type === 'daily' ? '✔ 每日任務 <b>' + esc(x.name) + '</b>' : '🏅 勳章 <b>' + esc(x.name) + '</b><small>' + esc(x.desc) + '</small>') + '<em>+' + x.pts.toLocaleString() + '</em></span>').join('') + '</div>' : '');
        fpBox.hidden = false;
      } else fpBox.hidden = true;
    }
    $('#d-cont').style.display = win && w.player.alive && !game.mission.tutorial ? '' : 'none';
    const nx = nextMissionOf(game.mission);
    $('#d-next').style.display = win && nx ? '' : 'none';
    if (nx) $('#d-next').textContent = '下一個任務：' + nx.title;
    if (win && game.mission.tutorial) { store.set('flylily-tut-done', '1'); buildMissionList(); }
    D.classList.add('show');
    game.state = 'debrief';
    game.audio.update(null);
  }

  function nextMissionOf(m) {
    if (!m) return null;
    if (m.tutorial) return FL.MISSIONS.find(x => !x.tutorial);
    const i = FL.MISSIONS.indexOf(m);
    return FL.MISSIONS[i + 1] || null;
  }

  /* ---------- 輸入處理 ---------- */
  function handleInput(dt) {
    const w = game.world, P = w.player, av = w.avionics, I = game.input;
    const inp = I.update(dt, P);
    const c = inp.cmds;
    if (c.pause) { setPause(!game.paused); return; }
    if (c.help) toggleHelp(true);
    if (c.mute) w.msg(game.audio.toggleMute() ? '靜音' : '取消靜音', 'dim', 1.5);
    if (c.hud) game.hudOn = !game.hudOn;
    if (c.view) cycleView();
    if (c.padlock) { game.padlock = !game.padlock; if (game.padlock) game.view = 'cockpit'; w.msg(game.padlock ? '鎖定視角：追蹤目標' : '鎖定視角：關閉', 'dim', 1.5); }
    if (c.zoom) game.zoom = !game.zoom;
    if (c.scope) { game.scope = !game.scope; w.msg(game.scope ? '瞄準鏡：開啟（點擊子畫面鎖定 / 切換目標）' : '瞄準鏡：關閉', 'dim', 2); w.sound('click'); }
    if (c.pursuit) togglePursuit(w);
    if (c.autoland) toggleAutoland(w);
    if (c.supply && w.supply) w.supply.call();
    if (c.next && w.tutorial) w.tutorialNext = true;
    if (I.wheel) {
      if (game.view === 'orbit' || game.view === 'chase') game.orbitDist = clamp(game.orbitDist * (1 + I.wheel * 0.1), 12, 400);
      else game.zoom = I.wheel < 0;
      I.wheel = 0;
    }
    if (!P.alive) { P.trigger = false; if (game.pursuit) endPursuit(''); game.autoland = null; return; }
    P.ctl.pitch = inp.pitch; P.ctl.roll = inp.roll; P.ctl.yaw = inp.yaw;
    P.ctl.throttle = inp.throttle;
    // 簡易操控的起飛：滑跑過了抬頭速度還沒拉桿，飛控自己把機頭帶起來
    if (P.onGround && w.supply && w.supply.autoRotate) P.ctl.pitch = Math.max(P.ctl.pitch, 0.5);
    // 操控方式：簡易（左右 = 轉彎，飛控補升力、放開改平）／標準（放開自動改平）／進階（完全手動）
    const mode = game.settings.ctrl;
    if (!P.onGround && mode !== 'pro') {
      if (P.isJetpack) { if (Math.abs(inp.roll) < 0.06) P.ctl.roll = clamp(-P.data.roll * 1.4, -0.7, 0.7); }
      else if (mode === 'easy') {
        // 剛起飛：放開搖桿也保持爬升（路徑保持的基準至少 7°），不會貼著跑道飛
        if (w.supply && w.supply.autoClimb && Math.abs(inp.pitch) < 0.04) { const S0 = FL.assist.state(P); S0.rel = Math.max(S0.rel || 0, 0.4); S0.gRef = Math.max(S0.gRef || 0, FL.supply.CLIMB_PATH); }
        const S = FL.assist.easy(P, inp, dt, { gEffects: game.settings.gEffects });
        // 低速保護：收著油門飛到快失速，自動把油門推上去（油門桿會跟著動）
        const need = S.floor > 1 ? 1 : S.floor ? FL.MIL_DETENT : 0;
        if (need && inp.throttle < need - 0.01 && !game.pursuit && !game.autoland) {
          P.ctl.throttle = need; I.syncThrottle(need);
          if (w.time - game.floorT > 8) { w.msg('低速保護：自動推油門' + (need >= 1 ? '（後燃器）' : ''), 'warn', 3); w.sound('click'); }
          game.floorT = w.time;
        }
      } else FL.assist.std(P, inp, dt);
    }
    if (P.isJetpack) P.ctl.pitch = inp.pitch * (game.input.invert ? -1 : 1);   // 噴射背包：往上推一定是上升（不受反轉俯仰影響）
    // 自動追擊：接手駕駛桿與油門；駕駛桿動超過一半即解除
    if (game.pursuit) {
      if (Math.abs(inp.pitch) > 0.5 || Math.abs(inp.roll) > 0.5) endPursuit('手動操控：解除自動追擊');
      else if (!game.pursuit.update(dt)) { const r = game.pursuit.endReason; game.pursuit = null; P.boost = 1; if (r) w.msg(r, 'dim', 3); }
    }
    // 自動降落：接手駕駛桿與油門；駕駛桿動超過一半即解除
    w.autolandActive = !!game.autoland;
    if (game.autoland) {
      if (Math.abs(inp.pitch) > 0.5 || Math.abs(inp.roll) > 0.5) endAutoland('手動操控：解除自動降落');
      else if (!game.autoland.update(dt)) { const r = game.autoland.endReason; game.autoland = null; if (r) w.msg(r, 'ok', 4); }
      game.input.syncThrottle(P.ctl.throttle);
    }
    if (game.pursuit || game.autoland) FL.assist.state(P).rel = 0;   // 自動駕駛結束時，路徑保持以當下的爬升角為準
    // 自動防撞地：來不及拉起時接手（改平、拉起），安全後交還
    const gc = game.gcas, was = gc.on;
    if (!P.isJetpack && gc.update(P, dt, game.settings.gcas && !game.autoland && !game.pursuit)) {   // 自動降落、自動追擊有自己的地形迴避
      if (!was) { w.msg('自動防撞地系統接手：改平拉起', 'alert', 3); w.gcasSaves = (w.gcasSaves || 0) + 1; vib(60); }
      FL.assist.state(P).rel = 0;      // 交還時以當下的爬升角為準，不要再壓回原本的路徑
    } else if (was) w.msg('已脫離危險，駕駛桿交還給你', 'ok', 2.5);
    if (c.gear && P.isJetpack) w.msg(P.t.name + '沒有起落架：按住 ↓ 就能降落', 'dim', 2);
    else if (c.gear) {
      if (P.onGround) w.msg('地面上無法收起落架', 'warn', 2);
      else { P.ctl.gear = !P.ctl.gear; w.sound('gear'); w.msg(P.ctl.gear ? '起落架放下' : '起落架收起', 'dim', 1.5); }
    }
    if (c.brake && P.isJetpack) { P.ctl.throttle = 0; game.input.syncThrottle(0); w.msg('懸停', 'dim', 1.5); }
    else if (c.brake) {
      if (P.onGround) { P.ctl.brake = !P.ctl.brake; w.msg(P.ctl.brake ? '煞車' : '放開煞車', 'dim', 1.5); }
      else { P.ctl.speedbrake = !P.ctl.speedbrake; w.msg(P.ctl.speedbrake ? '減速板展開' : '減速板收回', 'dim', 1.5); }
    }
    if (c.weapon) av.cycle();
    if (c.lock) av.lock();
    if (c.unlock) av.unlock();
    const beamW = FL.isBeam(av.weapon);
    P.beamOn = beamW && !!inp.trigger;
    if (beamW) P.beamType = av.weapon;
    if (av.weapon === 'GUN') { P.trigger = !!inp.trigger; }
    else {
      P.trigger = false;
      const md = FL.MISSILES[av.weapon];
      if (md && md.ripple) {      // 火箭：按住連發，左右莢艙各一發
        if (inp.trigger && Math.abs(w.time - (game.lastRkt || -9)) > md.ripple) { game.lastRkt = w.time; const n = w.missiles.length; av.fire(); av.fire(); if (w.missiles.length > n) vib(15); }
      } else if (!beamW && c.fire) { const n = w.missiles.length; av.fire(); if (w.missiles.length > n) vib(30); }
    }
    // 反制：按一下丟一顆熱焰彈，有雷達威脅時連干擾絲一起丟；按住每 0.5 秒連發。
    // 連發時會看威脅種類省著用：只有雷達飛彈就不丟熱焰彈，干擾絲也只在騙得到的時候丟——按住不放也不會一下子灑光
    const cmTap = (c.cm || (inp.cmHeld && !game.cmWas)) && Math.abs(w.time - game.lastCM) > 0.06;   // 剛按下的那一下（手把只有「按住」訊號，自己抓邊緣；0.06 秒內不重複算）
    game.cmWas = !!inp.cmHeld;
    if (cmTap || (inp.cmHeld && Math.abs(w.time - game.lastCM) > 0.5)) {
      const hold = !cmTap;
      if (!(hold && P.chaff > 0 && w.flareUseless(P))) w.dispense(P, 'flare');
      if (w.chaffUseful(P, hold) || P.flares <= 0) w.dispense(P, 'chaff');
      game.lastCM = w.time;
    }
  }

  /* ---------- 噴氣鎖定飛行（自動追擊） ---------- */
  function togglePursuit(w) {
    const P = w.player, av = w.avionics;
    if (game.pursuit) { endPursuit('解除自動追擊'); return; }
    if (!P.alive) return;
    if (P.isJetpack) { w.msg(P.t.name + '不能自動追擊：對準目標直接開火（會自動修正瞄準）', 'dim', 3); return; }
    if (P.onGround) { w.msg('地面上無法使用自動追擊', 'warn', 2); return; }
    if (game.autoland) endAutoland('');
    const t = FL.Pursuit.pick(w, P);
    if (!t) { w.msg('前方沒有可追擊的目標（先用 T 鎖定或把機頭轉向敵機）', 'dim', 3); w.sound('click'); return; }
    if (t.isGround ? av.ag.target !== t : av.radar.target !== t) av.designate(t);
    game.pursuit = new FL.Pursuit(w, P, t);
    w.msg('噴氣鎖定飛行：自動追擊 ' + (t.isGround ? t.t.name : t.callsign) + '（動駕駛桿即解除）', 'ok', 3.5);
    vib(25);
  }
  /* ---------- 自動降落 ---------- */
  function toggleAutoland(w) {
    const P = w.player;
    if (game.autoland) { endAutoland('解除自動降落'); return; }
    if (!P.alive) return;
    if (P.isJetpack) { w.msg(P.t.name + '：按住 ↓ 就能直接降落在任何地方', 'dim', 3); return; }
    if (P.onGround) { w.msg('已經在地面上了', 'dim', 2); return; }
    if (game.pursuit) endPursuit('');
    const al = new FL.AutoLand(w, P);
    if (!al.spot) { w.msg('附近沒有可降落的地點', 'warn', 2.5); return; }
    game.autoland = al;
    vib(25);
  }
  function endAutoland(msg) {
    const w = game.world;
    if (!game.autoland) return;
    game.autoland = null;
    if (w && w.player) { w.player.ctl.speedbrake = false; game.input.syncThrottle(w.player.ctl.throttle); }
    if (msg && w) { w.msg(msg, 'dim', 2.5); w.sound('unlock'); }
  }

  function endPursuit(msg) {
    const w = game.world;
    if (!game.pursuit) return;
    game.pursuit.end('');
    game.pursuit = null;
    if (w && w.player) w.player.boost = 1;
    if (msg && w) { w.msg(msg, 'dim', 2.5); w.sound('unlock'); }
  }

  function viewTarget(w) { const av = w.avionics; return (av.isAG && av.ag.target) || av.radar.target || av.ag.target || null; }
  function cycleView() {
    let i = VIEWS.indexOf(game.view);
    for (let k = 0; k < VIEWS.length; k++) {
      i = (i + 1) % VIEWS.length;
      if (VIEWS[i] === 'target' && !(game.world && viewTarget(game.world))) continue;
      break;
    }
    game.view = VIEWS[i];
    game.padlock = false;
    game.camRel = null; game.flybyPos = null;
    game.input.look.yaw = 0; game.input.look.pitch = 0;
    if (game.world) game.world.msg('視角：' + VIEW_NAMES[game.view], 'dim', 1.2);
  }

  /* ---------- 相機 ---------- */
  function updateCamera(dt) {
    const cam = game.cam;
    const w = game.world || (game.demo && game.demo.world);
    if (!w) return;
    const P = w.player;
    const look = game.input.look;
    const view = game.state === 'playing' || game.state === 'debrief' ? game.view : 'menu';
    if (game.touchUI && !game.touchLook) {
      look.yaw = approach(look.yaw, 0, 3, dt);
      look.pitch = approach(look.pitch, 0, 3, dt);
    }
    const DK = FL.deck.update(game), baseFov = DK ? DK.fovW : (game.touchUI ? 62 : 58) * DEG;
    cam.shift = DK ? DK.shift : 0;      // 觸控：機頭對準點上移，下半部留給儀表板 / 按鈕
    // 速度感：高速/後燃器時 FOV 微幅放大（上限 +6°，不暈）
    const spdK = P && P.alive ? clamp(((P.data.mach || 0) - 0.75) * 7, 0, 4.5) + (P.eng && P.eng.ab > 0.5 ? 1.5 : 0) : 0;
    cam.fov = approach(cam.fov, game.zoom ? 26 * DEG : baseFov + spdK * DEG, 3.5, dt);
    cam.near = 1.5;
    game.lookingAway = false;
    if (view === 'cockpit' && !P.crashed) {
      const eye = P.toWorld(P.t.eye);
      // 機身震動（高動壓 / 開砲）
      const shake = (Math.min(P.data.qbar / 60000, 1) * 0.004 + (P.firing ? 0.006 : 0) + (P.onGround ? Math.min(P.data.gs / 80, 1) * 0.003 : 0)) + (w.shake || 0) * 0.02;
      if (w.shake) w.shake = Math.max(0, w.shake - dt * 1.5);
      let q;
      const tgt = game.padlock && (w.avionics.radar.target || nearestHostile(w));
      if (tgt) {
        const dir = Vec3.sub(tgt.pos, eye).normalize();
        q = Quat.lookRotation(dir, P.q.up());
        game.lookingAway = FL.angleBetween(dir, P.q.forward()) > 18 * DEG;
      } else {
        q = P.q.mul(Quat.axisAngle(new Vec3(0, 1, 0), look.yaw)).mul(Quat.axisAngle(new Vec3(1, 0, 0), look.pitch));
        game.lookingAway = Math.abs(look.yaw) > 0.3 || Math.abs(look.pitch) > 0.25;
      }
      if (shake > 0) {
        // 平滑噪聲震動（多頻正弦疊加），比逐幀隨機更像機身顫動、不刺眼
        const tt = performance.now() / 1000;
        const sx = Math.sin(tt * 47.3) * 0.6 + Math.sin(tt * 83.7 + 1.7) * 0.4;
        const sy = Math.sin(tt * 53.1 + 0.6) * 0.6 + Math.sin(tt * 97.3) * 0.4;
        q = q.mul(Quat.axisAngle(new Vec3(1, 0, 0), sx * shake * 0.5)).mul(Quat.axisAngle(new Vec3(0, 1, 0), sy * shake * 0.5));
      }
      cam.pos = eye; cam.q = q;
      cam.near = 0.5;
      return;
    }
    let target = P.pos;
    if (view === 'menu') {
      // 大廳：繞著停機位上的飛機慢慢轉；拖曳可以自己轉、兩指或滾輪拉遠近
      const D = game.demo, a = D.ac, B = lobbyRect(), L = FL.scenery.LOBBY, UP = new Vec3(0, 1, 0);
      cam.shift = 0;
      D.idle += dt;
      if (D.idle > 3.5 && !REDUCED) D.az += dt * 0.085;
      // 視角：沒被介面蓋住的那一塊大約佔水平 32°（像長鏡頭拍展示機，邊緣不會被廣角拉長）
      const fovT = clamp(2 * Math.atan(Math.tan(16 * DEG) * B.H / B.w), 24 * DEG, 50 * DEG);
      D.fov = D.fov ? approach(D.fov, fovT, 2.5, dt) : fovT;
      cam.fov = D.fov;
      const tanV = Math.tan(cam.fov / 2), tanH = tanV * B.W / B.H;
      const rad = a.t.radius || 6, halfL = a.t.len ? Math.max(a.t.len * 0.56, rad * 0.9) : rad * 1.3, halfW = Math.min(halfL, Math.max((a.t.span || 0) * 0.56, rad * 0.8));
      const top = Math.max(rad * 0.55, 2.2), low = a.t.gearH || 1.5;
      const h = L.hdg * DEG, ca = Math.cos(D.az), sa = Math.sin(D.az), ce = Math.cos(D.el), se = Math.sin(D.el);
      const fx = Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = Math.sin(h);               // 機頭方向、右翼方向（水平）
      const dir = new Vec3((fx * ca + rx * sa) * ce, se, (fz * ca + rz * sa) * ce);              // 飛機 → 鏡頭
      const ground = FL.terrain.surface(a.pos.x, a.pos.z);
      const tp = new Vec3(a.pos.x, ground + Math.max(a.t.gearH || 1.5, rad * 0.28), a.pos.z);
      // 把飛機擺到那一塊的正中央：鏡頭改看旁邊一點
      const nx = (B.x + B.w / 2) / B.W * 2 - 1, ny = 1 - (B.y + B.h / 2) / B.H * 2;
      const place = (d, ax, ay) => {
        const pos = tp.clone().addScaled(dir, d);
        if (pos.x - tp.x > 36) pos.copy(tp).addScaled(dir, d * 36 / (pos.x - tp.x));      // 不要退進機庫裡
        pos.y = Math.max(pos.y, ground + 2);
        const q0 = Quat.lookRotation(Vec3.sub(tp, pos).normalize(), UP), dist = pos.dist(tp);
        const aim = tp.clone().addScaled(q0.right(), -ax * dist * tanH).addScaled(q0.up(), -ay * dist * tanV);
        return { pos, q: Quat.lookRotation(Vec3.sub(aim, pos).normalize(), UP) };
      };
      // 距離：機頭、機尾、兩邊翼尖、垂直尾翼頂、輪子實際投影後都剛好落在那一塊裡（算幾次就收斂）
      const KEY = [[0, 0, -halfL], [0, 0, halfL], [halfW, 0, halfL * 0.25], [-halfW, 0, halfL * 0.25], [0, top, halfL * 0.7], [0, -low, -halfL * 0.5], [0, -low, halfL * 0.3]];
      let want = D.fit || 30;
      for (let it = 0; it < 4; it++) {
        const C = place(want, nx, ny), R = C.q.right(), U = C.q.up(), F = C.q.forward();
        let sMax = 0;
        for (const [lx, ly, lz] of KEY) {
          const vx = tp.x + rx * lx - fx * lz - C.pos.x, vy = a.pos.y + ly - C.pos.y, vz = tp.z + rz * lx - fz * lz - C.pos.z;
          const z = Math.max(vx * F.x + vy * F.y + vz * F.z, 0.5);
          const sx = ((vx * R.x + vy * R.y + vz * R.z) / (z * tanH) - nx) / (B.w / B.W * 0.92), sy = ((vx * U.x + vy * U.y + vz * U.z) / (z * tanV) - ny) / (B.h / B.H * 0.88);
          sMax = Math.max(sMax, Math.abs(sx), Math.abs(sy));
        }
        want = clamp(want * sMax, rad * 1.2 + 3, 140);
      }
      D.fit = want;
      D.d = D.d ? approach(D.d, want * D.zoom, 3, dt) : want * D.zoom;
      D.nx = approach(D.nx, nx, 4, dt); D.ny = approach(D.ny, ny, 4, dt);
      const C = place(D.d, D.nx, D.ny);
      cam.pos = C.pos; cam.q = C.q;
    } else if (view === 'chase' || P.crashed || view === 'target' && !viewTarget(w)) {
      const fwd = P.crashed ? new Vec3(0, 0, -1) : P.q.forward(), up = P.crashed ? new Vec3(0, 1, 0) : P.q.up();
      const d = game.orbitDist * (P.t.chaseK || (P.t.mesh === 'f16' ? 0.75 : 1));
      let rel = fwd.clone().scale(-d).addScaled(up, d * 0.18);
      if (Math.abs(look.yaw) > 0.01 || Math.abs(look.pitch) > 0.01) {
        const rq = Quat.axisAngle(up, look.yaw).mul(Quat.axisAngle(P.q.right(), -look.pitch));
        rel = rq.rotate(rel);
      }
      game.camRel = game.camRel ? Vec3.lerp(game.camRel, rel, 1 - Math.exp(-5 * dt)) : rel;
      cam.pos = P.pos.clone().add(game.camRel);
      const lookAt = P.pos.clone().addScaled(fwd, (P.t.chaseK || 1) < 0.5 ? 5 : 12);
      const upB = Vec3.lerp(new Vec3(0, 1, 0), up, 0.7).normalize();
      cam.q = Quat.lookRotation(Vec3.sub(lookAt, cam.pos).normalize(), upB);
    } else if (view === 'target') {
      const T = viewTarget(w);
      const dir = Vec3.sub(T.pos, P.pos).normalize();
      const rel = dir.clone().scale(-game.orbitDist * 0.9).add(new Vec3(0, 6, 0));
      game.camRel = game.camRel ? Vec3.lerp(game.camRel, rel, 1 - Math.exp(-4 * dt)) : rel;
      cam.pos = P.pos.clone().add(game.camRel);
      cam.q = Quat.lookRotation(Vec3.sub(T.pos, cam.pos).normalize(), new Vec3(0, 1, 0));
    } else if (view === 'flyby') {
      if (!game.flybyPos || game.flybyPos.dist(P.pos) > 900) {
        const f = P.vel.clone().normalize();
        game.flybyPos = P.pos.clone().addScaled(f, 500).add(new Vec3((Math.random() - 0.5) * 60, (Math.random() - 0.3) * 30, (Math.random() - 0.5) * 60));
        const g = FL.terrain.surface(game.flybyPos.x, game.flybyPos.z) + 3;
        if (game.flybyPos.y < g) game.flybyPos.y = g;
      }
      cam.pos = game.flybyPos.clone();
      cam.q = Quat.lookRotation(Vec3.sub(P.pos, cam.pos).normalize(), new Vec3(0, 1, 0));
      const dist = cam.pos.dist(P.pos);
      cam.fov = clamp(Math.atan(30 / dist) * 2.2, 8 * DEG, 60 * DEG);
    } else if (view === 'orbit') {
      const rq = Quat.axisAngle(new Vec3(0, 1, 0), look.yaw + game.time * 0.05).mul(Quat.axisAngle(new Vec3(1, 0, 0), -0.25 + look.pitch));
      const rel = rq.rotate(new Vec3(0, 0, game.orbitDist));
      cam.pos = P.pos.clone().add(rel);
      cam.q = Quat.lookRotation(Vec3.sub(P.pos, cam.pos).normalize(), new Vec3(0, 1, 0));
    }
    void target;
    const gy = FL.terrain.surface(cam.pos.x, cam.pos.z) + 2;
    if (cam.pos.y < gy) cam.pos.y = gy;
    if (game.camOverride) { cam.shift = 0; Object.assign(cam, game.camOverride); }   // 除錯 / 截圖用
  }

  function nearestHostile(w) {
    let best = null, bd = 30000;
    for (const a of w.aircraft) {
      if (a.side === w.player.side || !a.alive) continue;
      const d = a.pos.dist(w.player.pos);
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  /* ---------- 渲染 ---------- */
  const AX = { x: new Vec3(1, 0, 0), y: new Vec3(0, 1, 0), z: new Vec3(0, 0, 1) };
  const REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function render() {
    const R = game.renderer;
    const w = game.world || (game.demo && game.demo.world);
    const time = w ? w.time : game.time;
    const inGame = game.state === 'playing' || game.state === 'debrief';
    R.depot.tick(performance.now() / 1000, R.qName === 'low' ? 3 : 5);
    R.begin(game.cam, time, weatherState());
    const hide = game.view === 'cockpit' && inGame, ck = hide && FL.cockpit.active(game);
    // 座艙裡轉頭時，看得到自己的機翼、尾翼與掛彈
    const selfClip = ck && game.cam.q.forward().dot(w.player.q.forward()) < 0.86 ? 1.25 : 0;
    drawScene(w, { hideSelf: hide, selfClip, budget: R.qName === 'low' ? 3 : 5, snow: true, shadows: true });
    if (ck) FL.cockpit.draw(R, game, game.lastDt || 0.016); else FL.cockpit.off();
    game.scopeView = null;
    if (game.scope && inGame && game.world && game.world.player) renderScope(game.world, time);
  }

  // 旋翼 / 螺旋槳 / 雷達天線等旋轉部件
  function drawParts(R, obj, tint, k) {
    if (obj.phase === undefined) obj.phase = Math.random() * 6.283;
    for (const pt of obj.t.parts) {
      const q = obj.q.mul(Quat.axisAngle(AX[pt.axis], (game.time * pt.rate * k + obj.phase) % 6.2832));
      R.drawObject(pt.mesh, q, obj.toWorld(pt.pos), 1, tint);
    }
  }

  // 神秘頻率：MINI 縮小自己、GIANT 放大敵機（命中範圍也跟著變大）
  function sizeOf(a, P) {
    if (a === P) return FL.wonders.mode('mini') ? 0.35 : 1;
    if (!FL.wonders.mode('giant') || !P || a.side === P.side || a.isBoss || a.draw) return 1;
    if (!a.egBig) { a.egBig = true; a.t = Object.assign({}, a.t, { radius: a.t.radius * 2.6, span: (a.t.span || 10) * 3 }); }
    return 3;
  }
  function drawStore(R, a, s, k, P) {
    const p = k === 1 ? a.toWorld(s.pos) : a.pos.clone().add(a.q.rotate(new Vec3(s.pos[0] * k, s.pos[1] * k, s.pos[2] * k)));
    if (a === P && FL.wonders.mode('duck')) R.drawObject('eg_duck', a.q, p, 0.032 * k); else R.drawObject(s.type, a.q, p, k);
  }

  function drawScene(w, o) {
    const R = game.renderer, dt = game.lastDt || 0.016;
    R.beginObjects();
    // 這個世界的損壞狀態與火場（大廳的示範世界永遠完好）
    FL.scenery.state = w && !w.isDemo && w.props ? w.props : null;
    if (FL.fire) FL.fire.active = w && !w.isDemo && w.fire && w.fire.st ? w.fire : null;
    FL.scenery.draw(R);
    FL.secrets.draw(R, w && !w.isDemo ? w : null, w ? w.time : game.time);
    FL.wonders.draw(R, w && !w.isDemo ? w : null, w ? w.time : game.time);
    if (w && FL.sidequests) FL.sidequests.draw(R, w, w.time);
    if (w) {
      const P = w.player;
      for (const a of w.aircraft) {
        if (a.crashed) continue;
        if (a === P && o.hideSelf && !o.selfClip) continue;
        if (a === P) R.clip = o.selfClip || 0;
        let tint = a.alive ? (a.hp < 40 ? [0.7, 0.68, 0.66] : [1, 1, 1]) : [0.3, 0.28, 0.27];
        if (a.livery) tint = [tint[0] * a.livery[0], tint[1] * a.livery[1], tint[2] * a.livery[2]];     // 特殊塗裝（敵方王牌）
        if (a.draw) { a.draw(R, a.alive ? [1, 1, 1] : [0.45, 0.42, 0.4]); continue; }
        const rs = FL.rigs.state(a, dt), k = sizeOf(a, P); rs.fin = a === P && FL.wonders.mode('gold');
        FL.rigs.draw(R, a.t.mesh, a.q, a.pos, (a.t.meshScale || 1) * k, a.isSanta && a.alive ? [1, 1, 1] : tint, rs);
        for (const s of a.loadout) if (!s.fired && !s.hide) drawStore(R, a, s, k, P);
        if (a.pods) for (const pd of a.pods) R.drawObject(pd.mesh, a.q, k === 1 ? a.toWorld(pd.pos) : a.pos.clone().add(a.q.rotate(new Vec3(pd.pos[0] * k, pd.pos[1] * k, pd.pos[2] * k))), k, tint);      // 火箭莢艙、電戰莢艙
        if (a.t.parts) drawParts(R, a, tint, a.alive ? 1 : 0.35);
        R.clip = 0;
      }
      for (const u of w.ground) {
        if (u.gone) continue;
        if (u.draw) { u.draw(R, [1, 1, 1]); continue; }
        const tint = u.alive ? (u.hp < u.t.hp * 0.5 ? [0.72, 0.7, 0.68] : [1, 1, 1]) : [0.24, 0.22, 0.21];
        FL.rigs.ground(R, u, tint, dt);
        if (u.t.parts && u.alive) drawParts(R, u, tint, 1);
      }
      const duck = FL.wonders.mode('duck');
      for (const m of w.missiles) if (duck && m.owner === P) R.drawObject('eg_duck', m.q, m.pos, 0.055); else R.drawObject(m.type, m.q, m.pos, 1);
      for (const sh of w.bossShots) if (sh.kind === 'rock') R.drawObject('boulder', sh.q, sh.pos, sh.r / 4);
      if (w.supply) for (const d of w.supply.drops) {
        R.drawObject('crate', Quat.fromEuler(game.time * 0.2, 0, 0), d.pos, 1);
        if (!d.landed) R.drawObject('chute', Quat.fromEuler(game.time * 0.2, 0, 0), d.pos.clone().add(new Vec3(0, 0.6, 0)), 1.3);
      }
      if (w.birds) {
        const cp = R.cam.pos;
        for (const f of w.birds.flocks) {
          if (Math.abs(f.c.x - cp.x) > 4000 || Math.abs(f.c.z - cp.z) > 4000) continue;
          for (const b of f.birds) {
            const dx = b.pos.x - cp.x, dy = b.pos.y - cp.y, dz = b.pos.z - cp.z;
            if (dx * dx + dy * dy + dz * dz > 2600 * 2600) continue;
            R.drawObject('bird_' + (f.K.mesh || b.kind) + (b.frame === undefined ? 4 : b.frame), Quat.fromEuler(b.hdg, b.pitch, b.bank), b.pos, f.K.scale || 1, f.K.tint);
          }
        }
        for (const d of w.birds.falling) {
          if (d.pos.dist(cp) > 2000) continue;
          const K = FL.BIRD_KINDS[d.kind];
          R.drawObject('bird_' + (K.mesh || d.kind) + '4', d.q, d.pos, K.scale || 1, [0.55, 0.5, 0.48]);
        }
      }
      for (const f of w.flares) if (f.isFeather) R.drawObject('feather_big', Quat.fromEuler(f.t * 3 + f.ph, f.t * 2.1, f.t * 4.3 + f.ph), f.pos, 1);
      if (w.chutes) for (const c of w.chutes) if (c.phase === 'chute') { const cq = Quat.fromEuler(c.hdg, 0, 0); R.drawObject('chute', cq, c.pos, 1); R.drawObject('chute_man', cq, c.pos, 1); }
      // 後燃器火焰（噴氣加速時更長、更亮）
      for (const a of w.aircraft) {
        if (a.crashed || !a.alive) continue;
        if (a === P && o.hideSelf) continue;
        if (a.isJetpack) { a.drawFlames(R); continue; }
        if (a.isHero) {
          // 噴射背包火焰（往下後方噴）
          const qf = a.q.mul(Quat.axisAngle(new Vec3(1, 0, 0), 53 * DEG)), sc = a.t.meshScale;
          for (const en of a.t.engines) {
            const pos = a.pos.clone().add(a.q.rotate(new Vec3(en[0] * sc, en[1] * sc, en[2] * sc)));
            R.drawGlow('flame', qf, pos, 0.32, 0.32, 1.2 + a.eng.ab * 1.8, [1, 0.9, 0.7], 1.2);
          }
          continue;
        }
        if (a.easter || a.scripted) continue;
        const e = a.eng;
        const flick = 0.9 + Math.random() * 0.2;
        const bst = a.boost > 1.03 ? a.boost - 1 : 0;
        if (e.ab > 0.02) {
          for (const en of a.t.engines) {
            const L = a.t.flameL * (0.45 + 0.55 * e.ab) * flick * (1 + bst * 1.1);
            R.drawGlow('flame', a.q, a.toWorld(en), a.t.flameR * (1 + bst * 0.25), a.t.flameR * (1 + bst * 0.25), L, bst ? [0.85, 0.92, 1.1] : [1, 1, 1], 0.9 + e.ab * 0.6 + bst * 0.8);
          }
        } else if (e.core > 0.85) {
          for (const en of a.t.engines) R.drawGlow('flame', a.q, a.toWorld(en), a.t.flameR * 0.8, a.t.flameR * 0.8, 0.9, [1, 0.55, 0.3], 0.25);
        }
      }
      for (const m of w.missiles) {
        if (m.motorOn) R.drawGlow('flame', m.q, m.pos.clone().addScaled(m.q.forward(), -m.d.len * 0.5), m.d.dia * 1.6, m.d.dia * 1.6, 3.5, [1, 1, 1], 1.6);
      }
    }
    // 物件都排好隊後：陰影 → 天空 → 森林 → 地形（接收陰影）→ 物件
    if (R.woods) { R.woods.avoid = w && w.ground ? w.ground.filter(u => !u.gone).map(u => u.pos) : null; if (game.wdW !== w) { game.wdW = w; R.woods.fill(w && !w.isDemo ? 220 : 30); } else R.woods.prepare(); R.wdOn = true; }
    if (o.shadows) {
      const P = w && !w.isDemo && w.player, sub = P || (w && game.demo && game.demo.ac), rad = sub ? sub.t.radius || 9 : 9;
      const near = o.hideSelf && !o.selfClip || !sub || game.camOverride;
      const f = near ? R.cam.pos.clone().addScaled(R.cam.q.forward(), 32) : sub.pos;
      R.drawShadows(f, near ? 46 : P ? Math.max(14, Math.min(rad, 60) * 1.6) : Math.max(24, rad * 2.4), 300);      // 大廳：旁邊的地勤、拖車也放進近層
    } else R.shOn = false;
    R.wdOn = false;
    R.drawSky();
    if (R.woods) R.woods.draw();
    R.drawTerrain(game.frame, o.budget);
    R.endObjects();
    R.drawClouds();
    const parts = [];
    if (w) {
      w.fx.collect(parts);
      for (const b of w.bullets) {
        if (!b.tracer) continue;
        const vl = b.vel.len();
        parts.push({ p: b.pos, size: b.aaa ? 0.6 : 0.45, col: b.aaa ? [1.0, 0.55, 0.3, 1] : [1.0, 0.75, 0.4, 1], add: true, dir: b.vel.clone().scale(1 / vl), len: Math.min(vl * 0.03, 30) });
      }
      for (const f of w.flares) {
        if (f.isFeather) { parts.push({ p: f.pos, size: 3 + Math.random(), col: [1, 0.85, 0.55, 0.55], add: true }); continue; }
        if (f.isGift) { parts.push({ p: f.pos, size: 0.9, col: f.col, add: false }); parts.push({ p: f.pos, size: 1.6, col: [1, 0.9, 0.5, 0.35], add: true }); }
        else parts.push({ p: f.pos, size: 5 + Math.random() * 2, col: [1, 0.92, 0.75, 0.9], add: true });
      }
      for (const b of w.bullets) if (b.snow) parts.push({ p: b.pos, size: 0.45, col: [1, 1, 1, 0.95], add: false });
      // 光束武器
      for (const a of w.aircraft) {
        const B = a.beamFiring && a.beamVis;
        if (!B) continue;
        const d = Vec3.sub(B.to, B.from), L = d.len();
        if (L < 1) continue;
        d.scale(1 / L);
        const fl = 0.85 + Math.random() * 0.3, c = B.cfg.col, gl = B.cfg.glow || c;
        if (B.cfg.kind === 'laser') {
          parts.push({ p: B.to, size: 1.8 * fl * B.cfg.width, col: [gl[0], gl[1], gl[2], 0.5], add: true, dir: d, len: L });
          parts.push({ p: B.to, size: 0.5 * B.cfg.width, col: [0.95, 0.98, 1, 1], add: true, dir: d, len: L });
          // 沿著光束往前跑的電漿脈衝（從後方也看得清楚）
          for (let i = 0; i < 10; i++) {
            const k = (game.time * 1.6 + i / 10) % 1;
            parts.push({ p: B.from.clone().addScaled(d, L * k * k), size: (1.6 + 2.2 * k) * B.cfg.width, col: [c[0], c[1], c[2], 0.75 * (1 - k * 0.5)], add: true });
          }
          parts.push({ p: B.from, size: 2.2 * fl, col: [c[0], c[1], c[2], 0.9], add: true });
          if (B.hit) parts.push({ p: B.to, size: 4 * fl, col: [c[0], c[1], c[2], 0.85], add: true });
        } else parts.push({ p: B.from, size: 2.4 * fl, col: [1, 0.6, 0.2, 0.9], add: true });
      }
      for (const m of w.missiles) if (m.d.fireball) { parts.push({ p: m.pos, size: 3.2 + Math.random(), col: [1, 0.55, 0.15, 0.85], add: true }); parts.push({ p: m.pos, size: 1.4, col: [1, 0.95, 0.7, 1], add: true }); }
      // UFO 旋轉邊緣燈與底部光暈
      for (const a of w.aircraft) {
        if (!a.isUFO || a.crashed) continue;
        for (let i = 0; i < 12; i++) {
          const ang = i / 12 * Math.PI * 2;
          const on = (Math.floor(game.time * 6) + i) % 3 === 0;
          const c = i % 3 === 0 ? [0.4, 1, 0.6, 1] : i % 3 === 1 ? [1, 0.4, 0.9, 1] : [0.5, 0.8, 1, 1];
          parts.push({ p: a.toWorld([Math.cos(ang) * 8.9, -0.05, Math.sin(ang) * 8.9]), size: on ? 1.3 : 0.7, col: c, add: true });
        }
        parts.push({ p: a.toWorld([0, -1.6, 0]), size: 7 + Math.sin(game.time * 4), col: [0.3, 1, 0.6, 0.55], add: true });
      }
      if (w.chutes) for (const c of w.chutes) if (c.phase === 'seat') parts.push({ p: c.pos, size: 0.8, col: [0.2, 0.2, 0.2, 1], add: false });
      for (const u of w.ground) if (u.glow && !u.gone) u.glow(parts);
      for (const a of w.aircraft) if (a.glow && !a.crashed) a.glow(parts);
      for (const sh of w.bossShots) if (sh.kind === 'fire') { parts.push({ p: sh.pos, size: 22, col: [0.7, 0.25, 1, 0.55], add: true }); parts.push({ p: sh.pos, size: 10, col: [1, 0.85, 0.55, 0.95], add: true }); }
      for (const sh of w.bossShots) if (sh.kind === 'water') { parts.push({ p: sh.pos, size: 9, col: [0.45, 0.85, 1, 0.7], add: true }); parts.push({ p: sh.pos, size: 4, col: [0.95, 1, 1, 0.95], add: true }); }
      if (w.supply) for (const d of w.supply.drops) if (Math.floor(game.time * 2.5) % 2) parts.push({ p: d.pos.clone().add(new Vec3(0, 1.4, 0)), size: 2.6, col: [0.6, 1, 0.65, 1], add: true });
    }
    if (w && !w.isDemo && w.fire) w.fire.glow(parts, game.renderer.cam.pos);
    FL.secrets.glow(parts, w && !w.isDemo ? w : null, w ? w.time : game.time, game.renderer.cam.pos);
    FL.wonders.glow(parts, w && !w.isDemo ? w : null, w ? w.time : game.time, game.renderer.cam.pos);
    runwayLights(parts);
    if (o.snow) snowfall(parts);
    R.drawParticles(parts);
  }

  /* ---------- 瞄準鏡（子畫面） ---------- */
  function scopeRect() {
    const W = window.innerWidth, H = window.innerHeight, sf = game.safe || { t: 0, r: 0, b: 0, l: 0 };
    if (game.touchUI) {
      const DK = FL.deck.L; if (DK && DK.port && DK.panel && DK.r.radar) { const q = DK.r.radar, i = 10 * DK.u; return { x: Math.round(q.x + i), y: Math.round(q.y + i), w: Math.round(q.w - 2 * i), h: Math.round(q.h - 2 * i), mini: true }; }
      const w = Math.round(Math.min(clamp(W * 0.29, 170, 330), DK && DK.panel && !DK.port ? W / 2 - DK.hudR * 0.95 - 34 - sf.l - 62 : 999)), h = Math.round(w * 0.62);
      return { x: Math.round(sf.l + 62), y: Math.round(Math.max(sf.t + 8, game.tutBottom ? game.tutBottom + 8 : 0)), w, h: Math.min(h, Math.round(H * 0.42)) };
    }
    const w = Math.round(clamp(W * 0.27, 220, 430)), h = Math.round(w * 0.62);
    return { x: W - w - 16, y: 16, w, h };
  }
  // 候選目標：前方 75° 內的敵機（80 km）與地面目標（45 km），依離機頭角度排序
  function scopeCandidates(w) {
    const P = w.player, fwd = P.q.forward(), out = [];
    for (const a of w.aircraft) {
      if (!a.alive || a.side === P.side) continue;
      const los = Vec3.sub(a.pos, P.pos), R = los.len(), ang = FL.angleBetween(los, fwd);
      if (R < 80000 && ang < 75 * DEG) out.push({ t: a, ang });
    }
    for (const u of w.groundTargets(P.side)) {
      const los = Vec3.sub(u.pos, P.pos), R = los.len(), ang = FL.angleBetween(los, fwd);
      if (R < 45000 && ang < 75 * DEG) out.push({ t: u, ang });
    }
    return out.sort((a, b) => a.ang - b.ang).map(o => o.t);
  }
  function scopeTarget(w) {
    const av = w.avionics, P = w.player;
    const ok = t => t && t.alive !== false && !t.crashed && !t.gone && t.pos.dist(P.pos) < 90000;
    for (const t of [game.pursuit && game.pursuit.target, av.isAG && av.ag.target, av.radar.target, av.ag.target, av.seeker.target]) if (ok(t)) return t;
    // 自動：沿用上一個（仍在前方 80° 內），否則選最接近機頭的
    const prev = game.scopeAuto;
    if (ok(prev) && FL.angleBetween(Vec3.sub(prev.pos, P.pos), P.q.forward()) < 80 * DEG) return prev;
    const c = scopeCandidates(w).filter(t => FL.angleBetween(Vec3.sub(t.pos, P.pos), P.q.forward()) < 40 * DEG);
    game.scopeAuto = c[0] || null;
    return game.scopeAuto;
  }
  function renderScope(w, time) {
    const R = game.renderer, P = w.player, dt = game.lastDt;
    const rect = scopeRect();
    const tgt = scopeTarget(w);
    const eye = P.crashed ? P.pos.clone().add(new Vec3(0, 4, 0)) : P.toWorld(P.t.eye);
    let dir, dist = 0, fov;
    if (tgt) {
      dir = Vec3.sub(tgt.pos, eye); dist = dir.len(); dir.scale(1 / dist);
      let size;
      if (tgt.isGround) {
        // 從這個角度看到的寬度：船艏 / 船艉對著你時只看得到船寬
        const f = tgt.q.forward(), c = Math.abs(dir.x * f.x + dir.z * f.z) / Math.max(Math.hypot(dir.x, dir.z), 1e-3);
        size = Math.max(tgt.t.len * Math.sqrt(Math.max(0, 1 - c * c)), tgt.t.r * 2.2, tgt.t.h);
      } else size = (tgt.t.span || 12) * (tgt.t.meshScale || 1);
      fov = clamp(2 * Math.atan(Math.max(size * 2.4, 20) / 2 / dist), 0.22 * DEG, 20 * DEG);
    } else { dir = P.q.forward(); fov = 6 * DEG; }
    // 視角縮放平滑（切換目標時有拉近 / 拉遠的過程）
    game.scopeFov = game.scopeFov ? Math.exp(approach(Math.log(game.scopeFov), Math.log(fov), 5, dt)) : fov;
    const d = dir;
    const up = Math.abs(d.y) > 0.97 ? P.q.up() : new Vec3(0, 1, 0);
    const cam = { pos: eye, q: Quat.lookRotation(d, up), fov: game.scopeFov, near: tgt ? clamp(dist * 0.12, 1, 1500) : 1, far: Math.max(R.q.viewR * 1.6, dist * 1.6) };
    const saved = R.saveView();
    R.fogFar = Math.max(R.q.viewR, dist * 1.35); R.fogMul = 0.25; R.lodMul = clamp(game.cam.fov / game.scopeFov, 1, 6);
    R.begin(cam, time, weatherState(), rect);
    drawScene(w, { hideSelf: true, budget: 1.5, snow: false });
    R.endInset();
    R.restoreView(saved);
    const av = w.avionics;
    game.scopeView = { rect, target: tgt, zoom: (game.touchUI ? 62 : 58) * DEG / game.scopeFov, locked: !!tgt && (tgt === av.radar.target || tgt === av.ag.target),
      pursuit: !!(game.pursuit && game.pursuit.target === tgt) };
  }
  // 點擊子畫面：鎖定目前目標；已鎖定則切換到下一個目標
  function scopeTap() {
    const w = game.world, v = game.scopeView;
    if (!w || !v || game.state !== 'playing' || game.paused) return;
    const av = w.avionics;
    let t = v.target;
    if (!t || v.locked) {
      const list = scopeCandidates(w);
      if (!list.length) { w.msg('瞄準鏡：前方沒有目標', 'dim', 2); return; }
      t = list[(list.indexOf(v.target) + 1) % list.length];
    }
    av.designate(t);
    game.scopeAuto = t;
    if (game.pursuit) { game.pursuit.target = t; game.pursuit.flags = {}; game.pursuit.state = 'chase'; }
    vib(15);
  }

  // 聖誕模式／12 月：低空飄雪
  function snowfall(parts) {
    if (!(FL.santa.festive() || FL.santa.isDecember())) return;
    const cam = game.cam.pos, W = FL.weather.WEATHER;
    if (cam.y > W.cloudBase || cam.y - FL.terrain.surface(cam.x, cam.z) > 2500) return;
    const n = game.renderer.qName === 'low' ? 140 : 280, B = 40;
    if (!game.snow) game.snow = [];
    while (game.snow.length < n) game.snow.push(cam.clone().add(new Vec3((Math.random() * 2 - 1) * B, (Math.random() * 2 - 1) * B, (Math.random() * 2 - 1) * B)));
    const dt = 1 / 60, t = game.time;
    for (const f of game.snow) {
      f.y -= 1.4 * dt; f.x += (W.wind.x + Math.sin(t + f.z) * 0.6) * dt; f.z += W.wind.z * dt;
      for (const k of ['x', 'y', 'z']) { const d = f[k] - cam[k]; if (d > B) f[k] -= 2 * B; else if (d < -B) f[k] += 2 * B; }
      parts.push({ p: f, size: 0.09, col: [1, 1, 1, 0.85], add: false });
    }
  }

  function runwayLights(parts) {
    const A = FL.terrain.AIRPORT, cam = game.cam.pos;
    const y = A.elev + 0.6;
    const L = (x, z, col, k = 1) => {
      const d = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
      if (d > 14000) return;
      parts.push({ p: new Vec3(x, y, z), size: Math.max(0.35, d * 0.0011) * k, col, add: true });
    };
    const dz = Math.abs(cam.z) > 1500 && Math.abs(cam.x) < 6000;
    for (let z = -1440; z <= 1440; z += 60) {
      const amber = Math.abs(z) > 900;
      const c = [1, amber ? 0.8 : 0.95, amber ? 0.45 : 0.85, 0.55];
      L(-23.5, z, c); L(23.5, z, c);
    }
    for (let x = -21; x <= 21; x += 3.5) {
      const appr36 = cam.z > 1500, appr18 = cam.z < -1500;
      L(x, 1503, appr36 ? [0.3, 1, 0.45, 0.9] : [1, 0.2, 0.15, 0.7]);
      L(x, -1503, appr18 ? [0.3, 1, 0.45, 0.9] : [1, 0.2, 0.15, 0.7]);
    }
    // 進場燈光系統（ALSF：中線燈條 + 300 m 橫排），僅從進場方向可見
    const als = (zThr, sgn, appr) => {
      if (!appr) return;
      const strobe = Math.floor(game.time * 2 % 1 * 30);
      for (let k = 1; k <= 30; k++) {
        const z = zThr + sgn * k * 30;
        const on = k === 30 - strobe;
        for (let j = -2; j <= 2; j++) L(j * 1.2, z, on ? [1, 1, 1, 1] : [1, 0.96, 0.85, 0.75], on ? 2.2 : 1.1);
        if (k === 10) for (let j = -7; j <= 7; j++) L(j * 2.2, z, [1, 0.96, 0.85, 0.75], 1.1);
      }
    };
    als(1503, 1, cam.z > 1500);
    als(-1503, -1, cam.z < -1500);
    // PAPI（標準 3° 下滑道）
    const papi = (zLight, xs, appr) => {
      if (!appr) return;
      const hd = Math.hypot(cam.x - xs[0], cam.z - zLight);
      const ang = Math.atan2(cam.y - y, hd) / DEG;
      const set = [2.5, 2.83, 3.17, 3.5];
      xs.forEach((x, i) => {
        const white = ang > set[i];
        L(x, zLight, white ? [1, 1, 1, 1] : [1, 0.15, 0.1, 1], 1.6);
      });
    };
    papi(1200, [-62, -53, -44, -35], cam.z > 1200);
    papi(-1200, [62, 53, 44, 35], cam.z < -1200);
    void dz;
  }

  /* ---------- 主迴圈 ---------- */
  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min((now - game.last) / 1000, 0.1);
    game.last = now;
    game.lastDt = Math.max(dt, 1 / 240);
    game.time += dt;
    game.frame++;
    const w = game.world;
    // 手機直向：提示轉橫向並暫停
    const rotBlock = game.touchUI && game.state === 'playing' && isPortrait() && !game.allowPortrait;
    $('#rotate').classList.toggle('show', rotBlock);
    // 動態解析度：依實際幀時間調整渲染倍率
    game.frameEma = game.frameEma * 0.95 + dt * 0.05;
    game.dynT += dt;
    if (FL.wonders.mode('pixel')) { game.renderer.dyn = 0.22; game.dynT = 0; }
    if (game.dynT > 1.2) {
      game.dynT = 0;
      const R = game.renderer, minDyn = game.touchUI ? 0.5 : 0.6;
      // 解析度已降到底還是跑不動：先把森林關掉
      if (game.frameEma > 1 / 27 && R.dyn <= minDyn + 0.01 && R.woods && !R.woods.off && ++R.woods.slow > 3) { R.woods.off = true; R.woods.reset(); }
      if (game.frameEma > 1 / 36 && R.dyn > minDyn) R.dyn = Math.max(minDyn, R.dyn - 0.1);
      else if (game.frameEma < 1 / 55 && R.dyn < 1) R.dyn = Math.min(1, R.dyn + 0.05);
    }
    if (game.state === 'playing' && w) {
      if (!game.paused && !rotBlock) {
        handleInput(dt);
        game.acc += dt;
        let n = 0;
        while (game.acc >= STEP && n < 24) { w.step(STEP); game.acc -= STEP; n++; }
        if (n >= 24) game.acc = 0;
        w.fx.update(dt);
        if (w.over && game.overT === null) game.overT = w.over.result === 'win' ? 2.5 : 4;
        if (game.overT !== null) { game.overT -= dt; if (game.overT <= 0) { game.overT = Infinity; showDebrief(); } }
      } else {
        const inp = game.input.update(dt);
        if (inp.cmds.pause) setPause(false);
      }
    } else if (game.state === 'debrief' && w) {
      w.fx.update(dt);
    } else if (game.state === 'menu' && game.demo) {
      stepDemo(dt);
    }
    updateCamera(dt);
    FL.deck.sync(game);
    render();
    // 備用機升空（換了一架玩家飛機）：回座艙視角、結束自動追擊
    if (w && w.player && game.lastPlayer !== w.player) {
      if (game.lastPlayer && game.state === 'playing') { game.view = w.player.isJetpack ? 'chase' : 'cockpit'; setJetpackUI(w.player.isJetpack); game.padlock = false; endPursuit(''); game.autoland = null; game.scopeAuto = null; if (game.input.syncThrottle) game.input.syncThrottle(w.player.ctl.throttle); }
      game.lastPlayer = w.player;
    }
    // 觸控版：瞄準鏡在左上，訊息往下排
    const sv = game.scopeView;
    game.msgTop = Math.max(game.tutBottom || 0, game.touchUI && sv && !sv.rect.mini ? sv.rect.y + sv.rect.h : 0);
    updateScopeHit(sv);
    updateToggleButtons();
    if ((game.state === 'playing' || game.state === 'debrief') && w) {
      game.hud.gcasOn = !!(game.gcas && game.gcas.on);
      game.hud.draw({ cockpit: FL.cockpit.screens, world: w, renderer: game.renderer, cam: game.cam, view: game.view, time: game.time, hudOn: game.hudOn, lookingAway: game.lookingAway, touchUI: game.touchUI, deck: FL.deck.L,
        tutPoint: w.tutorial && game.state === 'playing' ? w.tutorial.point : null, msgTop: game.msgTop, safe: game.safe,
        scopeView: game.scopeView, pursuit: game.pursuit, autoland: game.autoland });
      audioFrame(w);
      // 雲中白化
      const cd = FL.weather.inCloud(game.cam.pos, w.time);
      const cf = $('#cloudfx'), DK = FL.deck.L; cf.style.opacity = (cd * 0.85).toFixed(3); cf.style.bottom = DK && FL.deck.docked ? Math.round(DK.H - DK.top) + 'px' : '0';   // 雲霧只蓋住窗外
      updateTouchThrottle(w.player);
      updateTutorial(w);
    } else {
      updateTutorial(null);
      game.hud.clear();
      $('#cloudfx').style.opacity = '0';
    }
    game.input.endFrame();
  }

  // 瞄準鏡子畫面上的點擊區
  let scopeHitRect = '';
  function updateScopeHit(sv) {
    const el = $('#scope-hit');
    const on = !!(sv && game.state === 'playing');
    if (el.hidden === on) el.hidden = !on;
    if (!on) return;
    const k = sv.rect.x + ',' + sv.rect.y + ',' + sv.rect.w + ',' + sv.rect.h;
    if (k === scopeHitRect) return;
    scopeHitRect = k;
    Object.assign(el.style, { left: sv.rect.x + 'px', top: sv.rect.y + 'px', width: sv.rect.w + 'px', height: sv.rect.h + 'px' });
  }
  let togBtns = null;
  function updateToggleButtons() {
    if (!game.touchUI) return;
    if (!togBtns) togBtns = { k: document.querySelector('#touch [data-key="KeyK"]'), x: document.querySelector('#touch [data-key="KeyX"]') };
    if (togBtns.k) togBtns.k.classList.toggle('on', !!game.pursuit);
    if (togBtns.x) togBtns.x.classList.toggle('on', !!game.scope);
    if (!togBtns.s) togBtns.s = $('#t-supply');
    if (!togBtns.l) togBtns.l = $('#t-land');
    const w = game.world, P = w && w.player;
    const playing = !!(game.state === 'playing' && !game.paused && w && P);
    // 飛彈來襲：浮動的「熱焰」鈕閃紅（座艙視角時鍵帽本身會閃，見 deck.js）
    if (togBtns.c === undefined) togBtns.c = document.querySelector('#touch [data-key="KeyC"]');
    const al = playing && P.alive && !!(w.avionics && w.avionics.missileWarn);
    if (togBtns.c && togBtns.c.classList.contains('alarm') !== al) togBtns.c.classList.toggle('alarm', al);
    const show = playing && !!(w.supply && w.supply.canCall && (w.supply.needs(P) || w.tutorialSupply));
    if (togBtns.s.classList.contains('show') !== show) togBtns.s.classList.toggle('show', show);
    // 自動降落：需要補給、放下起落架、教學降落步驟時出現；進行中可再按解除
    const showL = playing && P.alive && !P.isJetpack && (!!game.autoland || (!P.onGround && !(w.supply && w.supply.toStage) && (w.tutorialLand || P.ctl.gear || (w.supply && w.supply.needs(P)))));      // 剛起飛還沒收輪時不提示降落
    if (togBtns.l.classList.contains('show') !== showL) togBtns.l.classList.toggle('show', showL);
    togBtns.l.classList.toggle('on', !!game.autoland);
    const lt = game.autoland ? '解除降落' : '自動降落';
    if (togBtns.l.textContent !== lt) togBtns.l.textContent = lt;
  }

  function audioFrame(w) {
    const P = w.player, A = game.audio, av = w.avionics;
    for (const s of w.soundQ.splice(0)) { A.play(s.name, s.opts, game.cam); if (s.name === 'launch' && s.opts.own && FL.wonders.mode('duck')) A.play('quack', {}, game.cam); }
    let ufo = 0;
    for (const a of w.aircraft) if (a.isUFO && a.alive) ufo = Math.max(ufo, clamp(1 - a.pos.dist(game.cam.pos) / 1500, 0, 1));
    game.ufoNear = ufo;
    // 靠近雪橇時聽得到鈴鐺聲
    for (const a of w.aircraft) {
      if (!a.isSanta || !a.alive) continue;
      const d = a.pos.dist(game.cam.pos);
      if (d < 1800 && Math.random() < 0.12) A.play('bells', { pos: a.pos.clone() }, game.cam);
    }
    if (game.paused || game.state !== 'playing') { A.update(null); return; }
    A.update({
      active: P.alive || !P.crashed, cockpit: game.view === 'cockpit',
      rpm: P.alive ? P.eng.rpm : 0, ab: P.alive ? P.eng.ab : 0, qbar: P.data.qbar || 0,
      gun: P.firing, seeker: av.seeker.state, missileWarn: !!av.missileWarn && P.alive, pullUp: game.hud.pullUp,
      speed: P.data.V || 0, nz: P.nz || 1, warnDist: av.missileWarnDist || 99999, warnHot: !!av.missileWarnHot,
      ufo: Math.max(game.ufoNear || 0, P.t.ufoHum && P.alive ? 0.6 + P.ctl.throttle * 0.4 : 0),
      engMul: P.t.engSound !== undefined ? P.t.engSound : 1,
      beam: P.beamFiring ? (P.beamVis && P.beamVis.cfg.kind === 'breath' ? 2 : 1) : 0
    });
    if (P.alive && game.gcas && game.gcas.on) A.speak('Fly up', 4);
    else if (P.alive && game.hud.pullUp) A.speak('Pull up', 3);
    if (P.alive && P.fuel < Math.min(700, P.t.fuelMax * 0.2) && P.fuel > 0) A.speak('Bingo', 30);
    if (P.alive && av.missileWarn && av.missileWarnDist < 6000) A.speak('Missile', 4);
  }

  /* ---------- 彩蛋：聖誕模式開關 ---------- */
  function setFestive(on) {
    store.set('flylily-santa', on ? 'on' : 'off');
    $('#xmas').hidden = !on;
    game.audio.init();
    game.audio.play('bells', {});
    if (on && game.demo) {
      const D = game.demo;
      if (!D.world.aircraft.some(a => a.isSanta)) {
        const S = FL.santa.spawn(D.world, D.ac.pos.clone().add(new Vec3(-600, 150, -900)));
        S.side = 'blue';
      }
    } else if (game.demo) {
      D_removeSanta();
    }
  }
  function D_removeSanta() {
    const w = game.demo.world;
    for (const a of w.aircraft.filter(x => x.isSanta)) { w.aircraft.splice(w.aircraft.indexOf(a), 1); w.ai.delete(a); }
  }
  function toggleEgg(name, label) {
    const on = !FL.eggs.mode(name);
    FL.eggs.setMode(name, on);
    $('#egg-' + name).hidden = !on;
    game.audio.init();
    game.audio.play(name === 'ufo' ? 'glitch' : 'whoosh', {});
    void label;
  }
  function applyModes() { for (const k of ['noir', 'pixel', 'disco', 'sepia', 'nvg', 'vhs']) document.body.classList.toggle('m-' + k, FL.wonders.mode(k)); if (!FL.wonders.mode('pixel') && game.renderer && game.renderer.dyn < 0.5) game.renderer.dyn = 1; }
  let toastT = 0;
  function toast(text) { let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); } el.textContent = text; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 3600); }
  function setupEasterEgg() {
    let taps = [], pressT = null, longFired = false;
    const brand = $('.title .brand');
    // 長按標誌 1.2 秒：UFO 模式
    brand.addEventListener('pointerdown', () => { longFired = false; pressT = setTimeout(() => { longFired = true; toggleEgg('ufo'); }, 1200); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) brand.addEventListener(ev, () => clearTimeout(pressT));
    // 連點副標題 5 下：噴射阿伯模式
    let stTaps = [];
    $('.title .subtitle').addEventListener('click', () => {
      const now = performance.now();
      stTaps = stTaps.filter(t => now - t < 4000); stTaps.push(now);
      if (stTaps.length >= 5) { stTaps = []; toggleEgg('hero'); }
    });
    $('#egg-ufo').hidden = !FL.eggs.mode('ufo');
    $('#egg-hero').hidden = !FL.eggs.mode('hero');
    brand.addEventListener('click', () => {
      if (longFired) { longFired = false; return; }
      const now = performance.now();
      taps = taps.filter(t => now - t < 4000); taps.push(now);
      if (taps.length >= 5) { taps = []; setFestive(!FL.santa.festive()); }
    });
    let typed = '', konami = 0;
    const KON = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
    FL.wonders.onMode = applyModes; applyModes();
    window.addEventListener('keydown', e => {
      // 上上下下左右左右 B A
      konami = e.key === KON[konami] || e.key.toLowerCase() === KON[konami] ? konami + 1 : e.key === KON[0] ? 1 : 0;
      if (konami === KON.length) { konami = 0; if (game.state === 'menu') { const got = store.get('flylily-konami'); if (!got) { store.set('flylily-konami', '1'); FL.hangar.grant(300); } toast(got ? '上上下下左右左右 BA！（三十條命？這裡只有備用機兩架）' : '上上下下左右左右 BA！獲得 300 飛行點數'); game.audio.init(); game.audio.play('coins', {}); } }
      if (e.key.length !== 1) return;
      typed = (typed + e.key.toLowerCase()).slice(-10);
      if (game.state === 'menu') for (const k in FL.wonders.CODES) if (typed.endsWith(k)) { typed = ''; const r = FL.wonders.enter(k); toast(r.name + (r.on ? '：開啟 — ' + r.text : '：關閉')); game.audio.init(); game.audio.play('discover', {}); FL.hangar.render(); return; }
      if (typed.endsWith('hohoho') || typed.endsWith('santa')) { typed = ''; setFestive(!FL.santa.festive()); }
      else if (typed.endsWith('ufo')) { typed = ''; toggleEgg('ufo'); }
      else if (typed.endsWith('hero')) { typed = ''; toggleEgg('hero'); }
    });
    $('#xmas').hidden = !FL.santa.festive();
  }

  /* ---------- 教學卡片 ---------- */
  function updateTutorial(w) {
    const el = $('#tut');
    const T = w && w.tutorial;
    if (!T || game.state !== 'playing') {
      if (el.classList.contains('show')) { el.classList.remove('show'); setHint(null); }
      game.tutBottom = 0;
      // 戰區開場停在跑道上：油門滑桿閃黃框，推上去就消失
      const P = w && w.player, want = !!(game.state === 'playing' && !T && w && w.mission && w.mission.hold && P && P.alive && P.onGround && !P.isJetpack && P.ctl.throttle < 0.6);
      if (want !== !!game.toHint) { game.toHint = want; setHint(want ? 'thr' : null); }
      return;
    }
    el.classList.add('show');
    const DK = FL.deck.L, tr = DK && DK.r.tut, tk = tr ? [tr.x, tr.y, tr.w, tr.h].map(Math.round).join() : '';
    if (el.dataset.at !== tk) {
      el.dataset.at = tk; el.classList.toggle('dash', !!tr);
      Object.assign(el.style, tr ? { left: tr.x + 'px', top: 'auto', bottom: (DK.H - tr.y - tr.h) + 'px', width: tr.w + 'px', minHeight: tr.h + 'px' } : { left: '', top: '', bottom: '', width: '', minHeight: '' });
    }
    if (game.tutI !== T.i || el.dataset.done !== String(T.done)) {
      game.tutI = T.i;
      el.dataset.done = String(T.done);
      $('#tut-step').textContent = (T.i + 1) + ' / ' + T.n;
      $('#tut-title').textContent = (T.done ? '✓ ' : '') + T.title;
      $('#tut-text').innerHTML = T.html;
      $('#tut-next').hidden = !T.manual;
      $('#tut-next').textContent = T.last ? '完成教學' : '繼續';
      $('#tut-skip').hidden = !!T.last;
      el.classList.toggle('done', !!T.done);
      setHint(T.done ? null : T.key);
    }
    const pg = $('#tut-prog');
    if (pg.textContent !== (T.progress || '')) pg.textContent = T.progress || '';
    game.tutBottom = tr ? 0 : el.getBoundingClientRect().bottom;
  }
  function setHint(key) {
    $$('#touch .hint').forEach(b => b.classList.remove('hint'));
    if (!key || !game.touchUI) return;
    if (key === 'thr') $('#t-thr').classList.add('hint');
    else { const b = document.querySelector('#touch button[data-key="' + key + '"]'); if (b) b.classList.add('hint'); }
  }

  /* ---------- 選單 ---------- */
  let selMission = FL.MISSIONS[0];
  function buildMissionList() {
    const tutDone = !!store.get('flylily-tut-done');
    $('#missions').innerHTML = FL.MISSIONS.map((m, i) =>
      '<button class="mission' + (m === selMission ? ' on' : '') + '" data-i="' + i + '"><b>' + m.title +
      (m.tutorial && !tutDone ? '<span class="badge">新手先玩</span>' : '') + '</b><small>' + m.tag + '</small><span class="n">' +
      String(i + 1).padStart(2, '0') + '</span></button>').join('');
  }
  function buildMenu() {
    const box = $('#missions');
    selMission = store.get('flylily-tut-done') || FL.testSave ? FL.MISSIONS.find(m => !m.tutorial) : FL.MISSIONS[0];
    buildMissionList();
    box.addEventListener('click', e => {
      const b = e.target.closest('.mission'); if (!b) return;
      selectMission(FL.MISSIONS[+b.dataset.i]);      // 大廳裡只是選任務；細節看「簡報」
      game.audio.init();
    });
    box.addEventListener('dblclick', e => { const b = e.target.closest('.mission'); if (b) startMission(FL.MISSIONS[+b.dataset.i]); });
    selectMission(selMission);
    $$('.tab').forEach(t => t.addEventListener('click', () => openTab(t.dataset.tab)));
    $('#fly').addEventListener('click', () => startMission(selMission));
    // 大廳：出擊、開面板（簡報 / 機庫 / 設定 / 操控說明）、回大廳
    $('#lb-fly').addEventListener('click', () => startMission(selMission));
    $$('.lb-nav [data-open]').forEach(b => b.addEventListener('click', () => { openTab(b.dataset.open); game.audio.init(); }));
    $('#lb-craft').addEventListener('click', () => { openTab('hangar'); game.audio.init(); });
    $('#lb-back').addEventListener('click', () => showLobby());
    setupLobbyDrag();
    // 設定
    // 同一個設定可以同時出現在設定頁與暫停選單，改一邊另一邊跟著變
    const syncSet = () => {
      $$('.seg').forEach(seg => seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === game.settings[seg.dataset.set])));
      $$('input[data-set]').forEach(inp => { if (inp.type === 'checkbox') inp.checked = !!game.settings[inp.dataset.set]; });
    };
    $$('.seg').forEach(seg => {
      const key = seg.dataset.set;
      const sync = syncSet;
      sync();
      seg.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        game.settings[key] = b.dataset.v; sync(); saveSettings(); applySettings();
        if (key === 'difficulty') $('#b-diff').textContent = FL.AI_SKILLS[b.dataset.v].label;
        if (key === 'ctrl' && game.world && game.state === 'playing') game.world.msg('操控方式：' + { easy: '簡易（左右 = 轉彎，放開改平）', std: '標準（左右 = 滾轉，放開改平）', pro: '進階（完全手動）' }[b.dataset.v], 'info', 4);
      });
    });
    $$('input[data-set]').forEach(inp => {
      const key = inp.dataset.set;
      if (inp.type === 'checkbox') inp.checked = !!game.settings[key]; else inp.value = game.settings[key];
      inp.addEventListener('input', () => {
        game.settings[key] = inp.type === 'checkbox' ? inp.checked : parseFloat(inp.value);
        if (key === 'tilt' && inp.checked) {
          const note = $('#tilt-note');
          note.textContent = '正在要求感測器權限…';
          game.input.requestTilt().then(ok => {
            if (!ok) {
              inp.checked = false; game.settings.tilt = false; saveSettings(); applySettings();
              note.textContent = '無法使用（瀏覽器未允許動作感測器）';
              return;
            }
            game.input.setTilt(true);
            setTimeout(() => {
              note.textContent = game.input.tiltRaw ? '已啟用：起飛時的握姿就是中立位置' : '沒有收到感測器資料，此環境可能不支援';
            }, 900);
          });
        }
        saveSettings(); applySettings(); syncSet();
      });
    });
    $('#b-diff').textContent = FL.AI_SKILLS[game.settings.difficulty].label;
    $('#helpbody').innerHTML = $('#tab-controls').innerHTML;
    // 機庫：飛行點數、升級、機種
    const syncHangar = () => {
      const chip = $('#fp-chip b'); if (chip) chip.textContent = FL.hangar.fp.toLocaleString();
      const rk = $('#fp-rank'); if (rk && FL.career) { const r = FL.career.rank(); rk.textContent = r.mark + ' ' + r.name; }
      const bc = $('#b-craft'); if (bc) bc.textContent = FL.hangar.craftLabel();
      const lc = $('#lb-craft-name'); if (lc) lc.textContent = FL.hangar.craftLabel();
      lobbyDirty();
    };
    FL.hangar.buildUI($('#hangar-ui'));
    FL.hangar.onChange(syncHangar); FL.hangar.onChange(() => { if (game.renderer && game.settings.cockpit3d !== false) FL.cockpit.preload(game.renderer, FL.hangar.selected); });
    syncHangar();
    $('#fp-chip').addEventListener('click', () => { openTab('hangar'); game.audio.init(); const t = $('#tab-hangar'); if (t && t.scrollIntoView) t.scrollIntoView({ block: 'start', behavior: 'smooth' }); });
    $('#b-craft-link').addEventListener('click', (e) => { e.preventDefault(); openTab('hangar'); });
  }
  // 開面板（大廳收起來）；機庫分頁在直向只佔下半部，上面看得到飛機跟著換
  function openTab(name) {
    $$('.tab').forEach(x => x.classList.toggle('on', x.dataset.tab === name));
    $$('.tabpane').forEach(p => p.classList.toggle('on', p.id === 'tab-' + name));
    const m = $('#menu'), was = m.classList.contains('lobby') || m.dataset.tab !== name;
    m.classList.remove('lobby'); m.dataset.tab = name;
    if (was) { const c = $('#menu .col-right'); if (c) c.scrollTop = 0; }
    lobbyDirty();
  }
  function showLobby() { const m = $('#menu'); m.classList.add('lobby'); delete m.dataset.tab; lobbyDirty(); }
  // 大廳的空白處：拖曳轉鏡頭、兩指或滾輪拉遠近
  function setupLobbyDrag() {
    const m = $('#menu'), pts = new Map();
    let pinch = 0;
    const free = (e) => e.target === m || e.target.classList.contains('menu-grid') || e.target.classList.contains('col-left');
    m.addEventListener('pointerdown', e => {
      if (!free(e) || game.state !== 'menu' || !game.demo) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { m.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      pinch = 0; game.demo.idle = 0; m.classList.add('dragged');
    });
    m.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId), D = game.demo;
      if (!p || !D) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      D.idle = 0;
      if (pts.size >= 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && d > 0) D.zoom = clamp(D.zoom * pinch / d, 0.6, 1.7);
        pinch = d;
      } else { D.az += dx * 0.0075; D.el = clamp(D.el + dy * 0.005, 0.03, 1.0); }      // 畫面跟著手指走：往左拖，鏡頭繞到右邊
    });
    const end = (e) => { pts.delete(e.pointerId); pinch = 0; };
    m.addEventListener('pointerup', end); m.addEventListener('pointercancel', end);
    m.addEventListener('wheel', e => { if (!free(e) || !game.demo) return; game.demo.zoom = clamp(game.demo.zoom * (1 + Math.sign(e.deltaY) * 0.08), 0.6, 1.7); game.demo.idle = 0; }, { passive: true });
    window.addEventListener('resize', lobbyDirty);
    // Esc：面板 → 回大廳
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && game.state === 'menu' && !m.classList.contains('lobby') && !$('#help').classList.contains('show')) showLobby(); });
  }
  function selectMission(m) {
    selMission = m;
    $$('.mission').forEach((b, i) => b.classList.toggle('on', FL.MISSIONS[i] === m));
    $('#b-title').textContent = m.title;
    $('#b-tag').textContent = m.tag;
    $('#b-desc').textContent = m.desc;
    // 戰區作戰：每種敵人的出發條件
    const rb = $('#b-rules');
    if (rb) {
      const esc = (t) => String(t).replace(/[<>&]/g, '');
      const sv = m.id === 'theater' && FL.testSave && FL.theater.SAVES[FL.testSave];
      rb.innerHTML = (sv ? '<div class="save-note"><b>已載入' + esc(sv.title) + '</b>' + esc(sv.note) + ' <a href="./">改回正常開局</a></div>' : '') +
        (m.rules ? '<details><summary>敵人出發條件（' + m.rules.length + ' 種）</summary><table>' +
        m.rules.map(r => '<tr><th>' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td></tr>').join('') + '</table><p class="lvrule">' + esc(m.levelRule || '') + '</p></details>' : '');
    }
  }
  function hideAll() { $$('.screen').forEach(s => s.classList.remove('show')); }
  function showMenu() {
    hideAll();
    $('#menu').classList.add('show');
    showLobby();
    game.state = 'menu';
    if (!game.demo) startDemo();
    game.camRel = null;
  }
  function toggleHelp(on) {
    $('#help').classList.toggle('show', on);
    if (on && game.state === 'playing') { game.paused = true; game.audio.update(null); }
  }

  function setupButtons() {
    const sh = $('#scope-hit');
    sh.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); scopeTap(); });
    sh.addEventListener('touchstart', e => { if (e.cancelable) e.preventDefault(); e.stopPropagation(); }, { passive: false });
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'resume') setPause(false);
      else if (act === 'restart') { awardFlight(); hideAll(); startMission(game.mission); }
      else if (act === 'menu') { hideAll(); endMission(); }
      else if (act === 'help') { $('#pause').classList.remove('show'); toggleHelp(true); }
      else if (act === 'closehelp') { toggleHelp(false); if (game.state === 'playing') setPause(false); }
      else if (act === 'portrait') { game.allowPortrait = true; store.set('flylily-portrait', '1'); }
      else if (act === 'closetouchhelp') { $('#touchhelp').classList.remove('show'); store.set('flylily-touchhelp', '1'); game.paused = false; }
      else if (act === 'calibrate') { game.input.calibrateTilt(); setPause(false); if (game.world) game.world.msg('已校正傾斜中立位置', 'ok', 2); }
      else if (act === 'nextmission') { awardFlight(); const nx = nextMissionOf(game.mission); hideAll(); if (nx) { selectMission(nx); startMission(nx); } }
      else if (act === 'continue') {
        $('#debrief').classList.remove('show');
        game.state = 'playing'; game.world.over = null; game.world.mission = null; game.overT = null;
      }
    });
  }

  /* ---------- 觸控 ---------- */
  function setupTouch() {
    const I = game.input, T = I.touch;
    // 教學卡片按鈕
    const tapBtn = (el, fn) => {
      el.addEventListener('click', fn);
      el.addEventListener('touchend', e => { if (e.cancelable) e.preventDefault(); fn(); });
    };
    tapBtn($('#tut-next'), () => { if (game.world) game.world.tutorialNext = true; });
    tapBtn($('#tut-skip'), () => { if (game.world) game.world.tutorialSkip = true; });
    // 在畫面空白處拖曳：環視（放開自動回正）
    const gl = $('#gl');
    gl.addEventListener('touchstart', e => {
      if (game.state !== 'playing') return;
      const t = e.changedTouches[0];
      game.touchLook = { id: t.identifier, x: t.clientX, y: t.clientY };
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    gl.addEventListener('touchmove', e => {
      const L = game.touchLook; if (!L) return;
      for (const t of e.changedTouches) {
        if (t.identifier !== L.id) continue;
        I.look.yaw -= (t.clientX - L.x) * 0.008;
        I.look.pitch = clamp(I.look.pitch - (t.clientY - L.y) * 0.008, -1.2, 1.4);
        L.x = t.clientX; L.y = t.clientY;
      }
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    const endLook = e => { const L = game.touchLook; if (!L) return; for (const t of e.changedTouches) if (t.identifier === L.id) game.touchLook = null; };
    gl.addEventListener('touchend', endLook); gl.addEventListener('touchcancel', endLook);
    const stick = $('#t-stick'), knob = stick.querySelector('.knob');
    let sid = null, ox = 0, oy = 0;
    const travel = () => clamp(64 * (FL.deck.L ? FL.deck.L.u : 1), 54, 82);   // 搖桿行程（px），跟著版面縮放
    const DZ = 0.08;                                                            // 每一軸的中央死區：直直往左推不會帶到俯仰
    const axis = (v) => Math.abs(v) <= DZ ? 0 : Math.sign(v) * (Math.abs(v) - DZ) / (1 - DZ);
    const seat = () => { knob.style.left = ox + 'px'; knob.style.top = (oy - (window.innerHeight - stick.clientHeight)) + 'px'; };
    stick.addEventListener('touchstart', e => {
      if (sid !== null) return;
      const t = e.changedTouches[0];
      sid = t.identifier; ox = t.clientX; oy = t.clientY;
      knob.style.display = 'block'; seat();
      stick.classList.add('active');
      T.active = true; T.stickOn = true; T.stickX = 0; T.stickY = 0; game.audio.init();
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    stick.addEventListener('touchmove', e => {
      for (const t of e.changedTouches) {
        if (t.identifier !== sid) continue;
        const R = travel();
        let dx = t.clientX - ox, dy = t.clientY - oy;
        const l = Math.hypot(dx, dy);
        // 手指超出行程：原點跟著手指走——之後一往回拉就有反應，不必先拉回原本的圓圈裡
        if (l > R) { const k = 1 - R / l; ox += dx * k; oy += dy * k; dx -= dx * k; dy -= dy * k; seat(); }
        T.stickX = axis(dx / R); T.stickY = axis(dy / R);
        knob.style.setProperty('--kx', dx / R * 38 + 'px'); knob.style.setProperty('--ky', dy / R * 38 + 'px');
      }
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    const endStick = e => {
      for (const t of e.changedTouches) if (t.identifier === sid) {
        sid = null; T.stickOn = false; T.stickX = 0; T.stickY = 0; knob.style.display = 'none'; stick.classList.remove('active');
        knob.style.setProperty('--kx', '0px'); knob.style.setProperty('--ky', '0px');
      }
    };
    stick.addEventListener('touchend', endStick); stick.addEventListener('touchcancel', endStick);

    // 儀表板空白處：吃掉觸控，免得誤觸變成環視
    $('#t-deck').addEventListener('touchstart', e => { if (e.cancelable) e.preventDefault(); }, { passive: false });

    const thr = $('#t-thr');
    const setThr = (t) => {
      const r = thr.getBoundingClientRect();
      const pad = FL.deck.L ? FL.deck.THR_PAD * FL.deck.L.u : 0;      // 上下留邊，和儀表板上握把的行程一致
      let v = clamp(1 - (t.clientY - r.top - pad) / (r.height - pad * 2), 0, 1);
      if (Math.abs(v - FL.MIL_DETENT) < 0.035) v = FL.MIL_DETENT;
      T.throttle = v; T.active = true;
    };
    thr.addEventListener('touchstart', e => { setThr(e.changedTouches[0]); if (e.cancelable) e.preventDefault(); }, { passive: false });
    thr.addEventListener('touchmove', e => { setThr(e.changedTouches[0]); if (e.cancelable) e.preventDefault(); }, { passive: false });

    $$('#touch button[data-key]').forEach(b => {
      const key = b.dataset.key, hold = b.dataset.hold;
      b.addEventListener('touchstart', e => {
        I.pressed.add(key); T.active = true; b.classList.add('down'); FL.deck.press(key, true);
        if (hold) T[hold] = true;
        vib(key === 'Space' || key === 'KeyC' ? 12 : 7);
        game.audio.init(); if (key !== 'Space') game.audio.play('switch', {});
        if (e.cancelable) e.preventDefault();
      }, { passive: false });
      const up = () => { b.classList.remove('down'); FL.deck.press(key, false); if (hold) T[hold] = false; };
      b.addEventListener('touchend', up); b.addEventListener('touchcancel', up);
    });
  }
  function updateTouchThrottle(P) {
    if (!game.touchUI) return;
    const thr = $('#t-thr');
    thr.querySelector('.fill').style.height = (P.ctl.throttle * 100).toFixed(1) + '%';
    const v = P.eng.ab > 0.02 ? 'AB' : P.ctl.throttle >= FL.MIL_DETENT - 0.005 ? 'MIL' : Math.round(P.ctl.throttle / FL.MIL_DETENT * 100) + '%';
    const vb = $('#t-thr-val'); if (vb.textContent !== v) vb.textContent = v;
    thr.classList.toggle('ab', P.ctl.throttle > FL.MIL_DETENT + 0.01);
  }

  window.addEventListener('load', init);
})(window.FL);
