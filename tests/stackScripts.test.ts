import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import {
  SCRIPT_COPY_HELPER_PATHS,
  SCRIPT_SYNC_PATHS,
} from "../server/stack/stackConstants.js";
import {
  backupScriptFiles,
  restoreScriptFiles,
} from "../server/stack/stackSnapshot.js";
import {
  missingCopyHelpers,
  toolingPathsOutdated,
} from "../server/stack/stackScripts.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", args, { cwd });
}

describe("stack script sync paths", () => {
  it("includes copy helpers that build-and-copy.sh loads", () => {
    for (const rel of [
      "autodiscover.sh",
      "cluster_topology.py",
      "docker",
      "launch-cluster.sh",
      "hf-download.sh",
    ]) {
      assert.ok(
        (SCRIPT_SYNC_PATHS as readonly string[]).includes(rel),
        `missing sync path ${rel}`,
      );
    }
    for (const rel of SCRIPT_COPY_HELPER_PATHS) {
      assert.ok(rel.length > 0);
    }
  });
});

describe("stackScripts helpers", () => {
  it("reports missing copy helpers", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "rd-helpers-"));
    try {
      await fs.writeFile(path.join(root, "build-and-copy.sh"), "#!/bin/sh\n");
      const missing = await missingCopyHelpers(root);
      assert.ok(missing.includes("autodiscover.sh"));
      assert.ok(missing.includes("docker/image_identity.py"));
      assert.ok(!missing.includes("build-and-copy.sh"));
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("treats matching untracked helper files as in sync", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "rd-sync-"));
    try {
      await git(root, ["init"]);
      await git(root, ["config", "user.email", "dev@example.test"]);
      await git(root, ["config", "user.name", "Example"]);
      for (const rel of SCRIPT_SYNC_PATHS) {
        if (rel === "docker") {
          await fs.mkdir(path.join(root, "docker"), { recursive: true });
          await fs.writeFile(
            path.join(root, "docker", "image_identity.py"),
            "print(1)\n",
          );
          await fs.writeFile(
            path.join(root, "docker", "image_archive.py"),
            "print(2)\n",
          );
        } else {
          await fs.writeFile(path.join(root, rel), `${rel}\n`);
        }
      }
      await git(root, ["add", "."]);
      await git(root, ["commit", "-m", "tooling"]);
      await git(root, ["branch", "-M", "main"]);
      await git(root, ["remote", "add", "origin", root]);
      await git(root, ["fetch", "origin", "main"]);
      await fs.rm(path.join(root, "docker"), { recursive: true, force: true });
      await fs.mkdir(path.join(root, "docker"), { recursive: true });
      await fs.writeFile(
        path.join(root, "docker", "image_identity.py"),
        "print(1)\n",
      );
      await fs.writeFile(
        path.join(root, "docker", "image_archive.py"),
        "print(2)\n",
      );
      assert.equal(await toolingPathsOutdated(root), false);
      await fs.unlink(path.join(root, "docker", "image_archive.py"));
      assert.equal(await toolingPathsOutdated(root), true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe("stack snapshot directory backup", () => {
  it("backs up and restores nested docker helper files", async () => {
    const spark = await fs.mkdtemp(path.join(os.tmpdir(), "rd-spark-"));
    const logs = await fs.mkdtemp(path.join(os.tmpdir(), "rd-logs-"));
    try {
      await fs.mkdir(path.join(spark, "docker"), { recursive: true });
      await fs.writeFile(path.join(spark, "build-and-copy.sh"), "old\n");
      await fs.writeFile(
        path.join(spark, "docker", "image_identity.py"),
        "old-id\n",
      );
      const scripts = await backupScriptFiles(logs, "stamp1", spark, [
        "build-and-copy.sh",
        "docker",
      ]);
      assert.equal(scripts.length, 2);
      await fs.writeFile(path.join(spark, "build-and-copy.sh"), "new\n");
      await fs.writeFile(
        path.join(spark, "docker", "image_identity.py"),
        "new-id\n",
      );
      await fs.writeFile(
        path.join(spark, "docker", "image_archive.py"),
        "added\n",
      );
      await restoreScriptFiles(logs, spark, scripts, [
        "build-and-copy.sh",
        "docker",
      ]);
      assert.equal(
        await fs.readFile(path.join(spark, "build-and-copy.sh"), "utf8"),
        "old\n",
      );
      assert.equal(
        await fs.readFile(path.join(spark, "docker", "image_identity.py"), "utf8"),
        "old-id\n",
      );
      await assert.rejects(
        fs.access(path.join(spark, "docker", "image_archive.py")),
      );
    } finally {
      await fs.rm(spark, { recursive: true, force: true });
      await fs.rm(logs, { recursive: true, force: true });
    }
  });
});
