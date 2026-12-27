import { action, internalMutation, internalQuery, MutationCtx, QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { UserJSON } from "@clerk/backend";
import { v, Validator } from "convex/values";
import { getAuthContext, hasGranularPermission, requireAuthenticated, requirePermission, scopeAuthContextToProperty } from "./lib/rbac";
import { assertAdministratorAssignmentChange, rememberRoleHome, rolePropertyError } from "./lib/userRoleAssignment";
import {
  fulfillPendingInviteForUser,
  normalizeInviteEmail,
} from "./lib/pendingInvites";
import {
  createUserIfAbsent,
  ensureUserFromIdentity,
  isUsableUserName,
  newUserFieldsFromIdentity,
  patchLastLoginAtIfActive,
  pickPersonName,
  userByExternalId,
} from "./lib/userIdentity";
import { recordAudit } from "./lib/audit";
import { loginSearchName } from "./lib/searchNames";
import { mutation, query } from "./lib/functions";

const inviteStatusValidator = v.union(
  v.literal("pending"),
  v.literal("accepted"),
  v.literal("revoked"),
  v.literal("expired"),
);

export const getAllUsers = query({
  access: { permission: "users.read" },
  args: { propertyId: v.optional(v.id("properties")) },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    if (args.propertyId) {
      if (!auth.propertyIds.includes(args.propertyId)) {
        return { success: false, data: [], message: "Unauthorized: no access to this property" };
      }
      if (!hasGranularPermission(scopeAuthContextToProperty(auth, args.propertyId), "users.read")) {
        return { success: false, data: [], message: "Unauthorized" };
      }
    }
    const propertyIds = args.propertyId
      ? [args.propertyId]
      : auth.propertyIds.filter((id) =>
          hasGranularPermission(scopeAuthContextToProperty(auth, id), "users.read"),
        );
    try {
      const userIds = new Set<Id<"users">>();
      for (const propertyId of propertyIds) {
        const userRoles = await ctx.db
          .query("userRoles")
          .withIndex("by_propertyId", (q) => q.eq("propertyId", propertyId))
          .take(2000);
        for (const userRole of userRoles) userIds.add(userRole.userId);
      }
      const users = (await Promise.all([...userIds].map((userId) => ctx.db.get(userId)))).filter(
        (user) => user !== null,
      );
      return { success: true, data: users };
    } catch (error) {
      console.log(`Failed to fetch users: ${error}`);
      return { success: false, data: [], message: "Failed to fetch users" };
    }
  },
});

export const getUser = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    if (!auth) {
      return { success: false as const, data: null, message: "Not authenticated" };
    }
    try {
      const user = await ctx.db.get(args.userId);
      if (!user) {
        return { success: false, data: null, message: "User not found" };
      }
      if (user._id !== auth.user._id) {
        const memberships = await ctx.db
          .query("userRoles")
          .withIndex("by_userId", (q) => q.eq("userId", user._id))
          .collect();
        const canRead = memberships.some(
          (membership) =>
            auth.propertyIds.includes(membership.propertyId) &&
            hasGranularPermission(
              scopeAuthContextToProperty(auth, membership.propertyId),
              "users.read",
            ),
        );
        if (!canRead) {
          return { success: false, data: null, message: "User not found" };
        }
      }
      return { success: true, data: user };
    } catch (error) {
      console.log(`Failed to fetch user: ${error}`);
      return { success: false, data: null, message: "Failed to fetch user" };
    }
  },
});

export const current = query({
  access: { public: true, reason: "Handler does not call a permission helper." },
  args: {},
  handler: async (ctx) => {
    return await getCurrentUser(ctx);
  },
});

export const ensureCurrentUser = mutation({
  access: { identity: true },
  args: {},
  handler: async (ctx) => {
    const user = await ensureUserFromIdentity(ctx);
    return { success: true, userId: user._id };
  },
});

export const trackLogin = mutation({
  access: { identity: true },
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new Error("Not authenticated");
    }

    const user = await userByExternalId(ctx, identity.subject);
    const now = Date.now();

    if (user) {
      const lastLoginUpdated = await patchLastLoginAtIfActive(ctx, user, now);
      await fulfillPendingInviteForUser(ctx, {
        email: identity.email ?? user.email,
        userId: user._id,
      });
      return {
        success: true,
        userId: user._id,
        isNew: false,
        lastLoginUpdated,
      };
    }

    const newUser = await createUserIfAbsent(ctx, newUserFieldsFromIdentity(identity, now));
    const lastLoginUpdated = await patchLastLoginAtIfActive(ctx, newUser, now);
    return {
      success: true,
      userId: newUser._id,
      isNew: true,
      lastLoginUpdated,
    };
  },
});

export const updateUser = mutation({
  access: { permission: "users.update" },
  args: {
    userId: v.id("users"),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    phone: v.optional(v.string()),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const existingUser = await ctx.db.get(args.userId);

    if (!existingUser) {
      return { success: false, message: "User does not exist" };
    }

    await requirePermission(ctx, "users.update");

    if (args.name !== undefined && args.name.includes("@")) {
      return { success: false, message: "Name can't be an email address" };
    }

    try {
      if (args.email && args.email !== existingUser.email) {
        const duplicateEmail = await ctx.db
          .query("users")
          .withIndex("by_email", (q) => q.eq("email", args.email!))
          .first();

        if (duplicateEmail) {
          return { success: false, message: "Email is already in use" };
        }
      }

      const updateData: {
        updatedAt: number;
        email?: string;
        name?: string;
        phone?: string;
        isActive?: boolean;
      } = {
        updatedAt: Date.now(),
      };

      if (args.email !== undefined) updateData.email = args.email;
      if (args.name !== undefined) updateData.name = args.name;
      if (args.phone !== undefined) updateData.phone = args.phone;
      if (args.isActive !== undefined) updateData.isActive = args.isActive;

      const nextName = updateData.name ?? existingUser.name;
      const nextEmail = updateData.email ?? existingUser.email;
      await ctx.db.patch(args.userId, {
        ...updateData,
        searchName: loginSearchName(nextName, nextEmail),
      });

      await recordAudit(ctx, {
        category: "user_admin",
        action: args.isActive === false ? "user.deactivated" : "user.updated",
        summary: args.isActive === false ? `Deactivated ${existingUser.name}` : `Updated user ${nextName}`,
        entityType: "users",
        entityId: args.userId,
        changes: {
          before: {
            name: existingUser.name,
            email: existingUser.email,
            phone: existingUser.phone ?? null,
            isActive: existingUser.isActive,
          },
          after: {
            name: nextName,
            email: nextEmail,
            phone: updateData.phone ?? existingUser.phone ?? null,
            isActive: updateData.isActive ?? existingUser.isActive,
          },
        },
      });

      return { success: true, message: "User updated successfully" };
    } catch (error) {
      console.log(`Failed to update user: ${error}`);
      return { success: false, message: "Failed to update user" };
    }
  },
});

export const getUserForDeletion = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<{ externalId: string } | null> => {
    const user = await ctx.db.get(args.userId);
    if (!user) {
      return null;
    }

    await requirePermission(ctx, "users.delete");
    return { externalId: user.externalId };
  },
});

export const deleteUserRecord = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<null> => {
    const user = await ctx.db.get(args.userId);
    if (user) {
      await recordAudit(ctx, {
        category: "user_admin",
        action: "user.deleted",
        summary: `Deleted user ${user.name}`,
        entityType: "users",
        entityId: user._id,
        changes: { before: { name: user.name, email: user.email, isActive: user.isActive } },
      });
      await ctx.db.delete(user._id);
    }
    return null;
  },
});

/**
 * Removes the Clerk sign-in account, then the Convex user.
 * The app record stays if Clerk deletion fails, so a later sign-in cannot
 * recreate access while the Clerk user still exists.
 * Needs CLERK_SECRET_KEY in the Convex environment.
 */
export const deleteUser = action({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<{ success: boolean; message: string }> => {
    const target: { externalId: string } | null = await ctx.runQuery(
      internal.users.getUserForDeletion,
      { userId: args.userId },
    );

    if (!target) {
      return { success: false, message: "User does not exist" };
    }

    const clerkResult = await deleteClerkUser(target.externalId);
    if (clerkResult === "unconfigured" || clerkResult === "failed") {
      return {
        success: false,
        message: "Could not remove the sign-in account. The user was kept.",
      };
    }

    await ctx.runMutation(internal.users.deleteUserRecord, {
      userId: args.userId,
    });
    return { success: true, message: "User deleted successfully" };
  },
});

async function deleteClerkUser(
  externalId: string,
): Promise<"deleted" | "already_gone" | "failed" | "unconfigured"> {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) {
    console.error("CLERK_SECRET_KEY is not set in Convex; the Clerk user was not deleted.");
    return "unconfigured";
  }

  const response = await fetch(
    `https://api.clerk.com/v1/users/${encodeURIComponent(externalId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${secretKey}` },
    },
  );

  if (response.ok) {
    return "deleted";
  }
  if (response.status === 404) {
    return "already_gone";
  }

  console.error(`Clerk user delete failed with status ${response.status}`);
  return "failed";
}

export const upsertFromClerk = internalMutation({
  args: { data: v.any() as Validator<UserJSON> },
  async handler(ctx, { data }) {
    const user = await userByExternalId(ctx, data.id);
    const email = primaryClerkEmail(data) || user?.email || "";
    const syncedFields = {
      name: pickPersonName(
        [`${data.first_name ?? ""} ${data.last_name ?? ""}`, user?.name],
        {
          emails: [email, ...(data.email_addresses ?? []).map((item) => item.email_address)],
          usernames: [data.username],
        },
      ),
      externalId: data.id,
      email,
      isActive: true,
    };

    const now = Date.now();
    const clerkLastSignInAt = data.last_sign_in_at
      ? Number(data.last_sign_in_at)
      : undefined;

    if (user === null) {
      await createUserIfAbsent(ctx, {
        ...syncedFields,
        createdAt: now,
        updatedAt: now,
        ...(clerkLastSignInAt !== undefined
          ? { lastLoginAt: clerkLastSignInAt }
          : {}),
      });
    } else {
      await ctx.db.patch(user._id, {
        ...syncedFields,
        searchName: loginSearchName(syncedFields.name, syncedFields.email),
        updatedAt: now,
      });
      if (clerkLastSignInAt !== undefined) {
        await patchLastLoginAtIfActive(ctx, user, clerkLastSignInAt);
      }
      await fulfillPendingInviteForUser(ctx, {
        email: syncedFields.email,
        userId: user._id,
      });
    }
  },
});

type ClerkEmailFields = {
  primary_email_address_id?: string | null;
  email_addresses?: { id: string; email_address: string }[];
};

function primaryClerkEmail(data: ClerkEmailFields): string {
  const addresses = data.email_addresses ?? [];
  const primary = addresses.find((address) => address.id === data.primary_email_address_id);
  return (primary ?? addresses[0])?.email_address ?? "";
}

export const needsProfileSync = internalQuery({
  args: { externalId: v.string() },
  handler: async (ctx, { externalId }): Promise<boolean> => {
    const user = await userByExternalId(ctx, externalId);
    if (!user) return true;
    return !user.email || !isUsableUserName(user.name, { emails: [user.email] });
  },
});

export const syncProfileFromClerk = internalMutation({
  args: {
    externalId: v.string(),
    email: v.string(),
    name: v.string(),
    username: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<null> => {
    const now = Date.now();
    const existing = await userByExternalId(ctx, args.externalId);

    if (!existing) {
      await createUserIfAbsent(ctx, {
        externalId: args.externalId,
        email: args.email,
        name: args.name,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      return null;
    }

    const email = args.email || existing.email;
    const name = pickPersonName([args.name, existing.name], {
      emails: [email],
      usernames: [args.username],
    });
    await ctx.db.patch(existing._id, {
      email,
      name,
      searchName: loginSearchName(name, email),
      updatedAt: now,
    });
    await fulfillPendingInviteForUser(ctx, { email, userId: existing._id });
    return null;
  },
});

/**
 * Fills the user's email and name from Clerk when the auth token left them blank,
 * then applies any pending invite for that verified email.
 * Needs CLERK_SECRET_KEY in the Convex environment; without it this is a no-op.
 */
export const syncCurrentUserFromClerk = action({
  args: {},
  handler: async (ctx): Promise<{ synced: boolean }> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      return { synced: false };
    }

    const needsSync: boolean = await ctx.runQuery(internal.users.needsProfileSync, {
      externalId: identity.subject,
    });
    if (!needsSync) {
      return { synced: false };
    }

    const secretKey = process.env.CLERK_SECRET_KEY;
    if (!secretKey) {
      console.warn("CLERK_SECRET_KEY is not set in Convex; cannot read the user's email from Clerk.");
      return { synced: false };
    }

    const response = await fetch(
      `https://api.clerk.com/v1/users/${encodeURIComponent(identity.subject)}`,
      { headers: { Authorization: `Bearer ${secretKey}` } },
    );
    if (!response.ok) {
      console.error(`Clerk user lookup failed with status ${response.status}`);
      return { synced: false };
    }

    const clerkUser = (await response.json()) as ClerkEmailFields & {
      first_name?: string | null;
      last_name?: string | null;
      username?: string | null;
    };
    const email = primaryClerkEmail(clerkUser);

    await ctx.runMutation(internal.users.syncProfileFromClerk, {
      externalId: identity.subject,
      email,
      name: pickPersonName([`${clerkUser.first_name ?? ""} ${clerkUser.last_name ?? ""}`], {
        emails: [email],
        usernames: [clerkUser.username],
      }),
      username: clerkUser.username || undefined,
    });
    return { synced: true };
  },
});

export const deleteFromClerk = internalMutation({
  args: { clerkUserId: v.string() },
  async handler(ctx, { clerkUserId }) {
    const user = await userByExternalId(ctx, clerkUserId);

    if (user !== null) {
      await recordAudit(ctx, {
        category: "user_admin",
        action: "user.deleted",
        summary: `Deleted user ${user.name} from the sign-in provider`,
        entityType: "users",
        entityId: user._id,
        actorName: "System",
        changes: { before: { name: user.name, email: user.email } },
      });
      await ctx.db.delete(user._id);
    } else {
      console.warn(
        `Can't delete user, there is none for Clerk user ID: ${clerkUserId}`,
      );
    }
  },
});

export const handleSessionCreated = internalMutation({
  args: {
    clerkUserId: v.string(),
    attempt: v.optional(v.number()),
  },
  async handler(ctx, { clerkUserId, attempt }) {
    const user = await userByExternalId(ctx, clerkUserId);
    const retryAttempt = attempt ?? 0;

    if (user !== null) {
      await patchLastLoginAtIfActive(ctx, user, Date.now());
      return;
    }

    if (retryAttempt < 3) {
      await ctx.scheduler.runAfter(
        2000 * (retryAttempt + 1),
        internal.users.handleSessionCreated,
        { clerkUserId, attempt: retryAttempt + 1 },
      );
      return;
    }

    console.warn(
      `Can't update lastLoginAt after retries for Clerk user ID: ${clerkUserId}`,
    );
  },
});

export async function getCurrentUserOrThrow(ctx: QueryCtx) {
  const userRecord = await getCurrentUser(ctx);
  if (!userRecord) throw new Error("Can't get current user");
  return userRecord;
}

export async function getCurrentUser(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) {
    return null;
  }
  return await userByExternalId(ctx, identity.subject);
}

/** Name shown in the profile header. Staff first and last name win. Usernames and emails never qualify. */
export const getMyDisplayName = query({
  access: { public: true, reason: "Handler does not call a permission helper." },
  args: {},
  returns: v.union(v.null(), v.object({ name: v.string() })),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    const user = await getCurrentUser(ctx);
    if (!user) return null;

    const staff = await ctx.db
      .query("staffs")
      .withIndex("by_userId", (q) => q.eq("userId", user._id))
      .first();
    const staffName = staff ? `${staff.firstName} ${staff.lastName}` : "";
    return {
      name: pickPersonName([staffName, user.name], {
        emails: [user.email, identity?.email],
        usernames: [identity?.nickname],
      }),
    };
  },
});

export const getUserByExternalId = query({
  access: { authenticated: true },
  args: { externalId: v.string() },
  handler: async (ctx, args) => {
    const authContext = ctx.caller;

    try {
      const user = await userByExternalId(ctx, args.externalId);

      if (!user) {
        return { success: false, data: null, message: "User not found" };
      }

      if (user._id !== authContext.user._id) {
        const memberships = await ctx.db
          .query("userRoles")
          .withIndex("by_userId", (q) => q.eq("userId", user._id))
          .collect();
        const canRead = memberships.some(
          (membership) =>
            authContext.propertyIds.includes(membership.propertyId) &&
            hasGranularPermission(
              scopeAuthContextToProperty(authContext, membership.propertyId),
              "users.read",
            ),
        );
        if (!canRead) {
          return { success: false, data: null, message: "User not found" };
        }
      }

      return { success: true, data: user };
    } catch (error) {
      console.log(`Failed to fetch user by external ID: ${error}`);
      return { success: false, data: null, message: "Failed to fetch user" };
    }
  },
});

async function authorizeNewInvite(
  ctx: QueryCtx | MutationCtx,
  args: { email: string; roleId: Id<"roles">; propertyId: Id<"properties"> },
): Promise<
  | { success: false; message: string }
  | { success: true; authContext: Awaited<ReturnType<typeof requirePermission>>; email: string; role: Doc<"roles"> }
> {
  let authContext: Awaited<ReturnType<typeof requirePermission>>;
  try {
    authContext = await requirePermission(ctx, "users.create", args.propertyId);
  } catch {
    return { success: false, message: "Unauthorized" };
  }

  const role = await ctx.db.get(args.roleId);
  if (!role) {
    return { success: false, message: "Role does not exist" };
  }

  const roleProperty = await rolePropertyError(ctx, role, args.propertyId);
  if (roleProperty) {
    return { success: false, message: roleProperty };
  }

  const adminGuard = await assertAdministratorAssignmentChange(ctx, authContext, {
    propertyId: args.propertyId,
    existingRoleName: null,
    newRoleName: role.name,
  });
  if (adminGuard.ok === false) {
    return { success: false, message: adminGuard.message };
  }

  const email = normalizeInviteEmail(args.email);
  const existingInvites = await ctx.db
    .query("pendingInvites")
    .withIndex("by_email", (q) => q.eq("email", email))
    .collect();
  if (existingInvites.some((invite) => invite.status === "pending")) {
    return { success: false, message: "Pending invite already exists for this email" };
  }

  return { success: true, authContext, email, role };
}

export const assertCanCreateInvite = query({
  access: { public: true, reason: "Authorization stays in authorizeNewInvite, which returns its own result." },
  args: {
    email: v.string(),
    roleId: v.id("roles"),
    propertyId: v.id("properties"),
  },
  handler: async (ctx, args) => {
    const gate = await authorizeNewInvite(ctx, args);
    if (gate.success === false) {
      return { success: false as const, message: gate.message };
    }
    return { success: true as const };
  },
});

// Pending invite management mutations
export const createPendingInvite = mutation({
  access: { public: true, reason: "Authorization stays in authorizeNewInvite, which returns its own result." },
  args: {
    email: v.string(),
    roleId: v.id("roles"),
    propertyId: v.id("properties"),
    clerkInvitationId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const gate = await authorizeNewInvite(ctx, args);
    if (gate.success === false) {
      return { success: false as const, message: gate.message };
    }
    const roleProperty = await rememberRoleHome(ctx, gate.role, args.propertyId);
    if (roleProperty) {
      return { success: false as const, message: roleProperty };
    }
    const { authContext, email } = gate;

    const existingInvites = await ctx.db
      .query("pendingInvites")
      .withIndex("by_email", (q) => q.eq("email", email))
      .collect();
    const existingReusable = existingInvites.find(
      (invite) => invite.status === "expired" || invite.status === "revoked",
    );

    const expiresAt = Date.now() + (7 * 24 * 60 * 60 * 1000);

    try {
      if (existingReusable) {
        await ctx.db.patch(existingReusable._id, {
          email,
          roleId: args.roleId,
          propertyId: args.propertyId,
          clerkInvitationId: args.clerkInvitationId,
          status: "pending",
          expiresAt,
          createdAt: Date.now(),
        });
        await recordAudit(ctx, {
          propertyId: args.propertyId,
          category: "user_admin",
          action: "user.invited",
          summary: `Invited ${email}`,
          entityType: "pendingInvites",
          entityId: existingReusable._id,
          actorUserId: authContext.user._id,
          changes: { after: { email, roleId: args.roleId, status: "pending" } },
        });
        return { success: true, inviteId: existingReusable._id, message: "Invitation re-created successfully" };
      }

      const inviteId = await ctx.db.insert("pendingInvites", {
        email,
        roleId: args.roleId,
        propertyId: args.propertyId,
        invitedBy: authContext.user._id,
        clerkInvitationId: args.clerkInvitationId,
        status: "pending",
        createdAt: Date.now(),
        expiresAt,
      });

      await recordAudit(ctx, {
        propertyId: args.propertyId,
        category: "user_admin",
        action: "user.invited",
        summary: `Invited ${email}`,
        entityType: "pendingInvites",
        entityId: inviteId,
        actorUserId: authContext.user._id,
        changes: { after: { email, roleId: args.roleId, status: "pending" } },
      });

      return { success: true, inviteId, message: "Pending invite created successfully" };
    } catch (error) {
      console.log(`Failed to create pending invite: ${error}`);
      return { success: false, message: "Failed to create pending invite" };
    }
  },
});

export const getPendingInvites = query({
  access: { permission: "users.read" },
  args: { propertyId: v.optional(v.id("properties")) },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    if (args.propertyId) {
      if (!auth.propertyIds.includes(args.propertyId)) {
        return { success: false, data: [], message: "Unauthorized: no access to this property" };
      }
      if (!hasGranularPermission(scopeAuthContextToProperty(auth, args.propertyId), "users.read")) {
        return { success: false, data: [], message: "Unauthorized" };
      }
    }

    try {
      const propertyIds = args.propertyId
        ? [args.propertyId]
        : auth.propertyIds.filter((id) =>
            hasGranularPermission(scopeAuthContextToProperty(auth, id), "users.read"),
          );
      const invites: Doc<"pendingInvites">[] = [];
      for (const propertyId of propertyIds) {
        const page = await ctx.db
          .query("pendingInvites")
          .withIndex("by_propertyId", (q) => q.eq("propertyId", propertyId))
          .take(500);
        invites.push(...page);
      }

      const enrichedInvites = await Promise.all(
        invites.map(async (invite) => {
          const role = await ctx.db.get(invite.roleId);
          const inviter = await ctx.db.get(invite.invitedBy);
          return {
            ...invite,
            roleName: role?.name || "Unknown",
            inviterName: inviter?.name || "Unknown",
          };
        })
      );

      return { success: true, data: enrichedInvites };
    } catch (error) {
      console.error("Failed to fetch pending invites:", error);
      return { success: false, data: [], message: "Failed to fetch pending invites" };
    }
  },
});

export const getPendingInvite = query({
  access: { authenticated: true },
  args: { inviteId: v.id("pendingInvites") },
  handler: async (ctx, args) => {

    try {
      const invite = await ctx.db.get(args.inviteId);
      if (!invite) {
        return { success: false, data: null, message: "Invite not found" };
      }

      await requirePermission(ctx, "users.read", invite.propertyId);

      const role = await ctx.db.get(invite.roleId);
      const inviter = await ctx.db.get(invite.invitedBy);

      return {
        success: true,
        data: {
          ...invite,
          roleName: role?.name || "Unknown",
          inviterName: inviter?.name || "Unknown",
        },
      };
    } catch (error) {
      console.error("Failed to fetch pending invite:", error);
      return { success: false, data: null, message: "Failed to fetch pending invite" };
    }
  },
});

export const updateInviteStatus = mutation({
  access: { authenticated: true },
  args: {
    inviteId: v.id("pendingInvites"),
    status: inviteStatusValidator,
    clerkInvitationId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const invite = await ctx.db.get(args.inviteId);
    if (!invite) {
      return { success: false, message: "Invite not found" };
    }

    await requirePermission(ctx, "users.update", invite.propertyId);

    try {
      const patch: {
        status: typeof args.status;
        clerkInvitationId?: string;
      } = { status: args.status };
      if (args.clerkInvitationId !== undefined) {
        patch.clerkInvitationId = args.clerkInvitationId;
      }
      await ctx.db.patch(args.inviteId, patch);
      await recordAudit(ctx, {
        propertyId: invite.propertyId,
        category: "user_admin",
        action: "user.invite_updated",
        summary: `Invite for ${invite.email} marked ${args.status}`,
        entityType: "pendingInvites",
        entityId: invite._id,
        changes: { before: { status: invite.status }, after: { status: args.status } },
      });
      return { success: true, message: "Invite status updated successfully" };
    } catch (error) {
      console.log(`Failed to update invite status: ${error}`);
      return { success: false, message: "Failed to update invite status" };
    }
  },
});

export const fulfillPendingInvite = internalMutation({
  args: { email: v.string(), userId: v.id("users") },
  handler: async (ctx, args) => {
    return await fulfillPendingInviteForUser(ctx, args);
  },
});

export const expirePendingInvites = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const pendingInvites = await ctx.db
      .query("pendingInvites")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();

    let expiredCount = 0;
    for (const invite of pendingInvites) {
      if (invite.expiresAt && invite.expiresAt < now) {
        await ctx.db.patch(invite._id, { status: "expired" });
        expiredCount++;
      }
    }

    return { success: true, expiredCount, message: `Expired ${expiredCount} invitations` };
  },
});

export const reinviteUser = mutation({
  access: { authenticated: true },
  args: {
    inviteId: v.id("pendingInvites"),
  },
  handler: async (ctx, args) => {
    const existingInvite = await ctx.db.get(args.inviteId);
    if (!existingInvite) {
      return { success: false, message: "Invite not found" };
    }

    await requirePermission(ctx, "users.create", existingInvite.propertyId);

    if (existingInvite.status === "pending") {
      return { success: false, message: "This invitation is still pending. No need to re-invite." };
    }

    if (existingInvite.status === "accepted") {
      return { success: false, message: "This invitation has already been accepted." };
    }

    const role = await ctx.db.get(existingInvite.roleId);
    if (!role) {
      return { success: false, message: "This invitation's role no longer exists." };
    }

    try {
      const newExpiresAt = Date.now() + (7 * 24 * 60 * 60 * 1000);

      await ctx.db.patch(args.inviteId, {
        status: "pending",
        expiresAt: newExpiresAt,
        createdAt: Date.now(),
        clerkInvitationId: undefined,
      });

      await recordAudit(ctx, {
        propertyId: existingInvite.propertyId,
        category: "user_admin",
        action: "user.reinvited",
        summary: `Re-invited ${existingInvite.email}`,
        entityType: "pendingInvites",
        entityId: existingInvite._id,
        changes: {
          before: { status: existingInvite.status },
          after: { status: "pending" },
        },
      });

      return {
        success: true,
        inviteId: args.inviteId,
        email: existingInvite.email,
        roleId: existingInvite.roleId,
        propertyId: existingInvite.propertyId,
        previousStatus: existingInvite.status,
        previousClerkInvitationId: existingInvite.clerkInvitationId,
        message: "Invitation ready for re-sending",
      };
    } catch (error) {
      console.log(`Failed to re-invite user: ${error}`);
      return { success: false, message: "Failed to re-invite user" };
    }
  },
});

export const updateInviteClerkId = mutation({
  access: { authenticated: true },
  args: {
    inviteId: v.id("pendingInvites"),
    clerkInvitationId: v.string(),
  },
  handler: async (ctx, args) => {
    const invite = await ctx.db.get(args.inviteId);
    if (!invite) {
      return { success: false, message: "Invite not found" };
    }

    await requirePermission(ctx, "users.update", invite.propertyId);

    try {
      await ctx.db.patch(args.inviteId, {
        clerkInvitationId: args.clerkInvitationId,
      });

      return { success: true, message: "Clerk invitation ID updated successfully" };
    } catch (error) {
      console.log(`Failed to update Clerk invitation ID: ${error}`);
      return { success: false, message: "Failed to update Clerk invitation ID" };
    }
  },
});
