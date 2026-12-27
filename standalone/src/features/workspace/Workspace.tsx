import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AlertTriangle, RefreshCw, RotateCw } from "lucide-react";
import Toast from "../../components/Toast";
import {
  BackupUploadError,
  buildFullBackup,
  buildMetadataExport,
  downloadJsonFile,
  exportFileStamp,
  mergeWorkspace,
  uploadImportedFiles,
  type ImportPreview,
} from "../../lib/backup";
import {
  downloadDocument,
  removeDocuments,
  uploadDocument,
  type UploadedDocument,
} from "../../lib/documents";
import { RECORD_FIELDS } from "../../lib/fields";
import { todayIso } from "../../lib/format";
import {
  createEmptyWorkspace,
  createSampleApplications,
  UUID_REGEX,
  validateWorkspace,
  WorkspaceValidationError,
  type AnyRecord,
  type ApplicationRecord,
  type DocumentRecord,
  type Profile,
  type Workspace as WorkspaceModel,
} from "../../lib/schema";
import { buildUpcoming, type DeadlineItem } from "../../lib/stats";
import { RECORD_KEYS, RECORD_LABELS, type RecordKey } from "../../lib/types";
import {
  loadWorkspace,
  saveWorkspace,
  WorkspaceConflictError,
  WorkspaceSessionError,
} from "../../lib/workspaceRepo";
import {
  collectFileIds,
  fieldErrorsFromIssues,
  makeEmptyDraft,
  missingChecklistTasks,
  toDraftRow,
  withRecordDeleted,
  withRecordUpserted,
} from "../../lib/workspaceOps";
import CalendarPage from "./CalendarPage";
import ConflictDialog from "./ConflictDialog";
import ImportDialog from "./ImportDialog";
import OverviewPage from "./OverviewPage";
import ProfilePage from "./ProfilePage";
import RecordModal, { type RecordSavePayload, type RecordSubmitResult } from "./RecordModal";
import RecordsPage from "./RecordsPage";
import Sidebar from "./Sidebar";
import Topbar from "./Topbar";
import type { ConflictState, ModalState, PageKey } from "./types";

interface WorkspaceProps {
  client: SupabaseClient;
  userId: string;
  email: string;
  onSignOut: () => Promise<{ error?: string }> | void;
  initialNotice?: string;
}

type ToastState = { id: number; message: string; tone: "success" | "error" };

type CommitResult =
  | { status: "saved" }
  | { status: "conflict" }
  | { status: "error"; error: string; sessionExpired?: boolean };

interface CommitMeta {
  uploadedFileIds?: string[];
  cleanupAfterSuccess?: string[];
  successMessage?: string;
}

const PAGE_TITLES: Record<PageKey, string> = {
  overview: "Overview",
  applications: RECORD_LABELS.applications.plural,
  calendar: "Deadlines",
  tasks: RECORD_LABELS.tasks.plural,
  documents: RECORD_LABELS.documents.plural,
  expenses: RECORD_LABELS.expenses.plural,
  scholarships: RECORD_LABELS.scholarships.plural,
  profile: "My profile",
  notes: RECORD_LABELS.notes.plural,
};

function isRecordKey(value: string): value is RecordKey {
  return (RECORD_KEYS as readonly string[]).includes(value);
}

function orphanStorageKey(userId: string): string {
  return `admitpilot-orphans-v1:${userId}`;
}

function readOrphanQueue(userId: string): string[] {
  try {
    const raw = window.localStorage.getItem(orphanStorageKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string" && UUID_REGEX.test(id));
  } catch {
    return [];
  }
}

function writeOrphanQueue(userId: string, ids: string[]): void {
  try {
    if (ids.length === 0) window.localStorage.removeItem(orphanStorageKey(userId));
    else window.localStorage.setItem(orphanStorageKey(userId), JSON.stringify(ids));
  } catch {
    // Storage may be unavailable (private mode/quota); retrying in memory still works.
  }
}

function uploadedFileCount(workspace: WorkspaceModel): number {
  return workspace.documents.filter((doc) => Boolean(doc.fileId)).length;
}

function exportTimestamp(): string {
  return `${exportFileStamp()}`;
}

function conflictRecordCount(workspace: WorkspaceModel): number {
  return RECORD_KEYS.reduce((sum, key) => sum + workspace[key].length, 0);
}

export default function Workspace({ client, userId, email, onSignOut, initialNotice }: WorkspaceProps) {
  const [workspace, setWorkspace] = useState<WorkspaceModel>(() => createEmptyWorkspace());
  const workspaceRef = useRef<WorkspaceModel>(workspace);
  const revisionRef = useRef(0);
  const [revision, setRevision] = useState(0);

  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  const [page, setPage] = useState<PageKey>("overview");
  const [mobileNav, setMobileNav] = useState(false);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [conflictError, setConflictError] = useState("");
  const [conflictBusy, setConflictBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [documentBusyId, setDocumentBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(() =>
    initialNotice ? { id: Date.now(), message: initialNotice, tone: "success" } : null
  );
  const [actionError, setActionError] = useState("");

  const [orphanIds, setOrphanIds] = useState<string[]>(() => readOrphanQueue(userId));
  const orphansRef = useRef<string[]>(orphanIds);
  const orphanFlushRef = useRef(false);

  const today = useMemo(() => todayIso(), []);
  const showToast = useCallback((message: string, tone: "success" | "error" = "success") => {
    setToast({ id: Date.now() + Math.random(), message, tone });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  const applyWorkspace = useCallback((next: WorkspaceModel, revision: number) => {
    workspaceRef.current = next;
    revisionRef.current = revision;
    setWorkspace(next);
    setRevision(revision);
  }, []);

  const setOrphanQueue = useCallback(
    (ids: string[]) => {
      orphansRef.current = ids;
      setOrphanIds(ids);
      writeOrphanQueue(userId, ids);
    },
    [userId]
  );

  const flushOrphans = useCallback(async () => {
    if (orphanFlushRef.current) return;
    const pending = orphansRef.current;
    if (pending.length === 0) return;
    orphanFlushRef.current = true;
    try {
      const result = await removeDocuments(client, userId, pending);
      const failed = new Set(result.failedIds);
      const remaining = orphansRef.current.filter((id) => !pending.includes(id) || failed.has(id));
      if (remaining.length !== orphansRef.current.length) setOrphanQueue(remaining);
    } catch {
      // Keep the queue for the next retry.
    } finally {
      orphanFlushRef.current = false;
    }
  }, [client, setOrphanQueue, userId]);

  const enqueueOrphans = useCallback(
    (ids: string[]) => {
      const valid = ids.filter((id) => UUID_REGEX.test(id));
      if (valid.length === 0) return;
      const next = Array.from(new Set([...orphansRef.current, ...valid]));
      setOrphanQueue(next);
      void flushOrphans();
    },
    [flushOrphans, setOrphanQueue]
  );

  // Load the signed-in user's workspace.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const result = await loadWorkspace(client, userId);
        if (!active) return;
        applyWorkspace(result.workspace ?? createEmptyWorkspace(), result.revision);
        setLoaded(true);
        void flushOrphans();
      } catch (error) {
        if (!active) return;
        if (error instanceof WorkspaceSessionError) setSessionExpired(true);
        setLoadError(error instanceof Error ? error.message : "Could not load your workspace.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [applyWorkspace, client, flushOrphans, reloadTick, userId]);

  // Retry orphan cleanup when connectivity returns or periodically.
  useEffect(() => {
    function onOnline() {
      void flushOrphans();
    }
    window.addEventListener("online", onOnline);
    const timer = orphanIds.length > 0 ? window.setInterval(() => void flushOrphans(), 60_000) : null;
    return () => {
      window.removeEventListener("online", onOnline);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [flushOrphans, orphanIds.length]);

  const commitWorkspace = useCallback(
    async (next: WorkspaceModel, meta: CommitMeta = {}): Promise<CommitResult> => {
      if (!loaded) return { status: "error", error: "Your workspace is still loading. Try again in a moment." };
      if (savingRef.current) {
        return { status: "error", error: "Another save is already in progress. Wait a moment and try again." };
      }
      let valid: WorkspaceModel;
      try {
        valid = validateWorkspace(next);
      } catch (error) {
        if (error instanceof WorkspaceValidationError) return { status: "error", error: error.message };
        return { status: "error", error: "This change is not valid and was not saved." };
      }

      savingRef.current = true;
      setSaving(true);
      setActionError("");
      try {
        const revision = await saveWorkspace(client, userId, valid, revisionRef.current);
        applyWorkspace(valid, revision);
        setSessionExpired(false);
        if (meta.successMessage) showToast(meta.successMessage);
        if (meta.cleanupAfterSuccess && meta.cleanupAfterSuccess.length > 0) {
          enqueueOrphans(meta.cleanupAfterSuccess);
        }
        return { status: "saved" };
      } catch (error) {
        if (error instanceof WorkspaceConflictError) {
          setConflictError("");
          setConflict({
            pending: valid,
            cleanupOnApply: meta.cleanupAfterSuccess ?? [],
            cleanupIfDiscarded: meta.uploadedFileIds ?? [],
          });
          return { status: "conflict" };
        }
        if (error instanceof WorkspaceSessionError) {
          setSessionExpired(true);
          return { status: "error", error: error.message, sessionExpired: true };
        }
        const message = error instanceof Error ? error.message : "Could not save the workspace. Please try again.";
        return { status: "error", error: message };
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [applyWorkspace, client, enqueueOrphans, loaded, showToast, userId]
  );

  const synchronize = useCallback(
    async (next: WorkspaceModel, meta: CommitMeta = {}): Promise<CommitResult> => {
      const result = await commitWorkspace(next, meta);
      if (result.status === "error") {
        setActionError(result.error);
        showToast(result.error, "error");
      }
      return result;
    },
    [commitWorkspace, showToast]
  );

  const navigate = useCallback((next: PageKey) => {
    setPage(next);
    setMobileNav(false);
  }, []);

  const openNewRecord = useCallback((key: RecordKey) => {
    setModal({ key, row: makeEmptyDraft(key), isNew: true });
    setMobileNav(false);
  }, []);

  const openExistingRecord = useCallback((key: RecordKey, record: AnyRecord) => {
    setModal({ key, row: toDraftRow(record), isNew: false });
    setMobileNav(false);
  }, []);

  async function handleModalSave(payload: RecordSavePayload): Promise<RecordSubmitResult> {
    if (!loaded || modalSubmitting) {
      return { ok: false, formError: "A save is already in progress. Wait a moment and try again." };
    }
    const { modal: modalState, row, file, removeFile } = payload;
    const key = modalState.key;
    const existing = (workspaceRef.current[key] as unknown as Array<Record<string, string | undefined>>).find(
      (record) => record.id === row.id
    );
    const originalId = existing ? row.id : undefined;

    const candidate: Record<string, string> = {};
    for (const field of RECORD_FIELDS[key]) {
      candidate[field.key] = row[field.key] ?? "";
    }
    candidate.id = row.id;
    candidate.title = row.title ?? "";
    if (key === "documents" && existing) {
      for (const meta of ["fileId", "fileName", "fileSize"]) {
        const value = existing[meta];
        if (typeof value === "string" && value) candidate[meta] = value;
      }
    }

    // Validate before uploading so obvious mistakes never create storage objects.
    const preUpload = withRecordUpserted(workspaceRef.current, key, candidate, originalId);
    try {
      validateWorkspace(preUpload);
    } catch (error) {
      if (error instanceof WorkspaceValidationError) {
        const list = preUpload[key] as Array<{ id: string }>;
        const index = list.findIndex((record) => record.id === row.id);
        const fieldErrors = index >= 0 ? fieldErrorsFromIssues(error.issues, key, index) : {};
        const problemCount = Object.keys(fieldErrors).length;
        if (problemCount > 0) {
          return { ok: false, fieldErrors, formError: "Check the highlighted fields." };
        }
        // Errors outside this record (for example limits) are reported directly.
        return { ok: false, formError: error.message };
      }
      return { ok: false, formError: "Could not validate this record. Check the values and try again." };
    }

    setModalSubmitting(true);
    let uploaded: UploadedDocument | null = null;
    const cleanupAfterSuccess: string[] = [];
    try {
      const finalRow: Record<string, string> = { ...candidate };
      if (key === "documents") {
        const oldFileId = existing?.fileId;
        if (file) {
          const current = workspaceRef.current;
          const countBefore = Math.max(0, uploadedFileCount(current) - (oldFileId ? 1 : 0));
          try {
            uploaded = await uploadDocument(client, userId, file, countBefore);
          } catch (error) {
            return {
              ok: false,
              formError: error instanceof Error ? error.message : "The file could not be uploaded. Try again.",
            };
          }
          finalRow.fileId = uploaded.id;
          finalRow.fileName = uploaded.name;
          finalRow.fileSize = String(uploaded.size);
          if (oldFileId) cleanupAfterSuccess.push(oldFileId);
        } else if (removeFile || !existing?.fileId) {
          delete finalRow.fileId;
          delete finalRow.fileName;
          delete finalRow.fileSize;
          if (existing?.fileId) cleanupAfterSuccess.push(existing.fileId);
        }
      }

      let next: WorkspaceModel;
      try {
        next = validateWorkspace(withRecordUpserted(workspaceRef.current, key, finalRow, originalId));
      } catch (error) {
        if (uploaded) await cleanupUploadedAfterFailure([uploaded.id]);
        return {
          ok: false,
          formError: error instanceof Error ? error.message : "This record is not valid and was not saved.",
        };
      }

      const result = await commitWorkspace(next, {
        uploadedFileIds: uploaded ? [uploaded.id] : [],
        cleanupAfterSuccess,
        successMessage: `${RECORD_LABELS[key].singular[0]?.toUpperCase() ?? ""}${RECORD_LABELS[key].singular.slice(1)} ${
          existing ? "updated" : "added"
        }.`,
      });

      if (result.status === "saved") {
        // A successful save closes the record dialog, matching the list view.
        setModal(null);
        return { ok: true };
      }
      if (result.status === "conflict") {
        // Close the editor so the conflict dialog is the only active dialog.
        // Pending edits (and any uploaded file) are held in the conflict state.
        setModal(null);
        return { ok: true };
      }
      if (uploaded) await cleanupUploadedAfterFailure([uploaded.id]);
      return { ok: false, formError: result.error };
    } finally {
      setModalSubmitting(false);
    }
  }

  async function cleanupUploadedAfterFailure(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    try {
      const result = await removeDocuments(client, userId, ids);
      if (result.failedIds.length > 0) enqueueOrphans(result.failedIds);
    } catch {
      enqueueOrphans(ids);
    }
  }

  async function deleteRecordByKey(key: RecordKey, id: string): Promise<boolean> {
    const current = workspaceRef.current;
    const existing = (current[key] as unknown as Array<Record<string, string | undefined>>).find(
      (record) => record.id === id
    );
    if (!existing) {
      setModal(null);
      return true;
    }
    const next = withRecordDeleted(current, key, id);
    const cleanup =
      key === "documents" && existing.fileId ? [existing.fileId] : [];
    const result = await synchronize(next, {
      cleanupAfterSuccess: cleanup,
      successMessage: `${RECORD_LABELS[key].singular[0]?.toUpperCase() ?? ""}${RECORD_LABELS[key].singular.slice(1)} deleted.`,
    });
    if (result.status === "error") return false;
    if (result.status === "conflict" || modal) setModal(null);
    return true;
  }

  async function handleDeleteFromList(record: AnyRecord): Promise<boolean> {
    if (!isRecordKey(page)) return false;
    return deleteRecordByKey(page, (record as { id: string }).id);
  }

  async function handleProfileSave(nextProfile: Profile): Promise<{ ok: boolean; conflict?: boolean; fieldErrors?: Record<string, string> }> {
    const next: WorkspaceModel = { ...workspaceRef.current, profile: nextProfile };
    try {
      validateWorkspace(next);
    } catch (error) {
      if (error instanceof WorkspaceValidationError) {
        const fieldErrors: Record<string, string> = {};
        for (const issue of error.issues) {
          if (!issue.path.startsWith("profile.")) continue;
          const field = issue.path.slice("profile.".length);
          if (field && !fieldErrors[field]) fieldErrors[field] = issue.message;
        }
        if (Object.keys(fieldErrors).length > 0) {
          setActionError(error.message);
          return { ok: false, fieldErrors };
        }
      }
      setActionError("Profile values are not valid and were not saved.");
      return { ok: false };
    }
    const result = await synchronize(next, { successMessage: "Profile saved." });
    if (result.status === "saved") return { ok: true };
    if (result.status === "conflict") return { ok: false, conflict: true };
    return { ok: false };
  }

  async function handleGenerateChecklist(application: ApplicationRecord): Promise<boolean> {
    const current = workspaceRef.current;
    const missing = missingChecklistTasks(current, application.id);
    if (missing.length === 0) {
      showToast("Checklist tasks already exist for this application.");
      return true;
    }
    const next: WorkspaceModel = { ...current, tasks: [...current.tasks, ...missing] };
    const result = await synchronize(next, {
      successMessage: `Added ${missing.length} checklist task${missing.length === 1 ? "" : "s"}.`,
    });
    return result.status !== "error";
  }

  async function handleMarkTaskDone(record: AnyRecord): Promise<void> {
    const current = workspaceRef.current;
    const id = (record as { id: string }).id;
    const next: WorkspaceModel = {
      ...current,
      tasks: current.tasks.map((task) => (task.id === id ? { ...task, status: "Done" } : task)),
    };
    await synchronize(next, { successMessage: "Task marked done." });
  }

  async function handleLoadSample(): Promise<void> {
    const current = workspaceRef.current;
    const next: WorkspaceModel = {
      ...current,
      applications: [...current.applications, ...createSampleApplications()],
    };
    await synchronize(next, { successMessage: "Example planning shortlist added. Edit or delete these entries." });
  }

  function handleOpenDeadline(item: DeadlineItem): void {
    const recordId = item.id.split(":")[0] ?? item.id;
    const list = workspaceRef.current[item.key] as AnyRecord[];
    const record = list.find((entry) => (entry as { id: string }).id === recordId);
    if (record) openExistingRecord(item.key, record);
  }

  function handleOpenApplication(applicationId: string): void {
    const app = workspaceRef.current.applications.find((item) => item.id === applicationId);
    if (app) openExistingRecord("applications", app);
  }

  function handleExportMetadata(): void {
    try {
      const payload = buildMetadataExport(workspaceRef.current);
      downloadJsonFile(`admitpilot-metadata-${exportTimestamp()}.json`, payload);
      showToast("Metadata export downloaded. It does not include uploaded files.");
    } catch {
      showToast("Could not prepare the metadata export. Try again.", "error");
    }
  }

  async function handleExportFull(): Promise<void> {
    if (exporting || saving) return;
    setExporting(true);
    try {
      const { backup, warnings } = await buildFullBackup(client, userId, workspaceRef.current);
      downloadJsonFile(`admitpilot-backup-${exportTimestamp()}.json`, backup);
      if (warnings.length > 0) {
        showToast(`Backup downloaded with ${warnings.length} file warning${warnings.length === 1 ? "" : "s"}.`, "error");
      } else {
        showToast("Full backup downloaded with all document files.");
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not create the backup.", "error");
    } finally {
      setExporting(false);
    }
  }

  async function handleDownloadDocument(document: DocumentRecord): Promise<void> {
    if (!document.fileId || documentBusyId) return;
    setDocumentBusyId(document.fileId);
    try {
      await downloadDocument(client, userId, document.fileId, document.fileName || document.title);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not download this file.", "error");
    } finally {
      setDocumentBusyId(null);
    }
  }

  async function handleImportConfirm(
    preview: ImportPreview,
    mode: "replace" | "merge"
  ): Promise<{ ok: boolean; error?: string }> {
    if (importBusy) return { ok: false, error: "An import is already in progress." };
    setImportBusy(true);
    const uploadedIds: string[] = [];
    try {
      const current = workspaceRef.current;
      const merged = mergeWorkspace(current, preview, mode);
      let next = merged.workspace;
      const cleanupAfterSuccess = mode === "replace" ? collectFileIds(current) : [];

      if (merged.files.length > 0) {
        const uploaded = await uploadImportedFiles(client, userId, next, merged.files);
        next = uploaded.workspace;
        uploadedIds.push(...uploaded.uploadedFileIds);
      }

      const result = await commitWorkspace(next, {
        uploadedFileIds: uploadedIds,
        cleanupAfterSuccess,
        successMessage:
          mode === "replace"
            ? "Workspace replaced from import."
            : `Import merged. Added ${Object.values(merged.addedCounts).reduce((sum, count) => sum + count, 0)} records${
                merged.skippedDuplicates > 0 ? `, skipped ${merged.skippedDuplicates} duplicates` : ""
              }.`,
      });

      if (result.status === "saved" || result.status === "conflict") {
        setImportOpen(false);
        return { ok: true };
      }
      await cleanupUploadedAfterFailure(uploadedIds);
      return { ok: false, error: result.error };
    } catch (error) {
      if (error instanceof BackupUploadError && error.failedCleanupIds.length > 0) {
        enqueueOrphans(error.failedCleanupIds);
      }
      await cleanupUploadedAfterFailure(uploadedIds);
      return { ok: false, error: error instanceof Error ? error.message : "The import failed. Nothing was changed." };
    } finally {
      setImportBusy(false);
    }
  }

  async function resolveConflictOverwrite(): Promise<void> {
    if (!conflict || conflictBusy) return;
    setConflictBusy(true);
    setConflictError("");
    try {
      const latest = await loadWorkspace(client, userId);
      const nextRevision = await saveWorkspace(client, userId, conflict.pending, latest.revision);
      const { cleanupOnApply } = conflict;
      applyWorkspace(conflict.pending, nextRevision);
      setConflict(null);
      showToast("Your changes were saved.");
      if (cleanupOnApply.length > 0) enqueueOrphans(cleanupOnApply);
    } catch (error) {
      if (error instanceof WorkspaceConflictError) {
        setConflictError("Another device saved again while resolving. Try once more.");
      } else if (error instanceof WorkspaceSessionError) {
        setSessionExpired(true);
        setConflictError(error.message);
      } else {
        setConflictError(error instanceof Error ? error.message : "Could not save your changes. Try again.");
      }
    } finally {
      setConflictBusy(false);
    }
  }

  async function resolveConflictReload(): Promise<void> {
    if (!conflict || conflictBusy) return;
    setConflictBusy(true);
    setConflictError("");
    try {
      const latest = await loadWorkspace(client, userId);
      const { cleanupIfDiscarded } = conflict;
      applyWorkspace(latest.workspace ?? createEmptyWorkspace(), latest.revision);
      setConflict(null);
      setModal(null);
      showToast("Loaded the latest saved version.");
      if (cleanupIfDiscarded.length > 0) enqueueOrphans(cleanupIfDiscarded);
    } catch (error) {
      if (error instanceof WorkspaceSessionError) {
        setSessionExpired(true);
        setConflictError(error.message);
      } else {
        setConflictError(error instanceof Error ? error.message : "Could not reload the latest version. Try again.");
      }
    } finally {
      setConflictBusy(false);
    }
  }

  function downloadPendingConflict(): void {
    if (!conflict) return;
    try {
      const payload = buildMetadataExport(conflict.pending);
      downloadJsonFile(`admitpilot-pending-changes-${exportTimestamp()}.json`, payload);
      showToast("Pending changes downloaded.");
    } catch {
      showToast("Could not download pending changes.", "error");
    }
  }

  const handleSignOutClick = useCallback(() => {
    void (async () => {
      try {
        const result = await onSignOut();
        if (result && result.error) {
          setActionError(result.error);
          showToast(result.error, "error");
        }
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : "Could not sign out. Try again.";
        setActionError(message);
        showToast(message, "error");
      }
    })();
  }, [onSignOut, showToast]);

  const upcoming = useMemo(() => buildUpcoming(workspace, today), [today, workspace]);
  const pendingConflictCount = conflict ? conflictRecordCount(conflict.pending) : 0;
  const topbarStatus: "connecting" | "saved" | "saving" | "error" = loading
    ? "connecting"
    : saving || conflictBusy
      ? "saving"
      : loadError || actionError || sessionExpired || conflict
        ? "error"
        : "saved";
  const busy = saving || modalSubmitting || importBusy || exporting || conflict !== null || conflictBusy;

  return (
    <div className="shell">
      <Sidebar
        page={page}
        mobileOpen={mobileNav}
        onClose={() => setMobileNav(false)}
        onNavigate={navigate}
        applicationCount={workspace.applications.length}
        email={email}
        loaded={loaded}
        saving={saving}
        busy={busy}
        exporting={exporting}
        onSignOut={handleSignOutClick}
        onExportMetadata={handleExportMetadata}
        onExportFull={() => void handleExportFull()}
        onImport={() => {
          setImportOpen(true);
          setMobileNav(false);
        }}
      />

      <main className="main">
        <Topbar
          title={PAGE_TITLES[page]}
          mobileOpen={mobileNav}
          status={topbarStatus}
          onOpenNav={() => setMobileNav(true)}
        />

        <div className="content">
          {sessionExpired && (
            <div className="error banner" role="alert">
              <span>Your session has expired. Sign in again to continue; your last saved data is safe.</span>
              <button type="button" className="primary compact" onClick={handleSignOutClick}>
                Sign in again
              </button>
            </div>
          )}

          {actionError && !loading && !loadError && (
            <div className="error banner" role="alert">
              <span>{actionError}</span>
              <button type="button" className="textbtn" onClick={() => setActionError("")}>
                Dismiss
              </button>
            </div>
          )}

          {orphanIds.length > 0 && (
            <div className="notice banner" role="status">
              <span>
                {orphanIds.length} file{orphanIds.length === 1 ? "" : "s"} from an interrupted change still need cleanup.
                They are not linked to any record and will be retried automatically.
              </span>
              <button type="button" className="secondary compact" onClick={() => void flushOrphans()}>
                <RotateCw size={14} aria-hidden="true" />
                Retry cleanup
              </button>
            </div>
          )}

          {loading ? (
            <LoadingSkeleton />
          ) : loadError ? (
            <section className="panel load-error" role="alert">
              <div className="empty">
                <div className="emptyicon" aria-hidden="true">
                  <AlertTriangle size={26} />
                </div>
                <h3>Could not load your workspace</h3>
                <p>{loadError}</p>
                <div className="load-error-actions">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      setLoading(true);
                      setLoadError("");
                      setLoaded(false);
                      setReloadTick((tick) => tick + 1);
                    }}
                  >
                    <RefreshCw size={16} aria-hidden="true" />
                    Try again
                  </button>
                  <button type="button" className="secondary" onClick={handleSignOutClick}>
                    Sign out
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <div key={page} className="page-enter">
              {!loaded ? (
                <LoadingSkeleton />
              ) : page === "overview" ? (
                <OverviewPage
                  workspace={workspace}
                  today={today}
                  saving={busy}
                  onNavigate={navigate}
                  onAddApplication={() => openNewRecord("applications")}
                  onLoadSample={() => void handleLoadSample()}
                  onOpenDeadline={handleOpenDeadline}
                  onOpenApplication={handleOpenApplication}
                />
              ) : page === "calendar" ? (
                <CalendarPage
                  upcoming={upcoming}
                  today={today}
                  onOpenDeadline={handleOpenDeadline}
                  onAddTask={() => openNewRecord("tasks")}
                  onNavigate={navigate}
                />
              ) : page === "profile" ? (
                <ProfilePage
                  key={`profile-${revision}`}
                  profile={workspace.profile}
                  saving={saving}
                  onSave={handleProfileSave}
                />
              ) : isRecordKey(page) ? (
                <RecordsPage
                  key={page}
                  recordKey={page}
                  workspace={workspace}
                  today={today}
                  saving={busy}
                  documentBusyId={documentBusyId}
                  onAdd={() => openNewRecord(page)}
                  onEdit={(record) => openExistingRecord(page, record)}
                  onDelete={handleDeleteFromList}
                  onMarkDone={(record) => void handleMarkTaskDone(record)}
                  onGenerateChecklist={(application) => void handleGenerateChecklist(application)}
                  onDownload={(document) => void handleDownloadDocument(document)}
                />
              ) : null}
            </div>
          )}
        </div>
      </main>

      {modal && (
        <RecordModal
          key={`${modal.key}-${modal.row.id}`}
          modal={modal}
          workspace={workspace}
          today={today}
          busy={modalSubmitting || saving}
          onClose={() => {
            if (!modalSubmitting && !saving) setModal(null);
          }}
          onSubmit={handleModalSave}
          onDelete={(record) => deleteRecordByKey(modal.key, record.id)}
          onGenerateChecklist={handleGenerateChecklist}
        />
      )}

      {conflict && (
        <ConflictDialog
          conflict={conflict}
          busy={conflictBusy}
          error={conflictError}
          pendingCount={pendingConflictCount}
          onReload={() => void resolveConflictReload()}
          onOverwrite={() => void resolveConflictOverwrite()}
          onDownload={downloadPendingConflict}
        />
      )}

      {importOpen && (
        <ImportDialog
          current={workspace}
          busy={importBusy || saving}
          onClose={() => {
            if (!importBusy && !saving) setImportOpen(false);
          }}
          onConfirm={handleImportConfirm}
        />
      )}

      {toast && (
        <Toast key={toast.id} message={toast.message} tone={toast.tone} onDismiss={dismissToast} />
      )}
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="skeleton-page" role="status" aria-live="polite" aria-label="Loading your workspace">
      <div className="skeleton-heading">
        <div className="skeleton skeleton-line w-30" />
        <div className="skeleton skeleton-line w-50 tall" />
        <div className="skeleton skeleton-line w-45" />
      </div>
      <div className="stats">
        {[0, 1, 2, 3].map((index) => (
          <div className="stat" key={index}>
            <div className="skeleton skeleton-line w-55" />
            <div className="skeleton skeleton-line w-35 tall" />
            <div className="skeleton skeleton-line w-70" />
          </div>
        ))}
      </div>
      <div className="dashgrid">
        {[0, 1].map((index) => (
          <div className="panel skeleton-panel" key={index}>
            <div className="skeleton skeleton-line w-45" />
            {[0, 1, 2, 3].map((row) => (
              <div className="skeleton skeleton-line w-90" key={row} />
            ))}
          </div>
        ))}
      </div>
      <span className="sr-only">Loading your workspace…</span>
    </div>
  );
}
