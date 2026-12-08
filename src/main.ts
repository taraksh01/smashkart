/**
 * Smash Kart entry point: capture runtime errors for automated checks, then
 * hand the canvas to the game shell.
 */

import "./ui/style.css";
import { Game } from "./game/game.ts";

// Collect runtime errors so automated checks can assert on a clean console.
declare global {
  interface Window {
    __kartErrors: string[];
  }
}
window.__kartErrors = [];
window.addEventListener("error", (e) => window.__kartErrors.push(`${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener("unhandledrejection", (e) => window.__kartErrors.push(`unhandled rejection: ${String(e.reason)}`));

const canvas = document.getElementById("game");
if (!(canvas instanceof HTMLCanvasElement)) throw new Error("Missing #game canvas");

new Game(canvas);