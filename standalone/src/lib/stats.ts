import { daysUntil, roundMoney, toNumber, todayIso } from "./format";
import type { Workspace } from "./schema";
import {
  APPLICATION_STATUSES,
  CURRENCIES,
  RECORD_KEYS,
  type RecordKey,
} from "./types";

export function getField(record: object, key: string): string {
  const value = (record as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

export function getUniversityName(
  applicationsById: ReadonlyMap<string, { title: string }>,
  applicationId: string | undefined
): string {
  if (!applicationId) return "General";
  return applicationsById.get(applicationId)?.title ?? "General";
}

export interface DeadlineItem {
  id: string;
  key: RecordKey;
  title: string;
  subtitle: string;
  kind: string;
  due: string;
  days: number;
  state: "overdue" | "today" | "soon" | "upcoming";
}

function stateForDays(days: number): DeadlineItem["state"] {
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  if (days <= 14) return "soon";
  return "upcoming";
}

/**
 * All outstanding deadlines in one list: open applications (application and
 * decision dates), open tasks, unfinished documents, open scholarships and
 * planned expenses. Completed/terminal records are excluded.
 */
export function buildUpcoming(
  workspace: Workspace,
  today: string = todayIso()
): DeadlineItem[] {
  const appTitle = new Map(workspace.applications.map((app) => [app.id, { title: app.title }]));
  const items: DeadlineItem[] = [];

  const push = (
    key: RecordKey,
    id: string,
    title: string,
    subtitle: string,
    kind: string,
    due: string | undefined
  ) => {
    if (!due) return;
    const days = daysUntil(due, today);
    if (days === null) return;
    items.push({ id, key, title, subtitle, kind, due, days, state: stateForDays(days) });
  };

  for (const app of workspace.applications) {
    if (app.status === "Shortlisted" || app.status === "Preparing" || !app.status) {
      push("applications", app.id, app.title, app.program || "Application deadline", "Application", app.due);
    }
    if (
      app.decision &&
      (app.status === "Admitted" || app.status === "Waitlisted" || app.status === "Under review")
    ) {
      push(
        "applications",
        `${app.id}:decision`,
        app.title,
        app.program || "Decision / enrollment",
        "Decision / enrollment",
        app.decision
      );
    }
  }
  for (const task of workspace.tasks) {
    if (task.status !== "Done") {
      push(
        "tasks",
        task.id,
        task.title,
        getUniversityName(appTitle, task.application),
        "Task",
        task.due
      );
    }
  }
  for (const doc of workspace.documents) {
    if (doc.status !== "Submitted") {
      push(
        "documents",
        doc.id,
        doc.title,
        getUniversityName(appTitle, doc.application),
        "Document",
        doc.due
      );
    }
  }
  for (const scholarship of workspace.scholarships) {
    if (scholarship.status !== "Applied" && scholarship.status !== "Awarded" && scholarship.status !== "Not awarded") {
      push(
        "scholarships",
        scholarship.id,
        scholarship.title,
        getUniversityName(appTitle, scholarship.application),
        "Scholarship",
        scholarship.due
      );
    }
  }
  for (const expense of workspace.expenses) {
    if (expense.status === "Planned") {
      push(
        "expenses",
        expense.id,
        expense.title,
        getUniversityName(appTitle, expense.application),
        "Planned expense",
        expense.due
      );
    }
  }

  return items.sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title));
}

export interface MoneyTotal {
  currency: string;
  amount: number;
}

export interface DerivationContext {
  today?: string;
}

export interface DashboardStats {
  applicationTotal: number;
  byStatus: Record<string, number>;
  submittedOrBeyond: number;
  activeApplications: number;
  pipeline: Array<{ status: string; count: number; percent: number }>;
  taskTotal: number;
  taskCompleted: number;
  taskProgress: number;
  openDeadlines: number;
  overdue: number;
  dueSoon: number;
  paidTotals: MoneyTotal[];
  plannedTotals: MoneyTotal[];
  awardedScholarships: MoneyTotal[];
  documentsTotal: number;
  documentsUploaded: number;
  documentsPending: number;
}

function currencyOrder(currency: string): number {
  const index = (CURRENCIES as readonly string[]).indexOf(currency);
  return index === -1 ? CURRENCIES.length : index;
}

function addTotal(map: Map<string, number>, currency: string | undefined, raw: string | undefined): void {
  const amount = toNumber(raw);
  if (amount === null || amount < 0) return;
  const code = (CURRENCIES as readonly string[]).includes(currency ?? "") ? (currency as string) : "USD";
  map.set(code, roundMoney((map.get(code) ?? 0) + amount));
}

function toTotals(map: Map<string, number>): MoneyTotal[] {
  return [...map.entries()]
    .filter(([, amount]) => amount > 0)
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => currencyOrder(a.currency) - currencyOrder(b.currency) || a.currency.localeCompare(b.currency));
}

export function sumExpenses(workspace: Workspace): {
  paid: MoneyTotal[];
  planned: MoneyTotal[];
  waivedCount: number;
} {
  const paid = new Map<string, number>();
  const planned = new Map<string, number>();
  let waivedCount = 0;
  for (const expense of workspace.expenses) {
    if (expense.status === "Paid") addTotal(paid, expense.currency, expense.amount);
    else if (expense.status === "Planned") addTotal(planned, expense.currency, expense.amount);
    else if (expense.status === "Waived") waivedCount += 1;
  }
  return { paid: toTotals(paid), planned: toTotals(planned), waivedCount };
}

export function sumScholarships(workspace: Workspace): {
  awarded: MoneyTotal[];
  applied: MoneyTotal[];
} {
  const awarded = new Map<string, number>();
  const applied = new Map<string, number>();
  for (const scholarship of workspace.scholarships) {
    if (scholarship.status === "Awarded") addTotal(awarded, scholarship.currency, scholarship.amount);
    else if (scholarship.status === "Applied" || scholarship.status === "Preparing" || scholarship.status === "Researching") {
      addTotal(applied, scholarship.currency, scholarship.amount);
    }
  }
  return { awarded: toTotals(awarded), applied: toTotals(applied) };
}

const SUBMITTED_OR_BEYOND = new Set([
  "Submitted",
  "Under review",
  "Admitted",
  "Waitlisted",
  "Rejected",
  "Enrolled",
]);

export function buildDashboard(workspace: Workspace, today: string = todayIso()): DashboardStats {
  const applicationTotal = workspace.applications.length;
  const byStatus: Record<string, number> = {};
  for (const status of APPLICATION_STATUSES) byStatus[status] = 0;
  for (const app of workspace.applications) {
    const status = app.status || "Shortlisted";
    byStatus[status] = (byStatus[status] ?? 0) + 1;
  }
  const submittedOrBeyond = workspace.applications.filter((app) =>
    SUBMITTED_OR_BEYOND.has(app.status ?? "")
  ).length;
  const pipeline = APPLICATION_STATUSES.filter((status) => (byStatus[status] ?? 0) > 0).map(
    (status) => {
      const count = byStatus[status] ?? 0;
      return {
        status,
        count,
        percent: applicationTotal > 0 ? Math.round((count / applicationTotal) * 100) : 0,
      };
    }
  );

  const taskTotal = workspace.tasks.length;
  const taskCompleted = workspace.tasks.filter((task) => task.status === "Done").length;
  const taskProgress = taskTotal > 0 ? Math.round((taskCompleted / taskTotal) * 100) : 0;

  const upcoming = buildUpcoming(workspace, today);
  const overdue = upcoming.filter((item) => item.state === "overdue").length;
  const dueSoon = upcoming.filter((item) => item.state === "today" || item.state === "soon").length;

  const expenses = sumExpenses(workspace);
  const scholarships = sumScholarships(workspace);
  const documentsTotal = workspace.documents.length;
  const documentsUploaded = workspace.documents.filter((doc) => Boolean(doc.fileId)).length;

  return {
    applicationTotal,
    byStatus,
    submittedOrBeyond,
    activeApplications: applicationTotal - submittedOrBeyond,
    pipeline,
    taskTotal,
    taskCompleted,
    taskProgress,
    openDeadlines: upcoming.length,
    overdue,
    dueSoon,
    paidTotals: expenses.paid,
    plannedTotals: expenses.planned,
    awardedScholarships: scholarships.awarded,
    documentsTotal,
    documentsUploaded,
    documentsPending: documentsTotal - documentsUploaded,
  };
}

export type SortMode = "default" | "due-asc" | "due-desc" | "title-asc" | "title-desc" | "status-asc";

export const SORT_OPTIONS: Array<{ value: SortMode; label: string }> = [
  { value: "default", label: "Default order" },
  { value: "due-asc", label: "Deadline: soonest first" },
  { value: "due-desc", label: "Deadline: latest first" },
  { value: "title-asc", label: "Name: A to Z" },
  { value: "title-desc", label: "Name: Z to A" },
  { value: "status-asc", label: "Status" },
];

function dueOf(record: object): string {
  return getField(record, "due") || getField(record, "decision");
}

export function sortRecords<T extends object>(key: RecordKey, records: T[], sort: SortMode): T[] {
  const list = [...records];
  const compareTitle = (a: T, b: T) =>
    getField(a, "title").localeCompare(getField(b, "title"), undefined, { sensitivity: "base" });
  const compareDueAsc = (a: T, b: T) => {
    const da = dueOf(a);
    const db = dueOf(b);
    if (!da && !db) return compareTitle(a, b);
    if (!da) return 1;
    if (!db) return -1;
    return da.localeCompare(db) || compareTitle(a, b);
  };
  switch (sort) {
    case "title-asc":
      return list.sort(compareTitle);
    case "title-desc":
      return list.sort((a, b) => compareTitle(b, a));
    case "status-asc":
      return list.sort(
        (a, b) =>
          getField(a, "status").localeCompare(getField(b, "status")) || compareTitle(a, b)
      );
    case "due-asc":
      return list.sort(compareDueAsc);
    case "due-desc":
      return list.sort((a, b) => {
        const da = dueOf(a);
        const db = dueOf(b);
        if (!da && !db) return compareTitle(a, b);
        if (!da) return 1;
        if (!db) return -1;
        return db.localeCompare(da) || compareTitle(a, b);
      });
    case "default":
    default:
      return key === "notes" ? list.sort(compareTitle) : list.sort(compareDueAsc);
  }
}

export interface RecordFilterOptions {
  query: string;
  status: string;
  sort: SortMode;
}

export function filterRecords<T extends object>(
  key: RecordKey,
  records: T[],
  options: RecordFilterOptions,
  applicationsById: ReadonlyMap<string, { title: string }>
): T[] {
  const query = options.query.trim().toLowerCase();
  const filtered = records.filter((record) => {
    if (options.status !== "All" && getField(record, "status") !== options.status) return false;
    if (!query) return true;
    const haystack = [
      getField(record, "title"),
      getField(record, "program"),
      getField(record, "country"),
      getField(record, "category"),
      getField(record, "intake"),
      getField(record, "details"),
      getField(record, "fileName"),
      getField(record, "status"),
      getField(record, "currency"),
      getUniversityName(applicationsById, getField(record, "application") || undefined),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });
  return sortRecords(key, filtered, options.sort);
}

export function totalCount(record: Partial<Record<RecordKey, readonly unknown[]>>): number {
  return RECORD_KEYS.reduce(
    (sum, key) => sum + (record[key]?.length ?? 0),
    0
  );
}
