import { ShieldCheck } from "lucide-react";
import {
  assessEligibility,
  eligibilityDisclaimer,
  type EligibilityCheck,
  type EligibilityStatus,
} from "../../lib/eligibility";
import type { ApplicationRecord, Profile } from "../../lib/schema";

const TONE: Record<EligibilityStatus, string> = {
  Meets: "green",
  Below: "red",
  Unknown: "neutral",
  Waived: "blue",
  "Not Applicable": "neutral",
};

interface EligibilityPanelProps {
  application: ApplicationRecord;
  profile: Profile;
  today: string;
}

export default function EligibilityPanel({ application, profile, today }: EligibilityPanelProps) {
  const result = assessEligibility(application, profile, today);
  return (
    <section className="eligibility-panel" aria-labelledby="eligibility-panel-title">
      <div className="eligibility-panel-head">
        <div>
          <h3 id="eligibility-panel-title">
            <ShieldCheck size={18} aria-hidden="true" /> Eligibility self-check
          </h3>
          <p>{eligibilityDisclaimer()}</p>
        </div>
        <span className={`badge ${TONE[result.overall]}`}>{result.overall}</span>
      </div>
      <ul className="eligibility-checks">
        {result.checks.map((check) => (
          <EligibilityRow key={check.id} check={check} />
        ))}
      </ul>
      {result.warnings.length > 0 && (
        <ul className="eligibility-warnings">
          {result.warnings.map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      )}
      <p className="eligibility-footnote">
        Statuses are based only on the thresholds and profile values entered here. “Unknown” means there is not enough
        information to compare, and never means you meet the requirement.
      </p>
    </section>
  );
}

function EligibilityRow({ check }: { check: EligibilityCheck }) {
  return (
    <li className="eligibility-row">
      <div>
        <strong>{check.label}</strong>
        <small>{check.detail}</small>
      </div>
      <span className={`badge ${TONE[check.status]}`}>{check.status}</span>
    </li>
  );
}
