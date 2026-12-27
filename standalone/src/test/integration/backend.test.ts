// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { startFakeSupabaseServer, type FakeSupabaseServer } from "../../../test-support/fakeSupabaseServer";
import { createSupabaseClient } from "../../lib/supabase";
import {
  loadWorkspace,
  saveWorkspace,
  WorkspaceConflictError,
  WorkspaceNetworkError,
  WorkspacePermissionError,
  WorkspaceSessionError,
  WORKSPACE_TABLE,
} from "../../lib/workspaceRepo";
import {
  DOCUMENT_BUCKET,
  DocumentError,
  downloadDocumentBlob,
  removeDocument,
  removeDocuments,
  sanitizeFileName,
  uploadDocument,
  uploadDocumentBytes,
} from "../../lib/documents";
import {
  buildFullBackup,
  buildMetadataExport,
  parseImportText,
  uploadImportedFiles,
  cleanupFiles,
} from "../../lib/backup";
import { WorkspaceValidationError } from "../../lib/schema";
import { makeApplication, makeDocumentWithFile, makeTask, makeWorkspace } from "../factories";

let server: FakeSupabaseServer;

function client(options: { persistSession?: boolean } = {}): SupabaseClient {
  return createSupabaseClient(
    { url: server.url, publishableKey: server.publishableKey, googleEnabled: false },
    { persistSession: options.persistSession ?? false }
  );
}

async function postJson<T>(path: string, body: unknown = {}): Promise<T> {
  const response = await fetch(`${server.url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await response.json()) as T;
}

async function seedConfirmedUser(email: string, password = "Sup3rSecret!42"): Promise<string> {
  const seeded = await postJson<{ id: string }>("/__test__/seed-user", { email, password, confirmed: true });
  return seeded.id;
}

async function signedInClient(email: string, password = "Sup3rSecret!42"): Promise<{ client: SupabaseClient; userId: string }> {
  const supabase = client();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw error ?? new Error("no session");
  return { client: supabase, userId: data.session.user.id };
}

beforeAll(async () => {
  server = await startFakeSupabaseServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(() => {
  server.reset();
});

describe("auth integration against the fake Supabase server", () => {
  it("signs up, requires email confirmation, verifies the link and exchanges the PKCE code", async () => {
    const supabase = client();
    const email = "new.student@example.com";
    const { data, error } = await supabase.auth.signUp({
      email,
      password: "Str0ngPass!23",
      options: { emailRedirectTo: "http://localhost:5173/" },
    });
    expect(error).toBeNull();
    expect(data.session).toBeNull();
    expect(data.user?.email).toBe(email);

    // Unconfirmed users cannot sign in and get an actionable error.
    const unconfirmed = await supabase.auth.signInWithPassword({ email, password: "Str0ngPass!23" });
    expect(unconfirmed.error?.code).toBe("email_not_confirmed");

    const outbox = server.outbox.filter((entry) => entry.email === email);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.type).toBe("signup");

    // Opening the emailed verification URL redirects back with a PKCE code.
    const verify = await fetch(outbox[0]!.verifyUrl, { redirect: "manual" });
    expect(verify.status).toBe(302);
    const location = verify.headers.get("location") ?? "";
    const callback = new URL(location);
    expect(callback.origin).toBe("http://localhost:5173");
    const code = callback.searchParams.get("code");
    expect(code).toBeTruthy();

    // Reusing a consumed email link fails.
    const reused = await fetch(outbox[0]!.verifyUrl, { redirect: "manual" });
    expect(reused.headers.get("location") ?? "").toContain("error_code=otp_expired");

    const exchanged = await supabase.auth.exchangeCodeForSession(code as string);
    expect(exchanged.error).toBeNull();
    expect(exchanged.data.session?.user.email).toBe(email);
    expect(exchanged.data.session?.user.email_confirmed_at).toBeTruthy();

    // Session is persisted in storage under the app-specific key and can be restored.
    const stored = await supabase.auth.getSession();
    expect(stored.data.session?.user.email).toBe(email);
  });

  it("rejects wrong passwords, unknown accounts and replayed codes", async () => {
    await seedConfirmedUser("known@example.com");
    const supabase = client();
    const wrong = await supabase.auth.signInWithPassword({ email: "known@example.com", password: "WrongPass123" });
    expect(wrong.error?.code).toBe("invalid_credentials");
    const unknown = await supabase.auth.signInWithPassword({ email: "nobody@example.com", password: "WrongPass123" });
    expect(unknown.error?.message).toBeTruthy();

    const replay = await supabase.auth.exchangeCodeForSession("not-a-real-code");
    expect(replay.error).not.toBeNull();
  });

  it("supports resend confirmation, password reset and password update with token rotation", async () => {
    const supabase = client();
    const email = "recover@example.com";
    await supabase.auth.signUp({ email, password: "OldPassw0rd!", options: { emailRedirectTo: "http://localhost:5173/" } });

    const resend = await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo: "http://localhost:5173/" } });
    expect(resend.error).toBeNull();
    const signupLinks = server.outbox.filter((entry) => entry.email === email && entry.type === "signup");
    expect(signupLinks.length).toBeGreaterThanOrEqual(2);

    // Confirm using the newest link so login works.
    const verifyLink = await fetch(signupLinks[0]!.verifyUrl, { redirect: "manual" });
    const code = new URL(verifyLink.headers.get("location") ?? "").searchParams.get("code") as string;
    const session = await supabase.auth.exchangeCodeForSession(code);
    expect(session.error).toBeNull();
    expect(session.data.session?.user.email).toBe(email);

    const oldRefresh = session.data.session?.refresh_token as string;
    const refreshed = await supabase.auth.refreshSession({ refresh_token: oldRefresh });
    expect(refreshed.error).toBeNull();
    expect(refreshed.data.session?.access_token).not.toBe(session.data.session?.access_token);
    // Rotated refresh tokens cannot be replayed.
    const replayRefresh = await supabase.auth.refreshSession({ refresh_token: oldRefresh });
    expect(replayRefresh.error).not.toBeNull();

    const reset = await supabase.auth.resetPasswordForEmail(email, { redirectTo: "http://localhost:5173/" });
    expect(reset.error).toBeNull();
    const recovery = server.outbox.find((entry) => entry.email === email && entry.type === "recovery");
    expect(recovery).toBeTruthy();
    const recoveryVerify = await fetch(recovery!.verifyUrl, { redirect: "manual" });
    const recoveryCode = new URL(recoveryVerify.headers.get("location") ?? "").searchParams.get("code") as string;
    const recoverySession = await supabase.auth.exchangeCodeForSession(recoveryCode);
    expect(recoverySession.error).toBeNull();
    expect((recoverySession.data as { redirectType?: string | null }).redirectType).toBe("recovery");

    const samePassword = await supabase.auth.updateUser({ password: "OldPassw0rd!" });
    expect(samePassword.error?.code).toBe("same_password");
    const updated = await supabase.auth.updateUser({ password: "BrandNewPassw0rd!" });
    expect(updated.error).toBeNull();

    const oldLogin = await client().auth.signInWithPassword({ email, password: "OldPassw0rd!" });
    expect(oldLogin.error).not.toBeNull();
    const newLogin = await client().auth.signInWithPassword({ email, password: "BrandNewPassw0rd!" });
    expect(newLogin.error).toBeNull();
  });

  it("supports verifyOtp token_hash links and legacy implicit sessions", async () => {
    const supabase = client();
    const email = "otp@example.com";
    await supabase.auth.signUp({ email, password: "Str0ngPass!23", options: { emailRedirectTo: "http://localhost:5173/" } });
    const entry = server.outbox.find((item) => item.email === email)!;
    const verified = await supabase.auth.verifyOtp({ token_hash: entry.tokenHash, type: "signup" });
    expect(verified.error).toBeNull();
    expect(verified.data.session?.user.email).toBe(email);

    const implicit = client();
    const result = await implicit.auth.setSession({
      access_token: verified.data.session!.access_token,
      refresh_token: verified.data.session!.refresh_token,
    });
    expect(result.error).toBeNull();
    expect(result.data.session?.user.email).toBe(email);
  });

  it("signs out and rejects expired sessions", async () => {
    await seedConfirmedUser("bye@example.com");
    const { client: supabase } = await signedInClient("bye@example.com");
    expect((await supabase.auth.getSession()).data.session).not.toBeNull();
    const out = await supabase.auth.signOut();
    expect(out.error).toBeNull();
    expect((await supabase.auth.getSession()).data.session).toBeNull();

    const { client: second, userId } = await signedInClient("bye@example.com");
    await postJson("/__test__/expire-sessions");
    await expect(loadWorkspace(second, userId)).rejects.toBeInstanceOf(WorkspaceSessionError);
  });
});

describe("workspace repository integration", () => {
  it("starts empty, inserts at revision 1, updates atomically and persists across sessions", async () => {
    const email = "writer@example.com";
    await seedConfirmedUser(email);
    const { client: a, userId } = await signedInClient(email);

    const initial = await loadWorkspace(a, userId);
    expect(initial).toEqual({ workspace: null, revision: 0 });

    const workspace = makeWorkspace({
      applications: [makeApplication({ id: "app-1", title: "MIT", due: "2027-01-01" })],
      tasks: [makeTask({ application: "app-1" })],
    });
    const rev1 = await saveWorkspace(a, userId, workspace, 0);
    expect(rev1).toBe(1);

    const loaded = await loadWorkspace(a, userId);
    expect(loaded.revision).toBe(1);
    expect(loaded.workspace?.applications[0]?.title).toBe("MIT");

    const changed = { ...loaded.workspace!, tasks: [...loaded.workspace!.tasks, makeTask({ id: "task-2", title: "Pay fee" })] };
    expect(await saveWorkspace(a, userId, changed, 1)).toBe(2);

    // A fresh client (new sign-in) sees the persisted data.
    const { client: b } = await signedInClient(email);
    const reloaded = await loadWorkspace(b, userId);
    expect(reloaded.revision).toBe(2);
    expect(reloaded.workspace?.tasks).toHaveLength(2);
  });

  it("detects stale revisions instead of overwriting newer data", async () => {
    const email = "conflict@example.com";
    await seedConfirmedUser(email);
    const { client: tabA, userId } = await signedInClient(email);
    const { client: tabB } = await signedInClient(email);

    const base = makeWorkspace({ applications: [makeApplication({ title: "Original" })] });
    expect(await saveWorkspace(tabA, userId, base, 0)).toBe(1);

    const loadedA = await loadWorkspace(tabA, userId);
    const loadedB = await loadWorkspace(tabB, userId);
    expect(loadedA.revision).toBe(1);
    expect(loadedB.revision).toBe(1);

    const editA = { ...loadedA.workspace!, applications: [makeApplication({ title: "Edit from tab A" })] };
    const editB = { ...loadedB.workspace!, applications: [makeApplication({ title: "Edit from tab B" })] };
    expect(await saveWorkspace(tabA, userId, editA, 1)).toBe(2);
    await expect(saveWorkspace(tabB, userId, editB, 1)).rejects.toBeInstanceOf(WorkspaceConflictError);
    // Server data is still tab A's version at revision 2.
    const current = await loadWorkspace(tabB, userId);
    expect(current.revision).toBe(2);
    expect(current.workspace?.applications[0]?.title).toBe("Edit from tab A");

    // Reloading and retrying with the fresh revision succeeds.
    expect(await saveWorkspace(tabB, userId, editB, 2)).toBe(3);
  });

  it("rejects invalid data before it reaches the network and rejects invalid server responses", async () => {
    const email = "invalid@example.com";
    await seedConfirmedUser(email);
    const { client: supabase, userId } = await signedInClient(email);
    const bad = { ...makeWorkspace(), applications: [makeApplication({ status: "Bogus" as never })] };
    await expect(saveWorkspace(supabase, userId, bad, 0)).rejects.toBeInstanceOf(WorkspaceValidationError);

    // Bypass the client validator to prove the server constraint is mapped.
    const { error } = await supabase
      .from(WORKSPACE_TABLE)
      .insert({ owner: userId, data: { applications: "nope" }, revision: 1 });
    expect(error?.code).toBe("23514");
    const row = server.workspaces().get(userId);
    expect(row).toBeUndefined();
  });

  it("maps network failures, server timeouts and permission errors without losing the caller's changes", async () => {
    const email = "faults@example.com";
    await seedConfirmedUser(email);
    const { client: supabase, userId } = await signedInClient(email);
    const workspace = makeWorkspace({ applications: [makeApplication()] });
    await saveWorkspace(supabase, userId, workspace, 0);

    const edited = { ...workspace, applications: [makeApplication({ title: "Precious unsaved edit" })] };

    server.addFault({ method: "PATCH", pathIncludes: "/rest/v1/admitpilot_workspaces", mode: "network" });
    await expect(saveWorkspace(supabase, userId, edited, 1)).rejects.toBeInstanceOf(WorkspaceNetworkError);

    server.addFault({ method: "PATCH", pathIncludes: "/rest/v1/admitpilot_workspaces", mode: "status", status: 503 });
    await expect(saveWorkspace(supabase, userId, edited, 1)).rejects.toBeInstanceOf(WorkspaceNetworkError);

    server.addFault({ method: "PATCH", pathIncludes: "/rest/v1/admitpilot_workspaces", mode: "status", status: 403 });
    await expect(saveWorkspace(supabase, userId, edited, 1)).rejects.toBeInstanceOf(WorkspacePermissionError);

    // The caller still holds the edit; the stored row is unchanged.
    expect(edited.applications[0]?.title).toBe("Precious unsaved edit");
    expect((await loadWorkspace(supabase, userId)).workspace?.applications[0]?.title).toBe("Example State University");

    // Retrying once the fault is gone succeeds.
    expect(await saveWorkspace(supabase, userId, edited, 1)).toBe(2);
  });

  it("enforces account isolation for reads and writes", async () => {
    await seedConfirmedUser("alice@example.com");
    await seedConfirmedUser("bob@example.com");
    const { client: alice, userId: aliceId } = await signedInClient("alice@example.com");
    const { client: bob, userId: bobId } = await signedInClient("bob@example.com");

    const aliceWorkspace = makeWorkspace({ applications: [makeApplication({ title: "Alice private university" })] });
    await saveWorkspace(alice, aliceId, aliceWorkspace, 0);
    expect(aliceId).not.toBe(bobId);

    // Bob's normal load never sees Alice's row.
    expect(await loadWorkspace(bob, bobId)).toEqual({ workspace: null, revision: 0 });

    // Even when Bob explicitly asks for Alice's owner id, row-level security returns nothing.
    const peek = await bob.from(WORKSPACE_TABLE).select("data,revision").eq("owner", aliceId);
    expect(peek.error).toBeNull();
    expect(peek.data).toEqual([]);

    // Bob cannot update or overwrite Alice's row.
    const tamper = await bob
      .from(WORKSPACE_TABLE)
      .update({ data: makeWorkspace(), revision: 2 })
      .eq("owner", aliceId)
      .eq("revision", 1)
      .select("revision")
      .maybeSingle();
    expect(tamper.data).toBeNull();
    expect(server.workspaces().get(aliceId)?.revision).toBe(1);

    // Bob cannot insert a row owned by Alice.
    const squat = await bob.from(WORKSPACE_TABLE).insert({ owner: aliceId, data: makeWorkspace(), revision: 1 });
    expect(squat.error?.code).toBe("42501");
    expect(server.workspaces().get(aliceId)?.revision).toBe(1);

    // Bob's own save never collides with Alice's row.
    expect(await saveWorkspace(bob, bobId, makeWorkspace(), 0)).toBe(1);
    expect(server.workspaces().get(aliceId)?.revision).toBe(1);
  });
});

describe("document storage integration", () => {
  it("uploads, downloads and deletes user documents under <uid>/<file uuid>", async () => {
    await seedConfirmedUser("docs@example.com");
    const { client: supabase, userId } = await signedInClient("docs@example.com");
    const payload = new TextEncoder().encode("%PDF-1.4 sample transcript");
    const file = new File([payload], "../../My Transcript (final).PDF", { type: "application/pdf" });

    const uploaded = await uploadDocument(supabase, userId, file, 0);
    expect(uploaded.name).toBe("My Transcript (final).PDF");
    expect(server.storedObjects().has(`${userId}/${uploaded.id}`)).toBe(true);
    // Stored with a neutral content type so browsers never render uploads inline.
    expect(server.storedObjects().get(`${userId}/${uploaded.id}`)?.contentType).toBe("application/octet-stream");

    const blob = await downloadDocumentBlob(supabase, userId, uploaded.id);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(payload);

    await removeDocument(supabase, userId, uploaded.id);
    expect(server.storedObjects().has(`${userId}/${uploaded.id}`)).toBe(false);
    await expect(downloadDocumentBlob(supabase, userId, uploaded.id)).rejects.toBeInstanceOf(DocumentError);
  });

  it("validates file type, size, empty files and the per-account file limit", async () => {
    await seedConfirmedUser("limits@example.com");
    const { client: supabase, userId } = await signedInClient("limits@example.com");

    await expect(uploadDocument(supabase, userId, new File([], "empty.pdf"), 0)).rejects.toThrow(/non-empty/);
    await expect(uploadDocument(supabase, userId, new File(["<script>"], "evil.html"), 0)).rejects.toThrow(/Unsupported/);
    await expect(uploadDocument(supabase, userId, new File(["hello"], "notes.pdf", { type: "text/html" }), 0)).rejects.toThrow(/content type/);
    const oversized = new File([new Uint8Array(10_000_001)], "huge.pdf");
    await expect(uploadDocument(supabase, userId, oversized, 0)).rejects.toThrow(/10 MB/);
    await expect(uploadDocument(supabase, userId, new File(["x"], "a.pdf"), 500)).rejects.toThrow(/limit/i);

    // Server-side quota is enforced even if the client check is bypassed.
    await expect(
      uploadDocumentBytes(supabase, userId, randomUUID(), new Uint8Array(10_000_001))
    ).rejects.toThrow(/10 MB/);
  });

  it("prevents cross-account reads, writes and deletes, and reports partial cleanup failures", async () => {
    await seedConfirmedUser("owner@example.com");
    await seedConfirmedUser("intruder@example.com");
    const { client: owner, userId: ownerId } = await signedInClient("owner@example.com");
    const { client: intruder, userId: intruderId } = await signedInClient("intruder@example.com");

    const uploaded = await uploadDocument(owner, ownerId, new File(["secret"], "secret.pdf"), 0);

    // Intruder cannot upload into the owner's folder.
    await expect(uploadDocumentBytes(intruder, ownerId, randomUUID(), new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(DocumentError);
    // Intruder cannot read the owner's object through their own session.
    await expect(downloadDocumentBlob(intruder, intruderId, uploaded.id)).rejects.toBeInstanceOf(DocumentError);
    const direct = await fetch(`${server.url}/storage/v1/object/${DOCUMENT_BUCKET}/${ownerId}/${uploaded.id}`, {
      headers: { authorization: `Bearer ${(await intruder.auth.getSession()).data.session?.access_token}` },
    });
    expect(direct.status).toBe(404);
    // Intruder's delete call is silently scoped to nothing; the object remains.
    const removal = await removeDocuments(intruder, ownerId, [uploaded.id]);
    expect(removal.failedIds).toEqual([]);
    expect(server.storedObjects().has(`${ownerId}/${uploaded.id}`)).toBe(true);

    // Owner cleanup retries: first delete fails with a network fault, second succeeds.
    server.addFault({ method: "DELETE", pathIncludes: "/storage/v1/object/", mode: "network" });
    const partial = await removeDocuments(owner, ownerId, [uploaded.id]);
    expect(partial.failedIds).toEqual([uploaded.id]);
    expect(partial.error).toMatch(/retried later/);
    const retry = await removeDocuments(owner, ownerId, partial.failedIds);
    expect(retry.failedIds).toEqual([]);
    expect(server.storedObjects().has(`${ownerId}/${uploaded.id}`)).toBe(false);
  });

  it("sanitizes download file names", () => {
    expect(sanitizeFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFileName("report\u0000.pdf")).toBe("report.pdf");
    expect(sanitizeFileName("...")).toBe("document");
    expect(sanitizeFileName("a".repeat(300) + ".pdf")).toHaveLength(200);
    expect(sanitizeFileName("a".repeat(300) + ".pdf").endsWith(".pdf")).toBe(true);
  });
});

describe("backup and restore integration", () => {
  it("exports a full backup with file bytes and restores it under fresh object paths", async () => {
    await seedConfirmedUser("source@example.com");
    await seedConfirmedUser("restore@example.com");
    const { client: source, userId: sourceId } = await signedInClient("source@example.com");
    const { client: target, userId: targetId } = await signedInClient("restore@example.com");

    const bytes = new TextEncoder().encode("transcript bytes for backup");
    const uploaded = await uploadDocument(source, sourceId, new File([bytes], "transcript.pdf"), 0);
    const workspace = makeWorkspace({
      applications: [makeApplication({ id: "app-1", title: "ETH Zurich" })],
      documents: [
        makeDocumentWithFile({
          id: "doc-1",
          application: "app-1",
          fileId: uploaded.id,
          fileName: uploaded.name,
          fileSize: String(uploaded.size),
        }),
      ],
    });
    await saveWorkspace(source, sourceId, workspace, 0);

    const progress: Array<[number, number]> = [];
    const { backup, warnings } = await buildFullBackup(source, sourceId, workspace, (done, total) => progress.push([done, total]));
    expect(warnings).toEqual([]);
    expect(backup.kind).toBe("full");
    expect(backup.files).toHaveLength(1);
    expect(progress.at(-1)).toEqual([1, 1]);

    const preview = parseImportText(JSON.stringify(backup));
    expect(preview.sourceKind).toBe("full");
    expect(preview.files).toHaveLength(1);

    const restored = await uploadImportedFiles(target, targetId, preview.workspace, preview.files);
    expect(restored.uploadedFileIds).toHaveLength(1);
    const newFileId = restored.uploadedFileIds[0]!;
    expect(newFileId).not.toBe(uploaded.id);
    expect(restored.workspace.documents[0]?.fileId).toBe(newFileId);
    // Source file is untouched and the restored copy is readable by the target account.
    expect(server.storedObjects().has(`${sourceId}/${uploaded.id}`)).toBe(true);
    expect(server.storedObjects().has(`${targetId}/${newFileId}`)).toBe(true);
    const roundTrip = await downloadDocumentBlob(target, targetId, newFileId);
    expect(new TextDecoder().decode(await roundTrip.arrayBuffer())).toBe("transcript bytes for backup");

    // Saving the restored workspace works for the second account.
    expect(await saveWorkspace(target, targetId, restored.workspace, 0)).toBe(1);

    await cleanupFiles(target, targetId, [newFileId]);
    expect(server.storedObjects().has(`${targetId}/${newFileId}`)).toBe(false);
  });

  it("keeps metadata-only exports free of document bytes and strips stale file references from imports", async () => {
    await seedConfirmedUser("meta@example.com");
    const { client: supabase, userId } = await signedInClient("meta@example.com");
    const uploaded = await uploadDocument(supabase, userId, new File(["pdf"], "cv.pdf"), 0);
    const workspace = makeWorkspace({ documents: [makeDocumentWithFile({ fileId: uploaded.id, fileName: "cv.pdf", fileSize: "3" })] });

    const metadataExport = buildMetadataExport(workspace);
    expect(JSON.stringify(metadataExport)).not.toContain(uploaded.id);
    expect(metadataExport.data.documents[0]?.fileName).toBeUndefined();

    // A metadata file always imports without file bytes.
    const preview = parseImportText(JSON.stringify(metadataExport));
    expect(preview.sourceKind).toBe("metadata");
    expect(preview.files).toEqual([]);
    expect(preview.workspace.documents[0]?.fileId).toBeUndefined();
  });

  it("rolls back uploaded files when a restore fails midway", async () => {
    await seedConfirmedUser("rollback@example.com");
    const { client: supabase, userId } = await signedInClient("rollback@example.com");
    const preview = parseImportText(
      JSON.stringify({
        app: "admitpilot-standalone",
        kind: "full",
        version: 1,
        exportedAt: new Date().toISOString(),
        data: makeWorkspace({
          documents: [
            makeDocumentWithFile({ id: "doc-a", fileId: "11111111-1111-4111-8111-111111111111", fileName: "a.pdf", fileSize: "3" }),
            makeDocumentWithFile({ id: "doc-b", fileId: "22222222-2222-4222-8222-222222222222", fileName: "b.pdf", fileSize: "3" }),
          ],
        }),
        files: [
          { documentId: "doc-a", fileName: "a.pdf", size: 3, base64: btoa("aaa") },
          { documentId: "doc-b", fileName: "b.pdf", size: 3, base64: btoa("bbb") },
        ],
      })
    );
    expect(preview.files).toHaveLength(2);

    // Let the first upload succeed, then simulate a network failure on the second.
    let uploadCount = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if ((init?.method ?? "GET").toUpperCase() === "POST" && url.includes(`/storage/v1/object/${DOCUMENT_BUCKET}/`)) {
        uploadCount += 1;
        if (uploadCount === 2) throw new TypeError("Failed to fetch");
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      await expect(
        uploadImportedFiles(supabase, userId, preview.workspace, preview.files)
      ).rejects.toBeInstanceOf(DocumentError);
    } finally {
      globalThis.fetch = originalFetch;
    }

    // The first uploaded file was cleaned up; no orphans remain for the account.
    expect(uploadCount).toBe(2);
    expect(server.storedObjects().size).toBe(0);
  });

  it("enforces quota limits under concurrent uploads and maps quota errors", async () => {
    const quotaServer = await startFakeSupabaseServer({ maxFilesPerUser: 2, maxStorageBytesPerUser: 1024 });
    try {
      const seedRes = await fetch(`${quotaServer.url}/__test__/seed-user`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "concurrent@example.com", password: "Str0ngPass!23", confirmed: true }),
      });
      const seeded = (await seedRes.json()) as { id: string };
      const client = createSupabaseClient({ url: quotaServer.url, publishableKey: quotaServer.publishableKey, googleEnabled: false });
      await client.auth.signInWithPassword({ email: "concurrent@example.com", password: "Str0ngPass!23" });

      const uploads = await Promise.allSettled([
        uploadDocument(client, seeded.id, new File(["one"], "one.pdf"), 0),
        uploadDocument(client, seeded.id, new File(["two"], "two.pdf"), 0),
        uploadDocument(client, seeded.id, new File(["three"], "three.pdf"), 0),
      ]);
      const fulfilled = uploads.filter((r) => r.status === "fulfilled");
      const rejected = uploads.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      expect(fulfilled).toHaveLength(2);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]?.reason).toBeInstanceOf(DocumentError);
      expect((rejected[0]?.reason as Error).message).toMatch(/Document limit reached|file quota/i);
    } finally {
      await quotaServer.close();
    }
  });
});
