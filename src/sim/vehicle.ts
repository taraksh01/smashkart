/**
 * Arcade kart handling model. Pure maths, no rendering, no globals — the same
 * step runs for the player, for AI, and inside unit tests.
 *
 * Model: the chassis carries a forward/lateral velocity split. Grip bleeds the
 * lateral component away; drifting cuts grip and adds yaw, banking a boost that
 * pays out when the drift is released. Surfaces scale grip and top speed.
 */

import type { RaceInput, Surface } from "./types.ts";
import { clamp } from "./types.ts";

export interface VehicleParams {
  maxSpeed: number; // m/s on road
  reverseSpeed: number; // m/s backwards cap
  accel: number; // m/s^2
  brake: number; // m/s^2 while slowing forward motion
  reverseAccel: number; // m/s^2 while building reverse speed
  drag: number; // quadratic drag coefficient
  rolling: number; // linear rolling resistance
  grip: number; // lateral grip on road (1/s)
  gripDrift: number; // lateral grip while drifting (1/s)
  steerMax: number; // rad/s of yaw at the steering reference speed
  steerSpeed: number; // m/s at which steering reaches steerMax
  driftYaw: number; // extra rad/s while a drift is held
  boostAccel: number; // m/s^2 from a boost
  boostMaxSpeed: number; // m/s cap while boosting
  boostTime: number; // seconds of boost per full drift charge
  minDriftSpeed: number; // m/s needed to start a drift
  hopImpulse: number; // m/s of vertical velocity on hop
  gravity: number; // m/s^2
}

export const DEFAULT_PARAMS: VehicleParams = {
  maxSpeed: 48,
  reverseSpeed: 11,
  accel: 21,
  brake: 34,
  reverseAccel: 12,
  drag: 0.00016,
  rolling: 0.05,
  grip: 7.2,
  gripDrift: 3.4,
  steerMax: 2.5,
  steerSpeed: 13,
  driftYaw: 0.6,
  boostAccel: 34,
  boostMaxSpeed: 58,
  boostTime: 1.15,
  minDriftSpeed: 10,
  hopImpulse: 5.2,
  gravity: 26,
};

export interface Vehicle {
  x: number;
  y: number;
  z: number;
  heading: number; // radians; forward = (sin h, cos h) in XZ
  vx: number;
  vz: number;
  vy: number;
  /** Signed forward speed, m/s. */
  speed: number;
  /** Lateral slip speed, m/s (positive = sliding right). */
  slip: number;
  drifting: boolean;
  driftDir: number; // -1 | 0 | 1
  driftCharge: number; // 0..1
  boostTime: number;
  boostStrength: number;
  stun: number; // seconds of spin-out left
  airborne: boolean;
  /** Visual body lean, radians. */
  roll: number;
  pitch: number;
  wheelSpin: number;
  /** Seconds since the drift started, used for feel and audio. */
  driftHeld: number;
  onGround: boolean;
  lastSurface: Surface;
}

export interface StepEvents {
  boostStarted: boolean;
  boostStrength: number;
  driftStarted: boolean;
  driftEnded: boolean;
  landed: boolean;
  hopped: boolean;
  bumped: boolean;
}

export function createVehicle(x: number, z: number, heading: number): Vehicle {
  return {
    x,
    y: 0,
    z,
    heading,
    vx: 0,
    vz: 0,
    vy: 0,
    speed: 0,
    slip: 0,
    drifting: false,
    driftDir: 0,
    driftCharge: 0,
    boostTime: 0,
    boostStrength: 0,
    stun: 0,
    airborne: false,
    roll: 0,
    pitch: 0,
    wheelSpin: 0,
    driftHeld: 0,
    onGround: true,
    lastSurface: "road",
  };
}

const SURFACE_SPEED: Record<Surface, number> = {
  road: 1,
  offroad: 0.62,
  boost: 1.12,
  ice: 1.0,
  dirt: 0.88,
};

const SURFACE_GRIP: Record<Surface, number> = {
  road: 1,
  offroad: 0.72,
  boost: 1.05,
  ice: 0.22,
  dirt: 0.8,
};

/**
 * Advance one vehicle by dt seconds. Mutates `v`; returns the frame's events.
 */
export function stepVehicle(
  v: Vehicle,
  input: RaceInput,
  p: VehicleParams,
  dt: number,
  surface: Surface,
): StepEvents {
  const ev: StepEvents = {
    boostStarted: false,
    boostStrength: 0,
    driftStarted: false,
    driftEnded: false,
    landed: false,
    hopped: false,
    bumped: false,
  };

  v.lastSurface = surface;

  // Spin-out: no control, the chassis rotates and scrubs speed.
  if (v.stun > 0) {
    v.stun = Math.max(0, v.stun - dt);
    v.heading += dt * 9;
    const decay = Math.exp(-2.4 * dt);
    v.vx *= decay;
    v.vz *= decay;
    v.speed = Math.hypot(v.vx, v.vz) * Math.sign(v.speed || 1);
    v.slip = 0;
    v.drifting = false;
    v.driftCharge = 0;
    integrate(v, dt, p);
    return ev;
  }

  const surfaceSpeed = SURFACE_SPEED[surface];
  const surfaceGrip = SURFACE_GRIP[surface];

  // Forward speed on the current heading drives steering feel and drift entry.
  const head0 = v.heading;
  const vf0 = v.vx * Math.sin(head0) + v.vz * Math.cos(head0);

  // --- Drift state machine --------------------------------------------------
  const canDrift = vf0 > p.minDriftSpeed && !v.airborne;
  if (input.drift && canDrift && !v.drifting) {
    v.drifting = true;
    v.driftDir = input.steer !== 0 ? Math.sign(input.steer) : Math.sign(v.slip || 1) || 1;
    v.driftCharge = 0;
    v.driftHeld = 0;
    ev.driftStarted = true;
    // A drift always opens with a hop.
    if (v.onGround) {
      v.vy = p.hopImpulse;
      v.airborne = true;
      v.onGround = false;
      ev.hopped = true;
    }
  } else if ((!input.drift || vf0 < p.minDriftSpeed * 0.55) && v.drifting) {
    v.drifting = false;
    ev.driftEnded = true;
    if (v.driftCharge > 0.18) {
      const strength = clamp(v.driftCharge, 0, 1);
      v.boostTime = Math.max(v.boostTime, strength * p.boostTime);
      v.boostStrength = Math.max(strength, 0.5);
      ev.boostStarted = true;
      ev.boostStrength = strength;
    }
    v.driftCharge = 0;
  }

  // --- Yaw ------------------------------------------------------------------
  // Authority climbs with speed, then falls away at the top end, so the kart is
  // nimble through the twisties and stable flat out.
  const speedRatio = clamp(Math.abs(vf0) / p.steerSpeed, 0, 1);
  const speedFalloff = 1 - 0.55 * clamp(Math.abs(vf0) / p.maxSpeed, 0, 1);
  const authority = v.airborne ? 0.4 : 1;
  let yaw = input.steer * p.steerMax * speedRatio * speedFalloff * (v.drifting ? 1.35 : 1) * authority;
  if (v.drifting) yaw += v.driftDir * p.driftYaw * speedRatio * authority;
  // No pivoting on the spot.
  if (Math.abs(vf0) < 0.6) yaw = 0;
  v.heading += yaw * dt * (vf0 < -0.5 ? -1 : 1);

  // --- Rebuild the velocity basis on the new heading ------------------------
  // The chassis turns but momentum does not, which is exactly what generates
  // slip for the grip model to fight. This is the whole drift.
  const h = v.heading;
  const fx = Math.sin(h);
  const fz = Math.cos(h);
  const rx = Math.cos(h);
  const rz = -Math.sin(h);
  let vf = v.vx * fx + v.vz * fz;
  let vl = v.vx * rx + v.vz * rz;

  // --- Longitudinal ---------------------------------------------------------
  const boosting = v.boostTime > 0;
  if (boosting) v.boostTime = Math.max(0, v.boostTime - dt);

  if (input.throttle > 0) {
    const top = p.maxSpeed * surfaceSpeed * (boosting ? 1.18 : 1);
    const headroom = clamp(1 - Math.abs(vf) / top, 0, 1);
    vf += input.throttle * p.accel * headroom * dt;
  }
  if (input.brake > 0) {
    if (vf > 0.4) vf -= input.brake * p.brake * dt;
    else vf -= input.brake * p.reverseAccel * dt;
  }
  if (boosting) {
    vf += p.boostAccel * v.boostStrength * dt;
    const cap = p.boostMaxSpeed * (surface === "offroad" ? 0.75 : 1);
    if (vf > cap) vf = cap;
  }

  // Drag, rolling resistance, and engine braking when coasting.
  vf -= (p.drag * vf * Math.abs(vf) + p.rolling * vf) * dt;
  if (input.throttle === 0 && input.brake === 0 && !boosting) {
    vf -= Math.min(Math.abs(vf), 5 * dt) * Math.sign(vf);
  }
  const maxForward = p.maxSpeed * surfaceSpeed * (boosting ? p.boostMaxSpeed / p.maxSpeed : 1);
  vf = clamp(vf, -p.reverseSpeed, maxForward);

  // --- Lateral grip, capped at a maximum slip angle --------------------------
  const grip = (v.drifting ? p.gripDrift : p.grip) * surfaceGrip;
  vl *= Math.exp(-grip * dt);
  const slipCap = Math.abs(vf) * (v.drifting ? 0.6 : 0.24);
  vl = clamp(vl, -slipCap, slipCap);

  v.vx = fx * vf + rx * vl;
  v.vz = fz * vf + rz * vl;
  v.speed = vf;
  v.slip = vl;

  // --- Drift charging -------------------------------------------------------
  if (v.drifting) {
    v.driftHeld += dt;
    const slide = Math.min(Math.abs(vl) / 9, 1);
    v.driftCharge = clamp(v.driftCharge + (0.55 + slide * 0.85) * dt * 1.15, 0, 1);
  }

  // --- Visual lean ----------------------------------------------------------
  const targetRoll = clamp(-vl * 0.035 - (v.drifting ? v.driftDir * 0.14 : 0), -0.35, 0.35);
  v.roll += (targetRoll - v.roll) * clamp(dt * 8, 0, 1);
  const accelPitch = clamp((input.throttle * 0.05 - input.brake * 0.06), -0.1, 0.1);
  v.pitch += (accelPitch - v.pitch) * clamp(dt * 6, 0, 1);

  v.wheelSpin += (vf * dt) / 0.42;

  const wasAirborne = v.airborne;
  integrate(v, dt, p);
  if (wasAirborne && !v.airborne) ev.landed = true;
  return ev;
}

function integrate(v: Vehicle, dt: number, p: VehicleParams) {
  v.x += v.vx * dt;
  v.z += v.vz * dt;

  // Vertical: gravity, landing.
  v.vy -= p.gravity * dt;
  v.y += v.vy * dt;
  if (v.y <= 0) {
    v.y = 0;
    v.vy = 0;
    if (v.airborne) {
      v.airborne = false;
    }
    v.onGround = true;
  }
}

/** Spin a kart out: used by weapon hits and heavy collisions. */
export function stunVehicle(v: Vehicle, seconds: number): void {
  v.stun = Math.max(v.stun, seconds);
  v.drifting = false;
  v.driftCharge = 0;
  v.boostTime = 0;
}

/** Speed in km/h, for the HUD. */
export function speedKmh(v: Vehicle): number {
  return Math.abs(v.speed) * 3.6;
}

/** Sanity check used by the unit tests and dev overlay. */
export function vehicleIsSane(v: Vehicle): boolean {
  return (
    Number.isFinite(v.x) &&
    Number.isFinite(v.z) &&
    Number.isFinite(v.heading) &&
    Number.isFinite(v.vx) &&
    Number.isFinite(v.vz)
  );
}
