'use strict';
/* 程序化音效（WebAudio，無需音檔） */
(function (FL) {
  class Audio {
    constructor() { this.ctx = null; this.vol = 0.8; this.muted = false; this.lastSpeak = {}; }

    init() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC(); } catch (e) { return; }
      const c = this.ctx;
      this.master = c.createGain(); this.master.gain.value = this.vol;
      const comp = c.createDynamicsCompressor();
      this.master.connect(comp); comp.connect(c.destination);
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
      loop(this.brown).connect(this.engF); this.engF.connect(this.engG); this.engG.connect(this.master);
      // 渦輪尖嘯
      this.whine = c.createOscillator(); this.whine.type = 'sawtooth';
      this.whineF = c.createBiquadFilter(); this.whineF.type = 'bandpass'; this.whineF.Q.value = 6;
      this.whineG = c.createGain(); this.whineG.gain.value = 0;
      this.whine.connect(this.whineF); this.whineF.connect(this.whineG); this.whineG.connect(this.master); this.whine.start();
      // 後燃器
      this.abF = c.createBiquadFilter(); this.abF.type = 'lowpass'; this.abF.frequency.value = 260;
      this.abG = c.createGain(); this.abG.gain.value = 0;
      loop(this.brown).connect(this.abF); this.abF.connect(this.abG); this.abG.connect(this.master);
      // 風切
      this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.Q.value = 0.5;
      this.windG = c.createGain(); this.windG.gain.value = 0;
      loop(this.white).connect(this.windF); this.windF.connect(this.windG); this.windG.connect(this.master);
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

    // 每幀更新連續音
    update(s) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime, set = (p, v, tc = 0.08) => p.setTargetAtTime(v, t, tc);
      if (!s || !s.active) {
        for (const g of [this.engG, this.whineG, this.abG, this.windG, this.gunG, this.toneG, this.warnG, this.ufoG, this.lzG, this.brG]) set(g.gain, 0, 0.2);
        return;
      }
      const inside = s.cockpit ? 0.55 : 1, em = s.engMul === undefined ? 1 : s.engMul;   // engMul：飛龍、巨鷹等沒有引擎聲
      set(this.engF.frequency, 60 + s.rpm * 220);
      set(this.engG.gain, (0.12 + s.rpm * 0.28) * inside * em);
      set(this.whine.frequency, 1800 + s.rpm * 2600);
      set(this.whineF.frequency, 1800 + s.rpm * 2600);
      set(this.whineG.gain, s.rpm * 0.018 * inside * em);
      set(this.abG.gain, s.ab * 0.9 * inside * em);
      set(this.lzG.gain, s.beam === 1 ? 0.09 : 0, 0.03);
      set(this.brG.gain, s.beam === 2 ? 0.75 : 0, 0.06);
      set(this.abF.frequency, 180 + s.ab * 200);
      const q = Math.min(s.qbar / 40000, 1.5);
      set(this.windF.frequency, 400 + q * 1800);
      set(this.windG.gain, q * 0.13 * (s.cockpit ? 0.6 : 1));
      set(this.gunG.gain, s.gun ? 0.55 : 0, 0.02);
      set(this.ufoG.gain, (s.ufo || 0) * 0.07, 0.2);
      set(this.ufoOsc.frequency, 180 + (s.ufo || 0) * 120, 0.3);
      // 尋標頭音調：搜尋（低沉嗡嗡）/ 追蹤 / 鎖定（尖銳）
      if (s.seeker === 'lock') { set(this.tone.frequency, 1450); set(this.toneG.gain, 0.06); this.lfo.frequency.setTargetAtTime(0.1, t, 0.05); }
      else if (s.seeker === 'track') { set(this.tone.frequency, 700); set(this.toneG.gain, 0.05); this.lfo.frequency.setTargetAtTime(14, t, 0.05); }
      else if (s.seeker === 'search') { set(this.tone.frequency, 420); set(this.toneG.gain, 0.035); this.lfo.frequency.setTargetAtTime(22, t, 0.05); }
      else set(this.toneG.gain, 0);
      // 飛彈警告：快速交替
      if (s.missileWarn) {
        const on = Math.floor(t * 8) % 2 === 0;
        set(this.warnOsc.frequency, on ? 1300 : 900, 0.005);
        set(this.warnG.gain, 0.05, 0.01);
      } else if (s.pullUp) {
        set(this.warnOsc.frequency, 600, 0.01);
        set(this.warnG.gain, Math.floor(t * 4) % 2 ? 0.05 : 0, 0.005);
      } else set(this.warnG.gain, 0, 0.03);
    }

    _burst(dur, freq, gain, type = 'noise', delay = 0, q = 1) {
      const c = this.ctx; if (!c) return;
      const t0 = c.currentTime + delay;
      const g = c.createGain(); g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(gain, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq; f.Q.value = q;
      let src;
      if (type === 'noise') { src = c.createBufferSource(); src.buffer = Math.random() < 0.5 ? this.white : this.brown; }
      else { src = c.createOscillator(); src.type = type; src.frequency.value = freq; }
      src.connect(f); f.connect(g); g.connect(this.master);
      src.start(t0); src.stop(t0 + dur + 0.05);
      return { src, f, g, t0 };
    }
    _beep(freq, dur, gain = 0.08, delay = 0, type = 'square') {
      const c = this.ctx; if (!c) return;
      const t0 = c.currentTime + delay;
      const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
      const g = c.createGain(); g.gain.setValueAtTime(gain, t0); g.gain.setValueAtTime(0, t0 + dur);
      o.connect(g); g.connect(this.master); o.start(t0); o.stop(t0 + dur + 0.02);
    }

    play(name, opts = {}, listener) {
      if (!this.ctx || this.muted) return;
      let dist = 0;
      if (opts.pos && listener) dist = opts.pos.dist(listener);
      const att = 1 / (1 + dist / 600);
      const delay = Math.min(dist / 343, 4);
      switch (name) {
        case 'launch': {
          const b = this._burst(opts.own ? 1.6 : 2.2, opts.own ? 2500 : 1200, (opts.own ? 0.7 : 0.5) * att, 'noise', delay);
          if (b) b.f.frequency.exponentialRampToValueAtTime(300, b.t0 + 1.5);
          break;
        }
        case 'boom': {
          const sz = opts.size || 1;
          this._burst(1.8 * sz + 0.5, 180 + 200 / sz, Math.min(1.2, 0.9 * sz * att + 0.05), 'noise', delay, 2);
          this._burst(0.4, 1800, 0.4 * att, 'noise', delay);
          break;
        }
        case 'hit': this._burst(0.05, 3000, 0.15); break;
        case 'flak': this._burst(0.09, 700, 0.3 * att, 'noise', delay); break;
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
        case 'hitme': this._burst(0.12, 1500, 0.5); this._burst(0.2, 300, 0.4); break;
        case 'cm': this._burst(0.08, 2000, 0.2); break;
        case 'click': this._beep(2200, 0.02, 0.05); break;
        case 'lock': this._beep(1800, 0.06, 0.06); this._beep(1800, 0.06, 0.06, 0.1); break;
        case 'unlock': this._beep(700, 0.12, 0.05); break;
        case 'touchdown': this._burst(0.35, 2500, 0.35); break;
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
              o.connect(g); g.connect(this.master); o.start(t0); o.stop(t0 + 0.4);
            }
          }
          break;
        }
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
