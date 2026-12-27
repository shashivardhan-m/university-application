import { describe, expect, it } from "vitest";
import {
  assessEligibility,
  eligibilityDisclaimer,
  summarizeEligibility,
} from "../eligibility";
import { makeApplication, makeProfile } from "../../test/factories";

const TODAY = "2026-12-27";

function check(result: ReturnType<typeof assessEligibility>, id: string) {
  const match = result.checks.find((item) => item.id === id);
  if (!match) throw new Error(`missing check ${id}`);
  return match;
}

describe("assessEligibility", () => {
  it("returns Not Applicable when no requirements are recorded and warns about missing evidence", () => {
    const result = assessEligibility(makeApplication(), makeProfile(), TODAY);
    expect(result.overall).toBe("Not Applicable");
    expect(result.checks.map((item) => item.status)).toEqual([
      "Not Applicable",
      "Not Applicable",
      "Not Applicable",
      "Not Applicable",
      "Not Applicable",
    ]);
    expect(result.warnings).toContain("Add the official requirements URL so every threshold can be verified.");
    expect(result.warnings).toContain("Requirements have not been marked as verified.");
    expect(eligibilityDisclaimer()).toMatch(/not an admission guarantee/i);
  });

  it("compares GPA across 10-point and 4-point scales without guaranteeing admission", () => {
    const app = makeApplication({ minGpa: "3.2", gpaScale: "4" });
    const meets = assessEligibility(app, makeProfile({ gpa: "8.2", gpaScale: "10" }), TODAY);
    expect(check(meets, "gpa").status).toBe("Meets");
    expect(check(meets, "gpa").detail).toMatch(/8\.2\/10/);

    const below = assessEligibility(app, makeProfile({ gpa: "7.4", gpaScale: "10" }), TODAY);
    expect(check(below, "gpa").status).toBe("Below");

    const unknown = assessEligibility(app, makeProfile(), TODAY);
    expect(check(unknown, "gpa").status).toBe("Unknown");
  });

  it("checks IELTS overall and each section threshold", () => {
    const app = makeApplication({
      minIelts: "6.5",
      minIeltsListening: "6.0",
      minIeltsReading: "6.5",
      minIeltsWriting: "6.0",
      minIeltsSpeaking: "6.0",
    });
    const meets = assessEligibility(
      app,
      makeProfile({
        mediumOfInstruction: "English",
        ielts: "7",
        ieltsListening: "7.5",
        ieltsReading: "7",
        ieltsWriting: "6.5",
        ieltsSpeaking: "6.5",
      }),
      TODAY
    );
    expect(check(meets, "english").status).toBe("Meets");

    const writingBelow = assessEligibility(
      app,
      makeProfile({
        ielts: "7",
        ieltsListening: "7.5",
        ieltsReading: "7",
        ieltsWriting: "5.5",
        ieltsSpeaking: "6.5",
      }),
      TODAY
    );
    expect(check(writingBelow, "english").status).toBe("Below");
    expect(check(writingBelow, "english").detail).toMatch(/writing 5\.5 < 6/);

    const missingSection = assessEligibility(
      app,
      makeProfile({ ielts: "7", ieltsListening: "7", ieltsReading: "7", ieltsWriting: "7" }),
      TODAY
    );
    expect(check(missingSection, "english").status).toBe("Unknown");
    expect(check(missingSection, "english").detail).toMatch(/speaking/);
  });

  it("accepts any one verified English test (TOEFL / Duolingo) and never mixes below with missing as Meets", () => {
    const app = makeApplication({ minIelts: "7", minToefl: "100", minDuolingo: "125" });
    const toefl = assessEligibility(app, makeProfile({ toefl: "105" }), TODAY);
    expect(check(toefl, "english").status).toBe("Meets");

    const duolingo = assessEligibility(app, makeProfile({ duolingo: "130" }), TODAY);
    expect(check(duolingo, "english").status).toBe("Meets");

    const mixed = assessEligibility(app, makeProfile({ ielts: "6.0", toefl: "105" }), TODAY);
    expect(check(mixed, "english").status).toBe("Meets");

    // A recorded below score on one test does not prove ineligibility while
    // another accepted test (TOEFL) is still missing; stay Unknown, never Meets.
    const belowAndUnknown = assessEligibility(app, makeProfile({ ielts: "6.0", duolingo: "100" }), TODAY);
    expect(check(belowAndUnknown, "english").status).toBe("Unknown");

    const allProvidedBelow = assessEligibility(
      app,
      makeProfile({ ielts: "6.0", toefl: "90", duolingo: "100" }),
      TODAY
    );
    expect(check(allProvidedBelow, "english").status).toBe("Below");
  });

  it("waives English requirements for an accepted medium-of-instruction waiver", () => {
    const app = makeApplication({ minIelts: "6.5", moiWaiver: "Accepted" });
    const waived = assessEligibility(app, makeProfile({ mediumOfInstruction: "English" }), TODAY);
    expect(check(waived, "english").status).toBe("Waived");

    const notEnglish = assessEligibility(app, makeProfile({ mediumOfInstruction: "Other" }), TODAY);
    expect(check(notEnglish, "english").status).toBe("Unknown");

    const notAccepted = assessEligibility(
      makeApplication({ minIelts: "6.5", moiWaiver: "Not accepted" }),
      makeProfile({ mediumOfInstruction: "English" }),
      TODAY
    );
    expect(check(notAccepted, "english").status).toBe("Unknown");
  });

  it("waives English requirements for a listed country exemption only", () => {
    const app = makeApplication({
      minIelts: "6.5",
      englishExemption: "Available",
      englishExemptionCountries: "USA; Canada\nUnited Kingdom",
    });
    const waived = assessEligibility(app, makeProfile({ studyCountry: "canada" }), TODAY);
    expect(check(waived, "english").status).toBe("Waived");

    const notListed = assessEligibility(app, makeProfile({ studyCountry: "India" }), TODAY);
    expect(check(notListed, "english").status).toBe("Unknown");

    const noTestRequirement = assessEligibility(
      makeApplication({ englishExemption: "Available", englishExemptionCountries: "USA" }),
      makeProfile({ studyCountry: "India" }),
      TODAY
    );
    expect(check(noTestRequirement, "english").status).toBe("Unknown");
  });

  it("evaluates GRE, credential evaluation and prerequisites conservatively", () => {
    const app = makeApplication({
      gre: "Required",
      wes: "Required",
      prerequisiteRequired: "Required",
      prerequisiteDetails: "Linear algebra and calculus",
    });

    const complete = assessEligibility(
      app,
      makeProfile({ greStatus: "Taken", wesStatus: "Completed", prerequisiteCompleted: "Yes" }),
      TODAY
    );
    expect(check(complete, "gre").status).toBe("Meets");
    expect(check(complete, "wes").status).toBe("Meets");
    expect(check(complete, "prerequisites").status).toBe("Meets");
    expect(check(complete, "prerequisites").detail).toMatch(/Linear algebra/);

    const incomplete = assessEligibility(
      app,
      makeProfile({ greStatus: "Not taken", wesStatus: "In progress", prerequisiteCompleted: "Partial" }),
      TODAY
    );
    expect(check(incomplete, "gre").status).toBe("Below");
    expect(check(incomplete, "wes").status).toBe("Below");
    expect(check(incomplete, "prerequisites").status).toBe("Below");

    const notRecorded = assessEligibility(app, makeProfile(), TODAY);
    expect(check(notRecorded, "gre").status).toBe("Unknown");
    expect(check(notRecorded, "wes").status).toBe("Unknown");
    expect(check(notRecorded, "prerequisites").status).toBe("Unknown");
    expect(notRecorded.overall).toBe("Unknown");
  });

  it("treats optional or post-admission requirements as Not Applicable", () => {
    const app = makeApplication({
      gre: "Optional",
      wes: "After admission",
      prerequisiteRequired: "Not required",
    });
    const result = assessEligibility(app, makeProfile(), TODAY);
    expect(check(result, "gre").status).toBe("Not Applicable");
    expect(check(result, "wes").status).toBe("Not Applicable");
    expect(check(result, "prerequisites").status).toBe("Not Applicable");
  });

  it("never reports Meets for an unverified unknown requirement", () => {
    const result = assessEligibility(
      makeApplication({ gre: "Unknown", minGpa: "3", gpaScale: "4" }),
      makeProfile({ gpa: "3.8", gpaScale: "4", greStatus: "Taken" }),
      TODAY
    );
    expect(check(result, "gre").status).toBe("Unknown");
    expect(result.overall).toBe("Unknown");
  });

  it("warns about stale, future and missing verification dates", () => {
    const stale = assessEligibility(
      makeApplication({ source: "https://example.edu", verified: "2025-01-01" }),
      makeProfile(),
      TODAY
    );
    expect(stale.warnings.some((warning) => /last verified \d+ days ago/.test(warning))).toBe(true);

    const future = assessEligibility(
      makeApplication({ source: "https://example.edu", verified: "2027-06-01" }),
      makeProfile(),
      TODAY
    );
    expect(future.warnings).toContain(
      "The verification date is in the future. Use the date you last checked the official page."
    );

    const fresh = assessEligibility(
      makeApplication({ source: "https://example.edu", verified: "2026-11-01" }),
      makeProfile(),
      TODAY
    );
    expect(fresh.warnings).toEqual([]);
  });

  it("summarizes only relevant checks and overall precedence Below > Unknown > Meets", () => {
    const result = assessEligibility(
      makeApplication({ minGpa: "3.5", gpaScale: "4", minIelts: "7", gre: "Required" }),
      makeProfile({ gpa: "3.0", gpaScale: "4", ielts: "8", greStatus: "Taken" }),
      TODAY
    );
    expect(result.overall).toBe("Below");
    expect(summarizeEligibility(result.checks)).toMatch(/GPA: Below/);
    expect(summarizeEligibility(result.checks)).toMatch(/GRE: Meets/);
    expect(summarizeEligibility(result.checks)).not.toMatch(/Credential/);

    const empty = assessEligibility(makeApplication(), makeProfile(), TODAY);
    expect(summarizeEligibility(empty.checks)).toBe("No verified requirements recorded");
  });
});
