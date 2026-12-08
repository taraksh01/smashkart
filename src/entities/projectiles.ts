/**
 * Weapons in flight: missiles, mines, oil slicks and shockwaves. Meshes are
 * pooled per kind so firing never allocates during a race.
 */

import * as THREE from "three";
import type { Kart } from "./kart.ts";
import type { Effects } from "./effects.ts";

export type ProjectileKind = "homing" | "missile" | "mine" | "oil" | "pulse";

/** Returns the ground height under a world position, for circuits or arenas. */
export type GroundProvider = (x: number, z: number) => number;

export interface Projectile {
  kind: ProjectileKind;
  owner: number;
  mesh: THREE.Object3D;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number;
  life: number;
  age: number;
  armTime: number;
  damage: number;
  radius: number;
  homing: boolean;
  targetId: number;
  spin: number;
  dead: boolean;
  hits: Set<number>;
  /** Ground-following flag for stationary hazards. */
  grounded: boolean;
  /** Straight-line speed for fliers. */
  speed: number;
}

export interface HitEvent {
  kind: ProjectileKind;
  owner: number;
  victim: number;
  x: number;
  y: number;
  z: number;
  damage: number;
  /** Seconds the victim should spin for. */
  spin: number;
}

const SPECS: Record<ProjectileKind, { damage: number; radius: number; life: number; arm: number }> = {
  // Aimed/active weapons out-punish fire-and-forget ones: the Bolt hits
  // hardest of the projectiles, the auto-aim Tracker and passive Mine less.
  homing: { damage: 30, radius: 1.3, life: 6, arm: 0.12 },
  missile: { damage: 38, radius: 1.2, life: 3.4, arm: 0.1 },
  mine: { damage: 40, radius: 2.4, life: 40, arm: 0.6 },
  oil: { damage: 0, radius: 3.6, life: 30, arm: 0.15 },
  pulse: { damage: 46, radius: 0, life: 0.7, arm: 0 },
};

export class Projectiles {
  readonly group = new THREE.Group();
  private list: Projectile[] = [];
  private pool = new Map<ProjectileKind, THREE.Object3D[]>();
  private groundAt: GroundProvider;
  private effects: Effects;
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];

  constructor(groundAt: GroundProvider, effects: Effects, shadows: boolean) {
    this.groundAt = groundAt;
    this.effects = effects;
    void shadows;
  }

  private buildMesh(kind: ProjectileKind): THREE.Object3D {
    const g = this.geometries;
    const m = this.materials;
    const root = new THREE.Group();
    if (kind === "homing" || kind === "missile") {
      const color = kind === "homing" ? 0xff4d3d : 0x2fd8bb;
      const body = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.22, 0.5, 4, 10).rotateX(Math.PI / 2),
        new THREE.MeshStandardMaterial({ color, metalness: 0.5, roughness: 0.35, emissive: new THREE.Color(color), emissiveIntensity: 0.5 }),
      );
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.4, 10).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.6, roughness: 0.3 }));
      tip.position.z = 0.5;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.24), new THREE.MeshStandardMaterial({ color: 0x22262c }));
      fin.position.z = -0.3;
      root.add(body, tip, fin);
      g.push(body.geometry, tip.geometry, fin.geometry);
      m.push(body.material as THREE.Material, tip.material as THREE.Material, fin.material as THREE.Material);
    } else if (kind === "mine") {
      const core = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.55, 1),
        new THREE.MeshStandardMaterial({ color: 0xd7ff3d, metalness: 0.4, roughness: 0.4, emissive: new THREE.Color(0xd7ff3d), emissiveIntensity: 0.35 }),
      );
      const light = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xff2a10 }),
      );
      light.position.y = 0.62;
      light.name = "blinker";
      root.add(core, light);
      g.push(core.geometry, light.geometry);
      m.push(core.material as THREE.Material, light.material as THREE.Material);
    } else if (kind === "oil") {
      const puddle = new THREE.Mesh(
        new THREE.CircleGeometry(3.2, 22).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: 0x0a0a10, metalness: 0.75, roughness: 0.14, transparent: true, opacity: 0.9 }),
      );
      root.add(puddle);
      g.push(puddle.geometry);
      m.push(puddle.material as THREE.Material);
    } else {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.6, 1, 40).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xffc53d, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      root.add(ring);
      g.push(ring.geometry);
      m.push(ring.material as THREE.Material);
    }
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.castShadow = false;
    });
    return root;
  }

  spawn(
    kind: ProjectileKind,
    owner: number,
    x: number,
    y: number,
    z: number,
    heading: number,
    targetId = -1,
  ): Projectile {
    const spec = SPECS[kind];
    let mesh = this.pool.get(kind)?.pop();
    if (!mesh) mesh = this.buildMesh(kind);
    mesh.visible = true;
    this.group.add(mesh);

    const speed = kind === "missile" ? 62 : kind === "homing" ? 52 : 0;
    const p: Projectile = {
      kind,
      owner,
      mesh,
      x,
      y,
      z,
      vx: Math.sin(heading) * speed,
      vy: 0,
      vz: Math.cos(heading) * speed,
      heading,
      life: spec.life,
      age: 0,
      armTime: spec.arm,
      damage: spec.damage,
      radius: spec.radius,
      homing: kind === "homing",
      targetId,
      spin: kind === "oil" ? 1.5 : kind === "mine" ? 1.1 : (kind === "homing" || kind === "missile") ? 0.7 : 1.0,
      dead: false,
      hits: new Set(),
      grounded: kind === "mine" || kind === "oil",
      speed,
    };
    this.list.push(p);
    return p;
  }

  spawnPulse(owner: number, x: number, y: number, z: number, radius: number): void {
    const p = this.spawn("pulse", owner, x, y, z, 0);
    p.radius = radius;
  }

  update(dt: number, karts: Kart[], onHit: (ev: HitEvent) => void): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.age += dt;
      const spec = SPECS[p.kind];

      if (p.kind === "pulse") {
        const t = Math.min(1, p.age / p.life);
        const r = p.radius * (0.15 + t * 0.9);
        p.mesh.scale.setScalar(r);
        p.mesh.position.set(p.x, p.y + 0.15, p.z);
        (p.mesh.children[0] as THREE.Mesh).visible = true;
        const mat = (p.mesh.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial;
        mat.opacity = 0.85 * (1 - t);
        for (const k of karts) {
          if (p.hits.has(k.id) || k.eliminated) continue;
          if (k.id === p.owner && p.age < 0.15) continue;
          const dx = k.vehicle.x - p.x;
          const dz = k.vehicle.z - p.z;
          if (dx * dx + dz * dz < r * r) {
            p.hits.add(k.id);
            onHit({ kind: "pulse", owner: p.owner, victim: k.id, x: p.x, y: p.y, z: p.z, damage: p.damage, spin: p.spin });
          }
        }
        if (p.age >= p.life) this.retire(p, i);
        continue;
      }

      if (!p.grounded) {
        if (p.homing) this.steerHoming(p, dt, karts);
        p.vx = Math.sin(p.heading) * p.speed;
        p.vz = Math.cos(p.heading) * p.speed;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.y += p.vy * dt;
        // Fly level with the road.
        p.y += (this.groundAt(p.x, p.z) + 0.7 - p.y) * Math.min(1, dt * 6);
      } else {
        p.y = this.groundAt(p.x, p.z) + (p.kind === "oil" ? 0.05 : 0.0);
      }

      p.mesh.position.set(p.x, p.y, p.z);
      p.mesh.rotation.y = p.heading;
      if (p.kind === "mine") {
        const blinker = p.mesh.getObjectByName("blinker");
        if (blinker) blinker.visible = Math.sin(p.age * (p.age > spec.arm ? 16 : 6)) > 0;
      }
      if (p.kind === "oil") p.mesh.rotation.y = 0;

      // Trail for the fliers.
      if (!p.grounded && Math.random() < 0.7) {
        this.effects.spray(p.x, p.y, p.z, p.kind === "homing" ? 0xff6a4d : 0x6ff0d8, 1, 0.5);
      }

      // Impact.
      if (p.age > p.armTime) {
        for (const k of karts) {
          if (k.id === p.owner && p.age < p.armTime + 0.25) continue;
          if (k.eliminated || k.invuln > 0) continue;
          if (p.hits.has(k.id)) continue;
          const dx = k.vehicle.x - p.x;
          const dz = k.vehicle.z - p.z;
          const dy = k.vehicle.y + k.groundY + 0.6 - p.y;
          const reach = p.radius + 1.35;
          if (dx * dx + dz * dz < reach * reach && Math.abs(dy) < 1.8) {
            p.hits.add(k.id);
            onHit({ kind: p.kind, owner: p.owner, victim: k.id, x: p.x, y: p.y, z: p.z, damage: p.damage, spin: p.spin });
            if (!p.grounded) {
              this.effects.explosion(p.x, p.y, p.z);
              this.retire(p, i);
            }
            break;
          }
        }
        if (p.dead) continue;
      }

      // Mines and slicks expire quietly; fliers pop when they run out of time.
      if (p.age >= p.life) {
        if (!p.grounded) this.effects.explosion(p.x, p.y, p.z);
        this.retire(p, i);
      }
    }
  }

  private steerHoming(p: Projectile, dt: number, karts: Kart[]): void {
    let target = karts.find((k) => k.id === p.targetId);
    if (!target || target.eliminated) {
      // Retarget to the nearest live kart ahead.
      let best: Kart | null = null;
      let bestScore = Infinity;
      for (const k of karts) {
        if (k.eliminated || k.id === p.owner) continue;
        const dx = k.vehicle.x - p.x;
        const dz = k.vehicle.z - p.z;
        const dist = Math.hypot(dx, dz);
        const ahead = dx * Math.sin(p.heading) + dz * Math.cos(p.heading);
        if (ahead < -6) continue;
        const score = dist - ahead * 0.5;
        if (score < bestScore) {
          bestScore = score;
          best = k;
        }
      }
      if (best) {
        p.targetId = best.id;
        target = best;
      }
    }
    if (!target) return;
    const desired = Math.atan2(target.vehicle.x - p.x, target.vehicle.z - p.z);
    let diff = desired - p.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const maxTurn = 3.4 * dt;
    p.heading += Math.max(-maxTurn, Math.min(maxTurn, diff));
    // Aim a little upward at the kart's body.
    p.vy += ((target.vehicle.y + target.groundY + 0.5) - p.y) * dt * 1.5;
    p.vy *= 0.9;
  }

  private retire(p: Projectile, index: number): void {
    p.dead = true;
    this.list.splice(index, 1);
    p.mesh.removeFromParent();
    let pool = this.pool.get(p.kind);
    if (!pool) this.pool.set(p.kind, (pool = []));
    pool.push(p.mesh);
  }

  clear(): void {
    for (let i = this.list.length - 1; i >= 0; i--) this.retire(this.list[i], i);
  }

  get count(): number {
    return this.list.length;
  }

  /** Every live projectile — the AI uses this to see and dodge incoming fire. */
  all(): readonly Projectile[] {
    return this.list;
  }

  dispose(): void {
    this.clear();
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    for (const pool of this.pool.values()) {
      for (const obj of pool) obj.removeFromParent();
    }
    this.pool.clear();
  }
}
