/**
 * Cross-Platform Gyroscope Tilt + Accelerometer Shake + Desktop Cursor Engine
 *
 * - Mobile (iOS Safari 13+ & Android Chrome):
 *     * Gyroscope tilt drives fluid gravity
 *     * Linear acceleration drives shake detection
 * - Desktop / Browser (no gyroscope):
 *     * Moving the cursor anywhere shifts fluid gravity smoothly in that direction
 *       and creates an interactive alien fluid wake
 *     * Moving the cursor quickly side-to-side triggers the shake event
 */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export class SensorEngine {
  constructor(callbacks = {}) {
    this.onGravity = callbacks.onGravity || (() => {});
    this.onShake = callbacks.onShake || (() => {});
    this.onPointerWake = callbacks.onPointerWake || (() => {});
    this.onStatusChange = callbacks.onStatusChange || (() => {});

    this.shakeThreshold = 13.5; // m/s^2 for mobile accelerometer
    this.shakeCooldownMs = 800;
    this._lastShakeTime = 0;
    this._recentPeakTime = 0;

    // Smoothed gravity vector
    this.gx = 0;
    this.gy = -0.92;
    this.gz = 0;
    this._hasDeviceOrientation = false;
    this._hasDeviceMotion = false;

    // Desktop cursor tracking & side-to-side shake detector
    this._bound = false;
    this._lastPtrX = null;
    this._lastPtrY = null;
    this._lastPtrT = 0;
    this._cursorDirX = 0; // -1 left, +1 right
    this._cursorStrokeDist = 0;
    this._cursorReversals = []; // timestamps of fast side-to-side reversals

    this._handleOrientation = this._onDeviceOrientation.bind(this);
    this._handleMotion = this._onDeviceMotion.bind(this);
    this._handlePointerMove = this._onPointerMove.bind(this);
    this._handlePointerDown = this._onPointerDown.bind(this);
  }

  setShakeThreshold(val) {
    this.shakeThreshold = clamp(Number(val) || 13.5, 6, 30);
  }

  /**
   * Bind listeners immediately on page load so cursor & Android/non-gated gyro work right away.
   */
  bindListeners() {
    if (this._bound) return;
    this._bound = true;
    window.addEventListener('deviceorientation', this._handleOrientation, true);
    window.addEventListener('devicemotion', this._handleMotion, true);
    window.addEventListener('pointermove', this._handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', this._handlePointerDown, { passive: true });
    this.onStatusChange('CURSOR / READY');
  }

  /**
   * Must be called inside a user gesture (click / tap) so iOS Safari grants permissions.
   */
  async requestPermissionsAndStart() {
    this.bindListeners();

    let motionStatus = 'ok';
    let orientStatus = 'ok';

    try {
      if (
        typeof DeviceMotionEvent !== 'undefined' &&
        typeof DeviceMotionEvent.requestPermission === 'function'
      ) {
        motionStatus = await DeviceMotionEvent.requestPermission();
      }
    } catch {
      motionStatus = 'error';
    }

    try {
      if (
        typeof DeviceOrientationEvent !== 'undefined' &&
        typeof DeviceOrientationEvent.requestPermission === 'function'
      ) {
        orientStatus = await DeviceOrientationEvent.requestPermission();
      }
    } catch {
      orientStatus = 'error';
    }

    if (motionStatus === 'denied' && orientStatus === 'denied') {
      this.onStatusChange('CURSOR / TOUCH');
    } else if (motionStatus === 'granted' || orientStatus === 'granted') {
      this.onStatusChange('iOS GYRO');
    }
  }

  _onDeviceOrientation(e) {
    if (e.beta === null || e.gamma === null) return;
    if (!this._hasDeviceOrientation) {
      this._hasDeviceOrientation = true;
      this.onStatusChange('GYRO LIVE');
    }

    const betaRad = (e.beta * Math.PI) / 180;
    const gammaRad = (e.gamma * Math.PI) / 180;

    let rawX = Math.sin(gammaRad);
    let rawY = -Math.sin(betaRad) * Math.cos(gammaRad);
    let rawZ = -Math.cos(betaRad) * Math.cos(gammaRad);

    const screenAngle = (window.screen?.orientation?.angle ?? window.orientation ?? 0);
    if (screenAngle === 90) {
      const tmp = rawX;
      rawX = -rawY;
      rawY = tmp;
    } else if (screenAngle === -90 || screenAngle === 270) {
      const tmp = rawX;
      rawX = rawY;
      rawY = -tmp;
    }

    const alpha = 0.24;
    this.gx += (clamp(rawX, -1, 1) - this.gx) * alpha;
    this.gy += (clamp(rawY, -1, 1) - this.gy) * alpha;
    this.gz += (clamp(rawZ * 0.45, -0.6, 0.6) - this.gz) * alpha;

    this.onGravity(this.gx, this.gy, this.gz);
  }

  _onDeviceMotion(e) {
    this._hasDeviceMotion = true;

    const acc = e.acceleration;
    const accG = e.accelerationIncludingGravity;
    let linearMag = 0;

    if (acc && (acc.x !== null || acc.y !== null || acc.z !== null)) {
      linearMag = Math.hypot(acc.x || 0, acc.y || 0, acc.z || 0);
    } else if (accG && (accG.x !== null || accG.y !== null || accG.z !== null)) {
      const mag = Math.hypot(accG.x || 0, accG.y || 0, accG.z || 0);
      linearMag = Math.abs(mag - 9.81);
    }

    if (!this._hasDeviceOrientation && accG && accG.x !== null) {
      const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
      const sign = isIOS ? 1 : -1;
      const gx = clamp((accG.x * sign) / 9.81, -1, 1);
      const gy = clamp((accG.y * sign) / 9.81, -1, 1);
      const gz = clamp(((accG.z || 0) * sign) / 9.81, -0.5, 0.5);
      this.gx += (gx - this.gx) * 0.2;
      this.gy += (gy - this.gy) * 0.2;
      this.gz += (gz - this.gz) * 0.2;
      this.onGravity(this.gx, this.gy, this.gz);
    }

    const now = performance.now();
    if (now - this._lastShakeTime < this.shakeCooldownMs) return;

    const isStrongPeak = linearMag >= this.shakeThreshold;
    const isMediumPeak = linearMag >= this.shakeThreshold * 0.78;

    if (isStrongPeak) {
      this._lastShakeTime = now;
      this._recentPeakTime = 0;
      this.onShake(linearMag);
    } else if (isMediumPeak) {
      if (this._recentPeakTime && now - this._recentPeakTime < 380) {
        this._lastShakeTime = now;
        this._recentPeakTime = 0;
        this.onShake(linearMag);
      } else {
        this._recentPeakTime = now;
      }
    }
  }

  _onPointerDown(e) {
    if (e.target.closest('#magician-drawer') || e.target.closest('#entry-overlay')) return;
    if (!this._hasDeviceOrientation) {
      this._applyCursorGravity(e.clientX, e.clientY, 0, 0);
    }
  }

  _onPointerMove(e) {
    if (this._hasDeviceOrientation) return;
    if (e.target.closest('#magician-drawer') || e.target.closest('#entry-overlay')) return;

    const now = performance.now();
    const x = e.clientX;
    const y = e.clientY;

    let vx = 0;
    let vy = 0;
    if (this._lastPtrX !== null) {
      const dtSec = Math.max(0.004, (now - this._lastPtrT) / 1000);
      const dx = x - this._lastPtrX;
      const dy = y - this._lastPtrY;
      vx = dx / dtSec; // px/s
      vy = -dy / dtSec; // px/s (Three.js Y-up)

      // Detect rapid side-to-side cursor shake!
      this._detectCursorShake(dx, dy, dtSec, now);
    }

    this._lastPtrX = x;
    this._lastPtrY = y;
    this._lastPtrT = now;

    this._applyCursorGravity(x, y, vx, vy);
  }

  _applyCursorGravity(clientX, clientY, vxPx, vyPx) {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);

    // Normalized cursor position relative to viewport center (-1..+1)
    const nx = clamp((clientX / w) * 2 - 1, -1, 1);
    const ny = clamp(1 - (clientY / h) * 2, -1, 1);

    // Smooth gravity pull toward cursor direction (full 360-degree tilt feel!)
    const targetGx = nx * 1.15;
    const targetGy = ny * 1.15;
    const alpha = 0.28;
    this.gx += (clamp(targetGx, -1.1, 1.1) - this.gx) * alpha;
    this.gy += (clamp(targetGy, -1.1, 1.1) - this.gy) * alpha;
    this.gz = 0;

    this.onGravity(this.gx, this.gy, this.gz);

    // Pass local wake velocity scaled to world units
    const worldVx = (vxPx / w) * 14;
    const worldVy = (vyPx / h) * 14;
    this.onPointerWake(nx, ny, worldVx, worldVy);
  }

  _detectCursorShake(dx, dy, dtSec, now) {
    // Ignore tiny jitter or pauses > 220ms
    if (dtSec > 0.22) {
      this._cursorDirX = 0;
      this._cursorStrokeDist = 0;
      this._cursorReversals.length = 0;
      return;
    }

    const speedX = Math.abs(dx) / dtSec;
    const horizDominant = Math.abs(dx) >= Math.abs(dy) * 0.65;
    if (!horizDominant || Math.abs(dx) < 3) return;

    const dir = dx > 0 ? 1 : -1;

    if (this._cursorDirX === 0) {
      this._cursorDirX = dir;
      this._cursorStrokeDist = Math.abs(dx);
      return;
    }

    if (dir === this._cursorDirX) {
      this._cursorStrokeDist += Math.abs(dx);
    } else {
      // Direction reversed! Count as a shake reversal if previous stroke was brisk & wide enough
      const minStroke = Math.max(36, window.innerWidth * 0.035);
      if (this._cursorStrokeDist >= minStroke && speedX >= 420) {
        this._cursorReversals.push(now);
      }
      this._cursorDirX = dir;
      this._cursorStrokeDist = Math.abs(dx);
    }

    // Keep only reversals inside a 580ms rolling window
    const windowMs = 580;
    while (this._cursorReversals.length > 0 && now - this._cursorReversals[0] > windowMs) {
      this._cursorReversals.shift();
    }

    // 3 rapid side-to-side reversals within 580ms triggers Shake!
    if (this._cursorReversals.length >= 3 && now - this._lastShakeTime >= this.shakeCooldownMs) {
      this._lastShakeTime = now;
      this._cursorReversals.length = 0;
      this._cursorStrokeDist = 0;
      this.onShake(20.0);
    }
  }
}
