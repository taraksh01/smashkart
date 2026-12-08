/**
 * Procedural textures generated on a canvas at load time. Keeping every surface
 * as generated pixel data means the game ships as pure code — no image assets to
 * load, no broken paths, and the whole palette can be retuned from the themes.
 */

import * as THREE from "three";

const MAX_ANISO = 8;

function hexToRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function css(hex: number, alpha = 1): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

function shade(hex: number, amount: number): number {
  let [r, g, b] = hexToRgb(hex);
  r = Math.round(Math.min(255, Math.max(0, r + amount)));
  g = Math.round(Math.min(255, Math.max(0, g + amount)));
  b = Math.round(Math.min(255, Math.max(0, b + amount)));
  return (r << 16) | (g << 8) | b;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");
  return [c, ctx];
}

export interface TextureOptions {
  repeat?: number;
  srgb?: boolean;
}

export function toTexture(canvas: HTMLCanvasElement, o: TextureOptions = {}): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(o.repeat ?? 1, o.repeat ?? 1);
  tex.colorSpace = o.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.anisotropy = MAX_ANISO;
  tex.needsUpdate = true;
  return tex;
}

// --- tileable value noise ---------------------------------------------------

function hash2(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1013904223);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967295;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Value noise on a lattice that wraps every `period` cells, so tiles are seamless. */
export function tileNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const wrap = (v: number) => ((v % period) + period) % period;
  const x0 = wrap(xi);
  const x1 = wrap(xi + 1);
  const y0 = wrap(yi);
  const y1 = wrap(yi + 1);
  const v00 = hash2(x0, y0, seed);
  const v10 = hash2(x1, y0, seed);
  const v01 = hash2(x0, y1, seed);
  const v11 = hash2(x1, y1, seed);
  const sx = smooth(xf);
  const sy = smooth(yf);
  return (v00 * (1 - sx) + v10 * sx) * (1 - sy) + (v01 * (1 - sx) + v11 * sx) * sy;
}

export function fbm(x: number, y: number, basePeriod: number, seed: number, octaves = 4): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let period = basePeriod;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileNoise(x * freq, y * freq, period, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
    period *= 2;
  }
  return sum / norm;
}

/** Paint every pixel of a canvas from a callback returning [r,g,b]. */
function paint(
  ctx: CanvasRenderingContext2D,
  size: number,
  fn: (x: number, y: number) => [number, number, number],
): void {
  const img = ctx.createImageData(size, size);
  const d = img.data;
  let i = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = fn(x, y);
      d[i++] = r;
      d[i++] = g;
      d[i++] = b;
      d[i++] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

// --- surface maps -----------------------------------------------------------

export interface GroundOptions {
  snow?: boolean;
  rocky?: boolean;
  wet?: boolean;
  grass?: boolean;
}

export function groundMap(color: number, opts: GroundOptions = {}, size = 256): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  const base = hexToRgb(color);
  const seed = 11;
  paint(ctx, size, (x, y) => {
    const n = fbm(x / size * 6, y / size * 6, 6, seed, 4);
    const fine = tileNoise(x / size * 48, y / size * 48, 48, seed + 5);
    let v = (n - 0.5) * (opts.rocky ? 90 : 46) + (fine - 0.5) * 22;
    let r = base[0] + v;
    let g = base[1] + v;
    let b = base[2] + v * 0.9;
    if (opts.grass) {
      // Grass reads better with a green-biased hue shift than flat luminance.
      g += v * 0.5 + 10;
      r -= 6;
      b -= 10;
    }
    if (opts.snow) {
      const sparkle = fine > 0.86 ? 26 : 0;
      r += 30 + sparkle;
      g += 30 + sparkle;
      b += 34 + sparkle;
    }
    if (opts.wet) {
      const streaks = Math.abs(Math.sin((y / size) * 24 + n * 6)) * 8;
      r -= 10 - streaks;
      g -= 8 - streaks;
      b -= 4 - streaks;
    }
    return [r, g, b];
  });
  return toTexture(c, { repeat: 1 });
}

export function asphaltMap(color: number, size = 256): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  const base = hexToRgb(color);
  const seed = 3;
  paint(ctx, size, (x, y) => {
    const grain = tileNoise(x / size * 90, y / size * 90, 90, seed);
    const patch = fbm(x / size * 5, y / size * 5, 5, seed + 2, 3);
    const v = (grain - 0.5) * 34 + (patch - 0.5) * 20;
    return [base[0] + v, base[1] + v, base[2] + v];
  });
  // A few cracks for close-up interest.
  ctx.strokeStyle = css(shade(color, -22), 0.5);
  ctx.lineWidth = 1;
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    let px = hash2(i, 1, 9) * size;
    let py = hash2(i, 2, 9) * size;
    ctx.moveTo(px, py);
    for (let k = 0; k < 5; k++) {
      px += (hash2(i, k + 3, 9) - 0.5) * 60;
      py += (hash2(i, k + 8, 9) - 0.5) * 60;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  return toTexture(c, { repeat: 1 });
}

export function stripeMap(a: number, b: number, bands = 6, size = 128): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  ctx.fillStyle = css(a);
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = css(b);
  const h = size / bands;
  for (let i = 0; i < bands; i += 2) ctx.fillRect(0, i * h, size, h);
  return toTexture(c, { repeat: 1 });
}

export function checkerMap(a: number, b: number, cells = 8, size = 256): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  const cell = size / cells;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      ctx.fillStyle = css((x + y) % 2 === 0 ? a : b);
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
  }
  return toTexture(c, { repeat: 1 });
}

export function crateMap(color: number, size = 128): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  ctx.fillStyle = css(color);
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = css(shade(color, -40));
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, size - 6, size - 6);
  ctx.lineWidth = 3;
  ctx.strokeRect(size * 0.16, size * 0.16, size * 0.68, size * 0.68);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(size, size);
  ctx.moveTo(size, 0);
  ctx.lineTo(0, size);
  ctx.globalAlpha = 0.25;
  ctx.stroke();
  ctx.globalAlpha = 1;
  return toTexture(c, { repeat: 1 });
}

export function treadMap(size = 64): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  ctx.fillStyle = "#111114";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#2a2a30";
  for (let i = 0; i < size; i += 8) ctx.fillRect(0, i, size, 4);
  ctx.fillStyle = "#000";
  for (let i = 0; i < size; i += 16) ctx.fillRect(i, 0, 2, size);
  return toTexture(c, { repeat: 1 });
}

/** Glowing chevrons for boost pads. Tiles along V so it can animate. */
export function chevronMap(color: number, w = 128, h = 256): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");
  ctx.clearRect(0, 0, w, h);
  const [r, g, b] = hexToRgb(color);
  for (let i = 0; i < 3; i++) {
    const y = 30 + i * 78;
    ctx.beginPath();
    ctx.moveTo(w * 0.12, y + 46);
    ctx.lineTo(w * 0.5, y);
    ctx.lineTo(w * 0.88, y + 46);
    ctx.lineTo(w * 0.88, y + 74);
    ctx.lineTo(w * 0.5, y + 28);
    ctx.lineTo(w * 0.12, y + 74);
    ctx.closePath();
    ctx.fillStyle = `rgba(${r},${g},${b},${1 - i * 0.25})`;
    ctx.fill();
  }
  const tex = toTexture(c, { repeat: 1 });
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  return tex;
}

/** Soft radial sprite for particles, sparks and glows. */
export function spriteMap(color: number, size = 64, softness = 2): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  const [r, gg, b] = hexToRgb(color);
  g.addColorStop(0, `rgba(255,255,255,1)`);
  g.addColorStop(0.25, `rgba(${r},${gg},${b},0.95)`);
  g.addColorStop(0.6, `rgba(${r},${gg},${b},${0.35 / softness})`);
  g.addColorStop(1, `rgba(${r},${gg},${b},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = toTexture(c, { repeat: 1 });
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

const BANNERS: { text: string; bg: number; fg: number }[] = [
  { text: "SMASH KART", bg: 0xff4d3d, fg: 0xffffff },
  { text: "TURBO", bg: 0x2fd8bb, fg: 0x08120d },
  { text: "GRID 7", bg: 0xd7ff3d, fg: 0x10160a },
  { text: "MAX SPEED", bg: 0x0e1720, fg: 0x35e0c0 },
  { text: "NO BRAKES", bg: 0xa06bff, fg: 0xffffff },
  { text: "FUEL UP", bg: 0xffc53d, fg: 0x2a1b00 },
];

export function bannerMap(index: number, w = 512, h = 128): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");
  const b = BANNERS[index % BANNERS.length];
  ctx.fillStyle = css(b.bg);
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = css(shade(b.bg, -30));
  for (let x = 0; x < w; x += 32) ctx.fillRect(x, 0, 16, h);
  ctx.fillStyle = css(b.fg);
  ctx.font = "bold 62px 'Chakra Petch', Impact, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(b.text, w / 2, h / 2 + 4);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = MAX_ANISO;
  return tex;
}

export { css, shade };
