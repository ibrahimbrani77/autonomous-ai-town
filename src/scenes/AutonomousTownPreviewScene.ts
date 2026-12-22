import {
  ArcRotateCamera,
  Color3,
  Engine,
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
import { Atmosphere } from "../world/Atmosphere";
import { CompanionLayer } from "../world/Companions";
import { PosterWall } from "../world/PosterWall";

const OVERVIEW = { alpha: -Math.PI / 2.95, beta: 0.92, radius: 24 };

interface SplashRing {
  mesh: Mesh;
  mat: PBRMaterial;
  age: number;
}

/**
 * Living 3D town scene synced in real time via SSE with the backend cognitive brain.
 */
export class AutonomousTownPreviewScene implements GameScene {
  public readonly scene: Scene;
  private readonly engine: Engine;

  private camera!: ArcRotateCamera;
  private atmosphere!: Atmosphere;
  private town!: BuiltTown;
  private shadows!: ShadowGenerator;
  private companions!: CompanionLayer;
  private posters!: PosterWall;
  private agent!: AutonomousAgentPreview;
  private overlay!: PreviewOverlay;
  private pointerObserver: Observer<PointerInfo> | null = null;
  private eventSource: EventSource | null = null;

  private readonly activeSplashes: SplashRing[] = [];
  private followAgent = false;
  private cameraTargetGoal = new Vector3(0, 1.0, 0);
  /** Where the camera is gliding to; null once it arrives or the visitor takes over. */
  private viewGoal: { alpha: number; beta: number; radius: number } | null = null;
  private lastPlace = "";
  private elapsed = 0;

  constructor(engine: Engine) {
    this.engine = engine;
    this.scene = new Scene(engine);
  }

  public init(): void {
    const canvas = this.engine.getRenderingCanvas();

    this.camera = new ArcRotateCamera(
      "townCamera",
      OVERVIEW.alpha,
      OVERVIEW.beta,
      OVERVIEW.radius,
      new Vector3(0, 1.0, 0),
      this.scene
    );
    this.camera.lowerRadiusLimit = 7;
    this.camera.upperRadiusLimit = 30;
    this.camera.minZ = 0.4;
    this.camera.maxZ = 420;
    this.camera.lowerBetaLimit = 0.25;
    this.camera.upperBetaLimit = Math.PI / 2 - 0.13;
    this.camera.wheelDeltaPercentage = 0.025;
    this.camera.inertia = 0.86;
    if (canvas) {
      this.camera.attachControl(canvas, true);
    }

    const month = new Date().getMonth();
    const look = {
      winter: month === 11 || month <= 1,
      mobile: Math.min(window.innerWidth, window.innerHeight) < 600 || matchMedia("(pointer: coarse)").matches,
    };
    // draw at the screen's real sharpness, capped so phones stay smooth
    this.engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, look.mobile ? 1.5 : 1.35));
    this.atmosphere = new Atmosphere(this.scene, this.camera, look.winter, look.mobile);

    const shadows = new ShadowGenerator(look.mobile ? 1024 : 2048, this.atmosphere.sun);
    shadows.usePercentageCloserFiltering = true;
    shadows.bias = 0.002;
    shadows.normalBias = 0.02;

    this.town = buildPreviewTown(this.scene, shadows, look);
    this.atmosphere.adopt(this.town.animatedMeshes.fireflies.map((f) => f.mesh));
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
        this.lastPlace = "";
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
    this.atmosphere.setTownTime(state.town?.time);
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
      if (info.type === PointerEventTypes.POINTERDOWN || info.type === PointerEventTypes.POINTERWHEEL) this.viewGoal = null;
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
    this.viewFromPlaza(landmarkId, landmark.lookAt);
  }

  /** Look at a place from its open, plaza side, never from behind a wall. */
  private viewFromPlaza(id: LandmarkId, at: Vector3): void {
    this.viewGoal =
      id === "plaza"
        ? { ...OVERVIEW }
        : { alpha: Math.atan2(-at.z, -at.x) + 0.45, beta: 1.16, radius: 9.5 };
  }

  private cycleSkyMood(): string {
    return this.atmosphere.nextMood();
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
    ring.position = new Vector3(worldPoint.x, 0.12, worldPoint.z);
    ring.material = mat;

    this.activeSplashes.push({ mesh: ring, mat, age: 0 });
  }

  public update(deltaSeconds: number): void {
    this.elapsed += deltaSeconds;
    this.atmosphere.update(deltaSeconds);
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
      const place = this.agent.currentPlace;
      if (place !== this.lastPlace) {
        this.lastPlace = place;
        this.viewFromPlaza(place === "plaza" ? "" : place, this.town.landmarks[place].lookAt);
      }
      this.cameraTargetGoal.set(
        this.agent.root.position.x,
        1.0,
        this.agent.root.position.z
      );
    }

    if (this.viewGoal) {
      const k = Math.min(1, deltaSeconds * 2.6);
      const turn = Math.atan2(Math.sin(this.viewGoal.alpha - this.camera.alpha), Math.cos(this.viewGoal.alpha - this.camera.alpha));
      this.camera.alpha += turn * k;
      this.camera.beta += (this.viewGoal.beta - this.camera.beta) * k;
      this.camera.radius += (this.viewGoal.radius - this.camera.radius) * k;
      if (Math.abs(turn) < 0.01 && Math.abs(this.viewGoal.radius - this.camera.radius) < 0.05) this.viewGoal = null;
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
    this.atmosphere.dispose();
    this.overlay.dispose();
    this.scene.dispose();
  }
}
