import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  fastPathCandidatesForHost,
  ipv4LastOctet,
  ipv4Slash24Prefix,
  parseCx7IpsFromManifest,
} from "../server/stack/stackPeerTransfer.js";

describe("ipv4 helpers", () => {
  it("parses last octet and /24 prefix", () => {
    assert.equal(ipv4LastOctet("192.168.68.100"), "100");
    assert.equal(ipv4Slash24Prefix("192.168.0.80"), "192.168.0");
    assert.equal(ipv4LastOctet("gx10-1"), null);
  });
});

describe("parseCx7IpsFromManifest", () => {
  it("reads phases.cx7.extra.cx7_ips", () => {
    const raw = `
phases:
  cx7:
    applied: true
    extra:
      cx7_ips:
        - 192.168.0.100
        - 192.168.1.100
        - 192.168.0.80
        - not-an-ip
`;
    assert.deepEqual(parseCx7IpsFromManifest(raw), [
      "192.168.0.100",
      "192.168.1.100",
      "192.168.0.80",
    ]);
  });

  it("returns [] on missing cx7", () => {
    assert.deepEqual(parseCx7IpsFromManifest("hosts:\n  - 10.0.0.1\n"), []);
  });
});

describe("fastPathCandidatesForHost", () => {
  const cx7 = [
    "192.168.0.100",
    "192.168.1.100",
    "192.168.0.80",
    "192.168.1.80",
  ];

  it("prefers CX7 IPs on a locally attached /24", () => {
    const got = fastPathCandidatesForHost("192.168.68.100", cx7, [
      "192.168.68.80",
      "192.168.0.80",
      "192.168.1.80",
    ]);
    assert.equal(got[0], "192.168.0.100");
    assert.ok(got.includes("192.168.1.100"));
    assert.ok(!got.includes("192.168.0.80"));
  });

  it("returns [] when no last-octet match", () => {
    assert.deepEqual(
      fastPathCandidatesForHost("192.168.68.50", cx7, ["192.168.0.80"]),
      [],
    );
  });

  it("still lists CX7 candidates when local has no matching fabric", () => {
    const got = fastPathCandidatesForHost("192.168.68.100", cx7, [
      "192.168.68.80",
    ]);
    assert.deepEqual(got, ["192.168.0.100", "192.168.1.100"]);
  });
});
