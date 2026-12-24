import { useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router";
import { useAccount } from "../accounts/session";
import { canCreateTerms } from "../terms/term-form";
import { relevantTerm } from "../home/home-work";
import { useTerms } from "../terms/queries";
import { humanize } from "../../shared/ui/labels";
import { Icon } from "../../shared/ui/Icon";
import { QueryState } from "../../shared/ui/QueryState";
import {
  badge,
  eyebrow,
  fieldInput,
  glassButton,
  glassPanel,
  iconLift,
  pageIntro,
  pageSubtitle,
  pageTitle,
  pressable,
  primaryButton,
} from "../../shared/ui/styles";
import { CreateOfferingForm } from "./components/CreateOfferingForm";
import { DuplicateOfferingsPanel } from "./components/DuplicateOfferingsPanel";
import {
  CapacityMeter,
  OfferingDetailView,
  type OfferingFeedback,
} from "./components/OfferingDetailPanel";
import {
  useDeleteOffering,
  useDeleteOfferingSlot,
  useOfferingDetail,
  useOfferings,
  useSetOfferingPublication,
  useUpdateOffering,
} from "./queries";

export function OfferingsPage() {
  const account = useAccount();
  const isAdministrator = canCreateTerms(account.data?.role);
  const terms = useTerms(isAdministrator);
  const [selectedTermId, setSelectedTermId] = useState("");
  const offerings = useOfferings(selectedTermId || null);
  const [tool, setTool] = useState<"create" | "duplicate" | null>(null);
  const [selectedOfferingId, setSelectedOfferingId] = useState<string | null>(null);
  const selectedOffering = useMemo(
    () => offerings.data?.find((offering) => offering.id === selectedOfferingId) ?? null,
    [offerings.data, selectedOfferingId],
  );
  const detail = useOfferingDetail(selectedOfferingId);
  const selectedDetail = detail.data?.id === selectedOfferingId ? detail.data : null;
  const update = useUpdateOffering(selectedTermId || null);
  const removeOffering = useDeleteOffering();
  const removeSlot = useDeleteOfferingSlot(selectedTermId || null);
  const publication = useSetOfferingPublication(selectedTermId || null);
  const mutating =
    update.isPending || removeOffering.isPending || removeSlot.isPending || publication.isPending;
  const [operationMessage, setOperationMessage] = useState<{
    offeringId: string;
    feedback: OfferingFeedback;
  } | null>(null);

  useEffect(() => {
    if (selectedTermId || !terms.data?.[0]) return;
    // Open on the term in progress; the newest one is usually still empty.
    const current = relevantTerm(terms.data, new Date())?.term ?? terms.data[0];
    setSelectedTermId(current.id);
  }, [selectedTermId, terms.data]);

  useEffect(() => {
    if (!offerings.data) return;
    if (!offerings.data.some((offering) => offering.id === selectedOfferingId)) {
      setSelectedOfferingId(offerings.data[0]?.id ?? null);
    }
  }, [offerings.data, selectedOfferingId]);

  useEffect(() => {
    setOperationMessage(null);
  }, [selectedOfferingId]);

  if (!isAdministrator) return <Navigate to="/" replace />;

  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <div className={pageIntro}>
        <div>
          <h1 className={pageTitle}>Course offerings</h1>
          <p className={pageSubtitle}>
            An offering runs a catalogue course in one term with its lecture, tutorial and lab
            groups. Publish it to make it available for scheduling.
          </p>
        </div>
        {terms.data && terms.data.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={glassButton}
              aria-expanded={tool === "duplicate"}
              onClick={() => setTool((open) => (open === "duplicate" ? null : "duplicate"))}
            >
              <Icon name="layers" className={iconLift} />
              Copy from a previous term
            </button>
            <button
              type="button"
              className={primaryButton}
              aria-expanded={tool === "create"}
              onClick={() => setTool((open) => (open === "create" ? null : "create"))}
            >
              <Icon name="plus" className={iconLift} />
              New offering
            </button>
          </div>
        )}
      </div>

      <section
        className={`${glassPanel} mb-6 p-5 motion-safe:animate-rise`}
        aria-labelledby="term-selection-heading"
      >
        <label id="term-selection-heading" className={eyebrow} htmlFor="offerings-term">
          Academic term
        </label>
        <QueryState pending={terms.isPending} error={terms.isError} retry={() => terms.refetch()} />
        {terms.data?.length === 0 && (
          <p className="text-sm text-muted">No academic terms have been created yet.</p>
        )}
        {terms.data && terms.data.length > 0 && (
          <select
            id="offerings-term"
            className={`${fieldInput} max-w-[420px]`}
            value={selectedTermId}
            disabled={mutating}
            onChange={(event) => {
              setSelectedTermId(event.target.value);
              setSelectedOfferingId(null);
            }}
          >
            {terms.data.map((term) => (
              <option key={term.id} value={term.id}>
                {term.name} · {term.academicYear} · {humanize(term.season)}
              </option>
            ))}
          </select>
        )}
      </section>

      {tool === "create" && terms.data && (
        <CreateOfferingForm
          terms={terms.data}
          defaultTermId={selectedTermId}
          onCreated={(offering) => {
            setSelectedTermId(offering.academicTermId);
            setSelectedOfferingId(offering.id);
            setTool(null);
          }}
        />
      )}
      {tool === "duplicate" && terms.data && (
        <DuplicateOfferingsPanel
          terms={terms.data}
          onCompleted={(result) => {
            setSelectedTermId(result.targetTerm.id);
            setSelectedOfferingId(result.copied[0]?.offeringId ?? null);
          }}
        />
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(300px,0.85fr)_minmax(0,1.6fr)]">
        <section
          className={`${glassPanel} h-fit p-5 motion-safe:animate-rise`}
          aria-labelledby="offerings-list-heading"
        >
          <h2 id="offerings-list-heading" className={eyebrow}>
            Offerings
          </h2>
          <QueryState
            pending={Boolean(selectedTermId) && offerings.isPending}
            error={offerings.isError}
            retry={() => offerings.refetch()}
          />
          {selectedTermId && offerings.data?.length === 0 && (
            <p className="text-xs text-muted">No course offerings exist for this term yet.</p>
          )}
          {offerings.data && offerings.data.length > 0 && (
            <ul className="-mx-2 grid gap-1">
              {offerings.data.map((offering) => {
                const selected = offering.id === selectedOfferingId;
                return (
                  <li key={offering.id}>
                    <button
                      type="button"
                      disabled={mutating}
                      className={`${pressable} w-full rounded-lg px-3 py-2.5 text-left ${
                        selected
                          ? "bg-wash ring-1 ring-accent/40 shadow-[inset_3px_0_0_0_var(--color-accent)]"
                          : "bg-white shadow-[inset_0_0_0_0_var(--color-accent)] hover:bg-wash hover:shadow-[inset_3px_0_0_0_var(--color-accent)]"
                      }`}
                      aria-current={selected ? "true" : undefined}
                      onClick={() => setSelectedOfferingId(offering.id)}
                    >
                      <span className="flex items-start justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-ink">
                            {offering.course.name}
                          </span>
                          <span className="block text-xs text-muted">
                            {offering.course.code} · {offering.slotCount} slots
                          </span>
                        </span>
                        <span className={offering.published ? badge.success : badge.neutral}>
                          {offering.published ? "Published" : "Draft"}
                        </span>
                      </span>
                      <span className="mt-2 block">
                        <CapacityMeter
                          assignedStudentCount={offering.assignedStudentCount}
                          maximumCapacity={offering.maximumCapacity}
                          remainingCapacity={offering.remainingCapacity}
                        />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div>
          <QueryState
            pending={Boolean(selectedOfferingId) && detail.isPending}
            error={detail.isError}
            retry={() => detail.refetch()}
          />
          {!selectedOfferingId && (
            <section className={`${glassPanel} p-8 text-sm text-muted motion-safe:animate-fade-in`}>
              Select an offering to view its details.
            </section>
          )}
          {selectedDetail && (
            <OfferingDetailView
              key={selectedDetail.id}
              offering={selectedDetail}
              saving={update.isPending}
              deleting={removeOffering.isPending || removeSlot.isPending}
              publishing={publication.isPending}
              onChangePublication={(published) => {
                if (publication.isPending) return;
                const offeringId = selectedDetail.id;
                setOperationMessage(null);
                publication.mutate(
                  { offeringId, published },
                  {
                    onError: (error) =>
                      setOperationMessage({
                        offeringId,
                        feedback: { kind: "error", text: error.message, error },
                      }),
                  },
                );
              }}
              feedback={
                operationMessage?.offeringId === selectedDetail.id
                  ? operationMessage.feedback
                  : null
              }
              onFeedback={(feedback) =>
                setOperationMessage(feedback ? { offeringId: selectedDetail.id, feedback } : null)
              }
              onSave={(body, afterSave) =>
                update.mutate(
                  { offeringId: selectedDetail.id, body },
                  {
                    onSuccess: (updated) => {
                      setOperationMessage(null);
                      afterSave(updated);
                    },
                    onError: (error) =>
                      setOperationMessage({
                        offeringId: selectedDetail.id,
                        feedback: { kind: "error", text: error.message, error },
                      }),
                  },
                )
              }
              onDeleteOffering={() => {
                if (selectedDetail.assignedStudentCount > 0) {
                  const message =
                    "This offering has assigned students. Move or remove those assignments before deleting it.";
                  setOperationMessage({
                    offeringId: selectedDetail.id,
                    feedback: { kind: "error", text: message },
                  });
                  return;
                }
                if (
                  !window.confirm(
                    `Delete the ${selectedDetail.course.code} offering? This cannot be undone.`,
                  )
                )
                  return;
                const deletedOfferingId = selectedDetail.id;
                setOperationMessage(null);
                removeOffering.mutate(
                  {
                    offeringId: deletedOfferingId,
                    academicTermId: selectedDetail.academicTermId,
                    courseCode: selectedDetail.course.code,
                  },
                  {
                    onSuccess: () => setSelectedOfferingId(null),
                    onError: (error) =>
                      setOperationMessage({
                        offeringId: deletedOfferingId,
                        feedback: { kind: "error", text: error.message, error },
                      }),
                  },
                );
              }}
              onDeleteSlot={(slotId) => {
                const slot = selectedDetail.slots.find((item) => item.id === slotId);
                if ((slot?.assignedStudentCount ?? 0) > 0) {
                  const message =
                    "This slot has assigned students. Move or remove those assignments before deleting it.";
                  setOperationMessage({
                    offeringId: selectedDetail.id,
                    feedback: { kind: "error", text: message },
                  });
                  return;
                }
                if (!window.confirm(`Delete slot ${slotId}? This cannot be undone.`)) return;
                setOperationMessage(null);
                removeSlot.mutate(
                  { offeringId: selectedDetail.id, slotId },
                  {
                    onError: (error) =>
                      setOperationMessage({
                        offeringId: selectedDetail.id,
                        feedback: { kind: "error", text: error.message, error },
                      }),
                  },
                );
              }}
            />
          )}
          {selectedOffering && !selectedDetail && detail.isPending && (
            <div className="sr-only" aria-live="polite">
              Loading {selectedOffering.course.code}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
