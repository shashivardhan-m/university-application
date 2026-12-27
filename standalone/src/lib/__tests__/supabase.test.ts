import { describe, expect, it } from "vitest";
import { validatePublicConfig } from "../supabase";

function fakeJwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.signature`;
}

const PUBLISHABLE = "sb_publishable_abcdefghijklmnopqrstuvwxyz012345";
const ANON_JWT = fakeJwt({ role: "anon", iss: "supabase", ref: "demo" });
const SERVICE_JWT = fakeJwt({ role: "service_role", iss: "supabase", ref: "demo" });

describe("validatePublicConfig", () => {
  it("fails closed when URL or key is missing", () => {
    for (const result of [
      validatePublicConfig(undefined, undefined),
      validatePublicConfig("https://demo.supabase.co", undefined),
      validatePublicConfig(undefined, PUBLISHABLE),
      validatePublicConfig("  ", "  "),
    ]) {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY/);
    }
  });

  it("accepts https project origins and normalizes the URL", () => {
    const result = validatePublicConfig("https://demo.supabase.co/", PUBLISHABLE, true);
    expect(result).toEqual({
      ok: true,
      config: { url: "https://demo.supabase.co", publishableKey: PUBLISHABLE, googleEnabled: true },
    });
  });

  it("allows http only for localhost / loopback development servers", () => {
    for (const url of ["http://localhost:54321", "http://127.0.0.1:54321", "http://[::1]:54321"]) {
      expect(validatePublicConfig(url, PUBLISHABLE).ok).toBe(true);
    }
    expect(validatePublicConfig("http://demo.supabase.co", PUBLISHABLE)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/must use https/),
    });
    expect(validatePublicConfig("http://localhost.evil.example", PUBLISHABLE)).toMatchObject({ ok: false });
  });

  it("rejects malformed URLs, embedded credentials, paths and non-http schemes", () => {
    expect(validatePublicConfig("not a url", PUBLISHABLE)).toMatchObject({ ok: false, error: /not a valid URL/ });
    expect(validatePublicConfig("https://user:pass@demo.supabase.co", PUBLISHABLE)).toMatchObject({
      ok: false,
      error: /must not contain credentials/,
    });
    expect(validatePublicConfig("https://demo.supabase.co/rest/v1", PUBLISHABLE)).toMatchObject({
      ok: false,
      error: /project origin/,
    });
    expect(validatePublicConfig("ftp://demo.supabase.co", PUBLISHABLE)).toMatchObject({ ok: false });
    expect(validatePublicConfig("javascript:alert(1)", PUBLISHABLE)).toMatchObject({ ok: false });
  });

  it("rejects secret and service-role keys so they can never reach a browser bundle", () => {
    expect(validatePublicConfig("https://demo.supabase.co", "sb_secret_abcdefghijklmnopqrstuvwxyz")).toMatchObject({
      ok: false,
      error: /secret or service-role key/,
    });
    expect(validatePublicConfig("https://demo.supabase.co", SERVICE_JWT)).toMatchObject({
      ok: false,
      error: /secret or service-role key/,
    });
    expect(validatePublicConfig("https://demo.supabase.co", "service_role")).toMatchObject({ ok: false });
  });

  it("validates publishable keys and legacy anon JWTs", () => {
    expect(validatePublicConfig("https://demo.supabase.co", "sb_publishable_short")).toMatchObject({
      ok: false,
      error: /does not look like a complete publishable key/,
    });
    expect(validatePublicConfig("https://demo.supabase.co", ANON_JWT)).toMatchObject({ ok: true });
    expect(validatePublicConfig("https://demo.supabase.co", fakeJwt({ role: "authenticated" }))).toMatchObject({
      ok: false,
      error: /not a legacy anon key/,
    });
    expect(validatePublicConfig("https://demo.supabase.co", "eyJnot.valid")).toMatchObject({ ok: false });
    expect(validatePublicConfig("https://demo.supabase.co", "plain-random-key")).toMatchObject({
      ok: false,
      error: /publishable key/,
    });
  });
});
