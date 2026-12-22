import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  GlowLayer,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  Observer,
  PBRMaterial,
  PointerEventTypes,
  PointerInfo,
  Scene,
  ShadowGenerator,
  Vector3,
} from "@babylonjs/core";
import { GameScene } from "../core/GameApp";
import { BrainConfigPublic, WorldCreationItem, WorldState } from "../types/world";
import { PreviewOverlay } from "../ui/PreviewOverlay";
import { AutonomousAgentPreview } from "../world/AutonomousAgentPreview";
import {
  BuiltTown,
  InteractiveMetadata,
  LandmarkId,
  addCustomPlace,
  buildPreviewTown,
} from "../world/TownBuilder";
import { CompanionLayer } from "../world/Companions";
import { PosterWall } from "../world/PosterWall";

interface SplashRing {
  mesh: Mesh;
  mat: PBRMaterial;
  age: number;
}

interface SkyMoodPreset {
  name: string;
  sky: Color3;
  fill: Color3;
  fillIntensity: number;
  moon: Color3;
  moonIntensity: number;
}

const SKY_MOODS: SkyMoodPreset[] = [
  {
    name: "Night Sky",
    sky: new Color3(0.032, 0.045, 0.082),
    fill: new Color3(0.68, 0.8, 1.0),
    fillIntensity: 0.55,
    moon: new Color3(0.84, 0.91, 1.0),
    moonIntensity: 1.25,
  },
  {
    name: "Aurora Dusk",
    sky: new Color3(0.055, 0.045, 0.115),
    fill: new Color3(0.55, 0.92, 0.86),
    fillIntensity: 0.65,
    moon: new Color3(0.75, 0.88, 1.0),
    moonIntensity: 1.15,
  },
  {
    name: "Lantern Dawn",
    sky: new Color3(0.11, 0.075, 0.105),
    fill: new Color3(1.0, 0.82, 0.68),
    fillIntensity: 0.72,
    moon: new Color3(1.0, 0.86, 0.68),
    moonIntensity: 1.35,
  },
];

/**
 * Living 3D town scene synced in real time via SSE with the backend cognitive brain.
 */
export class AutonomousTownPreviewScene implements GameScene {
  public readonly scene: Scene;
  private readonly engine: Engine;

  private camera!: ArcRotateCamera;
  private skyFill!: HemisphericLight;
  private moonLight!: DirectionalLight;
  private town!: BuiltTown;
  private shadows!: ShadowGenerator;
  private companions!: CompanionLayer;
  private posters!: PosterWall;
  private agent!: AutonomousAgentPreview;
  private overlay!: PreviewOverlay;
  private glowLayer!: GlowLayer;
  private pointerObserver: Observer<PointerInfo> | null = null;
  private eventSource: EventSource | null = null;

  private readonly activeSplashes: SplashRing[] = [];
  private skyMoodIndex = 0;
  private followAgent = false;
  private cameraTargetGoal = new Vector3(0, 1.0, 0);
  private elapsed = 0;

  constructor(engine: Engine) {
    this.engine = engine;
    this.scene = new Scene(engine);
  }

  public init(): void {
    const initialMood = SKY_MOODS[0];
    this.scene.clearColor = new Color4(
      initialMood.sky.r,
      initialMood.sky.g,
      initialMood.sky.b,
      1
    );
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogColor = initialMood.sky.clone();
    this.scene.fogDensity = 0.011;

    const canvas = this.engine.getRenderingCanvas();

    this.camera = new ArcRotateCamera(
      "townCamera",
      -Math.PI / 2.35,
      Math.PI / 3.05,
      21,
      new Vector3(0, 1.0, 0),
      this.scene
    );
    this.camera.lowerRadiusLimit = 7;
    this.camera.upperRadiusLimit = 34;
    this.camera.lowerBetaLimit = 0.25;
    this.camera.upperBetaLimit = Math.PI / 2 - 0.08;
    this.camera.wheelDeltaPercentage = 0.025;
    this.camera.inertia = 0.86;
    if (canvas) {
      this.camera.attachControl(canvas, true);
    }

    this.glowLayer = new GlowLayer("townGlow", this.scene, {
      blurKernelSize: 48,
    });
    this.glowLayer.intensity = 0.68;

    this.skyFill = new HemisphericLight(
      "skyFill",
      new Vector3(0, 1, 0),
      this.scene
    );
    this.skyFill.intensity = initialMood.fillIntensity;
    this.skyFill.diffuse = initialMood.fill.clone();
    this.skyFill.groundColor = new Color3(0.09, 0.11, 0.16);

    this.moonLight = new DirectionalLight(
      "moonLight",
      new Vector3(-0.55, -1, -0.45).normalize(),
      this.scene
    );
    this.moonLight.position = new Vector3(16, 28, 14);
    this.moonLight.diffuse = initialMood.moon.clone();
    this.moonLight.intensity = initialMood.moonIntensity;

    const shadows = new ShadowGenerator(2048, this.moonLight);
    shadows.usePercentageCloserFiltering = true;

    this.createMoonAndStars();
    this.town = buildPreviewTown(this.scene, shadows);
    this.shadows = shadows;
    this.companions = new CompanionLayer(this.scene, shadows, this.town.landmarks);
    this.posters = new PosterWall(this.scene, shadows, new Vector3(5.6, 0, 2.2), Math.atan2(-5.6, -2.2) + Math.PI); // posters face the plaza
    this.agent = new AutonomousAgentPreview(this.scene, shadows, this.town.landmarks);

    this.overlay = new PreviewOverlay({
      onOwnerAction: async (path, body, token) => {
        if (!token) return { ok: false, message: "Enter the admin token in the field below first." };
        try {
          const res = await fetch(path, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-admin-token": token },
            body: JSON.stringify(body),
          });
          const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
          return { ok: res.ok, message: data.message || data.error || (res.ok ? "Done." : "Something went wrong.") };
        } catch {
          return { ok: false, message: "Network error." };
        }
      },
      onLikeDiary: async (id) => {
        await fetch("/api/diary/like", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id }),
        });
      },
      onSendOffering: async (message, name) => {
        const res = await fetch("/api/offerings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message, name }),
        });
        if (res.ok) {
          const data = (await res.json()) as { state: WorldState };
          this.applyServerState(data.state);
        }
      },
      onTriggerThink: async () => {
        const res = await fetch("/api/interact/think", { method: "POST" });
        if (res.ok) {
          const data = (await res.json()) as { state: WorldState };
          this.applyServerState(data.state);
        }
      },
      onBuildNewSite: async (topic): Promise<WorldCreationItem | null> => {
        const res = await fetch("/api/creations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ topic }),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as {
          creation: WorldCreationItem;
          state: WorldState;
        };
        this.applyServerState(data.state);
        return data.creation;
      },
      onBuyShopItem: async (itemId) => {
        const res = await fetch("/api/shop/buy", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemId }),
        });
        if (res.ok) {
          const data = (await res.json()) as { state: WorldState };
          this.applyServerState(data.state);
        }
      },
      onSaveConfig: async (patch) => {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (typeof patch.adminToken === "string" && patch.adminToken) {
          headers["x-admin-token"] = patch.adminToken;
        }
        const res = await fetch("/api/config", {
          method: "POST",
          headers,
          body: JSON.stringify(patch),
        });
        if (res.ok) {
          await this.fetchInitialState();
        }
      },
      onToggleFollow: (follow) => {
        this.followAgent = follow;
      },
      onFocusLandmark: (landmarkId: LandmarkId) => {
        this.focusLandmark(landmarkId);
      },
      onCycleSkyMood: () => this.cycleSkyMood(),
    });

    this.setupPointerInteractions(canvas);
    void this.fetchInitialState();
    this.connectLiveEvents();
  }

  private async fetchInitialState(): Promise<void> {
    try {
      const res = await fetch("/api/state");
      if (!res.ok) return;
      const data = (await res.json()) as {
        state: WorldState;
        config: BrainConfigPublic;
      };
      this.applyServerState(data.state, data.config);
    } catch {
      // Backend unavailable in standalone static mode
    }
  }

  private connectLiveEvents(): void {
    try {
      this.eventSource = new EventSource("/api/events");
      this.eventSource.onmessage = (event) => {
        const payload = JSON.parse(event.data) as {
          type: string;
          state?: WorldState;
          config?: BrainConfigPublic;
        };
        if (payload.type === "state" && payload.state) {
          this.applyServerState(payload.state, payload.config);
        }
      };
    } catch {
      // Ignore if SSE unsupported
    }
  }

  private applyServerState(state: WorldState, config?: BrainConfigPublic): void {
    for (const place of state.places || []) addCustomPlace(this.scene, this.town, this.shadows, place);
    this.companions.sync(state.companions || []);
    // one poster per project (its newest version), so the board shows different things
    const onBoard = new Set<string>();
    const pages = (state.creations || []).filter((c) => {
      const project = c.threadId || c.id;
      if ((c.kind !== "Made by Kiwi" && c.kind !== "Commission") || onBoard.has(project)) return false;
      onBoard.add(project);
      return true;
    });
    this.posters.sync(pages.map((c) => ({ title: c.title, url: c.url, kind: c.kind })));
    this.agent.syncFromServer(state.agent.location, state.agent.thought);
    this.overlay.syncWorldState(state, config);
  }

  private setupPointerInteractions(canvas: HTMLCanvasElement | null): void {
    this.pointerObserver = this.scene.onPointerObservable.add((info) => {
      if (info.type === PointerEventTypes.POINTERMOVE) {
        const pick = this.scene.pick(this.scene.pointerX, this.scene.pointerY);
        const meta = pick?.hit
          ? (pick.pickedMesh?.metadata as InteractiveMetadata | undefined)
          : undefined;
        if (meta?.hint) {
          if (canvas) canvas.style.cursor = "pointer";
          this.overlay.setHoverHint(meta.hint, this.scene.pointerX, this.scene.pointerY);
        } else {
          if (canvas) canvas.style.cursor = "grab";
          this.overlay.setHoverHint(null);
        }
        return;
      }

      if (info.type === PointerEventTypes.POINTERTAP) {
        const pick = info.pickInfo;
        const meta = pick?.hit
          ? (pick.pickedMesh?.metadata as InteractiveMetadata | undefined)
          : undefined;
        if (!meta) return;

        switch (meta.interactive) {
          case "companion":
            this.agent.waveBack();
            void fetch("/api/interact/wave", { method: "POST" });
            break;
          case "pet":
            this.agent.petMochi();
            break;
          case "workshop":
            this.focusLandmark("workshop");
            this.overlay.highlightLandmark("workshop");
            this.overlay.openStudio("gallery");
            break;
          case "museum":
            this.focusLandmark("museum");
            this.overlay.highlightLandmark("museum");
            this.overlay.openStudio("gallery");
            break;
          case "shop":
            this.focusLandmark("shop");
            this.overlay.highlightLandmark("shop");
            this.overlay.openStudio("shop");
            break;
          case "shrine":
            this.focusLandmark("shrine");
            this.overlay.highlightLandmark("shrine");
            this.overlay.setSidebarOpen(true, true);
            break;
          case "pond":
            if (pick?.pickedPoint) {
              this.spawnPondSplash(pick.pickedPoint);
            }
            break;
          case "plaza":
            this.cycleSkyMood();
            break;
          default:
            if (String(meta.interactive).startsWith("poster:")) {
              window.open(String(meta.interactive).slice(7), "_blank", "noopener");
            } else if (this.town.landmarks[meta.interactive]) {
              this.focusLandmark(meta.interactive);
              this.overlay.highlightLandmark(meta.interactive);
            }
            break;
        }
      }
    });
  }

  private focusLandmark(landmarkId: LandmarkId): void {
    this.followAgent = false;
    const landmark = this.town.landmarks[landmarkId];
    this.cameraTargetGoal.copyFrom(landmark.lookAt);
    this.cameraTargetGoal.y = 1.1;
  }

  private cycleSkyMood(): string {
    this.skyMoodIndex = (this.skyMoodIndex + 1) % SKY_MOODS.length;
    const mood = SKY_MOODS[this.skyMoodIndex];
    this.scene.clearColor = new Color4(mood.sky.r, mood.sky.g, mood.sky.b, 1);
    this.scene.fogColor = mood.sky.clone();
    this.skyFill.diffuse = mood.fill.clone();
    this.skyFill.intensity = mood.fillIntensity;
    this.moonLight.diffuse = mood.moon.clone();
    this.moonLight.intensity = mood.moonIntensity;
    return mood.name;
  }

  private spawnPondSplash(worldPoint: Vector3): void {
    const mat = new PBRMaterial(`splashMat_${Date.now()}`, this.scene);
    mat.albedoColor = new Color3(0.45, 0.92, 1.0);
    mat.emissiveColor = new Color3(0.32, 0.82, 1.0);
    mat.alpha = 0.9;

    const ring = MeshBuilder.CreateTorus(
      `splashRing_${Date.now()}`,
      { diameter: 0.45, thickness: 0.045, tessellation: 24 },
      this.scene
    );
    ring.position = new Vector3(worldPoint.x, 0.085, worldPoint.z);
    ring.material = mat;

    this.activeSplashes.push({ mesh: ring, mat, age: 0 });
  }

  private createMoonAndStars(): void {
    const moonMat = new PBRMaterial("moonMat", this.scene);
    moonMat.albedoColor = new Color3(0.96, 0.94, 0.86);
    moonMat.emissiveColor = new Color3(0.85, 0.82, 0.68);
    moonMat.roughness = 0.4;

    const moon = MeshBuilder.CreateSphere(
      "moon",
      { diameter: 3.4, segments: 18 },
      this.scene
    );
    moon.position = new Vector3(-22, 22, -26);
    moon.material = moonMat;

    const starMat = new PBRMaterial("starMat", this.scene);
    starMat.albedoColor = new Color3(0.9, 0.96, 1);
    starMat.emissiveColor = new Color3(0.75, 0.88, 1);

    for (let i = 0; i < 65; i++) {
      const angle = (i * 137.5 * Math.PI) / 180;
      const dist = 28 + (i % 9) * 2.4;
      const star = MeshBuilder.CreateSphere(
        `star_${i}`,
        { diameter: 0.12 + (i % 3) * 0.06, segments: 6 },
        this.scene
      );
      star.position = new Vector3(
        Math.cos(angle) * dist,
        12 + (i % 11) * 1.5,
        Math.sin(angle) * dist
      );
      star.material = starMat;
    }
  }

  public update(deltaSeconds: number): void {
    this.elapsed += deltaSeconds;
    this.agent.update(deltaSeconds);
    this.companions.update(deltaSeconds);

    const {
      shrineCrystal,
      shrineHalo,
      shopArtifacts,
      pondRipples,
      plazaCore,
      fireflies,
    } = this.town.animatedMeshes;

    shrineCrystal.rotation.y += deltaSeconds * 1.1;
    shrineCrystal.position.y = 1.85 + Math.sin(this.elapsed * 2.2) * 0.14;

    shrineHalo.rotation.y -= deltaSeconds * 0.8;
    shrineHalo.rotation.x = Math.sin(this.elapsed * 1.1) * 0.35;

    plazaCore.rotation.y += deltaSeconds * 0.9;
    plazaCore.position.y = 1.05 + Math.sin(this.elapsed * 2.0) * 0.08;

    shopArtifacts.forEach((artifact, idx) => {
      artifact.rotation.y += deltaSeconds * (1.2 + idx * 0.25);
      artifact.position.y = 1.68 + Math.sin(this.elapsed * 2.4 + idx * 1.4) * 0.09;
    });

    pondRipples.forEach((ripple, idx) => {
      const phase = (this.elapsed * 0.38 + idx * 0.5) % 1;
      const scale = 0.6 + phase * 1.4;
      ripple.scaling.set(scale, 1, scale);
    });

    for (let i = this.activeSplashes.length - 1; i >= 0; i--) {
      const splash = this.activeSplashes[i];
      splash.age += deltaSeconds;
      const progress = splash.age / 1.1;
      if (progress >= 1) {
        splash.mesh.dispose();
        splash.mat.dispose();
        this.activeSplashes.splice(i, 1);
      } else {
        const s = 1 + progress * 3.8;
        splash.mesh.scaling.set(s, 1, s);
        splash.mat.alpha = (1 - progress) * 0.85;
      }
    }

    fireflies.forEach((mote) => {
      const t = this.elapsed * mote.speed + mote.phase;
      mote.mesh.position.set(
        mote.origin.x + Math.cos(t) * mote.radius,
        mote.origin.y + Math.sin(t * 1.6) * 0.28,
        mote.origin.z + Math.sin(t * 0.9) * mote.radius
      );
    });

    if (this.followAgent) {
      this.cameraTargetGoal.set(
        this.agent.root.position.x,
        1.0,
        this.agent.root.position.z
      );
    }

    Vector3.LerpToRef(
      this.camera.target,
      this.cameraTargetGoal,
      Math.min(1, deltaSeconds * 4.5),
      this.camera.target
    );
  }

  public dispose(): void {
    this.eventSource?.close();
    this.eventSource = null;
    if (this.pointerObserver) {
      this.scene.onPointerObservable.remove(this.pointerObserver);
      this.pointerObserver = null;
    }
    this.agent.dispose();
    this.glowLayer.dispose();
    this.overlay.dispose();
    this.scene.dispose();
  }
}
