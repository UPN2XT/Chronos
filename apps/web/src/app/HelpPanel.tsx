import { Dialog } from "../shared/ui/Dialog";
import { Icon } from "../shared/ui/Icon";
import { PanelBody, PanelFooter, PanelHeader, PanelSection } from "../shared/ui/SidePanel";
import { glassButton } from "../shared/ui/styles";
import { helpFor } from "./page-help";
import { titleFor } from "./RouteMetadata";

/** Help for the open page: purpose, steps and what its statuses mean. */
export function HelpPanel({
  pathname,
  onClose,
  onAsk,
}: {
  pathname: string;
  onClose: () => void;
  onAsk: () => void;
}) {
  const help = helpFor(pathname);
  return (
    <Dialog labelledBy="page-help-title" onClose={onClose} placement="floating" padding="none">
      <PanelHeader
        titleId="page-help-title"
        context="How this page works"
        title={titleFor(pathname)}
        closeLabel="Close help"
      />
      <PanelBody>
        <p className="pt-5 text-sm leading-relaxed text-ink">{help.purpose}</p>
        <PanelSection title="Steps">
          <ol className="space-y-3">
            {help.steps.map((step, index) => (
              <li key={step} className="flex gap-3 text-sm leading-relaxed text-ink">
                <span
                  aria-hidden="true"
                  className="grid size-6 shrink-0 place-items-center rounded-full bg-wash text-xs font-semibold text-secondary tabular-nums"
                >
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </PanelSection>
        {help.terms && (
          <PanelSection title="What the labels mean">
            <dl className="space-y-3 text-sm">
              {help.terms.map(([term, meaning]) => (
                <div key={term}>
                  <dt className="font-semibold text-ink">{term}</dt>
                  <dd className="mt-0.5 leading-relaxed text-muted">{meaning}</dd>
                </div>
              ))}
            </dl>
          </PanelSection>
        )}
      </PanelBody>
      <PanelFooter>
        <button type="button" className={glassButton} onClick={onAsk}>
          <Icon name="sparkles" className="size-4 text-secondary" />
          Ask Chronos AI
        </button>
      </PanelFooter>
    </Dialog>
  );
}
