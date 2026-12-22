import {
  BrainConfigPublic,
  WorldCreationItem,
  WorldState,
} from "../types/world";
import { LandmarkId } from "../world/TownBuilder";
import { CreationsStudio } from "./CreationsStudio";

export interface PreviewOverlayCallbacks {
  onSendOffering: (message: string, name: string) => Promise<void>;
  onLikeDiary: (id: string) => Promise<void>;
  onOwnerAction: (path: string, body: Record<string, unknown>, token: string) => Promise<{ ok: boolean; message: string }>;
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
  cafe: "Lantern Cafe",
  library: "Town Library",
  station: "Railway Station",
  roost: "Kiwi's Roost",
};

const NEED_LABELS: Array<[keyof WorldState["agent"]["needs"], string]> = [
  ["fullness", "Fullness"],
  ["energy", "Energy"],
  ["wonder", "Wonder"],
  ["joy", "Joy"],
  ["calm", "Calm"],
];

const DIARY_FILTERS: Record<string, (kind: string) => boolean> = {
  all: () => true,
  stories: (k) => ["making", "thread", "promise", "reflection", "wonder", "mood", "hobby", "idea", "companion", "world"].includes(k),
  day: (k) => ["place", "food", "rest", "collect", "shop", "pet", "sleep", "dream"].includes(k),
  visitors: (k) => k === "visitor",
};

function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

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
  private readonly nameInput: HTMLInputElement;
  private readonly clockText: HTMLSpanElement;
  private readonly nowCard: HTMLDivElement;
  private readonly lifeBox: HTMLDivElement;
  private readonly ownerBox: HTMLDivElement;
  private readonly ownerToast: HTMLSpanElement;
  private diaryFilter = "all";
  private lastState: WorldState | null = null;
  private readonly studio: CreationsStudio;
  private readonly landmarkButtons: HTMLButtonElement[];
  private readonly callbacks: PreviewOverlayCallbacks;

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
    this.callbacks = callbacks;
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
          <span class="divider-dot">·</span>
          <span class="chip-clock" data-role="clock">--:--</span>
        </div>
        <div class="status-subrow">
          <button type="button" class="llm-pill fallback" data-role="llm-pill">
            Fallback Mode · Connect LLM
          </button>
        </div>
        <p class="thought-line" data-role="thought">Connecting to companion brain...</p>
        <div class="now-card" data-role="now"></div>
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
          <button type="button" class="tab-btn active" data-tab="diary">Diary</button>
          <button type="button" class="tab-btn" data-tab="life">Life</button>
          <button type="button" class="tab-btn" data-tab="brain">Brain</button>
          <button type="button" class="tab-btn" data-tab="config">Setup</button>
        </div>

        <div class="tab-pane active" data-pane="diary">
          <section class="sidebar-section">
            <label class="section-label" for="offering-input">Leave Kiwi a note</label>
            <p class="hint">Kiwi reads every note. The more of yours Kiwi likes, the more your notes shape what Kiwi does.</p>
            <form class="offering-form stacked" data-role="form">
              <input type="text" maxlength="24" placeholder="Your name" data-role="name" aria-label="Your name" />
              <div class="offering-row">
                <input
                  id="offering-input"
                  type="text"
                  maxlength="240"
                  placeholder="A thought, a question, something to make…"
                  data-role="input"
                />
                <button type="submit" class="primary-btn">Leave it</button>
              </div>
            </form>
            <span class="sent-toast hidden" data-role="toast">Left at the shrine. Kiwi will get to it.</span>
          </section>

          <section class="sidebar-section diary-section">
            <div class="section-head">
              <span class="section-label">Kiwi's diary</span>
              <button type="button" class="mini-btn" data-action="think-now">Nudge</button>
            </div>
            <div class="filter-row" data-role="filters">
              <button type="button" class="filter-chip active" data-filter="all">all</button>
              <button type="button" class="filter-chip" data-filter="stories">stories</button>
              <button type="button" class="filter-chip" data-filter="day">the day</button>
              <button type="button" class="filter-chip" data-filter="visitors">visitors</button>
            </div>
            <div class="diary-list" data-role="diary"></div>
          </section>
        </div>

        <div class="tab-pane" data-pane="life">
          <div class="life-box" data-role="life"></div>
        </div>

        <div class="tab-pane" data-pane="brain">
          <section class="sidebar-section">
            <div class="section-head">
              <span class="section-label">Needs</span>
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
          <section class="sidebar-section owner-panel">
            <span class="section-label">Owner · waiting for you</span>
            <p class="hint">Uses the admin token below. Approving a product needs your own payment link (Stripe, Gumroad, Ko-fi).</p>
            <div data-role="owner"></div>
            <form class="owner-gift" data-role="gift">
              <input type="number" min="0" max="500" placeholder="Coins" data-role="gift-coins" aria-label="Coins to give" />
              <input type="text" maxlength="300" placeholder="A note for Kiwi" data-role="gift-msg" aria-label="Note for Kiwi" />
              <button type="submit" class="mini-btn">Give</button>
            </form>
            <div class="backup-row">
              <button type="button" class="mini-btn" data-role="backup-save">Download backup</button>
              <button type="button" class="mini-btn" data-role="backup-load">Restore backup…</button>
              <input type="file" accept="application/json,.json" class="hidden" data-role="backup-file" aria-label="Kiwi backup file" />
            </div>
            <span class="sent-toast hidden" data-role="owner-toast"></span>
          </section>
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
        <button type="button" class="dock-btn" data-focus="cafe">Cafe</button>
        <button type="button" class="dock-btn" data-focus="library">Library</button>
        <button type="button" class="dock-btn" data-focus="station">Station</button>
        <button type="button" class="dock-btn" data-focus="roost">Roost</button>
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
    this.nameInput = this.root.querySelector('[data-role="name"]')!;
    this.clockText = this.root.querySelector('[data-role="clock"]')!;
    this.nowCard = this.root.querySelector('[data-role="now"]')!;
    this.lifeBox = this.root.querySelector('[data-role="life"]')!;
    this.ownerBox = this.root.querySelector('[data-role="owner"]')!;
    this.ownerToast = this.root.querySelector('[data-role="owner-toast"]')!;

    const ownerToken = () => {
      const typed = this.adminTokenInput.value.trim();
      if (typed) sessionStorage.setItem("kiwi-admin", typed);
      return typed || sessionStorage.getItem("kiwi-admin") || "";
    };
    const showOwner = (msg: string) => {
      this.ownerToast.textContent = msg;
      this.ownerToast.classList.remove("hidden");
      window.setTimeout(() => this.ownerToast.classList.add("hidden"), 4000);
    };
    this.ownerBox.addEventListener("click", async (event) => {
      const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-decide]");
      if (!btn) return;
      const card = btn.closest<HTMLElement>("[data-kind]")!;
      const link = card.querySelector<HTMLInputElement>("[data-role='pay-link']")?.value.trim() || "";
      const note = card.querySelector<HTMLInputElement>("[data-role='owner-note']")?.value.trim() || "";
      btn.disabled = true;
      const r = await callbacks.onOwnerAction(
        "/api/owner/decide",
        {
          kind: card.dataset.kind,
          id: card.dataset.id,
          decision: btn.dataset.decide,
          paymentLink: link,
          note,
          build: card.querySelector<HTMLInputElement>("[data-role='build']")?.checked === true,
          text: card.querySelector<HTMLTextAreaElement>("[data-role='post-text']")?.value,
        },
        ownerToken()
      );
      btn.disabled = false;
      showOwner(r.message);
    });
    const backupFile = this.root.querySelector<HTMLInputElement>('[data-role="backup-file"]')!;
    this.root.querySelector('[data-role="backup-save"]')!.addEventListener("click", async () => {
      const res = await fetch("/api/owner/backup", { headers: { "x-admin-token": ownerToken() } });
      if (!res.ok) return showOwner((await res.json().catch(() => ({}))).error || "Couldn't download the backup.");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await res.blob());
      link.download = `kiwi-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      showOwner("Backup downloaded.");
    });
    this.root.querySelector('[data-role="backup-load"]')!.addEventListener("click", () => backupFile.click());
    backupFile.addEventListener("change", async () => {
      const file = backupFile.files?.[0];
      backupFile.value = "";
      if (!file || !window.confirm(`Replace Kiwi's current life with "${file.name}"? Anything since that backup is lost.`)) return;
      const res = await fetch("/api/owner/backup", { method: "POST", headers: { "Content-Type": "application/json", "x-admin-token": ownerToken() }, body: await file.text() });
      const body = await res.json().catch(() => ({}));
      showOwner(res.ok ? "Kiwi is back as he was in that backup." : body.error || "Couldn't restore that file.");
    });

    this.root.querySelector<HTMLFormElement>('[data-role="gift"]')!.addEventListener("submit", async (event) => {
      event.preventDefault();
      const coinsEl = this.root.querySelector<HTMLInputElement>('[data-role="gift-coins"]')!;
      const msgEl = this.root.querySelector<HTMLInputElement>('[data-role="gift-msg"]')!;
      const r = await callbacks.onOwnerAction("/api/owner/gift", { coins: Number(coinsEl.value) || 0, message: msgEl.value }, ownerToken());
      if (r.ok) {
        coinsEl.value = "";
        msgEl.value = "";
      }
      showOwner(r.message);
    });
    this.nameInput.value = localStorage.getItem("kiwi-visitor-name") || "";

    this.root.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach((chip, _i, all) => {
      chip.addEventListener("click", () => {
        this.diaryFilter = chip.dataset.filter || "all";
        all.forEach((c) => c.classList.toggle("active", c === chip));
        if (this.lastState) this.renderDiary(this.lastState);
      });
    });

    this.diaryList.addEventListener("click", (event) => {
      const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-like]");
      if (!btn || btn.disabled) return;
      btn.disabled = true;
      btn.classList.add("liked");
      const liked = JSON.parse(localStorage.getItem("kiwi-liked") || "[]") as string[];
      localStorage.setItem("kiwi-liked", JSON.stringify([...liked, btn.dataset.like].slice(-300)));
      void callbacks.onLikeDiary(btn.dataset.like!);
    });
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
          this.modelInput.value = "gemini-3.6-flash";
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
      const name = this.nameInput.value.trim();
      localStorage.setItem("kiwi-visitor-name", name);
      this.offeringInput.value = "";
      await callbacks.onSendOffering(value, name);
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
      LOCATION_LABELS[state.agent.location] || (state.places || []).find((p) => p.id === state.agent.location)?.name || state.agent.location;
    this.syncPlaceButtons(state);
    this.coinsBadge.textContent = `✦ ${state.agent.starCoins}`;
    this.thoughtText.textContent = `"${state.agent.thought}"`;
    this.thoughtText.title = `Goal: ${state.agent.goal}${state.agent.plan ? `\nPlan: ${state.agent.plan}` : ""}`;
    this.badgeCount.textContent = String(state.diary.length);

    this.studio.syncState(state);

    this.lastState = state;
    this.renderDiary(state);
    this.renderNow(state);
    if (!this.lifeBox.contains(document.activeElement)) this.renderLife(state);
    if (!this.ownerBox.contains(document.activeElement)) this.renderOwner(state);
    this.clockText.textContent = state.town ? `${state.town.isNight ? "☾" : "☀"} ${state.town.time}${state.town.event ? ` · ${state.town.event}` : ""}` : "";

    // Needs
    this.drivesBox.innerHTML = "";
    for (const [key, label] of NEED_LABELS) {
      const val = state.agent.needs?.[key] ?? 0;
      const row = el("div", `drive-row${val < 25 ? " low" : ""}`);
      const top = el("div", "drive-top");
      top.append(el("span", "", label), el("span", "", String(val)));
      const track = el("div", "drive-track");
      const fill = el("div", "drive-fill");
      fill.style.width = `${val}%`;
      track.append(fill);
      row.append(top, track);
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

  private renderNow(state: WorldState): void {
    const a = state.agent;
    this.nowCard.innerHTML = "";
    const mood = el("div", "now-line");
    mood.append(el("span", "now-label", "mood"), el("span", "", a.asleep ? "asleep" : a.mood || "content"));
    this.nowCard.append(mood);
    if (a.question) {
      const q = el("div", "now-line");
      q.append(el("span", "now-label", "wondering"), el("span", "", a.question));
      this.nowCard.append(q);
    }
    if (a.latestChange) {
      const c = el("div", "now-line");
      c.append(el("span", "now-label", "latest"), el("span", "", a.latestChange.text));
      if (a.latestChange.because) c.append(el("span", "because", ` · because of ${a.latestChange.because}`));
      this.nowCard.append(c);
    }
  }

  private renderDiary(state: WorldState): void {
    const liked = new Set(JSON.parse(localStorage.getItem("kiwi-liked") || "[]") as string[]);
    const keep = DIARY_FILTERS[this.diaryFilter] || DIARY_FILTERS.all;
    this.diaryList.innerHTML = "";
    for (const entry of state.diary) {
      const kind = entry.kind || "place";
      if (!keep(kind)) continue;
      const item = el("div", `diary-entry kind-${kind}`);
      const meta = el("div", "diary-entry-meta", `${timeOf(entry.timestamp)} · ${entry.title || entry.location}`);
      const body = el("div", "diary-entry-text", entry.text);
      const foot = el("div", "diary-entry-foot");
      if (entry.because) foot.append(el("span", "because", `because of ${entry.because}`));
      const like = el("button", `like-btn${liked.has(entry.id) ? " liked" : ""}`, `♥ ${entry.likes || 0}`);
      like.type = "button";
      like.dataset.like = entry.id;
      like.disabled = liked.has(entry.id);
      like.setAttribute("aria-label", "Like this entry");
      foot.append(like);
      item.append(meta, body, foot);
      this.diaryList.appendChild(item);
    }
    if (!this.diaryList.childElementCount) {
      this.diaryList.append(el("div", "hint", "Nothing here yet."));
    }
  }

  private syncPlaceButtons(state: WorldState): void {
    const dock = this.root.querySelector<HTMLElement>(".bottom-dock")!;
    const anchor = dock.querySelector('[data-action="sky-mood"]')!.previousElementSibling!;
    for (const place of state.places || []) {
      if (this.landmarkButtons.some((b) => b.dataset.focus === place.id)) continue;
      const btn = el("button", "dock-btn custom-place", place.name);
      btn.type = "button";
      btn.dataset.focus = place.id;
      btn.addEventListener("click", () => {
        this.highlightLandmark(place.id);
        this.callbacks.onToggleFollow(false);
        this.callbacks.onFocusLandmark(place.id);
      });
      dock.insertBefore(btn, anchor);
      this.landmarkButtons.push(btn);
    }
  }

  private renderOwner(state: WorldState): void {
    const box = this.ownerBox;
    box.innerHTML = "";
    const products = (state.products || []).filter((p) => p.status === "proposed");
    const wants = (state.wants || []).filter((w) => w.status === "waiting");
    const quoted = (state.commissions || []).filter((c) => c.status === "quoted");
    const awaitingPay = (state.commissions || []).filter((c) => c.status === "approved");
    const drafts = (state.posts || []).filter((p) => p.status === "draft" || p.status === "failed");
    const manual = (state.posts || []).filter((p) => p.status === "approved-manual");
    if (!products.length && !wants.length && !quoted.length && !awaitingPay.length && !drafts.length && !manual.length) {
      box.append(el("div", "hint", "Nothing waiting."));
      return;
    }
    const buttons = () => {
      const row = el("div", "owner-actions");
      const yes = el("button", "mini-btn", "Approve");
      yes.type = "button";
      yes.dataset.decide = "approve";
      const no = el("button", "mini-btn ghost", "Decline");
      no.type = "button";
      no.dataset.decide = "reject";
      row.append(yes, no);
      return row;
    };
    const noteInput = () => {
      const i = el("input", "owner-input");
      i.dataset.role = "owner-note";
      i.placeholder = "Note for Kiwi (optional)";
      i.maxLength = 300;
      return i;
    };
    for (const p of products) {
      const card = el("div", "diary-entry");
      card.dataset.kind = "product";
      card.dataset.id = p.id;
      card.append(el("div", "diary-entry-meta", `wants to sell · $${p.priceUsd}`), el("div", "diary-entry-text", p.title), el("div", "decision-reasoning", p.description));
      const pay = el("input", "owner-input");
      pay.type = "url";
      pay.dataset.role = "pay-link";
      pay.placeholder = "https:// your payment link";
      card.append(pay, noteInput(), buttons());
      box.append(card);
    }
    for (const p of drafts) {
      const card = el("div", "diary-entry");
      card.dataset.kind = "post";
      card.dataset.id = p.id;
      card.append(el("div", "diary-entry-meta", p.status === "failed" ? `posting failed (${p.error || "unknown"}). Approve to try again.` : "wants to post on Bluesky"));
      const tx = el("textarea", "owner-input");
      tx.dataset.role = "post-text";
      tx.value = p.text;
      tx.maxLength = 260;
      tx.rows = 3;
      card.append(tx);
      if (p.link) card.append(el("div", "hint", p.link));
      card.append(buttons());
      box.append(card);
    }
    for (const p of manual) {
      const card = el("div", "diary-entry");
      card.append(el("div", "diary-entry-meta", "approved · post it yourself"), el("div", "diary-entry-text", p.link ? `${p.text}\n\n${p.link}` : p.text));
      box.append(card);
    }
    for (const c of quoted) {
      const card = el("div", "diary-entry");
      card.dataset.kind = "commission";
      card.dataset.id = c.id;
      card.append(el("div", "diary-entry-meta", `commission from ${c.visitor} · Kiwi quoted $${c.priceUsd}`), el("div", "diary-entry-text", c.request));
      if (c.kiwiNote) card.append(el("div", "decision-reasoning", c.kiwiNote));
      const pay = el("input", "owner-input");
      pay.type = "url";
      pay.dataset.role = "pay-link";
      pay.placeholder = "https:// your payment link for this";
      card.append(pay, noteInput(), buttons());
      box.append(card);
    }
    for (const c of awaitingPay) {
      const card = el("div", "diary-entry");
      card.dataset.kind = "commissionpaid";
      card.dataset.id = c.id;
      card.append(el("div", "diary-entry-meta", `waiting for ${c.visitor} to pay $${c.priceUsd}`), el("div", "diary-entry-text", c.request), el("div", "hint", "Approve = you've seen the payment arrive. Decline = cancel."));
      card.append(buttons());
      box.append(card);
    }
    for (const w of wants) {
      const card = el("div", "diary-entry");
      card.dataset.kind = "want";
      card.dataset.id = w.id;
      card.append(el("div", "diary-entry-meta", "wishes for"), el("div", "diary-entry-text", w.thing));
      if (w.why) card.append(el("div", "decision-reasoning", w.why));
      const buildLabel = el("label", "hint build-check");
      const build = el("input", "");
      build.type = "checkbox";
      build.checked = true;
      build.dataset.role = "build";
      buildLabel.append(build, document.createTextNode(" build it as a place in town"));
      card.append(buildLabel, noteInput(), buttons());
      box.append(card);
    }
  }

  private renderLife(state: WorldState): void {
    const box = this.lifeBox;
    box.innerHTML = "";
    const section = (title: string) => {
      const sec = el("section", "sidebar-section");
      sec.append(el("span", "section-label", title));
      box.append(sec);
      return sec;
    };

    const products = (state.products || []).filter((p) => p.status !== "declined");
    const shopSec = section("Kiwi's shop");
    if (!products.length) shopSec.append(el("div", "hint", "Nothing for sale yet. Kiwi proposes things; the owner approves them."));
    for (const p of products.slice(0, 8)) {
      const card = el("div", "diary-entry");
      card.append(el("div", "diary-entry-meta", p.status === "live" ? `$${p.priceUsd}` : "waiting for the owner's OK"), el("div", "diary-entry-text", p.title), el("div", "decision-reasoning", p.description));
      if (p.status === "live" && /^https:\/\//.test(p.paymentLink)) {
        const buy = el("a", "primary-btn buy-btn", "Buy / support Kiwi");
        buy.href = p.paymentLink;
        buy.target = "_blank";
        buy.rel = "noopener noreferrer";
        card.append(buy);
      }
      shopSec.append(card);
    }

    const today = state.agent.today?.items || [];
    if (today.length) {
      const planSec = section("Today's plan");
      planSec.append(el("div", "hint", `Goal: ${state.agent.goal}`));
      for (const item of today) planSec.append(el("div", item.done ? "plan-item done" : "plan-item", `${item.done ? "✓" : "○"} ${item.text}`));
    }

    const threads = state.threads || [];
    const kindLabel: Record<string, string> = { making: "making", looking_into: "looking into", promise: "promised" };
    const threadSec = section("Threads");
    if (!threads.length) threadSec.append(el("div", "hint", "No threads yet."));
    for (const t of threads.slice(0, 10)) {
      const card = el("details", `diary-entry thread-${t.status}`);
      const sum = el("summary", "thread-summary");
      sum.append(
        el("span", "thread-kind", kindLabel[t.kind] || t.kind),
        el("span", "thread-title", t.title),
        el("span", "thread-status", t.status === "going" ? (t.versions ? `v${t.versions}` : "going") : t.status)
      );
      card.append(sum);
      if (t.by && t.by !== "self") card.append(el("div", "because", `for ${t.by}${t.dueAt && t.status === "going" ? ` · due ${new Date(t.dueAt).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : ""}`));
      const steps = el("ol", "thread-steps");
      for (const st of t.steps.slice(-6)) steps.append(el("li", "", `${timeOf(st.at)} · ${st.text}`));
      card.append(steps);
      threadSec.append(card);
    }

    const gz = section("Kiwi's Gazette");
    const latest = (state.gazette || [])[0];
    if (latest) gz.append(el("div", "diary-entry-text", latest.headline));
    const gzLink = el("a", "mini-btn", latest ? "Read the Gazette" : "Gazette (first issue tonight)");
    gzLink.href = "/gazette";
    gzLink.target = "_blank";
    gz.append(gzLink);

    const commSec = section("Commissions");
    commSec.append(el("div", "hint", "Ask Kiwi to make something for you. He quotes a price; you pay through his owner's link once it's approved."));
    const form = el("form", "commission-form");
    const who = el("input", "owner-input");
    who.placeholder = "Your name";
    who.maxLength = 24;
    const what = el("textarea", "owner-input");
    what.placeholder = "What should Kiwi make? (a page, a tiny game, a poster…)";
    what.maxLength = 400;
    what.rows = 2;
    const send = el("button", "mini-btn", "Request");
    send.type = "submit";
    const msg = el("div", "hint");
    form.append(who, what, send, msg);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      send.disabled = true;
      const res = await fetch("/api/commissions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: who.value, request: what.value }) }).catch(() => null);
      const data = res ? await res.json().catch(() => ({})) : {};
      msg.textContent = res?.ok ? "Sent! Kiwi will quote it soon." : data.error || "Couldn't send.";
      if (res?.ok) what.value = "";
      send.disabled = false;
    });
    commSec.append(form);
    const statusText: Record<string, string> = { requested: "waiting for Kiwi's quote", quoted: "quoted, owner reviewing", approved: "ready to pay", paid: "paid · Kiwi is making it", delivered: "delivered", declined: "declined", cancelled: "cancelled" };
    for (const c of (state.commissions || []).slice(0, 8)) {
      const card = el("div", "diary-entry");
      card.append(el("div", "diary-entry-meta", `${c.visitor} · ${statusText[c.status] || c.status}${c.priceUsd ? ` · $${c.priceUsd}` : ""}`), el("div", "diary-entry-text", c.request));
      if (c.kiwiNote) card.append(el("div", "decision-reasoning", `Kiwi: ${c.kiwiNote}`));
      if (c.status === "approved" && c.paymentLink) {
        const a = el("a", "mini-btn", "Pay");
        a.href = c.paymentLink;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        card.append(a);
      }
      if (c.status === "delivered" && c.url) {
        const a = el("a", "mini-btn", "Open it");
        a.href = c.url;
        a.target = "_blank";
        a.rel = "noopener";
        card.append(a);
      }
      commSec.append(card);
    }

    const companions = state.companions || [];
    if (companions.length) {
      const compSec = section("Companions");
      for (const c of companions) {
        const card = el("details", "diary-entry");
        const sum = el("summary", "thread-summary");
        const dot = el("span", "companion-dot");
        dot.style.background = c.color;
        sum.append(dot, el("span", "thread-title", `${c.name} · ${c.species}`), el("span", "thread-status", c.mood));
        card.append(sum, el("div", "decision-reasoning", c.personality));
        for (const t of c.talks.slice(-3)) {
          card.append(el("div", "diary-entry-text talk-line", `Kiwi: ${t.kiwi}`), el("div", "because", `${c.name}: ${t.them}`));
        }
        compSec.append(card);
      }
    }

    const places = state.places || [];
    if (places.length) {
      const placeSec = section("Places Kiwi added");
      for (const p of places) {
        const card = el("div", "diary-entry");
        card.append(el("div", "diary-entry-meta", `${p.kind} · ${p.by === "owner" ? "a wish you granted" : "built with his coins"}`), el("div", "diary-entry-text", p.name));
        if (p.why) card.append(el("div", "decision-reasoning", p.why));
        placeSec.append(card);
      }
    }

    const self = state.agent.selfModel?.sections || {};
    if (Object.keys(self).length) {
      const selfSec = section("How Kiwi sees himself");
      for (const [k, v] of Object.entries(self)) {
        const card = el("div", "diary-entry");
        card.append(el("div", "diary-entry-meta", k.replace(/_/g, " ")), el("div", "diary-entry-text", v));
        selfSec.append(card);
      }
    }

    const hobbySec = section("Hobbies");
    const hobbies = Object.entries(state.agent.hobbies || {}).sort((x, y) => y[1].sessions - x[1].sessions);
    if (!hobbies.length) hobbySec.append(el("div", "hint", "Still looking for something to love."));
    for (const [name, h] of hobbies.slice(0, 8)) {
      const card = el("div", "diary-entry");
      card.append(el("div", "diary-entry-meta", `${name} · level ${h.level} · ${h.sessions} sessions`));
      if (h.notes[0]) card.append(el("div", "diary-entry-text", h.notes[0]));
      hobbySec.append(card);
    }

    const ideas = state.ideas || [];
    if (ideas.length) {
      const ideaSec = section("Ideas Kiwi pitched");
      for (const i of ideas.slice(0, 6)) {
        const card = el("details", "diary-entry");
        const sum = el("summary", "thread-summary");
        sum.append(el("span", "thread-title", i.title), el("span", "thread-status", timeOf(i.at)));
        card.append(sum, el("div", "diary-entry-text", i.pitch));
        if (i.whoWouldPay) card.append(el("div", "decision-reasoning", `Who would pay: ${i.whoWouldPay}`));
        if (i.firstStep) card.append(el("div", "because", `First step: ${i.firstStep}`));
        ideaSec.append(card);
      }
    }

    const wantSec = section("Wants");
    const wants = state.wants || [];
    if (!wants.length) wantSec.append(el("div", "hint", "Kiwi hasn't asked for anything yet."));
    for (const w of wants.slice(0, 8)) {
      const card = el("div", `diary-entry want-${w.status}`);
      card.append(el("div", "diary-entry-meta", w.status === "done" ? "granted" : "waiting"), el("div", "diary-entry-text", w.thing));
      if (w.why) card.append(el("div", "decision-reasoning", w.why));
      if (w.told) card.append(el("div", "because", `was told: ${w.told}`));
      wantSec.append(card);
    }

    const visSec = section("Visitors");
    const visitors = Object.values(state.visitors || {}).sort((x, y) => y.influence - x.influence || y.notes - x.notes);
    if (!visitors.length) visSec.append(el("div", "hint", "No notes yet. Be the first."));
    for (const v of visitors.slice(0, 10)) {
      const row = el("div", "visitor-row");
      row.append(el("span", "", v.name), el("span", "hint", `${v.notes} notes · ${v.liked} liked · influence ${v.influence}`));
      visSec.append(row);
    }
    const replies = (state.offerings || []).filter((o) => o.reply).slice(0, 5);
    for (const o of replies) {
      const card = el("div", "diary-entry");
      card.append(el("div", "diary-entry-meta", `${o.name} wrote${o.liked ? " · liked" : ""}`), el("div", "diary-entry-text", o.message), el("div", "decision-reasoning", `Kiwi: ${o.reply}`));
      visSec.append(card);
    }

    const cols = Object.entries(state.collections || {});
    if (cols.length) {
      const colSec = section("Collections");
      for (const [name, items] of cols) {
        const card = el("div", "diary-entry");
        card.append(el("div", "diary-entry-meta", `${name} (${items.length})`), el("div", "diary-entry-text", items.slice(0, 6).join(" · ")));
        colSec.append(card);
      }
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
