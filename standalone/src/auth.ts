// Keep authentication errors actionable without exposing raw callback data.
export function authError(error: unknown): string {
  const e = error as {code?: string; message?: string} | null;
  const code = e?.code;
  const message = e?.message || '';
  if (code === 'email_not_confirmed') return 'Confirm your email first. You can resend the confirmation link below.';
  if (code === 'invalid_credentials') return 'Email or password is incorrect. Check your details or reset your password.';
  if (code === 'otp_expired') return 'This link has expired. Request a new confirmation or password reset link.';
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit') return 'Too many attempts. Wait a few minutes before trying again.';
  if (code === 'email_address_not_authorized' || /email address.*not authorized|error sending.*email/i.test(message)) return 'The email service could not deliver your link. Contact the site owner to check email delivery settings.';
  if (/failed to fetch|network|fetch failed/i.test(message)) return 'Could not reach the authentication service. Check your connection and try again.';
  return message || 'Authentication failed. Please try again.';
}
export function callbackError(url: string): string {
  const u = new URL(url);
  const hash = new URLSearchParams(u.hash.slice(1));
  const code = hash.get('error_code') || u.searchParams.get('error_code');
  const error = hash.get('error') || u.searchParams.get('error');
  if (!code && !error) return '';
  if (code === 'otp_expired') return authError({code});
  return 'This sign-in link could not be used. Request a new link or sign in with your password.';
}
