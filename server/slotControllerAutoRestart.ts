import type { SlotPhase } from "../types/index.js";
import type { SlotRunOpts } from "./slotController.types.js";

/** Schedule a cooldown relaunch; mutates timer/error/phase via callbacks. */
export function scheduleAutoRestart(opts: {
  enabled: boolean;
  lastRunOpts: SlotRunOpts | null;
  cooldownMs: number;
  cancel: () => void;
  setCountdown: (atMs: number | null) => void;
  setTimer: (t: ReturnType<typeof setTimeout> | null) => void;
  setLastError: (msg: string | null) => void;
  setPhase: (p: SlotPhase) => void;
  broadcast: () => void;
  run: (runOpts: SlotRunOpts) => Promise<void>;
}): void {
  opts.cancel();
  if (!opts.enabled || !opts.lastRunOpts) return;
  opts.setCountdown(Date.now() + opts.cooldownMs);
  opts.setLastError("Process exited; auto-restarting…");
  opts.broadcast();
  opts.setTimer(
    setTimeout(() => {
      opts.setTimer(null);
      opts.setCountdown(null);
      const runOpts = opts.lastRunOpts;
      if (!runOpts || !opts.enabled) {
        opts.broadcast();
        return;
      }
      console.info(
        `[recipe-deck] auto-restarting recipe after cooldown: ${runOpts.recipeStem}`,
      );
      void opts.run(runOpts).catch((e) => {
        opts.setLastError(
          e instanceof Error ? e.message : `Auto-restart failed: ${String(e)}`,
        );
        opts.setPhase("ERROR");
        opts.broadcast();
      });
    }, opts.cooldownMs),
  );
}
