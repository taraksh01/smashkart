/** Track, theme and arena content. Pure data — consumed by both sim and renderer. */

import type { ThemeId, TrackDef } from "./track.ts";

export interface Theme {
  id: ThemeId;
  name: string;
  skyTop: number;
  skyHorizon: number;
  skyBottom: number;
  fog: number;
  fogDensity: number;
  sunColor: number;
  sunIntensity: number;
  sunAzimuth: number;
  sunElevation: number;
  ambient: number;
  ambientIntensity: number;
  ground: number;
  groundBackup: number;
  kerb1: number;
  kerb2: number;
  wall: number;
  wallAccent: number;
  props: PropKind[];
  propDensity: number;
  water: boolean;
  waterColor: number;
  mountains: boolean;
  mountainColor: number;
  particle: "none" | "snow" | "dust" | "rain" | "sparks";
  exposure: number;
  /** Colour of the sun disc / bloom tint. */
  glow: number;
}

export type PropKind = "pine" | "palm" | "rock" | "cactus" | "building" | "crate" | "lamp" | "tree" | "snowrock";

export const THEMES: Record<ThemeId, Theme> = {
  coast: {
    id: "coast",
    name: "Sunset Coast",
    skyTop: 0x1b3a6b,
    skyHorizon: 0xff8b52,
    skyBottom: 0x2a1b3d,
    fog: 0xf0a878,
    fogDensity: 0.0016,
    sunColor: 0xffd9a0,
    sunIntensity: 2.6,
    sunAzimuth: 2.4,
    sunElevation: 0.22,
    ambient: 0xffc9a8,
    ambientIntensity: 0.75,
    ground: 0x2f7d5a,
    groundBackup: 0x2a6b4e,
    kerb1: 0xf2f2f2,
    kerb2: 0xe8402c,
    wall: 0xe9edf0,
    wallAccent: 0xff4d3d,
    props: ["palm", "rock", "tree"],
    propDensity: 1,
    water: true,
    waterColor: 0x1d6b8a,
    mountains: true,
    mountainColor: 0x6b5a7a,
    particle: "none",
    exposure: 1.05,
    glow: 0xffb070,
  },
  city: {
    id: "city",
    name: "Neon Docks",
    skyTop: 0x05070f,
    skyHorizon: 0x2b1a4d,
    skyBottom: 0x04060c,
    fog: 0x1a1832,
    fogDensity: 0.0032,
    sunColor: 0x9fb4ff,
    sunIntensity: 0.9,
    sunAzimuth: 5.1,
    sunElevation: 0.5,
    ambient: 0x4a5f9e,
    ambientIntensity: 0.7,
    ground: 0x1a1c24,
    groundBackup: 0x14161c,
    kerb1: 0xf6f7fa,
    kerb2: 0x2fd8bb,
    wall: 0x232838,
    wallAccent: 0xd7ff3d,
    props: ["building", "lamp", "crate"],
    propDensity: 1.3,
    water: true,
    waterColor: 0x0a1622,
    mountains: false,
    mountainColor: 0x14182a,
    particle: "rain",
    exposure: 1.15,
    glow: 0x7fd9ff,
  },
  alpine: {
    id: "alpine",
    name: "Frostbite Ridge",
    skyTop: 0x2b4a7d,
    skyHorizon: 0xcfe6f5,
    skyBottom: 0x9fc4e0,
    fog: 0xdfeef8,
    fogDensity: 0.0022,
    sunColor: 0xffffff,
    sunIntensity: 2.9,
    sunAzimuth: 3.6,
    sunElevation: 0.62,
    ambient: 0xcfe0ff,
    ambientIntensity: 0.85,
    ground: 0xf3f7fb,
    groundBackup: 0xe4edf5,
    kerb1: 0xf7fbff,
    kerb2: 0x2b6fd6,
    wall: 0xdfe9f2,
    wallAccent: 0x2b6fd6,
    props: ["pine", "snowrock"],
    propDensity: 1,
    water: false,
    waterColor: 0x2a4a6b,
    mountains: true,
    mountainColor: 0xb9cde0,
    particle: "snow",
    exposure: 1.0,
    glow: 0xdff0ff,
  },
  canyon: {
    id: "canyon",
    name: "Canyon Run",
    skyTop: 0x2f5a8c,
    skyHorizon: 0xf2c98a,
    skyBottom: 0xd9a05e,
    fog: 0xe8bd86,
    fogDensity: 0.0019,
    sunColor: 0xfff0cf,
    sunIntensity: 3.1,
    sunAzimuth: 1.1,
    sunElevation: 0.55,
    ambient: 0xffd9a8,
    ambientIntensity: 0.8,
    ground: 0xb1703c,
    groundBackup: 0x9c6234,
    kerb1: 0xf7e9cf,
    kerb2: 0xd1532b,
    wall: 0xc4894f,
    wallAccent: 0xffb703,
    props: ["cactus", "rock", "crate"],
    propDensity: 0.9,
    water: false,
    waterColor: 0x3b7f7a,
    mountains: true,
    mountainColor: 0xb1703c,
    particle: "dust",
    exposure: 1.08,
    glow: 0xffd9a0,
  },
};

export const TRACKS: TrackDef[] = [
  {
    id: "sunset-bay",
    name: "Sunset Bay",
    theme: "coast",
    description: "Wide, forgiving sweeper loop with one long beach straight.",
    difficulty: 1,
    width: 27,
    laps: 3,
    roadColor: 0x4a4a52,
    shape: {
      rx: 182,
      rz: 132,
      harmonics: [
        { k: 2, a: 0.09, phase: 0.0 },
        { k: 3, a: 0.045, phase: 0.7 },
      ],
      elevation: [
        { k: 2, a: 1.0, phase: 0.4 },
        { k: 3, a: 0.4, phase: 1.9 },
      ],
      yScale: 5.5,
      points: 26,
      rotation: 0.2,
      offset: [0, 0],
    },
    boostPads: [
      { at: 0.17, lateral: -8 },
      { at: 0.18, lateral: 0 },
      { at: 0.19, lateral: 8 },
      { at: 0.63, lateral: 0 },
    ],
    itemRows: [0.1, 0.36, 0.61, 0.86],
    ramps: [{ at: 0.44, lateral: 0 }],
  },
  {
    id: "neon-docks",
    name: "Neon Docks",
    theme: "city",
    description: "Wet harbour streets. Long boost lane, tight container chicanes.",
    difficulty: 2,
    width: 25,
    laps: 3,
    roadColor: 0x35373f,
    shape: {
      rx: 168,
      rz: 148,
      harmonics: [
        { k: 2, a: 0.13, phase: 0.5 },
        { k: 5, a: 0.05, phase: 1.2 },
      ],
      elevation: [
        { k: 1, a: 0.5, phase: 0.0 },
        { k: 4, a: 0.3, phase: 0.9 },
      ],
      yScale: 4.5,
      points: 30,
      rotation: 0.9,
      offset: [0, 0],
    },
    surfaces: [{ surface: "dirt", from: 0.52, to: 0.6 }],
    widths: [{ mul: 0.82, from: 0.68, to: 0.82 }],
    boostPads: [
      { at: 0.06, lateral: -7 },
      { at: 0.07, lateral: 7 },
      { at: 0.35, lateral: 0 },
      { at: 0.78, lateral: -6 },
    ],
    itemRows: [0.14, 0.42, 0.66, 0.9],
    ramps: [{ at: 0.3, lateral: 0 }],
  },
  {
    id: "frostbite-ridge",
    name: "Frostbite Ridge",
    theme: "alpine",
    description: "Climbing switchbacks and a frozen lake straight.",
    difficulty: 3,
    width: 24,
    laps: 3,
    roadColor: 0x4c5561,
    shape: {
      rx: 196,
      rz: 138,
      harmonics: [
        { k: 2, a: 0.2, phase: 1.1 },
        { k: 3, a: 0.07, phase: 0.2 },
      ],
      elevation: [
        { k: 2, a: 1.2, phase: 0.9 },
        { k: 3, a: 0.6, phase: 2.4 },
      ],
      yScale: 11,
      points: 30,
      rotation: 2.1,
      offset: [0, 0],
    },
    surfaces: [
      { surface: "ice", from: 0.3, to: 0.44 },
      { surface: "road", from: 0.44, to: 1 },
    ],
    widths: [{ mul: 0.85, from: 0.6, to: 0.74 }],
    boostPads: [
      { at: 0.12, lateral: 0 },
      { at: 0.48, lateral: -7 },
      { at: 0.49, lateral: 7 },
      { at: 0.86, lateral: 0 },
    ],
    itemRows: [0.08, 0.27, 0.5, 0.72, 0.93],
    ramps: [
      { at: 0.2, lateral: -6 },
      { at: 0.66, lateral: 0 },
    ],
  },
  {
    id: "canyon-run",
    name: "Canyon Run",
    theme: "canyon",
    description: "Two hairpins, a dust bowl and a jump over the gorge.",
    difficulty: 3,
    width: 23,
    laps: 3,
    roadColor: 0x55504a,
    shape: {
      rx: 200,
      rz: 130,
      harmonics: [
        { k: 2, a: 0.28, phase: 0.3 },
        { k: 4, a: 0.06, phase: 2.1 },
      ],
      elevation: [
        { k: 2, a: 0.8, phase: 1.5 },
        { k: 5, a: 0.3, phase: 0.3 },
      ],
      yScale: 9,
      points: 32,
      rotation: 4.0,
      offset: [0, 0],
    },
    surfaces: [{ surface: "dirt", from: 0.4, to: 0.5 }],
    widths: [
      { mul: 0.8, from: 0.18, to: 0.26 },
      { mul: 0.8, from: 0.72, to: 0.8 },
    ],
    boostPads: [
      { at: 0.32, lateral: 0 },
      { at: 0.55, lateral: -6 },
      { at: 0.56, lateral: 6 },
      { at: 0.9, lateral: 0 },
    ],
    itemRows: [0.1, 0.3, 0.54, 0.76, 0.94],
    ramps: [
      { at: 0.14, lateral: 0 },
      { at: 0.64, lateral: 0 },
    ],
  },
  {
    id: "lagoon-loop",
    name: "Lagoon Loop",
    theme: "coast",
    description: "Rookie-friendly ring around the lagoon. Great for learning to drift.",
    difficulty: 1,
    width: 28,
    laps: 3,
    roadColor: 0x4a4a52,
    shape: {
      rx: 152,
      rz: 152,
      harmonics: [
        { k: 2, a: 0.07, phase: 0.9 },
        { k: 3, a: 0.03, phase: 1.4 },
      ],
      elevation: [{ k: 3, a: 0.5, phase: 0.0 }],
      yScale: 3.5,
      points: 24,
      rotation: 1.3,
      offset: [0, 0],
    },
    boostPads: [
      { at: 0.25, lateral: -7 },
      { at: 0.26, lateral: 7 },
      { at: 0.75, lateral: 0 },
    ],
    itemRows: [0.15, 0.5, 0.8],
  },
  {
    id: "skyline-loop",
    name: "Skyline Loop",
    theme: "city",
    description: "Elevated expressway with blind crests and a rooftop jump.",
    difficulty: 4,
    width: 22,
    laps: 4,
    roadColor: 0x2f3138,
    shape: {
      rx: 210,
      rz: 120,
      harmonics: [
        { k: 2, a: 0.22, phase: 2.2 },
        { k: 5, a: 0.07, phase: 0.6 },
        { k: 7, a: 0.03, phase: 1.7 },
      ],
      elevation: [
        { k: 2, a: 1.4, phase: 0.2 },
        { k: 6, a: 0.5, phase: 1.1 },
      ],
      yScale: 13,
      points: 36,
      rotation: 3.3,
      offset: [0, 0],
    },
    surfaces: [
      { surface: "ice", from: 0.62, to: 0.68 },
      { surface: "dirt", from: 0.36, to: 0.41 },
    ],
    widths: [
      { mul: 0.78, from: 0.2, to: 0.3 },
      { mul: 0.78, from: 0.78, to: 0.88 },
    ],
    boostPads: [
      { at: 0.05, lateral: -6 },
      { at: 0.06, lateral: 6 },
      { at: 0.44, lateral: 0 },
      { at: 0.7, lateral: 0 },
      { at: 0.92, lateral: 0 },
    ],
    itemRows: [0.09, 0.24, 0.47, 0.6, 0.83],
    ramps: [
      { at: 0.16, lateral: 0 },
      { at: 0.55, lateral: 0 },
      { at: 0.88, lateral: 0 },
    ],
  },
];

export function getTrackDef(id: string): TrackDef {
  const t = TRACKS.find((x) => x.id === id);
  if (!t) throw new Error(`Unknown track: ${id}`);
  return t;
}

/** Grand Prix cup: every circuit, in order. */
export const GP_CUP = [
  "sunset-bay",
  "neon-docks",
  "frostbite-ridge",
  "canyon-run",
  "lagoon-loop",
  "skyline-loop",
];

// ---------------------------------------------------------------------------
// Arena battle
// ---------------------------------------------------------------------------

export interface ArenaObstacle {
  x: number;
  z: number;
  r: number;
  h: number;
  kind: "crate" | "pillar" | "rock" | "barrier";
}

export interface ArenaDef {
  id: string;
  name: string;
  theme: ThemeId;
  description: string;
  halfX: number;
  halfZ: number;
  obstacles: ArenaObstacle[];
  spawnRadius: number;
  /** Ring of pickup spawn points (unit circle, scaled by radius at build time). */
  itemRing: number;
  itemRingCount: number;
}

export const ARENAS: ArenaDef[] = [
  {
    id: "scrapyard",
    name: "The Scrapyard",
    theme: "canyon",
    description: "Open bowls, crate stacks, and two ramps to jump the pit.",
    halfX: 78,
    halfZ: 66,
    spawnRadius: 52,
    itemRing: 40,
    itemRingCount: 8,
    obstacles: [
      { x: 0, z: 0, r: 7, h: 3.4, kind: "pillar" },
      { x: 30, z: 22, r: 6.5, h: 2.6, kind: "crate" },
      { x: -30, z: 22, r: 6.5, h: 2.6, kind: "crate" },
      { x: 30, z: -24, r: 6, h: 2.6, kind: "crate" },
      { x: -32, z: -20, r: 6, h: 2.6, kind: "crate" },
      { x: 52, z: 0, r: 5, h: 3.2, kind: "barrier" },
      { x: -52, z: 0, r: 5, h: 3.2, kind: "barrier" },
      { x: 0, z: 44, r: 7, h: 3, kind: "rock" },
      { x: 0, z: -44, r: 7, h: 3, kind: "rock" },
      { x: 18, z: 48, r: 4.5, h: 2.2, kind: "crate" },
      { x: -18, z: -48, r: 4.5, h: 2.2, kind: "crate" },
    ],
  },
  {
    id: "docks-arena",
    name: "Container Yard",
    theme: "city",
    description: "Tight neon yard. Short sightlines, brutal crossfire.",
    halfX: 62,
    halfZ: 62,
    spawnRadius: 42,
    itemRing: 34,
    itemRingCount: 6,
    obstacles: [
      { x: 0, z: 0, r: 8, h: 4, kind: "crate" },
      { x: 26, z: 26, r: 7, h: 3.6, kind: "crate" },
      { x: -26, z: 26, r: 7, h: 3.6, kind: "crate" },
      { x: 26, z: -26, r: 7, h: 3.6, kind: "crate" },
      { x: -26, z: -26, r: 7, h: 3.6, kind: "crate" },
      { x: 44, z: 0, r: 6, h: 5, kind: "pillar" },
      { x: -44, z: 0, r: 6, h: 5, kind: "pillar" },
      { x: 0, z: 44, r: 6, h: 5, kind: "pillar" },
      { x: 0, z: -44, r: 6, h: 5, kind: "pillar" },
    ],
  },
];

export function getArenaDef(id: string): ArenaDef {
  const a = ARENAS.find((x) => x.id === id);
  if (!a) throw new Error(`Unknown arena: ${id}`);
  return a;
}

/** Menu swatch colours per track. */
export function trackAccent(def: TrackDef): [string, string] {
  const theme = THEMES[def.theme];
  const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
  return [hex(theme.glow), hex(theme.wallAccent)];
}
