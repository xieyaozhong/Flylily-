'use strict';
/*
 * 程序化地形：大陸、海岸、山脈，以及位於原點的空軍基地。
 * 跑道 36/18，長 3000 m、寬 45 m，沿 z 軸（南北向）。
 */
(function (FL) {
  const { fbm, ridged } = FL.noise;
  const { smoothstep, clamp, lerp } = FL;

  const WORLD = { OX: 53000, OZ: 4000 }; // 雜訊偏移（調校過：機場位於海灣旁平原，南、東側為山脈）

  const AIRPORT = {
    elev: 24,
    rwyHalfLen: 1500,
    rwyHalfW: 22.5,
    flatR: 2600,
    blendR: 5200,
    // 跑道頭（降落方向）
    runways: [
      { name: '36', thr: { x: 0, z: 1500 }, dir: { x: 0, z: -1 }, hdg: 0 },
      { name: '18', thr: { x: 0, z: -1500 }, dir: { x: 0, z: 1 }, hdg: Math.PI }
    ],
    glideSlope: 3 * FL.DEG,
    tdz: 300 // 觸地點距跑道頭
  };

  function rawHeight(x, z) {
    const X = x + WORLD.OX, Z = z + WORLD.OZ;
    const wx = X + 6000 * fbm(X * 0.00003 + 11.3, Z * 0.00003 - 7.1, 3, 1);
    const wz = Z + 6000 * fbm(X * 0.00003 - 3.7, Z * 0.00003 + 5.9, 3, 2);
    const cont = fbm(wx * 0.000016, wz * 0.000016, 4, 3);
    let h = cont * 1400 + 120;
    const mMask = smoothstep(0.02, 0.4, cont);
    const r = ridged(wx * 0.0001, wz * 0.0001, 6, 50);
    h += mMask * Math.pow(r, 1.6) * 3300;
    h += fbm(X * 0.0005, Z * 0.0005, 4, 9) * 70 * (0.4 + mMask);
    return h;
  }

  /*
   * 隱藏彩蛋地點（secrets.js）：
   *  alien  南方山頂的秘密基地（削平成平台）
   *  camp   西邊山坡的露營地（小塊平地）
   *  island 海灣西側的孤島（從海床隆起，中央有小山丘與沙灘）
   */
  const SITES = {
    alien: { x: -8500, z: 11500, flat: 210, blend: 460 },
    camp: { x: -15000, z: 6000, flat: 60, blend: 190 },
    island: { x: -17500, z: -13500, r: 1500 }
  };
  function islandProfile(d) {
    if (d < 170) return 7 + 24 * (1 - (d / 170) * (d / 170));   // 小山丘（頂端約 31 m）
    if (d < 320) return 7 - (d - 170) / 150 * 5.5;               // 沙灘
    return 1.5 - (d - 320) * 0.12;                               // 淺海坡
  }
  function siteMods(x, z, h) {
    for (const k of ['alien', 'camp']) {
      const S = SITES[k], dx = x - S.x, dz = z - S.z;
      if (dx > S.blend || dx < -S.blend || dz > S.blend || dz < -S.blend) continue;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d >= S.blend) continue;
      if (S.h === undefined) S.h = rawHeight(S.x, S.z);
      h = lerp(h, S.h, 1 - smoothstep(S.flat, S.blend, d));
    }
    const I = SITES.island, ix = x - I.x, iz = z - I.z;
    if (ix < I.r && ix > -I.r && iz < I.r && iz > -I.r) {
      const d = Math.sqrt(ix * ix + iz * iz);
      if (d < I.r) h = lerp(islandProfile(d), h, smoothstep(600, I.r, d));
    }
    return h;
  }

  // 真實地形高度（可能 < 0 表示海床）
  function height(x, z) {
    let h = siteMods(x, z, rawHeight(x, z));
    const d = Math.sqrt(x * x + z * z);
    // 進場走廊：跑道延長線上壓低地形
    const ax = Math.abs(x), az = Math.abs(z);
    const corr = (1 - smoothstep(700, 2600, ax)) * (1 - smoothstep(9000, 18000, az));
    if (corr > 0) {
      const target = AIRPORT.elev + Math.max(0, az - 3000) * 0.025;
      if (h > target) h -= corr * (h - target);
    }
    if (d < AIRPORT.blendR) {
      const w = 1 - smoothstep(AIRPORT.flatR, AIRPORT.blendR, d);
      h = lerp(h, AIRPORT.elev, w);
    }
    return h;
  }

  // 碰撞用表面高度（水面 = 0）
  function surface(x, z) {
    const h = height(x, z);
    return h < 0 ? 0 : h;
  }

  function onRunway(x, z) {
    return Math.abs(x) < AIRPORT.rwyHalfW + 3 && Math.abs(z) < AIRPORT.rwyHalfLen + 60;
  }
  function onPavement(x, z) {
    if (onRunway(x, z)) return true;
    if (x > 165 && x < 200 && Math.abs(z) < 1470) return true; // 平行滑行道
    if (x > 190 && x < 540 && z > -360 && z < 260) return true; // 停機坪
    if (Math.abs(z) > 1430 && Math.abs(z) < 1475 && x > 0 && x < 200) return true; // 聯絡道
    if (Math.abs(z) < 22 && x > 0 && x < 200) return true;
    return false;
  }

  /* ---------- 地形網格區塊 ---------- */
  const CHUNK = 4000;

  // 產生 (N+1)^2 頂點網格 + 裙邊
  function buildChunk(ci, cj, N) {
    const x0 = ci * CHUNK, z0 = cj * CHUNK;
    const step = CHUNK / N;
    const S = N + 3; // 含外圍一圈用於法線
    const hs = new Float32Array(S * S);
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        hs[j * S + i] = height(x0 + (i - 1) * step, z0 + (j - 1) * step);
      }
    }
    const V = (N + 1) * (N + 1);
    const skirtV = 4 * (N + 1);
    const total = V + skirtV;
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const hh = new Float32Array(total);
    let minY = Infinity, maxY = -Infinity;
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const k = j * (N + 1) + i;
        const h = hs[(j + 1) * S + (i + 1)];
        const y = h < 0 ? 0 : h;
        pos[k * 3] = i * step; pos[k * 3 + 1] = y; pos[k * 3 + 2] = j * step;
        // 中央差分法線（以水面高度為準時水面為平）
        const hl = Math.max(hs[(j + 1) * S + i], 0), hr = Math.max(hs[(j + 1) * S + i + 2], 0);
        const hd = Math.max(hs[j * S + i + 1], 0), hu = Math.max(hs[(j + 2) * S + i + 1], 0);
        let nx = hl - hr, ny = 2 * step, nz = hd - hu;
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
        nor[k * 3] = nx / l; nor[k * 3 + 1] = ny / l; nor[k * 3 + 2] = nz / l;
        hh[k] = h;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    // 裙邊：沿四邊複製頂點並下移
    const drop = 20 + step * 0.6;
    let sk = V;
    const edges = [];
    for (let e = 0; e < 4; e++) {
      const list = [];
      for (let t = 0; t <= N; t++) {
        let i, j;
        if (e === 0) { i = t; j = 0; } else if (e === 1) { i = N; j = t; }
        else if (e === 2) { i = N - t; j = N; } else { i = 0; j = N - t; }
        const src = j * (N + 1) + i;
        pos[sk * 3] = pos[src * 3]; pos[sk * 3 + 1] = pos[src * 3 + 1] - drop; pos[sk * 3 + 2] = pos[src * 3 + 2];
        nor[sk * 3] = nor[src * 3]; nor[sk * 3 + 1] = nor[src * 3 + 1]; nor[sk * 3 + 2] = nor[src * 3 + 2];
        hh[sk] = hh[src];
        list.push([src, sk]);
        sk++;
      }
      edges.push(list);
    }
    const idx = [];
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
        // 交替對角線，減少方向性
        if ((i + j) & 1) { idx.push(a, c, b, b, c, d); } else { idx.push(a, c, d, a, d, b); }
      }
    }
    for (const list of edges) {
      for (let t = 0; t < list.length - 1; t++) {
        const [a, as] = list[t], [b, bs] = list[t + 1];
        idx.push(a, as, b, b, as, bs);
        idx.push(a, b, as, b, bs, as); // 雙面，避免背面剔除問題
      }
    }
    return {
      x0, z0, pos, nor, h: hh, idx: new Uint16Array(idx),
      minY: minY - drop, maxY
    };
  }

  /* ---------- 共用雜訊紋理（地表細節與雲） ---------- */
  let noiseTex = null;
  function noiseTexture() {
    if (noiseTex) return noiseTex;
    const S = 256;
    const data = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const u = x / S, v = y / S;
        const r = FL.noise.tileFbm(u * 4, v * 4, 4, 5, 1) * 0.5 + 0.5;
        const g = FL.noise.tileFbm(u * 8, v * 8, 8, 4, 7) * 0.5 + 0.5;
        const b = FL.noise.tileFbm(u * 16, v * 16, 16, 3, 13) * 0.5 + 0.5;
        // a：積雲形狀（較低頻 + 稍為塊狀）
        let a = FL.noise.tileFbm(u * 3, v * 3, 3, 5, 21) * 0.5 + 0.5;
        const k = (y * S + x) * 4;
        data[k] = clamp(r * 255, 0, 255); data[k + 1] = clamp(g * 255, 0, 255);
        data[k + 2] = clamp(b * 255, 0, 255); data[k + 3] = clamp(a * 255, 0, 255);
      }
    }
    noiseTex = { size: S, data };
    return noiseTex;
  }

  function sampleTex(ch, u, v) {
    const t = noiseTexture(), S = t.size;
    u = (u - Math.floor(u)) * S - 0.5; v = (v - Math.floor(v)) * S - 0.5;
    const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
    const g = (x, y) => t.data[((((y % S) + S) % S) * S + (((x % S) + S) % S)) * 4 + ch] / 255;
    const a = lerp(g(x0, y0), g(x0 + 1, y0), fx), b = lerp(g(x0, y0 + 1), g(x0 + 1, y0 + 1), fx);
    return lerp(a, b, fy);
  }

  /* ---------- 天氣 / 雲 ---------- */
  const WEATHER = {
    cloudBase: 2300, cloudTop: 2900, cover: 0.56, // cover 越大越晴朗
    wind: { x: 6, z: 2 }, // m/s
    sunDir: new FL.Vec3(0.45, 0.62, -0.64).normalize()
  };

  // 與 cloud shader 相同的公式（CPU 版，用於判斷是否在雲中）
  function cloudDensity(x, z, t) {
    const wx = WEATHER.wind.x * t, wz = WEATHER.wind.z * t;
    const b = sampleTex(3, (x - wx) / 23000, (z - wz) / 23000) * 0.62 +
      sampleTex(0, (x - wx * 1.3) / 7000, (z - wz * 1.3) / 7000) * 0.28 +
      sampleTex(1, x / 1900, z / 1900) * 0.10;
    return smoothstep(WEATHER.cover, WEATHER.cover + 0.16, b);
  }
  function inCloud(p, t) {
    const mid = (WEATHER.cloudBase + WEATHER.cloudTop) / 2, half = (WEATHER.cloudTop - WEATHER.cloudBase) / 2;
    const dy = Math.abs(p.y - mid);
    if (dy > half) return 0;
    const d = cloudDensity(p.x, p.z, t);
    const prof = 1 - smoothstep(half * 0.4, half, dy);
    return clamp(d * prof * 1.4, 0, 1);
  }

  FL.terrain = { WORLD, AIRPORT, SITES, CHUNK, rawHeight, height, surface, onRunway, onPavement, buildChunk, noiseTexture, sampleTex };
  FL.weather = { WEATHER, cloudDensity, inCloud };
})(window.FL);
