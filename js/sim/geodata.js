'use strict';
/*
 * 模型與模擬共用的尺寸：航艦甲板（碰撞 / 降落判定）、螺旋槳與旋翼位置、巨獸骨架、龍的骨節
 *  外觀在 js/render/hd_*.js；這裡只有數字，node 測試也會載入
 */
(function (FL) {
  // 飛機旋轉部件：網格、位置、旋轉軸、轉速（rad/s）
  const PARTS = {
    TU95: [[7.5, -0.55, -4.265], [15.5, -0.35, 1.113]].flatMap(([x, y, z]) => [1, -1].flatMap(s => [   // 同軸反轉
      { mesh: 'prop4', pos: [x * s, y, z], axis: 'z', rate: 9 }, { mesh: 'prop4', pos: [x * s, y, z + 0.6], axis: 'z', rate: -9 }])),
    MI24: [{ mesh: 'rotor5', pos: [0, 2.4, -0.6], axis: 'y', rate: -25 }, { mesh: 'trotor3', pos: [0.4, 2.3, 9.0], axis: 'x', rate: 60 }],
    UAV: [{ mesh: 'prop2', pos: [0, 0, 3.85], axis: 'z', rate: 40 }]
  };
  // 巨人、巨怪觸手、巨鷹（單位長度 × k）、巨龍
  const GIANT = { thigh: 34, shin: 34, uarm: 30, farm: 32, torso: 46, hipW: 14, shoulderW: 27, neck: 4 };
  const TENT = { n: 9, L: 12.5, r0: 4.2 };
  const tentR = (i) => TENT.r0 * Math.pow(1 - i / (TENT.n + 0.6), 1.15);
  const EAGLE = { k: 28, sh: [0.085, 0.045, -0.1], arm: 0.4, hand: 0.27, hip: [0.055, -0.075, 0.07] };
  const DRAGON = {
    neck: { n: 5, L: 12, r0: 6.8, r1: 4.4 }, tail: { n: 10, L: 10, r0: 7.4, r1: 0.9 }, body: { front: -26, back: 26 }, head: 25,
    sh: [8.5, 7, -12], arm: 40, hip: [7, -6, 14],
    fingers: [[-0.16, 54], [0.2, 50], [0.52, 44], [0.86, 36]]   // [角度（0 = 正向外，越大越往後）, 長度]
  };
  // 甲板幾何（本地座標：x 右舷、z 往船艉為正、原點在水線）
  const CARRIER = {
    CVN: {
      top: 19.5, bottom: 15.5, len: 334,
      rects: [[-22, 24, -150, 162], [-14, 16, -166, -150], [-37, -22, -40, 110]],     // [x0, x1, z0, z1]
      hull: [-20, 20, -164, 158, -11, 15.5],                                          // [x0, x1, z0, z1, y0, y1]
      island: [12, 22, -22, 30, 19.5, 50],
      wires: [112, 124, 136, 148], wireX: -14,                                        // 攔截索（斜角甲板）
      catX: -4, catZ0: -30, catZ1: -164,                                              // 彈射器軌道
      land: { x0: -6, z0: 160, x1: -30, z1: -30 }                                     // 斜角降落區中線（船艉 → 船艏）
    },
    CVR: {
      top: 19.5, bottom: 15.5, len: 306, ramp: 7.5,
      rects: [[-20, 20, -120, 152], [-33, -20, -30, 100]],
      skiZ: [-152, -120],
      hull: [-19, 19, -150, 148, -10, 15.5],
      island: [12, 21, -12, 46, 19.5, 58],
      catZ0: -40, catZ1: -150
    }
  };
  FL.geodata = { PARTS, GIANT, TENT, tentR, EAGLE, DRAGON, CARRIER };
})(window.FL);
