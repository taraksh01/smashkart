/**
 * Game shell: owns the renderer, input, audio, front end and the current
 * session, and drives the whole state machine from the single render loop.
 */

import { View, QUALITY_PRESETS } from "../render/renderer.ts";
import { InputManager } from "../core/input.ts";
import { AudioEngine } from "../core/audio.ts";
import { loadBests, loadSettings, recordBest, saveSettings, type Settings } from "../core/settings.ts";
import { MenuView, type StartOptions } from "../ui/menu.ts";
import { HudView } from "../ui/hud.ts";
import { Session, type HudStanding, type GameMode, type SessionConfig } from "./session.ts";
import { Showroom } from "./showroom.ts";
import { formatTime } from "../sim/race.ts";
import { GP_CUP } from "../sim/tracks.ts";

const GP_POINTS = [10, 8, 6, 5, 4, 3, 2, 1];
const RACE_GRID = 8;
const ARENA_GRID = 6;

export class Game {
  private view: View;
  private input = new InputManager();
  private audio = new AudioEngine();
  private settings: Settings;
  private menu: MenuView;
  private hud: HudView;
  private showroom: Showroom;
  private session: Session | null = null;
  private lastTime = 0;
  private paused = false;
  private resultsTimer = 0;
  private resultsShown = false;
  private unlockArmed = true;
  private gp: { races: string[]; index: number; points: Map<string, number>; results: HudStanding[][] } | null = null;
  private preview: { trackId: string; arenaId: string; mode: GameMode } = { trackId: "sunset-bay", arenaId: "scrapyard", mode: "quick" };
  private disposed = false;
  private onUnlock = (): void => this.unlockAudio();
  private onResize = (): void => this.view.resize(window.innerWidth, window.innerHeight);
  private onVisibility = (): void => {
    if (document.hidden && this.session && this.session.phase === "racing" && !this.paused) this.setPaused(true);
  };

  constructor(canvas: HTMLCanvasElement) {
    this.settings = loadSettings();
    this.view = new View(canvas, QUALITY_PRESETS[this.settings.quality]);
    this.view.resize(window.innerWidth, window.innerHeight);
    this.audio.setVolumes(this.settings.master, this.settings.sfx, this.settings.music);

    this.showroom = new Showroom(this.view);
    this.hud = new HudView();
    this.menu = new MenuView({
      onStart: (opts) => this.start(opts),
      onPreview: (sel) => this.previewSelection(sel),
      onResume: () => this.setPaused(false),
      onRestart: () => this.restartSession(),
      onQuit: () => this.quitToMenu(),
      onAgain: () => this.onAgain(),
      onNextRace: () => this.nextGrandPrixRace(),
      onSettings: (s) => this.applySettings(s),
      onHover: () => this.audio.play("tick"),
    });
    this.menu.setSettings(this.settings);

    this.preview = {
      trackId: this.settings.trackId,
      arenaId: this.settings.arenaId,
      mode: "quick",
    };
    this.showroom.load(this.preview);
    this.showroom.update(0);
    this.showroom.render();

    this.refreshBestNote();
    this.hud.setVisible(false);
    this.menu.show("menu");

    // A user gesture is required before Web Audio may start.
    window.addEventListener("pointerdown", this.onUnlock);
    window.addEventListener("keydown", this.onUnlock);
    window.addEventListener("resize", this.onResize);
    document.addEventListener("visibilitychange", this.onVisibility);

    let frames = 0;
    this.view.renderer.setAnimationLoop((now: number) => {
      this.loop(now);
      frames++;
      if (frames === 2) document.getElementById("loading")?.classList.remove("is-open");
    });

    // Exposed for automated checks and debugging in the browser console.
    (window as unknown as { __game: Game }).__game = this;
  }

  // -------------------------------------------------------------------------

  private unlockAudio(): void {
    if (!this.unlockArmed) return;
    this.unlockArmed = false;
    void this.audio.unlock().then(() => {
      this.audio.setVolumes(this.settings.master, this.settings.sfx, this.settings.music);
      this.audio.startMusic("menu");
    });
  }

  private loop(now: number): void {
    const dt = this.lastTime === 0 ? 1 / 60 : Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;

    const playerCount = this.session ? this.session.config.players : this.menu.humanPlayers;
    const frame = this.input.poll(dt, this.session ? this.session.config.players : Math.max(1, playerCount));

    if (frame.mute) {
      const muted = this.audio.toggleMute();
      const badge = document.getElementById("mute-badge");
      if (badge) badge.hidden = !muted;
      this.audio.play("tick");
    }

    if (this.session) {
      if (this.paused) {
        if (frame.pause) this.setPaused(false);
        this.view.render(this.session.renderCameras);
        return;
      }
      if (frame.pause) {
        this.setPaused(true);
        return;
      }
      if (frame.restart) {
        if (window.confirm("Restart the race? Current progress will be lost.")) this.restartSession();
      }

      this.session.lookBack = frame.lookBack;
      if (frame.horn) this.session.horn();

      const state = this.session.update(dt, frame.players);
      this.hud.update(state, dt);

      if (state.phase === "finished") {
        this.resultsTimer -= dt;
        if (this.resultsTimer <= 0 && !this.resultsShown) {
          this.resultsShown = true;
          this.onRaceFinished(state.standings);
        }
      }
      this.view.render(this.session.renderCameras);
      return;
    }

    // Front end.
    if (frame.pause && this.menu.screen !== "menu") {
      this.audio.play("back");
      this.menu.show("menu");
    }
    this.showroom.update(dt);
    this.showroom.render();
  }

  // -------------------------------------------------------------------------

  private previewSelection(sel: { trackId: string; arenaId: string; mode: "gp" | "quick" | "time" | "arena" | "split" }): void {
    this.preview = sel;
    this.showroom.load(sel);
    if (sel.mode !== "arena") this.refreshBestNote();
    this.audio.play("select");
  }

  private applySettings(next: Settings): void {
    const qualityChanged = next.quality !== this.settings.quality;
    this.settings = next;
    saveSettings(next);
    this.audio.setVolumes(next.master, next.sfx, next.music);
    if (qualityChanged) {
      this.view.setOptions(QUALITY_PRESETS[next.quality]);
    }
    this.hud.setMinimap(next.minimap);
    this.session?.setCameraShake(next.cameraShake);
  }

  private refreshBestNote(): void {
    const best = loadBests()[this.preview.trackId];
    if (best) {
      this.menu.setBestNote(`Best at ${this.preview.trackId}: lap ${formatTime(best.lap)}`);
    } else {
      this.menu.setBestNote("");
    }
  }

  // -------------------------------------------------------------------------

  private start(opts: StartOptions): void {
    if (opts.mode === "gp") {
      this.gp = { races: [...GP_CUP], index: 0, points: new Map(), results: [] };
      opts = { ...opts, trackId: this.gp.races[0] };
    } else {
      this.gp = null;
    }
    this.beginSession(opts);
  }

  private beginSession(opts: StartOptions): void {
    this.endSession();
    const isArena = opts.mode === "arena";
    const config: SessionConfig = {
      mode: opts.mode,
      trackId: opts.trackId,
      arenaId: opts.arenaId,
      laps: opts.laps,
      difficulty: opts.difficulty,
      players: opts.players,
      kartIds: opts.kartIds,
      gridSize: isArena ? ARENA_GRID : opts.mode === "time" ? 1 : RACE_GRID,
      seed: (Math.random() * 0xffffffff) >>> 0,
      quality: this.settings.quality,
      cameraShake: this.settings.cameraShake,
    };
    this.settings = { ...this.settings, trackId: opts.trackId, arenaId: opts.arenaId, laps: opts.laps, difficulty: opts.difficulty, kartId: opts.kartIds[0] };
    saveSettings(this.settings);

    this.showroom.dispose();
    this.session = new Session(this.view, config, this.audio);
    this.showroom = new Showroom(this.view);
    this.menu.hideAll();
    this.hud.setPlayerCount(opts.players);
    this.hud.setMinimap(this.settings.minimap);
    this.hud.setVisible(true);
    this.paused = false;
    this.resultsTimer = 3.2;
    this.resultsShown = false;
    this.audio.play("select");
    this.audio.startMusic(isArena ? "battle" : "race");
  }

  private endSession(): void {
    if (!this.session) return;
    this.session.dispose();
    this.session = null;
  }

  private restartSession(): void {
    if (!this.session) return;
    this.audio.play("select");
    this.session.restart();
    this.paused = false;
    this.resultsTimer = 3.2;
    this.resultsShown = false;
    this.menu.show("hud");
    this.audio.startMusic(this.session.config.mode === "arena" ? "battle" : "race");
  }

  private setPaused(paused: boolean): void {
    this.paused = paused;
    this.audio.setEngineMuted(paused);
    if (paused) {
      this.menu.show("pause");
      this.audio.startMusic("menu");
    } else {
      this.menu.show("hud");
      this.audio.startMusic(this.session?.config.mode === "arena" ? "battle" : "race");
    }
  }

  private onAgain(): void {
    if (this.gp) {
      // "New Grand Prix" starts a fresh cup from race one.
      const players = this.session?.config.players ?? 1;
      const kartIds = this.session?.config.kartIds ?? [this.settings.kartId];
      this.start({
        mode: "gp",
        trackId: this.settings.trackId,
        arenaId: this.settings.arenaId,
        laps: this.settings.laps,
        difficulty: this.settings.difficulty,
        players,
        kartIds,
      });
      return;
    }
    this.restartSession();
  }

  private nextGrandPrixRace(): void {
    if (!this.gp) return;
    this.gp.index++;
    if (this.gp.index >= this.gp.races.length) {
      this.quitToMenu();
      return;
    }
    this.beginSession({
      mode: "gp",
      trackId: this.gp.races[this.gp.index],
      arenaId: this.settings.arenaId,
      laps: this.settings.laps,
      difficulty: this.settings.difficulty,
      players: this.session?.config.players ?? 1,
      kartIds: this.session?.config.kartIds ?? [this.settings.kartId],
    });
  }

  private onRaceFinished(standings: HudStanding[]): void {
    if (!this.session) return;
    const config = this.session.config;

    // Record personal bests on solo circuits.
    let newBest = false;
    if (config.mode === "quick" || config.mode === "time" || config.mode === "gp") {
      const player = standings.find((s) => s.isPlayer);
      if (player) {
        const best = player.bestLap;
        const race = player.finished ? player.time : Infinity;
        if (Number.isFinite(best)) {
          const improved = recordBest(config.trackId, best, race);
          newBest = improved.race || improved.lap;
        }
        this.refreshBestNote();
      }
    }

    if (config.mode === "arena") {
      const winner = standings[0];
      this.menu.showResults(winner?.isPlayer ? "Victory!" : `${winner?.name ?? "Nobody"} wins`, standings, {
        cta: "Race again",
        ctaAction: "again",
        secondary: "Main menu",
        hideLaps: true,
        scoreLabel: "Takedowns",
      });
      return;
    }

    if (this.gp) {
      for (const row of standings) {
        const points = GP_POINTS[row.position - 1] ?? 0;
        this.gp.points.set(row.name, (this.gp.points.get(row.name) ?? 0) + points);
      }
      this.gp.results.push(standings);
      const last = this.gp.index >= this.gp.races.length - 1;
      if (last) {
        this.menu.showResults("Championship standings", this.championshipTable(), {
          cta: "New Grand Prix",
          ctaAction: "again",
          scoreLabel: "Points",
          championship: true,
        });
      } else {
        const player = standings.find((s) => s.isPlayer);
        // Show the points earned this round rather than raw hit counts.
        const scored = standings.map((row) => ({ ...row, hits: GP_POINTS[row.position - 1] ?? 0 }));
        this.menu.showResults(`Race ${this.gp.index + 1} of ${this.gp.races.length} — you finished P${player?.position ?? 1}`, scored, {
          cta: "Next race",
          ctaAction: "next",
          scoreLabel: "Points",
        });
      }
      return;
    }

    const player = standings.find((s) => s.isPlayer);
    const base =
      config.mode === "time"
        ? "Time trial complete"
        : player?.position === 1
          ? "You win!"
          : `You finished P${player?.position ?? 1}`;
    const title = newBest ? `${base} — NEW BEST!` : base;
    this.menu.showResults(title, standings, { cta: "Race again", ctaAction: "again" });
  }

  private championshipTable(): HudStanding[] {
    if (!this.gp) return [];
    const names = new Map<string, HudStanding>();
    for (const race of this.gp.results) {
      for (const row of race) if (!names.has(row.name)) names.set(row.name, row);
    }
    const rows = [...names.values()].map((row) => ({ ...row, hits: this.gp!.points.get(row.name) ?? 0 }));
    rows.sort((a, b) => b.hits - a.hits);
    rows.forEach((row, i) => (row.position = i + 1));
    // Reuse the "hits" column for points on the championship screen.
    return rows;
  }

  private quitToMenu(): void {
    this.endSession();
    this.paused = false;
    this.hud.setVisible(false);
    this.audio.setEngineMuted(false);
    this.menu.setSettings(this.settings);
    this.menu.show("menu");
    this.audio.startMusic("menu");
    if (!this.showroom) this.showroom = new Showroom(this.view);
    this.showroom.load({ trackId: this.settings.trackId, arenaId: this.settings.arenaId, mode: "quick" });
  }

  /** Tear everything down: used by Vite HMR so reloads don't stack loops. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.view.renderer.setAnimationLoop(null);
    window.removeEventListener("pointerdown", this.onUnlock);
    window.removeEventListener("keydown", this.onUnlock);
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.endSession();
    this.showroom.dispose();
    this.view.dispose();
    this.input.dispose();
    this.menu.dispose();
    this.audio.dispose();
    if ((window as unknown as { __game?: Game }).__game === this) {
      delete (window as unknown as { __game?: Game }).__game;
    }
  }
}
