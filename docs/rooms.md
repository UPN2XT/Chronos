# Rooms, halls and closures

Students and advisors book study rooms. Advisors and club heads also request lecture halls,
which staff approve. Administrators and coordinators manage rooms, closures and limits.

## Availability

A room is free when it is open, bookable, and has no published teaching session, reservation
or closure at that time. Draft teaching slots do not occupy a room. Availability reflects
records only; it does not detect whether someone is in the room.

New rooms start closed to bookings. Staff check the capacity, hours and facilities, then open
all free time or chosen weekly hours. Teaching rooms found in course offerings are listed under
**Discovered teaching rooms**, where staff create a room or link the name to an existing one.

## Booking

The default limits are 30-minute steps, two hours per booking, fourteen days ahead and three
upcoming bookings per person. Pending hall requests count towards the last limit. Staff change
these under **Booking limits**; existing bookings are kept.

- Confirming writes the booking conditionally, so two people cannot take the same time.
- Each attempt carries a key. Retrying after a lost connection returns the original booking
  instead of creating a second one.
- People see and cancel only their own future bookings. Cancelled ones stay in the history.

## Hall requests

A pending request does not hold the hall. Approval checks availability and limits again and
creates the reservation in the same transaction. An event can be attached to the request.

## Closures

Creating a closure cancels the future bookings it overlaps, records the reason and notifies each
organizer, all in one transaction. If a booking is already in progress, nothing changes and
staff choose another time. Removing a closure reopens the time but does not restore bookings.

## Timetable conflicts

Publishing an offering, or changing a room, that would clash with a booking is rejected with
links to the bookings in the way. Staff cancel them with a reason and try again. A timetable
change never cancels a booking by itself.
