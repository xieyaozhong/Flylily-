'use strict';
/* GLSL 著色器（WebGL 1 / GLSL ES 1.00） */
(function (FL) {
  const PREC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

  // 大氣：天空色、霧（指數高度霧，Inigo Quilez 公式）
  const COMMON = `
uniform vec3 uSunDir;
uniform float uCamY;
uniform float uFogFar;
uniform float uFogDensity;

vec3 hazeColor(vec3 rd) {
  float s = max(dot(rd, uSunDir), 0.0);
  // 大氣透視：遠景偏藍、朝太陽方向前向散射偏暖（成熟飛行遊戲的 aerial perspective）
  vec3 base = vec3(0.62, 0.73, 0.86);
  vec3 col = mix(base, vec3(0.98, 0.90, 0.78), pow(s, 3.0) * 0.38);
  return mix(col, vec3(1.0, 0.94, 0.82), pow(s, 14.0) * 0.45);
}
vec3 skyCol(vec3 rd) {
  float alt = clamp(uCamY / 18000.0, 0.0, 1.0);
  vec3 zen = mix(vec3(0.16, 0.36, 0.72), vec3(0.04, 0.11, 0.33), alt);
  vec3 mid = mix(vec3(0.42, 0.60, 0.84), vec3(0.16, 0.30, 0.58), alt);
  float t = pow(clamp(rd.y, 0.0, 1.0), 0.42);
  vec3 col = mix(hazeColor(rd), mid, smoothstep(0.0, 0.28, t));
  col = mix(col, zen, smoothstep(0.22, 0.95, t));
  float s = max(dot(rd, uSunDir), 0.0);
  col += vec3(1.0, 0.88, 0.7) * (pow(s, 10.0) * 0.20 + pow(s, 90.0) * 0.28);
  return col;
}
float fogFactor(vec3 rel) {
  float dist = length(rel);
  vec3 rd = rel / max(dist, 0.001);
  float b = 1.0 / 2200.0;
  float k = rd.y * b * dist;
  float amt;
  if (abs(k) < 0.0001) amt = uFogDensity * exp(-uCamY * b) * dist;
  else amt = uFogDensity * exp(-uCamY * b) * (1.0 - exp(-k)) / (rd.y * b);
  float f = 1.0 - exp(-max(amt, 0.0));
  return max(f, smoothstep(uFogFar * 0.62, uFogFar, dist));
}
vec3 applyFog(vec3 col, vec3 rel) {
  float f = fogFactor(rel);
  // 距離越遠越去飽和並偏藍，讓遠山自然分層而非整片糊掉
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(lum) * vec3(0.92, 0.99, 1.10), f * f * 0.45);
  return mix(col, hazeColor(normalize(rel)), f);
}
`;

  /* ---------- 天空 ---------- */
  const SKY_VS = `
attribute vec2 aPos;
uniform mat4 uInvViewProj;
varying vec3 vRay;
void main() {
  gl_Position = vec4(aPos, 0.99999, 1.0);
  vec4 p = uInvViewProj * vec4(aPos, 1.0, 1.0);
  vRay = p.xyz / p.w;
}`;
  const SKY_FS = PREC + COMMON + `
varying vec3 vRay;
void main() {
  vec3 rd = normalize(vRay);
  vec3 col;
  if (rd.y < 0.0) col = hazeColor(rd) * mix(1.0, 0.92, clamp(-rd.y * 4.0, 0.0, 1.0));
  else col = skyCol(rd);
  float s = max(dot(rd, uSunDir), 0.0);
  col += vec3(1.0, 0.97, 0.9) * smoothstep(0.99955, 0.9998, s) * 3.0;
  col += vec3(1.0, 0.9, 0.75) * pow(s, 300.0) * 0.6;
  // 程序化卷雲絲：拉長的解析條紋，僅在中高空淡淡出現，成本數次三角函數
  if (rd.y > 0.03) {
    vec2 sp = rd.xz / (rd.y + 0.22);
    float cu = dot(sp, vec2(0.80, 0.60)), cv = dot(sp, vec2(-0.60, 0.80));
    float band = sin(cv * 5.2 + sin(cu * 1.25) * 1.6) * sin(cu * 0.55 - cv * 0.8);
    float cir = smoothstep(0.45, 0.95, band) * smoothstep(0.03, 0.20, rd.y) * (1.0 - smoothstep(0.42, 0.78, rd.y));
    col = mix(col, vec3(0.98, 0.99, 1.0), cir * 0.10);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

  /* ---------- 地形 ---------- */
  const TERRAIN_VS = `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute float aH;
uniform mat4 uViewProj;
uniform vec3 uOffset;
uniform vec2 uOrigin;
varying vec3 vRel;
varying vec3 vNorm;
varying float vH;
varying vec2 vWorld;
void main() {
  vec3 rel = aPos + uOffset;
  vRel = rel;
  vNorm = aNorm;
  vH = aH;
  vWorld = aPos.xz + uOrigin;
  gl_Position = uViewProj * vec4(rel, 1.0);
}`;

  function terrainFS(deriv, low) {
    return (deriv ? '#extension GL_OES_standard_derivatives : enable\n' : '#define fwidth(x) (vec2(0.05))\n') + (low ? '#define LOWQ 1\n' : '') + PREC + COMMON + `
uniform sampler2D uNoise;
uniform float uTime;
uniform float uCloudCover;
uniform float uCloudMid;
uniform vec2 uWind;
varying vec3 vRel;
varying vec3 vNorm;
varying float vH;
varying vec2 vWorld;

float thash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float boxw(vec2 p, vec2 c, vec2 h, float w) {
  vec2 d = abs(p - c) - h;
  float dist = max(d.x, d.y);
  return 1.0 - smoothstep(-w, w, dist);
}

vec3 airport(vec3 col, vec2 p, float w, float n3) {
  vec3 asphalt = vec3(0.20, 0.20, 0.21) * (0.9 + 0.2 * n3);
  vec3 concrete = vec3(0.50, 0.50, 0.48) * (0.92 + 0.14 * n3);
  float tw = boxw(p, vec2(182.0, 0.0), vec2(11.5, 1464.0), w);
  tw = max(tw, boxw(p, vec2(100.0, 1452.0), vec2(93.0, 11.5), w));
  tw = max(tw, boxw(p, vec2(100.0, -1452.0), vec2(93.0, 11.5), w));
  tw = max(tw, boxw(p, vec2(100.0, 0.0), vec2(93.0, 11.5), w));
  float ap = boxw(p, vec2(365.0, -50.0), vec2(175.0, 310.0), w);
  col = mix(col, concrete * 0.9, tw);
  col = mix(col, concrete, ap);
  // 停機坪接縫
  vec2 g = abs(fract(p / 7.5) - 0.5);
  col *= 1.0 - ap * 0.12 * (1.0 - smoothstep(0.0, w / 7.5 + 0.01, min(0.5 - g.x, 0.5 - g.y)));
  float tcl = boxw(p, vec2(182.0, 0.0), vec2(0.15, 1452.0), w);
  tcl = max(tcl, boxw(p, vec2(96.0, 1452.0), vec2(86.0, 0.15), w));
  tcl = max(tcl, boxw(p, vec2(96.0, -1452.0), vec2(86.0, 0.15), w));
  tcl = max(tcl, boxw(p, vec2(96.0, 0.0), vec2(86.0, 0.15), w));
  col = mix(col, vec3(0.80, 0.64, 0.12), tcl * 0.9);

  float rw = boxw(p, vec2(0.0), vec2(22.5, 1500.0), w);
  float ax = abs(p.x), az = abs(p.y);
  // 輪胎痕
  float tire = smoothstep(1420.0, 1320.0, az) * smoothstep(850.0, 1050.0, az) * (1.0 - smoothstep(2.0, 7.0, abs(ax - 3.5))) * (0.4 + 0.6 * n3);
  asphalt *= 1.0 - 0.45 * tire;
  col = mix(col, asphalt, rw);
  float m = 0.0;
  m = max(m, boxw(vec2(ax, p.y), vec2(21.6, 0.0), vec2(0.45, 1500.0), w));         // 邊線
  float dz = abs(mod(p.y + 1500.0, 60.0) - 18.0) - 18.0;                        // 中線虛線
  m = max(m, boxw(p, vec2(0.0), vec2(0.45, 1380.0), w) * (1.0 - smoothstep(-w, w, dz)));
  float dx = abs(mod(ax - 2.7, 3.6) - 0.9) - 0.9;                                 // 跑道頭琴鍵線
  m = max(m, boxw(vec2(ax, az), vec2(11.7, 1479.0), vec2(9.0, 15.0), w) * (1.0 - smoothstep(-w, w, dx)));
  m = max(m, boxw(vec2(ax, az), vec2(10.5, 1100.0), vec2(4.5, 25.0), w));        // 瞄準點
  m = max(m, boxw(vec2(ax, az), vec2(7.5, 1350.0), vec2(0.9, 11.0), w));          // 接地區標記
  m = max(m, boxw(vec2(ax, az), vec2(11.0, 1350.0), vec2(0.9, 11.0), w));
  m = max(m, boxw(vec2(ax, az), vec2(7.5, 900.0), vec2(0.9, 11.0), w));
  m = max(m, boxw(vec2(ax, az), vec2(11.0, 900.0), vec2(0.9, 11.0), w));
  m = max(m, boxw(vec2(ax, az), vec2(9.0, 750.0), vec2(0.9, 11.0), w));
  col = mix(col, vec3(0.88, 0.88, 0.86), m * rw * (0.85 + 0.15 * n3));
  return col;
}

float cloudDens(vec2 w) {
  float b = texture2D(uNoise, (w - uWind) / 23000.0).a * 0.62
          + texture2D(uNoise, (w - uWind * 1.3) / 7000.0).r * 0.28
          + texture2D(uNoise, w / 1900.0).g * 0.10;
  return smoothstep(uCloudCover, uCloudCover + 0.16, b);
}

void main() {
  vec3 n = normalize(vNorm);
  float slope = 1.0 - n.y;
  vec2 w = vWorld;
  float pw = length(fwidth(w)) * 0.7 + 0.0005;
  float dist = length(vRel);
  float micro = (1.0 - smoothstep(1.2, 5.0, pw)) * (1.0 - smoothstep(3500.0, 10000.0, dist)); // 近距離微細節，遠處淡出防閃爍
  float n1 = texture2D(uNoise, w / 3100.0).r;
  float n2 = texture2D(uNoise, w / 420.0).g;
  float n3 = texture2D(uNoise, w / 37.0).b;
  vec3 grassA = vec3(0.27, 0.36, 0.17), grassB = vec3(0.47, 0.47, 0.27);
#ifdef LOWQ
  vec3 col = mix(grassA, grassB, smoothstep(0.3, 0.7, n1));
#else
  float n4 = texture2D(uNoise, w / 11000.0).g;
  vec3 col = mix(grassA, grassB, smoothstep(0.3, 0.7, n1 * 0.7 + n4 * 0.3));
  // 農田（低地）
  float farm = (1.0 - smoothstep(150.0, 400.0, vH)) * smoothstep(0.45, 0.55, n4);
  vec2 cell = floor(w / vec2(380.0, 260.0));
  float fh = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
  col = mix(col, mix(vec3(0.42, 0.45, 0.22), vec3(0.55, 0.50, 0.32), fh), farm * 0.6);
  // 作物列紋 + 田界樹籬（低空速度感的主要來源）
  float rows = 0.5 + 0.5 * sin((fh > 0.5 ? w.x : w.y) * 0.55 + fh * 20.0);
  col *= 1.0 + farm * micro * (rows - 0.5) * 0.09;
  vec2 fuv = fract(w / vec2(380.0, 260.0));
  float edge = min(min(fuv.x * 380.0, (1.0 - fuv.x) * 380.0), min(fuv.y * 260.0, (1.0 - fuv.y) * 260.0));
  col = mix(col, vec3(0.16, 0.24, 0.12), farm * (1.0 - smoothstep(2.0, 8.0, edge)) * 0.55);
  // 乾草斑塊：打破大片均一綠色
  col = mix(col, vec3(0.58, 0.53, 0.31), smoothstep(0.62, 0.80, n2 * 0.6 + n4 * 0.4) * (1.0 - smoothstep(500.0, 1100.0, vH)) * 0.35);
#endif
  float forest = smoothstep(0.50, 0.60, n1 * 0.55 + n2 * 0.45) * (1.0 - smoothstep(1350.0, 1800.0, vH)) * (1.0 - smoothstep(0.30, 0.45, slope));
  // 森林樹冠斑駁：16m 格狀明暗，近看有樹冠顆粒感而非平塗色塊
  float canopy = thash(floor(w / 16.0)) * 0.6 + n3 * 0.4;
  col = mix(col, mix(vec3(0.09, 0.16, 0.08), vec3(0.24, 0.34, 0.16), canopy), forest * (0.55 + 0.45 * micro));
  vec3 rock = mix(vec3(0.40, 0.37, 0.33), vec3(0.56, 0.53, 0.49), n2);
  rock *= 0.93 + 0.12 * sin(vH * 0.045 + n2 * 5.0); // 岩層條紋
  rock = mix(rock, vec3(0.60, 0.57, 0.50), smoothstep(0.18, 0.30, slope) * (1.0 - smoothstep(0.38, 0.52, slope)) * 0.35); // 碎石坡
  float rk = smoothstep(0.30, 0.48, slope + max(vH - 1700.0, 0.0) / 2500.0 + (n2 - 0.5) * 0.15);
  col = mix(col, rock, rk);
  float snow = smoothstep(2050.0, 2350.0, vH + (n2 - 0.5) * 500.0) * (1.0 - smoothstep(0.50, 0.68, slope));
  col = mix(col, vec3(0.93, 0.95, 0.98), snow);
  float sand = 1.0 - smoothstep(3.0, 12.0, vH + (n3 - 0.5) * 6.0);
  float wet = 1.0 - smoothstep(0.2, 2.4, vH); // 潮間帶濕沙較深、偏褐
  vec3 sandCol = mix(vec3(0.76, 0.70, 0.53), vec3(0.52, 0.45, 0.34), wet) * (0.92 + 0.16 * n2);
  col = mix(col, sandCol, sand);
  col *= 0.86 + 0.28 * n3;

  if (abs(w.x) < 700.0 && abs(w.y) < 1700.0) col = airport(col, w, pw, n3);

#ifndef LOWQ
  // 微地形 bump：用細節噪聲梯度擾動法線，低空掠過時有地面起伏感（機場鋪面除外）
  if (vH > 1.0 && micro > 0.01 && !(abs(w.x) < 700.0 && abs(w.y) < 1700.0)) {
    float hx = texture2D(uNoise, (w + vec2(7.0, 0.0)) / 37.0).b;
    float hz = texture2D(uNoise, (w + vec2(0.0, 7.0)) / 37.0).b;
    n = normalize(n + vec3((n3 - hx) * 0.55, 0.0, (n3 - hz) * 0.55) * micro * (1.0 - sand));
  }
#endif
  float diff = clamp((dot(n, uSunDir) + 0.16) / 1.16, 0.0, 1.0); // wrap diffuse 柔化低多邊形面
#ifdef LOWQ
  float cs = 1.0;
#else
  vec2 sh = w + uSunDir.xz / max(uSunDir.y, 0.2) * (uCloudMid - vH);
  float cs = 1.0 - 0.5 * cloudDens(sh);
#endif
  vec3 amb = mix(vec3(0.36, 0.34, 0.30), vec3(0.44, 0.53, 0.66), n.y * 0.5 + 0.5); // 半球環境光
  vec3 lit = col * (amb * 0.62 + col * 0.16 + vec3(1.0, 0.95, 0.86) * diff * 1.05 * cs); // + 地表反彈
  lit *= 1.0 - slope * 0.10 * (1.0 - diff); // 陡坡凹處簡易 AO
#ifndef LOWQ
  // 雪面閃爍：近距離格狀 glint
  float glint = step(0.997, thash(floor(w / 3.0))) * snow * micro * diff;
  lit += vec3(1.0) * glint * 0.7;
#endif

  if (vH < 1.0) {
    float depth = max(-vH, 0.0);
    vec2 wv = w * 0.0042 + uTime * vec2(0.011, 0.007);
    vec2 wv2 = w * 0.021 - uTime * vec2(0.017, 0.023);
    float wfade = 1.0 - smoothstep(1500.0, 14000.0, length(vRel));
    float wfade2 = 1.0 - smoothstep(600.0, 3500.0, dist); // 近距離細波紋
    vec2 wv3 = w * 0.085 + uTime * vec2(0.045, -0.038);
    vec3 wn = normalize(vec3(
      ((texture2D(uNoise, wv).g - 0.5) * 0.5 + (texture2D(uNoise, wv2).b - 0.5) * 0.35 + (texture2D(uNoise, wv3).b - 0.5) * 0.30 * wfade2) * wfade, 1.0,
      ((texture2D(uNoise, wv + 0.37).g - 0.5) * 0.5 + (texture2D(uNoise, wv2 + 0.61).b - 0.5) * 0.35 + (texture2D(uNoise, wv3 + 0.43).b - 0.5) * 0.30 * wfade2) * wfade));
    vec3 rd = normalize(vRel);
    vec3 rf = reflect(rd, wn);
    rf.y = abs(rf.y);
    float fres = 0.035 + 0.965 * pow(1.0 - max(dot(-rd, wn), 0.0), 5.0);
    // 深淺三段：淺灘透沙色 → 近岸綠松石 → 深海藍
    vec3 wc = mix(vec3(0.16, 0.42, 0.38), vec3(0.05, 0.27, 0.32), smoothstep(0.0, 9.0, depth));
    wc = mix(wc, vec3(0.012, 0.075, 0.15), smoothstep(9.0, 60.0, depth));
    vec3 water = mix(wc * (0.6 + 0.4 * cs), skyCol(rf), fres);
    float glit = texture2D(uNoise, wv2 * 2.7).r;
    water += vec3(1.0, 0.95, 0.85) * (pow(max(dot(rf, uSunDir), 0.0), 160.0) * 1.5
           + pow(max(dot(rf, uSunDir), 0.0), 800.0) * 3.2 * (0.4 + 0.6 * glit)) * cs; // 太陽反光路徑 + 閃爍
#ifndef LOWQ
    float fn = texture2D(uNoise, w * 0.05 + uTime * 0.02).r;
    float foam = (1.0 - smoothstep(0.0, 2.5, depth)) * smoothstep(0.45, 0.75, fn);
    // 拍岸浪帶：沿水深等高線向岸推進的泡沫波前
    float wave = smoothstep(0.55, 0.95, 0.5 + 0.5 * sin(depth * 2.4 - uTime * 1.5 + fn * 5.0));
    foam = max(foam, (1.0 - smoothstep(0.0, 4.5, depth)) * wave * smoothstep(0.35, 0.7, fn) * 0.8);
    water = mix(water, vec3(0.82, 0.86, 0.88), foam * 0.65);
#endif
    lit = mix(lit, water, 1.0 - smoothstep(-0.6, 0.6, vH));
  }

  gl_FragColor = vec4(applyFog(lit, vRel), 1.0);
}`;
  }

  /* ---------- 物件（飛機、建築） ---------- */
  const OBJ_VS = `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec4 aCol;
uniform mat4 uViewProj;
uniform mat4 uModel;
varying vec3 vRel;
varying vec3 vNorm;
varying vec4 vCol;
varying vec3 vLocal;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vRel = w.xyz;
  vNorm = (uModel * vec4(aNorm, 0.0)).xyz;
  vCol = aCol;
  vLocal = aPos;
  gl_Position = uViewProj * w;
}`;
  const OBJ_FS = PREC + COMMON + `
uniform vec3 uTint;
uniform float uShadow;
uniform float uDetail;
varying vec3 vRel;
varying vec3 vNorm;
varying vec4 vCol;
varying vec3 vLocal;
// 程序化蒙皮細節（面板線/風化）：無 UV 貼圖，用機體座標在 shader 生成，
// 借鑑成熟飛行遊戲以 normal/roughness 貼圖呈現面板線的做法，成本僅數次 ALU。
float panelLine(float p, float spacing) {
  float f = abs(fract(p / spacing + 0.5) - 0.5) * spacing;
  return 1.0 - smoothstep(0.012, 0.045, f);
}
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec3 n = normalize(vNorm);
  vec3 v = normalize(-vRel);
  if (dot(n, v) < 0.0) n = -n;
  // wrap diffuse：柔和明暗交界，避免低多邊形硬切面
  float diff = clamp((dot(n, uSunDir) + 0.28) / 1.28, 0.0, 1.0);
  diff = diff * diff * (0.35 + 0.65 * diff) * uShadow;
  vec3 h = normalize(uSunDir + v);
  float gloss = vCol.a;
  float spec = pow(max(dot(n, h), 0.0), mix(18.0, 140.0, gloss)) * mix(0.10, 1.35, gloss) * uShadow;
  // 半球環境光：天空藍（上）+ 地面暖色反彈（下）
  vec3 amb = mix(vec3(0.34, 0.31, 0.27), vec3(0.48, 0.56, 0.68), n.y * 0.5 + 0.5);
  vec3 base = vCol.rgb;
  if (uDetail > 0.01 && gloss < 0.9) {
    float lum = dot(base, vec3(0.333));
    float distFade = 1.0 - smoothstep(180.0, 650.0, length(vRel));
    float amt = uDetail * distFade * smoothstep(0.10, 0.22, lum);
    if (amt > 0.003) {
      float ring = panelLine(vLocal.z, 1.15);                       // 機身框線
      float span = panelLine(vLocal.x, 1.35) * step(0.55, abs(n.y)); // 翼面蒙皮線
      float ang = atan(vLocal.y, vLocal.x);
      float lon = panelLine(ang * 0.85, 0.45) * (1.0 - smoothstep(0.9, 1.45, length(vLocal.xy))); // 機身縱向線
      float line = max(ring, max(span, lon * 0.8));
      // 風化：格狀色差 + 沿氣流方向的污漬
      float cell = hash21(floor(vec2(vLocal.z * 0.9, ang * 2.2)));
      float streak = hash21(vec2(floor(ang * 9.0), floor(vLocal.z * 0.35)));
      base *= 1.0 + amt * ((cell - 0.5) * 0.07 + (streak - 0.5) * 0.05 - line * 0.20);
    }
  }
  vec3 col = base * uTint * (amb * 0.82 + vec3(1.0, 0.96, 0.9) * diff * 0.98);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);
  // 座艙罩（gloss≈1）：強 Fresnel 天空反射；塗裝面只給弱環境反射
  float envK = gloss > 0.9 ? 0.85 : gloss * 0.55;
  col = mix(col, skyCol(reflect(-v, n)) * 0.95, fres * envK);
  col += spec * vec3(1.0, 0.97, 0.92);
  gl_FragColor = vec4(applyFog(col, vRel), 1.0);
}`;

  /* ---------- 發光（後燃器火焰） ---------- */
  const GLOW_FS = PREC + COMMON + `
uniform vec3 uTint;
uniform float uIntensity;
varying vec3 vRel;
varying vec3 vNorm;
varying vec4 vCol;
varying vec3 vLocal;
void main() {
  vec3 v = normalize(-vRel);
  float rim = abs(dot(normalize(vNorm), v));
  float a = vCol.a * uIntensity * (0.35 + 0.65 * rim);
  a *= 1.0 - fogFactor(vRel);
  gl_FragColor = vec4(vCol.rgb * uTint * a, 1.0);
}`;

  /* ---------- 粒子 ---------- */
  const PART_VS = `
attribute vec3 aPos;
attribute vec3 aUV;
attribute vec4 aCol;
uniform mat4 uViewProj;
varying vec3 vUV;
varying vec4 vCol;
varying vec3 vRel;
void main() {
  vUV = aUV; vCol = aCol; vRel = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;
  const PART_FS = PREC + COMMON + `
uniform float uAdditive;
varying vec3 vUV;
varying vec4 vCol;
varying vec3 vRel;
void main() {
  float a;
  if (vUV.z < 0.5) {
    float r = length(vUV.xy);
    a = 1.0 - smoothstep(0.25, 1.0, r);
  } else {
    a = (1.0 - smoothstep(0.2, 1.0, abs(vUV.x))) * (1.0 - smoothstep(0.6, 1.0, abs(vUV.y)));
  }
  a *= vCol.a;
  if (a < 0.003) discard;
  float f = fogFactor(vRel);
  if (uAdditive > 0.5) {
    gl_FragColor = vec4(vCol.rgb * a * (1.0 - f), 1.0);
  } else {
    vec3 c = mix(vCol.rgb, hazeColor(normalize(vRel)), f);
    gl_FragColor = vec4(c, a);
  }
}`;

  /* ---------- 雲層 ---------- */
  const CLOUD_VS = `
attribute vec2 aPos;
uniform mat4 uViewProj;
uniform vec3 uCenter;
uniform vec2 uCenterWorld;
uniform float uSize;
varying vec3 vRel;
varying vec2 vWorld;
void main() {
  vec3 rel = uCenter + vec3(aPos.x * uSize, 0.0, aPos.y * uSize);
  vRel = rel;
  vWorld = uCenterWorld + aPos * uSize;
  gl_Position = uViewProj * vec4(rel, 1.0);
}`;
  const CLOUD_FS = PREC + COMMON + `
uniform sampler2D uNoise;
uniform vec2 uWind;
uniform float uCover;
uniform float uThresh;
uniform float uLayer;
uniform float uLayerY;
varying vec3 vRel;
varying vec2 vWorld;
float cdens(vec2 w) {
  float b = texture2D(uNoise, (w - uWind) / 23000.0).a * 0.62
          + texture2D(uNoise, (w - uWind * 1.3) / 7000.0).r * 0.28
          + texture2D(uNoise, w / 1900.0).g * 0.10;
  return smoothstep(uCover, uCover + 0.16, b);
}
void main() {
  vec2 w = vWorld;
  float d = cdens(w);
  float a = smoothstep(uThresh, uThresh + 0.3, d);
  if (a < 0.01) discard;
  // 假自陰影：朝太陽方向的雲越厚，本處越暗（一次額外取樣換體積感）
  float dSun = cdens(w + uSunDir.xz * 1100.0);
  float shade = clamp(1.0 - max(dSun - d, 0.0) * 0.85 - d * 0.18, 0.55, 1.0);
  bool above = uCamY > uLayerY;
  vec3 top = vec3(1.02, 1.0, 0.98);
  vec3 bot = vec3(0.50, 0.55, 0.64);
  float lightK = clamp(uLayer * 0.75 + 0.2 + (above ? 0.12 : -0.05), 0.0, 1.0);
  vec3 col = mix(bot, top, lightK) * shade;
  col *= 1.0 - (d - uThresh) * 0.22 * (1.0 - uLayer);
  vec3 rd = normalize(vRel);
  float sunAmt = max(dot(rd, uSunDir), 0.0);
  // 銀邊：薄雲邊緣朝太陽透光
  col += vec3(1.0, 0.94, 0.84) * (pow(sunAmt, 10.0) * (1.0 - a) * 0.55 + pow(sunAmt, 60.0) * (1.0 - a) * 0.9);
  a *= smoothstep(0.0, 0.07, abs(rd.y));
  a *= 0.9;
  col = applyFog(col, vRel);
  a *= 1.0 - smoothstep(uFogFar * 0.55, uFogFar * 0.92, length(vRel));
  gl_FragColor = vec4(col, a);
}`;

  FL.shaders = { SKY_VS, SKY_FS, TERRAIN_VS, terrainFS, OBJ_VS, OBJ_FS, GLOW_FS, PART_VS, PART_FS, CLOUD_VS, CLOUD_FS };
})(window.FL);
