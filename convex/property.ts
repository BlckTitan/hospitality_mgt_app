
import { v } from 'convex/values';
import { requirePermission, requirePermissionOrFirstProperty, getAuthContext, hasGranularPermission } from './lib/rbac';
import { assignAdministratorRoleForProperty } from './lib/systemRoles';
import { seedPayrollForProperty } from './lib/payrollHelpers';
import { fieldChanges, recordAudit } from './lib/audit';
import { mutation, query } from './lib/functions';

function clampReminderDays(days: number | undefined): number {
  if (days === undefined || Number.isNaN(days)) return 1;
  return Math.min(7, Math.max(0, Math.floor(days)));
}

export const listAccessibleProperties = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {},
  handler: async (ctx) => {
    const authContext = await getAuthContext(ctx);
    if (!authContext) {
      return { success: false, data: [], message: 'Not authenticated' };
    }

    const properties = (
      await Promise.all(
        authContext.propertyIds.map((propertyId) => ctx.db.get(propertyId)),
      )
    ).filter((property): property is NonNullable<typeof property> => property !== null);

    return {
      success: true,
      data: properties.map((property) => ({
        _id: property._id,
        name: property.name,
        currency: property.currency,
        timezone: property.timezone,
      })),
    };
  },
});

export const getAllProperties = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {},
  handler: async (ctx) => {
    const authContext = await getAuthContext(ctx);
    if (!authContext) {
      return { success: false, data: [], message: 'Not authenticated' };
    }

    if (authContext.roles.length === 0) {
      return { success: true, data: [] };
    }

    // Scoped to properties this user is assigned to. Operational roles such as
    // Waiter do not have properties.read, and their screens still need this list.
    try {
      const properties = (
        await Promise.all(
          authContext.propertyIds.map((propertyId) => ctx.db.get(propertyId)),
        )
      ).filter((property): property is NonNullable<typeof property> => property !== null);
      const includeDetails = hasGranularPermission(authContext, 'properties.read');
      return {
        success: true,
        data: includeDetails
          ? properties
          : properties.map((property) => ({
              ...property,
              address: undefined,
              phone: undefined,
              email: undefined,
              taxId: undefined,
              country: undefined,
              logoUrl: undefined,
              coverImageUrl: undefined,
              retainerReminderDays: undefined,
            })),
      };
    } catch (error) {
      console.log(`Failed to fetch properties: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch properties' };
    }
  },
});

export const getProperty = query({
  access: { permission: 'properties.read', propertyArg: "property_id" },
  args: { property_id: v.id('properties') },
  handler: async (ctx, args) => {
    try {
      const property = await ctx.db.get(args.property_id);
      if (!property) {
        return { success: false, data: null, message: 'Property not found' };
      }
      return property;
    } catch (error) {
      console.log(`Failed to fetch property: ${error}`);
      return { success: false, data: null, message: 'Failed to fetch property' };
    }
  },
});

export const getPropertyCurrency = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const authContext = await getAuthContext(ctx);
    if (!authContext?.propertyIds.includes(args.propertyId)) {
      return 'USD';
    }
    const property = await ctx.db.get(args.propertyId);
    return property?.currency || 'USD';
  },
});

export const createProperty = mutation({
  access: { permissionOrFirstProperty: 'properties.create' },
  args: {
    name: v.string(),
    address: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    timezone: v.optional(v.string()),
    currency: v.optional(v.string()),
    taxId: v.optional(v.string()),
    country: v.optional(v.string()),
    retainerReminderDays: v.optional(v.number()),
    isActive: v.boolean(),
    logoUrl: v.optional(v.union(v.string(), v.null())),
    coverImageUrl: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const authContext = ctx.caller;
    try {
      // Check if property with same name already exists
      const existingProperty = await ctx.db
        .query('properties')
        .filter((q: any) => q.eq(q.field('name'), args.name))
        .first();

      if (existingProperty) {
        return { success: false, message: 'Property with this name already exists' };
      }

      // Check if email is already used
      if (args.email) {
        const existingEmail = await ctx.db
          .query('properties')
          .filter((q: any) => q.eq(q.field('email'), args.email))
          .first();

        if (existingEmail) {
          return { success: false, message: 'Email is already in use' };
        }
      }

      const logo = args.logoUrl?.trim();
      const cover = args.coverImageUrl?.trim();
      const property_id = await ctx.db.insert('properties', {
        name: args.name,
        address: args.address,
        phone: args.phone,
        email: args.email,
        timezone: args.timezone || 'UTC',
        currency: args.currency || 'USD',
        taxId: args.taxId,
        country: args.country?.trim().toUpperCase() || undefined,
        retainerReminderDays: clampReminderDays(args.retainerReminderDays),
        isActive: args.isActive,
        ...(logo ? { logoUrl: logo } : {}),
        ...(cover ? { coverImageUrl: cover } : {}),
      });

      await assignAdministratorRoleForProperty(ctx, authContext.user._id, property_id);
      if (args.country) {
        await seedPayrollForProperty(ctx, property_id, args.country);
      }

      await recordAudit(ctx, {
        propertyId: property_id,
        category: 'settings',
        action: 'settings.property_created',
        summary: `Created property ${args.name}`,
        entityType: 'properties',
        entityId: property_id,
        actorUserId: authContext.user._id,
        changes: {
          after: {
            name: args.name,
            currency: args.currency || 'USD',
            timezone: args.timezone || 'UTC',
            country: args.country?.trim().toUpperCase() || null,
          },
        },
      });

      return { success: true, message: 'Property created successfully', id: property_id };
    } catch (error) {
      console.log(`Failed to create property: ${error}`);
      return { success: false, message: 'Failed to create property' };
    }
  },
});

export const updateProperty = mutation({
  access: { permission: 'properties.update', propertyArg: "property_id" },
  args: {
    property_id: v.id('properties'),
    name: v.string(),
    address: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    timezone: v.optional(v.string()),
    currency: v.optional(v.string()),
    taxId: v.optional(v.string()),
    country: v.optional(v.string()),
    retainerReminderDays: v.optional(v.number()),
    isActive: v.boolean(),
    logoUrl: v.optional(v.union(v.string(), v.null())),
    coverImageUrl: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    try {
      const existingProperty = await ctx.db.get(args.property_id);

      if (!existingProperty) {
        return { success: false, message: 'Property does not exist' };
      }

      // Check if name is being changed and if new name already exists
      if (args.name !== existingProperty.name) {
        const duplicateName = await ctx.db
          .query('properties')
          .filter((q: any) => q.eq(q.field('name'), args.name))
          .first();

        if (duplicateName) {
          return { success: false, message: 'Property with this name already exists' };
        }
      }

      // Check if email is being changed and if new email already exists
      if (args.email && args.email !== existingProperty.email) {
        const duplicateEmail = await ctx.db
          .query('properties')
          .filter((q: any) => q.eq(q.field('email'), args.email))
          .first();

        if (duplicateEmail) {
          return { success: false, message: 'Email is already in use' };
        }
      }

      const nextCountry = args.country?.trim().toUpperCase();
      if (nextCountry && existingProperty.country && nextCountry !== existingProperty.country) {
        const paidRuns = (
          await ctx.db
            .query('payrolls')
            .withIndex('by_propertyId', (q) => q.eq('propertyId', args.property_id))
            .collect()
        ).filter((run) => run.status === 'approved' || run.status === 'processed' || run.status === 'paid');
        if (paidRuns.length > 0) {
          return { success: false, message: 'Country cannot change after an approved or paid Payroll' };
        }
      }

      const logoPatch =
        args.logoUrl === null || args.logoUrl === ''
          ? { logoUrl: undefined }
          : args.logoUrl !== undefined
            ? { logoUrl: args.logoUrl.trim() }
            : {};
      const coverPatch =
        args.coverImageUrl === null || args.coverImageUrl === ''
          ? { coverImageUrl: undefined }
          : args.coverImageUrl !== undefined
            ? { coverImageUrl: args.coverImageUrl.trim() }
            : {};

      await ctx.db.patch(args.property_id, {
        name: args.name,
        address: args.address,
        phone: args.phone,
        email: args.email,
        timezone: args.timezone,
        currency: args.currency,
        taxId: args.taxId,
        retainerReminderDays: clampReminderDays(args.retainerReminderDays),
        country: nextCountry ?? existingProperty.country,
        isActive: args.isActive,
        ...logoPatch,
        ...coverPatch,
      });

      if (nextCountry && !existingProperty.country) {
        await seedPayrollForProperty(ctx, args.property_id, nextCountry);
      }

      await recordAudit(ctx, {
        propertyId: args.property_id,
        category: 'settings',
        action: 'settings.property_updated',
        summary: `Updated property ${args.name}`,
        entityType: 'properties',
        entityId: args.property_id,
        changes: fieldChanges(
          {
            name: existingProperty.name,
            address: existingProperty.address ?? null,
            phone: existingProperty.phone ?? null,
            email: existingProperty.email ?? null,
            timezone: existingProperty.timezone ?? null,
            currency: existingProperty.currency ?? null,
            country: existingProperty.country ?? null,
            retainerReminderDays: existingProperty.retainerReminderDays ?? null,
            isActive: existingProperty.isActive,
          },
          {
            name: args.name,
            address: args.address ?? null,
            phone: args.phone ?? null,
            email: args.email ?? null,
            timezone: args.timezone ?? null,
            currency: args.currency ?? null,
            country: nextCountry ?? existingProperty.country ?? null,
            retainerReminderDays: clampReminderDays(args.retainerReminderDays),
            isActive: args.isActive,
          },
        ),
      });

      return { success: true, message: 'Property updated successfully' };
    } catch (error) {
      console.log(`Failed to update property: ${error}`);
      return { success: false, message: 'Failed to update property' };
    }
  },
});

export const deleteProperty = mutation({
  access: { permission: 'properties.delete', propertyArg: "property_id" },
  args: { property_id: v.id('properties') },
  handler: async (ctx, args) => {
    const property = await ctx.db.get(args.property_id);

    if (!property) {
      return { success: false, message: 'Property does not exist' };
    }

    await requirePermission(ctx, 'properties.delete', args.property_id);

    try {
      await recordAudit(ctx, {
        category: 'settings',
        action: 'settings.property_deleted',
        summary: `Deleted property ${property.name}`,
        entityType: 'properties',
        entityId: args.property_id,
        changes: { before: { name: property.name } },
      });
      await ctx.db.delete(args.property_id);
      return { success: true, message: 'Property deleted successfully' };
    } catch (error) {
      console.log(`Failed to delete property: ${error}`);
      return { success: false, message: 'Failed to delete property' };
    }
  },
});
