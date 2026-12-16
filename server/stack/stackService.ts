import type { ChildProcess } from "node:child_process";
import type { AppConfig } from "../config.js";
import { LogRingBuffer } from "../logRing.js";
import type {
  StackComponentId,
  StackJobPayload,
  StackStatusPayload,
} from "../../types/stack.js";
import { stackUpdateMockEnabled } from "./stackConstants.js";
import { runStackRollback, runStackUpdate } from "./stackJobs.js";
import { readCurrentSnapshot } from "./stackSnapshot.js";
import { collectStackStatus } from "./stackStatus.js";

const STATUS_CACHE_MS = 60_000;
const BACKGROUND_REFRESH_MS = 30 * 60_000;

export type StackLogBroadcast = (line: string) => void;
export type StackStateBroadcast = () => void;

export class StackService {
  private readonly ring: LogRingBuffer;
  private job: StackJobPayload = {
    kind: null,
    phase: "idle",
    startedAt: null,
    finishedAt: null,
    error: null,
    components: [],
  };
  private statusCache: StackStatusPayload | null = null;
  private statusCachedAt = 0;
  private child: ChildProcess | null = null;
  private cancelled = false;
  private bgTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly cfg: AppConfig,
    private readonly broadcastLog: StackLogBroadcast,
    private readonly broadcastState: StackStateBroadcast,
    private readonly runnerBusy: () => boolean,
  ) {
    this.ring = new LogRingBuffer(cfg.maxLogLines, cfg.maxLogBytes);
  }

  startBackgroundRefresh(): void {
    if (this.bgTimer) return;
    void this.refreshStatus(false);
    this.bgTimer = setInterval(() => {
      void this.refreshStatus(false);
    }, BACKGROUND_REFRESH_MS);
  }

  stopBackgroundRefresh(): void {
    if (this.bgTimer) {
      clearInterval(this.bgTimer);
      this.bgTimer = null;
    }
  }

  getJob(): StackJobPayload {
    return { ...this.job };
  }

  getLogSnapshot(): string {
    return this.ring.snapshot();
  }

  getCachedStatus(): StackStatusPayload | null {
    return this.statusCache;
  }

  async getStatus(forceRefresh: boolean): Promise<StackStatusPayload> {
    const now = Date.now();
    if (
      !forceRefresh &&
      this.statusCache &&
      now - this.statusCachedAt < STATUS_CACHE_MS
    ) {
      return { ...this.statusCache, job: this.getJob() };
    }
    return this.refreshStatus(true);
  }

  async refreshStatus(_force: boolean): Promise<StackStatusPayload> {
    const status = await collectStackStatus(this.cfg, this.getJob());
    this.statusCache = status;
    this.statusCachedAt = Date.now();
    this.broadcastState();
    return status;
  }

  private log(line: string): void {
    const chunk = line.endsWith("\n") ? line : `${line}\n`;
    this.ring.push(chunk);
    this.broadcastLog(chunk.endsWith("\n") ? chunk.slice(0, -1) : chunk);
  }

  private assertCanStart(): void {
    if (this.running) {
      throw Object.assign(new Error("stack job already running"), {
        status: 409,
      });
    }
    if (this.runnerBusy()) {
      throw Object.assign(
        new Error("Stop the running recipe before updating or rolling back the stack"),
        { status: 409 },
      );
    }
  }

  resolveUpdateComponents(
    requested: StackComponentId[] | undefined,
    includeScripts: boolean,
    status: StackStatusPayload,
  ): StackComponentId[] {
    if (requested && requested.length > 0) {
      return [...new Set(requested)];
    }
    const out: StackComponentId[] = [];
    if (status.images.outdated) out.push("images");
    if (status.sparkrun.outdated) out.push("sparkrun");
    // Full-stack / "all" includes scripts when behind; callers can still pass
    // components: ["scripts"] alone. includeScripts forces scripts even if current.
    if (status.scripts.outdated || includeScripts) out.push("scripts");
    return out;
  }

  async startUpdate(opts: {
    components?: StackComponentId[];
    includeScripts?: boolean;
  }): Promise<StackJobPayload> {
    this.assertCanStart();
    const status = await this.getStatus(true);
    const components = this.resolveUpdateComponents(
      opts.components,
      opts.includeScripts === true,
      status,
    );
    if (stackUpdateMockEnabled()) {
      if (components.length === 0) {
        throw Object.assign(new Error("stack is already up to date"), {
          status: 400,
        });
      }
      return this.startMockJob("update", components);
    }
    if (components.length === 0) {
      throw Object.assign(new Error("stack is already up to date"), {
        status: 400,
      });
    }
    this.running = true;
    this.cancelled = false;
    this.ring.clear();
    this.job = {
      kind: "update",
      phase: "running",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      components,
    };
    this.broadcastState();
    void this.runUpdate(components);
    return this.getJob();
  }

  async startRollback(): Promise<StackJobPayload> {
    this.assertCanStart();
    if (stackUpdateMockEnabled()) {
      return this.startMockJob("rollback", ["images", "sparkrun"]);
    }
    const snap = await readCurrentSnapshot(this.cfg.logDir);
    if (!snap) {
      throw Object.assign(new Error("no rollback snapshot available"), {
        status: 400,
      });
    }
    this.running = true;
    this.cancelled = false;
    this.ring.clear();
    this.job = {
      kind: "rollback",
      phase: "running",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      components: snap.components,
    };
    this.broadcastState();
    void this.runRollback();
    return this.getJob();
  }

  cancel(): StackJobPayload {
    if (!this.running) {
      return this.getJob();
    }
    this.cancelled = true;
    if (this.child) {
      try {
        this.child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    }
    this.log("cancel requested");
    return this.getJob();
  }

  private startMockJob(
    kind: "update" | "rollback",
    components: StackComponentId[],
  ): StackJobPayload {
    this.running = true;
    this.cancelled = false;
    this.ring.clear();
    this.job = {
      kind,
      phase: "running",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      components,
    };
    this.broadcastState();
    void (async () => {
      this.log(`[mock] ${kind} starting…`);
      await new Promise((r) => setTimeout(r, 800));
      this.log(`[mock] ${kind} complete`);
      this.job = {
        ...this.job,
        phase: "succeeded",
        finishedAt: new Date().toISOString(),
      };
      this.running = false;
      await this.refreshStatus(true);
    })();
    return this.getJob();
  }

  private async runUpdate(components: StackComponentId[]): Promise<void> {
    try {
      await runStackUpdate({
        cfg: this.cfg,
        components,
        log: (l) => this.log(l),
        isCancelled: () => this.cancelled,
        setChild: (c) => {
          this.child = c;
        },
      });
      this.job = {
        ...this.job,
        phase: this.cancelled ? "cancelled" : "succeeded",
        finishedAt: new Date().toISOString(),
        error: this.cancelled ? "cancelled" : null,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.log(`ERROR: ${msg}`);
      this.job = {
        ...this.job,
        phase: this.cancelled ? "cancelled" : "failed",
        finishedAt: new Date().toISOString(),
        error: msg,
      };
    } finally {
      this.running = false;
      this.child = null;
      await this.refreshStatus(true);
    }
  }

  private async runRollback(): Promise<void> {
    try {
      const snap = await readCurrentSnapshot(this.cfg.logDir);
      if (!snap) throw new Error("snapshot disappeared");
      await runStackRollback({
        cfg: this.cfg,
        snap,
        log: (l) => this.log(l),
        isCancelled: () => this.cancelled,
        setChild: (c) => {
          this.child = c;
        },
      });
      this.job = {
        ...this.job,
        phase: this.cancelled ? "cancelled" : "succeeded",
        finishedAt: new Date().toISOString(),
        error: this.cancelled ? "cancelled" : null,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.log(`ERROR: ${msg}`);
      this.job = {
        ...this.job,
        phase: this.cancelled ? "cancelled" : "failed",
        finishedAt: new Date().toISOString(),
        error: msg,
      };
    } finally {
      this.running = false;
      this.child = null;
      await this.refreshStatus(true);
    }
  }
}
