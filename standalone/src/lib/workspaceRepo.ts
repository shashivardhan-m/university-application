import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeWorkspace, validateWorkspace, type Workspace } from "./schema";

export const WORKSPACE_TABLE = "admitpilot_workspaces";

export class WorkspaceConflictError extends Error {
  readonly latestRevision: number | null;
  constructor(message = "This workspace was changed in another tab or device.", latestRevision: number | null = null) {
    super(message);
    this.name = "WorkspaceConflictError";
    this.latestRevision = latestRevision;
  }
}

export class WorkspaceNetworkError extends Error {
  constructor(message = "Could not reach the server. Your changes are still here — check your connection and retry.") {
    super(message);
    this.name = "WorkspaceNetworkError";
  }
}

export class WorkspacePermissionError extends Error {
  constructor(message = "You do not have permission to access this workspace.") {
    super(message);
    this.name = "WorkspacePermissionError";
  }
}

export class WorkspaceSessionError extends Error {
  constructor(message = "Your session has expired. Sign in again to continue.") {
    super(message);
    this.name = "WorkspaceSessionError";
  }
}

interface PostgrestLikeError {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
  status?: number;
}

function isNetworkFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: string; message?: string; status?: number };
  if (e.name === "TypeError" || e.name === "AbortError") return true;
  if (typeof e.status === "number" && e.status > 0) return false;
  return /failed to fetch|network|fetch failed|load failed|timeout|econn|enotfound|offline/i.test(
    e.message ?? ""
  );
}

function isSessionFailure(error: PostgrestLikeError): boolean {
  return (
    error.code === "PGRST301" ||
    error.code === "PGRST303" ||
    error.status === 401 ||
    /jwt expired|invalid jwt|not authenticated|refresh token/i.test(error.message ?? "")
  );
}

export function mapWorkspaceError(error: unknown): Error {
  if (
    error instanceof WorkspaceConflictError ||
    error instanceof WorkspaceNetworkError ||
    error instanceof WorkspacePermissionError ||
    error instanceof WorkspaceSessionError
  ) {
    return error;
  }
  if (isNetworkFailure(error)) return new WorkspaceNetworkError();
  const e = (error ?? {}) as PostgrestLikeError;
  if (e.code === "23505") return new WorkspaceConflictError();
  if (isSessionFailure(e)) return new WorkspaceSessionError();
  if (
    e.code === "42501" ||
    e.code === "PGRST302" ||
    e.status === 403 ||
    /row-level security|permission denied|not authorized/i.test(e.message ?? "")
  ) {
    return new WorkspacePermissionError();
  }
  if (e.code === "23514" || e.code === "22P02" || e.code === "23502") {
    return new Error("The server rejected this workspace because some data is invalid. Check highlighted values and try again.");
  }
  if (e.code === "54000" || e.status === 413 || /too large|payload/i.test(e.message ?? "")) {
    return new Error("The workspace is too large to save. Remove old records or attachments and try again.");
  }
  if (e.code === "57014" || e.status === 408 || e.status === 503) {
    return new WorkspaceNetworkError("The server took too long to respond. Your changes are still here — try again.");
  }
  const message = typeof e.message === "string" ? e.message.slice(0, 200) : "";
  return new Error(message ? `Could not save the workspace: ${message}` : "Could not save the workspace. Please try again.");
}

function normalizeError(error: unknown): Error {
  if (error instanceof Error) return error;
  return mapWorkspaceError(error);
}

export interface LoadedWorkspace {
  workspace: Workspace | null;
  revision: number;
}

export async function loadWorkspace(
  client: SupabaseClient,
  userId: string
): Promise<LoadedWorkspace> {
  const { data, error } = await client
    .from(WORKSPACE_TABLE)
    .select("data,revision")
    .eq("owner", userId)
    .maybeSingle();

  if (error) throw normalizeError(mapWorkspaceError(error));
  if (!data) return { workspace: null, revision: 0 };

  const row = data as { data: unknown; revision: unknown };
  const revision = typeof row.revision === "number" && row.revision > 0 ? row.revision : 1;
  return { workspace: normalizeWorkspace(row.data), revision };
}

/**
 * Atomic optimistic-concurrency save. The UPDATE only matches when the stored
 * revision equals the revision the client edited, and moves it forward by one.
 * A missing result means another tab/device saved first -> WorkspaceConflictError.
 */
export async function saveWorkspace(
  client: SupabaseClient,
  userId: string,
  next: Workspace,
  revision: number
): Promise<number> {
  if (!Number.isInteger(revision) || revision < 0) {
    throw new Error("Invalid workspace revision.");
  }
  const data = validateWorkspace(next);

  if (revision === 0) {
    const { data: inserted, error } = await client
      .from(WORKSPACE_TABLE)
      .insert({ owner: userId, data, revision: 1 })
      .select("revision")
      .single();
    if (error) throw normalizeError(mapWorkspaceError(error));
    const savedRevision = (inserted as { revision?: unknown } | null)?.revision;
    if (savedRevision !== 1) throw new Error("Unexpected revision returned by the server.");
    return 1;
  }

  const { data: updated, error } = await client
    .from(WORKSPACE_TABLE)
    .update({ data, revision: revision + 1 })
    .eq("owner", userId)
    .eq("revision", revision)
    .select("revision")
    .maybeSingle();

  if (error) throw normalizeError(mapWorkspaceError(error));
  if (!updated) throw new WorkspaceConflictError();
  const savedRevision = (updated as { revision?: unknown }).revision;
  if (savedRevision !== revision + 1) throw new Error("Unexpected revision returned by the server.");
  return savedRevision;
}
