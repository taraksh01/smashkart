/**
 * Floating condition bars above every kart. These are the clearest signal that
 * this is a combat racer, not a plain one: you can read who is nearly wrecked
 * and pick your target from across the track.
 */

import * as THREE from "three";
import type { Kart } from "../entities/kart.ts";

const W = 128;
const H = 28;

interface Bar {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  last: number;
  color: string;
}

export class HealthBars {
  readonly group = new THREE.Group();
  private bars = new Map<number, Bar>();

  constructor(karts: Kart[]) {
    for (const kart of karts) {
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const material = new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.scale.set(1.9, 0.42, 1);
      sprite.renderOrder = 10;
      sprite.visible = false;
      const color = `#${kart.color.toString(16).padStart(6, "0")}`;
      this.bars.set(kart.id, { sprite, canvas, ctx, texture, last: -1, color });
      this.group.add(sprite);
    }
  }

  update(karts: Kart[], racing: boolean, camera: THREE.Camera): void {
    for (const kart of karts) {
      const bar = this.bars.get(kart.id);
      if (!bar) continue;
      const show = racing && !kart.eliminated;
      bar.sprite.visible = show;
      if (!show) continue;

      const frac = Math.max(0, kart.hp / kart.maxHp);
      if (Math.abs(frac - bar.last) > 0.005) {
        bar.last = frac;
        this.draw(bar, frac, kart.shield > 0);
      }

      const v = kart.vehicle;
      // Slight bias toward the camera so the bar floats clear of the roofline.
      bar.sprite.position.set(v.x, kart.groundY + v.y + 2.35, v.z);
      const dist = camera.position.distanceTo(bar.sprite.position);
      const scale = THREE.MathUtils.clamp(dist / 40, 0.55, 1.35);
      bar.sprite.scale.set(1.9 * scale, 0.42 * scale, 1);
    }
  }

  private draw(bar: Bar, frac: number, shielded: boolean): void {
    const { ctx, canvas, texture, color } = bar;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Frame.
    ctx.fillStyle = "rgba(4, 8, 12, 0.72)";
    roundRect(ctx, 1, 1, W - 2, H - 2, 8);
    ctx.fill();

    // Empty track.
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    roundRect(ctx, 5, 5, W - 10, H - 10, 5);
    ctx.fill();

    // Fill: green when healthy, amber mid, red critical.
    const fill = frac > 0.6 ? "#4be08a" : frac > 0.3 ? "#ffc53d" : "#ff4d4d";
    if (frac > 0.001) {
      ctx.fillStyle = fill;
      roundRect(ctx, 5, 5, Math.max(3, (W - 10) * frac), H - 10, 5);
      ctx.fill();
    }

    // Owner pip on the left edge.
    ctx.fillStyle = color;
    roundRect(ctx, 2, 8, 5, H - 16, 2.5);
    ctx.fill();

    if (shielded) {
      ctx.strokeStyle = "#7fe8ff";
      ctx.lineWidth = 2;
      roundRect(ctx, 2, 2, W - 4, H - 4, 8);
      ctx.stroke();
    }
    texture.needsUpdate = true;
  }

  dispose(): void {
    for (const bar of this.bars.values()) {
      bar.texture.dispose();
      (bar.sprite.material as THREE.SpriteMaterial).dispose();
    }
    this.bars.clear();
    this.group.removeFromParent();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}