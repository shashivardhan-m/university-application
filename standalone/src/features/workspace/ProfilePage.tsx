import { useMemo, useState, type FormEvent } from "react";
import { Info, RotateCcw, Save } from "lucide-react";
import FieldControl from "../../components/FieldControl";
import { groupsFor, PROFILE_FIELDS } from "../../lib/fields";
import { createEmptyWorkspace, validateWorkspace, type Profile } from "../../lib/schema";

export interface ProfileSaveResult {
  ok: boolean;
  conflict?: boolean;
  fieldErrors?: Record<string, string>;
}

interface ProfilePageProps {
  profile: Profile;
  saving: boolean;
  onSave: (profile: Profile) => Promise<ProfileSaveResult>;
}

function profileToDraft(profile: Profile): Record<string, string> {
  const draft: Record<string, string> = {};
  for (const field of PROFILE_FIELDS) draft[field.key] = profile[field.key as keyof Profile] ?? "";
  return draft;
}

export default function ProfilePage({ profile, saving, onSave }: ProfilePageProps) {
  const [draft, setDraft] = useState<Record<string, string>>(() => profileToDraft(profile));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<"saved" | "error" | "conflict" | "">("");

  const groups = useMemo(() => groupsFor(PROFILE_FIELDS), []);
  const dirty = useMemo(() => {
    const saved = profileToDraft(profile);
    return PROFILE_FIELDS.some((field) => (saved[field.key] ?? "") !== (draft[field.key] ?? ""));
  }, [draft, profile]);

  function update(key: string, value: string) {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      if (!previous[key]) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
    setMessage("");
  }

  function reset() {
    setDraft(profileToDraft(profile));
    setErrors({});
    setMessage("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const candidate = Object.fromEntries(
      PROFILE_FIELDS.map((field) => [field.key, draft[field.key] ?? ""])
    ) as unknown as Profile;
    const problems: Record<string, string> = {};
    try {
      validateWorkspace({ ...createEmptyWorkspace(), profile: candidate });
    } catch (error) {
      const issues = (error as { issues?: Array<{ path: string; message: string }> }).issues ?? [];
      for (const issue of issues) {
        if (!issue.path.startsWith("profile.")) continue;
        const key = issue.path.slice("profile.".length);
        if (key && !problems[key]) problems[key] = issue.message;
      }
    }
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      setMessage("error");
      return;
    }
    setErrors({});
    const result = await onSave(candidate);
    if (!result.ok) {
      if (result.fieldErrors) setErrors(result.fieldErrors);
      setMessage(result.conflict && !result.fieldErrors ? "conflict" : "error");
    } else {
      setMessage("saved");
    }
  }

  return (
    <>
      <div className="pageheading">
        <div>
          <h1>My profile</h1>
          <p>Your academic background and planning preferences. These values power eligibility self-checks.</p>
        </div>
      </div>

      <section className="panel profile-panel">
        <form onSubmit={submit} noValidate>
          <div className="profile-note" role="note">
            <Info size={18} aria-hidden="true" />
            <span>
              Eligibility checks compare these values with the requirements you enter for each university. They are a
              planning aid, not an admission prediction or guarantee. Leave a field blank if you have not taken that
              test or do not know the value.
            </span>
          </div>

          {groups.map((group) => (
            <fieldset className="form-section" key={group.title}>
              <legend>{group.title}</legend>
              <div className="formgrid">
                {group.fields.map((field) => (
                  <FieldControl
                    key={field.key}
                    field={field}
                    value={draft[field.key] ?? ""}
                    onChange={(value) => update(field.key, value)}
                    error={errors[field.key]}
                    idPrefix="profile"
                    disabled={saving}
                  />
                ))}
              </div>
            </fieldset>
          ))}

          {message === "error" && Object.keys(errors).length > 0 && (
            <div className="error" role="alert">
              <span>Profile could not be saved. Check the highlighted fields and try again.</span>
            </div>
          )}
          {message === "conflict" && (
            <div className="notice" role="status">
              Your profile edits are held while the workspace conflict is resolved. Choose “Keep my changes” in the
              conflict dialog to save them, or reload the latest version to discard them.
            </div>
          )}
          {message === "error" && !Object.keys(errors).length && (
            <div className="error" role="alert">
              <span>Profile could not be saved. Your changes are still in the form — check your connection and try again.</span>
            </div>
          )}
          {message === "saved" && !dirty && (
            <div className="success-note" role="status">
              Profile saved.
            </div>
          )}

          <div className="form-actions">
            <button className="primary" type="submit" disabled={saving || !dirty}>
              <Save size={17} aria-hidden="true" />
              {saving ? "Saving…" : "Save profile"}
            </button>
            <button className="secondary" type="button" onClick={reset} disabled={saving || !dirty}>
              <RotateCcw size={17} aria-hidden="true" />
              Discard changes
            </button>
            {dirty && <span className="dirty-note">Unsaved changes</span>}
          </div>
        </form>
      </section>
    </>
  );
}
