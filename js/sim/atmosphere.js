'use strict';
/* 國際標準大氣 ISA（0–30 km） */
(function (FL) {
  const R = 287.053, GAMMA = 1.4, G0 = 9.80665;
  const P0 = 101325, RHO0 = 1.225, A0 = 340.294;

  function atmosphere(h) {
    h = FL.clamp(h, -500, 30000);
    let T, p;
    if (h < 11000) {
      T = 288.15 - 0.0065 * h;
      p = P0 * Math.pow(T / 288.15, 5.25588);
    } else if (h < 20000) {
      T = 216.65;
      p = 22632.06 * Math.exp(-G0 / (R * T) * (h - 11000));
    } else {
      T = 216.65 + 0.001 * (h - 20000);
      p = 5474.89 * Math.pow(216.65 / T, 34.1632);
    }
    const rho = p / (R * T);
    const a = Math.sqrt(GAMMA * R * T);
    return { T, p, rho, a };
  }

  // 真空速 → 校正空速（m/s），使用可壓縮流公式
  function tasToCas(V, atm) {
    const M = V / atm.a;
    let qc;
    if (M < 1) qc = atm.p * (Math.pow(1 + 0.2 * M * M, 3.5) - 1);
    else qc = atm.p * (166.92158 * Math.pow(M, 7) / Math.pow(7 * M * M - 1, 2.5) - 1); // Rayleigh pitot
    return A0 * Math.sqrt(5 * (Math.pow(qc / P0 + 1, 2 / 7) - 1));
  }

  FL.atmosphere = atmosphere;
  FL.tasToCas = tasToCas;
  FL.G0 = G0;
  FL.RHO0 = RHO0;
  FL.units = { KT: 1.943844, FT: 3.28084, FPM: 196.8504, LB: 2.20462, NM: 1 / 1852 };
})(window.FL);
