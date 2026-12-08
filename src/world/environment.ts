/**
 * Sky, lighting and terrain. Terrain height is pulled toward the track centre so
 * the road never floats: the ground meets the road surface where they touch and
 * relaxes into rolling hills away from it.
 */

import * as THREE from "three";
import type { Theme } from "../sim/tracks.ts";
import type { Track } from "../sim/track.ts";
import { fbm, groundMap, spriteMap } from "../render/textures.ts";
import { tileNoise } from "../render/textures.ts";

const SKY_VERT = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uBottom;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uHaze;
  varying vec3 vWorld;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float cloudFbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) { v += amp * vnoise(p); p *= 2.03; amp *= 0.5; }
    return v;
  }
  void main() {
    vec3 dir = normalize(vWorld);
    float h = dir.y;
    vec3 col = mix(uHorizon, uTop, smoothstep(0.0, 0.6, h));
    col = mix(col, uBottom, smoothstep(0.02, -0.4, h));
    float d = max(dot(dir, normalize(uSunDir)), 0.0);
    col += uSunColor * pow(d, 320.0) * 4.0;
    col += uSunColor * pow(d, 10.0) * uHaze;
    col += uSunColor * pow(max(0.0, 1.0 - abs(h) * 3.0), 2.0) * uHaze * 0.25;

    // Soft cloud band above the horizon so the sky isn't a flat gradient.
    vec2 uv = dir.xz / max(0.06, abs(h) + 0.22) * 1.5;
    float cl = cloudFbm(uv + vec2(1.7, 4.3));
    float band = smoothstep(0.02, 0.45, h) * (1.0 - smoothstep(0.55, 0.95, h));
    float cover = clamp((cl - 0.46) * 2.2, 0.0, 1.0) * band * uHaze * 0.55;
    col = mix(col, mix(col * 0.86, uSunColor, 0.35) + 0.06, cover);

    // Dither to hide banding in the smooth gradient.
    col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(col, 1.0);
  }
`;

function linear(hex: number): THREE.Color {
  return new THREE.Color(hex).convertSRGBToLinear();
}

export class Environment {
  readonly group = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  private sky: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private sunDir = new THREE.Vector3();
  private water?: THREE.Mesh;
  private particles?: THREE.Points;
  private particleVel = new Float32Array(0);
  private particleBox = 260;
  private theme: Theme;
  private time = 0;
  private glow?: THREE.Sprite;
  private sunOffset = new THREE.Vector3();

  constructor(theme: Theme, track: Track, shadows: boolean, shadowMapSize: number) {
    this.theme = theme;

    const bounds = track.bounds;
    const spanX = bounds.maxX - bounds.minX;
    const spanZ = bounds.maxZ - bounds.minZ;
    const radius = Math.max(spanX, spanZ) * 0.5 + 220;
    const center = new THREE.Vector3(
      (bounds.minX + bounds.maxX) / 2,
      0,
      (bounds.minZ + bounds.maxZ) / 2,
    );

    // --- Sky dome -----------------------------------------------------------
    this.sunDir.set(
      Math.cos(theme.sunElevation) * Math.cos(theme.sunAzimuth),
      Math.sin(theme.sunElevation),
      Math.cos(theme.sunElevation) * Math.sin(theme.sunAzimuth),
    ).normalize();

    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTop: { value: linear(theme.skyTop) },
        uHorizon: { value: linear(theme.skyHorizon) },
        uBottom: { value: linear(theme.skyBottom) },
        uSunDir: { value: this.sunDir.clone() },
        uSunColor: { value: linear(theme.glow) },
        uHaze: { value: theme.id === "city" ? 0.5 : 0.9 },
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(radius * 4, 40, 24), this.skyMat);
    this.sky.frustumCulled = false;
    this.group.add(this.sky);

    // --- Lights -------------------------------------------------------------
    const hemi = new THREE.HemisphereLight(theme.ambient, theme.ground, theme.ambientIntensity);
    this.group.add(hemi);

    this.sun = new THREE.DirectionalLight(theme.sunColor, theme.sunIntensity);
    this.sun.position.copy(this.sunDir).multiplyScalar(radius * 0.8).add(center);
    this.sun.target.position.copy(center);
    this.group.add(this.sun);
    this.group.add(this.sun.target);
    // A compact shadow box that follows the action: crisp contact shadows
    // without re-rendering the whole circuit's shadow map every frame.
    const shadowSpan = 85;
    this.sunOffset.copy(this.sunDir).multiplyScalar(520);
    this.sun.castShadow = shadows;
    if (shadows) {
      this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      const cam = this.sun.shadow.camera;
      cam.left = -shadowSpan;
      cam.right = shadowSpan;
      cam.top = shadowSpan;
      cam.bottom = -shadowSpan;
      cam.near = 1;
      cam.far = 1200;
      cam.updateProjectionMatrix();
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.6;
    }

    // --- Terrain ------------------------------------------------------------
    this.group.add(this.buildTerrain(theme, track, center, radius));

    if (theme.water) this.buildWater(theme, track, center, radius);
    if (theme.mountains) this.buildMountains(theme, center, radius);
    this.buildParticles(theme, center);
    this.buildSunGlow(theme, radius);
  }

  private buildTerrain(theme: Theme, track: Track, center: THREE.Vector3, radius: number): THREE.Object3D {
    const grid = 96;
    const span = radius * 2.1;
    const geo = new THREE.PlaneGeometry(span, span, grid, grid);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);

    const isSnow = theme.id === "alpine";
    const isCanyon = theme.id === "canyon";

    // Vertex colours tint the ground map, so they must average out to ~1.0
    // luminance, otherwise the map gets multiplied by its own colour and the
    // terrain goes black.
    const baseColor = new THREE.Color(theme.ground).convertSRGBToLinear();
    const lum = Math.max(
      0.0001,
      0.2126 * baseColor.r + 0.7152 * baseColor.g + 0.0722 * baseColor.b,
    );
    const hue = baseColor.clone().multiplyScalar(1 / lum);
    const white = new THREE.Color(1, 1, 1);
    const tint = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + center.x;
      const z = pos.getZ(i) + center.z;
      const near = track.nearest(x, z);
      const dist = Math.abs(near.lateral);
      const trackY = track.sampleAt(near.s).y;
      const falloff = Math.exp(-Math.pow(Math.max(0, dist - 26) / 74, 2));
      const hills =
        (fbm((x + 4000) / 520, (z + 4000) / 520, 6, 91, 4) - 0.5) * (isCanyon ? 78 : 46) +
        (fbm((x + 4000) / 140, (z + 4000) / 140, 5, 17, 3) - 0.5) * 12;
      const base = trackY - 3.2;
      const target = trackY - 0.35;
      const h = base + (target - base) * falloff + hills * (1 - falloff);
      pos.setY(i, h - center.y * 0);

      // Vertex colour: blend ground tone with a lighter top for sloped ground.
      const t = THREE.MathUtils.clamp((h - base + 40) / 120, 0, 1);
      const c = tint.copy(hue).multiplyScalar(0.7 + t * 0.6);
      if (isSnow) c.lerp(white, 0.5);
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();

    const map = groundMap(theme.ground, {
      snow: isSnow,
      rocky: isCanyon,
      grass: theme.id === "coast",
      wet: theme.id === "city",
    });
    map.repeat.set(140, 140);
    const mat = new THREE.MeshStandardMaterial({
      map,
      vertexColors: true,
      roughness: isSnow ? 0.72 : 0.95,
      metalness: 0.02,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(center.x, 0, center.z);
    mesh.receiveShadow = true;
    mesh.name = "terrain";
    return mesh;
  }

  private buildWater(theme: Theme, track: Track, center: THREE.Vector3, radius: number): void {
    const geo = new THREE.PlaneGeometry(radius * 6, radius * 6, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(theme.waterColor),
      roughness: 0.12,
      metalness: 0.55,
      transparent: true,
      opacity: 0.9,
    });
    this.water = new THREE.Mesh(geo, mat);
    const minY = track.samples.reduce((m, s) => Math.min(m, s.y), Infinity);
    this.water.position.set(center.x, minY - 16, center.z);
    this.water.receiveShadow = false;
    this.group.add(this.water);
  }

  private buildMountains(theme: Theme, center: THREE.Vector3, radius: number): void {
    const count = theme.id === "canyon" ? 26 : 34;
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(theme.mountainColor),
      roughness: 1,
      flatShading: true,
      fog: true,
    });
    const geo = new THREE.ConeGeometry(1, 1, 5, 1);
    const inst = new THREE.InstancedMesh(geo, mat, count * 2);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    let idx = 0;
    for (let ring = 0; ring < 2; ring++) {
      const r = radius * (1.35 + ring * 0.7);
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + ring * 0.13;
        const jitter = 0.86 + tileNoise(i * 1.7, ring * 3.1, 64, 5) * 0.4;
        const h = radius * (0.28 + tileNoise(i * 0.9, ring * 7.7, 64, 8) * 0.42) * (ring === 0 ? 1 : 1.25);
        p.set(center.x + Math.cos(a) * r * jitter, -radius * 0.06, center.z + Math.sin(a) * r * jitter);
        s.set(radius * (0.5 + jitter * 0.4), h, radius * (0.5 + jitter * 0.4));
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), a);
        m.compose(p, q, s);
        inst.setMatrixAt(idx++, m);
      }
    }
    inst.count = idx;
    inst.frustumCulled = false;
    this.group.add(inst);
  }

  private buildSunGlow(theme: Theme, radius: number): void {
    const tex = spriteMap(theme.glow, 128, 3);
    const mat = new THREE.SpriteMaterial({
      map: tex,
      color: new THREE.Color(theme.glow),
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.glow = new THREE.Sprite(mat);
    this.glow.scale.setScalar(radius * 0.32);
    this.glow.frustumCulled = false;
    this.group.add(this.glow);
  }

  private buildParticles(theme: Theme, center: THREE.Vector3): void {
    if (theme.particle === "none") return;
    const count = theme.particle === "rain" ? 1400 : 900;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    this.particleVel = new Float32Array(count);
    const box = this.particleBox;
    const rng = (i: number, s: number) => tileNoise(i * 0.371, s * 1.31, 4096, s);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (rng(i, 1) - 0.5) * box;
      positions[i * 3 + 1] = rng(i, 2) * box * 0.7;
      positions[i * 3 + 2] = (rng(i, 3) - 0.5) * box;
      this.particleVel[i] = 4 + rng(i, 4) * 9;
    }
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

    const colorMap: Record<string, number> = {
      snow: 0xffffff,
      dust: 0xd9b483,
      rain: 0xa8c8e0,
      sparks: 0xffa040,
    };
    const tex = spriteMap(colorMap[theme.particle] ?? 0xffffff, 32, 4);
    const mat = new THREE.PointsMaterial({
      map: tex,
      size: theme.particle === "rain" ? 1.1 : theme.particle === "snow" ? 1.5 : 0.9,
      transparent: true,
      opacity: theme.particle === "rain" ? 0.45 : 0.7,
      depthWrite: false,
      sizeAttenuation: true,
      blending: theme.particle === "dust" ? THREE.NormalBlending : THREE.AdditiveBlending,
      fog: true,
    });
    this.particles = new THREE.Points(geo, mat);
    this.particles.frustumCulled = false;
    this.particles.position.copy(center);
    this.group.add(this.particles);
  }

  /** Keep the sky, sun glow and weather centred on the active camera. */
  update(dt: number, camera: THREE.Camera): void {
    this.time += dt;
    this.sky.position.copy(camera.position);
    if (this.sun.castShadow) {
      // Keep the shadow frustum on the player so the ortho box stays small.
      this.sun.position.copy(camera.position).add(this.sunOffset);
      this.sun.target.position.copy(camera.position);
      this.sun.target.updateMatrixWorld();
    }
    if (this.glow) {
      this.glow.position.copy(camera.position).addScaledVector(this.sunDir, 3200);
    }
    if (this.particles) {
      this.particles.position.x = camera.position.x;
      this.particles.position.z = camera.position.z;
      this.particles.position.y = camera.position.y - this.particleBox * 0.25;
      const pos = this.particles.geometry.attributes.position as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      const box = this.particleBox;
      for (let i = 0; i < this.particleVel.length; i++) {
        if (this.theme.particle === "rain") {
          arr[i * 3 + 1] -= this.particleVel[i] * dt * 6;
          arr[i * 3] += dt * 6;
        } else {
          arr[i * 3 + 1] -= this.particleVel[i] * dt;
          arr[i * 3] += Math.sin(this.time * 0.7 + i) * dt * 2.2;
        }
        if (arr[i * 3 + 1] < 0) arr[i * 3 + 1] += box * 0.7;
        if (arr[i * 3] > box * 0.5) arr[i * 3] -= box;
      }
      pos.needsUpdate = true;
    }
    if (this.water) {
      const m = this.water.material as THREE.MeshStandardMaterial;
      m.roughness = 0.1 + Math.sin(this.time * 0.4) * 0.035;
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach(disposeMaterial);
      else if (mat) disposeMaterial(mat);
    });
  }
}

/** Dispose a material and the textures it owns — material.dispose() frees none. */
function disposeMaterial(m: THREE.Material): void {
  const slots = m as unknown as Record<string, THREE.Texture | undefined>;
  for (const key of ["map", "emissiveMap", "normalMap", "roughnessMap", "metalnessMap", "alphaMap", "aoMap"]) {
    const tex = slots[key];
    if (tex) tex.dispose();
  }
  m.dispose();
}
