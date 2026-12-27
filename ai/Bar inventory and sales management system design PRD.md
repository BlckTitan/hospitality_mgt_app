# Product Requirements Document
## Bar Management System — Convex Edition

| Field         | Detail                          |
|---------------|---------------------------------|
| Version       | 2.5                             |
| Status        | Implemented. The bar holds the stock. Staff are linked to operate it. |
| Database      | Convex                          |
| Date          | 2026-11-06                      |
| Prepared by   | Product Team                    |

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Goals and Objectives](#2-goals-and-objectives)
3. [Stakeholders and User Roles](#3-stakeholders-and-user-roles)
4. [Functional Requirements](#4-functional-requirements)
   - 4.1 [User Management](#41-user-management)
   - 4.2 [Shift and Stock Tracking — Waiter View](#42-shift-and-stock-tracking--waiter-view)
   - 4.3 [Bar Inventory Management — Store Manager View](#43-bar-inventory-management--store-manager-view)
   - 4.4 [Sales and Performance Analytics — Business Owner View](#44-sales-and-performance-analytics--business-owner-view)
5. [Non-Functional Requirements](#5-non-functional-requirements)
6. [Convex Architecture and Data Model](#6-convex-architecture-and-data-model)
7. [Business Rules](#7-business-rules)
8. [Reporting Requirements](#8-reporting-requirements)
9. [Convex Function Index](#9-convex-function-index)
10. [Assumptions and Constraints](#10-assumptions-and-constraints)
11. [Out of Scope](#11-out-of-scope)
12. [Glossary](#12-glossary)

---

## 1. Executive Summary

The **Bar Management System** is a real-time operations platform built on
**Convex** that digitises and centralises stock tracking, inventory management,
and sales reporting across multiple bar outlets within a single hospitality
premises.

Convex is chosen as the backend for its real-time reactive data model,
TypeScript-first schema enforcement, built-in scheduling (cron jobs), and
transactional mutations — all of which map naturally to the system's core
requirements: live inventory dashboards, immediate reorder alerts, consistent
stock reconciliation, and pre-aggregated reporting.

The system serves three user personas — **waiters/bar staff**, **bar/store
managers**, and **business owners** — through a unified Convex backend that
provides end-to-end type safety, live query subscriptions, and serverless
function execution.

---

## 2. Goals and Objectives

**Primary Goals**

- Enable bar staff to record and reconcile daily stock movements and sales with
  real-time feedback via Convex reactive queries.
- Give store managers live visibility into beverage inventory via subscribed
  Convex queries, with automatic reorder alerts triggered by Convex mutations.
- Provide business owners with multi-dimensional performance dashboards powered
  by pre-aggregated `salesSummaries` documents, updated by Convex scheduled
  mutations (cron jobs).

**Success Metrics**

- Zero unreconciled stock discrepancies at end-of-day, enforced by
  `userStockLogs` mutation validation.
- Stock issued via `storeTransactions` is reflected exclusively on the correct
  calendar day's `userStockLogs` record, with no cross-day contamination.
- Reorder alerts created within one transaction of the stock falling below
  threshold.
- All analytics views load in under two seconds using indexed Convex queries
  against `salesSummaries`.
- No manual data compilation required for any business owner report.

---

## 3. Stakeholders and User Roles

### 3.1 Business Owner / Administrator

Full visibility across all bars, beverages, and staff. Does not manage day-to-day
stock but requires comprehensive reporting.

**Key concerns:** revenue trends, best-performing staff, underperforming
beverages, year-on-year comparisons, cross-bar comparisons.

**Convex access pattern:** Read-only queries against `salesSummaries` using
compound indexes. No mutations required.

### 3.2 Bar / Store Manager

Manages the central store inventory and oversees stock distribution to bars.
Responsible for procurement decisions and reorder management.

**Key concerns:** current inventory levels, stock issued vs. stock on hand,
reorder alerts, beverage replenishment.

**Convex access pattern:** Subscribed queries on `storeInventory` and
`reorderAlerts`. Mutations on `storeTransactions` and `reorderAlerts`.

### 3.3 Waiter / Bar Staff

Linked to a bar, the same way a login is linked to a staff record. The bar holds
the stock and the daily sheet. The person operates that sheet. Department
membership only says they are food and beverage. A department shift is the
hours. A worked shift is this person, this date, this bar, and only someone
already linked to that bar.

**Key concerns:** the bar's opening stock (its last finalized close, or the
quantity an admin entered when the property adopted the system), stock the
store issues to the bar, sales, and the closing count.

**Convex access pattern:** Queries on `barAssignments` and `userStockLogs` for
the bars the caller may operate, for today's `logDate`. The operating row has
`holder: "bar"` and is unique per `(barId, beverageId, logDate)`. `userId` on
that row is the waiter or bartender the sale belongs to. `recordedByUserId` is
the login that entered the count. An administrator is never the salesperson.

### 3.4 Convex Scheduler (System)

Automated background jobs running as Convex cron mutations. Responsible for
aggregating `userStockLogs` into `salesSummaries` on daily, weekly, monthly,
and yearly schedules.

---

## 4. Functional Requirements

### 4.1 User Management

**FR-USR-001** — The system shall maintain a `users` table in Convex with the
following fields: `externalId`, `email`, `name`, `phone` (optional),
`isActive`, `lastLoginAt` (optional), `updatedAt`. The `_id` and
`_creationTime` fields are provided automatically by Convex.

**FR-USR-002** — The `users` table shall define a `by_externalId` index on
`[externalId]` to enable O(log n) auth lookups on every login event.

**FR-USR-003** — The system shall support Single Sign-On (SSO) via an external
authentication provider. On first login, a Convex mutation shall create a `users`
document seeded from the provider's token claims. On subsequent logins, the
mutation shall update `lastLoginAt` using `Date.now()`.

**FR-USR-004** — A `by_email` index shall exist on the `users` table to enforce
email uniqueness at the application layer within the mutation that creates users.

**FR-USR-005** — Inactive users (`isActive: false`) shall be blocked at the
auth layer. All Convex queries and mutations that reference user identity shall
validate `isActive` before proceeding.

---

### 4.2 Shift and Stock Tracking — Waiter View

**Live app:** `shifts` are property-wide staff sessions (`employeeId`), not bar-only. `barId` is required only for food and beverage, and only for a person already linked to that bar (`barAssignments`). Waiters start and end work on **Attendance Tracker** (`startShift` / `endShift`); logging in does not create a shift. Ad-hoc Shift create/Finalize still exists. End shift also drafts payroll Hours. The stock sheet belongs to the bar. See `ai/payroll-implementation.md` for the staff scheduling model.

**FR-SHF-001** — A Convex mutation shall create a `shifts` document when a
waiter begins a working session, recording `userId`, `barId`, `shiftDate`
(ISO 8601 string), `startTime`, and setting `isFinalized: false`.

**FR-SHF-002** — `userStockLogs` records are the bar's daily documents. The
operating key is `(barId, beverageId, logDate)` with `holder: "bar"`. For each
beverage at the bar, a Convex mutation shall create or update that document
for **today's date** (`logDate = current ISO 8601 date string`). The record
shall contain:

| Field              | Source                                                                      |
|--------------------|-----------------------------------------------------------------------------|
| `shiftId`          | The waiter's F&B shift at this bar                                          |
| `userId`           | Waiter or bartender the sale belongs to. Not an administrator.             |
| `recordedByUserId` | Optional. Login that entered the count. An administrator helping a waiter is stored here. |
| `holder`           | `"bar"` on the operating book. Omitted on older personal-float rows.       |
| `barId`            | The bar that holds this stock                                               |
| `beverageId`       | The beverage being tracked                                                  |
| `logDate`          | ISO 8601 date string for today, e.g. `"2026-03-26"`                        |
| `openingStock`     | Previous finalized `closingStock` for the same bar and beverage, or the quantity the admin entered |
| `newStockReceived` | Cumulative qty issued via `storeTransactions` on this day                  |
| `totalStock`       | Computed in mutation: `openingStock + newStockReceived`                     |
| `closingStock`     | Manual entry at end of day                                                  |
| `salesQuantity`    | Computed in mutation: `totalStock − closingStock − waste − comps` |
| `salesValue`       | Computed in mutation: `salesQuantity × beverage.unitPrice`                  |
| `wasteQuantity`    | Optional spill / breakage excluded from sales                               |
| `compQuantity`     | Optional comps / staff drinks excluded from sales                           |
| `unitCostAtSale`   | Snapshotted COGS unit cost at write/finalize                                |
| `cogsValue`        | Disappeared qty × `unitCostAtSale`                                          |
| `isFinalized`      | Set to `false` on creation; `true` after end-of-day reconciliation          |
| `lastUpdatedAt`    | `Date.now()` at time of mutation                                            |

> Derived fields are persisted in the document (not computed at query time) to
> avoid cross-document reads in Convex query functions.

**FR-SHF-003** — The mutation creating or updating a `userStockLogs` document
shall validate that `closingStock <= totalStock`. If the check fails, the
mutation shall throw a `ConvexError` and the document shall not be written.

**FR-SHF-004** — The following indexes on `userStockLogs` shall support
efficient day-scoped queries:

| Index                       | Fields                                 | Use case                                     |
|-----------------------------|----------------------------------------|----------------------------------------------|
| `by_shiftId`                | `[shiftId]`                            | Load all beverage logs for a shift           |
| `by_barId_beverage_date`    | `[barId, beverageId, logDate]`         | Operating lookup — one bar book per beverage/day |
| `by_userId_barId_bev_date`  | `[userId, barId, beverageId, logDate]` | That waiter's row for a beverage on a day |
| `by_userId_barId_date`      | `[userId, barId, logDate]`             | All beverages for a user at a bar on a day   |
| `by_barId_date`             | `[barId, logDate]`                     | All stock at a bar on a given day            |

**FR-SHF-005** — When a waiter finalises their day, a mutation shall set
`isFinalized: true` on the `userStockLogs` document for each beverage.
Finalize is refused while any drink that should have carried onto that day is
missing from the sheet. The same check applies to `finalizeMyToday`,
`finalizeMyPriorDay`, `finalizeUserStockLog`, `finalizeUserStockLogs`, and the
automatic close when every worked shift for that bar and date has ended.
A finalized log cannot be edited until `reopenBarDayForCorrection` sets
`isFinalized: false` and `correctionOpen: true` for that bar and date. That
mutation requires `fnb.stock.reopen`, which is included in F&B FULL.
Staff cannot edit or finalize a correction-open day from My Stock. Finalizing
the log again clears `correctionOpen`.

**FR-SHF-005a** — `updateUserStockLog` may set `newStockReceived` when the caller
has `fnb.stock.received` (included in F&B FULL) and the log is not finalized.
`totalStock` is recomputed as `openingStock + newStockReceived`, then sales,
waste, and comps are derived as usual. This correction does not create a store
issue and does not change `storeInventories.qtyInStore`.

**FR-SHF-006** — The opening stock for a new day's `userStockLogs` entry shall
be the bar's last finalized `closingStock` for that beverage. If no prior
finalized close exists, `openingStock` defaults to `0`. Opening is not taken
from another waiter's personal row.

A drink on the latest earlier sheet carries only when that close is above 0.
A drink that closed at 0 stays off the new sheet and is reported as a zero
close. A drink missing from the latest earlier sheet still carries when its
last finalized close is above 0, so a partial sheet cannot become the next
day's source. `autofillMyToday` and `openMissedBarDay` add every such drink.
If a drink is already on the day with opening 0, nothing received, and no
count or sale yet, the opening is repaired from that previous close. An
existing row that has already received stock or been counted is left as it is.

The day is incomplete while any carry-over drink is absent. My Stock shows
how many of the expected drinks are present and names the missing drinks with
their previous close. Autofill runs again until those drinks are on the sheet
or the remaining drinks cannot be added. The next shift cannot sell or open
today while the previous sheet is unfinalized or incomplete. An open previous
day can be filled from My Stock. A finalized incomplete day must be reopened
in User Stock Logs before the missing drinks can be added.

**FR-SHF-007** — Waiters and bartenders with `beverages.read` use **My Stock
Today** (`/admin/bar-management/my-stock`) for a bar they are linked to, on
their own open shift. An administrator may use the same page, and User Stock
Logs, to enter that bar's count. Queries `getMyTodayStock` and mutations
`addMyTodayBeverage`, `autofillMyToday`, `saveMyClosingStock`, `saveMyClosingStocks`, and
`finalizeMyToday` use the property timezone `logDate` from `propertyDateKey`.
`autofillMyToday` may also fill the previous open day, or a correction-open day
when the caller has `fnb.stock.reopen`.
Sales = Total − Closing − Waste − Comps. **Received** increments only when the
store issues stock (including approve of a stock request).

**FR-SHF-007a** — An administrator with `fnb.stock.reopen` (F&B FULL) and
`fnb.create` may record a bar day that was never written, from **User Stock
Logs**, for one bar and a property-local date before today. `openMissedBarDay`
copies every drink that should carry onto that date, including a drink missing
from the latest earlier sheet whose last finalized close is above 0. Drinks
that closed at 0 are not copied. `addMissedBarBeverage`
adds one drink, including a drink whose opening is 0. Opening is that previous
close. Closing starts equal to opening until the paper count is edited.
`newStockReceived`, waste, and comps stay 0 until edited. The waiter named for
the day must be an active waiter or bartender linked to the bar. The day is
entered oldest first. An earlier open sheet blocks the next one. Finalizing the
sheet writes `salesSummaries` the same way as any other day and, when the next
sheet's opening still matches this close, `updateUserStockLog` moves that next
opening. This does not create POS checks or store issues. While the catch-up
shift is open, the next shift cannot sell or open today. Finalizing or deleting
the last open row on that past date closes the shift.

**FR-SHF-009** — Every stock-sheet sale and every beverage POS check belongs to
a waiter or bartender, meaning a login whose only roles at the property are
Waiter and Bartender, who is linked to the bar and has an F&B shift there.
`resolveBarSalesPerson` (`convex/lib/barSalesPerson.ts`) is the shared check.
`listOnShiftSellers` (`convex/barSales.ts`) feeds the waiter picker.

- A waiter or bartender records only their own sales.
- An administrator is never the salesperson. With one waiter on shift at the
  bar, that waiter is used. With more than one, the administrator must choose.
  With none, the sale is refused until a shift is started.
- No other role may record a sale for the person on shift.
- POS (`createOrder`, `listSellableBeverages`) requires that shift to still be
  open. The stock sheet for that calendar day may still be saved and finalized
  after the shift has ended, and the sale stays with the waiter who worked it.
- `orders.serverUserId` and `orders.employeeId` are that waiter. The payment
  `createdBy` stays the login that settled the check. A card tender stores the
  last 4 RRN digits. Other stores the last 4 digits of the transaction reference.
- `getSalesByUserPeriod` and the hub waiter ranks include only Waiter and
  Bartender logins.

**FR-SHF-008** — Waiters may submit a **stock request**
(`/admin/bar-management/stock-requests`) with one or more beverage lines and an
optional note. Status starts `pending`. Store staff with `inventory.update`
approve a line (creates a store `issue` to the requester for that bar, bumps
`newStockReceived`) or reject the request. Cancelling is allowed only by the
requester while still `pending`. The list keeps Pending and All recent, and
search matches waiter, bar, item, note, or status.

---

### 4.3 Bar Inventory Management — Store Manager View

**FR-INV-001** — The system shall maintain one `storeInventory` document per
beverage. The `by_beverageId` index on this table shall be used to retrieve or
upsert a beverage's inventory record within a single indexed query.

**FR-INV-001a** — Creating a store inventory row (`createStoreInventory`) takes
the beverage, crates on hand (≥ 0), a reorder threshold in bottles, and, when
the crate count is above 0, the price of one crate, bottles per crate, and
optional supply costs (a name and an amount, such as transportation). The row
is inserted at 0 bottles. A crate count above 0 is applied in the same mutation
and recorded as a `storeTransactions` receive with notes "Opening quantity".
Bottles added are crates × bottles per crate. Landed total is crates × price
per crate, plus the supply costs. Bottle cost is that total divided by the
bottles. The receipt stores `packQty`, `packPrice`, `unitsPerPack`,
`supplyCosts`, `qty` (bottles), `unitCost`, and `totalCost`. That purchase sets
`storeInventory.unitCost` to the weighted average landed cost per bottle.
Stock value on the list is bottles on hand times that average. The first
receipt that states bottles per crate saves `beverages.unitsPerPack`; a later
receipt must use the same pack. When the beverage is linked to a catalog item,
that opening quantity is synced onto the Bar store location as an adjustment.
It does not transfer stock out of the storeroom. Zero crates creates the row
only and does not require a price. If the opening bottles are at or below the
reorder threshold, an open reorder alert is created. Editing the row shows
bottle cost and stock value as read-only and updates `reorderThreshold`.
A caller with `inventory.quantity.correct` (included in Inventory FULL) may also set
the bottles on hand. The difference from the current quantity is written as a
`storeTransactions` row with `txnType: "count_adjust"` and notes
"Administrator quantity correction". That write does not change bar
`userStockLogs`.

**FR-INV-002** — When new supplier stock arrives, a Convex mutation shall:
1. Insert a `storeTransactions` document with `txnType: "receive"`, setting both
   `txnDate` (epoch ms) and `txnDateKey` (ISO 8601 date string). A crate receipt
   stores `packQty`, `packPrice`, `unitsPerPack`, and `supplyCosts`, then
   `qty` (bottles), `unitCost` (landed cost per bottle), and `totalCost`
   (crates × price per crate + supply costs).
2. Increment `qtyInStore` by the bottles on the corresponding `storeInventory` document.
3. Set `storeInventory.unitCost` to the weighted average of the bottles already
   on hand and this purchase, then set `lastUpdated` to `Date.now()`.

All of these writes shall occur within the same Convex mutation to guarantee atomicity.

The add and edit transaction forms place Transaction Type beside the quantity
only for an issue. A receive asks for crates, price per crate, bottles per
crate, and supply costs. Each supply cost has a Name and an Amount. A blank
amount is skipped. The form shows bottles, crate goods, supply, landed total,
and bottle cost before save. An issue asks for bottles and does not collect a
cost. Price per crate must be 0 or more. Bottles per crate must be a whole
number of at least 1.

When the beverage is linked to a catalog item, a receive does not create new bottles. It transfers that quantity from the main storeroom (or the location outside the bar that has enough) into the Bar store location, and `qtyInStore` follows that catalog balance. That transfer still stores the entered unit cost and total cost. If the storeroom is short, the receive is refused until a purchase order is received there. Issuing to a bartender and posting a bar count update the same catalog balance. A beverage with no catalog item increments `qtyInStore` by the bottles and updates the average bottle cost from the crate purchase. Bar profit uses that average unless the beverage has `manualUnitCost`. A recipe still costs its ingredients. Purchases do not overwrite `manualUnitCost` or the legacy `unitCost` field.

**FR-INV-003** — When a user collects stock from the store, a Convex mutation
shall:
1. Insert a `storeTransactions` document with `txnType: "issue"`, including
   `barId`, `userId`, `txnDate` (epoch ms), and `txnDateKey` (ISO 8601 date
   string derived from the current date).
2. Decrement `qtyInStore` on the corresponding `storeInventory` document.
3. Look up the `userStockLogs` record for `(userId, barId, beverageId, txnDateKey)`
   using the `by_userId_barId_bev_date` index:
   - If found and `isFinalized: false`: increment `newStockReceived` by `qty`
     and recompute `totalStock = openingStock + newStockReceived`.
   - If not found: create a new `userStockLogs` document for that day, seeding
     `openingStock` from the previous day's `closingStock` (or `0`), and setting
     `newStockReceived = qty`, `totalStock = openingStock + qty`.
   - If found and `isFinalized: true`: throw a `ConvexError` — stock cannot be
     issued to a closed day.
4. Check if `qtyInStore` has fallen to or below `reorderThreshold`. If so, and
   if no `reorderAlerts` document with `status: "open"` exists for that
   `beverageId` (checked via `by_beverageId_status` index), insert a new
   `reorderAlerts` document.

All writes shall occur within the same Convex mutation to guarantee atomicity.

**FR-INV-004** — The store manager's inventory dashboard shall use a subscribed
Convex query on `storeInventory` joined with `beverages` documents, providing
real-time updates whenever any inventory document changes.

**FR-INV-005** — A subscribed Convex query on `reorderAlerts` filtered by
`by_status` index with `status: "open"` shall power the live alert panel for
the store manager.

**FR-INV-006** — Convex mutations shall allow the store manager to transition
a `reorderAlerts` document through its lifecycle: `"open"` → `"acknowledged"`
→ `"resolved"`. Raising a bar purchase order acknowledges each alert on that
order. Cancelling the order, or receiving it while the store is still at or
below the reorder level, sets that alert back to `"open"`. Receiving above
the reorder level resolves it. A manual resolve does not reopen the alert.

**FR-INV-009** — **Bar purchase orders** (`/admin/bar-management/purchase-orders`):
`barPurchaseOrders` + `barPurchaseOrderLines` buy bottles for the bar store.
This is separate from catalog `purchaseOrders` (storeroom items). Open and
acknowledged `reorderAlerts` that are not already on a draft or sent bar
order are listed with a suggested count: bottles needed to reach
`reorderLevel`, or one full reorder level when stock is already at that
level. The ordered `quantity` may differ. `inventory.update` may change that
count or remove an alert line. `inventory.create` without update must keep
every waiting alert at its suggested count. Extra drinks that are not on
alert may be added. Raise saves status `draft` and does not change
`qtyInStore`. Mark sent sets `sent`. Receive posts each line's `quantity` as
a `storeTransactions` `receive` (unit price × quantity, notes naming the
order number, `barPurchaseOrderLineId` set) and sets the order `received`.
A short delivery is recorded by lowering Order qty to the bottles that
arrived before Receive. There is no partial-receive status. If the store is
still at or below the reorder threshold after receipt, the alert opens
again. Cancel from `draft` or `sent` releases linked alerts to `open`.

**FR-INV-007** — **Stock requests:** `stockRequests` + `stockRequestLines`.
Approve line = atomic store issue to `requestedByUserId` at `barId` (same rules
as FR-INV-003). Optional `stockRequestLineId` on the resulting
`storeTransactions` row. Reject sets request `rejected` without moving stock.

**FR-INV-008** — **Store physical count** (`/admin/bar-management/store-count`):
draft `storeCounts` snapshots `bookQty` from `storeInventories`. Staff enter
`countedQty`; variance = counted − book. **Post count** patches
`qtyInStore` to counted, inserts `storeTransactions` with
`txnType: "count_adjust"` (signed qty = variance), and sets status `posted`.
Does not touch waiter float logs.

---

### 4.4 Sales and Performance Analytics — Bar Management hub

**Live page:** `/admin/bar-management` (`beverages.read`; live may still check `fnb.read`). Charts that read
`salesSummaries` also need `reports.read`. Reorder tiles need `inventory.read`.
The property dashboard Beverages today tab stays a **today snapshot** and links here — it
does not host these charts. Spec: `ai/dashboard.md`, `ai/pageSetup.md`.

**Sales identity:** `salesQuantity = totalStock − closingStock − waste − comps`
(stock that disappeared at selling price `beverage.unitPrice`, after excluding
recorded waste and comps). Pour cost % = `totalCogs / totalRevenue` from
snapshotted `cogsValue`.

**FR-ANA-001** — Cron jobs in `convex/crons.ts` paginate finalized
`userStockLogs` into `salesSummaries`: daily `0 1 * * *`, weekly Monday
`0 2 * * 1`, monthly `0 3 1 * *`, yearly `0 4 1 1 *` (functions in
`convex/cron.ts`). Dates use the property timezone (`propertyDateKey` /
`localDayBounds`), not UTC.

**FR-ANA-002** — Hub period control: **Daily / Weekly / Monthly / Yearly /
YoY**. Daily–yearly use the current `periodKey` for that `periodType`. YoY is
year-to-date through the current property month versus the same months last
year (`getYearOnYearOverview`).

**FR-ANA-003** — Layout (top to bottom):
1. Commercial KPIs: Total Revenue, Gross Profit, Gross Margin / Pour cost %,
   Waste & comps, Total Quantity Sold, Active Bars, Active Staff. YoY adds
   `% vs last year YTD` on revenue and qty.
2. Health KPIs from `getBarHealthMetrics` (`convex/barHealth.ts`, `beverages.read`):
   stock days finalized (waiter–bar–day sessions), open reorders + oldest age,
   stale reorders (open or acknowledged ≥ 24h), open stock requests, latest
   posted store count net variance, revenue per waiter-shift.
   Yearly/YoY finalization uses the last 30 `userStockLogs` days; commercial
   yearly/YoY SKU and waiter totals prefer `salesSummaries`.
3. Tabs (dashboard Button style; only the active chart mounts): Bar Performance,
   Top Performers (chart plus shifts / revenue / per-shift table), Revenue
   Trend, Sales by Category, SKU Performance (top 5 and slowest 5 by revenue).
4. Open reorder alerts table (`getOpenReorderAlerts`) and open stock requests
   summary.

**FR-ANA-004** — Bar comparison: `getSalesByBarPeriod` groups current-period
`salesSummaries` (`by_propertyId_periodType_periodKey`) by `barId`.

**FR-ANA-005** — Waiter comparison: `getSalesByUserPeriod` groups the same
rows by `userId`, and keeps only Waiter and Bartender logins. Health ranks
those waiters by revenue per shift, not raw total. An administrator who entered
the count does not appear.

**FR-ANA-006** — Revenue trend: `getRevenueTrend` returns the last N
`periodKey`s (daily 7, weekly 7, monthly 7, yearly up to 5). YoY trend is two
monthly series (this year vs last year).

**FR-ANA-007** — Category mix and SKU ranks use current-period summaries or
live logs (health). Pour cost % and gross profit use snapshotted COGS on
`salesSummaries` / logs. Average check and RevPASH are **not** on this hub
(no covers).

**FR-ANA-008** — Issue and receive are single mutations that **validate then
write** (throw on failure). Editing or deleting an issue reverses
`userStockLogs` and store qty. Editing or deleting a receive reverses its
quantity and, when it carried a unit cost, its effect on the average bottle cost.
Issue requires bar, user, existing inventory, and a bottle quantity. A crate
receive requires crates, a price per crate of 0 or more, and bottles per crate.
Inventory create saves crates on hand; a crate count above 0 is an opening
receive with that landed bottle cost and its total cost. Later quantity changes
are receive, issue, or a posted store count. Editing the inventory row does not
change quantity or bottle cost.

---

## 5. Non-Functional Requirements

### 5.1 Performance

**NFR-PERF-001** — All Convex query functions used in dashboards shall target
execution under 100ms by relying exclusively on indexed lookups — no full table
scans via `.collect()` on large tables.

**NFR-PERF-002** — `salesSummaries` aggregation shall be performed in scheduled
Convex mutations (cron), not in user-facing query functions, to ensure read
latency stays constant regardless of historical data volume.

**NFR-PERF-003** — For large aggregation jobs (e.g. yearly rollups), the Convex
mutation shall paginate over `userStockLogs` using `.paginate()` rather than
`.collect()` to stay within Convex's document read limits per transaction.

**NFR-PERF-004** — The `by_userId_barId_bev_date` compound index on
`userStockLogs` shall be used for all day-scoped stock update lookups initiated
by `storeTransactions` mutations, ensuring O(log n) resolution of the target
record without table scans.

### 5.2 Real-Time

**NFR-RT-001** — The store manager's inventory dashboard and reorder alert panel
shall use Convex reactive queries (`useQuery` on the client) so that any
inventory change is reflected in the UI without polling.

**NFR-RT-002** — Waiter stock log changes shall be reflected in real-time for
any manager viewing the same day's progress, via subscribed queries filtered by
`barId` and `logDate`.

### 5.3 Security

**NFR-SEC-001** — All Convex query and mutation functions shall validate the
caller's identity via `ctx.auth.getUserIdentity()`. Functions shall throw if the
identity is absent or if the user's role does not permit the action.

**NFR-SEC-002** — The `users` table `externalId` shall be the sole bridge
between the external auth provider and Convex documents. JWT tokens shall never
be stored in Convex.

**NFR-SEC-003** — Row-level scoping shall be enforced in Convex functions: waiter
queries shall always filter by the caller's `userId` and the current `logDate`
to prevent cross-user and cross-day data access.

**NFR-SEC-004** — Convex environment variables shall store all secrets (e.g.
auth provider keys). No secrets shall appear in schema or function source code.

### 5.4 Reliability

**NFR-REL-001** — All multi-step stock operations (issue stock + update inventory
+ update `userStockLogs` + check reorder) shall occur within a single Convex
mutation, leveraging Convex's serialisable transaction guarantees to prevent
partial writes.

**NFR-REL-002** — The cron job for `salesSummaries` aggregation shall be
idempotent — re-running it for the same period shall update existing summary
documents rather than creating duplicates. A compound lookup using
`by_barId_beverage_period` shall detect existing records before inserting.

**NFR-REL-003** — The `issueStock` mutation shall be idempotent with respect to
`userStockLogs`: if a record for `(userId, barId, beverageId, logDate)` already
exists and is not finalized, the mutation shall patch it rather than insert a
duplicate.

### 5.5 Scalability

**NFR-SCA-001** — The schema design shall support the addition of new bars,
beverages, and users without schema migrations. New `bars` and `beverages`
documents can be inserted at runtime.

**NFR-SCA-002** — Indexes are defined at schema time. Any new reporting dimension
that requires a new index shall be introduced via a schema update and a
`npx convex deploy`.

---

## 6. Convex Architecture and Data Model

### 6.1 Tables

| Convex Table        | Role                                                                    |
|---------------------|-------------------------------------------------------------------------|
| `bars`              | Physical bar outlets                                                    |
| `beverages`         | Drink products                                                          |
| `users`             | All platform users (waiters, managers, admins)                          |
| `shifts`            | Working sessions per user per bar                                       |
| `userStockLogs`     | **Daily**, per-user, per-bar, per-beverage stock and sales reconciliation |
| `storeInventory`    | Live central store balance per beverage (1:1 with beverages)            |
| `storeTransactions` | Audit log of all stock movements; drives `userStockLogs` updates        |
| `reorderAlerts`     | System-generated low-stock notifications                                |
| `barPurchaseOrders` | Draft / sent / received / cancelled orders for bar-store bottles        |
| `barPurchaseOrderLines` | One beverage line: suggested count, ordered count, unit price      |
| `salesSummaries`    | Pre-aggregated sales data for reporting                                 |

### 6.2 System Fields

Convex automatically adds the following to every document:

| Field            | Type     | Description                            |
|------------------|----------|----------------------------------------|
| `_id`            | `Id<T>`  | Globally unique document identifier    |
| `_creationTime`  | `number` | Epoch ms timestamp at document creation|

These fields are never declared in `convex/schema.ts`.

### 6.3 Timestamp Convention

All application-managed timestamps (e.g. `lastLoginAt`, `lastUpdatedAt`,
`lastUpdated`, `txnDate`, `alertedAt`) are stored as `number` (milliseconds
since epoch via `Date.now()`). Calendar dates (e.g. `shiftDate`, `logDate`,
`txnDateKey`) and clock times (e.g. `startTime`, `endTime`) are stored as ISO
8601 strings to preserve timezone-independent semantics and enable direct string
comparison in indexed queries.

### 6.4 Daily Stock Log Identity

Each `userStockLogs` document is uniquely identified by the composite key
`(userId, barId, beverageId, logDate)`. This natural key is enforced at the
application layer by the `issueStock` mutation, which uses the
`by_userId_barId_bev_date` index to check for an existing record before
inserting. No two documents may share the same combination of these four fields.

### 6.5 storeTransactions → userStockLogs Update Flow

When an `"issue"` transaction is recorded, the mutation follows this flow:

```
storeTransactions "issue" created (txnDateKey = today's ISO date)
  │
  ├─► storeInventory.qtyInStore  −= qty
  │
  └─► userStockLogs lookup by (userId, barId, beverageId, txnDateKey)
          │
          ├── Found, isFinalized: false  →  patch newStockReceived += qty
          │                                        totalStock = openingStock + newStockReceived
          │
          ├── Not found                  →  insert new record for today
          │                                        openingStock = last finalized close (or 0)
          │                                        newStockReceived = qty
          │                                        totalStock = openingStock + qty
          │
          └── Found, isFinalized: true   →  throw ConvexError (day is closed)
```

This guarantees that stock issued on Wednesday updates **only** Wednesday's log.
Tuesday's record is never touched once finalized.

### 6.6 Aggregation Strategy

Convex enforces limits on documents read per transaction. The `salesSummaries`
table exists to pre-aggregate data so that reporting queries remain O(1) against
indexes rather than O(n) table scans. The cron-based aggregation pipeline reads
finalized `userStockLogs` records filtered by `logDate`:

```
Finalized userStockLogs (by logDate) → salesSummaries (daily)
                                     → salesSummaries (weekly)   [Monday cron]
                                     → salesSummaries (monthly)  [1st of month cron]
                                     → salesSummaries (yearly)   [1st Jan cron]
```

### 6.7 Referential Integrity

Convex does not enforce foreign key constraints at the database level.
Referential integrity is the responsibility of mutation functions:

- Before inserting a `shifts` document, the mutation validates that the
  referenced `userId` and `barId` documents exist and are active.
- Before inserting a `userStockLogs` document, the mutation validates `shiftId`,
  `userId`, `barId`, and `beverageId`, and checks for an existing record with
  the same `(userId, barId, beverageId, logDate)` to prevent duplicates.
- Before inserting a `storeTransactions` document, the mutation validates
  `beverageId`, and `userId`/`barId` if present.
- Deletion of `bars` or `beverages` documents is blocked by mutation logic if
  related documents exist.

---

## 7. Business Rules

**BR-001** — Each bar must have at least one active user assigned before a shift
can be created. The shift creation mutation shall verify this.

**BR-002** — A user may work at most one active (non-finalized) shift per bar at
any given time. The mutation shall query `by_userId_date` before inserting a
new shift.

**BR-003** — A store issue increments `newStockReceived` and decrements store
inventory in the same mutation. A correction by a caller with
`fnb.stock.received` may set `newStockReceived` on an open log without a store
issue. That path does not change store inventory. A store issue still cannot
change a finalized day or a day reopened for correction.

**BR-003a** — When a beverage has `inventoryItemId`, receiving it into the bar
moves that catalog item from the main storeroom to the Bar store location.
The bar shelf quantity (`qtyInStore`) follows the Bar store balance. Issuing
or counting the shelf updates that same catalog balance. Buy the product once,
on a catalog purchase order into the storeroom, then receive it into the bar.
Beverages with no catalog item are bought on a bar purchase order
(`barPurchaseOrders`) and received straight into `storeInventories`.

**BR-003b** — Raising a bar purchase order does not change store quantity.
Receive posts the ordered bottle count. Before Receive, set Order qty to the
bottles that arrived when the delivery is short. The order then becomes
`received` for that count. Stock still at or below the reorder threshold
opens the reorder alert again.

**BR-004** — A `reorderAlerts` document of status `"open"` shall be created at
most once per beverage. The mutation shall check `by_beverageId_status` before
inserting a new alert. An alert linked to a draft or sent bar purchase order
is not offered on a second order.

**BR-005** — `salesQuantity` shall never be negative. A negative computed value
shall cause the mutation to throw a `ConvexError`, preventing the document write.

**BR-006** — `salesSummaries` aggregation shall only process `userStockLogs`
documents where `isFinalized: true`.

**BR-007** — A beverage with `isActive: false` shall not appear in new daily
stock log templates. The query that returns available beverages for a day's log
shall filter using the `by_isActive` index.

**BR-008** — `salesSummaries` upsert logic shall use `periodKey` + `barId` +
`beverageId` + `userId` + `periodType` as the natural composite key to detect
duplicates. An existing record shall be patched (`ctx.db.patch`), not replaced,
to preserve `_creationTime`.

**BR-009** — A `storeTransactions` mutation with `txnType: "issue"` shall never
update a `userStockLogs` record whose `isFinalized` flag is `true`. The mutation
shall throw a `ConvexError` if this condition is detected, and no writes shall
occur.

**BR-010** — `logDate` on `userStockLogs` and `txnDateKey` on
`storeTransactions` are the property-local calendar date (`propertyDateKey` /
`localDayBounds` + `propertyTimeZone`). Do not persist a client-supplied date
without validating it against that server date.

---

## 8. Reporting Requirements

| Report Name                  | Source                                                         | Audience       | Period                                |
|------------------------------|----------------------------------------------------------------|----------------|---------------------------------------|
| Daily stock reconciliation   | `userStockLogs` `by_userId_barId_date` / My Stock Today        | Waiter         | Property-local `logDate`              |
| Bar daily stock overview     | `userStockLogs` `by_barId_date`                                | Store Manager  | Per day                               |
| Inventory status             | `storeInventories`                                             | Store Manager  | Real-time                             |
| Stock movement log           | `storeTransactions`                                            | Store Manager  | Date range                            |
| Open reorder alerts          | `reorderAlerts` `by_propertyId_status`                         | Store Manager  | Real-time                             |
| Bar purchase orders          | `barPurchaseOrders` `by_propertyId_and_orderDate`              | Store Manager  | Real-time                             |
| Open stock requests          | `stockRequests` pending                                        | Store Manager  | Real-time                             |
| Store count variance         | Latest posted `storeCounts.netVarianceQty`                     | Store Manager  | Per count                             |
| Hub commercial KPIs          | `getSalesByBarPeriod` / `getSalesByUserPeriod`                 | Beverages + reports  | Daily / Weekly / Monthly / Yearly / YoY |
| Hub health KPIs + SKUs       | `getBarHealthMetrics` (`userStockLogs` + optional summaries)   | `beverages.read`     | Same period control                   |
| Sales by bar / user          | `salesSummaries` `by_propertyId_periodType_periodKey`          | `reports.read` | Current period key                    |
| Revenue trend                | `getRevenueTrend`                                              | `reports.read` | Last N keys; YoY monthly overlay      |
| Year-on-year YTD             | `getYearOnYearOverview` (monthly summaries Jan–current month)  | `reports.read` | This year vs last year YTD            |
| SKU top / slowest            | Health query ranks by revenue                                  | `beverages.read`     | Current period                        |

---

## 9. Convex Function Index

The following Convex functions shall be implemented. All files reside in the
`convex/` directory.

### Queries (`query`)

| Function                         | File                         | Description                                                       |
|----------------------------------|------------------------------|-------------------------------------------------------------------|
| `getBarHealthMetrics`            | `convex/barHealth.ts`        | Finalization, reorders, revenue/shift, SKU ranks, YoY deltas      |
| `getSalesByBarPeriod`            | `convex/salesSummaries.ts`   | Current period grouped by bar                                     |
| `getSalesByUserPeriod`           | `convex/salesSummaries.ts`   | Current period grouped by waiter or bartender only                |
| `getRevenueTrend`                | `convex/salesSummaries.ts`   | Last N period keys (daily/weekly/monthly/yearly)                  |
| `getYearOnYearOverview`          | `convex/salesSummaries.ts`   | Monthly this year vs last year through current month              |
| `getSalesSummaries`              | `convex/salesSummaries.ts`   | Filtered summary rows (category mix)                              |
| `getOpenReorderAlerts`           | `convex/reorderAlerts.ts`    | Open alerts with beverage + qty in store                          |
| `listBarPurchaseOrders` / `getBarPurchaseOrder` | `convex/barPurchaseOrders.ts` | Bar supply orders and lines                    |
| `suggestSupplyLines`         | `convex/barPurchaseOrders.ts` | Waiting alerts with suggested bottle counts                       |
| `listOrderableBeverages`     | `convex/barPurchaseOrders.ts` | Active drinks that can be added to a bar order                    |
| `getMyTodayStock`                | `convex/userStockLogs.ts`    | Bar sheet for the property-local day                              |
| `listOnShiftSellers`             | `convex/barSales.ts`         | Waiters on shift; administrator must choose when there are several |
| `listStockRequests`              | `convex/stockRequests.ts`    | Pending / filtered stock requests with lines. The page searches waiter, bar, item, or status. |
| `getActiveStoreCount`            | `convex/storeCounts.ts`      | Draft or latest count with book/counted lines                     |

Legacy names `convex/analytics.ts`, `convex/stockLogs.ts`, and `convex/alerts.ts`
are not used. CRUD lives in `convex/bars.ts`, `convex/beverages.ts`,
`convex/userStockLogs.ts`, `convex/storeInventories.ts`,
`convex/storeTransactions.ts`, `convex/stockRequests.ts`, `convex/storeCounts.ts`,
`convex/barPurchaseOrders.ts`.

### Mutations (`mutation`)

| Function                         | File                    | Description                                                                                    |
|----------------------------------|-------------------------|------------------------------------------------------------------------------------------------|
| `upsertUserFromSSO`              | `convex/users.ts`       | Creates or updates a user on SSO login                                                         |
| `createShift`                    | `convex/shifts.ts`      | Opens a new shift for a user at a bar                                                          |
| `finalizeShift`                  | `convex/shifts.ts`      | Sets `isFinalized: true` on a shift and all its `userStockLogs` records                        |
| `createUserStockLog` / `updateUserStockLog` | `convex/userStockLogs.ts` | Manager upsert of a stock log with validation |
| `receiveStock` / `issue`         | `convex/storeTransactions.ts` | Create receive/issue; issue applies to today's stock log; may open reorder alert |
| `update` / `delete` transaction  | `convex/storeTransactions.ts` | Reverse prior issue/receive effects on inventory and logs          |
| `acknowledgeReorderAlert`        | `convex/reorderAlerts.ts`     | Transitions alert to `"acknowledged"`                              |
| `resolveReorderAlert`            | `convex/reorderAlerts.ts`     | Transitions alert to `"resolved"`                                  |
| `createBarPurchaseOrder`         | `convex/barPurchaseOrders.ts` | Draft order; acknowledges alerts on its lines                      |
| `updateBarPurchaseOrder`         | `convex/barPurchaseOrders.ts` | Edit supplier, notes, and counts while draft or sent (`inventory.update`) |
| `setBarPurchaseOrderStatus`      | `convex/barPurchaseOrders.ts` | `sent` or `cancelled` (cancel reopens linked alerts)               |
| `receiveBarPurchaseOrder`        | `convex/barPurchaseOrders.ts` | Posts each line into the bar store and closes the order            |
| `saveMyClosingStock`             | `convex/userStockLogs.ts`     | Waiter closing count for today                                     |
| `finalizeMyToday`                | `convex/userStockLogs.ts`     | Finalizes the waiter's today logs                                  |
| `createStockRequest` / `cancel`  | `convex/stockRequests.ts`     | Waiter replenishment request                                       |
| `approveStockRequestLine` / `rejectStockRequest` | `convex/stockRequests.ts` | Approve = issue; reject closes request |
| `startStoreCount` / `saveStoreCountLines` / `postStoreCount` | `convex/storeCounts.ts` | Draft → post count adjusts |

### Scheduled Mutations (`internalMutation` + `cron`)

| Function                         | File                    | Schedule           | Description                                                      |
|----------------------------------|-------------------------|--------------------|------------------------------------------------------------------|
| `aggregateDailySummaries`        | `convex/cron.ts`        | Daily at 01:00     | Rolls up finalized `userStockLogs` (by `logDate`) into daily summaries |
| `aggregateWeeklySummaries`       | `convex/cron.ts`        | Monday at 02:00    | Rolls daily → weekly summaries                                   |
| `aggregateMonthlySummaries`      | `convex/cron.ts`        | 1st of month 03:00 | Rolls daily → monthly summaries                                  |
| `aggregateYearlySummaries`       | `convex/cron.ts`        | 1st Jan 04:00      | Rolls monthly → yearly summaries                                 |

---

## 10. Assumptions and Constraints

- The data model supports any number of active bars at a property.
- Each waiter works at one bar per Beverages shift. Multi-bar shifts are out of scope.
- One `userStockLogs` document exists per `(barId, beverageId, logDate)` for the
  bar's book. `userId` names the waiter or bartender that day's sales belong
  to. Several shifts by that waiter at the same bar share that row.
- Beverage selling price is `unitPrice` at log time. Purchase cost is separate.
  A crate receipt and an opening crate count above 0 store the landed bottle
  cost: (crates × price per crate + supply costs) / bottles. Store inventory
  keeps the weighted average of that bottle cost. Pour cost on the hub uses
  snapshotted COGS. That COGS is the store average unless the beverage has a
  manual unit cost, or a recipe.
- The bar module does not process payments or customer-facing orders. Sales
  volume is inferred from stock counts.
- `logDate` and `txnDateKey` are property-local dates from `propertyDateKey`.
  Client-supplied date overrides are not permitted without server validation.
- Convex document read limits apply. Aggregation jobs paginate. Health metrics
  cap logs per day (`take(80)`).

---

## 11. Out of Scope

The following are explicitly excluded from v1 of the **stock-control** module:

- Customer-facing ordering or point-of-sale tickets (sales ≠ POS covers). Guest tickets and cash-up live under POS (`/admin/pos`, `/admin/pos/cash-up`); shortage follow-up under Staff liabilities (`/admin/bar-management/liabilities`) — see `ai/prd.md` / `ai/pageSetup.md`.
- Comps and wastage as a separate accounting ledger beyond the quantities already stored on the daily stock sheet
- Average check and RevPASH (no guest/seat counts)
- Integration with external accounting software (QuickBooks, Sage, etc.)
- Bar restock as Task Assignment (`reorderAlerts` stay on this module)
- Native mobile apps (iOS/Android); mobile-responsive web is sufficient
- Full-text search on beverage names
- Auto-creating staff liabilities from store-count variance (manual liability entry only in v1)

---

## 12. Glossary

| Term                  | Definition                                                                                                    |
|-----------------------|---------------------------------------------------------------------------------------------------------------|
| `_id`                 | Convex auto-generated unique document identifier of type `Id<"tableName">`.                                   |
| `_creationTime`       | Convex auto-generated epoch ms timestamp added to every document.                                             |
| Bar                   | A physical outlet within the premises where beverages are sold.                                               |
| Beverage              | Any drink product tracked by the system.                                                                      |
| Closing Stock         | Physical count of unsold units remaining at end of a day.                                                     |
| Convex Cron           | A scheduled Convex mutation in `convex/crons.ts` via `crons.cron(...)`.                                       |
| Convex Index          | A `.index("name", ["field"])` declaration on a table used for O(log n) filtered queries.                      |
| Convex Mutation       | A Convex server function that reads and writes data atomically within a serialisable transaction.             |
| Convex Query          | A Convex server function that reads data reactively; clients subscribe and receive live updates.               |
| `Date.now()`          | The standard way to record the current epoch ms timestamp within a Convex mutation.                           |
| Issue                 | A `storeTransactions` record with `txnType: "issue"` — stock moved from store to a bar/user.                  |
| `logDate`             | ISO 8601 date string (e.g. `"2026-03-26"`) stored on `userStockLogs` identifying the calendar day the record covers. |
| Opening Stock         | The bar's last **finalized** `closingStock` for that beverage, or 0. The stock stays with the bar when the waiter changes. |
| Salesperson           | The waiter or bartender on shift at the bar. An administrator may enter the sale and is stored on `recordedByUserId`, not as the salesperson. |
| `periodKey`           | A string encoding the summary period: `"YYYY-MM-DD"` (daily), `"YYYY-WNN"` (weekly), etc.                    |
| Receive               | A `storeTransactions` record with `txnType: "receive"` — stock received from a supplier. A crate receipt records crates, crate price, bottles per crate, supply costs, bottles added, and the landed bottle cost. |
| Stock value           | Bottles on hand times the store row's average bottle cost.                                          |
| Supply cost           | A named amount on a receipt, such as transportation. Added once to that receipt's crate total before dividing by bottles. |
| Total cost            | Crates × price per crate, plus supply costs, for that receipt.                                       |
| Bottle cost           | Landed cost of one bottle. Store inventory keeps the weighted average of crate purchases. A manual unit cost on the beverage replaces it for profit. |
| Reorder Alert         | A `reorderAlerts` document created when a beverage's `qtyInStore` falls to or below `reorderThreshold`.       |
| Bar purchase order    | An order for bar-store bottles (`barPurchaseOrders`). Raising it saves a draft. Receive is what adds stock. A short delivery is a lower Order qty before Receive. |
| Sales Quantity        | `totalStock − closingStock`; units that left stock that day (sold, spilled, or uncounted). Persisted in `userStockLogs`. |
| YoY                   | Hub period: this year YTD through the current property month vs the same months last year. |
| Sales Summary         | A pre-aggregated `salesSummaries` document covering a bar, user, beverage, and time period.                   |
| Shift                 | A working session, represented as a `shifts` document, assigned to one user at one bar on one date.           |
| SSO                   | Single Sign-On. Users authenticate via an external provider; `externalId` links the provider identity to Convex. |
| Store Inventory       | The `storeInventory` table; one document per beverage holding the live central store balance.                  |
| Total Stock           | `openingStock + newStockReceived`; total available to a user during a day. Persisted in `userStockLogs`.       |
| `txnDateKey`          | ISO 8601 date string (e.g. `"2026-03-26"`) stored on `storeTransactions`; used to locate the correct day's `userStockLogs` record without timestamp arithmetic. |
| User                  | Any platform user — waiter, manager, or administrator — represented as a `users` document.                    |
| `v.id("table")`       | Convex's typed foreign key validator referencing a document in the named table.                               |
| `v.optional(...)`     | Convex validator wrapper indicating a field may be absent (equivalent to TypeScript `field?: T`).             |
