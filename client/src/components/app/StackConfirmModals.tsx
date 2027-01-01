import type { ReactElement } from "react";
import type { StackComponentId } from "../../../../types/index.js";
import { ConfirmModal } from "../modals/ConfirmModal";

export type StackConfirm =
  | { kind: "update"; target: "all" | StackComponentId[] }
  | { kind: "rollback" };

export interface StackConfirmModalsProps {
  confirm: StackConfirm | null;
  onCancel: () => void;
  onConfirmUpdate: (target: "all" | StackComponentId[]) => void;
  onConfirmRollback: () => void;
}

export function StackConfirmModals(props: StackConfirmModalsProps): ReactElement | null {
  const { confirm, onCancel, onConfirmUpdate, onConfirmRollback } = props;
  if (!confirm) return null;

  if (confirm.kind === "update") {
    return (
      <ConfirmModal
        title={
          confirm.target === "all"
            ? "Update all outdated stack components?"
            : `Update ${confirm.target.join(", ")}?`
        }
        confirmLabel="Update"
        onCancel={onCancel}
        onConfirm={() => onConfirmUpdate(confirm.target)}
      >
        Applies on the head host and fans out to every peer in the configured
        sparkrun cluster. A rollback snapshot is saved first. Stop any running
        recipe before continuing.
      </ConfirmModal>
    );
  }

  return (
    <ConfirmModal
      title="Rollback inference stack?"
      confirmLabel="Rollback"
      danger
      onCancel={onCancel}
      onConfirm={onConfirmRollback}
    >
      Restores the last pre-update snapshot on all cluster hosts. Stop any
      running recipe before continuing.
    </ConfirmModal>
  );
}
