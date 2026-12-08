/**
 * Live 3D backdrop for the front end: a slow orbit around the selected circuit
 * or arena. Rebuilt only when the player picks something different.
 */

import * as THREE from "three";
import type { View } from "../render/renderer.ts";
import { buildTrack, type TrackDef } from "../sim/track.ts";
import { getArenaDef, getTrackDef, THEMES } from "../sim/tracks.ts";
import { Environment } from "../world/environment.ts";
import { buildTrackWorld, type TrackWorld } from "../world/track.ts";
import { Arena } from "../world/arena.ts";
import type { GameMode } from "./session.ts";

export interface PreviewSelection {
  trackId: string;
  arenaId: string;
  mode: GameMode;
}

export class Showroom {
  private view: View;
  private group = new THREE.Group();
  private env: Environment | null = null;
  private world: TrackWorld | null = null;
  private arena: Arena | null = null;
  private camera = new THREE.PerspectiveCamera(52, 1, 0.5, 9000);
  private focus = new THREE.Vector3();
  private key = "";
  private time = 0;
  private ready = false;

  constructor(view: View) {
    this.view = view;
    view.scene.add(this.group);
  }

  /** Rebuild only when the selection actually changed. */
  load(sel: PreviewSelection): void {
    const key = `${sel.mode}:${sel.mode === "arena" ? sel.arenaId : sel.trackId}`;
    if (key === this.key) return;
    this.key = key;
    this.clear();
    this.time = 0;

    if (sel.mode === "arena") {
      const def = getArenaDef(sel.arenaId);
      const theme = THEMES[def.theme];
      this.arena = new Arena(def, theme, true);
      this.group.add(this.arena.group);
      this.env = new Environment(theme, buildTrack(shellFor(def.halfX, def.halfZ)), false, 512);
      this.group.add(this.env.group);
      this.focus.set(0, 2, 0);
      this.view.setExposure(theme.exposure);
    } else {
      const def = getTrackDef(sel.trackId);
      const theme = THEMES[def.theme];
      const track = buildTrack(def);
      this.env = new Environment(theme, track, true, 2048);
      this.group.add(this.env.group);
      this.world = buildTrackWorld(track, theme, true, true);
      this.group.add(this.world.group);
      const start = track.samples[0];
      this.focus.set(start.x, start.y + 2.5, start.z);
      this.view.setExposure(theme.exposure);
    }
    this.ready = true;
  }

  update(dt: number): void {
    if (!this.ready) return;
    this.time += dt;
    const angle = this.time * 0.11;
    const radius = this.arena ? 96 : 86;
    const cam = this.camera;
    cam.position.set(
      this.focus.x + Math.cos(angle) * radius,
      this.focus.y + 30 + Math.sin(this.time * 0.23) * 9,
      this.focus.z + Math.sin(angle) * radius,
    );
    cam.lookAt(this.focus.x, this.focus.y + 1, this.focus.z);
    this.env?.update(dt, cam);
    this.world?.update(dt, this.time);
  }

  render(): void {
    if (!this.ready) return;
    this.view.render([this.camera]);
  }

  private clear(): void {
    if (this.world) {
      this.group.remove(this.world.group);
      this.world.dispose();
      this.world = null;
    }
    if (this.arena) {
      this.group.remove(this.arena.group);
      this.arena.dispose();
      this.arena = null;
    }
    if (this.env) {
      this.group.remove(this.env.group);
      this.env.dispose();
      this.env = null;
    }
    this.ready = false;
  }

  dispose(): void {
    this.clear();
    this.view.scene.remove(this.group);
  }
}

function shellFor(halfX: number, halfZ: number): TrackDef {
  const base = getTrackDef("sunset-bay");
  return {
    ...base,
    id: "showroom-shell",
    width: 40,
    shape: {
      ...base.shape,
      rx: halfX * 1.3,
      rz: halfZ * 1.3,
      points: 10,
      harmonics: [{ k: 2, a: 0.05, phase: 0 }],
      elevation: [],
      yScale: 0,
    },
  };
}
