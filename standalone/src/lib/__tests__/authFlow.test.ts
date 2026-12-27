import { afterEach, describe, expect, it, vi } from "vitest";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { handleAuthCallback, readSession } from "../authFlow";

function mockClient(overrides: Record<string, unknown> = {}) {
  const auth = {
    exchangeCodeForSession: vi.fn(),
    verifyOtp: vi.fn(),
    setSession: vi.fn(),
    getSession: vi.fn(),
    ...overrides,
  };
  return { client: { auth } as unknown as SupabaseClient, auth };
}

const fakeSession = { access_token: "token", refresh_token: "refresh", user: { id: "user-1" } } as unknown as Session;

afterEach(() => {
  window.history.replaceState({}, "", "/");
});

describe("handleAuthCallback", () => {
  it("returns handled:false when there is nothing to process", async () => {
    const { client, auth } = mockClient();
    const outcome = await handleAuthCallback(client, "http://localhost:3000/?tab=overview");
    expect(outcome).toEqual({ error: "", recovery: false, handled: false });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("exchanges PKCE codes, detects recovery and strips tokens from the address bar", async () => {
    window.history.replaceState({}, "", "/?code=secret-code&type=recovery&keep=1#code=secret-code");
    const { client, auth } = mockClient({
      exchangeCodeForSession: vi.fn().mockResolvedValue({ data: { session: fakeSession }, error: null }),
    });
    const outcome = await handleAuthCallback(client, window.location.href);
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("secret-code");
    expect(outcome).toEqual({ error: "", recovery: true, handled: true });
    expect(window.location.search).toBe("?keep=1");
    expect(window.location.hash).toBe("");
    expect(window.location.href).not.toContain("secret-code");

    // Second call for the same client is memoized (single-use code only exchanged once).
    const again = await handleAuthCallback(client, "http://localhost:3000/?code=another-code");
    expect(again).toEqual(outcome);
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it("recognises recovery from the token response redirectType", async () => {
    const { client } = mockClient({
      exchangeCodeForSession: vi.fn().mockResolvedValue({ data: { session: fakeSession, redirectType: "recovery" }, error: null }),
    });
    const outcome = await handleAuthCallback(client, "http://localhost:3000/?code=abc");
    expect(outcome).toEqual({ error: "", recovery: true, handled: true });
  });

  it("maps exchange failures to safe messages and still scrubs the URL", async () => {
    window.history.replaceState({}, "", "/?code=expired-code");
    const { client } = mockClient({
      exchangeCodeForSession: vi.fn().mockResolvedValue({
        data: { session: null },
        error: { code: "invalid_grant", message: "invalid flow state, no valid flow state found" },
      }),
    });
    const outcome = await handleAuthCallback(client, window.location.href);
    expect(outcome.handled).toBe(true);
    expect(outcome.recovery).toBe(false);
    expect(outcome.error).toMatch(/Email or password is incorrect|expired|invalid/i);
    expect(window.location.href).not.toContain("expired-code");
  });

  it("verifies email token_hash links and flags recovery links", async () => {
    const { client, auth } = mockClient({
      verifyOtp: vi.fn().mockResolvedValue({ data: { session: fakeSession }, error: null }),
    });
    const outcome = await handleAuthCallback(
      client,
      "http://localhost:3000/?token_hash=abcdef1234567890&type=recovery&foo=bar"
    );
    expect(auth.verifyOtp).toHaveBeenCalledWith({ token_hash: "abcdef1234567890", type: "recovery" });
    expect(outcome).toEqual({ error: "", recovery: true, handled: true });
    expect(window.location.search).toBe("?foo=bar");
  });

  it("handles legacy implicit hash tokens via setSession", async () => {
    const { client, auth } = mockClient({
      setSession: vi.fn().mockResolvedValue({ data: { session: fakeSession }, error: null }),
    });
    const outcome = await handleAuthCallback(
      client,
      "http://localhost:3000/#access_token=at-123&refresh_token=rt-456&expires_in=3600&token_type=bearer"
    );
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: "at-123", refresh_token: "rt-456" });
    expect(outcome).toEqual({ error: "", recovery: false, handled: true });
    expect(window.location.hash).toBe("");
  });

  it("handles expired or denied links without calling Supabase", async () => {
    window.history.replaceState({}, "", "/?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid");
    const { client, auth } = mockClient();
    const outcome = await handleAuthCallback(client, window.location.href);
    expect(outcome).toEqual({
      error: "This confirmation or recovery link has expired. Request a new link and try again.",
      recovery: false,
      handled: true,
    });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(window.location.href).toBe("http://localhost:3000/");
  });
});

describe("readSession", () => {
  it("returns the current session or a friendly error", async () => {
    const ok = mockClient({ getSession: vi.fn().mockResolvedValue({ data: { session: fakeSession }, error: null }) });
    expect(await readSession(ok.client)).toEqual({ session: fakeSession, error: "" });

    const empty = mockClient({ getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }) });
    expect(await readSession(empty.client)).toEqual({ session: null, error: "" });

    const failure = mockClient({
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: { code: "refresh_token_not_found", message: "Invalid Refresh Token" } }),
    });
    expect(await readSession(failure.client)).toEqual({ session: null, error: "Your session has ended. Sign in again." });

    const throwing = mockClient({ getSession: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) });
    expect((await readSession(throwing.client)).error).toMatch(/Could not reach/);
  });
});
