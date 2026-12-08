/**
 * Pooled particle effects and skid marks. One draw call for every particle in
 * flight, one instanced draw for the skid trail.
 */

import * as THREE from "three";
import { spriteMap } from "../render/textures.ts";

const MAX_PARTICLES = 1400;
const MAX_SKIDS = 420;

const PARTICLE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (420.0 / max(1.0, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const PARTICLE_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    float a = t.a * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

export interface BurstOptions {
  count?: number;
  color?: number;
  speed?: number;
  size?: number;
  life?: number;
  gravity?: number;
  spread?: number;
  additive?: boolean;
  drag?: number;
  /** Upward bias, -1..1. */
  lift?: number;
}

function linearColor(hex: number): THREE.Color {
  return new THREE.Color(hex).convertSRGBToLinear();
}

export class Effects {
  readonly group = new THREE.Group();
  private points: THREE.Points;
  private positions: Float32Array;
  private colors: Float32Array;
  private sizes: Float32Array;
  private alphas: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private baseSize: Float32Array;
  private cursor = 0;
  private active = 0;

  private skids: THREE.InstancedMesh;
  private skidCursor = 0;
  private skidMatrix = new THREE.Matrix4();
  private skidScale = new THREE.Vector3(1, 1, 1);

  constructor(shadows: boolean) {
    this.positions = new Float32Array(MAX_PARTICLES * 3);
    this.colors = new Float32Array(MAX_PARTICLES * 3);
    this.sizes = new Float32Array(MAX_PARTICLES);
    this.alphas = new Float32Array(MAX_PARTICLES);
    this.vel = new Float32Array(MAX_PARTICLES * 3);
    this.life = new Float32Array(MAX_PARTICLES);
    this.maxLife = new Float32Array(MAX_PARTICLES);
    this.grav = new Float32Array(MAX_PARTICLES);
    this.drag = new Float32Array(MAX_PARTICLES);
    this.baseSize = new Float32Array(MAX_PARTICLES);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aColor", new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aSize", new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("aAlpha", new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, MAX_PARTICLES);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: spriteMap(0xffffff, 64, 1.6) } },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.group.add(this.points);

    // Skid marks: dark quads laid flat on the road.
    const skidGeo = new THREE.PlaneGeometry(0.36, 0.9);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x08090b,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.skids = new THREE.InstancedMesh(skidGeo, skidMat, MAX_SKIDS);
    this.skids.frustumCulled = false;
    this.skids.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.skidMatrix.makeScale(0, 0, 0);
    for (let i = 0; i < MAX_SKIDS; i++) this.skids.setMatrixAt(i, this.skidMatrix);
    this.skids.instanceMatrix.needsUpdate = true;
    this.skids.renderOrder = 1;
    this.group.add(this.skids);
    void shadows;
  }

  burst(x: number, y: number, z: number, o: BurstOptions = {}): void {
    const count = o.count ?? 14;
    const color = linearColor(o.color ?? 0xffffff);
    const speed = o.speed ?? 6;
    const size = o.size ?? 0.6;
    const life = o.life ?? 0.7;
    const gravity = o.gravity ?? -6;
    const spread = o.spread ?? 1;
    const lift = o.lift ?? 0.4;
    const drag = o.drag ?? 1.6;
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_PARTICLES;
      this.active = Math.min(MAX_PARTICLES, this.active + 1);
      const i3 = i * 3;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(1 - Math.random() * spread);
      const s = speed * (0.4 + Math.random() * 0.8);
      const sx = Math.sin(phi) * Math.cos(theta);
      const sz = Math.sin(phi) * Math.sin(theta);
      const sy = Math.cos(phi);
      this.positions[i3] = x + sx * 0.2;
      this.positions[i3 + 1] = y + sy * 0.2 + lift;
      this.positions[i3 + 2] = z + sz * 0.2;
      this.vel[i3] = sx * s;
      this.vel[i3 + 1] = sy * s + lift * speed;
      this.vel[i3 + 2] = sz * s;
      const variation = 0.75 + Math.random() * 0.5;
      this.colors[i3] = color.r * variation;
      this.colors[i3 + 1] = color.g * variation;
      this.colors[i3 + 2] = color.b * variation;
      this.baseSize[i] = size * (0.6 + Math.random() * 0.8);
      this.sizes[i] = this.baseSize[i];
      this.alphas[i] = 1;
      const l = life * (0.6 + Math.random() * 0.8);
      this.life[i] = l;
      this.maxLife[i] = l;
      this.grav[i] = gravity;
      this.drag[i] = drag;
    }
    this.markDirty();
  }

  /** Continuous emission used for tyre smoke and dust. */
  spray(x: number, y: number, z: number, color: number, amount: number, size = 0.9): void {
    this.burst(x, y, z, {
      count: Math.max(1, Math.round(amount)),
      color,
      speed: 1.6,
      size,
      life: 0.55,
      gravity: 0.4,
      spread: 0.9,
      lift: 0.5,
      drag: 2.4,
    });
  }

  explosion(x: number, y: number, z: number): void {
    this.burst(x, y, z, { count: 34, color: 0xffb03a, speed: 15, size: 1.5, life: 0.55, gravity: -4 });
    this.burst(x, y, z, { count: 20, color: 0xff4d3d, speed: 9, size: 2.1, life: 0.9, gravity: -2 });
    this.burst(x, y, z, { count: 16, color: 0x2a2a2a, speed: 6, size: 2.6, life: 1.4, gravity: -1.2 });
  }

  skid(x: number, y: number, z: number, heading: number, width = 1): void {
    const m = this.skidMatrix;
    m.makeRotationY(heading);
    this.skidScale.set(width, 1, 1);
    m.scale(this.skidScale);
    m.setPosition(x, y + 0.03, z);
    this.skids.setMatrixAt(this.skidCursor, m);
    this.skidCursor = (this.skidCursor + 1) % MAX_SKIDS;
    this.skids.instanceMatrix.needsUpdate = true;
  }

  private markDirty(): void {
    const g = this.points.geometry;
    (g.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute("aColor") as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute("aSize") as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute("aAlpha") as THREE.BufferAttribute).needsUpdate = true;
  }

  update(dt: number): void {
    let alive = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.life[i] <= 0) {
        this.alphas[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        continue;
      }
      alive++;
      const i3 = i * 3;
      const damp = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i3] *= damp;
      this.vel[i3 + 1] = this.vel[i3 + 1] * damp + this.grav[i] * dt;
      this.vel[i3 + 2] *= damp;
      this.positions[i3] += this.vel[i3] * dt;
      this.positions[i3 + 1] += this.vel[i3 + 1] * dt;
      this.positions[i3 + 2] += this.vel[i3 + 2] * dt;
      const t = this.life[i] / this.maxLife[i];
      this.alphas[i] = Math.min(1, t * 1.7);
      this.sizes[i] = this.baseSize[i] * (0.35 + t * 0.65);
    }
    this.active = alive;
    if (alive > 0) this.markDirty();
  }

  clear(): void {
    this.life.fill(0);
    this.alphas.fill(0);
    this.sizes.fill(0);
    this.markDirty();
    this.skidMatrix.makeScale(0, 0, 0);
    for (let i = 0; i < MAX_SKIDS; i++) this.skids.setMatrixAt(i, this.skidMatrix);
    this.skids.instanceMatrix.needsUpdate = true;
    this.skidCursor = 0;
  }

  dispose(): void {
    this.points.geometry.dispose();
    const mat = this.points.material as THREE.ShaderMaterial;
    (mat.uniforms.uMap.value as THREE.Texture | null)?.dispose();
    mat.dispose();
    this.skids.geometry.dispose();
    (this.skids.material as THREE.Material).dispose();
  }
}
