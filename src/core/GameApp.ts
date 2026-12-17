import { Engine, Scene } from "@babylonjs/core";

export interface GameScene {
  readonly scene: Scene;
  init(): Promise<void> | void;
  update(deltaSeconds: number): void;
  dispose(): void;
}

export type SceneFactory = (engine: Engine, app: GameApp) => GameScene;

/**
 * Coordinates the Babylon.js Engine, active GameScene lifecycle, and render loop.
 */
export class GameApp {
  public readonly engine: Engine;
  private readonly canvas: HTMLCanvasElement;
  private activeScene: GameScene | null = null;
  private isDisposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.engine = new Engine(this.canvas, true, {
      preserveDrawingBuffer: true,
      stencil: true,
      antialias: true,
    });

    window.addEventListener("resize", this.handleResize);
  }

  private readonly handleResize = (): void => {
    if (!this.isDisposed) {
      this.engine.resize();
    }
  };

  /**
   * Disposes any current scene, initializes the next scene, and starts rendering.
   */
  public async loadScene(createScene: SceneFactory): Promise<void> {
    this.engine.stopRenderLoop();

    if (this.activeScene) {
      this.activeScene.dispose();
      this.activeScene = null;
    }

    const nextScene = createScene(this.engine, this);
    await nextScene.init();
    this.activeScene = nextScene;

    this.engine.runRenderLoop(() => {
      if (!this.activeScene || this.isDisposed) {
        return;
      }
      const deltaSeconds = Math.min(this.engine.getDeltaTime() / 1000, 0.1);
      this.activeScene.update(deltaSeconds);
      this.activeScene.scene.render();
    });
  }

  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    window.removeEventListener("resize", this.handleResize);
    this.engine.stopRenderLoop();
    this.activeScene?.dispose();
    this.activeScene = null;
    this.engine.dispose();
  }
}
