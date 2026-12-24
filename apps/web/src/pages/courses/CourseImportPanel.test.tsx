// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CourseImportPanel } from "./CourseImportPanel";

const { previewCourseCsv, importCourseCsv } = vi.hoisted(() => ({
  previewCourseCsv: vi.fn(),
  importCourseCsv: vi.fn(),
}));
vi.mock("./queries", () => ({ previewCourseCsv, importCourseCsv }));
vi.mock("../../shared/ui/messages", () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

const validPreview = {
  valid: true,
  createCount: 1,
  updateCount: 1,
  rows: [
    {
      row: 2,
      code: "IMPT A",
      action: "create",
      changes: [{ field: "name", before: null, after: "First" }],
    },
    {
      row: 3,
      code: "IMPT B",
      action: "update",
      changes: [{ field: "name", before: "Old", after: "New" }],
    },
  ],
  errors: [],
  previewToken: "signed-token",
};

describe("CourseImportPanel", () => {
  let cache: QueryClient;
  beforeEach(() => {
    cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    previewCourseCsv.mockReset();
    importCourseCsv.mockReset();
  });
  afterEach(() => {
    cleanup();
    cache.clear();
  });

  function show() {
    return render(
      <QueryClientProvider client={cache}>
        <CourseImportPanel onClose={vi.fn()} />
      </QueryClientProvider>,
    );
  }

  async function selectFile(content = "code,name\nIMPT A,First\n") {
    const file = new File([content], "courses.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => content });
    fireEvent.change(screen.getByLabelText("CSV file"), { target: { files: [file] } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Preview import" }).hasAttribute("disabled")).toBe(
        false,
      ),
    );
  }

  it("offers the server-owned CSV template and format guide", () => {
    show();
    expect(screen.getByRole("link", { name: "Download CSV Template" }).getAttribute("href")).toBe(
      "/api/courses/import/template",
    );
    expect(screen.getByText("CSV Format Guide")).toBeTruthy();
    expect(screen.getByText(/single invalid row prevents the entire import/i)).toBeTruthy();
    expect(screen.getByText(/not case-sensitive/i)).toBeTruthy();
    expect(screen.getAllByText(/csen301/).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("CSV file").className).toContain("file:bg-accent");
    expect(screen.getByRole("button", { name: "Preview import" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("shows row errors and cannot confirm an invalid preview", async () => {
    previewCourseCsv.mockResolvedValue({
      ...validPreview,
      valid: false,
      previewToken: null,
      errors: [{ row: 3, field: "creditHours", message: "Credit hours cannot exceed 30." }],
    });
    show();
    await selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
    await screen.findByText(/Row 3, Credit hours: Credit hours cannot exceed 30/);
    expect(screen.getByRole("button", { name: "Confirm import" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(importCourseCsv).not.toHaveBeenCalled();
  });

  it("reviews changes, confirms, and refreshes the catalogue", async () => {
    previewCourseCsv.mockResolvedValue(validPreview);
    importCourseCsv.mockResolvedValue({ created: 1, updated: 1 });
    const invalidation = vi.spyOn(cache, "invalidateQueries");
    show();
    await selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
    await screen.findByText("Preview: 1 new, 1 update");
    expect(screen.getByText(/"Old" → "New"/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm import" }));
    await screen.findByText("Imported 1 new and 1 updated courses.");
    expect(importCourseCsv).toHaveBeenCalledWith("code,name\nIMPT A,First\n", "signed-token");
    expect(invalidation).toHaveBeenCalledWith({ queryKey: ["courses"] });
  });

  it("requires a fresh preview after a conflict", async () => {
    previewCourseCsv.mockResolvedValue(validPreview);
    importCourseCsv.mockRejectedValue(Object.assign(new Error("conflict"), { status: 409 }));
    show();
    await selectFile();
    fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
    await screen.findByText("Preview: 1 new, 1 update");
    fireEvent.click(screen.getByRole("button", { name: "Confirm import" }));
    await screen.findByText("The catalogue or preview changed. Preview the file again.");
    expect(screen.queryByRole("button", { name: "Confirm import" })).toBeNull();
  });
});
