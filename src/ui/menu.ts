/**
 * Front end: main menu, race setup, options, help and results. All screens are
 * plain DOM in index.html; this module owns their state and emits intents back
 * to the game.
 */

import { KART_PRESETS } from "../entities/kart.ts";
import { ITEMS } from "../combat/items.ts";
import { ARENAS, THEMES, TRACKS, trackAccent } from "../sim/tracks.ts";
import { DIFFICULTIES, type Difficulty, type Settings } from "../core/settings.ts";
import { formatTime } from "../sim/race.ts";
import type { HudStanding, GameMode } from "../game/session.ts";

export type ScreenName = "loading" | "menu" | "setup" | "hud" | "pause" | "results" | "options" | "help";

export interface StartOptions {
  mode: GameMode;
  trackId: string;
  arenaId: string;
  laps: number;
  difficulty: Difficulty;
  players: 1 | 2;
  kartIds: string[];
}

export interface MenuCallbacks {
  onStart(opts: StartOptions): void;
  onPreview(selection: { trackId: string; arenaId: string; mode: GameMode }): void;
  onResume(): void;
  onRestart(): void;
  onQuit(): void;
  onAgain(): void;
  onNextRace(): void;
  onSettings(settings: Settings): void;
  onHover(): void;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

export class MenuView {
  private cb: MenuCallbacks;
  private screens = new Map<ScreenName, HTMLElement>();
  private current: ScreenName = "loading";
  private mode: GameMode = "quick";
  private players: 1 | 2 = 1;
  private selection = {
    trackId: "sunset-bay",
    arenaId: "scrapyard",
    laps: 3,
    difficulty: "normal" as Difficulty,
    kartIds: ["bolt", "wasabi"],
  };
  private backTarget: ScreenName = "menu";
  private listeners: { type: string; fn: EventListener }[] = [];

  constructor(cb: MenuCallbacks) {
    this.cb = cb;
    for (const name of ["loading", "menu", "setup", "hud", "pause", "results", "options", "help"] as ScreenName[]) {
      this.screens.set(name, el(name));
    }

    el("ui").addEventListener("click", (e) => this.onClick(e as MouseEvent));
    el("ui").addEventListener("pointerenter", (e) => {
      if ((e.target as HTMLElement)?.closest("button")) this.cb.onHover();
    }, true);

    const onKeyNav = ((e: KeyboardEvent) => this.onArrowNav(e)) as EventListener;
    document.addEventListener("keydown", onKeyNav);
    this.listeners.push({ type: "keydown", fn: onKeyNav });

    this.buildDifficulty();
    this.buildLaps();
    this.buildOptions();
    this.renderTrackCards();
    this.renderKartCards();
    this.renderWeaponList();
  }

  private static readonly NAV_SCREENS: ReadonlySet<ScreenName> = new Set([
    "menu",
    "setup",
    "pause",
    "results",
    "options",
    "help",
  ]);

  /** Arrow keys move focus between buttons on any non-race screen. */
  private onArrowNav(e: KeyboardEvent): void {
    if (!MenuView.NAV_SCREENS.has(this.current)) return;
    const step =
      e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    const screen = this.screens.get(this.current);
    if (!screen) return;
    const items = Array.from(screen.querySelectorAll<HTMLElement>("button:not([disabled])")).filter(
      (n) => n.offsetParent !== null,
    );
    if (items.length === 0) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement as HTMLElement);
    const next = idx < 0 ? (step > 0 ? 0 : items.length - 1) : (idx + step + items.length) % items.length;
    items[next].focus({ preventScroll: true });
    this.cb.onHover();
  }

  dispose(): void {
    for (const l of this.listeners) document.removeEventListener(l.type, l.fn);
    this.listeners = [];
  }

  private onClick(e: MouseEvent): void {
    const target = (e.target as HTMLElement).closest("[data-action]") as HTMLElement | null;
    if (!target) return;
    const action = target.dataset.action;
    switch (action) {
      case "gp":
        this.openSetup("gp");
        break;
      case "quick":
        this.openSetup("quick");
        break;
      case "arena":
        this.openSetup("arena");
        break;
      case "split":
        this.openSetup("split");
        break;
      case "time":
        this.openSetup("time");
        break;
      case "options":
        this.backTarget = this.current === "pause" ? "pause" : "menu";
        this.show("options");
        break;
      case "help":
        this.backTarget = this.current === "pause" ? "pause" : "menu";
        this.show("help");
        break;
      case "menu":
        this.show(this.backTarget);
        this.backTarget = "menu";
        break;
      case "start":
        this.cb.onStart({
          mode: this.mode,
          trackId: this.selection.trackId,
          arenaId: this.selection.arenaId,
          laps: this.selection.laps,
          difficulty: this.selection.difficulty,
          players: this.players,
          kartIds: [...this.selection.kartIds],
        });
        break;
      case "resume":
        this.cb.onResume();
        break;
      case "restart":
        if (this.current === "pause" && !window.confirm("Restart the race? Current progress will be lost.")) break;
        this.cb.onRestart();
        break;
      case "quit":
        if (this.current === "pause" && !window.confirm("Quit to the main menu? This race will be lost.")) break;
        this.cb.onQuit();
        break;
      case "again":
        this.cb.onAgain();
        break;
      case "next":
        this.cb.onNextRace();
        break;
      default:
        break;
    }
  }

  // --- screen switching ----------------------------------------------------

  show(name: ScreenName): void {
    if (this.current === name) return;
    const previous = this.screens.get(this.current);
    const next = this.screens.get(name);
    if (previous) previous.classList.remove("is-open");
    if (next) next.classList.add("is-open");
    this.current = name;
    if (name !== "hud" && next) {
      const focusable = next.querySelector<HTMLElement>("button, [href], input, select, textarea");
      focusable?.focus({ preventScroll: true });
    }
  }

  get screen(): ScreenName {
    return this.current;
  }

  hideAll(): void {
    for (const s of this.screens.values()) s.classList.remove("is-open");
  }

  // --- setup ---------------------------------------------------------------

  private openSetup(mode: GameMode): void {
    this.mode = mode;
    this.players = mode === "split" ? 2 : 1;

    const lapsField = el("laps-field");
    const isArena = mode === "arena";
    lapsField.hidden = isArena;
    // The Grand Prix cup order is fixed, so the track picker is meaningless there.
    el("track-field").hidden = mode === "gp";
    if (mode === "time") this.selection.laps = 3;

    const p2Field = document.getElementById("kart-field-p2");
    if (this.players === 2 && !p2Field) {
      const field = document.createElement("div");
      field.className = "field";
      field.id = "kart-field-p2";
      field.innerHTML = '<span class="field-label">Player 2 kart</span><div class="kart-cards" id="kart-cards-p2"></div>';
      el("kart-field").after(field);
      this.renderKartCards();
    } else if (this.players === 1 && p2Field) {
      p2Field.remove();
    }

    const titles: Record<GameMode, string> = {
      gp: "Grand Prix",
      quick: "Quick race",
      arena: "Arena battle",
      split: "Split screen",
      time: "Time trial",
    };
    el("setup-title").textContent = titles[mode];
    const kartLabel = el("kart-field").querySelector(".field-label");
    if (kartLabel) kartLabel.textContent = this.players === 2 ? "Player 1 kart" : "Your kart";

    this.renderTrackCards();
    this.markSegmented("difficulty", this.selection.difficulty);
    this.markSegmented("laps", String(this.selection.laps));
    this.show("setup");
    this.cb.onPreview({ trackId: this.selection.trackId, arenaId: this.selection.arenaId, mode });
  }

  private renderTrackCards(): void {
    const container = el("track-cards");
    const isArena = this.mode === "arena";
    container.innerHTML = "";
    if (isArena) {
      for (const arena of ARENAS) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "track-card";
        card.dataset.action = "arena-pick";
        card.dataset.value = arena.id;
        card.setAttribute("aria-pressed", String(arena.id === this.selection.arenaId));
        const theme = THEMES[arena.theme];
        const [c1, c2] = [`#${theme.glow.toString(16).padStart(6, "0")}`, `#${theme.wallAccent.toString(16).padStart(6, "0")}`];
        card.innerHTML = `
          <span class="tc-strip" style="--c1:${c1};--c2:${c2}"></span>
          <span class="tc-name">${arena.name}</span>
          <span class="tc-meta">${arena.obstacles.length} obstacles</span>
          <span class="tc-meta">${arena.description}</span>`;
        card.addEventListener("click", () => {
          this.selection.arenaId = arena.id;
          this.renderTrackCards();
          this.cb.onPreview({ trackId: this.selection.trackId, arenaId: arena.id, mode: this.mode });
        });
        container.appendChild(card);
      }
      return;
    }

    for (const track of TRACKS) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "track-card";
      card.setAttribute("aria-pressed", String(track.id === this.selection.trackId));
      const [c1, c2] = trackAccent(track);
      const dots = "●".repeat(track.difficulty) + "○".repeat(4 - track.difficulty);
      card.innerHTML = `
        <span class="tc-strip" style="--c1:${c1};--c2:${c2}"></span>
        <span class="tc-name">${track.name}</span>
        <span class="tc-meta">${THEMES[track.theme].name} · ${dots}</span>
        <span class="tc-meta">${track.description}</span>`;
      card.addEventListener("click", () => {
        this.selection.trackId = track.id;
        this.renderTrackCards();
        this.cb.onPreview({ trackId: track.id, arenaId: this.selection.arenaId, mode: this.mode });
      });
      container.appendChild(card);
    }
  }

  private renderWeaponList(): void {
    const list = document.getElementById("weapon-list");
    if (!list) return;
    list.innerHTML = "";
    for (const item of Object.values(ITEMS)) {
      const li = document.createElement("li");
      li.innerHTML = `<span class="wl-name" style="color:#${item.color.toString(16).padStart(6, "0")}">${item.name}</span><span class="wl-blurb">${item.blurb}</span>`;
      list.appendChild(li);
    }
  }

  private renderKartCards(): void {    for (const [slot, containerId] of [[0, "kart-cards"], [1, "kart-cards-p2"]] as [number, string][]) {
      const container = document.getElementById(containerId);
      if (!container) continue;
      container.innerHTML = "";
      for (const preset of KART_PRESETS) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "kart-card";
        card.setAttribute("aria-pressed", String(preset.id === this.selection.kartIds[slot]));
        card.innerHTML = `
          <span class="kc-name">${preset.name}</span>
          <span class="kc-meta">${preset.blurb}</span>
          <span class="kc-stats">
            Speed<i style="width:${Math.round(((preset.topSpeed - 0.9) / 0.2) * 100)}%"></i>
            Accel<i style="width:${Math.round(((preset.accel - 0.9) / 0.3) * 100)}%"></i>
            Grip<i style="width:${Math.round(((preset.grip - 0.8) / 0.45) * 100)}%"></i>
          </span>`;
        card.addEventListener("click", () => {
          this.selection.kartIds[slot] = preset.id;
          this.renderKartCards();
        });
        container.appendChild(card);
      }
    }
  }

  private buildDifficulty(): void {
    const group = el("difficulty");
    group.innerHTML = "";
    for (const key of Object.keys(DIFFICULTIES) as Difficulty[]) {
      const button = document.createElement("button");
      button.type = "button";
      button.role = "radio";
      button.dataset.value = key;
      button.textContent = DIFFICULTIES[key].label;
      button.setAttribute("aria-checked", String(key === this.selection.difficulty));
      button.addEventListener("click", () => {
        this.selection.difficulty = key;
        this.markSegmented("difficulty", key);
      });
      group.appendChild(button);
    }
  }

  private buildLaps(): void {
    const group = el("laps");
    group.innerHTML = "";
    for (const laps of [1, 2, 3, 5]) {
      const button = document.createElement("button");
      button.type = "button";
      button.role = "radio";
      button.dataset.value = String(laps);
      button.textContent = String(laps);
      button.setAttribute("aria-checked", String(laps === this.selection.laps));
      button.addEventListener("click", () => {
        this.selection.laps = laps;
        this.markSegmented("laps", String(laps));
      });
      group.appendChild(button);
    }
  }

  private markSegmented(id: string, value: string): void {
    for (const button of Array.from(el(id).querySelectorAll<HTMLElement>("button"))) {
      button.setAttribute("aria-checked", String(button.dataset.value === value));
    }
  }

  // --- options -------------------------------------------------------------

  private buildOptions(): void {
    const grid = el("opt-grid");
    grid.innerHTML = "";

    const quality = this.segmentedRow("Graphics quality", "Speed and effects", ["low", "medium", "high", "ultra"]);
    quality.addEventListener("click", (e) => {
      const value = (e.target as HTMLElement).dataset.value;
      if (!value) return;
      this.patchSettings({ quality: value as Settings["quality"] });
    });

    const diff = this.segmentedRow(
      "Default difficulty",
      "How hard the grid fights back",
      Object.keys(DIFFICULTIES) as Difficulty[],
      Object.values(DIFFICULTIES).map((d) => d.label),
    );
    diff.addEventListener("click", (e) => {
      const value = (e.target as HTMLElement).dataset.value;
      if (!value) return;
      this.patchSettings({ difficulty: value as Difficulty });
    });

    this.sliderRow("Master volume", "master");
    this.sliderRow("Effects volume", "sfx");
    this.sliderRow("Music volume", "music");

    const shake = this.toggleRow("Camera shake", "Impact feedback on the camera");
    shake.querySelector("button")!.addEventListener("click", () => {
      this.patchSettings({ cameraShake: !this.settings().cameraShake });
    });

    const minimap = this.toggleRow("Minimap", "Track overview in the corner");
    minimap.querySelector("button")!.addEventListener("click", () => {
      this.patchSettings({ minimap: !this.settings().minimap });
    });
  }

  private pending: Settings | null = null;

  setSettings(settings: Settings): void {
    this.pending = settings;
    this.selection.difficulty = settings.difficulty;
    this.selection.trackId = settings.trackId;
    this.selection.arenaId = settings.arenaId;
    this.selection.kartIds[0] = settings.kartId;
    this.selection.laps = settings.laps;
    this.markSegmented("difficulty", settings.difficulty);
    this.markSegmented("laps", String(settings.laps));
    this.refreshOptions();
  }

  private settings(): Settings {
    if (!this.pending) throw new Error("Settings not initialised");
    return this.pending;
  }

  private patchSettings(patch: Partial<Settings>): void {
    const next = { ...this.settings(), ...patch };
    this.pending = next;
    if (patch.difficulty) this.selection.difficulty = patch.difficulty;
    if (patch.trackId) this.selection.trackId = patch.trackId;
    if (patch.kartId) this.selection.kartIds[0] = patch.kartId;
    if (patch.laps) this.selection.laps = patch.laps;
    this.cb.onSettings(next);
    this.refreshOptions();
    this.markSegmented("difficulty", next.difficulty);
  }

  private segmentedRow(label: string, hint: string, values: string[], labels?: string[]): HTMLElement {
    const row = document.createElement("div");
    row.className = "opt-row";
    row.dataset.opt = label;
    const seg = document.createElement("div");
    seg.className = "segmented";
    seg.dataset.key = label;
    values.forEach((value, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.value = value;
      b.textContent = labels?.[i] ?? value[0].toUpperCase() + value.slice(1);
      seg.appendChild(b);
    });
    row.innerHTML = `<span><span class="on-label">${label}</span><br /><span class="on-hint">${hint}</span></span>`;
    row.appendChild(seg);
    el("opt-grid").appendChild(row);
    return row;
  }

  private sliderRow(label: string, key: "master" | "sfx" | "music"): void {
    const row = document.createElement("div");
    row.className = "opt-row";
    row.dataset.slider = key;
    row.innerHTML = `<span><span class="on-label">${label}</span></span>`;
    const input = document.createElement("input");
    input.type = "range";
    input.min = "0";
    input.max = "100";
    input.dataset.key = key;
    input.style.width = "180px";
    input.addEventListener("input", () => {
      this.patchSettings({ [key]: Number(input.value) / 100 } as Partial<Settings>);
    });
    row.appendChild(input);
    el("opt-grid").appendChild(row);
  }

  private toggleRow(label: string, hint: string): HTMLElement {
    const row = document.createElement("div");
    row.className = "opt-row";
    row.dataset.toggle = label;
    row.innerHTML = `<span><span class="on-label">${label}</span><br /><span class="on-hint">${hint}</span></span>`;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost-btn";
    button.style.marginTop = "0";
    row.appendChild(button);
    el("opt-grid").appendChild(row);
    return row;
  }

  private refreshOptions(): void {
    const s = this.settings();
    for (const seg of Array.from(el("opt-grid").querySelectorAll<HTMLElement>(".segmented"))) {
      const row = seg.closest<HTMLElement>("[data-opt]");
      const label = row?.dataset.opt;
      const value =
        label === "Graphics quality" ? s.quality : label === "Default difficulty" ? s.difficulty : "";
      for (const b of Array.from(seg.querySelectorAll<HTMLElement>("button"))) {
        b.setAttribute("aria-checked", String(b.dataset.value === value));
      }
    }
    for (const input of Array.from(el("opt-grid").querySelectorAll<HTMLInputElement>("input[type=range]"))) {
      const key = input.dataset.key as "master" | "sfx" | "music";
      input.value = String(Math.round(s[key] * 100));
    }
    for (const row of Array.from(el("opt-grid").querySelectorAll<HTMLElement>("[data-toggle]"))) {
      const label = row.dataset.toggle;
      const on = label === "Camera shake" ? s.cameraShake : s.minimap;
      const button = row.querySelector("button");
      if (button) button.textContent = on ? "On" : "Off";
    }
  }

  // --- results -------------------------------------------------------------

  showResults(
    title: string,
    standings: HudStanding[],
    options: {
      cta?: string;
      secondary?: string;
      ctaAction?: "again" | "next";
      scoreLabel?: string;
      hideLaps?: boolean;
      /** Championship summary: only positions, names and points. */
      championship?: boolean;
    } = {},
  ): void {
    el("results-title").textContent = title;
    const scoreLabel = options.scoreLabel ?? "Hits";
    const lapsHead = options.hideLaps || options.championship ? "" : "<th>Laps</th>";
    const raceHeads = options.championship ? "" : "<th>Best lap</th><th>Condition</th>";
    const timeHead = options.championship ? "" : "<th>Time</th>";
    const table = el("results-table");
    table.innerHTML = `
      <thead><tr>
        <th>Pos</th><th>Kart</th>${lapsHead}${raceHeads}<th>${scoreLabel}</th>${timeHead}
      </tr></thead>`;
    const tbody = document.createElement("tbody");
    for (const row of standings) {
      const tr = document.createElement("tr");
      if (row.isPlayer) tr.className = "is-you";
      if (row.position === 1) tr.classList.add("p1");
      const condition = row.eliminated ? "Out" : `${Math.round(row.hp)}%`;
      const lapsCell = lapsHead ? `<td>${row.eliminated ? "—" : `${row.lap}/${row.totalLaps}`}</td>` : "";
      const raceCells = options.championship
        ? ""
        : `<td>${Number.isFinite(row.bestLap) ? formatTime(row.bestLap) : "—"}</td><td>${condition}</td>`;
      const timeCell = options.championship ? "" : `<td>${row.finished ? formatTime(row.time) : "—"}</td>`;
      tr.innerHTML = `
        <td>${row.position}</td>
        <td><span class="swatch" style="background:#${row.color.toString(16).padStart(6, "0")}"></span>${row.name}</td>
        ${lapsCell}
        ${raceCells}
        <td>${row.hits}</td>
        ${timeCell}`;
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);

    const cta = el("results").querySelector<HTMLElement>('[data-action="again"]');
    if (cta) {
      cta.textContent = options.cta ?? "Race again";
      cta.dataset.action = options.ctaAction ?? "again";
    }
    const secondary = el("results").querySelector<HTMLElement>('[data-action="quit"]');
    if (secondary && options.secondary) secondary.textContent = options.secondary;
    this.show("results");
  }

  setBestNote(text: string): void {
    const note = document.getElementById("best-lap-note");
    if (note) note.textContent = text;
  }

  /** Player count used by the HUD. */
  get humanPlayers(): 1 | 2 {
    return this.players;
  }
}
