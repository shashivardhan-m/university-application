import { defaultsFor, RECORD_FIELDS } from "./fields";
import type { RecordKey } from "./types";
import type { ApplicationRecord, TaskRecord, Workspace } from "./schema";

export interface DraftRow {
  id: string;
  title: string;
  [key: string]: string;
}

export function makeEmptyDraft(key: RecordKey): DraftRow {
  const defaults = defaultsFor(key);
  return { ...defaults, id: crypto.randomUUID(), title: "" };
}

export function toDraftRow(record: object): DraftRow {
  const row: DraftRow = { id: "", title: "" };
  for (const [field, value] of Object.entries(record)) {
    if (typeof value === "string") row[field] = value;
  }
  if (!row.id) row.id = crypto.randomUUID();
  return row;
}

/** Builds the plain string record submitted for validation from a form draft. */
export function buildCandidate(
  key: RecordKey,
  row: DraftRow,
  existing?: object | null
): Record<string, string> {
  const candidate: Record<string, string> = {};
  for (const field of RECORD_FIELDS[key]) {
    candidate[field.key] = row[field.key] ?? "";
  }
  candidate.id = row.id;
  candidate.title = row.title ?? "";
  if (key === "documents" && existing) {
    const source = existing as Record<string, unknown>;
    for (const meta of ["fileId", "fileName", "fileSize"]) {
      const value = source[meta];
      if (typeof value === "string" && value) candidate[meta] = value;
    }
  }
  return candidate;
}

/** Inserts or replaces a validated record; the result is validated before saving. */
export function withRecordUpserted(
  workspace: Workspace,
  key: RecordKey,
  candidate: Record<string, string>,
  originalId?: string
): Workspace {
  const list = workspace[key] as Array<Record<string, string>>;
  const exists = originalId ? list.some((record) => record.id === originalId) : false;
  const nextList = exists
    ? list.map((record) => (record.id === originalId ? candidate : record))
    : [...list, candidate];
  return { ...workspace, [key]: nextList } as unknown as Workspace;
}

export function withRecordDeleted(workspace: Workspace, key: RecordKey, id: string): Workspace {
  const next: Workspace = {
    ...workspace,
    [key]: (workspace[key] as Array<{ id: string }>).filter((record) => record.id !== id),
  } as Workspace;
  if (key === "applications") {
    const related: RecordKey[] = ["tasks", "expenses", "scholarships", "documents", "notes"];
    for (const relatedKey of related) {
      const list = next[relatedKey] as Array<{ application?: string }>;
      let changed = false;
      const updated = list.map((record) => {
        if (record.application !== id) return record;
        changed = true;
        const copy = { ...record };
        delete copy.application;
        return copy;
      });
      if (changed) {
        (next as unknown as Record<string, unknown>)[relatedKey] = updated;
      }
    }
  }
  return next;
}

export const CHECKLIST_TITLES = [
  "Verify eligibility",
  "Prepare statement of purpose",
  "Request recommendation letters",
  "Upload transcripts",
  "Confirm English requirements",
  "Check credential evaluation",
  "Submit application",
  "Confirm fee / waiver",
] as const;

/** Returns the checklist tasks that do not already exist for this application. */
export function missingChecklistTasks(workspace: Workspace, applicationId: string): TaskRecord[] {
  const app: ApplicationRecord | undefined = workspace.applications.find((item) => item.id === applicationId);
  if (!app) return [];
  const existing = new Set(
    workspace.tasks
      .filter((task) => task.application === applicationId)
      .map((task) => (task.title ?? "").trim().toLowerCase())
  );
  const created: TaskRecord[] = [];
  for (const title of CHECKLIST_TITLES) {
    if (existing.has(title.toLowerCase())) continue;
    created.push({
      id: crypto.randomUUID(),
      title,
      application: applicationId,
      ...(app.due ? { due: app.due } : {}),
      status: "To do",
    });
  }
  return created;
}

export function collectFileIds(workspace: Workspace): string[] {
  return workspace.documents
    .map((doc) => doc.fileId)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

/** Old attachments that are no longer referenced after replacing a workspace. */
export function orphanedFileIds(oldWorkspace: Workspace, newWorkspace: Workspace): string[] {
  const kept = new Set(collectFileIds(newWorkspace));
  return collectFileIds(oldWorkspace).filter((id) => !kept.has(id));
}

export function fieldErrorsFromIssues(
  issues: Array<{ path: string; message: string }>,
  key: RecordKey,
  recordIndex: number
): Record<string, string> {
  const errors: Record<string, string> = {};
  const prefix = `${key}[${recordIndex}].`;
  for (const issue of issues) {
    if (!issue.path.startsWith(prefix)) continue;
    const field = issue.path.slice(prefix.length).split(".")[0] ?? "";
    if (field && !errors[field]) errors[field] = issue.message;
  }
  return errors;
}
