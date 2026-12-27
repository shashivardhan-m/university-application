import { describe, expect, it } from "vitest";
import {
  daysBetween,
  daysUntil,
  deadlineLabel,
  deadlineState,
  formatDate,
  formatMoney,
  formatShortDay,
  initials,
  parseIsoDate,
  pluralize,
  roundMoney,
  safeExternalUrl,
  statusClass,
  toIsoDate,
  toNumber,
  todayIso,
} from "../format";

describe("date helpers", () => {
  it("formats and parses local ISO dates without timezone drift", () => {
    expect(toIsoDate(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
    expect(todayIso(new Date(2026, 11, 27, 0, 1))).toBe("2026-12-27");
    const parsed = parseIsoDate("2026-03-09");
    expect(parsed?.getFullYear()).toBe(2026);
    expect(parsed?.getMonth()).toBe(2);
    expect(parsed?.getDate()).toBe(9);
    expect(parseIsoDate("2026-02-30")).toBeNull();
    expect(parseIsoDate("")).toBeNull();
    expect(parseIsoDate(undefined)).toBeNull();
  });

  it("formats human dates and short day badges", () => {
    expect(formatDate("2027-01-15")).toBe("15 Jan 2027");
    expect(formatDate(undefined)).toBe("Not set");
    expect(formatDate("2027-13-40")).toBe("Invalid date");
    expect(formatShortDay("2027-01-05")).toEqual({ day: "05", month: "Jan" });
    expect(formatShortDay("nonsense")).toEqual({ day: "--", month: "---" });
  });

  it("computes day differences across months, years and leap days", () => {
    expect(daysBetween("2026-12-27", "2027-01-01")).toBe(5);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetween("2026-12-27", "2026-12-27")).toBe(0);
    expect(daysBetween("bad", "2026-12-27")).toBeNull();
    expect(daysUntil("2026-12-20", "2026-12-27")).toBe(-7);
    expect(daysUntil(undefined, "2026-12-27")).toBeNull();
  });

  it("classifies deadline urgency and labels", () => {
    const today = "2026-12-27";
    expect(deadlineState("2026-12-26", today)).toBe("overdue");
    expect(deadlineState("2026-12-27", today)).toBe("today");
    expect(deadlineState("2026-12-28", today)).toBe("soon");
    expect(deadlineState("2027-01-10", today)).toBe("soon");
    expect(deadlineState("2027-01-11", today)).toBe("upcoming");
    expect(deadlineState("", today)).toBe("none");

    expect(deadlineLabel("2026-12-25", today)).toBe("Overdue by 2 days");
    expect(deadlineLabel("2026-12-26", today)).toBe("Overdue by 1 day");
    expect(deadlineLabel("2026-12-27", today)).toBe("Due today");
    expect(deadlineLabel("2026-12-28", today)).toBe("Due tomorrow");
    expect(deadlineLabel("2027-01-03", today)).toBe("Due in 7 days");
    expect(deadlineLabel("2027-03-01", today)).toBe("Due 1 Mar 2027");
    expect(deadlineLabel(undefined, today)).toBe("Not set");
  });
});

describe("number and money helpers", () => {
  it("parses numbers strictly and rounds money safely", () => {
    expect(toNumber("12.5")).toBe(12.5);
    expect(toNumber("")).toBeNull();
    expect(toNumber("abc")).toBeNull();
    expect(toNumber("Infinity")).toBeNull();
    expect(toNumber(undefined)).toBeNull();
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(roundMoney(1.005)).toBe(1.01);
  });

  it("formats money per currency and falls back safely", () => {
    expect(formatMoney("1500", "USD")).toBe("$1,500");
    expect(formatMoney("12.5", "USD")).toBe("$12.50");
    expect(formatMoney(0, "USD")).toBe("$0");
    expect(formatMoney("1500", "INR")).toContain("1,500");
    expect(formatMoney("1500", "INR")).toContain("₹");
    expect(formatMoney("100", "ZZZ")).toBe("$100");
    expect(formatMoney("abc", "USD")).toBe("—");
    expect(formatMoney(undefined, "USD")).toBe("—");
    expect(formatMoney("Infinity", "USD")).toBe("—");
  });
});

describe("safeExternalUrl", () => {
  it("accepts only absolute http(s) URLs without credentials", () => {
    expect(safeExternalUrl("https://example.edu/admissions?x=1")).toBe("https://example.edu/admissions?x=1");
    expect(safeExternalUrl("http://example.edu")).toBe("http://example.edu/");
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "ftp://example.edu/file",
      "//example.edu",
      "https://user:pass@example.edu",
      "not a url",
      "",
      undefined,
      null,
    ]) {
      expect(safeExternalUrl(bad)).toBe("");
    }
  });
});

describe("presentation helpers", () => {
  it("maps statuses to semantic color classes", () => {
    expect(statusClass("Admitted")).toBe("green");
    expect(statusClass("Meets")).toBe("green");
    expect(statusClass("Rejected")).toBe("red");
    expect(statusClass("Below")).toBe("red");
    expect(statusClass("Preparing")).toBe("amber");
    expect(statusClass("Waived")).toBe("neutral");
    expect(statusClass("Not Applicable")).toBe("neutral");
    expect(statusClass("Shortlisted")).toBe("blue");
    expect(statusClass(undefined)).toBe("neutral");
  });

  it("pluralizes and derives initials", () => {
    expect(pluralize(1, "file")).toBe("1 file");
    expect(pluralize(2, "file")).toBe("2 files");
    expect(pluralize(2, "entry", "entries")).toBe("2 entries");
    expect(initials("  ada lovelace")).toBe("A");
    expect(initials("")).toBe("?");
  });
});
