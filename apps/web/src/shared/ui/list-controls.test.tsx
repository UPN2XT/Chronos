// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FilterBar } from "./FilterBar";
import { Pagination, usePagedList } from "./Pagination";

afterEach(cleanup);

function List({ items, resetKey = "" }: { items: number[]; resetKey?: string }) {
  const { page, pagination } = usePagedList(items, 10, resetKey);
  return (
    <div>
      <ul>
        {page.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <Pagination {...pagination} />
    </div>
  );
}
const numbers = (length: number) => Array.from({ length }, (_, index) => index + 1);
const shown = () => screen.queryAllByRole("listitem").map((item) => Number(item.textContent));

it("keeps filters closed until asked for and clears only when something is active", () => {
  const onClear = vi.fn();
  const bar = (activeCount: number) => (
    <FilterBar label="Filter students" activeCount={activeCount} onClear={onClear}>
      <select aria-label="Major" />
    </FilterBar>
  );
  const { rerender } = render(bar(0));
  expect(screen.queryByRole("combobox", { name: "Major" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  expect(screen.getByRole("combobox", { name: "Major" })).toBeTruthy();

  rerender(bar(2));
  expect(screen.getByRole("button", { name: "Filters 2 active" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(onClear).toHaveBeenCalledOnce();
});

it("pages a long list, restarts for new filters and never strands an empty page", () => {
  const { rerender } = render(<List items={numbers(25)} />);
  expect(shown()).toEqual(numbers(10));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByText("21–25 of 25")).toBeTruthy();

  rerender(<List items={numbers(15)} />);
  expect(shown()).toEqual([11, 12, 13, 14, 15]);
  rerender(<List items={numbers(15)} resetKey="CS" />);
  expect(shown()).toEqual(numbers(10));
  rerender(<List items={numbers(3)} resetKey="CS" />);
  expect(screen.queryByRole("navigation")).toBeNull();
});
