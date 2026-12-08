/**
 * Battle arena: a walled yard with solid obstacles, ramps and item spawn rings.
 * Collision here is deliberately simple — circles and a box — because arena
 * combat wants readable, predictable bounces.
 */

import * as THREE from "three";
import type { ArenaDef } from "../sim/tracks.ts";
import { getTrackDef } from "../sim/tracks.ts";
import type { Theme } from "../sim/tracks.ts";
import type { TrackDef } from "../sim/track.ts";
import { asphaltMap, crateMap, groundMap, stripeMap } from "../render/textures.ts";
import type { Kart } from "../entities/kart.ts";
import { clamp } from "../sim/types.ts";

/**
 * A synthetic near-rectangular loop whose bounds give an arena its sky, sun and
 * terrain. The road itself is never driven — only the environment uses it.
 */
export function arenaSkyShell(halfX: number, halfZ: number): TrackDef {
  const base = getTrackDef("sunset-bay");
  return {
    ...base,
    id: "arena-shell",
    width: 40,
    shape: {
      ...base.shape,
      rx: halfX * 1.3,
      rz: halfZ * 1.3,
      points: 10,
      harmonics: [{ k: 2, a: 0.05, phase: 0 }],
      elevation: [],
      yScale: 0,
    },
    surfaces: undefined,
    widths: undefined,
    boostPads: undefined,
    ramps: undefined,
    itemRows: undefined,
  };
}

export interface ArenaCollider {
  x: number;
  z: number;
  r: number;
  h: number;
}

export interface ArenaSpawn {
  x: number;
  z: number;
  heading: number;
}

export class Arena {
  readonly group = new THREE.Group();
  readonly colliders: ArenaCollider[] = [];
  readonly itemSpots: { x: number; y: number; z: number }[] = [];
  readonly spawns: ArenaSpawn[] = [];
  readonly halfX: number;
  readonly halfZ: number;
  private disposables: { dispose(): void }[] = [];

  constructor(def: ArenaDef, theme: Theme, detail: boolean) {
    this.halfX = def.halfX;
    this.halfZ = def.halfZ;
    const keep = <T extends { dispose(): void }>(x: T): T => {
      this.disposables.push(x);
      return x;
    };

    // Floor.
    const floorTex = keep(asphaltMap(theme.id === "city" ? 0x2c3038 : 0x4b4640));
    floorTex.repeat.set(def.halfX / 6, def.halfZ / 6);
    const floor = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(def.halfX * 2, def.halfZ * 2).rotateX(-Math.PI / 2)),
      keep(new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.9, metalness: 0.05 })),
    );
    floor.receiveShadow = true;
    this.group.add(floor);

    // Skirt outside the walls.
    const skirtTex = keep(groundMap(theme.groundBackup, { rocky: true }));
    skirtTex.repeat.set(10, 10);
    const skirt = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(def.halfX * 6, def.halfZ * 6).rotateX(-Math.PI / 2)),
      keep(new THREE.MeshStandardMaterial({ map: skirtTex, roughness: 1 })),
    );
    skirt.position.y = -0.4;
    this.group.add(skirt);

    // Painted centre ring.
    const ringMat = keep(
      new THREE.MeshBasicMaterial({ color: theme.wallAccent, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }),
    );
    const ring = new THREE.Mesh(keep(new THREE.RingGeometry(15, 16.2, 48).rotateX(-Math.PI / 2)), ringMat);
    ring.position.y = 0.03;
    this.group.add(ring);

    // Perimeter walls.
    const wallH = 4.2;
    const stripeTex = keep(stripeMap(theme.kerb1, theme.kerb2, 2));
    stripeTex.repeat.set(Math.round(def.halfX / 3), 1);
    const wallMat = keep(new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.6, metalness: 0.1 }));
    const capMat = keep(new THREE.MeshStandardMaterial({ color: theme.wall, roughness: 0.5, metalness: 0.2 }));
    const thickness = 2;
    const addWall = (w: number, d: number, x: number, z: number): void => {
      const wall = new THREE.Mesh(keep(new THREE.BoxGeometry(w, wallH, d)), wallMat);
      wall.position.set(x, wallH / 2, z);
      wall.castShadow = true;
      wall.receiveShadow = true;
      const cap = new THREE.Mesh(keep(new THREE.BoxGeometry(w + 0.4, 0.35, d + 0.4)), capMat);
      cap.position.set(x, wallH + 0.15, z);
      this.group.add(wall, cap);
    };
    addWall(def.halfX * 2 + thickness * 2, thickness, 0, def.halfZ + thickness / 2);
    addWall(def.halfX * 2 + thickness * 2, thickness, 0, -def.halfZ - thickness / 2);
    addWall(thickness, def.halfZ * 2, def.halfX + thickness / 2, 0);
    addWall(thickness, def.halfZ * 2, -def.halfX - thickness / 2, 0);

    // Obstacles.
    for (const o of def.obstacles) {
      const mesh = this.buildObstacle(o.kind, o.r, o.h, theme, keep);
      mesh.position.set(o.x, 0, o.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.colliders.push({ x: o.x, z: o.z, r: o.r, h: o.h });
    }

    // Ramps at the mid-edges.
    const rampMat = keep(new THREE.MeshStandardMaterial({ color: theme.wallAccent, roughness: 0.6, metalness: 0.12 }));
    const rampGeo = keep(new THREE.BoxGeometry(12, 0.6, 10));
    for (const [rx, rz, rot] of [
      [0, def.halfZ - 8, 0],
      [0, -def.halfZ + 8, Math.PI],
    ] as [number, number, number][]) {
      const ramp = new THREE.Mesh(rampGeo, rampMat);
      ramp.position.set(rx, 0.9, rz);
      ramp.rotation.x = -0.28;
      ramp.rotation.y = rot;
      ramp.castShadow = true;
      ramp.receiveShadow = true;
      this.group.add(ramp);
    }

    // Item ring.
    const count = def.itemRingCount;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + 0.3;
      this.itemSpots.push({
        x: Math.cos(a) * def.itemRing * Math.min(1, def.halfX / (def.halfX * 0.9 + 1)),
        y: 0,
        z: Math.sin(a) * def.itemRing * 0.85,
      });
    }
    // Extra boxes in the middle of the yard.
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      this.itemSpots.push({ x: Math.cos(a) * 18, y: 0, z: Math.sin(a) * 14 });
    }
    if (!detail) this.itemSpots.length = Math.min(this.itemSpots.length, 8);

    // Spawn ring.
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      this.spawns.push({
        x: Math.cos(a) * def.spawnRadius,
        z: Math.sin(a) * def.spawnRadius * 0.9,
        heading: Math.atan2(-Math.cos(a), -Math.sin(a)),
      });
    }
  }

  private buildObstacle(kind: string, r: number, h: number, theme: Theme, keep: <T extends { dispose(): void }>(x: T) => T): THREE.Mesh {
    switch (kind) {
      case "pillar":
        return new THREE.Mesh(
          keep(new THREE.CylinderGeometry(r, r * 1.05, h * 2.4, 14)),
          keep(new THREE.MeshStandardMaterial({ color: 0x3a4150, roughness: 0.55, metalness: 0.3 })),
        );
      case "rock":
        return new THREE.Mesh(
          keep(new THREE.IcosahedronGeometry(r, 0)),
          keep(new THREE.MeshStandardMaterial({ color: theme.id === "canyon" ? 0x9c6234 : 0x7d766c, roughness: 1, flatShading: true })),
        );
      case "barrier":
        return new THREE.Mesh(
          keep(new THREE.BoxGeometry(r * 2, h * 1.6, 1.6)),
          keep(new THREE.MeshStandardMaterial({ color: theme.wallAccent, roughness: 0.5, metalness: 0.2 })),
        );
      case "crate":
      default: {
        const crateTex = keep(crateMap(theme.id === "city" ? 0x3a4450 : 0x8a6b3f));
        crateTex.repeat.set(1, 1);
        return new THREE.Mesh(
          keep(new THREE.BoxGeometry(r * 2, h * 2, r * 2)),
          keep(new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.85 })),
        );
      }
    }
  }

  /** Push a kart out of the walls and obstacles, killing the inbound velocity. */
  resolve(kart: Kart, onBump: (strength: number) => void): void {
    const v = kart.vehicle;
    const margin = 2.2;
    const bx = this.halfX - margin;
    const bz = this.halfZ - margin;
    let bumped = 0;

    if (v.x < -bx) {
      v.x = -bx;
      if (v.vx < 0) {
        bumped = Math.max(bumped, Math.abs(v.vx));
        v.vx *= -0.35;
      }
    } else if (v.x > bx) {
      v.x = bx;
      if (v.vx > 0) {
        bumped = Math.max(bumped, Math.abs(v.vx));
        v.vx *= -0.35;
      }
    }
    if (v.z < -bz) {
      v.z = -bz;
      if (v.vz < 0) {
        bumped = Math.max(bumped, Math.abs(v.vz));
        v.vz *= -0.35;
      }
    } else if (v.z > bz) {
      v.z = bz;
      if (v.vz > 0) {
        bumped = Math.max(bumped, Math.abs(v.vz));
        v.vz *= -0.35;
      }
    }

    for (const o of this.colliders) {
      const dx = v.x - o.x;
      const dz = v.z - o.z;
      const d = Math.hypot(dx, dz);
      const minD = o.r + 1.5;
      if (d < minD) {
        const nx = d > 1e-4 ? dx / d : 1;
        const nz = d > 1e-4 ? dz / d : 0;
        v.x = o.x + nx * minD;
        v.z = o.z + nz * minD;
        const into = v.vx * nx + v.vz * nz;
        if (into < 0) {
          bumped = Math.max(bumped, Math.abs(into));
          v.vx -= nx * into * 1.35;
          v.vz -= nz * into * 1.35;
        }
      }
    }

    if (bumped > 6) onBump(clamp(bumped / 40, 0, 1));
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.group.removeFromParent();
  }
}
