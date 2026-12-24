import { NavLink } from "react-router";

/** Links between the pages of one area, shown under the page title. */
export function SectionTabs({
  label,
  links,
}: {
  label: string;
  links: readonly (readonly [to: string, label: string])[];
}) {
  return (
    <nav aria-label={label} className="mb-4 border-b border-line">
      <ul className="flex flex-wrap gap-x-2">
        {links.map(([to, text]) => (
          <li key={to}>
            <NavLink
              to={to}
              end
              className="inline-flex min-h-11 items-center border-b-2 border-transparent px-2.5 text-sm font-semibold text-ink transition-colors duration-150 hover:bg-wash hover:text-ink aria-[current=page]:border-accent aria-[current=page]:bg-wash aria-[current=page]:text-secondary motion-reduce:transition-none sm:px-3"
            >
              {text}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
