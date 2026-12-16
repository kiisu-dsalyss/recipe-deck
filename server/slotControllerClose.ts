import type { RecipeLaunchKind } from "../types/index.js";
import type { SlotPhase } from "../types/index.js";

export type ChildCloseOutcome =
  | { kind: "idle" }
  | { kind: "handoff"; phase: "HEALTHY" }
  | { kind: "error"; message: string; autoRestart: boolean };

/**
 * Decide phase after the managed child exits.
 *
 * For `sparkrun-cluster`, sparkrun is a launcher: it exits 0 after
 * "Inference ready" while containers keep serving. That is a handoff, not a crash.
 * Solo runs still treat any unexpected exit as ERROR.
 */
export function outcomeForChildClose(opts: {
  intentionalStop: boolean;
  launchKind: RecipeLaunchKind;
  phase: SlotPhase;
  code: number | null;
  lastError: string | null;
  autoRestartEnabled: boolean;
}): ChildCloseOutcome {
  if (opts.intentionalStop) return { kind: "idle" };

  if (
    opts.launchKind === "sparkrun-cluster" &&
    opts.code === 0 &&
    (opts.phase === "BOOTING" || opts.phase === "HEALTHY")
  ) {
    return { kind: "handoff", phase: "HEALTHY" };
  }

  if (opts.phase === "BOOTING" || opts.phase === "HEALTHY") {
    return {
      kind: "error",
      message:
        opts.lastError ??
        (opts.code === 0
          ? "Process exited unexpectedly"
          : `Exit code ${opts.code ?? "?"}`),
      autoRestart: opts.autoRestartEnabled,
    };
  }
  return { kind: "idle" };
}
