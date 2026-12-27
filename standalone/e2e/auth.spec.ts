import { expect, test } from "@playwright/test";
import {
  addFault,
  authFormSubmit,
  confirmLatestEmail,
  getOutbox,
  gotoLogin,
  PASSWORD,
  resetFakeServer,
  seedConfirmedUser,
  seedUnconfirmedUser,
  signInToWorkspace,
  signOutFromSidebar,
  signUpViaUi,
  waitForWorkspace,
} from "./helpers";

test.beforeEach(async () => {
  await resetFakeServer();
});

test("sign up requires email confirmation, verifies the link, persists the session and signs out", async ({ page }) => {
  const email = "new.student@example.com";
  await signUpViaUi(page, email);

  await expect(page.getByRole("status")).toContainText("Check your inbox and spam folder");
  // Not signed in yet: no workspace is visible.
  await expect(page.getByRole("heading", { level: 1, name: "Application overview" })).toHaveCount(0);

  // Request another confirmation email from the resend view.
  await authFormSubmit(page).click();
  await expect(page.getByRole("status")).toContainText("If an account exists and still needs confirmation");
  const entries = await getOutbox(email);
  expect(entries.filter((entry) => entry.type === "signup").length).toBeGreaterThanOrEqual(2);

  // Open the newest confirmation link. It redirects back to the app with a single-use code.
  await page.goto(entries[0]!.verifyUrl);
  await waitForWorkspace(page);
  const callbackUrl = new URL(page.url());
  expect(callbackUrl.searchParams.get("code")).toBeNull();
  expect(callbackUrl.hash).toBe("");

  // The session survives a reload.
  await page.reload();
  await waitForWorkspace(page);

  await signOutFromSidebar(page);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

  await signInToWorkspace(page, email);
});

test("shows actionable errors for unconfirmed accounts and wrong passwords", async ({ page }) => {
  await seedUnconfirmedUser("pending@example.com");
  await seedConfirmedUser("confirmed@example.com");

  await gotoLogin(page);
  await page.getByPlaceholder("you@example.com").fill("pending@example.com");
  await page.getByPlaceholder("Your password").fill(PASSWORD);
  await authFormSubmit(page).click();
  await expect(page.getByRole("alert")).toContainText("Confirm your email address before signing in.");
  await expect(page.getByRole("heading", { level: 1, name: "Application overview" })).toHaveCount(0);

  // Use the resend confirmation link from the sign-in screen.
  await page.getByRole("button", { name: "Resend confirmation" }).click();
  await expect(page.getByRole("heading", { name: "Confirm your email" })).toBeVisible();
  await page.getByPlaceholder("you@example.com").fill("pending@example.com");
  await authFormSubmit(page).click();
  await expect(page.getByRole("status")).toContainText("If an account exists and still needs confirmation");
  const entries = await getOutbox("pending@example.com");
  expect(entries[0]?.type).toBe("signup");

  await page.getByRole("button", { name: "Back to sign in" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await page.getByPlaceholder("you@example.com").fill("confirmed@example.com");
  await page.getByPlaceholder("Your password").fill("WrongPassword123");
  await authFormSubmit(page).click();
  await expect(page.getByRole("alert")).toContainText(
    "Email or password is incorrect. Check your details or reset your password."
  );
  // The password field is cleared of nothing sensitive in the DOM and the error does not leak internals.
  await expect(page.getByRole("alert")).not.toContainText("Invalid login credentials");
});

test("handles expired, reused and malformed confirmation links without signing in", async ({ browser, page }) => {
  const email = "expired@example.com";
  await seedConfirmedUser(email);
  const first = await browser.newContext();
  const firstPage = await first.newPage();
  await gotoLogin(firstPage);
  await firstPage.getByRole("button", { name: "Forgot password?" }).click();
  await firstPage.getByPlaceholder("you@example.com").fill(email);
  await authFormSubmit(firstPage).click();
  await expect(firstPage.getByRole("status")).toContainText("password reset link is on its way");
  const recovery = (await getOutbox(email)).find((entry) => entry.type === "recovery");
  expect(recovery).toBeTruthy();

  // Consume the recovery link once in the first browser context.
  await firstPage.goto(recovery!.verifyUrl);
  await expect(firstPage.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await first.close();

  // Reusing the same link in another browser context fails with an expired-link message.
  await page.goto(recovery!.verifyUrl);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(
    "This confirmation or recovery link has expired. Request a new link and try again."
  );
  expect(new URL(page.url()).search).toBe("");

  // Direct provider error callbacks are mapped without leaking details.
  await page.goto("/?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid");
  await expect(page.getByRole("alert")).toContainText("This confirmation or recovery link has expired.");
  expect(new URL(page.url()).search).toBe("");

  // A tampered/unknown code is rejected and scrubbed from the address bar.
  await page.goto("/?code=not-a-real-code");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(page.url()).not.toContain("not-a-real-code");
  await expect(page.getByRole("heading", { level: 1, name: "Application overview" })).toHaveCount(0);
});

test("password reset: recovery link forces a new password, old password stops working", async ({ browser }) => {
  const email = "recover@example.com";
  const oldPassword = PASSWORD;
  const newPassword = "BrandNewPass!77";
  await seedConfirmedUser(email, oldPassword);

  const context = await browser.newContext();
  const page = await context.newPage();
  await gotoLogin(page);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByPlaceholder("you@example.com").fill(email);
  await authFormSubmit(page).click();
  await expect(page.getByRole("status")).toContainText("If this address has an account, a password reset link is on its way.");

  const recovery = (await getOutbox(email)).find((entry) => entry.type === "recovery");
  expect(recovery).toBeTruthy();
  await page.goto(recovery!.verifyUrl);
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();

  // Weak and mismatched passwords are rejected client-side.
  await page.getByPlaceholder("At least 8 characters").fill("short");
  await page.getByPlaceholder("Repeat your password").fill("short");
  await authFormSubmit(page).click();
  await expect(page.getByRole("alert")).toContainText("Password must be at least 8 characters.");
  await page.getByPlaceholder("At least 8 characters").fill(newPassword);
  await page.getByPlaceholder("Repeat your password").fill(`${newPassword}x`);
  await authFormSubmit(page).click();
  await expect(page.getByRole("alert")).toContainText("The two passwords do not match.");

  await page.getByPlaceholder("Repeat your password").fill(newPassword);
  await authFormSubmit(page).click();
  await waitForWorkspace(page);
  await expect(page.getByRole("status").filter({ hasText: "Password updated. You are signed in." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toHaveCount(0);

  await signOutFromSidebar(page);
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByPlaceholder("Your password").fill(oldPassword);
  await authFormSubmit(page).click();
  await expect(page.getByRole("alert")).toContainText("Email or password is incorrect.");

  await page.getByPlaceholder("Your password").fill(newPassword);
  await authFormSubmit(page).click();
  await waitForWorkspace(page);
  await context.close();
});

test("cancelling recovery signs the recovery session out", async ({ page }) => {
  const email = "cancel-recovery@example.com";
  await seedConfirmedUser(email);
  await gotoLogin(page);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByPlaceholder("you@example.com").fill(email);
  await authFormSubmit(page).click();
  await expect(page.getByRole("status")).toContainText("password reset link is on its way");
  await confirmLatestEmail(page, email, "recovery");
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel and sign out" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

test("cross-device token_hash links work across browsers while cross-device PKCE codes fail safely", async ({
  browser,
}) => {
  const email = "cross-device@example.com";
  await seedConfirmedUser(email);

  const desktopContext = await browser.newContext();
  const desktop = await desktopContext.newPage();
  await gotoLogin(desktop);
  await desktop.getByRole("button", { name: "Forgot password?" }).click();
  await desktop.getByPlaceholder("you@example.com").fill(email);
  await authFormSubmit(desktop).click();
  await expect(desktop.getByRole("status")).toContainText("password reset link is on its way");

  const recovery = (await getOutbox(email)).find((entry) => entry.type === "recovery");
  expect(recovery).toBeTruthy();

  // Opening the token_hash link on a second browser (device B) works and forces recovery mode.
  const phoneContext = await browser.newContext();
  const phone = await phoneContext.newPage();
  await phone.goto(recovery!.tokenHashUrl);
  await expect(phone.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  // Refreshing mid-recovery keeps the user on the password-reset screen.
  await phone.reload();
  await expect(phone.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await phoneContext.close();

  // Opening a PKCE redirect code in an unrelated browser context without its verifier fails safely.
  const thirdContext = await browser.newContext();
  const third = await thirdContext.newPage();
  await third.goto(recovery!.verifyUrl);
  await expect(third.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(third.getByRole("alert")).toBeVisible();
  await thirdContext.close();
  await desktopContext.close();
});

test("sign-out server failure clears local session and displays a visible warning", async ({ page }) => {
  const email = "signout-fail@example.com";
  await seedConfirmedUser(email);
  await signInToWorkspace(page, email);

  await addFault({
    method: "POST",
    pathIncludes: "/auth/v1/logout",
    mode: "status",
    status: 500,
    remaining: 1,
  });

  await signOutFromSidebar(page);
  await expect(page.getByRole("alert")).toContainText("Signed out on this browser");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});
