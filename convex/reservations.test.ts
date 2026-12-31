import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import {
  ADMIN_SUBJECT,
  OTHER_PROPERTY_SUBJECT,
  RECEPTIONIST_SUBJECT,
  WAITER_SUBJECT,
  asUser,
  createTestBackend,
  openFrontOfficeShift,
  seedHotel,
  utcMidnightDaysFromNow,
} from "./testHelpers.test";

function overnightBooking(seed: Awaited<ReturnType<typeof seedHotel>>, roomId = seed.roomId) {
  return {
    propertyId: seed.propertyId,
    roomId,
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

describe("reservations access", () => {
  it("refuses a signed-out list request", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);

    await expect(
      t.query(api.reservations.getAllReservations, { propertyId: seed.propertyId }),
    ).rejects.toThrow("Not authenticated");
  });

  it("refuses a waiter who cannot read reservations", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);

    await expect(
      asUser(t, WAITER_SUBJECT).query(api.reservations.getAllReservations, {
        propertyId: seed.propertyId,
      }),
    ).rejects.toThrow("Unauthorized");
  });

  it("refuses a receptionist from another property", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);

    await expect(
      asUser(t, OTHER_PROPERTY_SUBJECT).query(api.reservations.getAllReservations, {
        propertyId: seed.propertyId,
      }),
    ).rejects.toThrow("Unauthorized: no access to this property");
  });

  it("lets a receptionist list reservations for their property", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);

    const result = await asUser(t, RECEPTIONIST_SUBJECT).query(
      api.reservations.getAllReservations,
      { propertyId: seed.propertyId },
    );

    expect(result).toMatchObject({ success: true, data: [] });
  });
});

describe("createReservation", () => {
  it("requires the receptionist to start a front-office shift", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);

    const result = await asUser(t, RECEPTIONIST_SUBJECT).mutation(
      api.reservations.createReservation,
      overnightBooking(seed),
    );

    expect(result).toMatchObject({
      success: false,
      message: "Start your front-office shift before working the desk.",
    });
  });

  it("creates an overnight booking for a receptionist on shift", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);

    const result = await asUser(t, RECEPTIONIST_SUBJECT).mutation(
      api.reservations.createReservation,
      overnightBooking(seed),
    );

    expect(result.success).toBe(true);
    expect(result.confirmationNumber).toMatch(/^RES-/);

    const listed = await asUser(t, RECEPTIONIST_SUBJECT).query(
      api.reservations.getAllReservations,
      { propertyId: seed.propertyId },
    );
    expect(listed.success).toBe(true);
    expect(listed.data).toHaveLength(1);
    expect(listed.data[0]).toMatchObject({
      roomId: seed.roomId,
      status: "confirmed",
      totalAmount: 50000,
      stayKind: "overnight",
    });
  });

  it("lets an administrator book against the property receptionist", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);

    const result = await asUser(t, ADMIN_SUBJECT).mutation(
      api.reservations.createReservation,
      overnightBooking(seed),
    );

    expect(result.success).toBe(true);
  });

  it("refuses a waiter creating a reservation", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);

    await expect(
      asUser(t, WAITER_SUBJECT).mutation(
        api.reservations.createReservation,
        overnightBooking(seed),
      ),
    ).rejects.toThrow("Unauthorized");
  });

  it("refuses a second overnight booking that shares a night", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);
    const desk = asUser(t, RECEPTIONIST_SUBJECT);

    const first = await desk.mutation(api.reservations.createReservation, overnightBooking(seed));
    expect(first.success).toBe(true);

    const second = await desk.mutation(api.reservations.createReservation, {
      ...overnightBooking(seed),
      newGuest: { firstName: "Tunde", lastName: "Guest" },
      checkInDate: utcMidnightDaysFromNow(3),
      checkOutDate: utcMidnightDaysFromNow(5),
    });

    expect(second).toMatchObject({
      success: false,
      message: "Room is already reserved for these dates",
    });
  });

  it("allows a booking that starts on the previous guest's departure date", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);
    const desk = asUser(t, RECEPTIONIST_SUBJECT);

    const first = await desk.mutation(api.reservations.createReservation, overnightBooking(seed));
    expect(first.success).toBe(true);

    const second = await desk.mutation(api.reservations.createReservation, {
      ...overnightBooking(seed),
      newGuest: { firstName: "Tunde", lastName: "Guest" },
      checkInDate: utcMidnightDaysFromNow(4),
      checkOutDate: utcMidnightDaysFromNow(6),
    });

    expect(second.success).toBe(true);
  });

  it("requires a payment method when a deposit is taken", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);

    const result = await asUser(t, RECEPTIONIST_SUBJECT).mutation(
      api.reservations.createReservation,
      { ...overnightBooking(seed), depositAmount: 10000 },
    );

    expect(result).toMatchObject({
      success: false,
      message: "Choose how the deposit was paid",
    });
  });

  it("records a cash deposit when the desk attests the cash", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);

    const result = await asUser(t, RECEPTIONIST_SUBJECT).mutation(
      api.reservations.createReservation,
      {
        ...overnightBooking(seed),
        depositAmount: 10000,
        paymentMethod: "cash",
        cashAttested: true,
      },
    );

    expect(result.success).toBe(true);

    const payments = await t.run(async (ctx) => {
      return await ctx.db
        .query("payments")
        .withIndex("by_reference", (q) =>
          q.eq("referenceType", "Reservation").eq("referenceId", result.id!),
        )
        .collect();
    });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      amount: 10000,
      paymentMethod: "cash",
      status: "completed",
    });
  });
});

describe("reservation lifecycle", () => {
  it("checks a confirmed guest in and marks the room occupied", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);
    const desk = asUser(t, RECEPTIONIST_SUBJECT);

    const created = await desk.mutation(api.reservations.createReservation, overnightBooking(seed));
    expect(created.success).toBe(true);

    const checkedIn = await desk.mutation(api.reservations.checkInReservation, {
      reservationId: created.id!,
    });
    expect(checkedIn.success).toBe(true);

    const room = await t.run(async (ctx) => ctx.db.get(seed.roomId));
    expect(room?.status).toBe("occupied");

    const reservation = await t.run(async (ctx) => ctx.db.get(created.id!));
    expect(reservation?.status).toBe("checked-in");
  });

  it("cancels a confirmed booking and leaves the room available", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);
    const desk = asUser(t, RECEPTIONIST_SUBJECT);

    const created = await desk.mutation(api.reservations.createReservation, overnightBooking(seed));
    expect(created.success).toBe(true);

    const cancelled = await desk.mutation(api.reservations.cancelReservation, {
      reservationId: created.id!,
    });
    expect(cancelled).toMatchObject({ success: true });

    const reservation = await t.run(async (ctx) => ctx.db.get(created.id!));
    expect(reservation?.status).toBe("cancelled");
    const room = await t.run(async (ctx) => ctx.db.get(seed.roomId));
    expect(room?.status).toBe("available");
  });

  it("refuses a new stay while the current guest is still checked in on checkout day", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);
    const desk = asUser(t, RECEPTIONIST_SUBJECT);
    const admin = asUser(t, ADMIN_SUBJECT);

    const created = await admin.mutation(api.reservations.createReservation, {
      ...overnightBooking(seed),
      checkInDate: utcMidnightDaysFromNow(-1),
      checkOutDate: utcMidnightDaysFromNow(0),
    });
    expect(created.success).toBe(true);

    const checkedIn = await desk.mutation(api.reservations.checkInReservation, {
      reservationId: created.id!,
    });
    expect(checkedIn.success).toBe(true);

    const blocked = await desk.mutation(api.reservations.createReservation, {
      ...overnightBooking(seed),
      newGuest: { firstName: "Tunde", lastName: "Guest" },
      checkInDate: utcMidnightDaysFromNow(0),
      checkOutDate: utcMidnightDaysFromNow(2),
    });
    expect(blocked).toMatchObject({
      success: false,
      message: "Room is occupied until the current guest checks out",
    });
  });

  it("refuses check-in of a later booking while an overstaying guest is still in the room", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);
    const desk = asUser(t, RECEPTIONIST_SUBJECT);
    const admin = asUser(t, ADMIN_SUBJECT);

    const first = await admin.mutation(api.reservations.createReservation, {
      ...overnightBooking(seed),
      checkInDate: utcMidnightDaysFromNow(-7),
      checkOutDate: utcMidnightDaysFromNow(-5),
    });
    expect(first.success).toBe(true);
    expect(
      (await desk.mutation(api.reservations.checkInReservation, { reservationId: first.id! })).success,
    ).toBe(true);

    const laterId = await t.run(async (ctx) => {
      const firstStay = await ctx.db.get(first.id!);
      if (!firstStay) throw new Error("First stay missing");
      const now = Date.now();
      return await ctx.db.insert("reservations", {
        propertyId: seed.propertyId,
        roomId: seed.roomId,
        guestId: firstStay.guestId,
        confirmationNumber: "RES-LATER-CHECKIN",
        checkInDate: utcMidnightDaysFromNow(0),
        checkOutDate: utcMidnightDaysFromNow(2),
        numberOfGuests: 1,
        rate: 25000,
        totalAmount: 50000,
        status: "confirmed",
        stayKind: "overnight",
        createdAt: now,
        updatedAt: now,
      });
    });

    const blockedCreate = await desk.mutation(api.reservations.createReservation, {
      ...overnightBooking(seed),
      newGuest: { firstName: "Tunde", lastName: "Guest" },
      checkInDate: utcMidnightDaysFromNow(0),
      checkOutDate: utcMidnightDaysFromNow(2),
    });
    expect(blockedCreate).toMatchObject({
      success: false,
      message: "Room is occupied until the current guest checks out",
    });

    const blockedCheckIn = await desk.mutation(api.reservations.checkInReservation, {
      reservationId: laterId,
    });
    expect(blockedCheckIn).toMatchObject({
      success: false,
      message: "Room is occupied until the current guest checks out",
    });
  });

  it("still sees a checked-in guest when the room has a long cancelled history", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);
    const desk = asUser(t, RECEPTIONIST_SUBJECT);
    const admin = asUser(t, ADMIN_SUBJECT);

    await t.run(async (ctx) => {
      const now = Date.now();
      const guestId = await ctx.db.insert("guests", {
        propertyId: seed.propertyId,
        firstName: "History",
        lastName: "Guest",
        createdAt: now,
        updatedAt: now,
      });
      for (let i = 0; i < 500; i++) {
        await ctx.db.insert("reservations", {
          propertyId: seed.propertyId,
          roomId: seed.roomId,
          guestId,
          confirmationNumber: `RES-OLD-${i}`,
          checkInDate: utcMidnightDaysFromNow(-40),
          checkOutDate: utcMidnightDaysFromNow(-38),
          numberOfGuests: 1,
          rate: 25000,
          totalAmount: 50000,
          status: "cancelled",
          stayKind: "overnight",
          createdAt: now,
          updatedAt: now,
        });
      }
    });

    const first = await admin.mutation(api.reservations.createReservation, {
      ...overnightBooking(seed),
      checkInDate: utcMidnightDaysFromNow(-7),
      checkOutDate: utcMidnightDaysFromNow(-5),
    });
    expect(first.success).toBe(true);
    expect(
      (await desk.mutation(api.reservations.checkInReservation, { reservationId: first.id! })).success,
    ).toBe(true);

    const laterId = await t.run(async (ctx) => {
      const firstStay = await ctx.db.get(first.id!);
      if (!firstStay) throw new Error("First stay missing");
      const now = Date.now();
      return await ctx.db.insert("reservations", {
        propertyId: seed.propertyId,
        roomId: seed.roomId,
        guestId: firstStay.guestId,
        confirmationNumber: "RES-LATER-HISTORY",
        checkInDate: utcMidnightDaysFromNow(0),
        checkOutDate: utcMidnightDaysFromNow(2),
        numberOfGuests: 1,
        rate: 25000,
        totalAmount: 50000,
        status: "confirmed",
        stayKind: "overnight",
        createdAt: now,
        updatedAt: now,
      });
    });

    const blockedCheckIn = await desk.mutation(api.reservations.checkInReservation, {
      reservationId: laterId,
    });
    expect(blockedCheckIn).toMatchObject({
      success: false,
      message: "Room is occupied until the current guest checks out",
    });
  }, 20000);

  it("releases a vacant room to available after inspection even if status was left occupied", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);
    const desk = asUser(t, RECEPTIONIST_SUBJECT);
    const admin = asUser(t, ADMIN_SUBJECT);

    const created = await desk.mutation(api.reservations.createReservation, overnightBooking(seed));
    expect(created.success).toBe(true);
    expect(
      (await desk.mutation(api.reservations.checkInReservation, { reservationId: created.id! })).success,
    ).toBe(true);
    expect(
      (await desk.mutation(api.reservations.checkOutReservation, { reservationId: created.id! })).success,
    ).toBe(true);

    await t.run(async (ctx) => {
      await ctx.db.patch(seed.roomId, { status: "occupied", updatedAt: Date.now() });
    });

    const tasks = await admin.query(api.housekeepingTasks.getAllHousekeepingTasks, {
      propertyId: seed.propertyId,
      board: "open",
    });
    const checkout = tasks.data.find((task) => task.taskType === "checkout" && task.roomId === seed.roomId);
    expect(checkout).toBeTruthy();
    expect(checkout?.reservationId).toBe(created.id);

    const cleaned = await admin.mutation(api.housekeepingTasks.updateHousekeepingTask, {
      taskId: checkout!._id,
      status: "completed",
    });
    expect(cleaned.success).toBe(true);

    const afterClean = await admin.query(api.housekeepingTasks.getAllHousekeepingTasks, {
      propertyId: seed.propertyId,
      board: "open",
    });
    const inspection = afterClean.data.find(
      (task) => task.taskType === "inspection" && task.roomId === seed.roomId,
    );
    expect(inspection).toBeTruthy();

    const passed = await admin.mutation(api.housekeepingTasks.updateHousekeepingTask, {
      taskId: inspection!._id,
      status: "completed",
    });
    expect(passed.success).toBe(true);

    const room = await t.run(async (ctx) => ctx.db.get(seed.roomId));
    expect(room?.status).toBe("available");
    const reservation = await t.run(async (ctx) => ctx.db.get(created.id!));
    expect(reservation?.status).toBe("checked-out");
  });

  it("hides a reservation from a signed-out reader", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    await openFrontOfficeShift(t, seed);

    const created = await asUser(t, RECEPTIONIST_SUBJECT).mutation(
      api.reservations.createReservation,
      overnightBooking(seed),
    );
    expect(created.success).toBe(true);

    const hidden = await t.query(api.reservations.getReservation, {
      reservationId: created.id!,
    });
    expect(hidden).toMatchObject({
      success: false,
      data: null,
      message: "Not authenticated",
    });
  });
});
