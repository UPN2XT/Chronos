import { SectionTabs } from "../../shared/ui/SectionTabs";
import { useAccount } from "../accounts/session";

/** Only Coordinators decide requests; Administrators see the money side. */
export function ExtraHoursNavigation() {
  const role = useAccount().data?.role;
  return (
    <SectionTabs
      label="Extra hours"
      links={[
        ...(role === "coordinator" ? ([["/extra-hours", "Requests"]] as const) : []),
        ["/extra-hours/financial-records", "Financial records"],
        ["/extra-hours/finance-summary", "Summary"],
      ]}
    />
  );
}
