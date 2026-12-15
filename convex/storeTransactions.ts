
import { Doc, Id } from './_generated/dataModel';
import { requirePermission } from './lib/rbac';
import { v } from 'convex/values';
import {
  applyIssuedQtyToStockLog,
  applyStorePurchaseCost,
  applyStoreQtyChange,
  crateReceiptFields,
  ensureStoreInventoryForReceive,
  findStoreInventory,
  issueCostsInEffect,
  issueStockToUser,
  landedCratePurchase,
  lineTotalCost,
  maybeOpenReorderAlert,
  previewIssueToStockLog,
  propertyDateKey,
  purchaseUnitCost,
  resolveBeverageUnitCost,
  reverseStorePurchaseCost,
  syncUnitsPerPack,
  unitsPerPackConflict,
} from './lib/barStock';
import { cratePurchaseError } from '../lib/crateCost';
import { moveCatalogStockToBar, reverseTransactionEffect } from './lib/inventoryStock';
import { recordAudit } from './lib/audit';
import { mutation, query } from './lib/functions';

const ISSUE_RECIPIENT_ROLES = new Set(['Bartender', 'Waiter']);

const supplyCostValidator = v.object({
  label: v.string(),
  amount: v.number(),
});

const cratePurchaseArgs = {
  packQty: v.optional(v.number()),
  packPrice: v.optional(v.number()),
  unitsPerPack: v.optional(v.number()),
  supplyCosts: v.optional(v.array(supplyCostValidator)),
};

function parseCrateReceipt(
  beverage: Doc<'beverages'>,
  args: {
    packQty?: number;
    packPrice?: number;
    unitsPerPack?: number;
    supplyCosts?: { label: string; amount: number }[];
  },
) {
  const purchase = landedCratePurchase({
    packQty: args.packQty ?? Number.NaN,
    packPrice: args.packPrice ?? Number.NaN,
    unitsPerPack: args.unitsPerPack ?? Number.NaN,
    supplyCosts: args.supplyCosts,
  });
  if (cratePurchaseError(purchase)) return { success: false as const, message: purchase.error };
  const packMessage = unitsPerPackConflict(beverage, purchase.unitsPerPack);
  if (packMessage) return { success: false as const, message: packMessage };
  return { success: true as const, purchase };
}

export const listIssueRecipients = query({
  access: { permission: 'inventory.read', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {

    const recipients = new Map<Id<'users'>, { name: string; email: string; roles: string[] }>();
    for (const roleName of ISSUE_RECIPIENT_ROLES) {
      const role = await ctx.db
        .query('roles')
        .withIndex('by_name', (q) => q.eq('name', roleName))
        .first();
      if (!role) continue;

      const assignments = await ctx.db
        .query('userRoles')
        .withIndex('by_roleId_and_propertyId', (q) =>
          q.eq('roleId', role._id).eq('propertyId', args.propertyId),
        )
        .collect();

      for (const assignment of assignments) {
        const user = await ctx.db.get(assignment.userId);
        if (!user || !user.isActive) continue;
        const existing = recipients.get(user._id);
        if (existing) {
          existing.roles.push(role.name);
        } else {
          recipients.set(user._id, { name: user.name, email: user.email, roles: [role.name] });
        }
      }
    }

    const data = [...recipients.entries()]
      .map(([userId, user]) => ({
        _id: userId,
        name: user.name,
        email: user.email,
        roles: user.roles,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return { success: true as const, data };
  },
});

export const getAllStoreTransactions = query({
  access: { permission: 'inventory.read', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const transactions = await ctx.db
      .query('storeTransactions')
      .withIndex('by_propertyId_txnDate', (q) => q.eq('propertyId', args.propertyId))
      .order('desc')
      .take(200);

    const issueCostById = new Map<Id<'storeTransactions'>, number>();
    const beveragesNeedingCost = new Set<Id<'beverages'>>();
    for (const transaction of transactions) {
      if (transaction.txnType === 'issue' && !purchaseUnitCost(transaction.unitCost)) {
        beveragesNeedingCost.add(transaction.beverageId);
      }
    }
    for (const beverageId of beveragesNeedingCost) {
      const inventory = await findStoreInventory(ctx, args.propertyId, beverageId);
      const storedCost = inventory?.unitCost;
      const beverage = purchaseUnitCost(storedCost) ? null : await ctx.db.get(beverageId);
      const unitCost = purchaseUnitCost(storedCost)
        ? storedCost
        : await resolveBeverageUnitCost(ctx, beverage);
      const costs = issueCostsInEffect({
        qtyInStore: inventory?.qtyInStore ?? 0,
        unitCost,
        movements: transactions
          .filter((transaction) => transaction.beverageId === beverageId)
          .map((transaction) => ({
            id: transaction._id,
            txnType: transaction.txnType,
            qty: transaction.qty,
            unitCost: transaction.unitCost,
            totalCost: transaction.totalCost,
            txnDate: transaction.txnDate,
            createdAt: transaction._creationTime,
            changesStoreQty: !(
              transaction.txnType === 'receive' && transaction.inventoryTransactionId !== undefined
            ),
          })),
      });
      for (const [id, cost] of costs) issueCostById.set(id, cost);
    }

    const data = await Promise.all(
      transactions.map(async (transaction) => {
        const beverage = await ctx.db.get(transaction.beverageId);
        const bar = transaction.barId ? await ctx.db.get(transaction.barId) : null;
        const user = transaction.userId ? await ctx.db.get(transaction.userId) : null;
        if (transaction.txnType !== 'issue') {
          return { ...transaction, beverage, bar, user };
        }
        const unitCost = purchaseUnitCost(transaction.unitCost)
          ? transaction.unitCost
          : issueCostById.get(transaction._id) ?? 0;
        const totalCost =
          purchaseUnitCost(transaction.unitCost) &&
          typeof transaction.totalCost === 'number' &&
          Number.isFinite(transaction.totalCost)
            ? transaction.totalCost
            : lineTotalCost(transaction.qty, unitCost);
        return { ...transaction, unitCost, totalCost, beverage, bar, user };
      }),
    );
    return { success: true, data };
  },
});

export const getStoreTransaction = query({
  access: { permission: 'inventory.read' },
  args: { transactionId: v.id('storeTransactions') },
  handler: async (ctx, args) => {
    const transaction = await ctx.db.get(args.transactionId);
    if (!transaction) {
      return { success: false, data: null, message: 'Store transaction not found' };
    }
    await requirePermission(ctx, 'inventory.read', transaction.propertyId);
    const beverage = await ctx.db.get(transaction.beverageId);
    const bar = transaction.barId ? await ctx.db.get(transaction.barId) : null;
    const user = transaction.userId ? await ctx.db.get(transaction.userId) : null;
    return { success: true, data: { ...transaction, beverage, bar, user } };
  },
});

export const createStoreTransaction = mutation({
  access: { permission: 'inventory.create', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    beverageId: v.id('beverages'),
    barId: v.optional(v.id('bars')),
    userId: v.optional(v.id('users')),
    txnType: v.union(v.literal('receive'), v.literal('issue')),
    qty: v.optional(v.number()),
    unitCost: v.optional(v.number()),
    ...cratePurchaseArgs,
    txnDate: v.optional(v.number()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;

    const beverage = await ctx.db.get(args.beverageId);
    if (!beverage || beverage.propertyId !== args.propertyId) {
      return { success: false, message: 'Beverage does not exist or does not belong to this property' };
    }

    const now = Date.now();
    const txnDateKey = await propertyDateKey(ctx, args.propertyId, now);

    if (args.txnType === 'issue') {
      if (!(typeof args.qty === 'number' && args.qty > 0)) {
        return { success: false, message: 'Quantity must be greater than 0' };
      }
      if (!args.barId) {
        return { success: false, message: 'Issue transactions require a bar' };
      }
      const bar = await ctx.db.get(args.barId);
      if (!bar || bar.propertyId !== args.propertyId) {
        return { success: false, message: 'Bar does not exist or does not belong to this property' };
      }

      const issued = await issueStockToUser(ctx, {
        propertyId: args.propertyId,
        beverageId: args.beverageId,
        barId: args.barId,
        userId: auth.user._id,
        qty: args.qty,
        notes: args.notes,
        unitPrice: beverage.unitPrice,
        unitCost: await resolveBeverageUnitCost(ctx, beverage),
        now,
      });
      if (issued.success === false) {
        return { success: false, message: issued.message };
      }
      await recordAudit(ctx, {
        propertyId: args.propertyId,
        category: 'inventory',
        action: 'inventory.store_issued',
        summary: `Issued ${args.qty} ${beverage.name} from the bar store`,
        entityType: 'storeTransactions',
        entityId: issued.transactionId,
        actorUserId: auth.user._id,
        changes: { after: { txnType: 'issue', qty: args.qty, beverage: beverage.name } },
      });
      return { success: true, message: 'Store transaction created successfully', id: issued.transactionId };
    }

    if (beverage.inventoryItemId) {
      if (!(typeof args.qty === 'number' && args.qty > 0)) {
        return { success: false, message: 'Quantity must be greater than 0' };
      }
      if (!purchaseUnitCost(args.unitCost)) {
        return { success: false, message: 'Enter a unit cost of 0 or more for each item purchased' };
      }
      const item = await ctx.db.get(beverage.inventoryItemId);
      if (!item || item.propertyId !== args.propertyId) {
        return { success: false, message: 'The linked catalog item is not on this property' };
      }
      const posted = await moveCatalogStockToBar(ctx, {
        item,
        quantity: args.qty,
        reason: args.notes || `Moved ${beverage.name} from the storeroom into the bar`,
        transactionDate: now,
      });
      if (posted.success === false || !posted.id) {
        return { success: false, message: posted.success === false ? posted.message : 'Could not move catalog stock into the bar' };
      }
      const transactionId = await ctx.db.insert('storeTransactions', {
        propertyId: args.propertyId,
        beverageId: args.beverageId,
        txnType: 'receive',
        qty: args.qty,
        unitCost: args.unitCost,
        totalCost: lineTotalCost(args.qty, args.unitCost),
        txnDate: now,
        txnDateKey,
        notes: args.notes,
        inventoryTransactionId: posted.id,
      });
      await recordAudit(ctx, {
        propertyId: args.propertyId,
        category: 'inventory',
        action: 'inventory.store_received',
        summary: `Moved ${args.qty} ${beverage.name} from the storeroom into the bar`,
        entityType: 'storeTransactions',
        entityId: transactionId,
        actorUserId: auth.user._id,
        changes: { after: { txnType: 'receive', qty: args.qty, beverage: beverage.name } },
      });
      return {
        success: true,
        message: `Moved ${args.qty} from the storeroom into the bar. Buy more on a purchase order if the storeroom is short.`,
        id: transactionId,
      };
    }

    const receipt = await parseCrateReceipt(beverage, args);
    if (!receipt.success) return { success: false, message: receipt.message };

    const inventory = await ensureStoreInventoryForReceive(ctx, {
      propertyId: args.propertyId,
      beverageId: args.beverageId,
      reorderThreshold: beverage.reorderLevel || 10,
    });
    const packMessage = await syncUnitsPerPack(ctx, beverage, receipt.purchase.unitsPerPack);
    if (packMessage) throw new Error(packMessage);
    const purchased = await applyStorePurchaseCost(
      ctx,
      inventory,
      beverage,
      receipt.purchase.qty,
      receipt.purchase.unitCost,
      receipt.purchase.totalCost,
    );
    const transactionId = await ctx.db.insert('storeTransactions', {
      propertyId: args.propertyId,
      beverageId: args.beverageId,
      barId: undefined,
      userId: undefined,
      txnType: 'receive',
      ...crateReceiptFields(receipt.purchase),
      unitCost: purchased.unitCost,
      totalCost: purchased.totalCost,
      txnDate: now,
      txnDateKey,
      notes: args.notes,
    });
    await applyStoreQtyChange(ctx, inventory, receipt.purchase.qty);
    await recordAudit(ctx, {
      propertyId: args.propertyId,
      category: 'inventory',
      action: 'inventory.store_received',
      summary: `Received ${receipt.purchase.qty} ${beverage.name} into the bar store`,
      entityType: 'storeTransactions',
      entityId: transactionId,
      actorUserId: auth.user._id,
      changes: { after: { txnType: 'receive', qty: receipt.purchase.qty, beverage: beverage.name } },
    });
    return { success: true, message: 'Store transaction created successfully', id: transactionId };
  },
});

export const updateStoreTransaction = mutation({
  access: { permission: 'inventory.update' },
  args: {
    transactionId: v.id('storeTransactions'),
    beverageId: v.id('beverages'),
    barId: v.optional(v.id('bars')),
    userId: v.optional(v.id('users')),
    txnType: v.union(v.literal('receive'), v.literal('issue')),
    qty: v.optional(v.number()),
    unitCost: v.optional(v.number()),
    ...cratePurchaseArgs,
    txnDate: v.optional(v.number()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db.get(args.transactionId);
    if (!existing) {
      return { success: false, message: 'Store transaction does not exist' };
    }
    const auth = await requirePermission(ctx, 'inventory.update', existing.propertyId);
    if (existing.txnType === 'count_adjust') {
      return { success: false, message: 'Count adjustments cannot be edited. Run a new store count instead.' };
    }
    if (existing.inventoryTransactionId) {
      return { success: false, message: 'This receipt moved catalog stock. Delete it and enter a new receipt.' };
    }

    const beverage = await ctx.db.get(args.beverageId);
    if (!beverage || beverage.propertyId !== existing.propertyId) {
      return { success: false, message: 'Beverage does not exist or does not belong to this property' };
    }

    if (args.txnType === 'receive' && beverage.inventoryItemId) {
      return { success: false, message: 'This drink is linked to a storeroom item. Delete this transaction and record a new receipt.' };
    }
    if (args.txnType === 'issue' && !(typeof args.qty === 'number' && args.qty > 0)) {
      return { success: false, message: 'Quantity must be greater than 0' };
    }
    if (args.txnType === 'issue' && !args.barId) {
      return { success: false, message: 'Issue transactions require a bar' };
    }
    const receipt = args.txnType === 'receive' ? await parseCrateReceipt(beverage, args) : null;
    if (receipt && !receipt.success) return { success: false, message: receipt.message };
    const movementQty = receipt ? receipt.purchase.qty : args.qty;
    if (!(typeof movementQty === 'number' && movementQty > 0)) {
      return { success: false, message: 'Quantity must be greater than 0' };
    }
    if (args.barId) {
      const bar = await ctx.db.get(args.barId);
      if (!bar || bar.propertyId !== existing.propertyId) {
        return { success: false, message: 'Bar does not exist or does not belong to this property' };
      }
    }
    const oldInventory = await findStoreInventory(
      ctx,
      existing.propertyId,
      existing.beverageId,
    );
    if (!oldInventory) {
      return { success: false, message: 'Store inventory is missing for the original beverage' };
    }

    const oldDelta = existing.txnType === 'receive' ? -existing.qty : existing.qty;
    if (oldInventory.qtyInStore + oldDelta < 0) {
      return { success: false, message: 'Cannot reverse the original transaction — store qty would go negative' };
    }

    if (existing.txnType === 'issue' && existing.userId && existing.barId) {
      const reversePreview = await previewIssueToStockLog(ctx, {
        userId: existing.userId,
        barId: existing.barId,
        beverageId: existing.beverageId,
        logDate: existing.txnDateKey,
        qty: -existing.qty,
      });
      if (reversePreview.error) {
        return { success: false, message: reversePreview.error };
      }
    }

    const newInventory =
      args.beverageId === existing.beverageId
        ? oldInventory
        : await findStoreInventory(ctx, existing.propertyId, args.beverageId);

    if (args.txnType === 'issue') {
      if (!newInventory && args.beverageId === existing.beverageId) {
        // same row, after reverse
      } else if (args.beverageId !== existing.beverageId && !newInventory) {
        return { success: false, message: 'No store inventory exists for the new beverage. Receive stock first.' };
      }
      const qtyAfterOldReverse =
        args.beverageId === existing.beverageId
          ? oldInventory.qtyInStore + oldDelta
          : (newInventory?.qtyInStore ?? 0);
      if (qtyAfterOldReverse - movementQty < 0) {
        return { success: false, message: 'Insufficient stock in store for the updated issue' };
      }
      const preview = await previewIssueToStockLog(ctx, {
        barId: args.barId!,
        beverageId: args.beverageId,
        logDate: existing.txnDateKey,
        qty: movementQty,
      });
      if (preview.error) {
        return { success: false, message: preview.error };
      }
    }

    const oldBeverage = await ctx.db.get(existing.beverageId);
    const oldUnitPrice = oldBeverage?.unitPrice ?? 0;
    const oldUnitCost = await resolveBeverageUnitCost(ctx, oldBeverage);

    if (existing.txnType === 'issue' && existing.userId && existing.barId) {
      await applyIssuedQtyToStockLog(ctx, {
        propertyId: existing.propertyId,
        userId: existing.userId,
        barId: existing.barId,
        beverageId: existing.beverageId,
        logDate: existing.txnDateKey,
        qty: -existing.qty,
        unitPrice: oldUnitPrice,
        unitCost: oldUnitCost,
      });
    }
    if (existing.txnType === 'receive' && purchaseUnitCost(existing.unitCost)) {
      await reverseStorePurchaseCost(ctx, oldInventory, existing.qty, existing.unitCost);
    }
    await applyStoreQtyChange(ctx, oldInventory, oldDelta);

    const inventoryForNew =
      args.beverageId === existing.beverageId
        ? (await findStoreInventory(ctx, existing.propertyId, args.beverageId))!
        : args.txnType === 'receive'
          ? await ensureStoreInventoryForReceive(ctx, {
              propertyId: existing.propertyId,
              beverageId: args.beverageId,
              reorderThreshold: beverage.reorderLevel || 10,
            })
          : (await findStoreInventory(ctx, existing.propertyId, args.beverageId))!;

    if (receipt) {
      const packMessage = await syncUnitsPerPack(ctx, beverage, receipt.purchase.unitsPerPack);
      if (packMessage) throw new Error(packMessage);
    }
    const purchased = receipt
      ? await applyStorePurchaseCost(
          ctx,
          inventoryForNew,
          beverage,
          receipt.purchase.qty,
          receipt.purchase.unitCost,
          receipt.purchase.totalCost,
        )
      : undefined;
    const newStoreDelta = args.txnType === 'receive' ? movementQty : -movementQty;
    const newQty = await applyStoreQtyChange(ctx, inventoryForNew, newStoreDelta);

    let issuedBottleCost: number | undefined;
    if (args.txnType === 'issue') {
      const keepSnapshotted =
        existing.txnType === 'issue' &&
        args.beverageId === existing.beverageId &&
        purchaseUnitCost(existing.unitCost);
      issuedBottleCost = keepSnapshotted
        ? existing.unitCost
        : purchaseUnitCost(inventoryForNew.unitCost)
          ? inventoryForNew.unitCost
          : await resolveBeverageUnitCost(ctx, beverage);
    }

    if (args.txnType === 'issue' && args.barId) {
      await applyIssuedQtyToStockLog(ctx, {
        propertyId: existing.propertyId,
        userId: args.userId ?? existing.userId ?? auth.user._id,
        barId: args.barId,
        beverageId: args.beverageId,
        logDate: existing.txnDateKey,
        qty: movementQty,
        unitPrice: beverage.unitPrice,
        unitCost: await resolveBeverageUnitCost(ctx, beverage),
      });
      await maybeOpenReorderAlert(ctx, {
        propertyId: existing.propertyId,
        beverageId: args.beverageId,
        qtyInStore: newQty,
        reorderThreshold: inventoryForNew.reorderThreshold,
      });
    }

    await ctx.db.replace(args.transactionId, {
      propertyId: existing.propertyId,
      beverageId: args.beverageId,
      ...(args.txnType === 'issue' && args.barId ? { barId: args.barId } : {}),
      ...(args.txnType === 'issue'
        ? { userId: args.userId ?? existing.userId ?? auth.user._id }
        : {}),
      txnType: args.txnType,
      ...(receipt ? crateReceiptFields(receipt.purchase) : { qty: movementQty }),
      ...(purchased
        ? { unitCost: purchased.unitCost, totalCost: purchased.totalCost }
        : issuedBottleCost !== undefined
          ? { unitCost: issuedBottleCost, totalCost: lineTotalCost(movementQty, issuedBottleCost) }
          : {}),
      txnDate: existing.txnDate,
      txnDateKey: existing.txnDateKey,
      ...(args.notes ? { notes: args.notes } : {}),
      ...(existing.stockRequestLineId ? { stockRequestLineId: existing.stockRequestLineId } : {}),
      ...(existing.storeCountLineId ? { storeCountLineId: existing.storeCountLineId } : {}),
      ...(existing.inventoryTransactionId ? { inventoryTransactionId: existing.inventoryTransactionId } : {}),
    });

    await recordAudit(ctx, {
      propertyId: existing.propertyId,
      category: 'inventory',
      action: 'inventory.store_updated',
      summary: `Updated a ${args.txnType} for the bar store`,
      entityType: 'storeTransactions',
      entityId: args.transactionId,
      actorUserId: auth.user._id,
      changes: {
        before: { txnType: existing.txnType, qty: existing.qty },
        after: { txnType: args.txnType, qty: args.qty ?? existing.qty },
      },
    });
    return { success: true, message: 'Store transaction updated successfully' };
  },
});

export const deleteStoreTransaction = mutation({
  access: { permission: 'inventory.delete' },
  args: { transactionId: v.id('storeTransactions') },
  handler: async (ctx, args) => {
    const existing = await ctx.db.get(args.transactionId);
    if (!existing) {
      return { success: false, message: 'Store transaction does not exist' };
    }
    await requirePermission(ctx, 'inventory.delete', existing.propertyId);
    if (existing.txnType === 'count_adjust') {
      return { success: false, message: 'Count adjustments cannot be deleted. Run a new store count instead.' };
    }
    if (existing.inventoryTransactionId) {
      const linked = await ctx.db.get(existing.inventoryTransactionId);
      if (!linked) return { success: false, message: 'The catalog transfer for this receipt is missing' };
      const reversed = await reverseTransactionEffect(ctx, linked);
      if (reversed.success === false) return { success: false, message: reversed.message };
      await ctx.db.delete(existing.inventoryTransactionId);
      await recordAudit(ctx, {
        propertyId: existing.propertyId,
        category: 'inventory',
        action: 'inventory.store_deleted',
        summary: `Removed a bar store receipt of ${existing.qty}`,
        entityType: 'storeTransactions',
        entityId: args.transactionId,
        changes: { before: { txnType: existing.txnType, qty: existing.qty } },
      });
      await ctx.db.delete(args.transactionId);
      return { success: true, message: 'Receipt removed and stock returned to the storeroom' };
    }

    const inventory = await findStoreInventory(
      ctx,
      existing.propertyId,
      existing.beverageId,
    );
    if (!inventory) {
      return { success: false, message: 'Store inventory is missing for this beverage' };
    }

    const storeDelta = existing.txnType === 'receive' ? -existing.qty : existing.qty;
    if (inventory.qtyInStore + storeDelta < 0) {
      return { success: false, message: 'Cannot delete transaction — would result in negative inventory' };
    }

    if (existing.txnType === 'issue' && existing.userId && existing.barId) {
      const preview = await previewIssueToStockLog(ctx, {
        userId: existing.userId,
        barId: existing.barId,
        beverageId: existing.beverageId,
        logDate: existing.txnDateKey,
        qty: -existing.qty,
      });
      if (preview.error) {
        return { success: false, message: preview.error };
      }
    }

    const beverage = await ctx.db.get(existing.beverageId);
    if (existing.txnType === 'receive' && purchaseUnitCost(existing.unitCost)) {
      await reverseStorePurchaseCost(ctx, inventory, existing.qty, existing.unitCost);
    }
    if (existing.txnType === 'issue' && existing.userId && existing.barId) {
      await applyIssuedQtyToStockLog(ctx, {
        propertyId: existing.propertyId,
        userId: existing.userId,
        barId: existing.barId,
        beverageId: existing.beverageId,
        logDate: existing.txnDateKey,
        qty: -existing.qty,
        unitPrice: beverage?.unitPrice ?? 0,
        unitCost: await resolveBeverageUnitCost(ctx, beverage),
      });
    }
    await applyStoreQtyChange(ctx, inventory, storeDelta);
    await recordAudit(ctx, {
      propertyId: existing.propertyId,
      category: 'inventory',
      action: 'inventory.store_deleted',
      summary: `Removed a bar store ${existing.txnType} of ${existing.qty}`,
      entityType: 'storeTransactions',
      entityId: args.transactionId,
      changes: { before: { txnType: existing.txnType, qty: existing.qty } },
    });
    await ctx.db.delete(args.transactionId);
    return { success: true, message: 'Store transaction deleted successfully' };
  },
});
