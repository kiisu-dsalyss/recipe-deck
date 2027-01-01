import fs from "node:fs/promises";
import path from "node:path";
import {
  SCRIPT_COPY_HELPER_PATHS,
  SCRIPT_SYNC_PATHS,
  UPSTREAM_GIT_REF,
} from "./stackConstants.js";
import { execCapture } from "./stackExec.js";

export type JobLogFn = (line: string) => void;

function isSafeRelPath(rel: string): boolean {
  return Boolean(rel) && !rel.includes("..") && !path.isAbsolute(rel);
}

async function pathExists(abs: string): Promise<boolean> {
  try {
    await fs.access(abs);
    return true;
  } catch {
    return false;
  }
}

async function walkFiles(root: string, rel: string): Promise<string[]> {
  if (!isSafeRelPath(rel)) return [];
  const abs = path.join(root, rel);
  let st;
  try {
    st = await fs.stat(abs);
  } catch {
    return [];
  }
  if (st.isFile()) return [rel];
  if (!st.isDirectory()) return [];
  const out: string[] = [];
  const entries = await fs.readdir(abs, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.name === "." || ent.name === "..") continue;
    const child = path.join(rel, ent.name);
    if (ent.isDirectory()) {
      out.push(...(await walkFiles(root, child)));
    } else if (ent.isFile()) {
      out.push(child);
    }
  }
  return out;
}

/** Expand sync roots to the files currently on disk (directories walked). */
export async function listLocalSyncFiles(
  sparkRoot: string,
  syncPaths: readonly string[] = SCRIPT_SYNC_PATHS,
): Promise<string[]> {
  const out: string[] = [];
  for (const rel of syncPaths) {
    out.push(...(await walkFiles(sparkRoot, rel)));
  }
  return out;
}

async function upstreamFileList(
  sparkRoot: string,
  syncPaths: readonly string[],
): Promise<string[]> {
  const r = await execCapture("git", [
    "-C",
    sparkRoot,
    "ls-tree",
    "-r",
    "--name-only",
    UPSTREAM_GIT_REF,
    "--",
    ...syncPaths,
  ]);
  if (r.code !== 0) {
    throw new Error(r.stderr.trim() || "git ls-tree failed");
  }
  return r.stdout
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => isSafeRelPath(l));
}

async function gitObjectId(
  sparkRoot: string,
  spec: string,
): Promise<string | null> {
  const r = await execCapture("git", ["-C", sparkRoot, "rev-parse", spec]);
  if (r.code !== 0) return null;
  const id = r.stdout.trim();
  return id || null;
}

async function localBlobId(sparkRoot: string, rel: string): Promise<string | null> {
  const r = await execCapture(
    "git",
    ["-C", sparkRoot, "hash-object", "--", rel],
    { cwd: sparkRoot },
  );
  if (r.code !== 0) return null;
  const id = r.stdout.trim();
  return id || null;
}

/**
 * True when any synced tooling file is missing or differs from origin/main.
 * Uses git blob ids so untracked copies still count as in sync.
 */
export async function toolingPathsOutdated(sparkRoot: string): Promise<boolean> {
  const upstream = await upstreamFileList(sparkRoot, SCRIPT_SYNC_PATHS);
  if (upstream.length === 0) return true;
  for (const rel of upstream) {
    const abs = path.join(sparkRoot, rel);
    try {
      await fs.access(abs);
    } catch {
      return true;
    }
    const local = await localBlobId(sparkRoot, rel);
    const remote = await gitObjectId(sparkRoot, `${UPSTREAM_GIT_REF}:${rel}`);
    if (!local || !remote || local !== remote) return true;
  }
  return false;
}

export async function missingCopyHelpers(sparkRoot: string): Promise<string[]> {
  const missing: string[] = [];
  for (const rel of SCRIPT_COPY_HELPER_PATHS) {
    if (!(await pathExists(path.join(sparkRoot, rel)))) missing.push(rel);
  }
  return missing;
}

export async function assertCopyHelpersPresent(sparkRoot: string): Promise<void> {
  const missing = await missingCopyHelpers(sparkRoot);
  if (missing.length === 0) return;
  throw new Error(
    `spark-vllm-docker copy helpers missing: ${missing.join(", ")}. Update scripts first.`,
  );
}

export async function checkoutToolingFromUpstream(
  sparkRoot: string,
  log: JobLogFn,
): Promise<void> {
  log(`git fetch origin main`);
  const fetch = await execCapture(
    "git",
    ["-C", sparkRoot, "fetch", "origin", "main"],
    { timeoutMs: 120_000 },
  );
  if (fetch.code !== 0) {
    throw new Error(fetch.stderr.trim() || "git fetch failed");
  }
  for (const rel of SCRIPT_SYNC_PATHS) {
    log(`checkout ${UPSTREAM_GIT_REF} -- ${rel}`);
    const r = await execCapture("git", [
      "-C",
      sparkRoot,
      "checkout",
      UPSTREAM_GIT_REF,
      "--",
      rel,
    ]);
    if (r.code !== 0) {
      throw new Error(
        `${rel}: ${r.stderr.trim() || "checkout failed"}`,
      );
    }
  }
}
