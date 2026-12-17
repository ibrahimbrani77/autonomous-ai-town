import { WorldCreationItem, WorldShopItem, WorldState } from "../types/world";

export interface CreationsStudioCallbacks {
  onBuildNewSite: (topic: string) => Promise<WorldCreationItem | null>;
  onBuyShopItem: (itemId: string) => Promise<void>;
}

type CreationTab = "gallery" | "ripples" | "synth" | "shop";

/**
 * Interactive Museum & Creations Studio:
 * lets visitors open real AI-generated HTML mini-sites in an iframe/new tab,
 * play the built-in Ripple Canvas and Tiny Town Synth Pad, and buy persistent shop items.
 */
export class CreationsStudio {
  private readonly modal: HTMLDivElement;
  private readonly galleryView: HTMLDivElement;
  private readonly playerView: HTMLDivElement;
  private readonly playerTitle: HTMLHeadingElement;
  private readonly playerMount: HTMLDivElement;
  private readonly galleryGrid: HTMLDivElement;
  private readonly coinsLabel: HTMLSpanElement;
  private readonly buildInput: HTMLInputElement;
  private readonly callbacks: CreationsStudioCallbacks;

  private activeCleanup: (() => void) | null = null;
  private latestState: WorldState | null = null;
  private currentTab: CreationTab = "gallery";

  constructor(callbacks: CreationsStudioCallbacks) {
    this.callbacks = callbacks;

    this.modal = document.createElement("div");
    this.modal.className = "shop-modal hidden";
    this.modal.innerHTML = `
      <div class="shop-modal-card studio-card">
        <div class="sidebar-header">
          <div>
            <span class="eyebrow">MUSEUM &amp; AI CREATIONS</span>
            <h2>Explore &amp; Try Creations</h2>
          </div>
          <div class="studio-header-right">
            <span class="coin-pill" data-role="coins">✦ 0 Coins</span>
            <button type="button" class="icon-close" data-action="close" aria-label="Close studio">✕</button>
          </div>
        </div>

        <div data-role="gallery-view">
          <p class="modal-sub">
            Launch real mini-websites written by the AI onto disk, play the town synth, or support its railway goal in the shop.
          </p>
          <div class="creation-grid" data-role="grid"></div>
          <form class="studio-build-form" data-role="build-form">
            <input
              type="text"
              maxlength="70"
              placeholder="Topic for a new AI mini-site (e.g. Neon Star Train)..."
              data-role="build-input"
            />
            <button type="submit" class="primary-btn">+ Build Mini-Site</button>
          </form>
        </div>

        <div class="player-view hidden" data-role="player-view">
          <div class="player-toolbar">
            <button type="button" class="dock-btn" data-action="back">← Back to Gallery</button>
            <h3 data-role="player-title">Creation</h3>
          </div>
          <div class="player-mount" data-role="mount"></div>
        </div>
      </div>
    `;

    document.body.appendChild(this.modal);

    this.galleryView = this.modal.querySelector('[data-role="gallery-view"]')!;
    this.playerView = this.modal.querySelector('[data-role="player-view"]')!;
    this.playerTitle = this.modal.querySelector('[data-role="player-title"]')!;
    this.playerMount = this.modal.querySelector('[data-role="mount"]')!;
    this.galleryGrid = this.modal.querySelector('[data-role="grid"]')!;
    this.coinsLabel = this.modal.querySelector('[data-role="coins"]')!;
    this.buildInput = this.modal.querySelector('[data-role="build-input"]')!;

    this.modal.querySelector('[data-action="close"]')?.addEventListener("click", () => {
      this.close();
    });

    this.modal.addEventListener("click", (event) => {
      if (event.target === this.modal) {
        this.close();
      }
    });

    this.modal.querySelector('[data-action="back"]')?.addEventListener("click", () => {
      this.showGallery();
    });

    const buildForm = this.modal.querySelector('[data-role="build-form"]') as HTMLFormElement;
    buildForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const topic = this.buildInput.value.trim() || "Moonlight Observatory";
      this.buildInput.value = "";
      const created = await this.callbacks.onBuildNewSite(topic);
      if (created) {
        this.launchLiveWebCreation(created);
      }
    });
  }

  public syncState(state: WorldState): void {
    this.latestState = state;
    this.coinsLabel.textContent = `✦ ${state.agent.starCoins} Coins`;
    if (!this.modal.classList.contains("hidden")) {
      if (this.currentTab === "gallery") {
        this.renderGallery();
      } else if (this.currentTab === "shop") {
        this.renderShopItems();
      }
    }
  }

  public open(initialTab: CreationTab = "gallery"): void {
    this.modal.classList.remove("hidden");
    this.currentTab = initialTab;
    if (initialTab === "gallery") {
      this.showGallery();
    } else if (initialTab === "ripples") {
      this.launchRippleToy();
    } else if (initialTab === "synth") {
      this.launchSynthPad();
    } else if (initialTab === "shop") {
      this.launchShop();
    }
  }

  public close(): void {
    this.cleanupActiveApp();
    this.modal.classList.add("hidden");
  }

  private cleanupActiveApp(): void {
    if (this.activeCleanup) {
      this.activeCleanup();
      this.activeCleanup = null;
    }
    this.playerMount.innerHTML = "";
  }

  private showGallery(): void {
    this.currentTab = "gallery";
    this.cleanupActiveApp();
    this.playerView.classList.add("hidden");
    this.galleryView.classList.remove("hidden");
    this.renderGallery();
  }

  private renderGallery(): void {
    this.galleryGrid.innerHTML = "";

    const creations = this.latestState?.creations || [];
    for (const item of creations.slice(0, 4)) {
      const card = document.createElement("div");
      card.className = "creation-card";
      card.innerHTML = `
        <span class="tag">${item.kind}</span>
        <h3>${this.escape(item.title)}</h3>
        <p>${this.escape(item.inspiration.slice(0, 88))}</p>
        <button type="button" class="primary-btn card-btn">Open Live Site</button>
      `;
      card.querySelector("button")?.addEventListener("click", () => {
        this.launchLiveWebCreation(item);
      });
      this.galleryGrid.appendChild(card);
    }

    const builtIns: Array<{
      tag: string;
      title: string;
      desc: string;
      actionLabel: string;
      onOpen: () => void;
    }> = [
      {
        tag: "Interactive Toy",
        title: "Moonlit Ripple Canvas",
        desc: "Click & drag to paint glowing pond waves and firefly sparks.",
        actionLabel: "Open & Play",
        onOpen: () => this.launchRippleToy(),
      },
      {
        tag: "Synth Station",
        title: "Tiny Town Synth Pad",
        desc: "Play ambient chimes (keys 1–8 or click) or trigger an AI melody.",
        actionLabel: "Open Synth",
        onOpen: () => this.launchSynthPad(),
      },
      {
        tag: "Town Storefront",
        title: "Creator Shop Stall",
        desc: "Browse collectibles & fund the AI's railway ticket goal.",
        actionLabel: "Browse Shop",
        onOpen: () => this.launchShop(),
      },
    ];

    for (const cardData of builtIns) {
      const card = document.createElement("div");
      card.className = "creation-card";
      card.innerHTML = `
        <span class="tag">${cardData.tag}</span>
        <h3>${cardData.title}</h3>
        <p>${cardData.desc}</p>
        <button type="button" class="primary-btn card-btn">${cardData.actionLabel}</button>
      `;
      card.querySelector("button")?.addEventListener("click", cardData.onOpen);
      this.galleryGrid.appendChild(card);
    }
  }

  private enterPlayer(title: string, tab: CreationTab): void {
    this.currentTab = tab;
    this.cleanupActiveApp();
    this.galleryView.classList.add("hidden");
    this.playerView.classList.remove("hidden");
    this.playerTitle.textContent = title;
  }

  private launchLiveWebCreation(item: WorldCreationItem): void {
    this.enterPlayer(item.title, "gallery");
    this.playerMount.innerHTML = `
      <div class="toy-wrap">
        <iframe
          class="creation-iframe"
          src="${this.escape(item.url)}"
          sandbox="allow-scripts"
          title="${this.escape(item.title)}"
        ></iframe>
        <div class="toy-controls">
          <span class="hint">Live HTML mini-site saved at ${this.escape(item.url)}</span>
          <a class="primary-btn link-btn" href="${this.escape(item.url)}" target="_blank" rel="noopener">
            Open Full Tab ↗
          </a>
        </div>
      </div>
    `;
  }

  private launchRippleToy(): void {
    this.enterPlayer("Moonlit Ripple Canvas", "ripples");
    this.playerMount.innerHTML = `
      <div class="toy-wrap">
        <canvas class="ripple-canvas" width="540" height="270"></canvas>
        <div class="toy-controls">
          <span class="hint">Move or click on the pond canvas to create glowing ripples</span>
          <button type="button" class="dock-btn" data-role="clear">Clear</button>
        </div>
      </div>
    `;

    const canvas = this.playerMount.querySelector("canvas")!;
    const ctx = canvas.getContext("2d")!;
    const ripples: Array<{ x: number; y: number; r: number; alpha: number; hue: number }> = [];
    let hueBase = 190;
    let rafId = 0;

    const spawn = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const x = ((clientX - rect.left) / rect.width) * canvas.width;
      const y = ((clientY - rect.top) / rect.height) * canvas.height;
      ripples.push({ x, y, r: 4, alpha: 0.95, hue: hueBase });
      hueBase = (hueBase + 14) % 360;
    };

    const onDown = (e: PointerEvent) => spawn(e.clientX, e.clientY);
    const onMove = (e: PointerEvent) => {
      if (Math.random() < 0.35) spawn(e.clientX, e.clientY);
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    this.playerMount.querySelector('[data-role="clear"]')?.addEventListener("click", () => {
      ripples.length = 0;
    });

    const tick = () => {
      ctx.fillStyle = "rgba(8, 13, 26, 0.22)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.r += 1.85;
        rp.alpha *= 0.968;
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
        ctx.strokeStyle = `hsla(${rp.hue}, 90%, 68%, ${rp.alpha})`;
        ctx.lineWidth = 2;
        ctx.stroke();
        if (rp.alpha < 0.03) ripples.splice(i, 1);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    this.activeCleanup = () => {
      cancelAnimationFrame(rafId);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
    };
  }

  private launchSynthPad(): void {
    this.enterPlayer("Tiny Town Synth Pad", "synth");
    const notes = [
      { label: "C4", freq: 261.63, key: "1" },
      { label: "D4", freq: 293.66, key: "2" },
      { label: "E4", freq: 329.63, key: "3" },
      { label: "G4", freq: 392.0, key: "4" },
      { label: "A4", freq: 440.0, key: "5" },
      { label: "C5", freq: 523.25, key: "6" },
      { label: "D5", freq: 587.33, key: "7" },
      { label: "E5", freq: 659.25, key: "8" },
    ];

    this.playerMount.innerHTML = `
      <div class="synth-wrap">
        <div class="synth-grid">
          ${notes
            .map(
              (n, i) => `
            <button type="button" class="synth-pad" data-idx="${i}">
              <span class="pad-note">${n.label}</span>
              <span class="pad-key">Key ${n.key}</span>
            </button>`
            )
            .join("")}
        </div>
        <div class="toy-controls">
          <span class="hint">Click pads or press keys 1–8</span>
          <button type="button" class="primary-btn" data-role="melody">Play AI Melody</button>
        </div>
      </div>
    `;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const audioCtx = new AudioCtx();
    const padButtons = Array.from(this.playerMount.querySelectorAll<HTMLButtonElement>(".synth-pad"));
    const timeouts: number[] = [];

    const playNote = (idx: number) => {
      if (audioCtx.state === "suspended") {
        void audioCtx.resume();
      }
      const note = notes[idx];
      if (!note) return;

      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(note.freq, audioCtx.currentTime);

      gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.22, audioCtx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.85);

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.9);

      const btn = padButtons[idx];
      btn?.classList.add("lit");
      const t = window.setTimeout(() => btn?.classList.remove("lit"), 220);
      timeouts.push(t);
    };

    padButtons.forEach((btn, idx) => {
      btn.addEventListener("pointerdown", () => playNote(idx));
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < notes.length) playNote(idx);
    };
    window.addEventListener("keydown", onKeyDown);

    this.playerMount.querySelector('[data-role="melody"]')?.addEventListener("click", () => {
      [0, 2, 3, 5, 4, 3, 2, 7].forEach((noteIdx, step) => {
        const t = window.setTimeout(() => playNote(noteIdx), step * 240);
        timeouts.push(t);
      });
    });

    this.activeCleanup = () => {
      window.removeEventListener("keydown", onKeyDown);
      timeouts.forEach((t) => clearTimeout(t));
      void audioCtx.close();
    };
  }

  private launchShop(): void {
    this.enterPlayer("Creator Shop Stall (Persistent Demo)", "shop");
    this.renderShopItems();
  }

  private renderShopItems(): void {
    const items: WorldShopItem[] = this.latestState?.shopItems || [];
    const coins = this.latestState?.agent.starCoins ?? 0;
    const goal = this.latestState?.agent.goal || "Save Star Coins";
    const pct = Math.min(100, Math.round((coins / 30) * 100));

    this.playerMount.innerHTML = `
      <div class="shop-list">
        <div class="goal-banner">
          <div class="goal-top">
            <span>AI Goal: ${this.escape(goal)}</span>
            <strong>${coins} / 30 ✦</strong>
          </div>
          <div class="drive-track"><div class="drive-fill" style="width:${pct}%"></div></div>
        </div>
        ${items
          .map(
            (item) => `
          <div class="shop-row">
            <div>
              <div class="shop-row-title">${this.escape(item.name)} <span class="sales-tag">(${item.sales} sold)</span></div>
              <div class="shop-row-desc">${this.escape(item.description)}</div>
            </div>
            <button type="button" class="primary-btn" data-buy="${this.escape(item.id)}">
              Support · ✦ ${item.price}
            </button>
          </div>
        `
          )
          .join("")}
      </div>
    `;

    this.playerMount.querySelectorAll<HTMLButtonElement>("[data-buy]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.buy;
        if (!id) return;
        btn.disabled = true;
        await this.callbacks.onBuyShopItem(id);
      });
    });
  }

  private escape(str: string): string {
    return str
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  public dispose(): void {
    this.cleanupActiveApp();
    this.modal.remove();
  }
}
