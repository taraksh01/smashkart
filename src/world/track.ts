/**
 * Turns a simulated centreline into a rendered circuit: road, kerbs, run-off,
 * barriers, start gantry, boost pads, ramps, billboards and scenery.
 */

import * as THREE from "three";
import type { Track, TrackSample } from "../sim/track.ts";
import type { PropKind, Theme } from "../sim/tracks.ts";
import { Rng } from "../sim/rng.ts";
import {
  asphaltMap,
  bannerMap,
  checkerMap,
  chevronMap,
  crateMap,
  groundMap,
  stripeMap,
} from "../render/textures.ts";

export interface TrackWorld {
  group: THREE.Group;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

function buildRibbon(
  samples: TrackSample[],
  edgeA: (s: TrackSample) => number,
  edgeB: (s: TrackSample) => number,
  yA: (s: TrackSample) => number,
  yB: (s: TrackSample) => number,
  uvScale: number,
): THREE.BufferGeometry {
  const n = samples.length;
  const positions = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const a = edgeA(s);
    const b = edgeB(s);
    positions[i * 6 + 0] = s.x + s.nx * a;
    positions[i * 6 + 1] = s.y + yA(s);
    positions[i * 6 + 2] = s.z + s.nz * a;
    positions[i * 6 + 3] = s.x + s.nx * b;
    positions[i * 6 + 4] = s.y + yB(s);
    positions[i * 6 + 5] = s.z + s.nz * b;
    uvs[i * 4 + 0] = a / uvScale;
    uvs[i * 4 + 1] = s.s / uvScale;
    uvs[i * 4 + 2] = b / uvScale;
    uvs[i * 4 + 3] = s.s / uvScale;
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a0 = i * 2;
    const b0 = i * 2 + 1;
    const a1 = j * 2;
    const b1 = j * 2 + 1;
    indices.push(a0, a1, b0, b0, a1, b1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface PropPart {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  local: THREE.Matrix4;
}

function localMatrix(
  px: number,
  py: number,
  pz: number,
  sx = 1,
  sy = 1,
  sz = 1,
  rx = 0,
): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  m.compose(
    new THREE.Vector3(px, py, pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)),
    new THREE.Vector3(sx, sy, sz),
  );
  return m;
}

export function buildTrackWorld(
  track: Track,
  theme: Theme,
  shadows: boolean,
  detail: boolean,
): TrackWorld {
  const group = new THREE.Group();
  group.name = "track";
  const samples = track.samples;
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T): T => {
    disposables.push(x);
    return x;
  };

  // --- Road, kerbs, run-off -------------------------------------------------
  const roadTex = keep(asphaltMap(track.def.roadColor));
  roadTex.repeat.set(1, 1);
  const roadMat = keep(new THREE.MeshStandardMaterial({
    map: roadTex,
    roughness: theme.id === "city" ? 0.42 : 0.92,
    metalness: theme.id === "city" ? 0.14 : 0.02,
    color: 0xffffff,
  }));
  const road = new THREE.Mesh(keep(buildRibbon(samples, (s) => s.width, (s) => -s.width, () => 0.02, () => 0.02, 9)), roadMat);
  road.receiveShadow = shadows;
  road.name = "road";
  group.add(road);

  const kerbTex = keep(stripeMap(theme.kerb1, theme.kerb2, 2));
  kerbTex.repeat.set(1, 1);
  const kerbMat = keep(new THREE.MeshStandardMaterial({
    map: kerbTex,
    roughness: 0.7,
  }));
  const kerbL = new THREE.Mesh(
    keep(buildRibbon(samples, (s) => s.width + 1.7, (s) => s.width, () => 0.0, () => 0.05, 1.6)),
    kerbMat,
  );
  const kerbR = new THREE.Mesh(
    keep(buildRibbon(samples, (s) => -s.width, (s) => -s.width - 1.7, () => 0.05, () => 0.0, 1.6)),
    kerbMat,
  );
  kerbL.receiveShadow = shadows;
  kerbR.receiveShadow = shadows;
  group.add(kerbL, kerbR);

  const apronTex = keep(
    groundMap(theme.ground, {
      grass: theme.id === "coast",
      rocky: theme.id === "canyon",
      snow: theme.id === "alpine",
    }),
  );
  apronTex.repeat.set(6, 6);
  const apronMat = keep(new THREE.MeshStandardMaterial({
    map: apronTex,
    roughness: 0.98,
  }));
  const apronL = new THREE.Mesh(
    keep(buildRibbon(samples, (s) => s.width + 11, (s) => s.width + 1.7, () => -0.5, () => -0.02, 6)),
    apronMat,
  );
  const apronR = new THREE.Mesh(
    keep(buildRibbon(samples, (s) => -s.width - 1.7, (s) => -s.width - 11, () => -0.02, () => -0.5, 6)),
    apronMat,
  );
  apronL.receiveShadow = shadows;
  apronR.receiveShadow = shadows;
  group.add(apronL, apronR);

  // --- Barriers -------------------------------------------------------------
  const step = Math.max(1, Math.round(4.4 / track.spacing));
  const perSide = Math.ceil(samples.length / step);
  const barrierGeo = keep(new THREE.BoxGeometry(0.34, 0.78, 4.6));
  const barrierMat = keep(new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.08, vertexColors: false }));
  const barrierCount = perSide * 2;
  const barriers = new THREE.InstancedMesh(barrierGeo, barrierMat, barrierCount);
  const m4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();
  const colorA = new THREE.Color(theme.wall);
  const colorB = new THREE.Color(theme.wallAccent);
  let bi = 0;
  for (const side of [1, -1]) {
    for (let i = 0; i < samples.length; i += step) {
      const s = samples[i];
      const lateral = side * (s.width + 1.5);
      pos.set(s.x + s.nx * lateral, s.y + 0.4, s.z + s.nz * lateral);
      quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(s.dx, s.dz));
      m4.compose(pos, quat, scale);
      barriers.setMatrixAt(bi, m4);
      barriers.setColorAt(bi, Math.floor(i / step) % 2 === 0 ? colorA : colorB);
      bi++;
    }
  }
  barriers.count = bi;
  barriers.instanceMatrix.needsUpdate = true;
  if (barriers.instanceColor) barriers.instanceColor.needsUpdate = true;
  barriers.castShadow = shadows && detail;
  barriers.receiveShadow = shadows;
  group.add(barriers);

  // --- Boost pads -----------------------------------------------------------
  const boostTex = keep(chevronMap(0x2fd8bb));
  const boostMat = keep(new THREE.MeshBasicMaterial({
    map: boostTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  }));
  const padGeo = keep(new THREE.PlaneGeometry(1, 1));
  const pads: THREE.Mesh[] = [];
  for (const pad of track.boostPads) {
    const mesh = new THREE.Mesh(padGeo, boostMat);
    mesh.rotation.set(-Math.PI / 2, 0, 0);
    mesh.position.set(pad.x, pad.y + 0.06, pad.z);
    mesh.scale.set(pad.width, pad.length, 1);
    mesh.rotation.z = -pad.heading;
    mesh.renderOrder = 2;
    group.add(mesh);
    pads.push(mesh);
  }

  // --- Ramps ----------------------------------------------------------------
  const rampMat = keep(new THREE.MeshStandardMaterial({ color: new THREE.Color(theme.wallAccent), roughness: 0.6, metalness: 0.1 }));
  const rampGeo = keep(makeWedge(10, 1.9, 7));
  for (const ramp of track.ramps) {
    const mesh = new THREE.Mesh(rampGeo, rampMat);
    mesh.position.set(ramp.x, ramp.y + 0.02, ramp.z);
    mesh.rotation.y = Math.atan2(Math.sin(ramp.heading), Math.cos(ramp.heading));
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    group.add(mesh);
  }

  // --- Start line & gantry --------------------------------------------------
  const startSample = samples[0];
  const lineTex = keep(checkerMap(0xf4f7fa, 0x121417, 8));
  lineTex.repeat.set(Math.max(2, Math.round(startSample.width * 2 / 2.2)), 2);
  const lineMat = keep(new THREE.MeshStandardMaterial({ map: lineTex, roughness: 0.8 }));
  const lineGeo = keep(new THREE.PlaneGeometry(startSample.width * 2, 4.4, 1, 1));
  lineGeo.rotateX(-Math.PI / 2);
  const startLine = new THREE.Mesh(lineGeo, lineMat);
  startLine.position.set(startSample.x, startSample.y + 0.05, startSample.z);
  startLine.rotation.y = Math.atan2(startSample.dx, startSample.dz);
  startLine.receiveShadow = shadows;
  group.add(startLine);

  const gantry = new THREE.Group();
  const postMat = keep(new THREE.MeshStandardMaterial({ color: 0x1b2028, roughness: 0.4, metalness: 0.5 }));
  const beamTex = keep(bannerMap(0, 1024, 192));
  const beamMat = keep(new THREE.MeshStandardMaterial({ map: beamTex, roughness: 0.5, emissive: new THREE.Color(0x222222), emissiveIntensity: 0.25 }));
  const halfW = startSample.width + 4;
  const postGeo = keep(new THREE.BoxGeometry(1.1, 9, 1.1));
  const postL = new THREE.Mesh(postGeo, postMat);
  const postR = new THREE.Mesh(postGeo, postMat);
  postL.position.set(startSample.nx * halfW, 4.5, startSample.nz * halfW);
  postR.position.set(-startSample.nx * halfW, 4.5, -startSample.nz * halfW);
  const trussGeo = keep(new THREE.BoxGeometry(halfW * 2 + 1.2, 0.7, 0.6));
  const beam = new THREE.Mesh(trussGeo, postMat);
  beam.position.y = 9.3;
  // A checkered banner hangs beneath the truss so the gantry reads as a start
  // gate instead of a black plank across the sky.
  const bannerGeo = keep(new THREE.PlaneGeometry(halfW * 2, 2.4, 1, 1));
  const banner = new THREE.Mesh(bannerGeo, beamMat);
  banner.position.set(0, 7.7, 0);
  // Face the oncoming karts, otherwise the text reads mirrored on approach.
  banner.rotation.y = Math.PI;
  banner.material.side = THREE.DoubleSide;
  gantry.add(postL, postR, beam, banner);
  gantry.position.set(startSample.x, startSample.y, startSample.z);
  gantry.rotation.y = Math.atan2(startSample.dx, startSample.dz);
  gantry.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
    }
  });
  group.add(gantry);

  // --- Billboards -----------------------------------------------------------
  const rng = new Rng(hashString(track.def.id));
  const billboardGroup = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const s = (i / 6 + rng.float() * 0.05) * track.length;
    const sm = track.sampleAt(s);
    const side = i % 2 === 0 ? 1 : -1;
    const lateral = side * (sm.width + rng.range(11, 20));
    const board = new THREE.Group();
    const tex = keep(bannerMap(i + 1));
    const panel = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(13, 4.6)),
      keep(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, side: THREE.DoubleSide })),
    );
    panel.position.y = 4.4;
    const legGeo = keep(new THREE.BoxGeometry(0.4, 4.4, 0.4));
    const legMat = keep(new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.7 }));
    const legA = new THREE.Mesh(legGeo, legMat);
    legA.position.set(-4.6, 2.2, 0);
    const legB = new THREE.Mesh(legGeo, legMat);
    legB.position.set(4.6, 2.2, 0);
    board.add(panel, legA, legB);
    board.position.set(sm.x + sm.nx * lateral, sm.y, sm.z + sm.nz * lateral);
    board.rotation.y = Math.atan2(sm.nx, sm.nz) + (side > 0 ? Math.PI : 0);
    board.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.castShadow = shadows;
    });
    billboardGroup.add(board);
  }
  group.add(billboardGroup);

  // --- Scenery --------------------------------------------------------------
  const scenery = buildScenery(track, theme, rng, shadows, detail, keep);
  group.add(scenery);

  return {
    group,
    update(dt: number, elapsed: number) {
      boostTex.offset.y = (boostTex.offset.y - dt * 1.6) % 1;
      const pulse = 0.75 + Math.sin(elapsed * 3) * 0.2;
      boostMat.opacity = pulse;
    },
    dispose() {
      for (const d of disposables) d.dispose();
      group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if ((mesh as THREE.InstancedMesh).isInstancedMesh) (mesh as THREE.InstancedMesh).dispose();
      });
    },
  };
}

function makeWedge(width: number, height: number, length: number): THREE.BufferGeometry {
  // A ramp: rises from 0 at the back to `height` at the lip.
  const hw = width / 2;
  const hl = length / 2;
  const v = new Float32Array([
    -hw, 0, -hl, hw, 0, -hl, hw, 0, hl, -hw, 0, hl, // base
    -hw, height, hl, hw, height, hl, // lip
  ]);
  const idx = [
    0, 2, 1, 0, 3, 2, // bottom
    3, 4, 2, 2, 4, 5, // top ramp face
    0, 1, 5, 0, 5, 4, // back face
    0, 4, 3, // left
    1, 2, 5, // right
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(v, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildScenery(
  track: Track,
  theme: Theme,
  rng: Rng,
  shadows: boolean,
  detail: boolean,
  keep: <T extends { dispose(): void }>(x: T) => T,
): THREE.Group {
  const group = new THREE.Group();
  const materials = sceneryMaterials(theme, keep);
  const partsFor = (kind: PropKind): PropPart[] => propParts(kind, materials, keep);

  const target = Math.round((detail ? 170 : 70) * theme.propDensity);
  type Placement = { kind: PropKind; m: THREE.Matrix4 };
  const placements: Placement[] = [];
  const placed: number[] = [];
  const kinds = theme.props;

  for (let attempt = 0; attempt < target * 6 && placements.length < target; attempt++) {
    const s = rng.range(0, track.length);
    const side = rng.sign();
    const sm = track.sampleAt(s);
    const lateral = side * rng.range(sm.width + 8, sm.width + 95);
    const x = sm.x + sm.nx * lateral;
    const z = sm.z + sm.nz * lateral;
    const near = track.nearest(x, z);
    if (Math.abs(near.lateral) < near.width + 6) continue;

    const kind = rng.pick(kinds);
    const minGap = kind === "building" ? 22 : kind === "rock" || kind === "snowrock" ? 3 : 8;
    let tooClose = false;
    for (let i = 0; i < placed.length; i += 2) {
      const dx = placed[i] - x;
      const dz = placed[i + 1] - z;
      if (dx * dx + dz * dz < minGap * minGap) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const scale = kind === "building" ? rng.range(0.7, 1.6) : rng.range(0.75, 1.5);
    const rot = rng.range(0, Math.PI * 2);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, sm.y + 0.02, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot),
      new THREE.Vector3(scale, scale, scale),
    );
    placements.push({ kind, m });
    placed.push(x, z);
  }

  // Group placements by kind so each prop part becomes one instanced draw.
  const byKind = new Map<PropKind, THREE.Matrix4[]>();
  for (const p of placements) {
    let arr = byKind.get(p.kind);
    if (!arr) byKind.set(p.kind, (arr = []));
    arr.push(p.m);
  }

  const tmp = new THREE.Matrix4();
  for (const [kind, mats] of byKind) {
    const parts = partsFor(kind);
    for (const part of parts) {
      const inst = new THREE.InstancedMesh(part.geo, part.mat, mats.length);
      for (let i = 0; i < mats.length; i++) {
        tmp.multiplyMatrices(mats[i], part.local);
        inst.setMatrixAt(i, tmp);
      }
      inst.instanceMatrix.needsUpdate = true;
      // Only the big scenery casts shadows; small props would be wasted work.
      inst.castShadow = shadows && detail && (kind === "building" || kind === "pine" || kind === "palm");
      inst.receiveShadow = shadows;
      inst.frustumCulled = true;
      group.add(inst);
    }
  }
  return group;
}

function sceneryMaterials(theme: Theme, keep: <T extends { dispose(): void }>(x: T) => T) {
  const snow = theme.id === "alpine";
  const city = theme.id === "city";
  return {
    trunk: keep(new THREE.MeshStandardMaterial({ color: snow ? 0x4a3a30 : 0x5a4030, roughness: 0.95 })),
    needle: keep(new THREE.MeshStandardMaterial({ color: snow ? 0x2d5a45 : 0x2f6b3a, roughness: 0.9, flatShading: true })),
    frond: keep(new THREE.MeshStandardMaterial({ color: 0x2f8a4a, roughness: 0.85, flatShading: true, side: THREE.DoubleSide })),
    rock: keep(new THREE.MeshStandardMaterial({ color: snow ? 0xdfe8f0 : 0x8a8078, roughness: 1, flatShading: true })),
    cactus: keep(new THREE.MeshStandardMaterial({ color: 0x3f7a45, roughness: 0.85 })),
    wall: keep(new THREE.MeshStandardMaterial({ color: city ? 0x2a3040 : 0xb8b2a8, roughness: 0.8 })),
    window: keep(
      new THREE.MeshStandardMaterial({
        color: 0x0a1020,
        emissive: new THREE.Color(city ? 0x2fd8bb : 0x223344),
        emissiveIntensity: city ? 0.9 : 0.15,
        roughness: 0.25,
        metalness: 0.4,
      }),
    ),
    crate: keep(new THREE.MeshStandardMaterial({ map: crateMap(0x8a6b3f), roughness: 0.85 })),
    lamp: keep(new THREE.MeshStandardMaterial({ color: 0x30363f, roughness: 0.5, metalness: 0.6 })),
    lampGlow: keep(
      new THREE.MeshStandardMaterial({ color: 0xfff2c0, emissive: new THREE.Color(0xffd27a), emissiveIntensity: 2.2 }),
    ),
  };
}

type SceneryMats = ReturnType<typeof sceneryMaterials>;

function propParts(kind: PropKind, mat: SceneryMats, keep: <T extends { dispose(): void }>(x: T) => T): PropPart[] {
  switch (kind) {
    case "pine":
      return [
        { geo: keep(new THREE.CylinderGeometry(0.16, 0.22, 1.4, 6)), mat: mat.trunk, local: localMatrix(0, 0.7, 0) },
        { geo: keep(new THREE.ConeGeometry(1.5, 2.6, 7)), mat: mat.needle, local: localMatrix(0, 2.2, 0) },
        { geo: keep(new THREE.ConeGeometry(1.05, 1.9, 7)), mat: mat.needle, local: localMatrix(0, 3.5, 0) },
      ];
    case "palm":
      return [
        { geo: keep(new THREE.CylinderGeometry(0.14, 0.26, 4.6, 6)), mat: mat.trunk, local: localMatrix(0, 2.3, 0, 1, 1, 1, 0.09) },
        { geo: keep(new THREE.ConeGeometry(0.5, 3.1, 4)), mat: mat.frond, local: localMatrix(0, 4.5, 0, 1, 1, 1, 1.35) },
        { geo: keep(new THREE.ConeGeometry(0.5, 3.1, 4)), mat: mat.frond, local: localMatrix(0, 4.5, 0, 1, 1, 1, -1.35) },
        { geo: keep(new THREE.ConeGeometry(0.5, 3.1, 4)), mat: mat.frond, local: localMatrix(0, 4.5, 0, 1, 1, 1, 0.05) },
        { geo: keep(new THREE.ConeGeometry(0.46, 2.7, 4)), mat: mat.frond, local: localMatrix(0, 4.4, 0, 1, 1, 1, 0.75) },
        { geo: keep(new THREE.ConeGeometry(0.46, 2.7, 4)), mat: mat.frond, local: localMatrix(0, 4.4, 0, 1, 1, 1, -0.75) },
      ];
    case "rock":
    case "snowrock":
      return [
        { geo: keep(new THREE.IcosahedronGeometry(1.5, 0)), mat: mat.rock, local: localMatrix(0, 0.9, 0, 1.3, 0.75, 1.1) },
        { geo: keep(new THREE.IcosahedronGeometry(0.85, 0)), mat: mat.rock, local: localMatrix(1.1, 0.4, 0.6, 1, 0.7, 1) },
      ];
    case "cactus":
      return [
        { geo: keep(new THREE.CapsuleGeometry(0.36, 2.2, 4, 8)), mat: mat.cactus, local: localMatrix(0, 1.5, 0) },
        { geo: keep(new THREE.CapsuleGeometry(0.24, 0.9, 4, 8)), mat: mat.cactus, local: localMatrix(0.62, 1.7, 0, 1, 1, 1, 0.6) },
        { geo: keep(new THREE.CapsuleGeometry(0.22, 0.7, 4, 8)), mat: mat.cactus, local: localMatrix(-0.56, 1.4, 0, 1, 1, 1, -0.5) },
      ];
    case "building":
      return [
        { geo: keep(new THREE.BoxGeometry(9, 22, 9)), mat: mat.wall, local: localMatrix(0, 11, 0) },
        { geo: keep(new THREE.BoxGeometry(9.4, 7, 9.4)), mat: mat.window, local: localMatrix(0, 8, 0) },
        { geo: keep(new THREE.BoxGeometry(9.4, 7, 9.4)), mat: mat.window, local: localMatrix(0, 17, 0) },
        { geo: keep(new THREE.BoxGeometry(3, 3.4, 3)), mat: mat.wall, local: localMatrix(2, 23.7, 2) },
      ];
    case "crate":
      return [
        { geo: keep(new THREE.BoxGeometry(2.4, 2.4, 2.4)), mat: mat.crate, local: localMatrix(0, 1.2, 0) },
        { geo: keep(new THREE.BoxGeometry(1.7, 1.7, 1.7)), mat: mat.crate, local: localMatrix(0.5, 3.2, -0.4, 1, 1, 1, 0.3) },
      ];
    case "lamp":
      return [
        { geo: keep(new THREE.CylinderGeometry(0.14, 0.2, 7, 6)), mat: mat.lamp, local: localMatrix(0, 3.5, 0) },
        { geo: keep(new THREE.SphereGeometry(0.55, 10, 8)), mat: mat.lampGlow, local: localMatrix(0, 7.2, 0) },
      ];
    case "tree":
    default:
      return [
        { geo: keep(new THREE.CylinderGeometry(0.2, 0.3, 1.8, 6)), mat: mat.trunk, local: localMatrix(0, 0.9, 0) },
        { geo: keep(new THREE.IcosahedronGeometry(1.7, 1)), mat: mat.needle, local: localMatrix(0, 3.1, 0, 1, 0.85, 1) },
      ];
  }
}
