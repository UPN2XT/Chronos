import { useMemo, useState, type FormEvent } from "react";
import { useAccount } from "../accounts/session";
import { notify } from "../../shared/ui/messages";
import { QueryState } from "../../shared/ui/QueryState";
import { ConfirmDialog } from "../../shared/ui/Dialog";
import { Pagination, usePagedList } from "../../shared/ui/Pagination";
import { Icon } from "../../shared/ui/Icon";
import {
  badge,
  cellSecondary,
  glassButton,
  glassPanel,
  iconLean,
  iconLift,
  inputIcon,
  pageIntro,
  pageSubtitle,
  pageTitle,
  pressable,
  primaryButton,
  table,
  tableBody,
  tableCell,
  tableHead,
  tableNumeric,
  tableRow,
  tableWrap,
} from "../../shared/ui/styles";
import { useCourses, useCreateCourse, useDeleteCourse, useUpdateCourse } from "./queries";
import { CourseImportPanel } from "./CourseImportPanel";
import { CourseForm, courseInputClass } from "./components/CourseForm";
import { CourseDetailsDialog } from "./components/CourseDetailsDialog";
import {
  canCreateCourses,
  toCreateCourseBody,
  toUpdateCourseBody,
  type CourseCatalogueEntry,
  type CourseFormValues,
} from "./course-form";

export function CoursesPage() {
  const account = useAccount();
  const isAdministrator = canCreateCourses(account.data?.role);
  const coursesQuery = useCourses(true);
  const createMutation = useCreateCourse();
  const deleteMutation = useDeleteCourse();
  const updateMutation = useUpdateCourse();

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<CourseCatalogueEntry | null>(null);
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedCourse, setSelectedCourse] = useState<CourseCatalogueEntry | null>(null);
  const [coursePendingDeletion, setCoursePendingDeletion] = useState<CourseCatalogueEntry | null>(
    null,
  );

  const courses = coursesQuery.data ?? [];

  const metrics = useMemo(() => {
    let coreCount = 0;
    let electiveCount = 0;
    let humaCount = 0;
    for (const c of courses) {
      if (c.courseType === "core") coreCount++;
      else if (c.courseType === "elective") electiveCount++;
      else if (c.courseType === "huma") humaCount++;
    }
    return { total: courses.length, core: coreCount, elective: electiveCount, huma: humaCount };
  }, [courses]);

  const filteredCourses = useMemo(() => {
    return courses.filter((c) => {
      if (selectedTypeFilter !== "all" && c.courseType !== selectedTypeFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const matchesCode = c.code.toLowerCase().includes(query);
        const matchesName = c.name.toLowerCase().includes(query);
        return matchesCode || matchesName;
      }
      return true;
    });
  }, [courses, selectedTypeFilter, searchQuery]);

  const { page, pagination } = usePagedList(
    filteredCourses,
    25,
    `${selectedTypeFilter}|${searchQuery}`,
  );

  function handleOpenForm() {
    if (updateMutation.isPending) return;
    setEditingCourse(null);
    setIsFormOpen(true);
  }

  function handleEditCourse(course: CourseCatalogueEntry) {
    if (updateMutation.isPending) return;
    setSelectedCourse(null);
    setEditingCourse(course);
    setIsFormOpen(true);
  }

  function handleCloseForm() {
    setIsFormOpen(false);
    setEditingCourse(null);
  }

  function handleDeleteCourse() {
    if (!coursePendingDeletion || deleteMutation.isPending) return;
    deleteMutation.mutate(coursePendingDeletion, {
      onSuccess: () => {
        if (selectedCourse?.id === coursePendingDeletion.id) setSelectedCourse(null);
        if (editingCourse?.id === coursePendingDeletion.id) handleCloseForm();
        setCoursePendingDeletion(null);
      },
    });
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>, formValues: CourseFormValues) {
    e.preventDefault();
    if (createMutation.isPending || updateMutation.isPending) return;

    if (editingCourse) {
      const update = toUpdateCourseBody(editingCourse, formValues);
      if ("error" in update) {
        notify.error(update.error);
        return;
      }
      updateMutation.mutate(
        { courseId: editingCourse.id, body: update.body },
        {
          onSuccess: (updated) => {
            handleCloseForm();
            setSelectedCourse(updated);
          },
        },
      );
      return;
    }

    const result = toCreateCourseBody(formValues);
    if ("error" in result) {
      notify.error(result.error);
      return;
    }

    createMutation.mutate(result.body, {
      onSuccess: () => {
        setIsFormOpen(false);
      },
    });
  }

  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <div className={pageIntro}>
        <div>
          <h1 className={pageTitle}>Course catalogue</h1>
          <p className={pageSubtitle}>
            Courses the university can offer. Add a course here before creating an offering for it.
          </p>
        </div>
        {isAdministrator && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setIsImportOpen((open) => !open)}
              className={glassButton}
            >
              Import Courses from CSV
            </button>
            <a
              href="/api/courses/import/template"
              download="course-import-template.csv"
              className={glassButton}
            >
              Download CSV Template
            </a>
            <button
              type="button"
              id="create-course-btn"
              onClick={handleOpenForm}
              className={primaryButton}
            >
              <Icon name="plus" className={iconLift} />
              <span>Create Course</span>
            </button>
          </div>
        )}
      </div>

      {isAdministrator && isImportOpen && (
        <CourseImportPanel onClose={() => setIsImportOpen(false)} />
      )}

      <section
        className="mb-5 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted"
        aria-label="Catalogue metrics"
      >
        <p>
          <strong className="font-semibold text-ink">{metrics.total}</strong> courses
        </p>
        <p>
          <strong className="font-semibold text-ink">{metrics.core}</strong> core
        </p>
        <p>
          <strong className="font-semibold text-ink">{metrics.elective}</strong> electives
        </p>
        <p>
          <strong className="font-semibold text-ink">{metrics.huma}</strong> humanities
        </p>
      </section>

      {isAdministrator && isFormOpen && (
        <CourseForm
          key={editingCourse?.id ?? "new-course"}
          courses={courses}
          editingCourse={editingCourse}
          creating={createMutation.isPending}
          updating={updateMutation.isPending}
          onClose={handleCloseForm}
          onSubmit={handleSubmit}
        />
      )}
      {/* Catalogue Filter and Search Bar */}
      <section className="mb-6 border-y border-line py-4" aria-label="Filter courses">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            role="group"
            aria-label="Course type filter"
            className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0"
          >
            {["all", "core", "elective", "huma"].map((type) => (
              <button
                key={type}
                type="button"
                aria-pressed={selectedTypeFilter === type}
                onClick={() => setSelectedTypeFilter(type)}
                className={`${pressable} min-h-11 cursor-pointer rounded-lg px-3.5 py-2 text-sm font-semibold whitespace-nowrap ${
                  selectedTypeFilter === type
                    ? "bg-accent text-white"
                    : "border border-line bg-white text-ink hover:bg-wash"
                }`}
              >
                {type === "all"
                  ? "All Courses"
                  : type === "huma"
                    ? "Humanities"
                    : type === "core"
                      ? "Core"
                      : "Elective"}
              </button>
            ))}
          </div>
          <div className="group relative flex min-w-[240px] max-w-sm items-center">
            <Icon name="search" className={inputIcon} />
            <input
              type="search"
              aria-label="Search courses"
              placeholder="Search by code or title..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={`${courseInputClass} pl-10`}
            />
          </div>
        </div>
      </section>

      {/* Course Catalogue Listing */}
      <section aria-labelledby="catalogue-heading">
        <h2 id="catalogue-heading" className="sr-only">
          Course Catalogue Entries
        </h2>
        <QueryState
          pending={coursesQuery.isPending}
          error={coursesQuery.isError}
          retry={() => coursesQuery.refetch()}
        />
        {coursesQuery.data &&
          (filteredCourses.length === 0 ? (
            <div className={`${glassPanel} p-8 text-center text-muted motion-safe:animate-fade-in`}>
              No courses match this filter. Clear the search or choose All Courses.
            </div>
          ) : (
            <div className={glassPanel}>
              <div className={tableWrap}>
                <table className={table}>
                  <caption className="sr-only">Course catalogue</caption>
                  <thead className={tableHead}>
                    <tr>
                      <th scope="col">Course</th>
                      <th scope="col">Type</th>
                      <th scope="col" className="text-right">
                        Credit hours
                      </th>
                      {isAdministrator && (
                        <th scope="col">
                          <span className="sr-only">Actions</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className={tableBody}>
                    {page.map((course) => (
                      <tr key={course.id} className={tableRow}>
                        <td className={tableCell}>
                          <button
                            type="button"
                            aria-label={`View course details ${course.code}`}
                            onClick={() => setSelectedCourse(course)}
                            className={`${pressable} group inline-flex cursor-pointer items-center gap-1 rounded-md text-left font-semibold text-ink hover:text-secondary focus-visible:outline-2 focus-visible:outline-accent`}
                          >
                            {course.name}
                            <Icon name="chevronRight" className={`${iconLean} size-4 text-muted`} />
                          </button>
                          <span className={`${cellSecondary} font-mono`}>{course.code}</span>
                        </td>
                        <td className={tableCell}>
                          <span className={`${badge.accent} capitalize`}>{course.courseType}</span>
                        </td>
                        <td className={`${tableCell} ${tableNumeric}`}>
                          {course.creditHours !== null ? course.creditHours : "—"}
                        </td>
                        {isAdministrator && (
                          <td className={`${tableCell} text-right`}>
                            <button
                              type="button"
                              aria-label={`Delete course ${course.code}`}
                              onClick={() => setCoursePendingDeletion(course)}
                              className={`${pressable} inline-flex min-h-11 cursor-pointer items-center rounded-md px-2 text-sm font-medium text-red-800 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-accent`}
                            >
                              Delete
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                label="Course pages"
                className="border-t border-line px-4 py-3"
                {...pagination}
              />
            </div>
          ))}
      </section>

      {selectedCourse && (
        <CourseDetailsDialog
          course={selectedCourse}
          canEdit={isAdministrator}
          saving={updateMutation.isPending}
          onClose={() => setSelectedCourse(null)}
          onEdit={() => handleEditCourse(selectedCourse)}
        />
      )}
      {coursePendingDeletion && (
        <ConfirmDialog
          title={`Delete ${coursePendingDeletion.code}?`}
          description={
            <>
              <p>
                This permanently removes {coursePendingDeletion.name} from the course catalogue.
                This cannot be undone.
              </p>
              {deleteMutation.isError && (
                <p role="alert" className="mt-3 text-red-800">
                  {deleteMutation.error.message}
                </p>
              )}
            </>
          }
          onCancel={() => setCoursePendingDeletion(null)}
          onConfirm={handleDeleteCourse}
          pending={deleteMutation.isPending}
          confirmLabel="Delete course"
          danger
        />
      )}
    </div>
  );
}
