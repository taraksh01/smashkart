/**
 * Runtime systems that the sim tests don't reach: weapon projectiles in flight
 * and the AI drivers. Both are exercised with lightweight stand-ins for the
 * rendering-side objects so they run headless, without a GPU or a DOM.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { Projectiles, type HitEvent } from "../src/entities/projectiles.ts";
import { AiDriver, buildRacingLine } from "../src/ai/driver.ts";
import { buildTrack } from "../src/sim/track.ts";
import { getTrackDef } from "../src/sim/tracks.ts";
import { Rng } from "../src/sim/rng.ts";
import type { Effects } from "../src/entities/effects.ts";
import type { Kart } from "../src/entities/kart.ts";

const DT = 1 / 60;

/** Projectiles only touch these two effect entry points. */
const effects = { spray() {}, explosion() {} } as unknown as Effects;

function projectileRig() {
  return new Projectiles(() => 0, effects, false);
}

function fakeKart(id: number, x: number, z: number) {
  return {
    id,
    eliminated: false,
    invuln: 0,
    groundY: 0,
    vehicle: { x, y: 0, z },
  } as unknown as Kart;
}

test("a fired missile flies forward and damages a kart in its path", () => {
  const proj = projectileRig();
  const victim = fakeKart(1, 0, 12);
  const hits: HitEvent[] = [];
  proj.spawn("missile", 0, 0, 0.7, 0, 0);
  for (let i = 0; i < 60; i++) proj.update(DT, [victim], (e) => hits.push(e));
  assert.equal(hits.length, 1, "the missile should connect exactly once");
  assert.equal(hits[0].victim, 1);
  assert.ok(hits[0].damage > 0);
  assert.equal(proj.all().length, 0, "the missile retires on impact");
});

test("a homing round steers onto an off-axis target", () => {
  const proj = projectileRig();
  const victim = fakeKart(1, 9, 26);
  const hits: HitEvent[] = [];
  proj.spawn("homing", 0, 0, 0.7, 0, 0, 1);
  for (let i = 0; i < 240 && hits.length === 0; i++) proj.update(DT, [victim], (e) => hits.push(e));
  assert.equal(hits.length, 1, "a locked tracker should chase the target down");
  assert.equal(hits[0].kind, "homing");
});

test("a missile with nothing to hit expires and is recycled", () => {
  const proj = projectileRig();
  proj.spawn("missile", 0, 0, 0.7, 0, 0);
  for (let i = 0; i < 60 * 5; i++) proj.update(DT, [], () => {});
  assert.equal(proj.all().length, 0);
});

test("a dropped mine sits on the ground and arms before it bites", () => {
  const proj = projectileRig();
  const mine = proj.spawn("mine", 0, 0, 0, 0, 0);
  assert.equal(mine.grounded, true);
  // The owner passes over it immediately and must not be hit.
  const owner = fakeKart(0, 0, 0);
  let selfHits = 0;
  for (let i = 0; i < 30; i++) {
    proj.update(DT, [owner], () => selfHits++);
    owner.vehicle.z += 0.3;
  }
  assert.equal(selfHits, 0, "a mine must not blow up its own owner right away");
  // A rival does trip it once it is armed.
  const rival = fakeKart(2, 0, 0);
  let rivalHits = 0;
  for (let i = 0; i < 60 && rivalHits === 0; i++) proj.update(DT, [rival], () => rivalHits++);
  assert.equal(rivalHits, 1);
});

// ---------------------------------------------------------------------------
// AI drivers
// ---------------------------------------------------------------------------

function aiKart(id: number, x: number, z: number, heading: number, hp = 100) {
  return {
    id,
    hp,
    maxHp: 100,
    item: null as string | null,
    vehicle: {
      x,
      y: 0,
      z,
      heading,
      speed: 22,
      vx: Math.sin(heading) * 22,
      vz: Math.cos(heading) * 22,
      stun: 0,
      drifting: false,
      boostTime: 0,
    },
    racer: { s: 120, hint: -1, distance: 120, position: 3, lap: 1, wrongWay: false },
  } as unknown as Kart;
}

function raceContext(karts: Kart[]) {
  return {
    dt: DT,
    karts,
    projectiles: projectileRig(),
    leaderDistance: 200,
    playerDistance: 180,
    totalLaps: 3,
  };
}

test("the race AI returns well-formed controls on a real circuit", () => {
  const track = buildTrack(getTrackDef("sunset-bay"));
  const line = buildRacingLine(track);
  const kart = aiKart(0, track.samples[0].x, track.samples[0].z, 0);
  const ai = new AiDriver(track, kart, new Rng(1), { skill: 0.8, speed: 1, aggression: 0.5, patience: 0.4, rubberBand: 0 }, line);
  for (let i = 0; i < 120; i++) {
    const input = ai.updateRace(raceContext([kart]));
    assert.ok(input.throttle >= 0 && input.throttle <= 1, "throttle in range");
    assert.ok(input.steer >= -1 && input.steer <= 1, "steer in range");
    assert.equal(typeof input.drift, "boolean");
    assert.equal(typeof input.useItem, "boolean");
    kart.vehicle.x += Math.sin(kart.vehicle.heading) * kart.vehicle.speed * DT;
    kart.vehicle.z += Math.cos(kart.vehicle.heading) * kart.vehicle.speed * DT;
    kart.racer.s += kart.vehicle.speed * DT;
  }
});

test("a patient AI still fires at a rival sitting in front of it", () => {
  const track = buildTrack(getTrackDef("sunset-bay"));
  const line = buildRacingLine(track);
  const shooter = aiKart(0, 0, 0, 0);
  shooter.item = "missile";
  const ahead = aiKart(1, 0, 30, 0);
  const ai = new AiDriver(track, shooter, new Rng(2), { skill: 0.9, speed: 1, aggression: 0.9, patience: 0, rubberBand: 0 }, line);
  const ctx = raceContext([shooter, ahead]);
  let fired = false;
  for (let i = 0; i < 60 && !fired; i++) fired = ai.updateRace(ctx).useItem;
  assert.equal(fired, true, "the AI should not hoard a weapon forever");
});

test("battle AI hunts a weak rival instead of idling", () => {
  const track = buildTrack(getTrackDef("sunset-bay"));
  const line = buildRacingLine(track);
  const hunter = aiKart(0, 0, 0, 0);
  const prey = aiKart(1, 5, 18, Math.PI, 20); // weak, nearby
  const ai = new AiDriver(track, hunter, new Rng(3), { skill: 0.9, speed: 1, aggression: 0.9, patience: 0.2, rubberBand: 0 }, line);
  const input = ai.updateBattle(raceContext([hunter, prey]));
  assert.ok(input.throttle > 0, "the hunter should be driving at its target");
  assert.ok(Math.abs(input.steer) <= 1);
});
