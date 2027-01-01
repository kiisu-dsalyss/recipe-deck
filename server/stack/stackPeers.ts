import type { AppConfig } from "../config.js";
import {
  hostLabel,
  isLocalHost,
  loadClusterHosts,
  localIpv4Addresses,
  type ClusterInfo,
} from "../metrics/clusterHosts.js";
import { isSafeHostId } from "./stackCompare.js";

export interface StackPeerHost {
  id: string;
  label: string;
  local: boolean;
}

export interface StackClusterPeers {
  cluster: ClusterInfo | null;
  hosts: StackPeerHost[];
  /** Non-local hosts only (for --copy-to / SSH). */
  remoteHosts: StackPeerHost[];
  sshUser: string | undefined;
}

/** Resolve cluster members from sparkrun config (no hardcoded hosts). */
export async function resolveStackPeers(
  cfg: AppConfig,
): Promise<StackClusterPeers> {
  const cluster = await loadClusterHosts(
    cfg.sparkrunConfigDir,
    cfg.sparkrunCluster,
  );
  const localAddrs = localIpv4Addresses();
  const hosts: StackPeerHost[] = [];
  if (cluster) {
    for (const id of cluster.hosts) {
      if (!isSafeHostId(id)) continue;
      const local = isLocalHost(id, localAddrs);
      hosts.push({ id, label: hostLabel(id), local });
    }
  }
  if (hosts.length === 0) {
    hosts.push({ id: "local", label: "local", local: true });
  }
  const remoteHosts = hosts.filter((h) => !h.local);
  const sshUser = cfg.clusterMetricsSshUser ?? cluster?.user;
  return { cluster, hosts, remoteHosts, sshUser };
}
