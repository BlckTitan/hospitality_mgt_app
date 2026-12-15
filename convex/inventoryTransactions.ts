
import { v } from 'convex/values';
import { requirePermission } from './lib/rbac';
import { postInventoryTransaction, reapplyTransactionEffect, reverseTransactionEffect } from './lib/inventoryStock';
import { recordAudit } from './lib/audit';
import { mutation, query } from './lib/functions';

export const getAllInventoryTransactions = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { 
    propertyId: v.optional(v.id('properties')),
    inventoryItemId: v.optional(v.id('inventoryItems')),
  },
  handler: async (ctx, args) => {
    if (args.propertyId) {
      await requirePermission(ctx, 'inventory.read', args.propertyId);
    } else if (args.inventoryItemId) {
      const inventoryItem = await ctx.db.get(args.inventoryItemId);
      if (!inventoryItem) {
        return { success: false, data: [], message: 'Inventory item not found' };
      }
      await requirePermission(ctx, 'inventory.read', inventoryItem.propertyId);
    } else {
      return { success: false, data: [], message: 'Either propertyId or inventoryItemId must be provided' };
    }

    try {
      let transactions;
      
      if (args.inventoryItemId) {
        // Get transactions for a specific inventory item
        const itemId = args.inventoryItemId;
        transactions = await ctx.db
          .query('inventoryTransactions')
          .withIndex('by_inventoryItemId', (q) => q.eq('inventoryItemId', itemId))
          .order('desc')
          .collect();
      } else if (args.propertyId) {
        // Get all transactions for a property (via inventory items)
        const propId = args.propertyId;
        const inventoryItems = await ctx.db
          .query('inventoryItems')
          .withIndex('by_propertyId', (q) => q.eq('propertyId', propId))
          .collect();
        
        const itemIds = inventoryItems.map(item => item._id);
        
        // Fetch transactions for all items
        const allTransactions = await Promise.all(
          itemIds.map(async (itemId) => {
            return await ctx.db
              .query('inventoryTransactions')
              .withIndex('by_inventoryItemId', (q) => q.eq('inventoryItemId', itemId))
              .collect();
          })
        );
        
        transactions = allTransactions.flat();
        // Sort by transaction date descending
        transactions.sort((a, b) => b.transactionDate - a.transactionDate);
      } else {
        return { success: false, data: [], message: 'Either propertyId or inventoryItemId must be provided' };
      }
      
      // Fetch related data
      const transactionsWithDetails = await Promise.all(
        transactions.map(async (transaction) => {
          const inventoryItem = await ctx.db.get(transaction.inventoryItemId);
          const performedBy = transaction.performedBy ? await ctx.db.get(transaction.performedBy) : null;
          
          return {
            ...transaction,
            inventoryItem,
            performedBy,
          };
        })
      );
      
      return { success: true, data: transactionsWithDetails };
    } catch (error) {
      console.log(`Failed to fetch inventory transactions: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch inventory transactions' };
    }
  },
});

export const getInventoryTransaction = query({
  access: { permission: 'inventory.read' },
  args: { transactionId: v.id('inventoryTransactions') },
  handler: async (ctx, args) => {
    const transaction = await ctx.db.get(args.transactionId);
    if (!transaction) {
      return { success: false, data: null, message: 'Inventory transaction not found' };
    }
    const inventoryItem = await ctx.db.get(transaction.inventoryItemId);
    if (!inventoryItem) {
      return { success: false, data: null, message: 'Inventory item not found' };
    }
    await requirePermission(ctx, 'inventory.read', inventoryItem.propertyId);
    try {
      const performedByStaff = transaction.performedBy ? await ctx.db.get(transaction.performedBy) : null;
      
      return { success: true, data: { ...transaction, inventoryItem, performedByStaff } };
    } catch (error) {
      console.log(`Failed to fetch inventory transaction: ${error}`);
      return { success: false, data: null, message: 'Failed to fetch inventory transaction' };
    }
  },
});

export const createInventoryTransaction = mutation({
  access: { permission: 'inventory.create' },
  args: {
    inventoryItemId: v.id('inventoryItems'),
    transactionType: v.union(
      v.literal('purchase'),
      v.literal('usage'),
      v.literal('adjustment'),
      v.literal('waste'),
      v.literal('transfer')
    ),
    quantity: v.number(),
    unitCost: v.optional(v.number()),
    referenceType: v.optional(v.string()),
    referenceId: v.optional(v.string()),
    reason: v.optional(v.string()),
    performedBy: v.optional(v.id('staffs')),
    transactionDate: v.number(),
    locationId: v.optional(v.id('stockLocations')),
    fromLocationId: v.optional(v.id('stockLocations')),
    toLocationId: v.optional(v.id('stockLocations')),
  },
  handler: async (ctx, args) => {
    const inventoryItem = await ctx.db.get(args.inventoryItemId);
    if (!inventoryItem) {
      return { success: false, message: 'Inventory item does not exist' };
    }
    await requirePermission(ctx, 'inventory.create', inventoryItem.propertyId);

    try {
      const posted = await postInventoryTransaction(ctx, {
        inventoryItemId: args.inventoryItemId,
        transactionType: args.transactionType,
        quantity: args.quantity,
        unitCost: args.unitCost,
        referenceType: args.referenceType,
        referenceId: args.referenceId,
        reason: args.reason,
        performedBy: args.performedBy,
        transactionDate: args.transactionDate,
        locationId: args.locationId,
        fromLocationId: args.fromLocationId,
        toLocationId: args.toLocationId,
      });
      if (posted.success === false) {
        return { success: false, message: posted.message };
      }
      const shortage = posted.shortageQty && posted.shortageQty > 0
        ? ` Shortage of ${posted.shortageQty} was recorded.`
        : '';
      if (posted.id) {
        await recordAudit(ctx, {
          propertyId: inventoryItem.propertyId,
          category: 'inventory',
          action: 'inventory.movement',
          summary: `Recorded ${args.transactionType} of ${args.quantity} for ${inventoryItem.name}`,
          entityType: 'inventoryTransactions',
          entityId: posted.id,
          changes: {
            after: {
              transactionType: args.transactionType,
              quantity: args.quantity,
              reason: args.reason ?? null,
            },
          },
        });
      }
      return { success: true, message: `Inventory transaction created successfully.${shortage}`, id: posted.id };
    } catch (error) {
      console.log(`Failed to create inventory transaction: ${error}`);
      return { success: false, message: 'Failed to create inventory transaction' };
    }
  },
});

export const updateInventoryTransaction = mutation({
  access: { permission: 'inventory.update' },
  args: {
    transactionId: v.id('inventoryTransactions'),
    transactionType: v.union(
      v.literal('purchase'),
      v.literal('usage'),
      v.literal('adjustment'),
      v.literal('waste'),
      v.literal('transfer')
    ),
    quantity: v.number(),
    unitCost: v.optional(v.number()),
    referenceType: v.optional(v.string()),
    referenceId: v.optional(v.string()),
    reason: v.optional(v.string()),
    performedBy: v.optional(v.id('staffs')),
    transactionDate: v.number(),
    locationId: v.optional(v.id('stockLocations')),
    fromLocationId: v.optional(v.id('stockLocations')),
    toLocationId: v.optional(v.id('stockLocations')),
  },
  handler: async (ctx, args) => {
    const existingTransaction = await ctx.db.get(args.transactionId);
    if (!existingTransaction) {
      return { success: false, message: 'Inventory transaction does not exist' };
    }

    const inventoryItem = await ctx.db.get(existingTransaction.inventoryItemId);
    if (!inventoryItem) {
      return { success: false, message: 'Inventory item does not exist' };
    }
    await requirePermission(ctx, 'inventory.update', inventoryItem.propertyId);
    if (existingTransaction.referenceType === 'PurchaseOrderLine') {
      return { success: false, message: 'Change a purchase-order receipt from Receive goods on the order' };
    }

    try {
      const reversed = await reverseTransactionEffect(ctx, existingTransaction);
      if (reversed.success === false) return { success: false, message: reversed.message };

      const totalCost = args.unitCost !== undefined && args.unitCost !== null
        ? args.unitCost * Math.abs(args.quantity)
        : undefined;
      await ctx.db.patch(args.transactionId, {
        transactionType: args.transactionType,
        quantity: args.quantity,
        unitCost: args.unitCost,
        totalCost,
        referenceType: args.referenceType,
        referenceId: args.referenceId,
        reason: args.reason,
        performedBy: args.performedBy,
        transactionDate: args.transactionDate,
        locationId: args.transactionType === 'transfer' ? undefined : args.locationId,
        fromLocationId: args.transactionType === 'transfer' ? args.fromLocationId : undefined,
        toLocationId: args.transactionType === 'transfer' ? args.toLocationId : undefined,
      });
      const updated = await ctx.db.get(args.transactionId);
      if (!updated) return { success: false, message: 'Inventory transaction does not exist' };
      const applied = await reapplyTransactionEffect(ctx, updated);
      if (applied.success === false) throw new Error(applied.message);
      await recordAudit(ctx, {
        propertyId: inventoryItem.propertyId,
        category: 'inventory',
        action: 'inventory.movement_updated',
        summary: `Updated ${args.transactionType} of ${args.quantity} for ${inventoryItem.name}`,
        entityType: 'inventoryTransactions',
        entityId: args.transactionId,
        changes: {
          before: {
            transactionType: existingTransaction.transactionType,
            quantity: existingTransaction.quantity,
          },
          after: { transactionType: args.transactionType, quantity: args.quantity, reason: args.reason ?? null },
        },
      });
      return { success: true, message: 'Inventory transaction updated successfully' };
    } catch (error) {
      console.log(`Failed to update inventory transaction: ${error}`);
      return { success: false, message: 'Failed to update inventory transaction' };
    }
  },
});

export const deleteInventoryTransaction = mutation({
  access: { permission: 'inventory.delete' },
  args: { transactionId: v.id('inventoryTransactions') },
  handler: async (ctx, args) => {
    const existingTransaction = await ctx.db.get(args.transactionId);
    if (!existingTransaction) {
      return { success: false, message: 'Inventory transaction does not exist' };
    }

    const inventoryItem = await ctx.db.get(existingTransaction.inventoryItemId);
    if (!inventoryItem) {
      return { success: false, message: 'Inventory item does not exist' };
    }
    await requirePermission(ctx, 'inventory.delete', inventoryItem.propertyId);

    if (existingTransaction.referenceType === 'PurchaseOrderLine') {
      return { success: false, message: 'Change a purchase-order receipt from Receive goods on the order' };
    }
    try {
      const reversed = await reverseTransactionEffect(ctx, existingTransaction);
      if (reversed.success === false) return { success: false, message: reversed.message };
      await recordAudit(ctx, {
        propertyId: inventoryItem.propertyId,
        category: 'inventory',
        action: 'inventory.movement_deleted',
        summary: `Removed ${existingTransaction.transactionType} of ${existingTransaction.quantity} for ${inventoryItem.name}`,
        entityType: 'inventoryTransactions',
        entityId: args.transactionId,
        changes: {
          before: {
            transactionType: existingTransaction.transactionType,
            quantity: existingTransaction.quantity,
          },
        },
      });
      await ctx.db.delete(args.transactionId);
      return { success: true, message: 'Inventory transaction deleted successfully' };
    } catch (error) {
      console.log(`Failed to delete inventory transaction: ${error}`);
      return { success: false, message: 'Failed to delete inventory transaction' };
    }
  },
});
