# Submission Checklist

| Deliverable | Status | Location |
| --- | --- | --- |
| Complete source-code ZIP | Ready | [Download the current `main` branch as ZIP](https://github.com/SatarupaMishra25/event-ticket-booking-app/archive/refs/heads/main.zip) |
| Setup guide and environment template | Ready | [`README.md`](./README.md) and [`.env.example`](./.env.example) |
| API documentation | Ready | [`README.md` — API reference](./README.md#api-reference) |
| Database schema and explanation | Ready | [`prisma/schema.prisma`](./prisma/schema.prisma) and [`README.md` — Database schema](./README.md#database-schema) |
| Seat hold, waitlist, and concurrency explanation | Ready | [`SYSTEM_DESIGN.md`](./SYSTEM_DESIGN.md) |
| System design write-up (800 words maximum) | Ready | [`SYSTEM_DESIGN.md`](./SYSTEM_DESIGN.md) |
| Hosted application URL | Ready | [Open the production deployment](https://ticket-booking-system-steel-seven.vercel.app/) |

## Evaluation Evidence

- `npm run test:concurrency` races multiple users for the same seats and verifies exactly one winner.
- `npm run test:waitlist` covers cancellation, FIFO allocation, offer expiry, reassignment, redemption, and stale-link rejection.
- `npm run test:email` verifies real provider credentials and QR ticket delivery.
- The customer seat map polls every three seconds and uses the same expiry predicate as all write operations.
- `vercel.json` defines the protected cleanup schedule; `CRON.md` documents the recommended free-host pinger.

## Before Submission

1. Confirm Vercel is deploying the latest `main` branch.
2. Run the three relevant verification commands shown above.
3. Download the source ZIP from the link in this document and submit it with the hosted URL and system-design write-up.

