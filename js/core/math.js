'use strict';
/*
 * 數學工具：向量、四元數、4x4 矩陣
 * 座標系：x = 東, y = 上, z = 南（北方為 -z）
 * 機體座標：機頭 = -z, 機背 = +y, 右翼 = +x
 */
window.FL = window.FL || {};
(function (FL) {
  const DEG = Math.PI / 180;

  class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new Vec3(this.x, this.y, this.z); }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
    scale(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
    addScaled(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
    dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
    cross(v) {
      return new Vec3(this.y * v.z - this.z * v.y, this.z * v.x - this.x * v.z, this.x * v.y - this.y * v.x);
    }
    lenSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
    len() { return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z); }
    normalize() {
      const l = this.len();
      if (l > 1e-12) { this.x /= l; this.y /= l; this.z /= l; }
      return this;
    }
    dist(v) {
      const dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z;
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    static add(a, b) { return new Vec3(a.x + b.x, a.y + b.y, a.z + b.z); }
    static sub(a, b) { return new Vec3(a.x - b.x, a.y - b.y, a.z - b.z); }
    static scale(a, s) { return new Vec3(a.x * s, a.y * s, a.z * s); }
    static lerp(a, b, t) { return new Vec3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t); }
    static norm(a) { return a.clone().normalize(); }
  }

  class Quat {
    constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
    copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
    clone() { return new Quat(this.x, this.y, this.z, this.w); }
    mul(b) {
      const a = this;
      return new Quat(
        a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
        a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
        a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
        a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z);
    }
    normalize() {
      const l = Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z + this.w * this.w) || 1;
      this.x /= l; this.y /= l; this.z /= l; this.w /= l;
      return this;
    }
    conj() { return new Quat(-this.x, -this.y, -this.z, this.w); }
    rotate(v) {
      const x = this.x, y = this.y, z = this.z, w = this.w;
      const tx = 2 * (y * v.z - z * v.y), ty = 2 * (z * v.x - x * v.z), tz = 2 * (x * v.y - y * v.x);
      return new Vec3(
        v.x + w * tx + (y * tz - z * ty),
        v.y + w * ty + (z * tx - x * tz),
        v.z + w * tz + (x * ty - y * tx));
    }
    invRotate(v) {
      const x = -this.x, y = -this.y, z = -this.z, w = this.w;
      const tx = 2 * (y * v.z - z * v.y), ty = 2 * (z * v.x - x * v.z), tz = 2 * (x * v.y - y * v.x);
      return new Vec3(
        v.x + w * tx + (y * tz - z * ty),
        v.y + w * ty + (z * tx - x * tz),
        v.z + w * tz + (x * ty - y * tx));
    }
    forward() { return this.rotate(new Vec3(0, 0, -1)); }
    up() { return this.rotate(new Vec3(0, 1, 0)); }
    right() { return this.rotate(new Vec3(1, 0, 0)); }
    // 以機體角速度（模型軸，rad/s）積分
    integrate(w, dt) {
      const ang = Math.sqrt(w.x * w.x + w.y * w.y + w.z * w.z) * dt;
      if (ang < 1e-12) return this;
      const s = Math.sin(ang / 2) / (ang / dt);
      const dq = new Quat(w.x * s, w.y * s, w.z * s, Math.cos(ang / 2));
      const r = this.mul(dq).normalize();
      return this.copy(r);
    }
    // 航向(北=0, 順時針), 俯仰, 滾轉(右翼下為正)
    euler() {
      const f = this.forward(), r = this.right(), u = this.up();
      const pitch = Math.asin(clamp(f.y, -1, 1));
      let hdg = Math.atan2(f.x, -f.z);
      if (hdg < 0) hdg += 2 * Math.PI;
      const roll = Math.atan2(-r.y, u.y);
      return { hdg, pitch, roll };
    }
    static axisAngle(ax, ang) {
      const s = Math.sin(ang / 2);
      return new Quat(ax.x * s, ax.y * s, ax.z * s, Math.cos(ang / 2));
    }
    static fromEuler(hdg, pitch, roll) {
      return Quat.axisAngle(new Vec3(0, 1, 0), -hdg)
        .mul(Quat.axisAngle(new Vec3(1, 0, 0), pitch))
        .mul(Quat.axisAngle(new Vec3(0, 0, 1), -roll));
    }
    // 讓 -z 指向 fwd，+y 盡量接近 up
    static lookRotation(fwd, up) {
      const z = Vec3.scale(fwd, -1).normalize();
      let x = up.cross(z);
      if (x.lenSq() < 1e-8) x = new Vec3(1, 0, 0).cross(z);
      x.normalize();
      const y = z.cross(x);
      return Quat.fromBasis(x, y, z);
    }
    static fromBasis(x, y, z) {
      const m00 = x.x, m01 = y.x, m02 = z.x;
      const m10 = x.y, m11 = y.y, m12 = z.y;
      const m20 = x.z, m21 = y.z, m22 = z.z;
      const tr = m00 + m11 + m22;
      let q;
      if (tr > 0) {
        const s = Math.sqrt(tr + 1.0) * 2;
        q = new Quat((m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s);
      } else if (m00 > m11 && m00 > m22) {
        const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
        q = new Quat(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s);
      } else if (m11 > m22) {
        const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
        q = new Quat((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s);
      } else {
        const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
        q = new Quat((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
      }
      return q.normalize();
    }
    static slerp(a, b, t) {
      let cos = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
      let bx = b.x, by = b.y, bz = b.z, bw = b.w;
      if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
      if (cos > 0.9995) {
        return new Quat(a.x + (bx - a.x) * t, a.y + (by - a.y) * t, a.z + (bz - a.z) * t, a.w + (bw - a.w) * t).normalize();
      }
      const th = Math.acos(cos), s = Math.sin(th);
      const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
      return new Quat(a.x * wa + bx * wb, a.y * wa + by * wb, a.z * wa + bz * wb, a.w * wa + bw * wb);
    }
  }

  // 4x4 矩陣（column-major，Float32Array）
  const Mat4 = {
    create() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; },
    perspective(out, fovy, aspect, near, far) {
      const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
      out.fill(0);
      out[0] = f / aspect; out[5] = f;
      out[10] = (far + near) * nf; out[11] = -1;
      out[14] = 2 * far * near * nf;
      return out;
    },
    // 模型矩陣：旋轉 q、平移 t、縮放 s
    fromRT(out, q, t, s = 1) {
      const x = q.x, y = q.y, z = q.z, w = q.w;
      const x2 = x + x, y2 = y + y, z2 = z + z;
      const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2;
      const wx = w * x2, wy = w * y2, wz = w * z2;
      out[0] = (1 - (yy + zz)) * s; out[1] = (xy + wz) * s; out[2] = (xz - wy) * s; out[3] = 0;
      out[4] = (xy - wz) * s; out[5] = (1 - (xx + zz)) * s; out[6] = (yz + wx) * s; out[7] = 0;
      out[8] = (xz + wy) * s; out[9] = (yz - wx) * s; out[10] = (1 - (xx + yy)) * s; out[11] = 0;
      out[12] = t.x; out[13] = t.y; out[14] = t.z; out[15] = 1;
      return out;
    },
    // 只有旋轉的視圖矩陣（相機相對渲染）
    viewRot(out, q) {
      return Mat4.fromRT(out, q.conj(), new Vec3(0, 0, 0), 1);
    },
    mul(out, a, b) {
      const r = new Float32Array(16);
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          r[j * 4 + i] = a[i] * b[j * 4] + a[4 + i] * b[j * 4 + 1] + a[8 + i] * b[j * 4 + 2] + a[12 + i] * b[j * 4 + 3];
        }
      }
      out.set(r);
      return out;
    },
    // 從 viewProj 取出視錐平面（法向朝內）
    frustumPlanes(m) {
      const p = [];
      const add = (a, b, c, d) => { const l = Math.hypot(a, b, c); p.push([a / l, b / l, c / l, d / l]); };
      add(m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]);
      add(m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]);
      add(m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]);
      add(m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]);
      add(m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]);
      return p;
    },
    // 轉換點（含透視除法），回傳 [x,y,z,w]
    project(m, x, y, z) {
      const X = m[0] * x + m[4] * y + m[8] * z + m[12];
      const Y = m[1] * x + m[5] * y + m[9] * z + m[13];
      const Z = m[2] * x + m[6] * y + m[10] * z + m[14];
      const W = m[3] * x + m[7] * y + m[11] * z + m[15];
      return [X, Y, Z, W];
    }
  };

  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function wrapPi(a) {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  }
  // 指數趨近（與幀率無關）
  function approach(cur, target, rate, dt) { return target + (cur - target) * Math.exp(-rate * dt); }
  function moveToward(cur, target, maxStep) {
    if (cur < target) return Math.min(cur + maxStep, target);
    return Math.max(cur - maxStep, target);
  }
  function angleBetween(a, b) {
    const d = a.dot(b) / (a.len() * b.len() || 1);
    return Math.acos(clamp(d, -1, 1));
  }
  function rand(a, b) { return a + Math.random() * (b - a); }

  Object.assign(FL, { DEG, Vec3, Quat, Mat4, clamp, lerp, smoothstep, wrapPi, approach, moveToward, angleBetween, rand });
})(window.FL);
