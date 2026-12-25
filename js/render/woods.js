'use strict';
/*
 * 森林、田邊樹籬與農村：依地形與雜訊（和地面著色器同一套公式）決定位置，實例化一次畫上千份
 *  - 250 m 一塊，飛到附近才產生（每格限時），高度取自實際繪製的地形網格，樹不會浮空或陷進地裡
 *  - 四圈細節：近處用完整模型、中距離百餘個三角形、遠處幾十個三角形並逐漸變疏
 *  - 農田裡散落著小村莊：三合院、透天厝、鐵皮屋與小廟，夜裡窗戶會亮
 */
(function (FL) {
  const T = FL.terrain, { smoothstep, clamp } = FL, CELL = 250, GN = 19, STR = 8;
  // 種類：每圈的 [模型, 細節層, 倍率]；far：遠景合併群組
  const SP = [
    { r: [['tree_a', 1, 1], ['tree_a', 2, 1], ['wd_mb', 0, 1], ['wd_fb', 0, 1]], sway: 1 },
    { r: [['tree_b', 1, 1], ['tree_b', 2, 1], ['wd_mb', 0, 1.33], ['wd_fb', 0, 1.33]], sway: 1 },
    { r: [['tree_c', 0, 1], ['tree_c', 1, 1], ['tree_c', 2, 1], ['wd_fc', 0, 1]], sway: 1 },
    { r: [['tree_d', 0, 1], ['tree_d', 1, 1], ['tree_d', 2, 1], ['tree_d', 2, 1]], sway: 1 },
    { r: [['wd_h1', 0, 1], ['wd_h1', 0, 1], ['wd_h1', 1, 1], ['wd_h1', 2, 1]] },
    { r: [['wd_h2', 0, 1], ['wd_h2', 0, 1], ['wd_h2', 1, 1], ['wd_h2', 2, 1]] },
    { r: [['wd_h3', 0, 1], ['wd_h3', 0, 1], ['wd_h3', 1, 1], ['wd_h3', 2, 1]] },
    { r: [['wd_h4', 0, 1], ['wd_h4', 0, 1], ['wd_h4', 1, 1], ['wd_h4', 2, 1]] },
    { r: [['wd_pole', 0, 1], ['wd_pole', 0, 1], ['wd_pole', 1, 1], ['wd_pole', 2, 1]] }
  ], NS = SP.length;
  // R 總半徑；n 三圈界線；k 密度；far 遠處最低保留比例
  const CONF = {
    low: { R: 1000, n: [0, 45, 210], k: 0.55, far: 0.35, ms: 1.2 },
    med: { R: 2100, n: [45, 130, 480], k: 0.85, far: 0.28, ms: 1.6 },
    high: { R: 3200, n: [80, 210, 700], k: 1, far: 0.30, ms: 2.2 }
  };
  const h2 = (a, b, c) => { let n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c + 11, 2147483647 / 7 | 0); n = Math.imul(n ^ (n >>> 13), 1274126177); n ^= n >>> 16; return (n >>> 0) / 4294967296; };
  const PERM = (() => { const a = Array.from({ length: GN * GN }, (_, i) => i); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(h2(i, 7, 3) * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; })();

  // 不能長樹的地方：彩蛋地點、基地與進場走廊
  let NO = null;
  function noGo() {
    if (NO) return NO; NO = [];
    for (const k in T.SITES) { const S = T.SITES[k]; NO.push([S.x, S.z, S.flat ? S.flat + (S.blend - S.flat) * 0.22 : 420]); }
    const W = FL.wonders && FL.wonders.SITES; if (W) for (const e of W) if (e.x !== undefined && !NO.some(n => Math.hypot(n[0] - e.x, n[1] - e.z) < 90)) NO.push([e.x, e.z, 130]);
    return NO;
  }
  const farmAt = (x, z, h) => (1 - smoothstep(150, 400, h)) * smoothstep(0.45, 0.55, T.sampleTex(1, x / 11000, z / 11000));

  /* ---------- 村莊：以 380×260 的田塊為單位 ---------- */
  const VIL = new Map();
  function village(a, b) {
    const key = a + ',' + b; let v = VIL.get(key); if (v !== undefined) return v; v = null;
    if (h2(a, b, 91) > 0.905) {
      const x = (a + 0.5) * 380, z = (b + 0.5) * 260, h = T.height(x, z);
      if (h > 6 && h < 330 && farmAt(x, z, h) > 0.55 && !(Math.abs(x) < 1500 && Math.abs(z) < 7000) && !noGo().some(n => Math.hypot(n[0] - x, n[1] - z) < n[2] + 260)) {
        const sl = Math.max(Math.abs(T.height(x + 90, z) - T.height(x - 90, z)), Math.abs(T.height(x, z + 50) - T.height(x, z - 50)) * 1.6); if (sl < 16) {
          v = []; const add = (sp, dx, dz, yaw, s) => v.push([sp, x + dx, z + dz, yaw, s]), n = 3 + Math.floor(h2(a, b, 5) * 3), tw = h2(a, b, 6) > 0.45;
          for (const sd of [1, -1]) { // 小路兩側；正面都朝向小路
            let px = -150 + h2(a, b, sd + 8) * 20; for (let i = 0; i < n + 2 && px < 140; i++) { const r = h2(a * 7 + i, b, sd + 20), yaw = sd > 0 ? 0 : Math.PI, j = (h2(a + i, b, sd + 30) - 0.5) * 4;
              if (tw && r < 0.42) { const m = 2 + Math.floor(h2(a, b + i, sd + 40) * 4); for (let q = 0; q < m; q++) add(5, px + q * 5.25, sd * 17, yaw, 0.97 + 0.06 * h2(q, i, 3)); px += m * 5.25 + 12; }
              else if (r < 0.80) { add(4, px + 12, sd * 21 + j, yaw, 0.92 + 0.16 * h2(i, a, 3)); px += 34; } else { add(6, px + 9, sd * 18 + j, yaw, 1); px += 26; } } }
          if (h2(a, b, 7) > 0.35) add(7, 168, 0, Math.PI / 2, 1); for (let i = 0; i < 9; i++) add(8, -150 + i * 37, 5.5, Math.PI, 1);
        }
      }
    }
    VIL.set(key, v); return v;
  }

  class Woods {
    constructor(R) {
      this.R = R; this.gl = R.gl; this.ext = R.gl.getExtension('ANGLE_instanced_arrays'); this.map = new Map(); this.on = !!this.ext; this.frame = 0;
      this.dyn = new Float32Array(9000 * STR); this.dbuf = null; this.near = 0; this.lists = []; this.farL = []; this.q = null; this.slow = 0; this.stat = { chunks: 0, inst: 0, calls: 0, ktri: 0 };
      this.cnt = new Int32Array(NS * 4); this.tmp = Array.from({ length: NS * 4 }, () => []);
    }
    reset() { for (const c of this.map.values()) if (c && c.buf) this.gl.deleteBuffer(c.buf); this.map.clear(); this.lists.length = 0; this.farL.length = 0; this.near = 0; }

    /* ---------- 產生一塊 ---------- */
    build(ci, cj) {
      const st = T.CHUNK / this.R.q.maxLod, n = Math.max(1, Math.round(CELL / st)), x0 = ci * CELL, z0 = cj * CELL, H = new Float32Array((n + 1) * (n + 1)); let lo = 1e9, hi = -1e9;
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const h = Math.max(0, T.height(x0 + i * st, z0 + j * st)); H[j * (n + 1) + i] = h; if (h < lo) lo = h; if (h > hi) hi = h; }
      const empty = { n: 0, x0, z0 }; if (hi < 3 || lo > 2150) return empty;
      const gi = Math.round(x0 / st), gj = Math.round(z0 / st); let sl = 0;
      // 與地形網格相同的三角形切法
      const at = (dx, dz) => { const u = clamp(dx / st, 0, n - 1e-4), v = clamp(dz / st, 0, n - 1e-4), i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j, k = j * (n + 1) + i, a = H[k], b = H[k + 1], c = H[k + n + 1], d = H[k + n + 2]; let gx, gz, h; if ((gi + i + gj + j) & 1) { if (fx + fz < 1) { gx = b - a; gz = c - a; h = a + gx * fx + gz * fz; } else { gx = d - c; gz = d - b; h = d - gx * (1 - fx) - gz * (1 - fz); } } else if (fz > fx) { gz = c - a; gx = d - c; h = a + gz * fz + gx * fx; } else { gx = b - a; gz = d - b; h = a + gx * fx + gz * fz; } sl = 1 - 1 / Math.sqrt(1 + (gx * gx + gz * gz) / (st * st)); return h; };
      const ex = noGo().filter(e => Math.abs(e[0] - x0 - CELL / 2) < e[2] + CELL / 2 && Math.abs(e[1] - z0 - CELL / 2) < e[2] + CELL / 2), out = [], VL = [];
      for (let a = Math.floor(x0 / 380); a <= Math.floor((x0 + CELL) / 380); a++) for (let b = Math.floor(z0 / 260); b <= Math.floor((z0 + CELL) / 260); b++) { const v = village(a, b); if (v) { VL.push([(a + 0.5) * 380, (b + 0.5) * 260]); for (const [sp, x, z, yaw, s] of v) if (x >= x0 && x < x0 + CELL && z >= z0 && z < z0 + CELL) out.push([sp, x - x0, at(x - x0, z - z0), z - z0, s, Math.cos(yaw), Math.sin(yaw), 0.90 + 0.2 * h2(Math.round(x), Math.round(z), 1), 0]); } }
      const g = CELL / GN, base = Math.abs(x0) < 1100 && Math.abs(z0) < 2200, K = this.conf.k, FR = FL.fire && FL.fire.active && FL.fire.active.nBurnt ? FL.fire.active : null;
      for (const id of PERM) {
        const ix = id % GN, iz = (id / GN) | 0, A = ci * GN + ix, B = cj * GN + iz, dx = (ix + 0.08 + 0.84 * h2(A, B, 1)) * g, dz = (iz + 0.08 + 0.84 * h2(A, B, 2)) * g, x = x0 + dx, z = z0 + dz, h = at(dx, dz);
        if (h < 5 || h > 2050 || (base && Math.abs(x) < 780 && Math.abs(z) < 1900) || (Math.abs(x) < 170 && Math.abs(z) < 5600)) continue;
        let bad = 0; for (const e of ex) { const p = e[0] - x, q = e[1] - z; if (p * p + q * q < e[2] * e[2]) { bad = 1; break; } } if (bad) continue; for (const v of VL) if (Math.abs(v[0] - x) < 185 && Math.abs(v[1] - z) < 42) { bad = 1; break; } if (bad) continue;
        const n1 = T.sampleTex(0, x / 3100, z / 3100), n2 = T.sampleTex(1, x / 420, z / 420), r = h2(A, B, 3), f = smoothstep(0.50, 0.60, n1 * 0.55 + n2 * 0.45) * (1 - smoothstep(1500, 1950, h)) * (1 - smoothstep(0.26, 0.42, sl)); let s = 0;
        if (r < f * 0.95 * K) s = 1.00 + 0.80 * h2(A, B, 4); else if (f < 0.3) { const fa = farmAt(x, z, h); if (fa > 0.5) { const u = ((x / 380) % 1 + 1) % 1 * 380, v = ((z / 260) % 1 + 1) % 1 * 260, e = Math.min(u, 380 - u, v, 260 - v); if (e < 6.5 && r < 0.62 * K) s = 0.44 + 0.46 * h2(A, B, 4); else if (r > 0.9985) s = 0.9 + 0.5 * h2(A, B, 4); } else if (r > 0.9925 && sl < 0.25 && h < 1500) s = 0.7 + 0.7 * h2(A, B, 4); }
        if (!s) continue;
        const pine = smoothstep(420, 1050, h + (n2 - 0.5) * 900) > h2(A, B, 5), sp = pine ? (h > 1500 + 260 * h2(A, B, 6) ? 3 : 2) : h2(A, B, 6) < 0.6 ? 0 : 1, yaw = h2(A, B, 7) * 6.2832;
        let tint = 0.80 + 0.42 * h2(A, B, 8);
        if (FR && sp < 4 && FR.state(x, z) === 2) { if (h2(A, B, 12) < 0.45) continue; tint = 0.10 + 0.06 * h2(A, B, 13); s *= 0.78; }      // 燒過的森林：剩下一半焦黑的枯樹
        out.push([sp, dx, h - 0.25 - sl * 2.2, dz, s, Math.cos(yaw), Math.sin(yaw), tint, (h2(A, B, 9) - 0.5) * 2]);
      }
      if (!out.length) return empty;
      // 依種類分組；遠景用的緩衝含遠景倍率
      const N = out.length, D = new Float32Array(N * STR), F = new Float32Array(N * STR), sp = new Uint8Array(N), grp = [], fg = (o) => (o[0] < 2 ? 0 : o[0]);
      out.forEach((o, i) => { sp[i] = o[0]; for (let k = 0; k < STR; k++) D[i * STR + k] = o[k + 1]; });
      out.map((o, i) => [fg(o), i, o]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).forEach(([g0, , o], i) => { for (let k = 0; k < STR; k++) F[i * STR + k] = o[k + 1]; F[i * STR + 3] *= SP[o[0]].r[3][2]; const L = grp[grp.length - 1]; if (L && L[0] === g0) L[2]++; else grp.push([g0, i, 1]); });
      return { n: N, x0, z0, lo, hi: hi + 18, D, F, sp, grp, buf: null };
    }

    // 任務開始前先把出生點附近長好
    fill(ms) { if (!this.on || this.off) return; const t = performance.now(); do this.prepare(); while (this.left && performance.now() - t < ms); }

    /* ---------- 每個視角：挑選區塊、近處逐棵分圈 ---------- */
    prepare() {
      const R = this.R, q = R.qName; this.lists.length = 0; this.farL.length = 0; this.near = 0; this.ok = false; if (!this.on || this.off) return;
      if (this.q !== q) { this.reset(); this.q = q; this.conf = CONF[q] || CONF.med; }
      // 森林大火：換了世界（有燒過的）整個重來；有格子剛燒完就重做那一塊
      const FR = FL.fire ? FL.fire.active : null;
      if (FR !== this.fireF) { if ((this.fireF && this.fireF.nBurnt) || (FR && FR.nBurnt)) this.reset(); this.fireF = FR; }
      if (FR && FR.dirtyChunks.length) { for (const k of FR.dirtyChunks) { const c = this.map.get(k); if (c !== undefined) { if (c.buf) this.gl.deleteBuffer(c.buf); this.map.delete(k); } } FR.dirtyChunks.length = 0; }
      const C = this.conf, cp = R.cam.pos, RR = C.R, t0 = performance.now(); this.frame++;
      if (cp.y > 2300 + RR) return;
      const ci = Math.floor(cp.x / CELL), cj = Math.floor(cp.z / CELL), m = Math.ceil(RR / CELL), L = this._L || (this._L = []), miss = this._M || (this._M = []); L.length = 0; miss.length = 0;
      for (let b = -m; b <= m; b++) for (let a = -m; a <= m; a++) {
        const x0 = (ci + a) * CELL, z0 = (cj + b) * CELL, dx = Math.max(x0 - cp.x, cp.x - x0 - CELL, 0), dz = Math.max(z0 - cp.z, cp.z - z0 - CELL, 0), d2 = dx * dx + dz * dz; if (d2 > RR * RR) continue;
        const key = (ci + a) * 65536 + (cj + b), c = this.map.get(key); if (c === undefined) { miss.push([d2, ci + a, cj + b, key]); continue; }
        c.used = this.frame; if (!c.n) continue; const dy = Math.max(c.lo - cp.y, cp.y - c.hi, 0), d = Math.sqrt(d2 + dy * dy); if (d > RR || !R._aabbVisible(x0 - cp.x - 8, c.lo - cp.y - 4, z0 - cp.z - 8, x0 + CELL - cp.x + 8, c.hi - cp.y, z0 + CELL - cp.z + 8)) continue; L.push([d, c]);
      }
      this.left = miss.length;
      if (miss.length) { miss.sort((a, b) => a[0] - b[0]); let i = 0; do { const M = miss[i++]; this.map.set(M[3], Object.assign(this.build(M[1], M[2]), { used: this.frame })); } while (i < miss.length && performance.now() - t0 < C.ms); }
      if (this.map.size > 1600 && this.frame % 120 === 0) for (const [k, c] of this.map) if (this.frame - c.used > 600) { if (c.buf) this.gl.deleteBuffer(c.buf); this.map.delete(k); }
      L.sort((a, b) => a[0] - b[0]);
      const A = this.tmp, lim = C.n[2], AV = (this.avoid || []).filter(u => Math.abs(u.x - cp.x) < lim + 60 && Math.abs(u.z - cp.z) < lim + 60); for (const a of A) a.length = 0; let tot = 0; const pl = R.planes;
      for (const [d, c] of L) {
        if (d > lim) { this.farL.push([d, c]); continue; }
        const ox = c.x0 - cp.x, oz = c.z0 - cp.z, D = c.D;
        for (let i = 0; i < c.n; i++) {
          const o = i * STR, x = D[o] + ox, y = D[o + 1] - cp.y, z = D[o + 2] + oz; let v = 1; for (let k = 0; k < 4; k++) { const p = pl[k]; if (p[0] * x + p[1] * (y + 6) + p[2] * z + p[3] < -17) { v = 0; break; } }
          const dd = Math.sqrt(x * x + y * y + z * z); if (!v && dd > 70) continue; if (AV.length && c.sp[i] < 4) { let hit = 0; for (const u of AV) { const p = u.x - cp.x - x, r = u.z - cp.z - z; if (p * p + r * r < 260) { hit = 1; break; } } if (hit) continue; } const g = dd < C.n[0] ? 0 : dd < C.n[1] ? 1 : dd < lim ? 2 : 3; A[c.sp[i] * 4 + g].push(c, o); tot++;
        }
      }
      tot = Math.min(tot, 9000); if (!tot && !this.farL.length) return; this.ok = true;
      const out = this.dyn; let w = 0;
      for (let g = 0; g < 4; g++) for (let s = 0; s < NS; s++) { const a = A[s * 4 + g]; if (!a.length || w >= tot) continue; const st = w, k = SP[s].r[g][2]; for (let i = 0; i < a.length && w < tot; i += 2) { const c = a[i], o = a[i + 1], D = c.D, e = w * STR; out[e] = D[o] + c.x0 - cp.x; out[e + 1] = D[o + 1] - cp.y; out[e + 2] = D[o + 2] + c.z0 - cp.z; out[e + 3] = D[o + 3] * k; out[e + 4] = D[o + 4]; out[e + 5] = D[o + 5]; out[e + 6] = D[o + 6]; out[e + 7] = D[o + 7]; w++; } this.lists.push([g, s, st, w - st]); if (g < 2) this.near = w; }
      const gl = this.gl; if (!this.dbuf) this.dbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.dbuf); gl.bufferData(gl.ARRAY_BUFFER, out.subarray(0, w * STR), gl.DYNAMIC_DRAW);
    }

    mesh(s, g) { const [n, l] = SP[s].r[g], R = this.R, r = R._rec(n); if (!r) return null; let m = r.lods[l]; if (!m || r.stale[l]) { R.depot.request(r, l, 700 - g * 100); m = r.lods[l] || r.lods[2] || r.lods[1] || r.lods[0]; } if (m) m.used = R.depot.now; return m; }
    inst(p, buf, first) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, buf); for (const [n, o] of [['iA', 0], ['iB', 16]]) { const a = p.a[n]; if (a === undefined || a < 0) continue; gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 4, gl.FLOAT, false, STR * 4, first * STR * 4 + o); this.ext.vertexAttribDivisorANGLE(a, 1); } }
    done(p) { for (const n of ['iA', 'iB']) { const a = p.a[n]; if (a !== undefined && a >= 0) this.ext.vertexAttribDivisorANGLE(a, 0); } FL.gl.disableAttribs(this.gl, p); }

    draw() {
      const S = this.stat; S.chunks = this.farL.length; S.inst = S.calls = S.ktri = 0; if (!this.ok) return;
      const R = this.R, gl = this.gl, C = this.conf, cp = R.cam.pos; let p = null, kind = '';
      const use = (k) => { if (kind === k) return; if (p) this.done(p); kind = k; p = R.prog(k); gl.useProgram(p.prog); R._common(p); gl.uniform1f(p.u.uPix, 1 / R.pxk); if (p.u.uTime) gl.uniform1f(p.u.uTime, R.time % 1000); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.noiseTex); gl.uniform1i(p.u.uNoise, 0); R._bindShadow(p); gl.uniform3f(p.u.uTint, 1, 1, 1); gl.uniform1f(p.u.uShadow, 1); gl.uniform1f(p.u.uScl, 1); if (p.u.uMorph) gl.uniform1f(p.u.uMorph, 0); gl.uniform1f(p.u.uFin, 0); gl.uniform2f(p.u.uFade, C.R * 0.80, C.R * 0.98); };
      const go = (g, s, buf, first, n, ox, oy, oz) => { const m = this.mesh(s, g); if (!m || !n) return; use(g < 2 ? 'obji' : 'objil'); gl.uniform3f(p.u.uOrg, ox, oy, oz); gl.uniform1f(p.u.uSway, SP[s].sway && g < 3 ? 1 : 0); R._bindMesh(p, m); this.inst(p, buf, first); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib); this.ext.drawElementsInstancedANGLE(gl.TRIANGLES, m.nI, m.type, 0, n); S.inst += n; S.calls++; S.ktri += m.nI * n / 3000; };
      gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
      for (const [g, s, st, n] of this.lists) go(g, s, this.dbuf, st, n, 0, 0, 0);
      for (const [d, c] of this.farL) { if (!c.buf) { c.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, c.buf); gl.bufferData(gl.ARRAY_BUFFER, c.F, gl.STATIC_DRAW); c.F = null; } const k = clamp(1 - (d - C.n[2]) / (C.R - C.n[2]) * (1 - C.far) * 1.25, C.far, 1); for (const [s, st, n] of c.grp) go(3, s, c.buf, st, s < 4 ? Math.ceil(n * k) : n, c.x0 - cp.x, -cp.y, c.z0 - cp.z); }
      if (p) this.done(p); gl.disable(gl.CULL_FACE);
    }
    // 陰影：只畫最近兩圈
    shadow(m) {
      if (!this.ok || !this.near) return; const R = this.R, gl = this.gl, p = R.prog('shdi'); gl.useProgram(p.prog); gl.uniformMatrix4fv(p.u.uShM, false, m);
      for (const [g, s, st, n] of this.lists) { if (g > 1) continue; const me = this.mesh(s, g); if (!me) continue; gl.bindBuffer(gl.ARRAY_BUFFER, me.vb); gl.enableVertexAttribArray(p.a.aPos); gl.vertexAttribPointer(p.a.aPos, 3, gl.FLOAT, false, 28, 0); this.inst(p, this.dbuf, st); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, me.ib); this.ext.drawElementsInstancedANGLE(gl.TRIANGLES, me.nI, me.type, 0, n); }
      this.done(p);
    }
  }
  FL.Woods = Woods; FL.woods = { village, noGo, h2 };
})(window.FL);
