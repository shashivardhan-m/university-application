import type { ApplicationRecord } from "../lib/schema";
import type { FieldDef } from "../lib/fields";

interface FieldControlProps {
  field: FieldDef;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  idPrefix: string;
  applications?: ApplicationRecord[];
  disabled?: boolean;
  autoFocus?: boolean;
}

export default function FieldControl({
  field,
  value,
  onChange,
  error,
  idPrefix,
  applications = [],
  disabled = false,
  autoFocus = false,
}: FieldControlProps) {
  const id = `${idPrefix}-${field.key}`;
  const errorId = `${id}-error`;
  const helpId = field.help ? `${id}-help` : undefined;
  const describedBy = [helpId, error ? errorId : undefined].filter(Boolean).join(" ") || undefined;
  const wide = field.wide || field.type === "textarea" || field.type === "application";

  let control;
  if (field.type === "select" && field.options) {
    const options = field.options;
    const hasEmpty = options.includes("");
    control = (
      <select
        id={id}
        name={field.key}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        data-autofocus={autoFocus ? "" : undefined}
      >
        {!hasEmpty && <option value="">Not set</option>}
        {options.map((option) => (
          <option key={option} value={option}>
            {field.optionLabels?.[option] ?? (option === "" ? "Not set" : option)}
          </option>
        ))}
      </select>
    );
  } else if (field.type === "application") {
    control = (
      <select
        id={id}
        name={field.key}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        data-autofocus={autoFocus ? "" : undefined}
      >
        <option value="">General (no university)</option>
        {applications.map((application) => (
          <option key={application.id} value={application.id}>
            {application.title}
            {application.program ? ` — ${application.program}` : ""}
          </option>
        ))}
      </select>
    );
  } else if (field.type === "textarea") {
    control = (
      <textarea
        id={id}
        name={field.key}
        rows={field.key === "details" || field.key === "prerequisiteDetails" ? 4 : 3}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={field.placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        data-autofocus={autoFocus ? "" : undefined}
      />
    );
  } else {
    const inputType = field.type;
    control = (
      <input
        id={id}
        name={field.key}
        type={inputType}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={field.placeholder}
        required={field.required}
        aria-required={field.required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        min={field.min}
        max={field.max}
        step={field.step}
        inputMode={field.type === "number" ? "decimal" : field.type === "url" ? "url" : undefined}
        autoComplete="off"
      />
    );
  }

  return (
    <div className={wide ? "field wide" : "field"}>
      <label htmlFor={id}>
        {field.label}
        {field.required && (
          <span className="req" aria-hidden="true">
            {" "}
            *
          </span>
        )}
      </label>
      {control}
      {field.help && (
        <small id={helpId} className="fieldhint">
          {field.help}
        </small>
      )}
      {error && (
        <small id={errorId} className="fielderror" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
