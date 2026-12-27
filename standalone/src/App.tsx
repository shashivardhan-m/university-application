import { useEffect, useState } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import ErrorBoundary from "./components/ErrorBoundary";
import AuthScreen from "./features/auth/AuthScreen";
import Workspace from "./features/workspace/Workspace";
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

function AuthGate({ client, config }: { client: SupabaseClient; config: SupabasePublicConfig }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [callbackError, setCallbackError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    const { data } = client.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
      if (event === "SIGNED_IN") {
        setRecovery(false);
        setCallbackError("");
      }
      if (event === "SIGNED_OUT") {
        setRecovery(false);
        setNotice("");
      }
      setReady(true);
    });

    void (async () => {
      const outcome = await handleAuthCallback(client, window.location.href);
      if (!active) return;
      if (outcome.error) setCallbackError(outcome.error);
      if (outcome.recovery) setRecovery(true);
      const snapshot = await readSession(client);
      if (!active) return;
      if (snapshot.error) setCallbackError((previous) => previous || snapshot.error);
      setSession(snapshot.session);
      setReady(true);
    })();

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [client]);

  async function handleSignOut() {
    setNotice("");
    try {
      const { error } = await client.auth.signOut();
      if (error) await client.auth.signOut({ scope: "local" });
    } catch {
      try {
        await client.auth.signOut({ scope: "local" });
      } catch {
        // The auth state listener handles local session removal when available.
      }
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
