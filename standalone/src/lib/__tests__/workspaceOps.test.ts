import { describe, expect, it } from "vitest";
import {
  buildCandidate,
  CHECKLIST_TITLES,
  collectFileIds,
  fieldErrorsFromIssues,
  makeEmptyDraft,
  missingChecklistTasks,
  orphanedFileIds,
  toDraftRow,
  withRecordDeleted,
  withRecordUpserted,
} from "../workspaceOps";
import { validateWorkspace } from "../schema";
import {
  makeApplication,
  makeDocumentWithFile,
  makeNote,
  makeTask,
  makeWorkspace,
  VALID_FILE_ID,
} from "../../test/factories";

describe("draft helpers", () => {
  it("builds empty drafts with sensible defaults", () => {
    const appDraft = makeEmptyDraft("applications");
    expect(appDraft.title).toBe("");
    expect(appDraft.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(appDraft.status).toBe("Shortlisted");
    expect(appDraft.currency).toBe("USD");
    expect(appDraft.gpaScale).toBe("10");

    const expenseDraft = makeEmptyDraft("expenses");
    expect(expenseDraft.status).toBe("Planned");
    expect(expenseDraft.currency).toBe("USD");

    const taskDraft = makeEmptyDraft("tasks");
    expect(taskDraft.status).toBe("To do");
  });

  it("converts stored records to string-only drafts", () => {
    const row = toDraftRow({ id: "app-1", title: "MIT", fee: "75", extra: 42, nested: { a: 1 } });
    expect(row).toEqual({ id: "app-1", title: "MIT", fee: "75" });
    const noId = toDraftRow({ title: "No id" });
    expect(noId.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("builds a validated candidate containing only supported fields", () => {
    const candidate = buildCandidate("tasks", {
      id: "task-1",
      title: "Ask for LOR",
      application: "app-1",
      status: "To do",
      due: "2027-01-10",
      injected: "drop me",
    });
    expect(candidate).toEqual({
      id: "task-1",
      title: "Ask for LOR",
      application: "app-1",
      status: "To do",
      due: "2027-01-10",
      details: "",
    });
    expect(candidate).not.toHaveProperty("injected");
  });

  it("preserves existing attachment metadata when editing a document", () => {
    const existing = makeDocumentWithFile({ fileId: VALID_FILE_ID });
    const candidate = buildCandidate(
      "documents",
      { id: existing.id, title: "Updated title", status: "Ready", category: "Transcript" },
      existing
    );
    expect(candidate.fileId).toBe(VALID_FILE_ID);
    expect(candidate.fileName).toBe("transcript.pdf");
    expect(candidate.fileSize).toBe("102400");
    // Without an existing attachment no file metadata is copied from the draft.
    const fresh = buildCandidate("documents", {
      id: "doc-new",
      title: "Fresh",
      status: "Draft",
      fileId: VALID_FILE_ID,
      fileName: "x.pdf",
      fileSize: "1",
    });
    expect(fresh.fileId).toBeUndefined();
  });
});

describe("workspace mutations", () => {
  it("upserts records by id without mutating the original workspace", () => {
    const workspace = makeWorkspace({ tasks: [makeTask({ id: "task-1", title: "Old" })] });
    const updated = withRecordUpserted(
      workspace,
      "tasks",
      { ...buildCandidate("tasks", { id: "task-1", title: "New", status: "Done" }) },
      "task-1"
    );
    expect(updated.tasks).toHaveLength(1);
    expect(updated.tasks[0]?.title).toBe("New");
    expect(updated.tasks[0]?.status).toBe("Done");
    expect(workspace.tasks[0]?.title).toBe("Old");

    const added = withRecordUpserted(updated, "tasks", buildCandidate("tasks", { id: "task-2", title: "Second" }));
    expect(added.tasks.map((task) => task.id)).toEqual(["task-1", "task-2"]);
    expect(validateWorkspace(added)).toEqual(added);
  });

  it("deleting a university clears links from related records and cleans up valid links", () => {
    const workspace = makeWorkspace({
      applications: [makeApplication({ id: "app-1" }), makeApplication({ id: "app-2", title: "Other" })],
      tasks: [makeTask({ id: "task-1", application: "app-1" }), makeTask({ id: "task-2", application: "app-2" })],
      expenses: [{ id: "e1", title: "Fee", application: "app-1", amount: "10", currency: "USD" }],
      scholarships: [{ id: "s1", title: "Scholarship", application: "app-1" }],
      documents: [makeDocumentWithFile({ id: "d1", application: "app-1" })],
      notes: [makeNote({ id: "n1", application: "app-1" }), makeNote({ id: "n2", title: "General" })],
    });
    const next = withRecordDeleted(workspace, "applications", "app-1");
    expect(next.applications.map((app) => app.id)).toEqual(["app-2"]);
    expect(next.tasks[0]?.application).toBeUndefined();
    expect(next.tasks[1]?.application).toBe("app-2");
    expect(next.expenses[0]).not.toHaveProperty("application");
    expect(next.scholarships[0]).not.toHaveProperty("application");
    expect(next.documents[0]).not.toHaveProperty("application");
    expect(next.notes[0]).not.toHaveProperty("application");
    expect(next.notes[1]).not.toHaveProperty("application");
    expect(validateWorkspace(next)).toEqual(next);
    // Original is untouched.
    expect(workspace.tasks[0]?.application).toBe("app-1");

    const withoutTask = withRecordDeleted(next, "tasks", "task-2");
    expect(withoutTask.tasks).toHaveLength(1);
    expect(withoutTask.tasks[0]?.id).toBe("task-1");
  });

  it("generates only missing checklist tasks linked to the university", () => {
    const workspace = makeWorkspace({
      applications: [makeApplication({ id: "app-1", due: "2027-01-15" })],
      tasks: [
        makeTask({ id: "t1", application: "app-1", title: "  verify eligibility " }),
        makeTask({ id: "t2", title: "Submit application" }),
      ],
    });
    const created = missingChecklistTasks(workspace, "app-1");
    expect(created.map((task) => task.title)).toEqual(CHECKLIST_TITLES.filter((title) => title !== "Verify eligibility"));
    for (const task of created) {
      expect(task.application).toBe("app-1");
      expect(task.status).toBe("To do");
      expect(task.due).toBe("2027-01-15");
      expect(task.id).toMatch(/^[0-9a-f-]{36}$/);
    }
    // Running again after saving produces nothing new.
    const complete = { ...workspace, tasks: [...workspace.tasks, ...created] };
    expect(missingChecklistTasks(complete, "app-1")).toEqual([]);
    expect(missingChecklistTasks(workspace, "missing")).toEqual([]);

    const noDueApp = makeWorkspace({ applications: [makeApplication({ id: "app-2" })] });
    expect(missingChecklistTasks(noDueApp, "app-2")[0]).not.toHaveProperty("due");
  });

  it("tracks attachment ids and orphaned files across workspace changes", () => {
    const first = makeWorkspace({
      documents: [
        makeDocumentWithFile({ id: "doc-1", fileId: "11111111-1111-4111-8111-111111111111" }),
        makeDocumentWithFile({ id: "doc-2", fileId: "22222222-2222-4222-8222-222222222222" }),
        { id: "doc-3", title: "No file" },
      ],
    });
    expect(collectFileIds(first)).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ]);
    const second = makeWorkspace({
      documents: [makeDocumentWithFile({ id: "doc-2", fileId: "22222222-2222-4222-8222-222222222222" })],
    });
    expect(orphanedFileIds(first, second)).toEqual(["11111111-1111-4111-8111-111111111111"]);
    expect(orphanedFileIds(second, first)).toEqual([]);
  });

  it("extracts per-field validation errors for the edited record only", () => {
    const issues = [
      { path: "applications[1].minGpa", message: "Minimum GPA must be between 0 and 10" },
      { path: "applications[1].minGpa", message: "duplicate should be ignored" },
      { path: "applications[1].due", message: "Enter a valid date (YYYY-MM-DD)" },
      { path: "applications[2].title", message: "Name is required" },
      { path: "tasks[1].title", message: "ignored" },
      { path: "", message: "ignored" },
    ];
    expect(fieldErrorsFromIssues(issues, "applications", 1)).toEqual({
      minGpa: "Minimum GPA must be between 0 and 10",
      due: "Enter a valid date (YYYY-MM-DD)",
    });
    expect(fieldErrorsFromIssues(issues, "applications", 5)).toEqual({});
  });
});
