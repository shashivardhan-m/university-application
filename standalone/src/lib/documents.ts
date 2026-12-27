import type { SupabaseClient } from "@supabase/supabase-js";
import { UUID_REGEX } from "./schema";
import {
  ALLOWED_DOCUMENT_EXTENSIONS,
  ALLOWED_DOCUMENT_MIME_TYPES,
  RECORD_LIMITS,
  WORKSPACE_LIMITS,
} from "./types";

export const DOCUMENT_BUCKET = "admitpilot-documents";

export class DocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumentError";
  }
}

interface StorageLikeError {
  message?: string;
  statusCode?: string | number;
  status?: number;
  name?: string;
}

function mapStorageError(error: unknown): DocumentError {
  if (error instanceof DocumentError) return error;
  if (!error || typeof error !== "object") return new DocumentError("The file request failed. Please try again.");
  const e = error as StorageLikeError;
  const status = Number(e.statusCode ?? e.status ?? 0);
  const message = e.message ?? "";
  if (
    e.name === "TypeError" ||
    (status === 0 && /failed to fetch|network|fetch failed|load failed|timeout/i.test(message))
  ) {
    return new DocumentError("Could not reach file storage. Check your connection and try again.");
  }
  if (/document count limit|file quota exceeded|500 files/i.test(message)) {
    return new DocumentError("Document limit reached (500 files per account). Remove old attachments before uploading more.");
  }
  if (/storage limit|storage quota|250 mb/i.test(message)) {
    return new DocumentError("Storage quota reached (250 MB per account). Remove old attachments before uploading more.");
  }
  if (status === 404 || /not found|does not exist/i.test(message)) {
    return new DocumentError("This file is no longer available in storage.");
  }
  if (status === 403 || status === 401 || /row-level security|not authorized|permission|jwt/i.test(message)) {
    return new DocumentError("You do not have permission to access this file.");
  }
  if (status === 413 || /too large|exceeded the maximum/i.test(message)) {
    return new DocumentError("The file is too large. The maximum size is 10 MB.");
  }
  if (status === 409 || /already exists|duplicate/i.test(message)) {
    return new DocumentError("A file with this identifier already exists. Retry the upload.");
  }
  if (status === 429 || /rate limit/i.test(message)) {
    return new DocumentError("Too many file requests. Wait a moment and try again.");
  }
  return new DocumentError("The file request failed. Please try again.");
}

function isAllowedMime(type: string): boolean {
  const normalized = type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!normalized) return true;
  return (ALLOWED_DOCUMENT_MIME_TYPES as readonly string[]).includes(normalized);
}

/**
 * Produces a safe display/download filename: no path segments, no control
 * characters, no trailing dots/spaces and bounded length (extension kept).
 */
export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  let name = base.replace(/[\u0000-\u001f\u007f]/g, "").replace(/[. ]+$/g, "").trim();
  if (!name || name === "." || name === "..") name = "document";
  if (name.length > 200) {
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 ? name.slice(dot).slice(0, 16) : "";
    name = `${name.slice(0, Math.max(1, 200 - ext.length))}${ext}`;
  }
  return name;
}

export function fileExtension(name: string): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(name);
  return match?.[1]?.toLowerCase() ?? "";
}

export type FileValidationResult =
  | { ok: true; name: string; size: number }
  | { ok: false; error: string };

export function validateDocumentFile(
  file: Pick<File, "name" | "size" | "type">
): FileValidationResult {
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: "Choose a non-empty file." };
  }
  if (file.size > WORKSPACE_LIMITS.maxFileBytes) {
    return { ok: false, error: "File is too large. The maximum size is 10 MB." };
  }
  const name = sanitizeFileName(file.name);
  const ext = fileExtension(name);
  if (!ext || !(ALLOWED_DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) {
    return {
      ok: false,
      error: `Unsupported file type${ext ? ` ".${ext}"` : ""}. Allowed formats: PDF, DOC, DOCX, ODT, RTF, TXT, PNG, JPG, WEBP.`,
    };
  }
  if (!isAllowedMime(file.type)) {
    return { ok: false, error: "This file's content type is not a supported document format." };
  }
  return { ok: true, name, size: file.size };
}

export function assertUuid(value: string, label: string): void {
  if (typeof value !== "string" || !UUID_REGEX.test(value)) {
    throw new DocumentError(`Invalid ${label}.`);
  }
}

/** Storage paths are always `<auth uid>/<file uuid>`; never derived from user file names. */
export function documentStoragePath(userId: string, fileId: string): string {
  assertUuid(userId, "account identifier");
  assertUuid(fileId, "file identifier");
  return `${userId}/${fileId}`;
}

export interface UploadedDocument {
  id: string;
  name: string;
  size: number;
}

export async function uploadDocument(
  client: SupabaseClient,
  userId: string,
  file: File,
  existingFileCount = 0
): Promise<UploadedDocument> {
  assertUuid(userId, "account identifier");
  if (existingFileCount >= Math.min(RECORD_LIMITS.documents, WORKSPACE_LIMITS.maxFilesPerUser)) {
    throw new DocumentError(
      `Document limit reached (${RECORD_LIMITS.documents} files). Remove an old attachment before uploading another.`
    );
  }
  const validation = validateDocumentFile(file);
  if (!validation.ok) throw new DocumentError(validation.error);

  const fileId = crypto.randomUUID();
  const path = documentStoragePath(userId, fileId);
  // Re-wrap with a neutral content type and sanitized name so the storage
  // provider never stores or serves the upload as active content (HTML, SVG…).
  const neutral = new File([file], validation.name, { type: "application/octet-stream" });
  const { error } = await client.storage.from(DOCUMENT_BUCKET).upload(path, neutral, {
    upsert: false,
    contentType: "application/octet-stream",
    cacheControl: "0",
  });
  if (error) throw mapStorageError(error);
  return { id: fileId, name: validation.name, size: validation.size };
}

export async function uploadDocumentBytes(
  client: SupabaseClient,
  userId: string,
  fileId: string,
  bytes: Uint8Array
): Promise<void> {
  if (bytes.byteLength <= 0 || bytes.byteLength > WORKSPACE_LIMITS.maxFileBytes) {
    throw new DocumentError("File must be non-empty and no larger than 10 MB.");
  }
  const path = documentStoragePath(userId, fileId);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: "application/octet-stream" });
  const { error } = await client.storage.from(DOCUMENT_BUCKET).upload(path, blob, {
    upsert: false,
    contentType: "application/octet-stream",
    cacheControl: "0",
  });
  if (error) throw mapStorageError(error);
}

export async function removeDocument(
  client: SupabaseClient,
  userId: string,
  fileId: string
): Promise<void> {
  const path = documentStoragePath(userId, fileId);
  const { error } = await client.storage.from(DOCUMENT_BUCKET).remove([path]);
  if (error) throw mapStorageError(error);
}

export async function removeDocuments(
  client: SupabaseClient,
  userId: string,
  fileIds: string[]
): Promise<{ failedIds: string[]; error?: string }> {
  const failedIds: string[] = [];
  for (const fileId of fileIds) {
    try {
      await removeDocument(client, userId, fileId);
    } catch {
      failedIds.push(fileId);
    }
  }
  return failedIds.length > 0
    ? { failedIds, error: `${failedIds.length} file${failedIds.length === 1 ? "" : "s"} could not be cleaned up and will be retried later.` }
    : { failedIds: [] };
}

export async function downloadDocumentBlob(
  client: SupabaseClient,
  userId: string,
  fileId: string
): Promise<Blob> {
  const path = documentStoragePath(userId, fileId);
  const { data, error } = await client.storage.from(DOCUMENT_BUCKET).download(path);
  if (error || !data) throw mapStorageError(error ?? new Error("File unavailable"));
  return data;
}

export async function downloadDocument(
  client: SupabaseClient,
  userId: string,
  fileId: string,
  displayName: string
): Promise<void> {
  const data = await downloadDocumentBlob(client, userId, fileId);
  const safeName = sanitizeFileName(displayName || "document");
  const blob = new Blob([data], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeName;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 6000);
}
