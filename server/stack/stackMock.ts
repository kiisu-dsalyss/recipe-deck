import type { StackJobPayload, StackStatusPayload } from "../../types/stack.js";
import { HUB_RUNNER_IMAGE, TRACKED_IMAGE_TAG, UPSTREAM_GIT_REF } from "./stackConstants.js";

/** Public-safe fixture hosts (RFC 5737 documentation addresses). */
const MOCK_HEAD = "203.0.113.10";
const MOCK_PEER = "203.0.113.11";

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

/**
 * Dev-only status for UI preview (`STACK_UPDATE_MOCK=1`).
 * Shows outdated badge, dual-host columns, and rollback available.
 */
export function buildMockStackStatus(
  job: StackJobPayload = idleJob(),
): StackStatusPayload {
  return {
    checkedAt: new Date().toISOString(),
    mock: true,
    anyOutdated: true,
    rollbackAvailable: true,
    snapshot: {
      createdAt: new Date(Date.now() - 3_600_000).toISOString(),
      components: ["images", "sparkrun"],
      clusterName: "example-dual",
    },
    cluster: {
      name: "example-dual",
      hostCount: 2,
      hostLabels: [".10", ".11"],
    },
    images: {
      tag: TRACKED_IMAGE_TAG,
      hubRef: HUB_RUNNER_IMAGE,
      hubDigest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      hubError: null,
      outdated: true,
      hosts: [
        {
          hostId: MOCK_HEAD,
          hostLabel: ".10",
          local: true,
          imageId: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          created: "2026-01-01T00:00:00Z",
          repoDigest: `eugr/spark-vllm@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`,
          outdated: true,
          error: null,
        },
        {
          hostId: MOCK_PEER,
          hostLabel: ".11",
          local: false,
          imageId: null,
          created: null,
          repoDigest: null,
          outdated: true,
          error: null,
        },
      ],
    },
    sparkrun: {
      latest: "0.4.2",
      latestError: null,
      outdated: true,
      hosts: [
        {
          hostId: MOCK_HEAD,
          hostLabel: ".10",
          local: true,
          version: "0.2.19",
          outdated: true,
          missing: false,
          error: null,
        },
        {
          hostId: MOCK_PEER,
          hostLabel: ".11",
          local: false,
          version: null,
          outdated: true,
          missing: true,
          error: null,
        },
      ],
    },
    scripts: {
      branch: "main",
      head: "abc1234",
      upstreamRef: UPSTREAM_GIT_REF,
      behind: 12,
      dirty: false,
      outdated: true,
      error: null,
    },
    job,
  };
}
