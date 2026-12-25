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
uniform vec2 uTod;       // 天色：x 黃昏、y 夜晚（0 = 白天）
uniform vec4 uLamp;      // 夜間投光燈（大廳停機位）：xyz = 相對鏡頭的位置、w = 強度（0 = 沒開）

// 受光面的天色調整：黃昏染橘紫、夜晚去飽和偏藍變暗；自發光與光點不經過這裡
vec3 tod(vec3 c) {
  c = mix(c, c * vec3(0.98, 0.70, 0.55) + vec3(0.012, 0.0, 0.028), uTod.x * 0.9);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  return mix(c, mix(vec3(l), c, 0.45) * vec3(0.205, 0.270, 0.430), uTod.y);
}
// 同上，但投光燈照得到的地方保留原色（暖白光），離燈越遠越回到夜色
vec3 todAt(vec3 c, vec3 rel) {
  vec3 t = tod(c);
  if (uLamp.w <= 0.0) return t;
  vec3 d = (rel - uLamp.xyz) * vec3(1.0, 0.45, 1.0);
  float k = uLamp.w * (1.0 - smoothstep(0.30, 1.0, length(d) / 62.0));
  return mix(t, c * vec3(0.93, 0.85, 0.70), k);
}
vec3 hazeColor(vec3 rd) {
  float s = max(dot(rd, uSunDir), 0.0);
  // 大氣透視：遠景偏藍、朝太陽方向前向散射偏暖（成熟飛行遊戲的 aerial perspective）
  vec3 base = vec3(0.62, 0.73, 0.86);
  vec3 col = mix(base, vec3(0.98, 0.90, 0.78), pow(s, 3.0) * 0.38);
  col = mix(col, vec3(1.0, 0.94, 0.82), pow(s, 14.0) * 0.45);
  float g = s * 0.5 + 0.5 * max(dot(normalize(rd.xz + 0.0001), normalize(uSunDir.xz + 0.0001)) * 0.5 + 0.5, 0.0);
  col = mix(col, mix(vec3(0.40, 0.33, 0.46), vec3(1.02, 0.55, 0.26), pow(g, 2.2)), uTod.x);
  return mix(col, vec3(0.078, 0.112, 0.190) + vec3(0.07, 0.08, 0.10) * pow(s, 6.0), uTod.y);
}
vec3 skyCol(vec3 rd) {
  float alt = clamp(uCamY / 18000.0, 0.0, 1.0);
  vec3 zen = mix(vec3(0.16, 0.36, 0.72), vec3(0.04, 0.11, 0.33), alt);
  vec3 mid = mix(vec3(0.42, 0.60, 0.84), vec3(0.16, 0.30, 0.58), alt);
  zen = mix(mix(zen, vec3(0.10, 0.15, 0.33), uTod.x), vec3(0.010, 0.020, 0.058), uTod.y);
  mid = mix(mix(mid, vec3(0.54, 0.37, 0.42), uTod.x), vec3(0.034, 0.056, 0.122), uTod.y);
  float t = pow(clamp(rd.y, 0.0, 1.0), 0.42);
  vec3 col = mix(hazeColor(rd), mid, smoothstep(0.0, mix(0.28, 0.52, alt * alt), t)); // 越高，地平線的大氣光帶越寬
  col = mix(col, zen, smoothstep(0.22, 0.95, t));
  float s = max(dot(rd, uSunDir), 0.0);
  col += mix(vec3(1.0, 0.88, 0.7), vec3(1.0, 0.55, 0.25), uTod.x) * (pow(s, 10.0) * 0.20 + pow(s, 90.0) * 0.28) * (1.0 - uTod.y * 0.90);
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
vec3 fogOnly(vec3 col, vec3 rel) {
  float f = fogFactor(rel);
  // 距離越遠越去飽和並偏藍，讓遠山自然分層而非整片糊掉
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(lum) * vec3(0.92, 0.99, 1.10), f * f * 0.45);
  return mix(col, hazeColor(normalize(rel)), f);
}
vec3 applyFog(vec3 col, vec3 rel) { return fogOnly(tod(col), rel); }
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
  float day = 1.0 - uTod.y;
  col += mix(vec3(1.0, 0.97, 0.9), vec3(1.0, 0.62, 0.30), uTod.x) * smoothstep(0.99955 - uTod.x * 0.0004, 0.9998 - uTod.x * 0.0003, s) * 3.0 * day;
  col += mix(vec3(1.0, 0.9, 0.75), vec3(1.0, 0.52, 0.18), uTod.x) * pow(s, 300.0) * 0.6 * day;
  // 夜空：星星、銀河、月亮
  if (uTod.y > 0.01 && rd.y > -0.02) {
    vec3 q = rd * 300.0, id = floor(q), fr = fract(q) - 0.5;
    float h = fract(sin(dot(id, vec3(12.9898, 78.233, 37.719))) * 43758.5453), h2 = fract(h * 977.31);
    float mw = 1.0 - smoothstep(0.0, 0.34, abs(dot(rd, normalize(vec3(0.62, 0.35, 0.70))) + 0.06 * sin(rd.x * 9.0 + rd.z * 5.0)));
    float st = step(0.9880 - mw * 0.022, h) * smoothstep(0.46, 0.08, length(fr)) * (0.22 + 1.15 * h2 * h2 * h2);
    float hz = smoothstep(0.0, 0.22, rd.y);
    vec3 sc = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.86, 0.70), step(0.6, h2));
    float mn = 0.5 + 0.5 * sin(rd.x * 23.0 + sin(rd.z * 17.0) * 2.0) * sin(rd.y * 19.0 + rd.z * 11.0);
    col += (sc * st * 1.3 + vec3(0.075, 0.085, 0.125) * mw * mw * (0.45 + 0.55 * mn)) * hz * uTod.y;
    vec3 mx = normalize(cross(uSunDir, vec3(0.0, 1.0, 0.0))), my = cross(mx, uSunDir);
    vec2 mp = vec2(dot(rd, mx), dot(rd, my)) / 0.030;
    float r = length(mp), disc = (1.0 - smoothstep(0.96, 1.0, r)) * step(0.0, dot(rd, uSunDir));
    float cr = 0.86 + 0.14 * sin(mp.x * 4.1 + 1.0) * sin(mp.y * 5.3 + mp.x * 2.0) - 0.16 * (1.0 - smoothstep(0.10, 0.34, length(mp - vec2(-0.32, 0.28)))) - 0.14 * (1.0 - smoothstep(0.08, 0.26, length(mp - vec2(0.30, -0.12)))) - 0.12 * (1.0 - smoothstep(0.05, 0.22, length(mp - vec2(-0.05, -0.52))));
    col = mix(col, vec3(0.98, 0.96, 0.88) * cr * (0.72 + 0.28 * sqrt(max(0.0, 1.0 - r * r))), disc * uTod.y);
    col += vec3(0.30, 0.34, 0.42) * (pow(s, 260.0) * 0.55 + pow(s, 28.0) * 0.10) * uTod.y;
  }
  // 程序化卷雲絲：拉長的解析條紋，僅在中高空淡淡出現，成本數次三角函數
  if (rd.y > 0.03) {
    vec2 sp = rd.xz / (rd.y + 0.22);
    float cu = dot(sp, vec2(0.80, 0.60)), cv = dot(sp, vec2(-0.60, 0.80));
    float band = sin(cv * 5.2 + sin(cu * 1.25) * 1.6) * sin(cu * 0.55 - cv * 0.8);
    float cir = smoothstep(0.45, 0.95, band) * smoothstep(0.03, 0.20, rd.y) * (1.0 - smoothstep(0.42, 0.78, rd.y));
    col = mix(col, tod(vec3(0.98, 0.99, 1.0)), cir * 0.10);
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

  function terrainFS(deriv, low, shadow) {
    return (deriv ? '#extension GL_OES_standard_derivatives : enable\n' : '#define fwidth(x) (vec2(0.05))\n') + (low ? '#define LOWQ 1\n' : '') + PREC + COMMON + (shadow ? FL.shaders.SHADOW : FL.shaders.NOSHADOW) + `
uniform sampler2D uNoise;
uniform sampler2D uBurn;     // 森林大火的燒痕圖：r = 焦黑程度、a = 正在燒的火光（fire.js）
uniform vec4 uBurnMap;       // xy = 圖的原點（世界座標）、z = 1 / 邊長、w = 有沒有這張圖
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
  // 森林樹冠斑駁：遠處用 16m 格狀明暗表現樹冠顆粒感
  float canopy = mix(texture2D(uNoise, w / 73.0).g, thash(floor(w / 16.0)), smoothstep(1300.0, 2600.0, dist)) * 0.6 + n3 * 0.4; // 近處有立體樹，不需要方格
  col = mix(col, mix(vec3(0.09, 0.16, 0.08), vec3(0.24, 0.34, 0.16), canopy), forest * (0.55 + 0.45 * micro));
  vec2 burn = vec2(0.0);
  if (uBurnMap.w > 0.5) { vec4 bt = texture2D(uBurn, (w - uBurnMap.xy) * uBurnMap.z); burn = vec2(bt.r, bt.a); }
  col = mix(col, vec3(0.055, 0.048, 0.042) * (0.65 + 0.7 * n3), burn.x * 0.93);      // 焦土
  vec3 rock = mix(vec3(0.40, 0.37, 0.33), vec3(0.56, 0.53, 0.49), n2);
  rock *= 1.0 + (0.12 * sin(vH * 0.045 + n2 * 5.0 + n1 * 16.0) - 0.07) * (1.0 - smoothstep(2500.0, 11000.0, dist)); // 岩層條紋（遠處淡出，避免整齊橫紋）
  rock = mix(rock, vec3(0.60, 0.57, 0.50), smoothstep(0.18, 0.30, slope) * (1.0 - smoothstep(0.38, 0.52, slope)) * 0.35); // 碎石坡
  float rk = smoothstep(0.30, 0.48, slope + max(vH - 1700.0, 0.0) / 2500.0 + (n2 - 0.5) * 0.15);
  col = mix(col, rock, rk);
  float gully = texture2D(uNoise, w / 1150.0).b;
  float snow = smoothstep(1980.0, 2420.0, vH + (n2 - 0.5) * 460.0 + (n1 - 0.5) * 900.0 + (gully - 0.5) * 620.0 - slope * 260.0 - n.z * 110.0) * (1.0 - smoothstep(0.50, 0.68, slope)); // 雪線隨地形、坡向起伏
  col = mix(col, vec3(0.93, 0.95, 0.98), snow);
  float sand = 1.0 - smoothstep(3.0, 12.0, vH + (n3 - 0.5) * 6.0);
  float wet = 1.0 - smoothstep(0.2, 2.4, vH); // 潮間帶濕沙較深、偏褐
  vec3 sandCol = mix(vec3(0.76, 0.70, 0.53), vec3(0.52, 0.45, 0.34), wet) * (0.92 + 0.16 * n2);
  col = mix(col, sandCol, sand);
  col *= 0.86 + 0.28 * n3;
#ifndef LOWQ
  if (dist < 1400.0) { // 低空近看：草叢與碎石顆粒，依像素大小淡出
    float g1 = texture2D(uNoise, w / 7.3).b - 0.5, g2 = texture2D(uNoise, w.yx / 1.9 + 0.31).r - 0.5, k1 = 1.0 - smoothstep(0.10, 0.55, pw), k2 = 1.0 - smoothstep(0.025, 0.14, pw), veg = (1.0 - rk) * (1.0 - snow) * (1.0 - sand);
    col *= 1.0 + (g1 * 0.62 * k1 + g2 * 0.70 * k2) * mix(0.45, 1.0, veg);
    col = mix(col, col * vec3(1.16, 1.06, 0.78), clamp(g1 * 2.2, 0.0, 1.0) * k1 * veg * 0.7);
  }
#endif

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
  float os = shadowAt(vRel, vNorm);            // 飛機、車輛、建築的近距離陰影
  cs *= os;
  vec3 amb = mix(vec3(0.36, 0.34, 0.30), vec3(0.44, 0.53, 0.66), n.y * 0.5 + 0.5); // 半球環境光
  vec3 lit = col * (amb * 0.62 + col * 0.16 + vec3(1.0, 0.95, 0.86) * diff * 1.05 * cs); // + 地表反彈
  lit *= 1.0 - slope * 0.10 * (1.0 - diff); // 陡坡凹處簡易 AO
#ifndef LOWQ
  // 雪面閃爍：近距離格狀 glint
  float glint = step(0.997, thash(floor(w / 3.0))) * snow * micro * diff;
  lit += vec3(1.0) * glint * 0.7;
#endif

  float wk = 0.0; vec3 refl = vec3(0.0);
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
    vec3 water = wc * (0.6 + 0.4 * cs) * (1.0 - fres);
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
    wk = 1.0 - smoothstep(-0.6, 0.6, vH); lit = mix(lit, water, wk); refl = skyCol(rf) * fres;
#ifndef LOWQ
    refl *= 1.0 - foam * 0.65;
#endif
  }
  // 水面倒映的天空已經是當下天色，不再套一次夜色
  gl_FragColor = vec4(fogOnly(todAt(lit, vRel) + refl * wk + vec3(1.0, 0.36, 0.07) * burn.y * (0.30 + 0.45 * n3) * (1.0 - wk), vRel), 1.0);      // 火場的地面火光（夜裡也看得到）
}`;
  }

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
    vec3 c = mix(tod(vCol.rgb), hazeColor(normalize(vRel)), f);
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

  // 物件（材質化）著色器在 material.js
  FL.shaders = { PREC, COMMON, SKY_VS, SKY_FS, TERRAIN_VS, terrainFS, PART_VS, PART_FS, CLOUD_VS, CLOUD_FS };
})(window.FL);
