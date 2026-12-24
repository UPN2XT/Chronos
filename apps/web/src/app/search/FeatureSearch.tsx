import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { Dialog, DialogClose } from "../../shared/ui/Dialog";
import { Icon } from "../../shared/ui/Icon";
import { searchEntries, type PageLink, type SearchEntry } from "./feature-index";
import { highlightParts, searchFeatures, type SearchResult } from "./match";
import { AssistantPanel } from "./AssistantPanel";

const aiKey = "chronos-ai";

const appleDevice =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

function isTextField(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, select") !== null)
  );
}

function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  return (
    <>
      {highlightParts(text, terms).map((part, index) =>
        part.match ? (
          <mark key={index} className="rounded-[3px] bg-accent/15 text-secondary">
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

function SearchDialog({
  entries,
  initialMode = "search",
  onClose,
  onSelect,
}: {
  entries: SearchEntry[];
  initialMode?: "search" | "ai";
  onClose: () => void;
  onSelect: (entry: SearchEntry) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [question, setQuestion] = useState<string | null>(initialMode === "ai" ? "" : null);
  const [viewTransition, setViewTransition] = useState<"initial" | "to-ai" | "to-search">(
    "initial",
  );
  const listbox = useRef<HTMLDivElement>(null);
  const results = useMemo(() => searchFeatures(entries, query), [entries, query]);
  const ask = query.trim();
  const askEntry: SearchEntry = ask
    ? {
        key: aiKey,
        kind: "page",
        title: `Ask Chronos AI “${ask}”`,
        description: "Get an answer with links to the right pages",
        keywords: [],
        to: "",
        icon: "sparkles",
      }
    : {
        key: aiKey,
        kind: "page",
        title: "Open Chronos AI assistant",
        description: "Ask a question or hand over a task",
        keywords: [],
        to: "",
        icon: "sparkles",
      };
  const groups = [
    { label: "Chronos AI", items: [{ entry: askEntry, score: 0 }] },
    { label: "Pages", items: results.pages },
    {
      label: "Tasks",
      items: results.tasks,
    },
  ].filter((group) => group.items.length > 0);
  const options: SearchResult[] = groups.flatMap((group) => group.items);
  const current = Math.min(active, Math.max(0, options.length - 1));
  const optionId = (index: number) => `${id}-option-${index}`;
  // Two of the role's own destinations, offered when nothing matches.
  const suggestions = entries
    .filter((entry) => entry.kind === "page" && entry.to !== "/")
    .slice(0, 2);

  useEffect(() => {
    // Keep the active option visible while moving through a scrolled list.
    listbox.current
      ?.querySelector(`[id="${id}-option-${current}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [id, current, query]);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (options.length === 0) return;
    const last = options.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: current === last ? 0 : current + 1,
      ArrowUp: current === 0 ? last : current - 1,
      Home: 0,
      End: last,
    };
    const next = moves[event.key];
    if (next !== undefined) {
      event.preventDefault();
      setActive(next);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const selected = options[current];
      if (selected) choose(selected.entry);
    }
  }

  function choose(entry: SearchEntry) {
    if (entry.key === aiKey) {
      setViewTransition("to-ai");
      setQuestion(ask);
    } else onSelect(entry);
  }

  let index = -1;
  const count = results.pages.length + results.tasks.length;
  return (
    <Dialog
      labelledBy={`${id}-title`}
      onClose={onClose}
      padding="none"
      className="mt-3 max-w-2xl overflow-hidden sm:mt-[10svh]"
    >
      <h2 id={`${id}-title`} className="sr-only">
        Search pages and tasks
      </h2>
      {question !== null ? (
        <div
          key="assistant-view"
          className={viewTransition === "to-ai" ? "motion-safe:animate-panel-enter" : undefined}
        >
          <AssistantPanel
            entries={entries}
            initialQuestion={question}
            onBack={() => {
              setViewTransition("to-search");
              setQuestion(null);
            }}
            onOpen={onSelect}
          />
        </div>
      ) : (
        <div
          key="search-view"
          className={viewTransition === "to-search" ? "motion-safe:animate-fade-in" : undefined}
        >
          <div className="flex items-center gap-3 border-b border-line px-4 sm:px-5">
            <Icon name="search" className="size-5 shrink-0 text-secondary" />
            <label htmlFor={`${id}-input`} className="sr-only">
              Search pages and tasks
            </label>
            <input
              id={`${id}-input`}
              data-dialog-initial-focus
              type="text"
              role="combobox"
              aria-expanded={options.length > 0}
              aria-controls={`${id}-listbox`}
              aria-autocomplete="list"
              aria-activedescendant={options.length > 0 ? optionId(current) : undefined}
              aria-describedby={`${id}-status`}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              placeholder="Search Chronos or ask AI a question…"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              className="h-16 min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted sm:text-lg"
            />
            <DialogClose
              aria-label="Close search"
              className="-mr-2 grid size-11 shrink-0 place-items-center rounded-lg text-muted transition-[color,background-color,transform] hover:bg-wash duration-150 ease-out hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.94] motion-reduce:transition-none"
            >
              <Icon name="close" />
            </DialogClose>
          </div>
          <p id={`${id}-status`} role="status" className="sr-only">
            {count === 0 ? "No matches" : `${count} ${count === 1 ? "result" : "results"}`}
          </p>
          <div
            ref={listbox}
            id={`${id}-listbox`}
            role="listbox"
            aria-label="Search results"
            className="max-h-[calc(100svh-9.5rem)] overflow-y-auto overscroll-contain px-2 py-2 motion-safe:animate-[rise_180ms_var(--ease-enter)_both] sm:max-h-[min(30rem,calc(80svh-8rem))] sm:px-3"
          >
            {groups.map((group) => (
              <div
                key={group.label}
                role="group"
                aria-labelledby={`${id}-${group.label}`}
                className="pb-1 not-first:mt-1 not-first:border-t not-first:border-line not-first:pt-1"
              >
                <div
                  id={`${id}-${group.label}`}
                  role="presentation"
                  className="flex items-center gap-2 px-3 pt-3 pb-2 text-[11px] leading-4 font-semibold tracking-[0.1em] text-muted uppercase"
                >
                  {group.label}
                  {group.label !== "Chronos AI" && (
                    <span className="rounded-full bg-surface px-1.5 tracking-normal tabular-nums">
                      <span className="sr-only">, </span>
                      {group.items.length}
                    </span>
                  )}
                </div>
                {group.items.map(({ entry }) => {
                  index += 1;
                  const position = index;
                  const selected = position === current;
                  return (
                    <div
                      key={entry.key}
                      id={optionId(position)}
                      role="option"
                      aria-selected={selected}
                      onPointerMove={() => {
                        if (!selected) setActive(position);
                      }}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(entry)}
                      className="group flex min-h-14 cursor-pointer items-center gap-3.5 rounded-xl px-3 py-2.5 transition-[background-color,box-shadow] duration-150 ease-out motion-reduce:transition-none aria-selected:bg-wash aria-selected:shadow-[inset_3px_0_0_0_var(--color-accent)]"
                    >
                      <span
                        aria-hidden="true"
                        className={`grid size-10 shrink-0 place-items-center rounded-lg border transition-[border-color,color] duration-150 [&_svg]:size-[18px] ${entry.key === aiKey ? "border-secondary bg-secondary text-white" : "border-line bg-white text-secondary group-aria-selected:border-accent/40 group-aria-selected:text-accent"}`}
                      >
                        <Icon name={entry.icon} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm leading-5 font-semibold text-ink">
                          <Highlighted text={entry.title} terms={results.terms} />
                        </span>
                        {entry.description && (
                          <span className="mt-0.5 line-clamp-1 text-[13px] leading-5 text-muted">
                            <Highlighted text={entry.description} terms={results.terms} />
                          </span>
                        )}
                      </span>
                      <Icon
                        name="arrow"
                        className="size-4 shrink-0 -translate-x-1 text-secondary opacity-0 transition-[opacity,transform] duration-150 ease-out group-aria-selected:translate-x-0 group-aria-selected:opacity-100 motion-reduce:transition-none"
                      />
                    </div>
                  );
                })}
              </div>
            ))}
            {count === 0 && (
              <div className="px-3 pt-4 pb-6 text-center text-sm text-muted">
                <span className="mx-auto mb-3 grid size-11 place-items-center rounded-full bg-surface text-secondary">
                  <Icon name="search" />
                </span>
                <p className="font-semibold text-ink">No page or task matches “{query.trim()}”.</p>
                <p className="mt-1">
                  Ask Chronos AI above for an answer
                  {suggestions.length > 0 ? ", or go to:" : "."}
                </p>
                {suggestions.length > 0 && (
                  <ul className="mt-4 flex flex-wrap justify-center gap-2">
                    {suggestions.map((entry) => (
                      <li key={entry.key}>
                        <button
                          type="button"
                          onClick={() => choose(entry)}
                          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-line bg-white px-3.5 text-sm font-semibold text-ink transition-[color,background-color,border-color,transform] duration-150 ease-out hover:border-accent/50 hover:bg-wash hover:text-secondary active:scale-[0.97] motion-reduce:transition-none"
                        >
                          <Icon name={entry.icon} className="size-4 shrink-0 text-secondary" />
                          {entry.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1.5 border-t border-line bg-surface/70 px-5 py-2.5 text-xs text-muted">
            <Icon name="sparkles" className="size-4 text-secondary" />
            AI may make mistakes
          </div>
        </div>
      )}
    </Dialog>
  );
}

const kbd =
  "inline-grid min-w-6 place-items-center rounded-md border border-b-2 border-line bg-white px-1.5 font-chronos text-[11px] leading-5 font-semibold text-muted";

const shortcutLabel = appleDevice ? "⌘K" : "Ctrl K";

/**
 * Opens the feature search. In the desktop sidebar it follows the collapse: the label
 * and shortcut fade out while the sidebar narrows, leaving the icon.
 */
export function SearchTrigger({
  open,
  collapsed = false,
  onOpen,
}: {
  open: boolean;
  collapsed?: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      aria-label="Search pages and tasks"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-keyshortcuts={appleDevice ? "Meta+K /" : "Control+K /"}
      title={collapsed ? `Search (${shortcutLabel})` : undefined}
      onClick={onOpen}
      className="group flex h-11 w-full min-w-0 items-center overflow-hidden rounded-lg border border-line bg-white px-[11px] text-muted transition-[color,background-color,border-color,transform] duration-150 ease-out hover:border-accent/50 hover:bg-wash hover:text-secondary active:scale-[0.97] active:duration-75 aria-expanded:border-accent aria-expanded:text-secondary motion-reduce:transition-none"
    >
      <Icon
        name="search"
        className="shrink-0 transition-transform duration-150 ease-out group-hover:-rotate-12 motion-reduce:transition-none"
      />
      <span
        aria-hidden="true"
        className={
          "flex min-w-0 flex-1 items-center gap-2 overflow-hidden whitespace-nowrap transition-[margin,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none " +
          (collapsed ? "ml-0 opacity-0" : "ml-3 opacity-100")
        }
      >
        <span className="text-sm font-medium">Search</span>
        <kbd className={`${kbd} ml-auto hidden sm:inline`}>{shortcutLabel}</kbd>
      </span>
    </button>
  );
}

/**
 * The top bar's search field. It shares the height, fill, border and radius of the
 * notifications button beside it, so it reads as part of the same row of controls.
 */
export function SearchBar({
  open,
  onOpen,
  onOpenAi,
}: {
  open: boolean;
  onOpen: () => void;
  onOpenAi?: () => void;
}) {
  return (
    <div
      className={`group flex h-11 w-full min-w-0 items-center rounded-lg border bg-white pr-1.5 transition-[border-color,background-color,box-shadow] duration-150 ease-out hover:border-accent/50 hover:bg-wash motion-reduce:transition-none ${
        open ? "border-accent" : "border-line"
      }`}
    >
      <button
        type="button"
        aria-label="Search Chronos or ask AI"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts={appleDevice ? "Meta+K /" : "Control+K /"}
        title={`Search or ask Chronos AI (${shortcutLabel})`}
        onClick={onOpen}
        className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-l-lg pl-3 pr-2 text-left text-sm text-muted transition-colors duration-150 ease-out group-hover:text-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:shadow-[inset_0_1px_2px_rgb(32_44_57/0.08)] aria-expanded:text-secondary motion-reduce:transition-none"
      >
        <Icon
          name="search"
          className="size-[18px] shrink-0 text-secondary transition-transform duration-150 ease-out group-hover:-rotate-12 motion-reduce:transition-none"
        />
        <span aria-hidden="true" className="min-w-0 flex-1 truncate">
          <span className="xl:hidden">Search or ask AI</span>
          <span className="hidden xl:inline">Search Chronos or ask AI</span>
        </span>
      </button>
      <button
        type="button"
        aria-label="Open Chronos AI chat"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Open Chronos AI chat"
        onClick={onOpenAi ?? onOpen}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-secondary px-2 text-[11px] leading-4 font-semibold text-white shadow-sm transition-[background-color,transform] duration-150 ease-out hover:bg-accent hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
      >
        <Icon name="sparkles" className="size-3.5" />
        AI
      </button>
    </div>
  );
}

function shortcutEvent(event: globalThis.KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return null;
  const command =
    event.key.toLowerCase() === "k" &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey;
  if (command) return "command";
  const slash =
    event.key === "/" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !isTextField(event.target);
  return slash ? "slash" : null;
}

/**
 * Search over the pages the role can open and the tasks done on them.
 * The owner keeps `open` so triggers in the sidebar and the mobile menu share it. Also
 * opens with Ctrl+K / Cmd+K, or "/" outside a text field.
 */
export function FeatureSearch({
  role,
  clubHead = false,
  navigation,
  open,
  initialMode = "search",
  onOpenChange,
}: {
  role: string | undefined;
  clubHead?: boolean;
  navigation: PageLink[];
  open: boolean;
  initialMode?: "search" | "ai";
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const entries = useMemo(
    () => searchEntries(role, navigation, clubHead),
    [role, navigation, clubHead],
  );
  const change = useRef(onOpenChange);
  change.current = onOpenChange;

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      const shortcut = shortcutEvent(event);
      if (!shortcut) return;
      // While open, keep Ctrl+K in the search instead of the browser's own shortcut.
      if (open) {
        if (shortcut === "command") event.preventDefault();
        return;
      }
      // Another modal dialog owns focus; do not stack search on top of it.
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      change.current(true);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!open) return null;
  return (
    <SearchDialog
      entries={entries}
      initialMode={initialMode}
      onClose={() => onOpenChange(false)}
      onSelect={(entry) => {
        // Close and navigate in one update, so focus moves to the new page's content.
        onOpenChange(false);
        navigate(entry.to);
      }}
    />
  );
}
