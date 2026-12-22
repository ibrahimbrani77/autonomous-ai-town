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
import {
  AdvancedDynamicTexture,
  Control,
  Rectangle,
  TextBlock,
} from "@babylonjs/gui";
import { LandmarkId, TownLandmark } from "./TownBuilder";

/**
 * Renders the autonomous AI character (Kiwi), its little cat companion (Mochi),
 * and a 3D floating thought bubble synced to the backend cognitive state.
 */
export class AutonomousAgentPreview {
  public readonly root: TransformNode;
  private readonly bodyNode: TransformNode;
  private readonly haloMesh: Mesh;

  private readonly petRoot: TransformNode;
  private readonly petBody: TransformNode;
  private readonly petTail: Mesh;

  private readonly guiTexture: AdvancedDynamicTexture;
  private readonly bubbleRect: Rectangle;
  private readonly bubbleText: TextBlock;

  private readonly landmarks: Record<LandmarkId, TownLandmark>;
  private targetLocationId: LandmarkId = "plaza";
  private isWalking = false;
  private walkClock = 0;
  private celebrateTimer = 0;
  private petPurrTimer = 0;
  private bubbleScale = 0;

  constructor(
    scene: Scene,
    shadows: ShadowGenerator,
    landmarks: Record<LandmarkId, TownLandmark>
  ) {
    this.landmarks = landmarks;

    this.root = new TransformNode("autonomousAgentRoot", scene);
    this.root.position = landmarks.plaza.standPosition.clone();
    this.bodyNode = new TransformNode("agentBodyNode", scene);
    this.bodyNode.parent = this.root;

    const bodyMat = new PBRMaterial("agentBodyMat", scene);
    bodyMat.albedoColor = new Color3(0.95, 0.72, 0.42);
    bodyMat.roughness = 0.48;
    bodyMat.metallic = 0.1;

    const bellyMat = new PBRMaterial("agentBellyMat", scene);
    bellyMat.albedoColor = new Color3(0.99, 0.92, 0.8);
    bellyMat.roughness = 0.6;

    const beakMat = new PBRMaterial("agentBeakMat", scene);
    beakMat.albedoColor = new Color3(0.96, 0.5, 0.18);
    beakMat.roughness = 0.4;

    const eyeMat = new PBRMaterial("agentEyeMat", scene);
    eyeMat.albedoColor = new Color3(0.015, 0.015, 0.025);
    eyeMat.roughness = 0.12;
    const sparkMat = new PBRMaterial("agentSparkMat", scene);
    sparkMat.albedoColor = Color3.White();
    sparkMat.emissiveColor = new Color3(0.8, 0.85, 0.9);
    const wingMat = new PBRMaterial("agentWingMat", scene);
    wingMat.albedoColor = new Color3(0.66, 0.4, 0.2);
    wingMat.roughness = 0.75;
    wingMat.metallic = 0;

    const haloMat = new PBRMaterial("agentHaloMat", scene);
    haloMat.albedoColor = new Color3(0.32, 0.9, 1.0);
    haloMat.emissiveColor = new Color3(0.24, 0.78, 0.98);
    haloMat.roughness = 0.2;

    const scarfMat = new PBRMaterial("agentScarfMat", scene);
    scarfMat.albedoColor = new Color3(0.84, 0.34, 0.3);
    scarfMat.roughness = 0.72;

    const torso = MeshBuilder.CreateSphere(
      "agentTorso",
      { diameterX: 1.05, diameterY: 1.2, diameterZ: 1.15, segments: 18 },
      scene
    );
    torso.position = new Vector3(0, 0.78, 0);
    torso.material = bodyMat;
    shadows.addShadowCaster(torso);
    torso.parent = this.bodyNode;

    const chest = MeshBuilder.CreateSphere(
      "agentChest",
      { diameterX: 0.78, diameterY: 0.82, diameterZ: 0.6, segments: 14 },
      scene
    );
    chest.position = new Vector3(0, 0.7, 0.36);
    chest.material = bellyMat;
    chest.parent = this.bodyNode;

    const scarf = MeshBuilder.CreateTorus(
      "agentScarf",
      { diameter: 0.76, thickness: 0.14, tessellation: 20 },
      scene
    );
    scarf.position = new Vector3(0, 0.88, 0.04);
    scarf.rotation.x = 0.14;
    scarf.material = scarfMat;
    shadows.addShadowCaster(scarf);
    scarf.parent = this.bodyNode;

    const beak = MeshBuilder.CreateCylinder(
      "agentBeak",
      { diameterTop: 0.04, diameterBottom: 0.18, height: 0.48, tessellation: 10 },
      scene
    );
    beak.rotation.x = Math.PI / 2;
    beak.position = new Vector3(0, 0.96, 0.68);
    beak.material = beakMat;
    shadows.addShadowCaster(beak);
    beak.parent = this.bodyNode;

    for (const side of [-1, 1]) {
      const eye = MeshBuilder.CreateSphere(
        `agentEye_${side}`,
        { diameter: 0.16, segments: 10 },
        scene
      );
      eye.position = new Vector3(side * 0.23, 1.05, 0.46);
      eye.material = eyeMat;
      eye.parent = this.bodyNode;

      const spark = MeshBuilder.CreateSphere(`agentSpark_${side}`, { diameter: 0.045, segments: 6 }, scene);
      spark.position = new Vector3(side * 0.23 + 0.025, 1.09, 0.53);
      spark.material = sparkMat;
      spark.parent = this.bodyNode;

      const wing = MeshBuilder.CreateSphere(`agentWing_${side}`, { diameterX: 0.2, diameterY: 0.62, diameterZ: 0.74, segments: 12 }, scene);
      wing.position = new Vector3(side * 0.5, 0.74, -0.06);
      wing.rotation.x = -0.4;
      wing.rotation.z = side * 0.14;
      wing.material = wingMat;
      shadows.addShadowCaster(wing);
      wing.parent = this.bodyNode;

      const feather = MeshBuilder.CreateCylinder(`agentTail_${side}`, { diameterTop: 0.02, diameterBottom: 0.2, height: 0.42, tessellation: 7 }, scene);
      feather.position = new Vector3(side * 0.09, 0.82, -0.62);
      feather.rotation.x = -1.05;
      feather.rotation.z = side * 0.2;
      feather.material = wingMat;
      feather.parent = this.bodyNode;

      const foot = MeshBuilder.CreateBox(
        `agentFoot_${side}`,
        { width: 0.2, height: 0.12, depth: 0.32 },
        scene
      );
      foot.position = new Vector3(side * 0.22, 0.06, 0.06);
      foot.material = beakMat;
      foot.parent = this.bodyNode;
    }

    this.haloMesh = MeshBuilder.CreateTorus(
      "agentHalo",
      { diameter: 0.68, thickness: 0.045, tessellation: 24 },
      scene
    );
    this.haloMesh.position = new Vector3(0, 1.72, 0);
    this.haloMesh.material = haloMat;
    this.haloMesh.parent = this.bodyNode;

    for (const mesh of this.bodyNode.getChildMeshes()) {
      mesh.metadata = {
        interactive: "companion",
        hint: "Kiwi (Autonomous AI) · Click to wave",
      };
    }

    // Mochi the little cat companion
    this.petRoot = new TransformNode("petRoot", scene);
    this.petRoot.position = this.root.position.add(new Vector3(-1.1, 0, -0.7));
    this.petBody = new TransformNode("petBody", scene);
    this.petBody.parent = this.petRoot;

    const catFurMat = new PBRMaterial("catFurMat", scene);
    catFurMat.albedoColor = new Color3(0.18, 0.2, 0.28);
    catFurMat.roughness = 0.72;

    const catEyeMat = new PBRMaterial("catEyeMat", scene);
    catEyeMat.albedoColor = new Color3(0.98, 0.85, 0.42);
    catEyeMat.emissiveColor = new Color3(0.85, 0.68, 0.18);

    const catTorso = MeshBuilder.CreateBox(
      "catTorso",
      { width: 0.38, height: 0.32, depth: 0.56 },
      scene
    );
    catTorso.position = new Vector3(0, 0.24, 0);
    catTorso.material = catFurMat;
    shadows.addShadowCaster(catTorso);
    catTorso.parent = this.petBody;

    const catHead = MeshBuilder.CreateSphere(
      "catHead",
      { diameter: 0.34, segments: 12 },
      scene
    );
    catHead.position = new Vector3(0, 0.44, 0.24);
    catHead.material = catFurMat;
    shadows.addShadowCaster(catHead);
    catHead.parent = this.petBody;

    for (const side of [-1, 1]) {
      const ear = MeshBuilder.CreateCylinder(
        `catEar_${side}`,
        { diameterTop: 0, diameterBottom: 0.12, height: 0.14, tessellation: 4 },
        scene
      );
      ear.position = new Vector3(side * 0.11, 0.62, 0.24);
      ear.material = catFurMat;
      ear.parent = this.petBody;

      const cEye = MeshBuilder.CreateSphere(
        `catEye_${side}`,
        { diameter: 0.06, segments: 8 },
        scene
      );
      cEye.position = new Vector3(side * 0.08, 0.47, 0.38);
      cEye.material = catEyeMat;
      cEye.parent = this.petBody;
    }

    this.petTail = MeshBuilder.CreateCylinder(
      "catTail",
      { diameter: 0.07, height: 0.38, tessellation: 8 },
      scene
    );
    this.petTail.position = new Vector3(0, 0.36, -0.32);
    this.petTail.rotation.x = -0.65;
    this.petTail.material = catFurMat;
    this.petTail.parent = this.petBody;

    for (const mesh of this.petBody.getChildMeshes()) {
      mesh.metadata = {
        interactive: "pet",
        hint: "Mochi (Companion Cat) · Click to pet",
      };
    }

    // 3D Floating Thought Bubble linked to Kiwi
    this.guiTexture = AdvancedDynamicTexture.CreateFullscreenUI(
      "agentThoughtUi",
      true,
      scene
    );
    this.bubbleRect = new Rectangle("thoughtBubbleRect");
    this.bubbleRect.adaptWidthToChildren = true;
    this.bubbleRect.height = "30px";
    this.bubbleRect.cornerRadius = 14;
    this.bubbleRect.color = "rgba(125, 211, 252, 0.45)";
    this.bubbleRect.thickness = 1;
    this.bubbleRect.background = "rgba(9, 14, 26, 0.78)";
    this.bubbleRect.paddingLeft = "10px";
    this.bubbleRect.paddingRight = "10px";

    this.bubbleText = new TextBlock("thoughtBubbleText", "Exploring town...");
    this.bubbleText.color = "#e2e8f0";
    this.bubbleText.fontSize = 11.5;
    this.bubbleText.resizeToFit = true;
    this.bubbleText.paddingLeft = "10px";
    this.bubbleText.paddingRight = "10px";
    this.bubbleText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.bubbleRect.addControl(this.bubbleText);

    if (this.guiTexture.layer) this.guiTexture.layer.applyPostProcess = false; // keep the words crisp
    this.guiTexture.addControl(this.bubbleRect);
    this.bubbleRect.linkWithMesh(this.haloMesh);
    this.bubbleRect.linkOffsetY = -36;
  }

  public syncFromServer(location: LandmarkId, thought: string): void {
    const validLoc = this.landmarks[location] ? location : "plaza";
    if (validLoc !== this.targetLocationId) {
      this.targetLocationId = validLoc;
      this.isWalking = true;
    }
    const shortThought = thought.length > 52 ? `${thought.slice(0, 49)}...` : thought;
    this.bubbleText.text = shortThought;
  }

  /** The bubble is drawn in real screen pixels, so grow it on sharp screens. */
  private sizeBubble(): void {
    const k = 1 / this.root.getScene().getEngine().getHardwareScalingLevel();
    if (k === this.bubbleScale) return;
    this.bubbleScale = k;
    this.bubbleRect.height = `${30 * k}px`;
    this.bubbleRect.cornerRadius = 14 * k;
    this.bubbleRect.thickness = k;
    this.bubbleRect.linkOffsetY = -36 * k;
    this.bubbleText.fontSize = 12.5 * k;
    for (const c of [this.bubbleRect, this.bubbleText]) c.paddingLeft = c.paddingRight = `${10 * k}px`;
  }

  public get currentPlace(): LandmarkId {
    return this.targetLocationId;
  }

  public waveBack(): void {
    this.celebrateTimer = 1.1;
  }

  public petMochi(): void {
    this.petPurrTimer = 1.0;
    this.bubbleText.text = "Mochi purred happily! ♥";
  }

  public update(deltaSeconds: number): void {
    this.walkClock += deltaSeconds;
    this.sizeBubble();
    this.haloMesh.rotation.y += deltaSeconds * 1.8;
    this.petTail.rotation.z = Math.sin(this.walkClock * 5.2) * 0.35;

    if (this.petPurrTimer > 0) {
      this.petPurrTimer = Math.max(0, this.petPurrTimer - deltaSeconds);
      const p = 1 - this.petPurrTimer / 1.0;
      this.petBody.position.y = Math.sin(p * Math.PI * 2) * 0.22;
    } else {
      this.petBody.position.y = Math.sin(this.walkClock * 3.1) * 0.025;
    }

    // Mochi gently follows Kiwi at an offset
    const followTarget = this.root.position.add(
      new Vector3(
        -Math.sin(this.root.rotation.y) * 1.25 - Math.cos(this.root.rotation.y) * 0.8,
        0,
        -Math.cos(this.root.rotation.y) * 1.25 + Math.sin(this.root.rotation.y) * 0.8
      )
    );
    const toPet = followTarget.subtract(this.petRoot.position);
    toPet.y = 0;
    if (toPet.length() > 0.2) {
      const step = Math.min(toPet.length(), 2.35 * deltaSeconds);
      this.petRoot.position.addInPlace(toPet.normalize().scale(step));
      this.petRoot.position.y += (this.root.position.y - this.petRoot.position.y) * Math.min(1, deltaSeconds * 5);
      this.faceNode(this.petRoot, followTarget, deltaSeconds * 5);
    }

    if (this.celebrateTimer > 0) {
      this.celebrateTimer = Math.max(0, this.celebrateTimer - deltaSeconds);
      const progress = 1 - this.celebrateTimer / 1.1;
      this.bodyNode.position.y = Math.sin(progress * Math.PI) * 0.65;
      this.bodyNode.rotation.y = progress * Math.PI * 2;
      if (this.celebrateTimer === 0) {
        this.bodyNode.rotation.y = 0;
      }
      return;
    }

    const targetLandmark = this.landmarks[this.targetLocationId];
    if (this.isWalking) {
      const toTarget = targetLandmark.standPosition.subtract(this.root.position);
      toTarget.y = 0;
      const dist = toTarget.length();

      if (dist < 0.15) {
        this.root.position.copyFrom(targetLandmark.standPosition);
        this.bodyNode.position.y = 0;
        this.bodyNode.rotation.z = 0;
        this.isWalking = false;
      } else {
        const moveStep = Math.min(dist, 2.85 * deltaSeconds);
        this.root.position.addInPlace(toTarget.normalize().scale(moveStep));
        // walk around the monument in the middle of the plaza, not over it
        const { x, z } = this.root.position;
        const r = Math.hypot(x, z);
        if (r < 1.5) {
          const turn = Math.atan2(z, x) + (moveStep / 1.5) * (x * toTarget.z - z * toTarget.x >= 0 ? 1 : -1);
          this.root.position.x = Math.cos(turn) * 1.5;
          this.root.position.z = Math.sin(turn) * 1.5;
        }
        this.root.position.y +=
          (targetLandmark.standPosition.y - this.root.position.y) *
          Math.min(1, deltaSeconds * 6);
        this.faceNode(this.root, targetLandmark.standPosition, deltaSeconds * 6);
        this.bodyNode.position.y = Math.abs(Math.sin(this.walkClock * 8.5)) * 0.16;
        this.bodyNode.rotation.z = Math.sin(this.walkClock * 8.5) * 0.08;
      }
      return;
    }

    this.bodyNode.position.y = Math.sin(this.walkClock * 2.5) * 0.04;
    // mostly he minds his own business; now and then he looks up at whoever is watching
    const viewer = this.root.getScene().activeCamera;
    const lookUp = viewer && this.walkClock % 14 > 9;
    this.faceNode(this.root, lookUp ? viewer.globalPosition : targetLandmark.lookAt, deltaSeconds * 4);
  }

  private faceNode(node: TransformNode, target: Vector3, lerpAlpha: number): void {
    const dx = target.x - node.position.x;
    const dz = target.z - node.position.z;
    if (Math.hypot(dx, dz) < 0.001) return;

    const targetYaw = Math.atan2(dx, dz);
    let diff = targetYaw - node.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    node.rotation.y += diff * Math.min(1, lerpAlpha);
  }

  public dispose(): void {
    this.guiTexture.dispose();
  }
}
