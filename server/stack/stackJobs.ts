import path from "node:path";
import type { ChildProcess } from "node:child_process";
import type { AppConfig } from "../config.js";
import { ensureDockerImageAliases } from "../dockerImageAliases.js";
import type { StackComponentId, StackSnapshotFile } from "../../types/stack.js";
import {
  isSafeImageRef,
  makeRollbackTag,
  parseSparkrunVersion,
  rollbackStamp,
} from "./stackCompare.js";
import {
  SCRIPT_SYNC_PATHS,
  TRACKED_ALIAS_TAGS,
  TRACKED_IMAGE_TAG,
  UPSTREAM_GIT_REF,
} from "./stackConstants.js";
import { execCapture, spawnLogged, sshCapture } from "./stackExec.js";
import { resolveStackPeers } from "./stackPeers.js";
import { resolvePeerCopyTargets } from "./stackPeerTransfer.js";
import {
  backupScriptFiles,
  restoreScriptFiles,
  writeSnapshot,
} from "./stackSnapshot.js";

export type JobLogFn = (line: string) => void;

export interface RunningJobHandle {
  child: ChildProcess | null;
  cancel: () => void;
}

function resolveSparkrunReal(bin: string): string {
  if (bin.endsWith("sparkrun") && !bin.endsWith(".real")) {
    return `${bin}.real`;
  }
  return bin;
}

async function dockerTag(source: string, target: string, log: JobLogFn): Promise<void> {
  if (!isSafeImageRef(source) || !isSafeImageRef(target)) {
    throw new Error("unsafe image ref");
  }
  log(`docker tag ${source} ${target}`);
  const r = await execCapture("docker", ["tag", source, target]);
  if (r.code !== 0) {
    throw new Error(r.stderr.trim() || `docker tag failed (${r.code})`);
  }
}

async function runBuildAndCopy(
  cfg: AppConfig,
  args: string[],
  log: JobLogFn,
  onChild: (c: ChildProcess | null) => void,
): Promise<void> {
  const script = path.join(cfg.sparkVllmRoot, "build-and-copy.sh");
  log(`$ ./build-and-copy.sh ${args.join(" ")}`);
  const { child, done } = spawnLogged(script, args, {
    cwd: cfg.sparkVllmRoot,
    onLine: log,
  });
  onChild(child);
  const code = await done;
  onChild(null);
  if (code !== 0) throw new Error(`build-and-copy.sh exited ${code}`);
}

async function snapshotBeforeUpdate(
  cfg: AppConfig,
  components: StackComponentId[],
  log: JobLogFn,
): Promise<StackSnapshotFile> {
  const peers = await resolveStackPeers(cfg);
  const stamp = rollbackStamp();
  const images: StackSnapshotFile["images"] = [];
  const sparkrun: StackSnapshotFile["sparkrun"] = [];
  let scripts: StackSnapshotFile["scripts"] = [];

  if (components.includes("images")) {
    const tags = [TRACKED_IMAGE_TAG, ...TRACKED_ALIAS_TAGS];
    for (const tag of tags) {
      const insp = await execCapture("docker", [
        "image",
        "inspect",
        tag,
        "--format",
        "{{.Id}}",
      ]);
      if (insp.code !== 0 || !insp.stdout.trim()) {
        log(`skip snapshot tag (missing): ${tag}`);
        continue;
      }
      const imageId = insp.stdout.trim();
      const rollbackTag = makeRollbackTag(tag, stamp);
      await dockerTag(tag, rollbackTag, log);
      images.push({ floatingTag: tag, imageId, rollbackTag });
    }
  }

  if (components.includes("sparkrun")) {
    for (const h of peers.hosts) {
      if (h.local) {
        const bin = resolveSparkrunReal(cfg.sparkrunBin);
        const r = await execCapture(bin, ["--version"], { timeoutMs: 15_000 });
        const version = parseSparkrunVersion(`${r.stdout}\n${r.stderr}`);
        sparkrun.push({
          hostId: h.id,
          version,
          wasMissing: !version,
        });
      } else {
        const cmd =
          "if [ -x \"$HOME/.local/bin/sparkrun.real\" ]; then \"$HOME/.local/bin/sparkrun.real\" --version; " +
          "elif command -v sparkrun >/dev/null 2>&1; then sparkrun --version; else echo MISSING; fi";
        const r = await sshCapture(h.id, cmd, {
          user: peers.sshUser,
          timeoutMs: 15_000,
        });
        const missing = /MISSING/.test(r.stdout);
        const version = missing
          ? null
          : parseSparkrunVersion(`${r.stdout}\n${r.stderr}`);
        sparkrun.push({ hostId: h.id, version, wasMissing: missing || !version });
      }
    }
  }

  if (components.includes("scripts")) {
    scripts = await backupScriptFiles(
      cfg.logDir,
      stamp,
      cfg.sparkVllmRoot,
      [...SCRIPT_SYNC_PATHS],
    );
    log(`backed up ${scripts.length} script file(s)`);
  }

  const snap: StackSnapshotFile = {
    version: 1,
    createdAt: new Date().toISOString(),
    clusterName: peers.cluster?.name ?? null,
    components,
    images,
    sparkrun,
    scripts,
  };
  await writeSnapshot(cfg.logDir, snap);
  log(`snapshot written (${snap.createdAt})`);
  return snap;
}

async function updateImages(
  cfg: AppConfig,
  log: JobLogFn,
  onChild: (c: ChildProcess | null) => void,
): Promise<void> {
  const peers = await resolveStackPeers(cfg);
  await runBuildAndCopy(cfg, ["-t", TRACKED_IMAGE_TAG], log, onChild);
  for (const alias of TRACKED_ALIAS_TAGS) {
    try {
      await dockerTag(TRACKED_IMAGE_TAG, alias, log);
    } catch (e) {
      log(`warn: alias ${alias}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (cfg.dockerImageAliases.length > 0) {
    await ensureDockerImageAliases(cfg.dockerImageAliases);
  }
  if (peers.remoteHosts.length > 0) {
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
}

async function updateSparkrun(
  cfg: AppConfig,
  log: JobLogFn,
  onChild: (c: ChildProcess | null) => void,
): Promise<void> {
  const peers = await resolveStackPeers(cfg);
  const bin = resolveSparkrunReal(cfg.sparkrunBin);
  log(`$ ${bin} update`);
  const { child, done } = spawnLogged(bin, ["update"], { onLine: log });
  onChild(child);
  const code = await done;
  onChild(null);
  if (code !== 0) {
    log(`warn: sparkrun update exited ${code}; trying setup update`);
    const r2 = spawnLogged(bin, ["setup", "update"], { onLine: log });
    onChild(r2.child);
    const c2 = await r2.done;
    onChild(null);
    if (c2 !== 0) throw new Error(`sparkrun update failed (${c2})`);
  }

  for (const h of peers.remoteHosts) {
    log(`sparkrun on peer ${h.label}…`);
    const remote = [
      "set -e",
      "export PATH=\"$HOME/.local/bin:$PATH\"",
      "if ! command -v uv >/dev/null 2>&1; then",
      "  curl -LsSf https://astral.sh/uv/install.sh | sh",
      "  export PATH=\"$HOME/.local/bin:$PATH\"",
      "fi",
      "if ! command -v sparkrun >/dev/null 2>&1 && [ ! -x \"$HOME/.local/bin/sparkrun\" ]; then",
      "  uv tool install sparkrun",
      "else",
      "  uv tool upgrade sparkrun || sparkrun update || sparkrun setup update || true",
      "fi",
      "(sparkrun --version || true)",
    ].join("\n");
    const r = await sshCapture(h.id, remote, {
      user: peers.sshUser,
      timeoutMs: 600_000,
    });
    if (r.stdout.trim()) log(r.stdout.trim());
    if (r.stderr.trim()) log(r.stderr.trim());
    if (r.code !== 0) {
      throw new Error(`peer sparkrun update failed on ${h.label} (${r.code})`);
    }
  }
}

async function updateScripts(
  cfg: AppConfig,
  log: JobLogFn,
): Promise<void> {
  log(`git fetch origin main`);
  const fetch = await execCapture(
    "git",
    ["-C", cfg.sparkVllmRoot, "fetch", "origin", "main"],
    { timeoutMs: 120_000 },
  );
  if (fetch.code !== 0) {
    throw new Error(fetch.stderr.trim() || "git fetch failed");
  }
  for (const rel of SCRIPT_SYNC_PATHS) {
    log(`checkout ${UPSTREAM_GIT_REF} -- ${rel}`);
    const r = await execCapture("git", [
      "-C",
      cfg.sparkVllmRoot,
      "checkout",
      UPSTREAM_GIT_REF,
      "--",
      rel,
    ]);
    if (r.code !== 0) {
      log(`warn: ${rel}: ${r.stderr.trim() || "checkout failed"}`);
    }
  }
}

export async function runStackUpdate(opts: {
  cfg: AppConfig;
  components: StackComponentId[];
  log: JobLogFn;
  isCancelled: () => boolean;
  setChild: (c: ChildProcess | null) => void;
}): Promise<void> {
  const { cfg, components, log, isCancelled, setChild } = opts;
  if (components.length === 0) {
    log("nothing to update");
    return;
  }
  await snapshotBeforeUpdate(cfg, components, log);
  if (isCancelled()) throw new Error("cancelled");

  if (components.includes("images")) {
    log("=== images ===");
    await updateImages(cfg, log, setChild);
    if (isCancelled()) throw new Error("cancelled");
  }
  if (components.includes("sparkrun")) {
    log("=== sparkrun ===");
    await updateSparkrun(cfg, log, setChild);
    if (isCancelled()) throw new Error("cancelled");
  }
  if (components.includes("scripts")) {
    log("=== scripts ===");
    await updateScripts(cfg, log);
  }
  log("update complete");
}

export async function runStackRollback(opts: {
  cfg: AppConfig;
  snap: StackSnapshotFile;
  log: JobLogFn;
  isCancelled: () => boolean;
  setChild: (c: ChildProcess | null) => void;
}): Promise<void> {
  const { cfg, snap, log, isCancelled, setChild } = opts;
  const peers = await resolveStackPeers(cfg);

  if (snap.images.length > 0) {
    log("=== rollback images ===");
    for (const im of snap.images) {
      await dockerTag(im.rollbackTag, im.floatingTag, log);
    }
    if (cfg.dockerImageAliases.length > 0) {
      await ensureDockerImageAliases(cfg.dockerImageAliases);
    }
    if (peers.remoteHosts.length > 0) {
      const hosts = peers.remoteHosts.map((h) => h.id).join(",");
      const args = [
        "-t",
        TRACKED_IMAGE_TAG,
        "--no-build",
        "--copy-to",
        hosts,
        "--copy-parallel",
      ];
      if (peers.sshUser) args.push("-u", peers.sshUser);
      await runBuildAndCopy(cfg, args, log, setChild);
    }
    if (isCancelled()) throw new Error("cancelled");
  }

  if (snap.sparkrun.length > 0) {
    log("=== rollback sparkrun ===");
    for (const row of snap.sparkrun) {
      if (row.wasMissing || !row.version) {
        log(`skip sparkrun pin on ${row.hostId} (was missing / unknown)`);
        continue;
      }
      const host = peers.hosts.find((h) => h.id === row.hostId);
      if (!host || host.local) {
        log(`uv tool install sparkrun==${row.version}`);
        const r = spawnLogged(
          "uv",
          ["tool", "install", `sparkrun==${row.version}`, "--force"],
          { onLine: log },
        );
        setChild(r.child);
        const code = await r.done;
        setChild(null);
        if (code !== 0) {
          throw new Error(`sparkrun pin failed (${code})`);
        }
      } else {
        if (!/^[0-9A-Za-z._+-]+$/.test(row.version)) {
          throw new Error("unsafe sparkrun version in snapshot");
        }
        log(`pin sparkrun==${row.version} on ${host.label}`);
        const remoteSafe = [
          "set -e",
          "export PATH=\"$HOME/.local/bin:$PATH\"",
          "command -v uv >/dev/null 2>&1 || (curl -LsSf https://astral.sh/uv/install.sh | sh)",
          "export PATH=\"$HOME/.local/bin:$PATH\"",
          `uv tool install sparkrun==${row.version} --force`,
        ].join("\n");
        const rr = await sshCapture(host.id, remoteSafe, {
          user: peers.sshUser,
          timeoutMs: 600_000,
        });
        if (rr.stdout.trim()) log(rr.stdout.trim());
        if (rr.code !== 0) {
          throw new Error(`peer sparkrun pin failed on ${host.label}`);
        }
      }
    }
    if (isCancelled()) throw new Error("cancelled");
  }

  if (snap.scripts.length > 0) {
    log("=== rollback scripts ===");
    await restoreScriptFiles(cfg.logDir, cfg.sparkVllmRoot, snap.scripts);
  }
  log("rollback complete");
}
