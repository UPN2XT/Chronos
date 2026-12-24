// Legacy export names remain stable as routes adopt the solid workbench surfaces.

/*
 * Motion: keep feedback quick (hover 150ms, press 100ms, enter 200-320ms) and
 * animate only transform, opacity and colours. Every transition and animation
 * collapses under prefers-reduced-motion through the base layer in style.css.
 */
export const pressable =
  "transition-[color,background-color,border-color,box-shadow,transform,opacity] duration-150 ease-out active:scale-[0.97] active:duration-75 disabled:active:scale-100";

/*
 * Static panel. On hover its border warms to teal and it lifts onto a deeper shadow.
 * No transform: panels contain drawers and menus that must not move with them.
 */
export const glassPanel =
  "rounded-xl border border-line bg-white shadow-glass transition-[border-color,box-shadow] duration-200 ease-out hover:border-accent/60 hover:shadow-[0_18px_40px_-14px_#202c3966,0_3px_8px_-3px_#202c3926]";
/** A panel that responds to the pointer, for clickable cards and list items. */
export const interactivePanel =
  "group rounded-xl border border-line bg-white shadow-glass transition-[border-color,box-shadow,background-color] duration-200 ease-out hover:border-accent/60 hover:bg-[#fcfdfb] hover:shadow-[0_18px_40px_-20px_#202c3980,0_2px_6px_-2px_#202c391f]";
export const softIcon =
  "grid size-10 shrink-0 place-items-center rounded-lg bg-wash text-secondary";
export const glassButton =
  "group inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out hover:border-accent hover:bg-wash active:scale-[0.97] active:duration-75 disabled:cursor-not-allowed disabled:opacity-55 disabled:active:scale-100";
/** Primary action: lifts its shadow, a light glint passes across, presses in. */
export const primaryButton =
  "group inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-accent bg-accent px-4 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_#11554f33] transition-[color,background-color,border-color,box-shadow,transform] duration-200 ease-out hover:border-secondary hover:bg-secondary hover:shadow-[0_8px_20px_-10px_#11554fb3] active:scale-[0.97] active:shadow-[0_1px_2px_#11554f33] active:duration-75 disabled:cursor-not-allowed disabled:opacity-55 disabled:shadow-none disabled:active:scale-100 relative isolate overflow-hidden before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:-z-10 before:w-1/4 before:-translate-x-full before:skew-x-[-20deg] before:bg-white/15 before:transition-transform before:duration-0 hover:before:translate-x-[520%] hover:before:duration-700 hover:before:ease-out disabled:before:hidden";
export const dangerButton =
  "group inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-red-800 bg-red-800 px-4 py-2.5 text-sm font-semibold text-white transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out hover:border-red-900 hover:bg-red-900 active:scale-[0.97] active:duration-75 disabled:cursor-wait disabled:opacity-60 disabled:active:scale-100";
/** Square icon-only button. Pair with an aria-label. */
export const iconButton =
  "grid size-11 shrink-0 place-items-center rounded-lg text-muted transition-[color,background-color,transform] duration-150 ease-out hover:bg-wash hover:text-ink active:scale-[0.92] active:duration-75";
export const fieldInput =
  "min-h-11 w-full min-w-0 rounded-lg border border-line bg-white px-3 py-2.5 text-base text-ink shadow-[0_1px_2px_#202c3908] transition-[border-color,box-shadow,background-color,transform] duration-200 ease-out placeholder:text-muted hover:border-accent/45 hover:shadow-[0_4px_12px_-6px_#202c3926] active:scale-[0.995] focus:border-accent focus:shadow-[0_0_0_4px_#17675f1f,0_4px_12px_-6px_#17675f40] focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-surface disabled:text-muted disabled:shadow-none disabled:hover:border-line sm:text-sm";
/** One option in a segmented control; mark the current one with aria-pressed. */
export const segmentButton =
  "inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-muted transition-colors duration-150 hover:bg-wash hover:text-ink aria-pressed:bg-wash aria-pressed:text-secondary motion-reduce:transition-none";
export const filterGrid =
  "grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 [&>div]:min-w-0";
export const pageIntro =
  "mb-6 flex min-h-11 flex-wrap items-center justify-between gap-x-6 gap-y-3 sm:flex-nowrap sm:[&>div:not(:first-child)]:shrink-0";
/** Section kicker; a short accent rule draws in before it, echoing the sign-in page. */
export const eyebrow =
  "mb-2 flex items-center gap-2 text-xs font-semibold tracking-[0.1em] text-secondary uppercase before:h-[2px] before:w-4 before:shrink-0 before:origin-left before:rounded-full before:bg-accent before:motion-safe:animate-draw-x";
export const pageTitle =
  "text-[clamp(24px,2.5vw,30px)] leading-tight font-semibold tracking-tight text-ink";
export const pageSubtitle = "max-w-3xl text-sm leading-relaxed text-muted";
export const contentPanel = "rounded-xl border border-line bg-white";
export const sectionHeading = "text-lg leading-snug font-semibold text-ink";
export const subsectionHeading = "text-base leading-snug font-semibold text-ink";
export const textLink =
  "inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-secondary underline decoration-accent/30 underline-offset-4 transition-[color,text-decoration-color] duration-150 hover:decoration-accent [&_svg]:size-4 [&_svg]:transition-transform [&_svg]:duration-150 hover:[&_svg]:translate-x-0.5";
export const detailLabel = "mb-1.5 block text-xs font-medium text-muted";

/*
 * Page entrance is orchestrated once, in the workspace shell (usePageEntrance): blocks
 * arrive row by row from the top. Pages should not add their own entrance animation.
 */

/*
 * Tables: few columns, one primary line per cell with an optional muted second
 * line, numbers right-aligned and tabular, status as a small badge.
 */
export const tableWrap = "max-w-full overflow-x-auto overscroll-x-contain";
export const table = "w-full text-left text-sm";
export const tableHead =
  "border-b border-line bg-surface/70 text-xs font-medium text-muted [&_th]:px-4 [&_th]:py-2.5 [&_th]:font-medium";
export const tableBody = "divide-y divide-line/70";
/** Rows tint on hover and grow a thin accent bar on their leading edge. */
export const tableRow =
  "shadow-[inset_0_0_0_0_var(--color-accent)] transition-[background-color,box-shadow] duration-200 ease-out hover:bg-surface/70 hover:shadow-[inset_3px_0_0_0_var(--color-accent)]";
export const tableRowSelected =
  "bg-wash shadow-[inset_3px_0_0_0_var(--color-accent)] transition-[background-color,box-shadow] duration-200 ease-out";
export const tableCell = "px-4 py-3 align-middle";
export const tableNumeric = "text-right tabular-nums";
export const cellSecondary = "mt-0.5 block text-xs text-muted";

const badgeBase =
  "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs leading-5 font-medium whitespace-nowrap";
export const badge = {
  neutral: `${badgeBase} bg-surface text-muted ring-1 ring-line ring-inset`,
  accent: `${badgeBase} bg-wash text-secondary`,
  success: `${badgeBase} bg-emerald-50 text-emerald-800`,
  warning: `${badgeBase} bg-amber-50 text-amber-800`,
  danger: `${badgeBase} bg-red-50 text-red-800`,
};

/*
 * Small details. Put `group` on the clickable parent (the shared buttons and
 * interactivePanel already have it) and these on the icon inside.
 */
/** Forward arrow or chevron: leans in the direction of travel on hover. */
export const iconLean =
  "shrink-0 transition-transform duration-200 ease-out group-hover:translate-x-0.5 group-disabled:translate-x-0";
/** Back arrow: drifts back on hover. */
export const iconLeanBack =
  "shrink-0 transition-transform duration-200 ease-out group-hover:-translate-x-0.5";
/** Any other icon in a button: a small lift on hover. */
export const iconLift = "shrink-0 transition-transform duration-200 ease-out group-hover:scale-110";
/** Disclosure chevron: turns over when a parent details is open or its trigger is expanded. */
export const iconTurn =
  "shrink-0 transition-transform duration-200 ease-out group-open:rotate-180 group-aria-expanded:rotate-180";
/** Leading icon inside a `group relative` field wrapper; lights up while the field has focus. */
export const inputIcon =
  "pointer-events-none absolute left-3 text-muted transition-[color,transform] duration-200 ease-out group-hover:text-ink/70 group-focus-within:scale-110 group-focus-within:text-accent";
/** Inline spinner shown in place of an icon while an action is pending. */
export const spinner =
  "inline-block size-4 shrink-0 rounded-full border-2 border-current/30 border-t-current motion-safe:animate-spin";
/** Status dot that breathes; for live or waiting states only (pending, in review). */
export const pulseDot =
  "relative inline-block size-1.5 shrink-0 rounded-full bg-current before:absolute before:inset-0 before:rounded-full before:bg-current before:motion-safe:animate-soft-ping";
/** Icon in an empty state: drifts gently. */
export const emptyIcon = "motion-safe:animate-float";

/** Skeleton block for loading placeholders; size it with w-/h- utilities. */
export const skeleton =
  "rounded-md bg-[linear-gradient(90deg,#ebece8_25%,#f5f6f3_50%,#ebece8_75%)] bg-[length:200%_100%] motion-safe:animate-shimmer";

export const sessionComponentStyles = {
  lecture: { card: "border-l-accent bg-wash text-ink", marker: "bg-accent" },
  tutorial: { card: "border-l-slate-600 bg-slate-50 text-ink", marker: "bg-slate-600" },
  lab: { card: "border-l-amber-700 bg-amber-50 text-ink", marker: "bg-amber-700" },
};
