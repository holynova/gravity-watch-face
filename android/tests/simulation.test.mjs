import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhysicsWorld } from '../../src/engine/PhysicsWorld.ts';
import { THEMES_BY_ID, VISIBLE_THEME_LIST } from '../../src/themes/types.ts';
import { ViewLight } from '../../src/sensors/AndroidDevice.ts';

const bounds = { halfW: 2, halfH: 4.3, depth: 1.25 };
const g = 9.80665;
function ball() {
  const sim = new PhysicsWorld(bounds);
  sim.spawnForTheme({ ...THEMES_BY_ID.tennis, baseCount: 1 });
  const body = sim.bodies[0];
  body.position.set(0, 2, 0);
  body.angularVelocity.setZero();
  sim.setGravitySI(0, -g, 0);
  const r = sim.meta[0].halfExtents[0];
  return { sim, body, r, units: 2 * r / 0.067 };
}

test('tennis ball free fall, rebound height and rest', () => {
  const { sim, body, r, units } = ball();
  assert.equal(body.mass, 0.0577);
  assert.ok(Math.abs(body.inertia.x / (body.mass * r ** 2) - .6) < 1e-8);
  for (let i = 0; i < 24; i++) sim.step(1 / 240);
  const distance = (2 - body.position.y) / units;
  assert.ok(Math.abs(distance - .5 * g * .1 ** 2) < .0022);
  let rising = false, apex;
  const floor = -bounds.halfH + r;
  for (let i = 0; i < 1200; i++) {
    sim.step(1 / 240);
    if (body.velocity.y > 0) rising = true;
    if (rising && body.velocity.y <= 0 && apex == null) apex = body.position.y;
  }
  const ratio = (apex - floor) / (2 - floor);
  console.log({ distance, ratio, restingSpeed: body.velocity.length() });
  assert.ok(ratio > .49 && ratio < .58);
  assert.ok(Math.abs(body.position.y - floor) < .001);
  assert.ok(body.velocity.length() < .001);
});

test('same drag and rebound at 10, 30, 60, 90, 120 and 144 Hz', () => {
  function run(fps) {
    const { sim, body } = ball();
    body.velocity.x = 1.2;
    for (let frame = 0; frame < fps; frame++) sim.step(1 / fps);
    return [...body.position.toArray(), ...body.velocity.toArray()];
  }
  for (const fps of [10, 30, 60, 90, 144]) assert.deepEqual(run(fps), run(120));
});

test('rolling resistance works on both glass faces without reversing velocity', () => {
  for (const sign of [-1, 1]) {
    const { sim, body, r } = ball();
    sim.setGravitySI(0, 0, sign * g);
    body.position.set(0, 0, sign * (bounds.depth / 2 - r));
    body.velocity.set(1.5, 0, 0);
    body.angularVelocity.set(0, -sign * 1.5 / r, 0);
    for (let i = 0; i < 60; i++) sim.step(1 / 60);
    assert.ok(body.velocity.x >= -0.001 && body.velocity.x < .15);
    assert.ok(body.position.x < 1.1);
  }
});

test('all visible scenes remain finite through a tilt', () => {
  for (const theme of VISIBLE_THEME_LIST) {
    const sim = new PhysicsWorld({ ...bounds, depth: 2 });
    sim.spawnForTheme(theme);
    for (let frame = 0; frame < 45; frame++) {
      sim.setGravitySI(g * Math.sin(frame / 15), -g * Math.cos(frame / 15), -2);
      sim.step(1 / 60);
    }
    assert.ok(sim.bodies.length && sim.bodies.every(b => Number.isFinite(b.position.length() + b.velocity.length())), theme.id);
  }
});

test('face position, distance, light balance and ambient lux ease back when tracking ends', () => {
  const light = new ViewLight();
  for (let i = 0; i < 60; i++) light.update([[0, -g, 0, 0, 0, 0, 1200], ['tracked', -.6, .3, .45, .15]], 1 / 60);
  assert.ok(light.x < -.59 && light.y > .29 && light.near > .38 && light.balance > .4);
  const target = ((1200 + 12) / 212) ** .055;
  assert.ok(Math.abs(light.exposure - (1 + (target - 1) * (1 - Math.exp(-1 / .75)))) < 1e-6);
  for (let i = 0; i < 180; i++) light.update([null, ['searching']], 1 / 60);
  assert.ok(Math.hypot(light.x, light.y, light.near, light.balance) < .001);
  assert.ok(Math.abs(light.exposure - 1) < .003);
});
