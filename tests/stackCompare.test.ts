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
});
