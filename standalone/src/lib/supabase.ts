import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface SupabasePublicConfig {
  url: string;
  publishableKey: string;
  googleEnabled: boolean;
}

export type ConfigResult =
  | { ok: true; config: SupabasePublicConfig }
  | { ok: false; error: string };

interface JwtPayload {
  role?: unknown;
  ref?: unknown;
}

function decodeJwtPayload(token: string): JwtPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = atob(padded);
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null ? (parsed as JwtPayload) : null;
  } catch {
    return null;
  }
}

/**
 * Validates the browser-visible Supabase configuration. There is deliberately
 * no hard-coded fallback project: a missing or malformed build environment
 * fails closed instead of silently sending user data to another project.
 */
export function validatePublicConfig(
  rawUrl: string | undefined,
  rawKey: string | undefined,
  googleEnabled = false
): ConfigResult {
  const urlValue = (rawUrl ?? "").trim();
  const keyValue = (rawKey ?? "").trim();

  if (!urlValue || !keyValue) {
    return {
      ok: false,
      error:
        "Supabase is not configured for this build. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in the build environment.",
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(urlValue);
  } catch {
    return { ok: false, error: "VITE_SUPABASE_URL is not a valid URL." };
  }
  const isLocal =
    parsedUrl.hostname === "localhost" ||
    parsedUrl.hostname === "127.0.0.1" ||
    parsedUrl.hostname === "[::1]" ||
    parsedUrl.hostname === "::1";
  if (parsedUrl.protocol !== "https:" && !(parsedUrl.protocol === "http:" && isLocal)) {
    return { ok: false, error: "VITE_SUPABASE_URL must use https (http is allowed only for localhost testing)." };
  }
  if (parsedUrl.username || parsedUrl.password) {
    return { ok: false, error: "VITE_SUPABASE_URL must not contain credentials." };
  }
  if (parsedUrl.pathname !== "/" && parsedUrl.pathname !== "") {
    return {
      ok: false,
      error: "VITE_SUPABASE_URL must be the project origin (for example https://abc.supabase.co).",
    };
  }

  // Reject secret keys explicitly. They must never be shipped to a browser.
  if (keyValue.startsWith("sb_secret_") || keyValue.toLowerCase().includes("service_role")) {
    return {
      ok: false,
      error: "A secret or service-role key was supplied. Use the public publishable (or legacy anon) key only.",
    };
  }

  if (keyValue.startsWith("sb_publishable_")) {
    if (keyValue.length < 28) {
      return { ok: false, error: "VITE_SUPABASE_PUBLISHABLE_KEY does not look like a complete publishable key." };
    }
  } else if (keyValue.startsWith("eyJ")) {
    const payload = decodeJwtPayload(keyValue);
    if (!payload || payload.role !== "anon") {
      return {
        ok: false,
        error: "The supplied Supabase key is not a legacy anon key. Use the publishable key instead.",
      };
    }
  } else {
    return {
      ok: false,
      error:
        "VITE_SUPABASE_PUBLISHABLE_KEY must be a Supabase publishable key (sb_publishable_…) or a legacy anon key.",
    };
  }

  return {
    ok: true,
    config: {
      url: parsedUrl.origin,
      publishableKey: keyValue,
      googleEnabled,
    },
  };
}

export function createSupabaseClient(
  config: SupabasePublicConfig,
  options: { storage?: Storage; persistSession?: boolean } = {}
): SupabaseClient {
  return createClient(config.url, config.publishableKey, {
    auth: {
      persistSession: options.persistSession ?? true,
      autoRefreshToken: options.persistSession ?? true,
      detectSessionInUrl: false,
      flowType: "pkce",
      storageKey: "admitpilot-auth-v1",
      ...(options.storage ? { storage: options.storage } : {}),
    },
  });
}

// Vite only exposes explicitly prefixed variables. Reading them directly also
// ensures dead-code elimination removes nothing unexpectedly.
export const configResult: ConfigResult = validatePublicConfig(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  import.meta.env.VITE_ENABLE_GOOGLE_AUTH === "true"
);

export const supabase: SupabaseClient | null = configResult.ok
  ? createSupabaseClient(configResult.config)
  : null;

export function requireSupabase(): SupabaseClient {
  if (!supabase) {
    throw new Error(configResult.ok ? "Supabase client is unavailable." : configResult.error);
  }
  return supabase;
}
