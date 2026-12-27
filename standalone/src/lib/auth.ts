export type AuthMode = "login" | "signup" | "forgot" | "recover" | "resend";

export const EMAIL_OTP_TYPES = [
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
] as const;
export type EmailOtpType = (typeof EMAIL_OTP_TYPES)[number];

const KNOWN_OTP_TYPES: readonly string[] = EMAIL_OTP_TYPES;

/**
 * Converts Supabase auth failures into safe, actionable guidance. Raw callback
 * parameters and tokens are never included.
 */
export function authError(error: unknown): string {
  const e = error as { code?: unknown; message?: unknown; status?: unknown; name?: unknown } | null;
  const code = typeof e?.code === "string" ? e.code : "";
  const message = typeof e?.message === "string" ? e.message : "";
  const status = typeof e?.status === "number" ? e.status : 0;
  const lower = message.toLowerCase();

  if (code === "email_not_confirmed") {
    return "Confirm your email address before signing in. You can send a new confirmation link below.";
  }
  if (code === "invalid_credentials" || code === "invalid_grant" || lower.includes("invalid login credentials")) {
    return "Email or password is incorrect. Check your details or reset your password.";
  }
  if (code === "otp_expired" || code === "expired" || lower.includes("expired")) {
    return "This link has expired. Request a new confirmation or password reset link.";
  }
  if (
    code === "flow_state_not_found" ||
    code === "flow_state_expired" ||
    /code verifier|flow state/i.test(message)
  ) {
    return "This link was opened in a different browser or has expired. Open it in the browser where you requested it, or request a new link below.";
  }
  if (
    code === "over_email_send_rate_limit" ||
    code === "over_request_rate_limit" ||
    status === 429 ||
    lower.includes("rate limit") ||
    lower.includes("too many")
  ) {
    return "Too many attempts. Wait a few minutes before trying again.";
  }
  if (code === "weak_password" || lower.includes("weak password") || lower.includes("password should be")) {
    return "Choose a stronger password with at least 8 characters, including letters and numbers.";
  }
  if (code === "same_password" || lower.includes("should be different")) {
    return "Choose a password that is different from your current password.";
  }
  if (code === "validation_failed" || code === "email_address_invalid") {
    return "Enter a valid email address.";
  }
  if (code === "user_already_exists" || code === "email_exists" || lower.includes("already registered")) {
    return "An account may already exist for this email. Sign in or reset your password.";
  }
  if (code === "signup_disabled") {
    return "New account registrations are currently disabled for this site.";
  }
  if (code === "provider_disabled" || code === "oauth_provider_not_supported") {
    return "Google sign-in is not enabled for this project yet.";
  }
  if (
    code === "email_address_not_authorized" ||
    /email address.*not authorized|error sending.*email|smtp/i.test(message)
  ) {
    return "The email service could not deliver your link. The site owner needs to configure a custom SMTP provider.";
  }
  if (
    code === "request_timeout" ||
    code === "network_error" ||
    /failed to fetch|network|fetch failed|load failed|timeout/i.test(message) ||
    e?.name === "TypeError"
  ) {
    return "Could not reach the authentication service. Check your connection and try again.";
  }
  if (code === "session_not_found" || code === "refresh_token_not_found" || lower.includes("invalid refresh token")) {
    return "Your session has ended. Sign in again.";
  }
  if (code === "reauth_nonce_missing" || lower.includes("reauthentication")) {
    return "For security, sign in again before changing your password.";
  }
  // Keep unknown server messages bounded and never echo HTML or URLs.
  const safe = message.replace(/<[^>]*>/g, "").replace(/https?:\/\/\S+/g, "").trim().slice(0, 200);
  return safe || "Authentication failed. Please try again.";
}

export type CallbackResult =
  | { kind: "none" }
  | { kind: "error"; message: string }
  | { kind: "code"; code: string }
  | { kind: "token_hash"; tokenHash: string; type: EmailOtpType }
  | { kind: "implicit"; accessToken: string; refreshToken: string };

function callbackMessageForCode(code: string): string {
  if (code === "otp_expired") {
    return "This confirmation or recovery link has expired. Request a new link and try again.";
  }
  if (code === "access_denied") {
    return "This sign-in link was cancelled or denied. Request a new link or sign in with your password.";
  }
  if (code === "server_error") {
    return "The authentication service could not complete this link. Try again in a moment.";
  }
  return "This sign-in link is invalid or has already been used. Request a new link or sign in with your password.";
}

const EMAIL_OTP_HINT =
  "This confirmation or recovery link is invalid or has expired. Request a new link and try again.";

/**
 * Inspects an auth redirect URL without exposing any token or raw callback
 * description to the UI. Supports PKCE `code`, email OTP `token_hash`, and
 * legacy implicit hash tokens.
 */
export function parseAuthCallback(href: string): CallbackResult {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { kind: "none" };
  }
  const hashRaw = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
  const hash = new URLSearchParams(hashRaw);
  const get = (key: string) => url.searchParams.get(key) ?? hash.get(key) ?? "";

  const errorCode = get("error_code");
  const error = get("error");
  if (errorCode || error) {
    return { kind: "error", message: callbackMessageForCode(errorCode || error) };
  }

  const code = get("code");
  if (code) {
    if (code.length > 1024 || /\s/.test(code)) return { kind: "error", message: callbackMessageForCode("invalid") };
    return { kind: "code", code };
  }

  const tokenHash = get("token_hash");
  if (tokenHash) {
    const type = get("type");
    if (
      !KNOWN_OTP_TYPES.includes(type) ||
      tokenHash.length < 8 ||
      tokenHash.length > 1024 ||
      !/^[A-Za-z0-9_-]+$/.test(tokenHash)
    ) {
      return { kind: "error", message: EMAIL_OTP_HINT };
    }
    return { kind: "token_hash", tokenHash, type: type as EmailOtpType };
  }

  // Legacy implicit flow tokens in the URL fragment.
  if (hashRaw && hash.get("access_token") && hash.get("refresh_token")) {
    return {
      kind: "implicit",
      accessToken: hash.get("access_token") as string,
      refreshToken: hash.get("refresh_token") as string,
    };
  }

  if (get("type") === "recovery" || get("type") === "signup" || get("type") === "email") {
    return { kind: "error", message: EMAIL_OTP_HINT };
  }

  return { kind: "none" };
}

const AUTH_QUERY_KEYS = [
  "code",
  "token_hash",
  "type",
  "error",
  "error_code",
  "error_description",
  "access_token",
  "refresh_token",
  "expires_in",
  "expires_at",
  "token_type",
  "provider_token",
  "provider_refresh_token",
  "state",
  "sb",
];

/**
 * Removes authentication parameters from the address bar so tokens and
 * callback details are not left in history, screenshots or copied links.
 */
export function scrubAuthUrl(href: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  for (const key of AUTH_QUERY_KEYS) url.searchParams.delete(key);
  if (url.hash) {
    const hash = new URLSearchParams(url.hash.slice(1));
    for (const key of AUTH_QUERY_KEYS) hash.delete(key);
    const rest = hash.toString();
    url.hash = rest ? `#${rest}` : "";
  }
  return `${url.origin}${url.pathname}${url.search}${url.hash}`;
}

/** Validates a new password before calling Supabase. */
export function validateNewPassword(password: string, email?: string): string | null {
  if (password.length < 8) return "Password must be at least 8 characters.";
  if (password.length > 72) return "Password must be 72 characters or fewer.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Password must include at least one letter and one number.";
  }
  if (email && password.toLowerCase() === email.trim().toLowerCase()) {
    return "Password must not be the same as your email address.";
  }
  return null;
}

/** Returns the single callback URL registered for this deployment. */
export function authRedirectUrl(origin: string = window.location.origin): string {
  return `${origin.replace(/\/+$/, "")}/`;
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}
