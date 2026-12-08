/**
 * Track geometry: builds a closed centreline from a declarative shape, then
 * exposes fast nearest-point and arc-length lookups. Rendering and simulation
 * both read the same samples, so the road mesh and the collision surface can
 * never drift apart. Pure module — no rendering imports.
 */

import type { Surface } from "./types.ts";
import { clamp } from "./types.ts";

export interface TrackSample {
  x: number;
  y: number;
  z: number;
  /** Unit tangent (direction of travel). */
  dx: number;
  dz: number;
  /** Unit left-hand normal. */
  nx: number;
  nz: number;
  /** Half width of the road, in metres. */
  width: number;
  surface: Surface;
  /** Signed curvature, 1/m. */
  curv: number;
  /** Arc length from the start line. */
  s: number;
}

export interface BoostPad {
  x: number;
  y: number;
  z: number;
  /** Heading the pad points along, radians. */
  heading: number;
  width: number;
  length: number;
}

export interface Ramp {
  x: number;
  y: number;
  z: number;
  heading: number;
  width: number;
  length: number;
}

export interface ItemRow {
  index: number;
  /** Lateral offsets of each box in the row, in metres. */
  offsets: number[];
}

export interface CircuitShape {
  rx: number;
  rz: number;
  /** Radial modulation: r *= 1 + sum(a * cos(k*theta + phase)). */
  harmonics: { k: number; a: number; phase: number }[];
  /** Elevation modulation: y = yScale * sum(a * sin(k*theta + phase)). */
  elevation: { k: number; a: number; phase: number }[];
  yScale: number;
  points: number;
  rotation: number;
  offset: [number, number];
}

export interface TrackDef {
  id: string;
  name: string;
  theme: ThemeId;
  description: string;
  difficulty: 1 | 2 | 3 | 4;
  width: number;
  laps: number;
  shape: CircuitShape;
  surfaces?: { surface: Surface; from: number; to: number }[];
  widths?: { mul: number; from: number; to: number }[];
  boostPads?: { at: number; lateral: number }[];
  ramps?: { at: number; lateral: number }[];
  itemRows?: number[];
  roadColor: number;
}

export type ThemeId = "coast" | "alpine" | "canyon" | "city";

export interface Track {
  def: TrackDef;
  samples: TrackSample[];
  length: number;
  spacing: number;
  boostPads: BoostPad[];
  ramps: Ramp[];
  itemRows: ItemRow[];
  /** World-space bounds, for camera limits and minimap framing. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  nearest(x: number, z: number, hint?: number): NearestResult;
  sToIndex(s: number): number;
  sampleAt(s: number): TrackSample;
  /** World position at arc length s, displaced by `lateral` metres to the left. */
  pointAt(s: number, lateral: number, out: { x: number; y: number; z: number }): void;
  headingAt(s: number): number;
}

export interface NearestResult {
  index: number;
  t: number;
  /** Signed lateral offset in metres: positive is to the left of travel. */
  lateral: number;
  s: number;
  surface: Surface;
  width: number;
  onRoad: boolean;
}

/** Radial-harmonic loop: guaranteed simple (non self-intersecting) and smooth. */
export function generateCircuitPoints(shape: CircuitShape): [number, number, number][] {
  const pts: [number, number, number][] = [];
  for (let i = 0; i < shape.points; i++) {
    const theta = (i / shape.points) * Math.PI * 2;
    let mod = 1;
    for (const h of shape.harmonics) mod += h.a * Math.cos(h.k * theta + h.phase);
    const r = mod;
    let x = shape.rx * r * Math.cos(theta);
    let z = shape.rz * r * Math.sin(theta);
    let y = 0;
    for (const h of shape.elevation) y += h.a * Math.sin(h.k * theta + h.phase);
    y *= shape.yScale;
    const c = Math.cos(shape.rotation);
    const sn = Math.sin(shape.rotation);
    const rx = x * c - z * sn;
    const rz = x * sn + z * c;
    pts.push([rx + shape.offset[0], y, rz + shape.offset[1]]);
  }
  return pts;
}

function lerpPoint(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function dist3(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Centripetal Catmull-Rom (Barry–Goldman), so tight control points don't overshoot. */
function catmullRom(
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  t: number,
  alpha = 0.5,
): [number, number, number] {
  const t0 = 0;
  const t1 = t0 + Math.pow(Math.max(dist3(p0, p1), 1e-4), alpha);
  const t2 = t1 + Math.pow(Math.max(dist3(p1, p2), 1e-4), alpha);
  const t3 = t2 + Math.pow(Math.max(dist3(p2, p3), 1e-4), alpha);
  const tt = t1 + (t2 - t1) * t;
  const a1 = lerpPoint(p0, p1, (tt - t0) / (t1 - t0));
  const a2 = lerpPoint(p1, p2, (tt - t1) / (t2 - t1));
  const a3 = lerpPoint(p2, p3, (tt - t2) / (t3 - t2));
  const b1 = lerpPoint(a1, a2, (tt - t0) / (t2 - t0));
  const b2 = lerpPoint(a2, a3, (tt - t1) / (t3 - t1));
  return lerpPoint(b1, b2, (tt - t1) / (t2 - t1));
}

const DS = 2.2; // sample spacing in metres

export function buildTrack(def: TrackDef): Track {
  const ctrl = generateCircuitPoints(def.shape);
  const n = ctrl.length;

  // Dense pass along the spline.
  const dense: [number, number, number][] = [];
  const perSeg = 26;
  for (let i = 0; i < n; i++) {
    const p0 = ctrl[(i - 1 + n) % n];
    const p1 = ctrl[i];
    const p2 = ctrl[(i + 1) % n];
    const p3 = ctrl[(i + 2) % n];
    for (let j = 0; j < perSeg; j++) {
      dense.push(catmullRom(p0, p1, p2, p3, j / perSeg));
    }
  }

  // Cumulative lengths.
  const cum: number[] = [0];
  for (let i = 1; i <= dense.length; i++) {
    cum.push(cum[i - 1] + dist3(dense[i - 1], dense[(i % dense.length)]));
  }
  const length = cum[dense.length];
  const count = Math.max(24, Math.round(length / DS));

  // Uniform resample by arc length.
  const samples: TrackSample[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const target = (i / count) * length;
    while (cursor < dense.length - 1 && cum[cursor + 1] < target) cursor++;
    const segLen = cum[cursor + 1] - cum[cursor] || 1e-6;
    const t = clamp((target - cum[cursor]) / segLen, 0, 1);
    const p = lerpPoint(dense[cursor], dense[(cursor + 1) % dense.length], t);
    samples.push({
      x: p[0],
      y: p[1],
      z: p[2],
      dx: 0,
      dz: 0,
      nx: 0,
      nz: 0,
      width: def.width,
      surface: "road",
      curv: 0,
      s: target,
    });
  }

  // Tangents, normals, curvature.
  for (let i = 0; i < count; i++) {
    const a = samples[(i - 1 + count) % count];
    const b = samples[(i + 1) % count];
    let dx = b.x - a.x;
    let dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1e-6;
    dx /= len;
    dz /= len;
    samples[i].dx = dx;
    samples[i].dz = dz;
    samples[i].nx = -dz;
    samples[i].nz = dx;
  }
  for (let i = 0; i < count; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % count];
    const cross = a.dx * b.dz - a.dz * b.dx;
    const dot = clamp(a.dx * b.dx + a.dz * b.dz, -1, 1);
    const ang = Math.atan2(cross, dot);
    a.curv = ang / DS;
  }

  // Surface + width ranges.
  for (let i = 0; i < count; i++) {
    const frac = samples[i].s / length;
    if (def.surfaces) {
      for (const r of def.surfaces) {
        if (frac >= r.from && frac <= r.to) samples[i].surface = r.surface;
      }
    }
    if (def.widths) {
      for (const r of def.widths) {
        if (frac >= r.from && frac <= r.to) samples[i].width = def.width * r.mul;
      }
    }
  }

  // Smooth widths across transitions so the road doesn't step.
  const widthSmooth = samples.map((s) => s.width);
  const win = Math.max(2, Math.round(14 / DS));
  for (let i = 0; i < count; i++) {
    let acc = 0;
    for (let k = -win; k <= win; k++) acc += samples[(i + k + count * 4) % count].width;
    widthSmooth[i] = acc / (win * 2 + 1);
  }
  for (let i = 0; i < count; i++) samples[i].width = widthSmooth[i];

  const sToIndex = (s: number) => {
    const wrapped = ((s % length) + length) % length;
    return clamp(Math.round((wrapped / length) * count) % count, 0, count - 1);
  };
  const sampleAt = (s: number) => samples[sToIndex(s)];
  const pointAt = (s: number, lateral: number, out: { x: number; y: number; z: number }) => {
    const sm = sampleAt(s);
    out.x = sm.x + sm.nx * lateral;
    out.y = sm.y;
    out.z = sm.z + sm.nz * lateral;
  };
  const headingAt = (s: number) => {
    const sm = sampleAt(s);
    return Math.atan2(sm.dx, sm.dz);
  };

  // Nearest sample: coarse sweep then local refine, with an optional warm hint.
  const coarse = Math.max(1, Math.floor(count / 48));
  const nearest = (x: number, z: number, hint?: number): NearestResult => {
    let bestI = 0;
    let bestD = Infinity;
    if (hint !== undefined && hint >= 0) {
      for (let k = -22; k <= 22; k++) {
        const i = (hint + k + count * 2) % count;
        const d = (samples[i].x - x) ** 2 + (samples[i].z - z) ** 2;
        if (d < bestD) {
          bestD = d;
          bestI = i;
        }
      }
      // Bail out of the local window when the kart has clearly teleported.
      if (bestD > (DS * 26) ** 2) hint = undefined;
    }
    if (hint === undefined) {
      bestI = 0;
      bestD = Infinity;
      for (let i = 0; i < count; i += coarse) {
        const d = (samples[i].x - x) ** 2 + (samples[i].z - z) ** 2;
        if (d < bestD) {
          bestD = d;
          bestI = i;
        }
      }
      for (let k = -coarse; k <= coarse; k++) {
        const i = (bestI + k + count * 2) % count;
        const d = (samples[i].x - x) ** 2 + (samples[i].z - z) ** 2;
        if (d < bestD) {
          bestD = d;
          bestI = i;
        }
      }
    }
    // Refine onto the two candidate segments.
    let index = bestI;
    let t = 0;
    let bestSeg = Infinity;
    for (let k = -1; k <= 0; k++) {
      const i = (bestI + k + count) % count;
      const a = samples[i];
      const b = samples[(i + 1) % count];
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const segLen2 = ex * ex + ez * ez || 1e-6;
      const proj = clamp(((x - a.x) * ex + (z - a.z) * ez) / segLen2, 0, 0.999999);
      const px = a.x + ex * proj;
      const pz = a.z + ez * proj;
      const d = (px - x) ** 2 + (pz - z) ** 2;
      if (d < bestSeg) {
        bestSeg = d;
        index = i;
        t = proj;
      }
    }
    const a = samples[index];
    const b = samples[(index + 1) % count];
    const px = a.x + (b.x - a.x) * t;
    const pz = a.z + (b.z - a.z) * t;
    const lateral = (x - px) * a.nx + (z - pz) * a.nz;
    const s = a.s + DS * t;
    return {
      index,
      t,
      lateral,
      s,
      surface: a.surface,
      width: a.width,
      onRoad: Math.abs(lateral) <= a.width,
    };
  };

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const s of samples) {
    minX = Math.min(minX, s.x);
    maxX = Math.max(maxX, s.x);
    minZ = Math.min(minZ, s.z);
    maxZ = Math.max(maxZ, s.z);
  }

  const boostPads: BoostPad[] = (def.boostPads ?? []).map((b) => {
    const sm = sampleAt(b.at * length);
    return {
      x: sm.x + sm.nx * b.lateral,
      y: sm.y + 0.02,
      z: sm.z + sm.nz * b.lateral,
      heading: Math.atan2(sm.dx, sm.dz),
      width: 7,
      length: 9,
    };
  });

  const ramps: Ramp[] = (def.ramps ?? []).map((r) => {
    const sm = sampleAt(r.at * length);
    return {
      x: sm.x + sm.nx * r.lateral,
      y: sm.y,
      z: sm.z + sm.nz * r.lateral,
      heading: Math.atan2(sm.dx, sm.dz),
      width: Math.min(sm.width * 1.4, 16),
      length: 9,
    };
  });

  const itemRows: ItemRow[] = (def.itemRows ?? []).map((frac) => {
    const sm = sampleAt(frac * length);
    const offsets = [-sm.width * 0.55, 0, sm.width * 0.55];
    return { index: sToIndex(frac * length), offsets };
  });

  return {
    def,
    samples,
    length,
    spacing: length / count,
    boostPads,
    ramps,
    itemRows,
    bounds: { minX, maxX, minZ, maxZ },
    nearest,
    sToIndex,
    sampleAt,
    pointAt,
    headingAt,
  };
}

/** Start grid: returns arc lengths for each grid slot (pole first). */
export function gridSlots(track: Track, count: number, rowGap = 9, colGap = 6): { s: number; lateral: number }[] {
  const slots: { s: number; lateral: number }[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / 2);
    const col = i % 2 === 0 ? -1 : 1;
    slots.push({
      s: track.length - 14 - row * rowGap,
      lateral: col * colGap,
    });
  }
  return slots;
}
