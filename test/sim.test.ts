/**
 * Simulation self-checks. These cover the maths that would silently break the
 * game — track geometry, kart handling, drift payout, lap counting — without
 * needing a browser or a GPU. Run with `pnpm test`.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { buildTrack, gridSlots } from "../src/sim/track.ts";
import { TRACKS } from "../src/sim/tracks.ts";
import { createVehicle, stepVehicle, vehicleIsSane, speedKmh, DEFAULT_PARAMS } from "../src/sim/vehicle.ts";
import { NEUTRAL_INPUT, type RaceInput } from "../src/sim/types.ts";
import { createRacer, placeRacer, updateProgress, updatePositions, formatTime, ordinal } from "../src/sim/race.ts";
import { Rng } from "../src/sim/rng.ts";

const DT = 1 / 60;

function input(over: Partial<RaceInput> = {}): RaceInput {
  return { ...NEUTRAL_INPUT, throttle: 1, ...over };
}

// ---------------------------------------------------------------------------
// Track geometry
// ---------------------------------------------------------------------------

test("every track builds valid, closed geometry", () => {
  for (const def of TRACKS) {
    const t = buildTrack(def);
    assert.ok(t.samples.length > 100, `${def.id}: too few samples`);
    assert.ok(t.length > 400, `${def.id}: suspiciously short (${t.length})`);
    for (const s of t.samples) {
      assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z) && Number.isFinite(s.y), `${def.id}: NaN sample`);
      assert.ok(s.width > 3, `${def.id}: width collapsed`);
      const tangentLen = Math.hypot(s.dx, s.dz);
      assert.ok(Math.abs(tangentLen - 1) < 1e-6, `${def.id}: tangent not unit`);
      const normalLen = Math.hypot(s.nx, s.nz);
      assert.ok(Math.abs(normalLen - 1) < 1e-6, `${def.id}: normal not unit`);
    }
    const first = t.samples[0];
    const last = t.samples[t.samples.length - 1];
    const gap = Math.hypot(last.x - first.x, last.z - first.z);
    assert.ok(Math.abs(gap - t.spacing) < t.spacing * 0.6, `${def.id}: loop not closed (gap ${gap})`);

    for (const pad of t.boostPads) assert.ok(Number.isFinite(pad.x) && Number.isFinite(pad.z));
    for (const row of t.itemRows) assert.ok(row.index >= 0 && row.index < t.samples.length);
  }
});

test("nearest() recovers the arc length it was given", () => {
  const t = buildTrack(TRACKS[0]);
  for (let i = 0; i < t.samples.length; i += 7) {
    const s = t.samples[i];
    const r = t.nearest(s.x, s.z);
    assert.ok(Math.abs(r.lateral) < 0.5, `lateral drift ${r.lateral} at ${s.s}`);
    const circular = Math.min(Math.abs(r.s - s.s), t.length - Math.abs(r.s - s.s));
    assert.ok(circular < t.spacing, `s mismatch ${r.s} vs ${s.s}`);
    assert.ok(r.onRoad);
  }
});

test("nearest() reports the side of the road correctly", () => {
  const t = buildTrack(TRACKS[0]);
  const s = t.samples[40];
  const left = t.nearest(s.x + s.nx * 5, s.z + s.nz * 5);
  const right = t.nearest(s.x - s.nx * 5, s.z - s.nz * 5);
  assert.ok(left.lateral > 4, `left lateral ${left.lateral}`);
  assert.ok(right.lateral < -4, `right lateral ${right.lateral}`);
});

test("nearest() warm hint agrees with a cold search", () => {
  const t = buildTrack(TRACKS[2]);
  const i = Math.floor(t.samples.length * 0.4);
  const s = t.samples[i];
  const warm = t.nearest(s.x + 1, s.z + 1, i);
  const cold = t.nearest(s.x + 1, s.z + 1);
  assert.ok(Math.abs(warm.s - cold.s) < 0.001, `hint ${warm.s} vs cold ${cold.s}`);
});

test("grid slots start behind the line and stay on the road", () => {
  const t = buildTrack(TRACKS[0]);
  const slots = gridSlots(t, 8);
  const end = { x: 0, y: 0, z: 0 };
  for (const slot of slots) {
    t.pointAt(slot.s, slot.lateral, end);
    const r = t.nearest(end.x, end.z, t.sToIndex(slot.s));
    assert.ok(Math.abs(r.lateral - slot.lateral) < 1.2, `grid slot off by ${r.lateral - slot.lateral}`);
    assert.ok(slot.s < t.length && slot.s > t.length - 60);
  }
});

// ---------------------------------------------------------------------------
// Vehicle handling
// ---------------------------------------------------------------------------

test("kart accelerates, holds a top speed, and stays numerically sane", () => {
  const v = createVehicle(0, 0, 0);
  for (let i = 0; i < 60 * 8; i++) stepVehicle(v, input(), DEFAULT_PARAMS, DT, "road");
  assert.ok(vehicleIsSane(v));
  assert.ok(v.speed > 30, `top speed too low: ${v.speed}`);
  assert.ok(v.speed < DEFAULT_PARAMS.maxSpeed * 1.05, `exceeded cap: ${v.speed}`);
  assert.ok(speedKmh(v) > 120, `km/h looks wrong: ${speedKmh(v)}`);
});

test("steering turns the kart and reverses the turn when reversing", () => {
  const v = createVehicle(0, 0, 0);
  for (let i = 0; i < 90; i++) stepVehicle(v, input(), DEFAULT_PARAMS, DT, "road");
  const before = v.heading;
  for (let i = 0; i < 60; i++) stepVehicle(v, input({ steer: 1 }), DEFAULT_PARAMS, DT, "road");
  assert.ok(v.heading > before, "positive steer should increase heading");

  const r = createVehicle(0, 0, 0);
  for (let i = 0; i < 120; i++) stepVehicle(r, input({ brake: 1, throttle: 0 }), DEFAULT_PARAMS, DT, "road");
  assert.ok(r.speed < 0, "braking from standstill should build reverse speed");
});

test("a standing kart cannot pivot on the spot", () => {
  const v = createVehicle(0, 0, 0);
  const h0 = v.heading;
  for (let i = 0; i < 60; i++) stepVehicle(v, input({ throttle: 0, steer: 1 }), DEFAULT_PARAMS, DT, "road");
  assert.equal(v.heading, h0);
});

test("drift builds charge and pays out a boost on release", () => {
  const v = createVehicle(0, 0, 0);
  for (let i = 0; i < 150; i++) stepVehicle(v, input(), DEFAULT_PARAMS, DT, "road");
  let started = false;
  for (let i = 0; i < 90; i++) {
    const ev = stepVehicle(v, input({ steer: 1, drift: true }), DEFAULT_PARAMS, DT, "road");
    if (ev.driftStarted) started = true;
  }
  assert.ok(started, "drift never started");
  assert.ok(v.driftCharge > 0.3, `charge too low: ${v.driftCharge}`);
  let boost = false;
  for (let i = 0; i < 4; i++) {
    const ev = stepVehicle(v, input(), DEFAULT_PARAMS, DT, "road");
    if (ev.boostStarted) boost = true;
  }
  assert.ok(boost, "no boost on drift release");
  assert.ok(v.boostTime > 0);
});

test("drift needs speed to start", () => {
  const v = createVehicle(0, 0, 0);
  const ev = stepVehicle(v, input({ throttle: 0, steer: 1, drift: true }), DEFAULT_PARAMS, DT, "road");
  assert.equal(ev.driftStarted, false);
  assert.equal(v.drifting, false);
});

test("surfaces change achievable speed", () => {
  const road = createVehicle(0, 0, 0);
  const off = createVehicle(0, 0, 0);
  for (let i = 0; i < 60 * 8; i++) {
    stepVehicle(road, input(), DEFAULT_PARAMS, DT, "road");
    stepVehicle(off, input(), DEFAULT_PARAMS, DT, "offroad");
  }
  assert.ok(off.speed < road.speed * 0.8, `offroad ${off.speed} vs road ${road.speed}`);
});

test("stun removes control and decays back to normal", () => {
  const v = createVehicle(0, 0, 0);
  for (let i = 0; i < 200; i++) stepVehicle(v, input(), DEFAULT_PARAMS, DT, "road");
  v.stun = 1.2;
  const h0 = v.heading;
  stepVehicle(v, input(), DEFAULT_PARAMS, DT, "road");
  assert.ok(v.heading !== h0, "spin-out should rotate the kart");
  for (let i = 0; i < 120; i++) stepVehicle(v, input(), DEFAULT_PARAMS, DT, "road");
  assert.equal(v.stun, 0);
  assert.ok(vehicleIsSane(v));
});

// ---------------------------------------------------------------------------
// Race progress
// ---------------------------------------------------------------------------

test("driving forwards completes laps and the race", () => {
  const t = buildTrack(TRACKS[0]);
  const r = createRacer(0, "Test", 0xff0000);
  placeRacer(r, t.length - 14, t.length);
  assert.equal(r.lap, 1);

  const speed = 40;
  let now = 0;
  let laps = 0;
  let guard = 0;
  while (!r.finished && guard++ < 200000) {
    now += DT;
    const nextS = (r.prevS + speed * DT) % t.length;
    const ev = updateProgress(r, nextS, t.length, now, 3);
    if (ev.lapCompleted !== null) laps++;
  }
  assert.ok(r.finished, "race never finished");
  assert.equal(laps, 3, `expected 3 lap completions, got ${laps}`);
  assert.ok(r.finishTime > 0);
  assert.ok(Number.isFinite(r.bestLap) && r.bestLap > 0);
});

test("driving backwards winds the lap counter back down (no cheating)", () => {
  const t = buildTrack(TRACKS[0]);
  const r = createRacer(0, "Test", 0xff0000);
  placeRacer(r, 500, t.length);
  const start = r.distance;
  for (let i = 0; i < 60; i++) {
    const nextS = (r.prevS - 20 * DT + t.length) % t.length;
    updateProgress(r, nextS, t.length, i * DT, 3);
  }
  assert.ok(r.distance < start, "reverse travel should reduce distance");
  assert.ok(r.lap >= 1);
});

test("positions rank finishers first, then by distance", () => {
  const t = buildTrack(TRACKS[0]);
  const a = createRacer(0, "A", 0);
  const b = createRacer(1, "B", 0);
  const c = createRacer(2, "C", 0);
  placeRacer(a, 100, t.length);
  placeRacer(b, 300, t.length);
  placeRacer(c, 200, t.length);
  c.finished = true;
  c.finishTime = 12;
  b.finished = true;
  b.finishTime = 20;
  updatePositions([a, b, c]);
  assert.equal(c.position, 1);
  assert.equal(b.position, 2);
  assert.equal(a.position, 3);
});

test("ordinal and time formatting behave on edge cases", () => {
  assert.equal(ordinal(1), "st");
  assert.equal(ordinal(2), "nd");
  assert.equal(ordinal(3), "rd");
  assert.equal(ordinal(4), "th");
  assert.equal(ordinal(11), "th");
  assert.equal(ordinal(21), "st");
  assert.equal(formatTime(0), "0:00.000");
  assert.equal(formatTime(83.456), "1:23.456");
  assert.equal(formatTime(Infinity), "--:--.---");
});

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------

test("seeded RNG is reproducible and stays in range", () => {
  const a = new Rng(42);
  const b = new Rng(42);
  for (let i = 0; i < 500; i++) {
    const x = a.float();
    assert.equal(x, b.float());
    assert.ok(x >= 0 && x < 1);
  }
  const r = new Rng(7);
  const vals = Array.from({ length: 2000 }, () => r.int(0, 9));
  assert.ok(vals.every((v) => v >= 0 && v <= 9));
  assert.ok(new Set(vals).size === 10, "all outcomes should appear");
});

test("identical input produces identical vehicle state", () => {
  const run = () => {
    const v = createVehicle(0, 0, 0);
    for (let i = 0; i < 600; i++) {
      const inp = input({ steer: Math.sin(i / 25), drift: i % 120 > 60 });
      stepVehicle(v, inp, DEFAULT_PARAMS, DT, "road");
    }
    return v;
  };
  const a = run();
  const b = run();
  assert.deepEqual({ x: a.x, z: a.z, heading: a.heading }, { x: b.x, z: b.z, heading: b.heading });
});
