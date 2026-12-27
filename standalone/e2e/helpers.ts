import { expect, type Locator, type Page } from "@playwright/test";

export const FAKE_URL = process.env.E2E_FAKE_SUPABASE_URL ?? "http://127.0.0.1:54321";
export const PASSWORD = "Str0ngPass!23";

export interface OutboxEntry {
  id: string;
  email: string;
  type: string;
  tokenHash: string;
  token: string;
  verifyUrl: string;
  tokenHashUrl: string;
  redirectTo: string | null;
}

export interface FakeState {
  users: number;
  workspaces: Array<{ owner: string; revision: number; bytes: number }>;
  objects: Array<{ path: string; owner: string; size: number }>;
  outbox: number;
}

export async function fakeApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${FAKE_URL}${path}`, init);
  if (!response.ok) {
    throw new Error(`Fake Supabase test API ${path} failed with ${response.status}`);
  }
  return (await response.json()) as T;
}

function postJson<T>(path: string, body: unknown = {}): Promise<T> {
  return fakeApi<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function resetFakeServer(): Promise<void> {
  await postJson("/__test__/reset");
}

export async function seedConfirmedUser(email: string, password = PASSWORD): Promise<string> {
  const result = await postJson<{ id: string }>("/__test__/seed-user", { email, password, confirmed: true });
  return result.id;
}

export async function seedUnconfirmedUser(email: string, password = PASSWORD): Promise<string> {
  const result = await postJson<{ id: string }>("/__test__/seed-user", { email, password, confirmed: false });
  return result.id;
}

export async function getOutbox(email?: string): Promise<OutboxEntry[]> {
  const query = email ? `?email=${encodeURIComponent(email)}` : "";
  return fakeApi<OutboxEntry[]>(`/__test__/outbox${query}`);
}

export async function getFakeState(): Promise<FakeState> {
  return fakeApi<FakeState>("/__test__/state");
}

export async function addFault(fault: {
  method: string;
  pathIncludes: string;
  mode: "network" | "status";
  status?: number;
  remaining?: number;
}): Promise<void> {
  await postJson("/__test__/fault", fault);
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return { scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth };
  });
  expect(
    overflow.scrollWidth,
    `page content overflows horizontally at ${overflow.innerWidth}px (scrollWidth ${overflow.scrollWidth})`
  ).toBeLessThanOrEqual(overflow.innerWidth + 1);
}

export async function gotoLogin(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
}

const authForm = (page: Page) => page.locator("form.auth-form");

/** The submit button of the visible sign-in / sign-up / recovery form. */
export function authFormSubmit(page: Page): Locator {
  return authForm(page).locator('button[type="submit"]');
}

export async function signUpViaUi(page: Page, email: string, password = PASSWORD): Promise<void> {
  await gotoLogin(page);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Create an account" })).toBeVisible();
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByPlaceholder("At least 8 characters").fill(password);
  await page.getByPlaceholder("Repeat your password").fill(password);
  await authFormSubmit(page).click();
  await expect(page.getByRole("heading", { name: "Confirm your email" })).toBeVisible();
}

export async function signInViaUi(page: Page, email: string, password = PASSWORD): Promise<void> {
  await gotoLogin(page);
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByPlaceholder("Your password").fill(password);
  await authFormSubmit(page).click();
}

export async function waitForWorkspace(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: "Application overview" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Cloud synced" })).toBeVisible();
}

export async function signInToWorkspace(page: Page, email: string, password = PASSWORD): Promise<void> {
  await signInViaUi(page, email, password);
  await waitForWorkspace(page);
}

/** Seed a confirmed account in the fake server and sign in through the real UI. */
export async function startFreshWorkspace(page: Page, email: string, password = PASSWORD): Promise<void> {
  await resetFakeServer();
  await seedConfirmedUser(email, password);
  await signInToWorkspace(page, email, password);
}

export async function confirmLatestEmail(page: Page, email: string, type = "signup"): Promise<void> {
  const entries = await getOutbox(email);
  const entry = entries.find((item) => item.type === type);
  if (!entry) throw new Error(`No ${type} email found for ${email}`);
  await page.goto(entry.verifyUrl);
}

export function sidebar(page: Page): Locator {
  return page.getByRole("complementary", { name: "Workspace navigation" });
}

/** Navigate using the visible workspace navigation (opens the mobile drawer when needed). */
export async function navigateTo(page: Page, label: string): Promise<void> {
  const openNav = page.getByRole("button", { name: "Open navigation" });
  if (await openNav.isVisible()) {
    await openNav.click();
    await expect(page.getByRole("complementary", { name: "Workspace navigation" })).toBeVisible();
  }
  await sidebar(page).locator("nav button").filter({ hasText: label }).first().click();
  const title =
    label === "Tasks & checklists"
      ? "Tasks & checklists"
      : label === "Lessons & notes"
        ? "Lessons & notes"
        : label;
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

export interface ApplicationInput {
  title: string;
  program?: string;
  due?: string;
  status?: string;
  minGpa?: string;
  gpaScale?: "10" | "4";
  minIelts?: string;
  source?: string;
}

export function recordDialog(page: Page, name: string | RegExp): Locator {
  return page.getByRole("dialog", { name });
}

/** Add a university application from the current page and wait for it to be saved and closed. */
export async function addApplication(page: Page, input: ApplicationInput): Promise<void> {
  await page.getByRole("button", { name: "Add application" }).first().click();
  const dialog = recordDialog(page, "Add application");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("University", { exact: true }).fill(input.title);
  if (input.program) await dialog.getByLabel("Program", { exact: true }).fill(input.program);
  if (input.due) await dialog.getByLabel("Application deadline").fill(input.due);
  if (input.status) await dialog.getByLabel("Status", { exact: true }).selectOption(input.status);
  if (input.minGpa) await dialog.getByLabel("Minimum GPA").fill(input.minGpa);
  if (input.gpaScale) await dialog.getByLabel("GPA scale").selectOption(input.gpaScale);
  if (input.minIelts) await dialog.getByLabel("Minimum IELTS overall").fill(input.minIelts);
  if (input.source) await dialog.getByLabel("Official requirements URL").fill(input.source);
  await dialog.getByRole("button", { name: "Save record" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Application added." }).first()).toBeVisible();
}

export async function openApplicationForEdit(page: Page, title: string): Promise<Locator> {
  await page.getByRole("button", { name: `Edit ${title}` }).click();
  const dialog = recordDialog(page, `Edit application`);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("University", { exact: true })).toHaveValue(title);
  return dialog;
}

export async function signOutFromSidebar(page: Page): Promise<void> {
  const button = sidebar(page).getByRole("button", { name: "Sign out" });
  if (!(await sidebar(page).isVisible())) {
    await page.getByRole("button", { name: "Open navigation" }).click();
  }
  await button.click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
}

export async function waitForObjectCount(page: Page, count: number): Promise<FakeState> {
  let last = await getFakeState();
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (last.objects.length === count) return last;
    await page.waitForTimeout(100);
    last = await getFakeState();
  }
  expect(last.objects, `expected ${count} stored objects`).toHaveLength(count);
  return last;
}
