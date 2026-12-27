import { describe, expect, it } from "vitest";
import {
  authError,
  authRedirectUrl,
  normalizeEmail,
  parseAuthCallback,
  scrubAuthUrl,
  validateNewPassword,
} from "../auth";

describe("authError", () => {
  it("maps Supabase error codes to safe, actionable messages", () => {
    expect(authError({ code: "email_not_confirmed" })).toMatch(/Confirm your email/);
    expect(authError({ code: "invalid_credentials" })).toMatch(/incorrect/);
    expect(authError({ message: "Invalid login credentials" })).toMatch(/incorrect/);
    expect(authError({ code: "otp_expired" })).toMatch(/expired/);
    expect(authError({ code: "flow_state_not_found" })).toMatch(/different browser/i);
    expect(authError({ message: "both auth code and code verifier should be non-empty" })).toMatch(/different browser/i);
    expect(authError({ code: "over_email_send_rate_limit" })).toMatch(/Too many attempts/);
    expect(authError({ status: 429 })).toMatch(/Too many attempts/);
    expect(authError({ code: "weak_password" })).toMatch(/stronger password/);
    expect(authError({ code: "same_password" })).toMatch(/different from your current password/);
    expect(authError({ code: "validation_failed" })).toMatch(/valid email/);
    expect(authError({ code: "user_already_exists" })).toMatch(/already exist/);
    expect(authError({ code: "signup_disabled" })).toMatch(/disabled/);
    expect(authError({ code: "provider_disabled" })).toMatch(/Google sign-in/);
    expect(authError({ message: "Error sending confirmation email (SMTP)" })).toMatch(/SMTP/);
    expect(authError({ name: "TypeError", message: "Failed to fetch" })).toMatch(/Could not reach/);
    expect(authError({ code: "session_not_found" })).toMatch(/session has ended/);
    expect(authError({ message: "Reauthentication required" })).toMatch(/sign in again/i);
  });

  it("does not echo raw tokens, HTML or URLs for unknown errors", () => {
    const message = authError({
      code: "unexpected",
      message: "<b>Server error</b> for https://evil.example.com/?token=abc123",
    });
    expect(message).not.toContain("<b>");
    expect(message).not.toContain("https://");
    expect(message).toBe("Server error for");
    expect(authError(null)).toBe("Authentication failed. Please try again.");
    expect(authError({ message: "x".repeat(500) }).length).toBeLessThanOrEqual(200);
  });
});

describe("parseAuthCallback", () => {
  const base = "https://app.example.com/";

  it("returns none when the URL has no auth parameters", () => {
    expect(parseAuthCallback(base)).toEqual({ kind: "none" });
    expect(parseAuthCallback(`${base}?foo=bar#section`)).toEqual({ kind: "none" });
    expect(parseAuthCallback("not a url")).toEqual({ kind: "none" });
  });

  it("parses PKCE codes from query and hash", () => {
    expect(parseAuthCallback(`${base}?code=pkce-code-123`)).toEqual({ kind: "code", code: "pkce-code-123" });
    expect(parseAuthCallback(`${base}#code=hash-code-456`)).toEqual({ kind: "code", code: "hash-code-456" });
  });

  it("rejects malformed or oversized codes", () => {
    expect(parseAuthCallback(`${base}?code=has%20space`)).toMatchObject({ kind: "error" });
    expect(parseAuthCallback(`${base}?code=${"a".repeat(1025)}`)).toMatchObject({ kind: "error" });
  });

  it("maps expired, denied and server error callbacks to friendly messages", () => {
    expect(parseAuthCallback(`${base}?error=access_denied&error_code=otp_expired`)).toEqual({
      kind: "error",
      message: "This confirmation or recovery link has expired. Request a new link and try again.",
    });
    expect(parseAuthCallback(`${base}#error=access_denied&error_code=otp_expired`)).toMatchObject({
      kind: "error",
      message: expect.stringMatching(/expired/i),
    });
    expect(parseAuthCallback(`${base}?error=access_denied`)).toEqual({
      kind: "error",
      message: "This sign-in link was cancelled or denied. Request a new link or sign in with your password.",
    });
    expect(parseAuthCallback(`${base}?error_code=server_error`)).toMatchObject({
      kind: "error",
      message: expect.stringMatching(/could not complete/i),
    });
    expect(parseAuthCallback(`${base}?error_code=something_else`)).toMatchObject({
      kind: "error",
      message: expect.stringMatching(/invalid or has already been used/i),
    });
  });

  it("parses email OTP token_hash links and rejects unknown types", () => {
    expect(parseAuthCallback(`${base}?token_hash=abcdef123456&type=recovery`)).toEqual({
      kind: "token_hash",
      tokenHash: "abcdef123456",
      type: "recovery",
    });
    expect(parseAuthCallback(`${base}?token_hash=abcdef123456&type=sudo`)).toMatchObject({ kind: "error" });
    expect(parseAuthCallback(`${base}?token_hash=short&type=signup`)).toMatchObject({ kind: "error" });
    expect(parseAuthCallback(`${base}?token_hash=abc$def&type=signup`)).toMatchObject({ kind: "error" });
    expect(parseAuthCallback(`${base}?type=recovery`)).toMatchObject({ kind: "error" });
    expect(parseAuthCallback(`${base}?type=signup&token_hash=`)).toMatchObject({ kind: "error" });
  });

  it("parses legacy implicit tokens only from the hash fragment", () => {
    expect(
      parseAuthCallback(`${base}#access_token=at-123&refresh_token=rt-456&expires_in=3600&token_type=bearer`)
    ).toEqual({ kind: "implicit", accessToken: "at-123", refreshToken: "rt-456" });
    expect(parseAuthCallback(`${base}?access_token=at-123&refresh_token=rt-456`)).toEqual({ kind: "none" });
    expect(parseAuthCallback(`${base}#access_token=at-123`)).toEqual({ kind: "none" });
  });

  it("prefers error details over codes", () => {
    expect(parseAuthCallback(`${base}?code=abc&error=access_denied`)).toMatchObject({ kind: "error" });
  });
});

describe("scrubAuthUrl", () => {
  it("removes query and hash auth parameters while keeping unrelated ones", () => {
    const dirty =
      "https://app.example.com/?code=abc&token_hash=abc&type=recovery&error=access_denied&error_code=otp_expired&error_description=bad&state=xyz&sb=1&foo=keep#access_token=at&refresh_token=rt&expires_in=3600&expires_at=99&token_type=bearer&provider_token=p&provider_refresh_token=pr&tab=notes";
    expect(scrubAuthUrl(dirty)).toBe("https://app.example.com/?foo=keep#tab=notes");
  });

  it("removes the hash entirely when only auth parameters were present", () => {
    expect(scrubAuthUrl("https://app.example.com/#access_token=at&refresh_token=rt")).toBe("https://app.example.com/");
    expect(scrubAuthUrl("https://app.example.com/?code=abc")).toBe("https://app.example.com/");
  });

  it("returns non-URL input unchanged", () => {
    expect(scrubAuthUrl("not a url")).toBe("not a url");
  });
});

describe("password and email helpers", () => {
  it("validates new passwords", () => {
    expect(validateNewPassword("short1")).toMatch(/at least 8/);
    expect(validateNewPassword(`a1${"x".repeat(80)}`)).toMatch(/72/);
    expect(validateNewPassword("abcdefgh")).toMatch(/letter and one number/);
    expect(validateNewPassword("12345678")).toMatch(/letter and one number/);
    expect(validateNewPassword("Str0ngPass!23", "str0ngpass!23")).toMatch(/same as your email/);
    expect(validateNewPassword("Str0ngPass!23", "someone@example.com")).toBeNull();
  });

  it("normalizes emails and builds a single callback URL", () => {
    expect(normalizeEmail("  Student@Example.COM ")).toBe("student@example.com");
    expect(authRedirectUrl("https://admitpilot.netlify.app/")).toBe("https://admitpilot.netlify.app/");
    expect(authRedirectUrl("https://admitpilot.netlify.app")).toBe("https://admitpilot.netlify.app/");
  });
});
