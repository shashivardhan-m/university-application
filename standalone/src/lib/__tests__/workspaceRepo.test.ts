import { describe, expect, it } from "vitest";
import {
  mapWorkspaceError,
  saveWorkspace,
  WorkspaceConflictError,
  WorkspaceNetworkError,
  WorkspacePermissionError,
  WorkspaceSessionError,
} from "../workspaceRepo";
import { makeWorkspace } from "../../test/factories";

describe("mapWorkspaceError", () => {
  it("passes through already-mapped workspace errors", () => {
    for (const error of [
      new WorkspaceConflictError(),
      new WorkspaceNetworkError(),
      new WorkspacePermissionError(),
      new WorkspaceSessionError(),
    ]) {
      expect(mapWorkspaceError(error)).toBe(error);
    }
  });

  it("maps fetch/network failures and timeouts", () => {
    expect(mapWorkspaceError(new TypeError("Failed to fetch"))).toBeInstanceOf(WorkspaceNetworkError);
    expect(mapWorkspaceError({ message: "fetch failed" })).toBeInstanceOf(WorkspaceNetworkError);
    expect(mapWorkspaceError({ message: "timeout" })).toBeInstanceOf(WorkspaceNetworkError);
    expect(mapWorkspaceError({ code: "57014", message: "canceling statement" })).toBeInstanceOf(WorkspaceNetworkError);
    expect(mapWorkspaceError({ status: 503 })).toBeInstanceOf(WorkspaceNetworkError);
  });

  it("maps conflicts, session failures and permission failures", () => {
    expect(mapWorkspaceError({ code: "23505", message: "duplicate key" })).toBeInstanceOf(WorkspaceConflictError);
    expect(mapWorkspaceError({ code: "PGRST301", message: "JWT expired" })).toBeInstanceOf(WorkspaceSessionError);
    expect(mapWorkspaceError({ code: "PGRST303" })).toBeInstanceOf(WorkspaceSessionError);
    expect(mapWorkspaceError({ status: 401 })).toBeInstanceOf(WorkspaceSessionError);
    expect(mapWorkspaceError({ message: "invalid refresh token" })).toBeInstanceOf(WorkspaceSessionError);
    expect(mapWorkspaceError({ code: "42501" })).toBeInstanceOf(WorkspacePermissionError);
    expect(mapWorkspaceError({ message: 'new row violates row-level security policy for table "x"' })).toBeInstanceOf(
      WorkspacePermissionError
    );
    expect(mapWorkspaceError({ status: 403 })).toBeInstanceOf(WorkspacePermissionError);
  });

  it("maps server-side validation and size errors to actionable messages", () => {
    expect(mapWorkspaceError({ code: "23514", message: "constraint" }).message).toMatch(/rejected this workspace/i);
    expect(mapWorkspaceError({ code: "22P02" }).message).toMatch(/rejected this workspace/i);
    expect(mapWorkspaceError({ code: "54000" }).message).toMatch(/too large/i);
    expect(mapWorkspaceError({ status: 413 }).message).toMatch(/too large/i);
  });

  it("summarizes unknown server errors safely", () => {
    expect(mapWorkspaceError({ message: "Something odd happened" }).message).toBe(
      "Could not save the workspace: Something odd happened"
    );
    expect(mapWorkspaceError({ message: "x".repeat(500) }).message.length).toBeLessThanOrEqual(230);
    expect(mapWorkspaceError(null).message).toBe("Could not save the workspace. Please try again.");
    expect(mapWorkspaceError({}).message).toBe("Could not save the workspace. Please try again.");
  });
});

describe("saveWorkspace argument guards", () => {
  it("rejects invalid revisions before any network call", async () => {
    const client = { from: () => { throw new Error("should not be called"); } } as never;
    for (const revision of [-1, 1.5, Number.NaN]) {
      await expect(saveWorkspace(client, "00000000-0000-4000-8000-000000000000", makeWorkspace(), revision)).rejects.toThrow(
        /Invalid workspace revision/
      );
    }
  });
});
