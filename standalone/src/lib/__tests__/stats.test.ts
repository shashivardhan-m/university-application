import { describe, expect, it } from "vitest";
import {
  buildDashboard,
  buildUpcoming,
  filterRecords,
  getField,
  getUniversityName,
  sortRecords,
  sumExpenses,
  sumScholarships,
  totalCount,
} from "../stats";
import {
  makeApplication,
  makeDocument,
  makeDocumentWithFile,
  makeExpense,
  makeNote,
  makeScholarship,
  makeTask,
  makeWorkspace,
} from "../../test/factories";

const TODAY = "2026-12-27";

function workspaceWithDeadlines() {
  return makeWorkspace({
    applications: [
      makeApplication({ id: "a-preparing", title: "Alpha University", status: "Preparing", due: "2027-01-10" }),
      makeApplication({ id: "a-submitted", title: "Beta University", status: "Submitted", due: "2026-12-01" }),
      makeApplication({ id: "a-admitted", title: "Gamma University", status: "Admitted", decision: "2027-03-01" }),
      makeApplication({ id: "a-rejected", title: "Delta University", status: "Rejected", due: "2027-02-01", decision: "2027-04-01" }),
      { id: "a-nostatus", title: "Epsilon University", due: "2026-12-20" },
    ],
    tasks: [
      makeTask({ id: "t-open", title: "Open task", application: "a-preparing", due: "2026-12-27", status: "To do" }),
      makeTask({ id: "t-progress", title: "Doing task", due: "2027-01-01", status: "In progress" }),
      makeTask({ id: "t-done", title: "Finished task", application: "a-preparing", due: "2026-12-01", status: "Done" }),
    ],
    documents: [
      makeDocument({ id: "d-open", title: "SOP", application: "a-preparing", due: "2027-01-05", status: "Draft" }),
      makeDocument({ id: "d-done", title: "Transcript", application: "a-preparing", due: "2026-12-01", status: "Submitted" }),
    ],
    scholarships: [
      makeScholarship({ id: "s-open", title: "DAAD", application: "a-preparing", due: "2027-02-15", status: "Researching" }),
      makeScholarship({ id: "s-applied", title: "Erasmus", application: "a-preparing", due: "2026-12-01", status: "Applied" }),
      makeScholarship({ id: "s-awarded", title: "Merit", due: "2026-12-01", status: "Awarded" }),
      makeScholarship({ id: "s-rejected", title: "Other", due: "2026-12-01", status: "Not awarded" }),
    ],
    expenses: [
      makeExpense({ id: "e-planned", title: "SEVIS fee", application: "a-preparing", due: "2027-01-20", status: "Planned", amount: "350", currency: "USD" }),
      makeExpense({ id: "e-paid", title: "Application fee", application: "a-submitted", due: "2026-11-01", status: "Paid", amount: "75", currency: "USD" }),
      makeExpense({ id: "e-waived", title: "Waived fee", due: "2026-11-01", status: "Waived", amount: "50", currency: "USD" }),
    ],
  });
}

describe("buildUpcoming", () => {
  it("collects open deadlines from every record type and excludes completed ones", () => {
    const items = buildUpcoming(workspaceWithDeadlines(), TODAY);
    expect(items.map((item) => item.id)).toEqual([
      "a-nostatus",
      "t-open",
      "t-progress",
      "d-open",
      "a-preparing",
      "e-planned",
      "s-open",
      "a-admitted:decision",
    ]);
    // Sorted by due date ascending.
    const dues = items.map((item) => item.due);
    expect([...dues].sort()).toEqual(dues);

    const preparingApp = items.find((item) => item.id === "a-preparing");
    expect(preparingApp).toMatchObject({
      key: "applications",
      title: "Alpha University",
      subtitle: "MS Computer Science",
      kind: "Application",
      state: "soon",
      days: 14,
    });
    const decision = items.find((item) => item.id === "a-admitted:decision");
    expect(decision).toMatchObject({ key: "applications", kind: "Decision / enrollment", state: "upcoming", days: 64 });

    // States
    expect(items.find((item) => item.id === "t-open")?.state).toBe("today");
    expect(items.find((item) => item.id === "a-nostatus")?.state).toBe("overdue");
    expect(items.find((item) => item.id === "e-planned")?.state).toBe("upcoming");

    // University names, with General fallback for dangling/absent links.
    expect(items.find((item) => item.id === "t-open")?.subtitle).toBe("Alpha University");
    expect(items.find((item) => item.id === "t-progress")?.subtitle).toBe("General");
    expect(items.find((item) => item.id === "s-open")?.subtitle).toBe("Alpha University");
    expect(items.find((item) => item.id === "s-open")?.kind).toBe("Scholarship");
    expect(items.find((item) => item.id === "d-open")?.kind).toBe("Document");
    expect(items.find((item) => item.id === "e-planned")?.kind).toBe("Planned expense");
    expect(items.find((item) => item.id === "e-paid")).toBeUndefined();
    expect(items.find((item) => item.id === "e-waived")).toBeUndefined();
    expect(items.find((item) => item.id === "a-submitted")).toBeUndefined();
    expect(items.find((item) => item.id === "a-rejected:decision")).toBeUndefined();
    expect(items.find((item) => item.id === "t-done")).toBeUndefined();
    expect(items.find((item) => item.id === "d-done")).toBeUndefined();
    expect(items.find((item) => item.id === "s-applied")).toBeUndefined();
  });

  it("returns an empty list for records without valid dates", () => {
    expect(buildUpcoming(makeWorkspace({ applications: [makeApplication()] }), TODAY)).toEqual([]);
  });
});

describe("money sums", () => {
  it("groups expenses by currency and status with rounding", () => {
    const workspace = makeWorkspace({
      expenses: [
        makeExpense({ id: "1", amount: "0.1", currency: "USD", status: "Paid" }),
        makeExpense({ id: "2", amount: "0.2", currency: "USD", status: "Paid" }),
        makeExpense({ id: "3", amount: "100", currency: "USD", status: "Paid" }),
        makeExpense({ id: "4", amount: "50.5", currency: "EUR", status: "Paid" }),
        makeExpense({ id: "5", amount: "20", currency: "USD", status: "Planned" }),
        makeExpense({ id: "6", amount: "0", currency: "USD", status: "Paid" }),
        makeExpense({ id: "7", amount: "", currency: "USD", status: "Planned" }),
        makeExpense({ id: "8", amount: "30", currency: "USD", status: "Waived" }),
        makeExpense({ id: "9", amount: "10", currency: "GBP", status: "Planned" }),
        makeExpense({ id: "10", amount: "15", currency: "AUD", status: "Paid" }),
      ],
    });
    const result = sumExpenses(workspace);
    expect(result.paid).toEqual([
      { currency: "USD", amount: 100.3 },
      { currency: "EUR", amount: 50.5 },
      { currency: "AUD", amount: 15 },
    ]);
    expect(result.planned).toEqual([
      { currency: "USD", amount: 20 },
      { currency: "GBP", amount: 10 },
    ]);
    expect(result.waivedCount).toBe(1);
  });

  it("separates awarded scholarships from in-progress ones", () => {
    const workspace = makeWorkspace({
      scholarships: [
        makeScholarship({ id: "1", amount: "5000", currency: "USD", status: "Awarded" }),
        makeScholarship({ id: "2", amount: "2500.25", currency: "USD", status: "Awarded" }),
        makeScholarship({ id: "3", amount: "1000", currency: "EUR", status: "Applied" }),
        makeScholarship({ id: "4", amount: "300", currency: "USD", status: "Preparing" }),
        makeScholarship({ id: "5", amount: "400", currency: "USD", status: "Researching" }),
        makeScholarship({ id: "6", amount: "9999", currency: "USD", status: "Not awarded" }),
      ],
    });
    const result = sumScholarships(workspace);
    expect(result.awarded).toEqual([{ currency: "USD", amount: 7500.25 }]);
    expect(result.applied).toEqual([
      { currency: "USD", amount: 700 },
      { currency: "EUR", amount: 1000 },
    ]);
  });
});

describe("buildDashboard", () => {
  it("computes pipeline, tasks, deadlines, money and document metrics", () => {
    const base = workspaceWithDeadlines();
    const workspace = {
      ...base,
      documents: [
        ...base.documents,
        makeDocumentWithFile({ id: "d-uploaded", title: "CV", status: "Ready" }),
        makeDocumentWithFile({ id: "d-uploaded-2", title: "LOR", status: "Needed", fileId: "44444444-4444-4444-8444-444444444444" }),
      ],
      tasks: [...base.tasks, makeTask({ id: "t-done-2", status: "Done" })],
    };
    const stats = buildDashboard(workspace, TODAY);
    expect(stats.applicationTotal).toBe(5);
    expect(stats.byStatus["Preparing"]).toBe(1);
    expect(stats.byStatus["Shortlisted"]).toBe(1); // record with empty status falls back to Shortlisted
    expect(stats.byStatus["Submitted"]).toBe(1);
    expect(stats.byStatus["Admitted"]).toBe(1);
    expect(stats.byStatus["Rejected"]).toBe(1);
    expect(stats.byStatus["Enrolled"]).toBe(0);
    expect(stats.submittedOrBeyond).toBe(3);
    expect(stats.activeApplications).toBe(2);
    expect(stats.pipeline).toEqual([
      { status: "Shortlisted", count: 1, percent: 20 },
      { status: "Preparing", count: 1, percent: 20 },
      { status: "Submitted", count: 1, percent: 20 },
      { status: "Admitted", count: 1, percent: 20 },
      { status: "Rejected", count: 1, percent: 20 },
    ]);
    expect(stats.taskTotal).toBe(4);
    expect(stats.taskCompleted).toBe(2);
    expect(stats.taskProgress).toBe(50);
    expect(stats.openDeadlines).toBe(8);
    expect(stats.overdue).toBe(1);
    expect(stats.dueSoon).toBe(4);
    expect(stats.paidTotals).toEqual([{ currency: "USD", amount: 75 }]);
    expect(stats.plannedTotals).toEqual([{ currency: "USD", amount: 350 }]);
    expect(stats.awardedScholarships).toEqual([{ currency: "USD", amount: 5000 }]);
    expect(stats.documentsTotal).toBe(4);
    expect(stats.documentsUploaded).toBe(2);
    expect(stats.documentsPending).toBe(2);
  });

  it("handles an empty workspace without dividing by zero", () => {
    const stats = buildDashboard(makeWorkspace(), TODAY);
    expect(stats.applicationTotal).toBe(0);
    expect(stats.pipeline).toEqual([]);
    expect(stats.taskProgress).toBe(0);
    expect(stats.openDeadlines).toBe(0);
    expect(stats.activeApplications).toBe(0);
    expect(stats.documentsTotal).toBe(0);
  });
});

describe("sortRecords and filterRecords", () => {
  const records = [
    makeApplication({ id: "1", title: "charlie", status: "Preparing", due: "2027-02-01", country: "Canada", program: "MBA" }),
    makeApplication({ id: "2", title: "Alpha", status: "Submitted", due: "2027-01-01", country: "USA" }),
    makeApplication({ id: "3", title: "bravo", status: "Admitted", decision: "2026-12-25", country: "Germany" }),
    makeApplication({ id: "4", title: "Delta", status: "Preparing", country: "USA" }),
  ];

  it("sorts by title, status and deadline with stable tie-breakers", () => {
    expect(sortRecords("applications", records, "title-asc").map((r) => r.id)).toEqual(["2", "3", "1", "4"]);
    expect(sortRecords("applications", records, "title-desc").map((r) => r.id)).toEqual(["4", "1", "3", "2"]);
    expect(sortRecords("applications", records, "status-asc").map((r) => r.id)).toEqual(["3", "1", "4", "2"]);
    // Deadline sort uses decision date when due is missing; undated records go last.
    expect(sortRecords("applications", records, "due-asc").map((r) => r.id)).toEqual(["3", "2", "1", "4"]);
    expect(sortRecords("applications", records, "due-desc").map((r) => r.id)).toEqual(["1", "2", "3", "4"]);
    expect(sortRecords("applications", records, "default").map((r) => r.id)).toEqual(["3", "2", "1", "4"]);
    // Input array is not mutated.
    expect(records.map((r) => r.id)).toEqual(["1", "2", "3", "4"]);
    expect(sortRecords("notes", [makeNote({ id: "b", title: "Beta" }), makeNote({ id: "a", title: "Alpha" })], "default").map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("filters by status and free-text query across fields including university names", () => {
    const appsById = new Map(records.map((app) => [app.id, { title: app.title }]));
    expect(filterRecords("applications", records, { query: "", status: "Preparing", sort: "title-asc" }, appsById).map((r) => r.id)).toEqual(["1", "4"]);
    expect(filterRecords("applications", records, { query: "usa", status: "All", sort: "title-asc" }, appsById).map((r) => r.id)).toEqual(["2", "4"]);
    expect(filterRecords("applications", records, { query: "MBA", status: "All", sort: "default" }, appsById).map((r) => r.id)).toEqual(["1"]);
    expect(filterRecords("applications", records, { query: "  ALPHA ", status: "All", sort: "default" }, appsById).map((r) => r.id)).toEqual(["2"]);
    expect(filterRecords("applications", records, { query: "nothing-matches", status: "All", sort: "default" }, appsById)).toEqual([]);

    const tasks = [
      makeTask({ id: "t1", title: "Ask professor", application: "1", details: "Algorithms lab" }),
      makeTask({ id: "t2", title: "Pay fee", application: "2" }),
    ];
    // Query matches the linked university name as well as record fields.
    expect(filterRecords("tasks", tasks, { query: "charlie", status: "All", sort: "default" }, appsById).map((r) => r.id)).toEqual(["t1"]);
    expect(filterRecords("tasks", tasks, { query: "algorithms", status: "All", sort: "default" }, appsById).map((r) => r.id)).toEqual(["t1"]);
    expect(filterRecords("tasks", tasks, { query: "", status: "To do", sort: "title-asc" }, appsById).map((r) => r.id)).toEqual(["t1", "t2"]);
    expect(filterRecords("tasks", tasks, { query: "", status: "Done", sort: "default" }, appsById)).toEqual([]);
  });

  it("exposes field and count helpers", () => {
    expect(getField({ title: "X", count: 3 }, "title")).toBe("X");
    expect(getField({ count: 3 }, "title")).toBe("");
    const appsById = new Map([["app-1", { title: "University One" }]]);
    expect(getUniversityName(appsById, "app-1")).toBe("University One");
    expect(getUniversityName(appsById, undefined)).toBe("General");
    expect(getUniversityName(appsById, "unknown")).toBe("General");
    expect(totalCount(makeWorkspace({ tasks: [makeTask()], notes: [makeNote()], applications: [makeApplication()] }))).toBe(3);
  });
});
