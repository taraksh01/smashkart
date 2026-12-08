/** Player-facing options, persisted in localStorage. */

import type { Quality } from "../render/renderer.ts";

export type Difficulty = "easy" | "normal" | "hard" | "insane";

export interface DifficultyPreset {
  id: Difficulty;
  label: string;
  /** 0..1 — how well the AI drives. */
  skill: number;
  /** Multiplier on the AI's engine power. */
  speed: number;
  /** How hard the pack is held together (0 = none). */
  rubberBand: number;
  /** Chance the AI saves an item for a better moment. */
  patience: number;
  /** How eagerly the AI fires at rivals. */
  aggression: number;
}

export const DIFFICULTIES: Record<Difficulty, DifficultyPreset> = {
  easy: { id: "easy", label: "Rookie", skill: 0.55, speed: 0.9, rubberBand: 0.35, patience: 0.2, aggression: 0.3 },
  normal: { id: "normal", label: "Racer", skill: 0.72, speed: 0.96, rubberBand: 0.28, patience: 0.4, aggression: 0.5 },
  hard: { id: "hard", label: "Ace", skill: 0.86, speed: 1.0, rubberBand: 0.18, patience: 0.55, aggression: 0.7 },
  insane: { id: "insane", label: "Legend", skill: 0.96, speed: 1.03, rubberBand: 0.08, patience: 0.7, aggression: 0.9 },
};

export interface Settings {
  difficulty: Difficulty;
  quality: Quality;
  master: number;
  sfx: number;
  music: number;
  cameraShake: boolean;
  minimap: boolean;
  showHints: boolean;
  laps: number;
  trackId: string;
  arenaId: string;
  kartId: string;
}

export const DEFAULT_SETTINGS: Settings = {
  difficulty: "normal",
  quality: "high",
  master: 0.85,
  sfx: 0.9,
  music: 0.5,
  cameraShake: true,
  minimap: true,
  showHints: true,
  laps: 3,
  trackId: "sunset-bay",
  arenaId: "scrapyard",
  kartId: "bolt",
};

const KEY = "smashkart.settings.v1";
const BESTS_KEY = "smashkart.bests.v1";

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable (private mode) — options just won't persist */
  }
}

export type BestTimes = Record<string, { lap: number; race: number }>;

export function loadBests(): BestTimes {
  try {
    const raw = localStorage.getItem(BESTS_KEY);
    return raw ? (JSON.parse(raw) as BestTimes) : {};
  } catch {
    return {};
  }
}

export function recordBest(trackId: string, lap: number, race: number): { lap: boolean; race: boolean } {
  const bests = loadBests();
  const cur = bests[trackId] ?? { lap: Infinity, race: Infinity };
  const improved = { lap: false, race: false };
  if (Number.isFinite(lap) && lap < cur.lap) {
    cur.lap = lap;
    improved.lap = true;
  }
  if (Number.isFinite(race) && race < cur.race) {
    cur.race = race;
    improved.race = true;
  }
  bests[trackId] = cur;
  try {
    localStorage.setItem(BESTS_KEY, JSON.stringify(bests));
  } catch {
    /* ignore */
  }
  return improved;
}
