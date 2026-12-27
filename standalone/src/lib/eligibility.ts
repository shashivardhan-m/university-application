import type { ApplicationRecord, Profile } from "./schema";
import { daysBetween, safeExternalUrl, toNumber, todayIso } from "./format";
import { WORKSPACE_LIMITS } from "./types";

export type EligibilityStatus = "Meets" | "Below" | "Unknown" | "Waived" | "Not Applicable";

export interface EligibilityCheck {
  id: "gpa" | "english" | "gre" | "wes" | "prerequisites";
  label: string;
  status: EligibilityStatus;
  detail: string;
}

export interface EligibilityResult {
  checks: EligibilityCheck[];
  overall: EligibilityStatus;
  warnings: string[];
}

interface TestOutcome {
  status: "Meets" | "Below" | "Unknown";
  detail: string;
}

const DISCLAIMER =
  "Rule-based self-check only — not an admission guarantee. Verify every requirement on the official university page.";

export function eligibilityDisclaimer(): string {
  return DISCLAIMER;
}

function num(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  return toNumber(value);
}

function meets(actual: number, required: number): boolean {
  return actual + 1e-9 >= required;
}

function checkGpa(app: ApplicationRecord, profile: Profile): EligibilityCheck {
  const required = num(app.minGpa);
  if (required === null) {
    return { id: "gpa", label: "GPA", status: "Not Applicable", detail: "No minimum GPA recorded." };
  }
  const actual = num(profile.gpa);
  if (actual === null) {
    return {
      id: "gpa",
      label: "GPA",
      status: "Unknown",
      detail: "Add your CGPA and grading scale in My profile.",
    };
  }
  const requiredScale = app.gpaScale === "4" ? 4 : 10;
  const profileScale = profile.gpaScale === "4" ? 4 : 10;
  const requiredOutOf10 = (required / requiredScale) * 10;
  const actualOutOf10 = (actual / profileScale) * 10;
  const ok = meets(actualOutOf10, requiredOutOf10);
  return {
    id: "gpa",
    label: "GPA",
    status: ok ? "Meets" : "Below",
    detail: `${actual}/${profileScale} (≈ ${actualOutOf10.toFixed(2)}/10) compared with the recorded minimum ${required}/${requiredScale} (≈ ${requiredOutOf10.toFixed(
      2
    )}/10). Linear scale conversion is approximate — confirm how the university converts your grades.`,
  };
}

function evaluateIelts(app: ApplicationRecord, profile: Profile): TestOutcome | null {
  const overallReq = num(app.minIelts);
  const rawSections: Array<{ key: keyof Profile; label: string; required: number | null }> = [
    { key: "ieltsListening", label: "Listening", required: num(app.minIeltsListening) },
    { key: "ieltsReading", label: "Reading", required: num(app.minIeltsReading) },
    { key: "ieltsWriting", label: "Writing", required: num(app.minIeltsWriting) },
    { key: "ieltsSpeaking", label: "Speaking", required: num(app.minIeltsSpeaking) },
  ];
  const sections = rawSections.filter(
    (section): section is { key: keyof Profile; label: string; required: number } =>
      section.required !== null
  );

  if (overallReq === null && sections.length === 0) return null;

  const below: string[] = [];
  const missing: string[] = [];

  if (overallReq !== null) {
    const actual = num(profile.ielts);
    if (actual === null) missing.push("overall");
    else if (!meets(actual, overallReq)) below.push(`overall ${actual} < ${overallReq}`);
  }
  for (const section of sections) {
    const actual = num(profile[section.key] as string | undefined);
    if (actual === null) missing.push(section.label.toLowerCase());
    else if (!meets(actual, section.required)) {
      below.push(`${section.label.toLowerCase()} ${actual} < ${section.required}`);
    }
  }

  if (below.length > 0) return { status: "Below", detail: `IELTS below threshold: ${below.join(", ")}.` };
  if (missing.length > 0) {
    return { status: "Unknown", detail: `Add IELTS ${missing.join(", ")} score(s) in My profile.` };
  }
  return { status: "Meets", detail: "IELTS scores meet the recorded thresholds." };
}

function evaluateSimpleTest(
  required: number | null,
  actual: number | null,
  name: string
): TestOutcome | null {
  if (required === null) return null;
  if (actual === null) return { status: "Unknown", detail: `${name} score not provided.` };
  if (!meets(actual, required)) {
    return { status: "Below", detail: `${name} ${actual} < required ${required}.` };
  }
  return { status: "Meets", detail: `${name} ${actual} meets the recorded threshold of ${required}.` };
}

function normalizeCountry(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function splitCountries(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[,;\n]/)
    .map(normalizeCountry)
    .filter(Boolean);
}

function checkEnglish(app: ApplicationRecord, profile: Profile): EligibilityCheck {
  const ieltsOutcome = evaluateIelts(app, profile);
  const toeflOutcome = evaluateSimpleTest(num(app.minToefl), num(profile.toefl), "TOEFL");
  const duolingoOutcome = evaluateSimpleTest(num(app.minDuolingo), num(profile.duolingo), "Duolingo");
  const outcomes = [ieltsOutcome, toeflOutcome, duolingoOutcome].filter(
    (outcome): outcome is TestOutcome => outcome !== null
  );

  const hasAnyEnglishRequirement = outcomes.length > 0;
  const moiAccepted = app.moiWaiver === "Accepted";
  const exemptionAvailable = app.englishExemption === "Available";

  if (!hasAnyEnglishRequirement && !moiAccepted && !exemptionAvailable) {
    return {
      id: "english",
      label: "English",
      status: "Not Applicable",
      detail: "No English test requirement recorded.",
    };
  }

  // 1. Medium-of-instruction waiver recorded as accepted by the university.
  if (moiAccepted && profile.mediumOfInstruction === "English") {
    return {
      id: "english",
      label: "English",
      status: "Waived",
      detail:
        "A medium-of-instruction waiver is recorded for this university and your profile says your degree was taught in English. Confirm the official waiver conditions.",
    };
  }

  // 2. Country-based English exemption: only when the university lists the
  //    applicant's country of study and the user recorded that exemption.
  if (exemptionAvailable) {
    const countries = splitCountries(app.englishExemptionCountries);
    const studyCountry = normalizeCountry(profile.studyCountry ?? "");
    if (countries.length > 0 && studyCountry && countries.includes(studyCountry)) {
      return {
        id: "english",
        label: "English",
        status: "Waived",
        detail: `A country-based English exemption is recorded for applicants who studied in ${profile.studyCountry}. Confirm any additional conditions (for example, medium of instruction) on the official page.`,
      };
    }
  }

  if (!hasAnyEnglishRequirement) {
    if (moiAccepted) {
      return {
        id: "english",
        label: "English",
        status: "Unknown",
        detail:
          "The recorded medium-of-instruction waiver does not match your profile. Add your medium of instruction or check the official English requirement.",
      };
    }
    return {
      id: "english",
      label: "English",
      status: "Unknown",
      detail:
        "Country-based English exemption recorded, but your study country is missing or not listed. Add your country of study or check the official policy.",
    };
  }

  const met = outcomes.filter((outcome) => outcome.status === "Meets");
  if (met.length > 0) {
    return {
      id: "english",
      label: "English",
      status: "Meets",
      detail: met.map((outcome) => outcome.detail).join(" "),
    };
  }
  const below = outcomes.filter((outcome) => outcome.status === "Below");
  const unknown = outcomes.filter((outcome) => outcome.status === "Unknown");
  if (below.length > 0 && unknown.length === 0) {
    return {
      id: "english",
      label: "English",
      status: "Below",
      detail: outcomes.map((outcome) => outcome.detail).join(" "),
    };
  }
  return {
    id: "english",
    label: "English",
    status: "Unknown",
    detail: outcomes.map((outcome) => outcome.detail).join(" "),
  };
}

function checkGre(app: ApplicationRecord, profile: Profile): EligibilityCheck {
  if (!app.gre) {
    return { id: "gre", label: "GRE", status: "Not Applicable", detail: "No GRE requirement recorded." };
  }
  switch (app.gre) {
    case "Unknown":
      return { id: "gre", label: "GRE", status: "Unknown", detail: "GRE requirement has not been verified." };
    case "Not required":
      return { id: "gre", label: "GRE", status: "Not Applicable", detail: "GRE is not required." };
    case "Optional":
      return { id: "gre", label: "GRE", status: "Not Applicable", detail: "GRE is optional for this program." };
    case "Required": {
      if (profile.greStatus === "Taken") {
        return {
          id: "gre",
          label: "GRE",
          status: "Meets",
          detail: "You recorded the GRE as taken. Confirm the minimum score requirement on the official page.",
        };
      }
      if (profile.greStatus === "Not taken") {
        return { id: "gre", label: "GRE", status: "Below", detail: "GRE is required and your profile says it has not been taken." };
      }
      return { id: "gre", label: "GRE", status: "Unknown", detail: "GRE is required. Set your GRE status in My profile." };
    }
  }
}

function checkEvaluation(app: ApplicationRecord, profile: Profile): EligibilityCheck {
  if (!app.wes) {
    return {
      id: "wes",
      label: "Credential evaluation",
      status: "Not Applicable",
      detail: "No credential evaluation requirement recorded.",
    };
  }
  switch (app.wes) {
    case "Unknown":
      return {
        id: "wes",
        label: "Credential evaluation",
        status: "Unknown",
        detail: "Credential evaluation requirement has not been verified.",
      };
    case "Not required":
      return {
        id: "wes",
        label: "Credential evaluation",
        status: "Not Applicable",
        detail: "Credential evaluation is not required.",
      };
    case "After admission":
      return {
        id: "wes",
        label: "Credential evaluation",
        status: "Not Applicable",
        detail: "Credential evaluation is required after admission, not at application stage.",
      };
    case "Required": {
      if (profile.wesStatus === "Completed") {
        return {
          id: "wes",
          label: "Credential evaluation",
          status: "Meets",
          detail: "Credential evaluation recorded as completed.",
        };
      }
      if (profile.wesStatus === "In progress" || profile.wesStatus === "Not started") {
        return {
          id: "wes",
          label: "Credential evaluation",
          status: "Below",
          detail: `Credential evaluation is required and recorded as "${profile.wesStatus}".`,
        };
      }
      return {
        id: "wes",
        label: "Credential evaluation",
        status: "Unknown",
        detail: "Credential evaluation is required. Set your evaluation status in My profile.",
      };
    }
  }
}

function checkPrerequisites(app: ApplicationRecord, profile: Profile): EligibilityCheck {
  if (!app.prerequisiteRequired) {
    return {
      id: "prerequisites",
      label: "Prerequisites",
      status: "Not Applicable",
      detail: "No prerequisite coursework requirement recorded.",
    };
  }
  switch (app.prerequisiteRequired) {
    case "Unknown":
      return {
        id: "prerequisites",
        label: "Prerequisites",
        status: "Unknown",
        detail: "Prerequisite coursework requirement has not been verified.",
      };
    case "Not required":
      return {
        id: "prerequisites",
        label: "Prerequisites",
        status: "Not Applicable",
        detail: "Prerequisite coursework is not required.",
      };
    case "Required": {
      const list = app.prerequisiteDetails ? ` Required courses: ${app.prerequisiteDetails}` : "";
      if (profile.prerequisiteCompleted === "Yes") {
        return {
          id: "prerequisites",
          label: "Prerequisites",
          status: "Meets",
          detail: `You recorded the required prerequisite coursework as completed.${list}`,
        };
      }
      if (profile.prerequisiteCompleted === "Partial" || profile.prerequisiteCompleted === "No") {
        return {
          id: "prerequisites",
          label: "Prerequisites",
          status: "Below",
          detail: `Prerequisite coursework is required and recorded as "${profile.prerequisiteCompleted}".${list}`,
        };
      }
      return {
        id: "prerequisites",
        label: "Prerequisites",
        status: "Unknown",
        detail: `Prerequisite coursework is required. Set your completion status in My profile.${list}`,
      };
    }
  }
}

function buildWarnings(app: ApplicationRecord, today: string): string[] {
  const warnings: string[] = [];
  if (!safeExternalUrl(app.source)) {
    warnings.push("Add the official requirements URL so every threshold can be verified.");
  }
  if (!app.verified) {
    warnings.push("Requirements have not been marked as verified.");
  } else {
    const age = daysBetween(app.verified, today);
    if (age !== null && age > WORKSPACE_LIMITS.eligibilityFreshnessDays) {
      warnings.push(
        `Requirements were last verified ${age} days ago. Re-check the official page before relying on them.`
      );
    } else if (age !== null && age < 0) {
      warnings.push("The verification date is in the future. Use the date you last checked the official page.");
    }
  }
  return warnings;
}

function overallStatus(checks: EligibilityCheck[]): EligibilityStatus {
  const relevant = checks.filter((check) => check.status !== "Not Applicable");
  if (relevant.length === 0) return "Not Applicable";
  if (relevant.some((check) => check.status === "Below")) return "Below";
  if (relevant.some((check) => check.status === "Unknown")) return "Unknown";
  return "Meets";
}

/**
 * Evaluates rule-based eligibility from manually recorded thresholds.
 * This is deliberately conservative: missing data yields Unknown, never Meets,
 * and nothing here predicts admission probability.
 */
export function assessEligibility(
  app: ApplicationRecord,
  profile: Profile,
  today: string = todayIso()
): EligibilityResult {
  const checks: EligibilityCheck[] = [
    checkGpa(app, profile),
    checkEnglish(app, profile),
    checkGre(app, profile),
    checkEvaluation(app, profile),
    checkPrerequisites(app, profile),
  ];
  return {
    checks,
    overall: overallStatus(checks),
    warnings: buildWarnings(app, today),
  };
}

export function summarizeEligibility(checks: EligibilityCheck[]): string {
  const relevant = checks.filter((check) => check.status !== "Not Applicable");
  if (relevant.length === 0) return "No verified requirements recorded";
  return relevant.map((check) => `${check.label}: ${check.status}`).join(" · ");
}
