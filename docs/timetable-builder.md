# Automatic advising timetable builder

For Advisors and Coordinators working on an open advising
draft. Start with courses already selected, preview a complete week, apply the
recommended teaching groups, and release the validated draft through the
existing student-review action.

The builder uses published groups with all required weekly meetings. Existing
groups stay in place wherever feasible. Among equally disruptive options,
Chronos compares saved student preferences in priority order. The preview lists
the proposed sessions, existing sessions that would move, and preference
outcomes. Timetable clashes, prerequisites, mandatory courses, credit limits and
capacity remain blocking rules. A limited search distinguishes an unconfirmed
result from a proven blocker.

The preview leaves the schedule and seats untouched. Apply rechecks the term,
draft and offering revisions, academic requirements, complete groups and
capacity. Seat releases, new reservations and the validated draft revision
commit in one transaction. Student access begins when staff release the draft.
Staff preview and confirm the builder result in the advising editor.

See the [schedule visibility rules](schedules.md).

## Try it with the demo data

The demo seed prepares Mariam Fadel (64-80101) and her advisor, Dr. Dalia Mounir
(`builder-advisor@chronos.example`).

Mariam is in CS semester 5 with good academic standing. Her Spring term
uses published groups with capacity two per meeting. She has a saved
Thursday-off preference.

| Course                              | Published meetings in Cairo time                                                                                 | Starting draft                                  |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| CSEN 531 · Computer Networks        | Sunday lecture 08:30–10:30. Tutorials Tuesday 10:00–12:00, Wednesday 12:00–14:00 (group 2), Thursday 12:00–14:00 | Lecture and Wednesday tutorial already selected |
| CSEN 532 · Database Systems         | Sunday lecture 10:30–12:30. Tuesday lab 10:00–12:00                                                              | Course selected                                 |
| CSEN 533 · Algorithms               | Monday lecture 10:00–12:00. Wednesday tutorial 14:00–16:00                                                       | Course selected                                 |
| CSEN 534 · Software Engineering Lab | Tuesday lab 10:00–12:00 (group 1)                                                                                | Add for the blocking clash                      |
| CSEN 535 · Systems Programming Lab  | Tuesday lab 10:00–12:00 (group 1) or Monday lab 12:00–14:00 (group 2)                                            | Add for the alternate group                     |
| CSEN 536 · Distributed Systems Lab  | Tuesday 10:00–12:00 (group 1), Thursday 12:00–14:00 (group 2), or Monday 12:00–14:00 (group 3)                   | Add to compare two valid alternatives           |

## Four scenarios in one draft

Sign in as Dalia and open **Timetable**. Find Mariam by name or by
`64-80101`.

1. **No clash.** Under **View course slots**, click **Build timetable**.
   Verify six meetings, the existing Wednesday Networks tutorial, and
   **Thursday off** marked as met. Close the preview. The draft still
   contains its original selected groups.
2. **No valid group.** From the eligible courses, select
   **CSEN 534 Software Engineering Lab** and click **Add course**. Build the
   timetable again. Chronos names **CSEN 534 Software Engineering Lab (lab)**
   and **CSEN 532 Database Systems (lab)** as the clash pair. The preview
   offers no Apply action. Close it and remove CSEN 534 from the draft.
3. **An alternate group fits.** Add **CSEN 535 Systems Programming Lab**.
   Group 1 overlaps the Tuesday Database lab. Build the timetable and check
   that it picks **Group 2, Monday 12:00–14:00**. The preview contains seven
   meetings and keeps the Tuesday Database lab and Thursday off. Close the
   preview and remove CSEN 535.
4. **Several alternate groups fit.** Add **CSEN 536 Distributed Systems Lab**.
   Group 1 overlaps the Tuesday Database lab. Groups 2 (Thursday) and 3
   (Monday) both fit. Build and confirm that Chronos picks **Group 3, Monday
   12:00–14:00** to honor **Thursday off**. Click **Apply timetable**.
   Mariam’s timetable is still awaiting release.
   Click **Mark Ready for Student Review**, then refresh Mariam’s timetable to
   see the released week.
