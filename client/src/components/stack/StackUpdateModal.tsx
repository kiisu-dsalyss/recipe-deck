import type { ReactElement } from "react";
import { useEffect, useRef } from "react";
import type { StackComponentId } from "../../../../types/index.js";
import type { StackUpdateModalProps } from "./StackUpdateModal.types";
import styles from "./StackUpdateModal.module.css";

export type { StackUpdateModalProps } from "./StackUpdateModal.types";

function shortDigest(d: string | null | undefined): string {
  if (!d) return "—";
  const bare = d.includes("@") ? d.slice(d.lastIndexOf("@") + 1) : d;
  const hex = bare.replace(/^sha256:/i, "");
  return hex.length > 12 ? `${hex.slice(0, 12)}…` : bare;
}

export function StackUpdateModal(props: StackUpdateModalProps): ReactElement {
  const {
    status,
    statusLoading,
    statusError,
    logText,
    onClose,
    onRefresh,
    onRequestUpdate,
    onRequestRollback,
    onCancelJob,
  } = props;
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logText]);

  const jobRunning = status?.job.phase === "running";
  const canRollback = Boolean(status?.rollbackAvailable) && !jobRunning;
  const canUpdateAll =
    Boolean(
      status?.images.outdated ||
        status?.sparkrun.outdated ||
        status?.scripts.outdated,
    ) && !jobRunning;

  const rowUpdate = (id: StackComponentId, enabled: boolean) => (
    <button
      type="button"
      className={styles.btnRow}
      disabled={!enabled || jobRunning}
      onClick={() => onRequestUpdate([id])}
    >
      Update
    </button>
  );

  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={styles.card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="stack-update-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.head}>
          <div className={styles.headText}>
            <h2 id="stack-update-title" className={styles.title}>
              Inference stack
            </h2>
            <p className={styles.meta}>
              {statusLoading && !status
                ? "Checking versions…"
                : status
                  ? `Checked ${new Date(status.checkedAt).toLocaleString()}`
                  : "Status unavailable"}
              {status?.mock ? " · mock preview" : null}
            </p>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Close"
          >
            ×
          </button>
        </header>

        <div className={styles.body}>
          {statusError ? <p className={styles.err}>{statusError}</p> : null}
          {status?.mock ? (
            <p className={styles.mockNote}>
              STACK_UPDATE_MOCK is on — actions are simulated for UI preview.
            </p>
          ) : null}

          {status ? (
            <>
              <p className={styles.cluster}>
                Cluster: {status.cluster.name ?? "local"} ·{" "}
                {status.cluster.hostLabels.join(", ") || "local"}
              </p>

              <section className={styles.row}>
                <div className={styles.rowHead}>
                  <div className={styles.rowHeadLeft}>
                    <h3 className={styles.rowTitle}>Runner image</h3>
                    <span
                      className={`${styles.badge} ${status.images.outdated ? styles.badgeWarn : styles.badgeOk}`}
                    >
                      {status.images.outdated ? "Update available" : "Current"}
                    </span>
                  </div>
                  {rowUpdate("images", true)}
                </div>
                <p className={styles.rowBody}>
                  <span className={styles.mono}>{status.images.tag}</span>
                  {" ← "}
                  <span className={styles.mono}>{status.images.hubRef}</span>
                  <br />
                  Hub {shortDigest(status.images.hubDigest)}
                </p>
                {status.images.hosts.map((h) => (
                  <p key={h.hostId} className={styles.hostLine}>
                    {h.hostLabel}
                    {h.local ? " (head)" : ""}:{" "}
                    {h.outdated
                      ? h.imageId
                        ? "outdated"
                        : "missing"
                      : shortDigest(h.repoDigest ?? h.imageId)}
                  </p>
                ))}
              </section>

              <section className={styles.row}>
                <div className={styles.rowHead}>
                  <div className={styles.rowHeadLeft}>
                    <h3 className={styles.rowTitle}>sparkrun</h3>
                    <span
                      className={`${styles.badge} ${status.sparkrun.outdated ? styles.badgeWarn : styles.badgeOk}`}
                    >
                      {status.sparkrun.outdated ? "Update available" : "Current"}
                    </span>
                  </div>
                  {rowUpdate("sparkrun", true)}
                </div>
                <p className={styles.rowBody}>
                  Latest {status.sparkrun.latest ?? "—"}
                </p>
                {status.sparkrun.hosts.map((h) => (
                  <p key={h.hostId} className={styles.hostLine}>
                    {h.hostLabel}
                    {h.local ? " (head)" : ""}:{" "}
                    {h.missing ? "missing" : (h.version ?? "—")}
                    {h.outdated ? " · outdated" : ""}
                  </p>
                ))}
              </section>

              <section className={styles.row}>
                <div className={styles.rowHead}>
                  <div className={styles.rowHeadLeft}>
                    <h3 className={styles.rowTitle}>spark-vllm-docker</h3>
                    <span
                      className={`${styles.badge} ${status.scripts.outdated ? styles.badgeWarn : styles.badgeOk}`}
                    >
                      {status.scripts.outdated ? "Update available" : "In sync"}
                    </span>
                  </div>
                  {rowUpdate("scripts", true)}
                </div>
                <p className={styles.rowBody}>
                  {status.scripts.branch ?? "—"} @{" "}
                  <span className={styles.mono}>{status.scripts.head ?? "—"}</span>
                  {status.scripts.dirty ? " · dirty tree" : ""}
                </p>
                <p className={styles.hostLine}>
                  Updates tooling scripts from upstream only (not recipes/).
                  {status.scripts.behind != null
                    ? ` Branch is ${status.scripts.behind} commits behind ${status.scripts.upstreamRef}.`
                    : ""}
                </p>
              </section>

              <p className={styles.snapLine}>
                {status.snapshot
                  ? `Last snapshot: ${new Date(status.snapshot.createdAt).toLocaleString()} · ${status.snapshot.components.join(", ")}`
                  : "No rollback snapshot yet"}
              </p>

              {status.job.phase !== "idle" ? (
                <p className={styles.snapLine}>
                  Job: {status.job.kind ?? "—"} · {status.job.phase}
                  {status.job.error ? ` · ${status.job.error}` : ""}
                </p>
              ) : null}
            </>
          ) : null}

          <pre ref={logRef} className={styles.log}>
            {logText || "(no stack job log yet)"}
          </pre>
        </div>

        <footer className={styles.foot}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnGhost}`}
            onClick={onRefresh}
            disabled={statusLoading || jobRunning}
          >
            Refresh
          </button>
          {jobRunning ? (
            <button
              type="button"
              className={`${styles.btn} ${styles.btnGhost}`}
              onClick={onCancelJob}
            >
              Cancel
            </button>
          ) : null}
          <button
            type="button"
            className={`${styles.btn} ${styles.btnDanger}`}
            onClick={onRequestRollback}
            disabled={!canRollback}
          >
            Rollback
          </button>
          <button
            type="button"
            className={styles.btn}
            onClick={() => onRequestUpdate("all")}
            disabled={!canUpdateAll}
          >
            Update all
          </button>
        </footer>
      </div>
    </div>
  );
}
