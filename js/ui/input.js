'use strict';
/* 操控：鍵盤（含平滑）、遊戲手把、觸控虛擬搖桿 */
(function (FL) {
  const { clamp, moveToward } = FL;
  const MIL = () => FL.MIL_DETENT;

  class Input {
    constructor() {
      this.keys = new Set();
      this.pressed = new Set();
      this.kPitch = 0; this.kRoll = 0; this.kYaw = 0;
      this.throttle = 0.7;
      this.detentLock = false;
      this.invert = false;
      this.touch = { active: false, stickOn: false, stickX: 0, stickY: 0, throttle: null, fire: false, cm: false };
      this.ctrl = 'pro';   // 操控方式：easy 簡易 / std 標準 / pro 進階（由設定帶入）
      this.gpPrev = [];
      this.look = { yaw: 0, pitch: 0, dragging: false, lx: 0, ly: 0 };
      this.wheel = 0;
      this.lastDevice = 'kb';
      window.addEventListener('keydown', e => this.onKey(e, true));
      window.addEventListener('keyup', e => this.onKey(e, false));
      window.addEventListener('blur', () => { this.keys.clear(); });
      // 觸控後瀏覽器會補發滑鼠事件，記錄時間以便忽略
      this.lastTouchT = -1e9;
      window.addEventListener('touchstart', () => { this.lastTouchT = performance.now(); }, { passive: true, capture: true });
      this.tiltOn = false; this.tiltRaw = null; this.tiltZero = null; this.tiltBound = false;
    }

    /* ---------- 傾斜操控（DeviceOrientation） ---------- */
    // 必須在使用者點擊時呼叫（iOS 需要權限）
    requestTilt() {
      try {
        const DOE = window.DeviceOrientationEvent;
        if (!DOE) return Promise.resolve(false);
        if (typeof DOE.requestPermission === 'function') {
          return DOE.requestPermission().then(r => r === 'granted').catch(() => false);
        }
        return Promise.resolve(true);
      } catch (e) { return Promise.resolve(false); }
    }
    setTilt(on) {
      this.tiltOn = on;
      if (on && !this.tiltBound) {
        this.tiltBound = true;
        window.addEventListener('deviceorientation', e => this.onOrient(e));
      }
      this.tiltZero = null;
    }
    onOrient(e) {
      if (e.beta === null || e.gamma === null || e.beta === undefined) return;
      const D = Math.PI / 180;
      const b = e.beta * D, g = e.gamma * D;
      // 重力在裝置座標中的方向，再依螢幕旋轉角轉到螢幕座標（避免尤拉角萬向鎖）
      const gx = Math.sin(g) * Math.cos(b), gy = -Math.sin(b), gz = -Math.cos(b) * Math.cos(g);
      let ang = 0;
      if (screen.orientation && typeof screen.orientation.angle === 'number') ang = screen.orientation.angle;
      else if (typeof window.orientation === 'number') ang = window.orientation;
      const a = ang * D;
      const sx = gx * Math.cos(a) - gy * Math.sin(a), sy = gx * Math.sin(a) + gy * Math.cos(a);
      this.tiltRaw = { roll: Math.atan2(sx, -sy), tilt: Math.atan2(-gz, Math.hypot(sx, sy)), t: performance.now() };
      if (!this.tiltZero) this.calibrateTilt();
    }
    calibrateTilt() { if (this.tiltRaw) this.tiltZero = { roll: 0, tilt: this.tiltRaw.tilt }; }
    tiltAxes() {
      const r = this.tiltRaw;
      if (!this.tiltOn || !r || !this.tiltZero || performance.now() - r.t > 600) return null;
      const D = Math.PI / 180;
      const dz = (v, d) => Math.abs(v) < d ? 0 : v - Math.sign(v) * d;
      const roll = clamp(dz(FL.wrapPi(r.roll - this.tiltZero.roll), 3 * D) / (32 * D), -1, 1);
      const pitch = clamp(dz(this.tiltZero.tilt - r.tilt, 3 * D) / (24 * D), -1, 1);
      return { roll, pitch };
    }

    onKey(e, down) {
      const k = e.code;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'PageUp', 'PageDown'].includes(k)) e.preventDefault();
      if (down) {
        if (!this.keys.has(k)) this.pressed.add(k);
        this.keys.add(k);
        this.lastDevice = 'kb';
      } else {
        this.keys.delete(k);
        if (k === 'KeyR' || k === 'ShiftLeft' || k === 'ShiftRight' || k === 'PageUp' || k === 'Equal' || k === 'NumpadAdd') this.detentLock = false;
      }
    }

    // 單次按鍵
    hit(...codes) {
      for (const c of codes) if (this.pressed.has(c)) { this.pressed.delete(c); return true; }
      return false;
    }
    held(...codes) { return codes.some(c => this.keys.has(c)); }
    endFrame() { this.pressed.clear(); }

    attachLook(el) {
      el.addEventListener('mousedown', e => {
        if (performance.now() - this.lastTouchT < 1500) return; // 觸控模擬出來的滑鼠事件
        if (e.button === 0 || e.button === 2) { this.look.dragging = true; this.look.lx = e.clientX; this.look.ly = e.clientY; }
      });
      window.addEventListener('mouseup', () => { this.look.dragging = false; });
      window.addEventListener('mousemove', e => {
        if (!this.look.dragging) return;
        this.look.yaw -= (e.clientX - this.look.lx) * 0.005;
        this.look.pitch -= (e.clientY - this.look.ly) * 0.005;
        this.look.pitch = clamp(this.look.pitch, -1.2, 1.4);
        this.look.lx = e.clientX; this.look.ly = e.clientY;
      });
      el.addEventListener('dblclick', () => { this.look.yaw = 0; this.look.pitch = 0; });
      el.addEventListener('wheel', e => { this.wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
      el.addEventListener('contextmenu', e => e.preventDefault());
    }

    readGamepad() {
      let pads = [];
      try { pads = navigator.getGamepads ? navigator.getGamepads() : []; } catch (e) { return null; } // 沙盒環境可能禁止
      const gp = pads && [...pads].find(p => p && p.connected);
      if (!gp) return null;
      const dz = (v) => Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88;
      const ax = gp.axes;
      const btn = (i) => gp.buttons[i] ? gp.buttons[i].value || (gp.buttons[i].pressed ? 1 : 0) : 0;
      const edge = (i) => { const now = btn(i) > 0.5; const was = this.gpPrev[i]; this.gpPrev[i] = now; return now && !was; };
      const s = {
        roll: dz(ax[0] || 0), pitch: dz(ax[1] || 0), yaw: dz(ax[2] || 0), thr: -dz(ax[3] || 0),
        fire: btn(7) > 0.3, cm: btn(6) > 0.3,
        lock: edge(0), weapon: edge(1), gear: edge(2), view: edge(3), brake: edge(4), padlock: edge(5),
        pause: edge(9), zoom: edge(10)
      };
      for (let i = 0; i < 17; i++) if (btn(i) > 0.5 || Math.abs(ax[i % 4] || 0) > 0.3) { this.lastDevice = 'gp'; break; }
      return s;
    }

    // 回傳本幀操控與指令
    update(dt, ac) {
      const out = { cmds: {} };
      const sens = 2.6;
      const tgt = (pos, neg) => (this.held(...pos) ? 1 : 0) - (this.held(...neg) ? 1 : 0);
      const pitchT = tgt(['ArrowDown', 'KeyS'], ['ArrowUp', 'KeyW']) * (this.invert ? -1 : 1);
      const rollT = tgt(['ArrowRight', 'KeyD'], ['ArrowLeft', 'KeyA']);
      const yawT = tgt(['KeyE'], ['KeyQ']);
      const fine = this.held('ControlLeft', 'AltLeft') ? 0.35 : 1;
      // 按鍵是開關，轉成類比量：剛按下時慢、按住越久越快——輕點是微調，按住才是大動作
      const easy = this.ctrl === 'easy';
      this.hPitch = pitchT ? (this.hPitch || 0) + dt : 0; this.hRoll = rollT ? (this.hRoll || 0) + dt : 0;
      this.kPitch = moveToward(this.kPitch, pitchT * fine, (pitchT ? sens * clamp(0.55 + this.hPitch * 3, 0.55, 1.3) : 5) * dt);
      this.kRoll = moveToward(this.kRoll, rollT * fine, (rollT ? sens * (easy ? 1 : 1.6) * clamp(0.55 + this.hRoll * 4, 0.55, 1.3) : (easy ? 5 : 7)) * dt);
      this.kYaw = moveToward(this.kYaw, yawT, 4 * dt);
      // 簡易操控的左右是「轉彎率」：小輸入放緩一點，輕點只會稍微壓一點坡度
      let pitch = this.kPitch, roll = easy ? Math.sign(this.kRoll) * Math.pow(Math.abs(this.kRoll), 1.4) : this.kRoll, yaw = this.kYaw;

      // 油門
      const up = this.held('KeyR', 'ShiftLeft', 'ShiftRight', 'PageUp', 'Equal', 'NumpadAdd');
      const dn = this.held('KeyF', 'PageDown', 'Minus', 'NumpadSubtract');
      if (up && !this.detentLock) {
        const before = this.throttle;
        this.throttle = clamp(this.throttle + 0.45 * dt, 0, 1);
        if (before < MIL() && this.throttle >= MIL()) { this.throttle = MIL(); this.detentLock = true; }
      }
      if (dn) this.throttle = clamp(this.throttle - 0.45 * dt, 0, 1);
      if (this.hit('Digit0', 'Numpad0')) this.throttle = 0;
      if (this.hit('Backspace')) this.throttle = 1;

      // 手把
      const gp = this.readGamepad();
      if (gp) {
        if (Math.abs(gp.pitch) > 0 || Math.abs(gp.roll) > 0) {
          pitch = gp.pitch * (this.invert ? -1 : 1); roll = gp.roll;
          pitch = Math.sign(pitch) * Math.pow(Math.abs(pitch), 1.6);
          roll = Math.sign(roll) * Math.pow(Math.abs(roll), 1.4);
        }
        if (gp.yaw) yaw = gp.yaw;
        if (gp.thr) {
          const before = this.throttle;
          this.throttle = clamp(this.throttle + gp.thr * 0.6 * dt, 0, 1);
          if (gp.thr > 0 && before < MIL() && this.throttle >= MIL() && gp.thr < 0.9) this.throttle = MIL();
        }
        if (gp.fire) out.trigger = true;
        if (gp.cm) out.cmHeld = true;
        Object.assign(out.cmds, {
          lock: gp.lock, weapon: gp.weapon, gear: gp.gear, view: gp.view, brake: gp.brake, padlock: gp.padlock, pause: gp.pause, zoom: gp.zoom
        });
      }

      // 傾斜操控（未按住搖桿時）
      const tilt = this.tiltAxes();
      if (tilt && !this.touch.stickOn) {
        roll = Math.sign(tilt.roll) * Math.pow(Math.abs(tilt.roll), 1.3);
        pitch = Math.sign(tilt.pitch) * Math.pow(Math.abs(tilt.pitch), 1.3) * (this.invert ? -1 : 1);
      }
      // 觸控
      const T = this.touch;
      if (T.active) {
        if (T.stickOn) {
          // 觸控較難精準：曲線放緩。簡易操控的左右是轉彎率（推到底 = 最急的水平轉彎）；
          // 標準操控是滾轉率，上限壓到七成
          roll = Math.sign(T.stickX) * Math.pow(Math.abs(T.stickX), easy ? 1.6 : 1.7) * (this.ctrl === 'std' ? 0.7 : 1);
          pitch = Math.sign(T.stickY) * Math.pow(Math.abs(T.stickY), 1.5) * (this.invert ? -1 : 1);
        }
        if (T.throttle !== null) { this.throttle = T.throttle; T.throttle = null; }
        if (T.fire) out.trigger = true;
        if (T.cm) out.cmHeld = true;
      }

      out.pitch = clamp(pitch, -1, 1);
      out.roll = clamp(roll, -1, 1);
      out.yaw = clamp(yaw, -1, 1);
      out.throttle = this.throttle;
      if (this.held('Space')) out.trigger = true;
      if (this.held('KeyC')) out.cmHeld = true;
      const c = out.cmds;
      c.fire = c.fire || this.hit('Space');
      c.weapon = c.weapon || this.hit('Tab', 'Digit2');
      c.lock = c.lock || this.hit('KeyT');
      c.unlock = this.hit('KeyY');
      c.gear = c.gear || this.hit('KeyG');
      c.brake = c.brake || this.hit('KeyB');
      c.view = c.view || this.hit('KeyV');
      c.padlock = c.padlock || this.hit('KeyL');
      c.zoom = c.zoom || this.hit('KeyZ');
      c.pursuit = c.pursuit || this.hit('KeyK');
      c.scope = c.scope || this.hit('KeyX');
      c.supply = c.supply || this.hit('KeyN');
      c.autoland = c.autoland || this.hit('KeyJ');
      c.pause = c.pause || this.hit('KeyP', 'Escape');
      c.help = this.hit('KeyH', 'F1');
      c.mute = this.hit('KeyM');
      c.cm = this.hit('KeyC');
      c.hud = this.hit('KeyU');
      c.next = this.hit('Enter', 'NumpadEnter');
      void ac;
      return out;
    }

    syncThrottle(v) { this.throttle = v; }
  }

  FL.Input = Input;
})(window.FL);
