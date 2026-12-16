import fs from "node:fs/promises";
import path from "node:path";
import type { StackSnapshotFile, StackSnapshotSummary } from "../../types/stack.js";

const SNAP_DIR = "stack-snapshots";
const CURRENT = "current.json";
const PREVIOUS = "previous.json";

export function snapshotDir(logDir: string): string {
  return path.join(logDir, SNAP_DIR);
}

export async function ensureSnapshotDir(logDir: string): Promise<string> {
  const dir = snapshotDir(logDir);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export async function readCurrentSnapshot(
  logDir: string,
): Promise<StackSnapshotFile | null> {
  try {
    const raw = await fs.readFile(
      path.join(snapshotDir(logDir), CURRENT),
      "utf8",
    );
    const j = JSON.parse(raw) as StackSnapshotFile;
    if (j?.version !== 1 || !j.createdAt) return null;
    return j;
  } catch {
    return null;
  }
}

export function snapshotSummary(
  snap: StackSnapshotFile | null,
): StackSnapshotSummary | null {
  if (!snap) return null;
  return {
    createdAt: snap.createdAt,
    components: snap.components,
    clusterName: snap.clusterName,
  };
}

/** Rotate current → previous, write new current. */
export async function writeSnapshot(
  logDir: string,
  snap: StackSnapshotFile,
): Promise<void> {
  const dir = await ensureSnapshotDir(logDir);
  const curPath = path.join(dir, CURRENT);
  const prevPath = path.join(dir, PREVIOUS);
  try {
    await fs.rename(curPath, prevPath);
  } catch {
    /* no current yet */
  }
  await fs.writeFile(curPath, `${JSON.stringify(snap, null, 2)}\n`, "utf8");
}

export async function backupScriptFiles(
  logDir: string,
  stamp: string,
  sparkRoot: string,
  relativePaths: string[],
): Promise<StackSnapshotFile["scripts"]> {
  const dir = await ensureSnapshotDir(logDir);
  const filesDir = path.join(dir, `files-${stamp}`);
  await fs.mkdir(filesDir, { recursive: true });
  const out: StackSnapshotFile["scripts"] = [];
  for (const rel of relativePaths) {
    if (rel.includes("..") || path.isAbsolute(rel)) continue;
    const src = path.join(sparkRoot, rel);
    const destRel = rel.replace(/[\\/]/g, "__");
    const dest = path.join(filesDir, destRel);
    try {
      await fs.copyFile(src, dest);
      out.push({ relativePath: rel, backupRelativePath: path.join(`files-${stamp}`, destRel) });
    } catch {
      /* skip missing */
    }
  }
  return out;
}

export async function restoreScriptFiles(
  logDir: string,
  sparkRoot: string,
  scripts: StackSnapshotFile["scripts"],
): Promise<void> {
  const dir = snapshotDir(logDir);
  for (const s of scripts) {
    if (s.relativePath.includes("..") || s.backupRelativePath.includes("..")) {
      continue;
    }
    const src = path.join(dir, s.backupRelativePath);
    const dest = path.join(sparkRoot, s.relativePath);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(src, dest);
  }
}
