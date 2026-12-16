import type { SlotId } from "./slot.js";

export type ServerToClientMessage =
  | { type: "log"; slot: SlotId; line: string }
  /** Full ring-buffer text for this slot (sent once per new WebSocket connection). */
  | { type: "log_snapshot"; slot: SlotId; text: string }
  | { type: "state"; payload: unknown }
  /** Line from a stack update/rollback job. */
  | { type: "stack_log"; line: string }
  /** Full stack job log ring (sent once per new WebSocket connection when non-empty). */
  | { type: "stack_log_snapshot"; text: string };
