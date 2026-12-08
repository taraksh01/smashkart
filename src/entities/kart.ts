/**
 * A single kart: its simulation state, its combat state, and the mesh that
 * represents it. The mesh never drives the simulation — it only reads from it.
 */

import * as THREE from "three";
import { createVehicle, type Vehicle } from "../sim/vehicle.ts";
import { createRacer, type Racer } from "../sim/race.ts";
import { type ItemId } from "../combat/items.ts";
import type { AiDriver } from "../ai/driver.ts";
import { treadMap } from "../render/textures.ts";
import { clamp } from "../sim/types.ts";

export interface KartStats {
  /** Top speed multiplier. */
  topSpeed: number;
  /** Acceleration multiplier. */
  accel: number;
  /** Grip multiplier (higher = less slide). */
  grip: number;
  /** Collision mass; heavier karts shove lighter ones. */
  weight: number;
}

export const KART_PRESETS: (KartStats & { id: string; name: string; blurb: string })[] = [
  { id: "bolt", name: "Bolt", blurb: "Balanced all-rounder", topSpeed: 1, accel: 1, grip: 1, weight: 1 },
  { id: "wasabi", name: "Wasabi", blurb: "Nimble, quick to turn", topSpeed: 0.96, accel: 1.08, grip: 1.12, weight: 0.86 },
  { id: "anvil", name: "Anvil", blurb: "Heavy, hard to shove", topSpeed: 1.03, accel: 0.94, grip: 0.94, weight: 1.3 },
  { id: "kite", name: "Kite", blurb: "Fastest top end, loose grip", topSpeed: 1.07, accel: 0.96, grip: 0.86, weight: 0.92 },
  { id: "pixel", name: "Pixel", blurb: "Great off the line", topSpeed: 0.94, accel: 1.16, grip: 1.04, weight: 0.94 },
  { id: "magnet", name: "Magnet", blurb: "Sticks to the road", topSpeed: 0.98, accel: 1, grip: 1.2, weight: 1.06 },
];

export const KART_COLORS = [
  { body: 0xff4d3d, accent: 0xffd9a0 },
  { body: 0x2fd8bb, accent: 0x0e3a34 },
  { body: 0xd7ff3d, accent: 0x2a3a06 },
  { body: 0x3da5ff, accent: 0xe6f3ff },
  { body: 0xa06bff, accent: 0xf2e6ff },
  { body: 0xffc53d, accent: 0x402c00 },
  { body: 0xff6fae, accent: 0x3d0a22 },
  { body: 0xf2f4f7, accent: 0x1b2028 },
];

export interface KartOptions {
  id: number;
  name: string;
  color: number;
  accent: number;
  stats: KartStats;
  isPlayer: boolean;
  playerIndex: number;
  isBot: boolean;
  shadows: boolean;
  /** Optional custom decal index for the number plate. */
  number: number;
}

/** Canvas decal carrying the kart's racing number, so the grid reads apart. */
function liveryMap(number: number, accent: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.4, 0, Math.PI * 2);
    ctx.fillStyle = `#${accent.toString(16).padStart(6, "0")}`;
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.stroke();
    ctx.fillStyle = "#0b1018";
    ctx.font = `bold ${Math.round(size * 0.46)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(number), size / 2, size / 2 + 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let sharedTread: THREE.CanvasTexture | null = null;
function tread(): THREE.CanvasTexture {
  if (!sharedTread) sharedTread = treadMap();
  return sharedTread;
}

export class Kart {
  readonly id: number;
  readonly name: string;
  readonly color: number;
  readonly accent: number;
  readonly stats: KartStats;
  readonly isPlayer: boolean;
  readonly playerIndex: number;
  readonly vehicle: Vehicle;
  readonly racer: Racer;
  readonly group = new THREE.Group();

  // combat
  maxHp = 100;
  hp = 100;
  shield = 0;
  invuln = 0;
  item: ItemId | null = null;
  rouletteSpin = 0;
  rouletteActive = false;
  eliminated = false;
  respawnTimer = 0;
  score = 0;
  lastHitBy = -1;
  hitFlash = 0;

  // placement into the world
  groundY = 0;
  surfacePitch = 0;
  steerVisual = 0;
  /** Seconds spent far off the circuit, before a rescue respawn. */
  outTimer = 0;
  offRoad = false;

  ai: AiDriver | null = null;

  private readonly chassis = new THREE.Group();
  private readonly wheels: THREE.Mesh[] = [];
  private readonly frontPivots: THREE.Group[] = [];
  private readonly flames: THREE.Mesh[] = [];
  private readonly brakeLights: THREE.MeshStandardMaterial[] = [];
  private shieldMesh: THREE.Mesh | null = null;
  private bodyMaterials: THREE.MeshStandardMaterial[] = [];
  private spinVisual = 0;
  private bouncePhase = 0;
  private disposables: { dispose(): void }[] = [];

  constructor(opts: KartOptions) {
    this.id = opts.id;
    this.name = opts.name;
    this.color = opts.color;
    this.accent = opts.accent;
    this.stats = opts.stats;
    this.isPlayer = opts.isPlayer;
    this.playerIndex = opts.playerIndex;
    this.vehicle = createVehicle(0, 0, 0);
    this.racer = createRacer(opts.id, opts.name, opts.color, { isPlayer: opts.isPlayer, bot: opts.isBot });
    this.build(opts);
  }

  // --- construction ---------------------------------------------------------

  private keep<T extends { dispose(): void }>(x: T): T {
    this.disposables.push(x);
    return x;
  }

  private build(opts: KartOptions): void {
    const body = this.keep(
      new THREE.MeshStandardMaterial({ color: opts.color, metalness: 0.22, roughness: 0.4 }),
    );
    const accent = this.keep(
      new THREE.MeshStandardMaterial({ color: opts.accent, metalness: 0.3, roughness: 0.45 }),
    );
    const dark = this.keep(new THREE.MeshStandardMaterial({ color: 0x14171c, metalness: 0.4, roughness: 0.6 }));
    const chrome = this.keep(new THREE.MeshStandardMaterial({ color: 0xb9c2cc, metalness: 0.6, roughness: 0.3 }));
    const glass = this.keep(
      new THREE.MeshStandardMaterial({
        color: 0x0b1018,
        metalness: 0.2,
        roughness: 0.1,
        transparent: true,
        opacity: 0.6,
      }),
    );
    const lamp = this.keep(
      new THREE.MeshStandardMaterial({ color: 0xfff3cf, emissive: new THREE.Color(0xffe3a0), emissiveIntensity: 1.6 }),
    );
    this.bodyMaterials = [body];

    const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(this.keep(new THREE.BoxGeometry(w, h, d)), mat);
      m.position.set(x, y, z);
      m.castShadow = opts.shadows;
      m.receiveShadow = false;
      this.chassis.add(m);
      return m;
    };

    // Hull.
    box(1.5, 0.28, 2.5, body, 0, 0.36, 0);
    box(1.24, 0.24, 1.5, body, 0, 0.6, -0.1);
    // Nose taper.
    const nose = box(0.95, 0.22, 0.7, body, 0, 0.4, 1.35);
    nose.rotation.x = -0.12;
    // Side pods.
    box(0.26, 0.34, 1.5, accent, -0.82, 0.42, -0.05);
    box(0.26, 0.34, 1.5, accent, 0.82, 0.42, -0.05);
    // Cockpit opening.
    box(0.86, 0.06, 0.8, dark, 0, 0.72, 0.05);
    // Windscreen.
    const screen = box(0.74, 0.34, 0.1, glass, 0, 0.82, 0.55);
    screen.rotation.x = -0.35;

    // Driver: torso + helmet.
    const torso = box(0.52, 0.44, 0.42, dark, 0, 0.86, -0.18);
    torso.rotation.x = 0.16;
    const helmet = new THREE.Mesh(
      this.keep(new THREE.SphereGeometry(0.26, 16, 14)),
      this.keep(new THREE.MeshStandardMaterial({ color: opts.accent, metalness: 0.2, roughness: 0.4 })),
    );
    helmet.position.set(0, 1.14, -0.02);
    helmet.castShadow = opts.shadows;
    this.chassis.add(helmet);
    const visor = new THREE.Mesh(
      this.keep(new THREE.SphereGeometry(0.265, 16, 12, Math.PI * 0.15, Math.PI * 0.7, Math.PI * 0.28, Math.PI * 0.34)),
      glass,
    );
    visor.position.copy(helmet.position);
    this.chassis.add(visor);

    // Rear wing.
    box(1.5, 0.08, 0.5, accent, 0, 0.78, -1.4);
    box(0.12, 0.3, 0.12, dark, -0.55, 0.62, -1.4);
    box(0.12, 0.3, 0.12, dark, 0.55, 0.62, -1.4);
    // Front wing.
    box(1.7, 0.07, 0.36, accent, 0, 0.31, 1.62);

    // Racing number on the rear wing.
    const livery = this.keep(liveryMap(opts.number, opts.accent));
    const plateMat = this.keep(
      new THREE.MeshStandardMaterial({
        map: livery,
        transparent: true,
        roughness: 0.5,
        metalness: 0.1,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    );
    const plate = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(0.62, 0.62)), plateMat);
    plate.rotation.x = -Math.PI / 2;
    plate.position.set(0, 0.824, -1.4);
    this.chassis.add(plate);

    // Exhausts.
    const pipe = this.keep(new THREE.CylinderGeometry(0.08, 0.09, 0.3, 10));
    for (const x of [-0.4, 0.4]) {
      const p = new THREE.Mesh(pipe, chrome);
      p.rotation.x = Math.PI / 2;
      p.position.set(x, 0.55, -1.35);
      p.castShadow = opts.shadows;
      this.chassis.add(p);
    }

    // Headlights.
    const lampGeo = this.keep(new THREE.BoxGeometry(0.26, 0.13, 0.08));
    for (const x of [-0.42, 0.42]) {
      const l = new THREE.Mesh(lampGeo, lamp);
      l.position.set(x, 0.46, 1.66);
      this.chassis.add(l);
    }

    // Brake lights.
    const brakeGeo = this.keep(new THREE.BoxGeometry(0.3, 0.14, 0.07));
    for (const x of [-0.44, 0.44]) {
      const mat = this.keep(
        new THREE.MeshStandardMaterial({ color: 0x2a0806, emissive: new THREE.Color(0xff2a10), emissiveIntensity: 0.15 }),
      );
      this.brakeLights.push(mat);
      const b = new THREE.Mesh(brakeGeo, mat);
      b.position.set(x, 0.66, -1.44);
      this.chassis.add(b);
    }

    // Boost flames (hidden until boosting).
    const flameGeo = this.keep(new THREE.ConeGeometry(0.16, 0.9, 10));
    for (const x of [-0.4, 0.4]) {
      const mat = this.keep(
        new THREE.MeshBasicMaterial({
          color: 0x7fe8ff,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      const f = new THREE.Mesh(flameGeo, mat);
      f.rotation.x = Math.PI / 2;
      f.position.set(x, 0.55, -1.85);
      f.visible = false;
      this.chassis.add(f);
      this.flames.push(f);
    }

    // Wheels.
    const tyreMat = this.keep(
      new THREE.MeshStandardMaterial({ map: tread(), color: 0x24262c, roughness: 0.95, metalness: 0.05 }),
    );
    const rimMat = this.keep(new THREE.MeshStandardMaterial({ color: 0xd8dee6, metalness: 0.55, roughness: 0.32 }));
    const tyreGeo = this.keep(new THREE.CylinderGeometry(0.45, 0.45, 0.34, 18));
    tyreGeo.rotateZ(Math.PI / 2);
    const rimGeo = this.keep(new THREE.CylinderGeometry(0.24, 0.24, 0.36, 10));
    rimGeo.rotateZ(Math.PI / 2);
    const positions: [number, number, number, boolean][] = [
      [-0.86, 0.45, 0.95, true],
      [0.86, 0.45, 0.95, true],
      [-0.9, 0.45, -0.98, false],
      [0.9, 0.45, -0.98, false],
    ];
    for (const [x, y, z, front] of positions) {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, z);
      const tyre = new THREE.Mesh(tyreGeo, tyreMat);
      tyre.castShadow = opts.shadows;
      const rim = new THREE.Mesh(rimGeo, rimMat);
      pivot.add(tyre, rim);
      this.chassis.add(pivot);
      this.wheels.push(tyre);
      if (front) this.frontPivots.push(pivot);
    }

    this.chassis.position.y = 0;
    this.group.add(this.chassis);

    // Shield bubble.
    const shieldMat = this.keep(
      new THREE.MeshBasicMaterial({
        color: 0x8ad8ff,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.shieldMesh = new THREE.Mesh(this.keep(new THREE.SphereGeometry(1.9, 20, 14)), shieldMat);
    this.shieldMesh.position.y = 0.75;
    this.shieldMesh.visible = false;
    this.group.add(this.shieldMesh);

    this.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = opts.shadows;
    });
  }

  // --- state ----------------------------------------------------------------

  reset(x: number, z: number, heading: number, y: number): void {
    const v = this.vehicle;
    v.x = x;
    v.z = z;
    v.y = 0;
    v.heading = heading;
    v.vx = 0;
    v.vz = 0;
    v.vy = 0;
    v.speed = 0;
    v.slip = 0;
    v.drifting = false;
    v.driftCharge = 0;
    v.boostTime = 0;
    v.stun = 0;
    v.airborne = false;
    v.onGround = true;
    this.groundY = y;
    this.hp = this.maxHp;
    this.shield = 0;
    this.invuln = 1.2;
    this.eliminated = false;
    this.respawnTimer = 0;
    this.item = null;
    this.rouletteActive = false;
    this.hitFlash = 0;
    this.spinVisual = 0;
  }

  get speedKmh(): number {
    return Math.abs(this.vehicle.speed) * 3.6;
  }

  get alive(): boolean {
    return !this.eliminated;
  }

  /** Returns true when the hit was absorbed by a shield. */
  applyHit(damage: number, fromId: number, spinTime: number): { absorbed: boolean; destroyed: boolean } {
    if (this.invuln > 0 || this.eliminated) return { absorbed: false, destroyed: false };
    this.lastHitBy = fromId;
    if (this.shield > 0) {
      this.shield = 0;
      this.hitFlash = 0.4;
      return { absorbed: true, destroyed: false };
    }
    this.hp = Math.max(0, this.hp - damage);
    this.hitFlash = 0.5;
    if (spinTime > 0) this.vehicle.stun = Math.max(this.vehicle.stun, spinTime);
    if (this.hp <= 0) return { absorbed: false, destroyed: true };
    return { absorbed: false, destroyed: false };
  }

  heal(amount: number): void {
    this.hp = Math.min(this.maxHp, this.hp + amount);
  }

  giveBoost(strength: number, time: number): void {
    this.vehicle.boostTime = Math.max(this.vehicle.boostTime, time);
    this.vehicle.boostStrength = Math.max(this.vehicle.boostStrength, strength);
  }

  giveItem(id: ItemId, spinTime = 0.55): void {
    this.item = id;
    this.rouletteActive = true;
    this.rouletteSpin = 0;
    this.rouletteSpinTime = spinTime;
  }

  private rouletteSpinTime = 0;

  // --- per-frame ------------------------------------------------------------

  /** Copy simulation state onto the meshes and animate the visible parts. */
  sync(dt: number, elapsed: number): void {
    const v = this.vehicle;

    if (this.rouletteActive) {
      this.rouletteSpinTime -= dt;
      this.rouletteSpin += dt * (14 + this.rouletteSpinTime * 30);
      if (this.rouletteSpinTime <= 0) this.rouletteActive = false;
    }

    this.group.position.set(v.x, this.groundY + v.y, v.z);

    // Spin-out spins the whole kart; drifting only leans it.
    if (v.stun > 0) this.spinVisual += dt * 12;
    else this.spinVisual += ((Math.round(this.spinVisual / (Math.PI * 2)) * Math.PI * 2) - this.spinVisual) * clamp(dt * 4, 0, 1);

    const slope = this.surfacePitch;
    this.chassis.rotation.set(0, 0, 0);
    this.group.rotation.set(0, 0, 0);
    this.group.rotation.y = v.heading;
    this.chassis.rotation.y = this.spinVisual;
    this.chassis.rotation.x = -slope + v.pitch;
    this.chassis.rotation.z = v.roll;

    // Idle rumble when moving.
    this.bouncePhase += dt * (6 + Math.abs(v.speed) * 0.35);
    const rumble = this.vehicle.onGround ? Math.sin(this.bouncePhase) * 0.012 * Math.min(1, Math.abs(v.speed) / 20) : 0;
    this.chassis.position.y = rumble;

    // Wheels.
    for (const w of this.wheels) w.rotation.x = v.wheelSpin;
    this.steerVisual += (0 - this.steerVisual) * clamp(dt * 6, 0, 1);
    const steerAngle = this.steerVisual * 0.5;
    for (const p of this.frontPivots) p.rotation.y = steerAngle;
    for (let i = 0; i < this.frontPivots.length; i++) {
      this.frontPivots[i].rotation.y = steerAngle + (v.drifting ? v.driftDir * 0.16 : 0);
    }

    // Boost flames.
    const boosting = v.boostTime > 0;
    const flameScale = boosting ? 0.7 + v.boostStrength * 0.6 + Math.sin(elapsed * 40) * 0.12 : 0;
    for (const f of this.flames) {
      f.visible = boosting;
      if (boosting) {
        f.scale.set(1, flameScale, 1);
        (f.material as THREE.MeshBasicMaterial).opacity = 0.6 + Math.random() * 0.35;
      }
    }

    // Brake lights.
    const braking = v.speed > 1 && this.brakeSignal;
    for (const m of this.brakeLights) {
      m.emissiveIntensity = braking ? 2.4 : 0.15;
    }

    // Damage flash + shield.
    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt);
      const k = this.hitFlash * 2;
      for (const m of this.bodyMaterials) m.emissive.setRGB(k, k * 0.15, k * 0.05);
    } else {
      for (const m of this.bodyMaterials) m.emissive.setRGB(0, 0, 0);
    }
    if (this.shieldMesh) {
      this.shieldMesh.visible = this.shield > 0;
      if (this.shield > 0) {
        this.shieldMesh.rotation.y += dt * 1.4;
        const pulse = 0.22 + Math.sin(elapsed * 8) * 0.06;
        (this.shieldMesh.material as THREE.MeshBasicMaterial).opacity = this.shield < 1.5 ? pulse * this.shield * 0.7 : pulse;
      }
    }

    // Eliminated karts sink out of view.
    if (this.eliminated) this.group.visible = false;
    else this.group.visible = true;
  }

  /** Set by the controller each frame so the brake lights match the input. */
  brakeSignal = false;

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.group.removeFromParent();
  }
}
