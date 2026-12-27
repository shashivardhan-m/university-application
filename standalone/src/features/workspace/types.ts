import type { RecordKey } from "../../lib/types";
import type { Workspace } from "../../lib/schema";
import type { DraftRow } from "../../lib/workspaceOps";

export type PageKey = "overview" | RecordKey | "calendar" | "profile";

export type { DraftRow };

export interface ModalState {
  key: RecordKey;
  row: DraftRow;
  isNew: boolean;
}

export interface ConflictState {
  pending: Workspace;
  cleanupOnApply: string[];
  cleanupIfDiscarded: string[];
}
