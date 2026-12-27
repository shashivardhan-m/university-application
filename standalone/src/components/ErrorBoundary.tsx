import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Log only a generic marker and component stack; never log user data,
    // form contents, tokens or document contents.
    console.error("AdmitPilot UI error", error.name, info.componentStack?.split("\n").slice(0, 4).join(" "));
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <main className="fatal-shell" role="alert">
        <div className="fatal-card">
          <h1>Something went wrong in the interface</h1>
          <p>
            Your saved workspace has not been changed. Reload the page to continue. If the problem persists, export
            your data from another device or contact support.
          </p>
          <button className="primary" type="button" onClick={() => window.location.reload()}>
            Reload AdmitPilot
          </button>
        </div>
      </main>
    );
  }
}
