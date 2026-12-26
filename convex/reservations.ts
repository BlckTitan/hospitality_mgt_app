import { internalMutation, MutationCtx, QueryCtx } from './_generated/server';
import { v } from 'convex/values';
import { Id } from './_generated/dataModel';
import { requirePermission, tryRequirePermission, AuthContext, isAdministratorAtProperty } from './lib/rbac';
import { resolveDeskOperator } from './lib/deskOperator';
import { peopleSearchName } from './lib/searchNames';
import { maybeCreateCheckoutOnCheckOut, maybeCreateStayoverOnCheckIn, roomSaleBlockMessage } from './lib/taskAssignment';
import { propertyTimeZone, localDayBounds } from './lib/billingPeriods';
import { zonedWallTimeToUtc } from './lib/rotation';
import {
  HOUR_MS,
  MAY_EXTEND_LEAD_DAYS,
  addDateKey,
  dateKeySpan,
  isShortStay,
  checkedInStayBlocksNewStay,
  overnightBlocksShortStay,
  overnightCheckoutAfterNights,
  overnightCheckoutInstant,
  overnightNightCount,
  overnightNightsOverlap,
  rangesOverlap,
  reminderDaysOf,
  shortStayRateFor,
  stayCalendarKey,
  stayKindOf,
} from './lib/stays';
import { agreedNightly, overnightTotal, shortenOvernightToDeparture } from './lib/lodgingRevenue';
import { checkInRoomSettlement, collectionRefusal, depositAboveStay, incidentalTotal, loadDeskPaymentSummaries, loadStaySettlement, MONEY_EPSILON, reconcileStay, roundMoney } from './lib/staySettlement';
import { recordAudit } from './lib/audit';
import { resolvedTransactionRef } from './lib/paymentReference';
import { mutation, query } from './lib/functions';
import { roomOccupiedByStay, syncRoomOccupancy } from './lib/roomOccupancy';

function generateConfirmationNumber(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear().toString().slice(-2);
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const day = date.getDate().toString().padStart(2, '0');
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `RES-${year}${month}${day}-${random}`;
}

function isBlockingStatus(status: string): boolean {
  return status === 'pending' || status === 'confirmed' || status === 'checked-in';
}

/** Overnight: calendar day before today. Short stay: earlier than midnight today in the property timezone. */
function checkInStartsBeforeToday(
  stayKind: 'overnight' | 'short',
  checkInDate: number,
  timeZone: string,
  now: number,
): boolean {
  const todayKey = localDayBounds(now, timeZone).dateKey;
  if (stayKind === 'overnight') {
    return stayCalendarKey(checkInDate, timeZone) < todayKey;
  }
  const startOfToday = zonedWallTimeToUtc(`${todayKey}T00:00`, timeZone);
  if (startOfToday == null) {
    return localDayBounds(checkInDate, timeZone).dateKey < todayKey;
  }
  return checkInDate < startOfToday;
}

async function resolveDeskActor(
  ctx: MutationCtx | QueryCtx,
  userId?: Id<'users'>,
  employeeId?: Id<'staffs'>,
) {
  if (!userId && !employeeId) return null;
  const [user, staff] = await Promise.all([
    userId ? ctx.db.get(userId) : null,
    employeeId ? ctx.db.get(employeeId) : null,
  ]);
  if (!user && !staff) return null;
  return {
    _id: user?._id,
    name: staff
      ? `${staff.firstName} ${staff.lastName}`.trim()
      : (user?.name || user?.email || 'Staff'),
    email: user?.email,
  };
}

const deskActorArgs = {
  /** Receptionist an administrator is working for. Ignored for the receptionist on shift. */
  deskUserId: v.optional(v.id('users')),
};

async function guardFrontOffice(
  ctx: MutationCtx,
  auth: AuthContext,
  propertyId: Id<'properties'>,
  deskUserId?: Id<'users'>,
) {
  return await resolveDeskOperator(ctx, { auth, propertyId, deskUserId });
}

async function bookingConflict(
  ctx: MutationCtx,
  args: {
    roomId: Id<'rooms'>;
    stayKind: 'overnight' | 'short';
    checkInDate: number;
    checkOutDate: number;
    timeZone: string;
    excludeId?: Id<'reservations'>;
    checkingIn?: boolean;
    now?: number;
  },
): Promise<string | null> {
  const now = args.now ?? Date.now();
  const existing = await ctx.db
    .query('reservations')
    .withIndex('by_roomId', (q) => q.eq('roomId', args.roomId))
    .collect();
  const others = existing.filter((row) => row._id !== args.excludeId && isBlockingStatus(row.status));

  if (args.checkingIn && others.some((row) => row.status === 'checked-in')) {
    return 'Room is occupied until the current guest checks out';
  }

  for (const row of others) {
    if (
      row.status === 'checked-in' &&
      checkedInStayBlocksNewStay(
        row,
        { stayKind: args.stayKind, checkInDate: args.checkInDate, checkOutDate: args.checkOutDate },
        args.timeZone,
        now,
      )
    ) {
      return 'Room is occupied until the current guest checks out';
    }
  }

  if (args.stayKind === 'short' || args.checkingIn) {
    const block = await roomSaleBlockMessage(ctx, args.roomId);
    if (block) return block;
  }

  if (args.stayKind === 'short') {
    for (const row of others) {
      if (isShortStay(row) && rangesOverlap(row.checkInDate, row.checkOutDate, args.checkInDate, args.checkOutDate)) {
        return 'Room already has a short stay at this time';
      }
      if (overnightBlocksShortStay(row, args.checkInDate, args.checkOutDate, args.timeZone, now)) {
        return 'This room is reserved for an overnight stay and cannot be used for a short stay';
      }
    }
    return null;
  }

  const overlap = others.find((row) =>
    isShortStay(row)
      ? rangesOverlap(row.checkInDate, row.checkOutDate, args.checkInDate, args.checkOutDate)
      : overnightNightsOverlap(
          row.checkInDate,
          row.checkOutDate,
          args.checkInDate,
          args.checkOutDate,
          args.timeZone,
        ),
  );
  if (overlap) return 'Room is already reserved for these dates';
  return null;
}

async function pricedShortStay(
  ctx: MutationCtx,
  roomTypeId: Id<'roomTypes'>,
  durationHours: number | undefined,
  checkInDate: number,
  quotedAmount?: number,
): Promise<{ hours: number; checkOutDate: number; amount: number } | { error: string }> {
  if (durationHours === undefined || !Number.isInteger(durationHours) || durationHours < 1 || durationHours > 7) {
    return { error: 'Choose a short stay of 1 to 7 hours' };
  }
  const checkOutDate = checkInDate + durationHours * HOUR_MS;
  if (durationHours === 1) {
    const rate = await shortStayRateFor(ctx, roomTypeId, durationHours);
    if (!rate || rate.amount <= 0) {
      return { error: 'No price is set for a 1-hour stay on this room type' };
    }
    return { hours: durationHours, checkOutDate, amount: rate.amount };
  }
  const amount = roundMoney(quotedAmount ?? NaN);
  if (amount <= 0) {
    return { error: 'Enter a price greater than 0 for this short stay' };
  }
  return { hours: durationHours, checkOutDate, amount };
}

async function allocateConfirmationNumber(ctx: MutationCtx, timestamp: number): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const confirmationNumber = generateConfirmationNumber(timestamp + attempt);
    const clash = await ctx.db
      .query('reservations')
      .withIndex('by_confirmationNumber', (q) => q.eq('confirmationNumber', confirmationNumber))
      .first();
    if (!clash) return confirmationNumber;
  }
  return `RES-${timestamp}`;
}

export const getAllReservations = query({
  access: { permission: 'reservations.read', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    try {
      const reservations = await ctx.db
        .query('reservations')
        .withIndex('by_propertyId_and_createdAt', (q) => q.eq('propertyId', args.propertyId))
        .order('desc')
        .take(2000);

      const reservationsWithDetails = await Promise.all(
        reservations.map(async (reservation) => {
          const guest = await ctx.db.get(reservation.guestId);
          const room = await ctx.db.get(reservation.roomId);
          const roomType = room ? await ctx.db.get(room.roomTypeId) : null;
          const bookedBy = await resolveDeskActor(
            ctx,
            reservation.bookedByUserId,
            reservation.bookedByEmployeeId,
          );

          return {
            ...reservation,
            guest,
            room: room ? { ...room, roomType } : null,
            bookedBy,
            settlement: await loadStaySettlement(ctx, reservation),
            deskPayments: await loadDeskPaymentSummaries(ctx, reservation._id),
          };
        })
      );

      return { success: true, data: reservationsWithDetails };
    } catch (error) {
      console.log(`Failed to fetch reservations: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch reservations' };
    }
  },
});

export const getReservation = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { reservationId: v.id('reservations') },
  handler: async (ctx, args) => {
    try {
      const reservation = await ctx.db.get(args.reservationId);
      if (!reservation) {
        return { success: false, data: null, message: 'Reservation not found' };
      }
      const allowed = await tryRequirePermission(ctx, 'reservations.read', reservation.propertyId);
      if (!allowed) {
        const identity = await ctx.auth.getUserIdentity();
        return {
          success: false,
          data: null,
          message: identity
            ? 'You do not have access to this reservation'
            : 'Not authenticated',
        };
      }
      const guest = await ctx.db.get(reservation.guestId);
      const room = await ctx.db.get(reservation.roomId);
      const roomType = room ? await ctx.db.get(room.roomTypeId) : null;
      const property = await ctx.db.get(reservation.propertyId);
      const [bookedBy, checkedInBy, checkedOutBy, retainerFollowedUpBy] = await Promise.all([
        resolveDeskActor(ctx, reservation.bookedByUserId, reservation.bookedByEmployeeId),
        resolveDeskActor(ctx, reservation.checkedInByUserId, reservation.checkedInByEmployeeId),
        resolveDeskActor(ctx, reservation.checkedOutByUserId, reservation.checkedOutByEmployeeId),
        resolveDeskActor(ctx, reservation.retainerFollowedUpByUserId, reservation.retainerFollowedUpByEmployeeId),
      ]);
      const payments = await ctx.db
        .query('payments')
        .withIndex('by_reference', (q) =>
          q.eq('referenceType', 'Reservation').eq('referenceId', args.reservationId),
        )
        .collect();
      const evidenceRows = await ctx.db
        .query('reservationPaymentDocuments')
        .withIndex('by_reservationId', (q) => q.eq('reservationId', args.reservationId))
        .collect();
      const paymentsWithEvidence = await Promise.all(
        payments.map(async (payment) => {
          const evidence = evidenceRows.find((row) => row.paymentId === payment._id) ?? null;
          const fileUrl =
            evidence?.storageId ? await ctx.storage.getUrl(evidence.storageId) : null;
          return { ...payment, evidence: evidence ? { ...evidence, fileUrl } : null };
        }),
      );
      const settlement = reconcileStay({
        totalAmount: reservation.totalAmount,
        depositAmount: reservation.depositAmount,
        checkedInAt: reservation.checkedInAt,
        checkedOutAt: reservation.checkedOutAt,
        payments,
      });

      return {
        success: true,
        data: {
          ...reservation,
          guest,
          room: room ? { ...room, roomType } : null,
          property,
          bookedBy,
          checkedInBy,
          checkedOutBy,
          retainerFollowedUpBy,
          payments: paymentsWithEvidence,
          paidTotal: settlement.counterReceived,
          settlement,
        },
      };
    } catch (error) {
      console.log(`Failed to fetch reservation: ${error}`);
      return { success: false, data: null, message: 'Failed to fetch reservation' };
    }
  },
});

const newGuestValidator = v.object({
  firstName: v.string(),
  lastName: v.string(),
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
});

const paymentMethodValidator = v.union(
  v.literal('cash'),
  v.literal('card'),
  v.literal('bank_transfer'),
  v.literal('other'),
);

const paymentEvidenceArgs = {
  cashAttested: v.optional(v.boolean()),
  transactionRefLastDigits: v.optional(v.string()),
  evidenceNote: v.optional(v.string()),
};

type PaymentEvidenceInput = {
  cashAttested?: boolean;
  transactionRefLastDigits?: string;
  evidenceNote?: string;
};

function validatePaymentEvidence(
  amount: number,
  paymentMethod: 'cash' | 'card' | 'bank_transfer' | 'other',
  evidence: PaymentEvidenceInput,
): string | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (paymentMethod === 'cash') {
    if (!evidence.cashAttested) {
      return 'Confirm cash was received and counted before recording payment';
    }
    return null;
  }
  const resolved = resolvedTransactionRef(paymentMethod, evidence.transactionRefLastDigits);
  if (resolved && 'error' in resolved) return resolved.error;
  if (!resolved) {
    return 'Enter the last 4 digits from the POS printout or sending account before recording payment';
  }
  return null;
}

export const createReservation = mutation({
  access: { permission: 'reservations.create', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    roomId: v.id('rooms'),
    /** Existing guest, or omit when creating with `newGuest`. */
    guestId: v.optional(v.id('guests')),
    /** Inline guest profile for find-or-create booking. */
    newGuest: v.optional(newGuestValidator),
    /** Contact details shown after an existing guest is chosen. Saved onto that guest. */
    guestProfile: v.optional(newGuestValidator),
    checkInDate: v.number(),
    checkOutDate: v.optional(v.number()),
    numberOfGuests: v.number(),
    rate: v.number(),
    totalAmount: v.number(),
    depositAmount: v.optional(v.number()),
    paymentMethod: v.optional(paymentMethodValidator),
    ...paymentEvidenceArgs,
    status: v.union(v.literal('pending'), v.literal('confirmed')),
    source: v.optional(v.union(v.literal("direct"), v.literal("ota"), v.literal("walk-in"), v.literal("phone"), v.literal("other"))),
    specialRequests: v.optional(v.string()),
    stayKind: v.optional(v.union(v.literal('overnight'), v.literal('short'))),
    durationHours: v.optional(v.number()),
    mayExtend: v.optional(v.boolean()),
    ...deskActorArgs,
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const duty = await guardFrontOffice(ctx, auth, args.propertyId, args.deskUserId);
    if (duty.ok === false) return { success: false, message: duty.message };
    try {
      const hasExisting = Boolean(args.guestId);
      const hasNew = Boolean(args.newGuest);
      if (hasExisting === hasNew) {
        return {
          success: false,
          message: 'Provide either an existing guest or new guest details',
        };
      }

      const stayKind = args.stayKind ?? 'overnight';
      const room = await ctx.db.get(args.roomId);
      if (!room) {
        return { success: false, message: 'Room does not exist' };
      }
      if (room.propertyId !== args.propertyId) {
        return { success: false, message: 'Room does not belong to this property' };
      }
      if (!room.isActive) {
        return { success: false, message: 'Room is inactive' };
      }
      if (room.status === 'out-of-order' || room.status === 'maintenance') {
        return { success: false, message: 'Room is not available for booking' };
      }
      await syncRoomOccupancy(ctx, args.roomId);

      const roomType = await ctx.db.get(room.roomTypeId);
      if (roomType && args.numberOfGuests > roomType.maxOccupancy) {
        return { success: false, message: `Guest count exceeds max occupancy (${roomType.maxOccupancy})` };
      }

      const property = await ctx.db.get(args.propertyId);
      const timeZone = propertyTimeZone(property);
      let checkOutDate = args.checkOutDate ?? 0;
      let rate = args.rate;
      let totalAmount = args.totalAmount;
      let durationHours: number | undefined;
      if (stayKind === 'short') {
        const priced = await pricedShortStay(ctx, room.roomTypeId, args.durationHours, args.checkInDate, args.rate);
        if ('error' in priced) return { success: false, message: priced.error };
        checkOutDate = priced.checkOutDate;
        rate = priced.amount;
        totalAmount = priced.amount;
        durationHours = priced.hours;
      } else {
        checkOutDate = overnightCheckoutInstant(checkOutDate, timeZone);
        const nights = overnightNightCount(args.checkInDate, checkOutDate, timeZone);
        if (nights < 1) {
          return { success: false, message: 'Check-out date must be after check-in date' };
        }
        if (!Number.isFinite(rate) || rate < 0) {
          return { success: false, message: 'Nightly rate cannot be negative' };
        }
        totalAmount = overnightTotal(rate, nights);
      }

      const depositError = depositAboveStay(
        args.depositAmount,
        totalAmount,
        undefined,
        !(stayKind === 'short' && durationHours === 1),
        stayKind === 'short' ? 'Deposit cannot be more than the stay charge.' : undefined,
      );
      if (depositError) return { success: false, message: depositError };

      const depositAmount = args.depositAmount ?? 0;
      if (depositAmount > 0) {
        if (!args.paymentMethod) {
          return { success: false, message: 'Choose how the deposit was paid' };
        }
        const evidenceError = validatePaymentEvidence(depositAmount, args.paymentMethod, args);
        if (evidenceError) return { success: false, message: evidenceError };
      }

      const now = Date.now();
      if (
        !isAdministratorAtProperty(auth, args.propertyId) &&
        checkInStartsBeforeToday(stayKind, args.checkInDate, timeZone, now)
      ) {
        return {
          success: false,
          message: stayKind === 'short'
            ? 'Start time cannot be before today'
            : 'Check-in date cannot be in the past',
        };
      }

      if (isBlockingStatus(args.status)) {
        const conflict = await bookingConflict(ctx, {
          roomId: args.roomId,
          stayKind,
          checkInDate: args.checkInDate,
          checkOutDate,
          timeZone,
        });
        if (conflict) return { success: false, message: conflict };
      }

      let guestId: Id<'guests'>;

      if (args.newGuest) {
        const firstName = args.newGuest.firstName.trim();
        const lastName = args.newGuest.lastName.trim();
        if (firstName.length < 2 || lastName.length < 2) {
          return { success: false, message: 'Guest first and last name are required' };
        }
        const email = args.newGuest.email?.trim() || undefined;
        const phone = args.newGuest.phone?.trim() || undefined;
        guestId = await ctx.db.insert('guests', {
          propertyId: args.propertyId,
          firstName,
          lastName,
          email,
          phone,
          searchName: peopleSearchName(firstName, lastName),
          createdAt: now,
          updatedAt: now,
        });
      } else {
        const guest = await ctx.db.get(args.guestId!);
        if (!guest) {
          return { success: false, message: 'Guest does not exist' };
        }
        if (guest.propertyId !== args.propertyId) {
          return { success: false, message: 'Guest does not belong to this property' };
        }
        guestId = args.guestId!;
        if (args.guestProfile) {
          const firstName = args.guestProfile.firstName.trim();
          const lastName = args.guestProfile.lastName.trim();
          if (firstName.length < 2 || lastName.length < 2) {
            return { success: false, message: 'Guest first and last name are required' };
          }
          const email = args.guestProfile.email?.trim() || undefined;
          const phone = args.guestProfile.phone?.trim() || undefined;
          await ctx.db.patch(guestId, {
            firstName,
            lastName,
            email,
            phone,
            searchName: peopleSearchName(firstName, lastName),
            updatedAt: now,
          });
        }
      }

      const confirmationNumber = await allocateConfirmationNumber(ctx, now);

      const reservationId = await ctx.db.insert('reservations', {
        propertyId: args.propertyId,
        roomId: args.roomId,
        guestId,
        confirmationNumber,
        checkInDate: args.checkInDate,
        checkOutDate,
        numberOfGuests: args.numberOfGuests,
        rate,
        totalAmount,
        depositAmount: args.depositAmount,
        status: args.status,
        source: args.source,
        specialRequests: args.specialRequests,
        stayKind,
        ...(durationHours ? { durationHours } : {}),
        ...(stayKind === 'overnight' && args.mayExtend ? { mayExtend: true } : {}),
        bookedByUserId: duty.operator.userId,
        ...(duty.operator.staffId ? { bookedByEmployeeId: duty.operator.staffId } : {}),
        ...(duty.operator.shiftId ? { bookedShiftId: duty.operator.shiftId } : {}),
        createdAt: now,
        updatedAt: now,
      });

      await syncRoomOccupancy(ctx, args.roomId);

      if (depositAmount > 0 && args.paymentMethod) {
        const posted = await recordReservationPayment(ctx, {
          propertyId: args.propertyId,
          reservationId,
          amount: depositAmount,
          paymentMethod: args.paymentMethod,
          createdBy: duty.operator.userId,
          ...(duty.operator.shiftId ? { shiftId: duty.operator.shiftId } : {}),
          includedInDeposit: true,
          cashAttested: args.cashAttested,
          transactionRefLastDigits: args.transactionRefLastDigits,
          evidenceNote: args.evidenceNote,
        });
        if (posted && 'error' in posted) {
          return { success: false, message: posted.error };
        }
      }

      await recordAudit(ctx, {
        propertyId: args.propertyId,
        category: 'reservation',
        action: 'reservation.created',
        summary: `Created reservation ${confirmationNumber}`,
        entityType: 'reservations',
        entityId: reservationId,
        actorUserId: duty.operator.userId,
        changes: {
          after: {
            confirmationNumber,
            status: args.status,
            totalAmount,
            depositAmount: args.depositAmount ?? null,
            ...(depositAmount > 0 && args.paymentMethod ? { paymentMethod: args.paymentMethod } : {}),
            roomId: args.roomId,
          },
        },
      });

      return { success: true, message: 'Reservation created successfully', id: reservationId, confirmationNumber, guestId };
    } catch (error) {
      console.log(`Failed to create reservation: ${error}`);
      return { success: false, message: 'Failed to create reservation' };
    }
  },
});

async function recordReservationPayment(
  ctx: MutationCtx,
  args: {
    propertyId: Id<'properties'>;
    reservationId: Id<'reservations'>;
    amount: number;
    paymentMethod: 'cash' | 'card' | 'bank_transfer' | 'other';
    createdBy: Id<'users'>;
    shiftId?: Id<'shifts'>;
    includedInDeposit?: boolean;
  } & PaymentEvidenceInput,
): Promise<{ paymentId: Id<'payments'> } | { error: string } | null> {
  if (!Number.isFinite(args.amount) || args.amount <= 0) return null;

  const evidenceError = validatePaymentEvidence(args.amount, args.paymentMethod, args);
  if (evidenceError) return { error: evidenceError };

  const resolvedRef =
    args.paymentMethod === 'cash'
      ? null
      : resolvedTransactionRef(args.paymentMethod, args.transactionRefLastDigits);
  if (resolvedRef && 'error' in resolvedRef) return { error: resolvedRef.error };

  const now = Date.now();
  const paymentId = await ctx.db.insert('payments', {
    propertyId: args.propertyId,
    paymentType: 'reservation',
    referenceType: 'Reservation',
    referenceId: args.reservationId,
    amount: args.amount,
    paymentMethod: args.paymentMethod,
    status: 'completed',
    paidAt: now,
    createdBy: args.createdBy,
    createdAt: now,
    includedInDeposit: args.includedInDeposit === true,
    ...(args.shiftId ? { shiftId: args.shiftId } : {}),
    ...(resolvedRef && !('error' in resolvedRef)
      ? {
          transactionRefKind: resolvedRef.transactionRefKind,
          transactionRefLastDigits: resolvedRef.transactionRefLastDigits,
        }
      : {}),
  });

  await recordAudit(ctx, {
    propertyId: args.propertyId,
    category: 'finance',
    action: 'finance.payment',
    summary: `Recorded reservation payment of ${args.amount} by ${args.paymentMethod}`,
    entityType: 'payments',
    entityId: paymentId,
    actorUserId: args.createdBy,
    changes: {
      after: {
        amount: args.amount,
        paymentMethod: args.paymentMethod,
        reservationId: args.reservationId,
        ...(resolvedRef && !('error' in resolvedRef)
          ? {
              transactionRefKind: resolvedRef.transactionRefKind,
              transactionRefLastDigits: resolvedRef.transactionRefLastDigits,
            }
          : {}),
      },
    },
  });

  if (args.paymentMethod === 'cash') {
    await ctx.db.insert('reservationPaymentDocuments', {
      reservationId: args.reservationId,
      paymentId,
      kind: 'cash_attestation',
      note: args.evidenceNote?.trim() || 'Cash received and counted at front desk',
      uploadedBy: args.createdBy,
      createdAt: now,
    });
  } else if (resolvedRef && !('error' in resolvedRef)) {
    await ctx.db.insert('reservationPaymentDocuments', {
      reservationId: args.reservationId,
      paymentId,
      kind: 'transaction_ref',
      transactionRefKind: resolvedRef.transactionRefKind,
      transactionRefLastDigits: resolvedRef.transactionRefLastDigits,
      note: args.evidenceNote,
      uploadedBy: args.createdBy,
      createdAt: now,
    });
  }

  return { paymentId };
}

export const updateReservation = mutation({
  access: { permission: 'reservations.update' },
  args: {
    reservationId: v.id('reservations'),
    roomId: v.id('rooms'),
    checkInDate: v.number(),
    checkOutDate: v.number(),
    numberOfGuests: v.number(),
    rate: v.number(),
    totalAmount: v.number(),
    depositAmount: v.optional(v.number()),
    paymentMethod: v.optional(paymentMethodValidator),
    ...paymentEvidenceArgs,
    source: v.optional(v.union(v.literal("direct"), v.literal("ota"), v.literal("walk-in"), v.literal("phone"), v.literal("other"))),
    specialRequests: v.optional(v.string()),
    durationHours: v.optional(v.number()),
    mayExtend: v.optional(v.boolean()),
    ...deskActorArgs,
  },
  handler: async (ctx, args) => {
    const existingReservation = await ctx.db.get(args.reservationId);

    if (!existingReservation) {
      return { success: false, message: 'Reservation does not exist' };
    }

    const auth = await requirePermission(ctx, 'reservations.update', existingReservation.propertyId);
    const duty = await guardFrontOffice(ctx, auth, existingReservation.propertyId, args.deskUserId);
    if (duty.ok === false) return { success: false, message: duty.message };

    try {
      if (existingReservation.status === 'checked-out' || existingReservation.status === 'cancelled') {
        return { success: false, message: 'Checked-out or cancelled reservations cannot be edited' };
      }

      const room = await ctx.db.get(args.roomId);
      if (!room) {
        return { success: false, message: 'Room does not exist' };
      }
      if (room.propertyId !== existingReservation.propertyId) {
        return { success: false, message: 'Room does not belong to this property' };
      }
      if (!room.isActive) {
        return { success: false, message: 'Room is inactive' };
      }
      const stayingInSameRoom =
        existingReservation.roomId === args.roomId && existingReservation.status === 'checked-in';
      if (
        (room.status === 'out-of-order' || room.status === 'maintenance') &&
        !stayingInSameRoom
      ) {
        return { success: false, message: 'Room is not available for booking' };
      }

      const roomType = await ctx.db.get(room.roomTypeId);
      if (roomType && args.numberOfGuests > roomType.maxOccupancy) {
        return { success: false, message: `Guest count exceeds max occupancy (${roomType.maxOccupancy})` };
      }

      const stayKind = stayKindOf(existingReservation);
      const property = await ctx.db.get(existingReservation.propertyId);
      const timeZone = propertyTimeZone(property);
      let checkOutDate = args.checkOutDate;
      let rate = args.rate;
      let totalAmount = args.totalAmount;
      let durationHours = existingReservation.durationHours;
      if (stayKind === 'short') {
        const hours = args.durationHours ?? existingReservation.durationHours;
        const priced = await pricedShortStay(ctx, room.roomTypeId, hours, args.checkInDate, args.rate);
        if ('error' in priced) return { success: false, message: priced.error };
        checkOutDate = priced.checkOutDate;
        rate = priced.amount;
        totalAmount = priced.amount;
        durationHours = priced.hours;
      } else {
        checkOutDate = overnightCheckoutInstant(checkOutDate, timeZone);
        const nights = overnightNightCount(args.checkInDate, checkOutDate, timeZone);
        if (nights < 1) {
          return { success: false, message: 'Check-out date must be after check-in date' };
        }
        if (!Number.isFinite(rate) || rate < 0) {
          return { success: false, message: 'Nightly rate cannot be negative' };
        }
        totalAmount = overnightTotal(rate, nights);
      }

      const depositError = depositAboveStay(
        args.depositAmount,
        totalAmount,
        existingReservation.depositAmount,
        !(stayKind === 'short' && durationHours === 1),
        stayKind === 'short' ? 'Deposit cannot be more than the stay charge.' : undefined,
      );
      if (depositError) return { success: false, message: depositError };

      const previousDeposit = existingReservation.depositAmount ?? 0;
      const nextDeposit = args.depositAmount ?? 0;
      const depositIncrease = Math.round((nextDeposit - previousDeposit) * 100) / 100;
      if (depositIncrease > 0.009) {
        if (!args.paymentMethod) {
          return { success: false, message: 'Choose how the additional deposit was paid' };
        }
        const evidenceError = validatePaymentEvidence(depositIncrease, args.paymentMethod, args);
        if (evidenceError) return { success: false, message: evidenceError };
      }

      if (isBlockingStatus(existingReservation.status)) {
        const conflict = await bookingConflict(ctx, {
          roomId: args.roomId,
          stayKind,
          checkInDate: args.checkInDate,
          checkOutDate,
          timeZone,
          excludeId: args.reservationId,
        });
        if (conflict) return { success: false, message: conflict };
      }

      const now = Date.now();
      await ctx.db.patch(args.reservationId, {
        roomId: args.roomId,
        checkInDate: args.checkInDate,
        checkOutDate,
        numberOfGuests: args.numberOfGuests,
        rate,
        totalAmount,
        depositAmount: args.depositAmount,
        source: args.source,
        specialRequests: args.specialRequests,
        stayKind,
        ...(stayKind === 'short' && durationHours ? { durationHours } : {}),
        ...(stayKind === 'overnight' ? { mayExtend: Boolean(args.mayExtend) } : { mayExtend: undefined }),
        updatedAt: now,
      });

      await syncRoomOccupancy(ctx, args.roomId);
      if (args.roomId !== existingReservation.roomId) {
        await syncRoomOccupancy(ctx, existingReservation.roomId);
      }

      if (depositIncrease > 0.009 && args.paymentMethod) {
        const posted = await recordReservationPayment(ctx, {
          propertyId: existingReservation.propertyId,
          reservationId: args.reservationId,
          amount: depositIncrease,
          paymentMethod: args.paymentMethod,
          createdBy: duty.operator.userId,
          ...(duty.operator.shiftId ? { shiftId: duty.operator.shiftId } : {}),
          includedInDeposit: true,
          cashAttested: args.cashAttested,
          transactionRefLastDigits: args.transactionRefLastDigits,
          evidenceNote: args.evidenceNote,
        });
        if (posted && 'error' in posted) {
          return { success: false, message: posted.error };
        }
      }

      await recordAudit(ctx, {
        propertyId: existingReservation.propertyId,
        category: 'reservation',
        action: 'reservation.updated',
        summary: `Updated reservation ${existingReservation.confirmationNumber}`,
        entityType: 'reservations',
        entityId: args.reservationId,
        actorUserId: duty.operator.userId,
        changes: {
          before: {
            roomId: existingReservation.roomId,
            checkInDate: existingReservation.checkInDate,
            checkOutDate: existingReservation.checkOutDate,
            numberOfGuests: existingReservation.numberOfGuests,
            rate: existingReservation.rate,
            totalAmount: existingReservation.totalAmount,
            depositAmount: existingReservation.depositAmount ?? null,
          },
          after: {
            roomId: args.roomId,
            checkInDate: args.checkInDate,
            checkOutDate,
            numberOfGuests: args.numberOfGuests,
            rate,
            totalAmount,
            depositAmount: args.depositAmount ?? null,
          },
        },
      });

      return { success: true, message: 'Reservation updated successfully' };
    } catch (error) {
      console.log(`Failed to update reservation: ${error}`);
      return { success: false, message: 'Failed to update reservation' };
    }
  },
});

export const confirmReservation = mutation({
  access: { permission: 'reservations.update' },
  args: { reservationId: v.id('reservations'), ...deskActorArgs },
  handler: async (ctx, args) => {
    const reservation = await ctx.db.get(args.reservationId);
    if (!reservation) {
      return { success: false, message: 'Reservation does not exist' };
    }
    const auth = await requirePermission(ctx, 'reservations.update', reservation.propertyId);
    const duty = await guardFrontOffice(ctx, auth, reservation.propertyId, args.deskUserId);
    if (duty.ok === false) return { success: false, message: duty.message };
    if (reservation.status !== 'pending') {
      return { success: false, message: 'Only pending reservations can be confirmed' };
    }
    const property = await ctx.db.get(reservation.propertyId);
    const conflict = await bookingConflict(ctx, {
      roomId: reservation.roomId,
      stayKind: stayKindOf(reservation),
      checkInDate: reservation.checkInDate,
      checkOutDate: reservation.checkOutDate,
      timeZone: propertyTimeZone(property),
      excludeId: reservation._id,
    });
    if (conflict) return { success: false, message: conflict };
    await ctx.db.patch(args.reservationId, { status: 'confirmed', updatedAt: Date.now() });
    await recordAudit(ctx, {
      propertyId: reservation.propertyId,
      category: 'reservation',
      action: 'reservation.confirmed',
      summary: `Confirmed reservation ${reservation.confirmationNumber}`,
      entityType: 'reservations',
      entityId: reservation._id,
      actorUserId: duty.operator.userId,
      changes: { before: { status: 'pending' }, after: { status: 'confirmed' } },
    });
    return { success: true, message: 'Reservation confirmed' };
  },
});

export const checkInReservation = mutation({
  access: { permission: 'reservations.update' },
  args: {
    reservationId: v.id('reservations'),
    amountCollected: v.optional(v.number()),
    paymentMethod: v.optional(paymentMethodValidator),
    ...paymentEvidenceArgs,
    ...deskActorArgs,
  },
  handler: async (ctx, args) => {
    const reservation = await ctx.db.get(args.reservationId);
    if (!reservation) {
      return { success: false, message: 'Reservation does not exist' };
    }
    const auth = await requirePermission(ctx, 'reservations.update', reservation.propertyId);
    const duty = await guardFrontOffice(ctx, auth, reservation.propertyId, args.deskUserId);
    if (duty.ok === false) return { success: false, message: duty.message };
    if (reservation.status !== 'pending' && reservation.status !== 'confirmed') {
      return { success: false, message: 'Only pending or confirmed reservations can be checked in' };
    }

    const room = await ctx.db.get(reservation.roomId);
    if (!room) {
      return { success: false, message: 'Room does not exist' };
    }
    if (!room.isActive) {
      return { success: false, message: 'Room is inactive' };
    }
    if (room.status === 'out-of-order' || room.status === 'maintenance') {
      return { success: false, message: 'Room is not available for check-in' };
    }
    await syncRoomOccupancy(ctx, reservation.roomId);
    if (await roomOccupiedByStay(ctx, reservation.roomId)) {
      return { success: false, message: 'Room is occupied until the current guest checks out' };
    }

    const property = await ctx.db.get(reservation.propertyId);
    const conflict = await bookingConflict(ctx, {
      roomId: reservation.roomId,
      stayKind: stayKindOf(reservation),
      checkInDate: reservation.checkInDate,
      checkOutDate: reservation.checkOutDate,
      timeZone: propertyTimeZone(property),
      excludeId: reservation._id,
      checkingIn: true,
    });
    if (conflict) return { success: false, message: conflict };

    const now = Date.now();
    const amount = args.amountCollected ?? 0;
    const settlement = await loadStaySettlement(ctx, reservation);
    const refused = collectionRefusal(amount, settlement, 'check-in');
    if (refused) return { success: false, message: refused };
    const roomSettlement = checkInRoomSettlement(settlement, amount);
    const timeZone = propertyTimeZone(property);
    const nights = isShortStay(reservation)
      ? 1
      : Math.max(1, overnightNightCount(reservation.checkInDate, reservation.checkOutDate, timeZone));
    const nextRate = roomSettlement.writtenOff > MONEY_EPSILON
      ? roundMoney(roomSettlement.stayCharge / nights)
      : reservation.rate;
    const paymentMethod = args.paymentMethod ?? 'cash';
    const posted = await recordReservationPayment(ctx, {
      propertyId: reservation.propertyId,
      reservationId: reservation._id,
      amount,
      paymentMethod,
      createdBy: duty.operator.userId,
      ...(duty.operator.shiftId ? { shiftId: duty.operator.shiftId } : {}),
      cashAttested: args.cashAttested,
      transactionRefLastDigits: args.transactionRefLastDigits,
      evidenceNote: args.evidenceNote,
    });
    if (posted && 'error' in posted) {
      return { success: false, message: posted.error };
    }

    await ctx.db.patch(args.reservationId, {
      status: 'checked-in',
      checkedInAt: now,
      checkedInByUserId: duty.operator.userId,
      ...(duty.operator.staffId ? { checkedInByEmployeeId: duty.operator.staffId } : {}),
      ...(duty.operator.shiftId ? { checkedInShiftId: duty.operator.shiftId } : {}),
      ...(roomSettlement.writtenOff > MONEY_EPSILON
        ? { totalAmount: roomSettlement.stayCharge, rate: nextRate }
        : {}),
      updatedAt: now,
    });
    await syncRoomOccupancy(ctx, reservation.roomId);
    const updated = await ctx.db.get(args.reservationId);
    if (updated) {
      await maybeCreateStayoverOnCheckIn(ctx, updated, duty.operator.userId);
    }
    await recordAudit(ctx, {
      propertyId: reservation.propertyId,
      category: 'reservation',
      action: 'reservation.checked_in',
      summary: `Checked in ${reservation.confirmationNumber}`,
      entityType: 'reservations',
      entityId: reservation._id,
      actorUserId: duty.operator.userId,
      changes: { after: { status: 'checked-in', amountCollected: amount, paymentMethod } },
    });
    return {
      success: true,
      message: roomSettlement.writtenOff > MONEY_EPSILON
        ? 'Guest checked in. The unpaid room balance was removed from the stay charge.'
        : 'Guest checked in',
    };
  },
});

/** Balance if this checked-in overnight guest checked out now, after unused nights are released. */
export const previewCheckout = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { reservationId: v.id('reservations') },
  handler: async (ctx, args) => {
    const reservation = await ctx.db.get(args.reservationId);
    if (!reservation) return { success: false as const, data: null };
    const allowed = await tryRequirePermission(ctx, 'reservations.read', reservation.propertyId);
    if (!allowed) return { success: false as const, data: null };
    const property = await ctx.db.get(reservation.propertyId);
    const timeZone = propertyTimeZone(property);
    const now = Date.now();
    const stayed = reservation.status === 'checked-in' && !isShortStay(reservation)
      ? shortenOvernightToDeparture({
          checkInDate: reservation.checkInDate,
          checkOutDate: reservation.checkOutDate,
          checkedOutAt: now,
          rate: reservation.rate,
          totalAmount: reservation.totalAmount,
          timeZone,
        })
      : null;
    const payments = await ctx.db
      .query('payments')
      .withIndex('by_reference', (q) =>
        q.eq('referenceType', 'Reservation').eq('referenceId', reservation._id),
      )
      .collect();
    const settlement = reconcileStay({
      totalAmount: stayed?.totalAmount ?? reservation.totalAmount,
      depositAmount: reservation.depositAmount,
      checkedInAt: reservation.checkedInAt,
      checkedOutAt: reservation.status === 'checked-in' ? now : reservation.checkedOutAt,
      payments,
    });
    return {
      success: true as const,
      data: {
        shortened: stayed?.shortened ?? false,
        totalAmount: stayed?.totalAmount ?? reservation.totalAmount,
        settlement,
      },
    };
  },
});

export const checkOutReservation = mutation({
  access: { permission: 'reservations.update' },
  args: {
    reservationId: v.id('reservations'),
    amountCollected: v.optional(v.number()),
    paymentMethod: v.optional(paymentMethodValidator),
    ...paymentEvidenceArgs,
    ...deskActorArgs,
  },
  handler: async (ctx, args) => {
    const reservation = await ctx.db.get(args.reservationId);
    if (!reservation) {
      return { success: false, message: 'Reservation does not exist' };
    }
    const auth = await requirePermission(ctx, 'reservations.update', reservation.propertyId);
    const duty = await guardFrontOffice(ctx, auth, reservation.propertyId, args.deskUserId);
    if (duty.ok === false) return { success: false, message: duty.message };
    if (reservation.status !== 'checked-in') {
      return { success: false, message: 'Only checked-in reservations can be checked out' };
    }

    const now = Date.now();
    const amount = args.amountCollected ?? 0;
    const property = await ctx.db.get(reservation.propertyId);
    const timeZone = propertyTimeZone(property);
    const stayed = isShortStay(reservation)
      ? null
      : shortenOvernightToDeparture({
          checkInDate: reservation.checkInDate,
          checkOutDate: reservation.checkOutDate,
          checkedOutAt: now,
          rate: reservation.rate,
          totalAmount: reservation.totalAmount,
          timeZone,
        });
    const payments = await ctx.db
      .query('payments')
      .withIndex('by_reference', (q) =>
        q.eq('referenceType', 'Reservation').eq('referenceId', reservation._id),
      )
      .collect();
    const settlement = reconcileStay({
      totalAmount: stayed?.totalAmount ?? reservation.totalAmount,
      depositAmount: reservation.depositAmount,
      checkedInAt: reservation.checkedInAt,
      checkedOutAt: now,
      payments,
    });
    const refused = collectionRefusal(amount, settlement, 'check-out');
    if (refused) {
      if (stayed?.shortened) {
        const due = settlement.balance < -0.009
          ? `a credit of ${Math.abs(settlement.balance)}`
          : `${settlement.balance} still due`;
        return {
          success: false,
          message: `Leaving early sets the room charge to ${stayed.totalAmount}, with ${due}. Collect that balance.`,
        };
      }
      return { success: false, message: refused };
    }
    const paymentMethod = args.paymentMethod ?? 'cash';
    const posted = await recordReservationPayment(ctx, {
      propertyId: reservation.propertyId,
      reservationId: reservation._id,
      amount,
      paymentMethod,
      createdBy: duty.operator.userId,
      ...(duty.operator.shiftId ? { shiftId: duty.operator.shiftId } : {}),
      cashAttested: args.cashAttested,
      transactionRefLastDigits: args.transactionRefLastDigits,
      evidenceNote: args.evidenceNote,
    });
    if (posted && 'error' in posted) {
      return { success: false, message: posted.error };
    }

    await ctx.db.patch(args.reservationId, {
      status: 'checked-out',
      checkedOutAt: now,
      ...(stayed?.shortened
        ? { checkOutDate: stayed.checkOutDate, totalAmount: stayed.totalAmount, rate: stayed.rate }
        : {}),
      checkedOutByUserId: duty.operator.userId,
      ...(duty.operator.staffId ? { checkedOutByEmployeeId: duty.operator.staffId } : {}),
      ...(duty.operator.shiftId ? { checkedOutShiftId: duty.operator.shiftId } : {}),
      updatedAt: now,
    });
    await syncRoomOccupancy(ctx, reservation.roomId);
    const updated = await ctx.db.get(args.reservationId);
    if (updated) {
      await maybeCreateCheckoutOnCheckOut(ctx, updated, duty.operator.userId);
    }
    await recordAudit(ctx, {
      propertyId: reservation.propertyId,
      category: 'reservation',
      action: 'reservation.checked_out',
      summary: `Checked out ${reservation.confirmationNumber}`,
      entityType: 'reservations',
      entityId: reservation._id,
      actorUserId: duty.operator.userId,
      changes: { after: { status: 'checked-out', amountCollected: amount, paymentMethod } },
    });
    return { success: true, message: 'Guest checked out' };
  },
});

export const cancelReservation = mutation({
  access: { permission: 'reservations.update' },
  args: { reservationId: v.id('reservations'), ...deskActorArgs },
  handler: async (ctx, args) => {
    const reservation = await ctx.db.get(args.reservationId);
    if (!reservation) {
      return { success: false, message: 'Reservation does not exist' };
    }
    const auth = await requirePermission(ctx, 'reservations.update', reservation.propertyId);
    const duty = await guardFrontOffice(ctx, auth, reservation.propertyId, args.deskUserId);
    if (duty.ok === false) return { success: false, message: duty.message };
    if (reservation.status !== 'pending' && reservation.status !== 'confirmed') {
      return { success: false, message: 'Only pending or confirmed reservations can be cancelled' };
    }
    await ctx.db.patch(args.reservationId, { status: 'cancelled', updatedAt: Date.now() });
    await syncRoomOccupancy(ctx, reservation.roomId);
    const deposit = reservation.depositAmount ?? 0;
    await recordAudit(ctx, {
      propertyId: reservation.propertyId,
      category: 'reservation',
      action: 'reservation.cancelled',
      summary: deposit > 0
        ? `Cancelled reservation ${reservation.confirmationNumber}. Deposit ${deposit} is still on the booking.`
        : `Cancelled reservation ${reservation.confirmationNumber}`,
      entityType: 'reservations',
      entityId: reservation._id,
      actorUserId: duty.operator.userId,
      changes: {
        before: { status: reservation.status, depositAmount: deposit },
        after: { status: 'cancelled' },
      },
    });
    return { success: true, message: 'Reservation cancelled' };
  },
});

export const deleteReservation = mutation({
  access: { permission: 'reservations.delete' },
  args: { reservationId: v.id('reservations'), ...deskActorArgs },
  handler: async (ctx, args) => {
    const existingReservation = await ctx.db.get(args.reservationId);

    if (!existingReservation) {
      return { success: false, message: 'Reservation does not exist' };
    }

    const auth = await requirePermission(ctx, 'reservations.delete', existingReservation.propertyId);
    const duty = await guardFrontOffice(ctx, auth, existingReservation.propertyId, args.deskUserId);
    if (duty.ok === false) return { success: false, message: duty.message };

    try {
      if (existingReservation.status === 'checked-in' || existingReservation.status === 'checked-out') {
        return { success: false, message: 'Cannot delete checked-in or checked-out reservations' };
      }

      const roomId = existingReservation.roomId;
      await recordAudit(ctx, {
        propertyId: existingReservation.propertyId,
        category: 'reservation',
        action: 'reservation.deleted',
        summary: `Deleted reservation ${existingReservation.confirmationNumber}`,
        entityType: 'reservations',
        entityId: args.reservationId,
        actorUserId: duty.operator.userId,
        changes: {
          before: {
            status: existingReservation.status,
            confirmationNumber: existingReservation.confirmationNumber,
            totalAmount: existingReservation.totalAmount,
          },
        },
      });
      await ctx.db.delete(args.reservationId);
      await syncRoomOccupancy(ctx, roomId);
      return { success: true, message: 'Reservation deleted successfully' };
    } catch (error) {
      console.log(`Failed to delete reservation: ${error}`);
      return { success: false, message: 'Failed to delete reservation' };
    }
  },
});

const retainerFollowUpValidator = v.union(
  v.literal('not-contacted'),
  v.literal('contacted'),
  v.literal('extending'),
  v.literal('departing'),
);

export const extendOvernightStay = mutation({
  access: { permission: 'reservations.update' },
  args: {
    reservationId: v.id('reservations'),
    extraNights: v.number(),
    ...deskActorArgs,
  },
  handler: async (ctx, args) => {
    const reservation = await ctx.db.get(args.reservationId);
    if (!reservation) return { success: false, message: 'Reservation does not exist' };
    const auth = await requirePermission(ctx, 'reservations.update', reservation.propertyId);
    const duty = await guardFrontOffice(ctx, auth, reservation.propertyId, args.deskUserId);
    if (duty.ok === false) return { success: false, message: duty.message };
    if (reservation.status !== 'checked-in' || isShortStay(reservation)) {
      return { success: false, message: 'Only a checked-in overnight guest can extend' };
    }
    if (!Number.isInteger(args.extraNights) || args.extraNights < 1 || args.extraNights > 30) {
      return { success: false, message: 'Add between 1 and 30 nights' };
    }

    const property = await ctx.db.get(reservation.propertyId);
    const timeZone = propertyTimeZone(property);
    const nights = Math.max(1, overnightNightCount(reservation.checkInDate, reservation.checkOutDate, timeZone));
    const nightly = agreedNightly(reservation.totalAmount, reservation.rate, nights);
    const checkOutDate = overnightCheckoutAfterNights(reservation.checkOutDate, args.extraNights, timeZone);
    const conflict = await bookingConflict(ctx, {
      roomId: reservation.roomId,
      stayKind: 'overnight',
      checkInDate: reservation.checkInDate,
      checkOutDate,
      timeZone,
      excludeId: reservation._id,
    });
    if (conflict) return { success: false, message: conflict };

    const now = Date.now();
    await ctx.db.patch(args.reservationId, {
      checkOutDate,
      rate: roundMoney(nightly),
      totalAmount: roundMoney(nightly * (nights + args.extraNights)),
      retainerFollowUp: 'extending',
      retainerFollowedUpAt: now,
      retainerFollowedUpByUserId: duty.operator.userId,
      ...(duty.operator.staffId ? { retainerFollowedUpByEmployeeId: duty.operator.staffId } : {}),
      updatedAt: now,
    });
    await recordAudit(ctx, {
      propertyId: reservation.propertyId,
      category: 'reservation',
      action: 'reservation.extended',
      summary: `Extended reservation ${reservation.confirmationNumber} by ${args.extraNights} nights`,
      entityType: 'reservations',
      entityId: reservation._id,
      actorUserId: duty.operator.userId,
      changes: {
        before: { checkOutDate: reservation.checkOutDate, totalAmount: reservation.totalAmount },
        after: { checkOutDate, totalAmount: roundMoney(nightly * (nights + args.extraNights)) },
      },
    });
    return {
      success: true,
      message: `Stay extended to ${nights + args.extraNights} nights. The extra charge stays on this retainer and is collected at checkout.`,
    };
  },
});

async function repairPropertyLedger(ctx: MutationCtx, propertyId: Id<'properties'>) {
  const property = await ctx.db.get(propertyId);
  if (!property) return { shortened: 0, depositsAdjusted: 0 };
  const timeZone = propertyTimeZone(property);
  const now = Date.now();
  let shortened = 0;
  let depositsAdjusted = 0;

  const checkedOut = await ctx.db
    .query('reservations')
    .withIndex('by_propertyId_status', (q) =>
      q.eq('propertyId', propertyId).eq('status', 'checked-out'),
    )
    .collect();
    for (const reservation of checkedOut) {
      if (isShortStay(reservation) || reservation.checkedOutAt == null) continue;
      const stayed = shortenOvernightToDeparture({
        checkInDate: reservation.checkInDate,
        checkOutDate: reservation.checkOutDate,
        checkedOutAt: reservation.checkedOutAt,
        rate: reservation.rate,
        totalAmount: reservation.totalAmount,
        timeZone,
      });
      if (!stayed.shortened) continue;
      await ctx.db.patch(reservation._id, {
        checkOutDate: stayed.checkOutDate,
        totalAmount: stayed.totalAmount,
        rate: stayed.rate,
        updatedAt: now,
      });
      shortened += 1;
    }

    for (const status of ['confirmed', 'checked-in'] as const) {
      const open = await ctx.db
        .query('reservations')
        .withIndex('by_propertyId_status', (q) =>
          q.eq('propertyId', propertyId).eq('status', status),
        )
        .collect();
      for (const reservation of open) {
        const stored = reservation.depositAmount ?? 0;
        if (stored <= 0) continue;
        const payments = await ctx.db
          .query('payments')
          .withIndex('by_reference', (q) =>
            q.eq('referenceType', 'Reservation').eq('referenceId', reservation._id),
          )
          .collect();
        const incidentals = incidentalTotal(payments);
        if (incidentals <= 0) continue;
        const next = roundMoney(Math.max(0, stored - incidentals));
        if (next === roundMoney(stored)) continue;
        await ctx.db.patch(reservation._id, { depositAmount: next, updatedAt: now });
        depositsAdjusted += 1;
      }
    }

  return { shortened, depositsAdjusted };
}

/** Shorten past early departures, and take room charges off the deposit of stays still open. */
export const repairLodgingLedgers = mutation({
  access: { permission: 'reservations.update', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    if (!isAdministratorAtProperty(auth, args.propertyId)) {
      return { success: false as const, message: 'An administrator repairs the lodging ledger.' };
    }
    const property = await ctx.db.get(args.propertyId);
    if (!property) return { success: false as const, message: 'Property not found.' };
    const result = await repairPropertyLedger(ctx, args.propertyId);
    return {
      success: true as const,
      message: `Shortened ${result.shortened} early departures. Adjusted ${result.depositsAdjusted} open deposits.`,
      data: result,
    };
  },
});

export const repairAllLodgingLedgers = internalMutation({
  args: {},
  handler: async (ctx) => {
    const properties = await ctx.db.query('properties').collect();
    let shortened = 0;
    let depositsAdjusted = 0;
    for (const property of properties) {
      const result = await repairPropertyLedger(ctx, property._id);
      shortened += result.shortened;
      depositsAdjusted += result.depositsAdjusted;
    }
    return { properties: properties.length, shortened, depositsAdjusted };
  },
});

export const recordRetainerFollowUp = mutation({
  access: { permission: 'reservations.update' },
  args: {
    reservationId: v.id('reservations'),
    followUp: retainerFollowUpValidator,
    note: v.optional(v.string()),
    ...deskActorArgs,
  },
  handler: async (ctx, args) => {
    const reservation = await ctx.db.get(args.reservationId);
    if (!reservation) return { success: false, message: 'Reservation does not exist' };
    const auth = await requirePermission(ctx, 'reservations.update', reservation.propertyId);
    const duty = await guardFrontOffice(ctx, auth, reservation.propertyId, args.deskUserId);
    if (duty.ok === false) return { success: false, message: duty.message };
    if (reservation.status !== 'checked-in' || isShortStay(reservation)) {
      return { success: false, message: 'Follow-up is for a checked-in overnight guest' };
    }
    const note = args.note?.trim();
    const now = Date.now();
    await ctx.db.patch(args.reservationId, {
      retainerFollowUp: args.followUp,
      retainerFollowedUpAt: now,
      retainerFollowedUpByUserId: duty.operator.userId,
      ...(duty.operator.staffId ? { retainerFollowedUpByEmployeeId: duty.operator.staffId } : {}),
      ...(note ? { retainerNote: note } : {}),
      updatedAt: now,
    });
    return { success: true, message: 'Follow-up saved' };
  },
});

export const getDeskReminders = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const allowed = await tryRequirePermission(ctx, 'reservations.read', args.propertyId);
    if (!allowed) {
      return { success: false, data: null, message: 'Unauthorized' };
    }
    const property = await ctx.db.get(args.propertyId);
    const timeZone = propertyTimeZone(property);
    const now = Date.now();
    const today = localDayBounds(now, timeZone);
    const reminderDays = reminderDaysOf(property);
    const windowEnd = addDateKey(today.dateKey, reminderDays);
    const extendEnd = addDateKey(today.dateKey, MAY_EXTEND_LEAD_DAYS);
    const horizon = now + HOUR_MS;

    const checkedIn = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', args.propertyId).eq('status', 'checked-in'),
      )
      .collect();

    const shortStays = [];
    const retainers = [];

    for (const reservation of checkedIn) {
      const guest = await ctx.db.get(reservation.guestId);
      const room = await ctx.db.get(reservation.roomId);
      const guestName = guest ? `${guest.firstName} ${guest.lastName}`.trim() : 'Guest';
      const roomNumber = room?.roomNumber ?? '—';
      const followedUpBy = await resolveDeskActor(
        ctx,
        reservation.retainerFollowedUpByUserId,
        reservation.retainerFollowedUpByEmployeeId,
      );

      if (isShortStay(reservation)) {
        if (reservation.checkOutDate <= horizon) {
          shortStays.push({
            _id: reservation._id,
            confirmationNumber: reservation.confirmationNumber,
            guestName,
            roomNumber,
            checkInDate: reservation.checkInDate,
            checkOutDate: reservation.checkOutDate,
            durationHours: reservation.durationHours ?? null,
            overdue: reservation.checkOutDate < now,
          });
        }
        continue;
      }

      const checkoutKey = stayCalendarKey(reservation.checkOutDate, timeZone);
      const inWindow = checkoutKey <= windowEnd;
      const early = Boolean(reservation.mayExtend) && checkoutKey <= extendEnd;
      if (!inWindow && !early) continue;

      const settlement = await loadStaySettlement(ctx, reservation);
      const bookedNights = Math.max(
        1,
        overnightNightCount(reservation.checkInDate, reservation.checkOutDate, timeZone),
      );
      const elapsed = Math.max(0, dateKeySpan(stayCalendarKey(reservation.checkInDate, timeZone), today.dateKey));

      retainers.push({
        _id: reservation._id,
        confirmationNumber: reservation.confirmationNumber,
        guestName,
        roomNumber,
        checkInDate: reservation.checkInDate,
        checkOutDate: reservation.checkOutDate,
        bookedNights,
        nightsSoFar: Math.min(bookedNights, elapsed),
        totalAmount: reservation.totalAmount,
        deposit: settlement.deposit,
        counterReceived: settlement.counterReceived,
        balance: settlement.balance,
        mayExtend: Boolean(reservation.mayExtend),
        overdue: checkoutKey < today.dateKey,
        followUp: reservation.retainerFollowUp ?? 'not-contacted',
        followedUpAt: reservation.retainerFollowedUpAt ?? null,
        followedUpBy: followedUpBy?.name ?? null,
        note: reservation.retainerNote ?? null,
      });
    }

    shortStays.sort((a, b) => a.checkOutDate - b.checkOutDate);
    retainers.sort((a, b) => a.checkOutDate - b.checkOutDate);

    return {
      success: true,
      data: {
        timeZone,
        reminderDays,
        shortStays,
        retainers,
      },
    };
  },
});
