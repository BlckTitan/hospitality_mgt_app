import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx, QueryCtx } from "../_generated/server";

type DbCtx = QueryCtx | MutationCtx;

const ROOM_STAY_CAP = 500;
const BLOCKING_STATUSES = ["pending", "confirmed", "checked-in"] as const;

export async function staysForRoomStatus(
  ctx: DbCtx,
  roomId: Id<"rooms">,
  status: "pending" | "confirmed" | "checked-in" | "checked-out" | "cancelled",
) {
  return await ctx.db
    .query("reservations")
    .withIndex("by_roomId_and_status", (q) => q.eq("roomId", roomId).eq("status", status))
    .order("desc")
    .take(ROOM_STAY_CAP);
}

/** Pending, confirmed, and checked-in stays. A checked-in guest is not crowded out by old history. */
export async function blockingStaysForRoom(ctx: DbCtx, roomId: Id<"rooms">) {
  const pages = await Promise.all(
    BLOCKING_STATUSES.map((status) => staysForRoomStatus(ctx, roomId, status)),
  );
  return pages.flat();
}

export async function checkedInStaysForRoom(ctx: DbCtx, roomId: Id<"rooms">) {
  return await staysForRoomStatus(ctx, roomId, "checked-in");
}

export async function roomOccupiedByStay(ctx: DbCtx, roomId: Id<"rooms">) {
  const stays = await checkedInStaysForRoom(ctx, roomId);
  return stays.length > 0;
}

/** Occupied means a guest is checked in. Out-of-order and maintenance stay as set. */
export async function syncRoomOccupancy(ctx: MutationCtx, roomId: Id<"rooms">) {
  const room = await ctx.db.get(roomId);
  if (!room) return;
  if (room.status === "out-of-order" || room.status === "maintenance") return;

  const occupied = await roomOccupiedByStay(ctx, roomId);
  const next = occupied ? "occupied" : "available";
  if (room.status !== next) {
    await ctx.db.patch(roomId, { status: next, updatedAt: Date.now() });
  }
}

export async function reservationIdForHousekeeping(
  ctx: DbCtx,
  roomId: Id<"rooms">,
  taskType: string,
  explicit?: Id<"reservations">,
) {
  if (explicit) return explicit;
  const inHouse = await checkedInStaysForRoom(ctx, roomId);
  if (inHouse[0]) return inHouse[0]._id;
  if (taskType === "stayover") return undefined;
  const departed = await staysForRoomStatus(ctx, roomId, "checked-out");
  departed.sort((a, b) => (b.checkedOutAt ?? b.checkOutDate) - (a.checkedOutAt ?? a.checkOutDate));
  return departed[0]?._id;
}

export async function checkedInByRoomForProperty(ctx: DbCtx, propertyId: Id<"properties">) {
  const rows = await ctx.db
    .query("reservations")
    .withIndex("by_propertyId_status", (q) =>
      q.eq("propertyId", propertyId).eq("status", "checked-in"),
    )
    .take(2000);
  const byRoom = new Map<string, Doc<"reservations">>();
  for (const row of rows) {
    if (!byRoom.has(row.roomId)) byRoom.set(row.roomId, row);
  }
  return byRoom;
}
