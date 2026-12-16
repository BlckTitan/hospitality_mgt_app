import { MutationCtx, QueryCtx } from './_generated/server';
import { v } from 'convex/values';
import { Doc, Id } from './_generated/dataModel';
import { hasGranularPermission, requirePermission, scopeAuthContextToProperty, tryRequirePermission } from './lib/rbac';
import { explainBeverageUnitCost } from './lib/barStock';
import { resolveBeverageCategory } from './beverageCategories';
import { mutation, query } from './lib/functions';

function optionalPack(value: number | undefined) {
  if (value === undefined) return null;
  if (!Number.isInteger(value) || value < 1) {
    return 'Bottles per crate must be a whole number of at least 1';
  }
  return null;
}

function optionalCost(value: number | undefined) {
  if (value === undefined) return null;
  if (!Number.isFinite(value) || value < 0) return 'Manual unit cost cannot be negative';
  return null;
}

const recipeLineValidator = v.object({
  inventoryItemId: v.id('inventoryItems'),
  quantity: v.number(),
  wastePercent: v.optional(v.number()),
});

async function validateInventoryItem(
  ctx: MutationCtx,
  inventoryItemId: Id<'inventoryItems'>,
  propertyId: Id<'properties'>,
) {
  const item = await ctx.db.get(inventoryItemId);
  if (!item || item.propertyId !== propertyId) {
    return { success: false as const, message: 'Inventory item does not belong to this property' };
  }
  return { success: true as const, item };
}

async function replaceRecipeLines(
  ctx: MutationCtx,
  beverageId: Id<'beverages'>,
  propertyId: Id<'properties'>,
  lines: Array<{ inventoryItemId: Id<'inventoryItems'>; quantity: number; wastePercent?: number }>,
) {
  const existing = await ctx.db
    .query('beverageRecipeLines')
    .withIndex('by_beverageId', (q) => q.eq('beverageId', beverageId))
    .collect();
  for (const row of existing) {
    await ctx.db.delete(row._id);
  }

  for (const line of lines) {
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      return { success: false as const, message: 'Recipe line quantity must be greater than 0' };
    }
    if (line.wastePercent !== undefined && (line.wastePercent < 0 || line.wastePercent > 100)) {
      return { success: false as const, message: 'Recipe waste percent must be between 0 and 100' };
    }
    const checked = await validateInventoryItem(ctx, line.inventoryItemId, propertyId);
    if (!checked.success) return checked;
    await ctx.db.insert('beverageRecipeLines', {
      beverageId,
      inventoryItemId: line.inventoryItemId,
      quantity: line.quantity,
      ...(line.wastePercent !== undefined ? { wastePercent: line.wastePercent } : {}),
    });
  }
  return { success: true as const };
}

async function recipeLinesFor(ctx: QueryCtx | MutationCtx, beverageId: Id<'beverages'>) {
  const lines = await ctx.db
    .query('beverageRecipeLines')
    .withIndex('by_beverageId', (q) => q.eq('beverageId', beverageId))
    .collect();
  return await Promise.all(
    lines.map(async (line) => {
      const inventoryItem = await ctx.db.get(line.inventoryItemId);
      return { ...line, inventoryItem };
    }),
  );
}

function publicMenuBeverage(beverage: Doc<'beverages'>) {
  return {
    _id: beverage._id,
    _creationTime: beverage._creationTime,
    propertyId: beverage.propertyId,
    name: beverage.name,
    category: beverage.category,
    unitOfMeasure: beverage.unitOfMeasure,
    size: beverage.size,
    unitPrice: beverage.unitPrice,
    isActive: beverage.isActive,
    imageUrl: beverage.imageUrl,
  };
}

function isMenuOnlyReader(
  auth: Awaited<ReturnType<typeof requirePermission>>,
  propertyId: Id<'properties'> | undefined,
) {
  const scoped = propertyId ? scopeAuthContextToProperty(auth, propertyId) : auth;
  return !hasGranularPermission(scoped, 'fnb.read');
}

async function enrichBeverage(ctx: QueryCtx, beverage: Doc<'beverages'>) {
  const [inventoryItem, recipeLines, explained] = await Promise.all([
    beverage.inventoryItemId ? ctx.db.get(beverage.inventoryItemId) : null,
    recipeLinesFor(ctx, beverage._id),
    explainBeverageUnitCost(ctx, beverage),
  ]);
  return {
    ...beverage,
    inventoryItem,
    recipeLines,
    resolvedUnitCost: explained.unitCost,
    costSource: explained.costSource,
  };
}

export const getCostCatalog = query({
  access: { permission: 'fnb.read', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const items = await ctx.db
      .query('inventoryItems')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    return {
      success: true,
      data: items
        .filter((item) => item.isActive)
        .map((item) => ({
          _id: item._id,
          name: item.name,
          sku: item.sku,
          unit: item.unit,
          unitCost: item.unitCost,
        })),
    };
  },
});

export const getBeverages = query({
  access: { permission: 'fnb.menu.read', propertyArg: "propertyId" },
  args: { propertyId: v.optional(v.id('properties')) },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const menuOnly = isMenuOnlyReader(auth, args.propertyId);
    if (menuOnly && !args.propertyId) {
      return { success: false, data: [], message: 'Property is required' };
    }
    try {
      let beveragesQuery = ctx.db.query('beverages');
      if (args.propertyId) {
        beveragesQuery = beveragesQuery.filter((q: any) => q.eq(q.field('propertyId'), args.propertyId));
      }
      const beverages = await beveragesQuery.collect();
      const data = menuOnly
        ? beverages.map(publicMenuBeverage)
        : await Promise.all(beverages.map((beverage) => enrichBeverage(ctx, beverage)));
      data.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
      return { success: true, data };
    } catch (error) {
      console.log(`Failed to fetch beverages: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch beverages' };
    }
  },
});

export const getAllBeverages = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const auth = await tryRequirePermission(ctx, 'fnb.menu.read', args.propertyId);
    if (!auth) {
      const identity = await ctx.auth.getUserIdentity();
      return {
        success: false,
        data: [],
        message: identity ? 'Unauthorized' : 'Not authenticated',
      };
    }
    const menuOnly = isMenuOnlyReader(auth, args.propertyId);
    try {
      const beverages = await ctx.db
        .query('beverages')
        .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
        .collect();
      const data = menuOnly
        ? beverages.map(publicMenuBeverage)
        : await Promise.all(beverages.map((beverage) => enrichBeverage(ctx, beverage)));
      data.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
      return { success: true, data };
    } catch (error) {
      console.log(`Failed to fetch beverages: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch beverages' };
    }
  },
});

export const getBeverage = query({
  access: { permission: 'fnb.read' },
  args: { beverageId: v.id('beverages'), propertyId: v.optional(v.id('properties')) },
  handler: async (ctx, args) => {
    const beverage = await ctx.db.get(args.beverageId);
    if (!beverage) {
      return { success: false, data: null, message: 'Beverage not found' };
    }
    if (args.propertyId && beverage.propertyId !== args.propertyId) {
      return { success: false, data: null, message: 'Beverage does not belong to the specified property' };
    }
    await requirePermission(ctx, 'fnb.read', beverage.propertyId);
    try {
      return { success: true, data: await enrichBeverage(ctx, beverage) };
    } catch (error) {
      console.log(`Failed to fetch beverage: ${error}`);
      return { success: false, data: null, message: 'Failed to fetch beverage' };
    }
  },
});

export const createBeverage = mutation({
  access: { permission: 'fnb.create', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    name: v.string(),
    category: v.string(),
    unitOfMeasure: v.string(),
    size: v.optional(v.string()),
    unitPrice: v.number(),
    unitCost: v.optional(v.number()),
    manualUnitCost: v.optional(v.number()),
    unitsPerPack: v.optional(v.number()),
    inventoryItemId: v.optional(v.id('inventoryItems')),
    recipeLines: v.optional(v.array(recipeLineValidator)),
    reorderLevel: v.number(),
    isActive: v.boolean(),
    imageUrl: v.string(),
  },
  handler: async (ctx, args) => {
    try {
      const category = await resolveBeverageCategory(ctx, args.propertyId, args.category);
      if (!category.success) return category;

      const existingBeverage = await ctx.db
        .query('beverages')
        .filter((q: any) => q.eq(q.field('propertyId'), args.propertyId))
        .filter((q: any) => q.eq(q.field('name'), args.name))
        .first();

      if (existingBeverage) {
        return { success: false, message: 'Beverage with this name already exists for this property' };
      }

      if (args.inventoryItemId) {
        const checked = await validateInventoryItem(ctx, args.inventoryItemId, args.propertyId);
        if (!checked.success) return checked;
      }

      const packError = optionalPack(args.unitsPerPack);
      if (packError) return { success: false, message: packError };
      const manualError = optionalCost(args.manualUnitCost);
      if (manualError) return { success: false, message: manualError };

      const { unitCost, manualUnitCost, unitsPerPack, inventoryItemId, recipeLines, size, imageUrl, category: _category, ...rest } = args;
      const trimmedSize = size?.trim();
      const trimmedImage = imageUrl.trim();
      if (!trimmedImage) {
        return { success: false, message: 'Beverage image is required' };
      }
      const beverageId = await ctx.db.insert('beverages', {
        ...rest,
        category: category.name,
        imageUrl: trimmedImage,
        ...(trimmedSize ? { size: trimmedSize } : {}),
        ...(unitCost !== undefined ? { unitCost } : {}),
        ...(manualUnitCost !== undefined ? { manualUnitCost } : {}),
        ...(unitsPerPack !== undefined ? { unitsPerPack } : {}),
        ...(inventoryItemId ? { inventoryItemId } : {}),
      });
      if (recipeLines) {
        const replaced = await replaceRecipeLines(ctx, beverageId, args.propertyId, recipeLines);
        if (!replaced.success) return replaced;
      }
      return { success: true, data: beverageId, message: 'Beverage created successfully' };
    } catch (error) {
      console.log(`Failed to create beverage: ${error}`);
      return { success: false, message: 'Failed to create beverage' };
    }
  },
});

export const updateBeverage = mutation({
  access: { permission: 'fnb.update' },
  args: {
    beverageId: v.id('beverages'),
    propertyId: v.optional(v.id('properties')),
    name: v.optional(v.string()),
    category: v.optional(v.string()),
    unitOfMeasure: v.optional(v.string()),
    size: v.optional(v.union(v.string(), v.null())),
    unitPrice: v.optional(v.number()),
    unitCost: v.optional(v.number()),
    manualUnitCost: v.optional(v.number()),
    unitsPerPack: v.optional(v.number()),
    inventoryItemId: v.optional(v.union(v.id('inventoryItems'), v.null())),
    recipeLines: v.optional(v.array(recipeLineValidator)),
    reorderLevel: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
    imageUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const beverage = await ctx.db.get(args.beverageId);
    if (!beverage) {
      return { success: false, message: 'Beverage not found' };
    }
    if (args.propertyId && beverage.propertyId !== args.propertyId) {
      return { success: false, message: 'Beverage does not belong to the specified property' };
    }
    await requirePermission(ctx, 'fnb.update', beverage.propertyId);
    try {
      if (args.inventoryItemId) {
        const checked = await validateInventoryItem(ctx, args.inventoryItemId, beverage.propertyId);
        if (!checked.success) return checked;
      }
      if (args.imageUrl !== undefined && !args.imageUrl.trim()) {
        return { success: false, message: 'Beverage image is required' };
      }
      let categoryName: string | undefined;
      if (args.category !== undefined) {
        const category = await resolveBeverageCategory(ctx, beverage.propertyId, args.category);
        if (!category.success) return category;
        categoryName = category.name;
      }
      const packError = optionalPack(args.unitsPerPack);
      if (packError) return { success: false, message: packError };
      const manualError = optionalCost(args.manualUnitCost);
      if (manualError) return { success: false, message: manualError };

      const {
        beverageId,
        recipeLines,
        inventoryItemId,
        size,
        imageUrl,
        category: _category,
        propertyId: _propertyId,
        manualUnitCost,
        unitsPerPack,
        ...updates
      } = args;
      const definedUpdates = Object.fromEntries(
        Object.entries(updates).filter(([, value]) => value !== undefined),
      );
      const sizePatch =
        size === null || size === ''
          ? { size: undefined }
          : size !== undefined
            ? { size: size.trim() }
            : {};
      await ctx.db.patch(beverageId, {
        ...definedUpdates,
        ...(categoryName !== undefined ? { category: categoryName } : {}),
        ...sizePatch,
        ...(imageUrl !== undefined ? { imageUrl: imageUrl.trim() } : {}),
        ...(inventoryItemId ? { inventoryItemId } : {}),
        manualUnitCost,
        unitsPerPack,
      });
      if (recipeLines) {
        const replaced = await replaceRecipeLines(ctx, beverageId, beverage.propertyId, recipeLines);
        if (!replaced.success) return replaced;
      }
      return { success: true, message: 'Beverage updated successfully' };
    } catch (error) {
      console.log(`Failed to update beverage: ${error}`);
      return { success: false, message: 'Failed to update beverage' };
    }
  },
});

export const getPropertyWithCurrency = query({
  access: { permission: 'fnb.menu.read', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    try {
      const property = await ctx.db.get(args.propertyId);
      if (!property) {
        return { success: false, data: null, message: 'Property not found' };
      }
      if (isMenuOnlyReader(auth, args.propertyId)) {
        return { success: true, data: { currency: property.currency } };
      }
      return { success: true, data: property };
    } catch (error) {
      console.log(`Failed to fetch property: ${error}`);
      return { success: false, data: null, message: 'Failed to fetch property' };
    }
  },
});

export const deleteBeverage = mutation({
  access: { permission: 'fnb.delete' },
  args: { beverageId: v.id('beverages') },
  handler: async (ctx, args) => {
    const beverage = await ctx.db.get(args.beverageId);
    if (!beverage) {
      return { success: false, message: 'Beverage not found' };
    }
    await requirePermission(ctx, 'fnb.delete', beverage.propertyId);
    try {
      await ctx.db.patch(args.beverageId, { isActive: false });
      return { success: true, message: 'Beverage deactivated successfully' };
    } catch (error) {
      console.log(`Failed to delete beverage: ${error}`);
      return { success: false, message: 'Failed to delete beverage' };
    }
  },
});
