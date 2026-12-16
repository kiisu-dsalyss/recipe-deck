import type { AppConfig } from "../config.js";
import type {
  StackImagesStatus,
  StackJobPayload,
  StackScriptsStatus,
  StackSparkrunStatus,
  StackStatusPayload,
} from "../../types/stack.js";
import {
  imageIsOutdated,
  parseSparkrunVersion,
  sparkrunIsOutdated,
} from "./stackCompare.js";
import {
  HUB_RUNNER_IMAGE,
  PYPI_SPARKRUN,
  SCRIPT_SYNC_PATHS,
  TRACKED_IMAGE_TAG,
  UPSTREAM_GIT_REF,
  stackUpdateMockEnabled,
} from "./stackConstants.js";
import {
  dockerInspectImage,
  execCapture,
  fetchPypiLatestVersion,
  hubArm64Digest,
  sshCapture,
} from "./stackExec.js";
import { resolveStackPeers, type StackPeerHost } from "./stackPeers.js";
import { readCurrentSnapshot, snapshotSummary } from "./stackSnapshot.js";
import { buildMockStackStatus } from "./stackMock.js";

async function probeLocalSparkrun(bin: string): Promise<{
  version: string | null;
  missing: boolean;
  error?: string;
}> {
  // Prefer .real sibling when SPARKRUN_BIN is a wrapper path.
  const candidates = [bin];
  if (bin.endsWith("sparkrun") && !bin.endsWith("sparkrun.real")) {
    candidates.unshift(`${bin}.real`);
  }
  for (const c of candidates) {
    const r = await execCapture(c, ["--version"], { timeoutMs: 15_000 });
    if (r.code === 0 || r.stdout || r.stderr) {
      const version = parseSparkrunVersion(`${r.stdout}\n${r.stderr}`);
      if (version) return { version, missing: false };
    }
  }
  return { version: null, missing: true, error: "sparkrun --version failed" };
}

async function probeRemoteSparkrun(
  host: StackPeerHost,
  sshUser: string | undefined,
  timeoutMs: number,
): Promise<{ version: string | null; missing: boolean; error?: string }> {
  const cmd =
    "if [ -x \"$HOME/.local/bin/sparkrun.real\" ]; then \"$HOME/.local/bin/sparkrun.real\" --version; " +
    "elif [ -x \"$HOME/.local/bin/sparkrun\" ]; then \"$HOME/.local/bin/sparkrun\" --version; " +
    "elif command -v sparkrun >/dev/null 2>&1; then sparkrun --version; " +
    "else echo MISSING; exit 2; fi";
  const r = await sshCapture(host.id, cmd, { user: sshUser, timeoutMs });
  if (/MISSING/.test(r.stdout) || r.code === 2) {
    return { version: null, missing: true };
  }
  if (r.code !== 0 && !r.stdout) {
    return {
      version: null,
      missing: true,
      error: r.stderr.trim() || "ssh sparkrun probe failed",
    };
  }
  const version = parseSparkrunVersion(`${r.stdout}\n${r.stderr}`);
  return { version, missing: !version, error: version ? undefined : "parse failed" };
}

async function probeRemoteImage(
  host: StackPeerHost,
  tag: string,
  sshUser: string | undefined,
  timeoutMs: number,
): Promise<{
  id: string | null;
  created: string | null;
  repoDigest: string | null;
  missing: boolean;
  error?: string;
}> {
  const cmd = `docker image inspect ${JSON.stringify(tag)} --format '{{json .}}' 2>/dev/null || echo NOIMAGE`;
  const r = await sshCapture(host.id, cmd, { user: sshUser, timeoutMs });
  if (/NOIMAGE/.test(r.stdout) || r.code !== 0) {
    return { id: null, created: null, repoDigest: null, missing: true };
  }
  try {
    const j = JSON.parse(r.stdout.trim()) as {
      Id?: string;
      Created?: string;
      RepoDigests?: string[];
    };
    return {
      id: j.Id ?? null,
      created: j.Created ?? null,
      repoDigest: j.RepoDigests?.[0] ?? null,
      missing: false,
    };
  } catch {
    return {
      id: null,
      created: null,
      repoDigest: null,
      missing: true,
      error: "remote inspect parse failed",
    };
  }
}

async function probeScripts(sparkRoot: string): Promise<StackScriptsStatus> {
  const base = {
    branch: null as string | null,
    head: null as string | null,
    upstreamRef: UPSTREAM_GIT_REF,
    behind: null as number | null,
    dirty: false,
    outdated: false,
    error: undefined as string | undefined,
  };
  const head = await execCapture("git", ["-C", sparkRoot, "rev-parse", "--short", "HEAD"]);
  if (head.code !== 0) {
    return { ...base, error: "not a git checkout" };
  }
  base.head = head.stdout.trim() || null;
  const branch = await execCapture("git", [
    "-C",
    sparkRoot,
    "rev-parse",
    "--abbrev-ref",
    "HEAD",
  ]);
  base.branch = branch.stdout.trim() || null;
  const dirty = await execCapture("git", [
    "-C",
    sparkRoot,
    "status",
    "--porcelain",
  ]);
  base.dirty = dirty.stdout.trim().length > 0;

  // Throttled fetch — best effort; ignore failure for status.
  await execCapture("git", ["-C", sparkRoot, "fetch", "origin", "main", "--quiet"], {
    timeoutMs: 60_000,
  });
  const counts = await execCapture("git", [
    "-C",
    sparkRoot,
    "rev-list",
    "--left-right",
    "--count",
    `HEAD...${UPSTREAM_GIT_REF}`,
  ]);
  if (counts.code === 0) {
    const parts = counts.stdout.trim().split(/\s+/);
    const behind = Number.parseInt(parts[1] ?? "", 10);
    if (Number.isFinite(behind)) {
      base.behind = behind;
    }
  }
  // Outdated only when synced tooling files differ from upstream — not when the
  // whole custom branch is merely "behind" origin/main.
  const fileDiff = await execCapture("git", [
    "-C",
    sparkRoot,
    "diff",
    "--quiet",
    UPSTREAM_GIT_REF,
    "--",
    ...SCRIPT_SYNC_PATHS,
  ]);
  // git diff --quiet: 0 same, 1 different, other = error (treat as not outdated)
  base.outdated = fileDiff.code === 1;
  return base;
}

function idleJob(): StackJobPayload {
  return {
    kind: null,
    phase: "idle",
    startedAt: null,
    finishedAt: null,
    error: null,
    components: [],
  };
}

export async function collectStackStatus(
  cfg: AppConfig,
  job: StackJobPayload = idleJob(),
): Promise<StackStatusPayload> {
  if (stackUpdateMockEnabled()) {
    return buildMockStackStatus(job);
  }

  const peers = await resolveStackPeers(cfg);
  const sshTimeout = Math.max(cfg.clusterMetricsSshTimeoutMs, 8_000);

  const [hub, pypi, localImg, localSr, scripts] = await Promise.all([
    hubArm64Digest(HUB_RUNNER_IMAGE),
    fetchPypiLatestVersion(PYPI_SPARKRUN),
    dockerInspectImage(TRACKED_IMAGE_TAG),
    probeLocalSparkrun(cfg.sparkrunBin),
    probeScripts(cfg.sparkVllmRoot),
  ]);

  const imageHosts = [];
  for (const h of peers.hosts) {
    if (h.local) {
      const outdated = imageIsOutdated({
        localMissing: localImg.missing,
        localRepoDigest: localImg.repoDigest,
        hubDigest: hub.digest,
      });
      imageHosts.push({
        hostId: h.id,
        hostLabel: h.label,
        local: true,
        imageId: localImg.id,
        created: localImg.created,
        repoDigest: localImg.repoDigest,
        outdated,
        error: localImg.error ?? null,
      });
    } else {
      const rem = await probeRemoteImage(h, TRACKED_IMAGE_TAG, peers.sshUser, sshTimeout);
      const outdated = imageIsOutdated({
        localMissing: rem.missing,
        localRepoDigest: rem.repoDigest,
        hubDigest: hub.digest,
      });
      imageHosts.push({
        hostId: h.id,
        hostLabel: h.label,
        local: false,
        imageId: rem.id,
        created: rem.created,
        repoDigest: rem.repoDigest,
        outdated,
        error: rem.error ?? null,
      });
    }
  }

  const images: StackImagesStatus = {
    tag: TRACKED_IMAGE_TAG,
    hubRef: HUB_RUNNER_IMAGE,
    hubDigest: hub.digest,
    hubError: hub.error ?? null,
    hosts: imageHosts,
    outdated: imageHosts.some((h) => h.outdated),
  };

  const srHosts = [];
  for (const h of peers.hosts) {
    if (h.local) {
      const outdated = sparkrunIsOutdated(localSr.version, pypi.version);
      srHosts.push({
        hostId: h.id,
        hostLabel: h.label,
        local: true,
        version: localSr.version,
        outdated: localSr.missing || outdated,
        missing: localSr.missing,
        error: localSr.error ?? null,
      });
    } else {
      const rem = await probeRemoteSparkrun(h, peers.sshUser, sshTimeout);
      const outdated = sparkrunIsOutdated(rem.version, pypi.version);
      srHosts.push({
        hostId: h.id,
        hostLabel: h.label,
        local: false,
        version: rem.version,
        outdated: rem.missing || outdated,
        missing: rem.missing,
        error: rem.error ?? null,
      });
    }
  }

  const sparkrun: StackSparkrunStatus = {
    latest: pypi.version,
    latestError: pypi.error ?? null,
    hosts: srHosts,
    outdated: srHosts.some((h) => h.outdated),
  };

  const snap = await readCurrentSnapshot(cfg.logDir);
  const anyOutdated =
    images.outdated || sparkrun.outdated || scripts.outdated;

  return {
    checkedAt: new Date().toISOString(),
    mock: false,
    anyOutdated,
    rollbackAvailable: snap != null,
    snapshot: snapshotSummary(snap),
    cluster: {
      name: peers.cluster?.name ?? null,
      hostCount: peers.hosts.length,
      hostLabels: peers.hosts.map((h) => h.label),
    },
    images,
    sparkrun,
    scripts,
    job,
  };
}
