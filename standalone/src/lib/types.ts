// Shared domain constants for the standalone AdmitPilot edition.
// Keep these lists in sync with the database validation trigger in
// supabase/migrations (server-side business validation) and the UI fields.

export const RECORD_KEYS = [
  "applications",
  "tasks",
  "expenses",
  "scholarships",
  "documents",
  "notes",
] as const;

export type RecordKey = (typeof RECORD_KEYS)[number];

export const RECORD_LIMITS: Record<RecordKey, number> = {
  applications: 300,
  tasks: 1500,
  expenses: 1000,
  scholarships: 500,
  documents: 500,
  notes: 500,
};

export const RECORD_LABELS: Record<RecordKey, { singular: string; plural: string }> = {
  applications: { singular: "application", plural: "Applications" },
  tasks: { singular: "task", plural: "Tasks & checklists" },
  expenses: { singular: "expense", plural: "Expenses" },
  scholarships: { singular: "scholarship", plural: "Scholarships" },
  documents: { singular: "document", plural: "Documents" },
  notes: { singular: "note", plural: "Lessons & notes" },
};

export const APPLICATION_STATUSES = [
  "Shortlisted",
  "Preparing",
  "Submitted",
  "Under review",
  "Admitted",
  "Waitlisted",
  "Rejected",
  "Enrolled",
  "Withdrawn",
] as const;

export const TASK_STATUSES = ["To do", "In progress", "Done"] as const;
export const EXPENSE_STATUSES = ["Planned", "Paid", "Waived"] as const;
export const SCHOLARSHIP_STATUSES = [
  "Researching",
  "Preparing",
  "Applied",
  "Awarded",
  "Not awarded",
] as const;
export const DOCUMENT_STATUSES = ["Needed", "Draft", "Ready", "Submitted"] as const;

export const EXPENSE_CATEGORIES = [
  "Application fee",
  "Credential evaluation",
  "Test",
  "Tuition deposit",
  "Visa",
  "Other",
] as const;

export const DOCUMENT_CATEGORIES = [
  "SOP",
  "LOR",
  "Transcript",
  "Resume",
  "IELTS",
  "MOI",
  "WES",
  "Passport",
  "Other",
] as const;

export const CURRENCIES = ["USD", "CAD", "EUR", "GBP", "INR", "AUD"] as const;

export const GPA_SCALES = ["10", "4"] as const;

export const GRE_REQUIREMENTS = ["Unknown", "Not required", "Optional", "Required"] as const;
export const EVALUATION_REQUIREMENTS = [
  "Unknown",
  "Not required",
  "Required",
  "After admission",
] as const;
export const MOI_WAIVER_OPTIONS = ["Unknown", "Accepted", "Not accepted"] as const;
export const ENGLISH_EXEMPTION_OPTIONS = ["Unknown", "Available", "Not available"] as const;
export const PREREQUISITE_REQUIREMENTS = ["Unknown", "Not required", "Required"] as const;

export const MEDIUM_OF_INSTRUCTION_OPTIONS = ["", "English", "Other"] as const;
export const GRE_PROFILE_OPTIONS = ["", "Taken", "Not taken"] as const;
export const EVALUATION_PROFILE_OPTIONS = [
  "",
  "Completed",
  "In progress",
  "Not started",
] as const;
export const PREREQUISITE_PROFILE_OPTIONS = ["", "Yes", "Partial", "No"] as const;

/** Workspace limits enforced on the client and in the database trigger. */
export const WORKSPACE_LIMITS = {
  maxBytes: 1_500_000,
  maxFieldLength: 20_000,
  maxShortFieldLength: 500,
  maxTitleLength: 300,
  maxIdLength: 100,
  maxUrlLength: 2048,
  maxProfileFieldLength: 1000,
  maxFileBytes: 10_000_000,
  maxFilesPerUser: 500,
  maxStorageBytesPerUser: 250 * 1024 * 1024,
  eligibilityFreshnessDays: 180,
} as const;

/** Extensions accepted for private document uploads. Executables, HTML and scripts are rejected. */
export const ALLOWED_DOCUMENT_EXTENSIONS = [
  "pdf",
  "doc",
  "docx",
  "odt",
  "rtf",
  "txt",
  "png",
  "jpg",
  "jpeg",
  "webp",
] as const;

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.oasis.opendocument.text",
  "application/rtf",
  "text/plain",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/octet-stream",
] as const;

export const APPLICATION_STATUS_TERMINAL = [
  "Submitted",
  "Under review",
  "Admitted",
  "Waitlisted",
  "Rejected",
  "Enrolled",
  "Withdrawn",
] as const;

export const APPLICATION_STATUS_PRE_SUBMISSION = ["Shortlisted", "Preparing"] as const;

export const NAME_PLACEHOLDERS: Record<RecordKey, string> = {
  applications: "e.g. Example State University",
  tasks: "e.g. Request recommendation letters",
  expenses: "e.g. Application fee",
  scholarships: "e.g. Merit Scholarship",
  documents: "e.g. Statement of purpose",
  notes: "e.g. Interview lessons learned",
};
