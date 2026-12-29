import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  fastPathCandidatesForHost,
  ipv4LastOctet,
  ipv4Slash24Prefix,
  parseCx7IpsFromManifest,
} from "../server/stack/stackPeerTransfer.js";

/** RFC 5737 / documentation addresses only — never real cluster IPs. */
const MGMT_HEAD = "203.0.113.10";
const MGMT_PEER = "203.0.113.11";
const MGMT_OTHER = "203.0.113.50";
const FABRIC_A_HEAD = "192.0.2.10";
const FABRIC_A_PEER = "192.0.2.11";
const FABRIC_B_HEAD = "198.51.100.10";
const FABRIC_B_PEER = "198.51.100.11";

describe("ipv4 helpers", () => {
  it("parses last octet and /24 prefix", () => {
    assert.equal(ipv4LastOctet(MGMT_PEER), "11");
    assert.equal(ipv4Slash24Prefix(FABRIC_A_HEAD), "192.0.2");
    assert.equal(ipv4LastOctet("node-b.example"), null);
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
        - ${FABRIC_A_PEER}
        - ${FABRIC_B_PEER}
        - ${FABRIC_A_HEAD}
        - not-an-ip
`;
    assert.deepEqual(parseCx7IpsFromManifest(raw), [
      FABRIC_A_PEER,
      FABRIC_B_PEER,
      FABRIC_A_HEAD,
    ]);
  });

  it("returns [] on missing cx7", () => {
    assert.deepEqual(parseCx7IpsFromManifest("hosts:\n  - 10.0.0.1\n"), []);
  });
});

describe("fastPathCandidatesForHost", () => {
  const cx7 = [FABRIC_A_PEER, FABRIC_B_PEER, FABRIC_A_HEAD, FABRIC_B_HEAD];

  it("prefers CX7 IPs on a locally attached /24", () => {
    const got = fastPathCandidatesForHost(MGMT_PEER, cx7, [
      MGMT_HEAD,
      FABRIC_A_HEAD,
      FABRIC_B_HEAD,
    ]);
    assert.equal(got[0], FABRIC_A_PEER);
    assert.ok(got.includes(FABRIC_B_PEER));
    assert.ok(!got.includes(FABRIC_A_HEAD));
  });

  it("returns [] when no last-octet match", () => {
    assert.deepEqual(
      fastPathCandidatesForHost(MGMT_OTHER, cx7, [FABRIC_A_HEAD]),
      [],
    );
  });

  it("still lists CX7 candidates when local has no matching fabric", () => {
    const got = fastPathCandidatesForHost(MGMT_PEER, cx7, [MGMT_HEAD]);
    assert.deepEqual(got, [FABRIC_A_PEER, FABRIC_B_PEER]);
  });
});
