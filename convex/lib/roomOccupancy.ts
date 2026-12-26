import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx, QueryCtx } from "../_generated/server";

type DbCtx = QueryCtx | MutationCtx;

const ROOM_STAY_CAP = 500;

export async function staysForRoom(ctx: DbCtx, roomId: Id<"rooms">) {
  return await ctx.db
    .query("reservations")
    .withIndex("by_roomId", (q) => q.eq("roomId", roomId))
    .take(ROOM_STAY_CAP);
}

export async function checkedInStaysForRoom(ctx: DbCtx, roomId: Id<"rooms">) {
  const stays = await staysForRoom(ctx, roomId);
  return stays.filter((row) => row.status === "checked-in");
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
  const stays = await staysForRoom(ctx, roomId);
  const inHouse = stays.find((row) => row.status === "checked-in");
  if (inHouse) return inHouse._id;
  if (taskType === "stayover") return undefined;
  const departed = stays
    .filter((row) => row.status === "checked-out")
    .sort((a, b) => (b.checkedOutAt ?? b.checkOutDate) - (a.checkedOutAt ?? a.checkOutDate));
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
