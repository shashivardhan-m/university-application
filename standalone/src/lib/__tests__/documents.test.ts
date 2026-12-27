import { describe, expect, it } from "vitest";
import {
  assertUuid,
  DocumentError,
  documentStoragePath,
  fileExtension,
  sanitizeFileName,
  validateDocumentFile,
} from "../documents";

function fakeFile(name: string, size: number, type = "application/pdf"): Pick<File, "name" | "size" | "type"> {
  return { name, size, type };
}

describe("validateDocumentFile", () => {
  it("accepts supported document types up to 10 MB", () => {
    for (const file of [
      fakeFile("transcript.pdf", 1024, "application/pdf"),
      fakeFile("cv.docx", 2048, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
      fakeFile("notes.txt", 10, "text/plain"),
      fakeFile("scan.PNG", 50, "image/png"),
      fakeFile("photo.jpeg", 50, "image/jpeg"),
      fakeFile("essay.rtf", 50, "application/rtf"),
      fakeFile("statement.odt", 50, "application/vnd.oasis.opendocument.text"),
      fakeFile("letter.doc", 50, "application/msword"),
      fakeFile("photo.webp", 50, "image/webp"),
      fakeFile("unknown.pdf", 50, ""),
      fakeFile("10mb.pdf", 10_000_000, "application/pdf"),
    ]) {
      expect(validateDocumentFile(file)).toEqual({ ok: true, name: file.name, size: file.size });
    }
  });

  it("rejects empty, oversized and non-finite files", () => {
    expect(validateDocumentFile(fakeFile("empty.pdf", 0))).toEqual({ ok: false, error: "Choose a non-empty file." });
    expect(validateDocumentFile(fakeFile("nan.pdf", Number.NaN))).toMatchObject({ ok: false });
    expect(validateDocumentFile(fakeFile("big.pdf", 10_000_001))).toEqual({
      ok: false,
      error: "File is too large. The maximum size is 10 MB.",
    });
  });

  it("rejects unsupported extensions including active content", () => {
    for (const name of ["script.exe", "page.html", "vector.svg", "data.json", "noextension", "archive.zip"]) {
      expect(validateDocumentFile(fakeFile(name, 10, ""))).toMatchObject({ ok: false });
    }
  });

  it("rejects MIME types that do not match the allowlist", () => {
    expect(validateDocumentFile(fakeFile("hiding.pdf", 10, "text/html"))).toEqual({
      ok: false,
      error: "This file's content type is not a supported document format.",
    });
    expect(validateDocumentFile(fakeFile("x.pdf", 10, "image/svg+xml"))).toMatchObject({ ok: false });
    expect(validateDocumentFile(fakeFile("x.pdf", 10, "application/pdf; charset=binary")).ok).toBe(true);
  });

  it("sanitizes the returned name for path traversal and control characters", () => {
    expect(validateDocumentFile(fakeFile("../../secret/My Transcript.PDF", 10))).toEqual({
      ok: true,
      name: "My Transcript.PDF",
      size: 10,
    });
    expect(validateDocumentFile(fakeFile("bad\u0000name.pdf", 10))).toEqual({ ok: true, name: "badname.pdf", size: 10 });
  });
});

describe("sanitizeFileName and fileExtension", () => {
  it("strips paths, control characters, trailing dots/spaces and bounds length", () => {
    expect(sanitizeFileName("C:\\Users\\me\\cv.pdf")).toBe("cv.pdf");
    expect(sanitizeFileName("/etc/passwd")).toBe("passwd");
    expect(sanitizeFileName("report\u001f.pdf")).toBe("report.pdf");
    expect(sanitizeFileName("notes. . ")).toBe("notes");
    expect(sanitizeFileName("..")).toBe("document");
    expect(sanitizeFileName("")).toBe("document");
    const longName = `${"x".repeat(400)}.pdf`;
    const sanitized = sanitizeFileName(longName);
    expect(sanitized).toHaveLength(200);
    expect(sanitized.endsWith(".pdf")).toBe(true);
  });

  it("extracts lowercase extensions", () => {
    expect(fileExtension("Transcript.PDF")).toBe("pdf");
    expect(fileExtension("my.file.docx")).toBe("docx");
    expect(fileExtension("noext")).toBe("");
    expect(fileExtension("trailing.")).toBe("");
  });
});

describe("storage paths", () => {
  const uid = "0e6a1c2b-3d4e-4f50-8a6b-7c8d9e0f1a2b";
  const fileId = "11111111-2222-4333-8444-555555555555";

  it("builds <auth uid>/<file uuid> paths only from UUIDs", () => {
    expect(documentStoragePath(uid, fileId)).toBe(`${uid}/${fileId}`);
    expect(() => documentStoragePath("not-a-uuid", fileId)).toThrowError(DocumentError);
    expect(() => documentStoragePath(uid, "../escape")).toThrowError(DocumentError);
    expect(() => assertUuid("../../", "file identifier")).toThrow(/Invalid file identifier/);
  });
});
