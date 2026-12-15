
import { v } from 'convex/values';
import { requirePermission } from './lib/rbac';
import { ensureBarLocation, ensureDefaultLocation, listStockLocations } from './lib/inventoryStock';
import { mutation, query } from './lib/functions';

export const getStockLocations = query({
  access: { permission: 'inventory.read', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const rows = await listStockLocations(ctx, args.propertyId);
    return { success: true, data: rows.filter((row) => row.isActive) };
  },
});

export const ensureDefaultStockLocation = mutation({
  access: { permission: 'inventory.update', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const location = await ensureDefaultLocation(ctx, args.propertyId);
    await ensureBarLocation(ctx, args.propertyId);
    return { success: true as const, name: location.name, id: location._id };
  },
});

export const ensureCoreLocations = mutation({
  access: { permission: 'inventory.update', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    await ensureDefaultLocation(ctx, args.propertyId);
    await ensureBarLocation(ctx, args.propertyId);
    const rows = await listStockLocations(ctx, args.propertyId);
    return { success: true, data: rows.filter((row) => row.isActive) };
  },
});

export const createStockLocation = mutation({
  access: { permission: 'inventory.create', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    name: v.string(),
    kind: v.union(
      v.literal('storeroom'),
      v.literal('outlet'),
      v.literal('floor'),
      v.literal('bar'),
    ),
  },
  handler: async (ctx, args) => {
    const name = args.name.trim();
    if (name.length < 2) return { success: false, message: 'Location name is too short' };
    const rows = await listStockLocations(ctx, args.propertyId);
    if (rows.some((row) => row.name.toLowerCase() === name.toLowerCase())) {
      return { success: false, message: 'A location with that name already exists' };
    }
    const now = Date.now();
    const id = await ctx.db.insert('stockLocations', {
      propertyId: args.propertyId,
      name,
      kind: args.kind,
      isDefault: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    return { success: true, message: 'Location created', id };
  },
});
