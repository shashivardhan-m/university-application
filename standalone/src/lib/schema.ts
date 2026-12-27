import { z } from "zod";
import {
  APPLICATION_STATUSES,
  CURRENCIES,
  DOCUMENT_CATEGORIES,
  DOCUMENT_STATUSES,
  ENGLISH_EXEMPTION_OPTIONS,
  EVALUATION_PROFILE_OPTIONS,
  EVALUATION_REQUIREMENTS,
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  GPA_SCALES,
  GRE_PROFILE_OPTIONS,
  GRE_REQUIREMENTS,
  MEDIUM_OF_INSTRUCTION_OPTIONS,
  MOI_WAIVER_OPTIONS,
  PREREQUISITE_PROFILE_OPTIONS,
  PREREQUISITE_REQUIREMENTS,
  RECORD_KEYS,
  RECORD_LIMITS,
  SCHOLARSHIP_STATUSES,
  TASK_STATUSES,
  WORKSPACE_LIMITS,
  type RecordKey,
} from "./types";

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const NUMERIC_REGEX = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
const ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const AMOUNT_MAX = 1_000_000_000_000;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_REGEX.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) return false;
  if (year < 1900 || year > 2100) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function isNumericString(value: string): boolean {
  if (!NUMERIC_REGEX.test(value)) return false;
  const n = Number(value);
  return Number.isFinite(n);
}

export function isNonNegativeAmount(value: string): boolean {
  return isNumericString(value) && Number(value) >= 0 && Number(value) <= AMOUNT_MAX;
}

export function isSafeHttpUrl(value: string): boolean {
  if (!value || value.length > WORKSPACE_LIMITS.maxUrlLength) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isSafeFileName(value: string): boolean {
  if (!value || value.length > 200) return false;
  // eslint-disable-next-line no-control-regex
  if (/[/\\\u0000-\u001f\u007f]/.test(value)) return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed === value && trimmed !== "." && trimmed !== "..";
}

const requiredId = z
  .string()
  .trim()
  .min(1, "Record id is required")
  .max(WORKSPACE_LIMITS.maxIdLength, "Record id is too long")
  .regex(ID_REGEX, "Record id contains unsupported characters");

const requiredTitle = z
  .string()
  .trim()
  .min(1, "Name is required")
  .max(WORKSPACE_LIMITS.maxTitleLength, "Name is too long");

const shortText = z.string().trim().max(500, "Field is too long").optional();
const mediumText = z.string().trim().max(2_000, "Field is too long").optional();
const longText = z.string().trim().max(WORKSPACE_LIMITS.maxFieldLength, "Notes are too long").optional();

const isoDate = z
  .string()
  .trim()
  .max(10)
  .refine((v) => v === "" || isValidIsoDate(v), "Enter a valid date (YYYY-MM-DD)")
  .optional();

function enumOrEmpty<const T extends readonly [string, ...string[]]>(values: T) {
  return z.union([z.enum(values), z.literal("")]).optional();
}

function numericRange(min: number, max: number, label: string) {
  return z
    .string()
    .trim()
    .max(20)
    .refine(
      (v) => v === "" || (isNumericString(v) && Number(v) >= min && Number(v) <= max),
      `${label} must be between ${min} and ${max}`
    )
    .optional();
}

const amountSchema = z
  .string()
  .trim()
  .max(30, "Amount is too long")
  .refine((v) => v === "" || isNonNegativeAmount(v), "Amount must be a nonnegative number")
  .optional();

const urlSchema = z
  .string()
  .trim()
  .max(WORKSPACE_LIMITS.maxUrlLength, "URL is too long")
  .refine((v) => v === "" || isSafeHttpUrl(v), "Enter a valid http(s) URL")
  .optional();

const fileIdSchema = z
  .string()
  .trim()
  .max(36)
  .refine((v) => v === "" || UUID_REGEX.test(v), "Invalid document reference")
  .optional();

const fileNameSchema = z
  .string()
  .trim()
  .max(200, "File name is too long")
  .refine((v) => v === "" || isSafeFileName(v), "Invalid file name")
  .optional();

const fileSizeSchema = z
  .string()
  .trim()
  .max(20)
  .refine(
    (v) =>
      v === "" ||
      (isNumericString(v) && Number(v) > 0 && Number(v) <= WORKSPACE_LIMITS.maxFileBytes),
    "Invalid file size"
  )
  .optional();

const applicationObject = z
  .object({
    id: requiredId,
    title: requiredTitle,
    program: shortText,
    country: shortText,
    intake: shortText,
    status: enumOrEmpty(APPLICATION_STATUSES),
    due: isoDate,
    decision: isoDate,
    fee: amountSchema,
    currency: enumOrEmpty(CURRENCIES),
    tuition: amountSchema,
    minGpa: numericRange(0, 10, "Minimum GPA"),
    gpaScale: enumOrEmpty(GPA_SCALES),
    minIelts: numericRange(0, 9, "Minimum IELTS overall"),
    minIeltsListening: numericRange(0, 9, "Minimum IELTS Listening"),
    minIeltsReading: numericRange(0, 9, "Minimum IELTS Reading"),
    minIeltsWriting: numericRange(0, 9, "Minimum IELTS Writing"),
    minIeltsSpeaking: numericRange(0, 9, "Minimum IELTS Speaking"),
    minToefl: numericRange(0, 120, "Minimum TOEFL"),
    minDuolingo: numericRange(0, 160, "Minimum Duolingo"),
    moiWaiver: enumOrEmpty(MOI_WAIVER_OPTIONS),
    englishExemption: enumOrEmpty(ENGLISH_EXEMPTION_OPTIONS),
    englishExemptionCountries: mediumText,
    gre: enumOrEmpty(GRE_REQUIREMENTS),
    wes: enumOrEmpty(EVALUATION_REQUIREMENTS),
    prerequisiteRequired: enumOrEmpty(PREREQUISITE_REQUIREMENTS),
    prerequisiteDetails: longText,
    source: urlSchema,
    verified: isoDate,
    details: longText,
  })
  .strict();

export const applicationSchema = applicationObject.superRefine((value, ctx) => {
  if (value.gpaScale === "4" && value.minGpa && Number(value.minGpa) > 4) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["minGpa"],
      message: "Minimum GPA cannot exceed 4.0 when the grading scale is 4.0",
    });
  }
});

const taskObject = z
  .object({
    id: requiredId,
    title: requiredTitle,
    application: z.string().trim().max(100).optional(),
    due: isoDate,
    status: enumOrEmpty(TASK_STATUSES),
    details: longText,
  })
  .strict();

export const taskSchema = taskObject;

const expenseObject = z
  .object({
    id: requiredId,
    title: requiredTitle,
    application: z.string().trim().max(100).optional(),
    amount: amountSchema,
    currency: enumOrEmpty(CURRENCIES),
    category: enumOrEmpty(EXPENSE_CATEGORIES),
    due: isoDate,
    status: enumOrEmpty(EXPENSE_STATUSES),
  })
  .strict();

export const expenseSchema = expenseObject;

const scholarshipObject = z
  .object({
    id: requiredId,
    title: requiredTitle,
    application: z.string().trim().max(100).optional(),
    amount: amountSchema,
    currency: enumOrEmpty(CURRENCIES),
    due: isoDate,
    status: enumOrEmpty(SCHOLARSHIP_STATUSES),
    source: urlSchema,
    details: longText,
  })
  .strict();

export const scholarshipSchema = scholarshipObject;

const documentObject = z
  .object({
    id: requiredId,
    title: requiredTitle,
    application: z.string().trim().max(100).optional(),
    category: enumOrEmpty(DOCUMENT_CATEGORIES),
    status: enumOrEmpty(DOCUMENT_STATUSES),
    due: isoDate,
    details: longText,
    fileId: fileIdSchema,
    fileName: fileNameSchema,
    fileSize: fileSizeSchema,
  })
  .strict();

export const documentSchema = documentObject.superRefine((value, ctx) => {
  const hasAny = Boolean(value.fileId || value.fileName || value.fileSize);
  const hasAll = Boolean(value.fileId && value.fileName && value.fileSize);
  if (hasAny && !hasAll) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["fileId"],
      message: "Document file metadata is incomplete",
    });
  }
});

const noteObject = z
  .object({
    id: requiredId,
    title: requiredTitle,
    application: z.string().trim().max(100).optional(),
    details: longText,
  })
  .strict();

export const noteSchema = noteObject;

export const profileObject = z
  .object({
    name: shortText,
    degree: shortText,
    institution: shortText,
    gpa: numericRange(0, 10, "CGPA"),
    gpaScale: enumOrEmpty(GPA_SCALES),
    ielts: numericRange(0, 9, "IELTS overall"),
    ieltsListening: numericRange(0, 9, "IELTS Listening"),
    ieltsReading: numericRange(0, 9, "IELTS Reading"),
    ieltsWriting: numericRange(0, 9, "IELTS Writing"),
    ieltsSpeaking: numericRange(0, 9, "IELTS Speaking"),
    toefl: numericRange(0, 120, "TOEFL"),
    duolingo: numericRange(0, 160, "Duolingo"),
    mediumOfInstruction: enumOrEmpty(MEDIUM_OF_INSTRUCTION_OPTIONS),
    studyCountry: shortText,
    greStatus: enumOrEmpty(GRE_PROFILE_OPTIONS),
    wesStatus: enumOrEmpty(EVALUATION_PROFILE_OPTIONS),
    prerequisiteCompleted: enumOrEmpty(PREREQUISITE_PROFILE_OPTIONS),
    target: shortText,
    country: shortText,
    budget: amountSchema,
  })
  .strict();

export const profileSchema = profileObject.superRefine((value, ctx) => {
  if (value.gpaScale === "4" && value.gpa && Number(value.gpa) > 4) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["gpa"],
      message: "CGPA cannot exceed 4.0 when the grading scale is 4.0",
    });
  }
});

export type ApplicationRecord = z.infer<typeof applicationSchema>;
export type TaskRecord = z.infer<typeof taskSchema>;
export type ExpenseRecord = z.infer<typeof expenseSchema>;
export type ScholarshipRecord = z.infer<typeof scholarshipSchema>;
export type DocumentRecord = z.infer<typeof documentSchema>;
export type NoteRecord = z.infer<typeof noteSchema>;
export type Profile = z.infer<typeof profileSchema>;

export interface RecordTypeMap {
  applications: ApplicationRecord;
  tasks: TaskRecord;
  expenses: ExpenseRecord;
  scholarships: ScholarshipRecord;
  documents: DocumentRecord;
  notes: NoteRecord;
}

export type AnyRecord = RecordTypeMap[RecordKey];

export interface Workspace {
  applications: ApplicationRecord[];
  tasks: TaskRecord[];
  expenses: ExpenseRecord[];
  scholarships: ScholarshipRecord[];
  documents: DocumentRecord[];
  notes: NoteRecord[];
  profile: Profile;
}

export class WorkspaceValidationError extends Error {
  readonly issues: Array<{ path: string; message: string }>;
  constructor(issues: Array<{ path: string; message: string }>) {
    const summary = issues
      .slice(0, 3)
      .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
      .join("; ");
    super(
      issues.length > 3
        ? `Invalid workspace data: ${summary} (and ${issues.length - 3} more)`
        : `Invalid workspace data: ${summary}`
    );
    this.name = "WorkspaceValidationError";
    this.issues = issues;
  }
}

function collectIssues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path
      .map((part, index) => (typeof part === "number" ? `[${part}]` : index === 0 ? String(part) : `.${String(part)}`))
      .join(""),
    message: issue.message,
  }));
}

const recordSchemas = {
  applications: applicationObject,
  tasks: taskObject,
  expenses: expenseObject,
  scholarships: scholarshipObject,
  documents: documentObject,
  notes: noteObject,
} as const;

type ValidationPath = Array<string | number>;

function crossFieldIssues(workspace: Workspace): Array<{ path: ValidationPath; message: string }> {
  const issues: Array<{ path: ValidationPath; message: string }> = [];
  const applicationIds = new Set(workspace.applications.map((a) => a.id));

  for (const key of RECORD_KEYS) {
    const ids = new Set<string>();
    workspace[key].forEach((record, index) => {
      if (ids.has(record.id)) {
        issues.push({ path: [key, index, "id"], message: "Duplicate record id" });
      }
      ids.add(record.id);
    });
  }

  for (const key of RECORD_KEYS) {
    if (key === "applications") continue;
    workspace[key].forEach((record, index) => {
      const app = (record as { application?: string }).application;
      if (app && !applicationIds.has(app)) {
        issues.push({
          path: [key, index, "application"],
          message: "Record references a university that does not exist",
        });
      }
    });
  }

  const fileIds = new Set<string>();
  workspace.documents.forEach((doc, index) => {
    if (!doc.fileId) return;
    if (fileIds.has(doc.fileId)) {
      issues.push({ path: ["documents", index, "fileId"], message: "Duplicate document reference" });
    }
    fileIds.add(doc.fileId);
  });

  const bytes = new TextEncoder().encode(JSON.stringify(workspace)).byteLength;
  if (bytes > WORKSPACE_LIMITS.maxBytes) {
    issues.push({
      path: [],
      message: `Workspace is too large (${Math.ceil(bytes / 1000)} KB; limit ${Math.round(
        WORKSPACE_LIMITS.maxBytes / 1000
      )} KB)`,
    });
  }

  return issues;
}

export const workspaceSchema = z
  .object({
    applications: z.array(applicationSchema).max(RECORD_LIMITS.applications, "Too many applications"),
    tasks: z.array(taskSchema).max(RECORD_LIMITS.tasks, "Too many tasks"),
    expenses: z.array(expenseSchema).max(RECORD_LIMITS.expenses, "Too many expenses"),
    scholarships: z.array(scholarshipSchema).max(RECORD_LIMITS.scholarships, "Too many scholarships"),
    documents: z.array(documentSchema).max(RECORD_LIMITS.documents, "Too many documents"),
    notes: z.array(noteSchema).max(RECORD_LIMITS.notes, "Too many notes"),
    profile: profileSchema,
  })
  .strict()
  .superRefine((workspace, ctx) => {
    for (const issue of crossFieldIssues(workspace)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: issue.path,
        message: issue.message,
      });
    }
  });

export function createEmptyWorkspace(): Workspace {
  return {
    applications: [],
    tasks: [],
    expenses: [],
    scholarships: [],
    documents: [],
    notes: [],
    profile: {},
  };
}

/** Strict validation used for every save/import and by the database trigger. */
export function validateWorkspace(value: unknown): Workspace {
  const parsed = workspaceSchema.safeParse(value);
  if (!parsed.success) throw new WorkspaceValidationError(collectIssues(parsed.error));
  return parsed.data;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function newId(): string {
  return crypto.randomUUID();
}

function repairRecord(raw: unknown, key: RecordKey): Record<string, string> | null {
  if (!isPlainObject(raw)) return null;
  const shape = recordSchemas[key].shape;
  const repaired: Record<string, string> = {};
  for (const [field, fieldSchema] of Object.entries(shape)) {
    if (!Object.prototype.hasOwnProperty.call(raw, field)) continue;
    let value = raw[field];
    if (typeof value === "number" && Number.isFinite(value)) value = String(value);
    if (typeof value !== "string") continue;
    const result = (fieldSchema as z.ZodTypeAny).safeParse(value);
    if (result.success && typeof result.data === "string") repaired[field] = result.data;
  }
  if (
    key === "applications" &&
    !repaired.minIelts &&
    Object.prototype.hasOwnProperty.call(raw, "minEnglish")
  ) {
    let legacyEnglish = raw.minEnglish;
    if (typeof legacyEnglish === "number" && Number.isFinite(legacyEnglish)) {
      legacyEnglish = String(legacyEnglish);
    }
    if (typeof legacyEnglish === "string") {
      const result = applicationObject.shape.minIelts.safeParse(legacyEnglish);
      if (result.success && typeof result.data === "string") {
        repaired.minIelts = result.data;
      }
    }
  }
  if (!repaired.id) repaired.id = newId();
  if (!repaired.title || !repaired.title.trim()) repaired.title = "(Untitled record)";
  // Cross-field checks that may fail on legacy data.
  if (repaired.gpaScale === "4" && repaired.minGpa && Number(repaired.minGpa) > 4) {
    delete repaired.minGpa;
  }
  if (key === "documents") {
    const hasAll = Boolean(repaired.fileId && repaired.fileName && repaired.fileSize);
    if (!hasAll) {
      delete repaired.fileId;
      delete repaired.fileName;
      delete repaired.fileSize;
    }
  }
  return repaired;
}

/**
 * Backwards-compatible loader used for existing workspace rows and legacy
 * imports. It repairs recoverable legacy issues (numeric values, dangling
 * university references, stale file metadata, duplicate IDs) but never throws
 * away whole records silently unless the row is not an object at all.
 */
export function normalizeWorkspace(value: unknown): Workspace {
  if (!isPlainObject(value)) throw new WorkspaceValidationError([{ path: "", message: "Workspace must be an object" }]);

  const draft: Record<string, unknown> = {};
  for (const key of RECORD_KEYS) {
    const rawList = value[key];
    if (rawList !== undefined && !Array.isArray(rawList)) {
      throw new WorkspaceValidationError([{ path: key, message: "Expected a list of records" }]);
    }
    const records: Array<Record<string, string>> = [];
    for (const item of rawList ?? []) {
      const repaired = repairRecord(item, key);
      if (repaired) records.push(repaired);
    }
    // Enforce unique IDs per collection, generating a new id for duplicates.
    const seen = new Set<string>();
    for (const record of records) {
      let candidate = record.id;
      if (!candidate || seen.has(candidate)) {
        candidate = newId();
        record.id = candidate;
      }
      seen.add(candidate);
    }
    draft[key] = records;
  }

  // Clear dangling university links.
  const applicationIds = new Set(
    (draft.applications as Array<Record<string, string>>).map((record) => record.id)
  );
  for (const key of RECORD_KEYS) {
    if (key === "applications") continue;
    for (const record of draft[key] as Array<Record<string, string>>) {
      if (record.application && !applicationIds.has(record.application)) delete record.application;
    }
  }

  // Clear duplicate document references.
  const seenFileIds = new Set<string>();
  for (const doc of draft.documents as Array<Record<string, string>>) {
    if (doc.fileId) {
      if (seenFileIds.has(doc.fileId)) {
        delete doc.fileId;
        delete doc.fileName;
        delete doc.fileSize;
      } else {
        seenFileIds.add(doc.fileId);
      }
    }
  }

  const rawProfile = value.profile;
  const profile: Record<string, string> = {};
  if (rawProfile !== undefined && !isPlainObject(rawProfile)) {
    throw new WorkspaceValidationError([{ path: "profile", message: "Expected a profile object" }]);
  }
  if (isPlainObject(rawProfile)) {
    for (const [field, fieldSchema] of Object.entries(profileObject.shape)) {
      if (!Object.prototype.hasOwnProperty.call(rawProfile, field)) continue;
      let fieldValue = rawProfile[field];
      if (typeof fieldValue === "number" && Number.isFinite(fieldValue)) fieldValue = String(fieldValue);
      if (typeof fieldValue !== "string") continue;
      const result = (fieldSchema as z.ZodTypeAny).safeParse(fieldValue);
      if (result.success && typeof result.data === "string") profile[field] = result.data;
    }
    if (profile.gpaScale === "4" && profile.gpa && Number(profile.gpa) > 4) delete profile.gpa;
  }
  draft.profile = profile;

  const parsed = workspaceSchema.safeParse(draft);
  if (!parsed.success) throw new WorkspaceValidationError(collectIssues(parsed.error));
  return parsed.data;
}

/** Deep clone of a validated workspace, safe to mutate after structuredClone. */
export function cloneWorkspace(workspace: Workspace): Workspace {
  return structuredClone(workspace);
}

export function createSampleApplications(): ApplicationRecord[] {
  const base = [
    ["Example State University", "MS Computer Science", "USA", "Preparing"],
    ["Example Technical University", "MS Artificial Intelligence", "Canada", "Shortlisted"],
    ["Example Metropolitan University", "MS Data Science", "UK", "Shortlisted"],
  ] as const;
  return base.map(([title, program, country, status]) => ({
    id: newId(),
    title,
    program,
    country,
    status,
    intake: "Fall 2027",
    currency: "USD",
    details:
      "Fictional example only. Replace it with a real university and verify every requirement on its official website.",
  }));
}

export function workspaceByteSize(workspace: Workspace): number {
  return new TextEncoder().encode(JSON.stringify(workspace)).byteLength;
}
