/**
 * Smash Kart entry point.
 *
 * Boots the renderer and shows a live showroom of the selected circuit while the
 * front-end loads. The full game session takes over the same View once a mode is
 * chosen from the menu.
 */

import "./ui/style.css";
import * as THREE from "three";

import { View, QUALITY_PRESETS } from "./render/renderer.ts";
import { buildTrack } from "./sim/track.ts";
import { getTrackDef, THEMES } from "./sim/tracks.ts";
import { Environment } from "./world/environment.ts";
import { buildTrackWorld } from "./world/track.ts";

// Collect runtime errors so automated checks can assert on a clean console.
declare global {
  interface Window {
    __kartErrors: string[];
  }
}
window.__kartErrors = [];
window.addEventListener("error", (e) => window.__kartErrors.push(`${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener("unhandledrejection", (e) => window.__kartErrors.push(`unhandled rejection: ${String(e.reason)}`));

const canvas = document.getElementById("game") as HTMLCanvasElement | null;
if (!canvas) throw new Error("Missing #game canvas");

const view = new View(canvas, QUALITY_PRESETS.high);
view.resize(window.innerWidth, window.innerHeight);

const bootTrackId = new URLSearchParams(location.search).get("track") ?? "sunset-bay";
const def = getTrackDef(bootTrackId);
const theme = THEMES[def.theme];
const track = buildTrack(def);

const env = new Environment(theme, track, true, 2048);
view.scene.add(env.group);
const world = buildTrackWorld(track, theme, true, true);
view.scene.add(world.group);
view.setExposure(theme.exposure);

const camera = new THREE.PerspectiveCamera(56, 1, 0.6, 9000);
const focus = new THREE.Vector3(
  track.samples[0].x,
  track.samples[0].y + 2,
  track.samples[0].z,
);

const clock = new THREE.Clock();

function frame(): void {
  const dt = Math.min(clock.getDelta(), 1 / 20);
  const elapsed = clock.elapsedTime;

  const angle = elapsed * 0.16;
  const radius = 78;
  camera.position.set(
    focus.x + Math.cos(angle) * radius,
    focus.y + 34 + Math.sin(elapsed * 0.35) * 8,
    focus.z + Math.sin(angle) * radius,
  );
  camera.lookAt(focus);

  env.update(dt, camera);
  world.update(dt, elapsed);
  view.render([camera]);
}

view.renderer.setAnimationLoop(frame);

window.addEventListener("resize", () => {
  view.resize(window.innerWidth, window.innerHeight);
});

// Dismiss the loading overlay once the first frame is on screen.
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    const loading = document.getElementById("loading");
    loading?.classList.remove("is-open");
  });
});
