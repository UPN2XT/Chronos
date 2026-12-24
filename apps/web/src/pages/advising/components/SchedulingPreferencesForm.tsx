import { useState } from "react";
import type { Preference, PreferencesInput, PreferencesView } from "../preferences-queries";
import {
  movePreference,
  preferenceFormError,
  preferencePayload,
  weekdayNames,
} from "../preferences-form";
import {
  fieldInput,
  glassButton,
  glassPanel,
  primaryButton,
  spinner,
} from "../../../shared/ui/styles";

const inputStyle = fieldInput;
type Props = {
  view: PreferencesView;
  onSave: (body: PreferencesInput) => void;
  onReload: () => void;
  saving: boolean;
  error?: string | undefined;
};
export function SchedulingPreferencesForm({ view, onSave, onReload, saving, error }: Props) {
  const [preferences, setPreferences] = useState<Preference[]>(view.preferences);
  const [note, setNote] = useState(view.note);
  const [validationError, setValidationError] = useState<string | null>(null);
  function update(index: number, preference: Preference) {
    setPreferences((entries) =>
      entries.map((entry, current) => (current === index ? preference : entry)),
    );
  }
  function defaultPreference(kind: Preference["kind"]): Preference {
    if (kind === "day" || kind === "day-off")
      return kind === "day" ? { kind, direction: "preferred", day: 0 } : { kind, day: 5 };
    if (kind === "time")
      return { kind, direction: "preferred", day: null, startTime: "08:30", endTime: "10:00" };
    const group = view.groups[0];
    return {
      kind,
      offeringId: group?.offeringId ?? "",
      component: group?.component ?? "lecture",
      groupNumber: group?.groupNumber ?? "",
    };
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const message = preferenceFormError(preferences, note);
        setValidationError(message);
        if (!message) onSave(preferencePayload(view, preferences, note));
      }}
      className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]"
    >
      <section className={`${glassPanel} p-5 sm:p-7`}>
        <h2 className="text-xl font-semibold tracking-tight">Your priorities</h2>
        <p className="mt-2 text-sm text-muted">
          Highest priority first. Use Move up or Move down to change the ranking.
        </p>
        <fieldset disabled={!view.canEdit || saving} className="mt-6 space-y-4 disabled:opacity-70">
          <legend className="sr-only">Ranked scheduling preferences</legend>
          {preferences.length === 0 && (
            <p className="border-t border-line py-4 text-sm text-muted">
              No preferences yet. Add a day, time range, group or desired day off.
            </p>
          )}
          <ol className="space-y-4">
            {preferences.map((preference, index) => (
              <li key={index} className="border-t border-line pt-4">
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <span className="mr-auto text-sm font-semibold">Priority {index + 1}</span>
                  <button
                    type="button"
                    className={glassButton}
                    aria-label={`Move priority ${index + 1} up`}
                    disabled={index === 0}
                    onClick={() => setPreferences(movePreference(preferences, index, -1))}
                  >
                    Move up
                  </button>
                  <button
                    type="button"
                    className={glassButton}
                    aria-label={`Move priority ${index + 1} down`}
                    disabled={index === preferences.length - 1}
                    onClick={() => setPreferences(movePreference(preferences, index, 1))}
                  >
                    Move down
                  </button>
                  <button
                    type="button"
                    className={glassButton}
                    aria-label={`Remove priority ${index + 1}`}
                    onClick={() =>
                      setPreferences(preferences.filter((_, current) => current !== index))
                    }
                  >
                    Remove
                  </button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-sm font-semibold">
                    Preference type
                    <select
                      className={inputStyle}
                      value={preference.kind}
                      onChange={(event) =>
                        update(index, defaultPreference(event.target.value as Preference["kind"]))
                      }
                    >
                      <option value="day">Day</option>
                      <option value="time">Time range</option>
                      <option value="group">Preferred group</option>
                      <option value="day-off">Desired day off</option>
                    </select>
                  </label>
                  {(preference.kind === "day" || preference.kind === "time") && (
                    <label className="space-y-1 text-sm font-semibold">
                      Preference
                      <select
                        className={inputStyle}
                        value={preference.direction}
                        onChange={(event) =>
                          update(index, {
                            ...preference,
                            direction: event.target.value as "preferred" | "avoided",
                          })
                        }
                      >
                        <option value="preferred">Prefer</option>
                        <option value="avoided">Avoid</option>
                      </select>
                    </label>
                  )}
                  {preference.kind !== "group" && (
                    <label className="space-y-1 text-sm font-semibold">
                      Day
                      <select
                        className={inputStyle}
                        value={preference.day ?? ""}
                        onChange={(event) =>
                          update(index, {
                            ...preference,
                            day: event.target.value === "" ? null : Number(event.target.value),
                          } as Preference)
                        }
                      >
                        {preference.kind === "time" && <option value="">Every day</option>}
                        {weekdayNames.map((name, day) => (
                          <option key={name} value={day}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {preference.kind === "time" && (
                    <>
                      <label className="space-y-1 text-sm font-semibold">
                        Start time (Cairo)
                        <input
                          required
                          type="time"
                          className={inputStyle}
                          value={preference.startTime}
                          onChange={(event) =>
                            update(index, { ...preference, startTime: event.target.value })
                          }
                        />
                      </label>
                      <label className="space-y-1 text-sm font-semibold">
                        End time (Cairo)
                        <input
                          required
                          type="time"
                          className={inputStyle}
                          value={preference.endTime}
                          onChange={(event) =>
                            update(index, { ...preference, endTime: event.target.value })
                          }
                        />
                      </label>
                    </>
                  )}
                  {preference.kind === "group" && (
                    <label className="space-y-1 text-sm font-semibold sm:col-span-2">
                      Published course group
                      <select
                        required
                        className={inputStyle}
                        value={JSON.stringify([
                          preference.offeringId,
                          preference.component,
                          preference.groupNumber,
                        ])}
                        onChange={(event) => {
                          const group = view.groups.find(
                            (group) =>
                              JSON.stringify([
                                group.offeringId,
                                group.component,
                                group.groupNumber,
                              ]) === event.target.value,
                          );
                          if (group)
                            update(index, {
                              kind: "group",
                              offeringId: group.offeringId,
                              component: group.component,
                              groupNumber: group.groupNumber,
                            });
                        }}
                      >
                        {!view.groups.some(
                          (group) =>
                            group.offeringId === preference.offeringId &&
                            group.component === preference.component &&
                            group.groupNumber === preference.groupNumber,
                        ) && (
                          <option
                            value={JSON.stringify([
                              preference.offeringId,
                              preference.component,
                              preference.groupNumber,
                            ])}
                            disabled
                          >
                            Select a published group
                          </option>
                        )}
                        {view.groups.map((group) => {
                          const value = JSON.stringify([
                            group.offeringId,
                            group.component,
                            group.groupNumber,
                          ]);
                          return (
                            <option key={value} value={value}>
                              {group.courseCode} · {group.component} · Group {group.groupNumber}
                            </option>
                          );
                        })}
                      </select>
                    </label>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <button
            type="button"
            disabled={preferences.length >= 30}
            className={glassButton}
            onClick={() => setPreferences([...preferences, defaultPreference("day")])}
          >
            Add preference
          </button>
        </fieldset>
      </section>
      <aside className="space-y-5">
        <section className={`${glassPanel} p-6`}>
          <h2 className="text-lg font-semibold">A note for your advisor</h2>
          <label className="mt-3 block text-sm text-muted">
            Optional context
            <textarea
              className={`${inputStyle} mt-2 min-h-36`}
              maxLength={1000}
              disabled={!view.canEdit || saving}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <p className="mt-2 text-xs text-muted">{note.length}/1,000 characters</p>
        </section>
        <section className={`${glassPanel} p-6 text-sm`}>
          <h2 className="font-semibold">Preferences guide your advisor</h2>
          <p className="mt-3 text-muted">
            Preferences are not guaranteed. Mandatory courses, prerequisites, published offerings,
            capacity, timetable clashes, credit-hour limits and approved extra-hour rules always
            take precedence.
          </p>
        </section>
        {(validationError || error) && (
          <p
            role="alert"
            className="rounded-xl bg-red-50 p-4 text-sm text-red-800 motion-safe:animate-rise"
          >
            {validationError ?? error}
          </p>
        )}
        <button
          type="submit"
          disabled={!view.canEdit || saving}
          className={`${primaryButton} w-full`}
        >
          {saving && <span aria-hidden="true" className={spinner} />}
          {saving ? "Saving…" : view.revision ? "Update preferences" : "Submit preferences"}
        </button>
        <button
          type="button"
          disabled={saving}
          className={`${glassButton} w-full`}
          onClick={onReload}
        >
          Reload saved preferences
        </button>
      </aside>
    </form>
  );
}
