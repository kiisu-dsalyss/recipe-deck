import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  imageIsOutdated,
  isSafeHostId,
  makeRollbackTag,
  normalizeDigest,
  parseSparkrunVersion,
  sparkrunIsOutdated,
} from "../server/stack/stackCompare.js";
import { parseHubImageDigest } from "../server/stack/stackExec.js";

describe("stackCompare", () => {
  it("normalizes digests", () => {
    assert.equal(
      normalizeDigest("eugr/spark-vllm@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
      "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
    assert.equal(
      normalizeDigest("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"),
      "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
  });

  it("flags missing or mismatched images", () => {
    assert.equal(
      imageIsOutdated({
        localMissing: true,
        localRepoDigest: null,
        hubDigest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      }),
      true,
    );
    assert.equal(
      imageIsOutdated({
        localMissing: false,
        localRepoDigest:
          "eugr/spark-vllm@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        hubDigest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      }),
      true,
    );
    assert.equal(
      imageIsOutdated({
        localMissing: false,
        localRepoDigest:
          "eugr/spark-vllm@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        hubDigest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      }),
      false,
    );
    // Present after docker load with no RepoDigest — not a false outdated.
    assert.equal(
      imageIsOutdated({
        localMissing: false,
        localRepoDigest: null,
        hubDigest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      }),
      false,
    );
    // Peer after docker load: compare image id to the head host.
    assert.equal(
      imageIsOutdated({
        localMissing: false,
        localRepoDigest: null,
        hubDigest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        localImageId:
          "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        referenceImageId:
          "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      }),
      true,
    );
    assert.equal(
      imageIsOutdated({
        localMissing: false,
        localRepoDigest: null,
        hubDigest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        localImageId:
          "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        referenceImageId:
          "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      }),
      false,
    );
  });

  it("parses sparkrun versions and compares", () => {
    assert.equal(parseSparkrunVersion("sparkrun, version 0.2.19"), "0.2.19");
    assert.equal(sparkrunIsOutdated("0.2.19", "0.4.2"), true);
    assert.equal(sparkrunIsOutdated("0.4.2", "0.4.2"), false);
    assert.equal(sparkrunIsOutdated(null, "0.4.2"), true);
  });

  it("validates host ids and rollback tags", () => {
    assert.equal(isSafeHostId("203.0.113.10"), true);
    assert.equal(isSafeHostId("node-a.example"), true);
    assert.equal(isSafeHostId("bad host"), false);
    assert.equal(
      makeRollbackTag("vllm-node-tf5", "20260101T000000Z"),
      "vllm-node-tf5:rd-rollback-20260101T000000Z",
    );
  });

  it("parses Hub index digest and skips attestation manifests", () => {
    const sample = `
Name:      docker.io/eugr/spark-vllm:latest
MediaType: application/vnd.oci.image.index.v1+json
Digest:    sha256:6c3041bc6c481441a8a146b4a66d0492a66759243669405458a291298935ae7e

Manifests:
  Name:        docker.io/eugr/spark-vllm:latest@sha256:5c84b9bf8853262e0e5238f760a54c99aa8da36ec2819179c24b76ba408f7c78
  MediaType:   application/vnd.oci.image.manifest.v1+json
  Platform:    linux/arm64

  Name:        docker.io/eugr/spark-vllm:latest@sha256:6616c6af915af109a06d31fcb4624e6c8445af595b96d6fe660d9b3b09ec8801
  MediaType:   application/vnd.oci.image.manifest.v1+json
  Platform:    unknown/unknown
`;
    assert.equal(
      parseHubImageDigest(sample),
      "sha256:6c3041bc6c481441a8a146b4a66d0492a66759243669405458a291298935ae7e",
    );
  });
});
