import { MutationCtx, QueryCtx } from './_generated/server';
import { v } from 'convex/values';
import { Doc, Id } from './_generated/dataModel';
import { posPouredQtyByBarBeverage } from './posOrders';
import { AuthContext, hasGranularPermission, requirePermission, scopeAuthContextToProperty, tryRequirePermission } from './lib/rbac';
import { NOBODY_ON_ROTATION, ReadyBarSalesPerson, ensureSellerShift, resolveBarSalesPerson } from './lib/barSalesPerson';
import { assertCanOperateBar, assignedBarIdsForUser, isStaffAssignedToBar } from './lib/barAssignment';
import { isActiveStatus } from './lib/staffAccess';
import { listActiveWaitersAndBartenders } from './lib/serviceStaff';
import { staffForUser } from './lib/shiftHelpers';
import { DutyPerson, listOnDutyStaffForBarDate, listOnDutyUsersForDate } from './lib/barDuty';
import {
  computeCogsSnapshot,
  derivedSales,
  findBarDayLog,
  carryOverOpeningStock,
  finalizeOpenBarShifts,
  finalizeOpenPriorShifts,
  isStockCorrectionOpen,
  barBooksOnDate,
  canFillCarryFromPriorClose,
  carryGapMessage,
  expectedCarryOverDrinks,
  isUncountedZeroOpening,
  latestPriorBarBooks,
  latestPriorBarDate,
  openBarBookLine,
  priorCarryTarget,
  openPriorBarBooks,
  openPriorShifts,
  priorStockHandoverBlock,
  sheetCarryGap,
  propertyDateKey,
  resolveViewDateKey,
  refreshSalesSummariesForLog,
  refreshSalesSummariesForLogs,
  replayStoreValuesOnDate,
  resolveBeverageUnitCost,
  STOCK_CORRECTION_MESSAGE,
  selectBarBooks,
  selectBarBooksByBar,
  storeTxnChangesQty,
} from './lib/barStock';
import { recordAudit } from './lib/audit';
import { mutation, query } from './lib/functions';

async function sellerForBarWrite(
  ctx: MutationCtx,
  auth: AuthContext,
  args: {
    propertyId: Id<'properties'>;
    barId: Id<'bars'>;
    logDate: string;
    salesUserId?: Id<'users'>;
    preferUserId?: Id<'users'>;
  },
) {
  const today = await propertyDateKey(ctx, args.propertyId);
  const resolved = await resolveBarSalesPerson(ctx, { auth, today, includeEnded: true, ...args });
  if (resolved.ok === false) return resolved;
  return {
    ok: true as const,
    seller: await ensureSellerShift(ctx, resolved.seller, args.propertyId, args.logDate),
  };
}

async function claimStockLogSeller(
  ctx: MutationCtx,
  log: Doc<'userStockLogs'>,
  seller: ReadyBarSalesPerson,
  recordedByUserId: Id<'users'>,
) {
  if (log.userId !== seller.userId && log.barId) {
    await refreshSalesSummariesForLog(ctx, {
      propertyId: log.propertyId,
      barId: log.barId,
      userId: log.userId,
      beverageId: log.beverageId,
      logDate: log.logDate,
      salesQuantity: 0,
      salesValue: 0,
      cogsValue: 0,
      wasteQuantity: 0,
      compQuantity: 0,
    });
  }
  if (
    log.userId !== seller.userId ||
    log.shiftId !== seller.shiftId ||
    log.recordedByUserId !== recordedByUserId
  ) {
    await ctx.db.patch(log._id, {
      userId: seller.userId,
      shiftId: seller.shiftId,
      recordedByUserId,
    });
  }
  return { ...log, userId: seller.userId, shiftId: seller.shiftId, recordedByUserId };
}

/** A past sheet keeps its waiter when that date has nobody on the roster. */
async function sellerForLogWrite(
  ctx: MutationCtx,
  auth: AuthContext,
  log: Doc<'userStockLogs'>,
  salesUserId?: Id<'users'>,
) {
  if (!log.barId) return { ok: false as const, message: 'This stock row is not on a bar' };
  const resolved = await sellerForBarWrite(ctx, auth, {
    propertyId: log.propertyId,
    barId: log.barId,
    logDate: log.logDate,
    salesUserId,
    preferUserId: log.userId,
  });
  if (!('message' in resolved)) return resolved;
  if (isStockCorrectionOpen(log)) return resolved;
  const today = await propertyDateKey(ctx, log.propertyId);
  if (log.logDate >= today || resolved.message !== NOBODY_ON_ROTATION) return resolved;
  const staff = await staffForUser(ctx, log.userId);
  const user = await ctx.db.get(log.userId);
  if (!staff || !isActiveStatus(staff.employmentStatus) || !user?.isActive) return resolved;
  return {
    ok: true as const,
    seller: await ensureSellerShift(
      ctx,
      {
        userId: log.userId,
        staffId: staff._id,
        barId: log.barId,
        name: user.name?.trim() || 'Staff',
      },
      log.propertyId,
      log.logDate,
    ),
  };
}

/** An open shift for a past catch-up day blocks the next sheet until that day is closed. */
async function closePastBarShiftWhenSheetIsClosed(
  ctx: MutationCtx,
  propertyId: Id<'properties'>,
  barId: Id<'bars'>,
  logDate: string,
) {
  const today = await propertyDateKey(ctx, propertyId);
  if (logDate >= today) return;
  const rows = await ctx.db
    .query('userStockLogs')
    .withIndex('by_barId_date', (q) => q.eq('barId', barId).eq('logDate', logDate))
    .collect();
  if (selectBarBooks(rows).some((log) => !log.isFinalized)) return;
  await finalizeOpenBarShifts(ctx, { barId, shiftDate: logDate, now: Date.now() });
}

function stockReadFailure(error: unknown, data: null): { success: false; data: null; message: string };
function stockReadFailure(error: unknown): { success: false; data: []; message: string };
function stockReadFailure(error: unknown, data: [] | null = []) {
  return {
    success: false as const,
    data,
    message: error instanceof Error ? error.message : 'Not authenticated',
  };
}

/** Read queries must not throw when the client subscribes before a session exists. */
async function authorizeStockRead(ctx: QueryCtx, propertyId?: Id<'properties'>) {
  try {
    return { auth: await requirePermission(ctx, 'fnb.read', propertyId) };
  } catch (error) {
    return { error };
  }
}

async function presentStockLogs(ctx: QueryCtx, logs: Doc<'userStockLogs'>[]) {
  const dutyByBarDate = new Map<string, DutyPerson[]>();
  for (const log of logs) {
    if (!log.barId) continue;
    const key = `${log.barId}:${log.logDate}`;
    if (dutyByBarDate.has(key)) continue;
    dutyByBarDate.set(
      key,
      await listOnDutyStaffForBarDate(ctx, {
        propertyId: log.propertyId,
        barId: log.barId,
        logDate: log.logDate,
      }),
    );
  }

  return Promise.all(
    logs.map(async (log) => {
      const [shift, beverage, user, bar] = await Promise.all([
        ctx.db.get(log.shiftId),
        ctx.db.get(log.beverageId),
        ctx.db.get(log.userId),
        log.barId ? ctx.db.get(log.barId) : null,
      ]);
      const dutyUsers = log.barId ? (dutyByBarDate.get(`${log.barId}:${log.logDate}`) ?? []) : [];
      return { ...log, shift, beverage, user, bar, dutyUsers };
    }),
  );
}

export const listActiveUsersForBar = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {
    propertyId: v.id('properties'),
    barId: v.optional(v.id('bars')),
    logDate: v.string(),
  },
  handler: async (ctx, args) => {
    const auth = await tryRequirePermission(ctx, 'fnb.read', args.propertyId);
    if (!auth) {
      const identity = await ctx.auth.getUserIdentity();
      return {
        success: false,
        data: [],
        message: identity ? 'Unauthorized' : 'Not authenticated',
      };
    }
    if (args.barId) {
      const bar = await ctx.db.get(args.barId);
      if (!bar || bar.propertyId !== args.propertyId) {
        return { success: false, data: [], message: 'Bar not found for this property' };
      }
    }
    const data = await listOnDutyUsersForDate(ctx, {
      auth,
      propertyId: args.propertyId,
      barId: args.barId,
      logDate: args.logDate,
    });
    return { success: true, data };
  },
});

export const getAllUserStockLogs = query({
  access: { public: true, reason: "Authorization stays in authorizeStockRead, which returns its own result." },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const access = await authorizeStockRead(ctx, args.propertyId);
    if ('error' in access) return stockReadFailure(access.error);
    try {
      const userStockLogs = await ctx.db
        .query('userStockLogs')
        .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
        .order('desc')
        .take(200);
      
      // Fetch related data for each stock log
      const stockLogsWithData = await presentStockLogs(ctx, userStockLogs);
      
      return { success: true, data: stockLogsWithData };
    } catch (error) {
      console.log(`Failed to fetch user stock logs: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch user stock logs' };
    }
  },
});

export const getUserStockLog = query({
  access: { public: true, reason: "Authorization stays in authorizeStockRead, which returns its own result." },
  args: { stockLogId: v.id('userStockLogs') },
  handler: async (ctx, args) => {
    const stockLog = await ctx.db.get(args.stockLogId);
    if (!stockLog) {
      return { success: false, data: null, message: 'User stock log not found' };
    }
    const access = await authorizeStockRead(ctx, stockLog.propertyId);
    if ('error' in access) return stockReadFailure(access.error, null);
    try {
      // Fetch related data using denormalized fields
      const [presented] = await presentStockLogs(ctx, [stockLog]);
      const beverage = presented.beverage
        ? { ...presented.beverage, resolvedUnitCost: await resolveBeverageUnitCost(ctx, presented.beverage) }
        : presented.beverage;

      return {
        success: true,
        data: {
          ...presented,
          beverage,
        },
      };
    } catch (error) {
      console.log(`Failed to fetch user stock log: ${error}`);
      return { success: false, data: null, message: 'Failed to fetch user stock log' };
    }
  },
});

// New query functions for day-scoped lookups as specified in PRD

export const getDailyStockLogs = query({
  access: { public: true, reason: "Authorization stays in authorizeStockRead, which returns its own result." },
  args: {
    userId: v.id('users'),
    barId: v.id('bars'),
    logDate: v.string(), // ISO 8601 date string
  },
  handler: async (ctx, args) => {
    const bar = await ctx.db.get(args.barId);
    if (!bar) {
      return { success: false, data: [], message: 'Bar not found' };
    }
    const access = await authorizeStockRead(ctx, bar.propertyId);
    if ('error' in access) return stockReadFailure(access.error);
    try {
      const stockLogs = await ctx.db
        .query('userStockLogs')
        .withIndex('by_userId_barId_date', (q) =>
          q.eq('userId', args.userId).eq('barId', args.barId).eq('logDate', args.logDate)
        )
        .collect();
      
      // Fetch related data
      const stockLogsWithData = await presentStockLogs(ctx, stockLogs);
      
      return { success: true, data: stockLogsWithData };
    } catch (error) {
      console.log(`Failed to fetch daily stock logs: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch daily stock logs' };
    }
  },
});

export const getBarDailyStockLogs = query({
  access: { public: true, reason: "Authorization stays in authorizeStockRead, which returns its own result." },
  args: {
    barId: v.id('bars'),
    logDate: v.string(), // ISO 8601 date string
  },
  handler: async (ctx, args) => {
    const bar = await ctx.db.get(args.barId);
    if (!bar) {
      return { success: false, data: [], message: 'Bar not found' };
    }
    const access = await authorizeStockRead(ctx, bar.propertyId);
    if ('error' in access) return stockReadFailure(access.error);
    try {
      const stockLogs = await ctx.db
        .query('userStockLogs')
        .withIndex('by_barId_date', (q) =>
          q.eq('barId', args.barId).eq('logDate', args.logDate)
        )
        .collect();
      
      // Fetch related data
      const stockLogsWithData = await presentStockLogs(ctx, selectBarBooks(stockLogs));
      
      return { success: true, data: stockLogsWithData };
    } catch (error) {
      console.log(`Failed to fetch bar daily stock logs: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch bar daily stock logs' };
    }
  },
});

export const getPropertyDailyStockLogs = query({
  access: { public: true, reason: "Authorization stays in authorizeStockRead, which returns its own result." },
  args: {
    propertyId: v.id('properties'),
    logDate: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await authorizeStockRead(ctx, args.propertyId);
    if ('error' in access) return stockReadFailure(access.error);
    try {
      const stockLogs = await ctx.db
        .query('userStockLogs')
        .withIndex('by_propertyId_logDate', (q) =>
          q.eq('propertyId', args.propertyId).eq('logDate', args.logDate)
        )
        .collect();

      const stockLogsWithData = await presentStockLogs(ctx, selectBarBooksByBar(stockLogs));

      return { success: true, data: stockLogsWithData };
    } catch (error) {
      console.log(`Failed to fetch property daily stock logs: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch property daily stock logs' };
    }
  },
});

export const getUserDailyStockLogs = query({
  access: { public: true, reason: "Authorization stays in authorizeStockRead, which returns its own result." },
  args: {
    userId: v.id('users'),
    logDate: v.string(), // ISO 8601 date string
  },
  handler: async (ctx, args) => {
    const sampleLog = await ctx.db
      .query('userStockLogs')
      .withIndex('by_userId_date', (q) =>
        q.eq('userId', args.userId).eq('logDate', args.logDate)
      )
      .first();
    const access = await authorizeStockRead(ctx, sampleLog?.propertyId);
    if ('error' in access) return stockReadFailure(access.error);
    try {
      const stockLogs = await ctx.db
        .query('userStockLogs')
        .withIndex('by_userId_date', (q) =>
          q.eq('userId', args.userId).eq('logDate', args.logDate)
        )
        .collect();
      
      // Fetch related data
      const stockLogsWithData = await presentStockLogs(ctx, stockLogs);
      
      return { success: true, data: stockLogsWithData };
    } catch (error) {
      console.log(`Failed to fetch user daily stock logs: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch user daily stock logs' };
    }
  },
});

export const getBeverageStockHistory = query({
  access: { public: true, reason: "Authorization stays in authorizeStockRead, which returns its own result." },
  args: {
    beverageId: v.id('beverages'),
    barId: v.optional(v.id('bars')),
    startDate: v.string(), // ISO 8601 date string
    endDate: v.string(),   // ISO 8601 date string
  },
  handler: async (ctx, args) => {
    const beverage = await ctx.db.get(args.beverageId);
    if (!beverage) {
      return { success: false, data: [], message: 'Beverage not found' };
    }
    if (args.barId) {
      const bar = await ctx.db.get(args.barId);
      if (!bar) {
        return { success: false, data: [], message: 'Bar not found' };
      }
      const access = await authorizeStockRead(ctx, bar.propertyId);
      if ('error' in access) return stockReadFailure(access.error);
    } else {
      const access = await authorizeStockRead(ctx, beverage.propertyId);
      if ('error' in access) return stockReadFailure(access.error);
    }
    try {
      let stockLogs;
      
      if (args.barId) {
        // Get history for specific bar
        stockLogs = await ctx.db
          .query('userStockLogs')
          .withIndex('by_barId_beverage_date', (q) =>
            q.eq('barId', args.barId!).eq('beverageId', args.beverageId)
          )
          .filter((q) => q.gte('logDate', args.startDate) && q.lte('logDate', args.endDate))
          .collect();
      } else {
        // Get history across all bars
        stockLogs = await ctx.db
          .query('userStockLogs')
          .withIndex('by_beverageId', (q) => q.eq('beverageId', args.beverageId))
          .filter((q) => q.gte('logDate', args.startDate) && q.lte('logDate', args.endDate))
          .collect();
      }
      
      // Fetch related data
      const stockLogsWithData = await presentStockLogs(ctx, stockLogs);
      
      return { success: true, data: stockLogsWithData };
    } catch (error) {
      console.log(`Failed to fetch beverage stock history: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch beverage stock history' };
    }
  },
});

export const getUserStockLogsByShift = query({
  access: { public: true, reason: "Authorization stays in authorizeStockRead, which returns its own result." },
  args: { shiftId: v.id('shifts') },
  handler: async (ctx, args) => {
    const shift = await ctx.db.get(args.shiftId);
    if (!shift) {
      return { success: false, data: [], message: 'Shift not found' };
    }
    const access = await authorizeStockRead(ctx, shift.propertyId);
    if ('error' in access) return stockReadFailure(access.error);
    try {
      const stockLogs = await ctx.db
        .query('userStockLogs')
        .withIndex('by_shiftId', (q) => q.eq('shiftId', args.shiftId))
        .collect();
      
      // Fetch related data for each stock log
      const stockLogsWithData = await presentStockLogs(ctx, stockLogs);
      
      return { success: true, data: stockLogsWithData };
    } catch (error) {
      console.log(`Failed to fetch user stock logs by shift: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch user stock logs by shift' };
    }
  },
});

export const createUserStockLog = mutation({
  access: { permission: 'fnb.create', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    shiftId: v.optional(v.id('shifts')),
    userId: v.optional(v.id('users')),
    barId: v.id('bars'),
    beverageId: v.id('beverages'),
    logDate: v.optional(v.string()),
    openingStock: v.optional(v.number()),
    closingStock: v.optional(v.number()),
    wasteQuantity: v.optional(v.number()),
    wasteReason: v.optional(v.string()),
    compQuantity: v.optional(v.number()),
    compReason: v.optional(v.string()),
    salesUserId: v.optional(v.id('users')),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;

    const logDate = await propertyDateKey(ctx, args.propertyId);
    const bar = await ctx.db.get(args.barId);
    if (!bar || bar.propertyId !== args.propertyId) {
      return { success: false, message: 'Bar does not exist or does not belong to this property' };
    }
    const beverage = await ctx.db.get(args.beverageId);
    if (!beverage || beverage.propertyId !== args.propertyId || !beverage.isActive) {
      return { success: false, message: 'Beverage does not exist or is inactive' };
    }

    const openingStock =
      args.openingStock ??
      (await carryOverOpeningStock(ctx, {
        barId: args.barId,
        beverageId: args.beverageId,
        beforeDate: logDate,
      }));
    const existing = await findBarDayLog(ctx, args.barId, args.beverageId, logDate);
    if (existing) {
      return { success: false, message: 'This drink is already on the bar today' };
    }
    const blocked = await priorStockHandoverBlock(ctx, {
      barId: args.barId,
      beforeDate: logDate,
      action: "opening today's stock",
    });
    if (blocked) return { success: false, message: blocked };
    const correction = await correctionDayMessage(ctx, args.barId, logDate);
    if (correction) return { success: false, message: correction };
    const seller = await sellerForBarWrite(ctx, auth, {
      propertyId: args.propertyId,
      barId: args.barId,
      logDate,
      salesUserId: args.salesUserId,
    });
    if (seller.ok === false) return { success: false, message: seller.message };
    const unitCost = await resolveBeverageUnitCost(ctx, beverage);
    const stockLogId = await openBarBookLine(ctx, {
      propertyId: args.propertyId,
      barId: args.barId,
      beverageId: args.beverageId,
      logDate,
      operatorUserId: seller.seller.userId,
      recordedByUserId: auth.user._id,
      shiftId: seller.seller.shiftId,
      openingStock,
      unitCost,
      unitPrice: beverage.unitPrice,
      closingStock: args.closingStock,
      wasteQuantity: args.wasteQuantity,
      wasteReason: args.wasteReason,
      compQuantity: args.compQuantity,
      compReason: args.compReason,
    });
    await refreshSalesSummariesForLog(ctx, {
      propertyId: args.propertyId,
      barId: args.barId,
      userId: seller.seller.userId,
      beverageId: args.beverageId,
      logDate,
      salesQuantity: 0,
      salesValue: 0,
      cogsValue: 0,
      wasteQuantity: args.wasteQuantity ?? 0,
      compQuantity: args.compQuantity ?? 0,
    });
    return { success: true, message: 'Opened this drink on the bar', id: stockLogId };
  },
});

const REOPEN_PERMISSION = 'fnb.stock.reopen';
const RECEIVED_PERMISSION = 'fnb.stock.received';
const CORRECTION_DENIED = 'You do not have permission to change stock that was reopened for correction';

function hasPropertyPermission(auth: AuthContext, propertyId: Id<'properties'>, key: string) {
  return hasGranularPermission(scopeAuthContextToProperty(auth, propertyId), key);
}

function correctionDenied(auth: AuthContext, log: Doc<'userStockLogs'>): string | null {
  if (!isStockCorrectionOpen(log)) return null;
  if (hasPropertyPermission(auth, log.propertyId, REOPEN_PERMISSION)) return null;
  return CORRECTION_DENIED;
}

async function correctionDayMessage(ctx: MutationCtx, barId: Id<'bars'>, logDate: string) {
  const rows = await ctx.db
    .query('userStockLogs')
    .withIndex('by_barId_date', (q) => q.eq('barId', barId).eq('logDate', logDate))
    .collect();
  if (selectBarBooks(rows).some((log) => isStockCorrectionOpen(log))) {
    return STOCK_CORRECTION_MESSAGE;
  }
  return null;
}

export const reopenBarDayForCorrection = mutation({
  access: { permission: 'fnb.update' },
  args: {
    barId: v.id('bars'),
    logDate: v.string(),
  },
  returns: v.object({
    success: v.boolean(),
    message: v.string(),
    reopened: v.optional(v.number()),
  }),
  handler: async (ctx, args) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.logDate)) {
      return { success: false, message: 'Choose a valid date' };
    }
    const bar = await ctx.db.get(args.barId);
    if (!bar) return { success: false, message: 'Bar not found' };
    const auth = await requirePermission(ctx, 'fnb.update', bar.propertyId);
    if (!hasPropertyPermission(auth, bar.propertyId, REOPEN_PERMISSION)) {
      return { success: false, message: 'You do not have permission to reopen finalized stock' };
    }
    const rows = await ctx.db
      .query('userStockLogs')
      .withIndex('by_barId_date', (q) => q.eq('barId', args.barId).eq('logDate', args.logDate))
      .collect();
    const books = selectBarBooks(rows);
    if (books.length === 0) {
      return { success: false, message: 'No stock was recorded for this bar on this date' };
    }
    const finalized = books.filter((log) => log.isFinalized);
    if (finalized.length === 0) {
      return {
        success: false,
        message: books.some((log) => isStockCorrectionOpen(log))
          ? 'This day is already open for correction'
          : 'This day is not finalized',
      };
    }
    const now = Date.now();
    for (const log of finalized) {
      await ctx.db.patch(log._id, {
        isFinalized: false,
        correctionOpen: true,
        lastUpdatedAt: now,
      });
    }
    const count = finalized.length;
    await recordAudit(ctx, {
      propertyId: bar.propertyId,
      category: 'inventory',
      action: 'inventory.stock_reopened',
      summary: `Reopened ${bar.name} stock for ${args.logDate}`,
      entityType: 'bars',
      entityId: bar._id,
      actorUserId: auth.user._id,
      changes: { after: { logDate: args.logDate, lines: count } },
    });
    return {
      success: true,
      message:
        count === 1
          ? '1 stock log reopened for correction'
          : `${count} stock logs reopened for correction`,
      reopened: count,
    };
  },
});

/** The next bar sheet whose opening was copied from this close. An uncounted close moves with the new opening. */
async function adjustedNextOpening(
  ctx: MutationCtx,
  log: Doc<'userStockLogs'>,
  previousClosing: number,
  nextClosing: number,
) {
  if (!log.barId || previousClosing === nextClosing) return { ok: true as const, next: null };
  const later = await ctx.db
    .query('userStockLogs')
    .withIndex('by_barId_beverage_date', (q) =>
      q.eq('barId', log.barId!).eq('beverageId', log.beverageId).gt('logDate', log.logDate),
    )
    .take(12);
  if (later.length === 0) return { ok: true as const, next: null };
  const earliest = later.reduce((min, row) => (row.logDate < min ? row.logDate : min), later[0].logDate);
  const sameDay = later.filter((row) => row.logDate === earliest);
  const next = sameDay.find((row) => row.holder === 'bar') ?? (sameDay.length === 1 ? sameDay[0] : null);
  if (!next || next.openingStock !== previousClosing) return { ok: true as const, next: null };
  const beverage = await ctx.db.get(next.beverageId);
  if (!beverage) return { ok: false as const, message: 'The next day is missing its drink' };
  const totalStock = nextClosing + next.newStockReceived;
  const counted = next.closingStock !== next.totalStock;
  const closingStock = counted ? next.closingStock : totalStock;
  try {
    const sales = derivedSales(
      totalStock,
      closingStock,
      beverage.unitPrice,
      await resolveBeverageUnitCost(ctx, beverage),
      next.wasteQuantity,
      next.compQuantity,
    );
    return {
      ok: true as const,
      next: {
        id: next._id,
        patch: {
          openingStock: nextClosing,
          totalStock,
          closingStock,
          ...sales,
          lastUpdatedAt: Date.now(),
        },
        summary: { ...next, openingStock: nextClosing, totalStock, closingStock, ...sales },
      },
    };
  } catch (error: any) {
    const drink = beverage.name || 'this drink';
    const reason = error?.message ? ` ${error.message}` : '';
    return {
      ok: false as const,
      message: `${next.logDate} already has a count for ${drink} that this close cannot support. Reopen that day and correct it first.${reason}`,
    };
  }
}

export const updateUserStockLog = mutation({
  access: { permission: 'fnb.update' },
  args: {
    stockLogId: v.id('userStockLogs'),
    openingStock: v.number(),
    closingStock: v.number(),
    wasteQuantity: v.optional(v.number()),
    wasteReason: v.optional(v.string()),
    compQuantity: v.optional(v.number()),
    compReason: v.optional(v.string()),
    newStockReceived: v.optional(v.number()),
    salesUserId: v.optional(v.id('users')),
  },
  handler: async (ctx, args) => {
    const existingLog = await ctx.db.get(args.stockLogId);
    if (!existingLog) {
      return { success: false, message: 'User stock log does not exist' };
    }
    const auth = await requirePermission(ctx, 'fnb.update', existingLog.propertyId);
    if (existingLog.isFinalized) {
      return { success: false, message: 'Cannot update finalized stock log' };
    }
    const deniedCorrection = correctionDenied(auth, existingLog);
    if (deniedCorrection) return { success: false, message: deniedCorrection };
    if (!existingLog.barId) {
      return { success: false, message: 'This stock row is not on a bar' };
    }
    const seller = await sellerForLogWrite(ctx, auth, existingLog, args.salesUserId);
    if (seller.ok === false && !isStockCorrectionOpen(existingLog)) {
      return { success: false, message: seller.message };
    }
    const claimed =
      seller.ok === true
        ? await claimStockLogSeller(ctx, existingLog, seller.seller, auth.user._id)
        : existingLog;

    try {

      // Get beverage for unit price calculation
      const beverage = await ctx.db.get(existingLog.beverageId);
      if (!beverage) {
        return { success: false, message: 'Associated beverage does not exist' };
      }

      const receivedChanged =
        args.newStockReceived !== undefined && args.newStockReceived !== existingLog.newStockReceived;
      if (receivedChanged) {
        if (!Number.isFinite(args.newStockReceived) || args.newStockReceived! < 0) {
          return { success: false, message: 'New stock received cannot be negative' };
        }
        if (!hasPropertyPermission(auth, existingLog.propertyId, RECEIVED_PERMISSION)) {
          return { success: false, message: 'You do not have permission to change stock received' };
        }
      }
      const newStockReceived = args.newStockReceived ?? existingLog.newStockReceived;
      const totalStock = args.openingStock + newStockReceived;
      let sales;
      try {
        sales = derivedSales(
          totalStock,
          args.closingStock,
          beverage.unitPrice,
          await resolveBeverageUnitCost(ctx, beverage),
          args.wasteQuantity ?? existingLog.wasteQuantity,
          args.compQuantity ?? existingLog.compQuantity,
        );
      } catch (error: any) {
        return { success: false, message: error?.message || 'Closing stock cannot be greater than total stock' };
      }
      const carried = await adjustedNextOpening(ctx, existingLog, existingLog.closingStock, args.closingStock);
      if (!carried.ok) return { success: false, message: carried.message };

      await ctx.db.patch(args.stockLogId, {
        openingStock: args.openingStock,
        newStockReceived,
        totalStock,
        closingStock: args.closingStock,
        ...sales,
        ...(args.wasteReason !== undefined ? { wasteReason: args.wasteReason } : {}),
        ...(args.compReason !== undefined ? { compReason: args.compReason } : {}),
        lastUpdatedAt: Date.now(),
      });
      if (carried.next) await ctx.db.patch(carried.next.id, carried.next.patch);
      const correctedWaste = args.wasteQuantity ?? existingLog.wasteQuantity;
      const correctedComp = args.compQuantity ?? existingLog.compQuantity;
      const stockChanged =
        args.openingStock !== existingLog.openingStock ||
        args.closingStock !== existingLog.closingStock ||
        newStockReceived !== existingLog.newStockReceived ||
        correctedWaste !== existingLog.wasteQuantity ||
        correctedComp !== existingLog.compQuantity;
      if (isStockCorrectionOpen(existingLog) && stockChanged) {
        await recordAudit(ctx, {
          propertyId: existingLog.propertyId,
          category: 'inventory',
          action: 'inventory.adjusted',
          summary: `Corrected ${beverage.name} stock for ${existingLog.logDate}`,
          entityType: 'userStockLogs',
          entityId: existingLog._id,
          actorUserId: auth.user._id,
          changes: {
            before: {
              openingStock: existingLog.openingStock,
              closingStock: existingLog.closingStock,
              newStockReceived: existingLog.newStockReceived,
              wasteQuantity: existingLog.wasteQuantity,
              compQuantity: existingLog.compQuantity,
            },
            after: {
              openingStock: args.openingStock,
              closingStock: args.closingStock,
              newStockReceived,
              wasteQuantity: correctedWaste,
              compQuantity: correctedComp,
            },
          },
        });
      }
      await refreshSalesSummariesForLogs(ctx, [
        {
          ...claimed,
          salesQuantity: sales.salesQuantity,
          salesValue: sales.salesValue,
          cogsValue: sales.cogsValue,
          wasteQuantity: sales.wasteQuantity,
          compQuantity: sales.compQuantity,
        },
        ...(carried.next ? [carried.next.summary] : []),
      ]);

      return { success: true, message: 'User stock log updated successfully' };
    } catch (error) {
      console.log(`Failed to update user stock log: ${error}`);
      return { success: false, message: 'Failed to update user stock log' };
    }
  },
});

export const deleteUserStockLog = mutation({
  access: { permission: 'fnb.delete' },
  args: { stockLogId: v.id('userStockLogs') },
  handler: async (ctx, args) => {
    const existingLog = await ctx.db.get(args.stockLogId);
    if (!existingLog) {
      return { success: false, message: 'User stock log does not exist' };
    }
    const auth = await requirePermission(ctx, 'fnb.delete', existingLog.propertyId);

    try {
      if (existingLog.isFinalized) {
        return { success: false, message: 'Cannot delete finalized stock log' };
      }
      const deniedCorrection = correctionDenied(auth, existingLog);
      if (deniedCorrection) return { success: false, message: deniedCorrection };

      await ctx.db.delete(args.stockLogId);
      await refreshSalesSummariesForLog(ctx, {
        ...existingLog,
        salesQuantity: 0,
        salesValue: 0,
        cogsValue: 0,
        wasteQuantity: 0,
        compQuantity: 0,
      });
      if (existingLog.barId) {
        await closePastBarShiftWhenSheetIsClosed(
          ctx,
          existingLog.propertyId,
          existingLog.barId,
          existingLog.logDate,
        );
      }
      return { success: true, message: 'User stock log deleted successfully' };
    } catch (error) {
      console.log(`Failed to delete user stock log: ${error}`);
      return { success: false, message: 'Failed to delete user stock log' };
    }
  },
});

async function finalizeOpenStockLog(
  ctx: Parameters<typeof refreshSalesSummariesForLog>[0],
  log: Doc<'userStockLogs'>,
  now: number,
) {
  if (log.isFinalized) return null;
  const cogs = await computeCogsSnapshot(ctx, log);
  await ctx.db.patch(log._id, {
    isFinalized: true,
    correctionOpen: false,
    ...cogs,
    lastUpdatedAt: now,
  });
  return { ...log, ...cogs };
}

// One log at a time. Bulk close uses finalizeUserStockLogs so sales summaries stay inside one transaction.
export const finalizeUserStockLog = mutation({
  access: { permission: 'fnb.update' },
  args: {
    stockLogId: v.id('userStockLogs'),
    salesUserId: v.optional(v.id('users')),
  },
  handler: async (ctx, args) => {
    const existingLog = await ctx.db.get(args.stockLogId);
    if (!existingLog) {
      return { success: false, message: 'User stock log does not exist' };
    }
    const auth = await requirePermission(ctx, 'fnb.update', existingLog.propertyId);
    const deniedCorrection = correctionDenied(auth, existingLog);
    if (deniedCorrection) return { success: false, message: deniedCorrection };

    try {
      if (existingLog.isFinalized) {
        return { success: false, message: 'Stock log is already finalized' };
      }
      if (!existingLog.barId) {
        return { success: false, message: 'This stock row is not on a bar' };
      }
      const incomplete = await refuseIncompleteSheet(
        ctx,
        existingLog.propertyId,
        existingLog.barId,
        existingLog.logDate,
      );
      if (incomplete) return { success: false, message: incomplete };
      const seller = await sellerForLogWrite(ctx, auth, existingLog, args.salesUserId);
      if (seller.ok === false && !isStockCorrectionOpen(existingLog)) {
        return { success: false, message: seller.message };
      }
      const claimed =
        seller.ok === true
          ? await claimStockLogSeller(ctx, existingLog, seller.seller, auth.user._id)
          : existingLog;

      const finalized = await finalizeOpenStockLog(ctx, claimed, Date.now());
      if (!finalized) {
        return { success: false, message: 'Stock log is already finalized' };
      }
      await refreshSalesSummariesForLog(ctx, finalized);
      await closePastBarShiftWhenSheetIsClosed(
        ctx,
        existingLog.propertyId,
        existingLog.barId,
        existingLog.logDate,
      );

      return { success: true, message: 'User stock log finalized successfully' };
    } catch (error) {
      console.log(`Failed to finalize user stock log: ${error}`);
      return { success: false, message: 'Failed to finalize user stock log' };
    }
  },
});

/** Kept small because each log refreshes daily, weekly, monthly, and yearly sales summaries. */
const FINALIZE_BATCH = 15;

export const finalizeUserStockLogs = mutation({
  access: { permission: 'fnb.update' },
  args: {
    stockLogIds: v.array(v.id('userStockLogs')),
    salesUserId: v.optional(v.id('users')),
  },
  handler: async (ctx, args) => {
    if (args.stockLogIds.length === 0) {
      return { success: false, message: 'No stock logs to finalize', finalized: 0 };
    }

    const logs: Doc<'userStockLogs'>[] = [];
    for (const stockLogId of args.stockLogIds.slice(0, FINALIZE_BATCH)) {
      const log = await ctx.db.get(stockLogId);
      if (log) logs.push(log);
    }
    if (logs.length === 0) {
      return { success: false, message: 'User stock logs do not exist', finalized: 0 };
    }

    const propertyId = logs[0].propertyId;
    if (logs.some((log) => log.propertyId !== propertyId)) {
      return { success: false, message: 'Stock logs must belong to the same property', finalized: 0 };
    }
    const auth = await requirePermission(ctx, 'fnb.update', propertyId);

    try {
      const planned = [];
      for (const log of logs) {
        if (log.isFinalized) continue;
        if (!log.barId) {
          return { success: false, message: 'This stock row is not on a bar', finalized: 0 };
        }
        const incomplete = await refuseIncompleteSheet(ctx, log.propertyId, log.barId, log.logDate);
        if (incomplete) return { success: false, message: incomplete, finalized: 0 };
        const deniedCorrection = correctionDenied(auth, log);
        if (deniedCorrection) return { success: false, message: deniedCorrection, finalized: 0 };
        const seller = await sellerForLogWrite(ctx, auth, log, args.salesUserId);
        if (seller.ok === false && !isStockCorrectionOpen(log)) {
          return { success: false, message: seller.message, finalized: 0 };
        }
        planned.push({ log, seller: seller.ok === true ? seller.seller : null });
      }
      const now = Date.now();
      const finalized = [];
      for (const { log, seller } of planned) {
        const claimed = seller
          ? await claimStockLogSeller(ctx, log, seller, auth.user._id)
          : log;
        const updated = await finalizeOpenStockLog(ctx, claimed, now);
        if (updated) finalized.push(updated);
      }
      await refreshSalesSummariesForLogs(ctx, finalized);
      const closedDays = new Set<string>();
      for (const log of finalized) {
        if (!log.barId) continue;
        const key = `${log.barId}:${log.logDate}`;
        if (closedDays.has(key)) continue;
        closedDays.add(key);
        await closePastBarShiftWhenSheetIsClosed(ctx, log.propertyId, log.barId, log.logDate);
      }
      const count = finalized.length;
      return {
        success: true,
        message: count === 1 ? '1 stock log finalized' : `${count} stock logs finalized`,
        finalized: count,
      };
    } catch (error) {
      console.log(`Failed to finalize user stock logs: ${error}`);
      return { success: false, message: 'Failed to finalize user stock logs', finalized: 0 };
    }
  },
});

// New mutation for updating stock when issued from store (called by storeTransactions)
export const getMyTodayStock = query({
  access: { public: true, reason: "Authorization stays in authorizeStockRead, which returns its own result." },
  args: {
    propertyId: v.id('properties'),
    barId: v.optional(v.id('bars')),
    logDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await authorizeStockRead(ctx, args.propertyId);
    if ('error' in access) return stockReadFailure(access.error, null);
    const auth = access.auth;
    const today = await propertyDateKey(ctx, args.propertyId);
    const requested = args.logDate?.trim() ?? '';
    const logDate =
      /^\d{4}-\d{2}-\d{2}$/.test(requested) && requested <= today ? requested : today;
    const viewingToday = logDate === today;

    const scope = await assignedBarIdsForUser(ctx, auth, args.propertyId);
    const bars = (
      await ctx.db
        .query('bars')
        .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
        .collect()
    ).filter((bar) => bar.isActive && (scope === 'all' || scope.includes(bar._id)));
    const targetIds = args.barId
      ? bars.some((bar) => bar._id === args.barId)
        ? [args.barId]
        : []
      : bars.map((bar) => bar._id);
    const logs: Doc<'userStockLogs'>[] = [];
    for (const barId of targetIds) {
      const rows = await ctx.db
        .query('userStockLogs')
        .withIndex('by_barId_date', (q) => q.eq('barId', barId).eq('logDate', logDate))
        .collect();
      const grouped = new Map<Id<'beverages'>, typeof rows>();
      for (const row of rows) {
        const list = grouped.get(row.beverageId) ?? [];
        list.push(row);
        grouped.set(row.beverageId, list);
      }
      for (const group of grouped.values()) {
        const book = group.find((row) => row.holder === 'bar');
        if (book) logs.push(book);
        else if (group.length === 1) logs.push(group[0]);
      }
    }

    const priorLogs: Doc<'userStockLogs'>[] = [];
    const openShifts: Array<{
      _id: Id<'shifts'>;
      barId: Id<'bars'>;
      shiftDate: string;
      name: string;
      barName: string;
    }> = [];
    if (viewingToday) {
      for (const barId of targetIds) {
        priorLogs.push(...(await openPriorBarBooks(ctx, { barId, beforeDate: today })));
        const shifts = await openPriorShifts(ctx, { barId, beforeDate: today });
        const bar = await ctx.db.get(barId);
        for (const shift of shifts) {
          const operator = shift.userId ? await ctx.db.get(shift.userId) : null;
          openShifts.push({
            _id: shift._id,
            barId,
            shiftDate: shift.shiftDate,
            name: operator?.name?.trim() || 'the previous shift',
            barName: bar?.name ?? 'this bar',
          });
        }
      }
    }

    const poured = await posPouredQtyByBarBeverage(ctx, {
      propertyId: args.propertyId,
      barId: targetIds.length === 1 ? targetIds[0] : undefined,
      dateKey: logDate,
    });

    const stockLogsWithData = await Promise.all(
      logs.map(async (log) => {
        const [beverage, bar] = await Promise.all([
          ctx.db.get(log.beverageId),
          log.barId ? ctx.db.get(log.barId) : null,
        ]);
        const posQuantity = log.barId ? (poured.get(`${log.barId}:${log.beverageId}`) ?? 0) : 0;
        return { ...log, beverage, bar, posQuantity };
      }),
    );

    const priorLogsWithData = await Promise.all(
      priorLogs.map(async (log) => {
        const [beverage, bar, operator] = await Promise.all([
          ctx.db.get(log.beverageId),
          log.barId ? ctx.db.get(log.barId) : null,
          ctx.db.get(log.userId),
        ]);
        return { ...log, beverage, bar, operatorName: operator?.name?.trim() || 'the previous shift' };
      }),
    );

    const beverages = await ctx.db
      .query('beverages')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();

    return {
      success: true as const,
      data: {
        logDate,
        today,
        userId: auth.user._id,
        logs: stockLogsWithData,
        priorLogs: priorLogsWithData,
        openPriorShifts: openShifts,
        beverages: beverages.filter((row) => row.isActive),
        bars,
        carryGaps: await Promise.all(
          targetIds.map(async (barId) => ({
            barId,
            ...(await sheetCarryGap(ctx, {
              propertyId: args.propertyId,
              barId,
              logDate,
            })),
          })),
        ),
        priorCarryGaps: viewingToday
          ? await Promise.all(
              targetIds.map(async (barId) => {
                const target = await priorCarryTarget(ctx, { barId, today });
                if (!target) {
                  return {
                    barId,
                    logDate: '',
                    canFill: false,
                    expectedCount: 0,
                    presentCount: 0,
                    missing: [],
                    zeroCloses: [],
                  };
                }
                return {
                  barId,
                  logDate: target.logDate,
                  canFill: target.canFill,
                  ...(await sheetCarryGap(ctx, {
                    propertyId: args.propertyId,
                    barId,
                    logDate: target.logDate,
                  })),
                };
              }),
            )
          : [],
      },
    };
  },
});

export const addMyTodayBeverage = mutation({
  access: { permission: 'fnb.create', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    barId: v.id('bars'),
    beverageId: v.id('beverages'),
    salesUserId: v.optional(v.id('users')),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const logDate = await propertyDateKey(ctx, args.propertyId);
    const bar = await ctx.db.get(args.barId);
    if (!bar || bar.propertyId !== args.propertyId) {
      return { success: false, message: 'Bar does not exist or does not belong to this property' };
    }
    const beverage = await ctx.db.get(args.beverageId);
    if (!beverage || beverage.propertyId !== args.propertyId || !beverage.isActive) {
      return { success: false, message: 'Beverage does not exist or is inactive' };
    }

    const denied = await assertCanOperateBar(ctx, auth, args.barId);
    if (denied) return { success: false, message: denied };

    const existingLog = await findBarDayLog(ctx, args.barId, args.beverageId, logDate);
    if (existingLog) {
      return { success: false, message: 'This beverage is already on the bar today' };
    }
    const blocked = await priorStockHandoverBlock(ctx, {
      barId: args.barId,
      beforeDate: logDate,
      action: "opening today's stock",
    });
    if (blocked) return { success: false, message: blocked };
    const correction = await correctionDayMessage(ctx, args.barId, logDate);
    if (correction) return { success: false, message: correction };

    const seller = await sellerForBarWrite(ctx, auth, {
      propertyId: args.propertyId,
      barId: args.barId,
      logDate,
      salesUserId: args.salesUserId,
    });
    if (seller.ok === false) return { success: false, message: seller.message };
    const openingStock = await carryOverOpeningStock(ctx, {
      barId: args.barId,
      beverageId: args.beverageId,
      beforeDate: logDate,
    });
    const stockLogId = await openBarBookLine(ctx, {
      propertyId: args.propertyId,
      barId: args.barId,
      beverageId: args.beverageId,
      logDate,
      operatorUserId: seller.seller.userId,
      recordedByUserId: auth.user._id,
      shiftId: seller.seller.shiftId,
      openingStock,
      unitCost: await resolveBeverageUnitCost(ctx, beverage),
      unitPrice: beverage.unitPrice,
    });
    await refreshSalesSummariesForLog(ctx, {
      propertyId: args.propertyId,
      barId: args.barId,
      userId: seller.seller.userId,
      beverageId: args.beverageId,
      logDate,
      salesQuantity: 0,
      salesValue: 0,
      cogsValue: 0,
    });

    return { success: true, message: 'Beverage added to today\'s log', id: stockLogId };
  },
});

const AUTOFILL_BATCH = 30;

type CarryFillResult = {
  success: boolean;
  message: string;
  added: number;
  repaired: number;
  remaining: number;
  expectedCount: number;
  presentCount: number;
  missing: Array<{ beverageId: Id<'beverages'>; name: string; closingStock: number }>;
  zeroCloses: Array<{ beverageId: Id<'beverages'>; name: string; closingStock: number }>;
};

function emptyCarryFill(message: string, success = false): CarryFillResult {
  return {
    success,
    message,
    added: 0,
    repaired: 0,
    remaining: 0,
    expectedCount: 0,
    presentCount: 0,
    missing: [],
    zeroCloses: [],
  };
}

function zeroCloseNote(zeroCloses: CarryFillResult['zeroCloses']): string {
  if (zeroCloses.length === 0) return '';
  const names = zeroCloses.map((drink) => drink.name);
  const label =
    names.length === 1
      ? names[0]
      : names.length === 2
        ? `${names[0]} and ${names[1]}`
        : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
  return zeroCloses.length === 1
    ? ` ${label} closed at zero and was not carried.`
    : ` ${zeroCloses.length} drinks closed at zero and were not carried: ${label}.`;
}

/** Add missing carry-over drinks and repair uncounted rows that opened at zero. */
async function fillBarCarryOver(
  ctx: MutationCtx,
  args: {
    propertyId: Id<'properties'>;
    barId: Id<'bars'>;
    logDate: string;
    operatorUserId: Id<'users'>;
    recordedByUserId: Id<'users'>;
    shiftId?: Id<'shifts'>;
  },
): Promise<CarryFillResult> {
  const books = await barBooksOnDate(ctx, args.barId, args.logDate);
  const byBeverage = new Map(books.map((book) => [book.beverageId, book]));
  const { expected, zeroCloses } = await expectedCarryOverDrinks(ctx, {
    propertyId: args.propertyId,
    barId: args.barId,
    beforeDate: args.logDate,
  });

  const repairedLogs = [];
  let repaired = 0;
  for (const drink of expected) {
    const existing = byBeverage.get(drink.beverageId);
    if (!existing || !isUncountedZeroOpening(existing)) continue;
    const beverage = await ctx.db.get(drink.beverageId);
    if (!beverage) continue;
    const unitCost = existing.unitCostAtSale ?? (await resolveBeverageUnitCost(ctx, beverage));
    const sales = derivedSales(drink.closingStock, drink.closingStock, beverage.unitPrice, unitCost);
    await ctx.db.patch(existing._id, {
      openingStock: drink.closingStock,
      totalStock: drink.closingStock,
      closingStock: drink.closingStock,
      ...sales,
      lastUpdatedAt: Date.now(),
    });
    repaired += 1;
    repairedLogs.push({
      ...existing,
      openingStock: drink.closingStock,
      totalStock: drink.closingStock,
      closingStock: drink.closingStock,
      ...sales,
    });
  }

  const missing = expected.filter((drink) => !byBeverage.has(drink.beverageId));
  const inserted = [];
  let considered = 0;
  for (const drink of missing) {
    if (inserted.length >= AUTOFILL_BATCH) break;
    considered += 1;
    const beverage = await ctx.db.get(drink.beverageId);
    if (!beverage) continue;
    await openBarBookLine(ctx, {
      propertyId: args.propertyId,
      barId: args.barId,
      beverageId: drink.beverageId,
      logDate: args.logDate,
      operatorUserId: args.operatorUserId,
      recordedByUserId: args.recordedByUserId,
      shiftId: args.shiftId,
      openingStock: drink.closingStock,
      unitCost: await resolveBeverageUnitCost(ctx, beverage),
      unitPrice: beverage.unitPrice,
    });
    inserted.push({
      propertyId: args.propertyId,
      barId: args.barId,
      userId: args.operatorUserId,
      beverageId: drink.beverageId,
      logDate: args.logDate,
      salesQuantity: 0,
      salesValue: 0,
      cogsValue: 0,
      wasteQuantity: 0,
      compQuantity: 0,
    });
  }
  await refreshSalesSummariesForLogs(ctx, [...repairedLogs, ...inserted]);

  const gap = await sheetCarryGap(ctx, {
    propertyId: args.propertyId,
    barId: args.barId,
    logDate: args.logDate,
  });
  const remaining = Math.max(0, missing.length - considered);
  const added = inserted.length;
  const zeroNote = zeroCloseNote(zeroCloses);

  if (gap.expectedCount === 0 && books.length === 0 && added === 0 && repaired === 0) {
    return {
      ...emptyCarryFill('No carry-over stock found for this bar. Add a beverage manually.'),
      zeroCloses,
    };
  }
  if (added === 0 && repaired === 0 && gap.missing.length === 0) {
    return {
      success: true,
      message: `Carry-over drinks are already on this day's log.${zeroNote}`,
      added: 0,
      repaired: 0,
      remaining: 0,
      expectedCount: gap.expectedCount,
      presentCount: gap.presentCount,
      missing: [],
      zeroCloses,
    };
  }
  if (added === 0 && repaired === 0) {
    return {
      success: false,
      message: carryGapMessage(gap, args.logDate) ?? 'No active carry-over drinks to add. Add a beverage manually.',
      added: 0,
      repaired: 0,
      remaining,
      expectedCount: gap.expectedCount,
      presentCount: gap.presentCount,
      missing: gap.missing,
      zeroCloses,
    };
  }

  const presentLabel = `${gap.presentCount} of ${gap.expectedCount}`;
  const parts = [];
  if (added > 0) parts.push(added === 1 ? '1 drink added' : `${added} drinks added`);
  if (repaired > 0) parts.push(repaired === 1 ? '1 opening repaired' : `${repaired} openings repaired`);
  const message =
    remaining > 0
      ? `Opened ${presentLabel} drinks from the previous close. ${parts.join(', ')}. ${remaining} more still to add.`
      : gap.missing.length > 0
        ? `Opened ${presentLabel} drinks from the previous close. ${parts.join(', ')}. ${gap.missing.length} still missing.`
        : `Opened ${presentLabel} drinks from the previous close.${zeroNote}`;
  return {
    success: gap.missing.length === 0 || remaining > 0,
    message,
    added,
    repaired,
    remaining,
    expectedCount: gap.expectedCount,
    presentCount: gap.presentCount,
    missing: gap.missing,
    zeroCloses,
  };
}

async function refuseIncompleteSheet(
  ctx: MutationCtx | QueryCtx,
  propertyId: Id<'properties'>,
  barId: Id<'bars'>,
  logDate: string,
) {
  const gap = await sheetCarryGap(ctx, { propertyId, barId, logDate });
  return carryGapMessage(gap, logDate);
}

export const autofillMyToday = mutation({
  access: { permission: 'fnb.create', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    barId: v.id('bars'),
    salesUserId: v.optional(v.id('users')),
    logDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const denied = await assertCanOperateBar(ctx, auth, args.barId);
    if (denied) return emptyCarryFill(denied);
    const today = await propertyDateKey(ctx, args.propertyId);
    const logDate = args.logDate?.trim() || today;
    const bar = await ctx.db.get(args.barId);
    if (!bar || bar.propertyId !== args.propertyId || !bar.isActive) {
      return emptyCarryFill('Bar does not exist or does not belong to this property');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(logDate) || logDate > today) {
      return emptyCarryFill('Choose today or the previous open shift');
    }

    const books = await barBooksOnDate(ctx, args.barId, logDate);
    if (books.some((log) => log.isFinalized && !isStockCorrectionOpen(log))) {
      return emptyCarryFill(
        logDate === today ? 'Today is already finalized for this bar' : 'That day is already finalized for this bar',
      );
    }

    const correction = await correctionDayMessage(ctx, args.barId, logDate);
    if (correction) {
      if (!hasPropertyPermission(auth, args.propertyId, REOPEN_PERMISSION)) {
        return emptyCarryFill(correction);
      }
    } else if (logDate !== today) {
      const latestPriorDate = await latestPriorBarDate(ctx, { barId: args.barId, beforeDate: today });
      const priorBooks = latestPriorDate ? await barBooksOnDate(ctx, args.barId, latestPriorDate) : [];
      const latestPriorOpen =
        Boolean(latestPriorDate) && (priorBooks.length === 0 || priorBooks.some((log) => !log.isFinalized));
      if (
        !canFillCarryFromPriorClose({
          today,
          logDate,
          latestPriorDate,
          latestPriorOpen,
        })
      ) {
        return emptyCarryFill('Only today or the previous open shift can be filled from the prior close');
      }
    }

    const blocked = await priorStockHandoverBlock(ctx, {
      barId: args.barId,
      beforeDate: logDate,
      action: "opening today's stock",
    });
    if (blocked) return emptyCarryFill(blocked);

    const seller = await sellerForBarWrite(ctx, auth, {
      propertyId: args.propertyId,
      barId: args.barId,
      logDate,
      salesUserId: args.salesUserId,
    });
    if (seller.ok === false) return emptyCarryFill(seller.message);

    return fillBarCarryOver(ctx, {
      propertyId: args.propertyId,
      barId: args.barId,
      logDate,
      operatorUserId: seller.seller.userId,
      recordedByUserId: auth.user._id,
      shiftId: seller.seller.shiftId,
    });
  },
});

const missedDayResult = v.object({
  success: v.boolean(),
  message: v.string(),
  added: v.optional(v.number()),
  remaining: v.optional(v.number()),
  id: v.optional(v.id('userStockLogs')),
});

async function authorizeMissedDay(ctx: MutationCtx | QueryCtx, propertyId: Id<'properties'>) {
  const auth = await tryRequirePermission(ctx, 'fnb.create', propertyId);
  if (!auth) {
    const identity = await ctx.auth.getUserIdentity();
    return {
      ok: false as const,
      message: identity ? 'Unauthorized' : 'Not authenticated',
    };
  }
  if (!hasPropertyPermission(auth, propertyId, REOPEN_PERMISSION)) {
    return { ok: false as const, message: 'You do not have permission to record a missed bar day' };
  }
  return { ok: true as const, auth };
}

async function missedDayGate(
  ctx: MutationCtx,
  args: { propertyId: Id<'properties'>; barId: Id<'bars'>; logDate: string },
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.logDate)) {
    return { ok: false as const, message: 'Choose a valid date' };
  }
  const today = await propertyDateKey(ctx, args.propertyId);
  if (args.logDate >= today) {
    return { ok: false as const, message: 'A missed day has to be before today' };
  }
  const bar = await ctx.db.get(args.barId);
  if (!bar || bar.propertyId !== args.propertyId || !bar.isActive) {
    return { ok: false as const, message: 'Bar does not exist or does not belong to this property' };
  }
  const blocked = await priorStockHandoverBlock(ctx, {
    barId: args.barId,
    beforeDate: args.logDate,
    action: 'recording a missed day',
  });
  if (blocked) return { ok: false as const, message: blocked };
  const correction = await correctionDayMessage(ctx, args.barId, args.logDate);
  if (correction) return { ok: false as const, message: correction };
  const rows = await ctx.db
    .query('userStockLogs')
    .withIndex('by_barId_date', (q) => q.eq('barId', args.barId).eq('logDate', args.logDate))
    .collect();
  const books = selectBarBooks(rows);
  if (books.some((log) => log.isFinalized)) {
    return { ok: false as const, message: 'This day is already finalized. Reopen it to correct the count.' };
  }
  return { ok: true as const, books };
}

async function missedDaySeller(
  ctx: MutationCtx,
  args: {
    propertyId: Id<'properties'>;
    barId: Id<'bars'>;
    logDate: string;
    salesUserId: Id<'users'>;
  },
) {
  const waiters = await listActiveWaitersAndBartenders(ctx, args.propertyId);
  const waiter = waiters.find((person) => person._id === args.salesUserId);
  if (!waiter) return { ok: false as const, message: 'Choose a waiter or bartender' };
  const staff = await staffForUser(ctx, waiter._id);
  if (!staff || !isActiveStatus(staff.employmentStatus)) {
    return { ok: false as const, message: 'That person has no active staff record' };
  }
  if (!(await isStaffAssignedToBar(ctx, staff, args.barId))) {
    return { ok: false as const, message: 'That person is not linked to this bar' };
  }
  const seller = await ensureSellerShift(
    ctx,
    {
      userId: waiter._id,
      staffId: staff._id,
      barId: args.barId,
      name: waiter.name,
    },
    args.propertyId,
    args.logDate,
  );
  return { ok: true as const, seller };
}

export const getMissedBarDaySetup = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {
    propertyId: v.id('properties'),
    barId: v.id('bars'),
    logDate: v.string(),
  },
  returns: v.object({
    success: v.boolean(),
    message: v.optional(v.string()),
    waiters: v.array(v.object({ userId: v.id('users'), name: v.string() })),
    beverages: v.array(v.object({ _id: v.id('beverages'), name: v.string() })),
  }),
  handler: async (ctx, args) => {
    const access = await authorizeMissedDay(ctx, args.propertyId);
    if (!access.ok) return { success: false, message: access.message, waiters: [], beverages: [] };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.logDate)) {
      return { success: false, message: 'Choose a valid date', waiters: [], beverages: [] };
    }
    const today = await propertyDateKey(ctx, args.propertyId);
    if (args.logDate >= today) {
      return { success: false, message: 'A missed day has to be before today', waiters: [], beverages: [] };
    }
    const bar = await ctx.db.get(args.barId);
    if (!bar || bar.propertyId !== args.propertyId || !bar.isActive) {
      return { success: false, message: 'Bar not found for this property', waiters: [], beverages: [] };
    }
    const denied = await assertCanOperateBar(ctx, access.auth, args.barId);
    if (denied) return { success: false, message: denied, waiters: [], beverages: [] };

    const waiters = [];
    for (const person of await listActiveWaitersAndBartenders(ctx, args.propertyId)) {
      const staff = await staffForUser(ctx, person._id);
      if (!staff || !isActiveStatus(staff.employmentStatus)) continue;
      if (!(await isStaffAssignedToBar(ctx, staff, args.barId))) continue;
      waiters.push({ userId: person._id, name: person.name });
    }
    const beverages = await ctx.db
      .query('beverages')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .take(300);
    return {
      success: true,
      waiters,
      beverages: beverages
        .filter((row) => row.isActive)
        .map((row) => ({ _id: row._id, name: row.name }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
    };
  },
});

export const openMissedBarDay = mutation({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {
    propertyId: v.id('properties'),
    barId: v.id('bars'),
    logDate: v.string(),
    salesUserId: v.id('users'),
  },
  returns: missedDayResult,
  handler: async (ctx, args) => {
    const access = await authorizeMissedDay(ctx, args.propertyId);
    if (!access.ok) return { success: false, message: access.message, added: 0, remaining: 0 };
    const denied = await assertCanOperateBar(ctx, access.auth, args.barId);
    if (denied) return { success: false, message: denied, added: 0, remaining: 0 };
    const gate = await missedDayGate(ctx, args);
    if (!gate.ok) return { success: false, message: gate.message, added: 0, remaining: 0 };

    const seller = await missedDaySeller(ctx, args);
    if (!seller.ok) return { success: false, message: seller.message, added: 0, remaining: 0 };

    const filled = await fillBarCarryOver(ctx, {
      propertyId: args.propertyId,
      barId: args.barId,
      logDate: args.logDate,
      operatorUserId: seller.seller.userId,
      recordedByUserId: access.auth.user._id,
      shiftId: seller.seller.shiftId,
    });
    if (filled.added === 0 && filled.repaired === 0) {
      await closePastBarShiftWhenSheetIsClosed(ctx, args.propertyId, args.barId, args.logDate);
    }
    return {
      success: filled.success,
      message: filled.success
        ? `${filled.message} Enter the paper count, then finalize the day.`
        : filled.message,
      added: filled.added,
      remaining: filled.remaining,
    };
  },
});

export const addMissedBarBeverage = mutation({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {
    propertyId: v.id('properties'),
    barId: v.id('bars'),
    beverageId: v.id('beverages'),
    logDate: v.string(),
    salesUserId: v.id('users'),
  },
  returns: missedDayResult,
  handler: async (ctx, args) => {
    const access = await authorizeMissedDay(ctx, args.propertyId);
    if (!access.ok) return { success: false, message: access.message };
    const denied = await assertCanOperateBar(ctx, access.auth, args.barId);
    if (denied) return { success: false, message: denied };
    const gate = await missedDayGate(ctx, args);
    if (!gate.ok) return { success: false, message: gate.message };
    const beverage = await ctx.db.get(args.beverageId);
    if (!beverage || beverage.propertyId !== args.propertyId || !beverage.isActive) {
      return { success: false, message: 'Beverage does not exist or is inactive' };
    }
    if (gate.books.some((log) => log.beverageId === args.beverageId)) {
      return { success: false, message: 'This drink is already on this day' };
    }
    const seller = await missedDaySeller(ctx, args);
    if (!seller.ok) return { success: false, message: seller.message };
    const openingStock = await carryOverOpeningStock(ctx, {
      barId: args.barId,
      beverageId: args.beverageId,
      beforeDate: args.logDate,
    });
    const stockLogId = await openBarBookLine(ctx, {
      propertyId: args.propertyId,
      barId: args.barId,
      beverageId: args.beverageId,
      logDate: args.logDate,
      operatorUserId: seller.seller.userId,
      recordedByUserId: access.auth.user._id,
      shiftId: seller.seller.shiftId,
      openingStock,
      unitCost: await resolveBeverageUnitCost(ctx, beverage),
      unitPrice: beverage.unitPrice,
    });
    await refreshSalesSummariesForLog(ctx, {
      propertyId: args.propertyId,
      barId: args.barId,
      userId: seller.seller.userId,
      beverageId: args.beverageId,
      logDate: args.logDate,
      salesQuantity: 0,
      salesValue: 0,
      cogsValue: 0,
      wasteQuantity: 0,
      compQuantity: 0,
    });
    return {
      success: true,
      message: 'Drink added. Enter the paper count, then finalize the day.',
      id: stockLogId,
    };
  },
});

type ClosingCount = {
  closingStock: number;
  wasteQuantity?: number;
  wasteReason?: string;
  compQuantity?: number;
  compReason?: string;
};

async function prepareClosingCount(
  ctx: MutationCtx,
  log: Doc<'userStockLogs'>,
  args: ClosingCount,
  today: string,
) {
  if (!log.barId) {
    return { ok: false as const, message: 'This stock row is not on a bar' };
  }
  const openPrior = await openPriorBarBooks(ctx, { barId: log.barId, beforeDate: today });
  const closingPriorDay = openPrior.some((row) => row._id === log._id);
  if (isStockCorrectionOpen(log)) {
    return { ok: false as const, message: STOCK_CORRECTION_MESSAGE };
  }
  if (log.logDate !== today && !closingPriorDay) {
    return { ok: false as const, message: 'You can only update today\'s stock log, or the previous open shift while it is still open' };
  }
  if (log.isFinalized) {
    return { ok: false as const, message: 'Cannot update finalized stock log' };
  }
  if (args.closingStock < 0) {
    return { ok: false as const, message: 'Closing stock cannot be negative' };
  }
  const beverage = await ctx.db.get(log.beverageId);
  if (!beverage) {
    return { ok: false as const, message: 'Associated beverage does not exist' };
  }
  try {
    const sales = derivedSales(
      log.totalStock,
      args.closingStock,
      beverage.unitPrice,
      await resolveBeverageUnitCost(ctx, beverage),
      args.wasteQuantity ?? log.wasteQuantity,
      args.compQuantity ?? log.compQuantity,
    );
    return { ok: true as const, sales };
  } catch (error: any) {
    return { ok: false as const, message: error?.message || 'Closing stock cannot be greater than total stock' };
  }
}

export const saveMyClosingStock = mutation({
  access: { permission: 'fnb.update' },
  args: {
    stockLogId: v.id('userStockLogs'),
    closingStock: v.number(),
    wasteQuantity: v.optional(v.number()),
    wasteReason: v.optional(v.string()),
    compQuantity: v.optional(v.number()),
    compReason: v.optional(v.string()),
    salesUserId: v.optional(v.id('users')),
  },
  handler: async (ctx, args) => {
    const existingLog = await ctx.db.get(args.stockLogId);
    if (!existingLog) {
      return { success: false, message: 'User stock log does not exist' };
    }
    const auth = await requirePermission(ctx, 'fnb.update', existingLog.propertyId);
    if (!existingLog.barId) {
      return { success: false, message: 'This stock row is not on a bar' };
    }
    const denied = await assertCanOperateBar(ctx, auth, existingLog.barId);
    if (denied) return { success: false, message: denied };
    const today = await propertyDateKey(ctx, existingLog.propertyId);
    const prepared = await prepareClosingCount(ctx, existingLog, args, today);
    if (!prepared.ok) return { success: false, message: prepared.message };
    const seller = await sellerForBarWrite(ctx, auth, {
      propertyId: existingLog.propertyId,
      barId: existingLog.barId,
      logDate: existingLog.logDate,
      salesUserId: args.salesUserId,
      preferUserId: existingLog.userId,
    });
    if (seller.ok === false) return { success: false, message: seller.message };
    const claimed = await claimStockLogSeller(ctx, existingLog, seller.seller, auth.user._id);

    await ctx.db.patch(args.stockLogId, {
      closingStock: args.closingStock,
      ...prepared.sales,
      ...(args.wasteReason !== undefined ? { wasteReason: args.wasteReason } : {}),
      ...(args.compReason !== undefined ? { compReason: args.compReason } : {}),
      lastUpdatedAt: Date.now(),
    });
    await refreshSalesSummariesForLog(ctx, {
      ...claimed,
      salesQuantity: prepared.sales.salesQuantity,
      salesValue: prepared.sales.salesValue,
      cogsValue: prepared.sales.cogsValue,
      wasteQuantity: prepared.sales.wasteQuantity,
      compQuantity: prepared.sales.compQuantity,
    });
    return { success: true, message: 'Closing stock saved' };
  },
});

const SAVE_BATCH = 10;

export const saveMyClosingStocks = mutation({
  access: { permission: 'fnb.update' },
  args: {
    salesUserId: v.optional(v.id('users')),
    lines: v.array(
      v.object({
        stockLogId: v.id('userStockLogs'),
        closingStock: v.number(),
        wasteQuantity: v.optional(v.number()),
        compQuantity: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    if (args.lines.length === 0) {
      return { success: false, message: 'No stock logs to save', saved: 0 };
    }
    const batch = args.lines.slice(0, SAVE_BATCH);
    const logs: Array<{ log: Doc<'userStockLogs'>; line: (typeof batch)[number] }> = [];
    for (const line of batch) {
      const log = await ctx.db.get(line.stockLogId);
      if (!log) return { success: false, message: 'User stock log does not exist', saved: 0 };
      logs.push({ log, line });
    }
    const propertyId = logs[0].log.propertyId;
    const barId = logs[0].log.barId;
    if (!barId || logs.some(({ log }) => log.propertyId !== propertyId || log.barId !== barId)) {
      return { success: false, message: 'Stock logs must belong to the same bar', saved: 0 };
    }
    const auth = await requirePermission(ctx, 'fnb.update', propertyId);
    const denied = await assertCanOperateBar(ctx, auth, barId);
    if (denied) return { success: false, message: denied, saved: 0 };
    const seller = await sellerForBarWrite(ctx, auth, {
      propertyId,
      barId,
      logDate: logs[0].log.logDate,
      salesUserId: args.salesUserId,
      preferUserId: logs.every(({ log }) => log.userId === logs[0].log.userId)
        ? logs[0].log.userId
        : undefined,
    });
    if (seller.ok === false) return { success: false, message: seller.message, saved: 0 };

    const today = await propertyDateKey(ctx, propertyId);
    const prepared = [];
    for (const { log, line } of logs) {
      const result = await prepareClosingCount(ctx, log, line, today);
      if (!result.ok) return { success: false, message: result.message, saved: 0 };
      prepared.push({ log, line, sales: result.sales });
    }

    const now = Date.now();
    const summaries = [];
    for (const { log, line, sales } of prepared) {
      const claimed = await claimStockLogSeller(ctx, log, seller.seller, auth.user._id);
      await ctx.db.patch(log._id, {
        closingStock: line.closingStock,
        ...sales,
        lastUpdatedAt: now,
      });
      summaries.push({
        ...claimed,
        salesQuantity: sales.salesQuantity,
        salesValue: sales.salesValue,
        cogsValue: sales.cogsValue,
        wasteQuantity: sales.wasteQuantity,
        compQuantity: sales.compQuantity,
      });
    }
    await refreshSalesSummariesForLogs(ctx, summaries);
    const count = prepared.length;
    return {
      success: true,
      message: count === 1 ? '1 stock row saved' : `${count} stock rows saved`,
      saved: count,
    };
  },
});

export const finalizeMyToday = mutation({
  access: { permission: 'fnb.update', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    barId: v.id('bars'),
    salesUserId: v.optional(v.id('users')),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const denied = await assertCanOperateBar(ctx, auth, args.barId);
    if (denied) return { success: false, message: denied };
    const logDate = await propertyDateKey(ctx, args.propertyId);
    const rows = await ctx.db
      .query('userStockLogs')
      .withIndex('by_barId_date', (q) => q.eq('barId', args.barId).eq('logDate', logDate))
      .collect();
    const grouped = new Map<Id<'beverages'>, typeof rows>();
    for (const row of rows) {
      const list = grouped.get(row.beverageId) ?? [];
      list.push(row);
      grouped.set(row.beverageId, list);
    }
    const logs: Doc<'userStockLogs'>[] = [];
    for (const group of grouped.values()) {
      const book = group.find((row) => row.holder === 'bar');
      if (book) logs.push(book);
      else if (group.length === 1) logs.push(group[0]);
    }

    if (logs.length === 0) {
      return { success: false, message: 'No stock logs to finalize for today' };
    }
    const incompleteToday = await refuseIncompleteSheet(ctx, args.propertyId, args.barId, logDate);
    if (incompleteToday) return { success: false, message: incompleteToday };
    const corrections = logs.filter((log) => isStockCorrectionOpen(log));
    const staffLogs = logs.filter((log) => !isStockCorrectionOpen(log));
    const staffOpen = staffLogs.filter((log) => !log.isFinalized);
    if (staffOpen.length === 0 && corrections.length > 0) {
      return { success: false, message: STOCK_CORRECTION_MESSAGE };
    }
    if (staffLogs.length === 0) {
      return { success: false, message: 'No stock logs to finalize for today' };
    }
    const seller = await sellerForBarWrite(ctx, auth, {
      propertyId: args.propertyId,
      barId: args.barId,
      logDate,
      salesUserId: args.salesUserId,
      preferUserId: logs.every((log) => log.userId === logs[0].userId) ? logs[0].userId : undefined,
    });
    if (seller.ok === false) return { success: false, message: seller.message };

    const now = Date.now();
    const finalized: Array<(typeof logs)[number] & { cogsValue: number }> = [];
    for (const log of staffLogs) {
      const claimed = await claimStockLogSeller(ctx, log, seller.seller, auth.user._id);
      const cogs = await computeCogsSnapshot(ctx, claimed);
      if (!log.isFinalized) {
        await ctx.db.patch(log._id, { isFinalized: true, ...cogs, lastUpdatedAt: now });
      } else if (log.cogsValue === undefined || log.unitCostAtSale === undefined) {
        await ctx.db.patch(log._id, { ...cogs, lastUpdatedAt: now });
      }
      finalized.push({ ...claimed, ...cogs });
    }
    await refreshSalesSummariesForLogs(ctx, finalized);
    await finalizeOpenBarShifts(ctx, { barId: args.barId, shiftDate: logDate, now });
    return { success: true, message: 'Today\'s stock logs finalized' };
  },
});

export const finalizeMyPriorDay = mutation({
  access: { permission: 'fnb.update', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    barId: v.id('bars'),
    salesUserId: v.optional(v.id('users')),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const denied = await assertCanOperateBar(ctx, auth, args.barId);
    if (denied) return { success: false, message: denied };
    const bar = await ctx.db.get(args.barId);
    if (!bar || bar.propertyId !== args.propertyId) {
      return { success: false, message: 'Bar does not exist or does not belong to this property' };
    }
    const today = await propertyDateKey(ctx, args.propertyId);
    const now = Date.now();
    const open = await openPriorBarBooks(ctx, { barId: args.barId, beforeDate: today });
    const staffOpen = open.filter((log) => !isStockCorrectionOpen(log));
    if (staffOpen.length === 0) {
      if (open.length > 0) return { success: false, message: STOCK_CORRECTION_MESSAGE };
      const closed = await finalizeOpenPriorShifts(ctx, { barId: args.barId, beforeDate: today, now });
      return closed > 0
        ? { success: true, message: 'The previous shift is closed' }
        : { success: false, message: 'The previous shift is already closed' };
    }
    const incompletePrior = await refuseIncompleteSheet(
      ctx,
      args.propertyId,
      args.barId,
      staffOpen[0].logDate,
    );
    if (incompletePrior) return { success: false, message: incompletePrior };
    const seller = await sellerForBarWrite(ctx, auth, {
      propertyId: args.propertyId,
      barId: args.barId,
      logDate: staffOpen[0].logDate,
      salesUserId: args.salesUserId,
      preferUserId: staffOpen.every((log) => log.userId === staffOpen[0].userId)
        ? staffOpen[0].userId
        : undefined,
    });
    if (seller.ok === false) return { success: false, message: seller.message };

    const finalized = [];
    for (const log of staffOpen) {
      const claimed = await claimStockLogSeller(ctx, log, seller.seller, auth.user._id);
      const cogs = await computeCogsSnapshot(ctx, claimed);
      await ctx.db.patch(log._id, { isFinalized: true, ...cogs, lastUpdatedAt: now });
      finalized.push({ ...claimed, ...cogs });
    }
    await refreshSalesSummariesForLogs(ctx, finalized);
    await finalizeOpenPriorShifts(ctx, { barId: args.barId, beforeDate: today, now });
    return { success: true, message: 'The previous shift is closed' };
  },
});

function roundMoney(value: number) {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

const barStockValueBarValidator = v.object({
  barId: v.id('bars'),
  barName: v.string(),
  openingValue: v.number(),
  salesValue: v.number(),
  stockAtHandValue: v.number(),
});

export const getBarStockValueSummary = query({
  access: { permission: 'fnb.read', propertyArg: 'propertyId' },
  args: {
    propertyId: v.id('properties'),
    logDate: v.optional(v.string()),
    barId: v.optional(v.id('bars')),
  },
  returns: v.object({
    dateKey: v.string(),
    today: v.string(),
    openingValue: v.number(),
    salesValue: v.number(),
    stockAtHandValue: v.number(),
    includesStoreStock: v.boolean(),
    storeOpeningValue: v.number(),
    storeStockAtHandValue: v.number(),
    bars: v.array(barStockValueBarValidator),
    availableBars: v.array(v.object({
      barId: v.id('bars'),
      barName: v.string(),
    })),
  }),
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const today = await propertyDateKey(ctx, args.propertyId);
    const dateKey = resolveViewDateKey(today, args.logDate);
    const scope = await assignedBarIdsForUser(ctx, auth, args.propertyId);
    const propertyBars = await ctx.db
      .query('bars')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .take(200);
    const visibleBars = propertyBars.filter(
      (bar) => scope === 'all' || scope.includes(bar._id),
    );
    const targetBars = args.barId
      ? visibleBars.filter((bar) => bar._id === args.barId)
      : visibleBars;
    const availableBars = visibleBars
      .filter((bar) => bar.isActive)
      .map((bar) => ({ barId: bar._id, barName: bar.name }))
      .sort((a, b) => a.barName.localeCompare(b.barName, undefined, { sensitivity: 'base' }));

    const beverageCache = new Map<Id<'beverages'>, Doc<'beverages'> | null>();
    const beverageOf = async (beverageId: Id<'beverages'>) => {
      if (!beverageCache.has(beverageId)) {
        beverageCache.set(beverageId, await ctx.db.get(beverageId));
      }
      return beverageCache.get(beverageId) ?? null;
    };
    const unitPriceOf = async (beverageId: Id<'beverages'>) => {
      const beverage = await beverageOf(beverageId);
      return beverage?.unitPrice ?? 0;
    };

    const bars: Array<{
      barId: Id<'bars'>;
      barName: string;
      openingValue: number;
      salesValue: number;
      stockAtHandValue: number;
    }> = [];

    for (const bar of targetBars) {
      const dayRows = await ctx.db
        .query('userStockLogs')
        .withIndex('by_barId_date', (q) => q.eq('barId', bar._id).eq('logDate', dateKey))
        .take(500);
      const books = selectBarBooks(dayRows);
      const seen = new Set<Id<'beverages'>>();
      let openingValue = 0;
      let salesValue = 0;
      let stockAtHandValue = 0;

      if (books.length > 0) {
        for (const log of books) {
          seen.add(log.beverageId);
          const unitPrice = await unitPriceOf(log.beverageId);
          openingValue += (log.openingStock ?? 0) * unitPrice;
          salesValue += log.salesValue ?? 0;
          stockAtHandValue += Math.max(0, log.closingStock) * unitPrice;
        }
      }

      const dayReconciled = books.length > 0 && books.every((log) => log.isFinalized);
      const priorBooks = dayReconciled
        ? []
        : await latestPriorBarBooks(ctx, { barId: bar._id, beforeDate: dateKey });
      if (priorBooks.length > 0) {
        const priorOpen = priorBooks.some((log) => !log.isFinalized);
        for (const log of priorBooks) {
          if (seen.has(log.beverageId)) continue;
          const unitPrice = await unitPriceOf(log.beverageId);
          if (priorOpen) {
            openingValue += (log.openingStock ?? 0) * unitPrice;
            salesValue += log.salesValue ?? 0;
            stockAtHandValue += Math.max(0, log.closingStock) * unitPrice;
            continue;
          }
          const carried = Math.max(0, log.closingStock);
          if (carried <= 0 && books.length > 0) continue;
          openingValue += carried * unitPrice;
          stockAtHandValue += carried * unitPrice;
        }
      }

      if (!bar.isActive && stockAtHandValue <= 0 && books.length === 0) continue;

      bars.push({
        barId: bar._id,
        barName: bar.name,
        openingValue: roundMoney(openingValue),
        salesValue: roundMoney(salesValue),
        stockAtHandValue: roundMoney(stockAtHandValue),
      });
    }

    bars.sort((a, b) => a.barName.localeCompare(b.barName, undefined, { sensitivity: 'base' }));

    const includeStoreStock =
      !args.barId && hasPropertyPermission(auth, args.propertyId, 'inventory.read');
    const storeValues = includeStoreStock
      ? await storeStockAtBottleCost(ctx, {
          propertyId: args.propertyId,
          dateKey,
        })
      : { openingValue: 0, onHandValue: 0 };

    return {
      dateKey,
      today,
      openingValue: roundMoney(bars.reduce((sum, bar) => sum + bar.openingValue, 0)),
      salesValue: roundMoney(bars.reduce((sum, bar) => sum + bar.salesValue, 0)),
      stockAtHandValue: roundMoney(bars.reduce((sum, bar) => sum + bar.stockAtHandValue, 0)),
      includesStoreStock: includeStoreStock,
      storeOpeningValue: roundMoney(storeValues.openingValue),
      storeStockAtHandValue: roundMoney(storeValues.onHandValue),
      bars,
      availableBars,
    };
  },
});

/** Store bottles on the selected day, priced at bottle cost like Store Inventory. */
async function storeStockAtBottleCost(
  ctx: QueryCtx,
  args: {
    propertyId: Id<'properties'>;
    dateKey: string;
  },
) {
  const inventories = await ctx.db
    .query('storeInventories')
    .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
    .take(500);
  const transactions = await ctx.db
    .query('storeTransactions')
    .withIndex('by_propertyId_txnDateKey', (q) =>
      q.eq('propertyId', args.propertyId).gte('txnDateKey', args.dateKey),
    )
    .take(2000);
  const movementsByBeverage = new Map<
    Id<'beverages'>,
    Array<{
      txnType: 'receive' | 'issue' | 'count_adjust';
      qty: number;
      unitCost?: number;
      totalCost?: number;
      txnDate: number;
      createdAt: number;
      txnDateKey: string;
      changesStoreQty: boolean;
    }>
  >();

  for (const transaction of transactions) {
    const rows = movementsByBeverage.get(transaction.beverageId) ?? [];
    rows.push({
      txnType: transaction.txnType,
      qty: transaction.qty,
      unitCost: transaction.unitCost,
      totalCost: transaction.totalCost,
      txnDate: transaction.txnDate,
      createdAt: transaction._creationTime,
      txnDateKey: transaction.txnDateKey,
      changesStoreQty: storeTxnChangesQty(transaction),
    });
    movementsByBeverage.set(transaction.beverageId, rows);
  }

  let openingValue = 0;
  let onHandValue = 0;
  for (const inventory of inventories) {
    const beverage = await ctx.db.get(inventory.beverageId);
    const unitCost =
      inventory.unitCost ?? (await resolveBeverageUnitCost(ctx, beverage));
    const values = replayStoreValuesOnDate({
      qtyInStore: inventory.qtyInStore,
      unitCost,
      dateKey: args.dateKey,
      movements: movementsByBeverage.get(inventory.beverageId) ?? [],
    });
    openingValue += values.openingValue;
    onHandValue += values.onHandValue;
  }

  return { openingValue, onHandValue };
}

