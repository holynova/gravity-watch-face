import * as THREE from 'three';
import { EnvPreset } from './types';

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function norm3(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function cross3(
  a: [number, number, number],
  b: [number, number, number],
): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function gaussSpot(
  dx: number,
  dy: number,
  dz: number,
  lx: number,
  ly: number,
  lz: number,
  sigma: number,
): number {
  const dot = Math.max(-1, Math.min(1, dx * lx + dy * ly + dz * lz));
  const angle = Math.acos(dot);
  return Math.exp(-(angle * angle) / (2 * sigma * sigma));
}

interface SoftboxBasis {
  dir: [number, number, number];
  u: [number, number, number];
  v: [number, number, number];
  halfU: number;
  halfV: number;
  feather: number;
}

function makeSoftbox(
  dir: [number, number, number],
  halfU: number,
  halfV: number,
  feather = 0.08,
  rollRad = 0,
): SoftboxBasis {
  const d = norm3(dir[0], dir[1], dir[2]);
  const ref: [number, number, number] = Math.abs(d[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0];
  const rawU = cross3(ref, d);
  const u0 = norm3(rawU[0], rawU[1], rawU[2]);
  const v0 = cross3(d, u0);
  const c = Math.cos(rollRad);
  const s = Math.sin(rollRad);
  const u: [number, number, number] = [
    u0[0] * c + v0[0] * s,
    u0[1] * c + v0[1] * s,
    u0[2] * c + v0[2] * s,
  ];
  const v: [number, number, number] = [
    -u0[0] * s + v0[0] * c,
    -u0[1] * s + v0[1] * c,
    -u0[2] * s + v0[2] * c,
  ];
  return { dir: d, u, v, halfU, halfV, feather };
}

/**
 * Evaluates a studio photography rectangular softbox panel on the environment sphere.
 * Produces crisp-edged architectural window / diffuser highlights with subtle center-to-edge falloff.
 */
function evalSoftbox(dx: number, dy: number, dz: number, box: SoftboxBasis): number {
  const fwd = dx * box.dir[0] + dy * box.dir[1] + dz * box.dir[2];
  if (fwd <= 0.08) return 0;
  const pu = (dx * box.u[0] + dy * box.u[1] + dz * box.u[2]) / fwd;
  const pv = (dx * box.v[0] + dy * box.v[1] + dz * box.v[2]) / fwd;
  const eu = 1 - smoothstep(box.halfU - box.feather, box.halfU + box.feather, Math.abs(pu));
  const ev = 1 - smoothstep(box.halfV - box.feather, box.halfV + box.feather, Math.abs(pv));
  const rect = eu * ev;
  if (rect <= 0.0001) return 0;
  // Subtle natural softbox diffuser brightness falloff from center to rim
  const centerGlow = 0.72 + 0.28 * Math.exp(-((pu / box.halfU) ** 2 + (pv / box.halfV) ** 2) * 0.9);
  return rect * centerGlow;
}

type RgbEval = (dx: number, dy: number, dz: number, r: [number, number, number]) => void;

function buildEquirectangularHdr(evalPixel: RgbEval, width = 512, height = 256): THREE.DataTexture {
  const data = new Uint16Array(width * height * 4);
  const rgb: [number, number, number] = [0, 0, 0];
  const toHalf = THREE.DataUtils.toHalfFloat;
  const oneHalf = toHalf(1);

  for (let py = 0; py < height; py++) {
    const v = (py + 0.5) / height;
    const el = (v - 0.5) * Math.PI;
    const cosEl = Math.cos(el);
    const dy = Math.sin(el);

    for (let px = 0; px < width; px++) {
      const u = (px + 0.5) / width;
      const az = (u - 0.5) * Math.PI * 2;
      const dx = cosEl * Math.cos(az);
      const dz = cosEl * Math.sin(az);

      evalPixel(dx, dy, dz, rgb);

      const idx = (py * width + px) * 4;
      data[idx] = toHalf(Math.min(60, Math.max(0, rgb[0])));
      data[idx + 1] = toHalf(Math.min(60, Math.max(0, rgb[1])));
      data[idx + 2] = toHalf(Math.min(60, Math.max(0, rgb[2])));
      data[idx + 3] = oneHalf;
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function makeSportEvaluator(): RgbEval {
  // Overhead stadium/daylight softbox (+Z is room zenith in our world-locked lighting rig)
  const keyBox = makeSoftbox([-0.26, 0.24, 0.935], 0.42, 0.34, 0.14, 0.2);
  const rimStrip = makeSoftbox([0.52, 0.62, 0.58], 0.48, 0.14, 0.08, -0.35);
  const fillDir = norm3(0.62, -0.45, 0.64);

  return (dx, dy, dz, out) => {
    // Zenith (+Z) sky gradient vs ground (-Z) warm bounce
    const zenithMix = smoothstep(-0.85, 0.85, dz);
    let r = 0.08 + (0.36 - 0.08) * zenithMix;
    let g = 0.075 + (0.42 - 0.075) * zenithMix;
    let b = 0.07 + (0.5 - 0.07) * zenithMix;

    const wKey = evalSoftbox(dx, dy, dz, keyBox);
    r += wKey * 4.8;
    g += wKey * 4.68;
    b += wKey * 4.48;

    const wRim = evalSoftbox(dx, dy, dz, rimStrip);
    r += wRim * 2.1;
    g += wRim * 2.25;
    b += wRim * 2.45;

    const wFill = gaussSpot(dx, dy, dz, fillDir[0], fillDir[1], fillDir[2], 0.52);
    r += wFill * 0.62;
    g += wFill * 0.6;
    b += wFill * 0.56;

    out[0] = r;
    out[1] = g;
    out[2] = b;
  };
}

function makeMahjongEvaluator(): RgbEval {
  // Warm parlor pendant softbox overhead (+Z) + cool side window + lush emerald baize bounce below (-Z)
  const pendantBox = makeSoftbox([-0.24, 0.22, 0.945], 0.36, 0.36, 0.11, 0.0);
  const windowBox = makeSoftbox([0.62, 0.48, 0.62], 0.24, 0.44, 0.07, 0.15);
  const accentStrip = makeSoftbox([-0.68, -0.32, 0.66], 0.16, 0.38, 0.08, -0.2);

  return (dx, dy, dz, out) => {
    const upMix = smoothstep(-0.75, 0.85, dz);
    // Lower hemisphere carries real emerald-jade felt color bounce onto white dice bevels
    const baizeBounce = smoothstep(0.15, -0.75, dz);
    let r = 0.035 + 0.14 * upMix + 0.04 * baizeBounce;
    let g = 0.045 + 0.15 * upMix + 0.24 * baizeBounce;
    let b = 0.042 + 0.14 * upMix + 0.14 * baizeBounce;

    // Warm ivory parlor overhead lamp
    const wPen = evalSoftbox(dx, dy, dz, pendantBox);
    r += wPen * 6.4;
    g += wPen * 6.0;
    b += wPen * 5.2;

    // Crisp daylight window specular strip (gives sharp glossy highlights on curved resin bevels)
    const wWin = evalSoftbox(dx, dy, dz, windowBox);
    r += wWin * 3.8;
    g += wWin * 4.1;
    b += wWin * 4.6;

    // Subtle warm kicker strip
    const wAcc = evalSoftbox(dx, dy, dz, accentStrip);
    r += wAcc * 2.2;
    g += wAcc * 2.0;
    b += wAcc * 1.65;

    out[0] = r;
    out[1] = g;
    out[2] = b;
  };
}

function makeIceEvaluator(): RgbEval {
  // High-contrast cocktail studio HDRI: cool glacial ambient sky + dark negative-fill flanks
  // + razor-crisp overhead & rim softboxes so clear refractive ice reads as pure cold crystal, not pewter
  const mainBox = makeSoftbox([-0.28, 0.25, 0.925], 0.34, 0.26, 0.055, 0.22);
  const rimStripA = makeSoftbox([0.64, 0.56, 0.52], 0.14, 0.54, 0.04, -0.25);
  const rimStripB = makeSoftbox([-0.72, -0.28, 0.63], 0.11, 0.46, 0.04, 0.18);
  const barLamp = makeSoftbox([0.38, -0.68, 0.62], 0.18, 0.16, 0.07, 0.0);

  return (dx, dy, dz, out) => {
    const upMix = smoothstep(-0.65, 0.88, dz);
    const horizon = Math.exp(-Math.pow((dz - 0.15) / 0.2, 2));
    // Clean cool glacial studio ambient (dark enough for crisp contrast, blue-tinted so edges feel icy)
    let r = 0.028 + 0.12 * upMix + 0.1 * horizon;
    let g = 0.042 + 0.18 * upMix + 0.16 * horizon;
    let b = 0.062 + 0.24 * upMix + 0.22 * horizon;

    const wMain = evalSoftbox(dx, dy, dz, mainBox);
    r += wMain * 10.2;
    g += wMain * 11.4;
    b += wMain * 12.8;

    const wRimA = evalSoftbox(dx, dy, dz, rimStripA);
    r += wRimA * 5.6;
    g += wRimA * 8.2;
    b += wRimA * 10.6;

    const wRimB = evalSoftbox(dx, dy, dz, rimStripB);
    r += wRimB * 7.2;
    g += wRimB * 8.4;
    b += wRimB * 9.6;

    const wBar = evalSoftbox(dx, dy, dz, barLamp);
    r += wBar * 3.0;
    g += wBar * 2.15;
    b += wBar * 1.15;

    out[0] = r;
    out[1] = g;
    out[2] = b;
  };
}

interface SparkSpot {
  dir: [number, number, number];
  dirR: [number, number, number];
  dirB: [number, number, number];
  sigma: number;
  peak: number;
  prismatic: boolean;
}

function makeDiamondEvaluator(): RgbEval {
  const stripA = makeSoftbox([-0.36, 0.42, 0.83], 0.14, 0.42, 0.04, 0.35);
  const stripB = makeSoftbox([0.62, 0.24, 0.74], 0.12, 0.38, 0.04, -0.4);
  const stripC = makeSoftbox([0.16, -0.58, 0.79], 0.24, 0.12, 0.05, 0.1);

  const spots: SparkSpot[] = [];
  for (let i = 0; i < 42; i++) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / 42);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const x = Math.sin(phi) * Math.cos(theta);
    const y = Math.sin(phi) * Math.sin(theta);
    const z = Math.cos(phi);

    const disp = 0.03;
    const tx = -Math.sin(theta);
    const ty = Math.cos(theta);

    spots.push({
      dir: norm3(x, y, z),
      dirR: norm3(x + tx * disp, y + ty * disp, z),
      dirB: norm3(x - tx * disp, y - ty * disp, z),
      sigma: 0.04 + (i % 4) * 0.013,
      peak: i % 3 === 0 ? 17.5 : 9.5,
      prismatic: i % 2 === 0,
    });
  }

  return (dx, dy, dz, out) => {
    let r = 0.012;
    let g = 0.015;
    let b = 0.022;

    const silverBand = Math.exp(-Math.pow((dy - 0.1) / 0.22, 2)) * Math.max(0, dz * 0.5 + 0.5);
    const archBand = Math.exp(-Math.pow((dx + dy * 0.6) / 0.34, 2)) * smoothstep(-0.3, 0.8, dz);
    const archGain = silverBand * 0.36 + archBand * 0.28;
    r += archGain * 0.86;
    g += archGain * 0.94;
    b += archGain * 1.1;

    const sA = evalSoftbox(dx, dy, dz, stripA);
    const sB = evalSoftbox(dx, dy, dz, stripB);
    const sC = evalSoftbox(dx, dy, dz, stripC);

    r += sA * 10.2 + sB * 8.2 + sC * 4.6;
    g += sA * 10.6 + sB * 8.8 + sC * 4.4;
    b += sA * 11.4 + sB * 9.8 + sC * 4.1;

    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      if (sp.prismatic) {
        const wR = gaussSpot(dx, dy, dz, sp.dirR[0], sp.dirR[1], sp.dirR[2], sp.sigma);
        const wG = gaussSpot(dx, dy, dz, sp.dir[0], sp.dir[1], sp.dir[2], sp.sigma);
        const wB = gaussSpot(dx, dy, dz, sp.dirB[0], sp.dirB[1], sp.dirB[2], sp.sigma);
        r += wR * sp.peak;
        g += wG * sp.peak;
        b += wB * sp.peak * 1.1;
      } else {
        const w = gaussSpot(dx, dy, dz, sp.dir[0], sp.dir[1], sp.dir[2], sp.sigma);
        r += w * sp.peak * 0.95;
        g += w * sp.peak;
        b += w * sp.peak * 1.05;
      }
    }

    out[0] = r;
    out[1] = g;
    out[2] = b;
  };
}

function makeGoldEvaluator(): RgbEval {
  // Luxury bullion photography studio: crisp warm cream softbox ribbons separated by deep bronze negative fill
  const ribA = makeSoftbox([-0.34, 0.44, 0.83], 0.44, 0.16, 0.08, 0.38);
  const ribB = makeSoftbox([0.62, 0.14, 0.77], 0.16, 0.46, 0.08, -0.25);
  const ribC = makeSoftbox([0.12, -0.58, 0.8], 0.36, 0.18, 0.1, 0.15);
  const overhead = makeSoftbox([0.0, 0.1, 0.995], 0.24, 0.24, 0.09, 0.0);

  return (dx, dy, dz, out) => {
    const domeT = smoothstep(-0.9, 0.95, dz);
    let r = 0.055 + (0.36 - 0.055) * domeT;
    let g = 0.038 + (0.26 - 0.038) * domeT;
    let b = 0.012 + (0.09 - 0.012) * domeT;

    const wrap = Math.exp(-Math.pow(dz / 0.36, 2));
    r += wrap * 0.24;
    g += wrap * 0.17;
    b += wrap * 0.055;

    const wA = evalSoftbox(dx, dy, dz, ribA);
    const wB = evalSoftbox(dx, dy, dz, ribB);
    const wC = evalSoftbox(dx, dy, dz, ribC);
    const wD = evalSoftbox(dx, dy, dz, overhead);

    r += wA * 5.6 + wB * 4.6 + wC * 3.1 + wD * 5.8;
    g += wA * 5.0 + wB * 4.0 + wC * 2.55 + wD * 5.2;
    b += wA * 3.5 + wB * 2.5 + wC * 1.35 + wD * 3.85;

    out[0] = r;
    out[1] = g;
    out[2] = b;
  };
}

function makeStudioBrightEvaluator(): RgbEval {
  // Bright architectural cyclorama with crisp studio window softboxes & dark floor-horizon framing
  const mainWin = makeSoftbox([-0.28, 0.32, 0.905], 0.38, 0.34, 0.09, 0.12);
  const sideWin = makeSoftbox([0.68, 0.34, 0.65], 0.22, 0.42, 0.07, -0.18);
  const rimStrip = makeSoftbox([-0.52, -0.58, 0.62], 0.34, 0.14, 0.07, 0.3);

  return (dx, dy, dz, out) => {
    const upMix = smoothstep(-0.85, 0.9, dz);
    // Subtle dark studio negative-fill band near horizon gives porcelain & glass marbles crisp specular definition
    const negBand = 1 - 0.38 * Math.exp(-Math.pow((dz + 0.08) / 0.22, 2));
    let r = (0.3 + (0.9 - 0.3) * upMix) * negBand;
    let g = (0.31 + (0.92 - 0.31) * upMix) * negBand;
    let b = (0.34 + (0.96 - 0.34) * upMix) * negBand;

    const wKey = evalSoftbox(dx, dy, dz, mainWin);
    r += wKey * 5.2;
    g += wKey * 5.12;
    b += wKey * 4.98;

    const wSide = evalSoftbox(dx, dy, dz, sideWin);
    r += wSide * 3.4;
    g += wSide * 3.55;
    b += wSide * 3.78;

    const wRim = evalSoftbox(dx, dy, dz, rimStrip);
    r += wRim * 2.1;
    g += wRim * 2.08;
    b += wRim * 2.02;

    out[0] = r;
    out[1] = g;
    out[2] = b;
  };
}

function makeIndustrialEvaluator(): RgbEval {
  const keyBox = makeSoftbox([-0.36, 0.42, 0.83], 0.28, 0.24, 0.08, 0.1);
  const warmDir = norm3(0.58, -0.22, 0.78);
  const stripBox = makeSoftbox([-0.15, 0.78, 0.6], 0.42, 0.1, 0.04, 0.0);

  return (dx, dy, dz, out) => {
    const skyMix = smoothstep(-0.85, 0.85, dz);
    let r = 0.03 + (0.16 - 0.03) * skyMix;
    let g = 0.032 + (0.17 - 0.032) * skyMix;
    let b = 0.038 + (0.2 - 0.038) * skyMix;

    const wKey = evalSoftbox(dx, dy, dz, keyBox);
    r += wKey * 4.8;
    g += wKey * 4.65;
    b += wKey * 4.4;

    const wWarm = gaussSpot(dx, dy, dz, warmDir[0], warmDir[1], warmDir[2], 0.36);
    r += wWarm * 3.2;
    g += wWarm * 2.0;
    b += wWarm * 0.85;

    const wStrip = evalSoftbox(dx, dy, dz, stripBox);
    r += wStrip * 6.2;
    g += wStrip * 6.0;
    b += wStrip * 5.7;

    out[0] = r;
    out[1] = g;
    out[2] = b;
  };
}

function makeChromeEvaluator(): RgbEval {
  const boxA = makeSoftbox([-0.36, 0.44, 0.82], 0.24, 0.32, 0.05, 0.2);
  const boxB = makeSoftbox([0.62, 0.28, 0.73], 0.18, 0.38, 0.05, -0.2);
  const boxC = makeSoftbox([-0.2, -0.58, 0.78], 0.36, 0.16, 0.07, 0.0);

  return (dx, dy, dz, out) => {
    const horizon = Math.exp(-Math.pow((dz - 0.06) / 0.14, 2));
    const upperSky = smoothstep(0.18, 0.88, dz);
    let r = 0.035 + upperSky * 0.34 + horizon * 0.92;
    let g = 0.04 + upperSky * 0.38 + horizon * 0.98;
    let b = 0.05 + upperSky * 0.44 + horizon * 1.08;

    const sA = evalSoftbox(dx, dy, dz, boxA);
    const sB = evalSoftbox(dx, dy, dz, boxB);
    const sC = evalSoftbox(dx, dy, dz, boxC);

    r += sA * 9.2 + sB * 6.4 + sC * 1.8;
    g += sA * 9.6 + sB * 6.8 + sC * 1.85;
    b += sA * 10.2 + sB * 7.3 + sC * 1.95;

    out[0] = r;
    out[1] = g;
    out[2] = b;
  };
}

export class EnvironmentBank {
  private readonly cache = new Map<EnvPreset, THREE.Texture>();
  private readonly pmrem: THREE.PMREMGenerator;

  constructor(renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();
  }

  get(preset: EnvPreset): THREE.Texture {
    const hit = this.cache.get(preset);
    if (hit) return hit;

    let evaluator: RgbEval;
    switch (preset) {
      case 'diamond':
        evaluator = makeDiamondEvaluator();
        break;
      case 'gold':
        evaluator = makeGoldEvaluator();
        break;
      case 'studioBright':
        evaluator = makeStudioBrightEvaluator();
        break;
      case 'industrial':
        evaluator = makeIndustrialEvaluator();
        break;
      case 'chrome':
        evaluator = makeChromeEvaluator();
        break;
      case 'ice':
        evaluator = makeIceEvaluator();
        break;
      case 'mahjong':
        evaluator = makeMahjongEvaluator();
        break;
      default:
        evaluator = makeSportEvaluator();
        break;
    }

    const equirectTex = buildEquirectangularHdr(evaluator, 512, 256);
    const target = this.pmrem.fromEquirectangular(equirectTex);
    equirectTex.dispose();

    this.cache.set(preset, target.texture);
    return target.texture;
  }

  dispose(): void {
    for (const tex of this.cache.values()) {
      tex.dispose();
    }
    this.cache.clear();
    this.pmrem.dispose();
  }
}
