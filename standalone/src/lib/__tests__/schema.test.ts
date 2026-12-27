import { describe, expect, it } from "vitest";
import { normalizeWorkspace, validateWorkspace, WorkspaceValidationError } from "../schema";
import {
  makeApplication,
  makeDocument,
  makeDocumentWithFile,
  makeNote,
  makeProfile,
  makeTask,
  makeWorkspace,
  VALID_FILE_ID,
} from "../../test/factories";
import { WORKSPACE_LIMITS } from "../types";

describe("validateWorkspace", () => {
  it("accepts a complete, internally consistent workspace", () => {
    const workspace = makeWorkspace({
      applications: [makeApplication({ due: "2027-01-15", fee: "75", minGpa: "8.2", minIelts: "6.5" })],
      tasks: [makeTask({ application: "app-1", due: "2026-12-01" })],
      notes: [makeNote({ application: "app-1", details: "Ask for a fee waiver." })],
      documents: [makeDocumentWithFile({ application: "app-1" })],
      profile: makeProfile({ name: "Alex", gpa: "8.4", gpaScale: "10", ielts: "7" }),
    });
    expect(validateWorkspace(workspace)).toEqual(workspace);
  });

  it("rejects missing names and empty titles", () => {
    expect(() =>
      validateWorkspace(makeWorkspace({ applications: [{ id: "app-1", title: "   " }] }))
    ).toThrowError(WorkspaceValidationError);
    try {
      validateWorkspace(makeWorkspace({ applications: [{ id: "app-1", title: "" }] }));
    } catch (error) {
      expect((error as WorkspaceValidationError).issues[0]?.path).toBe("applications[0].title");
    }
  });

  it("rejects unsupported statuses, currencies and categories", () => {
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        applications: [makeApplication({ status: "Maybe" as never })],
      })
    ).toThrow(/status/);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        applications: [makeApplication({ currency: "XYZ" as never })],
      })
    ).toThrow(/currency/);
  });

  it("rejects negative, infinite or malformed money amounts", () => {
    for (const amount of ["-1", "NaN", "Infinity", "1e30", "12,000", "abc"]) {
      expect(() =>
        validateWorkspace({
          ...makeWorkspace(),
          expenses: [
            {
              id: "expense-1",
              title: "Fee",
              amount,
              currency: "USD",
              status: "Paid",
            },
          ],
        })
      ).toThrow(/amount/i);
    }
    const zero = makeWorkspace({
      expenses: [{ id: "expense-1", title: "Fee waiver", amount: "0", currency: "USD", status: "Waived" }],
    });
    expect(zero.expenses[0]?.amount).toBe("0");
  });

  it("validates dates, rejecting impossible calendar days", () => {
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        applications: [makeApplication({ due: "2027-02-30" })],
      })
    ).toThrow(/date/i);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        applications: [makeApplication({ verified: "15/01/2027" })],
      })
    ).toThrow(/date/i);
    const leap = makeWorkspace({ applications: [makeApplication({ due: "2028-02-29" })] });
    expect(leap.applications[0]?.due).toBe("2028-02-29");
  });

  it("enforces GPA and IELTS/TOEFL/Duolingo ranges", () => {
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        applications: [makeApplication({ minGpa: "4.5", gpaScale: "4" })],
      })
    ).toThrow(/4\.0/);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        applications: [makeApplication({ minGpa: "11", gpaScale: "10" })],
      })
    ).toThrow(/Minimum GPA/);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        applications: [makeApplication({ minIelts: "9.5" })],
      })
    ).toThrow(/IELTS/);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        applications: [makeApplication({ minToefl: "121" })],
      })
    ).toThrow(/TOEFL/);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        applications: [makeApplication({ minDuolingo: "-1" })],
      })
    ).toThrow(/Duolingo/);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        profile: makeProfile({ gpa: "4.2", gpaScale: "4" }),
      })
    ).toThrow(/CGPA/);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        profile: makeProfile({ ieltsWriting: "10" }),
      })
    ).toThrow(/IELTS Writing/);
  });

  it("rejects unsafe source URLs and unusual protocols", () => {
    for (const source of ["javascript:alert(1)", "ftp://example.edu", "https://user:pass@example.edu", "not a url"]) {
      expect(() =>
        validateWorkspace({
          ...makeWorkspace(),
          applications: [makeApplication({ source })],
        })
      ).toThrow(/URL/i);
    }
    const ok = makeWorkspace({
      applications: [makeApplication({ source: "https://example.edu/admissions/requirements" })],
    });
    expect(ok.applications[0]?.source).toMatch(/^https:/);
  });

  it("requires university references to existing applications", () => {
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        tasks: [makeTask({ application: "missing-app" })],
      })
    ).toThrow(/university that does not exist/);
  });

  it("rejects duplicate record ids within a collection", () => {
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        tasks: [makeTask({ id: "dup" }), makeTask({ id: "dup", title: "Second" })],
      })
    ).toThrow(/Duplicate record id/);
  });

  it("requires complete document attachment metadata and rejects duplicate file refs", () => {
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        documents: [{ ...makeDocument(), fileId: VALID_FILE_ID, fileName: "transcript.pdf" }],
      })
    ).toThrow(/incomplete/);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        documents: [
          makeDocumentWithFile({ id: "doc-1" }),
          makeDocumentWithFile({ id: "doc-2", title: "Second" }),
        ],
      })
    ).toThrow(/Duplicate document reference/);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        documents: [makeDocumentWithFile({ fileId: "not-a-uuid" })],
      })
    ).toThrow(/document reference/i);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        documents: [makeDocumentWithFile({ fileName: "../secret.pdf" })],
      })
    ).toThrow(/file name/i);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        documents: [makeDocumentWithFile({ fileSize: "20000000" })],
      })
    ).toThrow(/file size/i);
  });

  it("rejects workspace-enforced record limits and oversized workspaces", () => {
    const tasks = Array.from({ length: 1501 }, (_, index) => makeTask({ id: `task-${index}` }));
    expect(() => validateWorkspace({ ...makeWorkspace(), tasks })).toThrow(/Too many tasks/);

    const big = "x".repeat(WORKSPACE_LIMITS.maxFieldLength);
    const applications = Array.from({ length: 80 }, (_, index) =>
      makeApplication({ id: `app-${index}`, title: `University ${index}`, details: big })
    );
    expect(() => validateWorkspace({ ...makeWorkspace(), applications })).toThrow(/too large/i);
  });

  it("rejects unknown fields to keep stored rows clean", () => {
    expect(() =>
      validateWorkspace({ ...makeWorkspace(), unexpected: "value" })
    ).toThrow(WorkspaceValidationError);
    expect(() =>
      validateWorkspace({
        ...makeWorkspace(),
        tasks: [{ ...makeTask(), priority: "high" }],
      })
    ).toThrow(/Unrecognized key|unrecognized/i);
  });
});

describe("normalizeWorkspace (legacy data)", () => {
  it("repairs recoverable legacy issues instead of throwing", () => {
    const legacy = {
      applications: [
        {
          id: "legacy-app",
          title: "Legacy University",
          fee: 75,
          minEnglish: "6.5",
          status: "Preparing",
          unknownField: "ignored",
        },
      ],
      tasks: [{ id: "legacy-task", title: "Send transcript", application: "missing-app" }],
      expenses: [],
      scholarships: [],
      documents: [
        { id: "legacy-doc", title: "SOP", fileId: VALID_FILE_ID, fileName: "sop.pdf" },
        { id: "legacy-doc", title: "Duplicate id", status: "Draft" },
      ],
      notes: [],
      profile: { name: "Alex", gpa: 8.3, gpaScale: "10", extra: "dropped" },
    };
    const normalized = normalizeWorkspace(legacy);
    expect(normalized.applications[0]?.fee).toBe("75");
    expect(normalized.applications[0]?.minIelts).toBe("6.5");
    expect(normalized.applications[0]).not.toHaveProperty("unknownField");
    // Dangling university references are cleared.
    expect(normalized.tasks[0]?.application).toBeUndefined();
    // Incomplete file metadata is removed rather than keeping broken refs.
    expect(normalized.documents[0]?.fileId).toBeUndefined();
    // Duplicate IDs are repaired with fresh unique ids.
    expect(normalized.documents).toHaveLength(2);
    expect(normalized.documents[0]?.id).not.toBe(normalized.documents[1]?.id);
    expect(normalized.profile.gpa).toBe("8.3");
    expect(normalized.profile).not.toHaveProperty("extra");
    expect(validateWorkspace(normalized)).toEqual(normalized);
  });

  it("drops an out-of-range GPA on a 4.0 scale", () => {
    const normalized = normalizeWorkspace({
      applications: [],
      tasks: [],
      expenses: [],
      scholarships: [],
      documents: [],
      notes: [],
      profile: { gpa: "8.1", gpaScale: "4" },
    });
    expect(normalized.profile.gpa).toBeUndefined();
    expect(normalized.profile.gpaScale).toBe("4");
  });

  it("rejects non-object workspaces and non-array collections", () => {
    expect(() => normalizeWorkspace(null)).toThrow(WorkspaceValidationError);
    expect(() => normalizeWorkspace({ applications: "nope" })).toThrow(WorkspaceValidationError);
    expect(() => normalizeWorkspace({ applications: [], profile: [] })).toThrow(WorkspaceValidationError);
  });
});
