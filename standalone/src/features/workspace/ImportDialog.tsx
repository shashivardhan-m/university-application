import { useRef, useState, type ChangeEvent } from "react";
import { AlertTriangle, FileJson, Upload, X } from "lucide-react";
import { useDialog } from "../../hooks/useDialog";
import { parseImportText, type ImportPreview } from "../../lib/backup";
import { formatDate } from "../../lib/format";
import { RECORD_KEYS, RECORD_LABELS } from "../../lib/types";
import type { Workspace } from "../../lib/schema";

export interface ImportConfirmResult {
  ok: boolean;
  conflict?: boolean;
  error?: string;
}

interface ImportDialogProps {
  current: Workspace;
  busy: boolean;
  onClose: () => void;
  onConfirm: (preview: ImportPreview, mode: "replace" | "merge") => Promise<ImportConfirmResult>;
}

export function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.readAsText(file);
  });
}

function hasAnyRecords(workspace: Workspace): boolean {
  return RECORD_KEYS.some((key) => workspace[key].length > 0);
}

const SOURCE_LABEL: Record<ImportPreview["sourceKind"], string> = {
  metadata: "Metadata-only export (attachments are not included)",
  full: "Full backup (includes document attachments)",
  legacy: "Legacy ChatGPT Sites export (attachments stay in the original edition)",
};

export default function ImportDialog({ current, busy, onClose, onConfirm }: ImportDialogProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<"choose" | "preview">("choose");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [fileName, setFileName] = useState("");
  const [mode, setMode] = useState<"replace" | "merge">("merge");
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [error, setError] = useState("");

  function close() {
    if (!busy) onClose();
  }

  useDialog(dialogRef, true, close);

  async function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setError("");
    setPreview(null);
    if (!file) return;
    if (file.size > 220_000_000) {
      setError("This import file is too large to process in the browser.");
      return;
    }
    try {
      const text = await readFileText(file);
      const parsed = parseImportText(text);
      setPreview(parsed);
      setFileName(file.name);
      setMode(hasAnyRecords(current) ? "merge" : "replace");
      setConfirmChecked(false);
      setStep("preview");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not read this import file.");
    }
  }

  function chooseAnother() {
    setStep("choose");
    setPreview(null);
    setFileName("");
    setError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function confirm() {
    if (!preview || busy) return;
    if (mode === "replace" && !confirmChecked) {
      setError("Tick the confirmation box before replacing your workspace.");
      return;
    }
    setError("");
    const result = await onConfirm(preview, mode);
    if (!result.ok && result.error) setError(result.error);
  }

  const totalRecords = preview
    ? RECORD_KEYS.reduce((sum, key) => sum + preview.counts[key], 0)
    : 0;

  return (
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
        className="modal import-modal"
        tabIndex={-1}
      >
        <header>
          <div>
            <h2 id="import-title">Import data</h2>
            <p>Review everything before anything is changed in your workspace.</p>
          </div>
          <button type="button" className="icon" aria-label="Close import dialog" onClick={close} disabled={busy}>
            <X size={24} aria-hidden="true" />
          </button>
        </header>

        <div className="modalbody import-body">
          {error && (
            <div className="error" role="alert">
              <span>{error}</span>
            </div>
          )}

          {step === "choose" && (
            <div className="import-choose">
              <div className="import-drop">
                <FileJson size={30} aria-hidden="true" />
                <h3>Choose an AdmitPilot JSON file</h3>
                <p>
                  Accepts metadata exports, full backups from this standalone edition, and raw JSON exports from the
                  original ChatGPT Sites edition. The file is validated locally before preview.
                </p>
                <label className="primary import-button">
                  <Upload size={17} aria-hidden="true" />
                  Select JSON file
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="sr-only"
                    onChange={onFileChange}
                    aria-label="Select AdmitPilot export or backup JSON file"
                  />
                </label>
              </div>
            </div>
          )}

          {step === "preview" && preview && (
            <>
              <div className="import-filebar">
                <FileJson size={20} aria-hidden="true" />
                <div>
                  <strong>{fileName}</strong>
                  <small>
                    {SOURCE_LABEL[preview.sourceKind]}
                    {preview.exportedAt ? ` · exported ${formatDate(preview.exportedAt.slice(0, 10))}` : ""}
                  </small>
                </div>
                <button type="button" className="secondary compact" onClick={chooseAnother} disabled={busy}>
                  Choose another
                </button>
              </div>

              <div className="import-summary" aria-label="Import preview summary">
                <div className="import-total">
                  <small>Records in file</small>
                  <strong>{totalRecords}</strong>
                </div>
                {RECORD_KEYS.map((key) => (
                  <div key={key} className="import-count">
                    <small>{RECORD_LABELS[key].plural}</small>
                    <strong>{preview.counts[key]}</strong>
                  </div>
                ))}
                <div className="import-count">
                  <small>Attached files</small>
                  <strong>{preview.files.length}</strong>
                </div>
              </div>

              {preview.files.length > 0 && (
                <p className="import-note">
                  {preview.files.length} file{preview.files.length === 1 ? "" : "s"} will be uploaded to your private
                  storage after you confirm. Files are stored under fresh identifiers and never overwrite existing
                  files.
                </p>
              )}

              {preview.warnings.length > 0 && (
                <div className="import-warnings" role="note">
                  <div className="import-warnings-title">
                    <AlertTriangle size={17} aria-hidden="true" /> Notes about this file
                  </div>
                  <ul>
                    {preview.warnings.map((warning, index) => (
                      <li key={index}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}

              <fieldset className="import-modes">
                <legend>How should this file be applied?</legend>
                <label className={mode === "merge" ? "import-mode selected" : "import-mode"}>
                  <input
                    type="radio"
                    name="import-mode"
                    value="merge"
                    checked={mode === "merge"}
                    onChange={() => {
                      setMode("merge");
                      setError("");
                    }}
                  />
                  <span>
                    <strong>Merge into my workspace</strong>
                    <small>
                      Keeps your current records and profile. Imported records with an ID that already exists are
                      skipped; new records are added.
                    </small>
                  </span>
                </label>
                <label className={mode === "replace" ? "import-mode selected replace" : "import-mode replace"}>
                  <input
                    type="radio"
                    name="import-mode"
                    value="replace"
                    checked={mode === "replace"}
                    onChange={() => {
                      setMode("replace");
                      setError("");
                    }}
                  />
                  <span>
                    <strong>Replace my workspace</strong>
                    <small>
                      Deletes all current records and the profile in this workspace and replaces them with the
                      imported data.
                    </small>
                  </span>
                </label>
              </fieldset>

              {mode === "replace" && (
                <label className="import-confirm">
                  <input
                    type="checkbox"
                    checked={confirmChecked}
                    onChange={(event) => {
                      setConfirmChecked(event.target.checked);
                      setError("");
                    }}
                  />
                  <span>
                    I understand that replacing removes my current {hasAnyRecords(current) ? "records and profile" : "profile"}{" "}
                    from this workspace. Existing document attachments are deleted after the import succeeds.
                  </span>
                </label>
              )}
            </>
          )}
        </div>

        <footer>
          <div className="spacer" />
          <button type="button" className="secondary" onClick={close} disabled={busy}>
            Cancel
          </button>
          {step === "preview" && preview && (
            <button
              type="button"
              className={mode === "replace" ? "primary danger-solid" : "primary"}
              onClick={() => void confirm()}
              disabled={busy || (mode === "replace" && !confirmChecked)}
              aria-busy={busy}
            >
              {busy ? "Importing…" : mode === "replace" ? "Replace workspace" : "Merge into workspace"}
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}
