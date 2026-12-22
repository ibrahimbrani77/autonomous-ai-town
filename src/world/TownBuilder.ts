import { KeepClear, buildLandscape } from "./Landscape";
import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointLight,
  Scene,
  ShadowGenerator,
  TransformNode,
  Vector3,
} from "@babylonjs/core";

/** Core places plus any place Kiwi builds at runtime (ids like "pl-1a2b3c"). */
export type LandmarkId =
  | (string & {})
  | "plaza"
  | "workshop"
  | "shop"
  | "shrine"
  | "pond"
  | "museum"
  | "cafe"
  | "library"
  | "station"
  | "roost";

export interface TownLandmark {
  id: LandmarkId;
  label: string;
  standPosition: Vector3;
  lookAt: Vector3;
}

export interface FireflyMote {
  mesh: Mesh;
  origin: Vector3;
  speed: number;
  phase: number;
  radius: number;
}

export interface BuiltTown {
  root: TransformNode;
  landmarks: Record<LandmarkId, TownLandmark>;
  animatedMeshes: {
    shrineCrystal: Mesh;
    shrineHalo: Mesh;
    shopArtifacts: Mesh[];
    pondRipples: Mesh[];
    plazaCore: Mesh;
    fireflies: FireflyMote[];
  };
}

function makePbr(
  scene: Scene,
  name: string,
  albedo: Color3,
  roughness = 0.78,
  metallic = 0.06,
  emissive?: Color3
): PBRMaterial {
  const mat = new PBRMaterial(name, scene);
  mat.albedoColor = albedo;
  mat.roughness = roughness;
  mat.metallic = metallic;
  if (emissive) {
    mat.emissiveColor = emissive;
  }
  return mat;
}

export type InteractiveTarget = LandmarkId | "companion" | "pet";

export interface InteractiveMetadata {
  interactive: InteractiveTarget;
  hint: string;
}

/** Rows of overlapping shingles, painted once and tinted by each roof's own colour. */
function shingles(scene: Scene, u: number, v: number): DynamicTexture {
  const tex = new DynamicTexture("shingles", 256, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 4; row++) {
    for (let col = -1; col < 4; col++) {
      const x = col * 64 + (row % 2) * 32;
      const shade = 205 + ((row * 37 + ((col + 4) % 4) * 53) % 45);
      const g = ctx.createLinearGradient(0, row * 64, 0, row * 64 + 64);
      g.addColorStop(0, `rgb(${shade - 75},${shade - 75},${shade - 70})`);
      g.addColorStop(0.25, `rgb(${shade},${shade},${shade})`);
      g.addColorStop(1, "rgb(255,255,255)");
      ctx.fillStyle = g;
      ctx.fillRect(x + 1.5, row * 64, 61, 62);
    }
  }
  tex.update();
  tex.uScale = u;
  tex.vScale = v;
  return tex;
}

/** A lit window with a frame and crossbars; `yaw` turns it to face out of any wall. */
function addWindow(scene: Scene, parent: TransformNode, name: string, at: Vector3, yaw: number, w: number, h: number, glass: PBRMaterial, frame: PBRMaterial): void {
  const root = new TransformNode(name, scene);
  root.parent = parent;
  root.position = at;
  root.rotation.y = yaw;
  const bar = (bw: number, bh: number, d: number, x: number, y: number, z: number, mat: PBRMaterial) => {
    const b = MeshBuilder.CreateBox(`${name}_bar`, { width: bw, height: bh, depth: d }, scene);
    b.position.set(x, y, z);
    b.material = mat;
    b.parent = root;
  };
  bar(w, h, 0.08, 0, 0, 0, glass);
  for (const s of [-1, 1]) {
    bar(w + 0.14, 0.07, 0.13, 0, (s * h) / 2, 0, frame);
    bar(0.07, h + 0.07, 0.13, (s * w) / 2, 0, 0, frame);
  }
  bar(0.05, h, 0.12, 0, 0, 0, frame);
  bar(w, 0.05, 0.12, 0, 0, 0, frame);
  bar(w + 0.14, 0.12, 0.26, 0, -h / 2 - 0.09, 0.1, frame);
}

/**
 * Joins still pieces that share a material and a click target, so the graphics card
 * draws a whole building in a few goes instead of dozens.
 */
function joinStill(meshes: Mesh[], parent: TransformNode, shadows: ShadowGenerator): void {
  const casters = new Set(shadows.getShadowMap()?.renderList || []);
  const groups = new Map<string, Mesh[]>();
  for (const m of meshes) {
    if (!m.material || m.hasThinInstances || !m.getTotalVertices()) continue;
    const meta = m.metadata as InteractiveMetadata | null;
    const key = [m.material.uniqueId, meta?.interactive || "", casters.has(m), m.receiveShadows].join("|");
    groups.set(key, [...(groups.get(key) || []), m]);
  }
  for (const group of groups.values()) {
    const [first] = group;
    if (group.length < 2) {
      first.freezeWorldMatrix();
      continue;
    }
    const { metadata, receiveShadows, isPickable } = first;
    const casts = casters.has(first);
    if (casts) for (const m of group) shadows.removeShadowCaster(m);
    const joined = Mesh.MergeMeshes(group, true, true);
    if (!joined) continue;
    joined.metadata = metadata;
    joined.receiveShadows = receiveShadows;
    joined.isPickable = isPickable;
    joined.parent = parent;
    if (casts) shadows.addShadowCaster(joined);
    joined.freezeWorldMatrix();
  }
}

function tagInteractive(
  node: TransformNode | Mesh,
  interactive: InteractiveTarget,
  hint: string
): void {
  const meta: InteractiveMetadata = { interactive, hint };
  if (node instanceof Mesh) {
    node.metadata = meta;
  }
  for (const mesh of node.getChildMeshes()) {
    mesh.metadata = meta;
  }
}

function addCobblePath(
  scene: Scene,
  parent: TransformNode,
  mat: PBRMaterial,
  from: Vector3,
  to: Vector3,
  stoneCount: number
): void {
  for (let i = 1; i < stoneCount; i++) {
    const t = i / stoneCount;
    const x = from.x + (to.x - from.x) * t + Math.sin(i * 2.1) * 0.25;
    const z = from.z + (to.z - from.z) * t + Math.cos(i * 1.7) * 0.22;
    const stone = MeshBuilder.CreateCylinder(
      `pathStone_${parent.name}_${i}_${Math.round(from.x)}`,
      {
        diameterTop: 0.95 + (i % 3) * 0.16,
        diameterBottom: 1.08 + (i % 3) * 0.16,
        height: 0.07,
        tessellation: 7,
      },
      scene
    );
    stone.position = new Vector3(x, 0.035, z);
    stone.rotation.y = i * 0.9;
    stone.material = mat;
    stone.receiveShadows = true;
    stone.parent = parent;
  }
}

function addLanternPost(
  scene: Scene,
  parent: TransformNode,
  shadows: ShadowGenerator,
  metalMat: PBRMaterial,
  glowMat: PBRMaterial,
  pos: Vector3,
  index: number,
  addLight = false
): void {
  const lampRoot = new TransformNode(`lamp_${index}`, scene);
  lampRoot.position = pos;
  lampRoot.parent = parent;

  const base = MeshBuilder.CreateCylinder(
    `lampBase_${index}`,
    { diameterTop: 0.24, diameterBottom: 0.36, height: 0.35, tessellation: 8 },
    scene
  );
  base.position = new Vector3(0, 0.175, 0);
  base.material = metalMat;
  shadows.addShadowCaster(base);
  base.parent = lampRoot;

  const pole = MeshBuilder.CreateCylinder(
    `lampPole_${index}`,
    { diameter: 0.11, height: 3.1, tessellation: 8 },
    scene
  );
  pole.position = new Vector3(0, 1.85, 0);
  pole.material = metalMat;
  shadows.addShadowCaster(pole);
  pole.parent = lampRoot;

  const arm = MeshBuilder.CreateBox(
    `lampArm_${index}`,
    { width: 0.65, height: 0.08, depth: 0.08 },
    scene
  );
  arm.position = new Vector3(0.28, 3.35, 0);
  arm.material = metalMat;
  arm.parent = lampRoot;

  const cap = MeshBuilder.CreateCylinder(
    `lampCap_${index}`,
    { diameterTop: 0.1, diameterBottom: 0.44, height: 0.22, tessellation: 6 },
    scene
  );
  cap.position = new Vector3(0.54, 3.24, 0);
  cap.material = metalMat;
  cap.parent = lampRoot;

  const lantern = MeshBuilder.CreateCylinder(
    `lampLantern_${index}`,
    { diameterTop: 0.28, diameterBottom: 0.2, height: 0.34, tessellation: 6 },
    scene
  );
  lantern.position = new Vector3(0.54, 2.98, 0);
  lantern.material = glowMat;
  lantern.parent = lampRoot;

  if (addLight) {
    const light = new PointLight(
      `lampLight_${index}`,
      new Vector3(pos.x + 0.54, 2.85, pos.z),
      scene
    );
    light.diffuse = new Color3(1.0, 0.78, 0.45);
    light.intensity = 2.6;
    light.range = 10;
  }
}

function addBench(
  scene: Scene,
  parent: TransformNode,
  shadows: ShadowGenerator,
  woodMat: PBRMaterial,
  metalMat: PBRMaterial,
  pos: Vector3,
  yaw: number,
  name: string
): void {
  const bench = new TransformNode(name, scene);
  bench.position = pos;
  bench.rotation.y = yaw;
  bench.parent = parent;

  const seat = MeshBuilder.CreateBox(
    `${name}_seat`,
    { width: 1.9, height: 0.1, depth: 0.58 },
    scene
  );
  seat.position = new Vector3(0, 0.46, 0);
  seat.material = woodMat;
  shadows.addShadowCaster(seat);
  seat.parent = bench;

  const back = MeshBuilder.CreateBox(
    `${name}_back`,
    { width: 1.9, height: 0.42, depth: 0.08 },
    scene
  );
  back.position = new Vector3(0, 0.76, -0.24);
  back.rotation.x = -0.14;
  back.material = woodMat;
  shadows.addShadowCaster(back);
  back.parent = bench;

  for (const x of [-0.75, 0.75]) {
    const leg = MeshBuilder.CreateBox(
      `${name}_leg_${x}`,
      { width: 0.1, height: 0.46, depth: 0.5 },
      scene
    );
    leg.position = new Vector3(x, 0.23, 0);
    leg.material = metalMat;
    shadows.addShadowCaster(leg);
    leg.parent = bench;
  }
}

/**
 * Builds a rich, atmospheric 3D miniature town with cobblestone paths,
 * detailed landmarks, warm lanterns, pond pier, and ambient fireflies.
 */
interface SimpleBuildingOptions {
  name: string;
  position: Vector3;
  width: number;
  depth: number;
  height: number;
  wallMat: PBRMaterial;
  roofMat: PBRMaterial;
  trimMat: PBRMaterial;
  glowMat: PBRMaterial;
  signMat: PBRMaterial;
  snowMat?: PBRMaterial | null;
}

/**
 * A small cottage-style building that faces the plaza: walls, pyramid roof,
 * a lit door, two glowing windows and a coloured sign over the door.
 */
function addSimpleBuilding(
  scene: Scene,
  parent: TransformNode,
  shadows: ShadowGenerator,
  o: SimpleBuildingOptions
): TransformNode {
  const root = new TransformNode(`${o.name}Root`, scene);
  root.parent = parent;
  root.position = o.position.clone();
  root.rotation.y = Math.atan2(-o.position.x, -o.position.z);

  const walls = MeshBuilder.CreateBox(`${o.name}Walls`, { width: o.width, depth: o.depth, height: o.height }, scene);
  walls.position.y = o.height / 2;
  walls.material = o.wallMat;

  const plinth = MeshBuilder.CreateBox(`${o.name}Plinth`, { width: o.width + 0.3, depth: o.depth + 0.3, height: 0.18 }, scene);
  plinth.position.y = 0.09;
  plinth.material = o.trimMat;

  const roof = MeshBuilder.CreateCylinder(
    `${o.name}Roof`,
    { diameterTop: 0, diameterBottom: Math.max(o.width, o.depth) * 1.5, height: 1.5, tessellation: 4 },
    scene
  );
  roof.rotation.y = Math.PI / 4;
  roof.position.y = o.height + 0.75;
  roof.material = o.roofMat;
  roof.convertToFlatShadedMesh();
  const eaves = MeshBuilder.CreateBox(`${o.name}Eaves`, { width: o.width + 0.16, depth: o.depth + 0.16, height: 0.14 }, scene);
  eaves.position.y = o.height - 0.02;
  eaves.material = o.trimMat;
  const extras: Mesh[] = [eaves];
  if (o.snowMat) {
    const cap = MeshBuilder.CreateCylinder(`${o.name}Snow`, { diameterTop: 0, diameterBottom: Math.max(o.width, o.depth) * 1.12, height: 1.12, tessellation: 4 }, scene);
    cap.rotation.y = Math.PI / 4;
    cap.position.y = o.height + 1.03;
    cap.material = o.snowMat;
    cap.convertToFlatShadedMesh();
    extras.push(cap);
  }

  const front = o.depth / 2 + 0.03;
  const door = MeshBuilder.CreateBox(`${o.name}Door`, { width: 0.8, height: 1.35, depth: 0.08 }, scene);
  door.position = new Vector3(0, 0.86, front);
  door.material = o.trimMat;
  const pane = MeshBuilder.CreateBox(`${o.name}DoorPane`, { width: 0.46, height: 0.42, depth: 0.1 }, scene);
  pane.position = new Vector3(0, 1.18, front + 0.01);
  pane.material = o.glowMat;
  const step = MeshBuilder.CreateBox(`${o.name}Step`, { width: 1.2, height: 0.12, depth: 0.5 }, scene);
  step.position = new Vector3(0, 0.06, front + 0.32);
  step.material = o.trimMat;
  extras.push(pane, step);

  const windows: Mesh[] = [];
  for (const side of [-1, 1]) {
    const win = MeshBuilder.CreateBox(`${o.name}Window${side}`, { width: 0.6, height: 0.55, depth: 0.08 }, scene);
    win.position = new Vector3(side * (o.width / 2 - 0.65), o.height * 0.62, front);
    win.material = o.glowMat;
    windows.push(win);
    addWindow(scene, root, `${o.name}BackWindow${side}`, new Vector3(side * (o.width / 2 - 0.75), o.height * 0.56, -o.depth / 2 - 0.03), Math.PI, 0.6, 0.6, o.glowMat, o.trimMat);
    addWindow(scene, root, `${o.name}SideWindow${side}`, new Vector3(side * (o.width / 2 + 0.03), o.height * 0.56, 0), (side * Math.PI) / 2, 0.62, 0.62, o.glowMat, o.trimMat);
    const part = (w: number, h: number, x: number, y: number, d = 0.13) => {
      const b = MeshBuilder.CreateBox(`${o.name}Frame`, { width: w, height: h, depth: d }, scene);
      b.position = win.position.add(new Vector3(x, y, d > 0.2 ? 0.12 : 0));
      b.material = o.trimMat;
      extras.push(b);
    };
    part(0.74, 0.07, 0, 0.3);
    part(0.74, 0.07, 0, -0.3);
    part(0.07, 0.62, -0.33, 0);
    part(0.07, 0.62, 0.33, 0);
    part(0.05, 0.55, 0, 0);
    part(0.6, 0.05, 0, 0);
    part(0.74, 0.14, 0, -0.4, 0.26);
  }

  const sign = MeshBuilder.CreateBox(`${o.name}Sign`, { width: Math.min(o.width - 0.4, 1.9), height: 0.32, depth: 0.1 }, scene);
  sign.position = new Vector3(0, Math.min(o.height - 0.22, 1.85), front + 0.04);
  sign.scaling.x = 0.62;
  sign.material = o.signMat;

  for (const mesh of [walls, plinth, roof, door, sign, ...windows, ...extras]) {
    mesh.parent = root;
    mesh.receiveShadows = true;
    shadows.addShadowCaster(mesh);
  }
  return root;
}

export interface CustomPlace {
  id: string;
  name: string;
  kind: string;
  slot: number;
}

/** Free plots on the plateau, clear of the core buildings and the station track. */
const PLACE_SLOTS: Array<[number, number]> = [
  [6, -11.2],
  [-6, -11.2],
  [-12.6, -5.8],
  [-12.4, 5.6],
  [5, 11.8],
  [9.2, 11.4],
  [-11.6, -9.2],
  [9.8, -9.8],
];

const KIND_STYLE: Record<string, { wall: Color3; roof: Color3; sign: Color3 }> = {
  garden: { wall: new Color3(0.55, 0.7, 0.45), roof: new Color3(0.25, 0.45, 0.28), sign: new Color3(0.5, 0.95, 0.5) },
  studio: { wall: new Color3(0.86, 0.8, 0.7), roof: new Color3(0.55, 0.3, 0.5), sign: new Color3(0.95, 0.5, 0.85) },
  gallery: { wall: new Color3(0.92, 0.9, 0.86), roof: new Color3(0.3, 0.32, 0.4), sign: new Color3(0.95, 0.85, 0.4) },
  bandstand: { wall: new Color3(0.9, 0.85, 0.72), roof: new Color3(0.7, 0.25, 0.25), sign: new Color3(1, 0.6, 0.3) },
  observatory: { wall: new Color3(0.7, 0.72, 0.8), roof: new Color3(0.2, 0.25, 0.45), sign: new Color3(0.5, 0.7, 1) },
};
const DEFAULT_STYLE = { wall: new Color3(0.82, 0.76, 0.66), roof: new Color3(0.45, 0.32, 0.25), sign: new Color3(0.4, 0.85, 0.95) };

/** Adds a place Kiwi built. Safe to call repeatedly; existing places are skipped. */
export function addCustomPlace(scene: Scene, town: BuiltTown, shadows: ShadowGenerator, place: CustomPlace): boolean {
  if (town.landmarks[place.id]) return false;
  const slot = PLACE_SLOTS[place.slot];
  if (!slot) return false;
  const style = KIND_STYLE[place.kind] || DEFAULT_STYLE;
  const pos = new Vector3(slot[0], 0, slot[1]);
  const building = addSimpleBuilding(scene, town.root, shadows, {
    name: `place-${place.id}`,
    position: pos,
    width: 3,
    depth: 2.6,
    height: 2.1,
    wallMat: makePbr(scene, `${place.id}-wall`, style.wall, 0.85, 0.03),
    roofMat: makePbr(scene, `${place.id}-roof`, style.roof, 0.7, 0.05),
    trimMat: makePbr(scene, `${place.id}-trim`, new Color3(0.35, 0.25, 0.18), 0.8, 0.02),
    glowMat: makePbr(scene, `${place.id}-glow`, new Color3(1, 0.82, 0.5), 0.3, 0, new Color3(1, 0.7, 0.35)),
    signMat: makePbr(scene, `${place.id}-sign`, style.sign, 0.3, 0, style.sign.scale(0.8)),
    snowMat: scene.getMaterialByName("snowMat") as PBRMaterial | null,
  });
  tagInteractive(building, place.id, `${place.name} · built in Kiwi's town`);
  joinStill(building.getChildMeshes(false).filter((m): m is Mesh => m instanceof Mesh), town.root, shadows);
  addKindProps(scene, town.root, shadows, place, pos, style);
  const len = pos.length();
  town.landmarks[place.id] = {
    id: place.id,
    label: place.name,
    standPosition: pos.scale((len - 2.5) / len).add(new Vector3(0, 0.05, 0)),
    lookAt: pos.add(new Vector3(0, 1.1, 0)),
  };
  return true;
}

/** Small details so a garden looks like a garden and an observatory has a dome. */
function addKindProps(scene: Scene, parent: TransformNode, shadows: ShadowGenerator, place: CustomPlace, pos: Vector3, style: { wall: Color3; roof: Color3; sign: Color3 }): void {
  const toCenter = pos.scale(-1).normalize();
  const front = pos.add(toCenter.scale(1.9));
  const side = new Vector3(-toCenter.z, 0, toCenter.x);
  const add = (mesh: Mesh) => {
    mesh.parent = parent;
    shadows.addShadowCaster(mesh);
  };
  if (place.kind === "garden") {
    const leaf = makePbr(scene, `${place.id}-leaf`, new Color3(0.3, 0.6, 0.3), 0.9, 0);
    const bloom = makePbr(scene, `${place.id}-bloom`, new Color3(0.95, 0.5, 0.6), 0.6, 0, new Color3(0.3, 0.1, 0.15));
    for (let i = -2; i <= 2; i += 1) {
      const bush = MeshBuilder.CreateSphere(`${place.id}-bush${i}`, { diameter: 0.55, segments: 8 }, scene);
      bush.position = front.add(side.scale(i * 0.6)).add(new Vector3(0, 0.25, 0));
      bush.material = i % 2 ? bloom : leaf;
      add(bush);
    }
  } else if (place.kind === "observatory") {
    const dome = MeshBuilder.CreateSphere(`${place.id}-dome`, { diameter: 1.8, slice: 0.5, segments: 16 }, scene);
    dome.position = pos.add(new Vector3(0, 2.6, 0));
    dome.material = makePbr(scene, `${place.id}-dome`, new Color3(0.75, 0.8, 0.9), 0.3, 0.6);
    add(dome);
    const scope = MeshBuilder.CreateCylinder(`${place.id}-scope`, { diameter: 0.22, height: 1.3 }, scene);
    scope.position = pos.add(new Vector3(0, 3.3, 0));
    scope.rotation.z = 0.8;
    scope.material = makePbr(scene, `${place.id}-scope`, new Color3(0.2, 0.2, 0.25), 0.4, 0.8);
    add(scope);
  } else if (place.kind === "bandstand" || place.kind === "studio" || place.kind === "gallery") {
    const easel = MeshBuilder.CreateBox(`${place.id}-board`, { width: 0.9, height: 0.7, depth: 0.06 }, scene);
    easel.position = front.add(new Vector3(0, 0.75, 0));
    easel.lookAt(pos.add(new Vector3(0, 0.75, 0)));
    easel.material = makePbr(scene, `${place.id}-board`, style.sign, 0.5, 0, style.sign.scale(0.4));
    add(easel);
  }
}

export function buildPreviewTown(
  scene: Scene,
  shadows: ShadowGenerator,
  look: { winter: boolean; mobile: boolean }
): BuiltTown {
  const root = new TransformNode("townRoot", scene);

  // Materials palette
  const stoneMat = makePbr(scene, "stoneMat", new Color3(0.24, 0.27, 0.33), 0.86, 0.06);
  const cobbleMat = makePbr(scene, "cobbleMat", new Color3(0.3, 0.33, 0.39), 0.88, 0.04);
  const darkIronMat = makePbr(scene, "darkIronMat", new Color3(0.12, 0.14, 0.18), 0.48, 0.65);
  const woodMat = makePbr(scene, "woodMat", new Color3(0.38, 0.24, 0.15), 0.82, 0.04);
  const lightWoodMat = makePbr(scene, "lightWoodMat", new Color3(0.56, 0.38, 0.24), 0.78, 0.04);
  const creamWallMat = makePbr(scene, "creamWallMat", new Color3(0.76, 0.72, 0.66), 0.85, 0.03);
  const terracottaMat = makePbr(scene, "terracottaMat", new Color3(0.72, 0.32, 0.24), 0.72, 0.05);
  const tealCanvasMat = makePbr(scene, "tealCanvasMat", new Color3(0.18, 0.58, 0.54), 0.75, 0.04);
  const terracottaRoofMat = terracottaMat.clone("terracottaRoofMat");
  const tealRoofMat = tealCanvasMat.clone("tealRoofMat");
  const creamCanvasMat = makePbr(scene, "creamCanvasMat", new Color3(0.88, 0.84, 0.74), 0.75, 0.03);

  const warmLanternMat = makePbr(
    scene,
    "warmLanternMat",
    new Color3(1.0, 0.82, 0.48),
    0.2,
    0,
    new Color3(1.0, 0.68, 0.24)
  );
  const cyanScreenMat = makePbr(
    scene,
    "cyanScreenMat",
    new Color3(0.32, 0.9, 1.0),
    0.15,
    0.1,
    new Color3(0.16, 0.68, 0.92)
  );
  const violetGlowMat = makePbr(
    scene,
    "violetGlowMat",
    new Color3(0.74, 0.56, 1.0),
    0.15,
    0.25,
    new Color3(0.54, 0.32, 0.96)
  );

  const workshopRoofMat = terracottaMat.clone("workshopRoofMat");
  workshopRoofMat.albedoTexture = shingles(scene, 9, 4);
  terracottaRoofMat.albedoTexture = tealRoofMat.albedoTexture = shingles(scene, 4, 2);

  // Land, forest and grass, kept off the paths and buildings
  const keepClear: KeepClear[] = [
    { x: 0, z: 0, r: 4.5 }, { x: -7.8, z: -6.2, r: 3.6 }, { x: 7.9, z: -5.2, r: 3.2 }, { x: 0, z: 8.6, r: 2.6 },
    { x: -7.8, z: 5.8, r: 3.7 }, { x: 8.2, z: 5.6, r: 3.3 }, { x: -11.2, z: -0.6, r: 2.4 }, { x: 0, z: -11, r: 2.9 },
    { x: 11.4, z: -0.6, r: 2.6 }, { x: -4.6, z: 11.6, r: 2 }, { x: 13.9, z: -0.6, r: 1.4 }, { x: 13.9, z: 3.4, r: 1.6 }, { x: 13.9, z: -4.6, r: 1.6 },
  ];
  for (const [x, z] of [[-5.2, -3.2], [5.4, -2.8], [0, 6.2], [-4.8, 4.6], [5.2, 3.9], [-9.2, -0.4], [0, -9.2], [9.4, -0.4], [-3.8, 9.8]]) {
    for (let t = 0.4; t <= 1; t += 0.12) keepClear.push({ x: x * t, z: z * t, r: 0.75 });
  }
  for (const [x, z] of PLACE_SLOTS) keepClear.push({ x, z, r: 2.4 });
  buildLandscape(scene, root, keepClear, look.winter, look.mobile);
  const snowMat = look.winter ? makePbr(scene, "snowMat", new Color3(0.86, 0.91, 0.97), 0.9, 0) : null;

  // Cobblestone walkways connecting plaza to all landmarks
  addCobblePath(scene, root, cobbleMat, new Vector3(0, 0, 0), new Vector3(-5.2, 0, -3.2), 7);
  addCobblePath(scene, root, cobbleMat, new Vector3(0, 0, 0), new Vector3(5.4, 0, -2.8), 7);
  addCobblePath(scene, root, cobbleMat, new Vector3(0, 0, 0), new Vector3(0, 0, 6.2), 7);
  addCobblePath(scene, root, cobbleMat, new Vector3(0, 0, 0), new Vector3(-4.8, 0, 4.6), 7);
  addCobblePath(scene, root, cobbleMat, new Vector3(0, 0, 0), new Vector3(5.2, 0, 3.9), 7);

  // Central Plaza with stone compass trim and central luminous monument
  const plazaBase = MeshBuilder.CreateCylinder(
    "plazaBase",
    { diameter: 8.6, height: 0.12, tessellation: 36 },
    scene
  );
  plazaBase.position = new Vector3(0, 0.06, 0);
  plazaBase.material = stoneMat;
  plazaBase.receiveShadows = true;
  plazaBase.parent = root;

  const plazaInner = MeshBuilder.CreateCylinder(
    "plazaInner",
    { diameter: 6.2, height: 0.14, tessellation: 36 },
    scene
  );
  plazaInner.position = new Vector3(0, 0.075, 0);
  plazaInner.material = cobbleMat;
  plazaInner.receiveShadows = true;
  plazaInner.parent = root;

  const monumentBase = MeshBuilder.CreateCylinder(
    "monumentBase",
    { diameterTop: 1.35, diameterBottom: 1.75, height: 0.45, tessellation: 8 },
    scene
  );
  monumentBase.position = new Vector3(0, 0.34, 0);
  monumentBase.material = stoneMat;
  shadows.addShadowCaster(monumentBase);
  monumentBase.parent = root;

  const plazaCore = MeshBuilder.CreatePolyhedron(
    "plazaCore",
    { type: 1, size: 0.34 },
    scene
  );
  plazaCore.position = new Vector3(0, 1.05, 0);
  plazaCore.material = cyanScreenMat;
  shadows.addShadowCaster(plazaCore);
  plazaCore.parent = root;

  addBench(scene, root, shadows, lightWoodMat, darkIronMat, new Vector3(-2.8, 0.12, 1.7), Math.PI * 0.72, "plazaBenchA");
  addBench(scene, root, shadows, lightWoodMat, darkIronMat, new Vector3(2.8, 0.12, 1.7), -Math.PI * 0.72, "plazaBenchB");

  // 1. Cozy Timber & Stone Workshop (top-left)
  const workshopRoot = new TransformNode("workshop", scene);
  workshopRoot.position = new Vector3(-7.8, 0, -6.2);
  workshopRoot.rotation.y = Math.PI * 0.2;
  workshopRoot.parent = root;

  const cabinDeck = MeshBuilder.CreateBox(
    "cabinDeck",
    { width: 5.2, height: 0.22, depth: 4.8 },
    scene
  );
  cabinDeck.position = new Vector3(0, 0.11, 0.3);
  cabinDeck.material = stoneMat;
  cabinDeck.receiveShadows = true;
  shadows.addShadowCaster(cabinDeck);
  cabinDeck.parent = workshopRoot;

  const cabinBody = MeshBuilder.CreateBox(
    "cabinBody",
    { width: 4.3, height: 2.7, depth: 3.6 },
    scene
  );
  cabinBody.position = new Vector3(0, 1.57, -0.1);
  cabinBody.material = creamWallMat;
  cabinBody.receiveShadows = true;
  shadows.addShadowCaster(cabinBody);
  cabinBody.parent = workshopRoot;

  // Timber corner beams
  for (const bx of [-2.12, 2.12]) {
    for (const bz of [-1.86, 1.66]) {
      const beam = MeshBuilder.CreateBox(
        `beam_${bx}_${bz}`,
        { width: 0.22, height: 2.75, depth: 0.22 },
        scene
      );
      beam.position = new Vector3(bx, 1.57, bz);
      beam.material = woodMat;
      shadows.addShadowCaster(beam);
      beam.parent = workshopRoot;
    }
  }

  const cabinRoof = MeshBuilder.CreateCylinder(
    "cabinRoof",
    { diameter: 5.9, height: 4.5, tessellation: 3 },
    scene
  );
  cabinRoof.rotation.z = Math.PI / 2;
  cabinRoof.rotation.y = Math.PI / 2;
  cabinRoof.position = new Vector3(0, 3.65, -0.1);
  cabinRoof.scaling = new Vector3(0.76, 1, 1);
  cabinRoof.material = workshopRoofMat;
  cabinRoof.convertToFlatShadedMesh();
  shadows.addShadowCaster(cabinRoof);
  cabinRoof.parent = workshopRoot;

  const chimney = MeshBuilder.CreateBox(
    "cabinChimney",
    { width: 0.58, height: 1.6, depth: 0.58 },
    scene
  );
  chimney.position = new Vector3(1.25, 4.15, -0.75);
  chimney.material = stoneMat;
  shadows.addShadowCaster(chimney);
  chimney.parent = workshopRoot;

  const cabinDoor = MeshBuilder.CreateBox(
    "cabinDoor",
    { width: 0.95, height: 1.7, depth: 0.14 },
    scene
  );
  cabinDoor.position = new Vector3(-0.75, 1.07, 1.72);
  cabinDoor.material = woodMat;
  cabinDoor.parent = workshopRoot;

  const cabinWindowFrame = MeshBuilder.CreateBox(
    "cabinWindowFrame",
    { width: 1.45, height: 1.05, depth: 0.12 },
    scene
  );
  cabinWindowFrame.position = new Vector3(0.9, 1.65, 1.72);
  cabinWindowFrame.material = woodMat;
  cabinWindowFrame.parent = workshopRoot;

  const cabinWindow = MeshBuilder.CreateBox(
    "cabinWindow",
    { width: 1.22, height: 0.84, depth: 0.16 },
    scene
  );
  cabinWindow.position = new Vector3(0.9, 1.65, 1.73);
  cabinWindow.material = warmLanternMat;
  cabinWindow.parent = workshopRoot;

  addWindow(scene, workshopRoot, "cabinBackA", new Vector3(-1, 1.6, -1.93), Math.PI, 0.85, 0.85, warmLanternMat, woodMat);
  addWindow(scene, workshopRoot, "cabinBackB", new Vector3(1, 1.6, -1.93), Math.PI, 0.85, 0.85, warmLanternMat, woodMat);
  addWindow(scene, workshopRoot, "cabinSideA", new Vector3(-2.18, 1.6, -0.1), -Math.PI / 2, 1.1, 0.85, warmLanternMat, woodMat);
  addWindow(scene, workshopRoot, "cabinSideB", new Vector3(2.18, 1.6, -0.1), Math.PI / 2, 1.1, 0.85, warmLanternMat, woodMat);

  // Outdoor coding workstation on the workshop porch
  const deskTop = MeshBuilder.CreateBox(
    "deskTop",
    { width: 1.5, height: 0.1, depth: 0.72 },
    scene
  );
  deskTop.position = new Vector3(1.2, 0.85, 2.35);
  deskTop.material = lightWoodMat;
  shadows.addShadowCaster(deskTop);
  deskTop.parent = workshopRoot;

  const monitor = MeshBuilder.CreateBox(
    "deskMonitor",
    { width: 0.95, height: 0.6, depth: 0.06 },
    scene
  );
  monitor.position = new Vector3(1.2, 1.32, 2.24);
  monitor.rotation.x = -0.15;
  monitor.material = cyanScreenMat;
  monitor.parent = workshopRoot;

  const workshopLight = new PointLight(
    "workshopLight",
    new Vector3(-6.2, 2.4, -3.7),
    scene
  );
  workshopLight.diffuse = new Color3(1, 0.74, 0.42);
  workshopLight.intensity = 4.2;
  workshopLight.range = 14;

  // 2. Market Creator Shop Stall (top-right)
  const shopRoot = new TransformNode("shop", scene);
  shopRoot.position = new Vector3(7.9, 0, -5.2);
  shopRoot.rotation.y = -Math.PI * 0.24;
  shopRoot.parent = root;

  const shopDeck = MeshBuilder.CreateBox(
    "shopDeck",
    { width: 4.8, height: 0.18, depth: 3.4 },
    scene
  );
  shopDeck.position = new Vector3(0, 0.09, 0);
  shopDeck.material = stoneMat;
  shopDeck.receiveShadows = true;
  shopDeck.parent = shopRoot;

  const counter = MeshBuilder.CreateBox(
    "shopCounter",
    { width: 3.9, height: 1.02, depth: 1.2 },
    scene
  );
  counter.position = new Vector3(0, 0.69, 0.45);
  counter.material = woodMat;
  counter.receiveShadows = true;
  shadows.addShadowCaster(counter);
  counter.parent = shopRoot;

  const counterTop = MeshBuilder.CreateBox(
    "shopCounterTop",
    { width: 4.1, height: 0.12, depth: 1.38 },
    scene
  );
  counterTop.position = new Vector3(0, 1.24, 0.45);
  counterTop.material = lightWoodMat;
  shadows.addShadowCaster(counterTop);
  counterTop.parent = shopRoot;

  for (const px of [-1.85, 1.85]) {
    for (const pz of [-0.95, 0.95]) {
      const post = MeshBuilder.CreateCylinder(
        `shopPost_${px}_${pz}`,
        { diameter: 0.15, height: 2.85, tessellation: 8 },
        scene
      );
      post.position = new Vector3(px, 1.6, pz);
      post.material = woodMat;
      shadows.addShadowCaster(post);
      post.parent = shopRoot;
    }
  }

  // Striped market awning slats
  for (let i = 0; i < 7; i++) {
    const slat = MeshBuilder.CreateBox(
      `awningSlat_${i}`,
      { width: 0.62, height: 0.12, depth: 2.6 },
      scene
    );
    slat.position = new Vector3(-1.86 + i * 0.62, 3.02, 0.1);
    slat.rotation.x = 0.22;
    slat.material = i % 2 === 0 ? tealCanvasMat : creamCanvasMat;
    shadows.addShadowCaster(slat);
    slat.parent = shopRoot;
  }

  // Multiple floating craft artifacts on the counter
  const shopArtifacts: Mesh[] = [];
  const artifactColors = [
    new Color3(1.0, 0.62, 0.24),
    new Color3(0.32, 0.9, 1.0),
    new Color3(0.75, 0.56, 1.0),
  ];

  [-1.1, 0, 1.1].forEach((ax, idx) => {
    const orb = MeshBuilder.CreatePolyhedron(
      `shopArtifact_${idx}`,
      { type: idx % 3, size: 0.28 },
      scene
    );
    orb.position = new Vector3(ax, 1.68, 0.45);
    orb.material = makePbr(
      scene,
      `shopArtifactMat_${idx}`,
      artifactColors[idx],
      0.18,
      0.35,
      artifactColors[idx].scale(0.55)
    );
    shadows.addShadowCaster(orb);
    orb.parent = shopRoot;
    shopArtifacts.push(orb);
  });

  const shopLight = new PointLight(
    "shopLight",
    new Vector3(7.7, 2.3, -5),
    scene
  );
  shopLight.diffuse = new Color3(0.55, 0.96, 0.88);
  shopLight.intensity = 3.8;
  shopLight.range = 13;

  // 3. Visitor Shrine Archway & Crystal Pedestal (front-center)
  const shrineRoot = new TransformNode("shrine", scene);
  shrineRoot.position = new Vector3(0, 0, 8.6);
  shrineRoot.parent = root;

  const shrineStage = MeshBuilder.CreateCylinder(
    "shrineStage",
    { diameter: 4.8, height: 0.24, tessellation: 12 },
    scene
  );
  shrineStage.position = new Vector3(0, 0.12, 0);
  shrineStage.material = stoneMat;
  shrineStage.receiveShadows = true;
  shrineStage.parent = shrineRoot;

  for (const side of [-1.55, 1.55]) {
    const pillar = MeshBuilder.CreateCylinder(
      `shrinePillar_${side}`,
      { diameter: 0.34, height: 3.1, tessellation: 10 },
      scene
    );
    pillar.position = new Vector3(side, 1.75, 0.6);
    pillar.material = terracottaMat;
    shadows.addShadowCaster(pillar);
    pillar.parent = shrineRoot;
  }

  const archBeam = MeshBuilder.CreateBox(
    "shrineBeam",
    { width: 4.2, height: 0.28, depth: 0.44 },
    scene
  );
  archBeam.position = new Vector3(0, 3.25, 0.6);
  archBeam.material = terracottaMat;
  shadows.addShadowCaster(archBeam);
  archBeam.parent = shrineRoot;

  const shrinePedestal = MeshBuilder.CreateCylinder(
    "shrinePedestal",
    { diameterTop: 1.05, diameterBottom: 1.45, height: 0.95, tessellation: 8 },
    scene
  );
  shrinePedestal.position = new Vector3(0, 0.68, -0.15);
  shrinePedestal.material = stoneMat;
  shadows.addShadowCaster(shrinePedestal);
  shrinePedestal.parent = shrineRoot;

  const shrineCrystal = MeshBuilder.CreatePolyhedron(
    "shrineCrystal",
    { type: 1, size: 0.48 },
    scene
  );
  shrineCrystal.position = new Vector3(0, 1.85, -0.15);
  shrineCrystal.material = violetGlowMat;
  shadows.addShadowCaster(shrineCrystal);
  shrineCrystal.parent = shrineRoot;

  const shrineHalo = MeshBuilder.CreateTorus(
    "shrineHalo",
    { diameter: 1.35, thickness: 0.045, tessellation: 32 },
    scene
  );
  shrineHalo.position = new Vector3(0, 1.85, -0.15);
  shrineHalo.material = cyanScreenMat;
  shrineHalo.parent = shrineRoot;

  const shrineLight = new PointLight(
    "shrineLight",
    new Vector3(0, 2.2, 8.4),
    scene
  );
  shrineLight.diffuse = new Color3(0.72, 0.56, 1.0);
  shrineLight.intensity = 4.5;
  shrineLight.range = 14;

  // 4. Quiet Pond with Wooden Pier, Lily Pads & Reeds (front-left)
  const pondRoot = new TransformNode("pond", scene);
  pondRoot.position = new Vector3(-7.8, 0, 5.8);
  pondRoot.parent = root;

  const waterMat = makePbr(scene, "waterMat", new Color3(0.05, 0.24, 0.36), 0.12, 0, new Color3(0.01, 0.05, 0.08));
  const bed = MeshBuilder.CreateCylinder("pondBed", { diameter: 6.7, height: 0.06, tessellation: 36 }, scene);
  bed.position.y = 0.03;
  bed.material = makePbr(scene, "pondBedMat", new Color3(0.2, 0.19, 0.15), 1, 0);
  bed.receiveShadows = true;
  bed.parent = pondRoot;

  const waterDisc = MeshBuilder.CreateDisc(
    "waterDisc",
    { radius: 3.1, tessellation: 36 },
    scene
  );
  waterDisc.rotation.x = Math.PI / 2;
  waterDisc.position = new Vector3(0, 0.1, 0);
  waterDisc.receiveShadows = true;
  waterDisc.material = waterMat;
  waterDisc.parent = pondRoot;

  // Ring of natural stones around the pond
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const boulder = MeshBuilder.CreateSphere(
      `pondRock_${i}`,
      { diameterX: 0.85 + (i % 3) * 0.25, diameterY: 0.45, diameterZ: 0.75, segments: 6 },
      scene
    );
    boulder.position = new Vector3(Math.cos(a) * 3.15, 0.15, Math.sin(a) * 3.15);
    boulder.rotation.y = a;
    boulder.material = stoneMat;
    shadows.addShadowCaster(boulder);
    boulder.parent = pondRoot;
  }

  // Wooden pier extending to the pond edge
  for (let p = 0; p < 4; p++) {
    const plank = MeshBuilder.CreateBox(
      `pierPlank_${p}`,
      { width: 0.42, height: 0.1, depth: 1.45 },
      scene
    );
    plank.position = new Vector3(2.9 - p * 0.5, 0.22, -0.7);
    plank.rotation.y = -0.25;
    plank.material = lightWoodMat;
    shadows.addShadowCaster(plank);
    plank.parent = pondRoot;
  }

  // Lily pads
  const lilyMat = makePbr(scene, "lilyMat", new Color3(0.18, 0.48, 0.3), 0.75, 0.03);
  for (const [lx, lz] of [
    [-0.9, 0.8],
    [-1.4, -0.7],
    [0.5, 1.3],
  ]) {
    const pad = MeshBuilder.CreateCylinder(
      `lilyPad_${lx}_${lz}`,
      { diameter: 0.65, height: 0.03, tessellation: 14 },
      scene
    );
    pad.position = new Vector3(lx, 0.12, lz);
    pad.material = lilyMat;
    pad.parent = pondRoot;
  }

  const rippleMat = makePbr(scene, "rippleMat", new Color3(0.6, 0.8, 0.9), 0.2, 0, new Color3(0.08, 0.16, 0.2));
  rippleMat.alpha = 0.45;
  const pondRipples: Mesh[] = [];
  for (let r = 0; r < 2; r++) {
    const ripple = MeshBuilder.CreateTorus(
      `pondRipple_${r}`,
      { diameter: 1.5, thickness: 0.035, tessellation: 28 },
      scene
    );
    ripple.position = new Vector3(0, 0.1, 0);
    ripple.material = rippleMat;
    ripple.parent = pondRoot;
    pondRipples.push(ripple);
  }

  addBench(scene, root, shadows, lightWoodMat, darkIronMat, new Vector3(-4.5, 0, 7.6), -Math.PI * 0.68, "pondBench");

  // 5. Town Museum & Exhibition Hall (front-right, inspired by Pino's changing Museum)
  const museumRoot = new TransformNode("museum", scene);
  museumRoot.position = new Vector3(8.2, 0, 5.6);
  museumRoot.rotation.y = -Math.PI * 0.72;
  museumRoot.parent = root;

  const museumPlinth = MeshBuilder.CreateBox(
    "museumPlinth",
    { width: 4.8, height: 0.28, depth: 3.9 },
    scene
  );
  museumPlinth.position = new Vector3(0, 0.14, 0);
  museumPlinth.material = stoneMat;
  museumPlinth.receiveShadows = true;
  museumPlinth.parent = museumRoot;

  const museumHall = MeshBuilder.CreateBox(
    "museumHall",
    { width: 4.0, height: 2.35, depth: 3.1 },
    scene
  );
  museumHall.position = new Vector3(0, 1.45, -0.1);
  museumHall.material = creamWallMat;
  museumHall.receiveShadows = true;
  shadows.addShadowCaster(museumHall);
  museumHall.parent = museumRoot;

  const museumDome = MeshBuilder.CreateCylinder(
    "museumDome",
    { diameterTop: 2.2, diameterBottom: 3.8, height: 0.85, tessellation: 12 },
    scene
  );
  museumDome.convertToFlatShadedMesh();
  museumDome.position = new Vector3(0, 3.05, -0.1);
  museumDome.material = tealRoofMat;
  shadows.addShadowCaster(museumDome);
  museumDome.parent = museumRoot;

  const skylight = MeshBuilder.CreateCylinder(
    "museumSkylight",
    { diameter: 1.5, height: 0.22, tessellation: 16 },
    scene
  );
  skylight.position = new Vector3(0, 3.55, -0.1);
  skylight.material = cyanScreenMat;
  skylight.parent = museumRoot;

  for (const fx of [-1.05, 1.05]) {
    const frame = MeshBuilder.CreateBox(
      `museumFrame_${fx}`,
      { width: 0.95, height: 1.1, depth: 0.12 },
      scene
    );
    frame.position = new Vector3(fx, 1.45, 1.46);
    frame.material = woodMat;
    frame.parent = museumRoot;

    const canvasArt = MeshBuilder.CreateBox(
      `museumArt_${fx}`,
      { width: 0.72, height: 0.86, depth: 0.15 },
      scene
    );
    canvasArt.position = new Vector3(fx, 1.45, 1.47);
    canvasArt.material = fx < 0 ? violetGlowMat : warmLanternMat;
    canvasArt.parent = museumRoot;
  }

  for (const x of [-1.05, 1.05]) addWindow(scene, museumRoot, `museumBack${x}`, new Vector3(x, 1.5, -1.68), Math.PI, 0.7, 1.1, warmLanternMat, lightWoodMat);
  for (const s of [-1, 1]) addWindow(scene, museumRoot, `museumSide${s}`, new Vector3(s * 2.03, 1.5, -0.1), (s * Math.PI) / 2, 0.8, 1.1, warmLanternMat, lightWoodMat);

  const museumLight = new PointLight(
    "museumLight",
    new Vector3(6.6, 2.3, 4.4),
    scene
  );
  museumLight.diffuse = new Color3(0.68, 0.86, 1.0);
  museumLight.intensity = 3.2;
  museumLight.range = 12;

  // Streetlamps around the walkways
  addLanternPost(scene, root, shadows, darkIronMat, warmLanternMat, new Vector3(-3.8, 0, -2.1), 0, true);
  addLanternPost(scene, root, shadows, darkIronMat, warmLanternMat, new Vector3(3.9, 0, -1.9), 1, true);
  addLanternPost(scene, root, shadows, darkIronMat, warmLanternMat, new Vector3(-2.3, 0, 5.2), 2, false);
  addLanternPost(scene, root, shadows, darkIronMat, warmLanternMat, new Vector3(2.3, 0, 5.2), 3, false);

  // Layered pine trees and stylized bushes around the perimeter
  const pineMat = makePbr(scene, "pineMat", new Color3(0.12, 0.33, 0.24), 0.86, 0.02);
  const pineLightMat = makePbr(scene, "pineLightMat", new Color3(0.16, 0.4, 0.29), 0.85, 0.02);

  const treeCoords = [
    new Vector3(-13.5, 0, -10.5),
    new Vector3(-14.5, 0, -1.2),
    new Vector3(-13.0, 0, 10.2),
    new Vector3(13.2, 0, -9.8),
    new Vector3(13.8, 0, 1.5),
    new Vector3(10.5, 0, 10.8),
    new Vector3(-1.8, 0, -13.2),
    new Vector3(4.5, 0, -12.6),
  ];

  treeCoords.forEach((pos, idx) => {
    const tree = new TransformNode(`pine_${idx}`, scene);
    tree.position = pos;
    const scale = 0.85 + (idx % 3) * 0.22;
    tree.scaling.setAll(scale);
    tree.parent = root;

    const trunk = MeshBuilder.CreateCylinder(
      `trunk_${idx}`,
      { diameter: 0.42, height: 1.6, tessellation: 8 },
      scene
    );
    trunk.position = new Vector3(0, 0.8, 0);
    trunk.material = woodMat;
    shadows.addShadowCaster(trunk);
    trunk.parent = tree;

    for (let tier = 0; tier < 3; tier++) {
      const cone = MeshBuilder.CreateCylinder(
        `canopy_${idx}_${tier}`,
        {
          diameterTop: 0,
          diameterBottom: 2.8 - tier * 0.55,
          height: 2.0 - tier * 0.2,
          tessellation: 7,
        },
        scene
      );
      cone.position = new Vector3(0, 2.0 + tier * 1.15, 0);
      cone.material = tier === 2 ? pineLightMat : pineMat;
      cone.convertToFlatShadedMesh();
      if (snowMat) {
        const cap = MeshBuilder.CreateCylinder(
          `treeSnow_${idx}_${tier}`,
          { diameterTop: 0, diameterBottom: (2.8 - tier * 0.55) * 0.74, height: (2.0 - tier * 0.2) * 0.74, tessellation: 7 },
          scene
        );
        cap.position.y = 2.0 + tier * 1.15 + (2.0 - tier * 0.2) * 0.15;
        cap.material = snowMat;
        cap.convertToFlatShadedMesh();
        cap.parent = tree;
      }
      shadows.addShadowCaster(cone);
      cone.parent = tree;
    }
  });

  // Ambient drifting fireflies
  const fireflyMat = makePbr(
    scene,
    "fireflyMat",
    new Color3(0.9, 1.0, 0.55),
    0.2,
    0,
    new Color3(0.85, 0.98, 0.42)
  );
  const fireflies: FireflyMote[] = [];
  const fireflyCenters = [
    new Vector3(-7.8, 1.2, 5.8),
    new Vector3(0, 1.4, 8.6),
    new Vector3(-7.5, 1.5, -5.5),
    new Vector3(7.5, 1.4, -4.5),
    new Vector3(0, 1.3, 0),
  ];

  for (let i = 0; i < 18; i++) {
    const center = fireflyCenters[i % fireflyCenters.length];
    const mote = MeshBuilder.CreateSphere(
      `firefly_${i}`,
      { diameter: 0.09, segments: 6 },
      scene
    );
    mote.material = fireflyMat;
    mote.parent = root;
    fireflies.push({
      mesh: mote,
      origin: center.add(
        new Vector3(
          Math.sin(i * 1.9) * 2.6,
          (i % 4) * 0.35,
          Math.cos(i * 2.3) * 2.6
        )
      ),
      speed: 0.65 + (i % 5) * 0.18,
      phase: i * 1.15,
      radius: 0.55 + (i % 3) * 0.35,
    });
  }

  // Everyday places: cafe, library, railway station, and Kiwi's roost
  const roseGlowMat = makePbr(scene, "roseGlowMat", new Color3(1.0, 0.55, 0.6), 0.2, 0, new Color3(0.95, 0.35, 0.45));
  const brickMat = makePbr(scene, "brickMat", new Color3(0.52, 0.27, 0.22), 0.86, 0.03);
  const slateMat = makePbr(scene, "slateMat", new Color3(0.2, 0.23, 0.3), 0.7, 0.1);
  slateMat.albedoTexture = terracottaRoofMat.albedoTexture;

  const cafeRoot = addSimpleBuilding(scene, root, shadows, {
    name: "cafe", position: new Vector3(-11.2, 0, -0.6), width: 3.4, depth: 2.8, height: 2.3,
    wallMat: creamWallMat, roofMat: terracottaRoofMat, trimMat: woodMat, glowMat: warmLanternMat, signMat: roseGlowMat, snowMat,
  });
  const cafeChimney = MeshBuilder.CreateBox("cafeChimney", { width: 0.42, height: 1.5, depth: 0.42 }, scene);
  cafeChimney.position = new Vector3(-12, 3.3, -1);
  cafeChimney.material = brickMat;
  cafeChimney.parent = root;
  shadows.addShadowCaster(cafeChimney);
  const libraryRoot = addSimpleBuilding(scene, root, shadows, {
    name: "library", position: new Vector3(0, 0, -11), width: 4.4, depth: 3.0, height: 2.9,
    wallMat: stoneMat, roofMat: slateMat, trimMat: darkIronMat, glowMat: warmLanternMat, signMat: violetGlowMat, snowMat,
  });
  const stationRoot = addSimpleBuilding(scene, root, shadows, {
    name: "station", position: new Vector3(11.4, 0, -0.6), width: 3.8, depth: 2.6, height: 2.5,
    wallMat: brickMat, roofMat: slateMat, trimMat: darkIronMat, glowMat: warmLanternMat, signMat: cyanScreenMat, snowMat,
  });
  const roostRoot = addSimpleBuilding(scene, root, shadows, {
    name: "roost", position: new Vector3(-4.6, 0, 11.6), width: 2.4, depth: 2.2, height: 1.9,
    wallMat: lightWoodMat, roofMat: tealRoofMat, trimMat: woodMat, glowMat: warmLanternMat, signMat: warmLanternMat, snowMat,
  });

  // A short stretch of track beside the station for the midnight train
  for (const offset of [-0.55, 0.55]) {
    const rail = MeshBuilder.CreateBox(`stationRail${offset}`, { width: 0.08, height: 0.08, depth: 12 }, scene);
    rail.position = new Vector3(13.9 + offset, 0.1, -0.6);
    rail.material = darkIronMat;
    rail.parent = root;
  }
  for (let i = 0; i < 16; i++) {
    const sleeper = MeshBuilder.CreateBox(`stationSleeper${i}`, { width: 1.6, height: 0.06, depth: 0.22 }, scene);
    sleeper.position = new Vector3(13.9, 0.05, -6.2 + i * 0.75);
    sleeper.material = woodMat;
    sleeper.parent = root;
  }

  addCobblePath(scene, root, cobbleMat, new Vector3(0, 0, 0), new Vector3(-9.2, 0, -0.4), 8);
  addCobblePath(scene, root, cobbleMat, new Vector3(0, 0, 0), new Vector3(0, 0, -9.2), 8);
  addCobblePath(scene, root, cobbleMat, new Vector3(0, 0, 0), new Vector3(9.4, 0, -0.4), 8);
  addCobblePath(scene, root, cobbleMat, new Vector3(0, 0, 0), new Vector3(-3.8, 0, 9.8), 8);

  tagInteractive(cafeRoot, "cafe", "Lantern Cafe · Where Kiwi eats");
  tagInteractive(libraryRoot, "library", "Town Library · Quiet reading");
  tagInteractive(stationRoot, "station", "Railway Station · The midnight train leaves from here");
  tagInteractive(roostRoot, "roost", "Kiwi's Roost · Home, and where Kiwi sleeps");

  // Tag landmarks for direct 3D hover & click interactivity
  tagInteractive(monumentBase, "plaza", "Plaza Monument · Click to switch sky mood");
  tagInteractive(plazaCore, "plaza", "Plaza Monument · Click to switch sky mood");
  tagInteractive(workshopRoot, "workshop", "Workshop · Click to open Creations Studio");
  tagInteractive(shopRoot, "shop", "Shop Stall · Click to open AI Trinket Shop");
  tagInteractive(shrineRoot, "shrine", "Visitor Shrine · Click to leave a request");
  tagInteractive(museumRoot, "museum", "Town Museum · Click to view AI Exhibits");
  tagInteractive(waterDisc, "pond", "Quiet Pond · Click to splash ripples");
  pondRipples.forEach((r) => tagInteractive(r, "pond", "Quiet Pond · Click to splash ripples"));

  const landmarks: Record<LandmarkId, TownLandmark> = {
    plaza: {
      id: "plaza",
      label: "Central Plaza",
      standPosition: new Vector3(0, 0.14, 2.2),
      lookAt: new Vector3(0, 0.8, 0),
    },
    workshop: {
      id: "workshop",
      label: "Code & Web Workshop",
      standPosition: new Vector3(-5.0, 0.05, -2.9),
      lookAt: new Vector3(-7.8, 1.2, -6.2),
    },
    shop: {
      id: "shop",
      label: "Creator Shop Stall",
      standPosition: new Vector3(5.3, 0.05, -2.6),
      lookAt: new Vector3(7.9, 1.2, -5.2),
    },
    shrine: {
      id: "shrine",
      label: "Visitor Shrine",
      standPosition: new Vector3(0, 0.1, 5.8),
      lookAt: new Vector3(0, 1.5, 8.6),
    },
    pond: {
      id: "pond",
      label: "Quiet Pond",
      standPosition: new Vector3(-4.5, 0.05, 4.7),
      lookAt: new Vector3(-7.8, 0.4, 5.8),
    },
    museum: {
      id: "museum",
      label: "Town Museum",
      standPosition: new Vector3(5.1, 0.05, 3.8),
      lookAt: new Vector3(8.2, 1.4, 5.6),
    },
    cafe: {
      id: "cafe",
      label: "Lantern Cafe",
      standPosition: new Vector3(-8.9, 0.05, -0.5),
      lookAt: new Vector3(-11.2, 1.2, -0.6),
    },
    library: {
      id: "library",
      label: "Town Library",
      standPosition: new Vector3(0, 0.05, -8.8),
      lookAt: new Vector3(0, 1.4, -11),
    },
    station: {
      id: "station",
      label: "Railway Station",
      standPosition: new Vector3(9.1, 0.05, -0.5),
      lookAt: new Vector3(11.4, 1.2, -0.6),
    },
    roost: {
      id: "roost",
      label: "Kiwi's Roost",
      standPosition: new Vector3(-3.9, 0.05, 9.6),
      lookAt: new Vector3(-4.6, 1.0, 11.6),
    },
  };

  // the town itself never moves, so stop recalculating it every frame
  const moving = new Set<unknown>([shrineCrystal, shrineHalo, plazaCore, ...shopArtifacts, ...pondRipples, ...fireflies.map((f) => f.mesh)]);
  joinStill(root.getChildMeshes(false).filter((m): m is Mesh => m instanceof Mesh && !moving.has(m)), root, shadows);

  return {
    root,
    landmarks,
    animatedMeshes: {
      shrineCrystal,
      shrineHalo,
      shopArtifacts,
      pondRipples,
      plazaCore,
      fireflies,
    },
  };
}
