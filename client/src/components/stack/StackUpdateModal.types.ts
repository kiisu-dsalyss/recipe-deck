import type {
  StackComponentId,
  StackStatusPayload,
} from "../../../../types/index.js";

export interface StackUpdateModalProps {
  status: StackStatusPayload | null;
  statusLoading: boolean;
  statusError: string | null;
  logText: string;
  onClose: () => void;
  onRefresh: () => void;
  /** `"all"` = every outdated component; otherwise only the listed ones. */
  onRequestUpdate: (target: "all" | StackComponentId[]) => void;
  onRequestRollback: () => void;
  onCancelJob: () => void;
}
