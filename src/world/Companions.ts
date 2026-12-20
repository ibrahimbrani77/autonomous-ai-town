import {
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  ShadowGenerator,
  TransformNode,
  Vector3,
} from "@babylonjs/core";
import { InteractiveMetadata, TownLandmark } from "./TownBuilder";

export interface CompanionInfo {
  id: string;
  name: string;
  species: string;
  color: string;
  location: string;
  mood: string;
}

interface CompanionBody {
  root: TransformNode;
  target: Vector3;
  phase: number;
}

/** Small round creatures for the beings Kiwi brings into the world. */
export class CompanionLayer {
  private readonly bodies = new Map<string, CompanionBody>();
  private clock = 0;

  constructor(
    private readonly scene: Scene,
    private readonly shadows: ShadowGenerator,
    private readonly landmarks: Record<string, TownLandmark>
  ) {}

  public sync(companions: CompanionInfo[]): void {
    companions.forEach((c, index) => {
      let body = this.bodies.get(c.id);
      if (!body) {
        body = this.create(c);
        this.bodies.set(c.id, body);
      }
      const spot = this.landmarks[c.location] || this.landmarks.plaza;
      const angle = index * 2.1 + 0.6;
      body.target = spot.standPosition.add(new Vector3(Math.cos(angle) * 1.6, 0, Math.sin(angle) * 1.6));
      const meta: InteractiveMetadata = { interactive: `companion:${c.id}`, hint: `${c.name} · ${c.species} · ${c.mood}` };
      for (const mesh of body.root.getChildMeshes()) mesh.metadata = meta;
    });
  }

  public update(dt: number): void {
    this.clock += dt;
    for (const body of this.bodies.values()) {
      const pos = body.root.position;
      const to = body.target.subtract(pos);
      to.y = 0;
      const dist = to.length();
      if (dist > 0.05) {
        const step = Math.min(dist, dt * 1.6);
        pos.addInPlace(to.normalize().scale(step));
        body.root.rotation.y = Math.atan2(to.x, to.z);
      }
      pos.y = 0.05 + Math.abs(Math.sin(this.clock * (dist > 0.05 ? 9 : 2.2) + body.phase)) * (dist > 0.05 ? 0.12 : 0.04);
    }
  }

  private create(c: CompanionInfo): CompanionBody {
    const root = new TransformNode(`companion-${c.id}`, this.scene);
    const color = Color3.FromHexString(/^#[0-9a-f]{6}$/i.test(c.color) ? c.color : "#f4a261");
    const mat = new PBRMaterial(`companion-${c.id}-mat`, this.scene);
    mat.albedoColor = color;
    mat.roughness = 0.65;
    mat.metallic = 0;
    mat.emissiveColor = color.scale(0.12);
    const dark = new PBRMaterial(`companion-${c.id}-eye`, this.scene);
    dark.albedoColor = new Color3(0.05, 0.05, 0.08);
    dark.roughness = 0.3;

    const body = MeshBuilder.CreateSphere(`${c.id}-body`, { diameter: 0.7, segments: 16 }, this.scene);
    body.scaling = new Vector3(1, 0.85, 1);
    body.position.y = 0.32;
    const head = MeshBuilder.CreateSphere(`${c.id}-head`, { diameter: 0.46, segments: 16 }, this.scene);
    head.position = new Vector3(0, 0.78, 0.06);
    const parts: Mesh[] = [body, head];
    for (const side of [-1, 1]) {
      const ear = MeshBuilder.CreateCylinder(`${c.id}-ear${side}`, { diameterTop: 0, diameterBottom: 0.16, height: 0.22, tessellation: 6 }, this.scene);
      ear.position = new Vector3(side * 0.13, 1.02, 0.04);
      ear.rotation.z = side * -0.3;
      const eye = MeshBuilder.CreateSphere(`${c.id}-eye${side}`, { diameter: 0.07 }, this.scene);
      eye.position = new Vector3(side * 0.09, 0.82, 0.26);
      eye.material = dark;
      parts.push(ear, eye);
    }
    for (const mesh of parts) {
      if (!mesh.material) mesh.material = mat;
      mesh.parent = root;
      this.shadows.addShadowCaster(mesh);
    }
    const start = this.landmarks[c.location] || this.landmarks.plaza;
    root.position = start.standPosition.clone();
    return { root, target: root.position.clone(), phase: Math.random() * Math.PI };
  }
}
