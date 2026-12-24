'use strict';
/* 程序化音效（WebAudio，無需音檔） */
(function (FL) {
  class Audio {
    constructor() { this.ctx = null; this.vol = 0.8; this.muted = false; this.lastSpeak = {}; this.voices = 0; this.maxVoices = 48; this._sp = null; }

    init() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC(); } catch (e) { return; }
      const c = this.ctx;
      this.master = c.createGain(); this.master.gain.value = this.vol;
      // Limiter-like compressor：多層音效疊加時保留餘裕，避免削波爆音
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -18; comp.knee.value = 18; comp.ratio.value = 8;
      comp.attack.value = 0.003; comp.release.value = 0.24;
      this.master.connect(comp); comp.connect(c.destination);
      // 引擎/風噪匯流排：座艙內整體悶一點（機身隔音），警告與武器不走這裡
      this.engBus = c.createBiquadFilter(); this.engBus.type = 'lowpass'; this.engBus.frequency.value = 6500; this.engBus.Q.value = 0.4;
      this.engBus.connect(this.master);
      const mkNoise = (brown) => {
        const len = c.sampleRate * 2, b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
        let last = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
        }
        return b;
      };
      this.white = mkNoise(false); this.brown = mkNoise(true);
      const loop = (buf) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };
      // 發動機轟鳴
      this.engF = c.createBiquadFilter(); this.engF.type = 'bandpass'; this.engF.Q.value = 0.8;
      this.engG = c.createGain(); this.engG.gain.value = 0;
      loop(this.brown).connect(this.engF); this.engF.connect(this.engG); this.engG.connect(this.engBus);
      // 渦輪尖嘯
      this.whine = c.createOscillator(); this.whine.type = 'sawtooth';
      this.whineF = c.createBiquadFilter(); this.whineF.type = 'bandpass'; this.whineF.Q.value = 6;
      this.whineG = c.createGain(); this.whineG.gain.value = 0;
      this.whine.connect(this.whineF); this.whineF.connect(this.whineG); this.whineG.connect(this.engBus); this.whine.start();
      // 後燃器
      this.abF = c.createBiquadFilter(); this.abF.type = 'lowpass'; this.abF.frequency.value = 260;
      this.abG = c.createGain(); this.abG.gain.value = 0;
      loop(this.brown).connect(this.abF); this.abF.connect(this.abG); this.abG.connect(this.engBus);
      // 風切
      this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.Q.value = 0.5;
      this.windG = c.createGain(); this.windG.gain.value = 0;
      loop(this.white).connect(this.windF); this.windF.connect(this.windG); this.windG.connect(this.engBus);
      // 核心低頻隆隆（燃燒室/排氣）：給引擎「胸腔感」，隨 RPM 升頻
      this.core = c.createOscillator(); this.core.type = 'triangle'; this.core.frequency.value = 42;
      this.coreG = c.createGain(); this.coreG.gain.value = 0;
      this.core.connect(this.coreG); this.coreG.connect(this.engBus); this.core.start();
      // 後燃器爆裂聲（crackle）：高頻噪音只在 AB 時浮現
      this.crackF = c.createBiquadFilter(); this.crackF.type = 'bandpass'; this.crackF.frequency.value = 2400; this.crackF.Q.value = 0.7;
      this.crackG = c.createGain(); this.crackG.gain.value = 0;
      loop(this.white).connect(this.crackF); this.crackF.connect(this.crackG); this.crackG.connect(this.engBus);
      // 氣流抖振（buffet）：高 G / 大攻角時的低頻顫動噪音
      this.bufF = c.createBiquadFilter(); this.bufF.type = 'lowpass'; this.bufF.frequency.value = 180;
      this.bufG = c.createGain(); this.bufG.gain.value = 0;
      loop(this.brown).connect(this.bufF); this.bufF.connect(this.bufG); this.bufG.connect(this.engBus);
      // 機砲
      this.gunOsc = c.createOscillator(); this.gunOsc.type = 'sawtooth'; this.gunOsc.frequency.value = 100;
      this.gunF = c.createBiquadFilter(); this.gunF.type = 'lowpass'; this.gunF.frequency.value = 900;
      this.gunG = c.createGain(); this.gunG.gain.value = 0;
      const gunN = loop(this.white); const gunNG = c.createGain(); gunNG.gain.value = 0.4;
      gunN.connect(gunNG); gunNG.connect(this.gunF);
      this.gunOsc.connect(this.gunF); this.gunF.connect(this.gunG); this.gunG.connect(this.master); this.gunOsc.start();
      // AIM-9 音調
      this.tone = c.createOscillator(); this.tone.type = 'sine'; this.tone.frequency.value = 500;
      this.toneAM = c.createGain(); this.toneAM.gain.value = 0;
      this.toneG = c.createGain(); this.toneG.gain.value = 0;
      this.lfo = c.createOscillator(); this.lfo.frequency.value = 18; const lfoG = c.createGain(); lfoG.gain.value = 0.5;
      this.lfo.connect(lfoG); lfoG.connect(this.toneAM.gain); this.lfo.start();
      this.tone.connect(this.toneAM); this.toneAM.connect(this.toneG); this.toneG.connect(this.master); this.tone.start();
      // UFO 嗡鳴（顫音正弦波）
      this.ufoOsc = c.createOscillator(); this.ufoOsc.type = 'sine'; this.ufoOsc.frequency.value = 220;
      this.ufoLfo = c.createOscillator(); this.ufoLfo.frequency.value = 5.5;
      const ufoLg = c.createGain(); ufoLg.gain.value = 18;
      this.ufoLfo.connect(ufoLg); ufoLg.connect(this.ufoOsc.frequency);
      this.ufoG = c.createGain(); this.ufoG.gain.value = 0;
      this.ufoOsc.connect(this.ufoG); this.ufoG.connect(this.master); this.ufoOsc.start(); this.ufoLfo.start();
      // 電漿雷射：帶顫音的鋸齒波嗡鳴
      this.lzOsc = c.createOscillator(); this.lzOsc.type = 'sawtooth'; this.lzOsc.frequency.value = 160;
      this.lzLfo = c.createOscillator(); this.lzLfo.frequency.value = 23;
      const lzLg = c.createGain(); lzLg.gain.value = 35; this.lzLfo.connect(lzLg); lzLg.connect(this.lzOsc.frequency);
      this.lzF = c.createBiquadFilter(); this.lzF.type = 'bandpass'; this.lzF.frequency.value = 900; this.lzF.Q.value = 2;
      this.lzG = c.createGain(); this.lzG.gain.value = 0;
      this.lzOsc.connect(this.lzF); this.lzF.connect(this.lzG); this.lzG.connect(this.master); this.lzOsc.start(); this.lzLfo.start();
      // 火焰吐息：低頻噪音轟鳴
      this.brF = c.createBiquadFilter(); this.brF.type = 'lowpass'; this.brF.frequency.value = 650;
      this.brG = c.createGain(); this.brG.gain.value = 0;
      loop(this.brown).connect(this.brF); this.brF.connect(this.brG); this.brG.connect(this.master);
      // 警告音
      this.warnOsc = c.createOscillator(); this.warnOsc.type = 'square'; this.warnOsc.frequency.value = 1000;
      this.warnG = c.createGain(); this.warnG.gain.value = 0;
      const wf = c.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 2500;
      this.warnOsc.connect(wf); wf.connect(this.warnG); this.warnG.connect(this.master); this.warnOsc.start();
    }

    setVolume(v) { this.vol = v; if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : v, this.ctx.currentTime, 0.05); }
    toggleMute() { this.muted = !this.muted; this.setVolume(this.vol); return this.muted; }

    // 每幀更新連續音（全部參數平滑，避免跳變爆音）
    update(s) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime, set = (p, v, tc = 0.08) => p.setTargetAtTime(Number.isFinite(v) ? v : 0, t, tc);
      const cont = [this.engG, this.whineG, this.abG, this.windG, this.gunG, this.toneG, this.warnG, this.ufoG, this.lzG, this.brG, this.coreG, this.crackG, this.bufG];
      if (!s || !s.active) { for (const g of cont) set(g.gain, 0, 0.2); return; }
      const clamp01 = (v) => Math.max(0, Math.min(1, v || 0));
      const rpm = clamp01(s.rpm), ab = clamp01(s.ab);
      const inside = s.cockpit ? 0.55 : 1, em = s.engMul === undefined ? 1 : s.engMul;   // engMul：飛龍、巨鷹等沒有引擎聲
      set(this.engBus.frequency, s.cockpit ? 1500 : 6500, 0.15);
      set(this.engF.frequency, 55 + rpm * 240);
      set(this.engG.gain, (0.10 + rpm * 0.24) * inside * em);
      set(this.core.frequency, 36 + rpm * 62 + ab * 14, 0.12);
      set(this.coreG.gain, (0.05 + rpm * 0.16 + ab * 0.10) * inside * em, 0.12);
      set(this.whine.frequency, 1700 + rpm * 2700);
      set(this.whineF.frequency, 1700 + rpm * 2700);
      set(this.whineG.gain, rpm * rpm * 0.016 * inside * em);
      set(this.abG.gain, ab * 0.58 * inside * em, 0.10);
      set(this.crackG.gain, ab * ab * 0.10 * inside * em, 0.06);
      set(this.crackF.frequency, 1900 + ab * 1300, 0.1);
      set(this.lzG.gain, s.beam === 1 ? 0.08 : 0, 0.03);
      set(this.brG.gain, s.beam === 2 ? 0.6 : 0, 0.06);
      set(this.abF.frequency, 170 + ab * 240);
      const q = Math.min(Math.max(s.qbar || 0, 0) / 40000, 1.5);
      const spd = Math.min(Math.max(s.speed || 0, 0) / 320, 1.4);
      set(this.windF.frequency, 380 + q * 1500 + spd * 500);
      set(this.windG.gain, (q * 0.10 + spd * spd * 0.035) * (s.cockpit ? 0.65 : 1));
      // 抖振：高 G 時浮現，提醒玩家接近氣流分離
      const buffet = Math.max(0, Math.min(1, ((s.nz || 1) - 4.5) / 4));
      set(this.bufG.gain, buffet * buffet * 0.22 * (0.4 + q * 0.6), 0.05);
      set(this.bufF.frequency, 130 + buffet * 160, 0.05);
      set(this.gunG.gain, s.gun ? 0.36 : 0, 0.015);
      set(this.gunOsc.frequency, s.gun ? 92 : 70, 0.03);
      set(this.ufoG.gain, (s.ufo || 0) * 0.06, 0.2);
      set(this.ufoOsc.frequency, 180 + (s.ufo || 0) * 120, 0.3);
      // 尋標頭音調：搜尋（低沉嗡嗡）/ 追蹤 / 鎖定（尖銳），音量壓低不刺耳
      if (s.seeker === 'lock') { set(this.tone.frequency, 1450); set(this.toneG.gain, 0.045); this.lfo.frequency.setTargetAtTime(0.1, t, 0.05); }
      else if (s.seeker === 'track') { set(this.tone.frequency, 700); set(this.toneG.gain, 0.04); this.lfo.frequency.setTargetAtTime(14, t, 0.05); }
      else if (s.seeker === 'search') { set(this.tone.frequency, 420); set(this.toneG.gain, 0.028); this.lfo.frequency.setTargetAtTime(22, t, 0.05); }
      else set(this.toneG.gain, 0);
      // 警告分級：飛彈越近交替越快；拉起警告較慢較低
      if (s.missileWarn) {
        // 末段（該急轉、投放反制了）：更快、更尖、稍微大聲
        const rate = s.warnHot ? 15 : s.warnDist > 9000 ? 5 : s.warnDist > 4500 ? 7 : 10;
        const on = Math.floor(t * rate) % 2 === 0;
        set(this.warnOsc.frequency, on ? (s.warnHot ? 1560 : 1250) : 880, 0.005);
        set(this.warnG.gain, s.warnHot ? 0.05 : 0.038, 0.008);
      } else if (s.pullUp) {
        set(this.warnOsc.frequency, 620, 0.01);
        set(this.warnG.gain, Math.floor(t * 3.2) % 2 ? 0.04 : 0, 0.005);
      } else set(this.warnG.gain, 0, 0.03);
    }

    // 空間化輸出：方位 panning（有 listener 方向時）
    _out(node) {
      const sp = this._sp;
      if (sp && sp.pan && this.ctx.createStereoPanner) {
        const pn = this.ctx.createStereoPanner(); pn.pan.value = Math.max(-0.85, Math.min(0.85, sp.pan));
        node.connect(pn); pn.connect(this.master);
      } else node.connect(this.master);
    }
    _burst(dur, freq, gain, type = 'noise', delay = 0, q = 1) {
      const c = this.ctx; if (!c || gain <= 0.0005) return null;
      if (this.voices >= this.maxVoices && gain < 0.35) return null;   // 同時發聲上限，保住大聲效
      const t0 = c.currentTime + delay;
      // 空氣吸收：距離越遠高頻衰減越多（遠處爆炸只剩低頻隆隆）
      const dist = this._sp ? this._sp.dist : 0;
      const air = Math.exp(-dist / 3800);
      const g = c.createGain(); g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(gain, t0 + Math.min(0.012, dur * 0.2));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = Math.max(60, freq * (0.25 + 0.75 * air)); f.Q.value = q;
      let src;
      if (type === 'noise') { src = c.createBufferSource(); src.buffer = Math.random() < 0.5 ? this.white : this.brown; src.loop = true; }
      else { src = c.createOscillator(); src.type = type; src.frequency.value = freq; }
      src.connect(f); f.connect(g); this._out(g);
      this.voices++;
      src.onended = () => { this.voices = Math.max(0, this.voices - 1); };
      src.start(t0); src.stop(t0 + dur + 0.05);
      return { src, f, g, t0 };
    }
    _beep(freq, dur, gain = 0.08, delay = 0, type = 'square') {
      const c = this.ctx; if (!c) return;
      const t0 = c.currentTime + delay;
      const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
      const g = c.createGain();
      // 短 attack/release 包絡，避免開關瞬間的 click
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(gain, t0 + 0.006);
      g.gain.setValueAtTime(gain, Math.max(t0 + 0.006, t0 + dur - 0.012));
      g.gain.linearRampToValueAtTime(0, t0 + dur);
      o.connect(g); this._out(g); o.start(t0); o.stop(t0 + dur + 0.02);
    }

    // 會滑音的單音：pts = [[秒, 頻率]…]；o：{ f 帶通中心, f2 結束中心, q, vib [Hz, 深度] }
    _tone(pts, dur, gain, type = 'sine', delay = 0, o = {}) {
      const c = this.ctx; if (!c || gain <= 0.0004) return;
      const t0 = c.currentTime + delay, os = c.createOscillator(), g = c.createGain(); os.type = type;
      os.frequency.setValueAtTime(pts[0][1], t0); for (const [t, f] of pts.slice(1)) os.frequency.linearRampToValueAtTime(f, t0 + t);
      const at = Math.min(o.at || 0.02, dur * 0.3); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + at); g.gain.setValueAtTime(gain, t0 + dur * 0.55); g.gain.linearRampToValueAtTime(0, t0 + dur);
      if (o.vib) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = o.vib[0]; lg.gain.value = o.vib[1]; l.connect(lg); lg.connect(os.frequency); l.start(t0); l.stop(t0 + dur + 0.05); }
      let n = os; if (o.f) { const b = c.createBiquadFilter(); b.type = 'bandpass'; b.Q.value = o.q || 3; b.frequency.setValueAtTime(o.f, t0); if (o.f2) b.frequency.linearRampToValueAtTime(o.f2, t0 + dur); os.connect(b); n = b; }
      n.connect(g); this._out(g); os.start(t0); os.stop(t0 + dur + 0.05);
    }

    play(name, opts = {}, listener) {
      if (!this.ctx || this.muted) return;
      let dist = 0, pan = 0;
      const lp = listener && listener.pos ? listener.pos : listener;
      if (opts.pos && lp) {
        dist = opts.pos.dist(lp);
        if (listener.q && dist > 1) {
          const r = listener.q.right();
          pan = ((opts.pos.x - lp.x) * r.x + (opts.pos.y - lp.y) * r.y + (opts.pos.z - lp.z) * r.z) / dist;
        }
      }
      this._sp = { dist, pan };
      const att = 1 / (1 + dist / 600);
      const delay = Math.min(dist / 343, 4);
      switch (name) {
        case 'launch': {
          if (opts.rocket) {   // 火箭連發：短促的嘶一聲
            const b = this._burst(0.55, opts.own ? 3000 : 1500, (opts.own ? 0.32 : 0.22) * att, 'noise', delay);
            if (b) b.f.frequency.exponentialRampToValueAtTime(500, b.t0 + 0.5);
            break;
          }
          // 彈射 pop + 馬達點火 whoosh 兩層
          this._burst(0.12, 3200, (opts.own ? 0.30 : 0.18) * att, 'noise', delay);
          const b = this._burst(opts.own ? 1.6 : 2.2, opts.own ? 2500 : 1200, (opts.own ? 0.55 : 0.42) * att, 'noise', delay + 0.05);
          if (b) b.f.frequency.exponentialRampToValueAtTime(300, b.t0 + 1.5);
          const r = this._burst(1.1, 130, 0.28 * att, 'sine', delay + 0.05);
          if (r) r.src.frequency.exponentialRampToValueAtTime(55, r.t0 + 1.0);
          break;
        }
        case 'boom': {
          // 分層：起爆裂聲 → 火球隆隆 → 次低頻衝擊 → 碎片餘響（遠處只剩低頻）
          const sz = opts.size || 1;
          this._burst(0.22, 2600, 0.38 * att, 'noise', delay);
          this._burst(1.8 * sz + 0.5, 170 + 190 / sz, Math.min(0.95, 0.72 * sz * att + 0.04), 'noise', delay, 2);
          const sub = this._burst(1.3 * sz + 0.4, 88, Math.min(0.7, 0.5 * sz * att), 'sine', delay);
          if (sub) sub.src.frequency.exponentialRampToValueAtTime(34, sub.t0 + 1.1 * sz);
          this._burst(0.9, 900, 0.10 * att, 'noise', delay + 0.28);
          break;
        }
        case 'hit': this._burst(0.05, 3000, 0.15); break;
        case 'flak': this._burst(0.07, 2400, 0.22 * att, 'noise', delay); this._burst(0.28, 320, 0.30 * att, 'noise', delay, 2); break;
        case 'roar': {
          const a2 = 1 / (1 + dist / 2500);
          const b = this._burst(2.6, 380, 0.9 * a2, 'noise', delay, 5);
          if (b) b.f.frequency.exponentialRampToValueAtTime(110, b.t0 + 2.4);
          const o = this._burst(2.2, 75, 0.55 * a2, 'sawtooth', delay);
          if (o) o.src.frequency.exponentialRampToValueAtTime(42, o.t0 + 2.0);
          break;
        }
        case 'screech': {
          // 鷹嘯：高頻鋸齒波往下滑 + 沙啞噪音
          const a2 = 1 / (1 + dist / 3000);
          const o = this._burst(1.5, 2600, 0.32 * a2, 'sawtooth', delay);
          if (o) { o.src.frequency.setValueAtTime(2300, o.t0); o.src.frequency.exponentialRampToValueAtTime(1500, o.t0 + 0.25); o.src.frequency.exponentialRampToValueAtTime(900, o.t0 + 1.4); }
          const n = this._burst(1.3, 3200, 0.3 * a2, 'noise', delay, 4);
          if (n) n.f.frequency.exponentialRampToValueAtTime(1400, n.t0 + 1.2);
          break;
        }
        case 'firebreath': {
          // 冥火吐息：低沉的轟鳴 + 嘶嘶噪音
          const a2 = 1 / (1 + dist / 2500);
          const n = this._burst(3.4, 900, 0.55 * a2, 'noise', delay, 1);
          if (n) { n.f.frequency.setValueAtTime(400, n.t0); n.f.frequency.exponentialRampToValueAtTime(1500, n.t0 + 0.6); n.f.frequency.exponentialRampToValueAtTime(300, n.t0 + 3.3); }
          const o = this._burst(3.2, 55, 0.35 * a2, 'sawtooth', delay);
          if (o) o.src.frequency.exponentialRampToValueAtTime(38, o.t0 + 3.1);
          break;
        }
        case 'wingbeat': { const a2 = 1 / (1 + dist / 800); const b = this._burst(0.55, 220, 0.6 * a2, 'noise', delay, 2); if (b) b.f.frequency.exponentialRampToValueAtTime(70, b.t0 + 0.5); break; }
        case 'thud': { const a2 = 1 / (1 + dist / 2000); this._burst(0.7, 95, 0.95 * a2, 'noise', delay, 3); break; }
        case 'pickup': this._beep(880, 0.09, 0.06, 0, 'sine'); this._beep(1320, 0.09, 0.06, 0.09, 'sine'); this._beep(1760, 0.16, 0.06, 0.18, 'sine'); break;
        case 'birdstrike': this._burst(0.12, 1400, 0.6); this._burst(0.35, 380, 0.5); break;
        case 'hitme': this._burst(0.10, 2200, 0.34); this._burst(0.28, 260, 0.42, 'noise', 0, 2); this._burst(0.5, 110, 0.30, 'sine'); break;
        case 'cm': this._burst(0.06, 2800, 0.14); this._burst(0.16, 700, 0.10, 'noise', 0.02); break;
        case 'click': this._beep(2200, 0.02, 0.05); break;
        case 'switch': this._burst(0.018, 5200, 0.20); this._burst(0.030, 1300, 0.16, 'noise', 0.004); this._beep(1650, 0.018, 0.018, 0.002, 'triangle'); break;   // 儀表板按鍵：清脆的喀嗒聲
        case 'pedal': { const a2 = 1 / (1 + dist / 300); this._burst(0.07, 1400, 0.10 * a2, 'noise', delay, 2); this._burst(0.16, 260, 0.07 * a2, 'noise', delay, 2); break; }   // 腳踏鏈條輕響
        case 'lock': this._beep(1800, 0.06, 0.06); this._beep(1800, 0.06, 0.06, 0.1); break;
        case 'unlock': this._beep(700, 0.12, 0.05); break;
        case 'touchdown': this._burst(0.30, 2600, 0.20); this._burst(0.45, 180, 0.38, 'noise', 0, 2); break;
        case 'gear': this._burst(1.2, 400, 0.25); break;
        case 'splash': this._beep(1000, 0.08, 0.05, 0, 'sine'); this._beep(1300, 0.12, 0.05, 0.1, 'sine'); break;
        case 'launchWarn': for (let i = 0; i < 6; i++) this._beep(i % 2 ? 900 : 1400, 0.08, 0.07, i * 0.09); break;
        case 'bells': {
          // 雪橇鈴鐺：數個高頻正弦泛音快速衰減
          const c = this.ctx, n = 3 + Math.floor(Math.random() * 4);
          for (let i = 0; i < n; i++) {
            const t0 = c.currentTime + delay + i * (0.05 + Math.random() * 0.08);
            const f0 = 2200 + Math.random() * 1600;
            for (const [m, gm] of [[1, 1], [2.76, 0.4], [5.4, 0.2]]) {
              const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f0 * m;
              const g = c.createGain(); g.gain.setValueAtTime(0.0001, t0);
              g.gain.exponentialRampToValueAtTime(0.06 * gm * att + 0.0002, t0 + 0.005);
              g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
              o.connect(g); this._out(g); o.start(t0); o.stop(t0 + 0.4);
            }
          }
          break;
        }
        // ---- 彩蛋音效 ----
        case 'discover': [659, 784, 988, 1319].forEach((f, i) => { this._beep(f, 0.16, 0.055, i * 0.085, 'sine'); this._beep(f * 2, 0.10, 0.016, i * 0.085, 'sine'); }); break;
        case 'coins': for (let i = 0; i < 9; i++) this._beep(2100 + Math.random() * 1700, 0.07, 0.035, i * 0.055, 'triangle'); break;
        case 'quack': { const a2 = 0.5 / (1 + dist / 1500); for (const d of [0, 0.24]) this._tone([[0, 330], [0.05, 400], [0.17, 215]], 0.19, a2, 'sawtooth', delay + d, { f: 1050, f2: 620, q: 2.2 }); break; }
        case 'horn': { const a2 = 0.34 / (1 + dist / 4000); for (const d of [0, 1.7]) { this._tone([[0, 92], [1.2, 88]], 1.3, a2, 'sawtooth', delay + d, { f: 230, q: 1.2, at: 0.12 }); this._tone([[0, 138], [1.2, 133]], 1.3, a2 * 0.6, 'sawtooth', delay + d, { f: 320, q: 1.2, at: 0.12 }); } break; }
        case 'bell': { const a2 = 0.20 / (1 + dist / 2500); for (const d of [0, 1.5]) for (const [f, k] of [[220, 1], [277, 0.7], [440, 0.6], [655, 0.35]]) { const b = this._burst(2.6, f, a2 * k, 'sine', delay + d); if (b) b.f.frequency.value = 3000; } break; }
        case 'whale': { const a2 = 0.24 / (1 + dist / 3000); this._tone([[0, 160], [0.8, 310], [1.6, 240], [2.6, 90]], 2.7, a2, 'sine', delay, { vib: [5, 9], at: 0.4 }); this._tone([[0, 420], [0.7, 640], [1.2, 380]], 1.3, a2 * 0.5, 'sine', delay + 2.2, { vib: [6, 16], at: 0.3 }); break; }
        case 'whistle': { const a2 = 0.30 / (1 + dist / 2500); for (const [d, L] of [[0, 0.9], [1.05, 0.35], [1.5, 1.4]]) for (const [f, k] of [[523, 1], [659, 0.8], [784, 0.55]]) this._tone([[0, f * 0.94], [0.08, f], [L, f * 0.99]], L, a2 * k, 'triangle', delay + d, { at: 0.05, vib: [6, 3] }); break; }
        case 'oink': { const a2 = 0.42 / (1 + dist / 700); for (const d of [0, 0.22, 0.5]) this._tone([[0, 240], [0.05, 150], [0.14, 110]], 0.16, a2, 'sawtooth', delay + d, { f: 520, f2: 300, q: 3 }); break; }
        case 'dolphin': for (let i = 0; i < 3; i++) this._tone([[0, 1900], [0.09, 3300], [0.17, 2200]], 0.19, 0.05, 'sine', i * 0.26); break;
        case 'squeak': { const a2 = 0.12 / (1 + dist / 900); for (let i = 0; i < 4; i++) this._tone([[0, 820], [0.06, 1250], [0.12, 760]], 0.13, a2, 'square', delay + i * 0.16, { f: 1500, q: 2 }); break; }
        case 'moo': { const a2 = 0.40 / (1 + dist / 1200); this._tone([[0, 118], [0.35, 172], [1.1, 158], [1.5, 104]], 1.55, a2, 'sawtooth', delay, { f: 420, f2: 260, q: 1.8, at: 0.12, vib: [5.5, 4] }); break; }
        case 'meow': { const a2 = 0.55 / (1 + dist / 1800); this._tone([[0, 150], [0.22, 262], [0.7, 215], [1.25, 118]], 1.3, a2, 'sawtooth', delay, { f: 620, f2: 380, q: 2.4, at: 0.10, vib: [6, 7] }); break; }
        case 'purr': { const a2 = 0.5 / (1 + dist / 900); for (let i = 0; i < 26; i++) this._burst(0.05, i % 13 < 7 ? 130 : 105, a2 * (0.5 + 0.5 * Math.sin(i / 13 * Math.PI)), 'noise', delay + i * 0.052, 2); break; }
        case 'yeti': { const a2 = 0.5 / (1 + dist / 1200); this._tone([[0, 110], [0.3, 190], [0.8, 85]], 0.95, a2, 'sawtooth', delay, { f: 380, f2: 240, q: 1.5, vib: [22, 16] }); break; }
        case 'robot': { const a2 = 0.30 / (1 + dist / 1500); this._tone([[0, 40], [1.8, 170]], 1.9, a2, 'sawtooth', delay, { f: 300, q: 1.2, at: 0.3 }); [523, 392, 659, 784].forEach((f, i) => this._beep(f, 0.12, 0.05, delay + 1.9 + i * 0.15)); break; }
        case 'stone': { const a2 = 0.6 / (1 + dist / 900); for (let i = 0; i < 5; i++) this._burst(0.5, 190, a2, 'noise', delay + i * 0.28, 4); break; }
        case 'slurp': { const b = this._burst(0.8, 900, 0.30, 'noise', 0, 9); if (b) { b.f.type = 'bandpass'; b.f.frequency.linearRampToValueAtTime(2300, b.t0 + 0.75); } this._beep(300, 0.05, 0.05, 0.85, 'sine'); this._beep(420, 0.05, 0.05, 0.95, 'sine'); break; }
        case 'cheer': { const a2 = 0.42 / (1 + dist / 1600); for (let i = 0; i < 3; i++) { const b = this._burst(2.4, 1500, a2 * 0.55, 'noise', delay + i * 0.22, 1.6); if (b) { b.f.type = 'bandpass'; b.f.frequency.value = 900 + i * 520; } } for (let i = 0; i < 6; i++) this._tone([[0, 520 + i * 90], [0.35, 860 + i * 60], [0.8, 560 + i * 50]], 0.85, a2 * 0.09, 'sawtooth', delay + Math.random() * 0.9, { f: 1300, q: 1.4, at: 0.1 }); break; }
        case 'scream': { const a2 = 0.10 / (1 + dist / 500); for (let i = 0; i < 4; i++) this._tone([[0, 700 + i * 120], [0.25, 1250 + i * 90], [0.9, 760]], 0.95, a2, 'sawtooth', delay + i * 0.09, { f: 1700, q: 1.6, vib: [7, 30] }); break; }
        case 'firework': { const a2 = 1 / (1 + dist / 2600); this._burst(0.10, 2400, 0.55 * a2, 'noise', delay); this._burst(1.0, 150, 0.75 * a2, 'noise', delay, 2); for (let i = 0; i < 9; i++) this._burst(0.05, 4200, 0.10 * a2, 'noise', delay + 0.35 + Math.random() * 0.9); break; }
        case 'rocket': { const a2 = 1 / (1 + dist / 6000); for (let i = 0; i < 9; i++) { this._burst(2.8, 260, 0.85 * a2 * (1 - i * 0.075), 'noise', delay + i * 1.6, 2); this._burst(2.6, 60, 0.42 * a2 * (1 - i * 0.075), 'sine', delay + i * 1.6); } for (let i = 0; i < 40; i++) this._burst(0.09, 900, 0.32 * a2 * Math.random(), 'noise', delay + 0.5 + Math.random() * 11, 3); break; }
        case 'splash2': { const a2 = 0.8 / (1 + dist / 900); this._burst(1.6, 900, a2, 'noise', delay); this._burst(0.9, 160, a2 * 0.8, 'noise', delay, 2); break; }
        case 'hoho': this.speak('Ho! Ho! Ho!', 10, 0.3, 0.75); break;
        case 'glitch': {
          this._burst(0.6, 6000, 0.25);
          for (let i = 0; i < 8; i++) this._beep(300 + Math.random() * 2500, 0.04, 0.04, i * 0.07, 'square');
          break;
        }
        case 'whoosh': { const b = this._burst(1.2, 3000, 0.4 * att, 'noise', delay); if (b) b.f.frequency.exponentialRampToValueAtTime(400, b.t0 + 1); break; }
        case 'rwrNew': this._beep(1800, 0.05, 0.04); this._beep(1800, 0.05, 0.04, 0.08); this._beep(1800, 0.05, 0.04, 0.16); break;
      }
    }

    // 語音警告（若瀏覽器支援）
    speak(text, minGap = 4, pitch = 0.9, rate = 1.15) {
      try {
        const now = performance.now() / 1000;
        if (this.muted || (this.lastSpeak[text] && now - this.lastSpeak[text] < minGap)) return;
        this.lastSpeak[text] = now;
        if (!window.speechSynthesis) return;
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'en-US'; u.rate = rate; u.pitch = pitch; u.volume = Math.min(1, this.vol);
        window.speechSynthesis.speak(u);
      } catch (e) { /* 忽略 */ }
    }
  }

  FL.Audio = Audio;
})(window.FL);
