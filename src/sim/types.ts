/** Shared simulation types. This module must stay free of any rendering imports. */

export interface Vec2 {
  x: number;
  z: number;
}

/** Driving surface under a kart. Affects grip and top speed. */
export type Surface = "road" | "offroad" | "boost" | "ice" | "dirt";

/** Driver input, already normalised to a controller-agnostic shape. */
export interface RaceInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. 1 (right)
  drift: boolean;
  useItem: boolean;
}

export const NEUTRAL_INPUT: RaceInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  drift: false,
  useItem: false,
};

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Shortest signed angular difference, in radians. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function approach(current: number, target: number, maxDelta: number): number {
  const d = target - current;
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}
