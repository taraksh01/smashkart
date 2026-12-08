/**
 * Renderer wrapper: owns the scene, the camera-facing post chain, and the
 * viewport maths for one or two split-screen players.
 */

import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

export type Quality = "low" | "medium" | "high" | "ultra";

export interface GraphicsOptions {
  quality: Quality;
  shadows: boolean;
  bloom: boolean;
  maxPixelRatio: number;
  /** MSAA sample count used by the post-processing render target. */
  samples: number;
  shadowMapSize: number;
}

export const QUALITY_PRESETS: Record<Quality, GraphicsOptions> = {
  low: { quality: "low", shadows: false, bloom: false, maxPixelRatio: 1, samples: 0, shadowMapSize: 512 },
  medium: { quality: "medium", shadows: true, bloom: true, maxPixelRatio: 1.25, samples: 2, shadowMapSize: 1024 },
  high: { quality: "high", shadows: true, bloom: true, maxPixelRatio: 1.75, samples: 4, shadowMapSize: 2048 },
  ultra: { quality: "ultra", shadows: true, bloom: true, maxPixelRatio: 2, samples: 4, shadowMapSize: 4096 },
};

export class View {
  readonly scene = new THREE.Scene();
  readonly renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private bloomPass: UnrealBloomPass;
  private outputPass: OutputPass;
  private width = 1;
  private height = 1;
  private players = 1;
  private opts: GraphicsOptions;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, opts: GraphicsOptions = QUALITY_PRESETS.high) {
    this.opts = opts;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: "high-performance",
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxPixelRatio));
    this.renderer.shadowMap.enabled = opts.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const rt = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: opts.samples,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.scene, new THREE.PerspectiveCamera());
    this.composer.addPass(this.renderPass);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.5, 0.85);
    this.bloomPass.enabled = opts.bloom;
    this.composer.addPass(this.bloomPass);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.disposed = true;
    });
  }

  get usesPost(): boolean {
    return this.opts.bloom;
  }

  setOptions(opts: GraphicsOptions): void {
    this.opts = opts;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxPixelRatio));
    this.renderer.shadowMap.enabled = opts.shadows;
    this.bloomPass.enabled = opts.bloom;
    this.bloomPass.strength = opts.quality === "ultra" ? 0.7 : 0.55;
    this.composer.setSize(this.width, Math.max(1, this.height / this.players));
    this.resize(this.width, this.height, true);
  }

  setExposure(value: number): void {
    this.renderer.toneMappingExposure = value;
  }

  setPlayers(n: number): void {
    this.players = Math.max(1, Math.min(2, n));
    this.composer.setSize(this.width, Math.max(1, this.height / this.players));
  }

  resize(width: number, height: number, force = false): void {
    if (!force && width === this.width && height === this.height) return;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height, false);
    const vh = Math.max(1, Math.floor(this.height / this.players));
    this.composer.setSize(this.width, vh);
    this.bloomPass.setSize(this.width, vh);
  }

  /** Draw the scene once per camera, splitting the canvas between them. */
  render(cameras: THREE.PerspectiveCamera[]): void {
    if (this.disposed) return;
    const n = Math.min(cameras.length, 2);
    const vh = Math.floor(this.height / n);
    this.renderer.setScissorTest(n > 1);
    for (let i = 0; i < n; i++) {
      const cam = cameras[i];
      // Camera 0 keeps the top half; camera 1 the bottom.
      const vy = this.height - vh * (i + 1);
      this.renderer.setViewport(0, vy, this.width, vh);
      this.renderer.setScissor(0, vy, this.width, vh);
      cam.aspect = this.width / vh;
      cam.updateProjectionMatrix();
      if (this.usesPost) {
        this.renderPass.camera = cam;
        this.composer.render();
      } else {
        this.renderer.render(this.scene, cam);
      }
    }
    this.renderer.setScissorTest(false);
  }

  dispose(): void {
    this.composer.dispose();
    this.renderer.dispose();
  }
}
