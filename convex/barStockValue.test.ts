import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { previousDateKey, replayStoreQtyOnDate, replayStoreValuesOnDate } from "./lib/barStock";
import {
  ADMIN_SUBJECT,
  WAITER_SUBJECT,
  asUser,
  createTestBackend,
  seedHotel,
  todayUtcDateKey,
} from "./testHelpers.test";

describe("replayStoreQtyOnDate", () => {
  it("walks later issues back so a past day keeps the bottles that were still in the store", () => {
    const qty = replayStoreQtyOnDate({
      qtyInStore: 6,
      dateKey: "2026-12-25",
      movements: [
        {
          txnType: "issue",
          qty: 4,
          txnDate: 2,
          createdAt: 2,
          txnDateKey: "2026-12-26",
          changesStoreQty: true,
        },
        {
          txnType: "receive",
          qty: 10,
          txnDate: 1,
          createdAt: 1,
          txnDateKey: "2026-12-25",
          changesStoreQty: true,
        },
      ],
    });

    expect(qty).toEqual({ openingQty: 0, onHandQty: 10 });
  });
});

describe("replayStoreValuesOnDate", () => {
  it("keeps a past day's bottle cost after a later receipt changes the average", () => {
    const values = replayStoreValuesOnDate({
      qtyInStore: 20,
      unitCost: 150,
      dateKey: "2026-12-25",
      movements: [
        {
          txnType: "receive",
          qty: 10,
          unitCost: 200,
          txnDate: 2,
          createdAt: 2,
          txnDateKey: "2026-12-26",
          changesStoreQty: true,
        },
        {
          txnType: "receive",
          qty: 10,
          unitCost: 100,
          txnDate: 1,
          createdAt: 1,
          txnDateKey: "2026-12-25",
          changesStoreQty: true,
        },
      ],
    });

    expect(values.openingValue).toBe(0);
    expect(values.onHandValue).toBe(1000);
  });
});

describe("bar stock value includes store inventory", () => {
  it("values store bottles at bottle cost for a manager", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    const today = todayUtcDateKey();

    await t.run(async (ctx) => {
      const beverageId = await ctx.db.insert("beverages", {
        propertyId: seed.propertyId,
        name: "Star Lager",
        category: "beer",
        unitOfMeasure: "bottle",
        unitPrice: 1000,
        unitCost: 250,
        reorderLevel: 6,
        isActive: true,
      });
      await ctx.db.insert("storeInventories", {
        propertyId: seed.propertyId,
        beverageId,
        qtyInStore: 8,
        unitCost: 250,
        reorderThreshold: 6,
        lastUpdated: Date.now(),
      });
    });

    const summary = await asUser(t, ADMIN_SUBJECT).query(api.userStockLogs.getBarStockValueSummary, {
      propertyId: seed.propertyId,
    });

    expect(summary.includesStoreStock).toBe(true);
    expect(summary.storeOpeningValue).toBe(2000);
    expect(summary.storeStockAtHandValue).toBe(2000);
    expect(summary.openingValue).toBe(0);
    expect(summary.stockAtHandValue).toBe(0);
    expect(summary.dateKey).toBe(today);
  });

  it("leaves store bottles out for a waiter, and when one bar is selected", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);

    const barId = await t.run(async (ctx) => {
      const beverageId = await ctx.db.insert("beverages", {
        propertyId: seed.propertyId,
        name: "Star Lager",
        category: "beer",
        unitOfMeasure: "bottle",
        unitPrice: 1000,
        unitCost: 250,
        reorderLevel: 6,
        isActive: true,
      });
      await ctx.db.insert("storeInventories", {
        propertyId: seed.propertyId,
        beverageId,
        qtyInStore: 8,
        unitCost: 250,
        reorderThreshold: 6,
        lastUpdated: Date.now(),
      });
      return await ctx.db.insert("bars", {
        propertyId: seed.propertyId,
        name: "Main Bar",
        location: "Lobby",
        barType: "main",
        isActive: true,
      });
    });

    const waiterSummary = await asUser(t, WAITER_SUBJECT).query(
      api.userStockLogs.getBarStockValueSummary,
      { propertyId: seed.propertyId },
    );
    expect(waiterSummary.includesStoreStock).toBe(false);
    expect(waiterSummary.stockAtHandValue).toBe(0);

    const barSummary = await asUser(t, ADMIN_SUBJECT).query(api.userStockLogs.getBarStockValueSummary, {
      propertyId: seed.propertyId,
      barId,
    });
    expect(barSummary.includesStoreStock).toBe(false);
    expect(barSummary.stockAtHandValue).toBe(0);
  });

  it("uses store inventory quantity and bottle cost from the selected past day", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    const today = todayUtcDateKey();
    const yesterday = previousDateKey(today);

    await t.run(async (ctx) => {
      const beverageId = await ctx.db.insert("beverages", {
        propertyId: seed.propertyId,
        name: "Star Lager",
        category: "beer",
        unitOfMeasure: "bottle",
        unitPrice: 1000,
        unitCost: 400,
        reorderLevel: 6,
        isActive: true,
      });
      await ctx.db.insert("storeInventories", {
        propertyId: seed.propertyId,
        beverageId,
        qtyInStore: 6,
        unitCost: 400,
        reorderThreshold: 6,
        lastUpdated: Date.now(),
      });
      await ctx.db.insert("storeTransactions", {
        propertyId: seed.propertyId,
        beverageId,
        txnType: "receive",
        qty: 10,
        unitCost: 400,
        txnDate: Date.now() - 86_400_000,
        txnDateKey: yesterday,
      });
      await ctx.db.insert("storeTransactions", {
        propertyId: seed.propertyId,
        beverageId,
        txnType: "issue",
        qty: 4,
        unitCost: 400,
        txnDate: Date.now(),
        txnDateKey: today,
      });
    });

    const yesterdaySummary = await asUser(t, ADMIN_SUBJECT).query(
      api.userStockLogs.getBarStockValueSummary,
      { propertyId: seed.propertyId, logDate: yesterday },
    );
    expect(yesterdaySummary.storeOpeningValue).toBe(0);
    expect(yesterdaySummary.storeStockAtHandValue).toBe(4000);

    const todaySummary = await asUser(t, ADMIN_SUBJECT).query(
      api.userStockLogs.getBarStockValueSummary,
      { propertyId: seed.propertyId },
    );
    expect(todaySummary.storeOpeningValue).toBe(4000);
    expect(todaySummary.storeStockAtHandValue).toBe(2400);
  });
});

describe("bar stock value after reconciliation", () => {
  it("matches User Stock Logs opening and closing for the bar, and leaves store bottles out of those totals", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    const today = todayUtcDateKey();
    const yesterday = previousDateKey(today);

    const ids = await t.run(async (ctx) => {
      const barId = await ctx.db.insert("bars", {
        propertyId: seed.propertyId,
        name: "Main Bar",
        location: "Lobby",
        barType: "main",
        isActive: true,
      });
      const beverageId = await ctx.db.insert("beverages", {
        propertyId: seed.propertyId,
        name: "Star Lager",
        category: "beer",
        unitOfMeasure: "bottle",
        unitPrice: 1000,
        unitCost: 250,
        reorderLevel: 6,
        isActive: true,
      });
      const leftoverId = await ctx.db.insert("beverages", {
        propertyId: seed.propertyId,
        name: "Hero",
        category: "beer",
        unitOfMeasure: "bottle",
        unitPrice: 1300,
        reorderLevel: 6,
        isActive: true,
      });
      await ctx.db.insert("storeInventories", {
        propertyId: seed.propertyId,
        beverageId,
        qtyInStore: 8,
        unitCost: 250,
        reorderThreshold: 6,
        lastUpdated: Date.now(),
      });
      const yesterdayShiftId = await ctx.db.insert("shifts", {
        propertyId: seed.propertyId,
        userId: seed.waiter.userId,
        barId,
        department: "fnb",
        shiftDate: yesterday,
        startTime: "08:00",
        isFinalized: true,
      });
      const todayShiftId = await ctx.db.insert("shifts", {
        propertyId: seed.propertyId,
        userId: seed.waiter.userId,
        barId,
        department: "fnb",
        shiftDate: today,
        startTime: "08:00",
        isFinalized: true,
      });
      await ctx.db.insert("userStockLogs", {
        propertyId: seed.propertyId,
        shiftId: yesterdayShiftId,
        userId: seed.waiter.userId,
        holder: "bar",
        barId,
        beverageId: leftoverId,
        logDate: yesterday,
        openingStock: 4,
        newStockReceived: 0,
        totalStock: 4,
        closingStock: 4,
        salesQuantity: 0,
        salesValue: 0,
        isFinalized: true,
        lastUpdatedAt: Date.now(),
      });
      await ctx.db.insert("userStockLogs", {
        propertyId: seed.propertyId,
        shiftId: todayShiftId,
        userId: seed.waiter.userId,
        holder: "bar",
        barId,
        beverageId,
        logDate: today,
        openingStock: 10,
        newStockReceived: 2,
        totalStock: 12,
        closingStock: 7,
        salesQuantity: 5,
        salesValue: 5000,
        isFinalized: true,
        lastUpdatedAt: Date.now(),
      });
      await ctx.db.insert("userStockLogs", {
        propertyId: seed.propertyId,
        shiftId: todayShiftId,
        userId: seed.waiter.userId,
        barId,
        beverageId,
        logDate: today,
        openingStock: 10,
        newStockReceived: 2,
        totalStock: 12,
        closingStock: 7,
        salesQuantity: 5,
        salesValue: 5000,
        isFinalized: true,
        lastUpdatedAt: Date.now(),
      });
      return { barId, beverageId };
    });

    const summary = await asUser(t, ADMIN_SUBJECT).query(api.userStockLogs.getBarStockValueSummary, {
      propertyId: seed.propertyId,
      logDate: today,
    });
    const logs = await asUser(t, ADMIN_SUBJECT).query(api.userStockLogs.getPropertyDailyStockLogs, {
      propertyId: seed.propertyId,
      logDate: today,
    });

    expect(logs.success).toBe(true);
    const sheet = logs.data ?? [];
    const openingFromLogs = sheet.reduce(
      (sum, log) => sum + (log.openingStock ?? 0) * (log.beverage?.unitPrice ?? 0),
      0,
    );
    const closingFromLogs = sheet.reduce(
      (sum, log) => sum + (log.closingStock ?? 0) * (log.beverage?.unitPrice ?? 0),
      0,
    );

    expect(sheet).toHaveLength(1);
    expect(openingFromLogs).toBe(10000);
    expect(closingFromLogs).toBe(7000);
    expect(summary.openingValue).toBe(openingFromLogs);
    expect(summary.stockAtHandValue).toBe(closingFromLogs);
    expect(summary.salesValue).toBe(5000);
    expect(summary.storeOpeningValue).toBe(2000);
    expect(summary.bars).toEqual([
      expect.objectContaining({
        barId: ids.barId,
        openingValue: 10000,
        stockAtHandValue: 7000,
      }),
    ]);
  });

  it("uses the sheet closing bottles even when POS pours have already been rung", async () => {
    const t = createTestBackend();
    const seed = await seedHotel(t);
    const today = todayUtcDateKey();

    await t.run(async (ctx) => {
      const barId = await ctx.db.insert("bars", {
        propertyId: seed.propertyId,
        name: "Camp David",
        location: "Lobby",
        barType: "main",
        isActive: true,
      });
      const beverageId = await ctx.db.insert("beverages", {
        propertyId: seed.propertyId,
        name: "Star Lager",
        category: "beer",
        unitOfMeasure: "bottle",
        unitPrice: 1000,
        reorderLevel: 6,
        isActive: true,
      });
      const shiftId = await ctx.db.insert("shifts", {
        propertyId: seed.propertyId,
        userId: seed.waiter.userId,
        barId,
        department: "fnb",
        shiftDate: today,
        startTime: "08:00",
        isFinalized: false,
      });
      await ctx.db.insert("userStockLogs", {
        propertyId: seed.propertyId,
        shiftId,
        userId: seed.waiter.userId,
        holder: "bar",
        barId,
        beverageId,
        logDate: today,
        openingStock: 10,
        newStockReceived: 2,
        totalStock: 12,
        closingStock: 12,
        salesQuantity: 0,
        salesValue: 0,
        isFinalized: false,
        lastUpdatedAt: Date.now(),
      });
      const orderId = await ctx.db.insert("orders", {
        propertyId: seed.propertyId,
        barId,
        orderType: "bar",
        status: "settled",
        subtotal: 3000,
        totalAmount: 3000,
        amountPaid: 3000,
        balanceDue: 0,
        openedAt: Date.now(),
        openedAtDateKey: today,
      });
      await ctx.db.insert("orderLines", {
        propertyId: seed.propertyId,
        orderId,
        beverageId,
        nameSnapshot: "Star Lager",
        unitPriceSnapshot: 1000,
        quantity: 3,
        lineTotal: 3000,
        status: "active",
        createdAt: Date.now(),
      });
    });

    const summary = await asUser(t, ADMIN_SUBJECT).query(api.userStockLogs.getBarStockValueSummary, {
      propertyId: seed.propertyId,
    });
    const logs = await asUser(t, ADMIN_SUBJECT).query(api.userStockLogs.getPropertyDailyStockLogs, {
      propertyId: seed.propertyId,
      logDate: today,
    });
    const sheet = logs.data ?? [];
    const closingFromLogs = sheet.reduce(
      (sum, log) => sum + (log.closingStock ?? 0) * (log.beverage?.unitPrice ?? 0),
      0,
    );

    expect(summary.openingValue).toBe(10000);
    expect(closingFromLogs).toBe(12000);
    expect(summary.stockAtHandValue).toBe(closingFromLogs);
  });
});
