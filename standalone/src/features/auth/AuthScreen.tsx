import { useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CalendarDays,
  CheckCircle2,
  Eye,
  EyeOff,
  FolderOpen,
  GraduationCap,
  ShieldCheck,
} from "lucide-react";
import {
  authError,
  authRedirectUrl,
  normalizeEmail,
  validateNewPassword,
  type AuthMode,
} from "../../lib/auth";
import type { SupabasePublicConfig } from "../../lib/supabase";

export interface AuthScreenProps {
  client: SupabaseClient;
  config: SupabasePublicConfig;
  initialMode?: AuthMode;
  externalError?: string;
  notice?: string;
  forcedRecovery?: boolean;
  onRecoveryComplete: (message: string) => void;
}

const COPY: Record<AuthMode, { title: string; subtitle: string; submit: string }> = {
  login: {
    title: "Welcome back",
    subtitle: "Sign in to your AdmitPilot workspace.",
    submit: "Sign in",
  },
  signup: {
    title: "Create an account",
    subtitle: "Start organizing your applications.",
    submit: "Create account",
  },
  forgot: {
    title: "Reset your password",
    subtitle: "Enter your account email and we will send a reset link if it exists.",
    submit: "Send reset link",
  },
  resend: {
    title: "Confirm your email",
    subtitle: "Request another confirmation link if you did not receive one.",
    submit: "Resend confirmation",
  },
  recover: {
    title: "Choose a new password",
    subtitle: "Your recovery link was verified. Set a strong new password.",
    submit: "Update password",
  },
};

export default function AuthScreen({
  client,
  config,
  initialMode = "login",
  externalError = "",
  notice = "",
  forcedRecovery = false,
  onRecoveryComplete,
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(forcedRecovery ? "recover" : initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState(notice);
  const [passwordVisible, setPasswordVisible] = useState(false);

  const copy = COPY[mode];
  const shownError = error || externalError;

  function switchMode(next: AuthMode) {
    if (busy) return;
    setMode(next);
    setError("");
    setMessage("");
    setPassword("");
    setConfirmPassword("");
    setPasswordVisible(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");
    const cleanEmail = normalizeEmail(email);

    if (mode !== "recover" && !cleanEmail) {
      setError("Enter your email address.");
      return;
    }
    if (mode === "signup" || mode === "recover") {
      const passwordProblem = validateNewPassword(password, cleanEmail);
      if (passwordProblem) {
        setError(passwordProblem);
        return;
      }
      if (password !== confirmPassword) {
        setError("The two passwords do not match.");
        return;
      }
    }
    if (mode === "login" && !password) {
      setError("Enter your password.");
      return;
    }

    setBusy(true);
    try {
      if (mode === "signup") {
        const { data, error: signUpError } = await client.auth.signUp({
          email: cleanEmail,
          password,
          options: { emailRedirectTo: authRedirectUrl() },
        });
        if (signUpError) throw signUpError;
        setPassword("");
        setConfirmPassword("");
        if (!data.session) {
          setMode("resend");
          setMessage(
            "Check your inbox and spam folder for a confirmation link, then sign in here. If this address has an account already, use Sign in or reset your password."
          );
        }
        return;
      }
      if (mode === "login") {
        const { error: signInError } = await client.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (signInError) throw signInError;
        return;
      }
      if (mode === "resend") {
        const { error: resendError } = await client.auth.resend({
          type: "signup",
          email: cleanEmail,
          options: { emailRedirectTo: authRedirectUrl() },
        });
        if (resendError) throw resendError;
        setMessage("If an account exists and still needs confirmation, a new link is on its way. Check spam too.");
        return;
      }
      if (mode === "forgot") {
        const { error: resetError } = await client.auth.resetPasswordForEmail(cleanEmail, {
          redirectTo: authRedirectUrl(),
        });
        if (resetError) throw resetError;
        setMessage("If this address has an account, a password reset link is on its way. Check spam too.");
        return;
      }
      if (mode === "recover") {
        const { error: updateError } = await client.auth.updateUser({ password });
        if (updateError) throw updateError;
        setPassword("");
        setConfirmPassword("");
        onRecoveryComplete("Password updated. You are signed in.");
      }
    } catch (caught) {
      setError(authError(caught));
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const { error: oauthError } = await client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: authRedirectUrl(), queryParams: { prompt: "select_account" } },
      });
      if (oauthError) throw oauthError;
    } catch (caught) {
      setError(authError(caught));
      setBusy(false);
    }
  }

  async function cancelRecovery() {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const { error: signOutError } = await client.auth.signOut({ scope: "local" });
      if (signOutError) throw signOutError;
    } catch (caught) {
      setError(authError(caught));
    } finally {
      setBusy(false);
    }
  }

  const showEmail = mode !== "recover";
  const showPasswordField = mode !== "forgot" && mode !== "resend";
  const showConfirm = mode === "signup" || mode === "recover";

  return (
    <main className="auth-shell">
      <section className="auth-intro" aria-label="About AdmitPilot">
        <div className="auth-brand">
          <span className="brandmark">
            <GraduationCap size={24} />
          </span>
          AdmitPilot
        </div>
        <div>
          <h1>
            Your applications.
            <br />
            One workspace.
          </h1>
          <p>Manage your graduate university journey from shortlist to decision.</p>
          <div className="auth-benefits">
            <span>
              <CalendarDays size={21} /> Never lose track of a deadline
            </span>
            <span>
              <FolderOpen size={21} /> Organize application documents
            </span>
            <span>
              <ShieldCheck size={21} /> Your own private workspace
            </span>
          </div>
        </div>
        <small>Independent student application tracker · Beta</small>
      </section>

      <section className="auth-content">
        <div className="auth-card">
          <h2>{copy.title}</h2>
          <p>{copy.subtitle}</p>
          <form className="auth-form" onSubmit={submit} noValidate>
            {showEmail && (
              <label>
                Email address
                <input
                  type="email"
                  name="email"
                  autoComplete="email"
                  inputMode="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                />
              </label>
            )}
            {showPasswordField && (
              <label>
                {mode === "recover" ? "New password" : "Password"}
                <span className="password-wrap">
                  <input
                    type={passwordVisible ? "text" : "password"}
                    name="password"
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    minLength={mode === "login" ? 1 : 8}
                    maxLength={72}
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder={mode === "login" ? "Your password" : "At least 8 characters"}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    aria-label={passwordVisible ? "Hide password" : "Show password"}
                    aria-pressed={passwordVisible}
                    onClick={() => setPasswordVisible((value) => !value)}
                  >
                    {passwordVisible ? <EyeOff size={19} /> : <Eye size={19} />}
                  </button>
                </span>
                {mode !== "login" && (
                  <small className="fieldhint">At least 8 characters, including a letter and a number.</small>
                )}
              </label>
            )}
            {showConfirm && (
              <label>
                Confirm password
                <input
                  type={passwordVisible ? "text" : "password"}
                  name="confirm-password"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={72}
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  placeholder="Repeat your password"
                />
              </label>
            )}
            {shownError && (
              <div className="error" role="alert">
                <span>{shownError}</span>
              </div>
            )}
            {message && (
              <div className="auth-message" role="status">
                <CheckCircle2 size={18} aria-hidden="true" />
                <span>{message}</span>
              </div>
            )}
            <button className="primary" type="submit" disabled={busy} aria-busy={busy}>
              {busy ? "Please wait…" : copy.submit}
            </button>
          </form>

          {mode === "login" && (
            <div className="auth-links">
              <button className="auth-link" type="button" disabled={busy} onClick={() => switchMode("forgot")}>
                Forgot password?
              </button>
              <button className="auth-link" type="button" disabled={busy} onClick={() => switchMode("resend")}>
                Resend confirmation
              </button>
            </div>
          )}

          {(mode === "login" || mode === "signup") && config.googleEnabled && (
            <button
              className="secondary auth-google"
              type="button"
              onClick={continueWithGoogle}
              disabled={busy}
            >
              Continue with Google
            </button>
          )}

          <p className="auth-switch">
            {mode === "login" && (
              <>
                New to AdmitPilot?{" "}
                <button type="button" disabled={busy} onClick={() => switchMode("signup")}>
                  Create account
                </button>
              </>
            )}
            {mode === "signup" && (
              <>
                Already have an account?{" "}
                <button type="button" disabled={busy} onClick={() => switchMode("login")}>
                  Sign in
                </button>
              </>
            )}
            {mode === "recover" && (
              <button type="button" disabled={busy} onClick={cancelRecovery}>
                Cancel and sign out
              </button>
            )}
            {(mode === "forgot" || mode === "resend") && (
              <button type="button" disabled={busy} onClick={() => switchMode("login")}>
                Back to sign in
              </button>
            )}
          </p>
          <p className="auth-note">
            Beta release. Avoid uploading passports or other sensitive identity documents during testing.
          </p>
        </div>
      </section>
    </main>
  );
}
