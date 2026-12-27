import type { SupabaseClient } from "@supabase/supabase-js";
import {
  cloneWorkspace,
  normalizeWorkspace,
  validateWorkspace,
  type Workspace,
} from "./schema";
import { downloadDocumentBlob, removeDocuments, sanitizeFileName, uploadDocumentBytes } from "./documents";
import { todayIso } from "./format";
import { RECORD_KEYS, WORKSPACE_LIMITS, type RecordKey } from "./types";

export const EXPORT_APP = "admitpilot-standalone";
export const EXPORT_VERSION = 1;
const MAX_FULL_BACKUP_BYTES = 150_000_000;
const MAX_IMPORT_TEXT_LENGTH = 210_000_000;

export interface MetadataExport {
  app: typeof EXPORT_APP;
  kind: "metadata";
  version: typeof EXPORT_VERSION;
  exportedAt: string;
  data: Workspace;
}

export interface BackupFileEntry {
  documentId: string;
  fileName: string;
  size: number;
  base64: string;
}

export interface FullBackup {
  app: typeof EXPORT_APP;
  kind: "full";
  version: typeof EXPORT_VERSION;
  exportedAt: string;
  data: Workspace;
  files: BackupFileEntry[];
}

export interface PreparedImportFile {
  documentId: string;
  fileName: string;
  size: number;
  bytes: Uint8Array;
}

export interface ImportPreview {
  sourceKind: "metadata" | "full" | "legacy";
  version: number;
  exportedAt: string | null;
  workspace: Workspace;
  files: PreparedImportFile[];
  counts: Record<RecordKey, number>;
  warnings: string[];
}

export function countRecords(workspace: Workspace): Record<RecordKey, number> {
  const counts = {} as Record<RecordKey, number>;
  for (const key of RECORD_KEYS) counts[key] = workspace[key].length;
  return counts;
}

function stripFileMetadata(workspace: Workspace): void {
  for (const doc of workspace.documents) {
    delete doc.fileId;
    delete doc.fileName;
    delete doc.fileSize;
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  if (base64.length === 0) return new Uint8Array(0);
  if (base64.length > Math.ceil(WORKSPACE_LIMITS.maxFileBytes / 3) * 4 + 8) {
    throw new Error("File exceeds the 10 MB limit.");
  }
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error("File data is not valid base64.");
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Metadata-only export: record fields, no document bytes or storage references. */
export function buildMetadataExport(workspace: Workspace, now: Date = new Date()): MetadataExport {
  const data = cloneWorkspace(validateWorkspace(workspace));
  stripFileMetadata(data);
  return {
    app: EXPORT_APP,
    kind: "metadata",
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    data,
  };
}

/** Full backup: workspace plus base64-encoded contents of uploaded documents. */
export async function buildFullBackup(
  client: SupabaseClient,
  userId: string,
  workspace: Workspace,
  onProgress?: (done: number, total: number) => void,
  now: Date = new Date()
): Promise<{ backup: FullBackup; warnings: string[] }> {
  const data = cloneWorkspace(validateWorkspace(workspace));
  const files: BackupFileEntry[] = [];
  const warnings: string[] = [];
  const docsWithFiles = data.documents.filter((doc) => Boolean(doc.fileId));
  let totalBytes = 0;

  for (let index = 0; index < docsWithFiles.length; index += 1) {
    const doc = docsWithFiles[index];
    if (!doc || !doc.fileId) continue;
    onProgress?.(index, docsWithFiles.length);
    try {
      const blob = await downloadDocumentBlob(client, userId, doc.fileId);
      const buffer = await blob.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (bytes.byteLength <= 0 || bytes.byteLength > WORKSPACE_LIMITS.maxFileBytes) {
        throw new Error("file size is outside the supported range");
      }
      totalBytes += bytes.byteLength;
      if (totalBytes > MAX_FULL_BACKUP_BYTES) {
        throw new Error(
          "This workspace contains more than 150 MB of attachments. Export a metadata-only file or download documents individually."
        );
      }
      files.push({
        documentId: doc.id,
        fileName: doc.fileName || sanitizeFileName(doc.title),
        size: bytes.byteLength,
        base64: bytesToBase64(bytes),
      });
    } catch (error) {
      if (error instanceof Error && /more than 150 MB/.test(error.message)) throw error;
      warnings.push(
        `The file for "${doc.title}" could not be read and was left out of the backup. Upload it again after restoring.`
      );
      delete doc.fileId;
      delete doc.fileName;
      delete doc.fileSize;
    }
  }
  onProgress?.(docsWithFiles.length, docsWithFiles.length);
  return {
    backup: {
      app: EXPORT_APP,
      kind: "full",
      version: EXPORT_VERSION,
      exportedAt: now.toISOString(),
      data,
      files,
    },
    warnings,
  };
}

export function downloadJsonFile(filename: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 6000);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function prepareVersionedWorkspace(
  data: unknown,
  kind: "metadata" | "full",
  rawFiles: unknown,
  warnings: string[]
): { workspace: Workspace; files: PreparedImportFile[] } {
  const workspace = normalizeWorkspace(data);
  const files: PreparedImportFile[] = [];

  if (kind === "metadata") {
    warnings.push(
      "This is a metadata-only export and does not contain uploaded files. Document records are restored without attachments, so original files must be uploaded again."
    );
    stripFileMetadata(workspace);
    return { workspace, files };
  }

  if (rawFiles !== undefined && !Array.isArray(rawFiles)) {
    throw new Error("Invalid backup: files must be a list.");
  }
  const entries = Array.isArray(rawFiles) ? rawFiles : [];
  const filesByDocument = new Map<string, { fileName: string; bytes: Uint8Array }>();
  for (const entry of entries) {
    if (
      !isPlainObject(entry) ||
      typeof entry.documentId !== "string" ||
      typeof entry.fileName !== "string" ||
      typeof entry.size !== "number" ||
      typeof entry.base64 !== "string" ||
      !Number.isFinite(entry.size)
    ) {
      warnings.push("A malformed file entry in the backup was skipped.");
      continue;
    }
    if (filesByDocument.has(entry.documentId)) {
      warnings.push(`Duplicate file entry for document ${entry.documentId} was skipped.`);
      continue;
    }
    try {
      const bytes = base64ToBytes(entry.base64);
      if (bytes.byteLength <= 0 || bytes.byteLength > WORKSPACE_LIMITS.maxFileBytes) {
        throw new Error("file size out of range");
      }
      if (bytes.byteLength !== entry.size) throw new Error("size mismatch");
      filesByDocument.set(entry.documentId, {
        fileName: sanitizeFileName(entry.fileName),
        bytes,
      });
    } catch {
      warnings.push(`The file "${sanitizeFileName(entry.fileName)}" is unreadable or invalid and was skipped.`);
    }
  }

  for (const doc of workspace.documents) {
    if (!doc.fileId) continue;
    const file = filesByDocument.get(doc.id);
    if (!file) {
      warnings.push(`No file data found for "${doc.title}". The document record is kept without an attachment.`);
      delete doc.fileId;
      delete doc.fileName;
      delete doc.fileSize;
      continue;
    }
    files.push({
      documentId: doc.id,
      fileName: file.fileName,
      size: file.bytes.byteLength,
      bytes: file.bytes,
    });
  }
  return { workspace, files };
}

/**
 * Validates an export/backup file and returns a preview without touching the
 * user's workspace. Accepts:
 *  - versioned metadata-only exports from this edition
 *  - versioned full backups (with embedded files)
 *  - raw legacy JSON exports from the original ChatGPT Sites edition
 */
export function parseImportText(text: string): ImportPreview {
  if (text.length > MAX_IMPORT_TEXT_LENGTH) throw new Error("This import file is too large to process.");
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("This file is not valid JSON. Choose an AdmitPilot export or backup file.");
  }
  if (!isPlainObject(payload)) throw new Error("This file does not contain an AdmitPilot workspace.");

  const warnings: string[] = [];

  if ("app" in payload || "kind" in payload || "version" in payload) {
    if (payload.app !== EXPORT_APP) {
      throw new Error("This file was not created by the AdmitPilot standalone edition.");
    }
    if (typeof payload.version !== "number" || !Number.isInteger(payload.version)) {
      throw new Error("This export is missing a valid version number.");
    }
    if (payload.version > EXPORT_VERSION) {
      throw new Error("This file was created by a newer version of AdmitPilot. Update the app before importing it.");
    }
    if (payload.version !== EXPORT_VERSION) throw new Error("Unsupported export version.");
    if (payload.kind !== "metadata" && payload.kind !== "full") {
      throw new Error("Unknown export kind. Choose a metadata export or a full backup.");
    }
    const kind = payload.kind;
    const prepared = prepareVersionedWorkspace(payload.data, kind, payload.files, warnings);
    return {
      sourceKind: kind,
      version: payload.version,
      exportedAt: typeof payload.exportedAt === "string" ? payload.exportedAt : null,
      workspace: prepared.workspace,
      files: prepared.files,
      counts: countRecords(prepared.workspace),
      warnings,
    };
  }

  // Legacy export from the original Cloudflare/ChatGPT Sites edition: a plain
  // workspace object. Files stay in the original edition and cannot be moved.
  const hasLegacyShape = RECORD_KEYS.some((key) => Array.isArray(payload[key]));
  if (!hasLegacyShape) {
    throw new Error("This file does not contain an AdmitPilot workspace.");
  }
  const workspace = normalizeWorkspace(payload);
  if (workspace.documents.some((doc) => doc.fileId)) {
    warnings.push(
      "Legacy exports contain file references only. Attachments stay in the original edition and must be uploaded again here."
    );
  }
  stripFileMetadata(workspace);
  warnings.push("Legacy export imported. Review your university requirements and profile fields after restoring.");
  return {
    sourceKind: "legacy",
    version: 0,
    exportedAt: null,
    workspace,
    files: [],
    counts: countRecords(workspace),
    warnings,
  };
}

export interface MergeResult {
  workspace: Workspace;
  addedCounts: Record<RecordKey, number>;
  skippedDuplicates: number;
  files: PreparedImportFile[];
}

/**
 * Computes the workspace that would result from importing, without saving.
 * - replace: imported workspace replaces the current one (profile included).
 * - merge: imported records with an ID that already exists are skipped; the
 *   current profile is kept and missing fields are filled from the import.
 */
export function mergeWorkspace(
  current: Workspace,
  preview: ImportPreview,
  mode: "replace" | "merge"
): MergeResult {
  const addedCounts = {} as Record<RecordKey, number>;
  for (const key of RECORD_KEYS) addedCounts[key] = 0;

  if (mode === "replace") {
    const workspace = cloneWorkspace(preview.workspace);
    const documentIds = new Set(workspace.documents.filter((doc) => doc.fileId).map((doc) => doc.id));
    return {
      workspace: validateWorkspace(workspace),
      addedCounts: countRecords(workspace),
      skippedDuplicates: 0,
      files: preview.files.filter((file) => documentIds.has(file.documentId)),
    };
  }

  const workspace = cloneWorkspace(current);
  let skippedDuplicates = 0;

  // 1. Applications first so later records can validate university links.
  const appIds = new Set(workspace.applications.map((app) => app.id));
  for (const imported of preview.workspace.applications) {
    if (appIds.has(imported.id)) {
      skippedDuplicates += 1;
      continue;
    }
    workspace.applications.push(structuredClone(imported));
    appIds.add(imported.id);
    addedCounts.applications += 1;
  }

  // 2. Every other collection: skip duplicate IDs, keep university links valid.
  for (const key of RECORD_KEYS) {
    if (key === "applications") continue;
    const ids = new Set(workspace[key].map((record) => record.id));
    for (const imported of preview.workspace[key]) {
      if (ids.has(imported.id)) {
        skippedDuplicates += 1;
        continue;
      }
      const copy = structuredClone(imported) as Record<string, string | undefined> & { id: string };
      if (copy.application && !appIds.has(copy.application)) delete copy.application;
      if (key === "documents") {
        if (copy.fileId) {
          const hasFile =
            preview.files.some((file) => file.documentId === copy.id) && !fileIdOwners(workspace).has(copy.fileId);
          if (!hasFile) {
            delete copy.fileId;
            delete copy.fileName;
            delete copy.fileSize;
          }
        }
      }
      (workspace[key] as Array<typeof copy>).push(copy);
      ids.add(copy.id);
      addedCounts[key] += 1;
    }
  }

  // Fill missing profile fields from the import without overwriting current values.
  const profile = workspace.profile as Record<string, string | undefined>;
  for (const [field, value] of Object.entries(preview.workspace.profile)) {
    if (typeof value === "string" && value !== "" && !profile[field]) profile[field] = value;
  }

  const files = preview.files.filter((file) => {
    const doc = workspace.documents.find((item) => item.id === file.documentId);
    const importedDoc = preview.workspace.documents.find((item) => item.id === file.documentId);
    return Boolean(doc?.fileId && importedDoc?.fileId && doc.fileId === importedDoc.fileId);
  });

  return {
    workspace: validateWorkspace(workspace),
    addedCounts,
    skippedDuplicates,
    files,
  };
}

function fileIdOwners(workspace: Workspace): Set<string> {
  return new Set(
    workspace.documents.map((doc) => doc.fileId).filter((id): id is string => Boolean(id))
  );
}

export class BackupUploadError extends Error {
  readonly failedCleanupIds: string[];
  constructor(message: string, failedCleanupIds: string[]) {
    super(message);
    this.name = "BackupUploadError";
    this.failedCleanupIds = failedCleanupIds;
  }
}

/**
 * Uploads imported backup files under fresh UUID paths (so an import can never
 * overwrite existing objects) and rewrites document records to point at them.
 * On any failure, already-uploaded files are removed best-effort and any
 * uncleaned IDs are attached so the caller can enqueue them for retry.
 */
export async function uploadImportedFiles(
  client: SupabaseClient,
  userId: string,
  workspace: Workspace,
  files: PreparedImportFile[]
): Promise<{ workspace: Workspace; uploadedFileIds: string[] }> {
  const next = cloneWorkspace(validateWorkspace(workspace));
  const uploadedFileIds: string[] = [];
  try {
    for (const file of files) {
      const doc = next.documents.find((item) => item.id === file.documentId);
      if (!doc || !doc.fileId) continue;
      const newFileId = crypto.randomUUID();
      await uploadDocumentBytes(client, userId, newFileId, file.bytes);
      uploadedFileIds.push(newFileId);
      doc.fileId = newFileId;
      doc.fileName = sanitizeFileName(file.fileName || doc.fileName || "document");
      doc.fileSize = String(file.bytes.byteLength);
    }
  } catch (error) {
    const cleanup = await removeDocuments(client, userId, uploadedFileIds);
    if (cleanup.failedIds.length > 0) {
      const msg = error instanceof Error ? error.message : "Could not upload imported documents.";
      throw new BackupUploadError(msg, cleanup.failedIds);
    }
    throw error;
  }
  return { workspace: validateWorkspace(next), uploadedFileIds };
}

export async function cleanupFiles(
  client: SupabaseClient,
  userId: string,
  fileIds: string[]
): Promise<{ failedIds: string[] }> {
  return removeDocuments(client, userId, fileIds);
}

export function exportFileStamp(now: Date = new Date()): string {
  return todayIso(now);
}
