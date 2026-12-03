import { query } from './_generated/server';
import { v } from 'convex/values';
import { requirePermission, tryRequirePermission } from './lib/rbac';
import { localDayBounds, propertyTimeZone } from './lib/billingPeriods';
import { shiftDateKey } from './lib/barStock';
import { isOpenStatus, MODULE_PERMS } from './lib/taskAssignment';
import { EXPENSE_CATEGORIES } from './lib/postCashOutflow';
import { isSystemExpenseCategory } from './lib/expenseCategoryCatalog';
import { sumPosGuestRevenue } from './posOrders';
import { sumRestaurantGuestRevenue } from './restaurantOrders';
import { eachOvernightNightKey, isShortStay, overnightNightCount } from './lib/stays';

const DAY_MS = 86_400_000;
const COUNTED_RESERVATION_STATUSES = new Set(['confirmed', 'checked-in', 'checked-out']);

function periodNights(start: number, end: number): number {
  return Math.max(0, Math.round((end - start) / DAY_MS));
}

export const getRoomsSnapshot = query({
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const canRooms = await tryRequirePermission(ctx, 'rooms.read', args.propertyId);
    const canReservations = await tryRequirePermission(ctx, 'reservations.read', args.propertyId);
    if (!canRooms && !canReservations) {
      throw new Error('Unauthorized');
    }

    const property = await ctx.db.get(args.propertyId);
    const now = Date.now();
    const day = localDayBounds(now, propertyTimeZone(property));

    const roomCounts = {
      available: 0,
      occupied: 0,
      outOfOrder: 0,
      maintenance: 0,
      total: 0,
    };

    if (canRooms) {
      const rooms = await ctx.db
        .query('rooms')
        .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
        .collect();
      for (const room of rooms) {
        if (!room.isActive) continue;
        roomCounts.total += 1;
        if (room.status === 'available') roomCounts.available += 1;
        else if (room.status === 'occupied') roomCounts.occupied += 1;
        else if (room.status === 'out-of-order') roomCounts.outOfOrder += 1;
        else if (room.status === 'maintenance') roomCounts.maintenance += 1;
      }
    }

    const arrivals: Array<{
      _id: string;
      confirmationNumber: string;
      guestLastName: string;
      roomNumber: string;
      at: number;
    }> = [];
    const departures: Array<{
      _id: string;
      confirmationNumber: string;
      guestLastName: string;
      roomNumber: string;
      at: number;
    }> = [];
    let inHouse = 0;

    if (canReservations) {
      const arriving = await ctx.db
        .query('reservations')
        .withIndex('by_propertyId_checkInDate', (q) =>
          q.eq('propertyId', args.propertyId).gte('checkInDate', day.start).lte('checkInDate', day.end),
        )
        .collect();
      const departing = await ctx.db
        .query('reservations')
        .withIndex('by_propertyId_checkOutDate', (q) =>
          q.eq('propertyId', args.propertyId).gte('checkOutDate', day.start).lte('checkOutDate', day.end),
        )
        .collect();
      const checkedIn = await ctx.db
        .query('reservations')
        .withIndex('by_propertyId_status', (q) =>
          q.eq('propertyId', args.propertyId).eq('status', 'checked-in'),
        )
        .collect();

      inHouse = checkedIn.length;

      const decorate = async (
        reservation: (typeof arriving)[number],
        at: number,
      ) => {
        const guest = await ctx.db.get(reservation.guestId);
        const room = await ctx.db.get(reservation.roomId);
        return {
          _id: reservation._id,
          confirmationNumber: reservation.confirmationNumber,
          guestLastName: guest?.lastName ?? 'Guest',
          roomNumber: room?.roomNumber ?? '—',
          at,
        };
      };

      const arrivalCandidates = arriving
        .filter((row) => row.status === 'pending' || row.status === 'confirmed' || row.status === 'checked-in')
        .sort((a, b) => a.checkInDate - b.checkInDate);
      const departureCandidates = departing
        .filter((row) => row.status === 'confirmed' || row.status === 'checked-in' || row.status === 'checked-out')
        .sort((a, b) => a.checkOutDate - b.checkOutDate);

      for (const row of arrivalCandidates.slice(0, 5)) {
        arrivals.push(await decorate(row, row.checkInDate));
      }
      for (const row of departureCandidates.slice(0, 5)) {
        departures.push(await decorate(row, row.checkOutDate));
      }

      return {
        success: true,
        data: {
          roomCounts,
          inHouse,
          arrivalCount: arrivalCandidates.length,
          departureCount: departureCandidates.length,
          arrivals,
          departures,
        },
      };
    }

    return {
      success: true,
      data: {
        roomCounts,
        inHouse,
        arrivalCount: 0,
        departureCount: 0,
        arrivals,
        departures,
      },
    };
  },
});

export const getHousekeepingSnapshot = query({
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const auth = await tryRequirePermission(ctx, MODULE_PERMS.housekeeping.read, args.propertyId);
    if (!auth) {
      throw new Error('Unauthorized');
    }

    const pending = await ctx.db
      .query('housekeepingTasks')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', args.propertyId).eq('status', 'pending'),
      )
      .collect();
    const inProgress = await ctx.db
      .query('housekeepingTasks')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', args.propertyId).eq('status', 'in-progress'),
      )
      .collect();
    const tasks = [...pending, ...inProgress];

    const assignments = await ctx.db
      .query('taskAssignments')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    const assignedTaskIds = new Set(
      assignments
        .filter((row) => row.housekeepingTaskId && row.role === 'lead')
        .map((row) => row.housekeepingTaskId),
    );

    const now = Date.now();
    let open = 0;
    let overdue = 0;
    let unassigned = 0;
    const overdueRows: typeof tasks = [];

    for (const task of tasks) {
      if (!isOpenStatus(task.status)) continue;
      open += 1;
      if (!assignedTaskIds.has(task._id) && !task.assignedTo) unassigned += 1;
      if (task.dueAt && task.dueAt < now) {
        overdue += 1;
        overdueRows.push(task);
      }
    }

    overdueRows.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
    const overdueTitles = await Promise.all(
      overdueRows.slice(0, 5).map(async (task) => {
        const room = await ctx.db.get(task.roomId);
        return {
          _id: task._id,
          taskType: task.taskType,
          roomNumber: room?.roomNumber ?? '—',
          dueAt: task.dueAt,
        };
      }),
    );

    return {
      success: true,
      data: {
        open,
        overdue,
        unassigned,
        overdueTitles,
      },
    };
  },
});

export const getFnBTodaySnapshot = query({
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const auth = await tryRequirePermission(ctx, 'fnb.read', args.propertyId);
    if (!auth) {
      throw new Error('Unauthorized');
    }

    const property = await ctx.db.get(args.propertyId);
    const { dateKey } = localDayBounds(Date.now(), propertyTimeZone(property));
    const nextKey = (() => {
      const d = new Date(`${dateKey}T12:00:00.000Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      return d.toISOString().slice(0, 10);
    })();

    const pos = await sumPosGuestRevenue(ctx, {
      propertyId: args.propertyId,
      startDateKey: dateKey,
      endDateKeyExclusive: nextKey,
    });

    const logs = await ctx.db
      .query('userStockLogs')
      .withIndex('by_propertyId_logDate', (q) =>
        q.eq('propertyId', args.propertyId).eq('logDate', dateKey),
      )
      .collect();

    let totalCogs = 0;
    let totalWasteQty = 0;
    let totalCompQty = 0;
    let openLogCount = 0;
    let finalizedLogCount = 0;
    let stockImpliedRevenue = 0;
    let stockImpliedQty = 0;

    for (const log of logs) {
      stockImpliedQty += log.salesQuantity;
      stockImpliedRevenue += log.salesValue;
      totalCogs += log.cogsValue ?? 0;
      totalWasteQty += log.wasteQuantity ?? 0;
      totalCompQty += log.compQuantity ?? 0;
      if (log.isFinalized) finalizedLogCount += 1;
      else openLogCount += 1;
    }

    // A counted bar day is the sales figure. POS fills in only when no stock log exists.
    const counted = logs.length > 0;
    const totalRevenue = counted ? stockImpliedRevenue : pos.totalRevenue;
    const totalQtySold = counted ? stockImpliedQty : pos.totalQtySold;

    return {
      success: true,
      data: {
        dateKey,
        totalQtySold,
        totalRevenue,
        totalCogs,
        totalWasteQty,
        totalCompQty,
        grossProfit: totalRevenue - totalCogs,
        openLogCount,
        finalizedLogCount,
        orderCount: pos.orderCount,
        stockImpliedQty,
        stockImpliedRevenue,
        revenueSource: counted ? ('bar' as const) : ('pos' as const),
      },
    };
  },
});

export const getRestaurantTodaySnapshot = query({
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    await requirePermission(ctx, 'restaurant.read', args.propertyId);

    const property = await ctx.db.get(args.propertyId);
    const { dateKey } = localDayBounds(Date.now(), propertyTimeZone(property));
    const nextKey = (() => {
      const d = new Date(`${dateKey}T12:00:00.000Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      return d.toISOString().slice(0, 10);
    })();

    const revenueBundle = await sumRestaurantGuestRevenue(ctx, {
      propertyId: args.propertyId,
      startDateKey: dateKey,
      endDateKeyExclusive: nextKey,
    });

    // Food cost from completed (settled) orders' recipe/menu costs when available.
    const settledToday = await ctx.db
      .query('restaurantOrders')
      .withIndex('by_propertyId_status_openedAtDateKey', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .eq('status', 'settled')
          .eq('openedAtDateKey', dateKey),
      )
      .collect();

    let foodCost = 0;
    for (const order of settledToday) {
      if (!order.completedAt) continue;
      const lines = await ctx.db
        .query('restaurantOrderLines')
        .withIndex('by_orderId', (q) => q.eq('orderId', order._id))
        .collect();
      for (const line of lines) {
        if (line.lineStatus !== 'active') continue;
        const menuItem = await ctx.db.get(line.menuItemId);
        if (menuItem?.cost !== undefined) {
          foodCost += menuItem.cost * line.quantity;
        } else {
          const recipe = await ctx.db
            .query('recipes')
            .withIndex('by_menuItemId', (q) => q.eq('menuItemId', line.menuItemId))
            .first();
          if (recipe?.totalCost !== undefined) {
            const servings = recipe.servings > 0 ? recipe.servings : 1;
            foodCost += (recipe.totalCost / servings) * line.quantity;
          }
        }
      }
    }

    const revenue = revenueBundle.totalRevenue;
    const foodCostPercent = revenue > 0 ? (foodCost / revenue) * 100 : 0;

    const openOrders = await ctx.db
      .query('restaurantOrders')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', args.propertyId).eq('status', 'open'),
      )
      .collect();
    const openTabs = await ctx.db
      .query('restaurantOrders')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', args.propertyId).eq('status', 'open_tab'),
      )
      .collect();

    const occupiedTables = await ctx.db
      .query('restaurantTables')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', args.propertyId).eq('status', 'occupied'),
      )
      .collect();

    return {
      success: true,
      data: {
        dateKey,
        revenue,
        foodCost,
        foodCostPercent,
        openOrders: openOrders.length + openTabs.length,
        occupiedTables: occupiedTables.filter((t) => t.isActive).length,
      },
    };
  },
});

export const getFinancialReport = query({
  args: {
    propertyId: v.id('properties'),
    start: v.number(),
    end: v.number(),
  },
  handler: async (ctx, args) => {
    await requirePermission(ctx, 'reports.financial.read', args.propertyId);
    const property = await ctx.db.get(args.propertyId);
    const timeZone = propertyTimeZone(property);
    const nights = periodNights(args.start, args.end);
    const startKey = localDayBounds(args.start, timeZone).dateKey;
    const endKey = localDayBounds(args.end, timeZone).dateKey;

    const rooms = await ctx.db
      .query('rooms')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    const activeRooms = rooms.filter((room) => room.isActive);
    const sellableRooms = activeRooms.filter(
      (room) => room.status !== 'out-of-order' && room.status !== 'maintenance',
    ).length;
    const availableRoomNights = sellableRooms * nights;

    const lookbackStart = args.start - 90 * DAY_MS;
    const arrivingInWindow = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId_checkInDate', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('checkInDate', lookbackStart)
          .lt('checkInDate', args.end),
      )
      .collect();
    const departingInWindow = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId_checkOutDate', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('checkOutDate', args.start)
          .lt('checkOutDate', args.end),
      )
      .collect();
    const currentlyInHouse = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', args.propertyId).eq('status', 'checked-in'),
      )
      .collect();
    const reservationById = new Map(
      [...arrivingInWindow, ...departingInWindow, ...currentlyInHouse].map((row) => [row._id, row]),
    );

    let roomsSoldNights = 0;
    let roomRevenue = 0;
    let shortStayRevenue = 0;
    for (const reservation of reservationById.values()) {
      if (!COUNTED_RESERVATION_STATUSES.has(reservation.status)) continue;
      if (isShortStay(reservation)) {
        if (reservation.checkOutDate > args.start && reservation.checkInDate < args.end) {
          shortStayRevenue += reservation.totalAmount;
        }
        continue;
      }
      const sold = eachOvernightNightKey(
        reservation.checkInDate,
        reservation.checkOutDate,
        timeZone,
      ).filter((key) => key >= startKey && key < endKey).length;
      if (sold === 0) continue;
      roomsSoldNights += sold;
      const stayNights = Math.max(
        1,
        overnightNightCount(reservation.checkInDate, reservation.checkOutDate, timeZone),
      );
      roomRevenue += reservation.rate > 0
        ? reservation.rate * sold
        : (reservation.totalAmount * sold) / stayNights;
    }

    const stockLogs = await ctx.db
      .query('userStockLogs')
      .withIndex('by_propertyId_logDate', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('logDate', startKey)
          .lt('logDate', endKey),
      )
      .collect();
    let stockImpliedRevenue = 0;
    let stockImpliedQty = 0;
    const countedDates = new Set<string>();
    for (const log of stockLogs) {
      if (log.logDate < startKey || log.logDate >= endKey) continue;
      countedDates.add(log.logDate);
      stockImpliedRevenue += log.salesValue;
      stockImpliedQty += log.salesQuantity;
    }

    const orders = await ctx.db
      .query('orders')
      .withIndex('by_propertyId_openedAtDateKey', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('openedAtDateKey', startKey)
          .lt('openedAtDateKey', endKey),
      )
      .collect();
    let posOnlyRevenue = 0;
    let posOnlyQty = 0;
    for (const order of orders) {
      let amount = 0;
      if (order.status === 'settled') amount = order.totalAmount;
      else if (order.status === 'open_tab') amount = order.amountPaid;
      else continue;
      // Bar checks on a counted day are already in the stock sales. Other checks still count.
      if (order.orderType === 'bar' && countedDates.has(order.openedAtDateKey)) continue;
      if (amount > 0) posOnlyRevenue += amount;
      const lines = await ctx.db
        .query('orderLines')
        .withIndex('by_orderId', (q) => q.eq('orderId', order._id))
        .collect();
      for (const line of lines) {
        if (line.status === 'active') posOnlyQty += line.quantity;
      }
    }
    const fnbRevenue = stockImpliedRevenue + posOnlyRevenue;
    const fnbQtySold = stockImpliedQty + posOnlyQty;

    const restaurantPos = await sumRestaurantGuestRevenue(ctx, {
      propertyId: args.propertyId,
      startDateKey: startKey,
      endDateKeyExclusive: endKey,
    });
    const restaurantRevenue = restaurantPos.totalRevenue;

    const expenses = await ctx.db
      .query('expenses')
      .withIndex('by_propertyId_expenseDate', (q) =>
        q.eq('propertyId', args.propertyId).gte('expenseDate', args.start).lt('expenseDate', args.end),
      )
      .collect();
    const expenseByCategory: Record<(typeof EXPENSE_CATEGORIES)[number], number> = {
      utilities: 0,
      supplies: 0,
      staff: 0,
      maintenance: 0,
      other: 0,
    };
    const customTotals = new Map<string, number>();
    let totalExpenses = 0;
    for (const row of expenses) {
      totalExpenses += row.amount;
      if (isSystemExpenseCategory(row.category)) {
        expenseByCategory[row.category] += row.amount;
      } else {
        customTotals.set(row.category, (customTotals.get(row.category) ?? 0) + row.amount);
      }
    }
    const customExpenses = [...customTotals.entries()]
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const LABOR_STATUSES = ['approved', 'processed', 'paid'] as const;
    let laborCost = 0;
    for (const status of LABOR_STATUSES) {
      const runs = await ctx.db
        .query('payrolls')
        .withIndex('by_propertyId_status', (q) =>
          q.eq('propertyId', args.propertyId).eq('status', status),
        )
        .collect();
      for (const run of runs) {
        if (run.payDate >= args.start && run.payDate < args.end) {
          laborCost += run.totalNetPay;
        }
      }
    }

    const totalRevenue = roomRevenue + shortStayRevenue + fnbRevenue + restaurantRevenue;
    const gop = totalRevenue - totalExpenses;
    const occupancyRate = availableRoomNights === 0 ? 0 : (roomsSoldNights / availableRoomNights) * 100;
    const adr = roomsSoldNights === 0 ? 0 : roomRevenue / roomsSoldNights;
    const revpar = availableRoomNights === 0 ? 0 : roomRevenue / availableRoomNights;
    const trevpar = availableRoomNights === 0 ? 0 : totalRevenue / availableRoomNights;
    const goppar = availableRoomNights === 0 ? 0 : gop / availableRoomNights;
    const gopMargin = totalRevenue === 0 ? 0 : (gop / totalRevenue) * 100;
    const laborCostPct = totalRevenue === 0 ? 0 : (laborCost / totalRevenue) * 100;

    return {
      success: true,
      data: {
        nights,
        sellableRooms,
        availableRoomNights,
        roomsSoldNights,
        occupancyRate,
        adr,
        revpar,
        trevpar,
        goppar,
        gopMargin,
        laborCostPct,
        roomRevenue,
        shortStayRevenue,
        fnbRevenue,
        fnbQtySold,
        fnbRevenueSource: countedDates.size > 0 ? ('bar' as const) : ('pos' as const),
        restaurantRevenue,
        stockImpliedRevenue,
        stockImpliedQty,
        totalRevenue,
        expenses: expenseByCategory,
        customExpenses,
        totalExpenses,
        gop,
      },
    };
  },
});

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

function dateKeyFromUtcMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function mondayIndexFromDateKey(dateKey: string): number {
  // ISO date at noon UTC → Sun=0…Sat=6, then shift so Mon=0…Sun=6
  return (new Date(`${dateKey}T12:00:00.000Z`).getUTCDay() + 6) % 7;
}

function emptyWeekBuckets() {
  return WEEKDAY_LABELS.map((day) => ({
    day,
    rooms: 0,
    shortStay: 0,
    bar: 0,
    food: 0,
    total: 0,
    roomsSoldNights: 0,
    weekdayOccurrences: 0,
    occupancyRate: 0,
    barQty: 0,
    foodSales: 0,
  }));
}

function peakBy(
  buckets: ReturnType<typeof emptyWeekBuckets>,
  valueOf: (b: (typeof buckets)[number]) => number,
): { day: (typeof WEEKDAY_LABELS)[number] | null; value: number } {
  let day: (typeof WEEKDAY_LABELS)[number] | null = null;
  let value = 0;
  for (const bucket of buckets) {
    const next = valueOf(bucket);
    if (next > value) {
      value = next;
      day = bucket.day;
    }
  }
  return { day: value > 0 ? day : null, value };
}

/** Day-of-week performance: room occupancy %, bar qty sold, food sales. */
export const getSalesByDayOfWeek = query({
  args: {
    propertyId: v.id('properties'),
    start: v.number(),
    end: v.number(),
  },
  handler: async (ctx, args) => {
    await requirePermission(ctx, 'reports.financial.read', args.propertyId);

    const property = await ctx.db.get(args.propertyId);
    const timeZone = propertyTimeZone(property);
    const startKey = localDayBounds(args.start, timeZone).dateKey;
    const endKey = localDayBounds(args.end, timeZone).dateKey;
    const buckets = emptyWeekBuckets();

    const rooms = await ctx.db
      .query('rooms')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    const sellableRooms = rooms.filter(
      (room) =>
        room.isActive && room.status !== 'out-of-order' && room.status !== 'maintenance',
    ).length;

    // Count how many times each weekday falls in the selected property-local period.
    let dayKey = startKey;
    while (dayKey < endKey) {
      buckets[mondayIndexFromDateKey(dayKey)].weekdayOccurrences += 1;
      dayKey = shiftDateKey(dayKey, 1);
    }

    const lookbackStart = args.start - 90 * DAY_MS;
    const arrivingInWindow = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId_checkInDate', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('checkInDate', lookbackStart)
          .lt('checkInDate', args.end),
      )
      .collect();
    const departingInWindow = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId_checkOutDate', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('checkOutDate', args.start)
          .lt('checkOutDate', args.end),
      )
      .collect();
    const currentlyInHouse = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', args.propertyId).eq('status', 'checked-in'),
      )
      .collect();
    const reservationById = new Map(
      [...arrivingInWindow, ...departingInWindow, ...currentlyInHouse].map((row) => [
        row._id,
        row,
      ]),
    );

    for (const reservation of reservationById.values()) {
      if (!COUNTED_RESERVATION_STATUSES.has(reservation.status)) continue;
      if (isShortStay(reservation)) {
        if (reservation.checkOutDate > args.start && reservation.checkInDate < args.end) {
          const key = dateKeyFromUtcMs(reservation.checkInDate);
          if (key >= startKey && key < endKey) {
            buckets[mondayIndexFromDateKey(key)].shortStay += reservation.totalAmount;
          }
        }
        continue;
      }
      const stayNights = Math.max(
        1,
        overnightNightCount(reservation.checkInDate, reservation.checkOutDate, timeZone),
      );
      const nightly =
        reservation.rate > 0 ? reservation.rate : reservation.totalAmount / stayNights;

      for (const key of eachOvernightNightKey(reservation.checkInDate, reservation.checkOutDate, timeZone)) {
        if (key < startKey || key >= endKey) continue;
        const bucket = buckets[mondayIndexFromDateKey(key)];
        bucket.rooms += nightly;
        bucket.roomsSoldNights += 1;
      }
    }

    for (const bucket of buckets) {
      const available = sellableRooms * bucket.weekdayOccurrences;
      bucket.occupancyRate = available === 0 ? 0 : (bucket.roomsSoldNights / available) * 100;
    }

    const stockLogs = await ctx.db
      .query('userStockLogs')
      .withIndex('by_propertyId_logDate', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('logDate', startKey)
          .lt('logDate', endKey),
      )
      .collect();
    const countedDates = new Set<string>();
    for (const log of stockLogs) {
      if (log.logDate < startKey || log.logDate >= endKey) continue;
      countedDates.add(log.logDate);
      const bucket = buckets[mondayIndexFromDateKey(log.logDate)];
      bucket.bar += log.salesValue;
      bucket.barQty += log.salesQuantity;
    }

    const orders = await ctx.db
      .query('orders')
      .withIndex('by_propertyId_openedAtDateKey', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('openedAtDateKey', startKey)
          .lt('openedAtDateKey', endKey),
      )
      .collect();

    for (const order of orders) {
      let amount = 0;
      if (order.status === 'settled') amount = order.totalAmount;
      else if (order.status === 'open_tab') amount = order.amountPaid;
      else continue;

      const idx = mondayIndexFromDateKey(order.openedAtDateKey);
      const bucket = buckets[idx];

      if (order.orderType === 'bar') {
        if (countedDates.has(order.openedAtDateKey)) continue;
        if (amount > 0) bucket.bar += amount;
        const lines = await ctx.db
          .query('orderLines')
          .withIndex('by_orderId', (q) => q.eq('orderId', order._id))
          .collect();
        for (const line of lines) {
          if (line.status === 'active') bucket.barQty += line.quantity;
        }
      } else if (amount > 0) {
        // room_service, dine_in, takeout — guest food / F&B outside the bar terminal
        bucket.food += amount;
        bucket.foodSales += amount;
      }
    }

    for (const bucket of buckets) {
      bucket.total = bucket.rooms + bucket.shortStay + bucket.bar + bucket.food;
    }

    const revenuePeak = peakBy(buckets, (b) => b.total);
    const occupancyPeak = peakBy(buckets, (b) => b.occupancyRate);
    const barQtyPeak = peakBy(buckets, (b) => b.barQty);
    const foodSalesPeak = peakBy(buckets, (b) => b.foodSales);

    return {
      success: true,
      data: {
        startKey,
        endKey,
        sellableRooms,
        days: buckets,
        peakDay: revenuePeak.day,
        peakTotal: revenuePeak.value,
        peakOccupancyDay: occupancyPeak.day,
        peakOccupancyRate: occupancyPeak.value,
        peakBarQtyDay: barQtyPeak.day,
        peakBarQty: barQtyPeak.value,
        peakFoodSalesDay: foodSalesPeak.day,
        peakFoodSales: foodSalesPeak.value,
      },
    };
  },
});

const trendGrainValidator = v.union(v.literal('day'), v.literal('month'));

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function listTrendBucketKeys(startKey: string, endKey: string, grain: 'day' | 'month'): string[] {
  if (startKey >= endKey) return [];
  if (grain === 'day') {
    const keys: string[] = [];
    let dayKey = startKey;
    let guard = 0;
    while (dayKey < endKey && guard < 400) {
      keys.push(dayKey);
      dayKey = shiftDateKey(dayKey, 1);
      guard += 1;
    }
    return keys;
  }

  const lastMonth = shiftDateKey(endKey, -1).slice(0, 7);
  const keys: string[] = [];
  let year = Number(startKey.slice(0, 4));
  let month = Number(startKey.slice(5, 7));
  let guard = 0;
  while (guard < 36 && Number.isFinite(year) && Number.isFinite(month)) {
    const key = `${year}-${pad2(month)}`;
    keys.push(key);
    if (key >= lastMonth) break;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    guard += 1;
  }
  return keys;
}

function clampTrendDateKey(dateKey: string, startKey: string, endKey: string): string {
  if (dateKey < startKey) return startKey;
  if (dateKey >= endKey) return shiftDateKey(endKey, -1);
  return dateKey;
}

/** Revenue and expenditure over the selected window. Totals match getFinancialReport for the same bounds. */
export const getRevenueExpenditureTrend = query({
  args: {
    propertyId: v.id('properties'),
    start: v.number(),
    end: v.number(),
    grain: trendGrainValidator,
  },
  returns: v.object({
    success: v.literal(true),
    data: v.object({
      grain: trendGrainValidator,
      points: v.array(
        v.object({
          key: v.string(),
          revenue: v.number(),
          expenditure: v.number(),
        }),
      ),
    }),
  }),
  handler: async (ctx, args) => {
    await requirePermission(ctx, 'reports.financial.read', args.propertyId);
    const property = await ctx.db.get(args.propertyId);
    const timeZone = propertyTimeZone(property);
    const startKey = localDayBounds(args.start, timeZone).dateKey;
    const endKey = localDayBounds(args.end, timeZone).dateKey;
    const bucketKeys = listTrendBucketKeys(startKey, endKey, args.grain);
    const points = bucketKeys.map((key) => ({ key, revenue: 0, expenditure: 0 }));
    const byKey = new Map(points.map((point) => [point.key, point]));

    const add = (dateKey: string, field: 'revenue' | 'expenditure', amount: number) => {
      if (!amount) return;
      const clamped = clampTrendDateKey(dateKey, startKey, endKey);
      const id = args.grain === 'month' ? clamped.slice(0, 7) : clamped;
      const point = byKey.get(id);
      if (point) point[field] += amount;
    };

    if (points.length === 0) {
      return { success: true as const, data: { grain: args.grain, points } };
    }

    const lookbackStart = args.start - 90 * DAY_MS;
    const arrivingInWindow = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId_checkInDate', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('checkInDate', lookbackStart)
          .lt('checkInDate', args.end),
      )
      .collect();
    const departingInWindow = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId_checkOutDate', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('checkOutDate', args.start)
          .lt('checkOutDate', args.end),
      )
      .collect();
    const currentlyInHouse = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', args.propertyId).eq('status', 'checked-in'),
      )
      .collect();
    const reservationById = new Map(
      [...arrivingInWindow, ...departingInWindow, ...currentlyInHouse].map((row) => [row._id, row]),
    );

    for (const reservation of reservationById.values()) {
      if (!COUNTED_RESERVATION_STATUSES.has(reservation.status)) continue;
      if (isShortStay(reservation)) {
        if (reservation.checkOutDate > args.start && reservation.checkInDate < args.end) {
          const checkInKey = localDayBounds(reservation.checkInDate, timeZone).dateKey;
          const key = checkInKey >= startKey && checkInKey < endKey ? checkInKey : startKey;
          add(key, 'revenue', reservation.totalAmount);
        }
        continue;
      }
      const stayNights = Math.max(
        1,
        overnightNightCount(reservation.checkInDate, reservation.checkOutDate, timeZone),
      );
      const nightly = reservation.rate > 0 ? reservation.rate : reservation.totalAmount / stayNights;
      for (const key of eachOvernightNightKey(reservation.checkInDate, reservation.checkOutDate, timeZone)) {
        if (key < startKey || key >= endKey) continue;
        add(key, 'revenue', nightly);
      }
    }

    const stockLogs = await ctx.db
      .query('userStockLogs')
      .withIndex('by_propertyId_logDate', (q) =>
        q.eq('propertyId', args.propertyId).gte('logDate', startKey).lt('logDate', endKey),
      )
      .collect();
    const countedDates = new Set<string>();
    for (const log of stockLogs) {
      if (log.logDate < startKey || log.logDate >= endKey) continue;
      countedDates.add(log.logDate);
      add(log.logDate, 'revenue', log.salesValue);
    }

    const orders = await ctx.db
      .query('orders')
      .withIndex('by_propertyId_openedAtDateKey', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('openedAtDateKey', startKey)
          .lt('openedAtDateKey', endKey),
      )
      .collect();
    for (const order of orders) {
      let amount = 0;
      if (order.status === 'settled') amount = order.totalAmount;
      else if (order.status === 'open_tab') amount = order.amountPaid;
      else continue;
      if (order.orderType === 'bar' && countedDates.has(order.openedAtDateKey)) continue;
      add(order.openedAtDateKey, 'revenue', amount);
    }

    const restaurantOrders = await ctx.db
      .query('restaurantOrders')
      .withIndex('by_propertyId_openedAtDateKey', (q) =>
        q
          .eq('propertyId', args.propertyId)
          .gte('openedAtDateKey', startKey)
          .lt('openedAtDateKey', endKey),
      )
      .collect();
    for (const order of restaurantOrders) {
      if (order.status === 'settled') add(order.openedAtDateKey, 'revenue', order.totalAmount);
      else if (order.status === 'open_tab') add(order.openedAtDateKey, 'revenue', order.amountPaid);
    }

    const expenses = await ctx.db
      .query('expenses')
      .withIndex('by_propertyId_expenseDate', (q) =>
        q.eq('propertyId', args.propertyId).gte('expenseDate', args.start).lt('expenseDate', args.end),
      )
      .collect();
    for (const row of expenses) {
      add(localDayBounds(row.expenseDate, timeZone).dateKey, 'expenditure', row.amount);
    }

    return { success: true as const, data: { grain: args.grain, points } };
  },
});
