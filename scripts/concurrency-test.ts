/**
 * Proves the database concurrency guarantee without touching real event data.
 *
 * Test 1: eight different customers simultaneously request seat A10. Exactly
 * one wins and all others receive SeatConflictError.
 * Test 2: one customer retries the same request concurrently. Every retry is
 * idempotently given the single existing hold reference.
 *
 * A dedicated venue, event, A10 seat, and users are created for this run and
 * removed in finally, whether the assertions pass or fail.
 *
 * Run with: npm run test:concurrency
 */
import { PrismaClient, type User } from "@prisma/client";
import bcrypt from "bcryptjs";
import { holdSeats, SeatConflictError } from "../src/lib/seats";

const prisma = new PrismaClient();
const RACERS = 8;

type Fixture = {
  eventId: string;
  seatId: string;
  venueId: string;
  userIds: string[];
  racers: User[];
};

async function createFixture(): Promise<Fixture> {
  const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const passwordHash = await bcrypt.hash("ConcurrencyTest123!", 10);
  return prisma.$transaction(async (tx) => {
    const organiser = await tx.user.create({
      data: { email: `race-organiser-${run}@test.local`, name: "Race Test Organiser", role: "ORGANISER", passwordHash },
    });
    const racers: User[] = [];
    for (let index = 0; index < RACERS; index += 1) {
      racers.push(await tx.user.create({
        data: { email: `race-customer-${index}-${run}@test.local`, name: `Race Customer ${index + 1}`, role: "CUSTOMER", passwordHash },
      }));
    }

    const venue = await tx.venue.create({
      data: { name: `Concurrency Test Venue ${run}`, city: "Test City", address: "Isolated test fixture" },
    });
    const category = await tx.seatCategory.create({
      data: { venueId: venue.id, name: "Standard", colour: "#38bdf8" },
    });
    const venueSeat = await tx.venueSeat.create({
      data: { venueId: venue.id, categoryId: category.id, rowLabel: "A", colNumber: 10 },
    });
    const event = await tx.event.create({
      data: {
        organiserId: organiser.id,
        venueId: venue.id,
        title: `A10 Concurrency Test ${run}`,
        type: "CONCERT",
        description: "Disposable test fixture",
        startsAt: new Date(Date.now() + 86_400_000),
      },
    });
    await tx.eventPricing.create({ data: { eventId: event.id, categoryId: category.id, price: 49900 } });
    const seat = await tx.seat.create({ data: { eventId: event.id, venueSeatId: venueSeat.id } });

    return {
      eventId: event.id,
      seatId: seat.id,
      venueId: venue.id,
      userIds: [organiser.id, ...racers.map((user) => user.id)],
      racers,
    };
  });
}

async function resetSeat(seatId: string) {
  await prisma.seat.update({
    where: { id: seatId },
    data: { status: "AVAILABLE", heldByUserId: null, holdRef: null, holdExpiresAt: null, bookingId: null },
  });
}

async function removeFixture(fixture: Fixture) {
  await prisma.event.delete({ where: { id: fixture.eventId } });
  await prisma.venue.delete({ where: { id: fixture.venueId } });
  await prisma.user.deleteMany({ where: { id: { in: fixture.userIds } } });
}

async function runRace(fixture: Fixture) {
  const { eventId, seatId, racers } = fixture;
  console.log(`Disposable event: ${eventId}`);
  console.log("Contested seat: A10\n");

  console.log(`TEST 1 — ${RACERS} DIFFERENT customers race for A10`);
  const race = await Promise.allSettled(
    racers.map((user) => holdSeats({ eventId, seatIds: [seatId], userId: user.id })),
  );
  const winners = race.filter((result) => result.status === "fulfilled");
  const conflicts = race.filter(
    (result) => result.status === "rejected" && result.reason instanceof SeatConflictError,
  );
  const unexpected = race.filter(
    (result) => result.status === "rejected" && !(result.reason instanceof SeatConflictError),
  );
  unexpected.forEach((result) => console.log(`    unexpected error: ${(result as PromiseRejectedResult).reason?.message}`));

  const contested = await prisma.seat.findUniqueOrThrow({ where: { id: seatId } });
  const firstPass = winners.length === 1
    && conflicts.length === RACERS - 1
    && unexpected.length === 0
    && contested.status === "HELD"
    && contested.heldByUserId !== null
    && contested.holdRef !== null;

  console.log(`    success=${winners.length}  seat-conflict=${conflicts.length}  unexpected=${unexpected.length}`);
  console.log(`    database state=${contested.status}  holders=${contested.heldByUserId ? 1 : 0}`);
  console.log(`    ${firstPass ? "PASS" : "FAIL"}\n`);

  console.log("TEST 2 — the SAME customer retries A10 concurrently");
  await resetSeat(seatId);
  const retries = await Promise.allSettled(
    Array.from({ length: 5 }, () => holdSeats({ eventId, seatIds: [seatId], userId: racers[0].id })),
  );
  const accepted = retries.filter(
    (result): result is PromiseFulfilledResult<{ holdRef: string; expiresAt: Date }> => result.status === "fulfilled",
  );
  const references = new Set(accepted.map((result) => result.value.holdRef));
  const afterRetry = await prisma.seat.findUniqueOrThrow({ where: { id: seatId } });
  const secondPass = accepted.length === 5
    && references.size === 1
    && afterRetry.status === "HELD"
    && afterRetry.heldByUserId === racers[0].id;

  console.log(`    accepted=${accepted.length}/5  distinct holdRefs=${references.size}`);
  console.log(`    database state=${afterRetry.status}  holder=Race Customer 1`);
  console.log(`    ${secondPass ? "PASS" : "FAIL"}\n`);
  return firstPass && secondPass;
}

async function main() {
  let fixture: Fixture | null = null;
  let passed = false;
  try {
    fixture = await createFixture();
    passed = await runRace(fixture);
  } finally {
    if (fixture) await removeFixture(fixture);
  }
  console.log(passed ? "ALL CONCURRENCY TESTS PASSED" : "CONCURRENCY TESTS FAILED");
  if (!passed) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
