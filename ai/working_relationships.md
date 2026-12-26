# Working Relationships: Real-Life Scenarios
## Hospitality Management Suite - Entity Interactions Explained

This document explains how the entities in the Hospitality Management Suite work together in real-world scenarios, using practical examples from a typical hotel operation.

---

## Table of Contents
1. [The Foundation: Property, Users, and Access Control](#the-foundation)
2. [A Guest's Journey: From Booking to Checkout](#guest-journey)
3. [Behind the Scenes: Room Operations](#room-operations)
4. [Restaurant: From Menu to Payment](#restaurant)
5. [Inventory Management: From Purchase to Consumption](#inventory-management)
6. [People Management: Employees and Payroll](#people-management)
7. [Maintenance: Keeping Everything Running](#maintenance)
8. [Financial Management: The Money Trail](#financial-management)
9. [Document Management: The Paper Trail](#document-management)
10. [Reporting: Making Sense of It All](#reporting)

---

## The Foundation: Property, Users, and Access Control {#the-foundation}

### The Multi-Property Setup

Imagine a hospitality company that operates three properties:
- **Grand Hotel Downtown** (Property ID: 1)
- **Seaside Resort** (Property ID: 2)
- **Mountain Lodge** (Property ID: 3)

Each **Property** is completely isolated in the system. All rooms, employees, inventory, and financial records are scoped to a specific property. This means when you're logged in as a user at Grand Hotel Downtown, you only see data for that property.

### User Access and Roles

**Sarah Johnson** is a Finance Manager who oversees all three properties. In the system:
- **User** record: `userId: 101`, `email: sarah.johnson@company.com`
- **UserRole** records:
  - Property 1 (Grand Hotel): Role "Finance Manager" (can view all financials, approve expenses)
  - Property 2 (Seaside Resort): Role "Finance Manager" (same permissions)
  - Property 3 (Mountain Lodge): Role "Finance Viewer" (read-only access)

When Sarah logs in, the system checks her **UserRole** entries to determine which properties she can access and what she can do at each. She can switch between properties in the UI, and the system automatically filters all data to the selected property.

**Mike Chen** is a Housekeeping Supervisor at Grand Hotel Downtown only:
- **User** record: `userId: 102`
- **Employee** record: `employeeId: 201` (linked to `userId: 102`)
- **UserRole** record: Property 1, Role "Housekeeping Supervisor"

Mike's **User** account links to his **Employee** record, which means:
- He can use **Attendance Tracker** (Start/End shift writes a `shifts` row, then draft **Hours** on End shift). Logging in does not start a shift.
- He can be assigned **HousekeepingTask** records
- His hours are tracked for **Payroll** calculations
- He can upload **Document** records (e.g., maintenance photos)

Permissions are checked **at the property being accessed**. Sarah's Finance Manager rights at Grand Hotel do not apply at Mountain Lodge, where she is Finance Viewer.

### Inviting a new user (Clerk)

New people are not typed into a create-user form. An admin at Grand Hotel sends a Clerk invitation: email + a defined Role (for example "Housekeeping Supervisor") + Property 1. That is stored as a **PendingInvite**. When Mike accepts the email and signs up:

- Clerk creates the identity
- Convex creates the **User** row
- The pending invite is fulfilled into a **UserRole** (Property 1, Housekeeping Supervisor)
- `assignedBy` is the admin who sent the invite

If Mike later also works at Seaside Resort, the admin **cannot invite the same email again**. They open Mike's user record and **Add access** (Role + Property 2). Promotion or demotion is the same screen (change or remove the UserRole). Administrator changes follow last-admin and peer-admin rules (see `ai/RBAC.md`).

**Not all Users are Employees**: An external auditor might have a **User** account with "Auditor" role but no **Employee** record, since they're not on payroll.

---

## A Guest's Journey: From Booking to Checkout {#guest-journey}

### Scenario: John Smith Books a Room

**Step 1: Front desk opens New Reservation (find-or-create)**

John Smith calls to book a room. The agent opens **Reservations → Add New Reservation** (not Guests first). They search guests by name, email, or phone (`searchGuests`). Not found, so they switch to **New guest** and enter essentials only:
- `firstName: "John"`
- `lastName: "Smith"`
- `email: "john.smith@email.com"`
- `phone: "+1-555-0123"`

Optional CRM fields (photo, address, DOB, loyalty, occupation, state of origin, spouse biodata) can be filled later on **Guests**. Spouse biodata is shown only after “Add spouse biodata” is checked. Returning guests are selected from search; Guests list also has **Book stay** (`?guest_id=`) to open the reservation form with that guest preselected.

**Step 2: Reservation Creation**

The agent checks available rooms. The system queries:
- **Room** table: active rooms that are not out-of-order / maintenance for `propertyId = 1`
- **RoomType** table: Finds "Deluxe Room" with `baseRate: $150/night`
- **RatePlan** table: Checks for active promotions (finds "Summer Special" with 10% discount)

`createReservation` runs as one mutation: if new-guest details were supplied, it inserts a **Guest** then the **Reservation**; if an existing `guestId` was chosen, it only inserts the reservation. Auth records the receptionist:

- Guest (when new): `guestId: 5001`, `propertyId: 1`, name + contact, `searchName: "John Smith"`
- Reservation:
  - `reservationId: 10001`
  - `propertyId: 1`
  - `guestId: 5001` (John Smith)
  - `roomId: 205` (assigned room)
  - `checkInDate: 2024-07-15`
  - `checkOutDate: 2024-07-18` (3 nights)
  - `rate: $135/night` (after discount)
  - `totalAmount: $405`
  - `status: "confirmed"`
  - `confirmationNumber: "GH-2024-10001"`
  - `bookedByUserId: <signed-in User id>` (receptionist on duty)
  - `stayKind: "overnight"`

A short stay is the same mutation with `stayKind: "short"`, a clock `checkInDate`, and `durationHours` from 1 to 7. The server sets `checkOutDate`, `rate`, and `totalAmount` from `shortStayRates` for that room type. It refuses the room when an overnight reservation already holds that calendar day, while a guest is still checked in (including the checkout morning), or while the vacant room is not housekeeping-ready (an open clean or an inspection that has not been passed). Check-in of an overnight stay is refused for the same housekeeping reason. A future overnight booking is still allowed. Short stays do not count as sold nights.

A receptionist cannot create a stay that already started. Overnight check-in is compared as a calendar day; a short stay cannot start before midnight today in the property timezone. An administrator can. The form skips that check when desk mode is `admin`, and `createReservation` enforces the same rule with `isAdministratorAtProperty`. Check-out must still be after check-in.

When a checked-in overnight guest may stay longer, the desk marks `mayExtend` or waits for the property reminder window (`retainerReminderDays`, default today and tomorrow). `getDeskReminders` lists deposit, desk cash, balance, and the last follow-up. The receptionist sets the new length with − and +, then chooses Extend stay. `extendOvernightStay` adds that many nights (1–30) at the agreed nightly rate and records the follow-up as extending. The guest is not extended automatically. The extra charge is collected at checkout. The server stores the overnight total as rate × nights. The desk edits the rate; the total follows.

**Step 3: Payment Processing**

John pays a $200 deposit toward the $405 stay. The reservation stores `depositAmount: $200` and a **Payment** for the same $200 (`paymentType: "reservation"`, `status: "completed"`, `includedInDeposit: true`, payment method cash, card, transfer, or other). Card stores the last 4 RRN digits. Transfer stores the last 4 digits of the sending account. Because the payment is marked included in the deposit, settlement does not count the $200 twice. Check-in may collect at most the unpaid room balance ($205). That desk collection is a separate **Payment** (`includedInDeposit: false`, `shiftId` of the open front-office shift) and does not increase `depositAmount`. If the deposit had covered the whole room charge, check-in would take no cash. A bar or restaurant charge posted to the room is a separate incidental payment. It increases the checkout balance and does not increase the deposit. Older check-ins that copied the same cash into `depositAmount` and a payment are folded when that payment is closer to check-in than to checkout, so the cash counts once.

**Step 4: Check-In Day Arrives**

On July 15th, John arrives. The front desk:
1. Updates **Reservation**: `status: "checked-in"`, `checkedInAt: 2024-07-15 14:30:00`
2. Updates **Room**: `status: "occupied"`, `roomId: 205`
3. Creates a **HousekeepingTask** for stayover service:
   - `taskType: "stayover"`
   - `status: "pending"`
   - `source: "reservation_stayover"`
   - `dueAt`: now + stayover SLA default (180 minutes)
   - Lead `taskAssignment` to the housekeeping department supervisor (Mike Chen)

**Step 5: Room Service Order (Restaurant)**

John orders room service on July 16th. The system:
1. Creates a **RestaurantOrder**:
   - `orderId: 2001`
   - `propertyId: 1`
   - `reservationId: 10001` (links to John's reservation)
   - `orderType: "room-service"`
   - `serverId: 202` (Restaurant employee)
   - `status: "pending"`

2. Creates **RestaurantOrderLine** records:
   - Line 1: `menuItemId: 50` (Caesar Salad), `quantity: 1`, `unitPrice: $12`
   - Line 2: `menuItemId: 75` (Grilled Salmon), `quantity: 1`, `unitPrice: $28`
   - Line 3: `menuItemId: 120` (House wine by the glass), `quantity: 1`, `unitPrice: $18`

3. Calculates totals: `subtotal: $58`, `taxAmount: $4.64`, `totalAmount: $62.64`

4. When the order is completed, inventory is automatically deducted (see [Inventory Management](#inventory-management) section).

**Note:** Beverage bar sales use a separate live module (Beverages / bar POS `orders`) and are not merged with `RestaurantOrder`.

**Step 6: Checkout**

On July 18th, John checks out. If he had left on July 17, `checkOutDate` would move to noon that day and `totalAmount` would drop to two nights ($270). The unused night is released. Money already paid above the new charge is a credit, and checkout still completes.
1. **Reservation** updated: `status: "checked-out"`, `checkedOutAt: 2024-07-18 11:00:00`
2. Final payment processed: Remaining balance (room charge + incidentals − deposit − desk cash) charged to card
3. **Payment** record created: `paymentId: 3002`, `amount` equal to that balance, `referenceType: "Reservation"`, `referenceId: 10001`, `shiftId` of the shift that took it
4. **Room** updated: `status: "available"` (room status is not set to dirty/cleaning). The room is not ready to sell.
5. **HousekeepingTask** created for checkout cleaning (`source: reservation_checkout`, high priority). Lead is the housekeeping department supervisor. Front desk cannot check a guest in while this task, or the inspection that follows it, is open.

**Step 7: Financial Posting**

At end of day, the system automatically creates **JournalEntry** records:
- **JournalEntry** `entryId: 5001`:
  - `referenceType: "Reservation"`
  - `referenceId: 10001`
  - `entryType: "automatic"`
  - `totalDebit: $405`, `totalCredit: $405`
  
- **JournalEntryLine** records:
  - Line 1: `accountId: 4100` (Room Revenue), `debitAmount: $405`
  - Line 2: `accountId: 1100` (Accounts Receivable), `creditAmount: $405`

This posts the room revenue to the General Ledger (**ChartOfAccounts**).

---

## Behind the Scenes: Room Operations {#room-operations}

### Housekeeping Workflow

**Morning Routine (7:00 AM)**

The housekeeping supervisor (Mike Chen) logs into the system and sees a dashboard of **HousekeepingTask** records for the day:
- Room 205: Checkout cleaning (high priority)
- Room 301: Stayover service (medium priority)
- Room 412: Deep clean (scheduled)

Mike assigns a **lead** (and optional helpers) via **taskAssignments**:
- **HousekeepingTask** checkout for Room 205:
  - Lead `staffId: 203` (Maria Garcia, housekeeper)
  - `status` stays `"pending"` until she starts
  - `dueAt` from checkout SLA default (45 minutes)

**Task Execution (8:15 AM)**

Maria starts cleaning Room 205:
1. Updates **HousekeepingTask**: `status: "in-progress"`, `startedAt: 2024-07-18 08:15:00` (any assignee may start)
2. Uses cleaning supplies. The system tracks inventory usage:
   - Creates **InventoryTransaction** records:
     - `transactionId: 6001`: `inventoryItemId: 1001` (Cleaning Solution), `quantity: -0.5` (liters), `referenceType: "HousekeepingTask"`, `referenceId: 4002`
     - `transactionId: 6002`: `inventoryItemId: 1002` (Towels), `quantity: -4` (pieces), `referenceType: "HousekeepingTask"`, `referenceId: 4002`
3. Updates **InventoryItem** records: `currentQuantity` is reduced accordingly.

**Task Completion (9:30 AM)**

Maria is the **lead**, so she can mark the clean done. Helpers cannot.
1. Updates **HousekeepingTask**:
   - `status: "completed"` (shown as Cleaned)
   - `completedAt: 2024-07-18 09:30:00`
   - `actualDuration: 75` minutes (vs. `estimatedDuration: 60`) — productivity-only; does not post Hours
   - `notes: "Room in excellent condition"`
2. **Room** stays `"available"`. `lastCleanedAt` is not set yet. The room list shows **Awaiting inspection**.
3. The system opens one **HousekeepingTask** inspection (`followsTaskId` is Maria’s clean, `source: reservation_checkout`). The lead is the housekeeping department supervisor, not Maria. A second open inspection is not created.

**Inspection (9:40 AM)**

Mike passes the inspection. Maria cannot pass her own clean. A user with assign or complete permission can, including when they cleaned the room themselves.
1. Inspection `status: "completed"` (shown as Passed). `failed` with a note would send Room 205 back for another checkout clean.
2. **Room** `lastCleanedAt: 2024-07-18 09:40:00`. Occupancy is synced from checked-in stays, so `status` is `"available"` when no guest is in house. The list shows **Ready**, and front desk can check the next guest in.

The system tracks productivity: Maria completed the clean in 75 minutes, which is 15 minutes over estimate. This data feeds into performance reports. On-time vs SLA uses `completedAt <= dueAt` (G3). A failed inspection is not a completion.

### Room Status Management

The **Room** entity's `status` field drives sellability:
- `"available"`: Can be sold once housekeeping is Ready. An open clean shows **Not ready**. An open inspection and no open clean shows **Awaiting inspection**.
- `"occupied"`: A guest is checked in. An open stayover shows **Not serviced**. An open spot-check shows **Spot-check**. Neither blocks the desk. When both are done, the list shows **Serviced**. Staff cannot set occupied by hand, and a stale occupied flag with no checked-in stay is treated as available.
- `"out-of-order"`: Cannot be sold (maintenance issue). Front desk can return it to `available` only after the room is Ready.
- `"maintenance"`: Under repair. Same return rule as out of order.

There is no `dirty` / `cleaning` status. Readiness is derived from open housekeeping tasks. The supervisor’s inspection pass is what releases a vacant room.

A receptionist can also file a **HousekeepingTask** during the stay (`source: "front_desk"`) for extra towels, a spill, or an early clean. The note is required. No lead is chosen; the row stays on the unassigned board until a supervisor assigns it. That request does not open templates, SLA, or task edit.

When a room goes out of order:
1. **Room** updated: `status: "out-of-order"`
2. **MaintenanceOrder** created (see [Maintenance](#maintenance) section)
3. Any existing **Reservation** records for that room are flagged for reassignment

---

## Restaurant: From Menu to Payment {#restaurant}

**Beverages** (live bar management, beverages catalog, beverage POS) is a **separate** module — see `ai/Bar inventory and sales management system design PRD.md`. This section covers the **live Restaurant** dining flow. Do not merge beverage `orders` with `RestaurantOrder` / `restaurantOrders`.

### Menu Item Costing

**The Recipe System**

The hotel restaurant serves "Grilled Salmon" (`menuItemId: 75`). The chef has defined a **Recipe**:
- `recipeId: 25`
- `menuItemId: 75`
- `name: "Grilled Salmon Recipe"`
- `servings: 1`

The **Recipe** links to **RecipeLine** records that specify restaurant ingredients (`restaurantInventoryItemId`), not hotel storeroom items:
- Line 1: `restaurantInventoryItemId` Salmon Fillet, `quantity: 0.2` (kg), `unit: "kg"`
- Line 2: `restaurantInventoryItemId` Olive Oil, `quantity: 0.01` (liters), `unit: "liter"`
- Line 3: `restaurantInventoryItemId` Lemon, `quantity: 0.5` (pieces), `unit: "piece"`
- Line 4: `restaurantInventoryItemId` Herbs, `quantity: 0.05` (kg), `unit: "kg"`

The system calculates recipe cost:
- Salmon: 0.2 kg × $15/kg = $3.00
- Olive Oil: 0.01 L × $8/L = $0.08
- Lemon: 0.5 × $0.50 = $0.25
- Herbs: 0.05 kg × $20/kg = $1.00
- **Total Recipe Cost: $4.33**

The **RestaurantMenuItem** record is updated: `cost: $4.33`. The selling price is `$28`, so the profit margin is $23.67 (84.5%).

**Automatic Cost Updates**

When salmon’s restaurant ingredient cost moves from $15/kg to $16/kg:
1. **RestaurantInventoryItem** for salmon is updated: `unitCost: $16` (or a receive movement records the new cost)
2. System recalculates every **Recipe** that uses that restaurant ingredient
3. **RestaurantMenuItem** cost updates from the new recipe total

### Restaurant Operations

**Table Management**

A party of 4 arrives at the restaurant:
1. Hostess checks **RestaurantTable** records: Finds `tableId: 15`, `capacity: 4`, `status: "available"`
2. Updates **RestaurantTable**: `status: "occupied"`
3. The waiter is logged in and has started a restaurant shift. The system creates **RestaurantOrder**:
   - `orderId: 2002`
   - `tableId: 15`
   - `orderType: "dine_in"`
   - `serverUserId` and `employeeId` from that shift
   - `shiftId` of the open restaurant shift
   - `status: "open"`

4. Updates **RestaurantTable**: `currentOrderId: 2002` (links active order to table)

**Order Processing**

The server takes the order and enters items:
- **RestaurantOrderLine** records created:
  - Line 1: `menuItemId: 50` (Caesar Salad), `quantity: 2`
  - Line 2: `menuItemId: 75` (Grilled Salmon), `quantity: 2`
  - Line 3: `menuItemId: 120` (House wine by the glass), `quantity: 1`

The kitchen receives the order (kitchen + grill are stations under Restaurant):
1. **RestaurantOrderLine** records updated: `status: "preparing"`
2. When items are ready: `status: "ready"`
3. When served: `status: "served"`

**Inventory Deduction**

When the order is settled, the system deducts restaurant inventory once:
- For each active **RestaurantOrderLine** that has a **Recipe**:
  - System looks up **RecipeLine** records
  - Writes **RestaurantInventoryTransaction** `usage` rows and reduces `restaurantInventoryItems.currentQuantity`
  - Example: salmon `quantity: -0.4` kg (2 orders × 0.2 kg), `referenceType: "RestaurantOrderLine"`

**Payment and Financial Posting**

When the table pays:
1. **Payment** created: `paymentId: 3003`, `amount: $116`, `referenceType: "RestaurantOrder"`, `referenceId: 2002`
2. **RestaurantOrder** updated: `status: "completed"`, `completedAt: 2024-07-18 20:30:00`
3. **RestaurantTable** updated: `status: "available"`, `currentOrderId: null`
4. **JournalEntry** automatically created:
   - `entryId: 5002`
   - `referenceType: "RestaurantOrder"`
   - `referenceId: 2002`
   - **JournalEntryLine** records:
     - `accountId: 4200` (Restaurant Revenue), `debitAmount: $116`
     - `accountId: 1100` (Cash/Accounts Receivable), `creditAmount: $116`

---

## Inventory Management: From Purchase to Consumption {#inventory-management}

Catalog stock is property-scoped. Each item has a total on-hand quantity, and that total is the sum of balances at named locations (main storeroom, a floor, an outlet, or the bar).

### Buying stock

When salmon falls to its reorder point, the hub lists it. Draft order creates a purchase order for the reorder quantity, for example 20 kg, using the item's supplier and current unit cost. Receiving those goods into the main storeroom posts a purchase movement at that location and updates the weighted-average unit cost. Mark the order received when the delivery is complete. Record payment only after that. A putaway task reminds staff to shelf the goods. Completing the task does not add stock a second time.

A manual change to unit cost is a correction with a written reason. Ordinary item edits do not overwrite the receipt average.

### Counting and moving stock

The screen says the storeroom holds 20 bottles of olive oil. A count of 17 posts an adjustment at that location, and on-hand becomes 17.

A transfer asks for two locations. Ten toilet rolls leave the storeroom and arrive on floor 2. The property total stays the same.

### Using stock

Settling a restaurant check deducts each recipe from the location that holds the ingredient. If a plate needs 200 g of salmon and only 100 g is there, 100 g is deducted and a shortage of 100 g is recorded. The check still settles. On-hand does not go negative.

Completing a maintenance job deducts catalog parts the same way. Completing a housekeeping task deducts the supplies listed on that task, such as 4 towels. A missing supply is a shortage, and the task still completes.

### Bar stock that is linked to the catalog

A beverage can point at a catalog item. Receiving that beverage into the bar moves the item from the main storeroom into the Bar store location. The bar shelf then shows that balance. Issuing bottles to a bartender, or posting a bar count, updates the same balance. If the storeroom does not have the bottles, the receipt is refused until a catalog purchase order is received there.

Beverages with no catalog item stay on the bar book. Those are bought on a bar purchase order. Open reorder alerts fill the draft with a suggested bottle count. A manager can change that count. Raising the order does not add stock. Receive does. If fewer bottles arrive than were ordered, the Order qty is lowered to what arrived before Receive. Stock still at or below the reorder level raises the alert again.

---

## People Management: Employees and Payroll {#people-management}

### Daily Operations

**Start shift / End shift (Attendance Tracker)**

Maria Garcia (housekeeper, `employeeId: 203`) is onboarded into housekeeping and inherits that department’s default **Department shift** (expected 07:00–15:00). She has no **Rotation**, so each day follows that duty. She logs in at home — no `shifts` row is created. A colleague on a rotation (for example 1 day on, 1 day off, or 1½ days on, 1½ days off) can start only while their current segment is on, and that session stays open across calendar dates until End shift. Cover still lets someone clock in while their own rotation is off.

On site she opens Attendance Tracker and clicks **Start shift**:
1. System creates a **Shift** (`shifts`) for today:
   - `employeeId: 203`
   - `shiftDate: 2024-07-18`
   - `startTime`: actual clock (not the template start)
   - `expectedStart` / `clockStartLocal` / `punctualityStatus` snapshot (property timezone vs 07:00, plus grace)
   - `isFinalized: false`
   - `shiftTemplateId` / `rosterSlotId` from her assignment

2. At **End shift** (3:00 PM):
   - `endTime` set, `isFinalized: true`
   - System drafts **Hours** (`source: "shift"`) if none exist for that staff and date:
     - `clockInTime` / `clockOutTime` from the Shift
     - `breakDuration: 30`
     - `regularHours: 7.5`, `overtimeHours: 0`
     - `status: "draft"` (supervisor still **Approve**)

3. Supervisor (Mike, a `User` with Hours approve permission) approves:
   - `status: "approved"`
   - `approvedBy`: Mike's user id

Ad-hoc **Shift** create/Finalize is the unscheduled path into the same `shifts` table. One session per staff per date. Cover changes who should attend that roster day and never rewrites Hours. Locked Hours (already in a payroll that is Ready to review) are not overwritten.

### Payroll Processing

**Bi-Weekly Payroll**

Every two weeks, the Finance Manager processes payroll:

**Step 1: Start payroll from a Pay cycle**

- Created from the property’s bi-weekly default Pay cycle (period, cutoff, pay date copied)
- `payrollId: 6001`, `status: "draft"`
- `createdBy`: Finance Manager **User** id (need not be an Employee)

**Step 2: Prepare pay**

Pull **unlocked, approved** Hours and **approved** Time off on or before cutoff. Rates come from Pay history effective in the period. Hours are classified with extra pay rules (holiday / night / weekend / OT).

For Maria Garcia (`employeeId: 203`, `paymentMethod: bank`, `payType: hourly`):
- Approved regular hours: 75; overtime: 5 (1.5× premium rule)
- Hourly rate from current compensation: $18/hour
- Regular pay: $1,350; overtime: $135; housing $50; insurance deduction $50
- Gross: $1,535; net: $1,485
- Included Hours get `staffPayId: 7001`, `lockedByPayrollId: 6001`
- Line snapshots `payHistoryIdUsed`

**Step 3: Approve and Process (maker ≠ checker)**

1. A **different** User from creator/calculator approves. Self-approve is rejected.
2. Status `approved`; **Payslip** per Staff pay; one balanced **JournalEntry**. Hours stay locked.
3. Download payment files: Payment file `generic_csv` for bank payees + `cash_sheet` for cash/mobile.
4. Mark paid: **Payment** + optional bank-confirmation **Document**.

**Step 4: Payment and Financial Posting**

Balanced template (gross $45,000, deductions $9,000, net $36,000) — withholdings are **credits**, not debits. No invented benefits line.

| Account | Debit | Credit |
|---|---:|---:|
| Labor expense | 45000 | |
| Employee deductions payable | | 9000 |
| Wages payable | | 36000 |

1. **Payment**: `paymentType: "payroll"`, `referenceType: "Payroll"`, `amount: $36,000`, `paymentMethod: "bank_transfer"`.
2. **JournalEntry**: `referenceType: "Payroll"`, `referenceId: 6001`, lines as above.

---

## Maintenance: Keeping Everything Running {#maintenance}

### Preventive Maintenance

**Scheduled Maintenance**

The HVAC system in Room 205 requires quarterly maintenance:
1. **Asset** record:
   - `assetId: 1001`
   - `propertyId: 1`
   - `roomId: 205`
   - `name: "HVAC Unit - Room 205"`
   - `category: "HVAC"`
   - `nextMaintenanceDate: 2024-07-20`

2. System automatically creates **MaintenanceOrder**:
   - `maintenanceOrderId: 9001`
   - `propertyId: 1`
   - `assetId: 1001`
   - `roomId: 205`
   - `orderType: "preventive"`
   - `priority: "medium"`
   - `source: "preventive_schedule"`
   - `status: "pending"`
   - `dueAt`: trigger + preventive SLA default (1440 minutes)
   - `description` may be omitted (schema optional; required only on manual create/edit)
   - Lead `taskAssignment` to the maintenance department supervisor

3. Supervisor may add helpers or keep the default lead.

### Corrective Maintenance

**Emergency Repair**

A guest reports a broken AC in Room 301:
1. Front desk employee (`employeeId: 207`) creates **MaintenanceOrder**:
   - `maintenanceOrderId: 9002`
   - `propertyId: 1`
   - `roomId: 301`
   - `orderType: "corrective"`
   - `priority: "urgent"`
   - `title: "AC Not Working - Room 301"`
   - `description: "Guest reports AC not cooling"` (required on manual create)
   - `estimatedCost: 85` (optional; omitted values use purchased-items total)
   - `requestedBy: 207`
   - `status: "pending"`
   - optional `supplierId` if a vendor will do the physical work
   - optional **MaintenanceOrderPart** lines, e.g. compressor from inventory (`inventoryItemId` + quantity + `unitCost`) or a custom name for a one-off purchase

2. **Room** updated: `status: "out-of-order"` (if room cannot be sold)

3. Lead `taskAssignment` to `employeeId: 210` (Maintenance Technician); optional helpers. Status stays `"pending"` until start.

4. Technician starts work:
   - `status: "in-progress"`
   - `startedAt: 2024-07-18 16:00:00`

5. Technician completes repair:
   - `status: "completed"`
   - `completedAt: 2024-07-18 17:30:00`
   - `actualCost: 150` (replacement part; if left blank while parts exist, stored as the parts total)
   - List Cost shows `150` in the property currency (actual preferred over estimated `85` and over parts total)
   - `resolutionNotes: "Replaced compressor. System tested and working."`

6. **Room** status is not changed. If the room is occupied, a stayover task is opened (`source: maintenance`). Otherwise a checkout clean is opened. The room stays off sale until that clean is finished and a supervisor passes the inspection. Front desk then sets `status` back to `"available"`.

7. **Asset** updated (if AC is tracked as asset and this order is not a repeating schedule):
   - `lastMaintenanceDate: 2024-07-18`
   - `nextMaintenanceDate: 2024-10-18` (90 days later)

### Repeating schedule

Generator service every 3 months, with a reminder a week before:

1. Manual **MaintenanceOrder** on create:
   - `title: "Generator service"`
   - `isScheduled: true`
   - `scheduledDate`: next visit at 09:00 local
   - `intervalMonths: 3`
   - `reminderDays: 7`
   - `dueAt` equals `scheduledDate` (not the preventive SLA)
2. While the order is open and the date is within 7 days (or already past), it appears in **Maintenance reminders** on `/admin/maintenance` and on the dashboard for users with `maintenance.order.read`.
3. On complete, the system inserts the next pending order with the same title, interval, reminder, lead, and helpers. Parts are not copied. The next date moves forward by 3 months until it is in the future.
4. AC service uses the same fields with `intervalMonths: 1`. A dated visit that should not repeat uses `intervalMonths: 0`.

**Vendor Service**

If maintenance requires external vendor:
1. Vendor invoice uploaded as **Document**:
   - `documentId: 9003`
   - `documentType: "invoice"`
   - `referenceType: "MaintenanceOrder"`
   - `referenceId: 9002`
   - `amount: $500`

2. **Expense** created:
   - `expenseId: 7002`
   - `category: "maintenance"`
   - `amount: $500`
   - `vendor: "AC Repair Co."`
   - `glAccountId: 5300` (Maintenance Expense)

3. Payment processed (see [Financial Management](#financial-management) section)

---

## Financial Management: The Money Trail {#financial-management}

### The Chart of Accounts

Each property has its own **ChartOfAccounts** structure:

**Hierarchical Structure:**
- `accountId: 4000` (Revenue - Parent)
  - `accountId: 4100` (Room Revenue)
  - `accountId: 4200` (Restaurant Revenue)
  - `accountId: 4250` (Beverages Revenue)
- `accountId: 5000` (Expenses - Parent)
  - `accountId: 5100` (COGS - Food)
  - `accountId: 5200` (Labor Expense)
  - `accountId: 5300` (Maintenance Expense)

The parent accounts aggregate child account balances for reporting.

### Automatic Journal Entries

**Revenue Recognition**

When a **Reservation** is checked out:
1. System creates **JournalEntry**:
   - `entryId: 5001`
   - `referenceType: "Reservation"`
   - `referenceId: 10001`
   - `entryType: "automatic"`

2. **JournalEntryLine** records:
   - Line 1: `accountId: 1100` (Accounts Receivable), `debitAmount: $405`
   - Line 2: `accountId: 4100` (Room Revenue), `creditAmount: $405`

This follows double-entry bookkeeping: debits = credits.

**Expense Recognition**

When an **Expense** is approved and paid:
1. **JournalEntry** created:
   - `entryId: 5003`
   - `referenceType: "Expense"`
   - `referenceId: 7001`

2. **JournalEntryLine** records:
   - Line 1: `accountId: 5100` (COGS - Food), `debitAmount: $380`
   - Line 2: `accountId: 2100` (Accounts Payable), `creditAmount: $380`

**Payment Processing**

When payment is made:
1. **JournalEntry** created:
   - `entryId: 5005`
   - `referenceType: "Payment"`
   - `referenceId: 3004`

2. **JournalEntryLine** records:
   - Line 1: `accountId: 2100` (Accounts Payable), `debitAmount: $380`
   - Line 2: `accountId: 1000` (Cash/Bank), `creditAmount: $380`

### Organizational Billing

**Setup (once)**

Sarah (Finance Manager) opens `/admin/billing/accounts` and creates bill accounts for Grand Hotel Downtown:

| Account | Type | Cadence | Metered |
|---|---|---|---|
| PHCN meter 441-88 | electricity | monthly | yes |
| Spectranet | internet | monthly | no |
| DSTV Business | cable | monthly | no |
| LAWMA | waste | weekly | no |
| Local government tenement | local_government | annually | no |

These are **accounts**, not invoices. Types come from the closed catalog.

**Daily cron**

The same pattern as preventive maintenance: for each **active** account, if the current cycle (property timezone, else UTC) has no `billPeriods` row, insert `status: "expected"` with `periodStart` / `periodEnd` / `dueDate` (= period end). Existing `expected`/`pending` rows with `dueDate < now` become `overdue`.

**Capture and pay (monthly electricity)**

1. Cron opened September: `periodStart` 1 Sep, `periodEnd` 30 Sep, `status: "expected"`.
2. Invoice arrives. Sarah captures on `/admin/billing/bills`: `amount: 185000`, meters, invoice number, uploads `billDocuments.kind = "bill"`. Status → `pending`.
3. She marks paid (full amount, payment method bank). Mutation:
   - Hard duplicate: skip if `expenseId` already set
   - Soft duplicate: fail if another expense matches property + invoice number + vendor + amount
   - Insert `payments` (`referenceType: "PropertyBill"`)
   - Insert `expenses` (`status: "paid"`, `category: "utilities"`, `sourceType: "PropertyBill"`, `expenseDate` = now)
   - Patch period `paid`, `expenseId`, `paidAt`
4. No journal / COA this ship. The expense appears on `/admin/expenses` (read-only).

She does **not** also file a manual utilities expense for the same PHCN invoice.

**Weekly waste / annual levy**

Same entities, different `frequency`. LAWMA gets a new expected row each week; the levy only in January. Week / month / year dashboards **sum** `billPeriods` (or the posted expenses), they do not store a third row type.

---

## Document Management: The Paper Trail {#document-management}

### Document Lifecycle

**Upload and Verification**

When a supplier invoice arrives:
1. Accounts payable clerk uploads **Document**:
   - `documentId: 9001`
   - `documentType: "invoice"`
   - `referenceType: "PurchaseOrder"`
   - `referenceId: 8001`
   - `fileUrl: "s3://documents/PO-8001-invoice.pdf"`
   - `uploadedBy: 205`
   - `isVerified: false`

2. OCR processing extracts data:
   - `ocrData: { "vendor": "Fresh Seafood Co.", "amount": 380, "date": "2024-07-18", "invoiceNumber": "INV-2024-789" }`
   - `amount: $380` (auto-populated from OCR)
   - `documentDate: 2024-07-18`

3. Finance Manager verifies:
   - `isVerified: true`
   - `verifiedBy: 206`
   - `verifiedAt: 2024-07-19 09:00:00`

**Document Linking**

Documents can link to multiple entities:
- **Expense** `expenseId: 7001` can have multiple **Document** records:
  - Invoice (required)
  - Receipt (optional)
  - Payment confirmation (optional)

This creates a complete audit trail for compliance.

---

## Reporting: Making Sense of It All {#reporting}

### Daily Flash Report

**Automated Report Generation**

Every morning at 6:00 AM, the system generates a **Report**:
- `reportId: 1001`
- `reportType: "daily-flash"`
- `propertyId: 1`
- `isScheduled: true`
- `scheduleFrequency: "daily"`

The report queries:
- **Reservation** records: Occupancy rate from earned overnight nights through today, and earned room revenue
- **RestaurantOrder** records: Restaurant sales
- **Beverage orders** (live bar POS): Beverages sales (separate module)
- **Payment** records: Cash flow
- **HousekeepingTask** records: Room readiness

**ReportSnapshot** created:
- `snapshotId: 2001`
- `reportId: 1001`
- `snapshotDate: 2024-07-18`
- `data: { "occupancy": "85%", "roomRevenue": "$12,500", "beveragesRevenue": "$2,100", "restaurantRevenue": "$1,100", ... }`

The Finance Manager receives an email with the report.

### Monthly Financial Statement

**Custom Report Configuration**

Finance Manager creates a **Report**:
- `reportId: 1002`
- `reportType: "monthly-statement"`
- `configuration: { "startDate": "2024-07-01", "endDate": "2024-07-31", "includeDetails": true }`

The report aggregates:
- **JournalEntry** records: All transactions for the month
- **ChartOfAccounts** balances: Account-level summaries
- **Reservation** revenue: Room sales
- **RestaurantOrder** revenue: Restaurant sales
- **Beverage orders** revenue: Beverages sales (separate)
- **Expense** records: All expenses (including billed `sourceType = PropertyBill` rows)
- **Payroll** records: Labor costs

**ReportSnapshot** stores the results for historical comparison.

---

## Cross-Functional Scenarios

### Scenario: A Complete Guest Stay with All Services

**John Smith's Extended Stay (July 15-18, 2024)**

**Day 1 (July 15):**
1. **Reservation** created, **Payment** (deposit) processed
2. Check-in: **Reservation** → `status: "checked-in"`, **Room** → `status: "occupied"`
3. Room service order: **RestaurantOrder** created, linked to **Reservation**
4. Inventory deducted via **Recipe** system
5. **JournalEntry** created for Restaurant revenue

**Day 2 (July 16):**
1. **HousekeepingTask** (stayover service) cleaned, then a supervisor spot-check. The room stays occupied.
2. Inventory used (cleaning supplies) tracked via **InventoryTransaction**
3. Restaurant dinner: **RestaurantOrder** created, **RestaurantTable** assigned
4. Payment processed, **JournalEntry** created

**Day 3 (July 17):**
1. AC breaks in room: **MaintenanceOrder** created
2. Room temporarily out of order
3. Maintenance completed. Housekeeping cleans, a supervisor inspects, then front desk returns the room to available.
4. **Expense** created for repair, **Document** (invoice) attached

**Day 4 (July 18):**
1. Checkout: **Reservation** → `status: "checked-out"`
2. Final **Payment** processed
3. **HousekeepingTask** (checkout cleaning) assigned
4. **JournalEntry** created for room revenue
5. Lead marks the room cleaned, supervisor passes the inspection, then the room is ready for the next guest

**End of Month:**
- All transactions aggregated in **Report** (monthly statement)
- **Payroll** processes all employee Hours
- **billPeriods** marked paid (utilities, subscriptions, levies) → `Expense`
- Complete financial picture in **ChartOfAccounts**

---

## Key Takeaways

1. **Property-Centric Design**: Every entity is scoped to a **Property**, enabling multi-property operations with complete data isolation.

2. **Automatic Financial Posting**: Revenue and expense transactions automatically create **JournalEntry** records, ensuring accurate accounting.

3. **Complete Audit Trail**: **InventoryTransaction**, **JournalEntry**, **AuditLog**, and **Document** entities provide full traceability.

4. **Workflow Integration**: Approval workflows (Expense, PurchaseOrder, Payroll) ensure proper authorization before processing.

5. **Cost Tracking**: Recipe costing, inventory costing, and labor costing provide comprehensive cost analysis.

6. **Document Management**: Payroll/PO/maintenance use DMS **Document**. Billing this ship stores bill/receipt files on **billDocuments** (period `_storage`).

7. **Real-Time Operations**: Room status, inventory levels, and task assignments update in real-time, enabling efficient operations.

8. **Flexible Relationships**: The `referenceType`/`referenceId` pattern allows entities like **Payment**, **Document**, and **JournalEntry** to link to multiple entity types.

This system design enables a hospitality business to manage all aspects of operations—from guest bookings to financial reporting—in an integrated, auditable, and efficient manner.

