
import { v } from "convex/values";
import {
  applyStorePurchaseCost,
  applyStoreQtyChange,
  crateReceiptFields,
  maybeOpenReorderAlert,
  propertyDateKey,
  replayStoreDayValues,
  resolveBeverageUnitCost,
  syncUnitsPerPack,
  unitsPerPackConflict,
} from "./lib/barStock";
import { cratePurchaseError, landedCratePurchase } from "../lib/crateCost";
import { hasGranularPermission, requirePermission, scopeAuthContextToProperty } from "./lib/rbac";
import { recordAudit } from "./lib/audit";
import { mutation, query } from "./lib/functions";

const supplyCostValidator = v.object({
  label: v.string(),
  amount: v.number(),
});

function roundMoney(value: number) {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export const createStoreInventory = mutation({
  access: { permission: "inventory.create", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    beverageId: v.id("beverages"),
    packQty: v.number(),
    packPrice: v.optional(v.number()),
    unitsPerPack: v.optional(v.number()),
    supplyCosts: v.optional(v.array(supplyCostValidator)),
    reorderThreshold: v.number(),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    // Check if store inventory already exists for this beverage in this property
    const existingInventory = await ctx.db
      .query("storeInventories")
      .withIndex("by_propertyId_beverageId", (q) => 
        q.eq("propertyId", args.propertyId).eq("beverageId", args.beverageId)
      )
      .first();

    if (existingInventory) {
      return {
        success: false,
        message: "Store inventory already exists for this beverage in this property",
      };
    }

    // Verify the beverage exists in this property
    const beverage = await ctx.db.get(args.beverageId);
    if (!beverage || beverage.propertyId !== args.propertyId) {
      return {
        success: false,
        message: "Beverage not found in this property",
      };
    }

    if (!Number.isFinite(args.packQty) || args.packQty < 0) {
      return {
        success: false,
        message: "Crates in store cannot be negative",
      };
    }
    if (!Number.isFinite(args.reorderThreshold) || args.reorderThreshold < 0) {
      return {
        success: false,
        message: "Reorder threshold cannot be negative",
      };
    }
    const purchase = args.packQty > 0
      ? landedCratePurchase({
          packQty: args.packQty,
          packPrice: args.packPrice ?? Number.NaN,
          unitsPerPack: args.unitsPerPack ?? Number.NaN,
          supplyCosts: args.supplyCosts,
        })
      : null;
    if (purchase && cratePurchaseError(purchase)) {
      return { success: false, message: purchase.error };
    }
    if (purchase && !cratePurchaseError(purchase)) {
      const packMessage = unitsPerPackConflict(beverage, purchase.unitsPerPack);
      if (packMessage) return { success: false, message: packMessage };
    }

    const now = Date.now();
    const storeInventoryId = await ctx.db.insert("storeInventories", {
      propertyId: args.propertyId,
      beverageId: args.beverageId,
      qtyInStore: 0,
      reorderThreshold: args.reorderThreshold,
      lastUpdated: now,
    });

    const created = await ctx.db.get(storeInventoryId);
    if (!created) {
      return {
        success: false,
        message: "Failed to create store inventory",
      };
    }

    if (purchase && !cratePurchaseError(purchase)) {
      const packMessage = await syncUnitsPerPack(ctx, beverage, purchase.unitsPerPack);
      if (packMessage) throw new Error(packMessage);
      const purchased = await applyStorePurchaseCost(
        ctx,
        created,
        beverage,
        purchase.qty,
        purchase.unitCost,
        purchase.totalCost,
      );
      const transactionId = await ctx.db.insert("storeTransactions", {
        propertyId: args.propertyId,
        beverageId: args.beverageId,
        txnType: "receive",
        ...crateReceiptFields(purchase),
        unitCost: purchased.unitCost,
        totalCost: purchased.totalCost,
        txnDate: now,
        txnDateKey: await propertyDateKey(ctx, args.propertyId, now),
        notes: "Opening quantity",
      });
      await recordAudit(ctx, {
        propertyId: args.propertyId,
        category: "inventory",
        action: "inventory.store_received",
        summary: `Received opening stock of ${purchase.qty} ${beverage.name}`,
        entityType: "storeTransactions",
        entityId: transactionId,
        actorUserId: auth.user._id,
        changes: {
          after: { txnType: "receive", qty: purchase.qty, beverage: beverage.name },
        },
      });
    }

    const qtyInStore = purchase && !cratePurchaseError(purchase)
      ? await applyStoreQtyChange(ctx, created, purchase.qty)
      : 0;

    await maybeOpenReorderAlert(ctx, {
      propertyId: args.propertyId,
      beverageId: args.beverageId,
      qtyInStore,
      reorderThreshold: args.reorderThreshold,
    });

    return {
      success: true,
      message: "Store inventory created successfully",
      data: storeInventoryId,
    };
  },
});

export const getAllStoreInventories = query({
  access: { permission: "inventory.read", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
  },
  handler: async (ctx, args) => {
    const storeInventories = await ctx.db
      .query("storeInventories")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
      .collect();

    // Fetch related beverage information
    const storeInventoriesWithBeverages = await Promise.all(
      storeInventories.map(async (inventory) => {
        const beverage = await ctx.db.get(inventory.beverageId);
        const unitCost =
          inventory.unitCost ?? (await resolveBeverageUnitCost(ctx, beverage));
        return {
          ...inventory,
          beverage,
          unitCost,
          stockValue: inventory.qtyInStore * unitCost,
        };
      })
    );

    return {
      success: true,
      data: storeInventoriesWithBeverages,
    };
  },
});

const stockValueSummaryValidator = v.object({
  success: v.literal(true),
  data: v.object({
    dateKey: v.string(),
    openingValue: v.number(),
    issuedValue: v.number(),
    onHandValue: v.number(),
  }),
});

export const getStoreStockValueSummary = query({
  access: { permission: "inventory.read", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
  },
  returns: stockValueSummaryValidator,
  handler: async (ctx, args) => {
    const dateKey = await propertyDateKey(ctx, args.propertyId);
    const [storeInventories, transactions] = await Promise.all([
      ctx.db
        .query("storeInventories")
        .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
        .collect(),
      ctx.db
        .query("storeTransactions")
        .withIndex("by_propertyId_txnDateKey", (q) =>
          q.eq("propertyId", args.propertyId).eq("txnDateKey", dateKey),
        )
        .collect(),
    ]);

    const movementsByBeverage = new Map<string, typeof transactions>();
    for (const transaction of transactions) {
      const rows = movementsByBeverage.get(transaction.beverageId) ?? [];
      rows.push(transaction);
      movementsByBeverage.set(transaction.beverageId, rows);
    }

    let openingValue = 0;
    let issuedValue = 0;
    let onHandValue = 0;
    for (const inventory of storeInventories) {
      const beverage = await ctx.db.get(inventory.beverageId);
      const unitCost =
        inventory.unitCost ?? (await resolveBeverageUnitCost(ctx, beverage));
      const values = replayStoreDayValues({
        qtyInStore: inventory.qtyInStore,
        unitCost,
        movements: (movementsByBeverage.get(inventory.beverageId) ?? []).map((transaction) => ({
          txnType: transaction.txnType,
          qty: transaction.qty,
          unitCost: transaction.unitCost,
          totalCost: transaction.totalCost,
          txnDate: transaction.txnDate,
          createdAt: transaction._creationTime,
          changesStoreQty: !(
            transaction.txnType === "receive" && transaction.inventoryTransactionId !== undefined
          ),
        })),
      });
      openingValue += values.openingValue;
      issuedValue += values.issuedValue;
      onHandValue += values.onHandValue;
    }

    return {
      success: true as const,
      data: {
        dateKey,
        openingValue: roundMoney(openingValue),
        issuedValue: roundMoney(issuedValue),
        onHandValue: roundMoney(onHandValue),
      },
    };
  },
});

export const getStoreInventoryById = query({
  access: { permission: "inventory.read" },
  args: {
    id: v.id("storeInventories"),
  },
  handler: async (ctx, args) => {
    const storeInventory = await ctx.db.get(args.id);
    
    if (!storeInventory) {
      return {
        success: false,
        message: "Store inventory not found",
      };
    }

    await requirePermission(ctx, "inventory.read", storeInventory.propertyId);

    // Fetch related beverage information
    const beverage = await ctx.db.get(storeInventory.beverageId);

    return {
      success: true,
      data: {
        ...storeInventory,
        beverage,
      },
    };
  },
});

export const updateStoreInventory = mutation({
  access: { permission: "inventory.update" },
  args: {
    id: v.id("storeInventories"),
    qtyInStore: v.optional(v.number()),
    reorderThreshold: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const storeInventory = await ctx.db.get(args.id);
    
    if (!storeInventory) {
      return {
        success: false,
        message: "Store inventory not found",
      };
    }

    const auth = await requirePermission(ctx, "inventory.update", storeInventory.propertyId);
    const quantityChanged =
      args.qtyInStore !== undefined && args.qtyInStore !== storeInventory.qtyInStore;
    if (quantityChanged) {
      if (!Number.isFinite(args.qtyInStore) || args.qtyInStore! < 0) {
        return { success: false, message: "Quantity in store cannot be negative" };
      }
      const allowed = hasGranularPermission(
        scopeAuthContextToProperty(auth, storeInventory.propertyId),
        "inventory.quantity.correct",
      );
      if (!allowed) {
        return { success: false, message: "You do not have permission to correct store quantity" };
      }
      const delta = args.qtyInStore! - storeInventory.qtyInStore;
      const now = Date.now();
      const txnDateKey = await propertyDateKey(ctx, storeInventory.propertyId, now);
      const newQty = await applyStoreQtyChange(ctx, storeInventory, delta);
      const transactionId = await ctx.db.insert("storeTransactions", {
        propertyId: storeInventory.propertyId,
        beverageId: storeInventory.beverageId,
        userId: auth.user._id,
        txnType: "count_adjust",
        qty: delta,
        txnDate: now,
        txnDateKey,
        notes: "Administrator quantity correction",
      });
      const beverage = await ctx.db.get(storeInventory.beverageId);
      await recordAudit(ctx, {
        propertyId: storeInventory.propertyId,
        category: "inventory",
        action: "inventory.adjusted",
        summary: `Corrected ${beverage?.name ?? "store"} quantity by ${delta}`,
        entityType: "storeTransactions",
        entityId: transactionId,
        actorUserId: auth.user._id,
        changes: {
          before: { qtyInStore: storeInventory.qtyInStore },
          after: { qtyInStore: newQty, delta },
        },
      });
      await maybeOpenReorderAlert(ctx, {
        propertyId: storeInventory.propertyId,
        beverageId: storeInventory.beverageId,
        qtyInStore: newQty,
        reorderThreshold: args.reorderThreshold ?? storeInventory.reorderThreshold,
      });
    }

    await ctx.db.patch(args.id, {
      lastUpdated: Date.now(),
      ...(args.reorderThreshold !== undefined ? { reorderThreshold: args.reorderThreshold } : {}),
    });

    return {
      success: true,
      message: "Store inventory updated successfully",
    };
  },
});

export const deleteStoreInventory = mutation({
  access: { permission: "inventory.delete" },
  args: {
    id: v.id("storeInventories"),
  },
  handler: async (ctx, args) => {
    const storeInventory = await ctx.db.get(args.id);
    
    if (!storeInventory) {
      return {
        success: false,
        message: "Store inventory not found",
      };
    }

    await requirePermission(ctx, "inventory.delete", storeInventory.propertyId);

    await ctx.db.delete(args.id);

    return {
      success: true,
      message: "Store inventory deleted successfully",
    };
  },
});

export const adjustStoreInventory = mutation({
  access: { permission: "inventory.update", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    beverageId: v.id("beverages"),
    adjustment: v.number(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return {
      success: false,
      message: "Use a receive or issue store transaction to change quantity",
    };
  },
});

