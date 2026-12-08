/**
 * Race HUD: lap/position, condition bar, weapon slot, speed, minimap and the
 * centre message. One instance drives both the single and split-screen layouts.
 */

import { ITEMS, ITEM_ORDER, drawItemIcon } from "../combat/items.ts";
import { ordinal, formatTime } from "../sim/race.ts";
import type { HudKart, HudState } from "../game/session.ts";

interface PlayerNodes {
  root: HTMLElement;
  lap: HTMLElement;
  time: HTMLElement;
  lapDelta: HTMLElement;
  pos: HTMLElement;
  posSuffix: HTMLElement;
  minimap: HTMLCanvasElement;
  minimapCtx: CanvasRenderingContext2D;
  center: HTMLElement;
  hp: HTMLElement;
  status: HTMLElement;
  item: HTMLCanvasElement;
  itemCtx: CanvasRenderingContext2D;
  itemName: HTMLElement;
  speed: HTMLElement;
}

function pick<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing HUD element #${id}`);
  return el as T;
}

function canvasCtx(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D context unavailable");
  return ctx;
}

export class HudView {
  private ui = pick<HTMLElement>("ui");
  private hud = pick<HTMLElement>("hud");
  private msg = pick<HTMLElement>("hud-msg");
  private leader = pick<HTMLElement>("hud-leader");
  private players: PlayerNodes[] = [];
  private lastItems: (string | null)[] = [null, null];
  private itemPop: number[] = [0, 0];
  private msgShown = "";
  private vignette: HTMLElement;

  constructor() {
    this.vignette = document.createElement("div");
    this.vignette.className = "damage-vignette";
    document.body.appendChild(this.vignette);

    this.players = [
      {
        root: pick("hud-p1"),
        lap: pick("p1-lap"),
        time: pick("p1-time"),
        lapDelta: pick("p1-lapdelta"),
        pos: pick("p1-pos"),
        posSuffix: pick("p1-pos-suffix"),
        minimap: pick<HTMLCanvasElement>("p1-minimap"),
        minimapCtx: canvasCtx(pick<HTMLCanvasElement>("p1-minimap")),
        center: pick("p1-center"),
        hp: pick("p1-hp"),
        status: pick("p1-status"),
        item: pick<HTMLCanvasElement>("p1-item"),
        itemCtx: canvasCtx(pick<HTMLCanvasElement>("p1-item")),
        itemName: pick("p1-item-name"),
        speed: pick("p1-speed"),
      },
      {
        root: pick("hud-p2"),
        lap: pick("p2-lap"),
        time: pick("p2-time"),
        lapDelta: pick("p2-lapdelta"),
        pos: pick("p2-pos"),
        posSuffix: pick("p2-pos-suffix"),
        minimap: pick<HTMLCanvasElement>("p2-minimap"),
        minimapCtx: canvasCtx(pick<HTMLCanvasElement>("p2-minimap")),
        center: pick("p2-center"),
        hp: pick("p2-hp"),
        status: pick("p2-status"),
        item: pick<HTMLCanvasElement>("p2-item"),
        itemCtx: canvasCtx(pick<HTMLCanvasElement>("p2-item")),
        itemName: pick("p2-item-name"),
        speed: pick("p2-speed"),
      },
    ];
  }

  setVisible(visible: boolean): void {
    this.hud.classList.toggle("is-open", visible);
    if (!visible) this.ui.classList.remove("split");
  }

  setPlayerCount(count: number): void {
    this.ui.classList.toggle("split", count > 1);
    this.players[1].root.hidden = count < 2;
    this.players[0].root.hidden = false;
  }

  /** Show or hide the corner minimaps (options toggle). */
  setMinimap(on: boolean): void {
    this.ui.classList.toggle("no-minimap", !on);
  }

  update(state: HudState, dt: number): void {
    let index = 0;
    let flash = 0;
    for (const kart of state.karts) {
      if (!kart.isPlayer) continue;
      const nodes = this.players[index];
      if (!nodes) break;
      flash = Math.max(flash, kart.hitFlash);
      this.renderPlayer(nodes, kart, state, index, dt);
      index++;
    }
    this.vignette.style.opacity = String(Math.min(0.92, flash * 2.2));

    const text = state.message ?? "";
    if (text !== this.msgShown) {
      this.msgShown = text;
      this.msg.textContent = text;
      this.msg.className = `hud-msg tone-${state.messageTone}${text ? " is-show" : ""}`;
    } else if (text === "") {
      this.msg.classList.remove("is-show");
    }

    const leader = state.standings[0];
    if (state.minimap.arena) {
      const alive = state.minimap.karts.filter((k) => k.alive).length;
      this.leader.textContent = `${alive} kart${alive === 1 ? "" : "s"} left`;
    } else {
      this.leader.textContent = leader
        ? `${leader.position}. ${leader.name}${leader.isPlayer ? " (you)" : ""}`
        : state.objective;
    }
  }

  private renderPlayer(nodes: PlayerNodes, kart: HudKart, state: HudState, index: number, dt: number): void {
    const lap = Math.min(kart.lap, kart.totalLaps);
    nodes.lap.textContent = `${lap}/${kart.totalLaps}`;
    nodes.pos.textContent = String(kart.position);
    nodes.posSuffix.textContent = ordinal(kart.position);
    nodes.speed.textContent = String(Math.round(kart.speedKmh));

    nodes.time.textContent = formatTime(state.raceTime);
    nodes.lapDelta.textContent = this.lapDeltaText(kart, state, index);

    const hpFrac = Math.max(0, kart.hp / kart.maxHp);
    nodes.hp.style.width = `${(hpFrac * 100).toFixed(1)}%`;
    nodes.hp.classList.toggle("is-low", hpFrac < 0.34);

    const bits: string[] = [];
    bits.push(`${Math.round(hpFrac * 100)}%`);
    if (kart.hits > 0) bits.push(`⚔ ${kart.hits}`);
    if (kart.shield > 0) bits.push("Shield");
    if (kart.stunned) bits.push("Spun out");
    if (kart.wrongWay) bits.push("Wrong way");
    if (kart.offRoad) bits.push("Off track");
    if (kart.boosting) bits.push("Boost");
    if (kart.driftCharge > 0.35 && !kart.boosting) bits.push("Drift charged");
    nodes.status.textContent = bits.join(" · ");

    // Weapon slot.
    if (kart.item !== this.lastItems[index]) {
      this.lastItems[index] = kart.item;
      this.itemPop[index] = 0.35;
    }
    if (this.itemPop[index] > 0) this.itemPop[index] = Math.max(0, this.itemPop[index] - dt);
    this.renderItem(nodes, kart, index);

    // Centre text for the player's own lap/split info.
    nodes.center.textContent = kart.finished ? "Finished" : "";
    nodes.center.hidden = !kart.finished;

    this.renderMinimap(nodes, state);
  }

  private lapDeltaText(kart: HudKart, state: HudState, index: number): string {
    if (Number.isFinite(kart.lastLap)) {
      if (Number.isFinite(kart.bestLap) && Math.abs(kart.bestLap - kart.lastLap) > 1e-3) {
        const d = kart.lastLap - kart.bestLap;
        return `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(3)}`;
      }
      return "BEST";
    }
    const gap = state.gaps[index] ?? 0;
    if (kart.position > 1 && gap > 0) {
      return gap >= 1000 ? `${(gap / 1000).toFixed(1)}km back` : `${Math.round(gap)}m back`;
    }
    return kart.position === 1 ? "LEAD" : "";
  }

  private renderItem(nodes: PlayerNodes, kart: HudKart, index: number): void {
    const ctx = nodes.itemCtx;
    const size = nodes.item.width;
    ctx.clearRect(0, 0, size, size);
    if (!kart.item) {
      nodes.itemName.textContent = "—";
      return;
    }
    if (kart.roulette) {
      // Cycle the icons fast while the roulette spins down.
      const cycle = Math.floor(kart.rouletteSpin * 2.6);
      const id = ITEM_ORDER[((cycle % ITEM_ORDER.length) + ITEM_ORDER.length) % ITEM_ORDER.length];
      drawItemIcon(ctx, id, size, 0);
      nodes.itemName.textContent = "Rolling…";
      return;
    }
    const pop = 1 + Math.sin(Math.min(1, this.itemPop[index]) * Math.PI) * 0.18;
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.scale(pop, pop);
    ctx.translate(-size / 2, -size / 2);
    drawItemIcon(ctx, kart.item, size, 0);
    ctx.restore();
    nodes.itemName.textContent = itemLabel(kart.item);
  }

  private renderMinimap(nodes: PlayerNodes, state: HudState): void {
    const ctx = nodes.minimapCtx;
    const w = nodes.minimap.width;
    const h = nodes.minimap.height;
    ctx.clearRect(0, 0, w, h);
    const pad = 16;

    let minX: number;
    let maxX: number;
    let minZ: number;
    let maxZ: number;
    if (state.minimap.arena) {
      minX = -state.minimap.halfX;
      maxX = state.minimap.halfX;
      minZ = -state.minimap.halfZ;
      maxZ = state.minimap.halfZ;
    } else {
      const pts = state.minimap.points;
      if (pts.length < 2) return;
      minX = Infinity;
      maxX = -Infinity;
      minZ = Infinity;
      maxZ = -Infinity;
      for (const p of pts) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minZ = Math.min(minZ, p.z);
        maxZ = Math.max(maxZ, p.z);
      }
    }

    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);
    const s = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
    const ox = w / 2 - ((minX + maxX) / 2) * s;
    const oy = h / 2 - ((minZ + maxZ) / 2) * s;
    const toX = (x: number) => ox + x * s;
    const toZ = (z: number) => oy + z * s;

    if (state.minimap.arena) {
      ctx.strokeStyle = "rgba(234,242,245,0.4)";
      ctx.lineWidth = 2;
      ctx.strokeRect(toX(minX), toZ(minZ), spanX * s, spanZ * s);
    } else {
      const pts = state.minimap.points;
      ctx.beginPath();
      ctx.moveTo(toX(pts[0].x), toZ(pts[0].z));
      for (let i = 1; i < pts.length; i++) ctx.lineTo(toX(pts[i].x), toZ(pts[i].z));
      ctx.closePath();
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(234,242,245,0.35)";
      ctx.lineWidth = 4.5;
      ctx.stroke();
      ctx.strokeStyle = "rgba(47,216,187,0.7)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(toX(pts[0].x), toZ(pts[0].z), 4.5, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,197,61,0.95)";
      ctx.fill();
    }

    for (const k of state.minimap.karts) {
      if (!k.alive) continue;
      const r = k.isPlayer ? 5.4 : 3.6;
      ctx.beginPath();
      ctx.arc(toX(k.x), toZ(k.z), r, 0, Math.PI * 2);
      ctx.fillStyle = hexColor(k.color);
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = k.isPlayer ? "rgba(255,255,255,0.95)" : "rgba(0,0,0,0.55)";
      ctx.stroke();
    }
  }
}

function itemLabel(id: string): string {
  return ITEMS[id as keyof typeof ITEMS]?.name ?? id;
}

function hexColor(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}
