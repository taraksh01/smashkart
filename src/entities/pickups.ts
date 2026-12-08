/**
 * Item boxes. Rotating, glowing crates that hand out a weapon and then respawn.
 */

import * as THREE from "three";
import type { Kart } from "./kart.ts";

export interface PickupSpot {
  x: number;
  y: number;
  z: number;
}

interface Box {
  root: THREE.Group;
  spot: PickupSpot;
  respawn: number;
  active: boolean;
  phase: number;
}

function questionTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = "rgba(8,14,20,0.72)";
  ctx.fillRect(0, 0, size, size);
  ctx.font = "bold 92px 'Chakra Petch', Impact, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#eafcff";
  ctx.fillText("?", size / 2, size / 2 + 6);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Pickups {
  readonly group = new THREE.Group();
  private boxes: Box[] = [];
  private disposables: { dispose(): void }[] = [];

  constructor(spots: PickupSpot[], shadows: boolean) {
    const tex = questionTexture();
    const boxGeo = new THREE.BoxGeometry(1.3, 1.3, 1.3);
    const shellMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: new THREE.Color(0x2fd8bb),
      emissiveIntensity: 0.75,
      metalness: 0.5,
      roughness: 0.35,
      transparent: true,
      opacity: 0.92,
    });
    const edgeGeo = new THREE.EdgesGeometry(boxGeo);
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x9ffff0, transparent: true, opacity: 0.9 });
    const shadowGeo = new THREE.CircleGeometry(1.1, 18).rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false });
    this.disposables.push(tex, boxGeo, shellMat, edgeGeo, edgeMat, shadowGeo, shadowMat);

    for (let i = 0; i < spots.length; i++) {
      const spot = spots[i];
      const root = new THREE.Group();
      const shell = new THREE.Mesh(boxGeo, shellMat);
      shell.castShadow = shadows;
      const edges = new THREE.LineSegments(edgeGeo, edgeMat);
      const shadow = new THREE.Mesh(shadowGeo, shadowMat);
      shadow.position.y = -0.85;
      root.add(shell, edges, shadow);
      root.position.set(spot.x, spot.y + 1.15, spot.z);
      this.group.add(root);
      this.boxes.push({ root, spot, respawn: 0, active: true, phase: i * 0.7 });
    }
  }

  update(dt: number, karts: Kart[], onCollect: (kart: Kart, spot: PickupSpot) => void): void {
    for (const b of this.boxes) {
      if (!b.active) {
        b.respawn -= dt;
        if (b.respawn <= 0) {
          b.active = true;
          b.root.visible = true;
        }
        continue;
      }
      b.phase += dt;
      b.root.rotation.y += dt * 1.6;
      b.root.position.y = b.spot.y + 1.15 + Math.sin(b.phase * 2.1) * 0.16;
      const bob = 1 + Math.sin(b.phase * 4) * 0.05;
      b.root.scale.setScalar(bob);

      for (const k of karts) {
        if (k.eliminated || k.item !== null) continue;
        const dx = k.vehicle.x - b.spot.x;
        const dz = k.vehicle.z - b.spot.z;
        const dy = k.vehicle.y + k.groundY - b.spot.y;
        if (dx * dx + dz * dz < 3.4 && Math.abs(dy) < 2.6) {
          b.active = false;
          b.respawn = 4.5;
          b.root.visible = false;
          onCollect(k, b.spot);
          break;
        }
      }
    }
  }

  reset(): void {
    for (const b of this.boxes) {
      b.active = true;
      b.respawn = 0;
      b.root.visible = true;
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.group.removeFromParent();
  }
}
