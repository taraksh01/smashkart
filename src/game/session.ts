/**
 * A single play session: circuit or arena, karts, weapons, cameras, scoring.
 * Owns everything inside the scene for one race and tears it all down again.
 */

import type { View } from "../render/renderer.ts";
import { QUALITY_PRESETS } from "../render/renderer.ts";
import type { PerspectiveCamera } from "three";
import * as THREE from "three";
import { buildTrack, gridSlots, type Track } from "../sim/track.ts";
import { getArenaDef, getTrackDef, THEMES, type Theme } from "../sim/tracks.ts";
import { DIFFICULTIES, type Difficulty } from "../core/settings.ts";
import type { Quality } from "../render/renderer.ts";
import { DEFAULT_PARAMS, stepVehicle, type VehicleParams } from "../sim/vehicle.ts";
import { updatePositions, updateProgress, updateWrongWay } from "../sim/race.ts";
import { clamp, type RaceInput, type Surface } from "../sim/types.ts";
import { Rng } from "../sim/rng.ts";
import { Environment } from "../world/environment.ts";
import { buildTrackWorld, type TrackWorld } from "../world/track.ts";
import { Arena, arenaSkyShell } from "../world/arena.ts";
import { Kart, KART_COLORS, KART_PRESETS, type KartStats } from "../entities/kart.ts";
import { Pickups } from "../entities/pickups.ts";
import { Projectiles, type HitEvent } from "../entities/projectiles.ts";
import { Effects } from "../entities/effects.ts";
import { AiDriver, buildRacingLine } from "../ai/driver.ts";
import { ITEMS, rollItem, type ItemId } from "../combat/items.ts";
import { ChaseCamera } from "./camera.ts";
import { HealthBars } from "./healthbars.ts";
import type { AudioEngine } from "../core/audio.ts";

export type GameMode = "gp" | "quick" | "time" | "arena" | "split";

export interface SessionConfig {
  mode: GameMode;
  trackId: string;
  arenaId: string;
  laps: number;
  difficulty: Difficulty;
  /** Human players taking part (1 or 2). */
  players: 1 | 2;
  /** Kart preset id per human player. */
  kartIds: string[];
  gridSize: number;
  seed: number;
  quality: Quality;
  /** Camera impact shake toggle from the options. */
  cameraShake: boolean;
  /** Seconds of countdown before the lights go out. */
  countdown?: number;
}

export interface HudKart {
  id: number;
  name: string;
  color: number;
  isPlayer: boolean;
  playerIndex: number;
  position: number;
  lap: number;
  totalLaps: number;
  speedKmh: number;
  hp: number;
  maxHp: number;
  shield: number;
  item: ItemId | null;
  roulette: boolean;
  rouletteSpin: number;
  eliminated: boolean;
  finished: boolean;
  driftCharge: number;
  boosting: boolean;
  stunned: boolean;
  wrongWay: boolean;
  offRoad: boolean;
  bestLap: number;
  lastLap: number;
  hits: number;
  /** Seconds of damage flash left, used by the HUD vignette. */
  hitFlash: number;
}

export interface HudStanding {
  position: number;
  name: string;
  color: number;
  isPlayer: boolean;
  playerIndex: number;
  lap: number;
  totalLaps: number;
  hp: number;
  finished: boolean;
  time: number;
  bestLap: number;
  hits: number;
  eliminated: boolean;
}

export interface HudMinimap {
  points: { x: number; z: number }[];
  karts: { x: number; z: number; color: number; isPlayer: boolean; alive: boolean }[];
  arena: boolean;
  halfX: number;
  halfZ: number;
}

export interface HudState {
  phase: "countdown" | "racing" | "finished";
  countdown: number;
  raceTime: number;
  karts: HudKart[];
  standings: HudStanding[];
  message: string | null;
  messageTone: "neutral" | "good" | "bad" | "big";
  /** Metres behind the leader, one entry per local player. */
  gaps: number[];
  objective: string;
  minimap: HudMinimap;
  results: HudStanding[] | null;
}

const AI_NAMES = [
  "Rivet",
  "Cosmo",
  "Havoc",
  "Nitro",
  "Blitz",
  "Echo",
  "Vandal",
  "Juno",
  "Tank",
  "Switch",
  "Rook",
  "Dart",
];

function zeroInput(): RaceInput {
  return { throttle: 0, brake: 0, steer: 0, drift: false, useItem: false };
}

export class Session {
  readonly config: SessionConfig;
  readonly karts: Kart[] = [];
  readonly totalLaps: number;
  phase: "countdown" | "racing" | "finished" = "countdown";
  /** Wall-clock seconds since the session started, including the countdown. */
  time = 0;
  /** Seconds since the lights went out — used for lap and finish times. */
  raceTime = 0;
  countdown: number;

  /** Player 1 is holding look-back (the chase camera flips to the front). */
  lookBack = false;

  private view: View;
  private audio: AudioEngine;
  private theme: Theme;
  private track: Track | null = null;
  private arena: Arena | null = null;
  private env: Environment;
  private world: TrackWorld | null = null;
  private effects: Effects;
  private projectiles: Projectiles;
  private pickups: Pickups;
  private cameras: ChaseCamera[] = [];
  private healthBars: HealthBars;
  private rng: Rng;
  private params = new Map<number, VehicleParams>();
  /** Scratch object for per-kart params folded with condition. */
  private readonly liveParams: VehicleParams = { ...DEFAULT_PARAMS };
  private minimapPoints: { x: number; z: number }[] = [];
  private finishTimer = 4;
  private message: string | null = null;
  private messageTimer = 0;
  private messageTone: HudState["messageTone"] = "neutral";
  private countdownBeep = 99;
  private results: HudStanding[] | null = null;
  private playerList: Kart[] = [];

  constructor(view: View, config: SessionConfig, audio: AudioEngine) {
    this.view = view;
    this.config = config;
    this.audio = audio;
    this.rng = new Rng(config.seed || 1);
    this.totalLaps = config.laps;
    this.countdown = config.countdown ?? 3.6;

    const isArena = config.mode === "arena";
    const preset = QUALITY_PRESETS[config.quality];
    const shadows = preset.shadows;
    const detail = config.quality === "high" || config.quality === "ultra";

    if (isArena) {
      const def = getArenaDef(config.arenaId);
      this.theme = THEMES[def.theme];
      this.arena = new Arena(def, this.theme, detail);
      view.scene.add(this.arena.group);
      // Arenas need a sky and sun too; a small synthetic loop gives us bounds.
      this.env = new Environment(this.theme, buildTrack(arenaSkyShell(def.halfX, def.halfZ)), false, 512);
      view.scene.add(this.env.group);
    } else {
      const def = getTrackDef(config.trackId);
      this.theme = THEMES[def.theme];
      const track = buildTrack(def);
      this.track = track;
      this.env = new Environment(this.theme, track, shadows, preset.shadowMapSize);
      view.scene.add(this.env.group);
      this.world = buildTrackWorld(track, this.theme, shadows, detail);
      view.scene.add(this.world.group);
      const stride = Math.max(1, Math.floor(track.samples.length / 140));
      this.minimapPoints = track.samples.filter((_, i) => i % stride === 0).map((s) => ({ x: s.x, z: s.z }));
      if (this.minimapPoints.length > 0) {
        this.minimapPoints.push({ ...this.minimapPoints[0] });
      }
    }

    // Atmospheric depth. The theme has always carried fog data; now it's used.
    view.scene.fog = new THREE.FogExp2(this.theme.fog, this.theme.fogDensity);

    this.effects = new Effects(shadows);
    this.projectiles = new Projectiles(
      isArena ? () => 0 : (x, z) => (this.track ? this.track.sampleAt(this.track.nearest(x, z).s).y : 0),
      this.effects,
      shadows,
    );
    view.scene.add(this.effects.group);
    view.scene.add(this.projectiles.group);

    this.buildKarts();

    this.healthBars = new HealthBars(this.karts);
    view.scene.add(this.healthBars.group);

    this.pickups = new Pickups(isArena ? this.arena!.itemSpots : this.trackPickupSpots(), shadows);
    view.scene.add(this.pickups.group);

    view.setPlayers(config.players);
    view.setExposure(this.theme.exposure);
  }

  private trackPickupSpots(): { x: number; y: number; z: number }[] {
    const track = this.track as Track;
    const spots: { x: number; y: number; z: number }[] = [];
    for (const row of track.itemRows) {
      const sm = track.samples[row.index];
      for (const off of row.offsets) {
        spots.push({ x: sm.x + sm.nx * off, y: sm.y, z: sm.z + sm.nz * off });
      }
    }
    return spots;
  }

  private statsFor(presetId: string): KartStats {
    const preset = KART_PRESETS.find((p) => p.id === presetId) ?? KART_PRESETS[0];
    return { topSpeed: preset.topSpeed, accel: preset.accel, grip: preset.grip, weight: preset.weight };
  }

  private buildKarts(): void {
    const { players, gridSize, mode } = this.config;
    const isArena = mode === "arena";
    const aiCfgBase = DIFFICULTIES[this.config.difficulty];
    const line = this.track ? buildRacingLine(this.track) : null;
    const slots = this.track ? gridSlots(this.track, gridSize) : [];
    const playerSlotStart = Math.max(0, Math.floor(gridSize / 2) - (players - 1));

    let aiIndex = 0;
    for (let i = 0; i < gridSize; i++) {
      const isPlayer = i >= playerSlotStart && i < playerSlotStart + players;
      const playerIndex = isPlayer ? i - playerSlotStart : -1;
      const presetId = isPlayer
        ? this.config.kartIds[playerIndex] ?? "bolt"
        : KART_PRESETS[(i + aiIndex + 2) % KART_PRESETS.length].id;
      const colors = KART_COLORS[i % KART_COLORS.length];
      const kart = new Kart({
        id: i,
        name: isPlayer ? (playerIndex === 0 ? "You" : "Player 2") : AI_NAMES[aiIndex % AI_NAMES.length],
        color: colors.body,
        accent: colors.accent,
        stats: this.statsFor(presetId),
        isPlayer,
        playerIndex,
        isBot: !isPlayer,
        shadows: this.config.quality !== "low",
        number: i + 1,
      });
      if (!isPlayer) aiIndex++;

      this.params.set(i, {
        ...DEFAULT_PARAMS,
        maxSpeed: DEFAULT_PARAMS.maxSpeed * kart.stats.topSpeed,
        accel: DEFAULT_PARAMS.accel * kart.stats.accel,
        grip: DEFAULT_PARAMS.grip * kart.stats.grip,
        gripDrift: DEFAULT_PARAMS.gripDrift * kart.stats.grip,
      });

      this.placeOnGrid(kart, i, slots, isArena);

      if (!isPlayer) {
        kart.ai = new AiDriver(this.track, kart, this.rng, {
          skill: aiCfgBase.skill,
          speed: aiCfgBase.speed,
          aggression: aiCfgBase.aggression,
          patience: aiCfgBase.patience,
          rubberBand: aiCfgBase.rubberBand,
        }, line ?? new Float32Array(0));
      }

      this.karts.push(kart);
      this.view.scene.add(kart.group);
    }

    this.playerList = this.karts.filter((k) => k.isPlayer);

    for (let p = 0; p < Math.max(1, players); p++) {
      const kart = this.playerList[p] ?? this.karts[0];
      const cam = new ChaseCamera({ arena: isArena });
      cam.shakeEnabled = this.config.cameraShake;
      cam.reset(kart);
      this.cameras.push(cam);
    }

    if (this.track) updatePositions(this.karts.map((k) => k.racer));
    this.setMessage(isArena ? "FIGHT" : "GET READY", 1.6, "neutral");
  }

  private placeOnGrid(kart: Kart, index: number, slots: { s: number; lateral: number }[], isArena: boolean): void {
    if (isArena) {
      const spawn = this.arena!.spawns[index % this.arena!.spawns.length];
      kart.reset(spawn.x, spawn.z, spawn.heading, 0);
      return;
    }
    const track = this.track as Track;
    const slot = slots[index];
    const end = { x: 0, y: 0, z: 0 };
    track.pointAt(slot.s, slot.lateral, end);
    kart.reset(end.x, end.z, track.headingAt(slot.s), end.y);
    kart.racer.hint = track.sToIndex(slot.s);
    kart.racer.s = slot.s;
    kart.racer.prevS = slot.s;
    kart.racer.distance = slot.s;
    kart.racer.lap = Math.floor(slot.s / track.length) + 1;
  }

  private setMessage(text: string, seconds: number, tone: HudState["messageTone"] = "neutral"): void {
    this.message = text;
    this.messageTimer = seconds;
    this.messageTone = tone;
  }

  // -------------------------------------------------------------------------
  // Frame
  // -------------------------------------------------------------------------

  update(dt: number, inputs: RaceInput[]): HudState {
    const isArena = this.config.mode === "arena";
    const step = Math.min(dt, 1 / 30);
    this.time += step;
    if (this.phase === "racing") this.raceTime += step;

    if (this.phase === "countdown") {
      const before = Math.ceil(this.countdown);
      this.countdown -= step;
      const after = Math.ceil(this.countdown);
      if (after !== before && after >= 1 && after <= 3 && after < this.countdownBeep) {
        this.countdownBeep = after;
        this.audio.play("countdown");
        this.setMessage(String(after), 0.85, "big");
      }
      if (this.countdown <= 0) {
        this.phase = "racing";
        this.audio.play("go");
        this.setMessage("GO!", 1.2, "big");
        for (const k of this.karts) k.invuln = 1;
      }
    }
    const racing = this.phase === "racing";

    const ctx = {
      dt: step,
      karts: this.karts,
      projectiles: this.projectiles,
      leaderDistance: this.leaderDistance(),
      playerDistance: this.bestPlayerDistance(),
      totalLaps: this.totalLaps,
    };

    let humanSeen = 0;
    for (const kart of this.karts) {
      if (kart.eliminated) {
        this.audio.updateVoice(kart.id, { speed: 0, drifting: false, boosting: false, offroad: false, volume: 0, pan: 0 });
        continue;
      }
      let input: RaceInput;
      if (kart.isPlayer) {
        input = racing ? (inputs[humanSeen] ?? zeroInput()) : zeroInput();
        humanSeen++;
      } else if (kart.ai) {
        input = racing ? (isArena ? kart.ai.updateBattle(ctx) : kart.ai.updateRace(ctx)) : zeroInput();
      } else {
        input = zeroInput();
      }
      kart.brakeSignal = input.brake > 0.3;
      this.stepKart(kart, input, step, isArena, racing);
    }

    if (racing) {
      this.resolveKartCollisions();
      if (this.track) this.resolveTrackWalls();
      if (this.arena) this.resolveArena();
      this.projectiles.update(step, this.karts, (ev) => this.onHit(ev));
      this.tickRespawns(step);
      if (this.config.mode !== "time") {
        this.pickups.update(step, this.karts, (kart) => this.grantItem(kart));
      }
    }

    this.effects.update(step);
    if (this.world) this.world.update(step, this.time);
    if (this.cameras[0]) this.env.update(step, this.cameras[0].camera);

    for (const k of this.karts) {
      if (k.shield > 0) k.shield = Math.max(0, k.shield - step);
      if (k.invuln > 0) k.invuln = Math.max(0, k.invuln - step);
      k.sync(step, this.time);
    }

    for (let i = 0; i < this.cameras.length; i++) {
      const kart = this.playerList[i] ?? this.karts[0];
      if (kart) this.cameras[i].update(step, kart, { boost: kart.vehicle.boostTime > 0, lookBack: i === 0 && this.lookBack });
    }

    this.updateAudio();
    if (this.cameras[0]) this.healthBars.update(this.karts, this.phase !== "finished", this.cameras[0].camera);
    if (racing && !isArena) this.checkRaceEnd(step);
    if (racing && isArena) this.checkArenaEnd(step);

    if (this.messageTimer > 0) {
      this.messageTimer -= step;
      if (this.messageTimer <= 0) this.message = null;
    }
    return this.buildHud();
  }

  private grantItem(kart: Kart): void {
    if (kart.item) return;
    const id = rollItem(this.rng, kart.racer.position, this.karts.length);
    kart.giveItem(id);
    this.audio.play("pickup");
    if (kart.isPlayer) this.audio.play("roulette");
    this.effects.burst(kart.vehicle.x, kart.groundY + 1.2, kart.vehicle.z, {
      count: 14,
      color: ITEMS[id].color,
      speed: 6,
      size: 0.7,
      life: 0.5,
    });
  }

  /**
   * Handling folded with condition. On circuits a wrecked kart genuinely limps
   * — top speed, acceleration and grip fade as HP drops — so chip damage is a
   * real cost, not a number that only matters at zero. Arenas use base handling
   * because condition there already ends in elimination.
   */
  private kartParams(kart: Kart): VehicleParams {
    const base = this.params.get(kart.id)!;
    if (!this.track) return base;
    const hp = clamp(kart.hp / kart.maxHp, 0, 1);
    const p = this.liveParams;
    Object.assign(p, base);
    p.maxSpeed = base.maxSpeed * (0.82 + 0.18 * hp);
    p.accel = base.accel * (0.78 + 0.22 * hp);
    p.grip = base.grip * (0.86 + 0.14 * hp);
    p.gripDrift = base.gripDrift * (0.86 + 0.14 * hp);
    return p;
  }

  private stepKart(kart: Kart, input: RaceInput, dt: number, isArena: boolean, racing: boolean): void {
    const v = kart.vehicle;
    const params = this.kartParams(kart);
    let surface: Surface = "road";

    if (this.track) {
      const near = this.track.nearest(v.x, v.z, kart.racer.hint);
      kart.racer.hint = near.index;
      kart.racer.s = near.s;
      surface = near.onRoad ? near.surface : "offroad";
      kart.offRoad = !near.onRoad;
    }

    if (!racing) {
      stepVehicle(v, { throttle: 0, brake: 1, steer: 0, drift: false, useItem: false }, params, dt, "road");
      return;
    }

    if (this.boostPadUnder(kart)) {
      surface = "boost";
      if (v.boostTime < 0.4) kart.giveBoost(0.85, 1.15);
      if (Math.random() < 0.4) this.effects.spray(v.x, kart.groundY + 0.4, v.z, 0x7fe8ff, 1, 0.8);
    }

    const ev = stepVehicle(v, input, params, dt, surface);

    if (ev.hopped) this.effects.spray(v.x, kart.groundY + 0.2, v.z, 0xdad4c8, 5, 0.7);
    if (ev.boostStarted) {
      this.audio.play("boost");
      this.effects.burst(v.x, kart.groundY + 0.6, v.z, { count: 12, color: 0x7fe8ff, speed: 5, size: 0.9, life: 0.45, lift: 0.2 });
    }
    if (ev.landed) this.effects.spray(v.x, kart.groundY + 0.2, v.z, 0xd8d2c6, 8, 0.8);

    if (v.onGround && this.rampUnder(kart)) {
      v.vy = 9.5;
      v.airborne = true;
      v.onGround = false;
      this.effects.spray(v.x, kart.groundY + 0.3, v.z, 0xd8d2c6, 8, 0.9);
    }

    this.emitTyreFx(kart);

    // A wrecked kart trails smoke so its condition is readable from outside.
    if (this.track && kart.hp < kart.maxHp * 0.35 && Math.abs(v.speed) > 6 && Math.random() < 0.3) {
      this.effects.spray(v.x, kart.groundY + 0.9, v.z, 0x9a9a9a, 1, 1.3);
    }

    if (this.track) {
      const near = this.track.nearest(v.x, v.z, kart.racer.hint);
      kart.racer.hint = near.index;
      const sm = this.track.sampleAt(near.s);
      kart.groundY = sm.y;
      const d = this.track.spacing * 2;
      const ahead = this.track.sampleAt(near.s + d);
      const behind = this.track.sampleAt(near.s - d);
      const along = Math.cos(v.heading - Math.atan2(sm.dx, sm.dz));
      kart.surfacePitch = Math.atan2(ahead.y - behind.y, d * 2) * along;

      const events = updateProgress(kart.racer, near.s, this.track.length, this.raceTime, this.totalLaps);
      if (events.lapCompleted !== null && !kart.racer.finished) {
        this.audio.play("lap");
        if (kart.isPlayer) {
          this.setMessage(kart.racer.lap >= this.totalLaps ? "FINAL LAP" : `LAP ${kart.racer.lap}`, 1.4, "good");
        }
      }
      if (events.raceFinished) {
        if (kart.isPlayer) {
          this.audio.play("finish");
          this.setMessage(`FINISHED P${kart.racer.position}`, 2.6, "big");
        }
      }
      if (updateWrongWay(kart.racer, v.heading, Math.atan2(sm.dx, sm.dz), dt, Math.abs(v.speed)) && kart.isPlayer) {
        this.setMessage("WRONG WAY", 0.4, "bad");
      }

      if (Math.abs(near.lateral) > sm.width + 26) {
        kart.outTimer += dt;
        if (kart.outTimer > 2.5) this.respawnKart(kart);
      } else {
        kart.outTimer = 0;
      }
    } else {
      kart.groundY = 0;
      kart.surfacePitch = 0;
    }

    kart.steerVisual = input.steer;
    if (input.useItem && kart.item && !kart.rouletteActive) this.useItem(kart);
    void isArena;
  }

  private emitTyreFx(kart: Kart): void {
    const v = kart.vehicle;
    if (v.drifting && v.onGround && Math.abs(v.slip) > 3) {
      const bx = v.x - Math.sin(v.heading) * 1.1;
      const bz = v.z - Math.cos(v.heading) * 1.1;
      this.effects.spray(bx, kart.groundY + 0.25, bz, 0xe8e2d6, 2, 0.9);
      this.effects.skid(bx, kart.groundY, bz, v.heading, 1);
      this.effects.skid(
        bx + Math.cos(v.heading) * 0.95,
        kart.groundY,
        bz - Math.sin(v.heading) * 0.95,
        v.heading,
        1,
      );
    } else if (kart.offRoad && Math.abs(v.speed) > 12 && Math.random() < 0.5) {
      this.effects.spray(v.x, kart.groundY + 0.2, v.z, 0xbfae8f, 1, 0.8);
    }
  }

  private respawnKart(kart: Kart): void {
    kart.outTimer = 0;
    // Capture condition before reset() restores the kart to full health.
    const destroyed = kart.hp <= 0.01;
    const keepHp = kart.hp;
    if (this.track) {
      const near = this.track.nearest(kart.vehicle.x, kart.vehicle.z);
      const sm = this.track.sampleAt(near.s);
      kart.reset(sm.x, sm.z, Math.atan2(sm.dx, sm.dz), sm.y);
      kart.racer.hint = near.index;
      kart.racer.s = near.s;
      kart.racer.prevS = near.s;
    } else if (this.arena) {
      const spawn = this.arena.spawns[kart.id % this.arena.spawns.length];
      kart.reset(spawn.x, spawn.z, spawn.heading, 0);
    }
    // Wrecked karts come back badly hurt; out-of-bounds rescues keep their
    // existing damage instead of healing for free.
    kart.hp = destroyed ? kart.maxHp * 0.45 : Math.max(keepHp, kart.maxHp * 0.5);
    kart.invuln = 2;
    this.effects.burst(kart.vehicle.x, kart.groundY + 1, kart.vehicle.z, {
      count: 18,
      color: 0x8ad8ff,
      speed: 8,
      size: 1.1,
      life: 0.6,
    });
  }

  private tickRespawns(dt: number): void {
    for (const kart of this.karts) {
      if (kart.eliminated || kart.respawnTimer <= 0) continue;
      kart.respawnTimer -= dt;
      if (kart.respawnTimer <= 0) this.respawnKart(kart);
    }
  }

  // -------------------------------------------------------------------------
  // Collisions
  // -------------------------------------------------------------------------

  private resolveTrackWalls(): void {
    const track = this.track as Track;
    for (const kart of this.karts) {
      if (kart.eliminated) continue;
      const v = kart.vehicle;
      const near = track.nearest(v.x, v.z, kart.racer.hint);
      const limit = near.width + 1.4;
      if (Math.abs(near.lateral) <= limit) continue;
      const sm = track.sampleAt(near.s);
      const sign = Math.sign(near.lateral);
      const over = Math.abs(near.lateral) - limit;
      v.x -= sm.nx * sign * over;
      v.z -= sm.nz * sign * over;
      const out = v.vx * sm.nx * sign + v.vz * sm.nz * sign;
      if (out <= 0) continue;
      v.vx -= sm.nx * sign * out * 1.5;
      v.vz -= sm.nz * sign * out * 1.5;
      const scrub = clamp(out / 26, 0, 1);
      v.vx *= 1 - scrub * 0.35;
      v.vz *= 1 - scrub * 0.35;
      if (out > 12) {
        if (kart.isPlayer) this.cameras[kart.playerIndex]?.addShake(0.3);
        this.effects.burst(v.x, kart.groundY + 0.6, v.z, { count: 7, color: 0xffd08a, speed: 5, size: 0.7, life: 0.4 });
        if (out > 16) this.audio.play("bump");
      }
    }
  }

  private resolveArena(): void {
    for (const kart of this.karts) {
      if (kart.eliminated) continue;
      this.arena!.resolve(kart, (strength) => {
        if (kart.isPlayer) this.cameras[kart.playerIndex]?.addShake(strength * 0.6);
        if (strength > 0.15) {
          this.audio.play("bump");
          this.effects.burst(kart.vehicle.x, kart.groundY + 0.6, kart.vehicle.z, {
            count: 6,
            color: 0xffd08a,
            speed: 4,
            size: 0.6,
            life: 0.35,
          });
        }
      });
    }
  }

  private resolveKartCollisions(): void {
    const minDist = 3.0;
    for (let i = 0; i < this.karts.length; i++) {
      const a = this.karts[i];
      if (a.eliminated) continue;
      for (let j = i + 1; j < this.karts.length; j++) {
        const b = this.karts[j];
        if (b.eliminated) continue;
        const dx = b.vehicle.x - a.vehicle.x;
        const dz = b.vehicle.z - a.vehicle.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > minDist * minDist || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        const overlap = minDist - d;
        const wa = a.stats.weight;
        const wb = b.stats.weight;
        const total = wa + wb;
        a.vehicle.x -= nx * overlap * (wb / total);
        a.vehicle.z -= nz * overlap * (wb / total);
        b.vehicle.x += nx * overlap * (wa / total);
        b.vehicle.z += nz * overlap * (wa / total);

        const rel = (b.vehicle.vx - a.vehicle.vx) * nx + (b.vehicle.vz - a.vehicle.vz) * nz;
        if (rel >= 0) continue;
        const impulse = rel * 0.85;
        a.vehicle.vx += nx * impulse * (wb / total) * 2;
        a.vehicle.vz += nz * impulse * (wb / total) * 2;
        b.vehicle.vx -= nx * impulse * (wa / total) * 2;
        b.vehicle.vz -= nz * impulse * (wa / total) * 2;

        const closing = Math.abs(rel);
        if (closing <= 8) continue;
        const damage = clamp((closing - 8) * 0.9, 0, 22);
        const victim = a.stats.weight <= b.stats.weight ? a : b;
        const attacker = victim === a ? b : a;
        const res = victim.applyHit(damage, attacker.id, 0.35);
        if (res.destroyed) this.onDestroyed(victim, attacker);
        this.audio.play("bump");
        const mx = (a.vehicle.x + b.vehicle.x) / 2;
        const mz = (a.vehicle.z + b.vehicle.z) / 2;
        this.effects.burst(mx, a.groundY + 0.7, mz, { count: 10, color: 0xffc53d, speed: 7, size: 0.7, life: 0.4 });
        if (a.isPlayer) this.cameras[a.playerIndex]?.addShake(0.3);
        if (b.isPlayer) this.cameras[b.playerIndex]?.addShake(0.3);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Weapons
  // -------------------------------------------------------------------------

  /** A friendly blast — pure flavour, but it makes the kart feel alive. */
  horn(): void {
    this.audio.play("horn");
  }

  private useItem(kart: Kart): void {
    const id = kart.item;
    if (!id) return;
    const v = kart.vehicle;
    const y = kart.groundY + 0.7;
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    const def = ITEMS[id];
    const consume = (): void => {
      kart.item = null;
    };

    switch (id) {
      case "turbo":
        kart.giveBoost(1, def.duration);
        this.audio.play("boost");
        this.effects.burst(v.x, y, v.z, { count: 20, color: 0xffb066, speed: 9, size: 1.1, life: 0.5, lift: 0.2 });
        consume();
        break;
      case "shield":
        kart.shield = def.duration;
        kart.invuln = Math.max(kart.invuln, 0.2);
        this.audio.play("shield");
        consume();
        break;
      case "repair":
        kart.heal(45);
        this.audio.play("pickup");
        this.effects.burst(v.x, y, v.z, { count: 18, color: 0x5cf08a, speed: 6, size: 0.9, life: 0.6, lift: 0.8 });
        consume();
        break;
      case "pulse":
        this.projectiles.spawnPulse(kart.id, v.x, y - 0.4, v.z, 15);
        this.audio.play("shock");
        consume();
        break;
      case "shock":
        this.audio.play("shock");
        for (const other of this.karts) {
          if (other === kart || other.eliminated) continue;
          const res = other.applyHit(def.damage, kart.id, 0.9);
          if (res.destroyed) this.onDestroyed(other, kart);
          this.effects.burst(other.vehicle.x, other.groundY + 1, other.vehicle.z, {
            count: 12,
            color: 0xa06bff,
            speed: 8,
            size: 0.9,
            life: 0.5,
          });
        }
        consume();
        break;
      case "homing": {
        const target = this.targetAhead(kart);
        this.projectiles.spawn("homing", kart.id, v.x + fx * 2, y, v.z + fz * 2, v.heading, target?.id ?? -1);
        this.audio.play("fire");
        consume();
        break;
      }
      case "missile":
        this.projectiles.spawn("missile", kart.id, v.x + fx * 2, y, v.z + fz * 2, v.heading);
        this.audio.play("fire");
        consume();
        break;
      case "triple": {
        // A real fan of three, not three separate trigger pulls.
        for (let i = -1; i <= 1; i++) {
          this.projectiles.spawn("missile", kart.id, v.x + fx * 2, y, v.z + fz * 2, v.heading + i * 0.13);
        }
        this.audio.play("fire");
        consume();
        break;
      }
      case "mine":
        this.projectiles.spawn("mine", kart.id, v.x - fx * 2.6, kart.groundY, v.z - fz * 2.6, v.heading);
        this.audio.play("mineDrop");
        consume();
        break;
      case "oil":
        this.projectiles.spawn("oil", kart.id, v.x - fx * 3, kart.groundY, v.z - fz * 3, v.heading);
        this.audio.play("oil");
        consume();
        break;
      default:
        consume();
    }
  }

  private targetAhead(kart: Kart): Kart | null {
    let best: Kart | null = null;
    let bestScore = Infinity;
    const v = kart.vehicle;
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    const rx = Math.cos(v.heading);
    const rz = -Math.sin(v.heading);
    for (const other of this.karts) {
      if (other === kart || other.eliminated) continue;
      const dx = other.vehicle.x - v.x;
      const dz = other.vehicle.z - v.z;
      const ahead = dx * fx + dz * fz;
      if (ahead < 0) continue;
      const side = Math.abs(dx * rx + dz * rz);
      const score = ahead + side * 2.5;
      if (score < bestScore) {
        bestScore = score;
        best = other;
      }
    }
    return best;
  }

  private onHit(ev: HitEvent): void {
    const victim = this.karts[ev.victim];
    if (!victim || victim.eliminated) return;
    const attacker = this.karts[ev.owner] ?? null;
    const res = victim.applyHit(ev.damage, ev.owner, ev.spin);

    if (res.absorbed) {
      this.audio.play("shield");
      this.effects.burst(ev.x, ev.y, ev.z, { count: 16, color: 0x8ad8ff, speed: 9, size: 0.9, life: 0.5 });
      if (victim.isPlayer) this.cameras[victim.playerIndex]?.addShake(0.3);
      return;
    }

    this.effects.explosion(ev.x, ev.y, ev.z);
    this.audio.play(ev.kind === "mine" || ev.kind === "pulse" ? "explode" : "hit");
    if (victim.isPlayer) this.cameras[victim.playerIndex]?.addShake(0.7);
    if (attacker) attacker.score += 1;
    if (ev.damage <= 0) this.audio.play("spinout");

    if (res.destroyed) this.onDestroyed(victim, attacker);
  }

  private onDestroyed(victim: Kart, attacker: Kart | null): void {
    if (attacker) attacker.score += 3;
    this.audio.play("spinout");
    this.effects.explosion(victim.vehicle.x, victim.groundY + 0.8, victim.vehicle.z);
    if (victim.isPlayer) this.cameras[victim.playerIndex]?.addShake(1.1);

    if (this.config.mode === "arena") {
      victim.eliminated = true;
      victim.group.visible = false;
      if (victim.isPlayer) this.setMessage("KART DOWN", 2.2, "bad");
      else if (attacker?.isPlayer) this.setMessage("TAKEDOWN!", 1.6, "big");
    } else {
      // Circuits: destruction costs a long recovery and you come back hurt.
      victim.vehicle.stun = Math.max(victim.vehicle.stun, 2.6);
      victim.respawnTimer = 4.2;
      if (victim.isPlayer) this.setMessage("SMASHED — RECOVERING", 2.2, "bad");
    }
  }

  private checkRaceEnd(dt: number): void {
    const humans = this.playerList;
    if (humans.length === 0) return;
    if (!humans.every((k) => k.racer.finished || k.eliminated)) return;
    this.finishTimer -= dt;
    if (this.finishTimer <= 0) this.finishRace();
  }

  private checkArenaEnd(dt: number): void {
    const alive = this.karts.filter((k) => !k.eliminated);
    if (alive.length > 1) return;
    this.finishTimer -= dt;
    if (this.finishTimer <= 0) this.finishRace();
  }

  private finishRace(): void {
    if (this.phase === "finished") return;
    this.phase = "finished";
    this.audio.play("finish");
    this.setMessage("FINISH", 3, "big");
    this.results = this.buildStandings();
  }

  private leaderDistance(): number {
    let best = 0;
    for (const k of this.karts) best = Math.max(best, k.racer.distance);
    return best;
  }

  private bestPlayerDistance(): number {
    let best = 0;
    for (const k of this.karts) if (k.isPlayer) best = Math.max(best, k.racer.distance);
    return best;
  }

  private updateAudio(): void {
    const cams = this.cameras.map((c) => c.camera);
    for (const kart of this.karts) {
      if (kart.eliminated) {
        this.audio.updateVoice(kart.id, { speed: 0, drifting: false, boosting: false, offroad: false, volume: 0, pan: 0 });
        continue;
      }
      this.audio.ensureVoice(kart.id);
      const v = kart.vehicle;
      let volume = 1;
      let pan = 0;
      let nearest = Infinity;
      for (const cam of cams) {
        const d = Math.hypot(cam.position.x - v.x, cam.position.z - v.z);
        if (d < nearest) nearest = d;
      }
      if (!kart.isPlayer) volume = clamp(1 - nearest / 55, 0, 1) * 0.85;
      if (cams[0]) {
        const cam = cams[0];
        const rx = Math.cos(cam.rotation.y);
        const rz = -Math.sin(cam.rotation.y);
        const dx = v.x - cam.position.x;
        const dz = v.z - cam.position.z;
        pan = clamp((dx * rx + dz * rz) / 24, -1, 1);
      }
      if (volume <= 0.01) {
        this.audio.updateVoice(kart.id, { speed: 0, drifting: false, boosting: false, offroad: false, volume: 0, pan });
        continue;
      }
      this.audio.updateVoice(kart.id, {
        speed: clamp(Math.abs(v.speed) / 46, 0, 1.2),
        drifting: v.drifting,
        boosting: v.boostTime > 0,
        offroad: kart.offRoad,
        volume,
        pan,
      });
    }
  }

  // -------------------------------------------------------------------------
  // World helpers
  // -------------------------------------------------------------------------

  private boostPadUnder(kart: Kart): boolean {
    if (!this.track) return false;
    for (const pad of this.track.boostPads) {
      if (this.inArea(kart, pad.x, pad.z, pad.heading, pad.width, pad.length)) return true;
    }
    return false;
  }

  private rampUnder(kart: Kart): boolean {
    if (!this.track) return false;
    for (const ramp of this.track.ramps) {
      if (this.inArea(kart, ramp.x, ramp.z, ramp.heading, ramp.width, ramp.length * 0.5)) return true;
    }
    return false;
  }

  private inArea(kart: Kart, cx: number, cz: number, heading: number, width: number, length: number): boolean {
    const v = kart.vehicle;
    const dx = v.x - cx;
    const dz = v.z - cz;
    const c = Math.cos(-heading);
    const s = Math.sin(-heading);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    return Math.abs(lx) < width * 0.5 && Math.abs(lz) < length * 0.5;
  }

  // -------------------------------------------------------------------------
  // HUD
  // -------------------------------------------------------------------------

  private hudKart(k: Kart): HudKart {
    const v = k.vehicle;
    return {
      id: k.id,
      name: k.name,
      color: k.color,
      isPlayer: k.isPlayer,
      playerIndex: k.playerIndex,
      position: k.racer.position,
      lap: k.racer.lap,
      totalLaps: this.totalLaps,
      speedKmh: Math.abs(v.speed) * 3.6,
      hp: k.hp,
      maxHp: k.maxHp,
      shield: k.shield,
      item: k.item,
      roulette: k.rouletteActive,
      rouletteSpin: k.rouletteSpin,
      eliminated: k.eliminated,
      finished: k.racer.finished,
      driftCharge: v.driftCharge,
      boosting: v.boostTime > 0,
      stunned: v.stun > 0,
      wrongWay: k.racer.wrongWay,
      offRoad: k.offRoad,
      bestLap: k.racer.bestLap,
      lastLap: k.racer.lapTimes.length > 0 ? k.racer.lapTimes[k.racer.lapTimes.length - 1] : Infinity,
      hits: k.score,
      hitFlash: k.hitFlash,
    };
  }

  private buildStandings(): HudStanding[] {
    return this.karts.map((k) => ({
      position: k.racer.position,
      name: k.name,
      color: k.color,
      isPlayer: k.isPlayer,
      playerIndex: k.playerIndex,
      lap: k.racer.lap,
      totalLaps: this.totalLaps,
      hp: k.hp,
      finished: k.racer.finished,
      time: k.racer.finishTime,
      bestLap: k.racer.bestLap,
      hits: k.score,
      eliminated: k.eliminated,
    }));
  }

  private buildHud(): HudState {
    const arena = this.config.mode === "arena";
    if (this.track) updatePositions(this.karts.map((k) => k.racer));
    const standings = this.buildStandings();
    if (arena) {
      standings.sort((a, b) => {
        if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
        return b.hits - a.hits;
      });
      standings.forEach((s, i) => (s.position = i + 1));
    } else {
      standings.sort((a, b) => a.position - b.position);
    }

    const gaps = this.playerList.map((p) => {
      if (!p || !this.track || this.results || p.racer.position === 1) return 0;
      return Math.max(0, this.leaderDistance() - p.racer.distance);
    });

    return {
      phase: this.phase,
      countdown: Math.max(0, this.countdown),
      raceTime: this.raceTime,
      karts: this.karts.map((k) => this.hudKart(k)),
      standings,
      message: this.message,
      messageTone: this.messageTone,
      gaps,
      objective: this.objective(),
      minimap: {
        points: this.minimapPoints,
        karts: this.karts.map((k) => ({
          x: k.vehicle.x,
          z: k.vehicle.z,
          color: k.color,
          isPlayer: k.isPlayer,
          alive: !k.eliminated,
        })),
        arena,
        halfX: this.arena?.halfX ?? 0,
        halfZ: this.arena?.halfZ ?? 0,
      },
      results: this.results,
    };
  }

  private objective(): string {
    switch (this.config.mode) {
      case "arena":
        return "Last kart running wins";
      case "time":
        return "Beat your best lap";
      case "gp":
        return "Grand Prix";
      case "split":
        return "Two-player race";
      default:
        return `${this.totalLaps} laps — win the race`;
    }
  }

  /** Human-controlled karts, in player order. */
  get playerKarts(): Kart[] {
    return this.playerList;
  }

  /** Camera impact shake toggle, applied live from the options. */
  setCameraShake(on: boolean): void {
    for (const cam of this.cameras) cam.shakeEnabled = on;
  }

  /** Cameras to render this session's split-screen viewports. */
  get renderCameras(): PerspectiveCamera[] {
    return this.cameras.map((c) => c.camera);
  }

  /** Reset for another run without rebuilding meshes. */
  restart(): void {
    const isArena = this.config.mode === "arena";
    this.phase = "countdown";
    this.countdown = this.config.countdown ?? 3.6;
    this.countdownBeep = 99;
    this.time = 0;
    this.raceTime = 0;
    this.finishTimer = 4;
    this.results = null;
    this.message = null;
    this.messageTimer = 0;
    this.projectiles.clear();
    this.effects.clear();
    this.pickups.reset();
    this.rng = new Rng(this.config.seed || 1);

    const slots = this.track ? gridSlots(this.track, this.karts.length) : [];
    for (const kart of this.karts) {
      kart.score = 0;
      kart.racer.lapTimes = [];
      kart.racer.bestLap = Infinity;
      kart.racer.finished = false;
      kart.racer.finishTime = 0;
      kart.racer.wrongWay = false;
      kart.racer.wrongWayTimer = 0;
      this.placeOnGrid(kart, kart.id, slots, isArena);
    }
    for (let i = 0; i < this.cameras.length; i++) {
      const kart = this.playerList[i] ?? this.karts[0];
      if (kart) this.cameras[i].reset(kart);
    }
    this.setMessage(isArena ? "FIGHT" : "GET READY", 1.6, "neutral");
  }

  dispose(): void {
    for (const kart of this.karts) {
      this.view.scene.remove(kart.group);
      kart.dispose();
      this.audio.releaseVoice(kart.id);
    }
    this.karts.length = 0;
    this.playerList.length = 0;
    this.pickups.dispose();
    this.view.scene.remove(this.pickups.group);
    this.projectiles.dispose();
    this.view.scene.remove(this.projectiles.group);
    this.effects.dispose();
    this.view.scene.remove(this.effects.group);
    this.healthBars.dispose();
    this.view.scene.remove(this.healthBars.group);
    if (this.world) {
      this.view.scene.remove(this.world.group);
      this.world.dispose();
    }
    if (this.arena) {
      this.view.scene.remove(this.arena.group);
      this.arena.dispose();
    }
    this.view.scene.remove(this.env.group);
    this.env.dispose();
  }
}
