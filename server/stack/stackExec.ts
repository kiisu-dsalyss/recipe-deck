import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { isSafeHostId } from "./stackCompare.js";

const execFileAsync = promisify(execFile);

const SSH_CANDIDATES = ["/usr/bin/ssh", "ssh"];

export async function execCapture(
  exe: string,
  args: string[],
  opts?: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv },
): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(exe, args, {
      cwd: opts?.cwd,
      timeout: opts?.timeoutMs ?? 120_000,
      env: opts?.env ?? process.env,
      maxBuffer: 8 * 1024 * 1024,
      encoding: "utf8",
    });
    return { stdout: String(stdout), stderr: String(stderr), code: 0 };
  } catch (e) {
    const err = e as {
      stdout?: string;
      stderr?: string;
      code?: number;
      message?: string;
    };
    return {
      stdout: String(err.stdout ?? ""),
      stderr: String(err.stderr ?? err.message ?? ""),
      code: typeof err.code === "number" ? err.code : 1,
    };
  }
}

export async function dockerInspectImage(ref: string): Promise<{
  id: string | null;
  created: string | null;
  repoDigest: string | null;
  missing: boolean;
  error?: string;
}> {
  const r = await execCapture("docker", ["image", "inspect", ref, "--format", "{{json .}}"]);
  if (r.code !== 0) {
    const miss = /No such image/i.test(r.stderr) || /No such image/i.test(r.stdout);
    return {
      id: null,
      created: null,
      repoDigest: null,
      missing: true,
      error: miss ? undefined : r.stderr.trim() || undefined,
    };
  }
  try {
    const j = JSON.parse(r.stdout.trim()) as {
      Id?: string;
      Created?: string;
      RepoDigests?: string[];
    };
    const digests = Array.isArray(j.RepoDigests) ? j.RepoDigests : [];
    return {
      id: j.Id?.trim() || null,
      created: j.Created?.trim() || null,
      repoDigest: digests[0] ?? null,
      missing: false,
    };
  } catch (e) {
    return {
      id: null,
      created: null,
      repoDigest: null,
      missing: true,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/** Prefer arm64/linux digest from `docker buildx imagetools inspect`. */
export async function hubArm64Digest(hubRef: string): Promise<{
  digest: string | null;
  error?: string;
}> {
  const r = await execCapture(
    "docker",
    ["buildx", "imagetools", "inspect", hubRef],
    { timeoutMs: 60_000 },
  );
  if (r.code !== 0) {
    return { digest: null, error: r.stderr.trim() || "imagetools inspect failed" };
  }
  const text = r.stdout;
  // Match platform linux/arm64 block then its Name: …@sha256:
  const armBlock =
    /Platform:\s*linux\/arm64[\s\S]*?Name:\s*\S+@(sha256:[a-f0-9]{64})/i.exec(
      text,
    ) ??
    /Name:\s*\S+@(sha256:[a-f0-9]{64})[\s\S]*?Platform:\s*linux\/arm64/i.exec(
      text,
    );
  if (armBlock?.[1]) return { digest: armBlock[1].toLowerCase() };

  const any =
    /Digest:\s*(sha256:[a-f0-9]{64})/i.exec(text) ??
    /@(sha256:[a-f0-9]{64})/i.exec(text);
  if (any?.[1]) return { digest: any[1].toLowerCase() };
  return { digest: null, error: "could not parse hub digest" };
}

export async function fetchPypiLatestVersion(
  packageName: string,
): Promise<{ version: string | null; error?: string }> {
  try {
    const url = `https://pypi.org/pypi/${encodeURIComponent(packageName)}/json`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      return { version: null, error: `pypi HTTP ${res.status}` };
    }
    const j = (await res.json()) as { info?: { version?: string } };
    const v = j.info?.version?.trim() || null;
    return { version: v, error: v ? undefined : "pypi missing version" };
  } catch (e) {
    return {
      version: null,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

export async function resolveSshBin(): Promise<string> {
  for (const c of SSH_CANDIDATES) {
    const r = await execCapture(c, ["-V"], { timeoutMs: 5_000 });
    // ssh -V writes to stderr but exits 0
    if (r.code === 0 || /OpenSSH/i.test(r.stderr + r.stdout)) return c;
  }
  return "ssh";
}

export async function sshCapture(
  host: string,
  remoteCmd: string,
  opts: { user?: string; timeoutMs?: number },
): Promise<{ stdout: string; stderr: string; code: number }> {
  if (!isSafeHostId(host)) {
    return { stdout: "", stderr: "invalid host id", code: 1 };
  }
  const ssh = await resolveSshBin();
  const target = opts.user ? `${opts.user}@${host}` : host;
  const args = [
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=accept-new",
    "-o",
    `ConnectTimeout=${Math.max(1, Math.floor((opts.timeoutMs ?? 8000) / 1000))}`,
    target,
    remoteCmd,
  ];
  return execCapture(ssh, args, { timeoutMs: opts.timeoutMs ?? 30_000 });
}

export function spawnLogged(
  exe: string,
  args: string[],
  opts: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    onLine: (line: string) => void;
  },
): { child: ChildProcess; done: Promise<number> } {
  const child = spawn(exe, args, {
    cwd: opts.cwd,
    env: opts.env ?? process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const feed = (buf: Buffer) => {
    const text = buf.toString("utf8");
    for (const line of text.split(/\r?\n/)) {
      if (line.length) opts.onLine(line);
    }
  };
  child.stdout?.on("data", feed);
  child.stderr?.on("data", feed);
  const done = new Promise<number>((resolve) => {
    child.on("error", (err) => {
      opts.onLine(`[spawn error] ${err.message}`);
      resolve(1);
    });
    child.on("close", (code) => resolve(code ?? 1));
  });
  return { child, done };
}
