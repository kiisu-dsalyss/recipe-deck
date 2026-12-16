/** Floating tags Recipe Deck refreshes together (house recipes use tf5). */
export const TRACKED_IMAGE_TAG = "vllm-node-tf5";

/** Extra local aliases retagged after pull / rollback. */
export const TRACKED_ALIAS_TAGS = ["vllm-node", "vllm-sidekick"] as const;

/** Registry image compared for freshness. */
export const HUB_RUNNER_IMAGE = "eugr/spark-vllm:latest";

/** Tooling files optionally synced from origin/main (never recipes/). */
export const SCRIPT_SYNC_PATHS = [
  "build-and-copy.sh",
  "run-recipe.py",
  "run-recipe.sh",
  "Dockerfile",
  "Dockerfile.mxfp4",
] as const;

export const PYPI_SPARKRUN = "sparkrun";

export const UPSTREAM_GIT_REF = "origin/main";

export function stackUpdateMockEnabled(): boolean {
  const v = process.env.STACK_UPDATE_MOCK?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}
