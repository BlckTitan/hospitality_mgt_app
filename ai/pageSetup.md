# Page Setup & Data Fetching Requirements
## Hospitality Management Suite

This document outlines which entities should have dedicated pages and the data fetching requirements for each page.

## Rendering Strategy Legend

- **SSR (Server-Side Rendering)**: Data fetched on each request, always fresh, requires authentication
- **SSG (Static Site Generation)**: Pre-rendered at build time, best for rarely-changing content
- **ISR (Incremental Static Regeneration)**: Pre-rendered with periodic revalidation, balances freshness and performance

---

## App header

The signed-in admin chrome (`shared/navigation.tsx`) shows a notification bell for management roles only. It is not its own route.

**Data fetching:** `api.notifications.listForCurrentUser` with no client property id. The query uses the signed-in user and returns `{ visible, unread, items }`. `visible` is false for floor roles, so the icon is not rendered. `unread` is true when any managed property has a notification newer than that user's `notificationCursors.seenAt`.

**On click:** open the list (title, message, time). The open calls `api.notifications.markSeen`, which sets `seenAt` to now for each property the user manages. The red dot clears. The messages stay. A message link follows `href` to the staff, purchase order, maintenance, stock request, inventory task, store count, housekeeping, or bills page.

**Rendering:** client subscription. The list updates when a new row is inserted.

---

## Core Platform Pages

### 1. Properties Page (`/properties`)
**Purpose**: Manage multiple properties (multi-tenant support)

**Data Fetching:**
- Fetch all `Property` records, then page them in the table like Store transactions. Serial numbers continue across pages.
- Filter by `isActive` status and `country`
- Include summary counts:
  - Total rooms per property
  - Total active reservations
  - Total employees
- Sort by: name, createdAt, updatedAt

**Related Entities to Include:**
- None (standalone entity)

**Rendering Strategy: SSR**
- **Reason**: Requires authentication (admin-only), data changes frequently (new properties, status updates), includes real-time counts that need current data, user-specific view based on permissions

---

### 2. Property Settings Page (`/properties/[propertyId]/settings`)
**Purpose**: Configure individual property settings

**Data Fetching:**
- Fetch single `Property` by `propertyId`
- Include all property attributes
- **Country is required** on create/setup (ISO 3166-1 alpha-2). Saving country the first time seeds Payroll settings (`payrollSettings`) and statutory Pay item types (`payItemTypes`) from that country’s jurisdiction pack.
- Changing country is blocked if any Payroll is `approved`, `processed`, or `paid`.
- Fetch related `Integration` records for this property
- Fetch `UserRole` records to show assigned users/roles
- Fetch Payroll settings (`payrollSettings`; jurisdiction pack snapshot)

**Related Entities to Include:**
- `Integration` (where `propertyId` matches)
- `UserRole` (where `propertyId` matches) with joined `User` and `Role`
- Payroll settings (`payrollSettings`, 1:1)

**Rendering Strategy: SSR**
- **Reason**: Requires authentication and authorization (property admin), settings change frequently, includes sensitive configuration data, user-specific access control

---

### 3. Users Page (`/admin/user`)
**Purpose**: Manage system users and Clerk invitations

**Data Fetching:**
- Fetch all `User` records, scoped to properties the caller can `users.read`, then page them in the table like Store transactions. Serial numbers continue across pages.
- Fetch `pendingInvites` (pending / expired / revoked / accepted history) the same way.
- Filter by: `isActive`, email, name
- Sort by: name, email, lastLoginAt

**Related Entities to Include:**
- `Employee` (where `userId` matches, optional)
- `PendingInvite` with joined `Role` and inviter `User`

**Create path:** Invite User (Clerk). Required fields: email, `roleId` (from defined Roles), `propertyId`. On accept, a `UserRole` is created. Existing Clerk emails cannot be invited again.

**Rendering Strategy: SSR**
- **Reason**: Requires authentication (admin-only), contains sensitive user data, user list changes frequently, includes real-time status (lastLoginAt), permission-based filtering

---

### 4. User Detail Page (`/admin/user/edit`)
**Purpose**: View/edit individual user details and property access

**Data Fetching:**
- Fetch single `User` by `userId`
- Fetch related `Employee` record (if exists)
- Fetch this user's `UserRole` records with joined `Role` and `Property` (only properties the caller can `users.read`)
- Fetch `AuditLog` records for this user (recent activity)

**Related Entities to Include:**
- `Employee` (where `userId` matches, optional)
- `UserRole` with `Role` and `Property` (joined)
- `AuditLog` (where `userId` matches, limit 50, ordered by timestamp DESC)

**Ongoing assignment:** Add / change / remove `UserRole` here (not via a second invite). `assignedBy` is the authenticated actor. Administrator grants/revokes follow last-admin and peer-admin rules (`ai/RBAC.md`).

**Retired route:** `/admin/user/userRole` redirects to `/admin/user`. Assignment is not a separate nav item.

**Rendering Strategy: SSR**
- **Reason**: Requires authentication and authorization, contains sensitive personal data, audit logs are real-time, user-specific access control, data changes frequently

---

### 5. Roles Page (`/roles`)
**Purpose**: Manage RBAC roles and permissions

**Data Fetching:**
- Fetch all `Role` records, then page them in the table like Store transactions. Serial numbers continue across pages.
- Include count of `UserRole` assignments per role
- Filter by: `isSystemRole`, name
- Sort by: name, createdAt

**Related Entities to Include:**
- Count of `UserRole` records per role (aggregated)

**Rendering Strategy: SSR**
- **Reason**: Requires authentication (admin-only), role assignments change frequently, includes real-time counts, permission-based access

**Live route:** `/admin/user/role` (`roles.read`). Create, update, and delete pass the selected property into the audit row.

---

### 5b. Role changes (`/admin/user/role/audit`)
**Purpose**: Audit trail of role create, update, and delete

**Permission:** `roles.read`

**Columns:**
- Performed by: administrator name and email
- Action: Created, updated, or deleted
- Role: name captured on the row (still shown after delete)
- Changes: previous and new granted permissions. Open the row for the lists. Summary counts added and removed keys
- Property: property selected when the change was saved
- Timestamp: date and time

**Data Fetching:**
- `auditLogs` where `propertyId` is the selected property and `entityType` is `roles`, newest first (`listRoleChanges`)
- Property picker when the caller can act at more than one property
- Load more appends the next rows. Serial numbers continue down the list.

**Rendering Strategy: SSR**
- **Reason**: The trail is written in the same transaction as the role change and must show the latest row immediately

---

### 6. Role Detail Page (`/roles/[roleId]`)
**Purpose**: View/edit role permissions and assignments

**Data Fetching:**
- Fetch single `Role` by `roleId`
- Fetch all `UserRole` records with joined `User` and `Property`
- Show which users have this role at which properties

**Related Entities to Include:**
- `UserRole` with `User` and `Property` (joined, where `roleId` matches)

**Rendering Strategy: SSR**
- **Reason**: Requires authentication and authorization, role assignments change frequently, includes sensitive permission data, user-specific access control

---

## Room Management Pages

### 7. Room Types Page (`/room-types`)
**Purpose**: Manage room type categories

**List:**
- Columns: image, name, description, max occupancy, base rate, amenities, status, created at, and Action (edit / delete)
- Description is a narrow column (`w-40`) and wraps to two lines; the full text is on the cell tooltip
- Receptionists do not see Action, and the create (+) button is disabled. A receptionist who also holds Administrator, Director, General Manager, Operations Manager, IT Manager, Manager, Assistant Manager, or Supervisor still sees Action and can create

**Data Fetching:**
- Fetch all `RoomType` records for current property, then page them in the table like Store transactions. Serial numbers continue across pages.
- Include count of `Room` records per room type
- Include active `RatePlan` count per room type
- Filter by: `isActive`, name
- Sort by: name, baseRate

**Related Entities to Include:**
- Count of `Room` records per `roomTypeId` (aggregated)
- Count of active `RatePlan` records per `roomTypeId` (aggregated)

**Rendering Strategy: ISR (revalidate: 300 seconds / 5 minutes)**
- **Reason**: Room types change infrequently but need periodic updates, includes aggregated counts that benefit from caching, property-specific data requires authentication, balances freshness with performance

---

### 8. Room Type Detail Page (`/room-types/[roomTypeId]`)
**Purpose**: View/edit room type details

**Data Fetching:**
- Fetch single `RoomType` by `roomTypeId`
- Fetch all `Room` records of this type
- Fetch all `RatePlan` records for this room type
- Include current availability and pricing

**Related Entities to Include:**
- `Room` (where `roomTypeId` matches)
- `RatePlan` (where `roomTypeId` matches)

**Rendering Strategy: ISR (revalidate: 300 seconds / 5 minutes)**
- **Reason**: Room type details change infrequently, rate plans update periodically, availability data benefits from caching, property-specific access requires authentication

---

### 9. Rooms Page (`/rooms`)
**Purpose**: Manage room inventory and status

**List:**
- Columns include room number, room type, floor, status, housekeeping (Ready, Not ready, Awaiting inspection, or for an occupied room Serviced, Not serviced, Spot-check), last cleaned, active, created at, and Action (edit / delete)
- Receptionists do not see Action, and the create (+) button is disabled. A receptionist who also holds Administrator, Director, General Manager, Operations Manager, IT Manager, Manager, Assistant Manager, or Supervisor still sees Action and can create

**Data Fetching:**
- Fetch all `Room` records for current property, then page them in the table like Store transactions. Serial numbers continue across pages.
- Include joined `RoomType` data
- Occupied means a guest is checked in. A stored `occupied` flag with no checked-in stay is shown as available. A checked-in stay is shown as occupied even if the stored flag is stale. Out-of-order and maintenance stay as set.
- Include current `Reservation` status when a guest is checked in
- Include open `HousekeepingTask` rows. A vacant room is Not ready while a clean is open, Awaiting inspection when only an inspection is open, and Ready when none are open. An occupied room is not blocked; the same tasks show Not serviced, Spot-check, or Serviced.
- Filter by: `status`, `roomTypeId`, `floor`, `isActive`
- Sort by: roomNumber, floor, status

**Related Entities to Include:**
- `RoomType` (joined)
- Current `Reservation` (where `roomId` matches and `status` is `checked-in`, limit 1)
- Open `HousekeepingTask` (where `roomId` matches and `status IN ('pending', 'in-progress')`)
- `taskAssignments` for those tasks (lead + helpers)

**Rendering Strategy: SSR**
- **Reason**: Room status changes frequently (occupied/available), includes real-time reservation and housekeeping data, critical for operational decisions, requires current data accuracy

---

### 10. Room Detail Page (`/rooms/[roomId]`)
**Purpose**: View room details, status, and history

**Data Fetching:**
- Fetch single `Room` by `roomId`
- Fetch joined `RoomType` data
- Fetch current `Reservation` when a guest is checked in
- Fetch recent `Reservation` history (last 10)
- Fetch recent `HousekeepingTask` records (last 10)
- Fetch `Asset` records linked to this room (if any)
- Fetch `MaintenanceOrder` records for this room (if any)

**Related Entities to Include:**
- `RoomType` (joined)
- Current `Reservation` (where `roomId` matches and `status` is `checked-in`)
- `Reservation` history (where `roomId` matches, ordered by `checkInDate` DESC, limit 10)
- `HousekeepingTask` (where `roomId` matches, ordered by `scheduledAt` DESC, limit 10)
- `Asset` (where `roomId` matches, optional)
- `MaintenanceOrder` (where `roomId` matches, optional)

**Rendering Strategy: SSR**
- **Reason**: Current reservation status is real-time critical, housekeeping and maintenance status changes frequently, operational page requiring fresh data, property-specific access

---

### 10a. Lodging overview (`/admin/room-management`)
**Purpose**: Month lodging results, shift close, and the occupancy chart for the selected property. `/admin/room-management/summary` redirects here.

**Permission:** page requires `reports.read`. The occupancy chart query still needs `reservations.read`.

**Data Fetching:**
- `getLodgingSummary` (`reports.read`) — default grain is **Month**. Day, Week, Month, and Year remain available. Occupancy, ADR, RevPAR, and sold nights use earned overnight nights through today. A current period stops at today. Confirmed nights still ahead are on the books. Short stays earn their package price on the arrival day and are not sold nights. Past dates count every active room. Out-of-order and maintenance rooms are left out of today and later dates. Early checkout frees the unused nights.
- `getOccupancyCalendar` (`reservations.read`) — month tape chart. Occupancy % uses the same earned-through-today rule as Lodging and the dashboard.
- Front desk reminders (`getDeskReminders`) when the user has `reservations.read`.

**Related Entities to Include:**
- `rooms`, `reservations`, `guests`, desk `payments`, and front-office shift close rows used by the lodging summary

**Rendering Strategy: client Convex**
- **Reason**: Occupancy and lodging totals change with check-in, checkout, and room status.

---

### 10b. Occupancy Page (`/admin/room-management/occupancy`)
**Purpose**: Month tape chart of nights by room.

**Permission:** page requires `reservations.read` or `rooms.read`. `getOccupancyCalendar` requires `reservations.read`.

**Data Fetching:**
- `getOccupancyCalendar` for the selected year and month (defaults to the current property month)
- Chart colors show checked-in, confirmed, pending, short stay, and blocked (out-of-order / maintenance). Confirmed nights still ahead stay on the chart.
- Occupancy % and sold nights count overnight nights a guest has already stayed, through today. A current month stops at today. Short stays are not sold nights. An early checkout frees the unused nights on the chart and in the rate. Past dates count every active room. A room that is out of order or in maintenance is left out of today and later dates.
- Summary also returns `throughDateKey` and `capped` so the chart can say occupancy runs through today.

**Related Entities to Include:**
- `rooms` with `roomType`
- Overlapping `reservations` and joined `guests`
- Open housekeeping tasks and maintenance orders for chart markers

**Rendering Strategy: client Convex**
- **Reason**: Stay status and room blocks change through the day.

---

### 11. Guests Page (`/admin/room-management/guest`)
**Purpose**: Guest CRM — enrich profiles; not a required gate before booking

**Data Fetching:**
- Fetch all `Guest` records for current property, then page them in the table like Store transactions. Serial numbers continue across pages. Search by name, email, or phone.
- Include count of `Reservation` records per guest (optional aggregate)
- Include total revenue per guest (sum of `Reservation.totalAmount`) (optional)
- Filter by: name, email, phone, `loyaltyNumber`
- Sort by: lastName, firstName, createdAt

**Actions:**
- Add / edit guest (full profile: photo, address, DOB, loyalty, contact, occupation, state of origin). Spouse biodata (name, phone, occupation) is optional and opens from an “Add spouse biodata” checkbox. The list shows occupation and state of origin.
- **Book stay** → `/admin/room-management/reservation?guest_id={id}` opens New Reservation with that guest preselected
- Delete guest only when they have no reservations

**Related Entities to Include:**
- Count of `Reservation` records per `guestId` (aggregated)
- Sum of `Reservation.totalAmount` per `guestId` (aggregated)

**Rendering Strategy: SSR / client Convex**
- **Reason**: Contains sensitive guest data (PII), guest list updates frequently, requires authentication and data privacy compliance

---

### 12. Guest Detail / Edit Page (`/admin/room-management/guest/edit`)
**Purpose**: View/edit guest profile after a quick booking

**Data Fetching:**
- Fetch single `Guest` by `guest_id`
- Optionally fetch recent `Reservation` history for this guest
- Show and allow update of photo, contact, address, DOB, loyalty, occupation, state of origin, and spouse biodata. Spouse fields appear only while “Add spouse biodata” is checked; saving with it unchecked clears the stored spouse.

**Related Entities to Include:**
- `Reservation` (where `guestId` matches, with joined `Room` and `RoomType`)

**Rendering Strategy: SSR / client Convex**
- **Reason**: Contains sensitive PII, reservation history updates in real-time, guest preferences change, requires authentication and GDPR compliance, data privacy critical

---

### 13. Reservations Page (`/admin/room-management/reservation`)
**Purpose**: Primary front-desk booking surface — find-or-create guest + stay

**Data Fetching:**
- `getAllReservations` (`reservations.read`) loads the property’s reservations, newest first, with joined guest, room, room type, booked-by, stay settlement, and desk payments. The list pages that data in the table the same way Store transactions does: 10 rows per page. Serial numbers continue across pages (page 2 starts at 11).
- Search by confirmation, guest, or room. The status dropdown filters pending, confirmed, checked in, checked out, or cancelled.
- Include joined `Guest`, `Room`, `RoomType`, and `bookedBy` (desk actor name from `bookedByUserId` or `bookedByEmployeeId`)
- Include stay settlement (`settlement`) for Deposit and Balance, and desk `Payment` summaries (`deskPayments`) for the Payment column: cash, or card / transfer / other with the last 4 digits stored on the payment
- A room with a guest still checked in cannot be booked or checked in for a stay that starts while that guest is in house, including the checkout morning and any overstay through today. That in-house stay is read by room and status, so older bookings cannot hide it. Check-in occupies the room. Passing inspection on a vacant room leaves it available.

**Create booking UX:**
- Search existing guests (`searchGuests`: name search index + phone/email match) or **New guest** (first/last + optional email/phone)
- Stay kind: **Overnight** (dates, nightly rate; the server sets the total to rate × nights) or **Short stay** (start time, 1–7 hours). Short-stay total comes from `shortStayRates` for that room type and length. A discount is a lower nightly rate. The total field is calculated. The server rejects a length with no price, a room reserved overnight on that day, and a vacant room that is not housekeeping-ready. The room label says “not ready” or “awaiting inspection”. Check-in of either stay kind uses that same gate. A future overnight booking does not.
- Check-in cannot be before today for a receptionist: overnight uses the calendar day, and a short stay cannot start before midnight today (property timezone on the server). An administrator (`isAdministratorAtProperty`) may create a stay whose check-in is already in the past. Check-out must still be after check-in.
- Overnight form can mark **May extend**
- One submit → `createReservation` with either `guestId` or `newGuest`; server sets `bookedByUserId` from the receptionist on the desk
- An administrator is not a receptionist. The reservation dropdown lists every active receptionist at the property, on duty or not. Administrators are left out. The administrator picks one; that person is recorded on the booking
- Deposit cannot be more than the room charge. A deposit above zero requires a payment type. Cash needs desk attestation. Card needs the last 4 digits of the RRN from the POS printout. Bank transfer needs the last 4 digits of the sending account. Other needs the last 4 digits of the transaction reference. `createReservation` stores `depositAmount` and a `Payment` (`includedInDeposit: true`) so the list can show the method and last 4 digits without counting the money twice. Raising the deposit on edit records a payment only for the increase. When the deposit covers the room charge and nothing incidental is due, check-in does not take cash. The list shows Deposit, Balance, and Payment beside the stay total. Balance is the room charge plus food-and-beverage incidentals, minus the booking deposit, minus completed desk payments that are not folded into the deposit. A negative balance is shown as a credit. Checkout of an overnight guest uses the balance after unused nights are released.
- Optional deep link `?guest_id=` from Guests **Book stay**
- List shows Stay: Overnight, or Short plus hours

**Related Entities to Include:**
- `Guest` (joined)
- `Room` with `RoomType` (joined)
- `User` as `bookedBy` (joined via `bookedByUserId`)
- `Payment` (where `referenceType = 'Reservation'` and `referenceId` matches, optional)

**Rendering Strategy: SSR / client Convex**
- **Reason**: Reservation status changes frequently (check-in/check-out), payment status is real-time, critical operational data, requires current accuracy for front desk operations

---

### 14. Reservation Detail Page (`/admin/room-management/reservation/edit`)
**Purpose**: View/edit reservation details; show who booked the stay

**Data Fetching:**
- Fetch single `Reservation` by `reservation_id`
- Fetch joined `Guest`, `Room`, `RoomType`, `Property`, and `bookedBy` User
- Fetch all `Payment` records for this reservation (with payment evidence)
- Fetch `Order` records (room service orders linked to this reservation)
- Fetch `reservationPaymentDocuments`. Cash is an attestation. Card, transfer, and other store last 4 digits (`transaction_ref`). Older card and transfer rows may still have a receipt file in `_storage`. Check-in and checkout no longer upload a receipt image.
- Display read-only **Booked by** (receptionist); lifecycle actions Confirm / Check in / Check out / Cancel
- Checked-in overnight stays show retainer follow-up. − and + set the new length of stay, then **Extend stay** calls `extendOvernightStay` with that many extra nights (1–30). Follow-up state is `recordRetainerFollowUp`. The extra charge is the new balance and is collected at checkout, not as a second deposit.

**Related Entities to Include:**
- `Guest` (joined)
- `Room` with `RoomType` (joined)
- `Property` (joined)
- `User` (`bookedBy`)
- `Payment` (where `referenceType = 'Reservation'` and `referenceId` matches)
- `Order` (where `reservationId` matches, optional)
- `Document` / `reservationPaymentDocuments` (optional)

**Rendering Strategy: SSR / client Convex**
- **Reason**: Reservation status and payments update in real-time, room service orders link dynamically, critical for guest service operations, requires fresh data

---

### 15. Rate Plans Page (`/rate-plans`)
**Purpose**: Manage pricing plans and promotions

**Data Fetching:**
- Fetch all `RatePlan` records for current property (with pagination)
- Include joined `RoomType` data
- Filter by: `isActive`, `validFrom`, `validTo`, `roomTypeId`
- Sort by: `validFrom`, name

**Related Entities to Include:**
- `RoomType` (joined)

**Rendering Strategy: ISR (revalidate: 600 seconds / 10 minutes)**
- **Reason**: Rate plans change periodically but not constantly, pricing updates benefit from caching, property-specific data, balances freshness with performance

---

### 16. Housekeeping Dashboard (`/admin/room-management/housekeeping-task`)
**Purpose**: Manage housekeeping tasks and room readiness. Boards: unassigned (no lead), mine, overdue (`dueAt` passed, not completed).

**Permission:** `housekeeping.task.read` (create and assign: `housekeeping.task.assign`; front-desk request with no lead: `housekeeping.task.request`)

**Data Fetching:**
- Fetch all `HousekeepingTask` records for current property, then page them in the table like Store transactions. Serial numbers continue across pages.
- Include joined `Room`, `RoomType`, linked `Reservation` (confirmation and status), and `taskAssignments` + `Employee`
- The Stay column shows the linked confirmation and reservation status. Tasks created from check-in, checkout, or inspection keep that reservation link.
- Filter by: `status`, `taskType`, `priority`, lead/helper `staffId`, `dueAt`, board (`unassigned` | `mine` | `overdue`)
- Sort by: `priority`, `dueAt`, `status`
- Include task completion statistics and G3-style on-time %

**Related Entities to Include:**
- `Room` with `RoomType` (joined)
- `taskAssignments` with `Employee` (lead + helpers)

**Rendering Strategy: SSR**
- **Reason**: Task status changes frequently (pending/in-progress/completed), real-time operational dashboard, critical for room readiness, requires current data for scheduling decisions

---

### 17. Housekeeping Task Detail Page (`/admin/room-management/housekeeping-task/edit`)
**Purpose**: View/edit housekeeping task details, checklist, lead/helpers

**Permission:** `housekeeping.task.update`. The lead marks a clean **Cleaned**. An inspection offers **Passed** and **Failed — send back to clean** (a note is required on failure). Passing or failing needs a supervisor (`housekeeping.task.assign` or `housekeeping.task.complete`), or the inspection lead when they did not clean the room. Skip is supervisor-only and is refused on an inspection.

**Data Fetching:**
- Fetch single `HousekeepingTask` by id
- Fetch joined `Room`, `RoomType`, `Property`, `taskAssignments` + `Employee`
- Fetch related `InventoryTransaction` records (supplies used)
- Show task checklist and completion status, `dueAt` vs now

**Related Entities to Include:**
- `Room` with `RoomType` (joined)
- `Property` (joined)
- `taskAssignments` with `Employee`
- `InventoryTransaction` (where `referenceType = 'HousekeepingTask'` and `referenceId` matches, optional)

**Rendering Strategy: SSR**
- **Reason**: Task status and completion updates in real-time, checklist progress changes frequently, operational page requiring fresh data, inventory transactions are time-sensitive

---

### 17b. My tasks (`/admin/tasks/mine`)
**Purpose**: Work assigned to the current user's linked staff (lead or helper) across housekeeping, maintenance, and inventory

**Permission:** `housekeeping.task.read` or `maintenance.order.read` or `inventory.task.read`

**Data Fetching:**
- `taskAssignments` where `staffId` = linked staff
- Join parent work record; filter open vs completed; highlight overdue

**Rendering Strategy: SSR**

---

## Beverages Management Pages (live)

Bar management, beverages catalog, and beverage POS. Spec: `ai/Bar inventory and sales management system design PRD.md`. Permissions target: `beverages.*` (live code may still use `fnb.*` until migration). Department: `beverages`. Do **not** merge beverage `orders` with restaurant orders.

### 17c. Bar Management hub (`/admin/bar-management`)
**Purpose**: Live **stock-control** hub for bars (float, requests, store counts, stock-implied analytics). Guest ticket sales live on POS (`/admin/pos`). Spec: `ai/Bar inventory and sales management system design PRD.md` §4.4.

**Permission:** `beverages.read`. Commercial charts need `reports.read`. Reorder KPIs/table need `inventory.read`.

**Layout (top → bottom):**
- Commercial KPIs: Total Revenue, Gross Profit, Pour cost %, Waste & comps, Total Quantity Sold, Active Bars, Active Staff — labeled as **stock-implied (control)**, not POS guest sales
- Health KPIs: stock days finalized, open reorders (+ oldest age), stale reorders (24h+), open stock requests, latest store count variance, revenue / waiter-shift
- Period: Daily / Weekly / Monthly / Yearly / YoY (YoY is YTD through the current property month vs last year)
- Tabs (only the active chart mounts): Bar Performance, Top Performers (plus per-shift table), Revenue Trend, Sales by Category, SKU Performance
- Open stock requests summary + Reorder alerts table

**Data Fetching:**
- `getSalesByBarPeriod`, `getSalesByUserPeriod`, `getRevenueTrend`, `getSalesSummaries` (`convex/salesSummaries.ts`)
- YoY: `getYearOnYearOverview`
- Health / SKUs: `getBarHealthMetrics` (`convex/barHealth.ts`) from `userStockLogs` (capped per day); yearly/YoY commercial ranks may use `salesSummaries`
- `getOpenReorderAlerts`
- Sales qty/value = `totalStock − closingStock − waste − comps` × `unitPrice` (stock disappearance after waste/comps)

**Child routes:** `/admin/bar-management/bar`, `/beverages`, `/my-stock`, `/stock-requests`, `/user-stock-logs`, `/store-inventory`, `/store-transactions`, `/store-count`, `/purchase-orders` (and edit pages). Also nav links to `/admin/pos` and `/admin/pos/orders`. Store inventory/transactions/count and bar purchase orders use `inventory.read` / `inventory.update`. Stock request approve uses `inventory.update`. Direct store quantity correction uses `inventory.quantity.correct` (Inventory FULL). Reopening a finalized stock day, and recording a missed past day, use `fnb.stock.reopen` (F&B FULL). The missed day also needs `fnb.create`. Setting new stock received on a log uses `fnb.stock.received` (F&B FULL).

**Rendering Strategy: SSR** — live Convex subscriptions for the selected property.

---

### 17e. Beverage POS terminal (`/admin/pos`)
**Purpose**: Bar-first POS — open checks, add beverage lines, settle with cash / card (record) / room charge / other / open tab. No payment gateway. Card needs the last 4 digits of the RRN from the POS printout. Other needs the last 4 digits of the transaction reference. Those digits are stored on the payment as `transactionRefKind` and `transactionRefLastDigits`. The check's waiter is the waiter or bartender with an open F&B shift at the bar. An administrator does not need their own bar shift: one waiter is used automatically, and several require a choice. The sale is refused until a waiter's shift is started. `serverUserId` and `employeeId` are that waiter. The payment `createdBy` is the login that settled.

**Permission:** `beverages.read` to view; `beverages.create` to open checks; `beverages.update` to add/void lines and settle.

**Layout:** Property + bar selectors; mode Bar | Room service; menu grid from active `beverages`; check panel with lines, tenders, Settle / Open tab / Void.

**Data Fetching:**
- `listSellableBeverages`, `listBarsForPos`, `listStayReservationsForPos`, `getOrder`
- Mutations: `createOrder`, `addLine`, `voidLine`, `voidOrder`, `setRoomContext`, `settleOrder`, `markOpenTab`
- Room charge writes `payments` on the beverage Order and a Reservation `fnb_room_charge` payment. It does not change `depositAmount`. The folio balance adds that incidental to the room charge, so the guest pays it at checkout. It is not desk cash and it is not lodging revenue. Note: payment method key may still say `fnb_room_charge` until a rename migration.

**Rendering Strategy: SSR** — live Convex subscriptions.

---

### 17f. Beverage POS orders (`/admin/pos/orders`)
**Purpose**: List open / open_tab / settled / voided beverage orders; pay down open tabs. Separate from restaurant orders. Card and other pay-downs require the same last 4 digits as settle. The check detail shows the stored reference.

**Permission:** `beverages.read`; pay down needs `beverages.update`.

**Data Fetching:** `listOrders`, `payDownTab`. The list pages 10 rows at a time after filters are applied, so a page does not drop rows. Serial numbers continue across pages.

**Rendering Strategy: SSR**

---

### 17g. POS cash-up (`/admin/pos/cash-up`)
**Purpose**: End-of-day cash drawer reconciliation per server. Expected cash = completed cash tenders on that server’s settled / open-tab POS orders for the property-local date. Counted cash is entered by a supervisor; variance = counted − expected.

**Rules:**
- Shortage (`variance < 0`) creates a pending `staffLiabilities` row (`cash_shortage`) linked to the settlement when the server has a linked Staff record.
- Overage creates no liability (house keeps excess; notes optional).
- One posted cash-up per server + date (re-post blocked).
- Stock float shortages are **not** inferred here — use Staff liabilities (manual) or later store-count linkage.

**Permission:** `beverages.read` to preview/list; `beverages.update` to post.

**Data Fetching:**
- `listServersForCashUp`, `previewCashSettlement`, `listCashSettlements`
- Mutation: `postCashSettlement`

**Rendering Strategy: SSR** — live Convex subscriptions.

---

### 17h. Staff liabilities (`/admin/bar-management/liabilities`)
**Purpose**: Track amounts owed by staff from cash shortages (cash-up) or manual stock shortages. Lifecycle: pending → approved → deducted (via payroll) | collected | waived.

**Rules:**
- Approve requires `beverages.update`. Approved rows with remaining amount inject `CASH_SHORT` / `STOCK_SHORT` deduction Pay items on **Prepare pay**.
- **Approve payroll** marks included liabilities `deducted` and clears remaining.
- Collect (cash recovery) or Waive closes without payroll; blocked once the liability is already included in a payroll run.
- Recalculate / re-prepare pay clears `includedInPayrollId` on that run’s prior inclusions so liabilities can re-attach.

**Permission:** `beverages.read` to list; `beverages.update` to create / approve / collect / waive.

**Data Fetching:**
- `listStaffLiabilities`, `listServersForCashUp` (staff picker)
- Mutations: `createStaffLiability`, `approveStaffLiability`, `collectStaffLiability`, `waiveStaffLiability`

**Rendering Strategy: SSR**

---
### 17d. My Stock Today (`/admin/bar-management/my-stock`)
**Purpose**: The linked bar's stock for today — Opening / Received / Total / Closing / Waste / Comps / Sales. Opening is the bar's last finalized close above 0, including a drink that dropped off the latest earlier sheet. A drink that closed at 0 is not carried and is named on the page. Sales belong to the waiter or bartender on shift at that bar. An administrator may enter the count; with one waiter the page names them, and with more than one the administrator chooses. The sale is refused when no waiter has a shift there.

If the sheet is short of the previous close, the page shows how many drinks carried over and lists the missing drinks. Autofill runs again until those drinks are added. A row that opened at 0 and has not been received or counted is repaired from the previous close. Finalize stays disabled while drinks are missing. The previous open day can be filled the same way. A finalized incomplete previous day must be reopened in User Stock Logs before today can open.

**Permission:** `beverages.read`. Recording a sale for someone else is Administrator only. A waiter or bartender records only their own sales.

**Data Fetching:**
- `getMyTodayStock` — property timezone `logDate`; `listOnShiftSellers` with `includeEnded` so a finished shift can still close that day's sheet. The drink list pages 10 rows at a time. Serial numbers continue across pages.
- Mutations: `addMyTodayBeverage`, `autofillMyToday`, `saveMyClosingStock`, `saveMyClosingStocks`, `finalizeMyToday`, `finalizeMyPriorDay` (optional `salesUserId` when several waiters are on shift). `getMyTodayStock` returns `carryGaps` and, for today, `priorCarryGaps`.
- Link to **Request stock** (`/admin/bar-management/stock-requests`)

**Sales formula:** `salesQuantity = totalStock − closingStock − waste − comps`

**Rendering Strategy: SSR**

---

### 17d-i. User stock logs (`/admin/bar-management/user-stock-logs`)
**Purpose**: The bar's daily sheet for a chosen date. Filter by bar, the person on duty, or date. `+` adds a drink to today. Edit changes opening, closing, waste, and comps. Finalize all closes the open rows in the list. Reopen for correction unlocks a finalized day. On a past date with no finalized sheet, Food & Beverage FULL can record that day from a paper count.

**Permission:** `beverages.read` to list. `beverages.create` to add today's drink. `fnb.stock.reopen` to reopen a finalized day and to record a missed day (`fnb.create` as well). `fnb.stock.received` to set new stock received on an open row.

**Missed day:** Choose one bar and a date before today. Name a waiter or bartender linked to that bar. **Open from the previous close** writes one row per drink that should carry onto that date: a drink on the latest earlier sheet whose close is above 0, and a drink missing from that sheet whose last finalized close is above 0. A close of 0 is not copied. **Add drink** writes one drink, including a first sheet whose opening is 0. Closing starts equal to opening. Edit the paper closing, received, waste, and comps, then finalize. Enter blank days oldest first. An open earlier day, or a finalized earlier day that is missing carry-over drinks, blocks the next. Finalize is refused while carry-over drinks are missing. Finalizing writes the same sales summary as any other day. This does not create POS checks or store issues. The next shift cannot sell until this day is finalized.

**Data Fetching:**
- `getBarDailyStockLogs`, `getPropertyDailyStockLogs`
- `getMissedBarDaySetup`, `openMissedBarDay`, `addMissedBarBeverage`
- Mutations: `updateUserStockLog`, `finalizeUserStockLog`, `finalizeUserStockLogs`, `reopenBarDayForCorrection`, `deleteUserStockLog`
- Each bar group pages its rows in the table. Serial numbers continue across pages.

**Rendering Strategy: SSR**

---

### 17d-ii. Stock requests (`/admin/bar-management/stock-requests`)
**Purpose**: Waiter submits replenishment lines; store approves (creates issue → bumps Received) or rejects. Search by waiter, bar, item, or status.

**Permission:** `beverages.read` to view/create own; `inventory.update` to approve/reject

**Data Fetching:**
- `listStockRequests`, `getStockRequest`
- Mutations: `createStockRequest`, `cancelStockRequest`, `approveStockRequestLine`, `rejectStockRequest`
- Pending and All recent stay as list filters. Search by waiter, bar, item, note, or status after two characters. Export uses the filtered rows.

**Rendering Strategy: SSR**

---

### 17d-iii. Store inventory (`/admin/bar-management/store-inventory`)
**Purpose**: One on-hand row per beverage, stored in bottles. Add with +. Enter crates on hand, a reorder threshold in bottles, the price of one crate, bottles per crate, and supply costs such as transportation. Each supply cost has a Name and an Amount. Zero crates creates the row only. A crate count above 0 is saved as an opening receive. Bottle cost is (crates × crate price + supply costs) / bottles, and the row keeps the average of those purchases. The list shows bottle cost and stock value (bottles on hand times that average). Edit shows bottle cost and stock value as read-only and changes the reorder threshold. With `inventory.quantity.correct`, the same edit can set bottles on hand. The difference is saved as a `count_adjust` store transaction dated today. That correction does not change stock already at a bar. Other quantity changes are Store transactions or a posted Store count. Bar profit uses this bottle cost unless the beverage has a manual unit cost.

**Permission:** `inventory.read` to list; `inventory.create` to add; `inventory.update` to edit the reorder threshold; `inventory.quantity.correct` (Inventory FULL) to set on-hand quantity; `inventory.delete` to remove

**Data Fetching:**
- `getAllStoreInventories`, `getStoreInventoryById`
- Mutations: `createStoreInventory`, `updateStoreInventory`, `deleteStoreInventory`
- The list loads those rows, then pages them in the table like Store transactions. Serial numbers continue across pages.

**Rendering Strategy: SSR**

---

### 17d-iii-b. Store transactions (`/admin/bar-management/store-transactions`)
**Purpose**: Record a store movement with +. Receive is a crate purchase: crates, price per crate, bottles per crate, and supply costs. Each supply cost has a Name and an Amount; a blank amount is skipped. The store adds the bottles, and the bottle cost is the landed total divided by those bottles. That updates the average bottle cost on Store inventory. Issue removes bottles and posts them to the chosen bar for today; it does not ask for a cost. A drink linked to a storeroom item is transferred by quantity and unit cost instead of a crate receipt. Count adjustments appear after a posted Store count. Transactions are dated today in the property timezone.

**Permission:** `inventory.read` to list; `inventory.create` to add; `inventory.update` to edit; `inventory.delete` to remove

**Data Fetching:**
- `getAllStoreTransactions`, `getStoreTransaction`
- Mutations: `createStoreTransaction`, `updateStoreTransaction`, `deleteStoreTransaction`
- The list loads those transactions, then pages them 10 rows at a time. Serial numbers continue across pages. Search by beverage or type.

**Rendering Strategy: SSR**

---

### 17d-v. Bar purchase orders (`/admin/bar-management/purchase-orders`)
**Purpose**: Raise an order for bar-store bottles. Open reorder alerts are added with a suggested count (bottles needed to reach the reorder level, or one full reorder level when stock is already there). A manager (`inventory.update`) can change Order qty, remove an alert line, or add a drink that is not on alert. Raise saves a draft and does not change on-hand stock. Mark sent when the order goes to the supplier. Receive posts each line's Order qty into the bar store as a receive and updates bottle cost. A short delivery is recorded by lowering Order qty to the bottles that arrived, then Receive. If the store is still at or below the reorder level, the alert opens again. Cancel reopens alerts that were on the order. Notes and the add-a-supply list are short fields, not the full dialog width. Requires an active supplier (Inventory → Suppliers).

**Permission:** `inventory.read` to list; `inventory.create` to raise, mark sent, receive, or cancel; `inventory.update` to change a suggested count or edit a draft or sent order. Create without update must keep every waiting alert at its suggested count.

**Data Fetching:**
- `listBarPurchaseOrders`, `getBarPurchaseOrder`, `suggestSupplyLines`, `listOrderableBeverages`, `suppliers.getAllSuppliers`
- Mutations: `createBarPurchaseOrder`, `updateBarPurchaseOrder`, `setBarPurchaseOrderStatus`, `receiveBarPurchaseOrder`

**Rendering Strategy: SSR** — live Convex subscriptions. The reorder-alerts panel links here with `?raise=1`.

---

### 17d-iv. Store count (`/admin/bar-management/store-count`)
**Purpose**: Book qty from `storeInventories` vs counted; post writes `count_adjust` store transactions and updates on-hand

**Permission:** `inventory.read` / `inventory.update`

**Data Fetching:**
- `getActiveStoreCount`, `listStoreCounts`
- Mutations: `startStoreCount`, `saveStoreCountLines`, `postStoreCount`

**Rendering Strategy: SSR**

---

## Restaurant Management Pages (live)

Independent dining module under `/admin/restaurant`. Permissions: `restaurant.*`. Kitchen + grill are stations. Spec: `ai/Restaurant management system design PRD.md`. Do **not** merge with beverage `orders`.

### Hub (`/admin/restaurant`)
KPIs from `getRestaurantTodaySnapshot` (`restaurant.read`) + links to child screens.

### Menu Items (`/admin/restaurant/menu-items`) — R1
CRUD catalog with station filter (`kitchen` | `grill` | `other`) and a required food photo (`imageUrl`).

### Restaurant inventory (`/admin/restaurant/inventory`) — R4
Restaurant-owned ingredients (`restaurantInventoryItems`). Separate from hotel inventory and bar store stock.

### Stock movements (`/admin/restaurant/inventory/movements`) — R4
Receive, usage, waste, and adjustment. Settled checks also write usage from recipes.

### Recipes (`/admin/restaurant/recipes`) — R1
Upsert recipe per menu item; ingredient lines from restaurant inventory; cost recalculation.

### Tables (`/admin/restaurant/tables`) — R2
Status board; create/update; setStatus.

### Restaurant POS (`/admin/restaurant/pos`) — R2
Requires a logged-in staff member on an open `restaurant` shift (`requireRestaurantSaleShift`). dine_in / takeout / room_service; food photos on menu buttons; settle cash/card/room charge (`restaurant_room_charge`) / other / open tab. Card needs the last 4 RRN digits. Other needs the last 4 reference digits. New checks store `shiftId` and `employeeId`.

### Orders (`/admin/restaurant/orders`) — R2
Check ID lookup, waiter, opened date, pay down open tabs. Parallel to `/admin/pos/orders`, different table. Card and other pay-downs store the last 4 digits. The order view shows a Reference column.

### Kitchen board (`/admin/restaurant/kitchen`) — R2
Station filter; bump prep status pending → preparing → ready → served.

---

### Planned detail routes (optional later)

List screens above are live. The following keep target fetch/permission contracts for optional detail URLs.

**Permission:** `restaurant.read` (`restaurant.create` / `restaurant.update` on create/edit)

**Data Fetching (menu list):**
- Fetch all `RestaurantMenuItem` records for current property (with pagination)
- Include joined `Recipe` data (if exists)
- Include calculated cost from recipe
- Filter by: `category`, `subcategory`, `isAvailable`, `isActive`
- Sort by: category, name, price

**Related Entities to Include:**
- `Recipe` (joined, optional)

**Rendering Strategy: SSR** (Convex subscriptions; ignore older ISR notes)

---

### 19. Restaurant Menu Item Detail Page (`/admin/restaurant/menu-items/[menuItemId]`)
**Purpose**: View/edit menu item details and recipe (optional detail route)

**Permission:** `restaurant.read`

**Data Fetching:**
- Fetch single `RestaurantMenuItem` by `menuItemId`
- Fetch related `Recipe` with all `RecipeLine` records
- Include joined `InventoryItem` data for each recipe line
- Show calculated recipe cost
- Include sales statistics (from `RestaurantOrderLine`)

**Related Entities to Include:**
- `Recipe` (where `menuItemId` matches, optional)
- `RecipeLine` with `InventoryItem` (where `recipeId` matches, if recipe exists)
- Count and sum from `RestaurantOrderLine` (where `menuItemId` matches, aggregated)

**Rendering Strategy: ISR (revalidate: 600 seconds / 10 minutes)**
- **Reason**: Menu item details change infrequently, recipe costs update periodically, sales statistics can be slightly stale, benefits from caching for performance

---

### 20. Restaurant Recipes Page (`/admin/restaurant/recipes`)
**Purpose**: Manage recipes and costing (live list; detail URL optional)

**Permission:** `restaurant.read`

**Data Fetching:**
- Fetch all `Recipe` records (with pagination)
- Include joined `RestaurantMenuItem` data
- Show calculated `totalCost` and cost per serving
- Filter by: `menuItemId`, name
- Sort by: name, `totalCost`

**Related Entities to Include:**
- `RestaurantMenuItem` (joined)

**Rendering Strategy: ISR (revalidate: 600 seconds / 10 minutes)**
- **Reason**: Recipes change infrequently, cost calculations update when ingredient prices change (periodic), benefits from caching, property-specific data

---

### 21. Restaurant Recipe Detail Page (`/admin/restaurant/recipes/[recipeId]`)
**Purpose**: View/edit recipe details and ingredients (optional detail route)

**Permission:** `restaurant.read`

**Data Fetching:**
- Fetch single `Recipe` by `recipeId`
- Fetch joined `RestaurantMenuItem` data
- Fetch all `RecipeLine` records with joined `InventoryItem` data
- Show current ingredient costs and total recipe cost
- Show cost impact if ingredient prices change

**Related Entities to Include:**
- `RestaurantMenuItem` (joined)
- `RecipeLine` with `InventoryItem` (where `recipeId` matches)

**Rendering Strategy: ISR (revalidate: 600 seconds / 10 minutes)**
- **Reason**: Recipe details change infrequently, ingredient costs update periodically, cost calculations benefit from caching, balances freshness with performance

---

### 22. Restaurant Tables Page (`/admin/restaurant/tables`)
**Purpose**: Manage restaurant table layout (live)

**Permission:** `restaurant.read`

**Data Fetching:**
- Fetch all `RestaurantTable` records for current property (with pagination)
- Include current `RestaurantOrder` status (if occupied)
- Filter by: `status`, `section`, `capacity`
- Sort by: `tableNumber`, section

**Related Entities to Include:**
- Current `RestaurantOrder` (where `tableId` matches and `status` in `open` / `open_tab`, limit 1)

**Rendering Strategy: SSR**
- **Reason**: Table status changes frequently (occupied/available), current order status is real-time critical, operational page for restaurant floor management, requires fresh data

---

### 23. Restaurant Table Detail Page (`/admin/restaurant/tables/[tableId]`)
**Purpose**: View table status and current order (optional detail route)

**Permission:** `restaurant.read`

**Data Fetching:**
- Fetch single `RestaurantTable` by `tableId`
- Fetch current active `RestaurantOrder` (if any)
- Fetch `RestaurantOrderLine` records for current order with joined `RestaurantMenuItem` data
- Fetch recent order history

**Related Entities to Include:**
- Current `RestaurantOrder` (where `tableId` matches and `status` in `open` / `open_tab`)
- `RestaurantOrderLine` with `RestaurantMenuItem` (where `orderId` matches current order)
- Recent `RestaurantOrder` history (where `tableId` matches, ordered by `openedAt` DESC, limit 10)

**Rendering Strategy: SSR**
- **Reason**: Current order status updates in real-time, order items and status change frequently, critical for POS operations, requires fresh data for service staff

---

### 24. Restaurant Orders Page (`/admin/restaurant/orders`)
**Purpose**: Manage restaurant POS orders (dine-in, takeout, room service) — live. Separate from beverage POS orders.

**Permission:** `restaurant.read` (`restaurant.create` / `restaurant.update` to open/settle)

**Data Fetching:**
- Fetch `RestaurantOrder` records for current property, then page them 10 rows at a time. Type filters are applied before paging so a page does not drop rows. Serial numbers continue across pages.
- Include joined `RestaurantTable`, `Reservation`, and server `User` data
- Include order total and status
- Filter by: `orderType`, `status`, `openedAtDateKey`, `tableId`, `serverUserId`
- Sort by: `openedAt` DESC, `status`

**Related Entities to Include:**
- `RestaurantTable` (joined, optional)
- `Reservation` (joined, optional)
- `User` (joined, where `serverUserId` matches)

**Rendering Strategy: SSR**
- **Reason**: Order status changes frequently, real-time POS operations, critical for restaurant operations, requires fresh data for kitchen and service staff

---

### 25. Restaurant Order Detail Page (`/admin/restaurant/orders/[orderId]`)
**Purpose**: View/edit restaurant order details and items (optional detail route; POS covers settle)

**Permission:** `restaurant.read`

**Data Fetching:**
- Fetch single `RestaurantOrder` by `orderId`
- Fetch joined `RestaurantTable`, `Reservation`, `Property`, and server `User` data
- Fetch all `RestaurantOrderLine` records with joined `RestaurantMenuItem` data
- Fetch `Payment` records for this order
- Show order status and preparation progress

**Related Entities to Include:**
- `RestaurantTable` (joined, optional)
- `Reservation` (joined, optional)
- `Property` (joined)
- `User` (joined, where `serverUserId` matches)
- `RestaurantOrderLine` with `RestaurantMenuItem` (where `orderId` matches)
- `Payment` (where `referenceType = 'RestaurantOrder'` and `referenceId` matches, optional)

**Rendering Strategy: SSR**
- **Reason**: Order status and item preparation progress update in real-time, payment status changes, critical for POS operations, requires fresh data

---

## Inventory Management Pages

Live routes are under `/admin/inventory-management` (items, stock movements, suppliers, purchase orders, tasks, and stock count). The sections below describe the original page plan. Current stock behavior:

- Quantity is held per location (`stockLocations` and `inventoryBalances`). `currentQuantity` is the sum.
- A transfer moves quantity between two locations. A count at one location posts an adjustment for the difference.
- Restaurant settlement, maintenance completion, and housekeeping completion deduct usage. If the location does not have enough, on-hand stops at zero and an `inventoryShortages` row records the gap.
- Low stock can create a draft purchase order. Payment is allowed after the order status is `received`.
- Unit cost is the weighted average of purchases. A manual change uses `correctInventoryUnitCost` and stores a reason.
- A beverage linked to a catalog item is received into the bar by transferring that item from the main storeroom to the Bar store location. The bar shelf quantity then follows that balance.

### 26. Inventory Items Page (`/inventory`)
**Purpose**: Manage inventory stock

**Data Fetching:**
- Fetch all `InventoryItem` records for current property (with pagination)
- Include joined `Supplier` data (if any)
- Include current stock levels and reorder status
- Filter by: `category`, `isActive`, low stock (below `reorderPoint`)
- Sort by: name, `currentQuantity`, `category`

**Related Entities to Include:**
- `Supplier` (joined, optional)

**Rendering Strategy: SSR**
- **Reason**: Stock levels change frequently (purchases, usage, adjustments), reorder status is critical for operations, real-time inventory accuracy required, prevents stockouts

---

### 27. Inventory Item Detail Page (`/inventory/[inventoryItemId]`)
**Purpose**: View inventory item details and transaction history

**Data Fetching:**
- Fetch single `InventoryItem` by `inventoryItemId`
- Fetch joined `Supplier` and `Property` data
- Fetch recent `InventoryTransaction` records (last 50)
- Show current stock level, reorder point, and cost
- Include usage in `RecipeLine` records

**Related Entities to Include:**
- `Supplier` (joined, optional)
- `Property` (joined)
- `InventoryTransaction` (where `inventoryItemId` matches, ordered by `transactionDate` DESC, limit 50)
- `RecipeLine` (where `inventoryItemId` matches, with joined `Recipe` and `RestaurantMenuItem`)

**Rendering Strategy: SSR**
- **Reason**: Current stock level is real-time critical, transaction history updates frequently, cost changes affect recipe calculations, requires fresh data for inventory management

---

### 28. Inventory Transactions Page (`/inventory/transactions`)
**Purpose**: View all inventory movements

**Data Fetching:**
- Fetch all `InventoryTransaction` records for current property (with pagination)
- Include joined `InventoryItem` data
- Include reference entity information (based on `referenceType` and `referenceId`)
- Filter by: `transactionType`, `inventoryItemId`, `transactionDate`, `performedBy`
- Sort by: `transactionDate` DESC

**Related Entities to Include:**
- `InventoryItem` (joined)
- `Employee` (joined, where `performedBy` matches)
- Reference entities (polymorphic based on `referenceType`)

**Rendering Strategy: SSR**
- **Reason**: Transactions are created in real-time, audit trail requires current data, filtering and search need fresh results, critical for inventory reconciliation

---

### 29. Suppliers Page (`/suppliers`)
**Purpose**: Manage vendor/supplier relationships

**Data Fetching:**
- Fetch all `Supplier` records for current property (with pagination)
- Include count of `PurchaseOrder` records per supplier
- Include total spend per supplier (sum of `PurchaseOrder.totalAmount`)
- Filter by: `isActive`, name
- Sort by: name, createdAt

**Related Entities to Include:**
- Count of `PurchaseOrder` records per `supplierId` (aggregated)
- Sum of `PurchaseOrder.totalAmount` per `supplierId` (aggregated)

**Rendering Strategy: ISR (revalidate: 1800 seconds / 30 minutes)**
- **Reason**: Supplier list changes infrequently, aggregated spend data updates periodically, benefits from caching, balances freshness with performance

---

### 30. Supplier Detail Page (`/suppliers/[supplierId]`)
**Purpose**: View supplier details and purchase history

**Data Fetching:**
- Fetch single `Supplier` by `supplierId`
- Fetch all `PurchaseOrder` records for this supplier (with pagination)
- Include total spend and average order value
- Show `InventoryItem` records linked to this supplier

**Related Entities to Include:**
- `PurchaseOrder` (where `supplierId` matches, ordered by `orderDate` DESC)
- `InventoryItem` (where `supplierId` matches, optional)

**Rendering Strategy: ISR (revalidate: 1800 seconds / 30 minutes)**
- **Reason**: Supplier details change infrequently, purchase history updates periodically, aggregated data benefits from caching, property-specific access

---

### 31. Purchase Orders Page (`/purchase-orders`)
**Purpose**: Manage procurement and restocking

**Data Fetching:**
- Fetch all `PurchaseOrder` records for current property (with pagination)
- Include joined `Supplier` and `Employee` data
- Include `Document` records (invoices, receipts)
- Filter by: `status`, `supplierId`, `orderDate`, `expectedDeliveryDate`
- Sort by: `orderDate` DESC, `status`

**Related Entities to Include:**
- `Supplier` (joined)
- `Employee` (joined, where `createdBy` or `approvedBy` matches)
- `Document` (where `referenceType = 'PurchaseOrder'` and `referenceId` matches, optional)

**Rendering Strategy: SSR**
- **Reason**: PO status changes frequently (draft/sent/confirmed/received), approval workflows require real-time updates, delivery tracking is time-sensitive, requires fresh data

---

### 32. Purchase Order Detail Page (`/purchase-orders/[purchaseOrderId]`)
**Purpose**: View/edit purchase order details

**Data Fetching:**
- Fetch single `PurchaseOrder` by `purchaseOrderId`
- Fetch joined `Supplier`, `Property`, and `Employee` data
- Fetch all `PurchaseOrderLine` records with joined `InventoryItem` data
- Fetch related `Document` records (invoices, delivery notes, payment confirmations)
- Fetch related `InventoryTransaction` records (when received)

**Related Entities to Include:**
- `Supplier` (joined)
- `Property` (joined)
- `Employee` (joined, where `createdBy` or `approvedBy` matches)
- `PurchaseOrderLine` with `InventoryItem` (where `purchaseOrderId` matches)
- `Document` (where `referenceType = 'PurchaseOrder'` and `referenceId` matches)
- `InventoryTransaction` (where `referenceType = 'PurchaseOrder'` and `referenceId` matches, optional)
- Open `InventoryTask` putaway (where `purchaseOrderId` matches and `status IN ('pending', 'in-progress')`)

**Rendering Strategy: SSR**
- **Reason**: PO status and approval workflows update in real-time, received quantities change, document attachments are time-sensitive, requires fresh data for procurement operations

---

### 32b. Inventory Tasks (`/admin/inventory/tasks`)
**Purpose**: Restock and putaway boards (unassigned / mine / overdue)

**Permission:** `inventory.task.read`

**Data Fetching:**
- Fetch `InventoryTask` for current property
- Join `InventoryItem`, `PurchaseOrder` (putaway), `taskAssignments` + `Employee`
- Filter by `taskType`, `status`, board, `dueAt`

**Rendering Strategy: SSR**

---

## Staff, Shift Management, and Payroll Pages

Sidebar: **Dashboard** (`/admin/dashboard`, `reports.read` — hidden without it); **Staff** (`staff.read`); **My profile** (`/admin/staff/myProfile`, linked login; post-login home without `reports.read`); **Shift Management** → Department shifts, Rotations, Attendance Tracker, Cover, Shift, Hours, Punctuality; **Payroll** → Payroll, Time off, Payroll settings.

### 33. Staff Page (`/admin/staff`)
**Purpose**: Manage staff records (Convex table `staffs`; no `employees` table)

**Data Fetching:**
- Property: `listAccessibleProperties`. When the caller can switch properties and more than one property is accessible, a Property dropdown sets the page property. Otherwise the page uses the first accessible property. That id is passed to the turnover strip, `listStaff`, and the create form.
- Turnover strip at the top, above the filters: `getStaffTurnover` with that `propertyId`, `now`, and no period (current calendar year in the property timezone). Headcount, hired, left, turnover, on leave, average tenure. Spec: `ai/dashboard.md` (Staff turnover).
- Fetch `staffs` with `listStaff` for that `propertyId` (`staff.read` on that property; pagination). Default `employmentStatus = active`; toggle to include terminated.
- Include joined `User` (if linked), department, employment type, employee number, manager name, assigned Department shift, pending change-request count
- Filter by: `employmentStatus`, `department`, `employmentType`, name
- Sort by: lastName, firstName, `dateRecruited`
- Create (`+`) calls `createStaff` with that same `propertyId`. Access is `staff.create` on the submitted property. The form loads managers (`listManagers`) and department shifts (`listShiftTemplates`) for that id. On create and department change, assign the department’s default **Department shift**. Auto-generate `employeeNumber`. Link a User login before Attendance Tracker. Edit is `/admin/staff/edit?staff_id=`.
- Terminate replaces delete. Compensation columns only when `staff.compensation.read`.

**Related Entities to Include:**
- `User` (joined, optional)
- This person’s pay items (`staffPayItems`, `payItemTypes`) — compensation permission
- Department shift (`shiftTemplates`, via `shiftTemplateId`)
- Pending `staffChangeRequests`

**Rendering Strategy: SSR** — `staff.read`

---

### 34. Staff Detail Page (`/admin/staff/view?staff_id=`)
**Purpose**: View staff profile and history (`staffs._id`)

**Data Fetching:**
- Fetch single `staffs` row; strip pay/tax/bank unless `staff.compensation.read`
- On-leave badge if approved Time off overlaps today
- Recent Hours (last 10), Punctuality (week/month), Pay history, Time off, Staff pay (last 5), documents, onboarding checklist, this person’s pay items, pending change requests

**Related Entities to Include:**
- `User`, `Property`, Department shift, Hours, Pay history, Time off, Staff pay, `staffDocuments`, `staffOnboardingItems`, `staffChangeRequests`, `staffPayItems`

**Rendering Strategy: SSR** — `staff.read`

---

### 34z. My profile (`/admin/staff/myProfile`)
**Purpose**: Self-service for a User linked to Staff. Also the **post-login home** when the user does not have `reports.read` (see `ai/dashboard.md`).

**Data Fetching:** Resolve `staffs` by current `userId`. Own identity (read-only), emergency/contact, masked bank, onboarding, recent Hours, Time off, Payslips, own punctuality (week/month). Submit contact/bank/emergency change requests. Request Time off via `payroll.leave.create`.

**Rendering Strategy: SSR** — `staff.self.read` (linked login; not `staff.read`)

---

### 34a. Shift Management hub (`/admin/shift-management`)
**Purpose**: Landing page with links to Department shifts, Rotations, Attendance Tracker, Cover, Shift, Hours, and Punctuality.

**Data Fetching:**
- No list query. Filter hub links by route access (`staff.read` for the hub).

**Rendering Strategy: SSR** — `staff.read`

---

### 34b. Department shifts (`/admin/shift-management/templates`)
**Purpose**: Define the duty for a department (`shiftTemplates`): name, start clock, and length. `endTime` is the clock that length lands on. A bar is not chosen here.

**Data Fetching:**
- Fetch Department shifts for current property, then page them in the table like Store transactions. Serial numbers continue across pages.
- Include assigned staff count
- **+** creates a template (start clock plus duration in hours and minutes, 15 minutes to 72 hours). Edit is `/admin/shift-management/templates/edit?template_id=`

**Related Entities:** `Property`, `staffs` (by `shiftTemplateId`)

**Rendering Strategy: SSR** — HR/supervisors with `staff.read` / `staff.update`

---

### 34b2. Rotations (`/admin/shift-management/rotations`)
**Purpose**: Define an on/off cycle and place each person in it (`rotations`, `rotationSegments`, `staffRotations`).

**Data Fetching:**
- List rotations for the current property with segments, cycle length, linked duty, and assignment count
- Create a rotation: name, department, optional department shift, and ordered on/off segments (presets: 1 day on / 1 day off, and 1½ days on / 1½ days off). Each segment is 15 minutes to 72 hours. At least one on and one off.
- Assign a staff member: rotation plus the local date and time their first on segment begins (`anchorAt`, stored as UTC in the property timezone)
- Remove an assignment (deactivates that `staffRotations` row). Staff with no rotation keep the daily department shift.
- Delete removes a rotation and its segments when nobody is actively assigned.

**Related Entities:** `rotations`, `rotationSegments`, `staffRotations`, `shiftTemplates`, `staffs`, `Property`

**Rendering Strategy: SSR** — `staff.read` (same as Department shifts)

---

### 34c. Attendance Tracker (`/admin/shift-management/attendance`)
**Purpose**: Live clock for today. Login does **not** start a shift. **My duty** is self-clock. **Today’s floor** is the supervisor board (Start for / End for at server time).

**Data Fetching:**
- **My duty**: resolve linked `staffs` for the logged-in User; honour `clockMethod` (`self` may Start/End; `supervisor` / `kiosk` cannot self-clock)
- **Today’s floor**: rostered / templated staff for today (`staff.read` to view; `staff.update` or `payroll.timesheet.approve` to proxy). Direct reports only when the actor cannot see all team records. Exclude proxying yourself (use My duty).
- After live **Start**, show on time / late (minutes) against the snapshot expected start. Store `clockMethod` (`self` | `proxy`) and `recordedByUserId`.
- **Start shift** / **Start for** inserts `shifts` with **server time now**. A person on a rotation can start only while their current segment is on, unless they are covering someone. The roster slot stores the occurrence span (`startsAt`, `endsAt`, `rotationId`). **End shift** / **End for** finalizes an open session from today or the previous three days and drafts Hours from `clockInAt` / `clockOutAt` when both are set.
- Staff profile **Clock them now** calls the same proxy mutations (convenience, not the morning workflow).

**Related Entities:** `staffs`, `shiftTemplates`, `rotations`, `staffRotations`, `rosterSlots`, `shifts`, `hours`

**Rendering Strategy: SSR** — My duty (`payroll.timesheet.create` or `beverages.read`); floor (`staff.read` / `staff.update` / `payroll.timesheet.approve`)

---

### 34d. Cover (`/admin/shift-management/cover`)
**Purpose**: Reassign who should work a roster day without changing Hours

**Data Fetching:**
- Fetch roster for selected date (assigned staff + existing `rosterSlots`), then page them in the table like Store transactions. Serial numbers continue across pages.
- Assign / clear Cover. Blocked if scheduled staff already started a Shift or has Hours, or covering staff already started a Shift that day

**Related Entities:** `rosterSlots`, `staffs`, `shiftTemplates`, `shifts`, `hours`

**Rendering Strategy: SSR** — `staff.update`

---

### 34e. Shifts (`/admin/shift-management/shift`)
**Purpose**: List actual working sessions (`shifts`). Same table as Attendance Tracker.

**Data Fetching:**
- Managers (`staff.read`): all property shifts. Employees (`payroll.timesheet.create` or `beverages.read`): own rows only (`employeeId` / `userId`). The list pages those rows in the table like Store transactions. Serial numbers continue across pages.
- Employees cannot add, edit, delete, or Finalize
- **+** is the unscheduled path (`staff.create`). Edit is `/admin/shift-management/shift/edit?shift_id=` (`staff.update`). **Finalize** (or End shift) drafts Hours. A daily duty is one session per date. A rotation duty is one session that may have started on an earlier date. Food & beverage rows show the bar beside the department.

**Related Entities:** `staffs`, `bars` (food & beverage worked shifts), `hours`, `shiftTemplates`, `rosterSlots`

**Rendering Strategy: SSR**

---

### 34f. Punctuality (`/admin/shift-management/punctuality`)
**Purpose**: Collective punctuality report for started shifts in a week or month.

**Data Fetching:**
- Fetch `shifts` in the date range for the property (`by_propertyId_date`)
- Score each row from snapshot `punctualityStatus` / `minutesLate`, or fall back to current template vs property-local clock
- Supervisors with `payroll.timesheet.read` or `staff.read` see the team (or direct reports only)
- Drill through to `/admin/staff/view?staff_id=` Punctuality tab

**Related Entities:** `shifts`, `staffs`, `shiftTemplates`, `payrollSettings`, `Property.timezone`

**Rendering Strategy: SSR** — `payroll.timesheet.read` or `staff.read`

---

### 35. Hours Page (`/admin/shift-management/hours`)
**Purpose**: Record and approve hours worked (Hours; schema: `hours`). Old `/admin/payroll-management/hours` redirects here.

**Data Fetching:**
- Fetch all Hours (`hours`) for current property, then page them in the table like Store transactions. Serial numbers continue across pages.
- Include joined `staffs` data
- Filter by: `status`, `workDate`, `employeeId`, `approvedBy`, `source`, locked vs unlocked
- Sort by: `workDate` DESC, `status`
- CSV import action (`source = csv`)
- End shift / Finalize also create draft Hours (`source = shift`)
- Locked Hours are read-only (locked after Prepare pay)

**Related Entities to Include:**
- `staffs` (joined, where `employeeId` matches)

**Rendering Strategy: SSR**
- **Reason**: Hours status changes frequently (draft/submitted/approved), approval workflows require real-time updates, critical for payroll accuracy, requires fresh data

---

### 36. Hours Detail Page (`/admin/shift-management/hours/edit`)
**Purpose**: View or edit one day’s hours. Show “Locked for payroll” when `lockedAt` is set.

**Data Fetching:**
- Fetch single Hours row by `hoursId`
- Fetch joined `staffs`, `Property`, and approver `User` data
- Show hours breakdown, `source` (manual / csv / shift), linked shift if any, approval status, and lock state (`lockedByPayrollId`)
- Reject edits when locked

**Related Entities to Include:**
- `staffs` (joined, where `employeeId` matches)
- `Property` (joined)
- `User` as approver (joined, where `approvedBy` matches, optional)
- `Shift` (optional, where `shiftId` matches)

**Rendering Strategy: SSR**
- **Reason**: Approval status updates in real-time, hours breakdown is critical for payroll, requires fresh data for accuracy, approval workflows are time-sensitive

---

### 36a. Time Off Page (`/admin/payroll-management/time-off`)
**Purpose**: Record and approve time off. Unpaid time off reduces salary on the next payroll.

**Data Fetching:**
- Fetch Time off (`timeOff`) for current property, then page them in the table like Store transactions. Serial numbers continue across pages.
- Join `staffs` and Time-off type (`timeOffTypes`)
- Filter by: `status`, `employeeId`, `timeOffTypeId`, date range
- Actions: create, approve, reject (approved unpaid leave prorates salary)

**Related Entities to Include:**
- `staffs`, Time-off type (`timeOffTypes`)

**Rendering Strategy: SSR**
- **Reason**: Approval affects the next Payroll; cutoff-sensitive

---

### 37. Payroll Page (`/payroll`)
**Purpose**: List payrolls (each is one pay period). Button: **Start payroll** from a pay cycle.

**Data Fetching:**
- Fetch all Payroll records (`payrolls`) for current property, then page them in the table like Store transactions. Serial numbers continue across pages.
- Include summary totals (gross pay, deductions, net pay)
- Filter by: `status`, `payCycleId`, `payPeriodStart`, `payPeriodEnd`, `payDate`
- Start payroll **from a Pay cycle** (period/cutoff/pay date copied)
- Sort by: `payPeriodEnd` DESC, `status`

**Related Entities to Include:**
- None (summary data in entity)

**Rendering Strategy: SSR**
- **Reason**: Payroll status changes frequently (Draft / Ready to review / Approved / Payment files ready / Paid), contains sensitive financial data, approval workflows require real-time updates, critical for compliance

---

### 38. Payroll Detail Page (`/payroll/[payrollId]`)
**Purpose**: One payroll: **Staff pay** table, **Pay items**, totals. Actions: **Prepare pay**, **Approve payroll** (someone else), **Download payment files**, **Mark as paid**.

**Data Fetching:**
- Fetch single Payroll by `payrollId`
- Fetch joined `Property` and creator/approver `User` data
- Fetch all Staff pay with joined `staffs` data and Pay item rows
- Show totals, Pay item breakdown, Payslip / Payment file status
- Actions by status: Prepare pay (locks Hours), Approve payroll (maker ≠ checker; Payslips + GL), Download payment files, Mark as paid
- Show creator vs calculator vs approver; block self-approve

**Related Entities to Include:**
- `Property` (joined)
- `User` as creator/approver
- Staff pay with `staffs` and Pay items (`staffPay`, `payItems`)
- Payslip, Payment file, `JournalEntry` (where `referenceType = Payroll`)

**Rendering Strategy: SSR**
- **Reason**: Contains highly sensitive payroll data, approval status updates in real-time, financial accuracy critical, requires strict access control and fresh data

---

### 38a. Payslip Page (`/payroll/[payrollId]/payslips/[payslipId]`)
**Purpose**: View or download a payslip (frozen after approve)

**Data Fetching:**
- Fetch Payslip by id with Staff pay, Payroll, `staffs`, and linked `Document`

**Rendering Strategy: SSR**
- **Reason**: Sensitive compensation data; employees may view only their own payslip

---

### 38b. Payment Files Page (`/payroll/[payrollId]/export`)
**Purpose**: Download the bank file and the cash/mobile pay list

**Data Fetching:**
- Fetch Payroll and its Payment file records (`payrolls`, `paymentFiles`)
- Generate `generic_csv` / `bank_file` for `paymentMethod = bank`
- Generate `cash_sheet` for cash and mobile_money payees

**Rendering Strategy: SSR**
- **Reason**: Payout file contains bank details; finance-only; status changes on generate/download

---

### 38c. Payroll Settings Page (`/settings/payroll`)
**Purpose**: Pay cycles, holidays, extra pay rules, pay item types, and time-off types

**Data Fetching:**
- Fetch Payroll settings (show `country` / `jurisdictionPack` as read-only)
- Fetch Pay cycle list (one default)
- Fetch Holidays and extra pay rules
- Fetch Pay item type and Time-off type lists
- Statutory components are not deletable; custom components, holidays, and extra schedules can be added

**Rendering Strategy: SSR**
- **Reason**: Controls pay calculation; mistakes affect every run; HR/finance only

---

## Maintenance Management Pages

### 39. Assets Page (`/assets`)
**Purpose**: Manage physical assets and equipment

**Data Fetching:**
- Fetch all `Asset` records for current property (with pagination)
- Include joined `Room` data (if room-specific)
- Include maintenance status and next maintenance date
- Filter by: `status`, `category`, `roomId`, `location`
- Sort by: name, `nextMaintenanceDate`, `status`

**Related Entities to Include:**
- `Room` (joined, optional, where `roomId` matches)

**Rendering Strategy: ISR (revalidate: 1800 seconds / 30 minutes)**
- **Reason**: Asset list changes infrequently, maintenance dates update periodically, status changes are not real-time critical, benefits from caching

---

### 40. Asset Detail Page (`/assets/[assetId]`)
**Purpose**: View asset details and maintenance history

**Data Fetching:**
- Fetch single `Asset` by `assetId`
- Fetch joined `Room`, `RoomType`, and `Property` data
- Fetch all `MaintenanceOrder` records for this asset
- Show depreciation schedule and current value
- Show warranty information

**Related Entities to Include:**
- `Room` with `RoomType` (joined, optional, where `roomId` matches)
- `Property` (joined)
- `MaintenanceOrder` (where `assetId` matches, ordered by `scheduledDate` DESC)

**Rendering Strategy: ISR (revalidate: 1800 seconds / 30 minutes)**
- **Reason**: Asset details change infrequently, depreciation calculations are periodic, maintenance history updates are not real-time, benefits from caching

---

### 41. Maintenance Orders Page (`/admin/maintenance`)
**Purpose**: Manage maintenance work orders. Boards: unassigned (no lead), mine, overdue, due soon (open scheduled visit inside the reminder window). Create is a modal on this page. A reminder list sits above the table when any open scheduled order is due soon or overdue.

**Permission:** `maintenance.order.read` (create: `maintenance.order.assign`)

**Data Fetching:**
- Fetch all `MaintenanceOrder` records for current property (with pagination)
- Include joined `Asset`, `Room`, `Supplier`, and `taskAssignments` + `Employee`
- Include per-order `partsCost` (sum of `maintenanceOrderParts` quantity × unitCost) and `displayCost` (actual, else estimated, else parts total), formatted with the property currency
- Include `reminders` for open scheduled orders inside `reminderDays` (also `getMaintenanceReminders` on the dashboard)
- Include `Document` records (invoices, completion certificates)
- Filter by: `status`, `orderType`, `priority`, `assetId`, `roomId`, lead `staffId`, `dueAt`
- Sort by: `priority`, `dueAt`, `status`

**List columns:** title, type, priority, status, schedule (once / every N months, or —), due, Cost (`displayCost`: actual, else `Est.` estimated, else parts total, in the property currency), lead.

**Create form:** required title; required description (min 5 chars); order type; priority; optional estimated cost labeled with the property currency (falls back to parts total); optional schedule (next date, repeat, remind-me days); optional vendor; lead + helpers; purchased items (`maintenanceOrderParts`: inventory catalog or custom name, quantity, unit cost). Line totals use the property currency. Parts catalog query uses `maintenance.order.read`.

**Related Entities to Include:**
- `Asset` (joined, optional)
- `Room` (joined, optional)
- `Supplier` (joined, optional vendor)
- `Employee` as requester (joined, where `requestedBy` matches)
- `taskAssignments` with `Employee` (lead + helpers)
- `MaintenanceOrderPart` (aggregated as `partsCost` / `displayCost`)
- `InventoryItem` (catalog picker on create, optional)
- `Document` (where `referenceType = 'MaintenanceOrder'` and `referenceId` matches, optional)

**Rendering Strategy: SSR**
- **Reason**: Maintenance order status changes frequently, priority and assignment updates are real-time, critical for operations, requires fresh data

---

### 42. Maintenance Order Detail Page (`/admin/maintenance/edit?order_id=`)
**Purpose**: View/edit maintenance work order details, description, estimated/actual cost, schedule, purchased items, vendor, lead/helpers, checklist, SLA

**Permission:** `maintenance.order.update` (complete: `maintenance.order.complete` as lead or supervisor)

**Data Fetching:**
- Fetch single `MaintenanceOrder` by `maintenanceOrderId`
- Fetch `maintenanceOrderParts` for the order (`parts` + `partsCost`)
- Fetch joined `Asset`, `Room`, `Property`, `Supplier`, `taskAssignments` + `Employee`
- Fetch related `Document` records (invoices, completion certificates, warranty docs)
- Show cost breakdown: estimated, actual, parts total; `dueAt` status

**Edit form:** required description (min 5 chars); estimated and actual cost in the property currency (actual falls back to parts total when blank if parts exist); optional schedule (same fields as create; completing a repeat creates the next visit); purchased items (inventory or custom); status/priority; lead/vendor; notes.

**Related Entities to Include:**
- `Asset` (joined, optional)
- `Room` (joined, optional)
- `Property` (joined)
- `Supplier` (joined, optional)
- `Employee` as requester (joined, where `requestedBy` matches)
- `taskAssignments` with `Employee`
- `MaintenanceOrderPart` (lines: name, quantity, unitCost, optional `inventoryItemId`)
- `InventoryItem` (catalog picker, optional)
- `Document` (where `referenceType = 'MaintenanceOrder'` and `referenceId` matches)

**Rendering Strategy: SSR**
- **Reason**: Order status and SLA updates in real-time, cost breakdown changes, document attachments are time-sensitive, requires fresh data for operations

---

## Financial Management Pages

### 43. Chart of Accounts Page (`/chart-of-accounts`)
**Purpose**: Manage GL account structure

**Data Fetching:**
- Fetch all `ChartOfAccounts` records for current property
- Build hierarchical tree structure (using `parentAccountId`)
- Include account balances (calculated from `JournalEntryLine`)
- Filter by: `accountType`, `isActive`
- Sort by: `accountCode`, name

**Related Entities to Include:**
- Account balances (aggregated from `JournalEntryLine`)

**Rendering Strategy: ISR (revalidate: 3600 seconds / 1 hour)**
- **Reason**: Chart of accounts structure changes very infrequently, account balances update periodically (when journal entries are posted), benefits significantly from caching, balances can be slightly stale

---

### 44. Chart of Accounts Detail Page (`/chart-of-accounts/[accountId]`)
**Purpose**: View account details and transactions

**Data Fetching:**
- Fetch single `ChartOfAccounts` by `accountId`
- Fetch child accounts (if parent)
- Fetch parent account (if child)
- Fetch recent `JournalEntryLine` records (last 100)
- Show account balance and transaction history

**Related Entities to Include:**
- Child `ChartOfAccounts` (where `parentAccountId` matches)
- Parent `ChartOfAccounts` (where `accountId` matches parent, optional)
- `JournalEntryLine` with `JournalEntry` (where `accountId` matches, ordered by `createdAt` DESC, limit 100)

**Rendering Strategy: ISR (revalidate: 3600 seconds / 1 hour)**
- **Reason**: Account structure changes infrequently, transaction history is historical (not real-time), account balance updates periodically, benefits from caching

---

### 45. Journal Entries Page (`/journal-entries`)
**Purpose**: Manage accounting journal entries

**Data Fetching:**
- Fetch all `JournalEntry` records for current property (with pagination)
- Include entry totals and status
- Filter by: `status`, `entryType`, `entryDate`, `referenceType`
- Sort by: `entryDate` DESC, `entryNumber`

**Related Entities to Include:**
- None (summary data in entity)

**Rendering Strategy: SSR**
- **Reason**: Journal entry status changes (draft/posted/reversed), posting workflows require real-time updates, critical for accounting accuracy, requires fresh data for audit compliance

---

### 46. Journal Entry Detail Page (`/journal-entries/[journalEntryId]`)
**Purpose**: View/edit journal entry details

**Data Fetching:**
- Fetch single `JournalEntry` by `journalEntryId`
- Fetch joined `Property` and `Employee` data
- Fetch all `JournalEntryLine` records with joined `ChartOfAccounts` data
- Show reference entity (based on `referenceType` and `referenceId`)
- Verify debits equal credits

**Related Entities to Include:**
- `Property` (joined)
- `Employee` (joined, where `postedBy` matches, optional)
- `JournalEntryLine` with `ChartOfAccounts` (where `journalEntryId` matches)
- Reference entity (polymorphic based on `referenceType`)

**Rendering Strategy: SSR**
- **Reason**: Journal entry status and posting updates in real-time, critical for accounting accuracy, audit trail requires fresh data, posting workflows are time-sensitive

---

### 47. Expenses Page (`/admin/expenses`)
**Purpose**: Property cash-outflow ledger. Period totals by category (utilities, supplies, staff, maintenance, other) plus the paid list. Record expense for ad-hoc operating spend.

**Data Fetching:**
- Fetch `Expense` records for current property in the selected period (`expenseDate` range in property timezone), then page them in the table like Store transactions. Serial numbers continue across pages.
- Period control: day / week / month / year (default today)
- Summarize amounts by `category` for the same range
- Include source label and link (`PropertyBill`, `Payroll`, `MaintenanceOrder`, `PurchaseOrder`, `Manual`)
- Filter by: `category`
- Sort by: `expenseDate` DESC

**Related Entities to Include:**
- `billPeriods` / `billAccounts` (when `sourceType = PropertyBill`)
- `payrolls` (when `sourceType = Payroll`)
- `maintenanceOrders` (when `sourceType = MaintenanceOrder`)
- `purchaseOrders` (when `sourceType = PurchaseOrder`)
- `payments` (same `referenceType` / `referenceId` as the expense source)

**Rendering Strategy: SSR**
- **Reason**: Paid status and new rows update as finance records spend; property-scoped finance data.

**Permissions:** `expenses.read` (list/summary); `expenses.create` (Record expense)

---

### 48. Expense Detail Page (`/admin/expenses` row / later `[expenseId]`)
**Purpose**: v1 uses source links from the list (bill, payroll run, work order, PO). A dedicated detail route is later.

**Data Fetching:**
- Fetch single `Expense`
- Join source document and `Payment` by `sourceType` / `sourceId`

**Rendering Strategy: SSR**
- **Reason**: Linked documents and payment confirmation must be current.

---

### 49. Billing Hub (`/admin/billing`)
**Purpose**: Due this week, overdue, links to accounts and bills

**Data Fetching:**
- Fetch `billPeriods` for current property where due this week or `status = overdue`
- Include joined `billAccounts` (name, type, frequency, provider)

**Related Entities to Include:**
- `billAccounts`
- `billPeriods`

**Rendering Strategy: SSR**
- **Reason**: Cron stamps overdue daily; due window is operational.

**Permissions:** `billing.period.read`

---

### 50. Bill Accounts Page (`/admin/billing/accounts`)
**Purpose**: Admin configures standing obligations (not per-invoice)

**Data Fetching:**
- Fetch `billAccounts` for current property, then page them in the table like Store transactions. Serial numbers continue across pages.
- Filter by: `billType`, `frequency`, `isActive`
- Sort by: name

**Related Entities to Include:**
- `Supplier` (optional `supplierId`)

**Rendering Strategy: SSR**
- **Reason**: Account setup is property-scoped and gated by `billing.account.*`.

**Permissions:** `billing.account.read` (create/update as listed in RBAC)

---

### 50a. Bills Page (`/admin/billing/bills`)
**Purpose**: Capture period amounts/documents and mark paid

**Data Fetching:**
- Fetch `billPeriods` for current property, then page them in the table like Store transactions. Serial numbers continue across pages.
- Include joined `billAccounts`
- Include `billDocuments`
- Filter by: `status`, `billType` (via account), `dueDate`, `periodStart`
- Sort by: `dueDate` ASC, `status`

**Actions:**
- Capture: amount, invoice number, meters if metered, upload bill (`kind = bill`)
- Mark paid: payment method; requires amount + bill document; inserts `Payment` + `Expense` after duplicate check; optional receipt upload

**Related Entities to Include:**
- `billAccounts`
- `billDocuments`
- `payments` (`referenceType = PropertyBill`)
- `expenses` (after pay)

**Rendering Strategy: SSR**
- **Reason**: Status (`expected` / `pending` / `paid` / `overdue`) and cron-generated rows must be current.

**Permissions:** `billing.period.read` / `update` / `billing.pay`

---

### 51. Payments Page (`/payments`)
**Purpose**: Manage all payments (received and made)

**Data Fetching:**
- Fetch all `Payment` records for current property (with pagination)
- Include reference entity information (based on `referenceType` and `referenceId`)
- Include `Document` records (receipts, bank statements)
- Filter by: `paymentType`, `status`, `paymentMethod`, `paymentDate`, `referenceType`
- Sort by: `paymentDate` DESC, `status`

**Related Entities to Include:**
- `Employee` (joined, where `processedBy` matches, optional)
- Reference entity (polymorphic based on `referenceType`)
- `Document` (where `referenceType = 'Payment'` and `referenceId` matches, optional)

**Rendering Strategy: SSR**
- **Reason**: Payment status changes frequently (pending/completed/failed/refunded), real-time payment processing, critical for cash flow management, requires fresh data for reconciliation

---

### 52. Payment Detail Page (`/payments/[paymentId]`)
**Purpose**: View payment details and documents

**Data Fetching:**
- Fetch single `Payment` by `paymentId`
- Fetch joined `Property` and `Employee` data
- Fetch reference entity (based on `referenceType` and `referenceId`)
- Fetch all related `Document` records (receipts, bank statements, transaction confirmations)

**Related Entities to Include:**
- `Property` (joined)
- `Employee` (joined, where `processedBy` matches, optional)
- Reference entity (polymorphic based on `referenceType`)
- `Document` (where `referenceType = 'Payment'` and `referenceId` matches)

**Rendering Strategy: SSR**
- **Reason**: Payment status updates in real-time, transaction confirmations are time-sensitive, critical for financial reconciliation, requires fresh data

---

## Reporting & Analytics Pages

### 53. Reports Dashboard (`/reports`)
**Purpose**: View and manage reports

**Data Fetching:**
- Fetch all `Report` records for current property (with pagination)
- Include `ReportSnapshot` data (latest snapshot per report)
- Filter by: `reportType`, `isScheduled`
- Sort by: `lastRunAt` DESC, name

**Related Entities to Include:**
- Latest `ReportSnapshot` per report (where `reportId` matches, ordered by `snapshotDate` DESC, limit 1)

**Rendering Strategy: ISR (revalidate: 1800 seconds / 30 minutes)**
- **Reason**: Report configurations change infrequently, snapshot data is pre-calculated and cached, report generation is periodic, benefits from caching for performance

---

### 54. Report Detail Page (`/reports/[reportId]`)
**Purpose**: View report configuration and results

**Data Fetching:**
- Fetch single `Report` by `reportId`
- Fetch all `ReportSnapshot` records (with pagination)
- Show report configuration and metrics
- Display latest snapshot data

**Related Entities to Include:**
- `ReportSnapshot` (where `reportId` matches, ordered by `snapshotDate` DESC)

**Rendering Strategy: ISR (revalidate: 1800 seconds / 30 minutes)**
- **Reason**: Report snapshots are pre-calculated and cached, configuration changes infrequently, historical data doesn't need real-time updates, benefits from caching

---

### 55. Report Builder Page (`/reports/new`)
**Purpose**: Create custom report configurations

**Data Fetching:**
- Fetch available metrics and date range options
- Fetch `Property` data for filtering
- No entity data needed (creation form)

**Related Entities to Include:**
- `Property` (for property selection)

**Rendering Strategy: SSG or SSR**
- **Reason**: Static form page, property list changes infrequently, can use SSG for performance or SSR for property-specific filtering, no real-time data needed

---

## Document Management Pages

### 56. Documents Page (`/documents`)
**Purpose**: Manage uploaded documents

**Data Fetching:**
- Fetch all `Document` records for current property (with pagination)
- Include reference entity information (based on `referenceType` and `referenceId`)
- Include `Employee` data (uploader, verifier)
- Filter by: `documentType`, `referenceType`, `isVerified`, `uploadedBy`, `uploadedAt`
- Sort by: `uploadedAt` DESC, `documentType`

**Related Entities to Include:**
- `Employee` as uploader (joined, where `uploadedBy` matches)
- `Employee` as verifier (joined, where `verifiedBy` matches, optional)
- Reference entity (polymorphic based on `referenceType`)

**Rendering Strategy: SSR**
- **Reason**: Documents are uploaded in real-time, verification status changes, document list updates frequently, requires fresh data for compliance and audit trails

---

### 57. Document Detail Page (`/documents/[documentId]`)
**Purpose**: View document details and metadata

**Data Fetching:**
- Fetch single `Document` by `documentId`
- Fetch joined `Property` and `Employee` data
- Fetch reference entity (based on `referenceType` and `referenceId`)
- Show OCR extracted data (if available)
- Display document file

**Related Entities to Include:**
- `Property` (joined)
- `Employee` as uploader (joined, where `uploadedBy` matches)
- `Employee` as verifier (joined, where `verifiedBy` matches, optional)
- Reference entity (polymorphic based on `referenceType`)

**Rendering Strategy: SSR**
- **Reason**: Verification status updates in real-time, OCR processing status changes, document access requires authentication, requires fresh data for compliance

---

## Integration & System Pages

### 58. Integrations Page (`/integrations`)
**Purpose**: Manage external system integrations

**Data Fetching:**
- Fetch all `Integration` records for current property
- Include sync status and last sync timestamp
- Filter by: `integrationType`, `status`
- Sort by: `integrationType`, `status`

**Related Entities to Include:**
- None (standalone entity)

**Rendering Strategy: SSR**
- **Reason**: Integration status changes frequently (active/inactive/error), sync status updates in real-time, error messages are time-sensitive, requires fresh data for monitoring

---

### 59. Integration Detail Page (`/integrations/[integrationId]`)
**Purpose**: View/edit integration configuration

**Data Fetching:**
- Fetch single `Integration` by `integrationId`
- Fetch joined `Property` data
- Show configuration (masked/encrypted)
- Show sync history and error logs

**Related Entities to Include:**
- `Property` (joined)

**Rendering Strategy: SSR**
- **Reason**: Integration status and sync history update in real-time, error logs are time-sensitive, configuration changes require authentication, requires fresh data for troubleshooting

---

### 60. Audit Logs Page (`/admin/audit-logs`)
**Purpose**: View the cross-module audit trail. Role permission history has its own screen: `/admin/user/role/audit`.

**Permission:** `system.audit`

**Data Fetching:**
- Fetch `AuditLog` records for the current property, or organization scope. Load more appends the next rows. Serial numbers continue down the list.
- Filter by category
- Sort by: `timestamp` DESC

**Related Entities to Include:**
- `User` (joined)
- `Property` (joined)

**Rendering Strategy: SSR**
- **Reason**: Audit logs are created in real-time, security and compliance critical, requires immediate visibility of system actions, filtering needs fresh results

---

## Dashboard Pages

### 61. Main Dashboard (`/admin/dashboard`)
**Purpose**: Property financial and operational health for users with `reports.read`. Default tab is P&L / RevPAR when the user has `reports.financial.read`; otherwise the first operational tab they can open. Spec: `ai/dashboard.md`. Not signed-in-person work (no my shift / my tasks).

**Permission:** page requires `reports.read`. After logon (and for `/`, sign-in default, setup finish, unauthorized primary button, Back fallback), `getPostLoginPath` sends `reports.read` users here and everyone else to `/admin/staff/myProfile`.

**Data Fetching:**
- Properties via `listAccessibleProperties` (auth `propertyIds` only; do not use `getAllProperties`, which needs `properties.read`)
- Summaries are tabs. P&L / RevPAR is listed when the user has `reports.financial.read`. Other tabs appear only if the module read key is present; the active tab’s query runs:
  - P&L / RevPAR: `getFinancialReport` (`reports.financial.read`) — day / week / month / year via `cashPeriod`; earned room nights and short stays, plus Beverages revenue and Restaurant revenue (`restaurantRevenue`). On-the-books room revenue is separate and is not in the total. Expenses by category, occupancy, ADR, RevPAR, TRevPAR, GOP, GOPPAR. Occupancy and available room nights stop at today when the selected period is still open, matching Lodging and the occupancy chart. Spec: `ai/dashboard.md`
  - Rooms: `getRoomsSnapshot` (`rooms.read` or `reservations.read`) — occupancy counts; today’s arrivals / departures / in-house (max 5 each)
  - Front desk reminders (`getDeskReminders`, on `/admin/room-management` and `/admin/room-management/reservation`): short stays ending within an hour, and retainer follow-ups for checked-in overnight guests. The lodging overview itself requires `reports.read`.
  - Housekeeping: `getHousekeepingSnapshot` (`housekeeping.task.read`) — open / overdue / unassigned; up to 5 overdue titles
  - Inventory: `getInventoryDashboard` (`inventory.read`)
  - Beverages today: stock-implied today snapshot (`beverages.read`) from today’s `userStockLogs`; open reorder count if `inventory.read`. Drill-through: `/admin/bar-management`. (Live query may still be named `getFnBTodaySnapshot` until rename.)
  - Restaurant today: `getRestaurantTodaySnapshot` (`restaurant.read`) — revenue, food cost %, open checks, occupied tables. Drill-through: `/admin/restaurant`.
  - Billing: `listDashboard` (`billing.period.read`)
  - Staff: `getStaffTurnover` (`staff.read`, `convex/staff.ts`) — month or year (default year) employee turnover, department breakdown, and up to 8 leavers linking to `/admin/staff/view?staff_id=`. The same panel is the year strip at the top of `/admin/staff`.
- Do not call `getAllRooms` or `getAllReservations`. Do not chart raw `salesSummaries` SKU rows on this page (period charts live on the Bar Management hub).

**Related Entities to Include:**
- `Property` (accessible ids: name, currency, timezone)
- `rooms` (sellable inventory for RevPAR; status counts)
- `reservations` (period room nights + revenue; today arrivals/departures/in-house)
- `expenses` (period P&L by category)
- `housekeepingTasks` (open/overdue/unassigned counts)
- `inventoryItems` / `purchaseOrders` (inventory dashboard payload)
- `userStockLogs` (period Beverages revenue; today qty + revenue)
- `reorderAlerts` (open count)
- `billPeriods` / `billAccounts` (overdue, due this week)
- `maintenanceOrders` (reminder strip only, when the user has `maintenance.order.read`: open scheduled visits inside `reminderDays`)
- `staffs` (Staff tab and the `/admin/staff` year strip: headcount, hires, leavers, turnover)

**Rendering Strategy: SSR**
- **Reason**: Operational counts change through the day; each card is a live Convex subscription scoped to the selected property.

---

## Summary

### Total Pages: 80

**Breakdown by Category:**
- Core Platform: 6 pages
- Room Management: 13 pages
- Beverages: live Bar Management hub + My Stock Today + beverage POS (permissions `beverages.*`)
- Restaurant (live): hub, menu, recipes, restaurant inventory, tables, POS, orders, kitchen under `/admin/restaurant/...` (permissions `restaurant.*`)
- Inventory Management: 8 pages (includes inventory tasks)
- Staff: 2 pages
- Shift Management: 9 pages (hub, Department shifts, Rotations, Attendance Tracker, Cover, Shift, Hours, Hours edit, Punctuality)
- Payroll Management: 6 pages (Time off, Payroll, Payroll detail, Payslip, Payment files, Payroll settings)
- Maintenance Management: 4 pages
- Task Assignment: 3 pages (My tasks, templates, SLA defaults)
- Financial Management: 10 pages
- Reporting & Analytics: 3 pages
- Document Management: 2 pages
- Integration & System: 3 pages
- Dashboard: 1 page

### Rendering Strategy Distribution

**SSR (Server-Side Rendering): ~49 pages (75%)**
- **Use Cases**: Real-time operational data, status changes, approval workflows, sensitive data, authentication-required pages
- **Examples**: Reservations, Orders, Rooms, Payments, Expenses, Hours, Dashboard
- **Revalidation**: None (always fresh on each request)

**ISR (Incremental Static Regeneration): ~15 pages (25%)**
- **Use Cases**: Data that changes periodically but not constantly, benefits from caching, can tolerate slight staleness
- **Revalidation Intervals**:
  - **5 minutes (300s)**: Room Types, Room Type Details
  - **10 minutes (600s)**: Rate Plans, Menu Items, Recipes, Recipe Details
  - **30 minutes (1800s)**: Suppliers, Assets, Reports, Report Details
  - **1 hour (3600s)**: Chart of Accounts, Chart of Accounts Detail
- **Examples**: Room Types, Menu Items, Recipes, Suppliers, Assets, Reports

**SSG (Static Site Generation): ~1 page (1%)**
- **Use Cases**: Static forms, rarely-changing configuration pages
- **Examples**: Report Builder (can also use SSR for property-specific filtering)

### Rendering Strategy Decision Guidelines

1. **Use SSR when:**
   - Data changes frequently (status updates, real-time operations)
   - Requires authentication/authorization
   - Contains sensitive data (PII, financial, payroll)
   - Approval workflows or time-sensitive operations
   - Real-time dashboards and operational pages

2. **Use ISR when:**
   - Data changes periodically but not constantly
   - Can benefit from caching for performance
   - Slight data staleness is acceptable
   - Reference data (room types, menu items, suppliers)
   - Pre-calculated reports and snapshots

3. **Use SSG when:**
   - Content is truly static or changes very rarely
   - No user-specific data required
   - Public-facing pages (if applicable)
   - Configuration forms with minimal dynamic data

### Revalidation Interval Recommendations

- **5 minutes**: Frequently referenced but relatively stable data (room types)
- **10 minutes**: Periodic updates with moderate change frequency (menu items, rate plans)
- **30 minutes**: Infrequently changing reference data (suppliers, assets, reports)
- **1 hour**: Very stable data with periodic updates (chart of accounts)

### Key Data Fetching Patterns

1. **List Pages**: Always include pagination, filtering, and sorting
2. **Detail Pages**: Include the main entity + all related entities via joins
3. **Polymorphic References**: Use `referenceType` and `referenceId` to fetch related entities dynamically
4. **Aggregations**: Include counts, sums, and averages for summary statistics
5. **Recent History**: Limit to last 10-50 records for performance
6. **Status Filtering**: Always filter by active/status fields where applicable
7. **Property Scoping**: All queries should be scoped to current property (except system-wide pages like Users, Roles)

### Performance Considerations

- Use pagination for all list pages. Shared tables show 10 rows per page, and serial numbers continue across pages.
- Limit related entity queries (e.g., "last 10 reservations")
- Use database indexes on foreign keys and frequently filtered fields
- Consider caching for frequently accessed data (e.g., room types, menu items)
- Use eager loading for required joins, lazy loading for optional relationships
- Implement virtual scrolling for large lists

