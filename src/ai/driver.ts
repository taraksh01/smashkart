/**
 * Computer-controlled drivers.
 *
 * Race mode follows a precomputed racing line (aimed at the inside of each
 * corner), brakes for curvature, drifts long corners and fires weapons with a
 * little judgement. Battle mode hunts the nearest rival and keeps its distance.
 * Difficulty scales skill, speed, reaction and how badly they mess up.
 */

import type { Track } from "../sim/track.ts";
import type { RaceInput } from "../sim/types.ts";
import { angleDelta, clamp } from "../sim/types.ts";
import { DEFAULT_PARAMS } from "../sim/vehicle.ts";
import type { Rng } from "../sim/rng.ts";
import type { Kart } from "../entities/kart.ts";
import type { Projectiles } from "../entities/projectiles.ts";

export interface AiConfig {
  skill: number;
  speed: number;
  aggression: number;
  patience: number;
  rubberBand: number;
}

export interface AiContext {
  dt: number;
  karts: Kart[];
  projectiles: Projectiles;
  leaderDistance: number;
  playerDistance: number;
  totalLaps: number;
}

const STEER_GAIN = 1.9;
const LATERAL_ACCEL = 27;

/** Per-sample lateral offset that puts the kart on the inside of each corner. */
export function buildRacingLine(track: Track): Float32Array {
  const n = track.samples.length;
  const raw = new Float32Array(n);
  const smooth = (src: Float32Array, window: number): Float32Array => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let k = -window; k <= window; k++) acc += src[(i + k + n * 4) % n];
      out[i] = acc / (window * 2 + 1);
    }
    return out;
  };

  const smoothedCurv = smooth(
    Float32Array.from(track.samples, (s) => s.curv),
    3,
  );
  for (let i = 0; i < n; i++) {
    const s = track.samples[i];
    const maxOff = s.width * 0.5;
    raw[i] = clamp(-smoothedCurv[i] * 90, -maxOff, maxOff);
  }
  return smooth(raw, 6);
}

export class AiDriver {
  private track: Track | null;
  private kart: Kart;
  private rng: Rng;
  private cfg: AiConfig;
  private line: Float32Array;
  private mistakeTimer = 0;
  private mistakeOffset = 0;
  private stuckTimer = 0;
  private reverseTimer = 0;
  private itemTimer = 0;
  private desiredItemDelay: number;
  private throttleJitter = 0;

  constructor(track: Track | null, kart: Kart, rng: Rng, cfg: AiConfig, line: Float32Array) {
    this.track = track;
    this.kart = kart;
    this.rng = rng;
    this.cfg = cfg;
    this.line = line;
    this.desiredItemDelay = 0.4 + (1 - cfg.aggression) * 1.6 + cfg.patience * 0.8;
  }

  private racer() {
    return this.kart.racer;
  }

  updateRace(ctx: AiContext): RaceInput {
    const track = this.track;
    if (!track) return { throttle: 1, brake: 0, steer: 0, drift: false, useItem: false };
    const v = this.kart.vehicle;
    const racer = this.racer();
    const dt = ctx.dt;

    // Recover from walls and pile-ups.
    if (Math.abs(v.speed) < 3.5 && v.stun <= 0) this.stuckTimer += dt;
    else this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);
    if (this.stuckTimer > 1.1 && this.reverseTimer <= 0) {
      this.reverseTimer = 0.85;
      this.stuckTimer = 0;
    }

    const speed = Math.abs(v.speed);
    const look = 9 + speed * 0.62;
    const s = racer.s;
    const targetS = s + look;
    const lineIndex = track.sToIndex(targetS);

    // Aim at the racing line, nudged around traffic and hazards.
    let offset = this.line[lineIndex];
    offset += this.avoidance(ctx, look) * 0.55;
    offset += this.mistakeOffset;
    const targetSample = track.sampleAt(targetS);
    offset = clamp(offset, -targetSample.width * 0.86, targetSample.width * 0.86);

    const tx = targetSample.x + targetSample.nx * offset;
    const tz = targetSample.z + targetSample.nz * offset;
    const desiredHeading = Math.atan2(tx - v.x, tz - v.z);

    let steer = clamp(angleDelta(v.heading, desiredHeading) * STEER_GAIN, -1, 1);

    // Mistake injection: imperfect cornering from less skilled drivers.
    this.mistakeTimer -= dt;
    if (this.mistakeTimer <= 0) {
      this.mistakeTimer = this.rng.range(0.6, 2.4);
      const chance = (1 - this.cfg.skill) * 0.5;
      this.mistakeOffset = this.rng.chance(chance) ? this.rng.range(-1, 1) * 4.5 : 0;
    }

    // Speed target from the sharpest curvature within braking range.
    let maxCurv = 0;
    const scan = Math.round((7 + speed * 1.15) / track.spacing);
    for (let k = 0; k <= scan; k++) {
      const idx = (racer.hint >= 0 ? racer.hint : 0) + k;
      const c = Math.abs(track.samples[(idx + track.samples.length) % track.samples.length].curv);
      if (c > maxCurv) maxCurv = c;
    }
    const cornerSpeed = Math.sqrt(LATERAL_ACCEL / Math.max(maxCurv, 1e-4));
    const rubber = this.rubberBand(ctx);
    let targetSpeed = Math.min(DEFAULT_PARAMS.maxSpeed * 1.02, cornerSpeed) * this.cfg.speed * rubber;
    // Surface off the road is slow, so aim a bit lower and let throttle claw it back.
    if (!this.onRoad()) targetSpeed *= 0.75;

    this.throttleJitter = this.throttleJitter * 0.9 + this.rng.range(-1, 1) * (1 - this.cfg.skill) * 0.04;

    let throttle = 1;
    let brake = 0;
    if (this.reverseTimer > 0) {
      this.reverseTimer -= dt;
      return { throttle: 0, brake: 1, steer: -steer, drift: false, useItem: false };
    }
    if (speed > targetSpeed * 1.06) {
      throttle = 0;
      brake = clamp((speed - targetSpeed) / 6, 0, 1);
    } else if (speed < targetSpeed * 0.9) {
      throttle = 1;
    } else {
      throttle = clamp(0.75 + this.throttleJitter, 0, 1);
    }

    // Drift the long corners.
    const aheadCurv = track.sampleAt(s + look * 0.75).curv;
    const cornerStrength = Math.abs(aheadCurv) * look;
    const drift = speed > 15 && cornerStrength > 0.5 + (1 - this.cfg.skill) * 0.5;
    if (drift) steer = clamp(steer + Math.sign(aheadCurv) * 0.35, -1, 1);

    const useItem = this.decideItem(ctx, dt);

    return { throttle: clamp(throttle, 0, 1), brake, steer, drift, useItem };
  }

  updateBattle(ctx: AiContext): RaceInput {
    const v = this.kart.vehicle;
    const dt = ctx.dt;
    const kart = this.kart;

    if (Math.abs(v.speed) < 3 && v.stun <= 0) this.stuckTimer += dt;
    else this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);
    if (this.stuckTimer > 1.4) {
      this.reverseTimer = 0.9;
      this.stuckTimer = 0;
    }
    if (this.reverseTimer > 0) {
      this.reverseTimer -= dt;
      const away = v.heading + Math.PI;
      return {
        throttle: 0,
        brake: 1,
        steer: clamp(angleDelta(v.heading, away) * 1.5, -1, 1),
        drift: false,
        useItem: false,
      };
    }

    // Hunt the weakest nearby rival, or the nearest if all are healthy.
    let target: Kart | null = null;
    let bestScore = -Infinity;
    for (const other of ctx.karts) {
      if (other === kart || other.eliminated) continue;
      const d = Math.hypot(other.vehicle.x - v.x, other.vehicle.z - v.z);
      if (d > 70) continue;
      const score = (1 - other.hp / other.maxHp) * 40 - d * 0.5;
      if (score > bestScore) {
        bestScore = score;
        target = other;
      }
    }

    // Retreat when badly damaged.
    const flee = kart.hp < kart.maxHp * 0.3;

    let tx: number;
    let tz: number;
    if (target && !flee) {
      // Lead the shot slightly so the kart drives toward where the rival will be.
      tx = target.vehicle.x + Math.sin(target.vehicle.heading) * 6;
      tz = target.vehicle.z + Math.cos(target.vehicle.heading) * 6;
    } else {
      // Roam toward the arena centre, where the item boxes are.
      tx = 0;
      tz = 0;
    }

    const desiredHeading = Math.atan2(tx - v.x, tz - v.z);
    let steer = clamp(angleDelta(v.heading, desiredHeading) * STEER_GAIN, -1, 1);

    const dist = Math.hypot(tx - v.x, tz - v.z);
    // Flank rather than ram head-on: approach at an angle.
    if (target && dist < 22) {
      steer = clamp(steer + Math.sign(target.id - kart.id || 1) * 0.35, -1, 1);
    }

    const speed = Math.abs(v.speed);
    const wantSpeed = flee ? 34 : dist > 26 ? 42 : 32;
    let throttle = 1;
    let brake = 0;
    if (speed > wantSpeed * 1.05) {
      throttle = 0;
      brake = clamp((speed - wantSpeed) / 10, 0, 1);
    }

    // Avoid touching hazards.
    steer = clamp(steer + this.avoidance(ctx, 18) * 0.4, -1, 1);

    const useItem = this.decideItem(ctx, dt, true);
    const drift = speed > 20 && Math.abs(steer) > 0.7;

    return { throttle, brake, steer, drift, useItem };
  }

  /** Lateral nudge that steers around karts and hazards ahead. */
  private avoidance(ctx: AiContext, look: number): number {
    const v = this.kart.vehicle;
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    const rx = Math.cos(v.heading);
    const rz = -Math.sin(v.heading);
    let nudge = 0;
    for (const other of ctx.karts) {
      if (other === this.kart || other.eliminated) continue;
      const dx = other.vehicle.x - v.x;
      const dz = other.vehicle.z - v.z;
      const ahead = dx * fx + dz * fz;
      if (ahead < 1 || ahead > look + 12) continue;
      const side = dx * rx + dz * rz;
      if (Math.abs(side) > 3.6) continue;
      const urgency = 1 - ahead / (look + 12);
      nudge -= Math.sign(side || this.rng.sign()) * urgency * 4.5;
    }
    for (const p of ctx.projectiles.all()) {
      if (p.owner === this.kart.id) continue;
      const dx = p.x - v.x;
      const dz = p.z - v.z;
      const ahead = dx * fx + dz * fz;
      const side = dx * rx + dz * rz;
      if (p.grounded) {
        if (ahead < 1 || ahead > 34 || Math.abs(side) > 8) continue;
        nudge -= Math.sign(side || this.rng.sign()) * (1 - ahead / 34) * 6;
      } else {
        // Incoming flier: veer out of the line of fire before it arrives.
        const closing = (p.vx - v.vx) * fx + (p.vz - v.vz) * fz;
        if (ahead < -2 || ahead > 32 || closing >= -2 || Math.abs(side) > 6) continue;
        nudge -= Math.sign(side || this.rng.sign()) * (1 - ahead / 32) * 11;
      }
    }
    return clamp(nudge, -12, 12);
  }

  private onRoad(): boolean {
    const track = this.track;
    if (!track) return true;
    const v = this.kart.vehicle;
    const r = track.nearest(v.x, v.z, this.racer().hint);
    return r.onRoad;
  }

  private rubberBand(ctx: AiContext): number {
    if (this.cfg.rubberBand <= 0) return 1;
    const racer = this.racer();
    const behindLeader = Math.max(0, ctx.leaderDistance - racer.distance);
    const behindPlayer = Math.max(0, ctx.playerDistance - racer.distance);
    const pull = Math.min(1, behindLeader / 260);
    const held = Math.min(1, behindPlayer / 200) * (1 - this.cfg.skill);
    return 1 + (pull * 0.1 + held * 0.12) * this.cfg.rubberBand;
  }

  private decideItem(ctx: AiContext, dt: number, battle = false): boolean {
    const kart = this.kart;
    if (!kart.item || kart.rouletteActive) return false;
    this.itemTimer += dt;
    if (this.itemTimer < this.desiredItemDelay * (1 - this.cfg.aggression * 0.4)) return false;
    this.itemTimer = 0;

    const v = kart.vehicle;
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    const rx = Math.cos(v.heading);
    const rz = -Math.sin(v.heading);

    let aheadDist = Infinity;
    let aheadSide = 0;
    let behindDist = Infinity;
    let nearestDist = Infinity;
    for (const other of ctx.karts) {
      if (other === kart || other.eliminated) continue;
      const dx = other.vehicle.x - v.x;
      const dz = other.vehicle.z - v.z;
      const d = Math.hypot(dx, dz);
      nearestDist = Math.min(nearestDist, d);
      const ahead = dx * fx + dz * fz;
      if (ahead > 0 && ahead < aheadDist) {
        aheadDist = ahead;
        aheadSide = dx * rx + dz * rz;
      }
      if (ahead < 0 && -ahead < behindDist) behindDist = -ahead;
    }

    const fire = (): boolean => {
      // Do NOT clear the item here — the session fires it via useItem() so the
      // projectile/effect actually spawns. Clearing it here discarded weapons.
      this.itemTimer = 0;
      return true;
    };

    switch (kart.item) {
      case "turbo":
        return kart.hp > 40 ? fire() : this.rng.chance(0.5) && fire();
      case "repair":
        return kart.hp < kart.maxHp * 0.7 ? fire() : false;
      case "shield":
        return kart.hp < kart.maxHp * 0.85 || nearestDist < 40 ? fire() : false;
      case "pulse":
        return nearestDist < 16 ? fire() : false;
      case "shock":
        return this.rng.chance(battle ? 0.5 : 0.4) ? fire() : false;
      case "homing":
        return aheadDist < 200 ? fire() : false;
      case "missile":
      case "triple": {
        // Patience trades shot volume for a cleaner line: patient drivers wait
        // for the target to sit near the reticle, impatient ones spray.
        const range = 110 + (1 - this.cfg.patience) * 70;
        const aim = 18 - this.cfg.patience * 6;
        return (aheadDist < range && aheadDist > 4 && Math.abs(aheadSide) < aim) || (battle && aheadDist < 55)
          ? fire()
          : false;
      }
      case "mine":
      case "oil":
        return behindDist < 45 || (battle && nearestDist < 60) ? fire() : false;
      default:
        return false;
    }
  }
}
