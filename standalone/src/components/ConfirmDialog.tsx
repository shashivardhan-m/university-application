import { useRef } from "react";
import { AlertTriangle, X } from "lucide-react";
import { useDialog } from "../hooks/useDialog";

interface ConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel: string;
  busy?: boolean;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function ConfirmDialog({
  title,
  description,
  confirmLabel,
  busy = false,
  danger = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLElement>(null);
  useDialog(dialogRef, true, () => {
    if (!busy) onCancel();
  });

  return (
    <div
      className="overlay overlay-top"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <section
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-description"
        className="modal confirm-modal"
        tabIndex={-1}
      >
        <header>
          <div className="confirm-heading">
            <span className={danger ? "confirm-icon danger" : "confirm-icon"} aria-hidden="true">
              <AlertTriangle size={21} />
            </span>
            <div>
              <h2 id="confirm-title">{title}</h2>
              <p id="confirm-description">{description}</p>
            </div>
          </div>
          <button type="button" className="icon" aria-label="Close confirmation" onClick={onCancel} disabled={busy}>
            <X size={22} aria-hidden="true" />
          </button>
        </header>
        <footer>
          <div className="spacer" />
          <button type="button" className="secondary" onClick={onCancel} disabled={busy} data-autofocus="">
            Cancel
          </button>
          <button
            type="button"
            className={danger ? "primary danger-solid" : "primary"}
            onClick={onConfirm}
            disabled={busy}
            aria-busy={busy}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </footer>
      </section>
    </div>
  );
}
