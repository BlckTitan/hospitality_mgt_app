# Property Dashboard

Canonical spec for `/admin/dashboard`. This is a **permission-gated property health view**: financial P&L / RevPAR plus operational snapshots. It is not signed-in-person work (no “my shift”, “my tasks”). Personal work stays on My profile / My tasks. The broader metrics catalog is `ai/report_analytcs.md`.

P&L and the other operational snapshots live in `app/admin/dashboard/` and `convex/dashboard.ts`. Staff turnover is `getStaffTurnover` in `convex/staff.ts`, calculated in `lib/staffTurnover.ts`, and drawn by `StaffTurnoverPanel` in `app/admin/staff/components/staffTurnover.tsx`. Route gate: `lib/proxy-permissions.ts`.

---

## Post-login routing

The dashboard is **not** a universal home.

| Condition | Destination |
|---|---|
| Authenticated user has `reports.read` | `/admin/dashboard` |
| Authenticated user does not have `reports.read` | `/admin/staff/myProfile` |

`staff.self.read` already allows My profile for any linked login.

Use one helper (`getPostLoginPath` in `lib/route-access.ts`) everywhere the app used to hardcode the dashboard as home:

- `proxy.ts` — `/`, signed-in sign-up, default sign-in `redirect_url`, finished setup
- `app/page.jsx`
- `app/sign-in/[[...sign-in]]/page.tsx`
- `app/setup/property/page.tsx` (new owners have `reports.read`, so they still land on the dashboard)
- `app/unauthorized/page.tsx` primary button (avoids a dashboard loop for staff without `reports.read`)
- `shared/pageHeader.tsx` `parentAdminPath` fallback for two-segment admin paths

Nav (`filterNavByAccess`) already hides Dashboard when `reports.read` is missing. Leave that as-is.

Do **not** special-case `canAccessPath` to open `/admin/dashboard` to every role.

---

## Page permission vs tab permissions

- **Page:** `reports.read` only. Visiting `/admin/dashboard` without it goes to `/unauthorized`.
- **P&L / RevPAR tab:** listed when the user has `reports.financial.read`. Query `getFinancialReport` requires that key. It is not aliased to `reports.read`. Supervisor has `reports.read` and does not have `reports.financial.read`, so the page opens on the first operational tab they can see.
- **Other tabs:** each module’s own read key. Hide the tab and do not run the Convex query when the key is missing so a missing permission never throws.

A custom role can have `reports.read` without `properties.read`. The page must not call `getAllProperties` (that query requires `properties.read`).

---

## Property scope

Add `listAccessibleProperties` in `convex/property.ts`:

- `args: {}`
- Auth via `getAuthContext`
- Load `authContext.propertyIds`
- Return `{ _id, name, currency, timezone }` only

The dashboard property `<select>` uses this query. Local React state is enough for this pass (not a shared app-wide property context).

Failed fetch shows an error, not “No properties yet!”. Empty `propertyIds` shows the empty-property state.

All numbers are for the **selected property**, not the signed-in user.

---

## Tabs

Summaries are tabs (inventory-hub button style). Default tab is **P&L / RevPAR** when `reports.financial.read` is present, otherwise the first permitted operational tab. Only permitted tabs are listed; the active tab’s query runs. Operational panels use the existing hub visual style (borders, KPI tiles, short lists) and link into that hub.

| Tab | Shown when | Data | Link |
|---|---|---|---|
| P&L / RevPAR | `reports.financial.read` | Period P&L + occupancy / ADR / RevPAR / TRevPAR / GOP / GOPPAR | Expenses (ledger) |
| Rooms | `rooms.read` or `reservations.read` | Occupancy counts; today’s arrivals / departures / in-house | Rooms / Reservations |
| Housekeeping | `housekeeping.task.read` | Open / overdue / unassigned counts; up to 5 overdue titles | Housekeeping board |
| Inventory | `inventory.read` | Active items, stock value, low stock, open POs | Inventory hub |
| Beverages today | `fnb.read` (target `beverages.read`) | Today’s POS qty + guest revenue (settled checks + paid open-tab amounts); waste/comps and open stock logs from float; open reorder count if `inventory.read` | POS (`/admin/pos`); stock hub (`/admin/bar-management`) |
| Restaurant today | `restaurant.read` | Today’s restaurant revenue, food cost %, open checks, occupied tables | `/admin/restaurant` |
| Billing | `billing.period.read` | Account count, overdue, due this week | Billing hub |
| Staff | `staff.read` | Employee turnover for the selected month or year | `/admin/staff` |

Do **not** put My shift or My tasks on this page.

**Maintenance reminders** (not a tab): above the tabs, when the user has `maintenance.order.read`, subscribe to `getMaintenanceReminders`. Show open scheduled work orders whose date is inside `reminderDays` (including overdue). Each row links to `/admin/maintenance/edit?order_id=`. Hide the strip when the list is empty. Users without that permission do not run the query.

Leave `app/admin/dashboard/components/sales-summary-charts.tsx` unused. Period bar charts, health KPIs, SKUs, and YoY live on `/admin/bar-management` (`app/admin/bar-management/components/sales-summary-charts.tsx`). Do not chart raw `salesSummaries` SKU rows on the property dashboard.

Money: format with the selected property’s `currency` (same pattern as inventory `formatPropertyMoney`). Period controls use `lib/cashPeriod.ts` (day / week / month / year) in the property timezone.

---

## P&L / RevPAR

`getFinancialReport` in `convex/dashboard.ts`. `reports.financial.read`. Args: `propertyId`, `start`, `end` (cash-period bounds; `end` exclusive). `getRevenueExpenditureTrend` and `getSalesByDayOfWeek` use the same key.

**Revenue**

- Rooms: earned nights of `checked-in` / `checked-out` **overnight** stays. A night earns when it is inside the actual stay and is today or earlier. The nightly amount is the agreed rate: `totalAmount / nights` when that total was discounted, otherwise `rate`. Early checkout is recognized on the shortened stay. Short stays are excluded from sold nights. `onTheBooksRevenue` is confirmed nights from today forward, plus future nights of a guest already in house. It is not part of total revenue, ADR, or RevPAR.
- Short stays: the package `totalAmount` once, on the property-local arrival date, for stays that are checked in or checked out and whose arrival day is today or earlier (`shortStayRevenue`). A visit that crosses midnight is not counted again in the next period. Not part of ADR or sold nights.
- Beverages: settled beverage POS `orders.totalAmount` (plus `amountPaid` on `open_tab`) whose `openedAtDateKey` is in `[start, end)` property-local keys. Stock-implied `userStockLogs.salesValue` is **not** included (avoids double count); it remains on the bar hub as control.
- Restaurant: settled / open_tab `restaurantOrders` totals (`restaurantRevenue`) — do not merge with beverage `orders`.
- Total revenue = rooms + short stays + Beverages (POS) + Restaurant.

**Expenses**

- `expenses` in the period (`by_propertyId_expenseDate`), summed by category: Billing (`utilities`), Inventory (`supplies`), Payroll (`staff`), Maintenance, Other.
- GOP = total revenue − total expenses.

**Room inventory**

- Past dates: every active room.
- Today and later: active rooms whose status is not `out-of-order` or `maintenance`.
- Available room nights = the sum of that count across the period, through today when the selected period is still open. `sellableRooms` on the response is still the count sellable today.
- Occupancy = rooms sold nights / available room nights. Sold nights and available nights both stop at today when the selected period is still open, so remaining dates do not dilute the rate. The same occupancy definition is used by `getLodgingSummary` and `getOccupancyCalendar`.
- ADR = room revenue / rooms sold nights.
- RevPAR = room revenue / available room nights.
- TRevPAR = total revenue / available room nights.
- GOPPAR = GOP / available room nights.
- GOP margin and labor cost % vs total revenue.
- Room revenue, on-the-books revenue, expenses, and labor still use the selected cash-period bounds. `getSalesByDayOfWeek` occupancy uses the same through-today window. `getRevenueExpenditureTrend` still covers the selected bounds.

---

## Staff turnover

`getStaffTurnover` in `convex/staff.ts`. `staff.read` via `tryRequirePermission` on the given property. A missing permission returns `{ success: false, message }` and does not throw. Args: required `propertyId`, `now` (client clock — the query does not read `Date.now()`), optional `start` and `end` (`end` exclusive, same cash-period bounds as P&L).

`propertyId` is the property selected on the calling screen. When `start` and `end` are omitted, use the current calendar year in the property timezone (`cashPeriodBounds`). An incomplete or reversed range returns `{ success: false }`.

The dashboard Staff tab passes the selected property and month or year bounds (default **year**; Previous / Next / This year). The strip at the top of `/admin/staff` passes the same property as the staff list and omits the range, so it is that property’s current year. Both surfaces use `StaffTurnoverPanel`.

The page guide section is `turnover` (`dashboardPageGuide.tsx`).

**Counts** (roster is `staffs` by `by_propertyId`; hire is `dateRecruited`, else `_creationTime`; a termination with no `dateTerminated` is treated as already gone and is not placed in a real period)

- Headcount: employed now (`employed`, `active`, or `on-leave`).
- On leave: `on-leave`, included in headcount.
- Hired: hire instant in `[start, end)`.
- Left: `employmentStatus` is `terminated` and `dateTerminated` is in `[start, end)`.
- Worked: hire is before `end`, and the person had not left before `start`.
- Turnover: leavers ÷ worked, as a percent. A dash means nobody was employed in the period.
- Average tenure: mean time on staff for people employed at `now`.

Department is the stored `department`, otherwise the role map in `convex/lib/shiftHelpers.ts`. The table lists a department only when it has current staff, a hire, or a leaver, in shift-department order. Up to 8 leavers, most recent first, link to `/admin/staff/view?staff_id=`. The query does not return pay.

---

## Queries

Reuse (client `skip` unless permitted):

- `api.inventoryItems.getInventoryDashboard` — `inventory.read`
- `api.billing.listDashboard` — `billing.period.read`
- `api.reorderAlerts.getOpenReorderAlerts` — `inventory.read`

Add slim snapshots in `convex/dashboard.ts`. Do **not** call `getAllRooms` or `getAllReservations` (they join every related document).

### `getFinancialReport`

See **P&L / RevPAR** above.

### `getRoomsSnapshot`

`rooms.read` and/or `reservations.read` via `tryRequirePermission`.

- Room counts by `available` / `occupied` / `out-of-order` / `maintenance` (`rooms` `by_propertyId`)
- Today’s arrivals / departures / in-house from `reservations`, using `propertyTimeZone` and existing date/status indexes
- Up to 5 arrival and 5 departure rows: confirmation number, guest last name, room number, time

### `getHousekeepingSnapshot`

`housekeeping.task.read`.

- Count open / overdue / unassigned from `housekeepingTasks` `by_propertyId` without enriching every row
- Up to 5 overdue titles: `taskType`, room number, `dueAt`

### `getBeveragesTodaySnapshot` (target name; live may still be `getFnBTodaySnapshot`)

`beverages.read` (live code may still check `fnb.read` until migration).

- Today’s `userStockLogs` for the property (index `by_propertyId_logDate` on `userStockLogs`)
- Return `totalQtySold`, `totalRevenue`, `openLogCount`, `finalizedLogCount`
- Property currency/timezone. Do not use `salesSummaries` for this card.
- Drill-through: Bar Management hub for Daily/Weekly/Monthly/Yearly/YoY charts and health KPIs (`getBarHealthMetrics`).

### `getRestaurantTodaySnapshot` (live)

`restaurant.read`. Guest restaurant revenue + food cost % for property-local today; open checks; occupied tables. Drill-through: `/admin/restaurant`. Do not merge with Beverages today / `getFnBTodaySnapshot`.

### `getStaffTurnover`

See **Staff turnover** above. Lives in `convex/staff.ts`, not `convex/dashboard.ts`.

---

## Out of this pass

- Shared persisted property context across Dashboard / Bar / Inventory
- Role-specific landings beyond dashboard vs My profile
- Historical room inventory (out-of-order / maintenance as-of each night)
- Beverage unit cost / pour cost / wastage reasons on the bar hub
