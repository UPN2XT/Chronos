# Profiles

`GET /api/accounts/profile` returns the active session's own identity and
role-specific student details. It accepts no target user ID and provides no
profile-editing endpoint. `/profile` and the authenticated home page use the same
generated contract. Staff see full name, university email and role; both student types
also see their academic fields, assigned Advisor where applicable, and schedule
status.

Better Auth owns `user`, credentials and sessions. `AccountIdentity` is a
restricted Mongoose view of `user`; authentication owns credentials and sessions,
while account services coordinate conditional activity and advisor membership writes.
`StudentProfile` holds academic information
with unique `userId` and `studentId` indexes. Student type comes from the account's
role, and account activity remains separate from enrollment status. Advisor
references use the Better Auth user ID. Advisor assignment preserves its history
and checks active membership in the same transaction as the profile update.

Advisor membership and administrator-controlled activity are separate fields.
Removing an advisor does not deactivate the underlying account. Re-adding a
removed advisor preserves administrator inactivity and restores membership only
after activation. Membership changes and pending notification rows commit
together; the server retries pending emails with backoff after startup.

Academic history uses explicitly recorded completed courses and grades from the
profile. It does not calculate a final grade from examination or makeup attempts.
Current courses use the student's validated, released timetable; hidden drafts
remain outside the current-course list. Tagged primary demo completion data is
aligned with its documented transcript outcomes.

`ScheduleWorkflow` stores ordered actions per student and academic term. Profile
status is derived from its last committed action, using the student's
`currentAcademicTermId`, rather than an editable status field. Future scheduling
operations must append these actions in the same transaction as the schedule or
request changes. This model represents workflow history, not timetable slots,
course enrollment, or the full schedule activity audit required later.

Existing accounts without provisioned academic data remain usable: unavailable
fields are returned as null and shown as “Not recorded” or “Not declared.” A
workflow with no actions is “Not Started” for advising students and “Not Assigned”
for normal students. No sample prototype values are inserted into real profiles.

Profile tests cover all five roles, own-account access, inactive sessions,
academic field validation, current-term lookup, and workflow-derived status.

Current timetable assignments now live in `StudentSchedule`, alongside term,
course and offering models. See [weekly schedules](schedules.md) for visibility
rules and demo states. `ScheduleWorkflow` remains the profile-status authority.
