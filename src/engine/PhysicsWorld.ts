import * as CANNON from 'cannon-es';
import { CollisionHapticEvent, MotionMetrics } from '../audio/HapticsEngine';
import { FragileSpec, MaterialTag, ShardKind, ThemeId, ThemeSpec } from '../themes/types';

export type BodyRole = 'intact' | 'shard' | 'cap';

export interface BodyMeta {
  id: number;
  index: number;
  variantIndex: number;
  role: BodyRole;
  materialTag?: MaterialTag;
  shardKind?: ShardKind;
  scale: number;
  kind: ThemeSpec['shapeKind'];
  halfExtents: [number, number, number];
  cracked: boolean;
  createdAtMs: number;
  ttlMs?: number;
  squash: number;
}

export interface BoundsSize {
  halfW: number;
  halfH: number;
  depth: number;
}

export type CollisionCallback = (evt: CollisionHapticEvent) => void;
export type TouchNudgeCallback = () => void;

export interface PhysicsLifecycleCallbacks {
  onBodyAdded?: (meta: BodyMeta) => void;
  onBodyRemoved?: (id: number) => void;
  onBodyCracked?: (meta: BodyMeta) => void;
  onCrack?: (theme: ThemeId) => void;
  onBreak?: (kind: ShardKind) => void;
}

interface PendingImpact {
  bodyId: number;
  impact: number;
}

const MAX_ACTIVE_SHARDS = 28;
const TMP_LOCAL_UP = new CANNON.Vec3(0, 1, 0);
const TMP_WORLD_UP = new CANNON.Vec3();
const TMP_TORQUE = new CANNON.Vec3();
const TMP_TARGET_UP = new CANNON.Vec3();

export class PhysicsWorld {
  readonly world: CANNON.World;
  readonly bodies: CANNON.Body[] = [];
  readonly meta: BodyMeta[] = [];

  private readonly itemMat: CANNON.Material;
  private readonly floorMat: CANNON.Material;
  private readonly itemItemContact: CANNON.ContactMaterial;
  private readonly itemFloorContact: CANNON.ContactMaterial;
  private readonly walls: {
    back: CANNON.Body;
    front: CANNON.Body;
    left: CANNON.Body;
    right: CANNON.Body;
    bottom: CANNON.Body;
    top: CANNON.Body;
  };

  private readonly pointerBody: CANNON.Body;
  private readonly wallSet = new Set<CANNON.Body>();
  private readonly bodyById = new Map<number, CANNON.Body>();
  private readonly metaById = new Map<number, BodyMeta>();
  private readonly pendingImpacts: PendingImpact[] = [];

  private pointerActive = false;
  private lastPointerPos = new CANNON.Vec3();
  private bounds: BoundsSize;
  private lastImpactEmitMs = 0;
  private nextBodyId = 1;
  private activeTheme: ThemeSpec | null = null;
  private targetIntactCount = 18;
  private refBaseSize = 0.35;
  private lastReplenishMs = 0;
  private spawnGraceUntilMs = 0;

  private onCollision?: CollisionCallback;
  private onTouchNudge?: TouchNudgeCallback;
  private lifecycle: PhysicsLifecycleCallbacks;

  constructor(
    initialBounds: BoundsSize,
    onCollision?: CollisionCallback,
    onTouchNudge?: TouchNudgeCallback,
    lifecycle: PhysicsLifecycleCallbacks = {},
  ) {
    this.bounds = { ...initialBounds };
    this.onCollision = onCollision;
    this.onTouchNudge = onTouchNudge;
    this.lifecycle = lifecycle;

    this.world = new CANNON.World({
      gravity: new CANNON.Vec3(0, -28.0, -22.5),
    });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = false;
    (this.world.solver as CANNON.GSSolver).iterations = 16;

    this.itemMat = new CANNON.Material('item');
    this.floorMat = new CANNON.Material('floor');

    this.itemItemContact = new CANNON.ContactMaterial(this.itemMat, this.itemMat, {
      friction: 0.2,
      restitution: 0.45,
      contactEquationStiffness: 5e7,
      contactEquationRelaxation: 3.5,
      frictionEquationStiffness: 2e7,
      frictionEquationRelaxation: 3.5,
    });
    this.itemFloorContact = new CANNON.ContactMaterial(this.itemMat, this.floorMat, {
      friction: 0.35,
      restitution: 0.3,
      contactEquationStiffness: 5e7,
      contactEquationRelaxation: 3.5,
      frictionEquationStiffness: 2e7,
      frictionEquationRelaxation: 3.5,
    });
    this.world.addContactMaterial(this.itemItemContact);
    this.world.addContactMaterial(this.itemFloorContact);
    this.world.defaultContactMaterial = this.itemItemContact;

    const makeWall = () =>
      new CANNON.Body({
        mass: 0,
        material: this.floorMat,
        shape: new CANNON.Plane(),
      });

    this.walls = {
      back: makeWall(),
      front: makeWall(),
      left: makeWall(),
      right: makeWall(),
      bottom: makeWall(),
      top: makeWall(),
    };

    this.walls.front.quaternion.setFromEuler(0, Math.PI, 0);
    this.walls.left.quaternion.setFromEuler(0, Math.PI / 2, 0);
    this.walls.right.quaternion.setFromEuler(0, -Math.PI / 2, 0);
    this.walls.bottom.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.walls.top.quaternion.setFromEuler(Math.PI / 2, 0, 0);

    Object.values(this.walls).forEach((w) => {
      this.wallSet.add(w);
      this.world.addBody(w);
    });
    this.applyWallPositions();

    this.pointerBody = new CANNON.Body({
      type: CANNON.Body.KINEMATIC,
      mass: 0,
      material: this.itemMat,
      shape: new CANNON.Sphere(0.45),
      collisionResponse: false,
      position: new CANNON.Vec3(0, 0, 100),
    });
    this.world.addBody(this.pointerBody);
  }

  private applyWallPositions(): void {
    const { halfW, halfH, depth } = this.bounds;
    const hz = depth * 0.5;
    this.walls.back.position.set(0, 0, -hz);
    this.walls.front.position.set(0, 0, hz);
    this.walls.left.position.set(-halfW, 0, 0);
    this.walls.right.position.set(halfW, 0, 0);
    this.walls.bottom.position.set(0, -halfH, 0);
    this.walls.top.position.set(0, halfH, 0);
  }

  resizeBounds(next: BoundsSize): void {
    this.bounds = { ...next };
    this.applyWallPositions();

    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      const m = this.meta[i];
      const padX = m.halfExtents[0];
      const padY = m.halfExtents[1];
      const padZ = m.halfExtents[2];
      const maxX = Math.max(0.05, this.bounds.halfW - padX);
      const maxY = Math.max(0.05, this.bounds.halfH - padY);
      const maxZ = Math.max(0.05, this.bounds.depth * 0.5 - padZ);
      b.position.x = Math.max(-maxX, Math.min(maxX, b.position.x));
      b.position.y = Math.max(-maxY, Math.min(maxY, b.position.y));
      b.position.z = Math.max(-maxZ, Math.min(maxZ, b.position.z));
    }
  }

  private registerBody(body: CANNON.Body, meta: BodyMeta): void {
    this.world.addBody(body);
    this.bodies.push(body);
    this.meta.push(meta);
    this.bodyById.set(meta.id, body);
    this.metaById.set(meta.id, meta);

    body.addEventListener('collide', (evt: { body: CANNON.Body; contact: CANNON.ContactEquation }) => {
      if (evt.body === this.pointerBody) {
        this.onTouchNudge?.();
        return;
      }

      const impact = Math.abs(evt.contact.getImpactVelocityAlongNormal());
      if (this.activeTheme?.squashStretch && meta.role === 'intact' && impact > 1.0) {
        meta.squash = Math.min(1.0, Math.max(meta.squash, impact / 11.0));
      }

      if (this.activeTheme?.fragile && meta.role === 'intact' && performance.now() >= this.spawnGraceUntilMs) {
        const minTrigger = this.activeTheme.fragile.crackSpeed ?? this.activeTheme.fragile.breakSpeed;
        if (impact >= minTrigger) {
          this.pendingImpacts.push({ bodyId: meta.id, impact });
        }
      }

      if (!this.onCollision) return;
      const now = performance.now();
      if (now - this.lastImpactEmitMs < 34) return;
      if (impact > 1.15) {
        this.lastImpactEmitMs = now;
        this.onCollision({
          speed: impact,
          kind: this.wallSet.has(evt.body) ? 'wall' : 'body',
          mass: body.mass,
          materialTag: meta.materialTag,
        });
      }
    });
  }

  private removeBodyById(id: number): boolean {
    const idx = this.meta.findIndex((m) => m.id === id);
    if (idx === -1) return false;
    const body = this.bodies[idx];
    this.world.removeBody(body);
    this.bodies.splice(idx, 1);
    this.meta.splice(idx, 1);
    this.bodyById.delete(id);
    this.metaById.delete(id);
    this.lifecycle.onBodyRemoved?.(id);
    return true;
  }

  private createIntactItem(
    theme: ThemeSpec,
    index: number,
    baseSize: number,
    posX: number,
    posY: number,
    posZ: number,
  ): BodyMeta {
    let scale = 1;
    let massMul = 1;
    let materialTag: MaterialTag | undefined;
    let bodyMass = theme.mass;
    let linDamp = theme.linearDamping;
    let angDamp = theme.angularDamping;

    if (theme.id === 'paper' || theme.id === 'wood' || theme.id === 'stone') {
      materialTag = theme.id;
    } else if (theme.id === 'trio') {
      const order: MaterialTag[] = ['paper', 'wood', 'stone'];
      materialTag = order[index % 3];
      if (materialTag === 'paper') {
        bodyMass = 0.14;
        linDamp = 0.08;
        angDamp = 0.12;
      } else if (materialTag === 'wood') {
        bodyMass = 0.78;
        linDamp = 0.01;
        angDamp = 0.025;
      } else {
        bodyMass = 3.4;
        linDamp = 0.008;
        angDamp = 0.024;
      }
    }

    if (theme.id === 'bearings') {
      const isLarge = index % 4 === 0;
      scale = isLarge ? 1.26 : 0.68;
      massMul = isLarge ? 2.0 : 0.32;
    } else if (theme.shapeKind === 'diamond') {
      scale = 0.84 + ((index * 7) % 5) * 0.08;
      massMul = scale * scale * scale;
    } else if (theme.shapeKind === 'ingot') {
      scale = 0.94 + (index % 3) * 0.05;
      massMul = scale * scale * scale;
    } else if (theme.shapeKind === 'ice') {
      scale = 0.93 + ((index * 5) % 4) * 0.045;
      massMul = scale * scale * scale;
    } else {
      scale = 0.97 + (index % 3) * 0.025;
      massMul = scale * scale * scale;
    }

    const body = new CANNON.Body({
      mass: bodyMass * massMul,
      material: this.itemMat,
      linearDamping: linDamp,
      angularDamping: angDamp,
      position: new CANNON.Vec3(posX, posY, posZ),
    });

    let halfExtents: [number, number, number];
    const r = baseSize * scale;

    if (theme.shapeKind === 'diamond') {
      const boxA = new CANNON.Box(new CANNON.Vec3(r * 0.64, r * 0.46, r * 0.64));
      const boxB = new CANNON.Box(new CANNON.Vec3(r * 0.64, r * 0.46, r * 0.64));
      const q45 = new CANNON.Quaternion();
      q45.setFromEuler(0, Math.PI / 4, 0);
      body.addShape(boxA);
      body.addShape(boxB, new CANNON.Vec3(), q45);
      halfExtents = [r * 0.85, r * 0.75, r * 0.85];
    } else if (theme.shapeKind === 'ingot') {
      const w = r * 1.18;
      const t = r * 0.68;
      const l = r * 2.28;
      body.addShape(new CANNON.Box(new CANNON.Vec3(w * 0.5, t * 0.5, l * 0.5)));
      halfExtents = [w * 0.5, t * 0.5, l * 0.5];
    } else if (theme.shapeKind === 'dice') {
      const edge = r * 1.66;
      const he = edge * 0.5;
      body.addShape(new CANNON.Box(new CANNON.Vec3(he, he, he)));
      halfExtents = [he, he, he];
    } else if (theme.shapeKind === 'ice') {
      const edge = r * 1.72;
      const hx = edge * 0.5;
      const hy = edge * 0.46;
      const hz = edge * 0.5;
      body.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
      halfExtents = [hx, hy, hz];
    } else if (theme.shapeKind === 'bulb') {
      body.addShape(new CANNON.Sphere(r * 0.92), new CANNON.Vec3(0, r * 0.24, 0));
      body.addShape(new CANNON.Sphere(r * 0.46), new CANNON.Vec3(0, -r * 0.82, 0));
      halfExtents = [r * 0.92, r * 1.18, r * 0.92];
    } else if (theme.shapeKind === 'balloon') {
      body.addShape(new CANNON.Sphere(r * 0.95), new CANNON.Vec3(0, r * 0.14, 0));
      body.addShape(new CANNON.Sphere(r * 0.46), new CANNON.Vec3(0, -r * 0.58, 0));
      halfExtents = [r * 0.95, r * 1.12, r * 0.95];
    } else {
      body.addShape(new CANNON.Sphere(r));
      halfExtents = [r, r, r];
    }

    body.quaternion.setFromEuler(
      (index * 0.73) % (Math.PI * 2),
      (index * 1.37) % (Math.PI * 2),
      (index * 0.41) % (Math.PI * 2),
    );
    body.angularVelocity.set(
      Math.sin(index * 3.1) * 1.1,
      Math.cos(index * 2.7) * 1.1,
      Math.sin(index * 4.9) * 1.1,
    );

    const variantCount = theme.variantCount ?? 1;
    const meta: BodyMeta = {
      id: this.nextBodyId++,
      index,
      variantIndex: index % variantCount,
      role: 'intact',
      materialTag,
      scale,
      kind: theme.shapeKind,
      halfExtents,
      cracked: false,
      createdAtMs: performance.now(),
      squash: 0,
    };

    this.registerBody(body, meta);
    return meta;
  }

  spawnForTheme(theme: ThemeSpec): BodyMeta[] {
    for (const b of this.bodies) {
      this.world.removeBody(b);
    }
    this.bodies.length = 0;
    this.meta.length = 0;
    this.bodyById.clear();
    this.metaById.clear();
    this.pendingImpacts.length = 0;

    this.activeTheme = theme;
    this.itemItemContact.friction = theme.friction;
    this.itemItemContact.restitution = theme.restitution;
    this.itemFloorContact.friction = theme.floorFriction;
    this.itemFloorContact.restitution = theme.floorRestitution;

    const fullW = this.bounds.halfW * 2;
    const fullH = this.bounds.halfH * 2;
    const refSpan = Math.min(fullW, fullH);
    const areaFactor = Math.max(0.85, Math.min(1.55, (fullW * fullH) / Math.max(0.5, refSpan * refSpan) / 1.9));
    const count = Math.round(theme.baseCount * areaFactor);
    const baseSize = refSpan * theme.sizeFactor;

    this.targetIntactCount = count;
    this.refBaseSize = baseSize;
    this.lastReplenishMs = performance.now();
    this.spawnGraceUntilMs = this.lastReplenishMs + 1100;

    const usableW = Math.max(0.5, fullW - baseSize * 2.2);
    const usableH = Math.max(0.5, fullH - baseSize * 2.2);
    const cols = Math.max(3, Math.floor(usableW / (baseSize * 1.95)));
    const buoyant = (theme.gravityMultiplier ?? 1) < 0;

    for (let i = 0; i < count; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const jitterX = Math.sin(i * 19.3) * 0.5 * baseSize * 0.45;
      const jitterY = Math.cos(i * 11.7) * 0.5 * baseSize * 0.45;

      const startX = -usableW * 0.45 + ((col + 0.5) / cols) * usableW * 0.9 + jitterX;
      const baseRowY = -usableH * 0.42 + ((row + 0.5) / Math.ceil(count / cols)) * usableH * 0.72;
      const startY = (buoyant ? -baseRowY : baseRowY) + jitterY;
      const startZ = ((i % 3) - 1) * Math.min(0.28, this.bounds.depth * 0.14);

      this.createIntactItem(theme, i, baseSize, startX, startY, startZ);
    }

    this.resizeBounds(this.bounds);
    return this.meta;
  }

  private trimShardsForCapacity(needed: number): void {
    const shards = this.meta.filter((m) => m.role !== 'intact');
    const excess = shards.length + needed - MAX_ACTIVE_SHARDS;
    if (excess <= 0) return;
    shards.sort((a, b) => a.createdAtMs - b.createdAtMs);
    for (let i = 0; i < Math.min(excess, shards.length); i++) {
      this.removeBodyById(shards[i].id);
    }
  }

  private shatterBody(targetId: number, fragile: FragileSpec): void {
    const body = this.bodyById.get(targetId);
    const meta = this.metaById.get(targetId);
    if (!body || !meta || meta.role !== 'intact' || !this.activeTheme) return;

    const theme = this.activeTheme;
    const pos = body.position.clone();
    const vel = body.velocity.clone();
    const q = body.quaternion.clone();
    const variantIndex = meta.variantIndex;
    const scale = meta.scale;
    const r = this.refBaseSize * scale;

    this.removeBodyById(targetId);
    this.trimShardsForCapacity(fragile.shardCount + (fragile.keepCap ? 1 : 0));

    const nowMs = performance.now();

    if (fragile.keepCap) {
      const capOffset = new CANNON.Vec3(0, -r * 0.82, 0);
      q.vmult(capOffset, capOffset);
      const capBody = new CANNON.Body({
        mass: theme.mass * 0.45,
        material: this.itemMat,
        linearDamping: 0.02,
        angularDamping: 0.05,
        position: new CANNON.Vec3(pos.x + capOffset.x, pos.y + capOffset.y, pos.z + capOffset.z),
      });
      capBody.addShape(new CANNON.Sphere(r * 0.44));
      capBody.quaternion.copy(q);
      capBody.velocity.set(
        vel.x * 0.55 + (Math.random() - 0.5) * 4,
        vel.y * 0.55 + (Math.random() - 0.5) * 4,
        vel.z * 0.4 + Math.random() * 2,
      );
      capBody.angularVelocity.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
      );

      const capMeta: BodyMeta = {
        id: this.nextBodyId++,
        index: meta.index,
        variantIndex,
        role: 'cap',
        scale,
        kind: theme.shapeKind,
        halfExtents: [r * 0.44, r * 0.44, r * 0.44],
        cracked: false,
        createdAtMs: nowMs,
        ttlMs: 6500,
        squash: 0,
      };
      this.registerBody(capBody, capMeta);
      this.lifecycle.onBodyAdded?.(capMeta);
    }

    const ttlMs = fragile.shardKind === 'confetti' ? 3200 : 4800;
    for (let s = 0; s < fragile.shardCount; s++) {
      const ang = (s / fragile.shardCount) * Math.PI * 2 + Math.random() * 0.6;
      const radial = r * (0.28 + Math.random() * 0.35);
      const shardR = r * (fragile.shardKind === 'confetti' ? 0.36 : 0.44);
      const shardScale = scale * (0.75 + Math.random() * 0.45);

      const sBody = new CANNON.Body({
        mass: theme.mass * (fragile.shardKind === 'confetti' ? 0.06 : 0.14),
        material: this.itemMat,
        linearDamping: fragile.shardKind === 'confetti' ? 0.16 : 0.02,
        angularDamping: fragile.shardKind === 'confetti' ? 0.1 : 0.03,
        position: new CANNON.Vec3(
          pos.x + Math.cos(ang) * radial,
          pos.y + Math.sin(ang) * radial,
          pos.z + (Math.random() - 0.5) * r * 0.4,
        ),
      });
      sBody.addShape(new CANNON.Sphere(shardR));
      const burst = fragile.shardKind === 'confetti' ? 6.0 : 4.8;
      sBody.velocity.set(
        vel.x * 0.35 + Math.cos(ang) * (burst + Math.random() * 3.2),
        vel.y * 0.35 + Math.sin(ang) * (burst + Math.random() * 3.2),
        vel.z * 0.25 + (Math.random() * 2.8 - 0.6),
      );
      sBody.angularVelocity.set(
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18,
      );

      const sMeta: BodyMeta = {
        id: this.nextBodyId++,
        index: meta.index,
        variantIndex: fragile.shardKind === 'confetti' ? s % 5 : variantIndex,
        role: 'shard',
        shardKind: fragile.shardKind,
        scale: shardScale,
        kind: theme.shapeKind,
        halfExtents: [shardR, shardR, shardR],
        cracked: false,
        createdAtMs: nowMs,
        ttlMs,
        squash: 0,
      };
      this.registerBody(sBody, sMeta);
      this.lifecycle.onBodyAdded?.(sMeta);
    }

    this.resizeBounds(this.bounds);
    this.lifecycle.onBreak?.(fragile.shardKind);
  }

  private processPendingEvents(nowMs: number): void {
    const theme = this.activeTheme;
    const fragile = theme?.fragile;

    if (fragile && theme && this.pendingImpacts.length > 0) {
      const maxByBody = new Map<number, number>();
      for (const item of this.pendingImpacts) {
        const prev = maxByBody.get(item.bodyId) ?? 0;
        if (item.impact > prev) maxByBody.set(item.bodyId, item.impact);
      }
      this.pendingImpacts.length = 0;

      let breaksThisStep = 0;
      for (const [bodyId, impact] of maxByBody) {
        if (breaksThisStep >= 3) break;
        const m = this.metaById.get(bodyId);
        if (!m || m.role !== 'intact') continue;

        if (fragile.mode === 'crackle') {
          if (impact >= fragile.breakSpeed) {
            this.shatterBody(bodyId, fragile);
            breaksThisStep += 1;
          } else if (!m.cracked && impact >= (fragile.crackSpeed ?? 7.0)) {
            m.cracked = true;
            this.lifecycle.onBodyCracked?.(m);
            this.lifecycle.onCrack?.(theme.id);
          }
        } else if (impact >= fragile.breakSpeed) {
          this.shatterBody(bodyId, fragile);
          breaksThisStep += 1;
        }
      }
    } else {
      this.pendingImpacts.length = 0;
    }

    const expiredIds: number[] = [];
    for (const m of this.meta) {
      if (m.ttlMs !== undefined && nowMs - m.createdAtMs >= m.ttlMs) {
        expiredIds.push(m.id);
      }
    }
    for (const id of expiredIds) {
      this.removeBodyById(id);
    }

    if (theme && theme.fragile) {
      let intactCount = 0;
      for (const m of this.meta) {
        if (m.role === 'intact') intactCount += 1;
      }
      const minIntact = Math.max(4, Math.floor(this.targetIntactCount * 0.55));
      if (intactCount < minIntact && nowMs - this.lastReplenishMs > 900) {
        this.lastReplenishMs = nowMs;
        const buoyant = (theme.gravityMultiplier ?? 1) < 0;
        const rx = (Math.random() - 0.5) * this.bounds.halfW * 1.1;
        const ry = buoyant ? -this.bounds.halfH * 0.65 : this.bounds.halfH * 0.55;
        const rz = this.bounds.depth * 0.16;
        const fresh = this.createIntactItem(theme, this.nextBodyId, this.refBaseSize, rx, ry, rz);
        this.resizeBounds(this.bounds);
        this.lifecycle.onBodyAdded?.(fresh);
      }
    }
  }

  pokeAt(worldX: number, worldY: number): boolean {
    const theme = this.activeTheme;
    if (!theme?.fragile) return false;

    let bestId = -1;
    let bestDist = Infinity;
    for (let i = 0; i < this.bodies.length; i++) {
      const m = this.meta[i];
      if (m.role !== 'intact') continue;
      const b = this.bodies[i];
      const d = Math.hypot(b.position.x - worldX, b.position.y - worldY);
      const hitR = Math.max(m.halfExtents[0], m.halfExtents[1]) * 1.45;
      if (d < hitR && d < bestDist) {
        bestDist = d;
        bestId = m.id;
      }
    }

    if (bestId === -1) return false;

    const hitMeta = this.metaById.get(bestId);
    if (!hitMeta) return false;

    if (theme.fragile.mode === 'crackle' && !hitMeta.cracked) {
      hitMeta.cracked = true;
      this.lifecycle.onBodyCracked?.(hitMeta);
      this.lifecycle.onCrack?.(theme.id);
      return true;
    }

    this.shatterBody(bestId, theme.fragile);
    return true;
  }

  triggerBreakDemo(maxCount = 2): number {
    const fragile = this.activeTheme?.fragile;
    if (!fragile) return 0;
    const candidates = this.meta.filter((m) => m.role === 'intact');
    let count = 0;
    for (let i = 0; i < Math.min(maxCount, candidates.length); i++) {
      this.shatterBody(candidates[i].id, fragile);
      count += 1;
    }
    return count;
  }

  setGravity(gx: number, gy: number, gz: number): void {
    const mult = this.activeTheme?.gravityMultiplier ?? 1;
    const zScale = this.activeTheme?.zGravityScale ?? 1;
    this.world.gravity.set(gx * mult, gy * mult, gz * zScale);
  }

  applyShakeImpulse(strength = 1.0): void {
    const mult = Math.abs(this.activeTheme?.gravityMultiplier ?? 1);
    const scale = 0.65 + mult * 0.35;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      const rx = (Math.random() - 0.5) * 12.5 * strength * scale;
      const ry = (Math.random() - 0.35) * 13.5 * strength * scale;
      const rz = (Math.random() * 5.0 + 2.2) * strength;
      b.velocity.x += rx;
      b.velocity.y += ry;
      b.velocity.z += rz;
      b.angularVelocity.x += (Math.random() - 0.5) * 11 * strength;
      b.angularVelocity.y += (Math.random() - 0.5) * 11 * strength;
      b.angularVelocity.z += (Math.random() - 0.5) * 11 * strength;
    }
  }

  setPointerPusher(active: boolean, x = 0, y = 0, z = 0): void {
    if (!active) {
      this.pointerActive = false;
      this.pointerBody.collisionResponse = false;
      this.pointerBody.velocity.set(0, 0, 0);
      this.pointerBody.position.set(0, 0, 100);
      return;
    }

    const nextPos = new CANNON.Vec3(x, y, z);
    if (!this.pointerActive) {
      this.pointerActive = true;
      this.pointerBody.collisionResponse = true;
      this.pointerBody.position.copy(nextPos);
      this.pointerBody.velocity.set(0, 0, 0);
    } else {
      const vx = Math.max(-20, Math.min(20, (nextPos.x - this.lastPointerPos.x) * 42));
      const vy = Math.max(-20, Math.min(20, (nextPos.y - this.lastPointerPos.y) * 42));
      this.pointerBody.position.copy(nextPos);
      this.pointerBody.velocity.set(vx, vy, 0);
    }
    this.lastPointerPos.copy(nextPos);
  }

  getMotionMetrics(): MotionMetrics {
    let sum = 0;
    let maxSpeed = 0;
    let movingCount = 0;
    for (let i = 0; i < this.bodies.length; i++) {
      const sp = this.bodies[i].velocity.length();
      if (sp > 0.35) {
        sum += sp;
        movingCount += 1;
        if (sp > maxSpeed) maxSpeed = sp;
      }
    }
    return {
      avgSpeed: movingCount > 0 ? sum / movingCount : 0,
      maxSpeed,
      movingCount,
    };
  }

  getRoleCounts(): { intact: number; shards: number; cracked: number } {
    let intact = 0;
    let shards = 0;
    let cracked = 0;
    for (const m of this.meta) {
      if (m.role === 'intact') {
        intact += 1;
        if (m.cracked) cracked += 1;
      } else {
        shards += 1;
      }
    }
    return { intact, shards, cracked };
  }

  private applyRealisticForces(dt: number): void {
    const theme = this.activeTheme;
    if (!theme) return;

    const floorZ = -this.bounds.depth * 0.5;
    const normalAcc = Math.max(0, -this.world.gravity.z);
    const muRollBase = theme.rollingResistance;
    const airDragBase = theme.airDrag;
    const buoyancyTorque = theme.buoyancyTorque ?? 0;

    // For buoyant balloons, compute direction pointing along buoyancy (which is the active world gravity direction)
    if (buoyancyTorque > 0) {
      const gLen = this.world.gravity.length();
      if (gLen > 0.1) {
        TMP_TARGET_UP.set(
          this.world.gravity.x / gLen,
          this.world.gravity.y / gLen,
          this.world.gravity.z / gLen,
        );
      } else {
        TMP_TARGET_UP.set(0, 1, 0);
      }
    }

    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      const m = this.meta[i];
      if (b.mass <= 0) continue;

      // 1) Quadratic aerodynamic drag: F_d = -c_d * |v| * v (physical Reynolds-regime drag)
      let airDrag = airDragBase;
      if (m.materialTag === 'paper') airDrag = 0.34;
      else if (m.materialTag === 'wood') airDrag = 0.012;
      else if (m.materialTag === 'stone') airDrag = 0.003;

      if (airDrag > 0.0005) {
        const vx = b.velocity.x;
        const vy = b.velocity.y;
        const vz = b.velocity.z;
        const spd = Math.hypot(vx, vy, vz);
        if (spd > 0.01) {
          // Clamp drag factor so explicit force never overshoots velocity in a single step
          const k = Math.min(b.mass / (dt * 2.5), airDrag * b.mass * spd);
          b.force.x -= vx * k;
          b.force.y -= vy * k;
          b.force.z -= vz * k;
        }
      }

      // 2) Physically-modeled surface rolling resistance when in contact with floor
      if (muRollBase > 0 && normalAcc > 0.2) {
        const distAboveFloor = b.position.z - m.halfExtents[2] - floorZ;
        if (distAboveFloor < 0.09) {
          let muRoll = muRollBase;
          if (m.materialTag === 'paper') muRoll = 0.14;
          else if (m.materialTag === 'wood') muRoll = 0.045;
          else if (m.materialTag === 'stone') muRoll = 0.055;

          const wx = b.angularVelocity.x;
          const wy = b.angularVelocity.y;
          const wz = b.angularVelocity.z;
          const wXY = Math.hypot(wx, wy);

          // Rolling torque τ_r = -μ_r * N * R opposing rolling axes (X, Y) + gentle spin friction (Z)
          if (wXY > 0.02) {
            const damp = Math.exp(-muRoll * (normalAcc / 9.8) * 1.65 * dt);
            b.angularVelocity.x *= damp;
            b.angularVelocity.y *= damp;
          }
          if (Math.abs(wz) > 0.02) {
            const spinDamp = Math.exp(-muRoll * (normalAcc / 9.8) * 1.15 * dt);
            b.angularVelocity.z *= spinDamp;
          }
        }
      }

      // 3) Buoyancy righting torque for helium balloons (heavier knot hangs downward)
      if (buoyancyTorque > 0 && m.role === 'intact') {
        b.quaternion.vmult(TMP_LOCAL_UP, TMP_WORLD_UP);
        TMP_WORLD_UP.cross(TMP_TARGET_UP, TMP_TORQUE);
        b.torque.x += TMP_TORQUE.x * buoyancyTorque * b.mass;
        b.torque.y += TMP_TORQUE.y * buoyancyTorque * b.mass;
        b.torque.z += TMP_TORQUE.z * buoyancyTorque * b.mass;
      }
    }
  }

  step(dtSeconds: number): void {
    const dt = Math.min(0.05, Math.max(0.001, dtSeconds));
    const decay = Math.exp(-10 * dt);
    for (const m of this.meta) {
      if (m.squash > 0.001) m.squash *= decay;
      else m.squash = 0;
    }
    this.applyRealisticForces(dt);
    this.world.step(1 / 120, dt, 8);
    this.processPendingEvents(performance.now());
  }
}
