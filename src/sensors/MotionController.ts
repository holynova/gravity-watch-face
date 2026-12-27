export type ControlMode = 'sensor' | 'simulated' | 'demo';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface MotionSnapshot {
  mode: ControlMode;
  needsPermission: boolean;
  permissionDenied: boolean;
  sensorActive: boolean;
  /** Physics-world acceleration vector (scaled for cannon-es world units) */
  gravity: Vec3Like;
  /** True Earth gravity in SI units (m/s², magnitude ~9.81 when still) */
  gravitySI: Vec3Like;
  /** Unit vector pointing in Earth's gravity direction (clean, shake-filtered, used for lighting) */
  gravityUnit: Vec3Like;
  /** Normalized XY tilt projection for UI indicators (-1..1) */
  tilt: { x: number; y: number };
  kineticLevel: number;
}

export interface MotionCallbacks {
  onShake?: (strength: number) => void;
  onUpdate?: (snapshot: MotionSnapshot) => void;
}

/** Standard Earth gravitational acceleration (m/s²) */
const EARTH_G_SI = 9.80665;
// Legacy display scale for telemetry. PhysicsWorld converts SI using the active scene.
const WORLD_GRAVITY_SCALE = 36.0;
const SI_TO_WORLD = WORLD_GRAVITY_SCALE / EARTH_G_SI;

export class MotionController {
  private mode: ControlMode = 'simulated';
  private needsPermission = false;
  private permissionDenied = false;
  private sensorActive = false;
  private listenersBound = false;

  // Auto-calibrated sign between iOS (+1) and W3C/Android (-1) DeviceMotionEvent conventions
  private accelSign: 1 | -1;
  private signCalibrated = false;
  private lastOriVector: { x: number; y: number } | null = null;

  // Default natural handheld angle (~51° upright: sin ≈ 0.78, cos ≈ 0.626)
  private rawTilt = { x: 0, y: -0.78 };
  private simTilt = { x: 0, y: -0.78 };

  // Clean unit Earth-gravity direction (used both for static gravity & world-locked lighting)
  private targetGUnit: Vec3Like = { x: 0, y: -0.78, z: -0.6258 };
  private smoothGUnit: Vec3Like = { x: 0, y: -0.78, z: -0.6258 };

  // Continuous real-time inertial acceleration from wrist translation/braking (m/s²)
  private inertialSI: Vec3Like = { x: 0, y: 0, z: 0 };

  // Output physics acceleration (world units/s²) & SI telemetry (m/s²)
  private smoothGWorld: Vec3Like = {
    x: 0,
    y: -0.78 * WORLD_GRAVITY_SCALE,
    z: -0.6258 * WORLD_GRAVITY_SCALE,
  };
  private smoothGSI: Vec3Like = {
    x: 0,
    y: -0.78 * EARTH_G_SI,
    z: -0.6258 * EARTH_G_SI,
  };

  private kineticLevel = 0;
  private lastShakeMs = 0;
  private lastSensorMs = 0;
  private prevAccel = { x: 0, y: 0, z: 0, ready: false };
  private demoPhase = 0;
  private callbacks: MotionCallbacks;

  private readonly keysDown = new Set<string>();

  constructor(callbacks: MotionCallbacks = {}) {
    this.callbacks = callbacks;

    const dm = window.DeviceMotionEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    const isTouchCapable =
      'ontouchstart' in window || navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
    this.needsPermission = !window.GravityDevice && isTouchCapable && typeof dm?.requestPermission === 'function';

    const ua = navigator.userAgent || '';
    const isAppleMobile = /iPhone|iPad|iPod/i.test(ua);
    this.accelSign = isAppleMobile ? 1 : -1;

    if (!window.GravityDevice && !this.needsPermission && 'DeviceMotionEvent' in window) {
      this.bindSensorListeners();
    }

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.clearKeys);
  }

  private handleKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.code === 'Space') {
      if (e.target instanceof HTMLElement && e.target.closest('button, a, input')) return;
      e.preventDefault();
      this.callbacks.onShake?.(1.1);
      return;
    }
    if (e.code.startsWith('Arrow')) e.preventDefault();
    this.keysDown.add(e.code);
  };

  private clearKeys = () => this.keysDown.clear();

  private handleKeyUp = (e: KeyboardEvent) => {
    this.keysDown.delete(e.code);
  };

  async requestPermission(): Promise<boolean> {
    if (!this.needsPermission) {
      this.bindSensorListeners();
      return true;
    }

    try {
      const dm = window.DeviceMotionEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      const doEvt = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };

      const dmState = dm.requestPermission ? await dm.requestPermission() : 'granted';
      if (doEvt?.requestPermission) {
        try {
          await doEvt.requestPermission();
        } catch {
          // Optional orientation stream; DeviceMotion alone suffices
        }
      }

      if (dmState === 'granted') {
        this.needsPermission = false;
        this.permissionDenied = false;
        this.bindSensorListeners();
        this.emitUpdate();
        return true;
      }

      this.permissionDenied = true;
      this.emitUpdate();
      return false;
    } catch {
      this.permissionDenied = true;
      this.emitUpdate();
      return false;
    }
  }

  private bindSensorListeners(): void {
    if (this.listenersBound) return;
    this.listenersBound = true;
    window.addEventListener('devicemotion', this.onDeviceMotion, { passive: true });
    window.addEventListener('deviceorientation', this.onDeviceOrientation, { passive: true });
  }

  private getScreenAngle(): number {
    const angle = window.screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0;
    return ((angle % 360) + 360) % 360;
  }

  private rotateByScreen(x: number, y: number): [number, number] {
    const angle = this.getScreenAngle();
    if (angle === 90) return [-y, x];
    if (angle === 180) return [-x, -y];
    if (angle === 270) return [y, -x];
    return [x, y];
  }

  private onDeviceOrientation = (e: DeviceOrientationEvent) => {
    if (e.beta === null || e.gamma === null) return;
    const rad = Math.PI / 180;
    const beta = e.beta * rad;
    const gamma = e.gamma * rad;

    // Exact downward gravity projection on screen XY plane
    const gx = Math.sin(gamma);
    const gy = -Math.sin(beta) * Math.cos(gamma);
    const [rx, ry] = this.rotateByScreen(gx, gy);
    this.lastOriVector = { x: rx, y: ry };
  };

  private onDeviceMotion = (e: DeviceMotionEvent) => {
    const ag = e.accelerationIncludingGravity;
    if (!ag || (ag.x === null && ag.y === null && ag.z === null)) return;

    const rawX = ag.x ?? 0;
    const rawY = ag.y ?? 0;
    const rawZ = ag.z ?? 0;

    // Ignore dummy all-zero events sent by desktop Chrome
    if (Math.abs(rawX) < 0.001 && Math.abs(rawY) < 0.001 && Math.abs(rawZ) < 0.001) return;

    if (!this.sensorActive) {
      this.sensorActive = true;
      if (this.mode !== 'demo') {
        this.mode = 'sensor';
      }
    }

    const now = performance.now();
    const sensorDt = this.lastSensorMs > 0 ? Math.min(0.1, Math.max(0.004, (now - this.lastSensorMs) / 1000)) : 0.016;
    this.lastSensorMs = now;

    const [sx, sy] = this.rotateByScreen(rawX, rawY);

    // Auto-calibrate iOS vs Android W3C gravity sign once orientation sample is present
    if (!this.signCalibrated && this.lastOriVector) {
      const oriMag = Math.hypot(this.lastOriVector.x, this.lastOriVector.y);
      const accMag = Math.hypot(sx, sy);
      if (oriMag > 0.2 && accMag > 1.8) {
        const dot = sx * this.lastOriVector.x + sy * this.lastOriVector.y;
        this.accelSign = dot >= 0 ? 1 : -1;
        this.signCalibrated = true;
      }
    }

    const lin = e.acceleration;
    const hasLinear = Boolean(lin && lin.x !== null && lin.y !== null && lin.z !== null);

    if (this.mode === 'sensor') {
      // 1) Separate pure Earth gravity from linear wrist acceleration when hardware sensor provides both
      let gravX = sx;
      let gravY = sy;
      let gravZ = rawZ;

      let linScreenX = 0;
      let linScreenY = 0;
      let linScreenZ = 0;

      if (hasLinear && lin) {
        const [lx, ly] = this.rotateByScreen(lin.x ?? 0, lin.y ?? 0);
        const lz = lin.z ?? 0;
        // ag = g_earth - a_device (iOS, sign=+1) or a_device - g_earth (Android, sign=-1)
        // Subtracting raw linear acceleration isolates pure gravity vector cleanly
        gravX = sx - lx;
        gravY = sy - ly;
        gravZ = rawZ - lz;

        // Inertial fictitious acceleration felt by objects = -a_device = sign * (-lin)
        // Wait: on W3C (sign=-1), lin = +a_device, so -a_device = -lin = sign * lin
        // On iOS (sign=+1), lin = -a_device (same convention as ag), so -a_device = +lin = sign * lin
        linScreenX = lx * this.accelSign;
        linScreenY = ly * this.accelSign;
        linScreenZ = lz * this.accelSign;
      }

      const gMag = Math.hypot(gravX, gravY, gravZ);
      if (gMag > 2.0) {
        const nx = (gravX * this.accelSign) / gMag;
        const ny = (gravY * this.accelSign) / gMag;
        const nz = (gravZ * this.accelSign) / gMag;

        // Frame-rate-independent low-pass filter on Earth gravity orientation (tau = 45ms)
        const alphaG = 1 - Math.exp(-sensorDt / 0.045);
        this.targetGUnit.x += (nx - this.targetGUnit.x) * alphaG;
        this.targetGUnit.y += (ny - this.targetGUnit.y) * alphaG;
        this.targetGUnit.z += (nz - this.targetGUnit.z) * alphaG;

        const normLen = Math.hypot(this.targetGUnit.x, this.targetGUnit.y, this.targetGUnit.z) || 1;
        this.targetGUnit.x /= normLen;
        this.targetGUnit.y /= normLen;
        this.targetGUnit.z /= normLen;

        this.rawTilt.x = Math.max(-1, Math.min(1, this.targetGUnit.x));
        this.rawTilt.y = Math.max(-1, Math.min(1, this.targetGUnit.y));
      }

      // 2) Continuous physical inertial force (dead-zoned for MEMS noise, soft-clamped)
      const linMag = Math.hypot(linScreenX, linScreenY, linScreenZ);
      if (linMag > 0.35) {
        const clampedMag = Math.min(22.0, linMag - 0.35);
        const scale = (clampedMag / linMag) * 0.85;
        const alphaLin = 1 - Math.exp(-sensorDt / 0.025);
        this.inertialSI.x += (linScreenX * scale - this.inertialSI.x) * alphaLin;
        this.inertialSI.y += (linScreenY * scale - this.inertialSI.y) * alphaLin;
        this.inertialSI.z += (linScreenZ * scale - this.inertialSI.z) * alphaLin;
      } else {
        const decay = Math.exp(-sensorDt / 0.04);
        this.inertialSI.x *= decay;
        this.inertialSI.y *= decay;
        this.inertialSI.z *= decay;
      }
    }

    // High-pass shake / wrist-flick detector
    let jerk = 0;
    if (hasLinear && lin) {
      jerk = Math.hypot(lin.x ?? 0, lin.y ?? 0, lin.z ?? 0);
    } else if (this.prevAccel.ready) {
      jerk = Math.hypot(rawX - this.prevAccel.x, rawY - this.prevAccel.y, rawZ - this.prevAccel.z);
    }
    this.prevAccel = { x: rawX, y: rawY, z: rawZ, ready: true };
    this.kineticLevel = Math.min(1, this.kineticLevel * 0.92 + jerk * 0.025);

    if (jerk > 13.5 && now - this.lastShakeMs > 400) {
      this.lastShakeMs = now;
      this.callbacks.onShake?.(Math.min(1.5, jerk / 14.5));
    }
  };

  // Android has already rotated the samples and separated steady gravity from wrist acceleration.
  setDeviceAcceleration([gx, gy, gz, ax, ay, az]: number[], dt: number): void {
    const magnitude = Math.hypot(gx, gy, gz);
    if (magnitude < 1 || this.mode === 'demo') return;
    this.sensorActive = true;
    this.mode = 'sensor';
    this.targetGUnit = { x: gx / magnitude, y: gy / magnitude, z: gz / magnitude };
    this.rawTilt = { x: this.targetGUnit.x, y: this.targetGUnit.y };
    const a = Math.hypot(ax, ay, az);
    const gain = a > .12 ? Math.min(28, a - .12) / a : 0;
    this.inertialSI = { x: ax * gain, y: ay * gain, z: az * gain };
    this.kineticLevel = Math.max(this.kineticLevel * Math.exp(-dt * 6), Math.min(1, a / 12));
  }

  setSimulatedTilt(tx: number, ty: number): void {
    const len = Math.hypot(tx, ty);
    const maxR = 0.985;
    const clampedX = len > maxR ? (tx / len) * maxR : tx;
    const clampedY = len > maxR ? (ty / len) * maxR : ty;
    this.simTilt.x = clampedX;
    this.simTilt.y = clampedY;
    if (this.mode === 'demo') {
      this.mode = 'simulated';
    }
    this.emitUpdate();
  }

  setMode(next: ControlMode): void {
    if (next === 'sensor' && !this.sensorActive) {
      this.mode = 'simulated';
    } else {
      this.mode = next;
    }
    this.emitUpdate();
  }

  toggleDemo(): boolean {
    if (this.mode === 'demo') {
      this.mode = this.sensorActive ? 'sensor' : 'simulated';
    } else {
      this.mode = 'demo';
    }
    this.emitUpdate();
    return this.mode === 'demo';
  }

  step(dt: number): MotionSnapshot {
    const safeDt = Math.min(0.125, Math.max(0.001, dt));

    // Smooth keyboard directional tilt steering
    let kx = 0;
    let ky = 0;
    if (this.keysDown.has('ArrowLeft') || this.keysDown.has('KeyA')) kx -= 1;
    if (this.keysDown.has('ArrowRight') || this.keysDown.has('KeyD')) kx += 1;
    if (this.keysDown.has('ArrowUp') || this.keysDown.has('KeyW')) ky += 1;
    if (this.keysDown.has('ArrowDown') || this.keysDown.has('KeyS')) ky -= 1;

    if (kx !== 0 || ky !== 0) {
      const kLen = Math.hypot(kx, ky);
      const targetKx = (kx / kLen) * 0.88;
      const targetKy = (ky / kLen) * 0.88;
      const kAlpha = 1 - Math.exp(-safeDt / 0.1);
      this.simTilt.x += (targetKx - this.simTilt.x) * kAlpha;
      this.simTilt.y += (targetKy - this.simTilt.y) * kAlpha;
      if (this.mode === 'demo') this.mode = 'simulated';
    }

    if (this.mode === 'demo') {
      this.demoPhase += safeDt * 0.92;
      const tx = Math.sin(this.demoPhase) * 0.78;
      const ty = Math.cos(this.demoPhase * 0.71) * 0.78;
      const tz = -Math.sqrt(Math.max(0.02, 1 - tx * tx - ty * ty));
      this.targetGUnit.x = tx;
      this.targetGUnit.y = ty;
      this.targetGUnit.z = tz;
      this.rawTilt.x = tx;
      this.rawTilt.y = ty;
      this.inertialSI.x = 0;
      this.inertialSI.y = 0;
      this.inertialSI.z = 0;
      this.kineticLevel = Math.min(1, this.kineticLevel * 0.95 + Math.hypot(tx, ty) * 0.018);
    } else if (this.mode === 'simulated') {
      const tx = this.simTilt.x;
      const ty = this.simTilt.y;
      const tz = -Math.sqrt(Math.max(0.02, 1 - Math.min(0.98, tx * tx + ty * ty)));
      this.targetGUnit.x = tx;
      this.targetGUnit.y = ty;
      this.targetGUnit.z = tz;
      this.rawTilt.x = tx;
      this.rawTilt.y = ty;
      this.inertialSI.x = 0;
      this.inertialSI.y = 0;
      this.inertialSI.z = 0;
      this.kineticLevel *= 0.96;
    }

    // Frame-rate-independent spherical smoothing of Earth gravity unit vector
    const tau = this.mode === 'sensor' ? 0.032 : this.mode === 'demo' ? 0.08 : 0.048;
    const alpha = 1 - Math.exp(-safeDt / tau);
    this.smoothGUnit.x += (this.targetGUnit.x - this.smoothGUnit.x) * alpha;
    this.smoothGUnit.y += (this.targetGUnit.y - this.smoothGUnit.y) * alpha;
    this.smoothGUnit.z += (this.targetGUnit.z - this.smoothGUnit.z) * alpha;

    const uLen = Math.hypot(this.smoothGUnit.x, this.smoothGUnit.y, this.smoothGUnit.z) || 1;
    this.smoothGUnit.x /= uLen;
    this.smoothGUnit.y /= uLen;
    this.smoothGUnit.z /= uLen;

    // True SI apparent acceleration = g_earth (9.80665 m/s²) + inertial acceleration
    this.smoothGSI.x = this.smoothGUnit.x * EARTH_G_SI + this.inertialSI.x;
    this.smoothGSI.y = this.smoothGUnit.y * EARTH_G_SI + this.inertialSI.y;
    this.smoothGSI.z = this.smoothGUnit.z * EARTH_G_SI + this.inertialSI.z;

    // Exact linear projection to physics world (zero nonlinear warping or z-crushing)
    this.smoothGWorld.x = this.smoothGSI.x * SI_TO_WORLD;
    this.smoothGWorld.y = this.smoothGSI.y * SI_TO_WORLD;
    this.smoothGWorld.z = this.smoothGSI.z * SI_TO_WORLD;

    const snap = this.getSnapshot();
    this.callbacks.onUpdate?.(snap);
    return snap;
  }

  getSnapshot(): MotionSnapshot {
    return {
      mode: this.mode,
      needsPermission: this.needsPermission,
      permissionDenied: this.permissionDenied,
      sensorActive: this.sensorActive,
      gravity: { ...this.smoothGWorld },
      gravitySI: { ...this.smoothGSI },
      gravityUnit: { ...this.smoothGUnit },
      tilt: { ...this.rawTilt },
      kineticLevel: this.kineticLevel,
    };
  }

  private emitUpdate(): void {
    this.callbacks.onUpdate?.(this.getSnapshot());
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.clearKeys);
    if (this.listenersBound) {
      window.removeEventListener('devicemotion', this.onDeviceMotion);
      window.removeEventListener('deviceorientation', this.onDeviceOrientation);
    }
  }
}
