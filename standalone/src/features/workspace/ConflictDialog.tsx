import { useRef } from "react";
import { AlertTriangle, Download, RefreshCw, Save } from "lucide-react";
import { useDialog } from "../../hooks/useDialog";
import type { ConflictState } from "./types";

interface ConflictDialogProps {
  conflict: ConflictState;
  busy: boolean;
  error: string;
  pendingCount: number;
  onReload: () => void;
  onOverwrite: () => void;
  onDownload: () => void;
}

function conflictRecordTotal(workspace: ConflictState["pending"]): number {
  return (
    workspace.applications.length +
    workspace.tasks.length +
    workspace.expenses.length +
    workspace.scholarships.length +
    workspace.documents.length +
    workspace.notes.length
  );
}

export default function ConflictDialog({
  conflict,
  busy,
  error,
  pendingCount,
  onReload,
  onOverwrite,
  onDownload,
}: ConflictDialogProps) {
  const dialogRef = useRef<HTMLElement>(null);
  // Escape does not dismiss a conflict: the user must choose how to resolve it.
  useDialog(dialogRef, true, () => undefined);

  const pending = conflict.pending;
  const pendingRecords = pendingCount > 0 ? pendingCount : conflictRecordTotal(pending);

  return (
    <div
      className="overlay overlay-top"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) event.preventDefault();
      }}
    >
      <section
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="conflict-title"
        aria-describedby="conflict-description"
        className="modal conflict-modal"
        tabIndex={-1}
      >
        <header>
          <div className="conflict-heading">
            <span className="conflict-icon" aria-hidden="true">
              <AlertTriangle size={22} />
            </span>
            <div>
              <h2 id="conflict-title">Workspace changed elsewhere</h2>
              <p id="conflict-description">
                Another tab or device saved changes first. Your latest edits ({pendingRecords}{" "}
                {pendingRecords === 1 ? "record" : "records"}) are held here and have not been lost.
              </p>
            </div>
          </div>
        </header>
        <div className="modalbody conflict-body">
          {error && (
            <div className="error" role="alert">
              <span>{error}</span>
            </div>
          )}
          <p>
            <strong>Reload latest version</strong> discards your pending edits and loads what is already saved.{" "}
            <strong>Keep my changes</strong> saves your edits on top of the latest revision, replacing the other
            device&apos;s saved workspace.
          </p>
          <ul className="conflict-options">
            <li>Download your pending changes first if you want to keep a copy before choosing.</li>
            <li>Uploaded files created for your pending edits are cleaned up if you reload the latest version.</li>
          </ul>
        </div>
        <footer className="conflict-footer">
          <button type="button" className="secondary" onClick={onDownload} disabled={busy}>
            <Download size={17} aria-hidden="true" />
            Download my changes
          </button>
          <div className="spacer" />
          <button type="button" className="secondary" onClick={onReload} disabled={busy}>
            <RefreshCw size={17} aria-hidden="true" />
            Reload latest
          </button>
          <button type="button" className="primary" onClick={onOverwrite} disabled={busy} aria-busy={busy}>
            <Save size={17} aria-hidden="true" />
            {busy ? "Saving…" : "Keep my changes"}
          </button>
        </footer>
      </section>
    </div>
  );
}
