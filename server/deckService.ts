import fs from "node:fs/promises";
import path from "node:path";
import chokidar from "chokidar";
import type { AppConfig } from "./config.js";
import { buildPaths, type Paths } from "./paths.js";
import { ensureDir } from "./paths.js";
import { listRecipes, resolveRecipeDiskPath, safeRecipeStem } from "./recipeScanner.js";
import {
  loadUsageStatsFile,
  saveUsageStatsFile,
  sortRecipesByUsage,
} from "./recipeUsage.js";
import { SlotController, type LogBroadcast, type StateBroadcast } from "./slotController.js";
import { ensureDockerImageAliases } from "./dockerImageAliases.js";
import {
  diskUsageForPath,
  hostCpuSnapshot,
  nvidiaGpuSnapshot,
} from "./metrics/hostMetrics.js";
import { findDockerContainerForHostPort } from "./metrics/dockerPs.js";
import { parseVllmLiveStatsFromPrometheus } from "./metrics/vllmLiveStats.js";
import { fetchServedModelIds } from "./metrics/vllmModels.js";
import { TokenRateTracker } from "./metrics/vllmTokens.js";
import { loadClusterHosts } from "./metrics/clusterHosts.js";
import { buildClusterHostMetrics } from "./metrics/clusterMetrics.js";
import {
  RUNNER_API_SLOT,
  type DockerContainerInfo,
  type RecipeListItem,
  type MetricsPayload,
  type HostAccelMetrics,
} from "../types/index.js";
import { tryAutoStart } from "./deckAutoStart.js";
import { pollBootingModelCache } from "./deckModelCache.js";
import type { DeckFullStatePayload } from "./deckService.types.js";
import type { ModelCacheProgress } from "../types/index.js";
import { StackService } from "./stack/stackService.js";

export type { DeckFullStatePayload } from "./deckService.types.js";

export class DeckService {
  readonly paths: Paths;
  /** Single managed vLLM process (wire id `RUNNER_API_SLOT` / JSON `slots.a`). */
  readonly runner: SlotController;
  readonly stack: StackService;
  private readonly usageStatsPath: string;
  private recipeRunCounts: Record<string, number> = {};
  private recipes: RecipeListItem[] = [];
  private diskCache: MetricsPayload["disk"] = null;
  private cpuCache: MetricsPayload["cpu"] = null;
  private gpuCache: MetricsPayload["gpu"] = null;
  private hostsCache: HostAccelMetrics[] | null = null;
  private diskTimer: ReturnType<typeof setInterval> | null = null;
  private gpuTimer: ReturnType<typeof setInterval> | null = null;
  private vllmTimer: ReturnType<typeof setInterval> | null = null;
  private modelCacheTimer: ReturnType<typeof setInterval> | null = null;
  private modelCacheProgress: ModelCacheProgress | null = null;
  private readonly runnerTokenTracker = new TokenRateTracker();

  constructor(
    readonly cfg: AppConfig,
    broadcastLog: LogBroadcast,
    private readonly broadcastState: StateBroadcast,
    broadcastStackLog: (line: string) => void = () => {},
  ) {
    ensureDir(cfg.logDir);
    this.usageStatsPath = path.join(cfg.logDir, "recipe-run-counts.json");
    this.paths = buildPaths(cfg);
    this.runner = new SlotController(
      RUNNER_API_SLOT,
      cfg.vllmPortA,
      cfg,
      this.paths,
      broadcastLog,
      broadcastState,
    );
    this.stack = new StackService(cfg, broadcastStackLog, broadcastState, () => {
      const p = this.runner.getPhase();
      return p === "BOOTING" || p === "HEALTHY";
    });
  }

  async init(): Promise<void> {
    if (this.cfg.dockerImageAliases.length > 0) {
      try {
        await ensureDockerImageAliases(this.cfg.dockerImageAliases);
        console.info(
          `[recipe-deck] Docker image aliases OK: ${this.cfg.dockerImageAliases
            .map((p) => `${p.source} → ${p.target}`)
            .join(", ")}`,
        );
      } catch (e) {
        console.error(
          `[recipe-deck] Docker image alias failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    this.recipeRunCounts = await loadUsageStatsFile(this.usageStatsPath);
    await this.refreshRecipes();

    await tryAutoStart({
      recipesDir: this.paths.recipesDir,
      runner: this.runner,
    });

    const watcher = chokidar.watch(this.paths.recipesDir, {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 200 },
    });
    watcher.on("all", () => {
      void this.refreshRecipes();
    });

    this.diskTimer = setInterval(() => {
      void this.refreshDisk();
    }, this.cfg.diskStatsIntervalMs);
    void this.refreshDisk();

    this.gpuTimer = setInterval(() => {
      void this.refreshHostAccel();
    }, this.cfg.gpuStatsIntervalMs);
    void this.refreshHostAccel();

    this.vllmTimer = setInterval(() => {
      void this.refreshVllmRates();
    }, this.cfg.vllmMetricsIntervalMs);
    void this.refreshVllmRates();

    this.modelCacheTimer = setInterval(() => {
      void this.refreshModelCacheProgress();
    }, this.cfg.modelCachePollIntervalMs);
    void this.refreshModelCacheProgress();
    this.stack.startBackgroundRefresh();
  }

  private async refreshModelCacheProgress(): Promise<void> {
    const sa = this.runner.snapshot();
    const next = await pollBootingModelCache({
      phase: sa.phase,
      recipeModelId: sa.recipeModelId,
      hfHubCacheDir: this.cfg.hfHubCacheDir,
      hfArchiveDir: this.cfg.hfArchiveDir,
      envFile: this.paths.envFile,
    });
    if (!next) {
      if (this.modelCacheProgress !== null) {
        this.modelCacheProgress = null;
        this.broadcastState();
      }
      return;
    }
    this.modelCacheProgress = next;
    this.broadcastState();
  }

  private async refreshDisk(): Promise<void> {
    const d = await diskUsageForPath(this.cfg.sparkVllmRoot);
    this.diskCache = d
      ? { path: this.cfg.sparkVllmRoot, freeBytes: d.freeBytes, totalBytes: d.totalBytes }
      : null;
  }

  private async refreshHostAccel(): Promise<void> {
    const [gpu, cpu] = await Promise.all([
      nvidiaGpuSnapshot(),
      hostCpuSnapshot(),
    ]);
    this.gpuCache = gpu;
    this.cpuCache = cpu;

    if (!this.cfg.clusterMetricsEnabled) {
      this.hostsCache = null;
      return;
    }
    const info = await loadClusterHosts(
      this.cfg.sparkrunConfigDir,
      this.cfg.sparkrunCluster,
    );
    if (!info || info.hosts.length < 2) {
      this.hostsCache = null;
      return;
    }
    this.hostsCache = await buildClusterHostMetrics(info.hosts, info.user, {
      sshUser: this.cfg.clusterMetricsSshUser,
      sshTimeoutMs: this.cfg.clusterMetricsSshTimeoutMs,
    });
  }

  private async refreshVllmRates(): Promise<void> {
    await this.probeLiveEndpoints();
    await this.scrapePrometheusTokOnly(this.runner, this.runnerTokenTracker);
    this.broadcastState();
  }

  /**
   * Probe the vLLM port for OpenAI `/v1/models` + Docker publish,
   * even when Recipe Deck’s runner is IDLE (workloads started outside the UI).
   */
  private async probeLiveEndpoints(): Promise<void> {
    // Cluster recipes may listen on a per-recipe port set by YAML; solo runs use vllmPortA.
    const port = this.runner.getListenPort();
    const a = await this.probeOnePort(port);
    this.runner.servedModels = a.models;
    this.runner.docker = a.docker;
  }

  private async probeOnePort(port: number): Promise<{
    models: string[] | null;
    docker: DockerContainerInfo | null;
  }> {
    const [models, docker] = await Promise.all([
      fetchServedModelIds(port),
      findDockerContainerForHostPort(port),
    ]);
    return { models, docker };
  }

  private async scrapePrometheusTokOnly(
    slot: SlotController,
    tracker: TokenRateTracker,
  ): Promise<void> {
    const phase = slot.getPhase();
    if (phase === "IDLE" || phase === "ERROR") {
      tracker.reset();
      slot.tokPerSec = null;
      slot.liveStats = null;
      return;
    }
    if (phase !== "HEALTHY") {
      slot.tokPerSec = null;
      slot.liveStats = null;
      return;
    }
    const port = slot.getListenPort();
    try {
      const r = await fetch(`http://127.0.0.1:${port}/metrics`, {
        signal: AbortSignal.timeout(4000),
      });
      if (!r.ok) {
        slot.tokPerSec = null;
        slot.liveStats = null;
        return;
      }
      const body = await r.text();
      slot.liveStats = parseVllmLiveStatsFromPrometheus(body);
      const rate = tracker.updateFromMetricsBody(body);
      slot.tokPerSec = rate !== null ? Math.round(rate * 10) / 10 : null;
    } catch {
      slot.tokPerSec = null;
      slot.liveStats = null;
    }
  }

  private async reloadRecipesSorted(): Promise<void> {
    const raw = await listRecipes(this.paths.recipesDir);
    this.recipes = sortRecipesByUsage(raw, this.recipeRunCounts);
  }

  async refreshRecipes(): Promise<void> {
    await this.reloadRecipesSorted();
    this.broadcastState();
  }

  /** Call after a successful `run` so the recipe list re-orders by usage. */
  async recordRecipeRun(stem: string): Promise<void> {
    this.recipeRunCounts[stem] = (this.recipeRunCounts[stem] ?? 0) + 1;
    try {
      await saveUsageStatsFile(this.usageStatsPath, this.recipeRunCounts);
    } catch (e) {
      console.error(
        `[recipe-deck] failed to save recipe usage: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    await this.reloadRecipesSorted();
    this.broadcastState();
  }

  getRecipes(): RecipeListItem[] {
    return this.recipes;
  }

  /**
   * Removes the recipe file under `recipesDir`. Refuses while the managed runner is
   * actively running this stem (BOOTING or HEALTHY). Clears usage stats for the stem.
   */
  async deleteRecipe(
    stem: string,
  ): Promise<{ ok: true } | { ok: false; reason: "invalid" | "not_found" | "busy" }> {
    const normalized = safeRecipeStem(stem);
    if (!normalized) {
      return { ok: false, reason: "invalid" };
    }
    const abs = resolveRecipeDiskPath(this.paths.recipesDir, normalized);
    if (!abs) {
      return { ok: false, reason: "not_found" };
    }
    const snap = this.runner.snapshot();
    if (
      (snap.phase === "BOOTING" || snap.phase === "HEALTHY") &&
      snap.recipeStem === normalized
    ) {
      return { ok: false, reason: "busy" };
    }
    await fs.unlink(abs);
    if (this.recipeRunCounts[normalized] !== undefined) {
      delete this.recipeRunCounts[normalized];
      try {
        await saveUsageStatsFile(this.usageStatsPath, this.recipeRunCounts);
      } catch (e) {
        console.error(
          `[recipe-deck] failed to save recipe usage after delete: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
    }
    await this.refreshRecipes();
    return { ok: true };
  }

  getMetricsPayload(): MetricsPayload {
    return {
      disk: this.diskCache,
      cpu: this.cpuCache,
      gpu: this.gpuCache,
      hosts: this.hostsCache,
      slots: {
        [RUNNER_API_SLOT]: { tokPerSec: this.runner.tokPerSec },
      } as MetricsPayload["slots"],
    };
  }

  snapshotSlots() {
    return {
      [RUNNER_API_SLOT]: this.runner.snapshot(),
    } as DeckFullStatePayload["slots"];
  }

  /** Current runner log ring (for WebSocket snapshot on connect / reconnect). */
  getRunnerLogSnapshot(): string {
    return this.runner.ring.snapshot();
  }

  /** Shared by REST `/api/state` and WebSocket `state` broadcasts. */
  getFullState(): DeckFullStatePayload {
    return {
      listenHost: this.cfg.switcherHost,
      listenPort: this.cfg.switcherPort,
      slots: this.snapshotSlots(),
      metrics: this.getMetricsPayload(),
      recipes: this.getRecipes(),
      modelCacheProgress: this.modelCacheProgress,
      modelCachePollIntervalMs: this.cfg.modelCachePollIntervalMs,
      recipePaths: {
        sparkRoot: this.cfg.sparkVllmRoot,
        recipesDir: this.cfg.recipesDir,
        tempRunsDir: this.cfg.tempRunsDir,
        runRecipePy: this.cfg.runRecipePy,
        runRecipeSh: this.cfg.runRecipeSh,
        envFile: this.cfg.envFile,
      },
      stackStatus: this.stack.getCachedStatus(),
    };
  }

  async refreshLiveDiscovery(): Promise<void> {
    await this.probeLiveEndpoints();
    this.broadcastState();
  }

  /**
   * Persist the current recipe state (called after a successful run).
   * Also updates the runner's in-memory `autoRestartEnabled` flag so a later
   * unexpected exit respects the persisted choice without another save round-trip.
   */
  async saveCurrentRecipeState(
    recipeStem: string,
    autoStart: boolean,
    autoRestart: boolean,
  ): Promise<void> {
    const { writeCurrentRecipeState } = await import("./currentRecipe.js");
    await writeCurrentRecipeState(recipeStem, autoStart, autoRestart);
    this.runner.setAutoRestartEnabled(autoRestart);
  }

  /** Clear the current recipe state (called on stop/kill). */
  async clearCurrentRecipeState(): Promise<void> {
    const { clearCurrentRecipeState: fn } = await import("./currentRecipe.js");
    await fn();
  }

  shutdown(): void {
    if (this.diskTimer) clearInterval(this.diskTimer);
    if (this.gpuTimer) clearInterval(this.gpuTimer);
    if (this.vllmTimer) clearInterval(this.vllmTimer);
    if (this.modelCacheTimer) clearInterval(this.modelCacheTimer);
    this.stack.stopBackgroundRefresh();
    this.runner.close();
  }
}
