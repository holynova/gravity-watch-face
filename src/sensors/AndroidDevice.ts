import type { MotionController } from './MotionController';

interface AndroidBridge {
  read(): string;
  track(on: boolean): void;
  fullscreen(on: boolean): void;
  pulse(duration: number): void;
}
declare global {
  interface Window {
    GravityDevice?: AndroidBridge;
    gravityBack?: () => boolean;
  }
}

export const android = globalThis.window?.GravityDevice;

export type CameraState = 'off' | 'starting' | 'searching' | 'tracked' | 'denied' | 'unavailable' | 'failed';
type Acceleration = [number, number, number, number, number, number, number];
type Reading = [Acceleration | null, [CameraState, number?, number?, number?, number?]];

const messages: Record<CameraState, string> = {
  off: '用前摄估算脸的位置，调整反光和视差。仅在本机处理，不保存画面。',
  starting: '正在开启前置摄像头…',
  searching: '前摄已开启，正等待人脸进入画面。',
  tracked: '已跟随。轻轻移动头部，观察球面反光。',
  denied: '未获相机权限。仍可倾斜手机，或在系统设置中允许使用相机。',
  unavailable: '没有可用的前置摄像头，仍可使用重力感应。',
  failed: '前摄暂时不可用，请检查相机权限或稍后重试。',
};

function limit(n: number, max = 1): number {
  return Math.min(max, Math.max(-max, n));
}

export class ViewLight {
  x = 0;
  y = 0;
  near = 0;
  balance = 0;
  exposure = 1;
  state: CameraState = 'off';

  update([sensor, [state, x = 0, y = 0, size = 0, balance = 0]]: Reading, dt: number): void {
    this.state = state;
    const seen = state === 'tracked';
    const follow = 1 - Math.exp(-dt / (seen ? 0.105 : 0.32));
    this.x += ((seen ? limit(x) : 0) - this.x) * follow;
    this.y += ((seen ? limit(y) : 0) - this.y) * follow;
    this.near += ((seen ? limit((size - .32) * 3) : 0) - this.near) * follow;
    this.balance += ((seen ? limit(balance * 3) : 0) - this.balance) * (1 - Math.exp(-dt / .42));
    const lux = sensor?.[6] ?? -1;
    const ev = lux < 0 ? 0 : limit(Math.log2((lux + 12) / 212) * .055, .22);
    this.exposure += (2 ** ev - this.exposure) * (1 - Math.exp(-dt / .75));
  }
}

export function connectDevice(motion: MotionController) {
  if (!android) return;
  const toggle = document.getElementById('viewpointBtn')!;
  const info = document.getElementById('viewpointInfo')!;
  const camera = document.getElementById('viewpoint')!;
  const settings = document.getElementById('settingsBtn')!;
  camera.hidden = false;
  const light = new ViewLight();
  let previous: CameraState | undefined;
  toggle.addEventListener('click', () => android.track(toggle.getAttribute('aria-pressed') !== 'true'));
  return (dt: number) => {
    const reading: Reading = JSON.parse(android.read());
    if (reading[0]) motion.setDeviceAcceleration(reading[0], dt);
    light.update(reading, dt);
    if (previous !== light.state) {
      const active = ['starting', 'searching', 'tracked'].includes(light.state);
      toggle.setAttribute('aria-pressed', String(active));
      info.textContent = messages[light.state];
      settings.classList.toggle('camera-on', active);
      previous = light.state;
    }
    return light;
  };
}
