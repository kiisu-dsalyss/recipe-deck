/** Floating tags Recipe Deck refreshes together (house recipes use tf5). */
export const TRACKED_IMAGE_TAG = "vllm-node-tf5";

/** Extra local aliases retagged after pull / rollback. */
export const TRACKED_ALIAS_TAGS = ["vllm-node", "vllm-sidekick"] as const;

/** Registry image compared for freshness. */
export const HUB_RUNNER_IMAGE = "eugr/spark-vllm:latest";

/**
 * Tooling synced from origin/main (never recipes/).
 * Includes helpers that build-and-copy.sh / run-recipe.py load at runtime.
 */
export const SCRIPT_SYNC_PATHS = [
  "build-and-copy.sh",
  "run-recipe.py",
  "run-recipe.sh",
  "launch-cluster.sh",
  "hf-download.sh",
  "Dockerfile",
  "Dockerfile.mxfp4",
  "autodiscover.sh",
  "cluster_topology.py",
  "docker",
] as const;

/** Files the image copy path must have on disk before build-and-copy.sh runs. */
export const SCRIPT_COPY_HELPER_PATHS = [
  "build-and-copy.sh",
  "autodiscover.sh",
  "cluster_topology.py",
  "docker/image_identity.py",
  "docker/image_archive.py",
] as const;

export const PYPI_SPARKRUN = "sparkrun";

export const UPSTREAM_GIT_REF = "origin/main";

export function stackUpdateMockEnabled(): boolean {
  const v = process.env.STACK_UPDATE_MOCK?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}
