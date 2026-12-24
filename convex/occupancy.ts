
import { v } from 'convex/values';
import { requirePermission, tryRequirePermission } from './lib/rbac';
import { localDayBounds, propertyTimeZone } from './lib/billingPeriods';
import { addDateKey, isShortStay, rangesOverlap, stayCalendarKey } from './lib/stays';
import { countAvailableRoomNights, eachLodgingPosting, occupancyWindowEnd, shortenOvernightToDeparture } from './lib/lodgingRevenue';
import { housekeepingSaleGate } from './lib/taskAssignment';
import { query } from './lib/functions';

const BLOCKING_STATUSES = new Set(['pending', 'confirmed', 'checked-in']);
const SOLD_STATUSES = new Set(['confirmed', 'checked-in', 'checked-out']);
const OPEN_HK = new Set(['pending', 'in-progress']);
const OPEN_MAINTENANCE = new Set(['pending', 'in-progress']);

function pad2(value: number): string {
  return value.toString().padStart(2, '0');
}

function dateKey(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function nightBounds(year: number, month: number, day: number) {
  const start = Date.UTC(year, month - 1, day);
  const end = Date.UTC(year, month - 1, day + 1);
  return { start, end };
}

function coversOvernightNight(checkInDate: number, checkOutDate: number, dateKey: string, timeZone: string) {
  const arrival = stayCalendarKey(checkInDate, timeZone);
  const departure = stayCalendarKey(checkOutDate, timeZone);
  return dateKey >= arrival && dateKey < departure;
}

function recognizedCheckOut(
  stay: {
    status: string;
    stayKind?: string;
    checkInDate: number;
    checkOutDate: number;
    checkedOutAt?: number;
    rate: number;
    totalAmount: number;
  },
  timeZone: string,
) {
  if (stay.status !== 'checked-out' || stay.checkedOutAt == null || isShortStay(stay)) {
    return stay.checkOutDate;
  }
  return shortenOvernightToDeparture({
    checkInDate: stay.checkInDate,
    checkOutDate: stay.checkOutDate,
    checkedOutAt: stay.checkedOutAt,
    rate: stay.rate,
    totalAmount: stay.totalAmount,
    timeZone,
  }).checkOutDate;
}

function dateKeyFromTimestamp(timestamp: number, timeZone: string): string {
  return localDayBounds(timestamp, timeZone).dateKey;
}

export const getOccupancyCalendar = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {
    propertyId: v.id('properties'),
    year: v.optional(v.number()),
    month: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePermission(ctx, 'reservations.read', args.propertyId);

    const property = await ctx.db.get(args.propertyId);
    const timeZone = propertyTimeZone(property);
    const today = localDayBounds(Date.now(), timeZone);
    const todayKey = today.dateKey;
    const year = args.year ?? Number(todayKey.slice(0, 4));
    const month = args.month ?? Number(todayKey.slice(5, 7));

    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return { success: false as const, message: 'Invalid year', data: null };
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      return { success: false as const, message: 'Invalid month', data: null };
    }
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthStart = Date.UTC(year, month - 1, 1);
    const monthEnd = Date.UTC(year, month, 1);

    const days = Array.from({ length: daysInMonth }, (_, index) => {
      const day = index + 1;
      const { start, end } = nightBounds(year, month, day);
      const key = dateKey(year, month, day);
      return {
        dateKey: key,
        day,
        weekday: new Date(start).getUTCDay(),
        isToday: key === todayKey,
        start,
        end,
      };
    });

    const rooms = await ctx.db
      .query('rooms')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();

    const roomTypeIds = [...new Set(rooms.map((room) => room.roomTypeId))];
    const roomTypes = await Promise.all(roomTypeIds.map((id) => ctx.db.get(id)));
    const roomTypeById = new Map(roomTypes.filter(Boolean).map((row) => [row!._id, row!]));

    const reservations = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();

    const overlapping = reservations.filter((row) => {
      if (!BLOCKING_STATUSES.has(row.status) && !SOLD_STATUSES.has(row.status)) {
        return false;
      }
      return row.checkInDate < monthEnd && row.checkOutDate > monthStart;
    });

    const guestIds = [...new Set(overlapping.map((row) => row.guestId))];
    const guests = await Promise.all(guestIds.map((id) => ctx.db.get(id)));
    const guestById = new Map(guests.filter(Boolean).map((row) => [row!._id, row!]));

    const canHousekeeping = await tryRequirePermission(ctx, 'housekeeping.task.read', args.propertyId);
    const openHousekeeping = canHousekeeping
      ? (
          await Promise.all(
            (['pending', 'in-progress'] as const).map((status) =>
              ctx.db
                .query('housekeepingTasks')
                .withIndex('by_propertyId_status', (q) =>
                  q.eq('propertyId', args.propertyId).eq('status', status),
                )
                .collect(),
            ),
          )
        ).flat()
      : [];

    const hkByRoom = new Map<string, Array<{ taskType: string; dateKey: string }>>();
    for (const task of openHousekeeping) {
      if (!OPEN_HK.has(task.status)) continue;
      const key =
        task.taskType === 'stayover'
          ? dateKeyFromTimestamp(task.scheduledAt ?? task.createdAt, timeZone)
          : todayKey;
      const list = hkByRoom.get(task.roomId) ?? [];
      list.push({ taskType: task.taskType, dateKey: key });
      hkByRoom.set(task.roomId, list);
    }

    const canMaintenance = await tryRequirePermission(ctx, 'maintenance.order.read', args.propertyId);
    const openMaintenance = canMaintenance
      ? (
          await Promise.all(
            (['pending', 'in-progress'] as const).map((status) =>
              ctx.db
                .query('maintenanceOrders')
                .withIndex('by_propertyId_status', (q) =>
                  q.eq('propertyId', args.propertyId).eq('status', status),
                )
                .collect(),
            ),
          )
        ).flat()
      : [];

    const maintenanceDaysByRoom = new Map<string, Set<string>>();
    for (const order of openMaintenance) {
      if (!order.roomId || !OPEN_MAINTENANCE.has(order.status)) continue;
      const stamp = order.scheduledDate ?? order.dueAt;
      const key = dateKeyFromTimestamp(stamp, timeZone);
      const set = maintenanceDaysByRoom.get(order.roomId) ?? new Set<string>();
      set.add(key);
      maintenanceDaysByRoom.set(order.roomId, set);
    }

    const staysByRoom = new Map<string, typeof overlapping>();
    for (const stay of overlapping) {
      const list = staysByRoom.get(stay.roomId) ?? [];
      list.push(stay);
      staysByRoom.set(stay.roomId, list);
    }

    const monthStartKey = dateKey(year, month, 1);
    const monthEndKey = month === 12 ? dateKey(year + 1, 1, 1) : dateKey(year, month + 1, 1);
    const occupancyEndKey = occupancyWindowEnd(monthStartKey, monthEndKey, todayKey);
    let soldNights = 0;
    for (const reservation of reservations) {
      eachLodgingPosting(reservation, timeZone, todayKey, monthStartKey, occupancyEndKey, (_key, _amount, kind) => {
        if (kind === 'earned-room') soldNights += 1;
      });
    }
    const availableNights = countAvailableRoomNights(rooms, monthStartKey, occupancyEndKey, todayKey);
    let occupiedToday = 0;
    let notReadyToday = 0;

    const roomRows = rooms
      .slice()
      .sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true }))
      .map((room) => {
        const roomType = roomTypeById.get(room.roomTypeId) ?? null;
        const stays = staysByRoom.get(room._id) ?? [];
        const hk = hkByRoom.get(room._id) ?? [];
        const maintenanceDays = maintenanceDaysByRoom.get(room._id);
        const structurallyBlocked = room.status === 'out-of-order' || room.status === 'maintenance';
        const gate = housekeepingSaleGate(room.status, hk);
        const hasOpenCheckout = gate.hasOpenCheckout;

        const cells = days.map((day) => {
          const stay = stays.find((row) =>
            !isShortStay(row) && coversOvernightNight(row.checkInDate, recognizedCheckOut(row, timeZone), day.dateKey, timeZone),
          );
          const dayUse = stays.filter((row) =>
            isShortStay(row) && rangesOverlap(row.checkInDate, row.checkOutDate, day.start, day.end),
          );
          const guest = stay ? guestById.get(stay.guestId) : null;
          const shortGuest = dayUse[0] ? guestById.get(dayUse[0].guestId) : null;
          const guestName = guest
            ? `${guest.firstName} ${guest.lastName}`.trim()
            : dayUse.length > 1
              ? `${dayUse.length} short stays`
              : shortGuest
                ? `${shortGuest.firstName} ${shortGuest.lastName}`.trim()
                : null;
          const hkOnDay = hk.find((task) => task.dateKey === day.dateKey);
          const blockedByOrder = maintenanceDays?.has(day.dateKey) ?? false;

          let kind: 'occupied' | 'confirmed' | 'pending' | 'blocked' | 'short' | 'vacant' = 'vacant';
          if (stay?.status === 'checked-in') kind = 'occupied';
          else if (stay?.status === 'confirmed' || stay?.status === 'checked-out') kind = 'confirmed';
          else if (stay?.status === 'pending') kind = 'pending';
          else if (dayUse.length > 0) kind = 'short';
          else if (structurallyBlocked || blockedByOrder) kind = 'blocked';

          if (day.isToday && (kind === 'occupied' || dayUse.some((row) => row.status === 'checked-in'))) {
            occupiedToday += 1;
          }
          if (day.isToday && !gate.isReady) notReadyToday += 1;

          return {
            dateKey: day.dateKey,
            kind,
            reservationId: stay?._id ?? dayUse[0]?._id ?? null,
            confirmationNumber: stay?.confirmationNumber ?? dayUse[0]?.confirmationNumber ?? null,
            guestName,
            status: stay?.status ?? (dayUse[0] ? 'short' : null),
            housekeeping: hkOnDay?.taskType ?? (hasOpenCheckout && day.isToday ? 'checkout' : null),
          };
        });

        return {
          _id: room._id,
          roomNumber: room.roomNumber,
          floor: room.floor,
          status: room.status,
          isActive: room.isActive,
          isReady: gate.isReady,
          housekeepingPhase: gate.housekeepingPhase,
          roomType: roomType
            ? { _id: roomType._id, name: roomType.name }
            : null,
          cells,
        };
      });

    return {
      success: true as const,
      data: {
        timeZone,
        year,
        month,
        todayKey,
        days: days.map(({ dateKey: key, day, weekday, isToday }) => ({
          dateKey: key,
          day,
          weekday,
          isToday,
        })),
        rooms: roomRows,
        summary: {
          soldNights,
          availableNights,
          occupancyRate: availableNights === 0 ? 0 : (soldNights / availableNights) * 100,
          occupiedToday,
          notReadyToday,
          throughDateKey: addDateKey(occupancyEndKey, -1),
          capped: occupancyEndKey !== monthEndKey,
        },
      },
    };
  },
});
