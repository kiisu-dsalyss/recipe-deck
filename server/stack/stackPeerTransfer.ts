import fs from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import type { AppConfig } from "../config.js";
import { localIpv4Addresses } from "../metrics/clusterHosts.js";
import { isSafeHostId } from "./stackCompare.js";
import { sshCapture } from "./stackExec.js";
import type { StackClusterPeers, StackPeerHost } from "./stackPeers.js";

export type JobLogFn = (line: string) => void;

/** Last octet of an IPv4 address, or null. */
export function ipv4LastOctet(ip: string): string | null {
  const m = /^(?:\d{1,3}\.){3}(\d{1,3})$/.exec(ip.trim());
  return m?.[1] ?? null;
}

/** /24 network prefix for an IPv4 address (`a.b.c`), or null. */
export function ipv4Slash24Prefix(ip: string): string | null {
  const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(ip.trim());
  return m?.[1] ?? null;
}

/**
 * Parse sparkrun cluster manifest `phases.cx7.extra.cx7_ips` (and similar).
 * Returns [] when missing / unreadable — callers fall back to management IPs.
 */
export function parseCx7IpsFromManifest(raw: string): string[] {
  let doc: unknown;
  try {
    doc = parseYaml(raw);
  } catch {
    return [];
  }
  if (!doc || typeof doc !== "object") return [];
  const phases = (doc as Record<string, unknown>).phases;
  if (!phases || typeof phases !== "object") return [];
  const cx7 = (phases as Record<string, unknown>).cx7;
  if (!cx7 || typeof cx7 !== "object") return [];
  const extra = (cx7 as Record<string, unknown>).extra;
  if (!extra || typeof extra !== "object") return [];
  const ips = (extra as Record<string, unknown>).cx7_ips;
  if (!Array.isArray(ips)) return [];
  const out: string[] = [];
  for (const ip of ips) {
    if (typeof ip !== "string") continue;
    const t = ip.trim();
    if (t && isSafeHostId(t) && ipv4LastOctet(t)) out.push(t);
  }
  return out;
}

export async function loadClusterCx7Ips(
  configDir: string,
  clusterName: string | undefined,
): Promise<string[]> {
  const name = clusterName?.trim();
  if (!name) return [];
  const manifestPath = path.join(configDir, "clusters", `${name}.manifest.yaml`);
  try {
    const raw = await fs.readFile(manifestPath, "utf8");
    return parseCx7IpsFromManifest(raw);
  } catch {
    return [];
  }
}

/**
 * Order high-speed candidates for a management host: prefer CX7 IPs that share
 * a /24 with a local interface (so we use the fabric this box is on), then any
 * other CX7 IP with the same last octet. Does not include the management IP.
 */
export function fastPathCandidatesForHost(
  managementHost: string,
  cx7Ips: string[],
  localAddrs: Iterable<string>,
): string[] {
  const octet = ipv4LastOctet(managementHost);
  if (!octet) return [];
  const localPrefixes = new Set<string>();
  for (const a of localAddrs) {
    const p = ipv4Slash24Prefix(a);
    if (p) localPrefixes.add(p);
  }
  const sameOctet = cx7Ips.filter((ip) => ipv4LastOctet(ip) === octet);
  const preferred = sameOctet.filter((ip) => {
    const p = ipv4Slash24Prefix(ip);
    return p != null && localPrefixes.has(p);
  });
  const rest = sameOctet.filter((ip) => !preferred.includes(ip));
  // Dedupe while preserving order
  const seen = new Set<string>();
  const out: string[] = [];
  for (const ip of [...preferred, ...rest]) {
    if (seen.has(ip) || ip === managementHost) continue;
    seen.add(ip);
    out.push(ip);
  }
  return out;
}

async function sshReachable(
  host: string,
  user: string | undefined,
  timeoutMs: number,
): Promise<boolean> {
  const r = await sshCapture(host, "true", { user, timeoutMs });
  return r.code === 0;
}

export interface PeerCopyTarget {
  /** Address passed to build-and-copy --copy-to */
  copyHost: string;
  /** Sparkrun / status management id */
  managementHost: string;
  /** How we chose copyHost */
  path: "cx7" | "mgmt";
  label: string;
}

/**
 * For each remote peer: try CX7/high-speed IPs from the sparkrun manifest when
 * SSH works; otherwise fall back to the management (cluster YAML) host.
 */
export async function resolvePeerCopyTargets(
  cfg: AppConfig,
  peers: StackClusterPeers,
  log: JobLogFn,
): Promise<PeerCopyTarget[]> {
  const remote = peers.remoteHosts.filter((h) => h.id !== "local");
  if (remote.length === 0) return [];

  const cx7Ips = await loadClusterCx7Ips(
    cfg.sparkrunConfigDir,
    peers.cluster?.name ?? cfg.sparkrunCluster,
  );
  const localAddrs = localIpv4Addresses();
  const user = peers.sshUser;
  const out: PeerCopyTarget[] = [];

  for (const h of remote) {
    const picked = await pickCopyHostForPeer(h, cx7Ips, localAddrs, user, log);
    out.push(picked);
  }
  return out;
}

async function pickCopyHostForPeer(
  peer: StackPeerHost,
  cx7Ips: string[],
  localAddrs: Set<string>,
  user: string | undefined,
  log: JobLogFn,
): Promise<PeerCopyTarget> {
  const candidates = fastPathCandidatesForHost(peer.id, cx7Ips, localAddrs);
  for (const ip of candidates) {
    log(`peer ${peer.label}: probing CX7/high-speed ${ip}…`);
    if (await sshReachable(ip, user, 4_000)) {
      log(`peer ${peer.label}: using CX7/high-speed ${ip} (mgmt ${peer.id})`);
      return {
        copyHost: ip,
        managementHost: peer.id,
        path: "cx7",
        label: peer.label,
      };
    }
    log(`peer ${peer.label}: CX7 ${ip} unreachable — trying next`);
  }
  if (candidates.length > 0) {
    log(
      `peer ${peer.label}: no CX7 path reachable — falling back to ${peer.id}`,
    );
  } else if (cx7Ips.length > 0) {
    log(
      `peer ${peer.label}: no CX7 IP matched last octet — using mgmt ${peer.id}`,
    );
  }
  return {
    copyHost: peer.id,
    managementHost: peer.id,
    path: "mgmt",
    label: peer.label,
  };
}
