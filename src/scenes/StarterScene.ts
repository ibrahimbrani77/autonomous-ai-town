import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  ShadowGenerator,
  Vector3,
} from "@babylonjs/core";
import { GridMaterial } from "@babylonjs/materials";
import {
  AdvancedDynamicTexture,
  Control,
  Rectangle,
  StackPanel,
  TextBlock,
} from "@babylonjs/gui";
import { GameScene } from "../core/GameApp";
import { InputManager } from "../core/InputManager";

/**
 * Starter 3D sandbox scene verifying rendering, lighting, shadows, input, and HUD.
 * Replace or extend this scene once game mechanics and references are defined.
 */
export class StarterScene implements GameScene {
  public readonly scene: Scene;
  private readonly engine: Engine;
  private readonly input: InputManager;

  private playerMesh!: Mesh;
  private beaconMesh!: Mesh;
  private hudTexture!: AdvancedDynamicTexture;
  private statsLabel!: TextBlock;

  private playerVelocityY = 0;
  private isGrounded = true;
  private elapsedTime = 0;

  private readonly moveSpeed = 7;
  private readonly jumpSpeed = 7.5;
  private readonly gravity = -20;
  private readonly groundRadiusLimit = 18;

  constructor(engine: Engine) {
    this.engine = engine;
    this.scene = new Scene(engine);
    this.input = new InputManager(this.scene);
  }

  public init(): void {
    this.scene.clearColor = new Color4(0.05, 0.07, 0.11, 1);
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogColor = new Color3(0.05, 0.07, 0.11);
    this.scene.fogDensity = 0.012;

    const canvas = this.engine.getRenderingCanvas();

    const camera = new ArcRotateCamera(
      "mainCamera",
      -Math.PI / 2,
      Math.PI / 3,
      16,
      new Vector3(0, 1, 0),
      this.scene
    );
    camera.lowerRadiusLimit = 6;
    camera.upperRadiusLimit = 36;
    camera.lowerBetaLimit = 0.25;
    camera.upperBetaLimit = Math.PI / 2 - 0.08;
    camera.wheelDeltaPercentage = 0.02;
    if (canvas) {
      camera.attachControl(canvas, true);
    }

    const hemiLight = new HemisphericLight(
      "hemiLight",
      new Vector3(0, 1, 0),
      this.scene
    );
    hemiLight.intensity = 0.55;
    hemiLight.groundColor = new Color3(0.1, 0.12, 0.18);

    const sunLight = new DirectionalLight(
      "sunLight",
      new Vector3(-0.6, -1, -0.45).normalize(),
      this.scene
    );
    sunLight.position = new Vector3(15, 25, 12);
    sunLight.intensity = 1.6;

    const shadowGenerator = new ShadowGenerator(2048, sunLight);
    shadowGenerator.usePercentageCloserFiltering = true;

    const ground = MeshBuilder.CreateGround(
      "ground",
      { width: 44, height: 44, subdivisions: 2 },
      this.scene
    );
    const gridMat = new GridMaterial("gridMat", this.scene);
    gridMat.majorUnitFrequency = 5;
    gridMat.minorUnitVisibility = 0.35;
    gridMat.gridRatio = 1;
    gridMat.mainColor = new Color3(0.08, 0.1, 0.15);
    gridMat.lineColor = new Color3(0.24, 0.52, 0.88);
    gridMat.backFaceCulling = false;
    ground.material = gridMat;
    ground.receiveShadows = true;

    this.playerMesh = MeshBuilder.CreateCapsule(
      "playerPlaceholder",
      { height: 2, radius: 0.5 },
      this.scene
    );
    this.playerMesh.position = new Vector3(0, 1, 0);
    const playerMat = new PBRMaterial("playerMat", this.scene);
    playerMat.albedoColor = new Color3(0.22, 0.74, 0.97);
    playerMat.metallic = 0.25;
    playerMat.roughness = 0.35;
    this.playerMesh.material = playerMat;
    shadowGenerator.addShadowCaster(this.playerMesh);

    this.beaconMesh = MeshBuilder.CreatePolyhedron(
      "beacon",
      { type: 1, size: 0.7 },
      this.scene
    );
    this.beaconMesh.position = new Vector3(4, 1.8, 4);
    const beaconMat = new PBRMaterial("beaconMat", this.scene);
    beaconMat.albedoColor = new Color3(0.98, 0.55, 0.22);
    beaconMat.emissiveColor = new Color3(0.4, 0.15, 0.04);
    beaconMat.metallic = 0.4;
    beaconMat.roughness = 0.2;
    this.beaconMesh.material = beaconMat;
    shadowGenerator.addShadowCaster(this.beaconMesh);

    this.createReferencePillars(shadowGenerator);
    this.createHud();

    camera.lockedTarget = this.playerMesh;
  }

  private createReferencePillars(shadowGenerator: ShadowGenerator): void {
    const pillarMat = new PBRMaterial("pillarMat", this.scene);
    pillarMat.albedoColor = new Color3(0.2, 0.24, 0.32);
    pillarMat.metallic = 0.15;
    pillarMat.roughness = 0.6;

    const positions = [
      new Vector3(-6, 1.5, -5),
      new Vector3(6, 2, -6),
      new Vector3(-7, 1, 6),
    ];

    positions.forEach((pos, index) => {
      const height = pos.y * 2;
      const box = MeshBuilder.CreateBox(
        `pillar_${index}`,
        { width: 1.8, depth: 1.8, height },
        this.scene
      );
      box.position = pos;
      box.material = pillarMat;
      box.receiveShadows = true;
      shadowGenerator.addShadowCaster(box);
    });
  }

  private createHud(): void {
    this.hudTexture = AdvancedDynamicTexture.CreateFullscreenUI(
      "starterHud",
      true,
      this.scene
    );

    const card = new Rectangle("hudCard");
    card.width = "320px";
    card.height = "96px";
    card.cornerRadius = 10;
    card.color = "rgba(96, 165, 250, 0.45)";
    card.thickness = 1;
    card.background = "rgba(11, 14, 20, 0.72)";
    card.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    card.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    card.left = "16px";
    card.top = "16px";
    this.hudTexture.addControl(card);

    const stack = new StackPanel();
    stack.paddingLeft = "14px";
    stack.paddingRight = "14px";
    card.addControl(stack);

    const title = new TextBlock("hudTitle", "Babylon.js 3D Starter Ready");
    title.color = "#f8fafc";
    title.fontSize = 15;
    title.fontWeight = "600";
    title.height = "26px";
    title.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    stack.addControl(title);

    const controls = new TextBlock(
      "hudControls",
      "Move: WASD / Arrows  |  Jump: Space  |  Orbit: Mouse"
    );
    controls.color = "#94a3b8";
    controls.fontSize = 11.5;
    controls.height = "22px";
    controls.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    stack.addControl(controls);

    this.statsLabel = new TextBlock("hudStats", "FPS: --  |  Pos: (0.0, 0.0)");
    this.statsLabel.color = "#38bdf8";
    this.statsLabel.fontSize = 12;
    this.statsLabel.height = "24px";
    this.statsLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    stack.addControl(this.statsLabel);
  }

  public update(deltaSeconds: number): void {
    this.input.beginFrame();
    this.elapsedTime += deltaSeconds;

    const axes = this.input.getMovementAxes();
    const pos = this.playerMesh.position;
    pos.x = Math.max(
      -this.groundRadiusLimit,
      Math.min(this.groundRadiusLimit, pos.x + axes.x * this.moveSpeed * deltaSeconds)
    );
    pos.z = Math.max(
      -this.groundRadiusLimit,
      Math.min(this.groundRadiusLimit, pos.z + axes.z * this.moveSpeed * deltaSeconds)
    );

    if (this.isGrounded && this.input.wasKeyPressed("Space")) {
      this.playerVelocityY = this.jumpSpeed;
      this.isGrounded = false;
    }

    if (!this.isGrounded) {
      this.playerVelocityY += this.gravity * deltaSeconds;
      pos.y += this.playerVelocityY * deltaSeconds;
      if (pos.y <= 1) {
        pos.y = 1;
        this.playerVelocityY = 0;
        this.isGrounded = true;
      }
    }

    this.beaconMesh.rotation.y += 1.4 * deltaSeconds;
    this.beaconMesh.position.y = 1.8 + Math.sin(this.elapsedTime * 2.5) * 0.25;

    const fps = Math.round(this.engine.getFps());
    this.statsLabel.text = `FPS: ${fps}  |  Pos: (${pos.x.toFixed(1)}, ${pos.z.toFixed(1)})`;
  }

  public dispose(): void {
    this.input.dispose();
    this.hudTexture.dispose();
    this.scene.dispose();
  }
}
