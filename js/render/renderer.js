'use strict';
/* 渲染器：相機相對座標渲染（避免遠距離抖動） */
(function (FL) {
  const { Vec3, Quat, Mat4 } = FL;
  const G = () => FL.gl;

  const QUALITY = {
    low: { viewR: 32000, dpr: 1.0, clouds: 1, maxLod: 64, lodScale: 0.6, particles: 1200, cache: 600, lowShader: true },
    med: { viewR: 56000, dpr: 1.5, clouds: 2, maxLod: 64, lodScale: 1.0, particles: 3000, cache: 1400 },
    high: { viewR: 80000, dpr: 2.0, clouds: 4, maxLod: 128, lodScale: 1.3, particles: 5000, cache: 1800 }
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
        terrain: G().program(gl, S.TERRAIN_VS, S.terrainFS(!!gl.ext.deriv, false), 'terrain'),
        terrainLow: G().program(gl, S.TERRAIN_VS, S.terrainFS(!!gl.ext.deriv, true), 'terrainLow'),
        obj: G().program(gl, S.OBJ_VS, S.OBJ_FS, 'obj'),
        glow: G().program(gl, S.OBJ_VS, S.GLOW_FS, 'glow'),
        part: G().program(gl, S.PART_VS, S.PART_FS, 'part'),
        cloud: G().program(gl, S.CLOUD_VS, S.CLOUD_FS, 'cloud')
      };
      this.fsTri = G().buffer(gl, new Float32Array([-1, -1, 3, -1, -1, 3]));
      this.quad = G().buffer(gl, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]));
      const nt = FL.terrain.noiseTexture();
      this.noiseTex = G().texture(gl, nt.size, nt.size, nt.data);
      this.meshes = new Map();
      this.chunks = new Map();      // key "ci,cj,N" -> chunk GPU data
      this.bounds = new Map();      // key "ci,cj" -> {minY,maxY}
      this.proj = Mat4.create(); this.view = Mat4.create(); this.viewProj = Mat4.create();
      this.invViewProj = Mat4.create();
      this.cam = { pos: new Vec3(), q: new Quat(), fov: 60 * FL.DEG, near: 1.5, far: 200000 };
      this.time = 0;
      this.stats = { chunks: 0, tris: 0, built: 0 };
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
      this.resize();
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, this.q ? this.q.dpr : 1.5) * (this.dyn || 1);
      const w = Math.floor(this.canvas.clientWidth * dpr), h = Math.floor(this.canvas.clientHeight * dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = Math.max(1, w); this.canvas.height = Math.max(1, h);
      }
    }

    addMesh(name, data) {
      const gl = this.gl;
      let r2 = 0;
      for (let i = 0; i < data.length; i += 10) r2 = Math.max(r2, data[i] * data[i] + data[i + 1] * data[i + 1] + data[i + 2] * data[i + 2]);
      // 戰機機型啟用 shader 程序化蒙皮細節（面板線/風化）；建築與奇幻單位不套用
      const detail = /^(f16|su27|mig29|mig21|idf)/.test(name) ? 1 : 0;
      this.meshes.set(name, { buf: G().buffer(gl, data), count: data.length / 10, r: Math.sqrt(r2) + 1, detail });
    }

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
      Mat4.perspective(this.proj, cam.fov, aspect, cam.near || 1.5, cam.far || this.q.viewR * 1.6);
      Mat4.viewRot(this.view, cam.q);
      Mat4.mul(this.viewProj, this.proj, this.view);
      // 天空用：反矩陣（只含旋轉 + 投影）
      this.invViewProj = invert(this.viewProj);
      this.planes = Mat4.frustumPlanes(this.viewProj);
      gl.viewport(px, py, pw, ph);
      if (vp) { gl.enable(gl.SCISSOR_TEST); gl.scissor(px, py, pw, ph); }
      else gl.disable(gl.SCISSOR_TEST);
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
      const gl = this.gl, p = this.q.lowShader ? this.p.terrainLow : this.p.terrain, cp = this.cam.pos;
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

    beginObjects() {
      const gl = this.gl, p = this.p.obj;
      gl.useProgram(p.prog);
      this._common(p);
      gl.disable(gl.CULL_FACE);
    }

    drawObject(name, q, pos, scale = 1, tint = [1, 1, 1], shadow = 1) {
      const gl = this.gl, p = this.p.obj, mesh = this.meshes.get(name);
      if (!mesh) return;
      const dx = pos.x - this.cam.pos.x, dy = pos.y - this.cam.pos.y, dz = pos.z - this.cam.pos.z;
      const r = (mesh.r || 30) * scale;
      for (const pl of this.planes) if (pl[0] * dx + pl[1] * dy + pl[2] * dz + pl[3] < -r) return;
      gl.uniformMatrix4fv(p.u.uModel, false, this._model(q, pos, scale, scale, scale));
      gl.uniform3f(p.u.uTint, tint[0], tint[1], tint[2]);
      gl.uniform1f(p.u.uShadow, shadow);
      if (p.u.uDetail) gl.uniform1f(p.u.uDetail, (mesh.detail || 0) * (this.qName === 'low' ? 0.75 : 1));
      G().bindAttribs(gl, p, mesh.buf, [['aPos', 3], ['aNorm', 3], ['aCol', 4]]);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    }

    endObjects() { G().disableAttribs(this.gl, this.p.obj); }

    // 加法發光（火焰）
    drawGlow(name, q, pos, sx, sy, sz, tint, intensity) {
      const gl = this.gl, p = this.p.glow, mesh = this.meshes.get(name);
      if (!mesh || intensity <= 0.01) return;
      gl.useProgram(p.prog);
      this._common(p);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      gl.uniformMatrix4fv(p.u.uModel, false, this._model(q, pos, sx, sy, sz));
      gl.uniform3f(p.u.uTint, tint[0], tint[1], tint[2]);
      gl.uniform1f(p.u.uIntensity, intensity);
      G().bindAttribs(gl, p, mesh.buf, [['aPos', 3], ['aNorm', 3], ['aCol', 4]]);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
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
    // 方向 → 螢幕（無限遠）
    projectDir(d) {
      const r = Mat4.project(this.viewProj, d.x * 1000, d.y * 1000, d.z * 1000);
      if (r[3] <= 0.0001) return null;
      const v = this.vp || { x: 0, y: 0, w: this.canvas.clientWidth, h: this.canvas.clientHeight };
      return { x: v.x + (r[0] / r[3] * 0.5 + 0.5) * v.w, y: v.y + (1 - (r[1] / r[3] * 0.5 + 0.5)) * v.h };
    }
  }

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
