/**
 * Weapon definitions, position-weighted item roulette, and HUD icon painting.
 * Pure module apart from the canvas icon drawing.
 */

import type { Rng } from "../sim/rng.ts";

export type ItemId =
  | "turbo"
  | "homing"
  | "missile"
  | "triple"
  | "mine"
  | "shield"
  | "shock"
  | "oil"
  | "repair"
  | "pulse";

/** How an item is released. */
export type ItemUse = "self" | "forward" | "drop";

export interface ItemDef {
  id: ItemId;
  name: string;
  blurb: string;
  use: ItemUse;
  color: number;
  /** Condition damage dealt to a rival. */
  damage: number;
  /** How long the effect lasts, in seconds. */
  duration: number;
  weight: (t: number) => number;
}

export const ITEMS: Record<ItemId, ItemDef> = {
  turbo: {
    id: "turbo",
    name: "Nitro",
    blurb: "A hard shove of boost. Perfect for a getaway.",
    use: "self",
    color: 0xff8a3d,
    damage: 0,
    duration: 1.9,
    weight: (t) => 0.35 + t * 1.15,
  },
  homing: {
    id: "homing",
    name: "Tracker",
    blurb: "Locks onto the kart ahead and chases it down.",
    use: "forward",
    color: 0xff4d3d,
    damage: 30,
    duration: 0,
    weight: (t) => 0.15 + t * 1.45,
  },
  missile: {
    id: "missile",
    name: "Bolt",
    blurb: "Fires straight ahead. Aim it yourself.",
    use: "forward",
    color: 0x2fd8bb,
    damage: 38,
    duration: 0,
    weight: () => 1.0,
  },
  triple: {
    id: "triple",
    name: "Triple Bolt",
    blurb: "Loose a three-shot spread downrange — hard to dodge in a pack.",
    use: "forward",
    color: 0x3da5ff,
    damage: 38,
    duration: 0,
    weight: (t) => 0.15 + t * 1.0,
  },
  mine: {
    id: "mine",
    name: "Mine",
    blurb: "Drops behind you and waits for someone to arrive.",
    use: "drop",
    color: 0xd7ff3d,
    damage: 40,
    duration: 0,
    weight: (t) => 1.15 - t * 0.65,
  },
  shield: {
    id: "shield",
    name: "Barrier",
    blurb: "Absorbs the next hit and bounces it away.",
    use: "self",
    color: 0x8ad8ff,
    damage: 0,
    duration: 7,
    weight: (t) => 0.85 - t * 0.35,
  },
  shock: {
    id: "shock",
    name: "Blackout",
    blurb: "Cuts power to every rival and drains their condition.",
    use: "self",
    color: 0xa06bff,
    damage: 18,
    duration: 0,
    weight: (t) => 0.05 + t * 1.15,
  },
  oil: {
    id: "oil",
    name: "Slick",
    blurb: "A patch of oil that sends rivals spinning.",
    use: "drop",
    color: 0x4a3f5c,
    damage: 0,
    duration: 0,
    weight: (t) => 0.75 - t * 0.2,
  },
  repair: {
    id: "repair",
    name: "Patch Kit",
    blurb: "Restores your kart's condition.",
    use: "self",
    color: 0x5cf08a,
    damage: 0,
    duration: 0,
    weight: (t) => 0.25 + t * 0.85,
  },
  pulse: {
    id: "pulse",
    name: "Shockwave",
    blurb: "A ring of force that shoves and dents anyone close.",
    use: "self",
    color: 0xffc53d,
    damage: 46,
    duration: 0,
    weight: () => 0.55,
  },
};

export const ITEM_ORDER: ItemId[] = [
  "turbo",
  "homing",
  "missile",
  "triple",
  "mine",
  "shield",
  "shock",
  "oil",
  "repair",
  "pulse",
];

/**
 * Roll an item. `position` is 1-based from the front; `t` runs 0 (leading) to
 * 1 (last), which is what makes the back of the field fight its way forward.
 */
export function rollItem(rng: Rng, position: number, total: number): ItemId {
  const t = total <= 1 ? 0.5 : Math.min(1, Math.max(0, (position - 1) / (total - 1)));
  const weights = ITEM_ORDER.map((id) => Math.max(0, ITEMS[id].weight(t)));
  return rng.weighted(ITEM_ORDER, weights);
}

// ---------------------------------------------------------------------------
// HUD icons — drawn into the item slot canvas
// ---------------------------------------------------------------------------

export function drawItemIcon(
  ctx: CanvasRenderingContext2D,
  id: ItemId,
  size: number,
  spin = 0,
): void {
  const def = ITEMS[id];
  const c = size / 2;
  ctx.save();
  ctx.clearRect(0, 0, size, size);
  ctx.translate(c, c);

  // Backing disc.
  const grad = ctx.createRadialGradient(0, -size * 0.1, size * 0.05, 0, 0, size * 0.5);
  grad.addColorStop(0, "rgba(255,255,255,0.22)");
  grad.addColorStop(1, "rgba(6,10,14,0.85)");
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.46, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = size * 0.045;
  ctx.strokeStyle = hex(def.color, 0.95);
  ctx.stroke();

  ctx.strokeStyle = hex(def.color);
  ctx.fillStyle = hex(def.color);
  ctx.lineWidth = size * 0.07;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const s = size * 0.5;
  ctx.rotate(spin);

  switch (id) {
    case "turbo": {
      // Lightning bolt.
      ctx.beginPath();
      ctx.moveTo(-s * 0.16, -s * 0.62);
      ctx.lineTo(s * 0.3, -s * 0.06);
      ctx.lineTo(s * 0.02, -s * 0.06);
      ctx.lineTo(s * 0.2, s * 0.62);
      ctx.lineTo(-s * 0.32, s * 0.02);
      ctx.lineTo(-s * 0.04, s * 0.02);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "homing":
    case "missile": {
      // Shell body + nose.
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 0.46, s * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hex(0xffffff, 0.85);
      ctx.beginPath();
      ctx.ellipse(-s * 0.28, -s * 0.05, s * 0.1, s * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      if (id === "homing") {
        ctx.strokeStyle = hex(0xffffff, 0.9);
        ctx.lineWidth = size * 0.035;
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.72);
        ctx.lineTo(0, -s * 0.5);
        ctx.moveTo(0, s * 0.5);
        ctx.lineTo(0, s * 0.72);
        ctx.moveTo(-s * 0.72, 0);
        ctx.lineTo(-s * 0.5, 0);
        ctx.moveTo(s * 0.5, 0);
        ctx.lineTo(s * 0.72, 0);
        ctx.stroke();
      }
      break;
    }
    case "triple": {
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.ellipse(i * s * 0.28, -i * s * 0.16, s * 0.19, s * 0.27, -i * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "mine": {
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.3, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * s * 0.3, Math.sin(a) * s * 0.3);
        ctx.lineTo(Math.cos(a) * s * 0.62, Math.sin(a) * s * 0.62);
        ctx.stroke();
      }
      ctx.fillStyle = hex(0xff4d3d);
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.12, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "shield": {
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.62);
      ctx.lineTo(s * 0.5, -s * 0.36);
      ctx.lineTo(s * 0.42, s * 0.24);
      ctx.lineTo(0, s * 0.66);
      ctx.lineTo(-s * 0.42, s * 0.24);
      ctx.lineTo(-s * 0.5, -s * 0.36);
      ctx.closePath();
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
      break;
    }
    case "shock": {
      ctx.beginPath();
      ctx.moveTo(-s * 0.18, -s * 0.66);
      ctx.lineTo(s * 0.24, -s * 0.12);
      ctx.lineTo(-s * 0.02, -s * 0.12);
      ctx.lineTo(s * 0.22, s * 0.66);
      ctx.lineTo(-s * 0.3, s * 0.04);
      ctx.lineTo(-s * 0.04, s * 0.04);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = hex(0xffffff, 0.8);
      ctx.lineWidth = size * 0.03;
      ctx.stroke();
      break;
    }
    case "oil": {
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.62);
      ctx.bezierCurveTo(s * 0.5, -s * 0.02, s * 0.42, s * 0.6, 0, s * 0.6);
      ctx.bezierCurveTo(-s * 0.42, s * 0.6, -s * 0.5, -s * 0.02, 0, -s * 0.62);
      ctx.fill();
      break;
    }
    case "repair": {
      ctx.lineWidth = size * 0.11;
      ctx.beginPath();
      ctx.moveTo(-s * 0.3, -s * 0.3);
      ctx.lineTo(s * 0.3, s * 0.3);
      ctx.moveTo(s * 0.3, -s * 0.3);
      ctx.lineTo(-s * 0.3, s * 0.3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.52, 0, Math.PI * 2);
      ctx.lineWidth = size * 0.05;
      ctx.stroke();
      break;
    }
    case "pulse": {
      for (let i = 0; i < 3; i++) {
        ctx.globalAlpha = 1 - i * 0.28;
        ctx.lineWidth = size * (0.09 - i * 0.018);
        ctx.beginPath();
        ctx.arc(0, 0, s * (0.2 + i * 0.2), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      break;
    }
  }
  ctx.restore();
}

function hex(color: number, alpha = 1): string {
  const r = (color >> 16) & 255;
  const g = (color >> 8) & 255;
  const b = color & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}
