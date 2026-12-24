import { SectionTabs } from "../../../shared/ui/SectionTabs";

/** Coordinators decide both request types; Advisors only see slot changes. */
export function RequestNavigation() {
  return (
    <SectionTabs
      label="Schedule requests"
      links={[
        ["/slot-change-requests", "Slot changes"],
        ["/mandatory-course-removal-requests", "Course removals"],
      ]}
    />
  );
}
