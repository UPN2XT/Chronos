import { useState, type FormEvent } from "react";
import { useCourses } from "../../courses/queries";
import type { AcademicTerm } from "../../terms/term-form";
import { humanize } from "../../../shared/ui/labels";
import { Icon } from "../../../shared/ui/Icon";
import { QueryState } from "../../../shared/ui/QueryState";
import { RoomConflictNotice } from "../../../shared/ui/RoomConflictNotice";
import {
  detailLabel,
  eyebrow,
  fieldInput,
  filterGrid,
  glassButton,
  glassPanel,
  pressable,
  primaryButton,
  spinner,
} from "../../../shared/ui/styles";
import {
  dayNames,
  eligibleGroupKey,
  eligibleMajors,
  eligibleSemesters,
  emptyOfferingForm,
  emptySlotRow,
  removeSlotRow,
  slotCapacityPreview,
  slotComponents,
  toCreateOfferingBody,
  toggleEligibleGroup,
  type OfferingFormValues,
  type SlotComponent,
  type SlotRow,
} from "../offering-form";
import { useCreateOffering, type OfferingDetail } from "../queries";

const labelClass = "mb-2 block text-xs font-semibold";
const inputClass = fieldInput;
const fieldsetClass = "m-0 min-w-0 border-0 p-0";

export function CreateOfferingForm({
  terms,
  defaultTermId,
  onCreated,
}: {
  terms: readonly AcademicTerm[];
  defaultTermId: string;
  onCreated: (offering: OfferingDetail) => void;
}) {
  const courses = useCourses();
  const create = useCreateOffering();
  const [values, setValues] = useState<OfferingFormValues>(() => emptyOfferingForm(defaultTermId));
  const [validation, setValidation] = useState<{ message: string; fieldId: string } | null>(null);
  const pending = create.isPending;
  const academicTermId = values.academicTermId || defaultTermId;

  const set = <Key extends keyof OfferingFormValues>(name: Key, value: OfferingFormValues[Key]) =>
    setValues((current) => ({ ...current, [name]: value }));
  const setSlot = (key: number, change: Partial<SlotRow>) =>
    setValues((current) => ({
      ...current,
      slots: current.slots.map((slot) => (slot.key === key ? { ...slot, ...change } : slot)),
    }));
  const addSlot = (component: SlotComponent) =>
    setValues((current) => ({ ...current, slots: [...current.slots, emptySlotRow(component)] }));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const result = toCreateOfferingBody({ ...values, academicTermId });
    if ("error" in result) {
      const rowMatch = result.error.match(/^Group row (\d+):/);
      let fieldId = result.error.startsWith("Select an academic")
        ? "offering-term"
        : result.error.startsWith("Select a catalogue")
          ? "offering-course"
          : result.error.startsWith("Assign")
            ? "offering-instructors"
            : result.error.startsWith("Add at least one eligible")
              ? "offering-eligible"
              : "offering-add-slot";
      if (rowMatch) {
        const row = values.slots[Number(rowMatch[1]) - 1];
        const field = result.error.includes("group number")
          ? "group"
          : result.error.includes("choose a day")
            ? "day"
            : result.error.includes("end time must")
              ? "end"
              : result.error.includes("start and end")
                ? !row?.startTime
                  ? "start"
                  : "end"
                : result.error.includes("room")
                  ? "room"
                  : result.error.includes("capacity")
                    ? "capacity"
                    : "component";
        if (row) fieldId = `offering-slot-${row.key}-${field}`;
      }
      setValidation({ message: result.error, fieldId });
      requestAnimationFrame(() => document.getElementById(fieldId)?.focus());
      return;
    }
    setValidation(null);
    create.mutate(result.body, {
      onSuccess: (offering) => {
        setValues(emptyOfferingForm(offering.academicTermId));
        onCreated(offering);
      },
    });
  }

  return (
    <form
      className={`${glassPanel} mb-6 grid gap-6 p-5 sm:p-6 motion-safe:animate-rise`}
      onSubmit={submit}
      noValidate
      aria-labelledby="create-offering-heading"
    >
      <div>
        <h2 id="create-offering-heading" className="text-lg font-semibold tracking-tight">
          Create course offering
        </h2>
        <p className="text-xs text-muted">
          Deliver a catalogue course in an academic term with its lecture, tutorial and lab groups.
          Assigned students and remaining capacity are calculated by the system.
        </p>
      </div>

      {validation && (
        <p
          id="offering-validation-error"
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 motion-safe:animate-rise"
        >
          {validation.message}
        </p>
      )}
      <fieldset className={fieldsetClass} disabled={pending}>
        <legend className={eyebrow}>Offering</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={labelClass} htmlFor="offering-term">
              Academic term
            </label>
            <select
              id="offering-term"
              aria-describedby={
                validation?.fieldId === "offering-term" ? "offering-validation-error" : undefined
              }
              className={inputClass}
              required
              value={academicTermId}
              onChange={(event) => set("academicTermId", event.target.value)}
            >
              <option value="">Select a term</option>
              {terms.map((term) => (
                <option key={term.id} value={term.id}>
                  {term.name} · {term.academicYear} · {humanize(term.season)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="offering-course">
              Catalogue course
            </label>
            <QueryState
              pending={courses.isPending}
              error={courses.isError}
              retry={() => courses.refetch()}
            />
            {courses.data && (
              <select
                id="offering-course"
                aria-describedby={
                  validation?.fieldId === "offering-course"
                    ? "offering-validation-error"
                    : undefined
                }
                className={inputClass}
                required
                value={values.courseCode}
                onChange={(event) => set("courseCode", event.target.value)}
              >
                <option value="">Select a course</option>
                {courses.data.map((course) => (
                  <option key={course.id} value={course.code}>
                    {course.code} – {course.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div>
            <label className={labelClass} htmlFor="offering-instructors">
              Instructors
            </label>
            <textarea
              id="offering-instructors"
              className={`${inputClass} min-h-[96px] resize-y`}
              required
              aria-describedby={
                validation?.fieldId === "offering-instructors"
                  ? "offering-instructors-hint offering-validation-error"
                  : "offering-instructors-hint"
              }
              placeholder={"Dr. Name\nEng. Name"}
              value={values.instructors}
              onChange={(event) => set("instructors", event.target.value)}
            />
            <p id="offering-instructors-hint" className="mt-1.5 text-xs text-muted">
              One instructor per line.
            </p>
          </div>
          <div>
            <span className={labelClass}>Publication status</span>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-ink"
                checked={values.published}
                aria-describedby="offering-published-hint"
                onChange={(event) => set("published", event.target.checked)}
              />
              <span>Publish this offering</span>
            </label>
            <p id="offering-published-hint" className="mt-1.5 text-xs text-muted">
              A course without a published offering in the selected term cannot be scheduled.
            </p>
          </div>
        </div>
      </fieldset>

      <fieldset className={fieldsetClass} disabled={pending}>
        <legend
          id="offering-eligible"
          tabIndex={-1}
          aria-describedby={
            validation?.fieldId === "offering-eligible" ? "offering-validation-error" : undefined
          }
          className={eyebrow}
        >
          Eligible major/semester groups
        </legend>
        <div className="grid gap-3">
          {eligibleMajors.map((major) => (
            <div
              key={major}
              className="flex items-center gap-3 max-[650px]:flex-col max-[650px]:items-start"
            >
              <span className="w-14 shrink-0 text-xs font-semibold">{major}</span>
              <div className="flex flex-wrap gap-1.5">
                {eligibleSemesters.map((semester) => {
                  const key = eligibleGroupKey(major, semester);
                  const selected = values.eligibleGroups.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={selected}
                      aria-label={`${major} semester ${semester}`}
                      onClick={() =>
                        set("eligibleGroups", toggleEligibleGroup(values.eligibleGroups, key))
                      }
                      className={`min-h-11 cursor-pointer rounded-lg px-3 py-2 text-sm font-semibold ${pressable} disabled:cursor-wait disabled:opacity-55 ${
                        selected
                          ? "bg-accent text-white"
                          : "border border-line bg-white text-ink hover:bg-wash"
                      }`}
                    >
                      {selected && (
                        <Icon
                          name="check"
                          className="mr-1 -ml-0.5 inline size-4 align-[-3px] motion-safe:animate-pop-in"
                        />
                      )}
                      Sem {semester}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </fieldset>

      <fieldset className={fieldsetClass} disabled={pending}>
        <legend className={eyebrow}>Lecture, tutorial and lab groups</legend>
        {values.slots.length === 0 && (
          <p className="mb-3 text-xs text-muted">
            Add at least one lecture, tutorial or lab group.
          </p>
        )}
        <div className="divide-y divide-line border-y border-line">
          {values.slots.map((slot, index) => {
            const id = (field: string) => `offering-slot-${slot.key}-${field}`;
            const preview = slotCapacityPreview(slot);
            return (
              <article key={slot.key} className="py-5" aria-label={`Group row ${index + 1}`}>
                <div className="mb-3 flex items-center justify-between gap-4">
                  <h3 className="text-sm font-semibold">
                    Group row {index + 1} · {humanize(slot.component)}
                  </h3>
                  <button
                    type="button"
                    className={glassButton}
                    aria-label={`Remove group row ${index + 1}`}
                    onClick={() => set("slots", removeSlotRow(values.slots, slot.key))}
                  >
                    Remove
                  </button>
                </div>
                <div className={filterGrid}>
                  <div>
                    <label className={labelClass} htmlFor={id("component")}>
                      Type
                    </label>
                    <select
                      id={id("component")}
                      aria-invalid={validation?.fieldId === id("component") || undefined}
                      aria-describedby={
                        validation?.fieldId === id("component")
                          ? "offering-validation-error"
                          : undefined
                      }
                      className={inputClass}
                      value={slot.component}
                      onChange={(event) =>
                        setSlot(slot.key, { component: event.target.value as SlotComponent })
                      }
                    >
                      {slotComponents.map((component) => (
                        <option key={component} value={component}>
                          {humanize(component)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass} htmlFor={id("group")}>
                      Group number
                    </label>
                    <input
                      id={id("group")}
                      aria-invalid={validation?.fieldId === id("group") || undefined}
                      aria-describedby={
                        validation?.fieldId === id("group")
                          ? "offering-validation-error"
                          : undefined
                      }
                      className={inputClass}
                      required
                      value={slot.groupNumber}
                      onChange={(event) => setSlot(slot.key, { groupNumber: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor={id("day")}>
                      Day
                    </label>
                    <select
                      id={id("day")}
                      aria-invalid={validation?.fieldId === id("day") || undefined}
                      aria-describedby={
                        validation?.fieldId === id("day") ? "offering-validation-error" : undefined
                      }
                      className={inputClass}
                      required
                      value={slot.day}
                      onChange={(event) => setSlot(slot.key, { day: event.target.value })}
                    >
                      <option value="">Select a day</option>
                      {dayNames.map((day, dayIndex) => (
                        <option key={day} value={dayIndex}>
                          {day}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass} htmlFor={id("room")}>
                      Room
                    </label>
                    <input
                      id={id("room")}
                      aria-invalid={validation?.fieldId === id("room") || undefined}
                      aria-describedby={
                        validation?.fieldId === id("room") ? "offering-validation-error" : undefined
                      }
                      className={inputClass}
                      required
                      value={slot.room}
                      onChange={(event) => setSlot(slot.key, { room: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor={id("start")}>
                      Start time
                    </label>
                    <input
                      id={id("start")}
                      aria-invalid={validation?.fieldId === id("start") || undefined}
                      aria-describedby={
                        validation?.fieldId === id("start")
                          ? "offering-validation-error"
                          : undefined
                      }
                      className={inputClass}
                      type="time"
                      required
                      value={slot.startTime}
                      onChange={(event) => setSlot(slot.key, { startTime: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor={id("end")}>
                      End time
                    </label>
                    <input
                      id={id("end")}
                      aria-invalid={validation?.fieldId === id("end") || undefined}
                      aria-describedby={
                        validation?.fieldId === id("end") ? "offering-validation-error" : undefined
                      }
                      className={inputClass}
                      type="time"
                      required
                      value={slot.endTime}
                      onChange={(event) => setSlot(slot.key, { endTime: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor={id("capacity")}>
                      Maximum capacity
                    </label>
                    <input
                      id={id("capacity")}
                      aria-invalid={validation?.fieldId === id("capacity") || undefined}
                      aria-describedby={
                        validation?.fieldId === id("capacity")
                          ? "offering-validation-error"
                          : undefined
                      }
                      className={inputClass}
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={slot.maximumCapacity}
                      onChange={(event) =>
                        setSlot(slot.key, { maximumCapacity: event.target.value })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3 rounded-lg bg-wash px-3 py-2">
                    <div>
                      <span className={detailLabel}>Assigned</span>
                      <output className="text-sm font-semibold" aria-label="Assigned students">
                        {preview.assignedStudentCount}
                      </output>
                    </div>
                    <div>
                      <span className={detailLabel}>Remaining</span>
                      <output className="text-sm font-semibold" aria-label="Remaining capacity">
                        {preview.remainingCapacity ?? "—"}
                      </output>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {slotComponents.map((component) => (
            <button
              key={component}
              id={component === "lecture" ? "offering-add-slot" : undefined}
              aria-describedby={
                component === "lecture" && validation?.fieldId === "offering-add-slot"
                  ? "offering-validation-error"
                  : undefined
              }
              type="button"
              className={glassButton}
              onClick={() => addSlot(component)}
            >
              Add {component} group
            </button>
          ))}
        </div>
      </fieldset>

      <div className="flex justify-end">
        <button type="submit" className={primaryButton} disabled={pending} aria-busy={pending}>
          {pending && <span aria-hidden="true" className={spinner} />}
          {pending ? "Creating offering…" : "Create offering"}
        </button>
      </div>
      <RoomConflictNotice error={create.error} />
    </form>
  );
}
