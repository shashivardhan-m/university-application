import {
  createEmptyWorkspace,
  validateWorkspace,
  type ApplicationRecord,
  type DocumentRecord,
  type ExpenseRecord,
  type NoteRecord,
  type Profile,
  type ScholarshipRecord,
  type TaskRecord,
  type Workspace,
} from "../lib/schema";

export function makeApplication(overrides: Partial<ApplicationRecord> = {}): ApplicationRecord {
  return {
    id: "app-1",
    title: "Example State University",
    program: "MS Computer Science",
    country: "USA",
    intake: "Fall 2027",
    status: "Preparing",
    currency: "USD",
    ...overrides,
  };
}

export function makeTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { id: "task-1", title: "Request recommendation letters", status: "To do", ...overrides };
}

export function makeExpense(overrides: Partial<ExpenseRecord> = {}): ExpenseRecord {
  return {
    id: "expense-1",
    title: "Application fee",
    amount: "75",
    currency: "USD",
    category: "Application fee",
    status: "Paid",
    ...overrides,
  };
}

export function makeScholarship(overrides: Partial<ScholarshipRecord> = {}): ScholarshipRecord {
  return {
    id: "scholarship-1",
    title: "Merit Scholarship",
    amount: "5000",
    currency: "USD",
    status: "Applied",
    ...overrides,
  };
}

export function makeDocument(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id: "doc-1",
    title: "Statement of purpose",
    category: "SOP",
    status: "Draft",
    ...overrides,
  };
}

export function makeNote(overrides: Partial<NoteRecord> = {}): NoteRecord {
  return { id: "note-1", title: "Interview notes", details: "Prepare examples.", ...overrides };
}

export function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return { ...overrides };
}

export function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return validateWorkspace({ ...createEmptyWorkspace(), ...overrides });
}

export const VALID_FILE_ID = "3f0c0a5e-8a6e-4f52-9d2c-6a1f0b7c9d10";

export function makeDocumentWithFile(
  overrides: Partial<DocumentRecord> = {}
): DocumentRecord {
  return makeDocument({
    id: "doc-file-1",
    title: "Transcript",
    category: "Transcript",
    status: "Ready",
    fileId: VALID_FILE_ID,
    fileName: "transcript.pdf",
    fileSize: "102400",
    ...overrides,
  });
}
