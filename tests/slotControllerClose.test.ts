import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { outcomeForChildClose } from "../server/slotControllerClose.js";

describe("outcomeForChildClose", () => {
  it("marks intentional stop as idle", () => {
    const o = outcomeForChildClose({
      intentionalStop: true,
      launchKind: "sparkrun-cluster",
      phase: "HEALTHY",
      code: 0,
      lastError: null,
      autoRestartEnabled: true,
    });
    assert.deepEqual(o, { kind: "idle" });
  });

  it("treats sparkrun-cluster exit 0 as HEALTHY handoff from BOOTING", () => {
    const o = outcomeForChildClose({
      intentionalStop: false,
      launchKind: "sparkrun-cluster",
      phase: "BOOTING",
      code: 0,
      lastError: null,
      autoRestartEnabled: true,
    });
    assert.deepEqual(o, { kind: "handoff", phase: "HEALTHY" });
  });

  it("treats sparkrun-cluster exit 0 as HEALTHY handoff from HEALTHY", () => {
    const o = outcomeForChildClose({
      intentionalStop: false,
      launchKind: "sparkrun-cluster",
      phase: "HEALTHY",
      code: 0,
      lastError: null,
      autoRestartEnabled: true,
    });
    assert.deepEqual(o, { kind: "handoff", phase: "HEALTHY" });
  });

  it("still errors sparkrun-cluster on non-zero exit", () => {
    const o = outcomeForChildClose({
      intentionalStop: false,
      launchKind: "sparkrun-cluster",
      phase: "BOOTING",
      code: 1,
      lastError: null,
      autoRestartEnabled: true,
    });
    assert.deepEqual(o, {
      kind: "error",
      message: "Exit code 1",
      autoRestart: true,
    });
  });

  it("errors solo exit 0 as unexpected (server is the child)", () => {
    const o = outcomeForChildClose({
      intentionalStop: false,
      launchKind: "solo",
      phase: "HEALTHY",
      code: 0,
      lastError: null,
      autoRestartEnabled: false,
    });
    assert.deepEqual(o, {
      kind: "error",
      message: "Process exited unexpectedly",
      autoRestart: false,
    });
  });
});
