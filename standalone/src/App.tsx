import { useEffect, useState } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import ErrorBoundary from "./components/ErrorBoundary";
import AuthScreen from "./features/auth/AuthScreen";
import Workspace from "./features/workspace/Workspace";
import { authError } from "./lib/auth";
import { handleAuthCallback, readSession } from "./lib/authFlow";
import { configResult, supabase, type SupabasePublicConfig } from "./lib/supabase";
import { GraduationCap, ShieldAlert } from "lucide-react";

function SetupRequired({ error }: { error: string }) {
  return (
    <main className="signin setup-screen">
      <div className="brandmark" aria-hidden="true">
        <GraduationCap size={26} />
      </div>
      <h1>AdmitPilot setup required</h1>
      <p>{error}</p>
      <div className="setup-help" role="note">
        <ShieldAlert size={18} aria-hidden="true" />
        <span>
          Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> to the build environment,
          then redeploy. Only the public publishable key belongs in a browser build.
        </span>
      </div>
    </main>
  );
}

function LoadingScreen() {
  return (
    <main className="signin" role="status" aria-live="polite">
      <div className="brandmark" aria-hidden="true">
        <GraduationCap size={26} />
      </div>
      <h1>AdmitPilot</h1>
      <p>Loading your workspace…</p>
    </main>
  );
}

const RECOVERY_STORAGE_KEY = "admitpilot-recovery-pending-v1";

function readPendingRecovery(): string | null {
  try {
    return window.sessionStorage.getItem(RECOVERY_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writePendingRecovery(userId: string | null): void {
  try {
    if (userId) window.sessionStorage.setItem(RECOVERY_STORAGE_KEY, userId);
    else window.sessionStorage.removeItem(RECOVERY_STORAGE_KEY);
  } catch {
    // Session storage may be restricted in some privacy modes.
  }
}

function AuthGate({ client, config }: { client: SupabaseClient; config: SupabasePublicConfig }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [recovery, setRecovery] = useState(() => Boolean(readPendingRecovery()));
  const [callbackError, setCallbackError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    let callbackIsRecovery = false;

    const markRecovery = (userId?: string) => {
      callbackIsRecovery = true;
      setRecovery(true);
      if (userId) writePendingRecovery(userId);
    };

    const { data } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (event === "PASSWORD_RECOVERY") {
        markRecovery(nextSession?.user.id);
      }
      if (event === "SIGNED_IN") {
        const pendingForUser = nextSession?.user.id && readPendingRecovery() === nextSession.user.id;
        if (!callbackIsRecovery && !pendingForUser) {
          setRecovery(false);
          writePendingRecovery(null);
        }
        setCallbackError("");
      }
      if (event === "SIGNED_OUT") {
        callbackIsRecovery = false;
        setRecovery(false);
        writePendingRecovery(null);
        setNotice("");
      }
      setReady(true);
    });

    void (async () => {
      const outcome = await handleAuthCallback(client, window.location.href);
      if (!active) return;
      if (outcome.error) setCallbackError(outcome.error);
      if (outcome.recovery) markRecovery();
      const snapshot = await readSession(client);
      if (!active) return;
      if (snapshot.error) setCallbackError((previous) => previous || snapshot.error);
      const pendingForUser =
        snapshot.session?.user.id && readPendingRecovery() === snapshot.session.user.id;
      if (outcome.recovery && snapshot.session?.user.id) {
        writePendingRecovery(snapshot.session.user.id);
      } else if (!outcome.recovery && !pendingForUser) {
        setRecovery(false);
      }
      setSession(snapshot.session);
      setReady(true);
    })();

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [client]);

  async function handleSignOut(): Promise<{ error?: string }> {
    setNotice("");
    let remoteFailure = false;
    try {
      const { error } = await client.auth.signOut();
      if (error) {
        remoteFailure = true;
      } else {
        writePendingRecovery(null);
        return {};
      }
    } catch {
      remoteFailure = true;
    }

    try {
      const { error: localError } = await client.auth.signOut({ scope: "local" });
      if (localError) throw localError;
      writePendingRecovery(null);
      setSession(null);
      setRecovery(false);
      if (remoteFailure) {
        setCallbackError(
          "Signed out on this browser, though the server could not be reached to revoke your session everywhere."
        );
      }
      return {};
    } catch (caught) {
      const message = `Could not complete sign out: ${authError(caught)}`;
      return { error: message };
    }
  }

  if (!ready) return <LoadingScreen />;

  if (session && !recovery) {
    return (
      <Workspace
        key={session.user.id}
        client={client}
        userId={session.user.id}
        email={session.user.email ?? "Student"}
        onSignOut={handleSignOut}
        initialNotice={notice}
      />
    );
  }

  if (recovery && session) {
    return (
      <AuthScreen
        key={`recovery-${session.user.id}`}
        client={client}
        config={config}
        forcedRecovery
        externalError={callbackError}
        notice={notice}
        onRecoveryComplete={(message) => {
          writePendingRecovery(null);
          setRecovery(false);
          setCallbackError("");
          setNotice(message);
        }}
      />
    );
  }

  return (
    <AuthScreen
      key={recovery ? "recovery-expired" : "auth"}
      client={client}
      config={config}
      externalError={
        callbackError ||
        (recovery ? "Your password recovery session has ended. Request a new reset link." : "")
      }
      onRecoveryComplete={(message) => setNotice(message)}
    />
  );
}

export default function App() {
  if (!configResult.ok || !supabase) {
    return (
      <ErrorBoundary>
        <SetupRequired error={configResult.ok ? "Supabase client is unavailable." : configResult.error} />
      </ErrorBoundary>
    );
  }
  return (
    <ErrorBoundary>
      <AuthGate client={supabase} config={configResult.config} />
    </ErrorBoundary>
  );
}
