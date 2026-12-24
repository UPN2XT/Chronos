import { useId, useState, type ReactNode } from "react";
import { Icon } from "./Icon";
import { filterGrid, glassButton, glassPanel, iconTurn } from "./styles";

/**
 * Search stays visible; the remaining filters sit behind one button so the list
 * starts near the top of the page. The button shows how many filters are active,
 * and Clear appears only when there is something to clear.
 */
export function FilterBar({
  label,
  search,
  activeCount,
  onClear,
  status,
  hint,
  embedded = false,
  children,
}: {
  /** Accessible name of the region, such as "Filter students". */
  label: string;
  search?: ReactNode;
  activeCount: number;
  onClear: () => void;
  /** Short live text beside the controls, such as "24 students". */
  status?: ReactNode;
  /** One line under the open filters explaining a rule that is not obvious. */
  hint?: ReactNode;
  /** Inside another panel, so it draws no frame of its own. */
  embedded?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <section aria-label={label} className={embedded ? undefined : `${glassPanel} p-3 sm:p-4`}>
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        {search && <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">{search}</div>}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
          className={glassButton}
        >
          <Icon name="sliders" className="size-4 shrink-0 text-secondary" />
          Filters
          {activeCount > 0 && (
            <span className="grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] leading-5 font-semibold text-white tabular-nums">
              {activeCount}
              <span className="sr-only"> active</span>
            </span>
          )}
          <Icon name="chevronDown" className={`size-4 text-muted ${iconTurn}`} />
        </button>
        {activeCount > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="min-h-11 rounded-lg px-3 text-sm font-semibold text-secondary transition-colors duration-150 hover:bg-wash"
          >
            Clear filters
          </button>
        )}
        {status && (
          <p aria-live="polite" className="ml-auto text-xs font-medium text-muted">
            {status}
          </p>
        )}
      </div>
      <div id={panelId} hidden={!open} className="mt-3 border-t border-line pt-3">
        <div className={filterGrid}>{children}</div>
        {hint && <p className="mt-3 text-xs text-muted">{hint}</p>}
      </div>
    </section>
  );
}
