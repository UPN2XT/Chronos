import { useOwnProfile } from "../../shared/api/accounts";
import { QueryState } from "../../shared/ui/QueryState";
import { NotificationInbox } from "../../shared/ui/NotificationInbox";
import { pageIntro, pageTitle } from "../../shared/ui/styles";
import { formatCairoDate } from "../../shared/ui/labels";
import { useAccount } from "../accounts/session";
import { OpenWork } from "./components/OpenWork";
import { StudentRecord } from "./components/StudentRecord";
import { TermDates } from "./components/TermDates";
import { TodayScheduleCard } from "./components/TodayScheduleCard";
import { QuickTasks } from "./components/QuickTasks";
import { RecentWork } from "./components/RecentWork";
import { useToday } from "./today";

export function HomePage() {
  const profile = useOwnProfile();
  const account = useAccount();
  const now = useToday();
  const today = formatCairoDate(now, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const role = profile.data?.role;
  const student = profile.data?.student;
  const userId = account.data?.id;
  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <header className={pageIntro}>
        <h1 className={pageTitle}>Home</h1>
        <time className="text-sm text-muted" dateTime={now.toISOString()}>
          {today}
        </time>
      </header>
      <QueryState
        pending={profile.isPending}
        error={profile.isError}
        retry={() => profile.refetch()}
      />
      {profile.data && role && (
        <>
          {student && <StudentRecord student={student} />}
          <QuickTasks role={role} />
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,1fr)]">
            <div className="min-w-0 space-y-6">
              {student && <TodayScheduleCard now={now} />}
              {userId && <OpenWork role={role} userId={userId} now={now} />}
              {role === "administrator" && <TermDates now={now} />}
              {userId && <RecentWork role={role} userId={userId} now={now} />}
            </div>
            <div className="min-w-0">
              <NotificationInbox compact />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
