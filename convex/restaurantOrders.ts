import { MutationCtx, QueryCtx } from './_generated/server';
import { v } from 'convex/values';
import { Doc, Id } from './_generated/dataModel';
import { requirePermission } from './lib/rbac';
import { canViewTeamRecords, rolesForProperty } from './lib/staffScope';
import { tablesForViewer } from './lib/tableVisibility';
import { propertyDateKey } from './lib/barStock';
import { postInventoryTransaction } from './lib/inventoryStock';
import { requireRestaurantSaleShift } from './lib/dutyContext';
import { applyRestaurantStockChange } from './lib/restaurantStock';
import { rowMatchesSearch } from './lib/rowSearch';
import { activeSearchTerm, docsById, offsetPage } from './lib/listSearch';
import { recordAudit } from './lib/audit';
import { resolvedTransactionRef } from './lib/paymentReference';
import { mutation, query } from './lib/functions';

const orderTypeValidator = v.union(
  v.literal('dine_in'),
  v.literal('takeout'),
  v.literal('room_service'),
);

const orderStatusValidator = v.union(
  v.literal('open'),
  v.literal('settled'),
  v.literal('voided'),
  v.literal('open_tab'),
);

const tenderMethodValidator = v.union(
  v.literal('cash'),
  v.literal('card'),
  v.literal('room_charge'),
  v.literal('other'),
);

const tenderLineValidator = v.object({
  paymentMethod: tenderMethodValidator,
  amount: v.number(),
  transactionRefLastDigits: v.optional(v.string()),
});

const stationValidator = v.union(
  v.literal('kitchen'),
  v.literal('grill'),
  v.literal('other'),
);

const prepStatusValidator = v.union(
  v.literal('pending'),
  v.literal('preparing'),
  v.literal('ready'),
  v.literal('served'),
  v.literal('cancelled'),
);

const PREP_FLOW = ['pending', 'preparing', 'ready', 'served'] as const;

type DbCtx = MutationCtx | QueryCtx;

function checkSuffixFromId(orderId: Id<'restaurantOrders'>): string {
  return String(orderId).slice(-6);
}

function normalizeCheckQuery(raw: string): string {
  let value = raw.trim();
  if (value.startsWith('#')) value = value.slice(1).trim();
  const prefixed = value.match(/^check\s+(.+)$/i);
  if (prefixed) value = prefixed[1].trim();
  return value;
}

async function assertCanWorkOrder(
  ctx: MutationCtx,
  order: Doc<'restaurantOrders'>,
  userId: Id<'users'>,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!order.shiftId) return { ok: true };
  const duty = await requireRestaurantSaleShift(ctx, {
    userId,
    propertyId: order.propertyId,
  });
  if (duty.ok === false) return duty;
  if (order.serverUserId !== userId) {
    return { ok: false, message: 'This check belongs to another waiter.' };
  }
  return { ok: true };
}

async function recomputeOrderTotals(ctx: MutationCtx, orderId: Id<'restaurantOrders'>) {
  const lines = await ctx.db
    .query('restaurantOrderLines')
    .withIndex('by_orderId', (q) => q.eq('orderId', orderId))
    .collect();
  const subtotal = lines
    .filter((line) => line.lineStatus === 'active')
    .reduce((sum, line) => sum + line.lineTotal, 0);
  const order = await ctx.db.get(orderId);
  if (!order) return;
  const amountPaid = order.amountPaid;
  const balanceDue = Math.max(0, subtotal - amountPaid);
  await ctx.db.patch(orderId, {
    subtotal,
    taxAmount: order.taxAmount,
    totalAmount: subtotal,
    balanceDue,
  });
}

async function loadOrderOrThrow(ctx: DbCtx, orderId: Id<'restaurantOrders'>) {
  const order = await ctx.db.get(orderId);
  if (!order) throw new Error('Order not found');
  return order;
}

async function linesForOrder(ctx: DbCtx, orderId: Id<'restaurantOrders'>) {
  return await ctx.db
    .query('restaurantOrderLines')
    .withIndex('by_orderId', (q) => q.eq('orderId', orderId))
    .collect();
}

async function enrichOrder(ctx: DbCtx, order: Doc<'restaurantOrders'>) {
  const [lines, table, reservation, employee, server] = await Promise.all([
    linesForOrder(ctx, order._id),
    order.tableId ? ctx.db.get(order.tableId) : null,
    order.reservationId ? ctx.db.get(order.reservationId) : null,
    order.employeeId ? ctx.db.get(order.employeeId) : null,
    ctx.db.get(order.serverUserId),
  ]);
  let roomLabel: string | null = null;
  let guestName: string | null = null;
  if (reservation) {
    const [room, guest] = await Promise.all([
      ctx.db.get(reservation.roomId),
      ctx.db.get(reservation.guestId),
    ]);
    roomLabel = room?.roomNumber ?? null;
    guestName = guest ? `${guest.firstName} ${guest.lastName}`.trim() : null;
  }
  return {
    ...order,
    lines,
    table,
    reservation,
    roomLabel,
    guestName,
    waiterName: employee
      ? `${employee.firstName} ${employee.lastName}`.trim()
      : (server?.name ?? null),
  };
}

async function clearTableIfLinked(
  ctx: MutationCtx,
  tableId: Id<'restaurantTables'> | undefined,
  orderId: Id<'restaurantOrders'>,
) {
  if (!tableId) return;
  const table = await ctx.db.get(tableId);
  if (!table) return;
  if (table.currentOrderId && table.currentOrderId !== orderId) return;
  await ctx.db.patch(tableId, {
    status: 'available',
    currentOrderId: undefined,
    updatedAt: Date.now(),
  });
}

async function insertOrderPayment(
  ctx: MutationCtx,
  args: {
    propertyId: Id<'properties'>;
    orderId: Id<'restaurantOrders'>;
    amount: number;
    paymentMethod: string;
    createdBy: Id<'users'>;
    now: number;
    transactionRefLastDigits?: string;
  },
) {
  const resolvedRef = resolvedTransactionRef(args.paymentMethod, args.transactionRefLastDigits);
  if (resolvedRef && 'error' in resolvedRef) {
    throw new Error(resolvedRef.error);
  }
  const paymentId = await ctx.db.insert('payments', {
    propertyId: args.propertyId,
    paymentType: 'restaurant_order',
    referenceType: 'RestaurantOrder',
    referenceId: args.orderId,
    amount: args.amount,
    paymentMethod: args.paymentMethod,
    status: 'completed',
    paidAt: args.now,
    createdBy: args.createdBy,
    createdAt: args.now,
    ...(resolvedRef && !('error' in resolvedRef)
      ? {
          transactionRefKind: resolvedRef.transactionRefKind,
          transactionRefLastDigits: resolvedRef.transactionRefLastDigits,
        }
      : {}),
  });
  await recordAudit(ctx, {
    propertyId: args.propertyId,
    category: 'finance',
    action: 'finance.payment',
    summary: `Recorded restaurant payment of ${args.amount} by ${args.paymentMethod}`,
    entityType: 'payments',
    entityId: paymentId,
    actorUserId: args.createdBy,
    changes: {
      after: {
        amount: args.amount,
        paymentMethod: args.paymentMethod,
        orderId: args.orderId,
        ...(resolvedRef && !('error' in resolvedRef)
          ? {
              transactionRefKind: resolvedRef.transactionRefKind,
              transactionRefLastDigits: resolvedRef.transactionRefLastDigits,
            }
          : {}),
      },
    },
  });
  return paymentId;
}

async function applyRoomChargeToReservation(
  ctx: MutationCtx,
  args: {
    propertyId: Id<'properties'>;
    reservationId: Id<'reservations'>;
    amount: number;
    createdBy: Id<'users'>;
    now: number;
  },
) {
  const reservation = await ctx.db.get(args.reservationId);
  if (!reservation || reservation.propertyId !== args.propertyId) {
    return { success: false as const, message: 'Reservation not found for this property' };
  }
  if (reservation.status !== 'checked-in' && reservation.status !== 'confirmed') {
    return {
      success: false as const,
      message: 'Room charge requires a confirmed or checked-in reservation',
    };
  }

  const paymentId = await ctx.db.insert('payments', {
    propertyId: args.propertyId,
    paymentType: 'restaurant_room_charge',
    referenceType: 'Reservation',
    referenceId: args.reservationId,
    amount: args.amount,
    paymentMethod: 'room_charge',
    status: 'completed',
    paidAt: args.now,
    createdBy: args.createdBy,
    createdAt: args.now,
  });
  await recordAudit(ctx, {
    propertyId: args.propertyId,
    category: 'finance',
    action: 'finance.payment',
    summary: `Charged ${args.amount} from a restaurant check to the room`,
    entityType: 'payments',
    entityId: paymentId,
    actorUserId: args.createdBy,
    changes: { after: { amount: args.amount, paymentMethod: 'room_charge', reservationId: args.reservationId } },
  });

  return { success: true as const };
}

/**
 * Deduct inventory for a settled restaurant order via recipes.
 * Skips if inventoryDeductedAt is already set.
 * Per active line: qty * recipeLine.qty * (1+waste/100) / servings.
 */
export async function deductInventoryForOrder(
  ctx: MutationCtx,
  orderId: Id<'restaurantOrders'>,
): Promise<{ success: true } | { success: false; message: string }> {
  const order = await ctx.db.get(orderId);
  if (!order) {
    return { success: false, message: 'Order not found' };
  }
  if (order.inventoryDeductedAt) {
    return { success: true };
  }

  const lines = await linesForOrder(ctx, orderId);
  const now = Date.now();

  for (const line of lines) {
    if (line.lineStatus !== 'active') continue;

    const recipe = await ctx.db
      .query('recipes')
      .withIndex('by_menuItemId', (q) => q.eq('menuItemId', line.menuItemId))
      .first();
    if (!recipe) continue;

    const servings = recipe.servings > 0 ? recipe.servings : 1;
    const recipeLines = await ctx.db
      .query('recipeLines')
      .withIndex('by_recipeId', (q) => q.eq('recipeId', recipe._id))
      .collect();

    for (const recipeLine of recipeLines) {
      const waste = recipeLine.wastePercent ?? 0;
      const deductQty =
        (recipeLine.quantity * line.quantity * (1 + waste / 100)) / servings;
      if (deductQty <= 0) continue;

      const reason = `Restaurant order ${checkSuffixFromId(orderId)}: ${line.nameSnapshot}`;
      if (recipeLine.restaurantInventoryItemId) {
        const posted = await applyRestaurantStockChange(ctx, {
          itemId: recipeLine.restaurantInventoryItemId,
          transactionType: 'usage',
          quantity: deductQty,
          reason,
          referenceType: 'RestaurantOrderLine',
          referenceId: line._id,
          transactionDate: now,
        });
        if (posted.success === false) {
          return { success: false, message: posted.message };
        }
        continue;
      }

      if (!recipeLine.inventoryItemId) continue;
      const inventoryItem = await ctx.db.get(recipeLine.inventoryItemId);
      const posted = await postInventoryTransaction(ctx, {
        inventoryItemId: recipeLine.inventoryItemId,
        transactionType: 'usage',
        quantity: deductQty,
        unitCost: inventoryItem?.unitCost,
        referenceType: 'RestaurantOrderLine',
        referenceId: line._id,
        reason,
        recordShortage: true,
        transactionDate: now,
      });
      if (posted.success === false) {
        return { success: false, message: posted.message };
      }
    }
  }

  await ctx.db.patch(orderId, { inventoryDeductedAt: now });
  return { success: true };
}

export async function sumRestaurantGuestRevenue(
  ctx: QueryCtx | MutationCtx,
  args: {
    propertyId: Id<'properties'>;
    startDateKey: string;
    endDateKeyExclusive: string;
  },
): Promise<{ totalRevenue: number; totalQtySold: number; orderCount: number }> {
  const orders = await ctx.db
    .query('restaurantOrders')
    .withIndex('by_propertyId_openedAtDateKey', (q) =>
      q
        .eq('propertyId', args.propertyId)
        .gte('openedAtDateKey', args.startDateKey)
        .lt('openedAtDateKey', args.endDateKeyExclusive),
    )
    .collect();

  let totalRevenue = 0;
  let totalQtySold = 0;
  let orderCount = 0;

  for (const order of orders) {
    if (order.status === 'settled') {
      totalRevenue += order.totalAmount;
      orderCount += 1;
    } else if (order.status === 'open_tab') {
      totalRevenue += order.amountPaid;
      if (order.amountPaid > 0) orderCount += 1;
    } else {
      continue;
    }
    const lines = await linesForOrder(ctx, order._id);
    for (const line of lines) {
      if (line.lineStatus === 'active') totalQtySold += line.quantity;
    }
  }

  return { totalRevenue, totalQtySold, orderCount };
}

export const listSellableMenuItems = query({
  access: { permission: 'restaurant.read', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const items = await ctx.db
      .query('restaurantMenuItems')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    return {
      success: true,
      data: items
        .filter((item) => item.isActive && item.isAvailable)
        .map((item) => ({
          _id: item._id,
          name: item.name,
          category: item.category,
          station: item.station,
          price: item.price,
          cost: item.cost,
          preparationTime: item.preparationTime,
          imageUrl: item.imageUrl,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  },
});

export const listTablesForPos = query({
  access: { permission: 'restaurant.read', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const tables = await ctx.db
      .query('restaurantTables')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    const visible = await tablesForViewer(
      ctx,
      auth,
      args.propertyId,
      tables.filter((table) => table.isActive),
    );
    return {
      success: true,
      data: visible.sort((a, b) =>
        a.tableNumber.localeCompare(b.tableNumber, undefined, { numeric: true }),
      ),
    };
  },
});

export const listStayReservationsForRestaurant = query({
  access: { permission: 'restaurant.read', propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const reservations = await ctx.db
      .query('reservations')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    const active = reservations.filter(
      (r) => r.status === 'checked-in' || r.status === 'confirmed',
    );
    const data = await Promise.all(
      active.map(async (r) => {
        const [room, guest] = await Promise.all([
          ctx.db.get(r.roomId),
          ctx.db.get(r.guestId),
        ]);
        return {
          _id: r._id,
          confirmationNumber: r.confirmationNumber,
          status: r.status,
          roomNumber: room?.roomNumber ?? '—',
          guestName: guest ? `${guest.firstName} ${guest.lastName}`.trim() : '—',
        };
      }),
    );
    data.sort((a, b) => a.roomNumber.localeCompare(b.roomNumber));
    return { success: true, data };
  },
});

async function collectRestaurantOrders(
  ctx: QueryCtx,
  args: {
    propertyId: Id<'properties'>;
    status?: Doc<'restaurantOrders'>['status'];
    dateKey?: string;
  },
) {
  const propertyId = args.propertyId;
  if (args.status && args.dateKey) {
    return await ctx.db
      .query('restaurantOrders')
      .withIndex('by_propertyId_status_openedAtDateKey', (q) =>
        q
          .eq('propertyId', propertyId)
          .eq('status', args.status!)
          .eq('openedAtDateKey', args.dateKey!),
      )
      .collect();
  }
  if (args.status) {
    return await ctx.db
      .query('restaurantOrders')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', propertyId).eq('status', args.status!),
      )
      .collect();
  }
  if (args.dateKey) {
    return await ctx.db
      .query('restaurantOrders')
      .withIndex('by_propertyId_openedAtDateKey', (q) =>
        q.eq('propertyId', propertyId).eq('openedAtDateKey', args.dateKey!),
      )
      .collect();
  }
  return await ctx.db
    .query('restaurantOrders')
    .withIndex('by_propertyId', (q) => q.eq('propertyId', propertyId))
    .collect();
}

async function restaurantOrdersMatching(
  ctx: QueryCtx,
  orders: Doc<'restaurantOrders'>[],
  term: string,
) {
  const [staffById, userById, tableById, reservationById] = await Promise.all([
    docsById(orders.map((order) => order.employeeId), (id) => ctx.db.get(id)),
    docsById(orders.map((order) => order.serverUserId), (id) => ctx.db.get(id)),
    docsById(orders.map((order) => order.tableId), (id) => ctx.db.get(id)),
    docsById(orders.map((order) => order.reservationId), (id) => ctx.db.get(id)),
  ]);
  const reservations = [...reservationById.values()];
  const [roomById, guestById] = await Promise.all([
    docsById(reservations.map((reservation) => reservation.roomId), (id) => ctx.db.get(id)),
    docsById(reservations.map((reservation) => reservation.guestId), (id) => ctx.db.get(id)),
  ]);

  return orders.filter((order) => {
    const employee = order.employeeId ? staffById.get(order.employeeId) : undefined;
    const server = userById.get(order.serverUserId);
    const table = order.tableId ? tableById.get(order.tableId) : undefined;
    const reservation = order.reservationId ? reservationById.get(order.reservationId) : undefined;
    const room = reservation ? roomById.get(reservation.roomId) : undefined;
    const guest = reservation ? guestById.get(reservation.guestId) : undefined;
    const waiter = employee
      ? `${employee.firstName} ${employee.lastName}`.trim()
      : server?.name;
    return rowMatchesSearch(
      {
        check: order.checkSuffix ?? String(order._id).slice(-6),
        code: String(order._id),
        status: order.status,
        orderType: order.orderType,
        opened: order.openedAtDateKey,
        guestLabel: order.guestLabel,
        waiter,
        table: table ? `Table ${table.tableNumber}` : undefined,
        room: room ? `Room ${room.roomNumber}` : undefined,
        guest: guest ? `${guest.firstName} ${guest.lastName}`.trim() : undefined,
        total: order.totalAmount,
        due: order.balanceDue,
      },
      term,
    );
  });
}

export const listOrders = query({
  access: { permission: 'restaurant.read', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    status: v.optional(orderStatusValidator),
    orderType: v.optional(orderTypeValidator),
    dateKey: v.optional(v.string()),
    searchTerm: v.optional(v.string()),
    cursor: v.optional(v.union(v.string(), v.null())),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const limit = Math.min(Math.max(args.limit ?? 10, 1), 50);
    const seeAll = canViewTeamRecords(rolesForProperty(auth, args.propertyId));
    const term = activeSearchTerm(args.searchTerm);
    if (!seeAll) {
      const owned = await ctx.db
        .query('restaurantOrders')
        .withIndex('by_serverUserId', (q) => q.eq('serverUserId', auth.user._id))
        .collect();
      let orders = owned.filter((order) => order.propertyId === args.propertyId);
      if (args.status) orders = orders.filter((order) => order.status === args.status);
      if (args.orderType) orders = orders.filter((order) => order.orderType === args.orderType);
      if (args.dateKey) orders = orders.filter((order) => order.openedAtDateKey === args.dateKey);
      const matched = term ? await restaurantOrdersMatching(ctx, orders, term) : orders;
      matched.sort((a, b) => b.openedAt - a.openedAt || b._creationTime - a._creationTime);
      const sliced = offsetPage(matched, args.cursor, limit);
      const page = await Promise.all(sliced.page.map((order) => enrichOrder(ctx, order)));
      return { success: true as const, ...sliced, page };
    }
    if (term) {
      let orders = await collectRestaurantOrders(ctx, args);
      if (args.orderType) orders = orders.filter((order) => order.orderType === args.orderType);
      const matched = await restaurantOrdersMatching(ctx, orders, term);
      matched.sort((a, b) => b.openedAt - a.openedAt || b._creationTime - a._creationTime);
      const sliced = offsetPage(matched, args.cursor, limit);
      const page = await Promise.all(sliced.page.map((order) => enrichOrder(ctx, order)));
      return { success: true as const, ...sliced, page };
    }

    const paginationOpts = { numItems: limit, cursor: args.cursor ?? null };
    const propertyId = args.propertyId;

    const pageResult =
      args.status && args.dateKey
        ? await ctx.db
            .query('restaurantOrders')
            .withIndex('by_propertyId_status_openedAtDateKey', (q) =>
              q
                .eq('propertyId', propertyId)
                .eq('status', args.status!)
                .eq('openedAtDateKey', args.dateKey!),
            )
            .order('desc')
            .paginate(paginationOpts)
        : args.status
          ? await ctx.db
              .query('restaurantOrders')
              .withIndex('by_propertyId_status', (q) =>
                q.eq('propertyId', propertyId).eq('status', args.status!),
              )
              .order('desc')
              .paginate(paginationOpts)
          : args.dateKey
            ? await ctx.db
                .query('restaurantOrders')
                .withIndex('by_propertyId_openedAtDateKey', (q) =>
                  q.eq('propertyId', propertyId).eq('openedAtDateKey', args.dateKey!),
                )
                .order('desc')
                .paginate(paginationOpts)
            : await ctx.db
                .query('restaurantOrders')
                .withIndex('by_propertyId', (q) => q.eq('propertyId', propertyId))
                .order('desc')
                .paginate(paginationOpts);

    let page = await Promise.all(pageResult.page.map((order) => enrichOrder(ctx, order)));
    if (args.orderType) {
      page = page.filter((order) => order.orderType === args.orderType);
    }
    return {
      success: true,
      page,
      isDone: pageResult.isDone,
      continueCursor: pageResult.continueCursor,
    };
  },
});

export const getOrder = query({
  access: { permission: 'restaurant.read' },
  args: { orderId: v.id('restaurantOrders') },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (!order) {
      return { success: false, data: null, message: 'Order not found' };
    }
    const auth = await requirePermission(ctx, 'restaurant.read', order.propertyId);
    if (
      !canViewTeamRecords(rolesForProperty(auth, order.propertyId)) &&
      order.serverUserId !== auth.user._id
    ) {
      return { success: false, data: null, message: 'This check belongs to another waiter.' };
    }
    const data = await enrichOrder(ctx, order);
    const [server, payments] = await Promise.all([
      ctx.db.get(order.serverUserId),
      ctx.db
        .query('payments')
        .withIndex('by_reference', (q) =>
          q.eq('referenceType', 'RestaurantOrder').eq('referenceId', args.orderId),
        )
        .collect(),
    ]);
    const paymentsWithNames = await Promise.all(
      payments.map(async (payment) => {
        const createdBy = await ctx.db.get(payment.createdBy);
        return { ...payment, createdByName: createdBy?.name ?? null };
      }),
    );
    paymentsWithNames.sort((a, b) => a.createdAt - b.createdAt);
    return {
      success: true,
      data: { ...data, payments: paymentsWithNames, serverName: server?.name ?? null },
    };
  },
});

export const listKitchenTickets = query({
  access: { permission: 'restaurant.read', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    station: v.optional(stationValidator),
  },
  handler: async (ctx, args) => {

    const open = await ctx.db
      .query('restaurantOrders')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', args.propertyId).eq('status', 'open'),
      )
      .collect();
    const tabs = await ctx.db
      .query('restaurantOrders')
      .withIndex('by_propertyId_status', (q) =>
        q.eq('propertyId', args.propertyId).eq('status', 'open_tab'),
      )
      .collect();
    const activeOrders = [...open, ...tabs];
    const activeOrderIds = new Set(activeOrders.map((o) => o._id));

    const prepStatuses = ['pending', 'preparing', 'ready'] as const;
    const tickets: Array<
      Doc<'restaurantOrderLines'> & {
        order: Doc<'restaurantOrders'>;
        tableNumber: string | null;
      }
    > = [];

    for (const prepStatus of prepStatuses) {
      let rows =
        args.station !== undefined
          ? await ctx.db
              .query('restaurantOrderLines')
              .withIndex('by_propertyId_station_prepStatus', (q) =>
                q
                  .eq('propertyId', args.propertyId)
                  .eq('station', args.station!)
                  .eq('prepStatus', prepStatus),
              )
              .collect()
          : await ctx.db
              .query('restaurantOrderLines')
              .withIndex('by_propertyId_prepStatus', (q) =>
                q.eq('propertyId', args.propertyId).eq('prepStatus', prepStatus),
              )
              .collect();

      rows = rows.filter(
        (line) => line.lineStatus === 'active' && activeOrderIds.has(line.orderId),
      );

      for (const line of rows) {
        const order = activeOrders.find((o) => o._id === line.orderId)!;
        const table = order.tableId ? await ctx.db.get(order.tableId) : null;
        tickets.push({
          ...line,
          order,
          tableNumber: table?.tableNumber ?? null,
        });
      }
    }

    tickets.sort((a, b) => a.createdAt - b.createdAt);
    return { success: true, data: tickets };
  },
});

export const findOrdersByCheckId = query({
  access: { permission: 'restaurant.read', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    checkId: v.string(),
    status: v.optional(orderStatusValidator),
    orderType: v.optional(orderTypeValidator),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const seeAll = canViewTeamRecords(rolesForProperty(auth, args.propertyId));
    const owns = (order: { serverUserId: Id<'users'> }) =>
      seeAll || order.serverUserId === auth.user._id;
    const checkId = normalizeCheckQuery(args.checkId);
    if (checkId.length < 6) {
      return {
        success: true,
        data: [],
        message: 'Enter the last 6 characters of the check ID, or the full ID',
      };
    }

    const exactId = ctx.db.normalizeId('restaurantOrders', checkId);
    if (exactId) {
      const order = await ctx.db.get(exactId);
      if (!order || order.propertyId !== args.propertyId) {
        return { success: true, data: [], message: 'No check found for that ID' };
      }
      if (args.status && order.status !== args.status) {
        return { success: true, data: [], message: 'No check found for that ID with the current filters' };
      }
      if (args.orderType && order.orderType !== args.orderType) {
        return { success: true, data: [], message: 'No check found for that ID with the current filters' };
      }
      if (!owns(order)) {
        return { success: true, data: [], message: 'No check found for that ID' };
      }
      return { success: true, data: [await enrichOrder(ctx, order)], message: null };
    }

    if (checkId.length !== 6) {
      return { success: true, data: [], message: 'No check found for that ID' };
    }

    const indexed = await ctx.db
      .query('restaurantOrders')
      .withIndex('by_propertyId_and_checkSuffix', (q) =>
        q.eq('propertyId', args.propertyId).eq('checkSuffix', checkId),
      )
      .take(50);
    let rows = indexed;
    if (args.status) rows = rows.filter((row) => row.status === args.status);
    if (args.orderType) rows = rows.filter((row) => row.orderType === args.orderType);
    rows = rows.filter((row) => owns(row));
    rows.sort((a, b) => b.openedAt - a.openedAt);
    const data = await Promise.all(rows.map((order) => enrichOrder(ctx, order)));
    return {
      success: true,
      data,
      message:
        data.length === 0
          ? indexed.length > 0
            ? 'No check found for that ID with the current filters'
            : 'No check found for that ID'
          : null,
    };
  },
});

export const backfillOrderCheckSuffix = mutation({
  access: { permission: 'restaurant.read', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query('restaurantOrders')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .paginate({ numItems: 100, cursor: args.cursor ?? null });
    let patched = 0;
    for (const row of page.page) {
      const checkSuffix = checkSuffixFromId(row._id);
      if (row.checkSuffix !== checkSuffix) {
        await ctx.db.patch(row._id, { checkSuffix });
        patched += 1;
      }
    }
    return { done: page.isDone, continueCursor: page.continueCursor, patched };
  },
});

export const createOrder = mutation({
  access: { permission: 'restaurant.create', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    orderType: orderTypeValidator,
    tableId: v.optional(v.id('restaurantTables')),
    reservationId: v.optional(v.id('reservations')),
    guestLabel: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const duty = await requireRestaurantSaleShift(ctx, {
      userId: auth.user._id,
      propertyId: args.propertyId,
    });
    if (duty.ok === false) return { success: false, message: duty.message };

    if (args.orderType === 'room_service' && !args.reservationId) {
      return { success: false, message: 'Room service requires a reservation' };
    }
    if (args.orderType === 'dine_in' && !args.tableId) {
      return { success: false, message: 'Dine-in requires a table' };
    }

    if (args.tableId) {
      const table = await ctx.db.get(args.tableId);
      if (!table || table.propertyId !== args.propertyId || !table.isActive) {
        return { success: false, message: 'Invalid table' };
      }
      if (table.status === 'out-of-service') {
        return { success: false, message: 'Table is out of service' };
      }
      if (table.currentOrderId) {
        return { success: false, message: 'Table already has an open order' };
      }
    }

    if (args.reservationId) {
      const reservation = await ctx.db.get(args.reservationId);
      if (!reservation || reservation.propertyId !== args.propertyId) {
        return { success: false, message: 'Invalid reservation' };
      }
    }

    const now = Date.now();
    const openedAtDateKey = await propertyDateKey(ctx, args.propertyId, now);
    const orderId = await ctx.db.insert('restaurantOrders', {
      propertyId: args.propertyId,
      tableId: args.tableId,
      reservationId: args.reservationId,
      orderType: args.orderType,
      status: 'open',
      serverUserId: duty.shift.userId ?? auth.user._id,
      shiftId: duty.shift._id,
      employeeId: duty.staff._id,
      guestLabel: args.guestLabel?.trim() || undefined,
      subtotal: 0,
      taxAmount: 0,
      totalAmount: 0,
      amountPaid: 0,
      balanceDue: 0,
      openedAt: now,
      openedAtDateKey,
    });
    await ctx.db.patch(orderId, { checkSuffix: checkSuffixFromId(orderId) });

    if (args.tableId) {
      await ctx.db.patch(args.tableId, {
        status: 'occupied',
        currentOrderId: orderId,
        updatedAt: now,
      });
    }

    return { success: true, data: { orderId }, message: 'Order opened' };
  },
});

export const addLine = mutation({
  access: { permission: 'restaurant.update' },
  args: {
    orderId: v.id('restaurantOrders'),
    menuItemId: v.id('restaurantMenuItems'),
    quantity: v.optional(v.number()),
    specialInstructions: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const order = await loadOrderOrThrow(ctx, args.orderId);
    const auth = await requirePermission(ctx, 'restaurant.update', order.propertyId);
    const access = await assertCanWorkOrder(ctx, order, auth.user._id);
    if (access.ok === false) return { success: false, message: access.message };
    if (order.status !== 'open') {
      return { success: false, message: 'Can only add lines to an open check' };
    }
    const qty = args.quantity ?? 1;
    if (!Number.isFinite(qty) || qty <= 0) {
      return { success: false, message: 'Quantity must be greater than 0' };
    }

    const menuItem = await ctx.db.get(args.menuItemId);
    if (
      !menuItem ||
      menuItem.propertyId !== order.propertyId ||
      !menuItem.isActive ||
      !menuItem.isAvailable
    ) {
      return { success: false, message: 'Menu item not available' };
    }

    const now = Date.now();
    const instructions = args.specialInstructions?.trim() || undefined;

    const existing = (await linesForOrder(ctx, args.orderId)).find(
      (line) =>
        line.lineStatus === 'active' &&
        line.menuItemId === args.menuItemId &&
        line.unitPriceSnapshot === menuItem.price &&
        line.prepStatus === 'pending' &&
        (line.specialInstructions ?? undefined) === instructions,
    );

    if (existing) {
      const quantity = existing.quantity + qty;
      await ctx.db.patch(existing._id, {
        quantity,
        lineTotal: quantity * existing.unitPriceSnapshot,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert('restaurantOrderLines', {
        propertyId: order.propertyId,
        orderId: args.orderId,
        menuItemId: args.menuItemId,
        nameSnapshot: menuItem.name,
        unitPriceSnapshot: menuItem.price,
        quantity: qty,
        lineTotal: qty * menuItem.price,
        specialInstructions: instructions,
        lineStatus: 'active',
        prepStatus: 'pending',
        station: menuItem.station,
        createdAt: now,
        updatedAt: now,
      });
    }

    await recomputeOrderTotals(ctx, args.orderId);
    return { success: true, message: 'Line added' };
  },
});

export const adjustLineQuantity = mutation({
  access: { permission: 'restaurant.update' },
  args: {
    orderLineId: v.id('restaurantOrderLines'),
    direction: v.union(v.literal('increase'), v.literal('decrease')),
  },
  returns: v.object({
    success: v.boolean(),
    message: v.string(),
  }),
  handler: async (ctx, args) => {
    const line = await ctx.db.get(args.orderLineId);
    if (!line) return { success: false, message: 'Line not found' };
    const order = await loadOrderOrThrow(ctx, line.orderId);
    const auth = await requirePermission(ctx, 'restaurant.update', order.propertyId);
    const access = await assertCanWorkOrder(ctx, order, auth.user._id);
    if (access.ok === false) return { success: false, message: access.message };
    if (order.status !== 'open') {
      return { success: false, message: 'Can only change quantity on an open check' };
    }
    if (line.lineStatus !== 'active') {
      return { success: false, message: 'Line is not active' };
    }

    if (args.direction === 'increase') {
      const menuItem = await ctx.db.get(line.menuItemId);
      if (
        !menuItem ||
        menuItem.propertyId !== order.propertyId ||
        !menuItem.isActive ||
        !menuItem.isAvailable
      ) {
        return { success: false, message: 'Menu item not available' };
      }
    }

    const now = Date.now();
    const quantity =
      args.direction === 'increase'
        ? Math.round((line.quantity + 1) * 1000) / 1000
        : Math.round((line.quantity - 1) * 1000) / 1000;

    if (quantity <= 0) {
      await ctx.db.patch(line._id, {
        lineStatus: 'voided',
        prepStatus: 'cancelled',
        updatedAt: now,
      });
    } else {
      await ctx.db.patch(line._id, {
        quantity,
        lineTotal: quantity * line.unitPriceSnapshot,
        updatedAt: now,
      });
    }
    await recomputeOrderTotals(ctx, line.orderId);
    return { success: true, message: 'Quantity updated' };
  },
});

export const voidLine = mutation({
  access: { permission: 'restaurant.update' },
  args: { orderLineId: v.id('restaurantOrderLines') },
  handler: async (ctx, args) => {
    const line = await ctx.db.get(args.orderLineId);
    if (!line) return { success: false, message: 'Line not found' };
    const order = await loadOrderOrThrow(ctx, line.orderId);
    const auth = await requirePermission(ctx, 'restaurant.update', order.propertyId);
    const access = await assertCanWorkOrder(ctx, order, auth.user._id);
    if (access.ok === false) return { success: false, message: access.message };
    if (order.status !== 'open') {
      return { success: false, message: 'Can only void lines on an open check' };
    }
    if (line.lineStatus === 'voided') {
      return { success: false, message: 'Line already voided' };
    }
    await ctx.db.patch(args.orderLineId, {
      lineStatus: 'voided',
      prepStatus: 'cancelled',
      updatedAt: Date.now(),
    });
    await recomputeOrderTotals(ctx, line.orderId);
    return { success: true, message: 'Line voided' };
  },
});

export const bumpPrepStatus = mutation({
  access: { permission: 'restaurant.update' },
  args: {
    orderLineId: v.id('restaurantOrderLines'),
    prepStatus: v.optional(prepStatusValidator),
  },
  handler: async (ctx, args) => {
    const line = await ctx.db.get(args.orderLineId);
    if (!line) return { success: false, message: 'Line not found' };
    const order = await loadOrderOrThrow(ctx, line.orderId);
    await requirePermission(ctx, 'restaurant.update', order.propertyId);

    if (order.status !== 'open' && order.status !== 'open_tab') {
      return { success: false, message: 'Order is not open' };
    }
    if (line.lineStatus !== 'active') {
      return { success: false, message: 'Line is not active' };
    }
    if (line.prepStatus === 'cancelled' || line.prepStatus === 'served') {
      return { success: false, message: 'Line prep is already finished' };
    }

    let next: (typeof PREP_FLOW)[number] | 'cancelled';
    if (args.prepStatus) {
      next = args.prepStatus;
    } else {
      const idx = PREP_FLOW.indexOf(line.prepStatus as (typeof PREP_FLOW)[number]);
      if (idx < 0 || idx >= PREP_FLOW.length - 1) {
        return { success: false, message: 'Cannot advance prep status further' };
      }
      next = PREP_FLOW[idx + 1];
    }

    await ctx.db.patch(args.orderLineId, {
      prepStatus: next,
      updatedAt: Date.now(),
    });
    return { success: true, message: `Prep status set to ${next}`, data: { prepStatus: next } };
  },
});

export const voidOrder = mutation({
  access: { permission: 'restaurant.update' },
  args: { orderId: v.id('restaurantOrders') },
  handler: async (ctx, args) => {
    const order = await loadOrderOrThrow(ctx, args.orderId);
    const auth = await requirePermission(ctx, 'restaurant.update', order.propertyId);
    const access = await assertCanWorkOrder(ctx, order, auth.user._id);
    if (access.ok === false) return { success: false, message: access.message };
    if (order.status !== 'open') {
      return { success: false, message: 'Only unpaid open checks can be voided' };
    }
    if (order.amountPaid > 0) {
      return { success: false, message: 'Cannot void a check with payments; settle or pay down first' };
    }
    const now = Date.now();
    const lines = await linesForOrder(ctx, args.orderId);
    for (const line of lines) {
      if (line.lineStatus === 'active') {
        await ctx.db.patch(line._id, {
          lineStatus: 'voided',
          prepStatus: 'cancelled',
          updatedAt: now,
        });
      }
    }
    await ctx.db.patch(args.orderId, {
      status: 'voided',
      subtotal: 0,
      totalAmount: 0,
      balanceDue: 0,
    });
    await clearTableIfLinked(ctx, order.tableId, args.orderId);
    await recordAudit(ctx, {
      propertyId: order.propertyId,
      category: 'finance',
      action: 'finance.void',
      summary: `Voided restaurant check ${order.checkSuffix ?? order._id}`,
      entityType: 'restaurantOrders',
      entityId: order._id,
      actorUserId: auth.user._id,
      changes: { before: { status: order.status, totalAmount: order.totalAmount }, after: { status: 'voided' } },
    });
    return { success: true, message: 'Order voided' };
  },
});

async function settleWithTenders(
  ctx: MutationCtx,
  args: {
    orderId: Id<'restaurantOrders'>;
    tenders: Array<{ paymentMethod: string; amount: number; transactionRefLastDigits?: string }>;
    allowOpenTabOnly?: boolean;
  },
) {
  const order = await loadOrderOrThrow(ctx, args.orderId);
  const auth = await requirePermission(ctx, 'restaurant.update', order.propertyId);
  const access = await assertCanWorkOrder(ctx, order, auth.user._id);
  if (access.ok === false) return { success: false as const, message: access.message };
  if (args.allowOpenTabOnly) {
    if (order.status !== 'open_tab') {
      return { success: false as const, message: 'Order is not an open tab' };
    }
  } else if (order.status !== 'open' && order.status !== 'open_tab') {
    return { success: false as const, message: 'Order is not open for settlement' };
  }

  await recomputeOrderTotals(ctx, args.orderId);
  const fresh = await loadOrderOrThrow(ctx, args.orderId);
  if (fresh.totalAmount <= 0) {
    return { success: false as const, message: 'Add at least one active line before settling' };
  }

  const tenders = args.tenders.filter((t) => Number.isFinite(t.amount) && t.amount > 0);
  if (tenders.length === 0) {
    return { success: false as const, message: 'Enter at least one tender amount' };
  }

  const tenderSum = tenders.reduce((sum, t) => sum + t.amount, 0);
  if (tenderSum > fresh.balanceDue + 0.0001) {
    return { success: false as const, message: 'Tender total exceeds balance due' };
  }

  for (const tender of tenders) {
    if (tender.paymentMethod === 'room_charge' && !fresh.reservationId) {
      return { success: false as const, message: 'Link a reservation before using room charge' };
    }
    const resolvedRef = resolvedTransactionRef(tender.paymentMethod, tender.transactionRefLastDigits);
    if (resolvedRef && 'error' in resolvedRef) {
      return { success: false as const, message: resolvedRef.error };
    }
  }

  const now = Date.now();
  for (const tender of tenders) {
    await insertOrderPayment(ctx, {
      propertyId: fresh.propertyId,
      orderId: args.orderId,
      amount: tender.amount,
      paymentMethod: tender.paymentMethod,
      createdBy: auth.user._id,
      now,
      transactionRefLastDigits: tender.transactionRefLastDigits,
    });
    if (tender.paymentMethod === 'room_charge' && fresh.reservationId) {
      const posted = await applyRoomChargeToReservation(ctx, {
        propertyId: fresh.propertyId,
        reservationId: fresh.reservationId,
        amount: tender.amount,
        createdBy: auth.user._id,
        now,
      });
      if (!posted.success) {
        return { success: false as const, message: posted.message };
      }
    }
  }

  const amountPaid = fresh.amountPaid + tenderSum;
  const balanceDue = Math.max(0, fresh.totalAmount - amountPaid);
  const status = balanceDue > 0.0001 ? 'open_tab' : 'settled';

  const patch: Record<string, unknown> = {
    amountPaid,
    balanceDue,
    status,
  };
  if (status === 'settled') {
    patch.settledAt = now;
    patch.completedAt = now;
  }

  await ctx.db.patch(args.orderId, patch);

  if (status === 'settled') {
    const deducted = await deductInventoryForOrder(ctx, args.orderId);
    if (deducted.success === false) {
      return { success: false as const, message: deducted.message };
    }
    await clearTableIfLinked(ctx, fresh.tableId, args.orderId);
  }

  return {
    success: true as const,
    message: status === 'settled' ? 'Order settled' : 'Partial payment recorded — open tab',
    data: { status, amountPaid, balanceDue },
  };
}

export const settleOrder = mutation({
  access: { permission: 'restaurant.update' },
  args: {
    orderId: v.id('restaurantOrders'),
    tenders: v.array(tenderLineValidator),
  },
  handler: async (ctx, args) => {
    return await settleWithTenders(ctx, {
      orderId: args.orderId,
      tenders: args.tenders,
    });
  },
});

export const payDownTab = mutation({
  access: { permission: 'restaurant.update' },
  args: {
    orderId: v.id('restaurantOrders'),
    tenders: v.array(tenderLineValidator),
  },
  handler: async (ctx, args) => {
    return await settleWithTenders(ctx, {
      orderId: args.orderId,
      tenders: args.tenders,
      allowOpenTabOnly: true,
    });
  },
});

export const markOpenTab = mutation({
  access: { permission: 'restaurant.update' },
  args: { orderId: v.id('restaurantOrders') },
  handler: async (ctx, args) => {
    const order = await loadOrderOrThrow(ctx, args.orderId);
    const auth = await requirePermission(ctx, 'restaurant.update', order.propertyId);
    const access = await assertCanWorkOrder(ctx, order, auth.user._id);
    if (access.ok === false) return { success: false, message: access.message };
    if (order.status !== 'open') {
      return { success: false, message: 'Only an open check can become an open tab' };
    }
    await recomputeOrderTotals(ctx, args.orderId);
    const fresh = await loadOrderOrThrow(ctx, args.orderId);
    if (fresh.totalAmount <= 0) {
      return { success: false, message: 'Add lines before opening a tab' };
    }
    await ctx.db.patch(args.orderId, {
      status: 'open_tab',
      balanceDue: Math.max(0, fresh.totalAmount - fresh.amountPaid),
    });
    return { success: true, message: 'Check held as open tab' };
  },
});
