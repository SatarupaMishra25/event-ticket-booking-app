# System Design: Race-Safe Ticket Booking

This application is a single Next.js service backed by PostgreSQL (Neon) through Prisma. The browser renders the customer and management interfaces, while App Router route handlers provide authentication, event inventory, holds, bookings, waitlists, QR tickets, email delivery, and scheduled cleanup. PostgreSQL is the source of truth; correctness does not depend on browser state or an in-memory cache.

## Seat model and live availability

A venue stores reusable physical `venue_seats`. Publishing an event materialises one `seats` row for every venue seat, uniquely constrained by `(eventId, venueSeatId)`. Each event seat has `AVAILABLE`, `HELD`, or `BOOKED` status plus optional `heldByUserId`, `holdRef`, and `holdExpiresAt` fields.

The seat map polls `/api/events/:id` every three seconds. A seat is treated as free when it is explicitly `AVAILABLE`, or when it is `HELD` with `holdExpiresAt <= now()`. Applying this rule in both reads and writes means an expired hold never blocks a new customer, even if the cleanup job has not run.

## Seat holds and TTL

When a customer selects up to ten seats, `POST /api/holds` generates one opaque `holdRef` and an expiry time, then conditionally updates every requested seat. The default TTL is ten minutes and is configurable through `SEAT_HOLD_TTL_MINUTES`. Checkout displays a countdown, but the server clock is authoritative. Confirmation succeeds only while all rows are still `HELD`, owned by that user, share the supplied reference, and have a future expiry.

Abandoned holds release lazily through the free-seat predicate. `/api/cron/sweep` additionally normalises expired rows to `AVAILABLE`, keeping operational views clean. Therefore cron improves housekeeping but is not required for ordinary hold correctness.

## Concurrency prevention

Holding seats uses one conditional PostgreSQL `UPDATE ... RETURNING` inside a transaction. Its `WHERE` clause accepts only available or expired-held rows. PostgreSQL locks matched rows. If two customers request the same seat simultaneously, one update commits first; the other then re-evaluates the condition, matches nothing, and loses.

The returned row count must equal the requested seat count. Any mismatch throws and rolls back the transaction, preventing partial reservations. The losing request receives HTTP 409 and refreshes the map. Booking confirmation performs another guarded update, so an expired or stolen hold cannot become a booking. Repeated equivalent hold requests by the same user return the existing hold, making network retries and double-clicks idempotent.

## Waitlist auto-assignment

Waitlists are separate FIFO queues per `(event, category)`, ordered by `createdAt`, with a uniqueness constraint preventing duplicate entries for one user. Cancelling a booking frees its seats and immediately searches each category queue for the oldest `WAITING` entry.

Claiming the queue entry is conditional on its current status, so concurrent cancellations cannot allocate the same customer twice. The service places the released seat under an ordinary hold owned by that customer, records a random offer token and expiry, marks the entry `OFFERED`, and emails `/offer/:token`.

## Time-limited offers

A waitlist offer deliberately reuses the standard seat-hold mechanism, with an `offer_` reference and `WAITLIST_OFFER_TTL_MINUTES` TTL. Redeeming it verifies the token, user, entry status, seat ownership, and expiry, then uses the normal booking transaction and marks the entry `CONVERTED`.

Unlike an abandoned checkout, an ignored offer must actively advance to the next person. The protected sweep endpoint marks it `EXPIRED`, releases its seat, and offers that seat to the next waiting entry. Vercel Cron can invoke the endpoint, while a three-to-five-minute external pinger is recommended on free hosting.

## Tickets, email, and failure handling

Each confirmed booking receives a unique human-readable reference. The `qrcode` package encodes that reference into the browser ticket and email attachment. Email supports SMTP or Resend. Delivery occurs after the database commit; a provider outage is logged but never rolls back a valid booking. API errors use consistent JSON messages and role checks protect organiser/admin operations.

