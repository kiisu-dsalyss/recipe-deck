/** Normalize a digest string to bare sha256:… form when possible. */
export function normalizeDigest(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  const t = raw.trim();
  const at = t.lastIndexOf("@");
  const dig = at >= 0 ? t.slice(at + 1) : t;
  if (/^sha256:[a-f0-9]{64}$/i.test(dig)) return dig.toLowerCase();
  if (/^[a-f0-9]{64}$/i.test(dig)) return `sha256:${dig.toLowerCase()}`;
  return dig.toLowerCase();
}

/**
 * True when local image should be treated as outdated vs Hub.
 * Missing local image is outdated. Prefer digest compare.
 * After docker load a peer often has no RepoDigest — then compare image ids
 * to the head host so a stale peer is not reported current.
 */
export function imageIsOutdated(opts: {
  localMissing: boolean;
  localRepoDigest: string | null;
  hubDigest: string | null;
  localImageId?: string | null;
  referenceImageId?: string | null;
}): boolean {
  if (opts.localMissing) return true;
  const local = normalizeDigest(opts.localRepoDigest);
  const hub = normalizeDigest(opts.hubDigest);
  if (local && hub) return local !== hub;
  const localId = normalizeImageId(opts.localImageId);
  const refId = normalizeImageId(opts.referenceImageId);
  if (localId && refId) return localId !== refId;
  // Hub unknown, or local image present without a RepoDigest and no peer id
  // to compare → do not false-alarm "outdated".
  return false;
}

function normalizeImageId(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  return normalizeDigest(raw) ?? raw.trim().toLowerCase();
}

/** Parse `sparkrun, version X` / `sparkrun version X` style CLI output. */
export function parseSparkrunVersion(stdout: string): string | null {
  const m =
    stdout.match(/sparkrun,?\s+version\s+(\S+)/i) ??
    stdout.match(/version\s+(\S+)/i);
  if (!m?.[1]) return null;
  return m[1].replace(/,+$/, "").trim() || null;
}

/**
 * Semver-ish compare: returns true when `current` is behind `latest`.
 * Falls back to string inequality when parse fails. Missing current → outdated.
 */
export function sparkrunIsOutdated(
  current: string | null,
  latest: string | null,
): boolean {
  if (!current) return true;
  if (!latest) return false;
  if (current === latest) return false;
  const a = parseLooseSemver(current);
  const b = parseLooseSemver(latest);
  if (a && b) {
    for (let i = 0; i < 3; i++) {
      const av = a[i] ?? 0;
      const bv = b[i] ?? 0;
      if (av < bv) return true;
      if (av > bv) return false;
    }
    return false;
  }
  return current !== latest;
}

function parseLooseSemver(v: string): [number, number, number] | null {
  const core = v.replace(/^v/i, "").split(/[+.-]/)[0] ?? "";
  const parts = core.split(".");
  if (parts.length < 2) return null;
  const nums = parts.slice(0, 3).map((p) => Number.parseInt(p, 10));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0];
}

/** Safe docker image ref / tag for argv (no shell). */
export function isSafeImageRef(s: string): boolean {
  return s.length > 0 && s.length <= 256 && /^[a-zA-Z0-9._/@:-]+$/.test(s);
}

/** Host id from cluster YAML — IPv4 or hostname. */
export function isSafeHostId(s: string): boolean {
  if (!s || s.length > 253) return false;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s)) return true;
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(s);
}

/** UTC stamp for rd-rollback-* tags. */
export function rollbackStamp(d = new Date()): string {
  return d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

export function makeRollbackTag(floatingTag: string, stamp: string): string {
  const base = floatingTag.includes(":")
    ? floatingTag
    : `${floatingTag}:latest`;
  const name = base.replace(/:.*$/, "");
  return `${name}:rd-rollback-${stamp}`;
}
