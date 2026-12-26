import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import {
  RECEPTIONIST_SUBJECT,
  asUser,
  createTestBackend,
  openFrontOfficeShift,
  seedHotel,
  utcMidnightDaysFromNow,
} from "./testHelpers.test";

function overnightBooking(seed: Awaited<ReturnType<typeof seedHotel>>) {
  return {
    propertyId: seed.propertyId,
    roomId: seed.roomId,
    newGuest: { firstName: "Kemi", lastName: "Guest", phone: "08011111111" },
    checkInDate: utcMidnightDaysFromNow(2),
    checkOutDate: utcMidnightDaysFromNow(4),
    numberOfGuests: 2,
    rate: 25000,
    totalAmount: 50000,
    status: "confirmed" as const,
    source: "direct" as const,
  };
}

describe("submit key replay", () => {
  it("returns the first guest when the same click is retried", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    const desk = asUser(t, RECEPTIONIST_SUBJECT);
    const payload = {
      propertyId: seed.propertyId,
      firstName: "Ada",
      lastName: "Okoro",
      phone: "08022222222",
      clientRequestId: "guest-click-1",
    };

    const first = await desk.mutation(api.guests.createGuest, payload as never);
    const second = await desk.mutation(api.guests.createGuest, payload as never);

    expect(first.success).toBe(true);
    expect(second).toEqual(first);

    const guests = await t.run(async (ctx) => {
      return await ctx.db
        .query("guests")
        .withIndex("by_propertyId", (q) => q.eq("propertyId", seed.propertyId))
        .take(10);
    });
    expect(guests).toHaveLength(1);
  });

  it("creates a second guest when the click key changes", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    const desk = asUser(t, RECEPTIONIST_SUBJECT);

    const first = await desk.mutation(api.guests.createGuest, {
      propertyId: seed.propertyId,
      firstName: "Ada",
      lastName: "Okoro",
      clientRequestId: "guest-click-a",
    } as never);
    const second = await desk.mutation(api.guests.createGuest, {
      propertyId: seed.propertyId,
      firstName: "Ada",
      lastName: "Okoro",
      clientRequestId: "guest-click-b",
    } as never);

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(second.id).not.toBe(first.id);
  });

  it("does not keep a guest when a retried booking hits a room conflict", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);
    const desk = asUser(t, RECEPTIONIST_SUBJECT);

    const first = await desk.mutation(
      api.reservations.createReservation,
      overnightBooking(seed),
    );
    expect(first.success).toBe(true);

    const second = await desk.mutation(api.reservations.createReservation, {
      ...overnightBooking(seed),
      newGuest: { firstName: "Tunde", lastName: "Guest" },
    });
    expect(second.success).toBe(false);

    const guests = await t.run(async (ctx) => {
      return await ctx.db
        .query("guests")
        .withIndex("by_propertyId", (q) => q.eq("propertyId", seed.propertyId))
        .take(10);
    });
    expect(guests.map((guest) => guest.firstName)).toEqual(["Kemi"]);
  });
});
