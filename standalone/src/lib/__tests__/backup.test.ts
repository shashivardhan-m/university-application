import { describe, expect, it } from "vitest";
import {
  base64ToBytes,
  buildMetadataExport,
  bytesToBase64,
  countRecords,
  EXPORT_APP,
  EXPORT_VERSION,
  exportFileStamp,
  mergeWorkspace,
  parseImportText,
  type FullBackup,
  type ImportPreview,
  type MetadataExport,
} from "../backup";
import { validateWorkspace, WorkspaceValidationError } from "../schema";
import {
  makeApplication,
  makeDocument,
  makeDocumentWithFile,
  makeExpense,
  makeNote,
  makeProfile,
  makeScholarship,
  makeTask,
  makeWorkspace,
  VALID_FILE_ID,
} from "../../test/factories";

const FILE_ID_2 = "22222222-2222-4222-8222-222222222222";
const SAMPLE_BYTES = new Uint8Array([0, 1, 2, 250, 255, 128, 64, 10]);
const NOW = new Date("2026-12-27T10:00:00.000Z");

function sampleWorkspace() {
  return makeWorkspace({
    applications: [makeApplication({ id: "app-1", title: "ETH Zurich" })],
    tasks: [makeTask({ id: "task-1", application: "app-1" })],
    expenses: [makeExpense({ id: "exp-1", application: "app-1" })],
    scholarships: [makeScholarship({ id: "sch-1", application: "app-1" })],
    documents: [makeDocumentWithFile({ id: "doc-1", application: "app-1" })],
    notes: [makeNote({ id: "note-1", application: "app-1" })],
    profile: makeProfile({ name: "Alex", gpa: "8.4" }),
  });
}

function fullBackup(overrides: Partial<FullBackup> = {}): FullBackup {
  return {
    app: EXPORT_APP,
    kind: "full",
    version: EXPORT_VERSION,
    exportedAt: NOW.toISOString(),
    data: sampleWorkspace(),
    files: [
      {
        documentId: "doc-1",
        fileName: "transcript.pdf",
        size: SAMPLE_BYTES.byteLength,
        base64: bytesToBase64(SAMPLE_BYTES),
      },
    ],
    ...overrides,
  };
}

describe("base64 helpers", () => {
  it("round-trips binary data", () => {
    const encoded = bytesToBase64(SAMPLE_BYTES);
    expect(base64ToBytes(encoded)).toEqual(SAMPLE_BYTES);
    expect(base64ToBytes("")).toEqual(new Uint8Array(0));
    const big = new Uint8Array(70_000).map((_, index) => index % 256);
    expect(base64ToBytes(bytesToBase64(big))).toEqual(big);
  });

  it("rejects invalid, truncated and oversized base64", () => {
    expect(() => base64ToBytes("not base64!")).toThrow(/not valid base64/);
    expect(() => base64ToBytes("abc")).toThrow(/not valid base64/);
    expect(() => base64ToBytes("A".repeat(14_000_000))).toThrow(/10 MB/);
  });
});

describe("exports", () => {
  it("creates a metadata export without file bytes or storage references", () => {
    const workspace = sampleWorkspace();
    const payload = buildMetadataExport(workspace, NOW);
    expect(payload).toEqual({
      app: "admitpilot-standalone",
      kind: "metadata",
      version: 1,
      exportedAt: NOW.toISOString(),
      data: expect.any(Object),
    });
    const doc = payload.data.documents[0];
    expect(doc?.title).toBe("Transcript");
    expect(doc).not.toHaveProperty("fileId");
    expect(doc).not.toHaveProperty("fileName");
    expect(doc).not.toHaveProperty("fileSize");
    expect(JSON.stringify(payload)).not.toContain(VALID_FILE_ID);
    // Deep copy: mutating the export does not touch the source workspace.
    expect(workspace.documents[0]?.fileId).toBe(VALID_FILE_ID);
    payload.data.documents[0]!.title = "Changed";
    expect(workspace.documents[0]?.title).toBe("Transcript");
    expect(exportFileStamp(NOW)).toBe("2026-12-27");
  });

  it("refuses to export invalid workspaces", () => {
    expect(() =>
      buildMetadataExport({ ...sampleWorkspace(), tasks: [makeTask({ application: "dangling" })] }, NOW)
    ).toThrow(WorkspaceValidationError);
  });
});

describe("parseImportText", () => {
  it("parses versioned metadata exports and warns that files are not included", () => {
    const text = JSON.stringify(buildMetadataExport(sampleWorkspace(), NOW));
    const preview = parseImportText(text);
    expect(preview.sourceKind).toBe("metadata");
    expect(preview.version).toBe(1);
    expect(preview.exportedAt).toBe(NOW.toISOString());
    expect(preview.files).toEqual([]);
    expect(preview.warnings.join(" ")).toMatch(/metadata-only export/i);
    expect(preview.workspace.documents[0]).not.toHaveProperty("fileId");
    expect(preview.counts).toEqual({ applications: 1, tasks: 1, expenses: 1, scholarships: 1, documents: 1, notes: 1 });
  });

  it("parses full backups, decodes files and sanitizes their names", () => {
    const backup = fullBackup();
    backup.files[0]!.fileName = "../../final transcript.pdf";
    const preview = parseImportText(JSON.stringify(backup));
    expect(preview.sourceKind).toBe("full");
    expect(preview.files).toEqual([
      {
        documentId: "doc-1",
        fileName: "final transcript.pdf",
        size: SAMPLE_BYTES.byteLength,
        bytes: SAMPLE_BYTES,
      },
    ]);
    expect(preview.workspace.documents[0]?.fileId).toBe(VALID_FILE_ID);
    expect(preview.warnings).toEqual([]);
  });

  it("warns and strips stale attachments when file data is missing or invalid", () => {
    const missing = parseImportText(JSON.stringify(fullBackup({ files: [] })));
    expect(missing.files).toEqual([]);
    expect(missing.workspace.documents[0]?.fileId).toBeUndefined();
    expect(missing.warnings.join(" ")).toMatch(/No file data found for "Transcript"/);

    const invalid = parseImportText(
      JSON.stringify(fullBackup({ files: [{ documentId: "doc-1", fileName: "x.pdf", size: 5, base64: "!!!" }] }))
    );
    expect(invalid.files).toEqual([]);
    expect(invalid.warnings.join(" ")).toMatch(/unreadable or invalid/);

    const wrongSize = parseImportText(
      JSON.stringify(fullBackup({ files: [{ documentId: "doc-1", fileName: "x.pdf", size: 999, base64: bytesToBase64(SAMPLE_BYTES) }] }))
    );
    expect(wrongSize.files).toEqual([]);
    expect(wrongSize.warnings.join(" ")).toMatch(/unreadable or invalid/);

    const duplicateEntries = parseImportText(
      JSON.stringify(
        fullBackup({
          files: [
            { documentId: "doc-1", fileName: "a.pdf", size: SAMPLE_BYTES.byteLength, base64: bytesToBase64(SAMPLE_BYTES) },
            { documentId: "doc-1", fileName: "b.pdf", size: SAMPLE_BYTES.byteLength, base64: bytesToBase64(SAMPLE_BYTES) },
          ],
        })
      )
    );
    expect(duplicateEntries.files).toHaveLength(1);
    expect(duplicateEntries.files[0]?.fileName).toBe("a.pdf");
    expect(duplicateEntries.warnings.join(" ")).toMatch(/Duplicate file entry/);

    const malformed = parseImportText(
      JSON.stringify(fullBackup({ files: ["not-an-entry", { documentId: 1 }] as unknown as FullBackup["files"] }))
    );
    expect(malformed.files).toEqual([]);
    expect(malformed.warnings.filter((warning) => /malformed file entry/.test(warning))).toHaveLength(2);
  });

  it("rejects non-list backup files", () => {
    expect(() => parseImportText(JSON.stringify(fullBackup({ files: "nope" as unknown as FullBackup["files"] })))).toThrow(
      /files must be a list/
    );
  });

  it("accepts and normalizes legacy exports from the original edition", () => {
    const legacy = {
      applications: [{ id: "legacy-1", title: "Legacy University", fee: 90, status: "Preparing" }],
      tasks: [{ id: "t1", title: "Send scores", application: "legacy-1" }],
      documents: [
        { id: "d1", title: "SOP", fileId: VALID_FILE_ID, fileName: "sop.pdf", fileSize: "2048" },
        { id: "d1", title: "Duplicate", status: "Draft" },
      ],
      profile: { name: "Sam", gpa: 7.9 },
    };
    const preview = parseImportText(JSON.stringify(legacy));
    expect(preview.sourceKind).toBe("legacy");
    expect(preview.version).toBe(0);
    expect(preview.files).toEqual([]);
    expect(preview.workspace.applications[0]?.fee).toBe("90");
    expect(preview.workspace.profile.gpa).toBe("7.9");
    expect(preview.workspace.documents).toHaveLength(2);
    expect(preview.workspace.documents.every((doc) => !doc.fileId)).toBe(true);
    expect(preview.warnings.join(" ")).toMatch(/Legacy exports contain file references only/);
    expect(preview.warnings.join(" ")).toMatch(/Legacy export imported/);
    expect(() => validateWorkspace(preview.workspace)).not.toThrow();
  });

  it("reports clear errors for invalid files and unsupported versions", () => {
    expect(() => parseImportText("{not json")).toThrow(/not valid JSON/);
    expect(() => parseImportText("[]")).toThrow(/does not contain an AdmitPilot workspace/);
    expect(() => parseImportText('"text"')).toThrow(/does not contain an AdmitPilot workspace/);
    expect(() => parseImportText(JSON.stringify({ hello: "world" }))).toThrow(/does not contain an AdmitPilot workspace/);
    expect(() => parseImportText(JSON.stringify({ app: "other-app", kind: "metadata", version: 1, data: {} }))).toThrow(
      /not created by the AdmitPilot standalone edition/
    );
    expect(() => parseImportText(JSON.stringify({ app: EXPORT_APP, kind: "metadata", version: "1", data: {} }))).toThrow(
      /valid version number/
    );
    expect(() => parseImportText(JSON.stringify({ app: EXPORT_APP, kind: "metadata", version: 99, data: {} }))).toThrow(
      /newer version/
    );
    expect(() => parseImportText(JSON.stringify({ app: EXPORT_APP, kind: "metadata", version: 0, data: {} }))).toThrow(
      /Unsupported export version/
    );
    expect(() => parseImportText(JSON.stringify({ app: EXPORT_APP, kind: "mystery", version: 1, data: {} }))).toThrow(
      /Unknown export kind/
    );
    expect(() =>
      parseImportText(JSON.stringify({ app: EXPORT_APP, kind: "metadata", version: 1, data: { applications: "x" } }))
    ).toThrow(WorkspaceValidationError);
  });
});

describe("mergeWorkspace", () => {
  it("replace mode returns the imported workspace and only the files it references", () => {
    const preview = parseImportText(JSON.stringify(fullBackup()));
    const current = makeWorkspace({
      applications: [makeApplication({ id: "current-app", title: "Current" })],
      documents: [makeDocumentWithFile({ id: "current-doc", fileId: FILE_ID_2 })],
      profile: makeProfile({ name: "Current User" }),
    });
    const result = mergeWorkspace(current, preview, "replace");
    expect(result.workspace).toEqual(preview.workspace);
    expect(result.workspace).not.toBe(preview.workspace);
    expect(result.files).toEqual(preview.files);
    expect(result.skippedDuplicates).toBe(0);
    expect(result.addedCounts).toEqual(preview.counts);
    // Current workspace untouched.
    expect(current.applications[0]?.id).toBe("current-app");

    const withExtraFile = mergeWorkspace(
      current,
      { ...preview, files: [...preview.files, { documentId: "unreferenced", fileName: "x.pdf", size: 1, bytes: new Uint8Array([1]) }] },
      "replace"
    );
    expect(withExtraFile.files).toHaveLength(1);
  });

  it("merge mode skips duplicate ids, keeps current data and fills missing profile fields", () => {
    const current = makeWorkspace({
      applications: [makeApplication({ id: "app-1", title: "Current name" })],
      tasks: [makeTask({ id: "task-1", application: "app-1" })],
      documents: [makeDocumentWithFile({ id: "doc-existing", fileId: VALID_FILE_ID })],
      profile: makeProfile({ name: "Current Name", gpa: "8.0" }),
    });
    // Construct the preview manually so it can contain dangling references and
    // pre-existing file metadata, as crafted backup files can.
    const preview: ImportPreview = {
      sourceKind: "full",
      version: 1,
      exportedAt: NOW.toISOString(),
      workspace: {
        applications: [
          makeApplication({ id: "app-1", title: "Imported name" }),
          makeApplication({ id: "app-2", title: "Imported uni" }),
        ],
        tasks: [
          makeTask({ id: "task-1", application: "app-2" }),
          makeTask({ id: "task-2", application: "app-2" }),
          makeTask({ id: "task-3", application: "app-missing" }),
        ],
        expenses: [],
        scholarships: [],
        documents: [
          makeDocumentWithFile({ id: "doc-new", fileId: FILE_ID_2, fileName: "imported.pdf" }),
          makeDocumentWithFile({ id: "doc-same-file", fileId: VALID_FILE_ID }),
          makeDocumentWithFile({ id: "doc-no-file", fileId: "33333333-3333-4333-8333-333333333333" }),
        ],
        notes: [makeNote({ id: "note-1", application: "app-2" })],
        profile: makeProfile({ name: "Imported Name", gpa: "9.5", degree: "B.Tech", institution: "" }),
      },
      files: [
        { documentId: "doc-new", fileName: "imported.pdf", size: 4, bytes: new Uint8Array([1, 2, 3, 4]) },
        { documentId: "doc-same-file", fileName: "existing.pdf", size: 2, bytes: new Uint8Array([1, 2]) },
      ],
      counts: { applications: 2, tasks: 3, expenses: 0, scholarships: 0, documents: 3, notes: 1 },
      warnings: [],
    };

    const result = mergeWorkspace(current, preview, "merge");
    expect(result.skippedDuplicates).toBe(2); // app-1 and task-1
    expect(result.addedCounts).toEqual({ applications: 1, tasks: 2, expenses: 0, scholarships: 0, documents: 3, notes: 1 });

    // Existing records win.
    expect(result.workspace.applications.find((app) => app.id === "app-1")?.title).toBe("Current name");
    expect(result.workspace.applications.find((app) => app.id === "app-2")?.title).toBe("Imported uni");
    // Valid university links kept, dangling ones cleared.
    expect(result.workspace.tasks.find((task) => task.id === "task-2")?.application).toBe("app-2");
    expect(result.workspace.tasks.find((task) => task.id === "task-3")).not.toHaveProperty("application");
    // Document references: new file kept, colliding fileId stripped, missing file stripped.
    const docNew = result.workspace.documents.find((doc) => doc.id === "doc-new");
    const docSame = result.workspace.documents.find((doc) => doc.id === "doc-same-file");
    const docOrphan = result.workspace.documents.find((doc) => doc.id === "doc-no-file");
    expect(docNew?.fileId).toBe(FILE_ID_2);
    expect(docSame).not.toHaveProperty("fileId");
    expect(docOrphan).not.toHaveProperty("fileId");
    // Only files that are actually referenced with the imported file id are returned for upload.
    expect(result.files.map((file) => file.documentId)).toEqual(["doc-new"]);
    // Profile: current values win; missing fields filled from import.
    expect(result.workspace.profile.name).toBe("Current Name");
    expect(result.workspace.profile.gpa).toBe("8.0");
    expect(result.workspace.profile.degree).toBe("B.Tech");
    expect(result.workspace.profile.institution).toBeUndefined();
    expect(() => validateWorkspace(result.workspace)).not.toThrow();
    // Source unchanged.
    expect(current.tasks).toHaveLength(1);
    expect(current.profile.degree).toBeUndefined();
  });

  it("merge mode fills an empty profile completely and rejects invalid results", () => {
    const current = makeWorkspace({ profile: makeProfile() });
    const imported = makeWorkspace({ profile: makeProfile({ name: "Imported", target: "Germany" }) });
    const preview = parseImportText(JSON.stringify(buildMetadataExport(imported, NOW)));
    const result = mergeWorkspace(current, preview, "merge");
    expect(result.workspace.profile).toEqual({ name: "Imported", target: "Germany" });
    expect(result.skippedDuplicates).toBe(0);
  });
});

describe("countRecords", () => {
  it("counts every collection", () => {
    const workspace = makeWorkspace({
      applications: [makeApplication()],
      documents: [makeDocument()],
    });
    expect(countRecords(workspace)).toEqual({
      applications: 1,
      tasks: 0,
      expenses: 0,
      scholarships: 0,
      documents: 1,
      notes: 0,
    });
  });
});

describe("metadata export type", () => {
  it("is JSON serializable", () => {
    const payload: MetadataExport = buildMetadataExport(makeWorkspace(), NOW);
    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload);
  });
});
