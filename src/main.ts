import './styles/main.css';
import { android, connectDevice } from './sensors/AndroidDevice';
import { HapticsEngine } from './audio/HapticsEngine';
import { SoundEngine } from './audio/SoundEngine';
import { PhysicsWorld } from './engine/PhysicsWorld';
import { SceneRenderer } from './engine/SceneRenderer';
import { MotionController, MotionSnapshot } from './sensors/MotionController';
import { getThemeIconSvg } from './themes/icons';
import { isVisibleThemeId, THEMES_BY_ID, ThemeId, VISIBLE_THEME_LIST } from './themes/types';

function resolveInitialTheme(): ThemeId {
  const params = new URLSearchParams(window.location.search);
  const q = params.get('theme');
  if (isVisibleThemeId(q)) return q;
  return 'tennis';
}

const screenStage = document.getElementById('screenStage') as HTMLElement;
const canvas = document.getElementById('physicsCanvas') as HTMLCanvasElement;
const sensorCta = document.getElementById('sensorCta') as HTMLButtonElement;
const toolbar = document.getElementById('toolbar') as HTMLElement;
const sceneBtn = document.getElementById('sceneBtn') as HTMLButtonElement;
const scenePanel = document.getElementById('scenePanel') as HTMLElement;
const settingsBtn = document.getElementById('settingsBtn') as HTMLButtonElement;
const settingsPanel = document.getElementById('settingsPanel') as HTMLElement;
const sceneName = document.getElementById('sceneName') as HTMLElement;
const sceneIcon = document.getElementById('sceneIcon') as HTMLElement;
const themes = document.getElementById('themes') as HTMLElement;
const themeCounter = document.getElementById('themeCounter') as HTMLElement;
const modeLabel = document.getElementById('modeLabel') as HTMLElement;
const notice = document.getElementById('notice') as HTMLElement;
const gyroPad = document.getElementById('gyroPad') as HTMLElement;
const gyroPuck = document.getElementById('gyroPuck') as HTMLElement;
const resetTiltBtn = document.getElementById('resetTiltBtn') as HTMLButtonElement;
const shakeBtn = document.getElementById('shakeBtn') as HTMLButtonElement;
const demoBtn = document.getElementById('demoBtn') as HTMLButtonElement;
const compactAudioBtn = document.getElementById('compactAudioBtn') as HTMLButtonElement;
const audioBtn = document.getElementById('audioBtn') as HTMLButtonElement;
const hapticsBtn = document.getElementById('hapticsBtn') as HTMLButtonElement;
const fullBleedBtn = document.getElementById('fullBleedBtn') as HTMLButtonElement;
const resetBtn = document.getElementById('resetBtn') as HTMLButtonElement;
const exitFullBleedBtn = document.getElementById('exitFullBleedBtn') as HTMLButtonElement;

let activeThemeId: ThemeId = resolveInitialTheme();

const sound = new SoundEngine();
const haptics = new HapticsEngine();
const renderer = new SceneRenderer(canvas, THEMES_BY_ID[activeThemeId]);
const physics = new PhysicsWorld(
  renderer.getBounds(),
  (evt) => {
    sound.playImpact(evt.speed, evt.materialTag);
    haptics.playCollision(evt, activeThemeId);
  },
  () => {
    haptics.playTouchNudge(activeThemeId, true);
  },
  {
    onBodyAdded: (meta) => renderer.addBodyMesh(meta),
    onBodyRemoved: (id) => renderer.removeBodyMesh(id),
    onBodyCracked: (meta) => renderer.markBodyCracked(meta),
    onCrack: (themeId) => {
      sound.playCrack();
      haptics.playCrack(themeId);
    },
    onBreak: (kind) => {
      sound.playBreak(kind);
      haptics.playShatter(kind);
    },
  },
);

const panels = new Map([
  [sceneBtn, scenePanel],
  [settingsBtn, settingsPanel],
]);

function closePanels(restoreFocus = false): void {
  for (const [trigger, panel] of panels) {
    if (panel.hidden) continue;
    panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }
}

for (const [trigger, panel] of panels) {
  trigger.addEventListener('click', () => {
    const open = panel.hidden;
    closePanels();
    if (!open) return;
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    const current = panel.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (panel === scenePanel) current?.scrollIntoView({ block: 'nearest' });
    if (trigger === settingsBtn) updateTiltPad(motion.getSnapshot());
    if (trigger.matches(':focus-visible')) {
      (panel === scenePanel ? current : panel.querySelector('button'))?.focus();
    }
  });
}

function dismissOutsidePanel(event: Event): void {
  for (const [trigger, panel] of panels) {
    if (panel.hidden || panel.contains(event.target as Node) || trigger.contains(event.target as Node)) continue;
    closePanels();
  }
}
document.addEventListener('pointerdown', dismissOutsidePanel);
document.addEventListener('focusin', dismissOutsidePanel);

let noticeTimer: number | undefined;
function showNotice(text: string): void {
  notice.textContent = text;
  notice.hidden = false;
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => { notice.hidden = true; }, 2000);
}

const themeButtons = new Map<ThemeId, HTMLButtonElement>();
for (const spec of VISIBLE_THEME_LIST) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.dataset.theme = spec.id;
  btn.innerHTML = `${getThemeIconSvg(spec.id)}<span>${spec.labelZh}</span>`;
  btn.addEventListener('click', () => {
    closePanels(true);
    if (activeThemeId !== spec.id) selectTheme(spec.id, true);
  });
  themes.appendChild(btn);
  themeButtons.set(spec.id, btn);
}

function stepTheme(delta: number): void {
  const idx = VISIBLE_THEME_LIST.findIndex((t) => t.id === activeThemeId);
  const nextIdx = (idx + delta + VISIBLE_THEME_LIST.length) % VISIBLE_THEME_LIST.length;
  selectTheme(VISIBLE_THEME_LIST[nextIdx].id, true);
}

document.getElementById('prevBtn')!.addEventListener('click', () => stepTheme(-1));
document.getElementById('nextBtn')!.addEventListener('click', () => stepTheme(1));
resetBtn.addEventListener('click', () => {
  closePanels(true);
  selectTheme(activeThemeId, true);
});

function selectTheme(id: ThemeId, fromGesture = false): void {
  activeThemeId = id;
  const spec = THEMES_BY_ID[id];
  const idx = VISIBLE_THEME_LIST.findIndex((t) => t.id === id);
  toolbar.classList.toggle('light-scene', ['marbles', 'trio', 'porcelain', 'balloons'].includes(id));
  document.documentElement.style.setProperty('--theme-floor-bg', spec.floorBaseColor);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', spec.floorBaseColor);
  renderer.applyTheme(spec, physics);
  sound.setTheme(id);
  sceneName.textContent = spec.labelZh;
  sceneIcon.innerHTML = getThemeIconSvg(id);
  sceneBtn.setAttribute('aria-label', `选择场景，当前为${spec.labelZh}`);
  themeCounter.textContent = `${idx + 1} / ${VISIBLE_THEME_LIST.length}`;
  for (const [key, btn] of themeButtons) {
    btn.setAttribute('aria-pressed', String(key === id));
  }

  if (fromGesture) {
    haptics.playThemeSwitch(id);
    if (toolbar.hidden) showNotice(spec.labelZh);
  }
}

function updateTiltPad(snap: MotionSnapshot): void {
  if (settingsPanel.hidden) return;
  const padRadius = gyroPad.clientWidth * 0.5 - 12;
  const px = snap.tilt.x * padRadius;
  const py = -snap.tilt.y * padRadius;
  gyroPuck.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
}

let lastMode: MotionSnapshot['mode'] | undefined;
function updateUiFromMotion(snap: MotionSnapshot): void {
  if (snap.mode !== lastMode) {
    lastMode = snap.mode;
    const demo = snap.mode === 'demo';
    modeLabel.textContent = snap.mode === 'sensor' ? '重力感应' : demo ? '自动演示' : '重力方向';
    demoBtn.setAttribute('aria-pressed', String(demo));
    demoBtn.title = demo ? '停止演示' : '自动演示';
    resetTiltBtn.hidden = snap.mode === 'sensor';
    gyroPad.parentElement!.hidden = snap.mode === 'sensor';
  }
  const hidePermission = !snap.needsPermission || snap.sensorActive || snap.permissionDenied;
  if (sensorCta.hidden !== hidePermission) sensorCta.hidden = hidePermission;
  updateTiltPad(snap);
}

const motion = new MotionController({
  onShake: (strength) => {
    physics.applyShakeImpulse(strength);
    haptics.playShake(strength, false);
  },
  onUpdate: (snap) => updateUiFromMotion(snap),
});

const sampleDevice = connectDevice(motion);

sensorCta.addEventListener('click', async () => {
  haptics.playUiTap();
  const granted = await motion.requestPermission();
  if (granted) {
    if (motion.getSnapshot().mode === 'demo') motion.toggleDemo();
    physics.applyShakeImpulse(0.65);
    haptics.playShake(0.65, true);
  } else {
    showNotice('未开启重力感应，仍可拖动画面或播放演示');
  }
});

// 360° Gyro Pad drag interaction
let padDragging = false;
function updatePadFromPointer(clientX: number, clientY: number): void {
  const rect = gyroPad.getBoundingClientRect();
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const maxR = Math.max(10, rect.width * 0.5 - 12);
  const tx = (clientX - cx) / maxR;
  const ty = -(clientY - cy) / maxR;
  motion.setSimulatedTilt(tx, ty);
}

gyroPad.addEventListener('pointerdown', (e) => {
  padDragging = true;
  gyroPad.setPointerCapture(e.pointerId);
  updatePadFromPointer(e.clientX, e.clientY);
});

gyroPad.addEventListener('pointermove', (e) => {
  if (!padDragging) return;
  updatePadFromPointer(e.clientX, e.clientY);
});

const stopPadDrag = () => {
  padDragging = false;
};
gyroPad.addEventListener('pointerup', stopPadDrag);
gyroPad.addEventListener('pointercancel', stopPadDrag);

resetTiltBtn.addEventListener('click', () => {
  haptics.playUiTap();
  motion.setSimulatedTilt(0, -0.78);
});

shakeBtn.addEventListener('click', () => {
  closePanels(true);
  physics.applyShakeImpulse(1.15);
  haptics.playShake(1.15, true);
});

demoBtn.addEventListener('click', () => {
  haptics.playUiTap();
  motion.toggleDemo();
});

function toggleAudio(): void {
  haptics.playUiTap();
  sound.setEnabled(!sound.isEnabled());
  audioBtn.setAttribute('aria-pressed', String(sound.isEnabled()));
  compactAudioBtn.setAttribute('aria-pressed', String(sound.isEnabled()));
  audioBtn.title = sound.isEnabled() ? '关闭音效' : '开启音效';
}
audioBtn.addEventListener('click', toggleAudio);
compactAudioBtn.addEventListener('click', toggleAudio);

hapticsBtn.addEventListener('click', () => {
  hapticsBtn.setAttribute('aria-pressed', String(haptics.toggle()));
});

function getFullscreenElement(): Element | null {
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  return document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

let dimTimer: number | undefined;
function revealExit(): void {
  if (exitFullBleedBtn.hidden) return;
  exitFullBleedBtn.classList.remove('is-dimmed');
  window.clearTimeout(dimTimer);
  dimTimer = window.setTimeout(() => exitFullBleedBtn.classList.add('is-dimmed'), 2600);
}

function applyFullBleedState(full: boolean): void {
  closePanels();
  toolbar.hidden = full;
  exitFullBleedBtn.hidden = !full;
  if (full) revealExit();
}

async function enterFullscreen(): Promise<void> {
  haptics.playUiTap();
  applyFullBleedState(true);
  if (android) return android.fullscreen(true);

  const root = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  try {
    if (root.requestFullscreen) {
      await root.requestFullscreen();
    } else if (root.webkitRequestFullscreen) {
      await root.webkitRequestFullscreen();
    }
  } catch {
    // Fallback smoothly to CSS immersive full-bleed mode (e.g. iOS Safari / automated preview)
  }
}

async function exitFullscreen(): Promise<void> {
  haptics.playUiTap();
  applyFullBleedState(false);
  if (android) return android.fullscreen(false);

  const doc = document as Document & {
    webkitExitFullscreen?: () => Promise<void> | void;
  };
  try {
    if (getFullscreenElement()) {
      if (document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (doc.webkitExitFullscreen) {
        await doc.webkitExitFullscreen();
      }
    }
  } catch {
    // Ignore if already exited
  }
}

fullBleedBtn.addEventListener('click', () => void enterFullscreen());
document.getElementById('compactFullBtn')!.addEventListener('click', () => void enterFullscreen());
exitFullBleedBtn.addEventListener('click', () => void exitFullscreen());

const handleNativeFullscreenChange = () => {
  const nativeActive = Boolean(getFullscreenElement());
  if (!nativeActive && toolbar.hidden) {
    // Keep CSS state synced when user exits native fullscreen via Esc or OS gesture
    applyFullBleedState(false);
  } else if (nativeActive) {
    applyFullBleedState(true);
  }
};
document.addEventListener('fullscreenchange', handleNativeFullscreenChange);
document.addEventListener('webkitfullscreenchange', handleNativeFullscreenChange);

// Touch/Pointer physics stirring + horizontal top-zone theme swipe + double-tap bounce
let canvasDragging = false;
let swipeStart: { x: number; y: number; inTopZone: boolean } | null = null;
let lastTapMs = -Infinity;

canvas.addEventListener('pointerdown', (e) => {
  revealExit();
  const rect = canvas.getBoundingClientRect();
  const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
  swipeStart = { x: e.clientX, y: e.clientY, inTopZone: e.pointerType === 'touch' && relY < 0.42 };
  const wPos = renderer.screenToWorldZ0(e.clientX, e.clientY, rect);

  const now = performance.now();
  const isDoubleTap = now - lastTapMs < 280;
  if (isDoubleTap) {
    lastTapMs = -Infinity;
  } else {
    lastTapMs = now;
  }

  if (activeThemeId === 'balloons') {
    if (physics.pokeAt(wPos.x, wPos.y)) return;
  } else if (isDoubleTap) {
    if (!physics.pokeAt(wPos.x, wPos.y)) {
      physics.applyShakeImpulse(0.95);
      haptics.playShake(0.95, true);
    }
  }

  canvasDragging = true;
  canvas.setPointerCapture(e.pointerId);
  physics.setPointerPusher(true, wPos.x, wPos.y, 0);
});

canvas.addEventListener('pointermove', (e) => {
  if (!canvasDragging) return;
  const rect = canvas.getBoundingClientRect();
  const wPos = renderer.screenToWorldZ0(e.clientX, e.clientY, rect);
  physics.setPointerPusher(true, wPos.x, wPos.y, 0);
});

canvas.addEventListener('pointerup', (e) => {
  if (swipeStart && swipeStart.inTopZone) {
    const dx = e.clientX - swipeStart.x;
    const dy = Math.abs(e.clientY - swipeStart.y);
    if (Math.abs(dx) > 56 && dy < 48) {
      stepTheme(dx < 0 ? 1 : -1);
    }
  }
  swipeStart = null;
  canvasDragging = false;
  physics.setPointerPusher(false);
});

canvas.addEventListener('pointercancel', () => {
  swipeStart = null;
  canvasDragging = false;
  physics.setPointerPusher(false);
});

// Resize sync across ResizeObserver, visualViewport & screen orientation changes
function syncResize(): void {
  const rect = screenStage.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;
  const { bounds, needsRespawn } = renderer.resize(rect.width, rect.height);
  if (needsRespawn) renderer.applyTheme(THEMES_BY_ID[activeThemeId], physics);
  else physics.resizeBounds(bounds);
}

const resizeObserver = new ResizeObserver(() => syncResize());
resizeObserver.observe(screenStage);
window.visualViewport?.addEventListener('resize', () => syncResize());
window.addEventListener('orientationchange', () => window.setTimeout(syncResize, 120));

window.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
  if (e.key === 'Escape') {
    if (toolbar.hidden) void exitFullscreen();
    else closePanels(true);
    return;
  }
  const digit = Number(e.key);
  if (digit >= 1 && digit <= Math.min(9, VISIBLE_THEME_LIST.length)) {
    selectTheme(VISIBLE_THEME_LIST[digit - 1].id, true);
  } else if (e.key === '[' || e.key === ']') {
    stepTheme(e.key === '[' ? -1 : 1);
  } else if (e.key.toLowerCase() === 'r') {
    selectTheme(activeThemeId, true);
  }
});

syncResize();
selectTheme(activeThemeId);
updateUiFromMotion(motion.getSnapshot());

// Expose clean diagnostic handle for verification
(window as unknown as Record<string, unknown>).__GRAVITY_WATCH__ = {
  selectTheme: (id: ThemeId) => selectTheme(id, true),
  stepTheme: (delta: number) => stepTheme(delta),
  getTheme: () => activeThemeId,
  resetScene: () => selectTheme(activeThemeId, true),
  setTilt: (x: number, y: number) => motion.setSimulatedTilt(x, y),
  pokeAt: (x: number, y: number) => physics.pokeAt(x, y),
  triggerBreakDemo: (maxCount = 2) => physics.triggerBreakDemo(maxCount),
  shake: (s = 1.1) => {
    physics.applyShakeImpulse(s);
    haptics.playShake(s, false);
  },
  getStats: () => ({
    theme: activeThemeId,
    themeCount: VISIBLE_THEME_LIST.length,
    visibleThemes: VISIBLE_THEME_LIST.map((t) => t.id),
    bodyCount: physics.bodies.length,
    roleCounts: physics.getRoleCounts(),
    masses: physics.bodies.map((b, idx) => ({
      tag: physics.meta[idx]?.materialTag ?? activeThemeId,
      mass: Number(b.mass.toFixed(2)),
    })),
    avgY:
      physics.bodies.length > 0
        ? physics.bodies.reduce((sum, b) => sum + b.position.y, 0) / physics.bodies.length
        : 0,
    bounds: renderer.getBounds(),
    keyLightDir: renderer.getKeyLightDirection(),
    viewLight,
    motion: motion.getSnapshot(),
    audio: sound.getStats(),
    haptics: haptics.getStats(),
  }),
};

if (android) {
  window.gravityBack = () => {
    if (toolbar.hidden) void exitFullscreen();
    else if (!scenePanel.hidden || !settingsPanel.hidden) closePanels(true);
    else return false;
    return true;
  };
}

let viewLight: ReturnType<NonNullable<typeof sampleDevice>> | undefined;
let lastFrameMs = performance.now();
function animate(nowMs: number): void {
  const dt = Math.min(0.125, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;

  viewLight = sampleDevice?.(dt);
  const snap = motion.step(dt);
  physics.setGravitySI(snap.gravitySI.x, snap.gravitySI.y, snap.gravitySI.z);
  physics.step(dt);
  haptics.updateRolling(physics.getMotionMetrics(), activeThemeId, nowMs);
  renderer.render(physics, snap.gravityUnit, dt, nowMs / 1000, haptics.getRecoilOffset(dt), viewLight);

  const lightDir = renderer.getKeyLightDirection();
  screenStage.style.setProperty('--light-x', lightDir.x.toFixed(3));
  screenStage.style.setProperty('--light-y', lightDir.y.toFixed(3));

  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
