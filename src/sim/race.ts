/**
 * Race progress: laps, splits, live positions, wrong-way detection.
 * Pure module — safe to unit test in Node.
 */

export interface Racer {
  id: number;
  name: string;
  isPlayer: boolean;
  bot: boolean;
  color: number;
  /** Meters travelled along the centreline, unwrapped so it only changes with real movement. */
  distance: number;
  prevS: number;
  s: number;
  lap: number;
  position: number;
  finished: boolean;
  finishTime: number;
  lapTimes: number[];
  bestLap: number;
  lapStartedAt: number;
  wrongWay: boolean;
  wrongWayTimer: number;
  /** Last known centreline index, used as a nearest-sample hint. */
  hint: number;
}

export function createRacer(
  id: number,
  name: string,
  color: number,
  opts: { isPlayer?: boolean; bot?: boolean } = {},
): Racer {
  return {
    id,
    name,
    color,
    isPlayer: opts.isPlayer ?? false,
    bot: opts.bot ?? true,
    distance: 0,
    prevS: 0,
    s: 0,
    lap: 1,
    position: id + 1,
    finished: false,
    finishTime: 0,
    lapTimes: [],
    bestLap: Infinity,
    lapStartedAt: 0,
    wrongWay: false,
    wrongWayTimer: 0,
    hint: -1,
  };
}

/** Place a racer on the grid; `s` is the arc length of its grid slot. */
export function placeRacer(r: Racer, s: number, trackLength: number): void {
  r.s = ((s % trackLength) + trackLength) % trackLength;
  r.prevS = r.s;
  // Unwrap so lap 1 begins on the grid, just before the start line.
  r.distance = r.s;
  r.lap = Math.floor(r.distance / trackLength) + 1;
  r.lapStartedAt = 0;
  r.finished = false;
  r.finishTime = 0;
  r.lapTimes = [];
  r.bestLap = Infinity;
}

export interface ProgressEvents {
  lapCompleted: number | null;
  lapTime: number;
  raceFinished: boolean;
}

/**
 * Fold a new centreline position into a racer's unwrapped distance and lap
 * count. Movement is measured along the track, so cutting a corner never
 * advances a racer and driving backwards winds the distance back down.
 */
export function updateProgress(
  r: Racer,
  newS: number,
  trackLength: number,
  now: number,
  totalLaps: number,
): ProgressEvents {
  const half = trackLength / 2;
  let delta = newS - r.prevS;
  if (delta > half) delta -= trackLength;
  if (delta < -half) delta += trackLength;
  r.prevS = newS;
  r.s = newS;
  r.distance += delta;

  const events: ProgressEvents = { lapCompleted: null, lapTime: 0, raceFinished: false };

  const lapNow = Math.floor(r.distance / trackLength) + 1;

  if (!r.finished && lapNow > r.lap) {
    const lapTime = now - r.lapStartedAt;
    r.lapTimes.push(lapTime);
    if (lapTime < r.bestLap) r.bestLap = lapTime;
    r.lapStartedAt = now;
    events.lapCompleted = r.lap;
    events.lapTime = lapTime;
    if (lapNow > totalLaps) {
      r.finished = true;
      r.finishTime = now;
      events.raceFinished = true;
      r.lap = totalLaps;
      return events;
    }
  }
  r.lap = Math.max(1, Math.min(lapNow, totalLaps));
  return events;
}

/** Live standings. Finishers rank by time; everyone else by distance covered. */
export function updatePositions(racers: Racer[]): void {
  const ordered = [...racers].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.distance - a.distance;
  });
  ordered.forEach((r, i) => {
    r.position = i + 1;
  });
}

/** Feed a heading versus track tangent to flag wrong-way driving. */
export function updateWrongWay(r: Racer, heading: number, trackHeading: number, dt: number, speed: number): boolean {
  if (speed < 3) {
    r.wrongWayTimer = Math.max(0, r.wrongWayTimer - dt * 2);
  } else {
    let diff = heading - trackHeading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    const against = Math.abs(diff) > Math.PI * 0.62;
    r.wrongWayTimer = against ? r.wrongWayTimer + dt : Math.max(0, r.wrongWayTimer - dt * 2);
  }
  r.wrongWay = r.wrongWayTimer > 0.7;
  return r.wrongWay;
}

export const ORDINAL_SUFFIX = ["th", "st", "nd", "rd"];
export function ordinal(n: number): string {
  const v = n % 100;
  return ORDINAL_SUFFIX[(v - 20) % 10] || ORDINAL_SUFFIX[v] || ORDINAL_SUFFIX[0];
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "--:--.---";
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, "0")}`;
}
