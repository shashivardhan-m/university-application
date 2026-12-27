import { isValidIsoDate } from "./schema";
import { CURRENCIES } from "./types";

export type DeadlineState = "overdue" | "today" | "soon" | "upcoming" | "none";

export function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Parses YYYY-MM-DD as a local calendar date (never UTC midnight, to avoid off-by-one days). */
export function parseIsoDate(value: string | undefined | null): Date | null {
  if (!value || !isValidIsoDate(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) return null;
  return new Date(year, month - 1, day);
}

export function todayIso(now: Date = new Date()): string {
  return toIsoDate(now);
}

export function formatDate(value: string | undefined | null): string {
  if (!value) return "Not set";
  const date = parseIsoDate(value);
  if (!date) return "Invalid date";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function formatShortDay(value: string): { day: string; month: string } {
  const date = parseIsoDate(value);
  if (!date) return { day: "--", month: "---" };
  return {
    day: String(date.getDate()).padStart(2, "0"),
    month: date.toLocaleDateString("en-GB", { month: "short" }),
  };
}

export function daysBetween(fromIso: string, toIso: string): number | null {
  const from = parseIsoDate(fromIso);
  const to = parseIsoDate(toIso);
  if (!from || !to) return null;
  const fromUtc = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const toUtc = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

/** Days from today until `due`. Negative means overdue. */
export function daysUntil(due: string | undefined | null, today: string = todayIso()): number | null {
  if (!due) return null;
  return daysBetween(today, due);
}

export function deadlineState(
  due: string | undefined | null,
  today: string = todayIso(),
  soonDays = 14
): DeadlineState {
  const days = daysUntil(due, today);
  if (days === null) return "none";
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  if (days <= soonDays) return "soon";
  return "upcoming";
}

export function deadlineLabel(due: string | undefined | null, today: string = todayIso()): string {
  const days = daysUntil(due, today);
  if (days === null) return "Not set";
  if (days < 0) return `Overdue by ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"}`;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  if (days <= 14) return `Due in ${days} days`;
  return `Due ${formatDate(due)}`;
}

export function toNumber(value: string | undefined | null): number | null {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatMoney(amount: string | number | undefined | null, currency: string | undefined): string {
  const numeric = typeof amount === "number" ? amount : toNumber(amount);
  if (numeric === null || !Number.isFinite(numeric)) return "—";
  const code = (CURRENCIES as readonly string[]).includes(currency ?? "") ? (currency as string) : "USD";
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency: code,
      maximumFractionDigits: 2,
      minimumFractionDigits: Number.isInteger(numeric) ? 0 : 2,
    }).format(numeric);
  } catch {
    return `${code} ${numeric.toFixed(2)}`;
  }
}

/** Returns an absolute http(s) URL, or an empty string for anything unsafe. */
export function safeExternalUrl(raw: string | undefined | null): string {
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (url.username || url.password) return "";
    return url.href;
  } catch {
    return "";
  }
}

export function statusClass(status: string | undefined): "green" | "red" | "amber" | "blue" | "neutral" {
  if (!status) return "neutral";
  if (
    ["Admitted", "Enrolled", "Done", "Paid", "Ready", "Awarded", "Submitted", "Meets"].includes(status)
  ) {
    return "green";
  }
  if (
    ["Rejected", "Withdrawn", "Not awarded", "Overdue", "Below", "Failed"].includes(status)
  ) {
    return "red";
  }
  if (
    ["Preparing", "In progress", "Under review", "Draft", "Waitlisted", "Planned", "Needed", "Soon"].includes(
      status
    )
  ) {
    return "amber";
  }
  if (["Waived", "Not Applicable"].includes(status)) return "neutral";
  return "blue";
}

export function pluralize(count: number, singular: string, plural?: string): string {
  return `${count} ${count === 1 ? singular : plural ?? `${singular}s`}`;
}

export function initials(value: string): string {
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 1).toUpperCase() : "?";
}
