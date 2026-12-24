'use strict';
/*
 * 物件著色器（材質化）：一支著色器處理 20 多種表面，全部以公式產生，不需要任何貼圖檔。
 *  - 蒙皮面板線 / 鉚釘 / 維修口、拉絲金屬、橡膠、鱗片、毛皮、岩石、木紋、布料、船板鏽痕、混凝土、羽毛、翼膜…
 *  - 高度 → 法線凹凸（依像素大小淡出，遠看不閃爍）、烘焙環境光遮蔽、菲涅耳天空反射、自發光
 *  - 近距離陽光陰影（兩層陰影貼圖），地形與物件共用 shadowAt()
 *  - 玻璃以混合方式繪製，看得到座艙內部
 * 頂點格式見 forge.js 的 pack()
 */
(function (FL) {
  const S = FL.shaders, PREC = S.PREC, COMMON = S.COMMON;

  /* ---------- 陰影取樣（物件與地形共用） ---------- */
  const SHADOW = `
uniform sampler2D uShTex;
uniform mat4 uShM0;
uniform mat4 uShM1;
uniform vec4 uShP;   // x 啟用, y 近層紋素, z 遠層紋素, w 法線偏移（公尺）
// 3×3 方格 PCF（雙線性權重：邊緣平滑、不會鋸齒跳動）
float shPcf(vec3 q, float h0, float t) {
  vec2 p = q.xy / t - 0.5, f = fract(p), g = 1.0 - f, b = (floor(p) + 0.5) * t;
#define SHT(i, j) step(q.z, texture2D(uShTex, vec2((b.x + (i) * t) * 0.5 + h0, b.y + (j) * t)).r)
  float a = (SHT(-1.0, -1.0) * g.x + SHT(0.0, -1.0) + SHT(1.0, -1.0) + SHT(2.0, -1.0) * f.x) * g.y;
  a += SHT(-1.0, 0.0) * g.x + SHT(0.0, 0.0) + SHT(1.0, 0.0) + SHT(2.0, 0.0) * f.x;
  a += SHT(-1.0, 1.0) * g.x + SHT(0.0, 1.0) + SHT(1.0, 1.0) + SHT(2.0, 1.0) * f.x;
  a += (SHT(-1.0, 2.0) * g.x + SHT(0.0, 2.0) + SHT(1.0, 2.0) + SHT(2.0, 2.0) * f.x) * f.y;
  return a / 9.0;
}
float shadowAt(vec3 rel, vec3 n) {
  if (uShP.x < 0.5) return 1.0;
  vec3 q = (uShM0 * vec4(rel + n * uShP.w, 1.0)).xyz * 0.5 + 0.5;
  vec3 e = abs(q - 0.5);
  if (max(e.x, e.y) < 0.485 && e.z < 0.5) return shPcf(q, 0.0, uShP.y);
  q = (uShM1 * vec4(rel + n * uShP.w * 5.0, 1.0)).xyz * 0.5 + 0.5;
  e = abs(q - 0.5);
  float m = max(e.x, e.y);
  if (m < 0.49 && e.z < 0.5) return mix(shPcf(q, 0.5, uShP.z), 1.0, smoothstep(0.40, 0.49, m));
  return 1.0;
}
`;
  const NOSHADOW = 'float shadowAt(vec3 rel, vec3 n) { return 1.0; }\n';

  const OBJ_VS = `
attribute vec3 aPos;
attribute vec4 aNorm;
attribute vec4 aCol;
attribute vec4 aExt;
attribute vec2 aUV;
uniform mat4 uViewProj;
uniform mat4 uModel;
uniform float uUvS;
uniform float uMorph;
varying vec3 vRel;
varying vec3 vNorm;
varying vec4 vCol;
varying vec4 vExt;
varying vec3 vLocal;
varying vec3 vLN;
varying vec3 vUVT;
void main() {
  float ty = floor(aNorm.w * 127.0 + 0.5);
  vec3 p = aPos;
  if (ty > 21.5 && ty < 22.5) p.xy *= 1.0 + uMorph * aExt.w;   // 噴嘴魚鱗片開合
  vec4 w = uModel * vec4(p, 1.0);
  vRel = w.xyz;
  vNorm = (uModel * vec4(aNorm.xyz, 0.0)).xyz;
  vCol = aCol; vExt = aExt;
  vLocal = p; vLN = aNorm.xyz;
  vUVT = vec3(aUV * uUvS, ty);
  gl_Position = uViewProj * w;
}`;

  // 實例化版本（森林、村莊）：iA = 位置與倍率、iB = 轉向 cos / sin、明暗、色偏
  const OBJ_VSI = OBJ_VS.replace('uniform mat4 uModel;', 'attribute vec4 iA;\nattribute vec4 iB;\nuniform vec3 uOrg;\nuniform vec2 uFade;\nuniform float uSway;\nuniform float uTime;').replace(/  vec4 w = uModel[\s\S]*?vCol = aCol;/, `
  vec3 o = iA.xyz + uOrg, n = aNorm.xyz;
  p *= iA.w * (1.0 - smoothstep(uFade.x, uFade.y, length(o)));
  p.x += uSway * sin(uTime * 1.4 + iA.x * 0.21 + iA.z * 0.17) * 0.0016 * p.y * p.y;
  vec4 w = vec4(vec3(iB.x * p.x + iB.y * p.z, p.y, iB.x * p.z - iB.y * p.x) + o, 1.0);
  vRel = w.xyz;
  vNorm = vec3(iB.x * n.x + iB.y * n.z, n.y, iB.x * n.z - iB.y * n.x);
  vCol = vec4(clamp(aCol.rgb * vec3(iB.z + iB.w * 0.14, iB.z + iB.w * 0.03, iB.z - iB.w * 0.08), 0.0, 1.0), aCol.a);`);
  // 陰影深度
  const SHD_VSI = `
attribute vec3 aPos;
attribute vec4 iA;
attribute vec4 iB;
uniform mat4 uShM;
void main() { vec3 p = aPos * iA.w; gl_Position = uShM * vec4(vec3(iB.x * p.x + iB.y * p.z, p.y, iB.x * p.z - iB.y * p.x) + iA.xyz, 1.0); }`;
  const SHD_VS = `
attribute vec3 aPos;
uniform mat4 uModel;
uniform mat4 uShM;
void main() { gl_Position = uShM * (uModel * vec4(aPos, 1.0)); }`;
  const SHD_FS = PREC + 'void main() { gl_FragColor = vec4(1.0); }';

  function objFS(deriv, low, shadow, glass, clip) {
    return (deriv && !low ? '#extension GL_OES_standard_derivatives : enable\n#define BUMP 1\n' : '') + (low ? '#define LOWQ 1\n' : '') + (glass ? '#define GLASS_PASS 1\n' : '') + (clip ? '#define CLIP 1\n' : '') + PREC + COMMON + (shadow ? SHADOW : NOSHADOW) + `
uniform float uFin;
#ifdef CLIP
uniform float uClip;      // 座艙視角：挖掉眼睛周圍的外部機身
#endif
uniform vec3 uTint;
uniform float uShadow;
uniform float uScl;
uniform float uPix;
uniform float uTime;
uniform sampler2D uNoise;
varying vec3 vRel;
varying vec3 vNorm;
varying vec4 vCol;
varying vec4 vExt;
varying vec3 vLocal;
varying vec3 vLN;
varying vec3 vUVT;

float h1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float h2(vec2 p) { return fract(sin(dot(mod(p, 289.0), vec2(12.9898, 78.233))) * 43758.5453); }
vec4 nz(vec2 p) { return texture2D(uNoise, p); }
// 抗鋸齒細線：比一個像素細時改以淡化表現
float ln(float d, float w, float px) { float ww = max(w, px * 0.75); return (1.0 - smoothstep(ww * 0.5, ww * 1.5, d)) * (w / ww); }
float fade(float feat, float px) { return 1.0 - smoothstep(0.22, 0.75, px / feat); }

vec3 P, LN, BW;      // 物件座標（公尺）、物件法線、三向權重
vec2 UV;
float PX;            // 每像素公尺數
vec4 tri(float s) { return nz(P.zy * s) * BW.x + nz(P.xz * s + 0.37) * BW.y + nz(P.xy * s + 0.71) * BW.z; }

void main() {
  float ty = floor(vUVT.z + 0.5);
  bool tp = ty > 31.5;
  if (tp) ty -= 32.0;
  float dist = length(vRel);
#ifdef CLIP
  if (dist < uClip) discard;
#endif
  vec3 V = -vRel / max(dist, 0.001);
  vec3 N = normalize(vNorm);
  float nv0 = dot(N, V);
  if (nv0 < -0.3) N = -N; else if (nv0 < 0.0) N = normalize(N - V * nv0 * 1.03);
  vec3 Ng = N;
  P = vLocal * uScl; LN = normalize(vLN);
  BW = LN * LN; BW *= BW; BW /= (BW.x + BW.y + BW.z + 0.0001);
  UV = vUVT.xy * uScl;
  if (tp) UV = BW.x > max(BW.y, BW.z) ? P.zy : BW.y > BW.z ? P.xz : P.xy;
  PX = dist * uPix;
  vec3 base = vCol.rgb;
  float gloss = vCol.a, metal = vExt.x, emi = vExt.y, ao = vExt.z, pr = vExt.w;
  float hgt = 0.0, wrap = 0.10, trans = 0.0, rimK = 0.0, sheen = 0.0;
  float sz = pr * pr * 8.0;            // 紋理尺寸參數（0.1 → 8 cm、0.2 → 32 cm、0.5 → 2 m）

#ifndef LOWQ
  if (ty < 10.5) {
    if (ty < 4.5) {
      if (ty < 0.5) {
        base *= 0.97 + 0.06 * tri(0.21).g;
      } else if (ty < 1.5) {
        // 塗裝：迷彩（metal 為配色代碼）＋ 面板線、鉚釘、維修口、油汙
        if (metal > 0.05) {
          float n = tri(0.045).r * 0.65 + tri(0.13).g * 0.35;
          float e = 0.012 + PX * 0.02, cam = smoothstep(0.45, 0.55, 1.0 - emi);
          float a = smoothstep(0.50 - e, 0.50 + e, n) * cam, b = smoothstep(0.42 + e, 0.42 - e, n) * cam;
          if (metal < 0.3) { base = mix(base, base * vec3(0.55, 0.70, 0.88), a); base = mix(base, min(base * vec3(1.18, 1.14, 1.08), 1.0), b); }
          else if (metal < 0.5) { base = mix(base, base * vec3(0.62, 0.78, 0.66), a); base = mix(base, base * vec3(0.86, 0.82, 0.70), b); }
          else if (metal < 0.7) { base = mix(base, vec3(0.235, 0.165, 0.10), a); base = mix(base, vec3(0.055, 0.056, 0.05), b * smoothstep(0.40, 0.37, n)); }
          else if (metal < 0.9) { base = mix(base, vec3(0.43, 0.375, 0.25), a); base = mix(base, base * 0.72, b); }
          else { vec3 q = floor(P / 0.32) * 0.32; vec4 m = nz(q.zy * 0.052 + q.x * 0.013); base = mix(base, base * vec3(0.50, 0.55, 0.58), smoothstep(0.50, 0.51, m.r) * cam); base = mix(base, base * vec3(1.35), smoothstep(0.55, 0.56, m.g) * cam); }
          metal = 0.0; emi = 0.0;
        }
        if (pr > 0.02) {
          vec2 sz2 = vec2(0.72, 1.0) * (0.35 + pr * 1.5);
          float row = floor(UV.y / sz2.y);
          vec2 g = vec2(UV.x / sz2.x + h1(row) * 3.0, UV.y / sz2.y), id = floor(g), f = fract(g) * sz2, cs = sz2;
          float h = h2(id);
          if (h > 0.56) { cs.x *= 0.5; id.x += step(cs.x, f.x) * 0.5; f.x = mod(f.x, cs.x); }
          else if (h < 0.22) { cs.y *= 0.5; id.y += step(cs.y, f.y) * 0.5; f.y = mod(f.y, cs.y); }
          vec2 d2 = min(f, cs - f);
          float d = min(d2.x, d2.y), hh = h2(id + 7.3);
          float L = ln(d, 0.0055, PX);
          float close = fade(0.10, PX);
          if (hh > 0.70) { vec2 q = abs(f - cs * (0.35 + 0.3 * h)) - cs * vec2(0.16, 0.12); float dd = abs(length(max(q + 0.02, 0.0)) + min(max(q.x, q.y) + 0.02, 0.0) - 0.02); L = max(L, ln(dd, 0.004, PX) * 0.8); }
          if (close > 0.01) {
            float al = d2.x < d2.y ? f.y : f.x;
            float r = length(vec2(d - 0.034, (fract(al / 0.055) - 0.5) * 0.055));
            float rv = (1.0 - smoothstep(0.0035, 0.0075, r)) * fade(0.03, PX);
            base *= 1.0 - rv * 0.22; hgt -= rv * 0.0008;
          }
          vec4 st = nz(vec2(UV.x * 0.55, UV.y * 0.045));
          vec4 sp = nz(UV * 0.31);
          base *= 1.0 + (hh - 0.5) * 0.075 - L * 0.42 - (1.0 - smoothstep(0.0, 0.10, d)) * 0.05 * close;
          base *= 0.93 + 0.14 * st.g; base *= 0.965 + 0.07 * sp.b;
          gloss *= 0.86 + 0.28 * sp.g;
          hgt -= L * 0.0016;
        } else { vec4 sp = tri(0.31); base *= 0.92 + 0.16 * sp.g; gloss *= 0.8 + 0.4 * sp.b; }
      } else if (ty < 2.5) {
        // 裸金屬：拉絲 + 熱變色（param > 0.5）
        vec4 b = nz(vec2(UV.x * 2.6, UV.y * 0.16)), c = tri(0.4);
        base *= 0.86 + 0.22 * b.b + 0.08 * c.g;
        gloss *= 0.78 + 0.34 * c.b;
        if (pr > 0.55) { float t = (pr - 0.55) * 2.2 * (0.6 + 0.8 * c.r); base = mix(base, mix(vec3(0.42, 0.30, 0.20), vec3(0.22, 0.24, 0.36), smoothstep(0.35, 0.75, t)), clamp(t, 0.0, 0.75)); }
      } else {
        // 橡膠
        vec4 c = tri(0.9); base *= 0.8 + 0.4 * c.b; gloss *= 0.7 + 0.5 * c.g; hgt = c.b * 0.002;
      }
    } else if (ty < 7.5) {
      if (ty < 5.5) {
        // 鱗片：三列交錯的重疊圓片
        float s = max(sz, 0.004); vec2 p = UV / s; float top = -1.0, idh = 0.0, ed = 0.0;
        float r0 = floor(p.y);
        for (int i = 0; i < 3; i++) {
          float r = r0 + 1.0 - float(i), ox = mod(r, 2.0) * 0.5;
          float cx = floor(p.x + ox) + 0.5 - ox;
          vec2 q = vec2(p.x - cx, (p.y - r) * 0.72 - 0.28);
          float dd = length(q);
          if (dd < 0.66 && top < 0.0) { top = 1.0 - dd * 1.25; idh = h2(vec2(cx, r)); ed = smoothstep(0.66, 0.5, dd); }
        }
        float f = fade(s, PX);
        base *= mix(1.0, (0.55 + 0.45 * ed) * (0.84 + 0.32 * idh) * (0.86 + 0.2 * top), f);
        base *= 0.86 + 0.28 * tri(0.35 / (s * 6.0 + 0.05) * 0.4).g;
        gloss *= mix(1.0, 0.75 + 0.5 * ed, f);
        hgt = top * s * 0.10 * f; wrap = 0.16;
      } else if (ty < 6.5) {
        // 毛皮：沿 v 方向拉長的毛束
        float s = max(sz, 0.01); vec2 w = (nz(UV / (s * 26.0)).rg - 0.5) * s * 2.2;
        float a = nz(vec2((UV.x + w.x) / (s * 1.7), (UV.y + w.y) / (s * 15.0))).b, b = nz(UV / (s * 40.0)).g, f = fade(s * 0.8, PX);
        base *= mix(1.0, 0.62 + 0.76 * a, f) * (0.84 + 0.32 * b);
        hgt = a * s * 0.22 * f; wrap = 0.34; rimK = 0.35;
      } else {
        // 岩石
        float s = max(sz, 0.05); vec4 a = tri(0.09 / s), b = tri(0.41 / s);
        float cr = 1.0 - smoothstep(0.0, 0.05, abs(a.g - 0.5)), f = fade(s * 0.25, PX);
        base *= (0.62 + 0.70 * a.r) * mix(1.0, 0.78 + 0.44 * b.b, f) * (1.0 - cr * 0.35);
        hgt = (a.r * 0.9 + b.b * 0.28 * f - cr * 0.20) * s * 0.35;
      }
    } else if (ty < 8.5) {
      // 木紋：沿 u 方向
      float w = nz(UV * vec2(0.35, 1.1)).g; float g = nz(vec2(UV.x * 0.22, UV.y * 5.5 + w * 0.5)).b, k = 0.5 + 0.5 * sin((UV.y * 60.0 + w * 26.0)), f = fade(0.05, PX);
      base *= mix(1.0, 0.70 + 0.42 * g + 0.18 * k, f); hgt = g * 0.0015 * f; wrap = 0.14;
    } else if (ty < 9.5) {
      // 布料
      float f = fade(0.012, PX); vec4 a = tri(0.55);
      float wv = sin(UV.x * 1400.0) * sin(UV.y * 1400.0);
      base *= 0.88 + 0.24 * a.g; base *= 1.0 + wv * 0.10 * f; hgt = a.r * 0.012 + a.b * 0.004; wrap = 0.24; sheen = 0.12;
    } else {
      // 皮膚
      vec4 a = tri(1.6); base *= 0.94 + 0.12 * a.g; base = mix(base, base * vec3(1.10, 0.90, 0.86), a.r * 0.35); wrap = 0.30; trans = 0.05; sheen = 0.06;
    }
  } else if (ty < 16.5) {
    if (ty < 12.5) {
      if (ty < 11.5) {
        // 船板：大塊鋼板、銲道、鏽痕、水漬（param = 老舊程度）
        vec2 q = vec2(UV.y / 9.0, UV.x / 2.6), id = floor(q), f = (q - id) * vec2(9.0, 2.6);
        float d = min(min(f.x, 9.0 - f.x), min(f.y, 2.6 - f.y));
        float L = ln(d, 0.02, PX), hh = h2(id);
        float st = nz(vec2(UV.y * 0.11, UV.x * 0.012)).b, big = tri(0.018).r;
        base *= 0.94 + 0.10 * hh - L * 0.18; base *= 0.86 + 0.28 * big;
        float ru = smoothstep(0.60, 0.80, st + (nz(UV * 0.05).g - 0.5) * 0.4) * pr;
        base = mix(base, vec3(0.30, 0.15, 0.075), ru * 0.75); gloss *= 1.0 - ru * 0.6;
        hgt = (nz(vec2(UV.y / 9.0, UV.x / 2.6) * 0.5).g - 0.5) * 0.03 - L * 0.01;
      } else {
        // 混凝土
        vec4 a = tri(0.045), b = tri(0.4); vec2 q = abs(fract(P.xz / 6.0) - 0.5) * 6.0; float L = ln(3.0 - max(q.x, q.y), 0.025, PX) * BW.y;
        base *= (0.80 + 0.34 * a.r) * (0.93 + 0.14 * b.b) * (1.0 - L * 0.4); hgt = b.b * 0.006 - L * 0.01;
      }
    } else if (ty < 14.5) {
      if (ty < 13.5) {
        // 葉叢
        vec4 a = tri(0.45), b = tri(1.9); float f = fade(0.12, PX);
        base *= (0.55 + 0.75 * a.g) * mix(1.0, 0.65 + 0.7 * b.b, f); hgt = (a.g * 0.12 + b.b * 0.05 * f); wrap = 0.36; trans = 0.28;
      } else {
        // 飛行甲板：止滑塗層與磨痕
        vec4 a = nz(UV * 0.013), b = nz(vec2(UV.x * 0.21, UV.y * 0.012)), c = nz(UV * 0.9);
        base *= (0.82 + 0.32 * a.r) * (0.86 + 0.28 * b.g) * (0.92 + 0.16 * c.b); hgt = c.b * 0.004;
      }
    } else if (ty < 15.5) {
      // 熔岩：黑殼 + 發光裂縫
      float s = max(sz, 0.1); vec4 a = tri(0.10 / s), b = tri(0.33 / s);
      float cr = 1.0 - smoothstep(0.0, 0.07 + 0.05 * sin(uTime * 1.3 + a.b * 9.0), abs(a.g * 0.7 + b.g * 0.3 - 0.5));
      base *= 0.6 + 0.8 * a.r; emi = max(emi, cr); base = mix(base, mix(vec3(1.0, 0.22, 0.02), vec3(1.0, 0.80, 0.30), cr * cr), cr); hgt = (a.r - cr * 0.4) * s * 0.25;
    } else {
      // 磚牆
      vec2 q = UV / vec2(0.24, 0.085); q.x += mod(floor(q.y), 2.0) * 0.5; vec2 id = floor(q), f = (q - id) * vec2(0.24, 0.085);
      float d = min(min(f.x, 0.24 - f.x), min(f.y, 0.085 - f.y)), fd = fade(0.08, PX);
      base *= mix(0.92, (0.72 + 0.5 * h2(id)) * mix(0.75, 1.0, smoothstep(0.004, 0.012, d)), fd); base = mix(base, vec3(0.55, 0.52, 0.48), (1.0 - smoothstep(0.004, 0.009, d)) * 0.6 * fd); hgt = smoothstep(0.003, 0.012, d) * 0.006 * fd;
    }
  } else if (ty < 18.5) {
    if (ty < 17.5) {
      // 羽毛：羽軸 + 斜向羽枝（u = 離羽軸距離，v = 沿羽軸）
      float s = max(sz, 0.004), k = (UV.y + abs(UV.x) * 0.85) / s, f = fade(s * 0.5, PX);
      float bar = 0.5 + 0.5 * sin(k * 6.2832), n = nz(UV / (s * 24.0)).g;
      base *= mix(1.0, 0.78 + 0.30 * bar, f) * (0.80 + 0.40 * n); base *= mix(0.72, 1.0, smoothstep(0.0, s * 0.8, abs(UV.x)) * f + 1.0 - f);
      hgt = bar * s * 0.05 * f; wrap = 0.26; trans = 0.12; sheen = 0.10;
    } else {
      // 翼膜：透光、血管
      float s = max(sz, 0.05); vec4 a = nz(UV / (s * 14.0)), b = nz(UV / (s * vec2(3.0, 7.5)) + a.rg * 0.5), c = nz(UV / (s * vec2(1.3, 3.2)) + a.gr * 0.4);
      float f = fade(s * 0.22, PX), f2 = fade(s * 0.08, PX), ve = (1.0 - smoothstep(0.0, 0.016, abs(b.g - 0.5))) * smoothstep(0.35, 0.62, a.b) * f + (1.0 - smoothstep(0.0, 0.020, abs(c.r - 0.5))) * 0.45 * f2;
      base *= (0.70 + 0.60 * a.r) * (0.94 + 0.12 * c.g) * (1.0 - ve * 0.26); base.r *= 1.0 + ve * 0.10; hgt = (a.g * 0.35 + ve * 0.03) * s * 0.16; wrap = 0.24; trans = 0.75;
    }
  } else if (ty < 20.5) {
    if (ty < 19.5) {
      vec4 a = tri(0.25), b = tri(3.1); base *= 0.92 + 0.12 * a.g; hgt = a.r * 0.10 + b.b * 0.006; wrap = 0.32; trans = 0.10;
      emi = max(emi, step(0.985, h2(floor(UV * 55.0))) * fade(0.05, PX) * 0.5);
    } else {
      // 窗格牆面：param 為樓層高度（0.5 = 3.3 m）
      vec2 c = vec2(0.62, 1.0) * (pr * 6.6), id = floor(UV / c), f = UV - id * c; vec2 q = abs(f - c * vec2(0.5, 0.52)) - c * vec2(0.36, 0.30);
      float d = max(q.x, q.y), in1 = 1.0 - smoothstep(-0.02 - PX, 0.02 + PX, d), hh = h2(id);
      vec4 a = tri(0.07); base *= 0.88 + 0.22 * a.r; base *= 1.0 - (1.0 - smoothstep(0.0, 0.12, abs(d))) * 0.25;
      vec3 gl = mix(vec3(0.07, 0.10, 0.13), vec3(0.16, 0.20, 0.23), hh); float on = step(mix(0.86, 0.42, max(uTod.x * 0.6, uTod.y)), hh); gl = mix(gl, vec3(0.95, 0.80, 0.48) * 0.55, on); emi = max(emi, on * in1 * max(uTod.x * 0.35, uTod.y) * 0.75 * (1.0 - BW.y));
      in1 *= 1.0 - BW.y; base = mix(base, gl, in1); gloss = mix(gloss, 0.92, in1); hgt = -in1 * 0.05;
    }
  } else if (ty < 21.5) {
    // 濕滑軟體：斑點、皺褶
    float s = max(sz, 0.05); vec4 a = tri(0.11 / s), b = tri(0.46 / s);
    float sp = smoothstep(0.56, 0.66, b.g), f = fade(s * 0.3, PX);
    base *= 0.66 + 0.66 * a.r; base = mix(base, base * vec3(1.45, 1.25, 1.15), sp * 0.55 * f); hgt = (a.g * 0.6 + b.b * 0.16 * f + sp * 0.05 * f) * s * 0.35; wrap = 0.24; trans = 0.10;
  } else if (ty < 22.5) {
    // 噴嘴魚鱗片
    vec4 b = nz(vec2(UV.x * 3.0, UV.y * 0.3)); base *= 0.75 + 0.45 * b.b; metal = max(metal, 0.7);
    base = mix(base, mix(vec3(0.36, 0.27, 0.20), vec3(0.20, 0.22, 0.32), b.g), 0.45);
  } else {
    // 帆布：細織紋、縫線、深淺斑，薄而透光
    vec4 a = nz(UV * 0.35), b = nz(UV * 2.3); float f = fade(0.012, PX);
    base *= 0.86 + 0.20 * a.g + 0.08 * b.b; base *= 1.0 + sin(UV.x * 1100.0) * sin(UV.y * 1100.0) * 0.08 * f; hgt = a.r * 0.010; wrap = 0.24; trans = 0.62;
  }
#else
  if (ty > 0.5 && ty < 1.5) {
    if (metal > 0.05) {
      float n = nz(P.xz * 0.045 + P.y * 0.03).r;
      float cam = step(emi, 0.5), a = step(0.50, n) * cam, b = step(n, 0.42) * cam;
      if (metal < 0.3) base *= mix(vec3(1.0), vec3(0.55, 0.70, 0.88), a) * mix(vec3(1.0), vec3(1.16, 1.12, 1.06), b);
      else if (metal < 0.5) base *= mix(vec3(1.0), vec3(0.62, 0.78, 0.66), a);
      else if (metal < 0.7) base = mix(mix(base, vec3(0.235, 0.165, 0.10), a), vec3(0.055), step(n, 0.38) * cam);
      else if (metal < 0.9) base = mix(base, vec3(0.43, 0.375, 0.25), a);
      else base *= mix(vec3(1.0), vec3(0.52, 0.56, 0.6), a);
      metal = 0.0; emi = 0.0;
    }
    if (pr > 0.02) { vec2 s2 = vec2(0.72, 1.0) * (0.35 + pr * 1.5); vec2 g = vec2(UV.x / s2.x + h1(floor(UV.y / s2.y)) * 3.0, UV.y / s2.y), f = abs(fract(g) - 0.5); vec2 e = (0.5 - f) * s2; base *= 1.0 - ln(min(e.x, e.y), 0.006, PX) * 0.4; }
  } else if (ty > 14.5 && ty < 15.5) {
    float s = max(sz, 0.1); float g = nz((P.xz + P.y) * 0.10 / s).g, cr = 1.0 - smoothstep(0.0, 0.07, abs(g - 0.5)); emi = max(emi, cr); base = mix(base, vec3(1.0, 0.45, 0.08), cr);
  } else if (ty > 19.5 && ty < 20.5) {
    vec2 c = vec2(0.62, 1.0) * (pr * 6.6), f = abs(fract(UV / c) - vec2(0.5, 0.52)); if (f.x < 0.36 && f.y < 0.30 && abs(LN.y) < 0.5) { base = vec3(0.10, 0.14, 0.17); gloss = 0.9; if (uTod.y > 0.01 && fract(sin(dot(floor(UV / c), vec2(12.99, 78.23))) * 43758.5) > 0.45) { base = vec3(0.95, 0.78, 0.45); emi = 0.7 * uTod.y; } }
  } else { float n = nz((P.xz + P.yy * 0.7) * 0.35).g; base *= 0.86 + 0.28 * n; }
  if (ty > 5.5 && ty < 6.5) wrap = 0.3; else if (ty > 16.5 && ty < 18.5) { wrap = 0.24; trans = ty > 17.5 ? 0.6 : 0.1; } else if (ty > 22.5 && ty < 23.5) { wrap = 0.24; trans = 0.55; }
#endif
  if (ty > 23.5) { // 單扇窗：顏色當亂數種子，夜裡隨機亮燈（每棟、每扇都不同）
    float q = fract(vCol.r * 419.0 + vCol.g * 733.0);
    base = vec3(0.10, 0.135, 0.17); gloss = 0.9; trans = 0.0; wrap = 0.10; hgt = 0.0;
    if (uTod.y + uTod.x > 0.01 && q > 0.40) { base = mix(vec3(1.0, 0.78, 0.44), vec3(0.82, 0.90, 1.0), step(0.88, q)); emi = 0.80 * max(uTod.y, uTod.x * 0.5); }
  }

  base *= uTint;
  if (uFin > 0.5 && (ty < 2.5 || ty > 21.5 && ty < 22.5)) { float lm = dot(base, vec3(0.299, 0.587, 0.114)); base = mix(vec3(0.62, 0.36, 0.06), vec3(1.0, 0.80, 0.34), clamp(0.30 + lm * 1.1, 0.0, 1.0)); metal = 0.92; gloss = 0.84; }   // 黃金塗裝
#ifdef BUMP
  if (hgt != 0.0) {
    vec3 dx = dFdx(vRel), dy = dFdy(vRel);
    float hx = dFdx(hgt), hy = dFdy(hgt);
    vec3 r1 = cross(dy, N), r2 = cross(N, dx);
    float det = dot(dx, r1);
    vec3 g = sign(det) * (hx * r1 + hy * r2);
    float gl = length(g), lim = abs(det) * 1.1;
    if (gl > lim) g *= lim / gl;
    N = normalize(abs(det) * N - g);
  }
#endif

  float nl = dot(N, uSunDir), nv = max(dot(N, V), 0.001);
  // 薄片透光：背光面改查朝陽側的陰影
  float sh = uShadow > 0.5 ? shadowAt(vRel, trans > 0.3 && dot(Ng, uSunDir) < 0.0 ? -Ng : Ng) : uShadow;
  float diff = clamp((nl + wrap) / (1.0 + wrap), 0.0, 1.0);
  vec3 sun = vec3(1.0, 0.955, 0.88) * sh;
  vec3 amb = mix(vec3(0.30, 0.285, 0.25), vec3(0.46, 0.545, 0.67), N.y * 0.5 + 0.5);
  // 環境光遮蔽帶一點底色反彈，避免死黑
  vec3 aoc = mix(vec3(ao), vec3(1.0), (1.0 - ao) * base * 0.55);
  vec3 dcol = base * (1.0 - metal * 0.85);
  vec3 col = dcol * (amb * 0.92 * aoc + sun * diff * 1.18 * mix(1.0, ao, 0.25));
  // 透光（翼膜、葉、耳朵）：太陽在背面時
  if (trans > 0.0) col += base * sun * trans * clamp(-nl * 0.9 + 0.1, 0.0, 1.0) * vec3(1.05, 0.9, 0.7);
  // 高光（Blinn-Phong，正規化）與天空反射
  gloss = clamp(gloss, 0.0, 1.0);
  vec3 F0 = mix(vec3(0.045), base, metal);
  vec3 H = normalize(uSunDir + V);
  float ex = exp2(2.0 + 8.0 * gloss), nh = max(dot(N, H), 0.0);
  vec3 spec = F0 * pow(nh, ex) * min((ex + 8.0) * 0.045, 9.0) * smoothstep(-0.02, 0.15, nl) * (0.45 + gloss);
  float fr = pow(1.0 - nv, 5.0);
  vec3 R = reflect(-V, N);
  vec3 env = mix(vec3(0.30, 0.31, 0.27), skyCol(R), smoothstep(-0.18, 0.12, R.y));
  env = mix(amb * 1.1, env, gloss);
  env = mix(env, vec3(dot(env, vec3(0.36))) * vec3(1.18, 1.12, 1.02), metal * 0.65);     // 金屬：環境反射偏中性，金色才不會發綠
  if (uFin > 0.5 && metal > 0.9) env = mix(env, tod(vec3(1.32, 1.20, 1.02)) * (0.34 + 1.05 * smoothstep(0.46, 0.0, abs(R.y - 0.12)) + 0.42 * clamp(R.y, 0.0, 1.0)), 0.80);
  vec3 Fe = F0 + (max(vec3(gloss * gloss), F0) - F0) * fr;
  col += spec * sun * 1.15;
  if (rimK > 0.0) col += base * amb * pow(1.0 - nv, 3.0) * rimK;
  if (sheen > 0.0) col += (base * 0.5 + 0.1) * amb * pow(1.0 - nv, 4.0) * sheen;
  col = tod(col) + env * Fe * (0.25 + 0.75 * gloss) * mix(ao, 1.0, 0.25);                       // 反射的天空已經是當下的天色
  col = mix(col + base * emi * 1.3, base * 1.28 + 0.04, smoothstep(0.30, 0.80, emi));          // 自發光：保留色相，不洗成白色
  col = min(col, vec3(0.70)) + 0.32 * (1.0 - exp(-max(col - 0.70, 0.0) / 0.32));                 // 亮部柔和壓縮，白色機體保留明暗層次
#ifdef GLASS_PASS
  float al = clamp(mix(pr, 1.0, fr * 0.85 * gloss + dot(spec, vec3(0.33)) * 0.6), 0.0, 1.0);
  col = fogOnly(col, vRel);
  gl_FragColor = vec4(col * al + env * (0.045 + 0.5 * fr) * 0.6 * gloss, al);
#else
  gl_FragColor = vec4(fogOnly(col, vRel), 1.0);
#endif
}`;
  }

  const GLOW_FS = PREC + COMMON + `
uniform vec3 uTint;
uniform float uIntensity;
varying vec3 vRel;
varying vec3 vNorm;
varying vec4 vCol;
varying vec4 vExt;
varying vec3 vLocal;
varying vec3 vLN;
varying vec3 vUVT;
void main() {
  vec3 v = normalize(-vRel);
  float rim = abs(dot(normalize(vNorm), v));
  float a = vCol.a * uIntensity * (0.35 + 0.65 * rim);
  a *= 1.0 - fogFactor(vRel);
  gl_FragColor = vec4(vCol.rgb * uTint * a, 1.0);
}`;

  Object.assign(FL.shaders, { OBJ_VS, OBJ_VSI, SHD_VSI, objFS, GLOW_FS, SHD_VS, SHD_FS, SHADOW, NOSHADOW });
})(window.FL);
