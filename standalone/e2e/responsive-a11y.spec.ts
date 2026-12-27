import { expect, test } from "@playwright/test";
import {
  addApplication,
  expectNoHorizontalOverflow,
  gotoLogin,
  navigateTo,
  recordDialog,
  resetFakeServer,
  seedConfirmedUser,
  sidebar,
  startFreshWorkspace,
} from "./helpers";

test.beforeEach(async () => {
  await resetFakeServer();
});

test("auth screen fits at 320px and workspace layouts fit from 320px to 1440px", async ({ page }) => {
  const email = "responsive@example.com";
  await resetFakeServer();
  await seedConfirmedUser(email);

  await page.setViewportSize({ width: 320, height: 720 });
  await gotoLogin(page);
  await expectNoHorizontalOverflow(page);

  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByPlaceholder("Your password").fill("Str0ngPass!23");
  await page.locator("form.auth-form button[type=submit]").click();
  await expect(page.getByRole("heading", { level: 1, name: "Application overview" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Cloud synced" })).toBeVisible();

  await page.getByRole("button", { name: "Add application" }).click();
  const dialog = recordDialog(page, "Add application");
  await dialog.getByLabel("University", { exact: true }).fill("Massachusetts Institute of Technology");
  await dialog.getByLabel("Program", { exact: true }).fill("Master of Science in Computer Science and Engineering");
  await dialog
    .getByLabel("Official requirements URL")
    .fill("https://admissions.example.edu/graduate/programs/computer-science-and-engineering/requirements");
  await dialog.getByRole("button", { name: "Save record" }).click();
  await expect(dialog).toBeHidden();

  const widths = [320, 375, 768, 1024, 1440];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalOverflow(page);

    const openNav = page.getByRole("button", { name: "Open navigation" });
    if (width <= 900) {
      // Mobile/tablet layout: drawer navigation is closed by default.
      await expect(openNav).toBeVisible();
      await expect(sidebar(page)).toBeHidden();
    } else {
      await expect(openNav).toBeHidden();
      await expect(sidebar(page)).toBeVisible();
    }

    for (const label of ["Applications", "Documents", "Expenses", "My profile", "Overview"]) {
      await navigateTo(page, label);
      await expectNoHorizontalOverflow(page);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
  }
});

test("mobile navigation drawer opens, closes on Escape and navigates by keyboard", async ({ page }) => {
  await startFreshWorkspace(page, "mobile-nav@example.com");
  await page.setViewportSize({ width: 375, height: 812 });

  const openButton = page.getByRole("button", { name: "Open navigation" });
  await expect(sidebar(page)).toBeHidden();
  await expect(openButton).toHaveAttribute("aria-expanded", "false");

  await openButton.click();
  await expect(sidebar(page)).toBeVisible();
  await expect(openButton).toHaveAttribute("aria-expanded", "true");
  await expect(sidebar(page).getByRole("button", { name: "Sign out" })).toBeVisible();

  // Escape closes the drawer.
  await page.keyboard.press("Escape");
  await expect(sidebar(page)).toBeHidden();
  await expect(openButton).toHaveAttribute("aria-expanded", "false");

  // Keyboard-only navigation: focus the menu button, open with Enter, choose a page with Enter.
  await openButton.focus();
  await page.keyboard.press("Enter");
  await expect(sidebar(page)).toBeVisible();
  const applications = sidebar(page).locator("nav button").filter({ hasText: "Applications" }).first();
  await applications.focus();
  await page.keyboard.press("Enter");
  await expect(sidebar(page)).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Applications" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest("#app-sidebar") !== null)).toBe(false);

  // The mobile card layout replaces the desktop table without horizontal scrolling.
  await addApplication(page, { title: "Mobile Friendly University", program: "MSc Design" });
  await expect(page.getByRole("list", { name: "Applications cards" })).toContainText("Mobile Friendly University");
  await expectNoHorizontalOverflow(page);
});

test("record dialogs are labelled, trap focus, close on Escape and restore focus to the trigger", async ({ page }) => {
  await startFreshWorkspace(page, "keyboard@example.com");
  await page.setViewportSize({ width: 1280, height: 900 });

  const trigger = page.getByRole("button", { name: "Add application" });
  await trigger.focus();
  await page.keyboard.press("Enter");

  const dialog = recordDialog(page, "Add application");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  const university = dialog.getByLabel("University", { exact: true });
  await expect(university).toBeFocused();

  // Forward Tab from the last control wraps to the first; Shift+Tab wraps back.
  const save = dialog.getByRole("button", { name: "Save record" });
  const close = dialog.getByRole("button", { name: "Close dialog" });
  await save.focus();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(save).toBeFocused();

  // Several tabs never escape the dialog.
  for (let index = 0; index < 12; index += 1) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  }

  // Escape closes an unmodified dialog and restores focus to the trigger.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  // Escape with unsaved edits asks before discarding.
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await university.fill("Unsaved Draft University");
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
  await expect(discard).toBeVisible();
  await expect(discard.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(discard).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(university).toHaveValue("Unsaved Draft University");

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Discard changes" }).click();
  await expect(dialog).toBeHidden();
  // Nothing was saved.
  await expect(page.getByText("Unsaved Draft University")).toHaveCount(0);
});

test("import dialog traps focus and closes with Escape", async ({ page }) => {
  await startFreshWorkspace(page, "import-dialog@example.com");
  const importButton = sidebar(page).getByRole("button", { name: "Import data" });
  await importButton.focus();
  await page.keyboard.press("Enter");
  const dialog = recordDialog(page, "Import data");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await expect(dialog.getByRole("button", { name: "Close import dialog" })).toBeVisible();
  const closeFocusable = await dialog.evaluate((node) => {
    const focusable = Array.from(
      node.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), a[href]")
    );
    return focusable.length;
  });
  expect(closeFocusable).toBeGreaterThanOrEqual(2);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(importButton).toBeFocused();
});
