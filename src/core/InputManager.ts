import { KeyboardEventTypes, Observer, Scene } from "@babylonjs/core";

export interface MovementAxes {
  x: number;
  z: number;
}

/**
 * Tracks keyboard state per frame for responsive 3D game controls.
 */
export class InputManager {
  private readonly heldKeys = new Set<string>();
  private readonly pressedThisFrame = new Set<string>();
  private readonly queuedPresses = new Set<string>();
  private keyboardObserver: Observer<any> | null = null;
  private readonly scene: Scene;

  constructor(scene: Scene) {
    this.scene = scene;
    this.keyboardObserver = this.scene.onKeyboardObservable.add((kbInfo) => {
      const code = kbInfo.event.code;
      if (kbInfo.type === KeyboardEventTypes.KEYDOWN) {
        if (!this.heldKeys.has(code)) {
          this.queuedPresses.add(code);
        }
        this.heldKeys.add(code);
      } else if (kbInfo.type === KeyboardEventTypes.KEYUP) {
        this.heldKeys.delete(code);
      }
    });

    window.addEventListener("blur", this.handleWindowBlur);
  }

  private readonly handleWindowBlur = (): void => {
    this.heldKeys.clear();
    this.pressedThisFrame.clear();
    this.queuedPresses.clear();
  };

  /**
   * Advances single-frame press state; call once at the start of each frame.
   */
  public beginFrame(): void {
    this.pressedThisFrame.clear();
    for (const code of this.queuedPresses) {
      this.pressedThisFrame.add(code);
    }
    this.queuedPresses.clear();
  }

  public isKeyDown(code: string): boolean {
    return this.heldKeys.has(code);
  }

  public wasKeyPressed(code: string): boolean {
    return this.pressedThisFrame.has(code);
  }

  /**
   * Returns normalized horizontal movement axes from WASD or Arrow keys.
   */
  public getMovementAxes(): MovementAxes {
    let x = 0;
    let z = 0;

    if (this.isKeyDown("KeyA") || this.isKeyDown("ArrowLeft")) x -= 1;
    if (this.isKeyDown("KeyD") || this.isKeyDown("ArrowRight")) x += 1;
    if (this.isKeyDown("KeyW") || this.isKeyDown("ArrowUp")) z += 1;
    if (this.isKeyDown("KeyS") || this.isKeyDown("ArrowDown")) z -= 1;

    const length = Math.hypot(x, z);
    if (length > 1) {
      x /= length;
      z /= length;
    }

    return { x, z };
  }

  public dispose(): void {
    window.removeEventListener("blur", this.handleWindowBlur);
    if (this.keyboardObserver) {
      this.scene.onKeyboardObservable.remove(this.keyboardObserver);
      this.keyboardObserver = null;
    }
    this.heldKeys.clear();
    this.pressedThisFrame.clear();
    this.queuedPresses.clear();
  }
}
