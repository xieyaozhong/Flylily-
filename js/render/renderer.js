'use strict';
/* 渲染器：相機相對座標渲染（避免遠距離抖動） */
(function (FL) {
  const { Vec3, Quat, Mat4 } = FL;
  const G = () => FL.gl;

  const QUALITY = {
    // model: [細節倍率, LOD0 門檻 px, LOD1 門檻 px, 模型顯存上限]；shadow: 每層陰影貼圖邊長（0 = 不畫）
    low: { viewR: 32000, dpr: 1.0, clouds: 1, maxLod: 64, lodScale: 0.6, particles: 1200, cache: 600, lowShader: true, model: [0.6, 130, 34, 36e6], shadow: 0 },
    med: { viewR: 56000, dpr: 1.5, clouds: 2, maxLod: 64, lodScale: 1.0, particles: 3000, cache: 1400, model: [0.85, 110, 28, 90e6], shadow: 1024 },
    high: { viewR: 80000, dpr: 2.0, clouds: 4, maxLod: 128, lodScale: 1.3, particles: 5000, cache: 1800, model: [1, 90, 24, 180e6], shadow: 2048 }
  };

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = G().createContext(canvas);
      if (!gl) throw new Error('WebGL not available');
      this.gl = gl;
      const S = FL.shaders;
      this.p = {
        sky: G().program(gl, S.SKY_VS, S.SKY_FS, 'sky'),
        glow: G().program(gl, S.OBJ_VS, S.GLOW_FS, 'glow'),
        part: G().program(gl, S.PART_VS, S.PART_FS, 'part'),
        cloud: G().program(gl, S.CLOUD_VS, S.CLOUD_FS, 'cloud')
      };
      this.fsTri = G().buffer(gl, new Float32Array([-1, -1, 3, -1, -1, 3]));
      this.quad = G().buffer(gl, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]));
      const nt = FL.terrain.noiseTexture();
      this.noiseTex = G().texture(gl, nt.size, nt.size, nt.data);
      this.depot = new FL.Depot(gl);
      this.meshes = new Map();      // 舊格式網格（相容用）
      this.woods = FL.Woods ? new FL.Woods(this) : null; this.wdOn = false;
      this.q3 = []; this.glows = []; this.open = false;
      this.shOn = false; this.shM = [Mat4.create(), Mat4.create()]; this.shP = [0, 0, 0, 0];
      this.chunks = new Map();      // key "ci,cj,N" -> chunk GPU data
      this.bounds = new Map();      // key "ci,cj" -> {minY,maxY}
      this.proj = Mat4.create(); this.view = Mat4.create(); this.viewProj = Mat4.create();
      this.invViewProj = Mat4.create();
      this.cam = { pos: new Vec3(), q: new Quat(), fov: 60 * FL.DEG, near: 1.5, far: 200000 };
      this.time = 0;
      this.stats = { chunks: 0, tris: 0, built: 0, objs: 0, otris: 0 };
      // 粒子緩衝
      const maxP = 16000;
      this.maxParticles = maxP;
      const idx = new Uint16Array(maxP * 6);
      for (let i = 0; i < maxP; i++) {
        idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
      }
      this.partIdx = G().buffer(gl, idx, gl.ELEMENT_ARRAY_BUFFER);
      this.partBuf = gl.createBuffer();
      this.partData = new Float32Array(maxP * 4 * 10);
      this.dyn = 1;          // 動態解析度倍率（依幀率自動調整）
      this.lost = false;
      canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; if (this.onLost) this.onLost(); });
      this.setQuality('med');
      this.resize();
    }

    setQuality(name) {
      this.qName = name;
      this.q = QUALITY[name] || QUALITY.med;
      const m = this.q.model;
      this.depot.tune(m[0], m[1], m[2], m[3]);
      this._shadowTarget(this.q.shadow);
      this.resize();
    }

    // 地形 / 物件著色器依畫質與陰影開關編譯，用到才編
    prog(kind) {
      const low = !!this.q.lowShader, sh = !low && !!this.shTex, key = kind + (low ? 'L' : '') + (sh ? 'S' : '');
      if (!this.p[key]) {
        const gl = this.gl, S = FL.shaders, d = !!gl.ext.deriv;
        this.p[key] = kind === 'shdi' ? G().program(gl, S.SHD_VSI, S.SHD_FS, key) : kind === 'obji' ? G().program(gl, S.OBJ_VSI, S.objFS(d, low, sh), key) : kind === 'objil' ? G().program(gl, S.OBJ_VSI, S.objFS(d, true, false), key) : kind === 'terrain' ? G().program(gl, S.TERRAIN_VS, S.terrainFS(d, low, sh), key) : G().program(gl, S.OBJ_VS, S.objFS(d, low, sh, kind === 'glass', kind === 'objc'), key);
      }
      return this.p[key];
    }

    /* ---------- 陽光陰影貼圖（左半近層、右半遠層） ---------- */
    _shadowTarget(size) {
      const gl = this.gl;
      if (this.shSize === size) return;
      if (this.shTex) { gl.deleteTexture(this.shTex); gl.deleteRenderbuffer(this.shRb); gl.deleteFramebuffer(this.shFb); this.shTex = null; }
      this.shSize = size;
      if (!size || !gl.ext.depthTex) return;
      const W = size * 2, H = size, t = gl.createTexture(), rb = gl.createRenderbuffer(), fb = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT, W, H, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b);
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA4, W, H);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (!ok) { gl.deleteTexture(t); gl.deleteRenderbuffer(rb); gl.deleteFramebuffer(fb); return; }
      this.shTex = t; this.shRb = rb; this.shFb = fb;
      if (!this.p.shd) this.p.shd = G().program(gl, FL.shaders.SHD_VS, FL.shaders.SHD_FS, 'shd');
    }

    // 在所有 drawObject 之後、地形之前呼叫：focus 為陰影中心（世界座標），r0 / r1 為兩層半徑
    drawShadows(focus, r0, r1) {
      const gl = this.gl;
      this.shOn = false;
      if (!this.shTex || (this.dyn || 1) < 0.62) return;
      const L = this.weather.sunDir, X = new Vec3(L.z, 0, -L.x).normalize(), Y = cross(L, X).normalize(), S = this.shSize, cp = this.cam.pos;
      const p = this.p.shd;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shFb);
      gl.disable(gl.SCISSOR_TEST);
      gl.viewport(0, 0, S * 2, S);
      gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT);
      gl.useProgram(p.prog);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.6, 3.0);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
      const list = this.q3;
      for (let c = 0; c < 2; c++) {
        const r = c ? r1 : r0, tx = 2 * r / S, zr = r * (c ? 3 : 4) + 40;
        // 對齊紋素，避免移動時陰影邊緣抖動
        const wx = Math.round(focus.dot(X) / tx) * tx - cp.dot(X), wy = Math.round(focus.dot(Y) / tx) * tx - cp.dot(Y), wz = Vec3.sub(focus, cp).dot(L);
        const m = this.shM[c];
        m[0] = X.x / r; m[4] = X.y / r; m[8] = X.z / r; m[12] = -wx / r;
        m[1] = Y.x / r; m[5] = Y.y / r; m[9] = Y.z / r; m[13] = -wy / r;
        m[2] = -L.x / zr; m[6] = -L.y / zr; m[10] = -L.z / zr; m[14] = wz / zr;
        m[3] = m[7] = m[11] = 0; m[15] = 1;
        gl.viewport(c * S, 0, S, S); gl.enable(gl.SCISSOR_TEST); gl.scissor(c * S, 0, S, S);
        gl.uniformMatrix4fv(p.u.uShM, false, m);
        let last = null;
        for (const o of list) {
          if (o.shadow < 0.5 || !o.cast) continue;
          const R = o.rad, x = o.x * m[0] + o.y * m[4] + o.z * m[8] + m[12], y = o.x * m[1] + o.y * m[5] + o.z * m[9] + m[13];
          if (Math.abs(x) > 1 + R / r || Math.abs(y) > 1 + R / r || R < tx) continue;
          if (last !== o.g) { gl.bindBuffer(gl.ARRAY_BUFFER, o.g.vb); gl.enableVertexAttribArray(p.a.aPos); gl.vertexAttribPointer(p.a.aPos, 3, gl.FLOAT, false, 28, 0); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, o.g.ib); last = o.g; }
          gl.uniformMatrix4fv(p.u.uModel, false, o.m);
          gl.drawElements(gl.TRIANGLES, o.g.nI, o.g.type, 0);
        }
        if (this.wdOn && this.woods) { this.woods.shadow(m); gl.useProgram(p.prog); }
      }
      gl.disableVertexAttribArray(p.a.aPos);
      gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const v = this.vpPx; gl.viewport(v[0], v[1], v[2], v[3]);
      if (this.vp) { gl.enable(gl.SCISSOR_TEST); gl.scissor(v[0], v[1], v[2], v[3]); } else if (this.sc) { gl.enable(gl.SCISSOR_TEST); gl.scissor(...this.sc); }
      this.shP = [1, 1 / S, 1 / S, 1.6 * 2 * r0 / S];
      this.shOn = true;
    }
    // 森林大火的燒痕圖（fire.js 的 tex）：第一次整張上傳，之後只更新變動的格子
    _bindBurn(p) {
      const gl = this.gl;
      if (!p.u.uBurnMap) return;
      const F = FL.fire && FL.fire.active;
      if (!F || !F.tex) { gl.uniform4f(p.u.uBurnMap, 0, 0, 0, 0); if (p.u.uBurn) gl.uniform1i(p.u.uBurn, 0); return; }
      const N = FL.fire.N;
      gl.activeTexture(gl.TEXTURE2);
      if (!this.burnTex) {
        this.burnTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.burnTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        this.burnF = null;
      } else gl.bindTexture(gl.TEXTURE_2D, this.burnTex);
      if (this.burnF !== F || F.full) {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE_ALPHA, N, N, 0, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, F.tex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        this.burnF = F; F.full = false; F.dirty.length = 0;
      } else if (F.dirty.length) {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        const px = this._bpx || (this._bpx = new Uint8Array(2));
        for (const k of F.dirty) { px[0] = F.tex[k * 2]; px[1] = F.tex[k * 2 + 1]; gl.texSubImage2D(gl.TEXTURE_2D, 0, k % N, (k / N) | 0, 1, 1, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, px); }
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        F.dirty.length = 0;
      }
      gl.uniform1i(p.u.uBurn, 2);
      gl.uniform4f(p.u.uBurnMap, FL.fire.ORG, FL.fire.ORG, 1 / (N * FL.fire.CELL), 1);
      gl.activeTexture(gl.TEXTURE0);
    }
    _bindShadow(p) {
      const gl = this.gl;
      if (!p.u.uShP) return;
      gl.uniform4f(p.u.uShP, this.shOn ? 1 : 0, this.shP[1], this.shP[2], this.shP[3]);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.shTex); gl.uniform1i(p.u.uShTex, 1);
      gl.uniformMatrix4fv(p.u.uShM0, false, this.shM[0]); gl.uniformMatrix4fv(p.u.uShM1, false, this.shM[1]);
      gl.activeTexture(gl.TEXTURE0);
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, this.q ? this.q.dpr : 1.5) * (this.dyn || 1);
      const w = Math.floor(this.canvas.clientWidth * dpr), h = Math.floor(this.canvas.clientHeight * dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = Math.max(1, w); this.canvas.height = Math.max(1, h);
      }
    }

    // 舊格式（非索引、每頂點 10 個浮點數）轉成新格式；新模型一律由 forge 登錄、depot 建立
    addMesh(name, data) {
      const n = data.length / 10, mb = new FL.forge.Forge(1); mb.ao = false;
      for (let i = 0; i < n; i++) { const k = i * 10; mb.v(data[k], data[k + 1], data[k + 2], data[k + 3], data[k + 4], data[k + 5], [data[k + 6], data[k + 7], data[k + 8], data[k + 9]]); mb.I.push(i); }
      const r = { name, lods: [null, null, null], wait: [0, 0, 0], stale: [0, 0, 0], r: 0, bb: null, fixed: true };
      this.depot.upload(r, 2, mb.pack()); this.meshes.set(name, r);
    }
    _rec(name) { return this.meshes.get(name) || this.depot.rec(name); }
    // 測試 / 載入用：立即建好指定細節層
    ensure(name, lod = 0) { const r = this._rec(name); if (r && !r.fixed && !r.lods[lod]) this.depot.buildNow(r, lod); return r; }
    meshTris(name) { const r = this._rec(name); if (!r) return 0; const g = r.lods[0] || r.lods[1] || r.lods[2]; return (g.nI + g.nG) / 3; }

    /* ---------- 每幀開始 ---------- */
    // vp（選用）：只畫在畫面上的一個矩形（CSS 像素，左上為原點），用於瞄準鏡子畫面
    begin(cam, time, weather, vp) {
      const gl = this.gl;
      if (!vp) this.resize();
      this.cam = cam;
      this.time = time;
      this.weather = weather;
      this.vp = vp || null;
      let px = 0, py = 0, pw = this.canvas.width, ph = this.canvas.height;
      if (vp) {
        const kx = this.canvas.width / Math.max(1, this.canvas.clientWidth), ky = this.canvas.height / Math.max(1, this.canvas.clientHeight);
        px = Math.round(vp.x * kx); pw = Math.max(1, Math.round(vp.w * kx)); ph = Math.max(1, Math.round(vp.h * ky));
        py = this.canvas.height - Math.round(vp.y * ky) - ph;
      }
      const aspect = pw / ph;
      this.vpPx = [px, py, pw, ph];
      this.pxk = ph / (2 * Math.tan(cam.fov / 2));      // 1 公尺在 1 公尺外的像素數
      this.shOn = false;
      Mat4.perspective(this.proj, cam.fov, aspect, cam.near || 1.5, cam.far || this.q.viewR * 1.6);
      if (cam.shift) this.proj[9] = -cam.shift;        // 鏡頭平移：整個視野往上推（觸控版下半部留給儀表板）
      if (!vp) this.vpI = null;
      Mat4.viewRot(this.view, cam.q);
      Mat4.mul(this.viewProj, this.proj, this.view);
      // 天空用：反矩陣（只含旋轉 + 投影）
      this.invViewProj = invert(this.viewProj);
      this.planes = Mat4.frustumPlanes(this.viewProj);
      gl.viewport(px, py, pw, ph);
      this.sc = null;
      if (vp) { gl.enable(gl.SCISSOR_TEST); gl.scissor(px, py, pw, ph); }
      else if (cam.clipB > 0) { // 下方被儀表板蓋住的部分不畫：裁切像素，也把視錐的下平面往上收
        const c = Math.floor(ph * cam.clipB), k = 1 - 2 * cam.clipB, m = this.viewProj, a = m[1] + k * m[3], b = m[5] + k * m[7], d = m[9] + k * m[11], e = m[13] + k * m[15], l = Math.hypot(a, b, d);
        this.sc = [px, py + c, pw, ph - c]; gl.enable(gl.SCISSOR_TEST); gl.scissor(...this.sc); this.planes[2] = [a / l, b / l, d / l, e / l];
      } else gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0.6, 0.7, 0.8, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
    }

    // 子畫面結束：恢復整個畫面
    endInset() {
      const gl = this.gl;
      gl.disable(gl.SCISSOR_TEST);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      this.vp = null; this.fogFar = 0; this.fogMul = 1; this.lodMul = 1;
    }
    saveView() {
      return { proj: Float32Array.from(this.proj), view: Float32Array.from(this.view), viewProj: Float32Array.from(this.viewProj),
        invViewProj: this.invViewProj, planes: this.planes, cam: this.cam, vp: this.vp };
    }
    restoreView(s) {
      this.proj.set(s.proj); this.view.set(s.view); this.viewProj.set(s.viewProj);
      this.invViewProj = s.invViewProj; this.planes = s.planes; this.cam = s.cam; this.vp = s.vp;
    }

    _common(p) {
      const gl = this.gl, W = this.weather;
      gl.uniform3f(p.u.uSunDir, W.sunDir.x, W.sunDir.y, W.sunDir.z);
      gl.uniform1f(p.u.uCamY, this.cam.pos.y);
      if (p.u.uTod) { const T = W.tod || [0, 0]; gl.uniform2f(p.u.uTod, T[0], T[1]); }
      if (p.u.uLamp) {      // 夜間投光燈：只有天黑才亮
        const Lp = this.lamp, n = Lp ? (W.tod || [0, 0])[1] * Lp.k : 0, c = this.cam.pos;
        if (n > 0.01) gl.uniform4f(p.u.uLamp, Lp.x - c.x, Lp.y - c.y, Lp.z - c.z, n); else gl.uniform4f(p.u.uLamp, 0, 0, 0, 0);
      }
      gl.uniform1f(p.u.uFogFar, this.fogFar || this.q.viewR);
      gl.uniform1f(p.u.uFogDensity, (W.fogDensity || 0.00007) * (this.fogMul || 1));
      if (p.u.uViewProj) gl.uniformMatrix4fv(p.u.uViewProj, false, this.viewProj);
    }

    drawSky() {
      const gl = this.gl, p = this.p.sky;
      gl.useProgram(p.prog);
      this._common(p);
      gl.uniformMatrix4fv(p.u.uInvViewProj, false, this.invViewProj);
      gl.depthMask(false);
      G().bindAttribs(gl, p, this.fsTri, [['aPos', 2]]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      G().disableAttribs(gl, p);
      gl.depthMask(true);
    }

    /* ---------- 地形 ---------- */
    _aabbVisible(x0, y0, z0, x1, y1, z1) {
      for (const pl of this.planes) {
        const px = pl[0] > 0 ? x1 : x0, py = pl[1] > 0 ? y1 : y0, pz = pl[2] > 0 ? z1 : z0;
        if (pl[0] * px + pl[1] * py + pl[2] * pz + pl[3] < 0) return false;
      }
      return true;
    }

    _buildChunk(ci, cj, N) {
      const gl = this.gl;
      const c = FL.terrain.buildChunk(ci, cj, N);
      const n = c.pos.length / 3;
      const inter = new Float32Array(n * 7);
      for (let i = 0; i < n; i++) {
        inter[i * 7] = c.pos[i * 3]; inter[i * 7 + 1] = c.pos[i * 3 + 1]; inter[i * 7 + 2] = c.pos[i * 3 + 2];
        inter[i * 7 + 3] = c.nor[i * 3]; inter[i * 7 + 4] = c.nor[i * 3 + 1]; inter[i * 7 + 5] = c.nor[i * 3 + 2];
        inter[i * 7 + 6] = c.h[i];
      }
      const rec = {
        vbo: G().buffer(gl, inter), ibo: G().buffer(gl, c.idx, gl.ELEMENT_ARRAY_BUFFER),
        count: c.idx.length, x0: c.x0, z0: c.z0, N, ci, cj, used: 0
      };
      this.chunks.set(ci + ',' + cj + ',' + N, rec);
      const bk = ci + ',' + cj;
      const b = this.bounds.get(bk);
      if (!b) this.bounds.set(bk, { minY: c.minY, maxY: c.maxY });
      else { b.minY = Math.min(b.minY, c.minY); b.maxY = Math.max(b.maxY, c.maxY); }
      this.stats.built++;
      return rec;
    }

    _evict(frame) {
      const cap = this.q.cache || 1400;
      if (this.chunks.size < cap) return;
      const gl = this.gl;
      const arr = [...this.chunks.entries()].sort((a, b) => a[1].used - b[1].used);
      for (let i = 0; i < arr.length - Math.floor(cap * 0.72); i++) {
        const [k, r] = arr[i];
        if (r.used === frame) break;
        gl.deleteBuffer(r.vbo); gl.deleteBuffer(r.ibo);
        this.chunks.delete(k);
      }
    }

    // budgetMs：本幀可用於產生地形的時間；preload=true 時忽略預算
    drawTerrain(frame, budgetMs = 5, preload = false) {
      const gl = this.gl, p = this.prog('terrain'), cp = this.cam.pos;
      const C = FL.terrain.CHUNK, R = this.q.viewR;
      const list = [];
      const ci0 = Math.floor((cp.x - R) / C), ci1 = Math.floor((cp.x + R) / C);
      const cj0 = Math.floor((cp.z - R) / C), cj1 = Math.floor((cp.z + R) / C);
      const ls = this.q.lodScale;
      for (let cj = cj0; cj <= cj1; cj++) {
        for (let ci = ci0; ci <= ci1; ci++) {
          const x0 = ci * C, z0 = cj * C;
          const dx = Math.max(Math.abs(cp.x - (x0 + C / 2)) - C / 2, 0);
          const dz = Math.max(Math.abs(cp.z - (z0 + C / 2)) - C / 2, 0);
          const dh = Math.sqrt(dx * dx + dz * dz);
          if (dh > R) continue;
          const b = this.bounds.get(ci + ',' + cj) || { minY: -60, maxY: 3600 };
          if (!this._aabbVisible(x0 - cp.x, b.minY - cp.y, z0 - cp.z, x0 + C - cp.x, b.maxY - cp.y, z0 + C - cp.z)) continue;
          const dv = Math.max(0, cp.y - b.maxY, b.minY - cp.y);
          const d = Math.sqrt(dh * dh + dv * dv) / (this.lodMul || 1);
          let N = d < 2200 * ls ? 128 : d < 6500 * ls ? 64 : d < 15000 * ls ? 32 : d < 30000 * ls ? 16 : 8;
          N = Math.min(N, this.q.maxLod);
          list.push({ ci, cj, N, d });
        }
      }
      list.sort((a, b) => a.d - b.d);
      const t0 = performance.now();
      gl.useProgram(p.prog);
      this._common(p);
      gl.uniform1f(p.u.uTime, this.time);
      const W = this.weather;
      gl.uniform1f(p.u.uCloudCover, W.cover);
      gl.uniform1f(p.u.uCloudMid, (W.cloudBase + W.cloudTop) / 2);
      gl.uniform2f(p.u.uWind, W.wind.x * this.time, W.wind.z * this.time);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.noiseTex);
      gl.uniform1i(p.u.uNoise, 0);
      this._bindShadow(p);
      this._bindBurn(p);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.frontFace(gl.CCW);
      let drawn = 0, tris = 0;
      const lods = [8, 16, 32, 64, 128];
      for (const it of list) {
        const key = it.ci + ',' + it.cj + ',';
        let rec = this.chunks.get(key + it.N);
        if (!rec) {
          const elapsed = performance.now() - t0;
          if (preload || elapsed < budgetMs || it.N <= 16) {
            rec = this._buildChunk(it.ci, it.cj, it.N);
          } else {
            // 用已存在的其他 LOD 代替
            for (const n of lods) { const r = this.chunks.get(key + n); if (r) { rec = r; } }
            if (!rec) rec = this._buildChunk(it.ci, it.cj, 8);
          }
        }
        rec.used = frame;
        gl.uniform3f(p.u.uOffset, rec.x0 - this.cam.pos.x, -this.cam.pos.y, rec.z0 - this.cam.pos.z);
        gl.uniform2f(p.u.uOrigin, rec.x0, rec.z0);
        G().bindAttribs(gl, p, rec.vbo, [['aPos', 3], ['aNorm', 3], ['aH', 1]]);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, rec.ibo);
        gl.drawElements(gl.TRIANGLES, rec.count, gl.UNSIGNED_SHORT, 0);
        drawn++; tris += rec.count / 3;
      }
      G().disableAttribs(gl, p);
      gl.disable(gl.CULL_FACE);
      this.stats.chunks = drawn; this.stats.tris = tris;
      this._evict(frame);
    }

    /* ---------- 近距離內裝（座艙）：清掉深度、換近平面，畫完還原 ---------- */
    // fov：座艙可以有自己的焦距（世界放大時，儀表板與按鍵不會跟著跑掉）
    beginInterior(near, far, fov) {
      const gl = this.gl, v = this.vpPx, fv = fov || this.cam.fov;
      this.sc = null; gl.disable(gl.SCISSOR_TEST);
      this._sv = this.saveView(); this._px = this.pxk; this.pxk = v[3] / (2 * Math.tan(fv / 2));
      Mat4.perspective(this.proj, fv, v[2] / v[3], near, far); if (this.cam.shift) this.proj[9] = -this.cam.shift;
      Mat4.mul(this.viewProj, this.proj, this.view);
      this.planes = Mat4.frustumPlanes(this.viewProj);
      this.shOn = false; this.fogSv = this.fogMul; this.fogMul = 0.0001;
      gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
      this.beginObjects();
    }
    endInterior() { this.endObjects(); this.fogMul = this.fogSv; this.vpI = Float32Array.from(this.viewProj); this.restoreView(this._sv); this.pxk = this._px; this.shOn = false; }
    // 模型的高度與底部（給儀表板小擺飾縮放用）；還沒建好時先要求建立並回傳 null
    ensureInfo(name, h = 0.040) {
      const r = this._rec(name); if (!r) return null; if (r.mini) return r.mini; const b = r.bb; if (!b) { this.depot.request(r, 1, 40); return null; }
      const H = b[4] - b[1], W = Math.max(b[3] - b[0], b[5] - b[2]), k = Math.min(h / H, h * 1.5 / W); return (r.mini = { k, bot: b[1] });
    }

    /* ---------- 物件 ---------- */
    _model(q, pos, sx, sy, sz) {
      const m = this._m || (this._m = new Float32Array(16));
      const rel = new Vec3(pos.x - this.cam.pos.x, pos.y - this.cam.pos.y, pos.z - this.cam.pos.z);
      Mat4.fromRT(m, q, rel, 1);
      if (sx !== 1 || sy !== 1 || sz !== 1) {
        for (let i = 0; i < 3; i++) { m[i] *= sx; m[4 + i] *= sy; m[8 + i] *= sz; }
      }
      return m;
    }

    // 物件先排隊，endObjects() 才一次畫（不透明 → 玻璃 → 發光），同一網格只綁定一次
    beginObjects() { this.q3.length = 0; this.glows.length = 0; this.open = true; }

    // 回傳實際使用的細節層（0 最精細）；看不見時回傳 undefined。o：{ morph, lod }
    drawObject(name, q, pos, scale = 1, tint, shadow = 1, o) {
      const rec = this._rec(name);
      if (!rec) return undefined;
      const dx = pos.x - this.cam.pos.x, dy = pos.y - this.cam.pos.y, dz = pos.z - this.cam.pos.z;
      const rad = (rec.r || 1) * scale, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      let vis = true;
      for (const pl of this.planes) if (pl[0] * dx + pl[1] * dy + pl[2] * dz + pl[3] < -rad) { vis = false; break; }
      const cast = this.shTex && shadow > 0.5 && d < 420 + rad;
      if (!vis && !cast) return undefined;
      const px = rad / Math.max(d - rad * 0.5, rad * 0.2, 0.5) * this.pxk;
      if (px < 0.4) return undefined;
      const g = rec.fixed ? rec.lods[2] : o && o.lod !== undefined && rec.lods[o.lod] ? rec.lods[o.lod] : this.depot.pick(rec, vis ? px : Math.min(px, this.depot.t0));
      if (!g || (!g.nI && !g.nG)) return g ? g.lod : undefined;
      g.used = this.depot.now;
      const m = new Float32Array(16);
      Mat4.fromRT(m, q, new Vec3(dx, dy, dz), 1);
      if (scale !== 1) for (let i = 0; i < 12; i++) if (i % 4 !== 3) m[i] *= scale;
      this.q3.push({ g, m, x: dx, y: dy, z: dz, d, rad, scale, tint: tint || WHITE, shadow, vis, cast, morph: (o && o.morph) || 0, fin: (o && o.fin) || 0, clip: this.clip || 0 });
      return g.lod;
    }

    _bindMesh(p, g) {
      const gl = this.gl, a = p.a;
      gl.bindBuffer(gl.ARRAY_BUFFER, g.vb);
      const A = (l, n, t, norm, off) => { if (l !== undefined && l >= 0) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, t, norm, 28, off); } };
      A(a.aPos, 3, gl.FLOAT, false, 0); A(a.aNorm, 4, gl.BYTE, true, 12); A(a.aCol, 4, gl.UNSIGNED_BYTE, true, 16); A(a.aExt, 4, gl.UNSIGNED_BYTE, true, 20); A(a.aUV, 2, gl.SHORT, false, 24);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.ib);
      if (p.u.uUvS) gl.uniform1f(p.u.uUvS, g.us);
    }
    _objPass(kind, list, glass) {
      const gl = this.gl, p = this.prog(kind);
      gl.useProgram(p.prog);
      this._common(p);
      gl.uniform1f(p.u.uPix, 1 / this.pxk); gl.uniform1f(p.u.uTime, this.time % 1000);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.noiseTex); gl.uniform1i(p.u.uNoise, 0);
      this._bindShadow(p);
      let last = null;
      for (const o of list) {
        const g = o.g, n = glass ? g.nG : g.nI;
        if (!o.vis || !n) continue;
        if (g !== last) { this._bindMesh(p, g); last = g; }
        if (o.clip && p.u.uClip) gl.uniform1f(p.u.uClip, o.clip);
        gl.uniformMatrix4fv(p.u.uModel, false, o.m);
        gl.uniform3f(p.u.uTint, o.tint[0], o.tint[1], o.tint[2]);
        gl.uniform1f(p.u.uShadow, o.shadow); gl.uniform1f(p.u.uScl, o.scale); gl.uniform1f(p.u.uMorph, o.morph); gl.uniform1f(p.u.uFin, o.fin);
        gl.drawElements(gl.TRIANGLES, n, g.type, glass ? g.nI * g.isz : 0);
        this.stats.objs++; this.stats.otris += n / 3;
      }
      G().disableAttribs(gl, p);
    }

    endObjects() {
      const gl = this.gl;
      this.open = false; this.stats.objs = 0; this.stats.otris = 0;
      gl.disable(gl.CULL_FACE);
      const L = this.q3;
      if (L.length) {
        L.sort((a, b) => (a.g === b.g ? 0 : a.d - b.d));
        const cl = L.some(o => o.clip); this._objPass('obj', cl ? L.filter(o => !o.clip) : L, false); if (cl) this._objPass('objc', L.filter(o => o.clip), false);
        const T = L.filter(o => o.vis && o.g.nG && !o.clip).sort((a, b) => b.d - a.d);
        if (T.length) {
          gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
          gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
          this._objPass('glass', T, true);
          gl.disable(gl.CULL_FACE); gl.depthMask(true); gl.disable(gl.BLEND);
        }
      }
      for (const a of this.glows) this.drawGlow(...a);
      this.glows.length = 0;
    }

    // 加法發光（火焰）
    drawGlow(name, q, pos, sx, sy, sz, tint, intensity) {
      if (this.open) { this.glows.push([name, q, pos, sx, sy, sz, tint, intensity]); return; }
      const gl = this.gl, p = this.p.glow, rec = this._rec(name);
      if (!rec || intensity <= 0.01) return;
      if (!rec.fixed && !rec.lods[0]) this.depot.request(rec, 0, 60);
      const g = rec.lods[0] || rec.lods[1] || rec.lods[2];
      if (!g) return;
      g.used = this.depot.now;
      gl.useProgram(p.prog);
      this._common(p);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      gl.uniformMatrix4fv(p.u.uModel, false, this._model(q, pos, sx, sy, sz));
      gl.uniform3f(p.u.uTint, tint[0], tint[1], tint[2]);
      gl.uniform1f(p.u.uIntensity, intensity);
      if (p.u.uMorph) gl.uniform1f(p.u.uMorph, 0);
      this._bindMesh(p, g);
      gl.drawElements(gl.TRIANGLES, g.nI, g.type, 0);
      G().disableAttribs(gl, p);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    /* ---------- 雲 ---------- */
    drawClouds() {
      const gl = this.gl, p = this.p.cloud, W = this.weather;
      if (W.cover > 1.0) return;
      const n = this.q.clouds;
      const layers = [];
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0.5 : i / (n - 1);
        const y = W.cloudBase + (W.cloudTop - W.cloudBase) * t;
        // 下層寬、上層窄（積雲形狀）
        const thr = n === 1 ? 0.05 : [0.18, 0.0, 0.12, 0.38][Math.round(t * 3)] || 0.1;
        layers.push({ y, t, thr });
      }
      layers.sort((a, b) => Math.abs(b.y - this.cam.pos.y) - Math.abs(a.y - this.cam.pos.y));
      gl.useProgram(p.prog);
      this._common(p);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.noiseTex);
      gl.uniform1i(p.u.uNoise, 0);
      gl.uniform2f(p.u.uWind, W.wind.x * this.time, W.wind.z * this.time);
      gl.uniform1f(p.u.uCover, W.cover);
      const size = this.q.viewR;
      const snap = 1000;
      const cx = Math.round(this.cam.pos.x / snap) * snap, cz = Math.round(this.cam.pos.z / snap) * snap;
      G().bindAttribs(gl, p, this.quad, [['aPos', 2]]);
      for (const L of layers) {
        gl.uniform3f(p.u.uCenter, cx - this.cam.pos.x, L.y - this.cam.pos.y, cz - this.cam.pos.z);
        gl.uniform2f(p.u.uCenterWorld, cx, cz);
        gl.uniform1f(p.u.uSize, size);
        gl.uniform1f(p.u.uThresh, L.thr);
        gl.uniform1f(p.u.uLayer, L.t);
        gl.uniform1f(p.u.uLayerY, L.y);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      G().disableAttribs(gl, p);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    /* ---------- 粒子 ---------- */
    // parts: [{p:Vec3, size, col:[r,g,b,a], add:bool, dir?:Vec3, len?}]
    drawParticles(parts) {
      const gl = this.gl, p = this.p.part;
      if (!parts.length) return;
      const cam = this.cam, cp = cam.pos;
      const R = cam.q.right(), U = cam.q.up();
      const F = cam.q.forward();
      const groups = [[], []];
      for (const pt of parts) groups[pt.add ? 1 : 0].push(pt);
      gl.useProgram(p.prog);
      this._common(p);
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      for (let g = 0; g < 2; g++) {
        const list = groups[g];
        if (!list.length) continue;
        const d = this.partData;
        let n = 0;
        for (const pt of list) {
          if (n >= this.maxParticles) break;
          const rx = pt.p.x - cp.x, ry = pt.p.y - cp.y, rz = pt.p.z - cp.z;
          if (rx * F.x + ry * F.y + rz * F.z < -pt.size - (pt.len || 0)) continue;
          const c = pt.col;
          let o = n * 40;
          if (pt.dir) {
            // 拉長線段（曳光彈）：沿方向延伸，寬度朝向相機
            const ax = pt.dir.x, ay = pt.dir.y, az = pt.dir.z;
            let sx = ay * rz - az * ry, sy = az * rx - ax * rz, sz = ax * ry - ay * rx;
            const sl = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
            const w = pt.size; sx = sx / sl * w; sy = sy / sl * w; sz = sz / sl * w;
            const L = pt.len;
            const ex = rx - ax * L, ey = ry - ay * L, ez = rz - az * L;
            const verts = [
              [rx - sx, ry - sy, rz - sz, -1, 1], [rx + sx, ry + sy, rz + sz, 1, 1],
              [ex + sx, ey + sy, ez + sz, 1, -1], [ex - sx, ey - sy, ez - sz, -1, -1]];
            for (const v of verts) {
              d[o++] = v[0]; d[o++] = v[1]; d[o++] = v[2];
              d[o++] = v[3]; d[o++] = v[4]; d[o++] = 1;
              d[o++] = c[0]; d[o++] = c[1]; d[o++] = c[2]; d[o++] = c[3];
            }
          } else {
            const s = pt.size;
            const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
            for (const [u, v] of cs) {
              d[o++] = rx + (R.x * u + U.x * v) * s; d[o++] = ry + (R.y * u + U.y * v) * s; d[o++] = rz + (R.z * u + U.z * v) * s;
              d[o++] = u; d[o++] = v; d[o++] = 0;
              d[o++] = c[0]; d[o++] = c[1]; d[o++] = c[2]; d[o++] = c[3];
            }
          }
          n++;
        }
        if (!n) continue;
        if (g === 1) gl.blendFunc(gl.ONE, gl.ONE); else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform1f(p.u.uAdditive, g);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.partBuf);
        gl.bufferData(gl.ARRAY_BUFFER, d.subarray(0, n * 40), gl.DYNAMIC_DRAW);
        G().bindAttribs(gl, p, this.partBuf, [['aPos', 3], ['aUV', 3], ['aCol', 4]]);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.partIdx);
        gl.drawElements(gl.TRIANGLES, n * 6, gl.UNSIGNED_SHORT, 0);
      }
      G().disableAttribs(gl, p);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    // 世界座標 → 螢幕像素（CSS px）；回傳 null 表示在相機後方
    project(p) {
      const r = Mat4.project(this.viewProj, p.x - this.cam.pos.x, p.y - this.cam.pos.y, p.z - this.cam.pos.z);
      if (r[3] <= 0.01) return null;
      const v = this.vp || { x: 0, y: 0, w: this.canvas.clientWidth, h: this.canvas.clientHeight };
      return { x: v.x + (r[0] / r[3] * 0.5 + 0.5) * v.w, y: v.y + (1 - (r[1] / r[3] * 0.5 + 0.5)) * v.h, z: r[3] };
    }
    // 座艙裡的點 → 螢幕（用座艙自己的投影）
    projectIn(p) {
      const r = Mat4.project(this.vpI || this.viewProj, p.x - this.cam.pos.x, p.y - this.cam.pos.y, p.z - this.cam.pos.z);
      if (r[3] <= 0.005) return null;
      return { x: (r[0] / r[3] * 0.5 + 0.5) * this.canvas.clientWidth, y: (1 - (r[1] / r[3] * 0.5 + 0.5)) * this.canvas.clientHeight, z: r[3] };
    }
    // 方向 → 螢幕（無限遠）
    projectDir(d) {
      const r = Mat4.project(this.viewProj, d.x * 1000, d.y * 1000, d.z * 1000);
      if (r[3] <= 0.0001) return null;
      const v = this.vp || { x: 0, y: 0, w: this.canvas.clientWidth, h: this.canvas.clientHeight };
      return { x: v.x + (r[0] / r[3] * 0.5 + 0.5) * v.w, y: v.y + (1 - (r[1] / r[3] * 0.5 + 0.5)) * v.h };
    }
  }

  const WHITE = [1, 1, 1];
  const cross = (a, b) => new Vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
  // 一般 4x4 反矩陣
  function invert(m) {
    const inv = new Float32Array(16);
    inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
    inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
    inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
    inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
    inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
    inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
    inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
    inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
    inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
    inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
    inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
    inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
    inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
    inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
    inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
    inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
    let det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    det = det ? 1 / det : 0;
    for (let i = 0; i < 16; i++) inv[i] *= det;
    return inv;
  }

  FL.Renderer = Renderer;
  FL.QUALITY = QUALITY;
})(window.FL);
