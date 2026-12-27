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
  SCHOLARSHIP_STATUSES,
  TASK_STATUSES,
  type RecordKey,
} from "./types";

export type FieldType = "text" | "number" | "date" | "url" | "textarea" | "select" | "application";

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  options?: readonly string[];
  section?: string;
  placeholder?: string;
  help?: string;
  required?: boolean;
  min?: number;
  max?: number;
  step?: string;
  wide?: boolean;
  optionLabels?: Record<string, string>;
}

const CURRENCY_OPTIONS = CURRENCIES;
const CURRENCY_NOTE = "Only totals in the same currency are added together.";

export const RECORD_FIELDS: Record<RecordKey, FieldDef[]> = {
  applications: [
    { key: "title", label: "University", type: "text", required: true, section: "Basics", placeholder: "University name" },
    { key: "program", label: "Program", type: "text", section: "Basics", placeholder: "e.g. MS Computer Science" },
    { key: "country", label: "Country", type: "text", section: "Basics", placeholder: "e.g. United States" },
    { key: "intake", label: "Intake", type: "text", section: "Basics", placeholder: "e.g. Fall 2027" },
    { key: "status", label: "Status", type: "select", options: APPLICATION_STATUSES, section: "Basics" },
    { key: "due", label: "Application deadline", type: "date", section: "Deadlines & fees" },
    { key: "decision", label: "Decision / enrollment deadline", type: "date", section: "Deadlines & fees" },
    { key: "fee", label: "Application fee", type: "number", min: 0, step: "any", section: "Deadlines & fees" },
    { key: "currency", label: "Currency", type: "select", options: CURRENCY_OPTIONS, section: "Deadlines & fees", help: CURRENCY_NOTE },
    { key: "tuition", label: "Estimated total tuition", type: "number", min: 0, step: "any", section: "Deadlines & fees" },
    { key: "minGpa", label: "Minimum GPA", type: "number", min: 0, max: 10, step: "any", section: "Academic requirements" },
    { key: "gpaScale", label: "GPA scale", type: "select", options: GPA_SCALES, section: "Academic requirements", optionLabels: { "10": "Out of 10", "4": "Out of 4.0" } },
    { key: "gre", label: "GRE requirement", type: "select", options: GRE_REQUIREMENTS, section: "Academic requirements" },
    { key: "wes", label: "Credential evaluation", type: "select", options: EVALUATION_REQUIREMENTS, section: "Academic requirements" },
    { key: "prerequisiteRequired", label: "Prerequisite coursework", type: "select", options: PREREQUISITE_REQUIREMENTS, section: "Academic requirements" },
    { key: "prerequisiteDetails", label: "Required prerequisite courses", type: "textarea", section: "Academic requirements", wide: true, placeholder: "List specific courses from the official program page" },
    { key: "minIelts", label: "Minimum IELTS overall", type: "number", min: 0, max: 9, step: "any", section: "English requirements" },
    { key: "minIeltsListening", label: "IELTS Listening", type: "number", min: 0, max: 9, step: "any", section: "English requirements" },
    { key: "minIeltsReading", label: "IELTS Reading", type: "number", min: 0, max: 9, step: "any", section: "English requirements" },
    { key: "minIeltsWriting", label: "IELTS Writing", type: "number", min: 0, max: 9, step: "any", section: "English requirements" },
    { key: "minIeltsSpeaking", label: "IELTS Speaking", type: "number", min: 0, max: 9, step: "any", section: "English requirements" },
    { key: "minToefl", label: "Minimum TOEFL", type: "number", min: 0, max: 120, step: "any", section: "English requirements" },
    { key: "minDuolingo", label: "Minimum Duolingo", type: "number", min: 0, max: 160, step: "any", section: "English requirements" },
    { key: "moiWaiver", label: "Medium of Instruction waiver", type: "select", options: MOI_WAIVER_OPTIONS, section: "English requirements" },
    { key: "englishExemption", label: "Country-based English exemption", type: "select", options: ENGLISH_EXEMPTION_OPTIONS, section: "English requirements" },
    { key: "englishExemptionCountries", label: "Eligible countries / regions", type: "text", section: "English requirements", wide: true, placeholder: "Comma-separated list from the official policy" },
    { key: "source", label: "Official requirements URL", type: "url", section: "Source & notes", wide: true, placeholder: "https://..." },
    { key: "verified", label: "Requirements last verified on", type: "date", section: "Source & notes" },
    { key: "details", label: "Requirements, evidence & notes", type: "textarea", section: "Source & notes", wide: true },
  ],
  tasks: [
    { key: "title", label: "Task", type: "text", required: true },
    { key: "application", label: "University", type: "application" },
    { key: "due", label: "Deadline", type: "date" },
    { key: "status", label: "Status", type: "select", options: TASK_STATUSES },
    { key: "details", label: "Notes", type: "textarea", wide: true },
  ],
  expenses: [
    { key: "title", label: "Expense", type: "text", required: true },
    { key: "application", label: "University", type: "application" },
    { key: "amount", label: "Amount", type: "number", min: 0, step: "any" },
    { key: "currency", label: "Currency", type: "select", options: CURRENCY_OPTIONS, help: CURRENCY_NOTE },
    { key: "category", label: "Category", type: "select", options: EXPENSE_CATEGORIES },
    { key: "due", label: "Date", type: "date" },
    { key: "status", label: "Status", type: "select", options: EXPENSE_STATUSES },
  ],
  scholarships: [
    { key: "title", label: "Scholarship", type: "text", required: true },
    { key: "application", label: "University", type: "application" },
    { key: "amount", label: "Award amount", type: "number", min: 0, step: "any" },
    { key: "currency", label: "Currency", type: "select", options: CURRENCY_OPTIONS },
    { key: "due", label: "Deadline", type: "date" },
    { key: "status", label: "Status", type: "select", options: SCHOLARSHIP_STATUSES },
    { key: "source", label: "Official link", type: "url", wide: true, placeholder: "https://..." },
    { key: "details", label: "Eligibility & notes", type: "textarea", wide: true },
  ],
  documents: [
    { key: "title", label: "Document name", type: "text", required: true },
    { key: "application", label: "University", type: "application" },
    { key: "category", label: "Type", type: "select", options: DOCUMENT_CATEGORIES },
    { key: "status", label: "Status", type: "select", options: DOCUMENT_STATUSES },
    { key: "due", label: "Deadline", type: "date" },
    { key: "details", label: "Notes / recommender", type: "textarea", wide: true },
  ],
  notes: [
    { key: "title", label: "Title", type: "text", required: true },
    { key: "application", label: "University", type: "application" },
    { key: "details", label: "Notes or feedback", type: "textarea", wide: true },
  ],
};

export const PROFILE_FIELDS: FieldDef[] = [
  { key: "name", label: "Full name", type: "text", section: "About you" },
  { key: "degree", label: "Current degree", type: "text", section: "About you", placeholder: "e.g. B.Tech Computer Science" },
  { key: "institution", label: "Institution", type: "text", section: "About you" },
  { key: "gpa", label: "CGPA", type: "number", min: 0, max: 10, step: "any", section: "Academics" },
  { key: "gpaScale", label: "GPA scale", type: "select", options: GPA_SCALES, section: "Academics", optionLabels: { "10": "Out of 10", "4": "Out of 4.0" } },
  { key: "studyCountry", label: "Country of study", type: "text", section: "Academics", placeholder: "e.g. India" },
  { key: "mediumOfInstruction", label: "Medium of instruction", type: "select", options: MEDIUM_OF_INSTRUCTION_OPTIONS, section: "Academics", optionLabels: { "": "Not set", English: "English", Other: "Other language" } },
  { key: "ielts", label: "IELTS overall", type: "number", min: 0, max: 9, step: "any", section: "English tests" },
  { key: "ieltsListening", label: "IELTS Listening", type: "number", min: 0, max: 9, step: "any", section: "English tests" },
  { key: "ieltsReading", label: "IELTS Reading", type: "number", min: 0, max: 9, step: "any", section: "English tests" },
  { key: "ieltsWriting", label: "IELTS Writing", type: "number", min: 0, max: 9, step: "any", section: "English tests" },
  { key: "ieltsSpeaking", label: "IELTS Speaking", type: "number", min: 0, max: 9, step: "any", section: "English tests" },
  { key: "toefl", label: "TOEFL total", type: "number", min: 0, max: 120, step: "any", section: "English tests" },
  { key: "duolingo", label: "Duolingo score", type: "number", min: 0, max: 160, step: "any", section: "English tests" },
  { key: "greStatus", label: "GRE", type: "select", options: GRE_PROFILE_OPTIONS, section: "Other requirements", optionLabels: { "": "Not set", Taken: "Taken", "Not taken": "Not taken" } },
  { key: "wesStatus", label: "Credential evaluation", type: "select", options: EVALUATION_PROFILE_OPTIONS, section: "Other requirements", optionLabels: { "": "Not set", Completed: "Completed", "In progress": "In progress", "Not started": "Not started" } },
  { key: "prerequisiteCompleted", label: "Prerequisite coursework", type: "select", options: PREREQUISITE_PROFILE_OPTIONS, section: "Other requirements", optionLabels: { "": "Not set", Yes: "Completed", Partial: "Partially completed", No: "Not completed" } },
  { key: "target", label: "Target intake", type: "text", section: "Planning" },
  { key: "country", label: "Preferred countries", type: "text", section: "Planning" },
  { key: "budget", label: "Tuition budget", type: "number", min: 0, step: "any", section: "Planning" },
];

export function fieldsFor(key: RecordKey): FieldDef[] {
  return RECORD_FIELDS[key];
}

export function defaultsFor(key: RecordKey): Record<string, string> {
  const defaults: Record<string, string> = {};
  for (const field of RECORD_FIELDS[key]) {
    if (field.type === "select" && field.options && field.options.length > 0) {
      defaults[field.key] = field.options[0] ?? "";
    }
    if (field.key === "currency") defaults[field.key] = "USD";
    if (field.key === "gpaScale") defaults[field.key] = "10";
  }
  return defaults;
}

export function groupsFor(fields: FieldDef[]): Array<{ title: string; fields: FieldDef[] }> {
  const groups: Array<{ title: string; fields: FieldDef[] }> = [];
  for (const field of fields) {
    const title = field.section ?? "";
    const existing = groups.find((group) => group.title === title);
    if (existing) existing.fields.push(field);
    else groups.push({ title, fields: [field] });
  }
  return groups;
}
