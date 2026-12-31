import { MutationCtx, QueryCtx } from "../_generated/server";
import { mirrorStoreQtyToBarLocation, weightedAverageCost } from "./inventoryStock";
import { landedCratePurchase, type CratePurchase } from "../../lib/crateCost";
import { Doc, Id } from "../_generated/dataModel";
import { localDayBounds, propertyTimeZone } from "./billingPeriods";
import { ensureBarDayShift } from "./shiftHelpers";
import { recordNotification } from "./notifications";

type DbCtx = MutationCtx | QueryCtx;

export type StoreTxnType = "receive" | "issue" | "count_adjust";

export async function issueStockToUser(
  ctx: MutationCtx,
  args: {
    propertyId: Id<"properties">;
    beverageId: Id<"beverages">;
    barId: Id<"bars">;
    userId: Id<"users">;
    qty: number;
    notes?: string;
    stockRequestLineId?: Id<"stockRequestLines">;
    unitPrice: number;
    unitCost: number;
    now?: number;
  },
): Promise<{ success: true; transactionId: Id<"storeTransactions"> } | { success: false; message: string }> {
  if (args.qty <= 0) {
    return { success: false, message: "Quantity must be greater than 0" };
  }

  const now = args.now ?? Date.now();
  const txnDateKey = await propertyDateKey(ctx, args.propertyId, now);
  const inventory = await findStoreInventory(ctx, args.propertyId, args.beverageId);
  if (!inventory) {
    return { success: false, message: "No store inventory exists for this beverage. Receive stock first." };
  }
  if (inventory.qtyInStore < args.qty) {
    return { success: false, message: "Insufficient stock in store" };
  }

  const preview = await previewIssueToStockLog(ctx, {
    userId: args.userId,
    barId: args.barId,
    beverageId: args.beverageId,
    logDate: txnDateKey,
    qty: args.qty,
  });
  if (preview.error) {
    return { success: false, message: preview.error };
  }

  const bottleCost = purchaseUnitCost(inventory.unitCost) ? inventory.unitCost : args.unitCost;
  const transactionId = await ctx.db.insert("storeTransactions", {
    propertyId: args.propertyId,
    beverageId: args.beverageId,
    barId: args.barId,
    userId: args.userId,
    txnType: "issue",
    qty: args.qty,
    unitCost: bottleCost,
    totalCost: lineTotalCost(args.qty, bottleCost),
    txnDate: now,
    txnDateKey,
    notes: args.notes,
    stockRequestLineId: args.stockRequestLineId,
  });
  const newQty = await applyStoreQtyChange(ctx, inventory, -args.qty);
  await applyIssuedQtyToStockLog(ctx, {
    propertyId: args.propertyId,
    userId: args.userId,
    barId: args.barId,
    beverageId: args.beverageId,
    logDate: txnDateKey,
    qty: args.qty,
    unitPrice: args.unitPrice,
    unitCost: args.unitCost,
  });
  await maybeOpenReorderAlert(ctx, {
    propertyId: args.propertyId,
    beverageId: args.beverageId,
    qtyInStore: newQty,
    reorderThreshold: inventory.reorderThreshold,
  });
  return { success: true, transactionId };
}

export async function propertyDateKey(
  ctx: DbCtx,
  propertyId: Id<"properties">,
  now = Date.now(),
): Promise<string> {
  const property = await ctx.db.get(propertyId);
  return localDayBounds(now, propertyTimeZone(property)).dateKey;
}

export async function findStoreInventory(
  ctx: DbCtx,
  propertyId: Id<"properties">,
  beverageId: Id<"beverages">,
) {
  return await ctx.db
    .query("storeInventories")
    .withIndex("by_propertyId_beverageId", (q) =>
      q.eq("propertyId", propertyId).eq("beverageId", beverageId),
    )
    .first();
}

/** The bar's sheet for one drink on one day. One personal leftover row is used until a bar book exists. */
export async function findBarDayLog(
  ctx: DbCtx,
  barId: Id<"bars">,
  beverageId: Id<"beverages">,
  logDate: string,
) {
  const rows = await ctx.db
    .query("userStockLogs")
    .withIndex("by_barId_beverage_date", (q) =>
      q.eq("barId", barId).eq("beverageId", beverageId).eq("logDate", logDate),
    )
    .collect();
  const book = rows.find((row) => row.holder === "bar");
  if (book) return book;
  if (rows.length === 1) return rows[0];
  return null;
}

/** A requested calendar day, or today when the request is missing, invalid, or still in the future. */
export function resolveViewDateKey(today: string, requested?: string): string {
  const value = requested?.trim() ?? "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value) && value <= today) return value;
  return today;
}

/** Calendar day before a property date key. The key is already in the property timezone. */
export function previousDateKey(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  return shiftDateKey(dateKey, -1);
}

/** Calendar day after a property date key. The key is already in the property timezone. */
export function nextDateKey(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  return shiftDateKey(dateKey, 1);
}

/**
 * Staff may fill today, the latest sheet before today while it is still open,
 * or the next day after the last sheet when that day was never opened.
 */
export function canFillCarryFromPriorClose(args: {
  today: string;
  logDate: string;
  latestPriorDate: string | null;
  latestPriorOpen: boolean;
}): boolean {
  if (args.logDate === args.today) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.logDate) || args.logDate > args.today) return false;
  if (args.latestPriorDate === args.logDate) return args.latestPriorOpen;
  if (args.latestPriorOpen || !args.latestPriorDate) return false;
  return nextDateKey(args.latestPriorDate) === args.logDate && args.logDate < args.today;
}

/** The bar's sheet for each drink on one day. One personal leftover row is used until a bar book exists. */
export function selectBarBooks(rows: Doc<"userStockLogs">[]): Doc<"userStockLogs">[] {
  const grouped = new Map<Id<"beverages">, Doc<"userStockLogs">[]>();
  for (const row of rows) {
    const list = grouped.get(row.beverageId) ?? [];
    list.push(row);
    grouped.set(row.beverageId, list);
  }
  const books: Doc<"userStockLogs">[] = [];
  for (const group of grouped.values()) {
    const book = group.find((row) => row.holder === "bar");
    if (book) books.push(book);
    else if (group.length === 1) books.push(group[0]);
  }
  return books;
}

/** The bar sheet for each drink, kept separate for every bar in the rows. */
export function selectBarBooksByBar(rows: Doc<"userStockLogs">[]): Doc<"userStockLogs">[] {
  const grouped = new Map<string, Doc<"userStockLogs">[]>();
  for (const row of rows) {
    const key = row.barId ?? row._id;
    const list = grouped.get(key) ?? [];
    list.push(row);
    grouped.set(key, list);
  }
  return [...grouped.values()].flatMap((group) => selectBarBooks(group));
}

/** Every bar-sheet row for one bar on one date. */
export async function barBooksOnDate(
  ctx: DbCtx,
  barId: Id<"bars">,
  logDate: string,
): Promise<Doc<"userStockLogs">[]> {
  const rows = await ctx.db
    .query("userStockLogs")
    .withIndex("by_barId_date", (q) => q.eq("barId", barId).eq("logDate", logDate))
    .collect();
  return selectBarBooks(rows);
}

/** The latest stock date for this bar before the given day, even when that date has no bar book. */
export async function latestPriorBarDate(
  ctx: DbCtx,
  args: { barId: Id<"bars">; beforeDate: string },
): Promise<string | null> {
  const latest = await ctx.db
    .query("userStockLogs")
    .withIndex("by_barId_date", (q) => q.eq("barId", args.barId).lt("logDate", args.beforeDate))
    .order("desc")
    .first();
  return latest?.logDate ?? null;
}

/** The bar's sheet on the latest date before this one. */
export async function latestPriorBarBooks(
  ctx: DbCtx,
  args: { barId: Id<"bars">; beforeDate: string },
): Promise<Doc<"userStockLogs">[]> {
  const latestDate = await latestPriorBarDate(ctx, args);
  if (!latestDate) return [];
  return barBooksOnDate(ctx, args.barId, latestDate);
}

/**
 * The previous day My Stock should finish before today.
 * An open latest sheet stays the target. A finalized sheet is followed by the
 * next unopened day, so a missing yesterday is filled from that close.
 */
export async function priorCarryTarget(
  ctx: DbCtx,
  args: { barId: Id<"bars">; today: string },
): Promise<{ logDate: string; canFill: boolean } | null> {
  const latestDate = await latestPriorBarDate(ctx, { barId: args.barId, beforeDate: args.today });
  if (!latestDate) return null;
  const books = await barBooksOnDate(ctx, args.barId, latestDate);
  const latestOpen = books.length === 0 || books.some((book) => !book.isFinalized);
  if (latestOpen) return { logDate: latestDate, canFill: true };
  const nextDay = nextDateKey(latestDate);
  if (nextDay < args.today) return { logDate: nextDay, canFill: true };
  return { logDate: latestDate, canFill: false };
}

export type CarryDrink = {
  beverageId: Id<"beverages">;
  name: string;
  closingStock: number;
};

export type SheetCarryGap = {
  expectedCount: number;
  presentCount: number;
  missing: CarryDrink[];
  zeroCloses: CarryDrink[];
};

/** A row that was opened at zero and has not been received, counted, or sold. */
export function isUncountedZeroOpening(log: {
  isFinalized: boolean;
  openingStock: number;
  newStockReceived: number;
  totalStock: number;
  closingStock: number;
  salesQuantity: number;
  wasteQuantity?: number;
  compQuantity?: number;
}): boolean {
  return (
    !log.isFinalized &&
    log.openingStock === 0 &&
    log.newStockReceived === 0 &&
    log.closingStock === log.totalStock &&
    log.salesQuantity === 0 &&
    (log.wasteQuantity ?? 0) === 0 &&
    (log.compQuantity ?? 0) === 0
  );
}

async function beverageName(ctx: DbCtx, beverageId: Id<"beverages">): Promise<string> {
  const beverage = await ctx.db.get(beverageId);
  return beverage?.name?.trim() || "Unknown drink";
}

/**
 * Drinks that must be on this date's sheet.
 * A drink on the latest earlier sheet carries only when that close is above zero.
 * A drink missing from that sheet still carries when its last finalized close is above zero.
 */
export async function expectedCarryOverDrinks(
  ctx: DbCtx,
  args: { propertyId: Id<"properties">; barId: Id<"bars">; beforeDate: string },
): Promise<{ expected: CarryDrink[]; zeroCloses: CarryDrink[] }> {
  const priorBooks = await latestPriorBarBooks(ctx, {
    barId: args.barId,
    beforeDate: args.beforeDate,
  });
  const onPrior = new Set(priorBooks.map((book) => book.beverageId));
  const expected: CarryDrink[] = [];
  const zeroCloses: CarryDrink[] = [];

  for (const book of priorBooks) {
    if (!book.isFinalized) continue;
    const drink = {
      beverageId: book.beverageId,
      name: await beverageName(ctx, book.beverageId),
      closingStock: book.closingStock,
    };
    if (book.closingStock > 0) expected.push(drink);
    else zeroCloses.push(drink);
  }

  const beverages = await ctx.db
    .query("beverages")
    .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
    .take(500);
  for (const beverage of beverages) {
    if (!beverage.isActive || onPrior.has(beverage._id)) continue;
    const closingStock = await lastFinalizedClosingStock(ctx, {
      barId: args.barId,
      beverageId: beverage._id,
      beforeDate: args.beforeDate,
    });
    if (closingStock > 0) {
      expected.push({
        beverageId: beverage._id,
        name: beverage.name?.trim() || "Unknown drink",
        closingStock,
      });
    }
  }

  expected.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  zeroCloses.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return { expected, zeroCloses };
}

/** Compare one bar day with the drinks that should have carried onto it. */
export async function sheetCarryGap(
  ctx: DbCtx,
  args: {
    propertyId: Id<"properties">;
    barId: Id<"bars">;
    logDate: string;
  },
): Promise<SheetCarryGap> {
  const { expected, zeroCloses } = await expectedCarryOverDrinks(ctx, {
    propertyId: args.propertyId,
    barId: args.barId,
    beforeDate: args.logDate,
  });
  const books = await barBooksOnDate(ctx, args.barId, args.logDate);
  const present = new Set(books.map((book) => book.beverageId));
  const missing = expected.filter((drink) => !present.has(drink.beverageId));
  return {
    expectedCount: expected.length,
    presentCount: expected.length - missing.length,
    missing,
    zeroCloses,
  };
}

export function carryGapMessage(gap: SheetCarryGap, logDate: string): string | null {
  if (gap.missing.length === 0) return null;
  const names = joinNames(gap.missing.map((drink) => drink.name));
  const drinkLabel = gap.missing.length === 1 ? "1 drink" : `${gap.missing.length} drinks`;
  return `${logDate} is missing ${drinkLabel} from the previous close: ${names}. Add them before this day can close.`;
}

/** The latest prior sheet is finalized, but drinks that should have carried onto it are absent. */
export async function incompletePriorSheetMessage(
  ctx: DbCtx,
  args: { barId: Id<"bars">; beforeDate: string; action: string },
): Promise<string | null> {
  const priorBooks = await latestPriorBarBooks(ctx, args);
  if (priorBooks.length === 0) return null;
  if (priorBooks.some((book) => !book.isFinalized)) return null;
  const bar = await ctx.db.get(args.barId);
  if (!bar) return null;
  const priorDate = priorBooks[0].logDate;
  const gap = await sheetCarryGap(ctx, {
    propertyId: bar.propertyId,
    barId: args.barId,
    logDate: priorDate,
  });
  if (gap.missing.length === 0) return null;
  const names = joinNames(gap.missing.map((drink) => drink.name));
  const drinkLabel = gap.missing.length === 1 ? "1 drink" : `${gap.missing.length} drinks`;
  return `The ${priorDate} sheet at ${bar.name} is missing ${drinkLabel} from the previous close: ${names}. Add those drinks and finalize that day before ${args.action}.`;
}

/** Open bar-sheet rows on the latest date before this one. */
export async function openPriorBarBooks(
  ctx: DbCtx,
  args: { barId: Id<"bars">; beforeDate: string },
): Promise<Doc<"userStockLogs">[]> {
  const books = await latestPriorBarBooks(ctx, args);
  return books.filter((log) => !log.isFinalized);
}

/** Unfinalized F&B shifts at this bar before this date. */
export async function openPriorShifts(
  ctx: DbCtx,
  args: { barId: Id<"bars">; beforeDate: string },
): Promise<Doc<"shifts">[]> {
  const rows = await ctx.db
    .query("shifts")
    .withIndex("by_barId_date", (q) => q.eq("barId", args.barId).lt("shiftDate", args.beforeDate))
    .order("desc")
    .take(80);
  return rows.filter((row) => (!row.department || row.department === "fnb") && !row.isFinalized);
}

export async function finalizeOpenBarShifts(
  ctx: MutationCtx,
  args: { barId: Id<"bars">; shiftDate: string; now: number },
): Promise<number> {
  const rows = await ctx.db
    .query("shifts")
    .withIndex("by_barId_date", (q) => q.eq("barId", args.barId).eq("shiftDate", args.shiftDate))
    .collect();
  let closed = 0;
  for (const shift of rows) {
    if (shift.department && shift.department !== "fnb") continue;
    if (shift.isFinalized) continue;
    await ctx.db.patch(shift._id, {
      isFinalized: true,
      ...(shift.clockInAt !== undefined && shift.clockOutAt === undefined ? { clockOutAt: args.now } : {}),
    });
    closed += 1;
  }
  return closed;
}

export async function finalizeOpenPriorShifts(
  ctx: MutationCtx,
  args: { barId: Id<"bars">; beforeDate: string; now: number },
): Promise<number> {
  const open = await openPriorShifts(ctx, args);
  for (const shift of open) {
    await ctx.db.patch(shift._id, {
      isFinalized: true,
      ...(shift.clockInAt !== undefined && shift.clockOutAt === undefined ? { clockOutAt: args.now } : {}),
    });
  }
  return open.length;
}

function isPersonFnBShift(shift: Doc<"shifts">): boolean {
  if (shift.department && shift.department !== "fnb") return false;
  return shift.userId !== undefined || shift.employeeId !== undefined;
}

async function barBooksForDate(ctx: DbCtx, barId: Id<"bars">, logDate: string) {
  const rows = await ctx.db
    .query("userStockLogs")
    .withIndex("by_barId_date", (q) => q.eq("barId", barId).eq("logDate", logDate))
    .collect();
  return selectBarBooks(rows);
}

async function personShiftsForBarDate(ctx: DbCtx, barId: Id<"bars">, shiftDate: string) {
  const rows = await ctx.db
    .query("shifts")
    .withIndex("by_barId_date", (q) => q.eq("barId", barId).eq("shiftDate", shiftDate))
    .collect();
  return rows.filter(isPersonFnBShift);
}

/** Every worked shift at this bar is ended, and the sheet is not open for an admin correction. */
async function issueLandsOnClosedDay(
  ctx: DbCtx,
  barId: Id<"bars">,
  logDate: string,
): Promise<boolean> {
  const books = await barBooksForDate(ctx, barId, logDate);
  if (books.some((log) => isStockCorrectionOpen(log))) return false;
  if (books.length > 0 && books.every((log) => log.isFinalized)) return true;
  const people = await personShiftsForBarDate(ctx, barId, logDate);
  return people.length > 0 && people.every((shift) => shift.isFinalized);
}

/**
 * When every worked shift for this bar and date is ended, close the sheet the
 * same way My Stock Today does: keep the closing count and finalize the rows.
 */
export async function closeBarDayWhenShiftsAreFinalized(
  ctx: MutationCtx,
  args: { barId: Id<"bars">; shiftDate: string; now: number },
): Promise<number> {
  const books = await barBooksForDate(ctx, args.barId, args.shiftDate);
  if (books.some((log) => isStockCorrectionOpen(log))) return 0;
  const people = await personShiftsForBarDate(ctx, args.barId, args.shiftDate);
  if (people.length === 0 || people.some((shift) => !shift.isFinalized)) return 0;
  const bar = await ctx.db.get(args.barId);
  if (bar) {
    const gap = await sheetCarryGap(ctx, {
      propertyId: bar.propertyId,
      barId: args.barId,
      logDate: args.shiftDate,
    });
    if (gap.missing.length > 0) return 0;
  }

  const finalized = [];
  for (const log of books) {
    if (log.isFinalized) continue;
    const cogs = await computeCogsSnapshot(ctx, log);
    await ctx.db.patch(log._id, {
      isFinalized: true,
      correctionOpen: false,
      ...cogs,
      lastUpdatedAt: args.now,
    });
    finalized.push({ ...log, ...cogs });
  }
  if (finalized.length > 0) await refreshSalesSummariesForLogs(ctx, finalized);
  await finalizeOpenBarShifts(ctx, {
    barId: args.barId,
    shiftDate: args.shiftDate,
    now: args.now,
  });
  return finalized.length;
}

/** Close this date, and any earlier date whose shifts are already ended, before an issue. */
async function closeReadyDaysForIssue(
  ctx: MutationCtx,
  args: { barId: Id<"bars">; logDate: string; now: number },
) {
  const [priorBooks, priorShifts] = await Promise.all([
    openPriorBarBooks(ctx, { barId: args.barId, beforeDate: args.logDate }),
    openPriorShifts(ctx, { barId: args.barId, beforeDate: args.logDate }),
  ]);
  const dates = new Set<string>();
  for (const log of priorBooks) dates.add(log.logDate);
  for (const shift of priorShifts) dates.add(shift.shiftDate);
  for (const shiftDate of dates) {
    await closeBarDayWhenShiftsAreFinalized(ctx, { barId: args.barId, shiftDate, now: args.now });
  }
  await closeBarDayWhenShiftsAreFinalized(ctx, {
    barId: args.barId,
    shiftDate: args.logDate,
    now: args.now,
  });
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "the previous shift";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

/**
 * The latest prior bar sheet and any earlier unfinalized shift must be closed
 * before another person sells or opens today. The person who still owns every
 * open row may start a shift so they can close it. They still cannot sell or open today.
 */
export async function priorStockHandoverBlock(
  ctx: DbCtx,
  args: {
    barId: Id<"bars">;
    beforeDate: string;
    actorUserId?: Id<"users">;
    allowOwner?: boolean;
    action:
      | "starting this shift"
      | "selling"
      | "opening today's stock"
      | "issuing more stock"
      | "recording a missed day";
  },
): Promise<string | null> {
  const open = await openPriorBarBooks(ctx, args);
  const openShifts = await openPriorShifts(ctx, args);
  if (open.length > 0 && open.every((log) => isStockCorrectionOpen(log))) {
    return STOCK_CORRECTION_MESSAGE;
  }
  const staffOpen = open.filter((log) => !isStockCorrectionOpen(log));
  if (staffOpen.length === 0 && openShifts.length === 0) {
    const latestDate = await latestPriorBarDate(ctx, args);
    const nextDay = latestDate ? nextDateKey(latestDate) : null;
    if (nextDay && nextDay < args.beforeDate) {
      return `The ${nextDay} sheet has not been opened. Fill it from the previous close before ${args.action}.`;
    }
    return incompletePriorSheetMessage(ctx, args);
  }
  if (
    args.allowOwner &&
    args.actorUserId &&
    staffOpen.every((log) => log.userId === args.actorUserId) &&
    openShifts.every((shift) => shift.userId === args.actorUserId)
  ) {
    return null;
  }
  const bar = await ctx.db.get(args.barId);
  const seen = new Set<string>();
  const names: string[] = [];
  for (const log of staffOpen) {
    if (seen.has(log.userId)) continue;
    seen.add(log.userId);
    const user = await ctx.db.get(log.userId);
    const name = user?.name?.trim();
    if (name) names.push(name);
  }
  for (const shift of openShifts) {
    if (!shift.userId || seen.has(shift.userId)) continue;
    seen.add(shift.userId);
    const user = await ctx.db.get(shift.userId);
    const name = user?.name?.trim();
    if (name) names.push(name);
  }
  const barName = bar?.name ?? "this bar";
  const when = staffOpen[0]?.logDate ?? openShifts[0]?.shiftDate ?? "the previous shift";
  return `Finalize the open shift on ${when} at ${barName} for ${joinNames(names)} before ${args.action}.`;
}

function closingFromPriorBooks(prior: Doc<"userStockLogs">[]): number {
  const dates: string[] = [];
  const grouped = new Map<string, Doc<"userStockLogs">[]>();
  for (const log of prior) {
    const list = grouped.get(log.logDate);
    if (list) list.push(log);
    else {
      dates.push(log.logDate);
      grouped.set(log.logDate, [log]);
    }
  }
  for (const date of dates) {
    const rows = grouped.get(date) ?? [];
    const book = rows.find((row) => row.holder === "bar") ?? (rows.length === 1 ? rows[0] : undefined);
    if (!book || !book.isFinalized) return 0;
    return book.closingStock;
  }
  return 0;
}

/** Opening is the latest prior finalized close at this bar. An open later sheet is not replaced by an older close. */
export async function carryOverOpeningStock(
  ctx: DbCtx,
  args: {
    barId: Id<"bars">;
    beverageId: Id<"beverages">;
    beforeDate: string;
  },
): Promise<number> {
  return lastFinalizedClosingStock(ctx, args);
}

export async function lastFinalizedClosingStock(
  ctx: DbCtx,
  args: {
    userId?: Id<"users">;
    barId: Id<"bars">;
    beverageId: Id<"beverages">;
    beforeDate: string;
  },
): Promise<number> {
  const prior = await ctx.db
    .query("userStockLogs")
    .withIndex("by_barId_beverage_date", (q) =>
      q.eq("barId", args.barId).eq("beverageId", args.beverageId).lt("logDate", args.beforeDate),
    )
    .order("desc")
    .take(90);

  return closingFromPriorBooks(prior);
}

/** Open the bar's row for one drink. Does not change a row that already exists. */
export async function openBarBookLine(
  ctx: MutationCtx,
  args: {
    propertyId: Id<"properties">;
    barId: Id<"bars">;
    beverageId: Id<"beverages">;
    logDate: string;
    operatorUserId: Id<"users">;
    recordedByUserId?: Id<"users">;
    shiftId?: Id<"shifts">;
    openingStock: number;
    unitCost: number;
    closingStock?: number;
    wasteQuantity?: number;
    wasteReason?: string;
    compQuantity?: number;
    compReason?: string;
    unitPrice: number;
  },
): Promise<Id<"userStockLogs">> {
  const existing = await findBarDayLog(ctx, args.barId, args.beverageId, args.logDate);
  if (existing) return existing._id;
  const shiftId =
    args.shiftId ??
    (await ensureBarDayShift(ctx, {
      propertyId: args.propertyId,
      barId: args.barId,
      shiftDate: args.logDate,
      operatorUserId: args.operatorUserId,
    }));
  const openingStock = args.openingStock;
  const totalStock = openingStock;
  const closingStock = args.closingStock ?? totalStock;
  const sales = derivedSales(
    totalStock,
    closingStock,
    args.unitPrice,
    args.unitCost,
    args.wasteQuantity,
    args.compQuantity,
  );
  return await ctx.db.insert("userStockLogs", {
    propertyId: args.propertyId,
    shiftId,
    userId: args.operatorUserId,
    recordedByUserId: args.recordedByUserId ?? args.operatorUserId,
    holder: "bar",
    barId: args.barId,
    beverageId: args.beverageId,
    logDate: args.logDate,
    openingStock,
    newStockReceived: 0,
    totalStock,
    closingStock,
    ...sales,
    ...(args.wasteReason ? { wasteReason: args.wasteReason } : {}),
    ...(args.compReason ? { compReason: args.compReason } : {}),
    unitCostAtSale: args.unitCost,
    isFinalized: false,
    lastUpdatedAt: Date.now(),
  });
}

export function resolveUnitCost(unitCost?: number | null): number {
  return typeof unitCost === "number" && Number.isFinite(unitCost) && unitCost >= 0
    ? unitCost
    : 0;
}

export function recipeLineCost(quantity: number, unitCost: number, wastePercent?: number): number {
  const waste = typeof wastePercent === "number" && wastePercent > 0 ? wastePercent / 100 : 0;
  return quantity * unitCost * (1 + waste);
}

export type BeverageCostSource = "recipe" | "manual" | "purchase" | "inventory" | "none";

function finiteCost(value?: number | null): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export async function explainBeverageUnitCost(
  ctx: DbCtx,
  beverage: Doc<"beverages"> | null | undefined,
): Promise<{ unitCost: number; costSource: BeverageCostSource }> {
  if (!beverage) return { unitCost: 0, costSource: "none" };

  const recipeLines = await ctx.db
    .query("beverageRecipeLines")
    .withIndex("by_beverageId", (q) => q.eq("beverageId", beverage._id))
    .collect();
  if (recipeLines.length > 0) {
    let cost = 0;
    for (const line of recipeLines) {
      const item = await ctx.db.get(line.inventoryItemId);
      cost += recipeLineCost(line.quantity, resolveUnitCost(item?.unitCost), line.wastePercent);
    }
    return { unitCost: cost, costSource: "recipe" };
  }

  const manual = finiteCost(beverage.manualUnitCost);
  if (manual !== undefined) return { unitCost: manual, costSource: "manual" };

  const inventory = await findStoreInventory(ctx, beverage.propertyId, beverage._id);
  const purchased = finiteCost(inventory?.unitCost);
  if (purchased !== undefined) return { unitCost: purchased, costSource: "purchase" };

  if (beverage.inventoryItemId) {
    const item = await ctx.db.get(beverage.inventoryItemId);
    const linked = finiteCost(item?.unitCost);
    if (linked !== undefined) return { unitCost: linked, costSource: "inventory" };
  }

  const saved = finiteCost(beverage.unitCost);
  if (saved !== undefined) return { unitCost: saved, costSource: "manual" };
  return { unitCost: 0, costSource: "none" };
}

export async function resolveBeverageUnitCost(
  ctx: DbCtx,
  beverage: Doc<"beverages"> | null | undefined,
): Promise<number> {
  return (await explainBeverageUnitCost(ctx, beverage)).unitCost;
}

/** A finalized day an administrator reopened from User Stock Logs. Staff cannot edit it. */
export function isStockCorrectionOpen(log: {
  isFinalized: boolean;
  correctionOpen?: boolean;
}): boolean {
  return log.correctionOpen === true && log.isFinalized === false;
}

export const STOCK_CORRECTION_MESSAGE =
  "This day was reopened for an administrator correction. Update and finalize it in User Stock Logs.";

export function derivedSales(
  totalStock: number,
  closingStock: number,
  unitPrice: number,
  unitCost: number,
  wasteQuantity = 0,
  compQuantity = 0,
) {
  const disappeared = totalStock - closingStock;
  if (disappeared < 0) {
    throw new Error("Closing stock cannot be greater than total stock");
  }
  const waste = resolveUnitCost(wasteQuantity);
  const comps = resolveUnitCost(compQuantity);
  if (waste + comps > disappeared) {
    throw new Error("Waste and comps cannot exceed stock that disappeared");
  }
  const salesQuantity = disappeared - waste - comps;
  return {
    salesQuantity,
    salesValue: salesQuantity * unitPrice,
    wasteQuantity: waste,
    compQuantity: comps,
    unitCostAtSale: unitCost,
    cogsValue: disappeared * unitCost,
  };
}

/** Units left to sell from one user's bar float: opening + received − waste − comps − already rung. */
export function remainingSellableQty(args: {
  totalStock: number;
  wasteQuantity?: number;
  compQuantity?: number;
  pouredQuantity: number;
  isFinalized?: boolean;
}): number {
  if (args.isFinalized) return 0;
  const used =
    Math.max(0, args.wasteQuantity ?? 0) +
    Math.max(0, args.compQuantity ?? 0) +
    Math.max(0, args.pouredQuantity);
  return Math.max(0, Math.round((args.totalStock - used) * 1000) / 1000);
}

export async function computeCogsSnapshot(
  ctx: DbCtx,
  log: Pick<
    Doc<"userStockLogs">,
    "beverageId" | "salesQuantity" | "wasteQuantity" | "compQuantity" | "unitCostAtSale" | "cogsValue"
  >,
): Promise<{ unitCostAtSale: number; cogsValue: number }> {
  if (log.unitCostAtSale !== undefined && log.cogsValue !== undefined) {
    return { unitCostAtSale: log.unitCostAtSale, cogsValue: log.cogsValue };
  }
  const beverage = await ctx.db.get(log.beverageId);
  const unitCostAtSale = log.unitCostAtSale ?? (await resolveBeverageUnitCost(ctx, beverage));
  const disappeared =
    log.salesQuantity + (log.wasteQuantity ?? 0) + (log.compQuantity ?? 0);
  return {
    unitCostAtSale,
    cogsValue: log.cogsValue ?? disappeared * unitCostAtSale,
  };
}

/** A closed day keeps its sales: the issue moves closing with the bottles. An open day follows My Stock Today. */
function figuresAfterIssue(
  existing: Pick<Doc<"userStockLogs">, "openingStock" | "newStockReceived" | "totalStock" | "closingStock">,
  qty: number,
  keepCountedSales: boolean,
): { newStockReceived: number; totalStock: number; closingStock: number } | { error: string } {
  const newStockReceived = existing.newStockReceived + qty;
  if (newStockReceived < 0) {
    return { error: "Cannot reverse more issued stock than this day received" };
  }
  const totalStock = existing.openingStock + newStockReceived;
  const countedClosing = existing.closingStock !== existing.totalStock;
  const closingStock = keepCountedSales
    ? existing.closingStock + qty
    : countedClosing
      ? existing.closingStock
      : totalStock;
  if (closingStock < 0) return { error: "Closing stock cannot be negative" };
  if (totalStock - closingStock < 0) {
    return { error: "This change would make closing stock greater than total stock" };
  }
  return { newStockReceived, totalStock, closingStock };
}

/** The next sheet copied this close. Say why a later issue cannot move that opening. */
async function nextOpeningIssue(
  ctx: DbCtx,
  log: Doc<"userStockLogs">,
  previousClosing: number,
  nextClosing: number,
): Promise<string | null> {
  if (!log.barId || previousClosing === nextClosing) return null;
  const later = await ctx.db
    .query("userStockLogs")
    .withIndex("by_barId_beverage_date", (q) =>
      q.eq("barId", log.barId!).eq("beverageId", log.beverageId).gt("logDate", log.logDate),
    )
    .take(12);
  if (later.length === 0) return null;
  const earliest = later.reduce((min, row) => (row.logDate < min ? row.logDate : min), later[0].logDate);
  const sameDay = later.filter((row) => row.logDate === earliest);
  const next = sameDay.find((row) => row.holder === "bar") ?? (sameDay.length === 1 ? sameDay[0] : null);
  if (!next || next.openingStock !== previousClosing) return null;
  const beverage = await ctx.db.get(next.beverageId);
  if (!beverage) return "The next day is missing its drink";
  const totalStock = nextClosing + next.newStockReceived;
  const counted = next.closingStock !== next.totalStock;
  const closingStock = counted ? next.closingStock : totalStock;
  try {
    derivedSales(
      totalStock,
      closingStock,
      beverage.unitPrice,
      await resolveBeverageUnitCost(ctx, beverage),
      next.wasteQuantity,
      next.compQuantity,
    );
    return null;
  } catch (error) {
    const drink = beverage.name || "this drink";
    const reason = error instanceof Error ? ` ${error.message}` : "";
    return `${next.logDate} already has a count for ${drink} that this close cannot support. Reopen that day and correct it first.${reason}`;
  }
}

async function syncNextOpeningFromClose(
  ctx: MutationCtx,
  log: Doc<"userStockLogs">,
  previousClosing: number,
  nextClosing: number,
) {
  if (!log.barId || previousClosing === nextClosing) return;
  const later = await ctx.db
    .query("userStockLogs")
    .withIndex("by_barId_beverage_date", (q) =>
      q.eq("barId", log.barId!).eq("beverageId", log.beverageId).gt("logDate", log.logDate),
    )
    .take(12);
  if (later.length === 0) return;
  const earliest = later.reduce((min, row) => (row.logDate < min ? row.logDate : min), later[0].logDate);
  const sameDay = later.filter((row) => row.logDate === earliest);
  const next = sameDay.find((row) => row.holder === "bar") ?? (sameDay.length === 1 ? sameDay[0] : null);
  if (!next || next.openingStock !== previousClosing) return;
  const beverage = await ctx.db.get(next.beverageId);
  if (!beverage) throw new Error("The next day is missing its drink");
  const totalStock = nextClosing + next.newStockReceived;
  const counted = next.closingStock !== next.totalStock;
  const closingStock = counted ? next.closingStock : totalStock;
  const sales = derivedSales(
    totalStock,
    closingStock,
    beverage.unitPrice,
    await resolveBeverageUnitCost(ctx, beverage),
    next.wasteQuantity,
    next.compQuantity,
  );
  await ctx.db.patch(next._id, {
    openingStock: nextClosing,
    totalStock,
    closingStock,
    ...sales,
    lastUpdatedAt: Date.now(),
  });
  await refreshSalesSummariesForLog(ctx, {
    propertyId: next.propertyId,
    barId: next.barId,
    userId: next.userId,
    beverageId: next.beverageId,
    logDate: next.logDate,
    salesQuantity: sales.salesQuantity,
    salesValue: sales.salesValue,
    cogsValue: sales.cogsValue,
    wasteQuantity: sales.wasteQuantity,
    compQuantity: sales.compQuantity,
  });
}

async function issueHandoverError(
  ctx: DbCtx,
  args: { barId: Id<"bars">; logDate: string; qty: number },
): Promise<string | null> {
  if (args.qty <= 0) return null;
  const blocked = await priorStockHandoverBlock(ctx, {
    barId: args.barId,
    beforeDate: args.logDate,
    action: "issuing more stock",
  });
  if (!blocked) return null;
  const [openBooks, openShifts] = await Promise.all([
    openPriorBarBooks(ctx, { barId: args.barId, beforeDate: args.logDate }),
    openPriorShifts(ctx, { barId: args.barId, beforeDate: args.logDate }),
  ]);
  const dates = new Set<string>();
  for (const log of openBooks) dates.add(log.logDate);
  for (const shift of openShifts) dates.add(shift.shiftDate);
  for (const date of dates) {
    if (!(await issueLandsOnClosedDay(ctx, args.barId, date))) return blocked;
  }
  return dates.size === 0 ? blocked : null;
}

export async function applyIssuedQtyToStockLog(
  ctx: MutationCtx,
  args: {
    propertyId: Id<"properties">;
    userId: Id<"users">;
    barId: Id<"bars">;
    beverageId: Id<"beverages">;
    logDate: string;
    qty: number;
    unitPrice: number;
    unitCost?: number;
  },
): Promise<void> {
  if (args.qty === 0) return;

  const now = Date.now();
  await closeReadyDaysForIssue(ctx, { barId: args.barId, logDate: args.logDate, now });

  const blocked = await issueHandoverError(ctx, {
    barId: args.barId,
    logDate: args.logDate,
    qty: args.qty,
  });
  if (blocked) throw new Error(blocked);

  const existing = await findBarDayLog(ctx, args.barId, args.beverageId, args.logDate);
  const closedDay = await issueLandsOnClosedDay(ctx, args.barId, args.logDate);

  if (existing) {
    if (isStockCorrectionOpen(existing)) {
      throw new Error(STOCK_CORRECTION_MESSAGE);
    }
    const keepCountedSales = existing.isFinalized || closedDay;
    const figures = figuresAfterIssue(existing, args.qty, keepCountedSales);
    if ("error" in figures) throw new Error(figures.error);
    const nextDay = await nextOpeningIssue(ctx, existing, existing.closingStock, figures.closingStock);
    if (nextDay) throw new Error(nextDay);
    const sales = derivedSales(
      figures.totalStock,
      figures.closingStock,
      args.unitPrice,
      resolveUnitCost(args.unitCost),
      existing.wasteQuantity,
      existing.compQuantity,
    );
    const priced =
      keepCountedSales && existing.unitCostAtSale !== undefined && existing.cogsValue !== undefined
        ? { ...sales, unitCostAtSale: existing.unitCostAtSale, cogsValue: existing.cogsValue }
        : sales;
    await ctx.db.patch(existing._id, {
      holder: "bar",
      newStockReceived: figures.newStockReceived,
      totalStock: figures.totalStock,
      closingStock: figures.closingStock,
      ...priced,
      lastUpdatedAt: now,
    });
    await refreshSalesSummariesForLog(ctx, {
      propertyId: existing.propertyId,
      barId: existing.barId,
      userId: existing.userId,
      beverageId: existing.beverageId,
      logDate: existing.logDate,
      salesQuantity: priced.salesQuantity,
      salesValue: priced.salesValue,
      cogsValue: priced.cogsValue,
      wasteQuantity: priced.wasteQuantity,
      compQuantity: priced.compQuantity,
    });
    await syncNextOpeningFromClose(ctx, existing, existing.closingStock, figures.closingStock);
    return;
  }

  if (args.qty < 0) {
    throw new Error("No stock log exists to reverse this issue against");
  }

  const openingStock = await carryOverOpeningStock(ctx, {
    barId: args.barId,
    beverageId: args.beverageId,
    beforeDate: args.logDate,
  });
  const newStockReceived = args.qty;
  const totalStock = openingStock + newStockReceived;
  const shiftId = await ensureBarDayShift(ctx, {
    propertyId: args.propertyId,
    barId: args.barId,
    shiftDate: args.logDate,
    operatorUserId: args.userId,
  });

  await ctx.db.insert("userStockLogs", {
    propertyId: args.propertyId,
    shiftId,
    userId: args.userId,
    holder: "bar",
    barId: args.barId,
    beverageId: args.beverageId,
    logDate: args.logDate,
    openingStock,
    newStockReceived,
    totalStock,
    closingStock: totalStock,
    salesQuantity: 0,
    salesValue: 0,
    wasteQuantity: 0,
    compQuantity: 0,
    unitCostAtSale: resolveUnitCost(args.unitCost),
    cogsValue: 0,
    isFinalized: closedDay,
    lastUpdatedAt: now,
  });
  await refreshSalesSummariesForLog(ctx, {
    propertyId: args.propertyId,
    barId: args.barId,
    userId: args.userId,
    beverageId: args.beverageId,
    logDate: args.logDate,
    salesQuantity: 0,
    salesValue: 0,
    cogsValue: 0,
    wasteQuantity: 0,
    compQuantity: 0,
  });
}

export async function previewIssueToStockLog(
  ctx: DbCtx,
  args: {
    userId?: Id<"users">;
    barId: Id<"bars">;
    beverageId: Id<"beverages">;
    logDate: string;
    qty: number;
  },
): Promise<{ error?: string }> {
  const blocked = await issueHandoverError(ctx, {
    barId: args.barId,
    logDate: args.logDate,
    qty: args.qty,
  });
  if (blocked) return { error: blocked };

  const existing = await findBarDayLog(ctx, args.barId, args.beverageId, args.logDate);

  if (!existing) {
    if (args.qty < 0) {
      return { error: "No stock log exists to reverse this issue against" };
    }
    return {};
  }
  if (isStockCorrectionOpen(existing)) {
    return { error: STOCK_CORRECTION_MESSAGE };
  }
  const closedDay = existing.isFinalized || (await issueLandsOnClosedDay(ctx, args.barId, args.logDate));
  const figures = figuresAfterIssue(existing, args.qty, closedDay);
  if ("error" in figures) return figures;
  const nextDay = await nextOpeningIssue(ctx, existing, existing.closingStock, figures.closingStock);
  if (nextDay) return { error: nextDay };
  return {};
}

export function purchaseUnitCost(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function lineTotalCost(qty: number, unitCost: number) {
  return Math.round(qty * unitCost * 100) / 100;
}

function roundUnitCost(value: number) {
  return Math.round(value * 10000) / 10000;
}

export function reversedAverageCost(
  onHandQty: number,
  onHandCost: number,
  purchaseQty: number,
  purchaseUnitCost: number,
) {
  const remaining = onHandQty - purchaseQty;
  if (!(remaining > 0)) return roundUnitCost(Math.max(onHandCost, 0));
  const value = onHandQty * onHandCost - purchaseQty * purchaseUnitCost;
  return roundUnitCost(Math.max(0, value / remaining));
}

export type StoreDayMovement = {
  txnType: StoreTxnType;
  qty: number;
  unitCost?: number;
  totalCost?: number;
  txnDate: number;
  createdAt: number;
  /** Catalog transfers are stored as receipts but never change central-store quantity. */
  changesStoreQty: boolean;
};

function movementPurchaseCost(movement: StoreDayMovement, fallback: number): number {
  if (purchaseUnitCost(movement.unitCost)) return movement.unitCost;
  if (
    movement.qty > 0 &&
    typeof movement.totalCost === "number" &&
    Number.isFinite(movement.totalCost) &&
    movement.totalCost >= 0
  ) {
    return movement.totalCost / movement.qty;
  }
  return fallback;
}

function undoStoreDayMovements(
  qtyNow: number,
  costNow: number,
  movements: StoreDayMovement[],
): { qty: number; cost: number; issuedValue: number } {
  const movementsNewestFirst = [...movements].sort(
    (a, b) => b.txnDate - a.txnDate || b.createdAt - a.createdAt,
  );
  let qty = Number.isFinite(qtyNow) ? qtyNow : 0;
  let cost = resolveUnitCost(costNow);
  let issuedValue = 0;

  for (const movement of movementsNewestFirst) {
    if (!movement.changesStoreQty) continue;
    if (movement.txnType === "issue") {
      const issuedQty = Math.max(movement.qty, 0);
      issuedValue += issuedQty * cost;
      qty += issuedQty;
      continue;
    }
    if (movement.txnType === "count_adjust") {
      qty -= movement.qty;
      continue;
    }
    const purchaseQty = Math.max(movement.qty, 0);
    cost = reversedAverageCost(qty, cost, purchaseQty, movementPurchaseCost(movement, cost));
    qty -= purchaseQty;
  }

  return { qty, cost, issuedValue };
}

/**
 * Values one beverage for the property day.
 * Walks today's movements newest-first so a receipt's weighted average is undone
 * before earlier issues are priced at the bottle cost then in effect.
 */
export function replayStoreDayValues(args: {
  qtyInStore: number;
  unitCost: number;
  movements: StoreDayMovement[];
}): { openingValue: number; issuedValue: number; onHandValue: number } {
  const costNow = resolveUnitCost(args.unitCost);
  const qtyNow = Number.isFinite(args.qtyInStore) ? args.qtyInStore : 0;
  const opening = undoStoreDayMovements(qtyNow, costNow, args.movements);

  return {
    openingValue: opening.qty > 0 ? opening.qty * opening.cost : 0,
    issuedValue: opening.issuedValue,
    onHandValue: Math.max(qtyNow, 0) * costNow,
  };
}

/**
 * Store inventory value on dateKey, at bottle cost.
 * Later movements are undone first so a past day keeps that day's quantity and average cost.
 */
export function replayStoreValuesOnDate(args: {
  qtyInStore: number;
  unitCost: number;
  dateKey: string;
  movements: Array<StoreDayMovement & { txnDateKey: string }>;
}): { openingValue: number; issuedValue: number; onHandValue: number } {
  const later = args.movements.filter((movement) => movement.txnDateKey > args.dateKey);
  const onDay = args.movements.filter((movement) => movement.txnDateKey === args.dateKey);
  const endOfDay = undoStoreDayMovements(args.qtyInStore, args.unitCost, later);
  return replayStoreDayValues({
    qtyInStore: endOfDay.qty,
    unitCost: endOfDay.cost,
    movements: onDay,
  });
}

/** Catalog transfers are stored as receipts but never change central-store quantity. */
export function storeTxnChangesQty(txn: {
  txnType: StoreTxnType;
  inventoryTransactionId?: unknown;
}): boolean {
  return !(txn.txnType === "receive" && txn.inventoryTransactionId != null);
}

/** Reverse one store movement so a live quantity can be walked back to an earlier day. */
export function undoStoreQtyChange(
  qty: number,
  movement: { txnType: StoreTxnType; qty: number; changesStoreQty: boolean },
): number {
  if (!movement.changesStoreQty) return qty;
  if (movement.txnType === "issue") return qty + Math.max(movement.qty, 0);
  if (movement.txnType === "count_adjust") return qty - movement.qty;
  return qty - Math.max(movement.qty, 0);
}

/**
 * Bottles in the store at the start of dateKey, and still there at the end of that day.
 * Later movements are undone from the live quantity first.
 */
export function replayStoreQtyOnDate(args: {
  qtyInStore: number;
  dateKey: string;
  movements: Array<{
    txnType: StoreTxnType;
    qty: number;
    txnDate: number;
    createdAt: number;
    txnDateKey: string;
    changesStoreQty: boolean;
  }>;
}): { openingQty: number; onHandQty: number } {
  const movements = [...args.movements].sort(
    (a, b) => b.txnDate - a.txnDate || b.createdAt - a.createdAt,
  );
  let qty = Number.isFinite(args.qtyInStore) ? args.qtyInStore : 0;
  for (const movement of movements) {
    if (movement.txnDateKey <= args.dateKey) continue;
    qty = undoStoreQtyChange(qty, movement);
  }
  const onHandQty = qty;
  for (const movement of movements) {
    if (movement.txnDateKey !== args.dateKey) continue;
    qty = undoStoreQtyChange(qty, movement);
  }
  return { openingQty: qty, onHandQty };
}

/** Bottle cost in effect for each issue, walking newest movements first. */
export function issueCostsInEffect<T extends string>(args: {
  qtyInStore: number;
  unitCost: number;
  movements: (StoreDayMovement & { id: T })[];
}): Map<T, number> {
  const costNow = resolveUnitCost(args.unitCost);
  let qty = Number.isFinite(args.qtyInStore) ? args.qtyInStore : 0;
  let cost = costNow;
  const movements = [...args.movements].sort(
    (a, b) => b.txnDate - a.txnDate || b.createdAt - a.createdAt,
  );
  const costs = new Map<T, number>();
  for (const movement of movements) {
    if (!movement.changesStoreQty) continue;
    if (movement.txnType === "issue") {
      costs.set(movement.id, cost);
      qty += Math.max(movement.qty, 0);
      continue;
    }
    if (movement.txnType === "count_adjust") {
      qty -= movement.qty;
      continue;
    }
    const purchaseQty = Math.max(movement.qty, 0);
    cost = reversedAverageCost(qty, cost, purchaseQty, movementPurchaseCost(movement, cost));
    qty -= purchaseQty;
  }
  return costs;
}

/** Records a purchase against on-hand quantity, then the caller changes that quantity. */
export async function applyStorePurchaseCost(
  ctx: MutationCtx,
  inventory: Doc<"storeInventories">,
  beverage: Doc<"beverages">,
  qty: number,
  unitCost: number,
  totalCost?: number,
) {
  const next = roundUnitCost(
    weightedAverageCost(inventory.qtyInStore, resolveUnitCost(inventory.unitCost ?? beverage.unitCost), qty, unitCost),
  );
  await ctx.db.patch(inventory._id, { unitCost: next });
  return { unitCost, totalCost: totalCost ?? lineTotalCost(qty, unitCost) };
}

/** Removes a purchase from the average while that quantity is still on hand. */
export async function reverseStorePurchaseCost(
  ctx: MutationCtx,
  inventory: Doc<"storeInventories">,
  qty: number,
  unitCost: number,
) {
  if (inventory.unitCost === undefined) return;
  const next = reversedAverageCost(inventory.qtyInStore, inventory.unitCost, qty, unitCost);
  await ctx.db.patch(inventory._id, { unitCost: next });
}

export function unitsPerPackConflict(beverage: Doc<"beverages">, unitsPerPack: number) {
  if (beverage.unitsPerPack !== undefined && beverage.unitsPerPack !== unitsPerPack) {
    return `${beverage.name} is ${beverage.unitsPerPack} bottles per crate. Change that on the beverage before receiving a different pack.`;
  }
  return null;
}

/** Saves bottles-per-crate the first time a receipt states it. Later receipts must match. */
export async function syncUnitsPerPack(
  ctx: MutationCtx,
  beverage: Doc<"beverages">,
  unitsPerPack: number,
) {
  const conflict = unitsPerPackConflict(beverage, unitsPerPack);
  if (conflict) return conflict;
  if (beverage.unitsPerPack === undefined) {
    await ctx.db.patch(beverage._id, { unitsPerPack });
  }
  return null;
}

export function crateReceiptFields(purchase: CratePurchase) {
  return {
    qty: purchase.qty,
    unitCost: purchase.unitCost,
    totalCost: purchase.totalCost,
    packQty: purchase.packQty,
    packPrice: purchase.packPrice,
    unitsPerPack: purchase.unitsPerPack,
    ...(purchase.supplyCosts.length > 0 ? { supplyCosts: purchase.supplyCosts } : {}),
  };
}

export { landedCratePurchase };

export async function applyStoreQtyChange(
  ctx: MutationCtx,
  inventory: Doc<"storeInventories">,
  delta: number,
): Promise<number> {
  const newQty = inventory.qtyInStore + delta;
  if (newQty < 0) {
    throw new Error("Insufficient stock in store");
  }
  await ctx.db.patch(inventory._id, {
    qtyInStore: newQty,
    lastUpdated: Date.now(),
  });
  const beverage = await ctx.db.get(inventory.beverageId);
  if (beverage) await mirrorStoreQtyToBarLocation(ctx, beverage, newQty);
  return newQty;
}

export async function maybeOpenReorderAlert(
  ctx: MutationCtx,
  args: {
    propertyId: Id<"properties">;
    beverageId: Id<"beverages">;
    qtyInStore: number;
    reorderThreshold: number;
  },
) {
  if (args.qtyInStore > args.reorderThreshold) return;

  const existingOpenAlert = await ctx.db
    .query("reorderAlerts")
    .withIndex("by_beverageId_status", (q) =>
      q.eq("beverageId", args.beverageId).eq("status", "open"),
    )
    .first();
  if (existingOpenAlert) return;

  await ctx.db.insert("reorderAlerts", {
    propertyId: args.propertyId,
    beverageId: args.beverageId,
    qtyAtAlert: args.qtyInStore,
    reorderLevel: args.reorderThreshold,
    alertedAt: Date.now(),
    status: "open",
  });
  const beverage = await ctx.db.get(args.beverageId);
  await recordNotification(ctx, {
    propertyId: args.propertyId,
    kind: "low_stock",
    title: "Low stock",
    body: `${beverage?.name ?? "A beverage"} is down to ${args.qtyInStore} (reorder at ${args.reorderThreshold}).`,
    href: "/admin/bar-management/store-inventory",
  });
}

/** Closes open and acknowledged alerts once the store is back above the reorder level. */
export async function maybeResolveReorderAlert(
  ctx: MutationCtx,
  args: {
    propertyId: Id<"properties">;
    beverageId: Id<"beverages">;
    qtyInStore: number;
    reorderThreshold: number;
  },
) {
  if (args.qtyInStore <= args.reorderThreshold) return;
  for (const status of ["open", "acknowledged"] as const) {
    const alerts = await ctx.db
      .query("reorderAlerts")
      .withIndex("by_beverageId_status", (q) =>
        q.eq("beverageId", args.beverageId).eq("status", status),
      )
      .take(20);
    for (const alert of alerts) {
      if (alert.propertyId !== args.propertyId) continue;
      await ctx.db.patch(alert._id, { status: "resolved" });
    }
  }
}

export async function ensureStoreInventoryForReceive(
  ctx: MutationCtx,
  args: {
    propertyId: Id<"properties">;
    beverageId: Id<"beverages">;
    reorderThreshold: number;
  },
): Promise<Doc<"storeInventories">> {
  const existing = await findStoreInventory(ctx, args.propertyId, args.beverageId);
  if (existing) return existing;

  const id = await ctx.db.insert("storeInventories", {
    propertyId: args.propertyId,
    beverageId: args.beverageId,
    qtyInStore: 0,
    reorderThreshold: args.reorderThreshold,
    lastUpdated: Date.now(),
  });
  const created = await ctx.db.get(id);
  if (!created) throw new Error("Failed to create store inventory");
  return created;
}

export function isoWeekNumber(dateKey: string): { year: number; week: number } {
  const [y, m, d] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const year = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year, week };
}

export function shiftDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  const yy = next.getUTCFullYear();
  const mm = String(next.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(next.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function lastNDailyKeys(endDateKey: string, n: number): string[] {
  const keys: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    keys.push(shiftDateKey(endDateKey, -i));
  }
  return keys;
}

export type PeriodType = "daily" | "weekly" | "monthly" | "yearly";

export function currentPeriodKey(dateKey: string, periodType: PeriodType): string {
  if (periodType === "daily") return dateKey;
  if (periodType === "monthly") return dateKey.slice(0, 7);
  if (periodType === "yearly") return dateKey.slice(0, 4);
  const { year, week } = isoWeekNumber(dateKey);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isoWeekDateKeys(dateKey: string): string[] {
  const [y, m, d] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = date.getUTCDay() || 7;
  const monday = new Date(date);
  monday.setUTCDate(date.getUTCDate() - (dayNum - 1));
  return Array.from({ length: 7 }, (_, index) => {
    const next = new Date(monday);
    next.setUTCDate(monday.getUTCDate() + index);
    const yy = next.getUTCFullYear();
    const mm = String(next.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(next.getUTCDate()).padStart(2, "0");
    return `${yy}-${mm}-${dd}`;
  });
}

export function monthDateKeys(year: number, month: number, throughDay?: number): string[] {
  const lastDay = daysInMonth(year, month);
  const endDay = Math.min(throughDay ?? lastDay, lastDay);
  const mm = String(month).padStart(2, "0");
  const keys: string[] = [];
  for (let day = 1; day <= endDay; day += 1) {
    keys.push(`${year}-${mm}-${String(day).padStart(2, "0")}`);
  }
  return keys;
}

export function periodDateKeys(
  dateKey: string,
  periodType: PeriodType,
): string[] {
  if (periodType === "daily") return [dateKey];
  if (periodType === "weekly") return isoWeekDateKeys(dateKey);
  if (periodType === "yearly") return lastNDailyKeys(dateKey, 30);
  const year = Number(dateKey.slice(0, 4));
  const month = Number(dateKey.slice(5, 7));
  const throughDay = Number(dateKey.slice(8, 10));
  return monthDateKeys(year, month, throughDay);
}

export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return (current - previous) / previous;
}

export async function findSalesSummary(
  ctx: DbCtx,
  args: {
    propertyId: Id<"properties">;
    barId: Id<"bars">;
    beverageId: Id<"beverages">;
    userId?: Id<"users">;
    periodType: PeriodType;
    periodKey: string;
  },
) {
  const rows = await ctx.db
    .query("salesSummaries")
    .withIndex("by_barId_beverage_period", (q) =>
      q
        .eq("barId", args.barId)
        .eq("beverageId", args.beverageId)
        .eq("periodType", args.periodType)
        .eq("periodKey", args.periodKey),
    )
    .collect();

  return (
    rows.find(
      (row) =>
        row.propertyId === args.propertyId &&
        (row.userId ?? undefined) === (args.userId ?? undefined),
    ) ?? null
  );
}

export async function upsertSalesSummaryDoc(
  ctx: MutationCtx,
  args: {
    propertyId: Id<"properties">;
    barId: Id<"bars">;
    userId?: Id<"users">;
    beverageId: Id<"beverages">;
    periodType: PeriodType;
    periodKey: string;
    year: number;
    month?: number;
    weekNumber?: number;
    totalQtySold: number;
    totalRevenue: number;
    totalCogs?: number;
    totalWasteQty?: number;
    totalCompQty?: number;
  },
) {
  const existing = await findSalesSummary(ctx, args);
  const totals = {
    totalQtySold: args.totalQtySold,
    totalRevenue: args.totalRevenue,
    totalCogs: args.totalCogs ?? 0,
    totalWasteQty: args.totalWasteQty ?? 0,
    totalCompQty: args.totalCompQty ?? 0,
  };
  if (existing) {
    await ctx.db.patch(existing._id, totals);
    return existing._id;
  }
  return await ctx.db.insert("salesSummaries", { ...args, ...totals });
}

type SummaryLog = {
  propertyId: Id<"properties">;
  barId?: Id<"bars">;
  userId: Id<"users">;
  beverageId: Id<"beverages">;
  logDate: string;
  salesQuantity: number;
  salesValue: number;
  cogsValue?: number;
  wasteQuantity?: number;
  compQuantity?: number;
};

async function sumDailySummaries(
  ctx: MutationCtx,
  args: {
    propertyId: Id<"properties">;
    barId: Id<"bars">;
    userId: Id<"users">;
    beverageId: Id<"beverages">;
    dayKeys: string[];
  },
) {
  let totalQtySold = 0;
  let totalRevenue = 0;
  let totalCogs = 0;
  let totalWasteQty = 0;
  let totalCompQty = 0;
  for (const periodKey of args.dayKeys) {
    const row = await findSalesSummary(ctx, {
      propertyId: args.propertyId,
      barId: args.barId,
      userId: args.userId,
      beverageId: args.beverageId,
      periodType: "daily",
      periodKey,
    });
    if (!row) continue;
    totalQtySold += row.totalQtySold;
    totalRevenue += row.totalRevenue;
    totalCogs += row.totalCogs ?? 0;
    totalWasteQty += row.totalWasteQty ?? 0;
    totalCompQty += row.totalCompQty ?? 0;
  }
  return { totalQtySold, totalRevenue, totalCogs, totalWasteQty, totalCompQty };
}

export async function refreshSalesSummariesForLog(
  ctx: MutationCtx,
  log: SummaryLog,
) {
  if (!log.barId) return;

  const identity = {
    propertyId: log.propertyId,
    barId: log.barId,
    userId: log.userId,
    beverageId: log.beverageId,
  };
  const year = Number(log.logDate.slice(0, 4));
  const month = Number(log.logDate.slice(5, 7));
  const { year: isoYear, week } = isoWeekNumber(log.logDate);
  const weekKey = currentPeriodKey(log.logDate, "weekly");
  const monthKey = currentPeriodKey(log.logDate, "monthly");
  const yearKey = currentPeriodKey(log.logDate, "yearly");

  await upsertSalesSummaryDoc(ctx, {
    ...identity,
    periodType: "daily",
    periodKey: log.logDate,
    year,
    month,
    weekNumber: week,
    totalQtySold: log.salesQuantity,
    totalRevenue: log.salesValue,
    totalCogs: log.cogsValue ?? 0,
    totalWasteQty: log.wasteQuantity ?? 0,
    totalCompQty: log.compQuantity ?? 0,
  });

  const weekly = await sumDailySummaries(ctx, {
    ...identity,
    dayKeys: isoWeekDateKeys(log.logDate),
  });
  await upsertSalesSummaryDoc(ctx, {
    ...identity,
    periodType: "weekly",
    periodKey: weekKey,
    year: isoYear,
    weekNumber: week,
    totalQtySold: weekly.totalQtySold,
    totalRevenue: weekly.totalRevenue,
    totalCogs: weekly.totalCogs,
    totalWasteQty: weekly.totalWasteQty,
    totalCompQty: weekly.totalCompQty,
  });

  const monthly = await sumDailySummaries(ctx, {
    ...identity,
    dayKeys: monthDateKeys(year, month),
  });
  await upsertSalesSummaryDoc(ctx, {
    ...identity,
    periodType: "monthly",
    periodKey: monthKey,
    year,
    month,
    totalQtySold: monthly.totalQtySold,
    totalRevenue: monthly.totalRevenue,
    totalCogs: monthly.totalCogs,
    totalWasteQty: monthly.totalWasteQty,
    totalCompQty: monthly.totalCompQty,
  });

  let yearlyQty = 0;
  let yearlyRevenue = 0;
  let yearlyCogs = 0;
  let yearlyWaste = 0;
  let yearlyComp = 0;
  for (let monthIndex = 1; monthIndex <= 12; monthIndex += 1) {
    const row = await findSalesSummary(ctx, {
      ...identity,
      periodType: "monthly",
      periodKey: `${year}-${String(monthIndex).padStart(2, "0")}`,
    });
    if (!row) continue;
    yearlyQty += row.totalQtySold;
    yearlyRevenue += row.totalRevenue;
    yearlyCogs += row.totalCogs ?? 0;
    yearlyWaste += row.totalWasteQty ?? 0;
    yearlyComp += row.totalCompQty ?? 0;
  }
  await upsertSalesSummaryDoc(ctx, {
    ...identity,
    periodType: "yearly",
    periodKey: yearKey,
    year,
    totalQtySold: yearlyQty,
    totalRevenue: yearlyRevenue,
    totalCogs: yearlyCogs,
    totalWasteQty: yearlyWaste,
    totalCompQty: yearlyComp,
  });
}

export async function refreshSalesSummariesForLogs(
  ctx: MutationCtx,
  logs: SummaryLog[],
) {
  for (const log of logs) {
    await refreshSalesSummariesForLog(ctx, log);
  }
}
