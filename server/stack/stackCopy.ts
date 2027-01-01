import type { ChildProcess } from "node:child_process";
import type { AppConfig } from "../config.js";
import { TRACKED_IMAGE_TAG } from "./stackConstants.js";
import type { StackClusterPeers } from "./stackPeers.js";
import { resolvePeerCopyTargets } from "./stackPeerTransfer.js";

export type JobLogFn = (line: string) => void;

export async function copyTrackedImageToPeers(opts: {
  cfg: AppConfig;
  peers: StackClusterPeers;
  log: JobLogFn;
  onChild: (c: ChildProcess | null) => void;
  runBuildAndCopy: (
    cfg: AppConfig,
    args: string[],
    log: JobLogFn,
    onChild: (c: ChildProcess | null) => void,
  ) => Promise<void>;
}): Promise<void> {
  const { cfg, peers, log, onChild, runBuildAndCopy } = opts;
  if (peers.remoteHosts.length === 0) return;
  const targets = await resolvePeerCopyTargets(cfg, peers, log);
  if (targets.length === 0) return;
  const hosts = targets.map((t) => t.copyHost).join(",");
  for (const t of targets) {
    log(
      `copy-to ${t.copyHost} (${t.path}${t.path === "cx7" ? ` via mgmt ${t.managementHost}` : ""})`,
    );
  }
  const args = [
    "-t",
    TRACKED_IMAGE_TAG,
    "--no-build",
    "--copy-to",
    hosts,
    "--copy-parallel",
  ];
  if (peers.sshUser) {
    args.push("-u", peers.sshUser);
  }
  await runBuildAndCopy(cfg, args, log, onChild);
}
