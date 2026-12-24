'use strict';
/*
 * 模型倉庫：延遲建模 + 三層細節（LOD）+ 顯存回收
 *  - 第一次用到某模型時，立即建最粗的一層（數毫秒），精細層交給背景執行緒，好了再換上
 *  - 不支援 Worker（例如直接開 file://）時改在主執行緒分批建模
 */
(function (FL) {
  // 需要在背景執行緒載入的檔案（建模程式都不依賴 DOM）
  const MODEL_FILES = ['js/core/math.js', 'js/core/noise.js', 'js/world/terrain.js', 'js/render/forge.js', 'js/render/hd_util.js', 'js/render/hd_air.js', 'js/render/hd_air2.js', 'js/render/hd_air3.js', 'js/render/hd_heavy.js', 'js/render/hd_ground.js', 'js/render/hd_sea.js', 'js/render/hd_base.js', 'js/render/hd_folk.js', 'js/render/hd_cockpit.js', 'js/render/hd_deck.js', 'js/render/hd_wood.js', 'js/render/hd_craft.js', 'js/render/hd_beast.js', 'js/render/hd_dragon.js', 'js/render/hd_sites.js', 'js/render/hd_eggs.js', 'js/render/hd_eggs2.js', 'js/render/hd_eggs3.js', 'js/render/hd_side.js'];

  class Depot {
    constructor(gl) {
      this.gl = gl; this.recs = new Map(); this.q = 1; this.t0 = 90; this.t1 = 24; this.cap = 120e6;
      this.bytes = 0; this.now = 0; this.pend = new Map(); this.queue = []; this.inflight = 0; this.nid = 1; this.up = [];
      this.worker = null; this.wState = 'none'; this.built = 0; this.ms = 0;
    }
    // 背景執行緒：先試同源檔案，被擋下就改用 Blob（把建模程式串成一份），再不行才回到主執行緒分批建
    startWorker(ver) {
      const base = new URL('.', document.baseURI).href, v = ver ? '?v=' + ver : '';
      const have = new Set([...document.scripts].map(s => (s.getAttribute('src') || '').split('?')[0])), files = MODEL_FILES.filter(f => have.has(f)).map(f => base + f + v);
      const boss = base + 'js/render/modelworker.js' + v, dead = () => { this.wState = 'dead'; };
      const viaBlob = () => {
        if (typeof fetch !== 'function' || typeof Blob !== 'function') { dead(); return; }
        this.wState = 'boot';
        Promise.all(files.concat(boss).map(u => fetch(u).then(r => (r.ok ? r.text() : Promise.reject(new Error(u)))))).then(L => {
          const main = L.pop(), k = main.indexOf('self.onmessage'), url = URL.createObjectURL(new Blob([main.slice(0, k), L.join('\n;\n'), '\n;\n', main.slice(k)], { type: 'text/javascript' }));
          this._spawn(url, [], dead);
        }).catch(dead);
      };
      try { this._spawn(boss, files, viaBlob); } catch (e) { viaBlob(); }
    }
    _spawn(url, files, onFail) {
      let w; try { w = new Worker(url); } catch (e) { onFail(); return; }
      this.wState = 'boot';
      let over = false;
      const fail = () => { if (over) return; over = true; try { w.terminate(); } catch (e) { /* 忽略 */ } this.worker = null; this.inflight = 0; for (const j of this.pend.values()) this.queue.unshift(j); this.pend.clear(); this.wState = 'dead'; onFail(); };
      w.onerror = (e) => { if (e.preventDefault) e.preventDefault(); fail(); };
      w.onmessage = (e) => {
        const d = e.data;
        if (d.ready) { this.wState = 'ok'; this.pump(); return; }
        if (d.fail) { fail(); return; }
        this.inflight--;
        const j = this.pend.get(d.id); this.pend.delete(d.id);
        if (j) { if (d.m) this.up.push([j, d.m]); else { j.rec.wait[j.lod] = 0; if (d.err) console.error('建模失敗', j.rec.name, d.err); } }
        this.pump();
      };
      w.postMessage({ urls: files });
      this.worker = w;
      setTimeout(() => { if (!over && this.worker === w && this.wState === 'boot') fail(); }, 15000);
    }
    // 依畫質調整：細節倍率、LOD 門檻（投影半徑像素）、顯存上限
    tune(q, t0, t1, cap) { this.t0 = t0; this.t1 = t1; this.cap = cap; if (q !== this.q) { this.q = q; for (const r of this.recs.values()) r.stale = [1, 1, 1]; } }

    rec(name) {
      let r = this.recs.get(name);
      if (r) return r;
      if (!FL.forge.MODELS[name]) return null;
      r = { name, lods: [null, null, null], wait: [0, 0, 0], stale: [0, 0, 0], r: 0, bb: null };
      this.recs.set(name, r);
      this.buildNow(r, 2);
      return r;
    }
    buildNow(r, lod) {
      const t = performance.now(), m = FL.forge.build(r.name, lod, this.q);
      this.ms += performance.now() - t; this.built++;
      if (m) this.upload(r, lod, m);
    }
    upload(r, lod, m) {
      const gl = this.gl, old = r.lods[lod];
      if (old) this.free(r, lod);
      const vb = gl.createBuffer(), ib = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, m.vb, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.ib, gl.STATIC_DRAW);
      const big = m.ib.BYTES_PER_ELEMENT === 4, by = m.vb.byteLength + m.ib.byteLength;
      r.lods[lod] = { vb, ib, nI: m.nI, nG: m.nG, us: m.us, type: big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, isz: big ? 4 : 2, bytes: by, used: this.now, lod };
      r.stale[lod] = 0; r.wait[lod] = 0; r.r = Math.max(r.r, m.r); if (!r.bb || lod === 0) r.bb = m.bb;
      this.bytes += by;
    }
    free(r, lod) { const g = r.lods[lod], gl = this.gl; if (!g) return; gl.deleteBuffer(g.vb); gl.deleteBuffer(g.ib); this.bytes -= g.bytes; r.lods[lod] = null; }

    request(r, lod, pri) {
      if (r.wait[lod]) { r.wait[lod] = Math.max(r.wait[lod], pri || 1); return; }
      r.wait[lod] = pri || 1;
      this.queue.push({ rec: r, lod });
      this.pump();
    }
    pump() {
      if (this.wState !== 'ok') return;
      while (this.inflight < 2 && this.queue.length) {
        const j = this.next(), id = this.nid++;
        this.pend.set(id, j); this.inflight++;
        const M = FL.forge.MODELS[j.rec.name]; this.worker.postMessage({ id, name: j.rec.name, lod: j.lod, q: this.q, base: M && M.base, arg: M && M.arg });
      }
    }
    next() { let b = 0; for (let i = 1; i < this.queue.length; i++) if (this.queue[i].rec.wait[this.queue[i].lod] > this.queue[b].rec.wait[this.queue[b].lod]) b = i; return this.queue.splice(b, 1)[0]; }

    // 依投影半徑（像素）挑選細節層；缺的先用現有的頂著
    pick(r, px) {
      const want = px > this.t0 ? 0 : px > this.t1 ? 1 : 2;
      let g = r.lods[want];
      if (!g || r.stale[want]) this.request(r, want, px);
      if (!g) for (const k of want === 0 ? [1, 2] : want === 1 ? [0, 2] : [1, 0]) if (r.lods[k]) { g = r.lods[k]; break; }
      if (!g) { this.buildNow(r, 2); g = r.lods[2]; }
      if (g) g.used = this.now;
      return g;
    }
    // 每幀：上傳背景完成的模型；沒有背景執行緒時在這裡分批建模
    tick(now, budget = 4) {
      this.now = now;
      for (let n = 0; this.up.length && n < 3; n++) { const [j, m] = this.up.shift(); if (!j.rec.gone) this.upload(j.rec, j.lod, m); }
      if (this.wState !== 'ok' && this.wState !== 'boot' && this.queue.length) {
        const t = performance.now();
        do { const j = this.next(); this.buildNow(j.rec, j.lod); } while (this.queue.length && performance.now() - t < budget);
      }
      if (this.bytes > this.cap) {
        const L = [];
        for (const r of this.recs.values()) for (const k of [0, 1]) if (r.lods[k] && now - r.lods[k].used > 12) L.push([r, k, r.lods[k].used]);
        L.sort((a, b) => a[2] - b[2]);
        for (const [r, k] of L) { if (this.bytes < this.cap * 0.8) break; this.free(r, k); }
      }
    }
    // 丟掉不再用的動態模型（版面改變時）
    drop(name) { const r = this.recs.get(name); if (!r) return; r.gone = true; for (const k of [0, 1, 2]) this.free(r, k); this.recs.delete(name); this.queue = this.queue.filter(j => j.rec !== r); delete FL.forge.MODELS[name]; }
    // 預先建好（選單 / 載入畫面時）
    preload(names, lod, pri = 0.5) { for (const n of names) { const r = this.recs.get(n) || (lod === 2 ? null : this.rec(n)); if (r) { if (!r.lods[lod]) this.request(r, lod, pri); } else if (FL.forge.MODELS[n]) { const q = { name: n, lods: [null, null, null], wait: [0, 0, 0], stale: [0, 0, 0], r: 0, bb: null }; this.recs.set(n, q); this.request(q, 2, pri); } } }
    ready(names, lod) { return names.every(n => { const r = this.recs.get(n); return r && r.lods[lod]; }); }
  }
  FL.Depot = Depot;
  FL.MODEL_FILES = MODEL_FILES;
})(window.FL);
