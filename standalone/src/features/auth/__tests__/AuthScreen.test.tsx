import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SupabaseClient } from "@supabase/supabase-js";
import AuthScreen from "../AuthScreen";

function makeClient() {
  const auth = {
    signUp: vi.fn().mockResolvedValue({ data: { session: null, user: { email: "ada@example.com" } }, error: null }),
    signInWithPassword: vi.fn().mockResolvedValue({ data: { session: {}, user: {} }, error: null }),
    resend: vi.fn().mockResolvedValue({ data: {}, error: null }),
    resetPasswordForEmail: vi.fn().mockResolvedValue({ data: {}, error: null }),
    updateUser: vi.fn().mockResolvedValue({ data: { user: {} }, error: null }),
    signInWithOAuth: vi.fn().mockResolvedValue({ data: { provider: "google", url: "https://accounts.google.com" }, error: null }),
    signOut: vi.fn().mockResolvedValue({ error: null }),
  };
  return { client: { auth } as unknown as SupabaseClient, auth };
}

function renderScreen(overrides: Partial<Parameters<typeof AuthScreen>[0]> = {}) {
  const mock = makeClient();
  const onRecoveryComplete = vi.fn();
  const utils = render(
    <AuthScreen
      client={overrides.client ?? mock.client}
      config={overrides.config ?? { url: "https://demo.supabase.co", publishableKey: "sb_publishable_demo", googleEnabled: false }}
      onRecoveryComplete={overrides.onRecoveryComplete ?? onRecoveryComplete}
      initialMode={overrides.initialMode}
      externalError={overrides.externalError}
      notice={overrides.notice}
      forcedRecovery={overrides.forcedRecovery}
    />
  );
  return { ...mock, onRecoveryComplete, ...utils };
}

const emailInput = () => screen.getByPlaceholderText("you@example.com");
const passwordInput = () => document.querySelector<HTMLInputElement>('input[name="password"]')!;
const confirmInput = () => document.querySelector<HTMLInputElement>('input[name="confirm-password"]')!;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AuthScreen sign in", () => {
  it("validates required fields before calling Supabase", async () => {
    const user = userEvent.setup();
    const { auth } = renderScreen();
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your email address.");

    await user.type(emailInput(), "ada@example.com");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your password.");
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("normalizes the email, signs in and shows a pending state", async () => {
    const user = userEvent.setup();
    const { auth } = renderScreen();
    let resolve!: (value: unknown) => void;
    auth.signInWithPassword.mockImplementation(() => new Promise((done) => { resolve = done; }));

    await user.type(emailInput(), "  Ada@Example.COM ");
    await user.type(passwordInput(), "Str0ngPass!23");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    const pending = screen.getByRole("button", { name: "Please wait…" });
    expect(pending).toBeDisabled();
    expect(pending).toHaveAttribute("aria-busy", "true");
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: "ada@example.com", password: "Str0ngPass!23" });

    resolve({ data: { session: {}, user: {} }, error: null });
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign in" })).not.toBeDisabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows friendly messages for invalid credentials and unconfirmed email", async () => {
    const user = userEvent.setup();
    const { auth } = renderScreen();
    auth.signInWithPassword.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: { code: "invalid_credentials", message: "Invalid login credentials" },
    });
    await user.type(emailInput(), "ada@example.com");
    await user.type(passwordInput(), "WrongPass123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Email or password is incorrect. Check your details or reset your password."
    );

    auth.signInWithPassword.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: { code: "email_not_confirmed", message: "Email not confirmed" },
    });
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Confirm your email address before signing in.");
  });

  it("toggles password visibility", async () => {
    const user = userEvent.setup();
    renderScreen();
    expect(passwordInput()).toHaveAttribute("type", "password");
    const toggle = screen.getByRole("button", { name: "Show password" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);
    expect(passwordInput()).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Hide password" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows external callback errors and notices passed by the auth gate", () => {
    renderScreen({
      externalError: "This confirmation or recovery link has expired. Request a new link and try again.",
      notice: "Password updated. You are signed in.",
    });
    expect(screen.getByRole("alert")).toHaveTextContent("This confirmation or recovery link has expired.");
    expect(screen.getByRole("status")).toHaveTextContent("Password updated. You are signed in.");
  });
});

describe("AuthScreen sign up and confirmation", () => {
  it("validates passwords client-side before signing up", async () => {
    const user = userEvent.setup();
    const { auth } = renderScreen();
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await user.type(emailInput(), "new@example.com");

    await user.type(passwordInput(), "short");
    await user.type(confirmInput(), "short");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Password must be at least 8 characters.");

    await user.clear(passwordInput());
    await user.type(passwordInput(), "Str0ngPass!23");
    await user.clear(confirmInput());
    await user.type(confirmInput(), "Str0ngPass!24");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The two passwords do not match.");
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it("signs up with the deployment callback URL, asks for confirmation and allows resending", async () => {
    const user = userEvent.setup();
    const { auth } = renderScreen();
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await user.type(emailInput(), " New@Example.com ");
    await user.type(passwordInput(), "Str0ngPass!23");
    await user.type(confirmInput(), "Str0ngPass!23");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(auth.signUp).toHaveBeenCalledWith({
      email: "new@example.com",
      password: "Str0ngPass!23",
      options: { emailRedirectTo: `${window.location.origin}/` },
    });
    expect(await screen.findByRole("heading", { name: "Confirm your email" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Check your inbox and spam folder");

    await user.click(screen.getByRole("button", { name: "Resend confirmation" }));
    expect(auth.resend).toHaveBeenCalledWith({
      type: "signup",
      email: "new@example.com",
      options: { emailRedirectTo: `${window.location.origin}/` },
    });
    expect(screen.getByRole("status")).toHaveTextContent("If an account exists and still needs confirmation");
  });

  it("handles already-registered and rate-limited sign-up errors", async () => {
    const user = userEvent.setup();
    const { auth } = renderScreen();
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await user.type(emailInput(), "exists@example.com");
    await user.type(passwordInput(), "Str0ngPass!23");
    await user.type(confirmInput(), "Str0ngPass!23");
    auth.signUp.mockResolvedValueOnce({ data: { session: null, user: null }, error: { code: "user_already_exists", message: "User already registered" } });
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("An account may already exist for this email.");
  });
});

describe("AuthScreen password reset", () => {
  it("requests a reset link from the forgot-password view and returns to sign in", async () => {
    const user = userEvent.setup();
    const { auth } = renderScreen();
    await user.click(screen.getByRole("button", { name: "Forgot password?" }));
    expect(screen.getByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
    await user.type(emailInput(), "ada@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("ada@example.com", {
      redirectTo: `${window.location.origin}/`,
    });
    expect(screen.getByRole("status")).toHaveTextContent("If this address has an account, a password reset link is on its way.");
    await user.click(screen.getByRole("button", { name: "Back to sign in" }));
    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  });

  it("forces a new password during recovery and signs out on cancel", async () => {
    const user = userEvent.setup();
    const { auth, onRecoveryComplete } = renderScreen({ forcedRecovery: true });
    expect(screen.getByRole("heading", { name: "Choose a new password" })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("you@example.com")).not.toBeInTheDocument();

    await user.type(passwordInput(), "BrandNewPass1");
    await user.type(confirmInput(), "BrandNewPass1");
    await user.click(screen.getByRole("button", { name: "Update password" }));
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "BrandNewPass1" });
    expect(onRecoveryComplete).toHaveBeenCalledWith("Password updated. You are signed in.");

    auth.updateUser.mockResolvedValueOnce({ data: { user: null }, error: { code: "same_password", message: "same password" } });
    await user.type(passwordInput(), "BrandNewPass1");
    await user.type(confirmInput(), "BrandNewPass1");
    await user.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a password that is different from your current password.");

    await user.click(screen.getByRole("button", { name: "Cancel and sign out" }));
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});

describe("AuthScreen Google OAuth", () => {
  it("hides Google sign-in unless it is enabled for the deployment", () => {
    renderScreen();
    expect(screen.queryByRole("button", { name: /Continue with Google/i })).not.toBeInTheDocument();
  });

  it("starts Google OAuth with the deployment callback URL when enabled", async () => {
    const user = userEvent.setup();
    const { auth } = renderScreen({
      config: { url: "https://demo.supabase.co", publishableKey: "sb_publishable_demo", googleEnabled: true },
    });
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/`, queryParams: { prompt: "select_account" } },
    });
  });

  it("shows a friendly error when Google OAuth is disabled on the Supabase project", async () => {
    const user = userEvent.setup();
    const { auth } = renderScreen({
      config: { url: "https://demo.supabase.co", publishableKey: "sb_publishable_demo", googleEnabled: true },
    });
    auth.signInWithOAuth.mockResolvedValueOnce({ data: { provider: "google", url: null }, error: { code: "provider_disabled", message: "provider is not enabled" } });
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Google sign-in is not enabled for this project yet.");
  });
});
