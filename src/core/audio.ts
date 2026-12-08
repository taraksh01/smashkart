/**
 * All game audio is synthesised at runtime with the Web Audio API — no audio
 * files to ship. Engines are continuously-running voices whose pitch and timbre
 * track speed, drift and boost; effects are one-shot envelopes.
 */

export type SfxName =
  | "pickup"
  | "roulette"
  | "boost"
  | "fire"
  | "explode"
  | "hit"
  | "spinout"
  | "shield"
  | "mineDrop"
  | "oil"
  | "shock"
  | "countdown"
  | "go"
  | "lap"
  | "finish"
  | "select"
  | "back"
  | "bump"
  | "tick"
  | "horn";

export type MusicMood = "menu" | "race" | "battle" | "results";

interface ToneOptions {
  freq: number;
  type?: OscillatorType;
  duration: number;
  gain?: number;
  sweepTo?: number;
  delay?: number;
  attack?: number;
  curve?: "exp" | "lin";
}

const MINOR_PENTATONIC = [0, 3, 5, 7, 10];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;
  private engineBus!: GainNode;
  private noiseBuffer: AudioBuffer | null = null;
  private voices = new Map<number, EngineVoice>();

  private volumes = { master: 0.85, sfx: 0.9, music: 0.5 };
  private muted = false;
  private engineMuted = false;

  private musicTimer: number | null = null;
  private mood: MusicMood = "menu";
  private step = 0;
  private nextNoteTime = 0;

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === "running";
  }

  /** Must be called from a user gesture. Safe to call repeatedly. */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();
      this.musicBus = this.ctx.createGain();
      this.engineBus = this.ctx.createGain();
      this.sfxBus.connect(this.master);
      this.musicBus.connect(this.master);
      this.engineBus.connect(this.master);
      this.master.connect(this.ctx.destination);
      this.noiseBuffer = this.makeNoise();
      this.applyVolumes();
    }
    if (this.ctx.state !== "running") await this.ctx.resume();
  }

  private makeNoise(): AudioBuffer {
    const ctx = this.ctx as AudioContext;
    const length = Math.floor(ctx.sampleRate * 2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      // Brown-ish noise, less harsh than pure white for wind and tyre sounds.
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    return buffer;
  }

  setVolumes(master: number, sfx: number, music: number): void {
    this.volumes = { master, sfx, music };
    this.applyVolumes();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyVolumes();
  }

  /** Silence all engine voices (used while paused). */
  setEngineMuted(muted: boolean): void {
    this.engineMuted = muted;
    this.applyVolumes();
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const m = this.muted ? 0 : this.volumes.master;
    this.master.gain.value = m;
    this.sfxBus.gain.value = this.volumes.sfx;
    this.musicBus.gain.value = this.volumes.music * 0.6;
    this.engineBus.gain.value = this.engineMuted ? 0 : this.volumes.sfx * 0.9;
  }

  // --- one-shot effects ------------------------------------------------------

  private tone(o: ToneOptions): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + (o.delay ?? 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = o.type ?? "sine";
    osc.frequency.setValueAtTime(o.freq, t0);
    if (o.sweepTo !== undefined) {
      if ((o.curve ?? "exp") === "exp") osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.sweepTo), t0 + o.duration);
      else osc.frequency.linearRampToValueAtTime(Math.max(1, o.sweepTo), t0 + o.duration);
    }
    const peak = o.gain ?? 0.3;
    const attack = o.attack ?? 0.008;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + o.duration);
    osc.connect(gain).connect(this.sfxBus);
    osc.start(t0);
    osc.stop(t0 + o.duration + 0.02);
  }

  private noise(duration: number, filter: { type: BiquadFilterType; freq: number; q?: number; sweepTo?: number }, gain = 0.3, delay = 0): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const biquad = ctx.createBiquadFilter();
    biquad.type = filter.type;
    biquad.frequency.setValueAtTime(filter.freq, t0);
    if (filter.sweepTo) biquad.frequency.exponentialRampToValueAtTime(Math.max(20, filter.sweepTo), t0 + duration);
    biquad.Q.value = filter.q ?? 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    src.connect(biquad).connect(g).connect(this.sfxBus);
    src.start(t0);
    src.stop(t0 + duration + 0.02);
  }

  play(name: SfxName): void {
    if (!this.ready) return;
    switch (name) {
      case "pickup":
        this.tone({ freq: 620, sweepTo: 1240, duration: 0.14, type: "triangle", gain: 0.25 });
        this.tone({ freq: 930, sweepTo: 1860, duration: 0.12, type: "triangle", gain: 0.16, delay: 0.06 });
        break;
      case "roulette":
        this.tone({ freq: 1200, duration: 0.04, type: "square", gain: 0.08 });
        break;
      case "boost":
        this.noise(0.5, { type: "bandpass", freq: 400, q: 1.2, sweepTo: 4200 }, 0.3);
        this.tone({ freq: 180, sweepTo: 720, duration: 0.42, type: "sawtooth", gain: 0.18 });
        break;
      case "fire":
        this.tone({ freq: 700, sweepTo: 180, duration: 0.16, type: "square", gain: 0.2 });
        this.noise(0.14, { type: "highpass", freq: 900 }, 0.16);
        break;
      case "explode":
        this.noise(0.75, { type: "lowpass", freq: 2200, sweepTo: 90, q: 0.7 }, 0.42);
        this.tone({ freq: 150, sweepTo: 34, duration: 0.6, type: "sine", gain: 0.35 });
        break;
      case "hit":
        this.tone({ freq: 380, sweepTo: 120, duration: 0.14, type: "square", gain: 0.24 });
        this.noise(0.16, { type: "bandpass", freq: 1600, q: 1.5 }, 0.2);
        break;
      case "bump":
        this.noise(0.12, { type: "lowpass", freq: 700, sweepTo: 200 }, 0.28);
        this.tone({ freq: 130, sweepTo: 70, duration: 0.13, type: "triangle", gain: 0.2 });
        break;
      case "spinout":
        this.tone({ freq: 520, sweepTo: 90, duration: 0.85, type: "sawtooth", gain: 0.2 });
        this.noise(0.7, { type: "bandpass", freq: 2100, q: 3, sweepTo: 400 }, 0.16);
        break;
      case "shield":
        this.tone({ freq: 340, sweepTo: 1400, duration: 0.5, type: "sine", gain: 0.2 });
        this.tone({ freq: 680, sweepTo: 2800, duration: 0.5, type: "sine", gain: 0.1 });
        break;
      case "mineDrop":
        this.tone({ freq: 240, sweepTo: 400, duration: 0.18, type: "triangle", gain: 0.2 });
        break;
      case "oil":
        this.noise(0.4, { type: "lowpass", freq: 900, sweepTo: 300 }, 0.22);
        break;
      case "shock":
        this.tone({ freq: 1400, sweepTo: 200, duration: 0.7, type: "sawtooth", gain: 0.22 });
        this.noise(0.6, { type: "highpass", freq: 2400, sweepTo: 600 }, 0.24);
        break;
      case "countdown":
        this.tone({ freq: 520, duration: 0.22, type: "square", gain: 0.22 });
        break;
      case "go":
        this.tone({ freq: 1040, duration: 0.5, type: "square", gain: 0.26 });
        this.tone({ freq: 1560, duration: 0.5, type: "triangle", gain: 0.14, delay: 0.03 });
        break;
      case "lap":
        this.tone({ freq: 880, duration: 0.16, type: "triangle", gain: 0.22 });
        this.tone({ freq: 1320, duration: 0.24, type: "triangle", gain: 0.2, delay: 0.1 });
        break;
      case "finish":
        [0, 4, 7, 12, 16].forEach((semi, i) =>
          this.tone({ freq: 523.25 * Math.pow(2, semi / 12), duration: 0.3, type: "triangle", gain: 0.2, delay: i * 0.12 }),
        );
        break;
      case "select":
        this.tone({ freq: 660, sweepTo: 990, duration: 0.1, type: "square", gain: 0.14 });
        break;
      case "back":
        this.tone({ freq: 440, sweepTo: 300, duration: 0.12, type: "square", gain: 0.14 });
        break;
      case "tick":
        this.tone({ freq: 1800, duration: 0.03, type: "square", gain: 0.06 });
        break;
      case "horn":
        this.tone({ freq: 440, duration: 0.34, type: "square", gain: 0.16 });
        this.tone({ freq: 554, duration: 0.34, type: "square", gain: 0.12 });
        break;
    }
  }

  // --- engine voices ---------------------------------------------------------

  ensureVoice(id: number): void {
    if (!this.ctx || this.voices.has(id)) return;
    this.voices.set(id, new EngineVoice(this.ctx, this.engineBus, this.noiseBuffer));
  }

  updateVoice(
    id: number,
    params: { speed: number; drifting: boolean; boosting: boolean; offroad: boolean; volume: number; pan: number },
  ): void {
    const v = this.voices.get(id);
    if (v) v.update(params);
  }

  releaseVoice(id: number): void {
    const v = this.voices.get(id);
    if (v) {
      v.dispose();
      this.voices.delete(id);
    }
  }

  // --- music -----------------------------------------------------------------

  startMusic(mood: MusicMood): void {
    if (!this.ctx) return;
    if (this.mood === mood && this.musicTimer !== null) return;
    this.stopMusic();
    this.mood = mood;
    this.step = 0;
    this.nextNoteTime = this.ctx.currentTime + 0.08;
    this.musicTimer = window.setInterval(() => this.schedule(), 25);
  }

  stopMusic(): void {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private get tempo(): number {
    switch (this.mood) {
      case "race":
        return 138;
      case "battle":
        return 148;
      case "results":
        return 112;
      default:
        return 96;
    }
  }

  private schedule(): void {
    if (!this.ctx || this.musicTimer === null) return;
    const spb = 60 / this.tempo / 4; // 16th note
    while (this.nextNoteTime < this.ctx.currentTime + 0.14) {
      this.playStep(this.step, this.nextNoteTime);
      this.nextNoteTime += spb;
      this.step = (this.step + 1) % 64;
    }
  }

  private playStep(step: number, t: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const scale = this.mood === "menu" ? DORIAN : MINOR_PENTATONIC;
    const root = this.mood === "menu" ? 55 : this.mood === "battle" ? 58.27 : 49;
    const bar = Math.floor(step / 16);
    const prog = [0, 5, -2, 3];
    const chordRoot = root * Math.pow(2, prog[bar % prog.length] / 12);

    // Kick on the beat.
    if (step % 4 === 0) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(140, t);
      osc.frequency.exponentialRampToValueAtTime(44, t + 0.12);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(this.mood === "menu" ? 0.22 : 0.34, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      osc.connect(g).connect(this.musicBus);
      osc.start(t);
      osc.stop(t + 0.24);
    }

    // Hat.
    if (step % 2 === 0 && this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 7200;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(step % 4 === 2 ? 0.09 : 0.05, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      src.connect(hp).connect(g).connect(this.musicBus);
      src.start(t);
      src.stop(t + 0.08);
    }

    // Bass.
    if (step % 4 === 0) {
      const semi = scale[(step / 4) % scale.length];
      const freq = chordRoot * Math.pow(2, semi / 12) * 2;
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.value = freq;
      lp.type = "lowpass";
      lp.frequency.value = 420;
      lp.Q.value = 4;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      osc.connect(lp).connect(g).connect(this.musicBus);
      osc.start(t);
      osc.stop(t + 0.36);
    }

    // Arp sparkle.
    if (this.mood !== "menu" && step % 2 === 1) {
      const semi = scale[(step * 3) % scale.length];
      const freq = chordRoot * Math.pow(2, semi / 12) * 4;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.06, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(g).connect(this.musicBus);
      osc.start(t);
      osc.stop(t + 0.18);
    }
  }

  dispose(): void {
    this.stopMusic();
    for (const v of this.voices.values()) v.dispose();
    this.voices.clear();
    this.ctx?.close();
    this.ctx = null;
  }
}

/** One kart's continuous engine note. */
class EngineVoice {
  private oscA: OscillatorNode;
  private oscB: OscillatorNode;
  private sub: OscillatorNode;
  private filter: BiquadFilterNode;
  private gain: GainNode;
  private pan: StereoPannerNode;
  private tyreGain: GainNode;
  private driftGain: GainNode;
  private noiseA: AudioBufferSourceNode | null = null;
  private noiseB: AudioBufferSourceNode | null = null;

  constructor(ctx: AudioContext, destination: AudioNode, noise: AudioBuffer | null) {
    this.oscA = ctx.createOscillator();
    this.oscB = ctx.createOscillator();
    this.sub = ctx.createOscillator();
    this.oscA.type = "sawtooth";
    this.oscB.type = "sawtooth";
    this.sub.type = "square";
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = 600;
    this.filter.Q.value = 3.5;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0.0001;
    this.pan = ctx.createStereoPanner();

    this.oscA.connect(this.filter);
    this.oscB.connect(this.filter);
    this.sub.connect(this.filter);
    this.filter.connect(this.gain).connect(this.pan).connect(destination);

    if (noise) {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 2600;
      bp.Q.value = 6;
      this.tyreGain = ctx.createGain();
      this.tyreGain.gain.value = 0;
      src.connect(bp).connect(this.tyreGain).connect(this.pan);
      src.start();
      this.noiseA = src;

      const src2 = ctx.createBufferSource();
      src2.buffer = noise;
      src2.loop = true;
      const bp2 = ctx.createBiquadFilter();
      bp2.type = "bandpass";
      bp2.frequency.value = 1500;
      bp2.Q.value = 9;
      this.driftGain = ctx.createGain();
      this.driftGain.gain.value = 0;
      src2.connect(bp2).connect(this.driftGain).connect(this.pan);
      src2.start();
      this.noiseB = src2;
    } else {
      this.tyreGain = ctx.createGain();
      this.driftGain = ctx.createGain();
    }

    this.oscA.start();
    this.oscB.start();
    this.sub.start();
  }

  update(p: {
    speed: number;
    drifting: boolean;
    boosting: boolean;
    offroad: boolean;
    volume: number;
    pan: number;
  }): void {
    const now = this.oscA.context.currentTime;
    const s = Math.max(0, Math.min(1.3, p.speed));
    const base = 46 + s * 210;
    this.oscA.frequency.setTargetAtTime(base, now, 0.05);
    this.oscB.frequency.setTargetAtTime(base * 1.007, now, 0.05);
    this.sub.frequency.setTargetAtTime(base * 0.5, now, 0.05);
    const cutoff = 380 + s * 2400 + (p.boosting ? 1600 : 0) + (p.offroad ? -200 : 0);
    this.filter.frequency.setTargetAtTime(cutoff, now, 0.08);

    const target = (0.03 + s * 0.12) * p.volume;
    this.gain.gain.setTargetAtTime(Math.max(0.0001, target), now, 0.08);
    this.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, p.pan)), now, 0.1);

    const tyre = (p.offroad ? 0.16 : 0.03) * p.volume;
    this.tyreGain.gain.setTargetAtTime(tyre, now, 0.1);
    this.driftGain.gain.setTargetAtTime((p.drifting ? 0.13 : 0) * p.volume, now, 0.06);
  }

  dispose(): void {
    try {
      this.oscA.stop();
      this.oscB.stop();
      this.sub.stop();
      // Looping noise sources never stop on their own — they would leak a
      // permanent node per kart per session.
      this.noiseA?.stop();
      this.noiseB?.stop();
    } catch {
      /* already stopped */
    }
    this.noiseA?.disconnect();
    this.noiseB?.disconnect();
    this.gain.disconnect();
    this.pan.disconnect();
    this.filter.disconnect();
    this.tyreGain.disconnect();
    this.driftGain.disconnect();
  }
}
