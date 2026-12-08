/**
 * Third-person chase camera. Smooths behind the kart, pulls back with speed,
 * leans into drifts, aims into the corner and can be punched by impacts.
 */

import * as THREE from "three";
import type { Kart } from "../entities/kart.ts";
import { clamp } from "../sim/types.ts";

export interface ChaseOptions {
  fov?: number;
  distance?: number;
  height?: number;
  lookAhead?: number;
  arena?: boolean;
}

export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  private desired = new THREE.Vector3();
  private target = new THREE.Vector3();
  private shake = 0;
  private shakeClock = 0;
  private lookBack = 0;
  private readonly focus = new THREE.Vector3();
  private readonly smoothTarget = new THREE.Vector3();
  private distance: number;
  private height: number;
  private lookAhead: number;
  private readonly baseFov: number;
  private roll = 0;
  /** Camera shake can be turned off in the options. */
  shakeEnabled = true;

  constructor(opts: ChaseOptions = {}) {
    this.baseFov = opts.fov ?? 62;
    this.camera = new THREE.PerspectiveCamera(this.baseFov, 1, 0.5, 12000);
    this.distance = opts.distance ?? (opts.arena ? 11 : 8.6);
    this.height = opts.height ?? (opts.arena ? 5.2 : 3.5);
    this.lookAhead = opts.lookAhead ?? (opts.arena ? 5 : 11);
  }

  addShake(amount: number): void {
    if (!this.shakeEnabled) return;
    this.shake = Math.min(1.4, this.shake + amount);
  }

  /** Snap instantly to the kart — used on spawn and after a respawn. */
  reset(kart: Kart): void {
    const v = kart.vehicle;
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    this.camera.position.set(
      v.x - fx * this.distance,
      kart.groundY + v.y + this.height,
      v.z - fz * this.distance,
    );
    this.camera.lookAt(v.x, kart.groundY + v.y + 1, v.z);
    this.smoothTarget.set(v.x, kart.groundY + v.y + 1, v.z);
    this.shake = 0;
    this.lookBack = 0;
    this.roll = 0;
  }

  update(dt: number, kart: Kart, opts: { lookBack?: boolean; boost?: boolean } = {}): void {
    const v = kart.vehicle;
    const speed = Math.abs(v.speed);
    const speedRatio = clamp(speed / 46, 0, 1.25);

    // Look-back flips the rig to the front of the kart.
    const wantBack = opts.lookBack ? 1 : 0;
    this.lookBack += (wantBack - this.lookBack) * clamp(dt * 6, 0, 1);
    const facing = 1 - this.lookBack * 2;

    const fx = Math.sin(v.heading) * facing;
    const fz = Math.cos(v.heading) * facing;
    // Lean the rig sideways while drifting so the slide reads.
    const side = v.drifting ? v.driftDir * 1.7 : 0;
    const sx = Math.cos(v.heading);
    const sz = -Math.sin(v.heading);

    const distance = this.distance + speedRatio * (opts.boost ? 3.2 : 1.9);
    const groundY = kart.groundY;

    this.desired.set(
      v.x - fx * distance + sx * side,
      groundY + v.y + this.height + speedRatio * 0.9,
      v.z - fz * distance + sz * side,
    );
    // Never let the camera dip below the road.
    const floor = groundY + 1.3;
    if (this.desired.y < floor) this.desired.y = floor;

    const k = clamp(dt * (7.5 + speedRatio * 4), 0, 1);
    this.camera.position.lerp(this.desired, k);

    this.target.set(
      v.x + Math.sin(v.heading) * this.lookAhead * facing,
      groundY + v.y + 1.35 + clamp(v.speed * 0.01, -0.4, 0.6),
      v.z + Math.cos(v.heading) * this.lookAhead * facing,
    );
    this.target.lerp(
      this.focus.set(v.x, groundY + v.y + 1.1, v.z),
      this.lookBack * 0.5,
    );
    this.camera.up.set(0, 1, 0);
    // Ease the aim point too, otherwise the view whips through corners while
    // the position is already smoothed.
    this.smoothTarget.lerp(this.target, clamp(dt * 9, 0, 1));
    this.camera.lookAt(this.smoothTarget);

    // Speed FOV and impact shake.
    const targetFov = this.baseFov + speedRatio * 9 + (opts.boost ? 5 : 0);
    this.camera.fov += (targetFov - this.camera.fov) * clamp(dt * 4, 0, 1);
    this.camera.updateProjectionMatrix();

    this.roll += ((v.drifting ? -v.driftDir * 0.045 : 0) - this.roll) * clamp(dt * 5, 0, 1);
    this.camera.rotateZ(this.roll);

    // Trauma shake: sum a few incommensurate sines so the jitter feels like
    // stiff suspension rather than white noise, and fades as trauma decays.
    if (this.shake > 0.001) {
      const s = this.shake;
      const t = this.shakeClock += dt * 34;
      const nx = Math.sin(t * 1.31) + Math.sin(t * 2.97 + 1.7) * 0.55;
      const ny = Math.sin(t * 1.73 + 4.1) + Math.sin(t * 3.41 + 0.6) * 0.55;
      const nz = Math.sin(t * 2.19 + 2.3) + Math.sin(t * 4.07 + 3.9) * 0.55;
      this.camera.position.x += nx * s * 0.45;
      this.camera.position.y += ny * s * 0.35;
      this.camera.position.z += nz * s * 0.45;
      this.camera.rotateZ(nx * s * 0.03);
      this.shake = Math.max(0, this.shake - dt * 2.6);
    }
  }
}
