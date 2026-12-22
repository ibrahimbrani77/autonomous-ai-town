import { Color3, Matrix, Mesh, MeshBuilder, PBRMaterial, Quaternion, Scene, TransformNode, Vector3, VertexBuffer } from "@babylonjs/core";

/** Repeatable "random" so the land looks the same on every visit. */
function dice(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

const smooth = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const wave = (x: number, z: number) => Math.sin(x * 0.11 + 1.3) * Math.cos(z * 0.09 - 0.6) + Math.sin(x * 0.05 - z * 0.07) * 0.8;
const speckle = (x: number, z: number) => (Math.sin(x * 1.7 + z * 0.6) + Math.sin(z * 1.9 - x * 0.8) + Math.sin(x * 0.55 + z * 0.75 + 2)) / 3;

/** Flat in town, rolling into hills that hide the edge of the world. */
export function landHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const hills = smooth(24, 62, r);
  return hills * (6.5 + wave(x, z) * 3.6) + smooth(55, 88, r) * (9 + wave(x * 1.7, z * 1.7) * 7);
}

export interface KeepClear {
  x: number;
  z: number;
  r: number;
}

export function buildLandscape(scene: Scene, parent: TransformNode, keepClear: KeepClear[], winter: boolean, mobile: boolean): void {
  const matte = (name: string, color: Color3) => {
    const m = new PBRMaterial(name, scene);
    m.albedoColor = color;
    m.roughness = 0.95;
    m.metallic = 0;
    return m;
  };
  const still = (m: Mesh) => {
    m.parent = parent;
    m.isPickable = false;
    m.freezeWorldMatrix();
  };

  // land
  const land = MeshBuilder.CreateGround("townGround", { width: 190, height: 190, subdivisions: mobile ? 84 : 120, updatable: true }, scene);
  const pos = land.getVerticesData(VertexBuffer.PositionKind)!;
  // finer triangles near town, coarser far away
  const pull = (v: number) => Math.sign(v) * Math.pow(Math.abs(v) / 95, 1.7) * 95;
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = pull(pos[i]);
    pos[i + 2] = pull(pos[i + 2]);
    pos[i + 1] = landHeight(pos[i], pos[i + 2]);
  }
  land.updateVerticesData(VertexBuffer.PositionKind, pos);
  land.convertToFlatShadedMesh();
  land.refreshBoundingInfo();
  const p = land.getVerticesData(VertexBuffer.PositionKind)!;
  const colors: number[] = [];
  const grass = winter ? [0.13, 0.23, 0.13] : [0.12, 0.27, 0.09];
  const moss = winter ? [0.2, 0.29, 0.17] : [0.2, 0.36, 0.11];
  const snow = [0.72, 0.8, 0.9];
  for (let i = 0; i < p.length; i += 9) {
    const x = (p[i] + p[i + 3] + p[i + 6]) / 3;
    const y = (p[i + 1] + p[i + 4] + p[i + 7]) / 3;
    const z = (p[i + 2] + p[i + 5] + p[i + 8]) / 3;
    const n = speckle(x, z);
    const white = winter ? Math.min(1, smooth(0.1, 0.9, n) * 0.6 + smooth(1.5, 9, y) * 0.95) : smooth(15, 21, y);
    for (let v = 0; v < 3; v++) {
      for (let k = 0; k < 3; k++) {
        const base = grass[k] + (moss[k] - grass[k]) * (n * 0.5 + 0.5);
        colors.push(base + (snow[k] - base) * white);
      }
      colors.push(1);
    }
  }
  land.setVerticesData(VertexBuffer.ColorKind, colors);
  const landMat = matte("landMat", Color3.White());
  landMat.maxSimultaneousLights = mobile ? 4 : 8;
  land.material = landMat;
  land.receiveShadows = true;
  still(land);

  // paving rings in the plaza
  const tile = MeshBuilder.CreateBox("plazaTiles", { width: 0.62, height: 0.05, depth: 0.5 }, scene);
  const tileMat = matte("plazaTileMat", new Color3(0.42, 0.45, 0.52));
  tile.material = tileMat;
  tile.receiveShadows = true;
  const tiles: Matrix[] = [];
  const shades: number[] = [];
  const toss = dice(77);
  for (const r of [1.35, 1.95, 2.55, 3.55, 4.02]) {
    const count = Math.floor((r * Math.PI * 2) / 0.7);
    for (let i = 0; i < count; i++) {
      const a = ((i + (r * 10) % 1) / count) * Math.PI * 2;
      tiles.push(Matrix.Compose(new Vector3(1, 1, r > 3.2 ? 0.8 : 1), Quaternion.RotationAxis(Vector3.Up(), -a + Math.PI / 2), new Vector3(Math.cos(a) * r, r > 3.2 ? 0.115 : 0.14, Math.sin(a) * r)));
      const s = 0.72 + toss() * 0.42;
      shades.push(s, s, s * (0.97 + toss() * 0.08), 1);
    }
  }
  tile.thinInstanceAdd(tiles);
  tile.thinInstanceSetBuffer("color", new Float32Array(shades), 4, true);
  still(tile);

  // things scattered over the land, drawn in one go each
  const roll = dice(20261222);
  const scatter = (mesh: Mesh, count: number, minR: number, maxR: number, size: () => number, gap: number, stretch = 1) => {
    const matrices: Matrix[] = [];
    for (let tries = 0; matrices.length < count && tries < count * 6; tries++) {
      const a = roll() * Math.PI * 2;
      const r = Math.sqrt(minR * minR + roll() * (maxR * maxR - minR * minR));
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (keepClear.some((c) => Math.hypot(x - c.x, z - c.z) < c.r + gap)) continue;
      const s = size();
      matrices.push(Matrix.Compose(new Vector3(s, s * (stretch + roll() * 0.35), s), Quaternion.RotationAxis(Vector3.Up(), roll() * 6.28), new Vector3(x, landHeight(x, z) - 0.03, z)));
    }
    mesh.thinInstanceAdd(matrices);
    still(mesh);
  };
  const joined = (name: string, parts: Mesh[], mat: PBRMaterial) => {
    const m = Mesh.MergeMeshes(parts, true)!;
    m.name = name;
    m.convertToFlatShadedMesh();
    m.material = mat;
    return m;
  };

  // forest on the hills
  const trees = mobile ? 170 : 380;
  const cone = (y: number, d: number, h: number) => {
    const c = MeshBuilder.CreateCylinder("c", { diameterTop: 0, diameterBottom: d, height: h, tessellation: 7 }, scene);
    c.position.y = y;
    return c;
  };
  const green = joined("forest", [cone(1.7, 2.7, 2.2), cone(2.9, 2.1, 1.9), cone(4, 1.4, 1.6)], matte("forestMat", winter ? new Color3(0.07, 0.18, 0.14) : new Color3(0.06, 0.22, 0.1)));
  scatter(green, trees, 27, 82, () => 0.8 + roll() * 0.9, 0);
  if (winter) {
    const white = joined("forestSnow", [cone(2.02, 2.2, 1.7), cone(3.2, 1.66, 1.45), cone(4.28, 1.02, 1.2)], matte("forestSnowMat", new Color3(0.78, 0.85, 0.94)));
    white.thinInstanceAdd(green.thinInstanceGetWorldMatrices());
    still(white);
  }

  // grass, flowers and pebbles in town
  const blade = (x: number, z: number, lean: number, h: number) => {
    const b = MeshBuilder.CreateCylinder("b", { diameterTop: 0, diameterBottom: 0.07, height: h, tessellation: 3 }, scene);
    b.position.set(x, h / 2, z);
    b.rotation.z = lean;
    return b;
  };
  const tuft = joined("grass", [blade(0, 0, 0, 0.34), blade(0.07, 0.03, -0.35, 0.26), blade(-0.07, 0.02, 0.35, 0.28), blade(0.01, -0.07, 0.15, 0.22)], matte("grassMat", winter ? new Color3(0.3, 0.4, 0.24) : new Color3(0.2, 0.42, 0.12)));
  scatter(tuft, mobile ? 500 : 1500, 4.6, 25, () => 0.7 + roll() * 0.8, 0.1);

  const pebble = MeshBuilder.CreateIcoSphere("pebbles", { radius: 0.16, subdivisions: 1, flat: true }, scene);
  pebble.material = matte("pebbleMat", new Color3(0.34, 0.37, 0.42));
  scatter(pebble, mobile ? 70 : 170, 4.8, 27, () => 0.5 + roll() * 1.3, 0.1, 0.5);

  const petals = [new Color3(0.95, 0.32, 0.36), new Color3(0.98, 0.95, 0.9), new Color3(0.52, 0.4, 0.95)];
  petals.forEach((c, i) => {
    const flower = MeshBuilder.CreateIcoSphere(`flowers${i}`, { radius: 0.055, subdivisions: 1, flat: true }, scene);
    flower.bakeTransformIntoVertices(Matrix.Translation(0, 0.24, 0));
    flower.material = matte(`flowerMat${i}`, c);
    scatter(flower, mobile ? 30 : 75, 5, 20, () => 0.8 + roll() * 0.6, 0.1);
  });
}
