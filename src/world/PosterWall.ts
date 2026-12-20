import { Color3, DynamicTexture, MeshBuilder, Scene, ShadowGenerator, StandardMaterial, TransformNode, Vector3 } from "@babylonjs/core";

export interface PosterInfo {
  title: string;
  url: string;
  kind: string;
}

const PAPER = ["#fde68a", "#bae6fd", "#fbcfe8", "#bbf7d0"];

/** A noticeboard near the museum showing Kiwi's latest pages; click a poster to open it. */
export class PosterWall {
  private readonly root: TransformNode;
  private shown = "";
  private posters: TransformNode[] = [];

  constructor(private readonly scene: Scene, shadows: ShadowGenerator, position: Vector3, rotationY: number) {
    this.root = new TransformNode("poster-wall", scene);
    this.root.position = position;
    this.root.rotation.y = rotationY;
    const wood = new StandardMaterial("poster-wood", scene);
    wood.diffuseColor = new Color3(0.42, 0.29, 0.19);
    const board = MeshBuilder.CreateBox("poster-board", { width: 4.6, height: 1.9, depth: 0.12 }, scene);
    board.position.y = 1.55;
    board.material = wood;
    board.parent = this.root;
    for (const x of [-2.1, 2.1]) {
      const post = MeshBuilder.CreateBox(`poster-post${x}`, { width: 0.16, height: 2.5, depth: 0.16 }, scene);
      post.position = new Vector3(x, 1.25, 0);
      post.material = wood;
      post.parent = this.root;
      shadows.addShadowCaster(post);
    }
    shadows.addShadowCaster(board);
  }

  public sync(items: PosterInfo[]): void {
    const latest = items.slice(0, 4);
    const key = latest.map((p) => p.url).join("|");
    if (key === this.shown) return;
    this.shown = key;
    for (const p of this.posters) p.dispose(false, true);
    this.posters = latest.map((p, i) => this.makePoster(p, i, latest.length));
  }

  private makePoster(p: PosterInfo, index: number, count: number): TransformNode {
    const node = new TransformNode(`poster-${index}`, this.scene);
    node.parent = this.root;
    node.position = new Vector3((index - (count - 1) / 2) * 1.08, 1.55, -0.07);
    const tex = new DynamicTexture(`poster-tex-${index}-${Date.now()}`, { width: 256, height: 320 }, this.scene, true);
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    ctx.fillStyle = PAPER[index % PAPER.length];
    ctx.fillRect(0, 0, 256, 320);
    ctx.fillStyle = "#3b2a1a";
    ctx.font = "bold 30px Georgia, serif";
    const words = p.title.split(/\s+/);
    let line = "";
    let y = 60;
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (ctx.measureText(next).width > 220 && line) {
        ctx.fillText(line, 18, y);
        line = w;
        y += 36;
        if (y > 250) break;
      } else {
        line = next;
      }
    }
    if (y <= 250) ctx.fillText(line, 18, y);
    ctx.font = "18px system-ui, sans-serif";
    ctx.fillText(p.kind === "Commission" ? "a commission · by Kiwi" : "by Kiwi", 18, 300);
    tex.update();
    const mat = new StandardMaterial(`poster-mat-${index}`, this.scene);
    mat.diffuseTexture = tex;
    mat.emissiveColor = new Color3(0.35, 0.35, 0.35);
    const plane = MeshBuilder.CreatePlane(`poster-plane-${index}`, { width: 0.9, height: 1.12 }, this.scene);
    plane.material = mat;
    plane.parent = node;
    plane.metadata = { interactive: `poster:${p.url}`, hint: `${p.title} · click to open` };
    return node;
  }
}
