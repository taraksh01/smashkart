/**
 * Keyboard and gamepad input for up to two local players, normalised into the
 * simulation's controller-agnostic RaceInput shape.
 */

import { clamp, type RaceInput } from "../sim/types.ts";

export interface FrameInput {
  players: RaceInput[];
  pause: boolean;
  mute: boolean;
  restart: boolean;
  /** Player 1 holding the look-back control. */
  lookBack: boolean;
  /** Player 1 pressed the horn. */
  horn: boolean;
}

type Action = "up" | "down" | "left" | "right" | "drift" | "item";

const P1_KEYS: Record<string, Action> = {
  KeyW: "up",
  KeyS: "down",
  KeyA: "left",
  KeyD: "right",
  ShiftLeft: "drift",
  ShiftRight: "drift",
  Space: "item",
};

const P2_KEYS: Record<string, Action> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Slash: "drift",
  Period: "item",
};

const DEADZONE = 0.16;
const STEER_RATE = 7.5;

/** In solo play, treat the P2 arrow keys as a second binding for Player 1. */
const SOLO_KEYS: Record<string, Action> = { ...P1_KEYS, ...P2_KEYS };

function deadzone(v: number): number {
  if (Math.abs(v) < DEADZONE) return 0;
  const sign = Math.sign(v);
  return sign * clamp((Math.abs(v) - DEADZONE) / (1 - DEADZONE), 0, 1);
}

export class InputManager {
  private held = new Set<string>();
  private pressed = new Set<string>();
  private steerSmooth = [0, 0];
  private prevItem = [false, false];
  private listeners: { target: EventTarget; type: string; fn: EventListener }[] = [];
  private enabled = true;

  constructor(target: Window = window) {
    const onKeyDown = ((e: KeyboardEvent) => {
      if (e.repeat) return;
      // Space would otherwise scroll the page / re-trigger buttons.
      if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
      this.held.add(e.code);
      this.pressed.add(e.code);
    }) as EventListener;
    const onKeyUp = ((e: KeyboardEvent) => {
      this.held.delete(e.code);
    }) as EventListener;
    const onBlur = (() => {
      this.held.clear();
    }) as EventListener;

    target.addEventListener("keydown", onKeyDown);
    target.addEventListener("keyup", onKeyUp);
    target.addEventListener("blur", onBlur);
    this.listeners.push(
      { target, type: "keydown", fn: onKeyDown },
      { target, type: "keyup", fn: onKeyUp },
      { target, type: "blur", fn: onBlur },
    );
  }

  setEnabled(value: boolean): void {
    this.enabled = value;
    if (!value) {
      this.held.clear();
      this.pressed.clear();
    }
  }

  private isDown(code: string): boolean {
    return this.enabled && this.held.has(code);
  }

  private wasPressed(code: string): boolean {
    return this.enabled && this.pressed.has(code);
  }

  private readPlayer(
    index: number,
    keys: Record<string, Action>,
    pad: Gamepad | null,
    dt: number,
  ): RaceInput {
    let throttle = 0;
    let brake = 0;
    let steer = 0;
    let drift = false;
    let item = false;

    for (const [code, action] of Object.entries(keys)) {
      const down = this.isDown(code);
      switch (action) {
        case "up":
          if (down) throttle = 1;
          break;
        case "down":
          if (down) brake = 1;
          break;
        // Screen-space steering: the chase cam looks along +forward, which puts
        // world +X on the left of the screen. So "right" maps to negative yaw.
        case "left":
          if (down) steer += 1;
          break;
        case "right":
          if (down) steer -= 1;
          break;
        case "drift":
          if (down) drift = true;
          break;
        case "item":
          if (this.wasPressed(code)) item = true;
          break;
      }
    }

    if (pad) {
      const ax = deadzone(pad.axes[0] ?? 0);
      if (ax !== 0) steer -= ax;
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      if (rt > 0.05) throttle = Math.max(throttle, rt);
      if (lt > 0.05) brake = Math.max(brake, lt);
      if (pad.buttons[0]?.pressed) throttle = Math.max(throttle, 1);
      if (pad.buttons[1]?.pressed) brake = Math.max(brake, 1);
      if (pad.buttons[2]?.pressed) drift = true;
      if (pad.buttons[3]?.pressed) item = true;
    }

    steer = clamp(steer, -1, 1);
    // Digital keys snap to full lock; ease it so the kart doesn't twitch.
    const target = clamp(steer, -1, 1);
    const rate = STEER_RATE * dt;
    this.steerSmooth[index] += clamp(target - this.steerSmooth[index], -rate, rate);
    if (Math.abs(this.steerSmooth[index]) < 0.002) this.steerSmooth[index] = 0;

    const itemEdge = item && !this.prevItem[index];
    this.prevItem[index] = item;

    return {
      throttle,
      brake,
      steer: this.steerSmooth[index],
      drift,
      useItem: itemEdge,
    };
  }

  /** Sample the current frame. Call once per rendered frame, before stepping. */
  poll(dt: number, playerCount: number): FrameInput {
    const pads = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
    const padFor = (i: number): Gamepad | null => pads[i] ?? null;

    const players: RaceInput[] = [];
    for (let i = 0; i < Math.max(1, playerCount); i++) {
      if (i >= playerCount) break;
      const keymap = i === 0 ? (playerCount === 1 ? SOLO_KEYS : P1_KEYS) : P2_KEYS;
      players.push(this.readPlayer(i, keymap, padFor(i), dt));
    }

    const frame: FrameInput = {
      players,
      pause: this.wasPressed("Escape") || pads.some((p) => p?.buttons[9]?.pressed),
      mute: this.wasPressed("KeyM"),
      restart: this.wasPressed("KeyR"),
      lookBack: this.isDown("KeyQ"),
      horn: this.wasPressed("KeyE"),
    };

    this.pressed.clear();
    return frame;
  }

  dispose(): void {
    for (const l of this.listeners) l.target.removeEventListener(l.type, l.fn);
    this.listeners = [];
  }
}
