import { convexTest } from "convex-test";
import { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { ensureAllSystemRoles } from "./lib/systemRoles";
import schema from "./schema";
import { modules } from "./test.setup.test";

export const RECEPTIONIST_SUBJECT = "user_receptionist";
export const ADMIN_SUBJECT = "user_admin";
export const WAITER_SUBJECT = "user_waiter";
export const OTHER_PROPERTY_SUBJECT = "user_other_receptionist";

export type TestBackend = ReturnType<typeof convexTest>;

export function createTestBackend() {
  return convexTest(schema, modules);
}

export function utcMidnightDaysFromNow(days: number): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days);
}

export function todayUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

type SeededUser = {
  userId: Id<"users">;
  staffId: Id<"staffs">;
  subject: string;
};

export type HotelSeed = {
  propertyId: Id<"properties">;
  otherPropertyId: Id<"properties">;
  roomTypeId: Id<"roomTypes">;
  roomId: Id<"rooms">;
  secondRoomId: Id<"rooms">;
  receptionist: SeededUser;
  admin: SeededUser;
  waiter: SeededUser;
  otherReceptionist: SeededUser;
};

async function insertUser(
  ctx: MutationCtx,
  args: { subject: string; name: string; email: string },
) {
  const now = Date.now();
  return await ctx.db.insert("users", {
    externalId: args.subject,
    email: args.email,
    name: args.name,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    searchName: `${args.name} ${args.email}`,
  });
}

async function insertStaff(
  ctx: MutationCtx,
  args: {
    propertyId: Id<"properties">;
    userId: Id<"users">;
    firstName: string;
    lastName: string;
    role: string;
    department: string;
  },
) {
  return await ctx.db.insert("staffs", {
    firstName: args.firstName,
    lastName: args.lastName,
    phone: "08000000000",
    DoB: "1990-01-01",
    stateOfOrigin: "Lagos",
    LGA: "Ikeja",
    address: "1 Hotel Road",
    salary: 100000,
    employmentStatus: "employed",
    dateRecruited: "2024-01-01",
    role: args.role,
    email: `${args.firstName.toLowerCase()}@example.com`,
    propertyId: args.propertyId,
    userId: args.userId,
    department: args.department,
    searchName: `${args.firstName} ${args.lastName}`,
  });
}

export async function seedHotel(t: TestBackend): Promise<HotelSeed> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const propertyId = await ctx.db.insert("properties", {
      name: "Harbour Hotel",
      timezone: "UTC",
      currency: "NGN",
      isActive: true,
    });
    const otherPropertyId = await ctx.db.insert("properties", {
      name: "Garden Hotel",
      timezone: "UTC",
      currency: "NGN",
      isActive: true,
    });

    const roles = await ensureAllSystemRoles(ctx);
    const roleId = (name: string) => {
      const match = roles.find((role) => role.name === name);
      if (!match) throw new Error(`Missing system role ${name}`);
      return match.roleId;
    };

    const receptionistUserId = await insertUser(ctx, {
      subject: RECEPTIONIST_SUBJECT,
      name: "Ada Desk",
      email: "ada@example.com",
    });
    const adminUserId = await insertUser(ctx, {
      subject: ADMIN_SUBJECT,
      name: "Bola Admin",
      email: "bola@example.com",
    });
    const waiterUserId = await insertUser(ctx, {
      subject: WAITER_SUBJECT,
      name: "Chidi Waiter",
      email: "chidi@example.com",
    });
    const otherUserId = await insertUser(ctx, {
      subject: OTHER_PROPERTY_SUBJECT,
      name: "Dayo Desk",
      email: "dayo@example.com",
    });

    const receptionistStaffId = await insertStaff(ctx, {
      propertyId,
      userId: receptionistUserId,
      firstName: "Ada",
      lastName: "Desk",
      role: "Receptionist",
      department: "front-office",
    });
    const adminStaffId = await insertStaff(ctx, {
      propertyId,
      userId: adminUserId,
      firstName: "Bola",
      lastName: "Admin",
      role: "Administrator",
      department: "admin",
    });
    const waiterStaffId = await insertStaff(ctx, {
      propertyId,
      userId: waiterUserId,
      firstName: "Chidi",
      lastName: "Waiter",
      role: "Waiter",
      department: "fnb",
    });
    const otherStaffId = await insertStaff(ctx, {
      propertyId: otherPropertyId,
      userId: otherUserId,
      firstName: "Dayo",
      lastName: "Desk",
      role: "Receptionist",
      department: "front-office",
    });

    const assign = async (
      userId: Id<"users">,
      roleName: string,
      assignedPropertyId: Id<"properties">,
    ) => {
      await ctx.db.insert("userRoles", {
        userId,
        roleId: roleId(roleName),
        propertyId: assignedPropertyId,
        assignedAt: now,
        assignedBy: adminUserId,
      });
    };

    await assign(receptionistUserId, "Receptionist", propertyId);
    await assign(adminUserId, "Administrator", propertyId);
    await assign(waiterUserId, "Waiter", propertyId);
    await assign(otherUserId, "Receptionist", otherPropertyId);

    const roomTypeId = await ctx.db.insert("roomTypes", {
      propertyId,
      name: "Standard",
      maxOccupancy: 2,
      baseRate: 25000,
      amenities: ["wifi"],
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    const roomId = await ctx.db.insert("rooms", {
      propertyId,
      roomTypeId,
      roomNumber: "101",
      floor: 1,
      status: "available",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    const secondRoomId = await ctx.db.insert("rooms", {
      propertyId,
      roomTypeId,
      roomNumber: "102",
      floor: 1,
      status: "available",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    return {
      propertyId,
      otherPropertyId,
      roomTypeId,
      roomId,
      secondRoomId,
      receptionist: {
        userId: receptionistUserId,
        staffId: receptionistStaffId,
        subject: RECEPTIONIST_SUBJECT,
      },
      admin: { userId: adminUserId, staffId: adminStaffId, subject: ADMIN_SUBJECT },
      waiter: { userId: waiterUserId, staffId: waiterStaffId, subject: WAITER_SUBJECT },
      otherReceptionist: {
        userId: otherUserId,
        staffId: otherStaffId,
        subject: OTHER_PROPERTY_SUBJECT,
      },
    };
  });
}

export async function openFrontOfficeShift(
  t: TestBackend,
  seed: HotelSeed,
  who: SeededUser = seed.receptionist,
) {
  const shiftDate = todayUtcDateKey();
  return await t.run(async (ctx) => {
    return await ctx.db.insert("shifts", {
      propertyId: seed.propertyId,
      employeeId: who.staffId,
      userId: who.userId,
      department: "front-office",
      shiftDate,
      startTime: "08:00",
      isFinalized: false,
    });
  });
}

export function asUser(t: TestBackend, subject: string) {
  return t.withIdentity({ subject, name: subject });
}
