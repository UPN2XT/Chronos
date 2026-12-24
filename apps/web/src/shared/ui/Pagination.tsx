import { useRef, useState } from "react";
import { glassButton } from "./styles";

/** Offset-based page controls, for server-paged and client-paged lists alike. */
export function Pagination({
  label = "Result pages",
  offset,
  count,
  total,
  limit,
  pending = false,
  onPage,
  className = "mt-5",
}: {
  label?: string;
  offset: number;
  count: number;
  total: number;
  limit: number;
  pending?: boolean;
  onPage: (offset: number) => void;
  className?: string;
}) {
  const root = useRef<HTMLElement>(null);
  if (total <= limit && offset === 0) return null;

  function go(next: number) {
    onPage(next);
    // The controls sit under the list, so bring its first row back into view.
    const top = root.current?.parentElement?.getBoundingClientRect().top ?? 0;
    if (top < 0) window.scrollTo({ top: window.scrollY + top - 88 });
  }

  return (
    <nav
      ref={root}
      aria-label={label}
      className={`flex flex-wrap items-center justify-between gap-3 ${className}`}
    >
      <p className="text-sm text-muted tabular-nums">
        {count ? `${offset + 1}–${offset + count} of ${total}` : "No records on this page"}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          className={glassButton}
          disabled={pending || offset === 0}
          onClick={() => go(Math.max(0, offset - limit))}
        >
          Previous
        </button>
        <button
          type="button"
          className={glassButton}
          disabled={pending || offset + count >= total}
          onClick={() => go(offset + limit)}
        >
          Next
        </button>
      </div>
    </nav>
  );
}

/**
 * Pages a list already held in memory. Pass a `resetKey` built from the search and
 * filters so a new result set starts from its first page.
 */
export function usePagedList<T>(items: readonly T[], limit: number, resetKey = "") {
  const [position, setPosition] = useState({ offset: 0, resetKey });
  const requested = position.resetKey === resetKey ? position.offset : 0;
  // A shorter list (a decided request, a removed row) must not strand an empty page.
  const lastPage = Math.max(0, Math.floor((items.length - 1) / limit) * limit);
  const offset = Math.min(requested, lastPage);
  const page = items.slice(offset, offset + limit);
  return {
    page,
    pagination: {
      offset,
      limit,
      count: page.length,
      total: items.length,
      onPage: (next: number) => setPosition({ offset: next, resetKey }),
    },
  };
}
