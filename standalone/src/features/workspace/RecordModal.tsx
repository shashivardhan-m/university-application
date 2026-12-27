import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  FileText,
  ListPlus,
  Paperclip,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import ConfirmDialog from "../../components/ConfirmDialog";
import FieldControl from "../../components/FieldControl";
import { useDialog } from "../../hooks/useDialog";
import { validateDocumentFile, sanitizeFileName } from "../../lib/documents";
import { groupsFor, RECORD_FIELDS } from "../../lib/fields";
import { safeExternalUrl } from "../../lib/format";
import type { ApplicationRecord, Workspace } from "../../lib/schema";
import { RECORD_LABELS } from "../../lib/types";
import EligibilityPanel from "./EligibilityPanel";
import type { ModalState } from "./types";

export interface RecordSavePayload {
  modal: ModalState;
  row: { id: string; title: string; [key: string]: string };
  file: File | null;
  removeFile: boolean;
}

export interface RecordSubmitResult {
  ok: boolean;
  fieldErrors?: Record<string, string>;
  formError?: string;
}

interface RecordModalProps {
  modal: ModalState;
  workspace: Workspace;
  today: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: RecordSavePayload) => Promise<RecordSubmitResult>;
  onDelete: (record: { id: string; title: string; [key: string]: string }) => Promise<boolean>;
  onGenerateChecklist: (application: ApplicationRecord) => Promise<boolean>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function hasRecord(workspace: Workspace, modal: ModalState): boolean {
  return (workspace[modal.key] as Array<{ id: string }>).some((record) => record.id === modal.row.id);
}

function upsertForEligibility(workspace: Workspace, row: ModalState["row"]): ApplicationRecord {
  const existing = workspace.applications.find((app) => app.id === row.id);
  return { ...(existing ?? {}), ...row } as unknown as ApplicationRecord;
}

export default function RecordModal({
  modal,
  workspace,
  today,
  busy,
  onClose,
  onSubmit,
  onDelete,
  onGenerateChecklist,
}: RecordModalProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [row, setRow] = useState<ModalState["row"]>(() => ({ ...modal.row }));
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [removeFile, setRemoveFile] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [checklistBusy, setChecklistBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const labels = RECORD_LABELS[modal.key];
  const isExisting = useMemo(() => hasRecord(workspace, modal), [workspace, modal]);
  const fields = RECORD_FIELDS[modal.key];
  const groups = useMemo(() => groupsFor(fields), [fields]);
  const baseline = useMemo(() => JSON.stringify(modal.row), [modal.row]);
  const dirty = JSON.stringify(row) !== baseline || file !== null || removeFile;
  const modalBusy = busy || deleting || checklistBusy;

  function requestClose() {
    if (modalBusy) return;
    if (dirty) setConfirmClose(true);
    else onClose();
  }

  useDialog(dialogRef, !confirmDelete && !confirmClose, requestClose);

  function update(key: string, value: string) {
    setRow((previous) => ({ ...previous, [key]: value }));
    setFieldErrors((previous) => {
      if (!previous[key]) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
    setFormError("");
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    setFileError("");
    setFormError("");
    const picked = event.target.files?.[0] ?? null;
    if (!picked) return;
    const validation = validateDocumentFile(picked);
    if (!validation.ok) {
      setFileError(validation.error);
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setFile(picked);
    setRemoveFile(false);
  }

  function clearSelectedFile() {
    setFile(null);
    setFileError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (modalBusy) return;
    setFormError("");
    if (fileError) {
      setFormError("Fix the attachment problem before saving.");
      return;
    }
    const result = await onSubmit({ modal, row, file, removeFile });
    if (result.ok) return;
    if (result.fieldErrors) setFieldErrors(result.fieldErrors);
    if (result.formError) setFormError(result.formError);
  }

  async function confirmDeleteNow() {
    if (deleting) return;
    setDeleting(true);
    const ok = await onDelete(row);
    setDeleting(false);
    if (ok) setConfirmDelete(false);
  }

  async function generateChecklist() {
    const app = workspace.applications.find((item) => item.id === row.id);
    if (!app || checklistBusy || busy) return;
    setChecklistBusy(true);
    setFormError("");
    const ok = await onGenerateChecklist(app);
    setChecklistBusy(false);
    if (ok) onClose();
  }

  const existingFileName = row.fileName || "";
  const hasExistingFile = Boolean(row.fileId) && !removeFile;

  return (
    <>
      <div
        className="overlay"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) requestClose();
        }}
      >
        <section
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="record-modal-title"
          className="modal record-modal"
          tabIndex={-1}
        >
          <header>
            <div>
              <h2 id="record-modal-title">
                {isExisting ? "Edit" : "Add"} {labels.singular}
              </h2>
              <p>
                {modal.key === "applications"
                  ? "Keep requirements, deadlines and decisions up to date."
                  : "Fields marked with * are required. Other fields can be left blank."}
              </p>
            </div>
            <button type="button" className="icon" aria-label="Close dialog" onClick={requestClose} disabled={modalBusy}>
              <X size={24} aria-hidden="true" />
            </button>
          </header>

          <form onSubmit={submit} noValidate>
            <div className="modalbody">
              {formError && (
                <div className="error" role="alert">
                  <span>{formError}</span>
                </div>
              )}

              {groups.map((group, index) => (
                <fieldset className="form-section" key={group.title || `section-${index}`}>
                  {group.title && <legend>{group.title}</legend>}
                  <div className="formgrid">
                    {group.fields.map((field, fieldIndex) => (
                      <FieldControl
                        key={field.key}
                        field={field}
                        value={row[field.key] ?? ""}
                        onChange={(value) => update(field.key, value)}
                        error={fieldErrors[field.key]}
                        idPrefix={`record-${modal.key}`}
                        applications={workspace.applications}
                        disabled={modalBusy}
                        autoFocus={index === 0 && fieldIndex === 0}
                      />
                    ))}
                  </div>
                </fieldset>
              ))}

              {modal.key === "applications" && (
                <div className="source-preview">
                  <span className="field-label">Official source</span>
                  {row.source ? (
                    <SourceLink value={row.source} />
                  ) : (
                    <small className="fieldhint">Add the official requirements URL above to open it here.</small>
                  )}
                </div>
              )}

              {modal.key === "documents" && (
                <section className="form-section attachment-section" aria-labelledby="attachment-title">
                  <h3 id="attachment-title" className="section-heading">
                    <Paperclip size={17} aria-hidden="true" /> Attachment (optional)
                  </h3>
                  <p className="fieldhint">
                    PDF, DOC, DOCX, ODT, RTF, TXT, PNG, JPG or WEBP, up to 10 MB. Files are stored privately under this
                    account.
                  </p>

                  {hasExistingFile && (
                    <div className="attachment-current">
                      <FileText size={18} aria-hidden="true" />
                      <div>
                        <strong>{existingFileName || "Attached file"}</strong>
                        <small>{row.fileSize ? formatBytes(Number(row.fileSize)) : "Stored privately"}</small>
                      </div>
                    </div>
                  )}

                  {removeFile && !file && (
                    <p className="attachment-removed" role="status">
                      The existing attachment will be removed when you save.
                      <button
                        type="button"
                        className="textbtn"
                        disabled={modalBusy}
                        onClick={() => setRemoveFile(false)}
                      >
                        Undo
                      </button>
                    </p>
                  )}

                  {file && (
                    <div className="attachment-selected">
                      <FileText size={18} aria-hidden="true" />
                      <div>
                        <strong>{sanitizeFileName(file.name)}</strong>
                        <small>
                          {formatBytes(file.size)} · {file.type || "file"} · uploaded when you save
                        </small>
                      </div>
                      <button
                        type="button"
                        className="icon"
                        aria-label="Remove selected file"
                        onClick={clearSelectedFile}
                        disabled={modalBusy}
                      >
                        <X size={17} aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {fileError && (
                    <p className="fielderror" role="alert">
                      {fileError}
                    </p>
                  )}

                  <div className="attachment-actions">
                    <label className="secondary file-button">
                      <Upload size={16} aria-hidden="true" />
                      {hasExistingFile ? "Replace file" : "Choose file"}
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="sr-only"
                        accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.png,.jpg,.jpeg,.webp"
                        onChange={onFileChange}
                        disabled={modalBusy}
                        aria-label="Choose document file"
                      />
                    </label>
                    {hasExistingFile && (
                      <button
                        type="button"
                        className="danger"
                        disabled={modalBusy}
                        onClick={() => {
                          setRemoveFile(true);
                          clearSelectedFile();
                        }}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                        Remove attachment
                      </button>
                    )}
                  </div>
                </section>
              )}

              {modal.key === "applications" && isExisting && (
                <EligibilityPanel
                  application={upsertForEligibility(workspace, row)}
                  profile={workspace.profile}
                  today={today}
                />
              )}

              {modal.key === "applications" && isExisting && (
                <button
                  type="button"
                  className="secondary wide-action"
                  disabled={modalBusy}
                  onClick={() => void generateChecklist()}
                >
                  <ListPlus size={17} aria-hidden="true" />
                  {checklistBusy ? "Adding checklist…" : "Generate application checklist"}
                </button>
              )}
            </div>

            <footer>
              {isExisting && (
                <button
                  type="button"
                  className="danger"
                  disabled={modalBusy}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 size={17} aria-hidden="true" />
                  Delete
                </button>
              )}
              <div className="spacer" />
              <button type="button" className="secondary" disabled={modalBusy} onClick={requestClose}>
                Cancel
              </button>
              <button type="submit" className="primary" disabled={modalBusy} aria-busy={busy} data-autofocus="">
                {busy ? "Saving…" : "Save record"}
              </button>
            </footer>
          </form>
        </section>
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title={`Delete this ${labels.singular}?`}
          description={
            modal.key === "applications"
              ? `“${row.title}” will be removed. Related records are kept and become general records without a university.`
              : modal.key === "documents" && row.fileId && !removeFile
                ? `“${row.title}” and its uploaded file will be removed from your workspace and private storage.`
                : `“${row.title}” will be removed from your workspace.`
          }
          confirmLabel={`Delete ${labels.singular}`}
          danger
          busy={deleting}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void confirmDeleteNow()}
        />
      )}

      {confirmClose && (
        <ConfirmDialog
          title="Discard unsaved changes?"
          description="You have edits that have not been saved. If you close now, these changes will be lost."
          confirmLabel="Discard changes"
          danger
          onCancel={() => setConfirmClose(false)}
          onConfirm={() => {
            setConfirmClose(false);
            onClose();
          }}
        />
      )}
    </>
  );
}

function SourceLink({ value }: { value: string }) {
  const href = safeExternalUrl(value);
  if (!href) {
    return <small className="fielderror">Enter a valid http(s) URL above to open the source.</small>;
  }
  return (
    <a className="source-link" href={href} target="_blank" rel="noopener noreferrer">
      Open official source
    </a>
  );
}
