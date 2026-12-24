# Motion and table guidelines

Chronos should feel responsive and calm. Motion confirms that something
happened and shows where it went. It is not decoration. Tables show what a
person needs to decide or act, and the rest goes one click away.

The tokens live in `apps/web/src/style.css` (`--ease-*`, `--animate-*`). The
shared utility groups live in `apps/web/src/shared/ui/styles.ts`.

## Motion

### Decide by frequency first

- **Hundreds of times a day.** Typing, keyboard navigation, sorting and
  filtering get no animation. Results replace in place.
- **Tens of times a day.** Hover, row highlight and tab switches get colour
  transitions only, at 150 ms, with no movement.
- **Occasional.** Dialogs, drawers, menus, toasts and route changes get a short
  enter and a shorter exit.
- **Rare.** Page arrival: the workspace shell lifts each page's blocks in row by row,
  top first. It covers blocks that render while the page loads its data, then stops,
  so later filtering and typing stay instant. Pages never add their own entrance.

Source: [Emil Kowalski, review-animations standards](https://raw.githubusercontent.com/emilkowalski/skills/main/skills/review-animations/STANDARDS.md)
and [You don't need animations](https://emilkowal.ski/ui/you-dont-need-animations).

### Durations and easing

| Interaction                      | Duration                                                          | Token or utility                                                     |
| -------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------- |
| Hover colour, border, background | 150 ms                                                            | `transition-colors duration-150`                                     |
| Press feedback                   | 75 ms in, 150 ms out                                              | `active:scale-[0.97]` in `pressable`, `glassButton`, `primaryButton` |
| Menu or popover                  | 160 ms                                                            | `motion-safe:animate-pop-in` with a `origin-*` toward the trigger    |
| Dialog enter / exit              | 240 ms / 160 ms                                                   | `animate-dialog-enter` / `animate-dialog-exit`                       |
| Toast enter / exit               | 300 ms / 160 ms                                                   | `animate-message-enter` / `animate-message-exit`                     |
| Page entrance                    | 340 ms, 10 px rise, rows 70 ms apart (capped at 7), columns 35 ms | `usePageEntrance` in the workspace shell; pages add none             |

- Enter with `--ease-enter`, `cubic-bezier(0.23, 1, 0.32, 1)`, which is a
  strong ease-out.
- Exit with `--ease-exit`, `cubic-bezier(0.3, 0, 0.8, 0.15)`.
- Move or morph on-screen elements with `--ease-move`.
- Keep every UI animation under 300 ms. Exits are shorter than enters
  ([NN/g, animation duration](https://www.nngroup.com/articles/animation-duration/)).

### Rules

- Animate only `transform` and `opacity`, and colours for hover. Never animate
  `width`, `height`, `top`, `margin` or `padding`, because they force layout
  ([web.dev animations guide](https://web.dev/articles/animations-guide)). The
  sidebar collapse is the deliberate exception.
- Press scale stays between 0.95 and 0.98, or 0.92 for small icon buttons.
- Never start an element at `scale(0)`. Start at 0.97 plus opacity 0.
- Don't use bounce, spring overshoot, parallax or scroll-triggered reveals.
- Don't animate on keyboard-initiated actions. They should feel instant.
- Show a skeleton (`skeleton`) while loading instead of a spinner. Match the
  skeleton to the shape of the content.
- Write keyframe animations with `motion-safe:`. A base rule in `style.css`
  also collapses every transition and animation under
  `prefers-reduced-motion: reduce`
  ([web.dev](https://web.dev/articles/prefers-reduced-motion)).

## Tables

Source: [NN/g, data tables](https://www.nngroup.com/articles/data-tables/).

- Show about 4 to 6 columns. The first column is the human-readable
  identifier, such as a student name or a course name, not a database ID.
- Merge related values into one cell. Put the primary line in `text-ink` and
  the secondary line in `cellSecondary`, for example name over email or course
  over code.
- Move detail that isn't needed to scan or decide into the row's detail view
  (drawer, dialog or detail page). Don't delete information people need.
  Move it.
- Show status as one small `badge.*` with a text label. Never use colour alone.
  Use one badge a row where possible.
- Right-align numbers with `tableNumeric` (`tabular-nums`). Match the header
  alignment to the column.
- Use horizontal dividers and a hover tint (`tableRow`). Don't use zebra
  stripes or vertical rules.
- Show placeholders like "None" or "Never" only when the absence matters.
  Otherwise use a muted dash.
- Keep one or two inline actions a row. Make the whole primary cell the link
  to the details.
- On small screens, rows become stacked cards with one primary line, one
  secondary line and a badge.
- Every table needs an empty state that says what to do next.

## Avoiding generic AI-looking UI

Source: [Spot the slop](https://world.hey.com/kostac/spot-the-slop-a-ui-designer-s-guide-to-fixing-ai-defaults-4c448c9c).

- Don't use gradients, gradient text, glassmorphism or blur. Surfaces are
  opaque off-white with 1 px `border-line`.
- Teal (`accent`) marks primary actions and the selected state only. Status
  uses semantic tints.
- Don't use emoji as icons. Use the shared `Icon` set.
- Don't put a shadow on everything. Borders separate content. Shadows are for
  overlays (menus, dialogs, toasts) and a soft hover on clickable cards
  (`interactivePanel`).
- Don't nest cards inside cards. Group with spacing and headings.
- Don't give every element the same fade-up. Each motion has a reason: press,
  open, close, arrive.
- Use the domain's real words in copy (slots, advisees, credit hours) and keep
  marketing tone out of the app.
- Before shipping, ask whether anyone would notice if an element disappeared.
  If not, remove it.
