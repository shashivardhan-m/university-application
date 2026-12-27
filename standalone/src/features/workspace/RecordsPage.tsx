import { useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileUp,
  ListPlus,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import ConfirmDialog from "../../components/ConfirmDialog";
import EmptyState from "../../components/EmptyState";
import {
  assessEligibility,
  eligibilityDisclaimer,
  summarizeEligibility,
  type EligibilityStatus,
} from "../../lib/eligibility";
import { RECORD_FIELDS } from "../../lib/fields";
import { formatDate, formatMoney, safeExternalUrl } from "../../lib/format";
import type { AnyRecord, ApplicationRecord, DocumentRecord, Profile, Workspace } from "../../lib/schema";
import {
  filterRecords,
  getField,
  getUniversityName,
  SORT_OPTIONS,
  sumExpenses,
  sumScholarships,
  type SortMode,
} from "../../lib/stats";
import {
  RECORD_LABELS,
  RECORD_LIMITS,
  type RecordKey,
} from "../../lib/types";

interface RecordsPageProps {
  recordKey: RecordKey;
  workspace: Workspace;
  today: string;
  saving: boolean;
  documentBusyId: string | null;
  onAdd: () => void;
  onEdit: (record: AnyRecord) => void;
  onDelete: (record: AnyRecord) => Promise<boolean>;
  onMarkDone: (record: AnyRecord) => void;
  onGenerateChecklist: (application: ApplicationRecord) => void;
  onDownload: (document: DocumentRecord) => void;
}

const DESCRIPTIONS: Record<RecordKey, string> = {
  applications: "Track university requirements, deadlines and admissions decisions.",
  tasks: "Manage application steps, checklists and recommender follow-ups.",
  documents: "Organize documents, upload files and retrieve them safely.",
  expenses: "Track planned, paid and waived costs separately by currency.",
  scholarships: "Keep funding opportunities and award decisions organized.",
  notes: "Capture lessons learned, feedback and important conversations.",
};

const EMPTY_COPY: Record<RecordKey, { title: string; description: string }> = {
  applications: {
    title: "Start tracking universities",
    description: "Keep requirements, timelines and fees together for every application.",
  },
  tasks: {
    title: "No tasks yet",
    description: "Add application steps manually, or generate a checklist from an application.",
  },
  documents: {
    title: "No documents yet",
    description: "List the documents you need, then attach files up to 10 MB each.",
  },
  expenses: {
    title: "No expenses yet",
    description: "Plan application fees, tests, credential evaluations and other costs.",
  },
  scholarships: {
    title: "No scholarships yet",
    description: "Track funding opportunities, deadlines and award outcomes.",
  },
  notes: {
    title: "No notes yet",
    description: "Write down interview lessons, feedback and questions for universities.",
  },
};

const ELIGIBILITY_CLASS: Record<EligibilityStatus, string> = {
  Meets: "green",
  Below: "red",
  Unknown: "neutral",
  Waived: "blue",
  "Not Applicable": "neutral",
};

function statusOptionsFor(key: RecordKey): readonly string[] {
  const field = RECORD_FIELDS[key].find((item) => item.key === "status");
  return field?.options ?? [];
}

function StatusBadge({ value }: { value: string | undefined }) {
  return <span className={`badge ${statusTone(value)}`}>{value || "Not set"}</span>;
}

function statusTone(status: string | undefined): string {
  switch (status) {
    case "Admitted":
    case "Enrolled":
    case "Done":
    case "Paid":
    case "Ready":
    case "Submitted":
    case "Awarded":
      return "green";
    case "Rejected":
    case "Withdrawn":
    case "Not awarded":
      return "red";
    case "Preparing":
    case "In progress":
    case "Under review":
    case "Draft":
    case "Waitlisted":
    case "Planned":
    case "Needed":
      return "amber";
    case "Shortlisted":
    case "Applied":
    case "Researching":
    case "To do":
      return "blue";
    default:
      return "neutral";
  }
}

function EligibilityCell({
  app,
  profile,
  today,
}: {
  app: ApplicationRecord;
  profile: Profile;
  today: string;
}) {
  const result = assessEligibility(app, profile, today);
  const applicable = result.checks.filter((check) => check.status !== "Not Applicable");
  if (applicable.length === 0) {
    return <span className="muted-inline">No requirements entered</span>;
  }
  return (
    <div className="eligibility">
      <span
        className={`badge ${ELIGIBILITY_CLASS[result.overall]}`}
        title={summarizeEligibility(result.checks)}
      >
        {result.overall}
      </span>
      {applicable.slice(0, 3).map((check) => (
        <span
          key={check.id}
          className={`chip chip-${ELIGIBILITY_CLASS[check.status]}`}
          title={`${check.label}: ${check.status} — ${check.detail}`}
        >
          {check.label}: {check.status}
        </span>
      ))}
    </div>
  );
}

export default function RecordsPage({
  recordKey,
  workspace,
  today,
  saving,
  documentBusyId,
  onAdd,
  onEdit,
  onDelete,
  onMarkDone,
  onGenerateChecklist,
  onDownload,
}: RecordsPageProps) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("All");
  const [sort, setSort] = useState<SortMode>("default");
  const [pendingDelete, setPendingDelete] = useState<AnyRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const labels = RECORD_LABELS[recordKey];
  const records = workspace[recordKey] as unknown as AnyRecord[];
  const applicationsById = useMemo(
    () => new Map(workspace.applications.map((app) => [app.id, { title: app.title }])),
    [workspace.applications]
  );
  const statusOptions = useMemo(() => statusOptionsFor(recordKey), [recordKey]);
  const visible = useMemo(
    () =>
      filterRecords(
        recordKey,
        records,
        { query, status, sort },
        applicationsById
      ),
    [applicationsById, query, recordKey, records, sort, status]
  );
  const university = (record: AnyRecord): string =>
    getUniversityName(applicationsById, getField(record, "application") || undefined);

  const expenses = useMemo(
    () => (recordKey === "expenses" ? sumExpenses(workspace) : null),
    [recordKey, workspace]
  );
  const scholarships = useMemo(
    () => (recordKey === "scholarships" ? sumScholarships(workspace) : null),
    [recordKey, workspace]
  );

  const emptyCopy = EMPTY_COPY[recordKey];

  async function confirmDelete() {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    const ok = await onDelete(pendingDelete);
    setDeleting(false);
    if (ok) setPendingDelete(null);
  }

  const editButton = (record: AnyRecord) => (
    <button
      type="button"
      className="secondary compact"
      onClick={() => onEdit(record)}
      aria-label={`Edit ${getField(record, "title")}`}
    >
      <Pencil size={14} aria-hidden="true" />
      Edit
    </button>
  );

  const deleteButton = (record: AnyRecord) => (
    <button
      type="button"
      className="icon danger-icon"
      onClick={() => setPendingDelete(record)}
      disabled={saving}
      aria-label={`Delete ${getField(record, "title")}`}
    >
      <Trash2 size={17} aria-hidden="true" />
    </button>
  );

  const sourceLink = (record: AnyRecord) => {
    const url = safeExternalUrl(getField(record, "source"));
    if (!url) return null;
    return (
      <a className="icon-link" href={url} target="_blank" rel="noopener noreferrer" aria-label="Open official source">
        <ExternalLink size={16} aria-hidden="true" />
      </a>
    );
  };

  return (
    <>
      <div className="pageheading">
        <div>
          <h1>{labels.plural}</h1>
          <p>{DESCRIPTIONS[recordKey]}</p>
        </div>
        <button className="primary" type="button" onClick={onAdd}>
          <Plus size={18} aria-hidden="true" />
          Add {labels.singular}
        </button>
      </div>

      {expenses && (
        <div className="stats summary-stats" aria-label="Expense summary">
          <div className="stat">
            <small>Paid</small>
            {expenses.paid.length > 0 ? (
              expenses.paid.map((total) => (
                <strong key={total.currency}>{formatMoney(total.amount, total.currency)}</strong>
              ))
            ) : (
              <strong>—</strong>
            )}
            <small>Separate totals per currency</small>
          </div>
          <div className="stat">
            <small>Planned</small>
            {expenses.planned.length > 0 ? (
              expenses.planned.map((total) => (
                <strong key={total.currency}>{formatMoney(total.amount, total.currency)}</strong>
              ))
            ) : (
              <strong>—</strong>
            )}
            <small>Not paid yet</small>
          </div>
          <div className="stat">
            <small>Waived</small>
            <strong>{expenses.waivedCount}</strong>
            <small>Fees marked waived</small>
          </div>
        </div>
      )}

      {scholarships && (
        <div className="stats summary-stats" aria-label="Scholarship summary">
          <div className="stat">
            <small>Awarded</small>
            {scholarships.awarded.length > 0 ? (
              scholarships.awarded.map((total) => (
                <strong key={total.currency}>{formatMoney(total.amount, total.currency)}</strong>
              ))
            ) : (
              <strong>—</strong>
            )}
            <small>Recorded award amounts</small>
          </div>
          <div className="stat">
            <small>In progress</small>
            {scholarships.applied.length > 0 ? (
              scholarships.applied.map((total) => (
                <strong key={total.currency}>{formatMoney(total.amount, total.currency)}</strong>
              ))
            ) : (
              <strong>—</strong>
            )}
            <small>Researching, preparing or applied</small>
          </div>
        </div>
      )}

      <section className="panel" aria-label={`${labels.plural} list`}>
        <div className="toolbar">
          <div className="search">
            <Search size={18} aria-hidden="true" />
            <label className="sr-only" htmlFor={`search-${recordKey}`}>
              Search {labels.plural.toLowerCase()}
            </label>
            <input
              id={`search-${recordKey}`}
              type="search"
              placeholder={`Search ${labels.plural.toLowerCase()}`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {statusOptions.length > 0 && (
            <>
              <label className="sr-only" htmlFor={`status-${recordKey}`}>
                Filter by status
              </label>
              <select
                id={`status-${recordKey}`}
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="All">All statuses</option>
                {statusOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </>
          )}
          <label className="sr-only" htmlFor={`sort-${recordKey}`}>
            Sort records
          </label>
          <select
            id={`sort-${recordKey}`}
            value={sort}
            onChange={(event) => setSort(event.target.value as SortMode)}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <span className="muted toolbar-count">
            {visible.length} of {records.length}
          </span>
        </div>

        {records.length === 0 ? (
          <EmptyState
            title={emptyCopy.title}
            description={emptyCopy.description}
            actionLabel={`Add ${labels.singular}`}
            onAction={onAdd}
          />
        ) : visible.length === 0 ? (
          <EmptyState
            title="No matching records"
            description="No records match your search or filters. Clear them to see everything again."
            actionLabel="Clear filters"
            onAction={() => {
              setQuery("");
              setStatus("All");
            }}
          />
        ) : (
          <>
            <div className="tablewrap desktop-only">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{recordKey === "applications" ? "University / program" : "Name"}</th>
                    {recordKey !== "applications" && <th scope="col">University</th>}
                    {recordKey !== "notes" && <th scope="col">Status</th>}
                    {recordKey === "applications" && <th scope="col">Eligibility self-check</th>}
                    {(recordKey === "expenses" || recordKey === "scholarships") && <th scope="col">Amount</th>}
                    {recordKey === "documents" && <th scope="col">File</th>}
                    {recordKey !== "notes" && <th scope="col">Deadline / date</th>}
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((record) => {
                    const row = record as unknown as Record<string, string | undefined>;
                    const title = row.title ?? "";
                    return (
                      <tr key={row.id}>
                        <td>
                          <div className="unit">
                            <span className="unilogo" aria-hidden="true">
                              {(title.slice(0, 1) || "?").toUpperCase()}
                            </span>
                            <div>
                              <strong>{title}</strong>
                              <small>
                                {recordKey === "applications"
                                  ? row.program || "Program not set"
                                  : recordKey === "documents"
                                    ? [row.category, row.fileName].filter(Boolean).join(" · ") || "No file attached"
                                    : row.category || row.intake || row.details || ""}
                              </small>
                            </div>
                          </div>
                        </td>
                        {recordKey !== "applications" && <td>{university(record)}</td>}
                        {recordKey !== "notes" && (
                          <td>
                            <StatusBadge value={row.status} />
                          </td>
                        )}
                        {recordKey === "applications" && (
                          <td>
                            <EligibilityCell app={record as ApplicationRecord} profile={workspace.profile} today={today} />
                          </td>
                        )}
                        {(recordKey === "expenses" || recordKey === "scholarships") && (
                          <td className="money-cell">{formatMoney(row.amount, row.currency)}</td>
                        )}
                        {recordKey === "documents" && (
                          <td>
                            {row.fileId ? (
                              <button
                                type="button"
                                className="secondary compact"
                                disabled={documentBusyId === row.fileId}
                                onClick={() => onDownload(record as DocumentRecord)}
                              >
                                <Download size={14} aria-hidden="true" />
                                {documentBusyId === row.fileId ? "Downloading…" : "Download"}
                              </button>
                            ) : (
                              <span className="muted-inline">
                                <FileUp size={14} aria-hidden="true" /> None
                              </span>
                            )}
                          </td>
                        )}
                        {recordKey !== "notes" && (
                          <td className="nowrap">
                            {row.due
                              ? formatDate(row.due)
                              : recordKey === "applications" && row.decision
                                ? `Decision: ${formatDate(row.decision)}`
                                : formatDate(undefined)}
                          </td>
                        )}
                        <td>
                          <div className="actions">
                            {recordKey === "applications" && (
                              <button
                                type="button"
                                className="secondary compact"
                                disabled={saving}
                                onClick={() => onGenerateChecklist(record as ApplicationRecord)}
                                aria-label={`Generate checklist for ${title}`}
                              >
                                <ListPlus size={15} aria-hidden="true" />
                                Checklist
                              </button>
                            )}
                            {recordKey === "tasks" && row.status !== "Done" && (
                              <button
                                type="button"
                                className="icon success-icon"
                                disabled={saving}
                                onClick={() => onMarkDone(record)}
                                aria-label={`Mark ${title} as done`}
                                title="Mark done"
                              >
                                <CheckCircle2 size={18} aria-hidden="true" />
                              </button>
                            )}
                            {sourceLink(record)}
                            {editButton(record)}
                            {deleteButton(record)}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="record-cards mobile-only" aria-label={`${labels.plural} cards`}>
              {visible.map((record) => {
                const row = record as unknown as Record<string, string | undefined>;
                const title = row.title ?? "";
                return (
                  <li key={row.id} className="record-card">
                    <div className="record-card-head">
                      <span className="unilogo" aria-hidden="true">
                        {(title.slice(0, 1) || "?").toUpperCase()}
                      </span>
                      <div className="record-card-title">
                        <strong>{title}</strong>
                        {recordKey === "applications" && <small>{row.program || "Program not set"}</small>}
                        {recordKey === "documents" && (
                          <small>{[row.category, row.fileName].filter(Boolean).join(" · ") || "No file attached"}</small>
                        )}
                      </div>
                      {recordKey !== "notes" && <StatusBadge value={row.status} />}
                    </div>

                    <dl className="record-card-meta">
                      {recordKey !== "applications" && (
                        <>
                          <dt>University</dt>
                          <dd>{university(record)}</dd>
                        </>
                      )}
                      {(recordKey === "expenses" || recordKey === "scholarships") && (
                        <>
                          <dt>Amount</dt>
                          <dd>{formatMoney(row.amount, row.currency)}</dd>
                        </>
                      )}
                      {recordKey !== "notes" && (
                        <>
                          <dt>Deadline / date</dt>
                          <dd>
                            {row.due
                              ? formatDate(row.due)
                              : recordKey === "applications" && row.decision
                                ? `Decision: ${formatDate(row.decision)}`
                                : formatDate(undefined)}
                          </dd>
                        </>
                      )}
                      {recordKey === "notes" && (
                        <>
                          <dt>Notes</dt>
                          <dd>{row.details || "No notes"}</dd>
                        </>
                      )}
                    </dl>

                    {recordKey === "applications" && (
                      <div className="record-card-eligibility">
                        <EligibilityCell app={record as ApplicationRecord} profile={workspace.profile} today={today} />
                      </div>
                    )}

                    <div className="record-card-actions">
                      {recordKey === "applications" && (
                        <button
                          type="button"
                          className="secondary compact"
                          disabled={saving}
                          onClick={() => onGenerateChecklist(record as ApplicationRecord)}
                        >
                          <ListPlus size={15} aria-hidden="true" />
                          Checklist
                        </button>
                      )}
                      {recordKey === "tasks" && row.status !== "Done" && (
                        <button
                          type="button"
                          className="secondary compact"
                          disabled={saving}
                          onClick={() => onMarkDone(record)}
                        >
                          <CheckCircle2 size={15} aria-hidden="true" />
                          Mark done
                        </button>
                      )}
                      {recordKey === "documents" && row.fileId && (
                        <button
                          type="button"
                          className="secondary compact"
                          disabled={documentBusyId === row.fileId}
                          onClick={() => onDownload(record as DocumentRecord)}
                        >
                          <Download size={15} aria-hidden="true" />
                          {documentBusyId === row.fileId ? "Downloading…" : "Download"}
                        </button>
                      )}
                      {sourceLink(record)}
                      {editButton(record)}
                      {deleteButton(record)}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      {recordKey === "applications" && (
        <div className="hint" role="note">
          <strong>Eligibility self-check:</strong> {eligibilityDisclaimer()} Missing profile data always shows as
          Unknown, never Meets.
        </div>
      )}

      {recordKey === "tasks" && records.length === 0 && (
        <div className="hint" role="note">
          Tip: open an application and choose <strong>Generate checklist</strong> to add a standard set of application
          tasks with the same deadline.
        </div>
      )}

      {recordKey === "documents" && (
        <div className="hint" role="note">
          Uploaded files are stored privately per account. You can attach up to {RECORD_LIMITS.documents} documents per
          workspace; each file must be 10 MB or smaller and a supported document or image format.
        </div>
      )}

      {pendingDelete && (
        <ConfirmDialog
          title={`Delete this ${labels.singular}?`}
          description={
            recordKey === "applications"
              ? `“${getField(pendingDelete, "title")}” will be removed. Related tasks, documents, expenses, scholarships and notes are kept and become general records without a university.`
              : recordKey === "documents" && getField(pendingDelete, "fileId")
                ? `“${getField(pendingDelete, "title")}” and its uploaded file will be removed from your workspace and private storage.`
                : `“${getField(pendingDelete, "title")}” will be removed from your workspace.`
          }
          confirmLabel={`Delete ${labels.singular}`}
          danger
          busy={deleting}
          onCancel={() => {
            if (!deleting) setPendingDelete(null);
          }}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </>
  );
}
