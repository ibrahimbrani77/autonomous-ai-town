import {
  BrainConfigPublic,
  WorldCreationItem,
  WorldState,
} from "../types/world";
import { LandmarkId } from "../world/TownBuilder";
import { CreationsStudio } from "./CreationsStudio";

export interface PreviewOverlayCallbacks {
  onSendOffering: (message: string) => Promise<void>;
  onTriggerThink: () => Promise<void>;
  onBuildNewSite: (topic: string) => Promise<WorldCreationItem | null>;
  onBuyShopItem: (itemId: string) => Promise<void>;
  onSaveConfig: (patch: Record<string, unknown>) => Promise<void>;
  onToggleFollow: (follow: boolean) => void;
  onFocusLandmark: (landmark: LandmarkId) => void;
  onCycleSkyMood: () => string;
}

const LOCATION_LABELS: Record<LandmarkId, string> = {
  plaza: "Central Plaza",
  workshop: "Code & Web Workshop",
  shop: "Creator Shop Stall",
  shrine: "Visitor Shrine",
  pond: "Quiet Pond",
  museum: "Town Museum",
};

/**
 * Minimalist HUD with top-left status pill, centered bottom camera dock,
 * and a collapsible right sidebar with 3 tabs:
 * Requests & Diary | Brain & Memory | Brain Setup.
 */
export class PreviewOverlay {
  private readonly root: HTMLDivElement;
  private readonly stateBadge: HTMLSpanElement;
  private readonly locationLabel: HTMLSpanElement;
  private readonly coinsBadge: HTMLSpanElement;
  private readonly llmPill: HTMLButtonElement;
  private readonly thoughtText: HTMLParagraphElement;

  private readonly diaryList: HTMLDivElement;
  private readonly drivesBox: HTMLDivElement;
  private readonly interestsBox: HTMLDivElement;
  private readonly decisionsBox: HTMLDivElement;
  private readonly memoriesBox: HTMLDivElement;

  private readonly sidebar: HTMLElement;
  private readonly sidebarToggle: HTMLButtonElement;
  private readonly badgeCount: HTMLSpanElement;
  private readonly followBtn: HTMLButtonElement;
  private readonly sentToast: HTMLSpanElement;
  private readonly offeringInput: HTMLInputElement;
  private readonly hoverTip: HTMLDivElement;
  private readonly studio: CreationsStudio;
  private readonly landmarkButtons: HTMLButtonElement[];

  private readonly providerSelect: HTMLSelectElement;
  private readonly modelInput: HTMLInputElement;
  private readonly urlInput: HTMLInputElement;
  private readonly apiKeyInput: HTMLInputElement;
  private readonly adminTokenInput: HTMLInputElement;
  private readonly tickInput: HTMLInputElement;
  private readonly browseCheck: HTMLInputElement;
  private readonly configToast: HTMLSpanElement;

  private isFollowing = false;
  private isSidebarOpen = false;

  constructor(callbacks: PreviewOverlayCallbacks) {
    this.root = document.createElement("div");
    this.root.className = "preview-hud";

    this.root.innerHTML = `
      <div class="status-chip">
        <div class="status-top">
          <span class="pulse-dot"></span>
          <span class="state-badge" data-role="state">Exploring</span>
          <span class="divider-dot">·</span>
          <span class="location-text" data-role="location">Central Plaza</span>
          <span class="divider-dot">·</span>
          <span class="chip-coins" data-role="chip-coins">✦ 0</span>
        </div>
        <div class="status-subrow">
          <button type="button" class="llm-pill fallback" data-role="llm-pill">
            Fallback Mode · Connect LLM
          </button>
        </div>
        <p class="thought-line" data-role="thought">Connecting to companion brain...</p>
      </div>

      <button type="button" class="sidebar-toggle" data-action="toggle-sidebar">
        <span>Requests &amp; Brain</span>
        <span class="count-pill" data-role="count">0</span>
      </button>

      <aside class="right-sidebar" data-role="sidebar" aria-hidden="true">
        <div class="sidebar-header">
          <div>
            <span class="eyebrow">AUTONOMOUS CORE</span>
            <h2>Kiwi's World Console</h2>
          </div>
          <button type="button" class="icon-close" data-action="close-sidebar" aria-label="Close sidebar">✕</button>
        </div>

        <div class="sidebar-tabs" role="tablist">
          <button type="button" class="tab-btn active" data-tab="diary">Diary &amp; Requests</button>
          <button type="button" class="tab-btn" data-tab="brain">Brain &amp; Memory</button>
          <button type="button" class="tab-btn" data-tab="config">LLM Setup</button>
        </div>

        <div class="tab-pane active" data-pane="diary">
          <section class="sidebar-section">
            <label class="section-label" for="offering-input">Leave a Visitor Request / Offering</label>
            <form class="offering-form" data-role="form">
              <input
                id="offering-input"
                type="text"
                maxlength="140"
                placeholder="Ask Kiwi to build a mini-site or leave a note..."
                data-role="input"
              />
              <button type="submit" class="primary-btn">Send</button>
            </form>
            <span class="sent-toast hidden" data-role="toast">Sent to Visitor Shrine — Kiwi is heading over!</span>
          </section>

          <section class="sidebar-section diary-section">
            <div class="section-head">
              <span class="section-label">Persistent Town Diary</span>
              <button type="button" class="mini-btn" data-action="think-now">Think Now</button>
            </div>
            <div class="diary-list" data-role="diary"></div>
          </section>
        </div>

        <div class="tab-pane" data-pane="brain">
          <section class="sidebar-section">
            <div class="section-head">
              <span class="section-label">Internal Drives</span>
              <button type="button" class="mini-btn" data-action="think-now-2">Step Brain</button>
            </div>
            <div class="drives-grid" data-role="drives"></div>
          </section>

          <section class="sidebar-section">
            <span class="section-label">Evolving Interests</span>
            <div class="interest-tags" data-role="interests"></div>
          </section>

          <section class="sidebar-section">
            <span class="section-label">Autonomous Decision Trace</span>
            <div class="diary-list trace-list" data-role="decisions"></div>
          </section>

          <section class="sidebar-section diary-section">
            <span class="section-label">Memory Stream &amp; Reflections</span>
            <div class="diary-list" data-role="memories"></div>
          </section>
        </div>

        <div class="tab-pane" data-pane="config">
          <form class="config-form" data-role="config-form">
            <label class="field">
              <span>AI Brain Provider</span>
              <select data-cfg="provider">
                <option value="builtin">Built-in Cognitive Engine (Zero Setup)</option>
                <option value="ollama">Ollama (Local Model on Your PC/Pi)</option>
                <option value="gemini">Google Gemini API</option>
                <option value="openai">OpenAI / Compatible API</option>
              </select>
            </label>
            <label class="field">
              <span>Model Name</span>
              <input type="text" data-cfg="model" placeholder="llama3.2 / gemini-2.5-flash / gpt-4o-mini" />
            </label>
            <label class="field">
              <span>Ollama or OpenAI Base URL</span>
              <input type="text" data-cfg="url" placeholder="http://127.0.0.1:11434" />
            </label>
            <label class="field">
              <span>API Key (stored only in local data/)</span>
              <input type="password" data-cfg="apiKey" placeholder="Leave blank to keep existing key" />
            </label>
            <label class="field">
              <span>Admin Token (optional lock for public hosting)</span>
              <input type="password" data-cfg="adminToken" placeholder="Set or enter admin token" />
            </label>
            <label class="field">
              <span>Autonomous Tick Interval (seconds)</span>
              <input type="number" min="5" max="300" data-cfg="tick" />
            </label>
            <label class="check-field">
              <input type="checkbox" data-cfg="browse" />
              <span>Allow safe public web curiosity discovery</span>
            </label>
            <button type="submit" class="primary-btn full-btn">Save Brain Config</button>
            <span class="sent-toast hidden" data-role="cfg-toast">Saved! Brain updated.</span>
          </form>
        </div>
      </aside>

      <nav class="bottom-dock" aria-label="Camera and town navigation">
        <button type="button" class="dock-btn" data-action="follow">Follow AI</button>
        <span class="dock-sep"></span>
        <button type="button" class="dock-btn active" data-focus="plaza">Plaza</button>
        <button type="button" class="dock-btn" data-focus="workshop">Workshop</button>
        <button type="button" class="dock-btn" data-focus="shop">Shop</button>
        <button type="button" class="dock-btn" data-focus="shrine">Shrine</button>
        <button type="button" class="dock-btn" data-focus="museum">Museum</button>
        <button type="button" class="dock-btn" data-focus="pond">Pond</button>
        <span class="dock-sep"></span>
        <button type="button" class="dock-btn" data-action="sky-mood">Sky Mood</button>
        <button type="button" class="dock-btn accent" data-action="shop-modal">Creations</button>
      </nav>

      <div class="hover-tooltip hidden" data-role="hover-tip"></div>
    `;

    document.body.appendChild(this.root);

    this.stateBadge = this.root.querySelector('[data-role="state"]')!;
    this.locationLabel = this.root.querySelector('[data-role="location"]')!;
    this.coinsBadge = this.root.querySelector('[data-role="chip-coins"]')!;
    this.llmPill = this.root.querySelector('[data-role="llm-pill"]')!;
    this.thoughtText = this.root.querySelector('[data-role="thought"]')!;
    this.diaryList = this.root.querySelector('[data-role="diary"]')!;
    this.drivesBox = this.root.querySelector('[data-role="drives"]')!;
    this.interestsBox = this.root.querySelector('[data-role="interests"]')!;
    this.decisionsBox = this.root.querySelector('[data-role="decisions"]')!;
    this.memoriesBox = this.root.querySelector('[data-role="memories"]')!;
    this.sidebar = this.root.querySelector('[data-role="sidebar"]')!;
    this.sidebarToggle = this.root.querySelector('[data-action="toggle-sidebar"]')!;
    this.badgeCount = this.root.querySelector('[data-role="count"]')!;
    this.followBtn = this.root.querySelector('[data-action="follow"]')!;
    this.sentToast = this.root.querySelector('[data-role="toast"]')!;
    this.offeringInput = this.root.querySelector('[data-role="input"]')!;
    this.hoverTip = this.root.querySelector('[data-role="hover-tip"]')!;
    this.landmarkButtons = Array.from(
      this.root.querySelectorAll<HTMLButtonElement>("[data-focus]")
    );

    this.providerSelect = this.root.querySelector('[data-cfg="provider"]')!;
    this.modelInput = this.root.querySelector('[data-cfg="model"]')!;
    this.urlInput = this.root.querySelector('[data-cfg="url"]')!;
    this.apiKeyInput = this.root.querySelector('[data-cfg="apiKey"]')!;
    this.adminTokenInput = this.root.querySelector('[data-cfg="adminToken"]')!;
    this.tickInput = this.root.querySelector('[data-cfg="tick"]')!;
    this.browseCheck = this.root.querySelector('[data-cfg="browse"]')!;
    this.configToast = this.root.querySelector('[data-role="cfg-toast"]')!;

    this.llmPill.addEventListener("click", () => {
      this.setSidebarOpen(true);
      this.root.querySelector<HTMLButtonElement>('[data-tab="config"]')?.click();
    });

    this.providerSelect.addEventListener("change", () => {
      const p = this.providerSelect.value;
      if (p === "gemini") {
        if (!this.modelInput.value || this.modelInput.value === "llama3.2" || this.modelInput.value === "gpt-4o-mini") {
          this.modelInput.value = "gemini-2.5-flash";
        }
      } else if (p === "openai") {
        if (!this.modelInput.value || this.modelInput.value === "llama3.2" || this.modelInput.value.startsWith("gemini")) {
          this.modelInput.value = "gpt-4o-mini";
        }
        this.urlInput.value = "https://api.openai.com/v1";
      } else if (p === "ollama") {
        if (!this.modelInput.value || this.modelInput.value.startsWith("gemini") || this.modelInput.value === "gpt-4o-mini") {
          this.modelInput.value = "llama3.2";
        }
        this.urlInput.value = "http://127.0.0.1:11434";
      }
    });

    this.studio = new CreationsStudio({
      onBuildNewSite: callbacks.onBuildNewSite,
      onBuyShopItem: callbacks.onBuyShopItem,
    });

    this.sidebarToggle.addEventListener("click", () => {
      this.setSidebarOpen(!this.isSidebarOpen);
    });

    this.root.querySelector('[data-action="close-sidebar"]')?.addEventListener("click", () => {
      this.setSidebarOpen(false);
    });

    // Sidebar tab switching
    const tabBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>("[data-tab]"));
    const panes = Array.from(this.root.querySelectorAll<HTMLDivElement>("[data-pane]"));
    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.tab;
        tabBtns.forEach((b) => b.classList.toggle("active", b === btn));
        panes.forEach((p) => p.classList.toggle("active", p.dataset.pane === target));
      });
    });

    const form = this.root.querySelector('[data-role="form"]') as HTMLFormElement;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const value = this.offeringInput.value.trim();
      if (!value) return;
      this.offeringInput.value = "";
      await callbacks.onSendOffering(value);
      this.sentToast.classList.remove("hidden");
      window.setTimeout(() => this.sentToast.classList.add("hidden"), 3200);
    });

    this.root.querySelector('[data-action="think-now"]')?.addEventListener("click", () => {
      void callbacks.onTriggerThink();
    });
    this.root.querySelector('[data-action="think-now-2"]')?.addEventListener("click", () => {
      void callbacks.onTriggerThink();
    });

    const cfgForm = this.root.querySelector('[data-role="config-form"]') as HTMLFormElement;
    cfgForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const patch: Record<string, unknown> = {
        provider: this.providerSelect.value,
        model: this.modelInput.value.trim(),
        tickIntervalSeconds: Number(this.tickInput.value) || 14,
        allowWebBrowse: this.browseCheck.checked,
      };
      if (this.providerSelect.value === "ollama") {
        patch.ollamaUrl = this.urlInput.value.trim();
      } else if (this.providerSelect.value === "openai") {
        patch.openaiBaseUrl = this.urlInput.value.trim();
      }
      if (this.apiKeyInput.value.trim()) {
        patch.apiKey = this.apiKeyInput.value.trim();
      }
      if (this.adminTokenInput.value.trim()) {
        patch.adminToken = this.adminTokenInput.value.trim();
      }
      this.apiKeyInput.value = "";
      await callbacks.onSaveConfig(patch);
      this.configToast.classList.remove("hidden");
      window.setTimeout(() => this.configToast.classList.add("hidden"), 2500);
    });

    this.followBtn.addEventListener("click", () => {
      this.isFollowing = !this.isFollowing;
      this.followBtn.textContent = this.isFollowing ? "Following AI" : "Follow AI";
      this.followBtn.classList.toggle("active", this.isFollowing);
      if (this.isFollowing) {
        this.landmarkButtons.forEach((b) => b.classList.remove("active"));
      }
      callbacks.onToggleFollow(this.isFollowing);
    });

    this.landmarkButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.focus as LandmarkId;
        this.highlightLandmark(target);
        callbacks.onToggleFollow(false);
        callbacks.onFocusLandmark(target);
      });
    });

    this.root.querySelector('[data-action="shop-modal"]')?.addEventListener("click", () => {
      this.studio.open("gallery");
    });

    const skyBtn = this.root.querySelector('[data-action="sky-mood"]');
    skyBtn?.addEventListener("click", () => {
      skyBtn.textContent = callbacks.onCycleSkyMood();
    });
  }

  public syncWorldState(state: WorldState, config?: BrainConfigPublic): void {
    this.stateBadge.textContent = state.agent.state;
    this.locationLabel.textContent =
      LOCATION_LABELS[state.agent.location] || state.agent.location;
    this.coinsBadge.textContent = `✦ ${state.agent.starCoins}`;
    this.thoughtText.textContent = `"${state.agent.thought}"`;
    this.thoughtText.title = `Goal: ${state.agent.goal}${state.agent.plan ? `\nPlan: ${state.agent.plan}` : ""}`;
    this.badgeCount.textContent = String(state.diary.length);

    this.studio.syncState(state);

    // Render diary
    this.diaryList.innerHTML = "";
    for (const entry of state.diary) {
      const item = document.createElement("div");
      item.className = "diary-entry";
      const meta = document.createElement("div");
      meta.className = "diary-entry-meta";
      const time = new Date(entry.timestamp).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
      meta.textContent = `${time} · ${entry.location}`;

      const body = document.createElement("div");
      body.className = "diary-entry-text";
      body.textContent = entry.text;

      item.append(meta, body);
      this.diaryList.appendChild(item);
    }

    // Render drives
    this.drivesBox.innerHTML = "";
    const driveEntries: Array<[string, number]> = [
      ["Energy", state.agent.drives.energy],
      ["Curiosity", state.agent.drives.curiosity],
      ["Creativity", state.agent.drives.creativity],
      ["Social", state.agent.drives.social],
    ];
    for (const [label, val] of driveEntries) {
      const row = document.createElement("div");
      row.className = "drive-row";
      row.innerHTML = `
        <div class="drive-top"><span>${label}</span><span>${val}%</span></div>
        <div class="drive-track"><div class="drive-fill" style="width:${val}%"></div></div>
      `;
      this.drivesBox.appendChild(row);
    }

    // Render evolving interests
    this.interestsBox.innerHTML = "";
    for (const [name, score] of Object.entries(state.agent.interests).sort(
      (a, b) => b[1] - a[1]
    )) {
      const chip = document.createElement("span");
      chip.className = "interest-pill";
      chip.textContent = `${name} (${score})`;
      this.interestsBox.appendChild(chip);
    }

    // Render autonomous decision trace
    this.decisionsBox.innerHTML = "";
    for (const dec of (state.decisionLog || []).slice(0, 12)) {
      const item = document.createElement("div");
      item.className = `diary-entry${dec.mode === "brain-error" ? " decision-error" : ""}`;
      const meta = document.createElement("div");
      meta.className = "diary-entry-meta";
      const time = new Date(dec.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      meta.textContent = `${time} · ${dec.action} · ${dec.mode}`;
      item.append(meta);
      if (dec.reasoning) {
        const why = document.createElement("div");
        why.className = "decision-reasoning";
        why.textContent = dec.reasoning;
        item.append(why);
      }
      const body = document.createElement("div");
      body.className = "diary-entry-text";
      body.textContent = dec.summary;
      item.append(body);
      this.decisionsBox.appendChild(item);
    }

    // Render memories & reflections
    this.memoriesBox.innerHTML = "";
    for (const mem of state.memories.slice(0, 18)) {
      const item = document.createElement("div");
      item.className = `diary-entry ${mem.kind === "reflection" ? "reflection-card" : ""}`;
      const meta = document.createElement("div");
      meta.className = "diary-entry-meta";
      meta.textContent = `${mem.kind.toUpperCase()} · Importance ${mem.importance}/10`;
      const body = document.createElement("div");
      body.className = "diary-entry-text";
      body.textContent = mem.text;
      item.append(meta, body);
      this.memoriesBox.appendChild(item);
    }

    if (config) {
      this.llmPill.classList.toggle("live", config.isLlmActive);
      const health = config.brainHealth;
      if (!config.isLlmActive) {
        this.llmPill.textContent = "Fallback Mode · Connect LLM in Setup";
      } else if (health?.status === "resting" && health.backoffUntil) {
        const until = new Date(health.backoffUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        this.llmPill.textContent = `Brain resting until ${until} · ${health.lastError}`;
      } else if (health?.status === "error") {
        this.llmPill.textContent = `Brain error · ${health.lastError}`;
      } else {
        this.llmPill.textContent = `Thinking freely: ${config.provider} (${config.model})`;
      }
      this.llmPill.classList.toggle("fallback", !config.isLlmActive || health?.status !== "ok");
    }

    if (config && document.activeElement?.closest(".config-form") == null) {
      this.providerSelect.value = config.provider;
      this.modelInput.value = config.model;
      this.urlInput.value =
        config.provider === "openai" ? config.openaiBaseUrl : config.ollamaUrl;
      this.apiKeyInput.placeholder = config.hasApiKey
        ? "API key saved ✓ (leave blank to keep)"
        : "Paste your API key here";
      this.tickInput.value = String(config.tickIntervalSeconds);
      this.browseCheck.checked = config.allowWebBrowse;
    }
  }

  public setSidebarOpen(open: boolean, focusInput = false): void {
    this.isSidebarOpen = open;
    this.sidebar.classList.toggle("open", open);
    this.sidebar.setAttribute("aria-hidden", String(!open));
    this.sidebarToggle.classList.toggle("hidden-toggle", open);
    if (open && focusInput) {
      const diaryTab = this.root.querySelector<HTMLButtonElement>('[data-tab="diary"]');
      diaryTab?.click();
      window.setTimeout(() => this.offeringInput.focus(), 220);
    }
  }

  public highlightLandmark(target: LandmarkId): void {
    this.isFollowing = false;
    this.followBtn.textContent = "Follow AI";
    this.followBtn.classList.remove("active");
    this.landmarkButtons.forEach((b) =>
      b.classList.toggle("active", b.dataset.focus === target)
    );
  }

  public openStudio(tab: "gallery" | "ripples" | "synth" | "shop"): void {
    this.studio.open(tab);
  }

  public setHoverHint(hint: string | null, x = 0, y = 0): void {
    if (!hint) {
      this.hoverTip.classList.add("hidden");
      return;
    }
    this.hoverTip.textContent = hint;
    this.hoverTip.style.left = `${Math.min(window.innerWidth - 260, x + 14)}px`;
    this.hoverTip.style.top = `${Math.max(16, y - 34)}px`;
    this.hoverTip.classList.remove("hidden");
  }

  public dispose(): void {
    this.studio.dispose();
    this.root.remove();
  }
}
