import "./style.css";
import { GameApp } from "./core/GameApp";
import { AutonomousTownPreviewScene } from "./scenes/AutonomousTownPreviewScene";

const canvas = document.getElementById("game-canvas");

if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error("Could not find #game-canvas element.");
}

const app = new GameApp(canvas);
void app.loadScene((engine) => new AutonomousTownPreviewScene(engine));
