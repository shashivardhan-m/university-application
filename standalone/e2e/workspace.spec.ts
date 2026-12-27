import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
  addApplication,
  addFault,
  getFakeState,
  navigateTo,
  openApplicationForEdit,
  recordDialog,
  resetFakeServer,
  seedConfirmedUser,
  signInToWorkspace,
  signOutFromSidebar,
  sidebar,
  startFreshWorkspace,
  waitForWorkspace,
} from "./helpers";

test.beforeEach(async () => {
  await resetFakeServer();
});

test("applications CRUD, validation, search, filter and persistence across sessions", async ({ page }) => {
  await startFreshWorkspace(page, "writer@example.com");

  await addApplication(page, {
    title: "Alpha University",
    program: "MS Computer Science",
    due: "2027-01-15",
    status: "Preparing",
  });
  await addApplication(page, {
    title: "Beta Institute",
    program: "MSc Data Science",
    due: "2027-02-01",
  });

  await navigateTo(page, "Applications");
  await expect(page.locator(".toolbar-count")).toHaveText("2 of 2");
  await expect(page.locator("table")).toContainText("Alpha University");
  await expect(page.locator("table")).toContainText("Beta Institute");

  // Search narrows records and clearing restores them.
  const search = page.getByPlaceholder("Search applications");
  await search.fill("alpha");
  await expect(page.locator(".toolbar-count")).toHaveText("1 of 2");
  await expect(page.locator("table")).not.toContainText("Beta Institute");
  await search.fill("");
  await expect(page.locator(".toolbar-count")).toHaveText("2 of 2");

  // Status filter.
  await page.getByLabel("Filter by status").selectOption("Preparing");
  await expect(page.locator(".toolbar-count")).toHaveText("1 of 2");
  await expect(page.locator("table")).toContainText("Alpha University");
  await expect(page.locator("table")).not.toContainText("Beta Institute");
  await page.getByLabel("Filter by status").selectOption("All");

  // Empty search result state with a working clear action.
  await search.fill("no-such-university");
  await expect(page.getByRole("heading", { name: "No matching records" })).toBeVisible();
  await expect(page.locator(".toolbar-count")).toHaveText("0 of 2");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.locator(".toolbar-count")).toHaveText("2 of 2");

  // Invalid edits are rejected and never close the dialog or save.
  const dialog = await openApplicationForEdit(page, "Alpha University");
  await dialog.getByLabel("University", { exact: true }).fill("   ");
  await dialog.getByRole("button", { name: "Save record" }).click();
  await expect(dialog.getByText("Name is required")).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(page.locator("table")).toContainText("Alpha University");

  // Fix the edit and save.
  await dialog.getByLabel("University", { exact: true }).fill("Alpha University");
  await dialog.getByLabel("Program", { exact: true }).fill("MS Robotics");
  await dialog.getByRole("button", { name: "Save record" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Application updated." })).toBeVisible();
  await expect(page.locator("table")).toContainText("MS Robotics");

  // Delete with confirmation.
  await page.getByRole("button", { name: "Delete Beta Institute" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete this application?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Delete application" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Application deleted." })).toBeVisible();
  await expect(page.locator(".toolbar-count")).toHaveText("1 of 1");
  await expect(page.locator("table")).not.toContainText("Beta Institute");

  // Persisted server-side: reload and sign in again.
  await page.reload();
  await waitForWorkspace(page);
  await navigateTo(page, "Applications");
  await expect(page.locator("table")).toContainText("Alpha University");
  await expect(page.locator("table")).not.toContainText("Beta Institute");

  await signOutFromSidebar(page);
  await signInToWorkspace(page, "writer@example.com");
  await navigateTo(page, "Applications");
  await expect(page.locator("table")).toContainText("Alpha University");
  await expect(page.locator("table")).toContainText("MS Robotics");
  await expect(page.locator("table")).not.toContainText("Beta Institute");

  const state = await getFakeState();
  expect(state.workspaces).toHaveLength(1);
  expect(state.workspaces[0]?.revision).toBeGreaterThanOrEqual(4);
});

test("shared validation blocks invalid dates, money, GPA, test scores and unsafe URLs", async ({ page }) => {
  await startFreshWorkspace(page, "validator@example.com");
  await page.getByRole("button", { name: "Add application" }).click();
  const dialog = recordDialog(page, "Add application");
  await dialog.getByRole("button", { name: "Save record" }).click();
  await expect(dialog.getByText("Name is required")).toBeVisible();

  await dialog.getByLabel("University", { exact: true }).fill("Validation University");
  await dialog.getByLabel("Application fee").fill("-5");
  await dialog.getByLabel("Minimum GPA").fill("11");
  await dialog.getByLabel("Minimum IELTS overall").fill("12");
  await dialog.getByLabel("Official requirements URL").fill("javascript:alert(1)");
  await dialog.getByRole("button", { name: "Save record" }).click();

  await expect(dialog.getByText("Amount must be a nonnegative number")).toBeVisible();
  await expect(dialog.getByText("Minimum GPA must be between 0 and 10")).toBeVisible();
  await expect(dialog.getByText("Minimum IELTS overall must be between 0 and 9")).toBeVisible();
  await expect(dialog.getByText("Enter a valid http(s) URL", { exact: true })).toBeVisible();
  await expect(dialog).toBeVisible();
  expect((await getFakeState()).workspaces).toHaveLength(0);

  // GPA above 4.0 on a 4.0 scale is rejected by the cross-field rule.
  await dialog.getByLabel("Minimum GPA").fill("4.5");
  await dialog.getByLabel("GPA scale").selectOption("4");
  await dialog.getByRole("button", { name: "Save record" }).click();
  await expect(dialog.getByText("Minimum GPA cannot exceed 4.0 when the grading scale is 4.0")).toBeVisible();

  // Correct values save.
  await dialog.getByLabel("GPA scale").selectOption("10");
  await dialog.getByLabel("Minimum GPA").fill("8.5");
  await dialog.getByLabel("Application fee").fill("75");
  await dialog.getByLabel("Minimum IELTS overall").fill("6.5");
  await dialog.getByLabel("Official requirements URL").fill("https://admissions.example.edu/requirements");
  await dialog.getByRole("button", { name: "Save record" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Application added." })).toBeVisible();

  // Local storage is not silently used as a fallback: the fake backend holds the row.
  const state = await getFakeState();
  expect(state.workspaces).toHaveLength(1);
  await expect(page.getByText("Official source")).toHaveCount(0);
});

test("a second account starts empty and cannot see or overwrite the first account's data", async ({ browser }) => {
  const aliceEmail = "alice@example.com";
  const bobEmail = "bob@example.com";
  await seedConfirmedUser(aliceEmail);
  await seedConfirmedUser(bobEmail);

  const aliceContext = await browser.newContext();
  const alice = await aliceContext.newPage();
  await signInToWorkspace(alice, aliceEmail);
  await addApplication(alice, { title: "Alice Private University", program: "MSc Physics" });
  await navigateTo(alice, "Applications");
  await expect(alice.locator("table")).toContainText("Alice Private University");

  const bobContext = await browser.newContext();
  const bob = await bobContext.newPage();
  await signInToWorkspace(bob, bobEmail);
  await navigateTo(bob, "Applications");
  await expect(bob.getByRole("heading", { name: "Start tracking universities" })).toBeVisible();
  await expect(bob.getByText("Alice Private University")).toHaveCount(0);

  await addApplication(bob, { title: "Bob Own University" });
  await navigateTo(bob, "Applications");
  await expect(bob.locator("table")).toContainText("Bob Own University");
  await expect(bob.locator("table")).not.toContainText("Alice Private University");

  // Alice's workspace is unchanged and she never sees Bob's record.
  await alice.reload();
  await waitForWorkspace(alice);
  await navigateTo(alice, "Applications");
  await expect(alice.locator("table")).toContainText("Alice Private University");
  await expect(alice.locator("table")).not.toContainText("Bob Own University");
  await expect(alice.locator(".toolbar-count")).toHaveText("1 of 1");

  const state = await getFakeState();
  expect(state.workspaces).toHaveLength(2);
  expect(new Set(state.workspaces.map((row) => row.owner)).size).toBe(2);

  await aliceContext.close();
  await bobContext.close();
});

test("concurrent edits raise a conflict dialog that can reload or keep pending changes", async ({ browser }) => {
  const email = "conflict@example.com";
  await seedConfirmedUser(email);
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  await signInToWorkspace(pageA, email);
  await signInToWorkspace(pageB, email);

  // Tab A saves first; tab B is now stale.
  await addApplication(pageA, { title: "Alpha First" });
  await pageB.getByRole("button", { name: "Add application" }).first().click();
  let dialogB = recordDialog(pageB, "Add application");
  await dialogB.getByLabel("University", { exact: true }).fill("Beta Pending");
  await dialogB.getByRole("button", { name: "Save record" }).click();

  const conflict = pageB.getByRole("alertdialog", { name: "Workspace changed elsewhere" });
  await expect(conflict).toBeVisible();
  await expect(conflict).toContainText("1 record");
  // The record dialog closed so the conflict dialog is the single active dialog.
  await expect(pageB.getByRole("dialog", { name: /application/ })).toHaveCount(0);

  // Pending changes can be downloaded as a metadata export before choosing.
  const [pendingDownload] = await Promise.all([
    pageB.waitForEvent("download"),
    conflict.getByRole("button", { name: "Download my changes" }).click(),
  ]);
  expect(pendingDownload.suggestedFilename()).toMatch(/^admitpilot-pending-changes-\d{4}-\d{2}-\d{2}\.json$/);
  expect(await pendingDownload.failure()).toBeNull();
  const downloadedPath = await pendingDownload.path();
  expect(downloadedPath).toBeTruthy();
  expect(await readFile(downloadedPath as string, "utf8")).toContain("Beta Pending");

  // Reload latest discards the pending edit and shows tab A's saved data.
  await conflict.getByRole("button", { name: "Reload latest" }).click();
  await expect(conflict).toBeHidden();
  await navigateTo(pageB, "Applications");
  await expect(pageB.locator("table")).toContainText("Alpha First");
  await expect(pageB.locator("table")).not.toContainText("Beta Pending");

  // Now both tabs are at revision 1. A saves again, B becomes stale again.
  await navigateTo(pageA, "Applications");
  await addApplication(pageA, { title: "Gamma From A" });
  await pageB.getByRole("button", { name: "Add application" }).first().click();
  dialogB = recordDialog(pageB, "Add application");
  await dialogB.getByLabel("University", { exact: true }).fill("Delta From B");
  await dialogB.getByRole("button", { name: "Save record" }).click();
  await expect(conflict).toBeVisible();
  await conflict.getByRole("button", { name: "Keep my changes" }).click();
  await expect(conflict).toBeHidden();
  await expect(pageB.getByRole("status").filter({ hasText: "Your changes were saved." })).toBeVisible();

  await navigateTo(pageB, "Applications");
  await expect(pageB.locator("table")).toContainText("Alpha First");
  await expect(pageB.locator("table")).not.toContainText("Gamma From A");
  await expect(pageB.locator("table")).toContainText("Delta From B");

  // A's stale copy is refreshed only by reloading; the server kept B's overwrite.
  await pageA.reload();
  await waitForWorkspace(pageA);
  await navigateTo(pageA, "Applications");
  await expect(pageA.locator("table")).toContainText("Alpha First");
  await expect(pageA.locator("table")).not.toContainText("Gamma From A");
  await expect(pageA.locator("table")).toContainText("Delta From B");

  const state = await getFakeState();
  expect(state.workspaces).toHaveLength(1);
  expect(state.workspaces[0]?.revision).toBe(3);

  await contextA.close();
  await contextB.close();
});

test("a failed save keeps the user's edits and succeeds on retry", async ({ page }) => {
  await startFreshWorkspace(page, "offline@example.com");
  await addApplication(page, { title: "Resilient University", program: "Original Program" });
  await navigateTo(page, "Applications");

  await addFault({
    method: "PATCH",
    pathIncludes: "/rest/v1/admitpilot_workspaces",
    mode: "status",
    status: 503,
    remaining: 1,
  });

  const dialog = await openApplicationForEdit(page, "Resilient University");
  await dialog.getByLabel("Program", { exact: true }).fill("Precious Unsaved Program");
  await dialog.getByRole("button", { name: "Save record" }).click();

  // The save failed: no success toast, the dialog and edits are preserved.
  await expect(dialog.getByRole("alert")).toContainText("took too long to respond");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Program", { exact: true })).toHaveValue("Precious Unsaved Program");
  await expect(page.getByRole("status").filter({ hasText: "Application updated." })).toHaveCount(0);
  await expect(page.locator("table")).toContainText("Original Program");
  await expect(page.locator("table")).not.toContainText("Precious Unsaved Program");

  // Retrying without retyping saves the preserved edit.
  await dialog.getByRole("button", { name: "Save record" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Application updated." })).toBeVisible();
  await expect(page.locator("table")).toContainText("Precious Unsaved Program");

  // A hard network failure also keeps the editor open with a friendly error.
  await page.route("**/rest/v1/admitpilot_workspaces*", (route) => route.abort("internetdisconnected"), { times: 1 });
  const again = await openApplicationForEdit(page, "Resilient University");
  await again.getByLabel("Program", { exact: true }).fill("Offline Edit");
  await again.getByRole("button", { name: "Save record" }).click();
  await expect(again.getByRole("alert")).toContainText("Could not reach the server");
  await expect(again.getByLabel("Program", { exact: true })).toHaveValue("Offline Edit");
  await again.getByRole("button", { name: "Cancel" }).click();
  const discard = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Discard changes" }).click();
  await expect(discard).toBeHidden();
  await expect(page.locator("table")).toContainText("Precious Unsaved Program");

  await page.reload();
  await waitForWorkspace(page);
  await navigateTo(page, "Applications");
  await expect(page.locator("table")).toContainText("Precious Unsaved Program");
});

test("checklist generation adds missing tasks once, shares the deadline and persists", async ({ page }) => {
  await startFreshWorkspace(page, "checklist@example.com");
  await addApplication(page, { title: "Checklist University", due: "2027-01-15" });
  await navigateTo(page, "Applications");

  await page.getByRole("button", { name: "Generate checklist for Checklist University" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added 8 checklist tasks." })).toBeVisible();

  // Running it again does not duplicate tasks.
  await page.getByRole("button", { name: "Generate checklist for Checklist University" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Checklist tasks already exist for this application." })).toBeVisible();

  await navigateTo(page, "Tasks & checklists");
  await expect(page.locator(".toolbar-count")).toHaveText("8 of 8");
  await expect(page.locator("table")).toContainText("Verify eligibility");
  await expect(page.locator("table")).toContainText("Submit application");
  await expect(page.locator("table")).toContainText("15 Jan 2027");

  // Mark one task done from the list.
  await page.getByRole("button", { name: "Mark Verify eligibility as done" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Task marked done." })).toBeVisible();
  await page.reload();
  await waitForWorkspace(page);
  await navigateTo(page, "Tasks & checklists");
  await expect(page.locator(".toolbar-count")).toHaveText("8 of 8");
  await expect(page.locator("table tr").filter({ hasText: "Verify eligibility" })).toContainText("Done");
});

test("eligibility self-check reflects profile changes and never claims a guarantee", async ({ page }) => {
  await startFreshWorkspace(page, "eligibility@example.com");
  await addApplication(page, {
    title: "Threshold University",
    minGpa: "8.5",
    gpaScale: "10",
    minIelts: "6.5",
    source: "https://admissions.example.edu/requirements",
    due: "2027-01-15",
  });
  await navigateTo(page, "Applications");
  const row = page.locator("table tbody tr").filter({ hasText: "Threshold University" });
  await expect(row).toContainText("Unknown");
  await expect(row).toContainText("GPA: Unknown");
  await expect(row).toContainText("English: Unknown");
  await expect(page.getByText(/not an admission guarantee/i)).toBeVisible();

  // Adding evidence moves both checks to Meets.
  await navigateTo(page, "My profile");
  await page.getByLabel("CGPA", { exact: true }).fill("9.1");
  await page.getByLabel("IELTS overall", { exact: true }).fill("7.5");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Profile saved." }).last()).toBeVisible();

  await navigateTo(page, "Applications");
  await expect(row).toContainText("GPA: Meets");
  await expect(row).toContainText("English: Meets");

  // Scores below the recorded thresholds show Below.
  await navigateTo(page, "My profile");
  await page.getByLabel("CGPA", { exact: true }).fill("6.2");
  await page.getByLabel("IELTS overall", { exact: true }).fill("5.5");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Profile saved." }).last()).toBeVisible();

  await navigateTo(page, "Applications");
  await expect(row).toContainText("GPA: Below");
  await expect(row).toContainText("English: Below");
  await expect(row.getByText("Below").first()).toBeVisible();

  // Invalid profile values are rejected and not saved.
  await navigateTo(page, "My profile");
  await page.getByLabel("CGPA", { exact: true }).fill("11");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "CGPA must be between 0 and 10" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "could not be saved" })).toBeVisible();
  await expect(page.getByLabel("CGPA", { exact: true })).toHaveValue("11");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.getByLabel("CGPA", { exact: true })).toHaveValue("6.2");

  // Exercises the mobile card layout selectors too.
  await page.setViewportSize({ width: 375, height: 800 });
  await navigateTo(page, "Applications");
  await expect(page.getByRole("list", { name: "Applications cards" })).toContainText("Threshold University");
});

test("deadlines view aggregates open dates and sidebar navigation updates the page", async ({ page }) => {
  await startFreshWorkspace(page, "deadlines@example.com");
  await addApplication(page, { title: "Upcoming University", due: "2027-01-10" });
  await navigateTo(page, "Deadlines");
  await expect(page.getByRole("heading", { level: 1, name: "Deadlines" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Deadline timeline" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Upcoming University/ })).toContainText("Upcoming");
  await expect(sidebar(page).getByRole("button", { name: "Deadlines" })).toHaveAttribute("aria-current", "page");
});
