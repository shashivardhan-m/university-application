import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import {
  addApplication,
  getFakeState,
  navigateTo,
  recordDialog,
  resetFakeServer,
  seedConfirmedUser,
  sidebar,
  signInToWorkspace,
  signOutFromSidebar,
  waitForObjectCount,
  waitForWorkspace,
} from "./helpers";

const PDF_BYTES = Buffer.from("%PDF-1.4 transcript payload for AdmitPilot tests");

async function readDownload(download: { path: () => Promise<string | null> }): Promise<Buffer> {
  const path = await download.path();
  expect(path).toBeTruthy();
  return readFile(path as string);
}

async function waitForOwnedObjectCount(page: Page, owner: string, count: number): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const state = await getFakeState();
    const owned = state.objects.filter((object) => object.owner === owner);
    if (owned.length === count) return;
    await page.waitForTimeout(100);
  }
  const state = await getFakeState();
  expect(state.objects.filter((object) => object.owner === owner)).toHaveLength(count);
}

test.beforeEach(async () => {
  await resetFakeServer();
});

test("documents: safe upload, private download, replace, rejection of active content and delete", async ({ page }) => {
  const email = "documents@example.com";
  await resetFakeServer();
  const userId = await seedConfirmedUser(email);
  await signInToWorkspace(page, email);

  await navigateTo(page, "Documents");
  await page.getByRole("button", { name: "Add document" }).first().click();
  let dialog = recordDialog(page, "Add document");
  await dialog.getByLabel("Document name").fill("Transcript");
  await dialog.getByLabel("Choose document file").setInputFiles({
    name: "My Transcript (final).PDF",
    mimeType: "application/pdf",
    buffer: PDF_BYTES,
  });
  await expect(dialog.getByText("My Transcript (final).PDF")).toBeVisible();
  await dialog.getByRole("button", { name: "Save record" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Document added." })).toBeVisible();

  const uploaded = await waitForObjectCount(page, 1);
  const first = uploaded.objects[0]!;
  expect(first.owner).toBe(userId);
  expect(first.path).toMatch(new RegExp(`^${userId}/[0-9a-f-]{36}$`));
  expect(first.size).toBe(PDF_BYTES.byteLength);

  // Download returns the original bytes with a sanitized file name.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download" }).click(),
  ]);
  const suggestedName = download.suggestedFilename();
  // Linux WebKit normalizes spaces in `<a download>` filenames to underscores.
  expect(suggestedName).not.toMatch(/[\\/\0\r\n]/);
  expect(suggestedName.endsWith(".PDF")).toBe(true);
  expect(["My Transcript (final).PDF", "My_Transcript_(final).PDF"]).toContain(suggestedName);
  expect((await readDownload(download)).equals(PDF_BYTES)).toBe(true);

  // Replace the attachment: a new object id is created and the old object is cleaned up.
  dialog = await (async () => {
    await page.getByRole("button", { name: "Edit Transcript" }).click();
    const edit = recordDialog(page, "Edit document");
    await expect(edit).toBeVisible();
    return edit;
  })();
  await expect(dialog.getByText("My Transcript (final).PDF")).toBeVisible();
  const replacement = Buffer.from("%PDF-1.7 replacement transcript");
  await dialog.getByLabel("Choose document file").setInputFiles({
    name: "transcript-v2.pdf",
    mimeType: "application/pdf",
    buffer: replacement,
  });
  await dialog.getByRole("button", { name: "Save record" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Document updated." })).toBeVisible();

  let replaced = await waitForObjectCount(page, 1);
  for (let attempt = 0; attempt < 40 && replaced.objects[0]?.path === first.path; attempt += 1) {
    await page.waitForTimeout(100);
    replaced = await getFakeState();
  }
  const second = replaced.objects[0]!;
  expect(second.path).not.toBe(first.path);
  expect(second.path.startsWith(`${userId}/`)).toBe(true);
  expect(second.size).toBe(replacement.byteLength);

  // Active content (HTML) is rejected before upload and the dialog stays open.
  await page.getByRole("button", { name: "Add document" }).first().click();
  dialog = recordDialog(page, "Add document");
  await dialog.getByLabel("Document name").fill("Suspicious file");
  await dialog.getByLabel("Choose document file").setInputFiles({
    name: "evil.html",
    mimeType: "text/html",
    buffer: Buffer.from("<script>alert(1)</script>"),
  });
  await expect(dialog.getByRole("alert").filter({ hasText: "Unsupported file type" })).toBeVisible();
  await dialog.getByRole("button", { name: "Save record" }).click();
  await expect(dialog.getByText("Fix the attachment problem before saving.")).toBeVisible();
  await expect(dialog).toBeVisible();
  expect((await getFakeState()).objects).toHaveLength(1);

  // A MIME type mismatch is also rejected.
  await dialog.getByLabel("Choose document file").setInputFiles({
    name: "notes.pdf",
    mimeType: "text/html",
    buffer: Buffer.from("<html></html>"),
  });
  await expect(dialog.getByRole("alert").filter({ hasText: "content type is not a supported document format" })).toBeVisible();

  await dialog.getByRole("button", { name: "Cancel" }).click();
  const discard = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
  await discard.getByRole("button", { name: "Discard changes" }).click();
  await expect(discard).toBeHidden();
  expect((await getFakeState()).objects).toHaveLength(1);

  // Delete removes the record and its stored object.
  await page.getByRole("button", { name: "Delete Transcript" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete this document?" });
  await expect(confirm).toContainText("uploaded file will be removed");
  await confirm.getByRole("button", { name: "Delete document" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Document deleted." })).toBeVisible();
  await waitForObjectCount(page, 0);
  await expect(page.getByRole("heading", { name: "No documents yet" })).toBeVisible();

  await page.reload();
  await waitForWorkspace(page);
  await navigateTo(page, "Documents");
  await expect(page.getByRole("heading", { name: "No documents yet" })).toBeVisible();
});

test("metadata export excludes files, full backup restores files into another account, and merges skip duplicates", async ({
  browser,
}) => {
  const aliceEmail = "backup-source@example.com";
  const bobEmail = "backup-target@example.com";
  await seedConfirmedUser(aliceEmail);
  const bobId = await seedConfirmedUser(bobEmail);

  const aliceContext = await browser.newContext();
  const alice = await aliceContext.newPage();
  await signInToWorkspace(alice, aliceEmail);
  await addApplication(alice, { title: "Backup University", program: "MSc Architecture" });

  await navigateTo(alice, "Documents");
  await alice.getByRole("button", { name: "Add document" }).first().click();
  const docDialog = recordDialog(alice, "Add document");
  await docDialog.getByLabel("Document name").fill("Transcript");
  await docDialog.getByLabel("Choose document file").setInputFiles({
    name: "transcript.pdf",
    mimeType: "application/pdf",
    buffer: PDF_BYTES,
  });
  await docDialog.getByRole("button", { name: "Save record" }).click();
  await expect(docDialog).toBeHidden();
  const stateAfterUpload = await waitForObjectCount(alice, 1);
  const aliceObjectPath = stateAfterUpload.objects[0]!.path;

  // Metadata-only export: no file ids and no stored storage path.
  const [metadataDownload] = await Promise.all([
    alice.waitForEvent("download"),
    sidebar(alice).getByRole("button", { name: "Export metadata" }).click(),
  ]);
  expect(metadataDownload.suggestedFilename()).toMatch(/^admitpilot-metadata-\d{4}-\d{2}-\d{2}\.json$/);
  const metadataText = (await readDownload(metadataDownload)).toString("utf8");
  const metadata = JSON.parse(metadataText) as {
    app: string;
    kind: string;
    version: number;
    data: { applications: Array<{ title: string }>; documents: Array<Record<string, unknown>> };
  };
  expect(metadata.app).toBe("admitpilot-standalone");
  expect(metadata.kind).toBe("metadata");
  expect(metadata.version).toBe(1);
  expect(metadata.data.applications[0]?.title).toBe("Backup University");
  expect(metadata.data.documents[0]?.title).toBe("Transcript");
  expect(metadata.data.documents[0]).not.toHaveProperty("fileId");
  expect(metadata.data.documents[0]).not.toHaveProperty("fileName");
  const fileUuid = aliceObjectPath.split("/")[1] ?? "";
  expect(metadataText).not.toContain(aliceObjectPath);
  expect(metadataText).not.toContain(fileUuid);

  // Full backup: includes file bytes.
  const [fullDownload] = await Promise.all([
    alice.waitForEvent("download"),
    sidebar(alice).getByRole("button", { name: "Full backup" }).click(),
  ]);
  expect(fullDownload.suggestedFilename()).toMatch(/^admitpilot-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const fullText = (await readDownload(fullDownload)).toString("utf8");
  const full = JSON.parse(fullText) as {
    kind: string;
    files: Array<{ documentId: string; fileName: string; size: number; base64: string }>;
    data: { documents: Array<{ id: string; fileId?: string }> };
  };
  expect(full.kind).toBe("full");
  expect(full.files).toHaveLength(1);
  expect(full.files[0]?.fileName).toBe("transcript.pdf");
  expect(full.files[0]?.size).toBe(PDF_BYTES.byteLength);
  expect(Buffer.from(full.files[0]!.base64, "base64").equals(PDF_BYTES)).toBe(true);
  expect(full.files[0]?.documentId).toBe(full.data.documents[0]?.id);
  await expect(alice.getByRole("status").filter({ hasText: "Full backup downloaded" })).toBeVisible();
  await aliceContext.close();

  // Second account: completely isolated and empty.
  const bobContext = await browser.newContext();
  const bob = await bobContext.newPage();
  await signInToWorkspace(bob, bobEmail);
  await navigateTo(bob, "Applications");
  await expect(bob.getByRole("heading", { name: "Start tracking universities" })).toBeVisible();
  await addApplication(bob, { title: "Local Only University" });

  // Merge the full backup: records and files are added under the target account.
  const importDialog = async () => {
    await sidebar(bob).getByRole("button", { name: "Import data" }).click();
    const dialog = recordDialog(bob, "Import data");
    await expect(dialog).toBeVisible();
    return dialog;
  };

  let dialog = await importDialog();
  await dialog.getByLabel("Select AdmitPilot export or backup JSON file").setInputFiles({
    name: "admitpilot-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(fullText),
  });
  await expect(dialog.getByRole("button", { name: "Merge into workspace" })).toBeEnabled();
  await expect(dialog.getByLabel("Import preview summary")).toContainText("2");
  await expect(dialog.getByText("Full backup (includes document attachments)")).toBeVisible();
  await dialog.getByRole("button", { name: "Merge into workspace" }).click();
  await expect(dialog).toBeHidden();
  await expect(bob.getByRole("status").filter({ hasText: "Import merged. Added 2 records." })).toBeVisible();

  const restoredState = await waitForObjectCount(bob, 2);
  const bobObject = restoredState.objects.find((object) => object.owner === bobId);
  expect(bobObject).toBeTruthy();
  expect(bobObject!.path).toMatch(new RegExp(`^${bobId}/[0-9a-f-]{36}$`));
  expect(bobObject!.path).not.toBe(aliceObjectPath);
  expect(bobObject!.size).toBe(PDF_BYTES.byteLength);
  // Alice's object was not modified or copied over.
  expect(restoredState.objects.find((object) => object.owner !== bobId)?.path).toBe(aliceObjectPath);

  await navigateTo(bob, "Applications");
  await expect(bob.locator(".toolbar-count")).toHaveText("2 of 2");
  await navigateTo(bob, "Documents");
  await expect(bob.locator("table")).toContainText("Transcript");
  const [restoredDownload] = await Promise.all([
    bob.waitForEvent("download"),
    bob.getByRole("button", { name: "Download" }).click(),
  ]);
  expect(restoredDownload.suggestedFilename()).toBe("transcript.pdf");
  expect((await readDownload(restoredDownload)).equals(PDF_BYTES)).toBe(true);

  // Importing the same backup again skips duplicates and uploads nothing.
  dialog = await importDialog();
  await dialog.getByLabel("Select AdmitPilot export or backup JSON file").setInputFiles({
    name: "admitpilot-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(fullText),
  });
  await expect(dialog.getByRole("button", { name: "Merge into workspace" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Merge into workspace" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    bob.getByRole("status").filter({ hasText: "Import merged. Added 0 records, skipped 2 duplicates." })
  ).toBeVisible();
  expect((await getFakeState()).objects).toHaveLength(2);

  // Metadata-only import cannot restore attachments; replace requires confirmation.
  dialog = await importDialog();
  await dialog.getByLabel("Select AdmitPilot export or backup JSON file").setInputFiles({
    name: "admitpilot-metadata.json",
    mimeType: "application/json",
    buffer: Buffer.from(metadataText),
  });
  await expect(dialog.getByText("Metadata-only export (attachments are not included)")).toBeVisible();
  await expect(dialog.getByText(/does not contain uploaded files/i)).toBeVisible();
  await dialog.getByRole("radio", { name: /Replace my workspace/ }).check();
  const replaceButton = dialog.getByRole("button", { name: "Replace workspace" });
  await expect(replaceButton).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await expect(replaceButton).toBeEnabled();
  await replaceButton.click();
  await expect(dialog).toBeHidden();
  await expect(bob.getByRole("status").filter({ hasText: "Workspace replaced from import." })).toBeVisible();

  // Replaced workspace contains only the imported records; Bob's old file is cleaned up.
  await waitForOwnedObjectCount(bob, bobId, 0);
  expect((await getFakeState()).objects.filter((object) => object.owner !== bobId)).toHaveLength(1);
  await navigateTo(bob, "Applications");
  await expect(bob.locator(".toolbar-count")).toHaveText("1 of 1");
  await expect(bob.locator("table")).toContainText("Backup University");
  await expect(bob.locator("table")).not.toContainText("Local Only University");
  await navigateTo(bob, "Documents");
  await expect(bob.locator("table")).toContainText("Transcript");
  await expect(bob.locator("table")).toContainText("None");
  await expect(bob.locator("table").getByRole("button", { name: "Download" })).toHaveCount(0);

  // The replacement is persisted server-side.
  await bob.reload();
  await waitForWorkspace(bob);
  await bobContext.close();
});

test("rejects malformed import files and surfaces an error without changing data", async ({ page }) => {
  const email = "import-errors@example.com";
  await seedConfirmedUser(email);
  await signInToWorkspace(page, email);
  await addApplication(page, { title: "Existing Safe University" });

  await sidebar(page).getByRole("button", { name: "Import data" }).click();
  const dialog = recordDialog(page, "Import data");
  await dialog.getByLabel("Select AdmitPilot export or backup JSON file").setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from("{not json"),
  });
  await expect(dialog.getByRole("alert")).toContainText("not valid JSON");
  await expect(dialog.getByRole("button", { name: "Merge into workspace" })).toHaveCount(0);

  await dialog.getByRole("button", { name: "Close import dialog" }).click();
  await expect(dialog).toBeHidden();
  await navigateTo(page, "Applications");
  await expect(page.locator("table")).toContainText("Existing Safe University");
  await expect(page.locator(".toolbar-count")).toHaveText("1 of 1");

  // Sign out and back in to confirm nothing changed on the server.
  await signOutFromSidebar(page);
  await signInToWorkspace(page, email);
  await navigateTo(page, "Applications");
  await expect(page.locator(".toolbar-count")).toHaveText("1 of 1");
});
