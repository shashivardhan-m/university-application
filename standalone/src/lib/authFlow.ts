import type { SupabaseClient, Session } from "@supabase/supabase-js";
import { authError, parseAuthCallback, scrubAuthUrl } from "./auth";

export interface CallbackOutcome {
  error: string;
  recovery: boolean;
  handled: boolean;
}

const callbackPromises = new WeakMap<SupabaseClient, Promise<CallbackOutcome>>();

function hasRecoveryType(href: string): boolean {
  try {
    const url = new URL(href);
    const hash = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.hash);
    return url.searchParams.get("type") === "recovery" || hash.get("type") === "recovery";
  } catch {
    return false;
  }
}

function removeCallbackParams(href: string): void {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  try {
    const clean = scrubAuthUrl(href);
    const url = new URL(clean);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Never let URL cleanup failures surface callback details.
  }
}

/**
 * Processes an authentication redirect exactly once per browser page load:
 * PKCE `code`, email `token_hash`, and legacy implicit hash tokens. The URL is
 * scrubbed afterwards so tokens never remain in history or the address bar.
 */
export function handleAuthCallback(
  client: SupabaseClient,
  href: string = window.location.href
): Promise<CallbackOutcome> {
  const existing = callbackPromises.get(client);
  if (existing) return existing;

  const promise = (async (): Promise<CallbackOutcome> => {
    const parsed = parseAuthCallback(href);
    if (parsed.kind === "none") return { error: "", recovery: false, handled: false };

    if (parsed.kind === "error") {
      removeCallbackParams(href);
      return { error: parsed.message, recovery: false, handled: true };
    }

    try {
      if (parsed.kind === "code") {
        // Exchange before scrubbing: auth-js reads optional flow parameters
        // and the PKCE verifier keyed by the current URL during exchange.
        const { data, error } = await client.auth.exchangeCodeForSession(parsed.code);
        if (error) throw error;
        const redirectType = (data as { redirectType?: string | null } | null)?.redirectType;
        removeCallbackParams(href);
        return {
          error: "",
          recovery: redirectType === "recovery" || hasRecoveryType(href),
          handled: true,
        };
      }
      if (parsed.kind === "token_hash") {
        const { error } = await client.auth.verifyOtp({
          token_hash: parsed.tokenHash,
          type: parsed.type,
        });
        if (error) throw error;
        removeCallbackParams(href);
        return { error: "", recovery: parsed.type === "recovery", handled: true };
      }
      if (parsed.kind === "implicit") {
        const { error } = await client.auth.setSession({
          access_token: parsed.accessToken,
          refresh_token: parsed.refreshToken,
        });
        if (error) throw error;
        removeCallbackParams(href);
        return { error: "", recovery: hasRecoveryType(href), handled: true };
      }
      return { error: "", recovery: false, handled: false };
    } catch (error) {
      removeCallbackParams(href);
      return { error: authError(error), recovery: false, handled: true };
    }
  })();

  callbackPromises.set(client, promise);
  return promise;
}

/** Test helper: forget memoized callback handling for a client. */
export function resetAuthCallbackCache(): void {
  // WeakMap has no clear(); tests create fresh clients. Kept for symmetry.
}

export interface SessionSnapshot {
  session: Session | null;
  recovery: boolean;
  callbackError: string;
}

export async function readSession(
  client: SupabaseClient
): Promise<{ session: Session | null; error: string }> {
  try {
    const { data, error } = await client.auth.getSession();
    if (error) return { session: null, error: authError(error) };
    return { session: data.session ?? null, error: "" };
  } catch (error) {
    return { session: null, error: authError(error) };
  }
}
