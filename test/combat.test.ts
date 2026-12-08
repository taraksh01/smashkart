/**
 * Combat, options and race-feedback self-checks. These cover the logic the game
 * is named for — item rolls, wrong-way detection, settings sanitising — using
 * the pure helpers so they run without a browser.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { rollItem, ITEMS, ITEM_ORDER, type ItemId } from "../src/combat/items.ts";
import { updateWrongWay } from "../src/sim/race.ts";
import { createRacer } from "../src/sim/race.ts";
import { sanitiseSettings, DEFAULT_SETTINGS } from "../src/core/settings.ts";
import { Rng } from "../src/sim/rng.ts";

// ---------------------------------------------------------------------------
// Item roulette
// ---------------------------------------------------------------------------

test("rollItem always returns a known item", () => {
  const rng = new Rng(7);
  for (let position = 1; position <= 8; position++) {
    for (let i = 0; i < 50; i++) {
      const id = rollItem(rng, position, 8);
      assert.ok(ITEM_ORDER.includes(id), `unknown item ${id}`);
    }
  }
});

test("rollItem leans to catch-up weapons at the back of the field", () => {
  const leader = new Rng(1234);
  const back = new Rng(1234);
  const countOf = (rng: Rng, position: number): number => {
    let turbo = 0;
    for (let i = 0; i < 4000; i++) if (rollItem(rng, position, 8) === "turbo") turbo++;
    return turbo;
  };
  // Turbo/Nitro is weighted towards the tail, so last place should see it more.
  assert.ok(countOf(back, 8) > countOf(leader, 1), "back of the field should get more Nitro");
});

test("item weights are non-negative and named for every entry", () => {
  for (const id of ITEM_ORDER) {
    const def = ITEMS[id as ItemId];
    for (const t of [0, 0.5, 1]) assert.ok(def.weight(t) >= 0, `${id} negative weight`);
    assert.ok(def.name.length > 0);
  }
});

// ---------------------------------------------------------------------------
// Wrong-way detection
// ---------------------------------------------------------------------------

test("wrong-way detection tracks heading against the track tangent", () => {
  const r = createRacer(0, "test", 0xffffff);
  const dt = 1 / 60;
  // Facing straight down the track at speed: never flagged.
  for (let i = 0; i < 120; i++) assert.equal(updateWrongWay(r, 0, 0, dt, 20), false);
  // Now reversed and fast: flagged after the hold time.
  let flagged = false;
  for (let i = 0; i < 90; i++) flagged = updateWrongWay(r, Math.PI, 0, dt, 20) || flagged;
  assert.equal(flagged, true);
  // Slowing to a crawl clears it again.
  for (let i = 0; i < 200; i++) updateWrongWay(r, Math.PI, 0, dt, 0);
  assert.equal(r.wrongWay, false);
});

// ---------------------------------------------------------------------------
// Settings sanitising
// ---------------------------------------------------------------------------

test("sanitiseSettings repairs corrupt stored options", () => {
  const s = sanitiseSettings({
    quality: "banana",
    difficulty: "godmode",
    laps: 99,
    master: 5,
    sfx: -3,
    music: "loud",
    cameraShake: "yes",
    minimap: null,
    trackId: 42,
    arenaId: "",
  });
  assert.equal(s.quality, DEFAULT_SETTINGS.quality);
  assert.equal(s.difficulty, DEFAULT_SETTINGS.difficulty);
  assert.equal(s.laps, DEFAULT_SETTINGS.laps);
  assert.equal(s.master, 1); // clamped
  assert.equal(s.sfx, 0); // clamped
  assert.equal(s.music, DEFAULT_SETTINGS.music);
  assert.equal(s.cameraShake, DEFAULT_SETTINGS.cameraShake);
  assert.equal(s.minimap, DEFAULT_SETTINGS.minimap);
  assert.equal(s.trackId, DEFAULT_SETTINGS.trackId);
  assert.equal(s.arenaId, DEFAULT_SETTINGS.arenaId);
});

test("sanitiseSettings keeps valid values intact", () => {
  const s = sanitiseSettings({
    quality: "ultra",
    difficulty: "hard",
    laps: 5,
    master: 0.4,
    sfx: 0.2,
    music: 0.1,
    cameraShake: false,
    minimap: false,
    trackId: "neon-docks",
    arenaId: "docks-arena",
    kartId: "havoc",
  });
  assert.equal(s.quality, "ultra");
  assert.equal(s.difficulty, "hard");
  assert.equal(s.laps, 5);
  assert.equal(s.cameraShake, false);
  assert.equal(s.trackId, "neon-docks");
  assert.equal(s.kartId, "havoc");
});

test("sanitiseSettings rejects ids that are not in the catalogue", () => {
  const s = sanitiseSettings({ trackId: "deleted-track", arenaId: "ghost-arena" });
  assert.equal(s.trackId, DEFAULT_SETTINGS.trackId);
  assert.equal(s.arenaId, DEFAULT_SETTINGS.arenaId);
});
