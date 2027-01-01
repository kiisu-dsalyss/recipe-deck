/** Components Recipe Deck can refresh / restore on the inference host(s). */
export type StackComponentId = "images" | "sparkrun" | "scripts";

export type StackJobKind = "update" | "rollback";

export type StackJobPhase =
  | "idle"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled";

/** One host's view of a Docker image floating tag. */
export interface StackHostImageStatus {
  hostId: string;
  hostLabel: string;
  local: boolean;
  /** Present when the image exists on this host. */
  imageId: string | null;
  created: string | null;
  /** Repo digest when available (e.g. registry@sha256:…). */
  repoDigest: string | null;
  /** Missing, or digest/id differs from Hub target. */
  outdated: boolean;
  error?: string | null;
}

export interface StackImagesStatus {
  /** Floating tag we track (e.g. vllm-node-tf5). */
  tag: string;
  /** Hub reference compared against (e.g. eugr/spark-vllm:latest). */
  hubRef: string;
  /** linux/arm64 (or host arch) manifest digest from the registry, when known. */
  hubDigest: string | null;
  hubError?: string | null;
  hosts: StackHostImageStatus[];
  outdated: boolean;
}

export interface StackHostSparkrunStatus {
  hostId: string;
  hostLabel: string;
  local: boolean;
  version: string | null;
  outdated: boolean;
  missing: boolean;
  error?: string | null;
}

export interface StackSparkrunStatus {
  latest: string | null;
  latestError?: string | null;
  hosts: StackHostSparkrunStatus[];
  outdated: boolean;
}

export interface StackScriptsStatus {
  branch: string | null;
  head: string | null;
  upstreamRef: string;
  /** Commits on upstream not in HEAD (null if unknown). */
  behind: number | null;
  dirty: boolean;
  outdated: boolean;
  error?: string | null;
}

export interface StackClusterSummary {
  name: string | null;
  hostCount: number;
  /** Short labels only (derived via hostLabel). */
  hostLabels: string[];
}

export interface StackSnapshotSummary {
  createdAt: string;
  components: StackComponentId[];
  clusterName: string | null;
}

export interface StackStatusPayload {
  checkedAt: string;
  mock: boolean;
  anyOutdated: boolean;
  rollbackAvailable: boolean;
  snapshot: StackSnapshotSummary | null;
  cluster: StackClusterSummary;
  images: StackImagesStatus;
  sparkrun: StackSparkrunStatus;
  scripts: StackScriptsStatus;
  job: StackJobPayload;
}

export interface StackJobPayload {
  kind: StackJobKind | null;
  phase: StackJobPhase;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  components: StackComponentId[];
}

export interface StackUpdateBody {
  components?: StackComponentId[];
  /** When true, also refresh tooling scripts from origin/main (default false). */
  includeScripts?: boolean;
}

/** Persisted under LOG_DIR/stack-snapshots/ — runtime only, never committed. */
export interface StackSnapshotFile {
  version: 1;
  createdAt: string;
  clusterName: string | null;
  components: StackComponentId[];
  images: {
    floatingTag: string;
    imageId: string;
    rollbackTag: string;
  }[];
  sparkrun: {
    hostId: string;
    version: string | null;
    wasMissing: boolean;
  }[];
  scripts: {
    relativePath: string;
    /** Relative path under the snapshot files/ directory. */
    backupRelativePath: string;
  }[];
  /** Sync roots used for this snapshot; omitted on older snapshots. */
  scriptPaths?: string[];
}
