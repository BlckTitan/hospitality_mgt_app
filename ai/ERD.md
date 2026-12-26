# Entity Relationship Diagram (ERD)
## Hospitality Management Suite

## Table of Contents
1. [Entity Definitions](#entity-definitions)
2. [Relationships](#relationships)
3. [Entity Relationship Summary](#entity-relationship-summary)

---

## Entity Definitions

### Core Platform Entities

#### Property
Represents a hospitality business location (hotel, guest house, resort, etc.).

**Attributes:**
- `propertyId` (PK): Unique identifier
- `name`: Property name
- `address`: Physical address
- `contactNumber`: Primary contact phone
- `email`: Contact email
- `timezone`: Timezone for the property
- `country`: ISO 3166-1 alpha-2 country code (required at property setup; selects the payroll jurisdiction pack)
- `currency`: Default currency code
- `taxId`: Business tax identification number
- `isActive`: Active status flag
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Central entity that all other entities are scoped to, enabling multi-property support with tenant isolation. `country` selects the payroll jurisdiction pack at setup.

---

#### User
Represents system users (staff members, managers, administrators) who access the platform.

**Attributes:**
- `userId` (PK): Unique identifier
- `externalId`: External authentication provider ID (for SSO)
- `email`: User email (unique)
- `name`: Full name
- `phone`: Contact phone number
- `isActive`: Active status flag
- `lastLoginAt`: Timestamp of last login
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Manages user authentication and basic profile information. Links to Employee for operational data.

---

#### Role
Defines user roles and permissions for RBAC (Role-Based Access Control).

**Attributes:**
- `roleId` (PK): Unique identifier
- `name`: Role name (e.g., "Finance Manager", "Housekeeping Supervisor")
- `description`: Role description
- `permissions`: JSON object defining permissions
- `isSystemRole`: Flag for system-defined vs custom roles
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Implements RBAC to control access to features and data based on user roles.

---

#### UserRole
Junction table linking users to roles and properties (many-to-many relationship).

**Attributes:**
- `userRoleId` (PK): Unique identifier
- `userId` (FK): Reference to User
- `roleId` (FK): Reference to Role
- `propertyId` (FK): Reference to Property
- `assignedAt`: Timestamp of assignment
- `assignedBy` (FK): User who created the assignment (always set from the authenticated actor or invite `invitedBy`; never chosen by the client)

**Purpose**: Enables users to have different roles at different properties, supporting multi-property access. Uniqueness is (user, role, property). `assignedBy` is the User who created the assignment (set server-side from auth, including invite fulfillment).

---

#### PendingInvite
Tracks a Clerk invitation before the recipient has a User row.

**Attributes:**
- `pendingInviteId` (PK): Unique identifier
- `email`: Invitee email (stored lowercase)
- `roleId` (FK): Role that will be assigned on accept
- `propertyId` (FK): Property that will be assigned on accept
- `invitedBy` (FK): User who sent the invite
- `clerkInvitationId`: Clerk invitation id (optional)
- `status`: pending | accepted | revoked | expired
- `createdAt`: Timestamp of creation
- `expiresAt`: Local expiry (Clerk has its own email TTL)
- `lastReminderSentAt`: Optional last reminder timestamp

**Purpose**: First-access onboarding. Accepting the Clerk invite creates the User (via Clerk webhook / ensure-current-user) and inserts the corresponding UserRole. Existing Clerk emails cannot be invited again; further access is granted via UserRole on the user record.

---

#### Notification
One in-app message for a property event. Management logins share the feed. There is no recipient on the row.

**Attributes:**
- `notificationId` (PK): Unique identifier
- `propertyId` (FK): Property the event belongs to
- `kind`: `staff_onboarded` | `purchase_order_raised` | `maintenance_order_raised` | `stock_request` | `low_stock` | `store_count_posted` | `housekeeping_task` | `payment_due`
- `title`: Short label shown in the bell
- `body`: The message
- `href`: Admin path opened from the message
- `createdAt`: Timestamp of the event

**Purpose**: Header bell so management does not miss staff onboarding, purchase orders, maintenance orders, stock requests, low stock, store counts, housekeeping tasks, or an overdue utility bill. Bar `reorderAlerts` stay the stock record; this row is only the inbox copy. SMS and WhatsApp are not this entity.

#### NotificationCursor
When a user last opened the bell for one property.

**Attributes:**
- `notificationCursorId` (PK): Unique identifier
- `userId` (FK): User who opened the bell
- `propertyId` (FK): Property whose feed was opened
- `seenAt`: Timestamp stored when the bell opens

**Purpose**: The red dot is personal. Opening the list clears that user's dot and leaves everyone else's dot alone. Messages stay in the list.

---

### Room Management Entities

#### RoomType
Defines categories of rooms (e.g., Standard, Deluxe, Suite).

**Attributes:**
- `roomTypeId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `name`: Room type name
- `description`: Description of room type
- `maxOccupancy`: Maximum number of guests
- `baseRate`: Base nightly rate
- `amenities`: JSON array of amenities
- `isActive`: Active status flag
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Standardizes room categorization and pricing structure. Nightly price is `baseRate`. Day-use prices are separate `ShortStayRate` rows (1–7 hours), one package amount per length.

---

#### Room
Represents individual physical rooms within a property.

**Attributes:**
- `roomId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `roomTypeId` (FK): Reference to RoomType
- `roomNumber`: Room number/identifier
- `floor`: Floor number
- `status`: Current status (available, occupied, out-of-order, maintenance)
- `lastCleanedAt`: Timestamp of the last release. Set when a supervisor passes a vacant-room inspection, or when an occupied clean is completed. A vacant clean alone does not set it.
- `notes`: Additional notes
- `isActive`: Active status flag
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Tracks individual room inventory, status, and maintenance needs. Status is `available | occupied | out-of-order | maintenance`. Occupied means a guest is checked in. Check-in, checkout, and inspection sync that status from the stay. Staff cannot mark a room occupied without a checked-in guest, and cannot mark it available while a guest is still in. Out-of-order and maintenance stay as set. Room readiness is inferred from open `HousekeepingTask` rows, not extra status values.

---

#### Guest
Represents customers/guests who make reservations.

**Attributes:**
- `guestId` (PK): Unique identifier (`_id` in Convex)
- `propertyId` (FK): Reference to Property (property-scoped guest CRM)
- `firstName`: First name
- `lastName`: Last name
- `email`: Email address (optional)
- `phone`: Phone number (optional)
- `address`: Physical address (optional)
- `occupation`: Occupation (optional)
- `stateOfOrigin`: Nigerian state of origin (optional; same list as staff)
- `spouse`: Optional spouse biodata (`firstName`, `lastName`, optional `phone`, optional `occupation`). Stored only when the guest form checkbox “Add spouse biodata” is checked. Saving with the box unchecked removes it.
- `dateOfBirth`: Date of birth (optional)
- `loyaltyNumber`: Loyalty program number (optional)
- `preferences`: JSON object for guest preferences (optional)
- `imageUrl`: Guest photo URL (optional)
- `searchName`: Denormalized `firstName + lastName` for full-text search
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Maintains guest profiles and history for personalized service and repeat bookings. Profiles can be created inline during booking (name + contact) and enriched later on the Guests CRM pages (photo, loyalty, address, DOB, occupation, state of origin, and optional spouse biodata).

---

#### Reservation
Represents room bookings/reservations.

**Attributes:**
- `reservationId` (PK): Unique identifier (`_id` in Convex)
- `propertyId` (FK): Reference to Property
- `roomId` (FK): Reference to Room
- `guestId` (FK): Reference to Guest
- `confirmationNumber`: Unique confirmation code
- `checkInDate`: Check-in date. For a short stay this is the clock start.
- `checkOutDate`: Check-out date. For a short stay this is start plus `durationHours`.
- `stayKind`: `overnight` (default when missing) or `short`
- `durationHours`: Short stay length, 1–7. Empty on overnight stays.
- `mayExtend`: Overnight guest whose length of stay is uncertain. Shows on the retainer list up to 7 days before checkout.
- `retainerFollowUp`: `not-contacted`, `contacted`, `extending`, or `departing`
- `retainerFollowedUpAt`, `retainerFollowedUpByUserId`, `retainerFollowedUpByEmployeeId`, `retainerNote`: Last follow-up, for the next shift
- `numberOfGuests`: Number of guests
- `rate`: Agreed nightly rate, or the short-stay package price. A discount is a lower rate.
- `totalAmount`: Overnight total is `rate` × nights, set by the server. A short stay total is the package price. Early checkout reduces this to the nights the guest kept.
- `depositAmount`: Booking deposit for the room. Food and beverage charged to the room is an incidental on the folio, not part of this deposit. On create it cannot exceed `totalAmount`. A deposit above zero also writes a `Payment` with `includedInDeposit: true` and the payment type the desk chose. Check-in and checkout cash stay on their own payments (`includedInDeposit: false`) and are not added here.
- `status`: Status (pending, confirmed, checked-in, checked-out, cancelled)
- `source`: Booking source (direct, OTA, walk-in, phone, other)
- `specialRequests`: Special requests/notes
- `bookedByUserId` (FK, optional): User (receptionist on duty) who created the booking; set from auth on create; may be absent on legacy rows
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update
- `checkedInAt`: Check-in timestamp
- `checkedOutAt`: Check-out timestamp

**Purpose**: Core entity for room revenue tracking, occupancy management, and guest service coordination. Front desk creates stays via find-or-create: search an existing guest or supply new guest fields in the same booking mutation; the signed-in receptionist is recorded on `bookedByUserId`. A receptionist cannot set `checkInDate` before today (overnight: calendar day; short stay: before midnight today in the property timezone). An administrator can create a reservation whose check-in is already in the past. Check-out must still be after check-in.

A **short stay** is a day-use visit of 1–7 hours. It does not take the night, does not add a sold night, and uses the room type’s package price for that length. A room with a pending, confirmed, or checked-in overnight reservation is closed to short stays on every reserved night (check-in inclusive, check-out exclusive), including the morning before an evening arrival. While a guest is still checked in, a new stay cannot start, including on the checkout morning. After checkout, a short stay and an overnight check-in both wait until the vacant room has no open housekeeping task. That means the checkout clean is finished and a supervisor has passed the inspection. A future overnight booking does not wait.

A **retainer** is not a separate stay. It is a checked-in overnight guest whose checkout falls inside the property’s `retainerReminderDays` window (default 1, so today and tomorrow), or who is marked `mayExtend` and checks out within 7 days. The desk records follow-up, sets the new length with − and +, then chooses Extend stay. `extendOvernightStay` adds 1–30 nights at the agreed nightly rate (the folio total spread across the nights when that total was discounted). The stay does not extend by itself. Balance is the room charge plus incidentals, minus the booking deposit, minus completed desk payments (`paymentType: "reservation"`, `status: "completed"`, `includedInDeposit: false`). A negative balance is a credit due. A deposit that already covers the room charge is not collected again at check-in. Extra nights and room charges show on this balance and are collected at checkout.

Checkout of an overnight stay sets `checkOutDate` to noon on the property-local departure date and recomputes `totalAmount` for the nights kept. Leaving on the arrival date still earns that night. `repairLodgingLedgers` (administrator, `reservations.update`) shortens past early departures the same way, and subtracts existing room-charge payments from `depositAmount` on confirmed and checked-in stays. Checked-out deposits are left as settled.

Earned room revenue counts a night only when the stay is checked in or checked out, the night is inside the actual stay, and the night is today or earlier. The amount is the agreed nightly rate (`totalAmount` / nights). Confirmed nights from today onward, and future nights of a checked-in stay, are on the books and are excluded from lodging revenue, occupancy, ADR, and RevPAR. A confirmed stay whose arrival date has passed with no check-in earns nothing. A short stay earns its full charge once, on the property-local arrival date. Occupancy on the lodging overview, the occupancy calendar, and the property dashboard uses those earned nights through today. A current day, week, month, or year stops at today so remaining dates do not dilute the rate.

---

#### RatePlan
Defines pricing plans and promotional rates.

**Attributes:**
- `ratePlanId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `roomTypeId` (FK): Reference to RoomType
- `name`: Rate plan name
- `description`: Description
- `baseRate`: Base rate amount
- `discountPercent`: Discount percentage (if applicable)
- `validFrom`: Start date
- `validTo`: End date
- `isActive`: Active status flag
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Manages dynamic pricing, promotions, and seasonal rates.

---

#### HousekeepingTask
Represents housekeeping work and room-readiness tracking. Assignees live on `taskAssignments`, not on this row.

**Attributes:**
- `taskId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `roomId` (FK): Reference to Room
- `taskType`: Type (checkout, stayover, deep-clean, inspection)
- `status`: Status (pending, in-progress, completed, skipped, failed). `failed` is an inspection that did not pass. `skipped` is not allowed on an inspection.
- `priority`: Priority level (low, medium, high, urgent)
- `source`: Origin (manual, front_desk, reservation_checkout, reservation_stayover, maintenance). `front_desk` is a receptionist request with no lead. `maintenance` is the clean opened when a work order on the room is completed.
- `followsTaskId` (FK, optional): The clean this inspection is judging. Set when the clean finishes and the inspection is opened.
- `reservationId` (FK, optional): Stay linked to the task. Check-in, checkout, and inspection keep this link. A stayover uses the checked-in stay. A vacant clean or inspection can use the latest checked-out stay.
- `templateId` (FK, optional): Task template used at create
- `createdBy` (FK, optional): User who created the task (null on auto-create)
- `dueAt`: SLA deadline snapshot (`taskSlaDefaults.dueMinutes` from trigger/create)
- `scheduledAt`: Scheduled start time (optional)
- `startedAt`: Actual start time (optional)
- `completedAt`: Actual completion time (optional)
- `estimatedDuration`: Estimated duration in minutes (productivity-only; does not post Hours)
- `actualDuration`: Actual duration in minutes (from startedAt on complete)
- `notes`: Task notes (required reason on skip, and on a failed inspection)
- `checklist`: Snapshot of template steps `{ id, label, isComplete }[]`
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Uniqueness**: at most one **open** checkout task per room; at most one **open** stayover per room per calendar day; at most one **open** inspection per room.

**Purpose**: Tracks housekeeping operations, productivity, and room readiness. Room status is not `dirty`/`cleaning`. A vacant room is Ready only when no housekeeping task on it is open. The lead’s completed clean opens an inspection and does not set `Room.lastCleanedAt`. The supervisor pass does. An occupied clean sets `lastCleanedAt` and opens a spot-check that does not block check-in. Failing an inspection opens a reclean. The last open task on a vacant room cannot be deleted.

---

#### TaskTemplate
Reusable checklist for housekeeping, maintenance, or inventory work. Schema table: `taskTemplates`.

**Attributes:**
- `taskTemplateId` (PK)
- `propertyId` (FK)
- `module`: housekeeping | maintenance | inventory
- `typeKey`: Matches work type (checkout, stayover, deep-clean, inspection, preventive, corrective, emergency, restock, putaway, …)
- `roomTypeId` (FK, optional): Housekeeping templates may be room-type specific
- `steps`: Ordered `{ id, label }[]`
- `isActive`: Active flag
- `createdAt`, `updatedAt`

**Purpose**: At work-record create, copy `steps` onto `checklist` as `{ id, label, isComplete }[]`. Later template edits do not rewrite existing checklists. Putaway may seed from PO lines instead of (or in addition to) a template.

---

#### TaskSlaDefault
Property-level SLA minutes by module and type. Schema table: `taskSlaDefaults`.

**Attributes:**
- `taskSlaDefaultId` (PK)
- `propertyId` (FK)
- `module`: housekeeping | maintenance | inventory
- `typeKey`: Same keys as templates
- `dueMinutes`: Minutes from trigger/create to `dueAt`
- `createdAt`, `updatedAt`

**Uniqueness**: `(propertyId, module, typeKey)`.

**Seeded defaults**: checkout 45, stayover 180, emergency 120, restock 480, putaway 120, preventive 1440.

**Purpose**: `dueAt` is stored on the work record at create (snapshot). Editing defaults does not rewrite open work. G3 uses `completedAt <= dueAt` on completed work; skipped/cancelled excluded.

---

#### TaskAssignment
Lead and helpers for one work record. Schema table: `taskAssignments`. Replaces `HousekeepingTask.assignedTo`.

**Attributes:**
- `taskAssignmentId` (PK)
- `propertyId` (FK)
- `housekeepingTaskId` (FK, optional)
- `maintenanceOrderId` (FK, optional)
- `inventoryTaskId` (FK, optional)
- `staffId` (FK): Employee
- `role`: lead | helper
- `assignedAt`
- `assignedBy` (FK): User who assigned (auto-create uses system actor / triggering user when present)
- `createdAt`

**Constraints:**
- Exactly one parent FK set (xor).
- One row per `(parent, staffId)`.
- At most one `lead` per parent.
- Assignee must be `active` and same `propertyId`.
- On terminate: delete that staff’s assignment rows; if they were lead, work stays `pending` with no lead.

**Purpose**: Shared assignment for all three modules. Any assignee may start; only the lead or a supervisor may complete.

---

### Restaurant Management Entities (live)

Aligned with `convex/schema.ts`. Beverage sellables remain in the Beverages module (`ai/Bar inventory and sales management system design ERD.md`). Do not merge beverage orders with restaurant orders.

#### RestaurantMenuItem
Represents restaurant menu items available for sale. Beverage sellables live in the Beverages module.

**Attributes:**
- `menuItemId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `name`: Item name
- `description`: Item description
- `category`: Category (appetizer, main, dessert, etc.)
- `subcategory`: Subcategory (optional)
- `station`: Production station (`kitchen` | `grill` | `other`)
- `price`: Selling price
- `cost`: Estimated cost (from recipe)
- `isAvailable`: Availability flag
- `imageUrl`: Image URL
- `preparationTime`: Estimated preparation time in minutes
- `isActive`: Active status flag
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Menu catalog for Restaurant POS and revenue tracking.

---

#### Recipe
Defines recipes for menu items, linking to inventory for cost calculation.

**Attributes:**
- `recipeId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `menuItemId` (FK): Reference to RestaurantMenuItem
- `name`: Recipe name
- `servings`: Number of servings
- `instructions`: Cooking instructions
- `totalCost`: Calculated total cost
- `lastCalculatedAt`: Timestamp of last cost calculation
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Enables recipe costing and automatic menu item cost updates when ingredient prices change.

---

#### RecipeLine
Junction table linking recipes to inventory items with quantities.

**Attributes:**
- `recipeLineId` (PK): Unique identifier
- `recipeId` (FK): Reference to Recipe
- `restaurantInventoryItemId` (FK): Reference to RestaurantInventoryItem
- `inventoryItemId` (FK, optional): Legacy reference to hotel InventoryItem
- `quantity`: Quantity required
- `unit`: Unit of measurement
- `wastePercent`: Expected waste percentage
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Defines ingredient requirements for recipes, enabling automatic cost calculation and inventory deduction.

---

#### RestaurantTable
Represents restaurant tables for table management.

**Attributes:**
- `tableId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `tableNumber`: Table identifier
- `capacity`: Maximum seating capacity
- `section`: Restaurant section
- `status`: Status (available, occupied, reserved, out-of-service)
- `currentOrderId` (FK): Reference to RestaurantOrder (optional)
- `isActive`: Active status flag
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Manages table assignments and order routing for restaurant operations.

---

#### RestaurantOrder
Represents restaurant POS orders (dine-in, takeout, room service). Separate from beverage POS orders.

**Attributes:**
- `orderId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `tableId` (FK): Reference to RestaurantTable (optional, for dine-in)
- `reservationId` (FK): Reference to Reservation (optional, for room service)
- `orderType`: Type (`dine_in`, `takeout`, `room_service`)
- `status`: Status (`open`, `open_tab`, `settled`, `voided`)
- `serverUserId` (FK): Reference to User (server)
- `guestLabel`: Optional guest label
- `subtotal`: Subtotal amount
- `taxAmount`: Tax amount
- `discountAmount`: Discount amount
- `totalAmount`: Total amount
- `amountPaid`: Amount tendered so far
- `balanceDue`: Remaining balance
- `openedAt`: Open timestamp
- `openedAtDateKey`: Property-local date key
- `settledAt`: Settlement timestamp (optional)
- `completedAt`: Completion timestamp (optional)
- `checkSuffix`: Optional check suffix
- `inventoryDeductedAt`: Set when recipe usage is deducted on settle

**Purpose**: Core entity for Restaurant sales tracking and revenue generation.

---

#### CashSettlement
*(Live Beverages / bar POS — not Restaurant. Documented here for adjacency to POS cash-up; see Bar PRD/ERD.)*

End-of-day cash drawer vs expected POS cash tenders for a server.

**Attributes (schema `cashSettlements`):**
- `propertyId`, optional `barId`
- `serverUserId` (User who ran POS), optional `employeeId` (linked Staff)
- `settlementDateKey` (property-local date)
- `expectedCash`, `countedCash`, `varianceCash` (counted − expected; negative = shortage)
- optional `expectedCard`, `expectedRoomCharge`, `notes`
- `status`: `draft` | `posted` | `voided`
- optional `liabilityId` → StaffLiability when shortage posted
- `createdBy`, `postedAt`, `createdAt`, `updatedAt`

**Purpose**: Cash-up control. One posted row per server + date. Shortage optionally creates a pending StaffLiability.

---

#### StaffLiability
*(Live Beverages / bar + payroll shortage follow-up — not Restaurant.)*

Amount a staff member owes (cash or stock shortage) until collected, waived, or payroll-deducted.

**Attributes (schema `staffLiabilities`):**
- `propertyId`, `employeeId`
- `kind`: `cash_shortage` | `stock_shortage`
- `amount`, `remainingAmount`, `reason`
- optional `sourceType` (`cash_settlement` | `manual` | `store_count`), `sourceId`, `cashSettlementId`
- `status`: `pending` | `approved` | `waived` | `collected` | `deducted`
- optional payroll links: `includedInPayrollId`, `includedInStaffPayId`, `deductedPayrollId`
- approval / resolution audit fields

**Purpose**: Follow-up for shortages. Approved liabilities become `CASH_SHORT` / `STOCK_SHORT` deduction Pay items on Prepare pay; Approve payroll marks deducted.

---

#### RestaurantOrderLine
Represents individual items within a restaurant order.

**Attributes:**
- `orderLineId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `orderId` (FK): Reference to RestaurantOrder
- `menuItemId` (FK): Reference to RestaurantMenuItem
- `nameSnapshot`: Menu item name at time of order
- `unitPriceSnapshot`: Price per unit at time of order
- `quantity`: Quantity ordered
- `lineTotal`: Total line amount
- `specialInstructions`: Special instructions
- `lineStatus`: Status (`active` | `voided`)
- `prepStatus`: Kitchen prep (`pending` | `preparing` | `ready` | `served` | `cancelled`)
- `station`: Production station (`kitchen` | `grill` | `other`)
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Tracks individual menu items in orders for kitchen routing, sales analysis, and inventory deduction.

---

### Inventory Management Entities

#### InventoryItem
Represents stock items (ingredients, supplies, amenities, etc.).

**Attributes:**
- `inventoryItemId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `supplierId` (FK): Reference to Supplier (optional)
- `sku`: Stock Keeping Unit identifier
- `name`: Item name
- `category`: Category (restaurant ingredient, beverage ingredient, cleaning supply, amenity, spare part, etc.)
- `unit`: Unit of measurement (kg, liter, piece, etc.)
- `currentQuantity`: Current stock quantity
- `reorderPoint`: Minimum quantity before reorder
- `reorderQuantity`: Standard reorder quantity
- `unitCost`: Current unit cost
- `lastCostUpdate`: Timestamp of last cost update
- `location`: Storage location
- `isActive`: Active status flag
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Central inventory tracking for all stock items across Beverages, Restaurant, housekeeping, and maintenance.

---

#### InventoryTransaction
Tracks all inventory movements (additions, removals, adjustments).

**Attributes:**
- `transactionId` (PK): Unique identifier
- `inventoryItemId` (FK): Reference to InventoryItem
- `transactionType`: Type (purchase, usage, adjustment, waste, transfer)
- `quantity`: Quantity change (positive for additions, negative for removals)
- `unitCost`: Unit cost at time of transaction
- `totalCost`: Total cost (quantity × unitCost)
- `referenceType`: Reference entity type (PurchaseOrder, RestaurantOrderLine, HousekeepingTask, InventoryTask, etc.)
- `referenceId`: Reference entity ID
- `reason`: Reason/notes
- `performedBy` (FK): Reference to Employee
- `transactionDate`: Transaction timestamp
- `createdAt`: Timestamp of creation

**Purpose**: Maintains complete audit trail of inventory movements for cost tracking and reconciliation.

---

#### Supplier
Represents vendors/suppliers for procurement.

**Attributes:**
- `supplierId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `name`: Supplier name
- `contactPerson`: Contact person name
- `email`: Contact email
- `phone`: Contact phone
- `address`: Physical address
- `paymentTerms`: Payment terms (e.g., "Net 30")
- `taxId`: Supplier tax ID
- `isActive`: Active status flag
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Manages supplier relationships and procurement workflows.

---

#### PurchaseOrder
Represents purchase orders for inventory restocking.

**Attributes:**
- `purchaseOrderId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `supplierId` (FK): Reference to Supplier
- `orderNumber`: Unique PO number
- `orderDate`: Order date
- `expectedDeliveryDate`: Expected delivery date
- `status`: Status (draft, sent, confirmed, received, cancelled)
- `subtotal`: Subtotal amount
- `taxAmount`: Tax amount
- `shippingAmount`: Shipping cost
- `totalAmount`: Total amount
- `createdBy` (FK): Reference to Employee
- `approvedBy` (FK): Reference to Employee (optional)
- `approvedAt`: Approval timestamp
- `receivedAt`: Receipt timestamp
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Manages procurement process and inventory restocking workflows. **Document Requirement**: All purchase orders must have supplier invoices, delivery notes/receipts, and payment confirmations attached via the Document entity. Documents enable three-way matching (PO, invoice, receipt) for procurement audit compliance and cost verification.

---

#### PurchaseOrderLine
Represents individual items in a purchase order.

**Attributes:**
- `purchaseOrderLineId` (PK): Unique identifier
- `purchaseOrderId` (FK): Reference to PurchaseOrder
- `inventoryItemId` (FK): Reference to InventoryItem
- `quantity`: Quantity ordered
- `unitPrice`: Unit price
- `totalPrice`: Total line amount
- `receivedQuantity`: Quantity received
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Tracks individual line items in purchase orders for detailed procurement management.

---

#### InventoryTask
Assignable restock or putaway work. Schema table: `inventoryTasks`. Not a cycle count. Purchase orders stay procurement (`createdBy` / `approvedBy` only).

**Attributes:**
- `inventoryTaskId` (PK)
- `propertyId` (FK)
- `taskType`: restock | putaway
- `inventoryItemId` (FK): Item to restock (restock) or primary item context
- `suggestedQuantity`: Suggested qty (`reorderQuantity` on restock)
- `source`: reorder_point | purchase_order_received | manual
- `purchaseOrderId` (FK, optional): Required for putaway
- `templateId` (FK, optional)
- `createdBy` (FK, optional)
- `status`: pending | in-progress | completed | cancelled
- `priority`: low | medium | high | urgent
- `dueAt`: SLA snapshot
- `startedAt`, `completedAt` (optional)
- `notes`: Required reason on cancel
- `checklist`: Snapshot `{ id, label, isComplete }[]` (putaway may seed from PO lines: item + qty)
- `createdAt`, `updatedAt`

**Uniqueness**: at most one **open restock** per `inventoryItemId`; at most one **open putaway** per received PO.

**Purpose**: Operational restock/putaway. Completing restock does not create a PO. Completing putaway does not change PO status beyond `received`. Bar `reorderAlerts` are not inventory tasks. They feed `barPurchaseOrders` (see `ai/Bar inventory and sales management system design ERD.md`). Catalog `purchaseOrders` remain the storeroom path.

---

### Payroll Management Entities

Implementation rules, lifecycle, GL template, and `staffs` migration: `ai/payroll-implementation.md`.

#### Employee (Convex table: `staffs`)
The people record used for payroll, housekeeping, POs, and inventory. **There is no `employees` table.** Primary key in Convex is `staffs._id`; docs still say `employeeId` for that id. Widen `staffs` in place so existing `Id<"staffs">` FKs stay valid.

**Attributes:**
- `employeeId` (PK): `staffs._id`
- `propertyId` (FK): Reference to Property (required after backfill)
- `userId` (FK): Reference to User (optional, unique globally; casuals/contractors may have no login)
- `employeeNumber`: Unique per property; auto-generated `{PREFIX}-{NNNN}`; immutable after create
- `firstName`, `lastName`
- `email`: Optional; unique per property when set
- `phone`
- `dateOfBirth`: Stored as `DoB` (ISO string) in Convex
- `address`
- `stateOfOrigin`, `LGA`: Optional locale fields
- `hireDate`: Stored as `dateRecruited` in Convex
- `terminationDate`: Stored as `dateTerminated` (optional)
- `employmentStatus`: `active` | `terminated` (legacy `employed` / `on-leave` remain in the schema union until backfill; writers use only active/terminated). On-leave is derived from approved Time off.
- `employmentType`: full-time | part-time | casual | contractor
- `department`: Closed set (front-office, housekeeping, beverages, restaurant, maintenance, finance, admin, other)
- `role`: Job-title enum (Housekeeper, Receptionist, …). Not a UserRole.
- `position`: Optional free-text job title
- `managerId` (FK, optional): Another `staffs` row at the same property (not self). Direct reports = team.
- `shiftTemplateId` (FK, optional): Default **Department shift** inherited on onboard (or when department changes)
- `clockMethod` (optional): `self` | `supervisor` | `kiosk`. Who may press Start shift. Unset: `self` if a User is linked, otherwise `supervisor`. Self-clock requires a linked login. Kiosk PIN is later; until then supervisors proxy-clock kiosk staff.
- `payType`, `baseSalary`, `hourlyRate`: Current denormalized copy of the open `Pay history` row. Legacy `salary` is a deprecated copy of `baseSalary`.
- `payCycleId` (FK, optional): Default `Pay cycle` (else property default)
- `paymentMethod`: bank | cash | mobile_money | check (bank fields required only for bank)
- `taxId`: Employee tax identifier (required when the property country pack has statutory deductions)
- `bankName`, `accountName`, `accountNumber` (encrypted), `routingCode`: Structured payout fields
- `nationalId`, `idType`: nin | passport | drivers_license | other
- `emergencyName`, `emergencyPhone`, `emergencyRelationship`
- `contractStartDate`, `contractEndDate`, `probationEndDate`
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Manages employee information for HR, payroll, scheduling, and task assignment (`taskAssignments`). **Terminate only** — never hard-delete. Extra UserRoles on other properties are access-only (one Staff per User globally). On terminate, unassign open `taskAssignments`.

---

#### Staff document
Schema table: `staffDocuments`. Staff-only files until the full Document Management System exists.

**Attributes:** `staffDocumentId` (PK), `propertyId`, `employeeId`, `kind` (contract | id | tax_form | bank_letter | policy | other), `storageId`, `fileName`, `mimeType`, `fileSize`, `uploadedBy` (User), `createdAt`

---

#### Staff onboarding item
Schema table: `staffOnboardingItems`. Seeded on create from a fixed checklist.

**Attributes:** `staffOnboardingItemId` (PK), `propertyId`, `employeeId`, `code`, `label`, `required`, `completedAt`, `completedBy` (User, optional), `skipped`, `createdAt`, `updatedAt`

---

#### Staff change request
Schema table: `staffChangeRequests`. Self-service proposals for HR approval.

**Attributes:** `staffChangeRequestId` (PK), `propertyId`, `employeeId`, `kind` (contact | bank | emergency), `payload` (JSON), `status` (pending | approved | rejected), `requestedBy` (User), `reviewedBy` (User, optional), `reviewedAt`, `notes`, `createdAt`, `updatedAt`

---

#### Department shift
Schema table: `shiftTemplates`. Default working hours for a department at a property.

**Attributes:**
- `shiftTemplateId` (PK)
- `propertyId` (FK)
- `department`: front-office | housekeeping | beverages | restaurant | maintenance | finance | admin | other
- `name`: Display name
- `startTime`, `endTime`: Clock the duty begins, and the clock time that length lands on (HH:MM, mod 24h). Not the actual clock-in.
- `durationMinutes` (optional): Length of one duty. 1,440 is one day, 2,160 is one and a half days. When set, `endTime` is derived from `startTime` plus this length.
- `barId` (FK, optional): Legacy. New department shifts do not store a bar. A bar belongs on a food & beverage worked Shift.
- `isDefault`: One default per department (application-enforced)
- `isActive`
- `createdAt`, `updatedAt`

**Purpose**: Admin-defined duty for a department. New staff in that department inherit this shift. Screens: `/admin/shift-management/templates`.

---

#### Rotation
Schema tables: `rotations`, `rotationSegments`, `staffRotations`. A property-named on/off cycle. Nothing about "1 day" or "1½ days" is hardcoded; both are durations in minutes.

**Rotation attributes:**
- `rotationId` (PK)
- `propertyId` (FK)
- `department`: Same closed set as Department shift
- `name`
- `shiftTemplateId` (FK, optional): Duty whose start clock and length apply while the person is on
- `isActive`, `createdAt`, `updatedAt`

**Segment attributes** (`rotationSegments`):
- `rotationSegmentId` (PK)
- `rotationId` (FK)
- `position`: Order in the cycle
- `kind`: on | off
- `durationMinutes`: 15 minutes to 72 hours. 1,440 on then 1,440 off is one day on, one day off. 2,160 / 2,160 is one and a half days each.

**Staff phase** (`staffRotations`):
- `staffRotationId` (PK)
- `propertyId` (FK), `staffId` (FK), `rotationId` (FK)
- `anchorAt`: UTC instant that person's first on segment begins. Two people share a rotation and cover the desk by starting one segment apart.
- `isActive`: Assigning a new rotation deactivates the previous active row for that staff member
- `createdAt`, `updatedAt`

**Purpose**: Place each person in the cycle. Staff with no active rotation keep the daily department shift. A person who is off cannot start a shift unless they are covering someone. Screen: `/admin/shift-management/rotations`.

---

#### Roster day
Schema table: `rosterSlots`. One scheduled duty for a staff member. A rotation occurrence may span more than one calendar date.

**Attributes:**
- `rosterSlotId` (PK)
- `propertyId` (FK)
- `shiftDate`: YYYY-MM-DD of the span start
- `shiftTemplateId` (FK)
- `scheduledEmployeeId` (FK): Who is rostered
- `workingEmployeeId` (FK): Who should attend (equals scheduled unless Cover)
- `coveredAt`, `coveredBy` (FK User, optional), `notes`
- `startsAt`, `endsAt` (optional): Absolute span when the duty comes from a rotation
- `rotationId` (FK, optional)
- `createdAt`, `updatedAt`

**Purpose**: Cover changes `workingEmployeeId` only. Blocked if the scheduled person already started a Shift or has Hours for that date, or if the covering person already started a Shift that day. Never rewrites Hours.

---

#### Shift
Schema table: `shifts`. One actual working session (any department). Attendance Tracker Start shift and ad-hoc Shift create both insert here.

**Attributes:**
- `shiftId` (PK)
- `propertyId` (FK)
- `employeeId` (FK, optional): Staff who worked (required for payroll Hours)
- `userId` (FK, optional): Denormalized login when the staff member has one
- `barId` (FK, optional): Set only for food & beverage worked shifts
- `department`: Same closed set as Department shift
- `shiftDate`: YYYY-MM-DD the session started (local date of the occurrence when the person is on a rotation)
- `startTime`, `endTime` (optional): Actual clock in the property timezone (HH:MM)
- `clockInAt`, `clockOutAt` (optional): Absolute instants. A duty longer than a day is one session; Hours uses these so the total is not capped at a 24-hour overnight wrap. An open session is found on this date or the previous three days.
- `isFinalized`: True after End shift or Finalize
- `shiftTemplateId` (FK, optional), `rosterSlotId` (FK, optional)
- `expectedStart`, `expectedEnd` (optional): Snapshot of department-shift HH:MM at Start shift. Later template edits do not rewrite these.
- `clockStartLocal` (optional): Actual start in the property timezone (HH:MM)
- `minutesLate` (optional): Minutes after expected start, 0 if early or on time
- `punctualityStatus` (optional): on_time | late | unscheduled
- `clockMethod` (optional): self | kiosk | proxy. How this session was started. Live Attendance Tracker start (self or proxy) uses server time now. Ad-hoc Shift create with a typed start time is `unscheduled`.
- `recordedByUserId` (FK User, optional): Who pressed Start (the staff member for self-clock, the supervisor for proxy)

**Purpose**: One open session per occurrence. Staff on a daily department shift still have one session per date. A rotation duty is one session that can cross dates and is ended on a later calendar day. Logging in does not create a Shift. End shift or Finalize drafts Hours (`source = shift`) and, for food & beverage, finalizes that shift’s `userStockLogs`. Employees see only their own rows; managers with `staff.read` see everyone. Punctuality is scored at live Start shift (property timezone vs the occurrence expected start, plus Payroll settings grace minutes). Unscheduled means no expected start, or an ad-hoc typed clock. Punctuality does not change pay. Covering someone allows clock-in even when the cover person's own rotation is off.

---

#### Payroll settings
Schema table: `payrollSettings`. Property-level overtime and export defaults.

**Attributes:**
- `payrollSettingsId` (PK)
- `propertyId` (FK, unique)
- `country`: Snapshot of Property.country at setup / last allowed change
- `jurisdictionPack`: Pack id (e.g. `NG`, `US`, `generic`)
- `regularHoursLimitDaily`: Hours before daily overtime (optional; pack default)
- `regularHoursLimitWeekly`: Hours before weekly overtime (optional; pack default)
- `overtimeMultiplier`: Fallback daily OT if no `Extra pay rule` exists
- `punctualityGraceMinutes`: Minutes after expected start still counted as on time (optional; default 5). Does not change pay.
- `defaultPayCycleId` (FK, optional)
- `bankExportFormat`: generic_csv (MVP; pack may specify a local layout later)
- `createdAt`, `updatedAt`

**Purpose**: Overtime and export defaults for the property. Created when the admin sets country during property setup (also seeds Pay cycle, Holidays, extra pay rules). Changing country after approved/paid Payroll is blocked.

---

#### Hours
Schema table: `hours`. Tracks employee work hours and attendance.

**Attributes:**
- `hoursId` (PK): Unique identifier
- `employeeId` (FK): Reference to Employee
- `propertyId` (FK): Reference to Property
- `workDate`: Work date (unique with employeeId at application level)
- `clockInTime`: Clock-in timestamp (from Shift `startTime` when `source = shift`)
- `clockOutTime`: Clock-out timestamp (from Shift `endTime`; overnight wrap + 24h)
- `regularHours`: Regular hours worked
- `overtimeHours`: Overtime hours worked
- `breakDuration`: Break duration in minutes
- `source`: manual | csv | shift
- `shiftId` (FK): Reference to Shift (optional; set when drafted from End shift or Finalize)
- `staffPayId` (FK): Set when this Hours row is included after Prepare pay
- `lockedAt`: Set when this Hours row is included after Prepare pay
- `lockedByPayrollId` (FK): Payroll that locked the sheet
- `status`: Status (draft, submitted, approved, rejected)
- `approvedBy` (FK): Reference to User (supervisor)
- `approvedAt`: Approval timestamp
- `notes`: Notes
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Records work hours for payroll. Only **unlocked, approved** Hours before Pay cycle cutoff are included. Prepare pay locks included Hours (edits rejected). Recalculate unlocks then relocks. Attendance Tracker **End shift** or **Finalize** on an ad-hoc Shift creates a draft Hours row; it does not overwrite submitted/approved/locked Hours. Cover never rewrites Hours.

---

#### Pay history
Schema table: `payHistory`. Dated compensation record (source of truth for rates).

**Attributes:**
- `payHistoryId` (PK)
- `employeeId` (FK)
- `payType`: hourly | salary | mixed
- `baseSalary`, `hourlyRate` (as required by payType)
- `payCycleId` (FK, optional)
- `effectiveFrom`: Start date (inclusive)
- `effectiveTo`: End date (exclusive); null = current
- `changedBy` (FK): User
- `createdAt`, `updatedAt`

**Purpose**: Compensation history. No overlapping open intervals per employee. Calculate reads the row(s) covering the pay period. Employee.baseSalary / hourlyRate / payType are the current denormalized copy.

---

#### Pay cycle
Schema table: `payCycles`. Pay calendar for generating payrolls.

**Attributes:**
- `payCycleId` (PK)
- `propertyId` (FK)
- `name`
- `frequency`: weekly | bi-weekly | monthly
- `anchorDate`: Used to generate period start/end and pay date
- `cutoffDaysBeforePayDate`: Hours records and leave approved after cutoff are excluded
- `isDefault`, `isActive`
- `createdAt`, `updatedAt`

**Purpose**: First-class pay calendar. A Payroll is created from a schedule.

---

#### Time-off type
Schema table: `timeOffTypes`. Property-scoped leave category.

**Attributes:**
- `timeOffTypeId` (PK)
- `propertyId` (FK)
- `code`, `name`
- `paid`: If false, approved entries prorate salaried pay
- `countsTowardOvertime`: Default false
- `isActive`
- `createdAt`, `updatedAt`

**Purpose**: Distinguishes paid vs unpaid leave for calculation. Not a full PTO accrual engine.

---

#### Time off
Schema table: `timeOff`. Approved time away that calculation honors.

**Attributes:**
- `timeOffId` (PK)
- `propertyId` (FK)
- `employeeId` (FK)
- `timeOffTypeId` (FK)
- `startDate`, `endDate`
- `days`: Working days (or hours if needed)
- `status`: pending | approved | rejected
- `approvedBy` (FK): User (optional)
- `approvedAt` (optional)
- `notes` (optional)
- `createdAt`, `updatedAt`

**Purpose**: Only approved entries affect pay. Unpaid days reduce salary; paid leave counts as regular hours unless the type allows OT.

---

#### Holidays
Schema table: `holidayCalendars`. Property holiday calendar (seeded from country pack).

**Attributes:**
- `holidayCalendarId` (PK)
- `propertyId` (FK, unique)
- `name`
- `createdAt`, `updatedAt`

---

#### Holiday
Schema table: `holidays`. A public or property holiday date.

**Attributes:**
- `holidayId` (PK)
- `holidayCalendarId` (FK)
- `date`
- `name`
- `isPaid`
- `createdAt`, `updatedAt`

---

#### Extra pay rule
Schema table: `extraPayRules`. Night, weekend, holiday, and overtime multipliers.

**Attributes:**
- `extraPayRuleId` (PK)
- `propertyId` (FK)
- `kind`: daily_overtime | weekly_overtime | night | weekend | public_holiday
- `multiplier`
- `startTime`, `endTime` (optional; night window)
- `isActive`
- `createdAt`, `updatedAt`

**Purpose**: Classifies hours before pay. `overtimeMultiplier` on settings is fallback daily OT only.

---

#### Pay item type
Schema table: `payItemTypes`. Reusable earning, allowance, or deduction definition (data, not hardcoded tax law).

**Attributes:**
- `payItemTypeId` (PK)
- `propertyId` (FK)
- `code`: Stable code (e.g. HOUSING, PAYE, PENSION)
- `name`: Display name
- `kind`: earning | allowance | deduction
- `source`: statutory (seeded from country pack) | custom
- `calculation`: flat | percent_of_gross | pack_formula
- `formulaKey`: Pack calculator key when calculation is pack_formula (e.g. ng_paye)
- `params`: JSON rates/bands from the pack
- `defaultAmount`: Used when calculation is flat
- `defaultRate`: Used when calculation is percent_of_gross
- `glAccountId` (FK, optional): ChartOfAccounts
- `isActive`: Active flag
- `createdAt`, `updatedAt`

**Purpose**: Custom components plus statutory rows seeded from `Property.country`. Statutory rows are not user-deletable.

---

#### This person's pay items
Schema table: `staffPayItems`. Per-employee override or assignment of a Pay item type.

**Attributes:**
- `staffPayItemId` (PK)
- `employeeId` (FK)
- `payItemTypeId` (FK)
- `amount`: Override flat amount (optional)
- `rate`: Override percent (optional)
- `isEnabled`: If false, skip this component for the employee
- `createdAt`, `updatedAt`

**Purpose**: Assigns and overrides components without baking amounts into Employee.

---

#### Payroll
Schema table: `payrolls`. Represents a payroll processing period.

**Attributes:**
- `payrollId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `payCycleId` (FK): Pay cycle this Payroll was created from
- `runType`: regular (MVP)
- `payPeriodStart`: Pay period start date
- `payPeriodEnd`: Pay period end date
- `payDate`: Pay date
- `payFrequency`: Copied from the schedule
- `status`: draft | calculated | approved | processed | paid
- `totalGrossPay`: Total gross pay
- `totalDeductions`: Total deductions
- `totalNetPay`: Total net pay
- `createdBy` (FK): Reference to User
- `calculatedBy` (FK): User who last calculated (optional until calculated)
- `approvedBy` (FK): Reference to User
- `approvedAt`: Approval timestamp
- `processedAt`: Processing timestamp
- `paidAt`: Paid timestamp
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Manages payroll cycles. Created from a Pay cycle. One open (`draft` or `calculated`) run per property per overlapping period. **Maker ≠ checker**: `approvedBy` must not equal `createdBy` or `calculatedBy`. After `approved`, amounts are immutable except via reversal.

---

#### Staff pay
Schema table: `staffPay`. Represents one employee’s calculated pay within a payroll.

**Attributes:**
- `staffPayId` (PK)
- `payrollId` (FK)
- `employeeId` (FK)
- `payHistoryIdUsed` (FK, optional): Pay history snapshot
- `payTypeUsed`, `hourlyRateUsed`, `baseSalaryUsed`, `overtimeMultiplierUsed`: Rate snapshots
- `regularHours`, `overtimeHours`
- `regularPay`, `overtimePay`
- `gratuityAmount`: Manual gratuity only (pooling deferred)
- `grossPay`, `totalDeductions`, `netPay`
- Unique with payrollId + employeeId (application level)
- `createdAt`, `updatedAt`

**Purpose**: Frozen calculation header per employee. Breakdown lives on Pay item — do not store deductions as JSON.

---

#### Pay item
Schema table: `payItems`. Individual earning or deduction on a staff pay line.

**Attributes:**
- `payItemId` (PK)
- `staffPayId` (FK)
- `payItemTypeId` (FK, optional)
- `kind`: earning | allowance | overtime | gratuity | deduction
- `code`, `label`
- `amount`
- `glAccountId` (FK, optional)
- `createdAt`

**Purpose**: Queryable, GL-mappable pay breakdown. Gross = non-deduction items; net = gross − deduction items.

---

#### Payslip
Schema table: `payslips`. Immutable payslip generated from a Staff pay.

**Attributes:**
- `payslipId` (PK)
- `staffPayId` (FK, unique)
- `propertyId` (FK)
- `employeeId` (FK)
- `snapshot`: JSON payload of amounts, items, names, period (frozen)
- `documentId` (FK, optional): Generated PDF Document
- `generatedAt`
- `createdAt`

**Purpose**: Employee-facing pay record. Generated when the run is approved (or processed if async).

---

#### Payment file
Schema table: `paymentFiles`. Bank or CSV export of a payroll.

**Attributes:**
- `paymentFileId` (PK)
- `payrollId` (FK)
- `format`: generic_csv | bank_file | cash_sheet (cash / mobile_money payees)
- `status`: pending | generated | downloaded | failed
- `documentId` (FK, optional)
- `fileUrl` (optional)
- `generatedBy` (FK): User
- `generatedAt`, `createdAt`

**Purpose**: Native payout file. Processor APIs (Gusto/ADP) are out of scope.

---

### Maintenance Management Entities

#### Asset
Represents physical assets (equipment, furniture, fixtures) requiring maintenance.

**Attributes:**
- `assetId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `roomId` (FK): Reference to Room (optional, if room-specific)
- `assetTag`: Asset tag/identifier
- `name`: Asset name
- `category`: Category (HVAC, plumbing, electrical, furniture, etc.)
- `manufacturer`: Manufacturer name
- `model`: Model number
- `serialNumber`: Serial number
- `purchaseDate`: Purchase date
- `purchaseCost`: Purchase cost
- `depreciationMethod`: Depreciation method (straight-line, etc.)
- `usefulLife`: Useful life in years
- `currentValue`: Current depreciated value
- `location`: Physical location
- `status`: Status (operational, maintenance, retired)
- `lastMaintenanceDate`: Last maintenance date
- `nextMaintenanceDate`: Next scheduled maintenance date
- `warrantyExpiry`: Warranty expiry date
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Tracks assets for maintenance scheduling, cost tracking, and depreciation.

---

#### MaintenanceOrder
Represents maintenance work orders/requests. Staff lead/helpers live on `taskAssignments`. Optional vendor is `supplierId`.

**Attributes:**
- `maintenanceOrderId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `assetId` (FK, optional): Reference to Asset (room-only work allowed)
- `roomId` (FK, optional): Reference to Room
- `supplierId` (FK, optional): Vendor in addition to the staff lead/helpers
- `requestedBy` (FK, optional): Employee who requested
- `createdBy` (FK, optional): User who created (null on auto-create)
- `templateId` (FK, optional)
- `orderType`: Type (preventive, corrective, emergency, inspection)
- `source`: Origin (manual, preventive_schedule)
- `priority`: Priority level (low, medium, high, urgent)
- `title`: Order title
- `description`: Detailed description (optional on schema / auto-created preventive orders; required on manual create/edit)
- `status`: Status (pending, in-progress, completed, cancelled)
- `scheduledDate`: Next visit date when `isScheduled` (optional; stored at 09:00 local)
- `isScheduled`: Optional. When true, this visit is dated and may repeat
- `intervalMonths`: Optional. `0` does not repeat; 1–60 is the gap in months (presets 1, 3, 6, 12)
- `reminderDays`: Optional. Days before `scheduledDate` to remind (0–90, default 7)
- `dueAt`: SLA deadline snapshot, or `scheduledDate` when the order is scheduled
- `startedAt`: Start timestamp (optional)
- `completedAt`: Completion timestamp (optional)
- `estimatedCost`: Estimated cost (optional; defaults to purchased-items total on create when omitted)
- `actualCost`: Actual cost (optional; defaults to purchased-items total on update when omitted)
- `resolutionNotes`: Resolution notes
- `checklist`: Snapshot of template steps `{ id, label, isComplete }[]`
- `notes`: Required reason on cancel
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Uniqueness**: at most one **open** preventive order per asset. Completing preventive updates `Asset.lastMaintenanceDate` / `nextMaintenanceDate` (next interval when the order repeats, otherwise now + 90 days). Completing a repeating scheduled order also inserts the next pending visit.

**Purpose**: Manages maintenance workflows, tracks estimated and actual costs, purchased items (`MaintenanceOrderPart`), and ensures asset reliability. List Cost shows actual, else `Est.` estimated, else parts total, formatted in the property currency. The staff lead owns in-app completion even when a vendor is named. Open scheduled orders inside the reminder window are returned as reminders for the maintenance board and the dashboard strip. **Document Requirement**: Maintenance work orders should include vendor invoices, work completion certificates, warranty documents, and payment receipts linked via the Document entity for cost verification and warranty tracking.

---

#### MaintenanceOrderPart
Line items purchased or used for a maintenance work order. Unbounded child table (not an array on `MaintenanceOrder`).

**Attributes:**
- `maintenanceOrderPartId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `maintenanceOrderId` (FK): Parent work order
- `inventoryItemId` (FK, optional): Inventory catalog item when the part is stocked
- `name`: Display name (from inventory or a custom one-off purchase)
- `quantity`: Quantity used or purchased
- `unitCost`: Unit cost at time of recording
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Tracks parts and materials against a work order for cost roll-up. Catalog picker is available to users with `maintenance.order.read` so staff can choose inventory items without `inventory.read`.

---

### Financial Management Entities

#### ChartOfAccounts
Defines the chart of accounts structure for GL (General Ledger).

**Attributes:**
- `accountId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `accountCode`: Account code (e.g., "4000", "5000")
- `accountName`: Account name
- `accountType`: Type (asset, liability, equity, revenue, expense)
- `parentAccountId` (FK): Reference to ChartOfAccounts (for hierarchical structure)
- `isActive`: Active status flag
- `description`: Account description
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Defines the accounting structure for financial reporting and journal entry mapping.

---

#### JournalEntry
Represents accounting journal entries for GL posting.

**Attributes:**
- `journalEntryId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `entryNumber`: Unique entry number
- `entryDate`: Entry date
- `entryType`: Type (manual, automatic, adjustment, reversal)
- `referenceType`: Source entity type (Reservation, RestaurantOrder, beverage Order, Payroll, Expense, etc.)
- `referenceId`: Source entity ID
- `description`: Entry description
- `totalDebit`: Total debit amount
- `totalCredit`: Total credit amount
- `status`: Status (draft, posted, reversed)
- `postedAt`: Posting timestamp
- `postedBy` (FK): Reference to Employee
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Records all financial transactions in the GL for accounting and reporting.

---

#### JournalEntryLine
Represents individual debit/credit lines within a journal entry.

**Attributes:**
- `journalEntryLineId` (PK): Unique identifier
- `journalEntryId` (FK): Reference to JournalEntry
- `accountId` (FK): Reference to ChartOfAccounts
- `debitAmount`: Debit amount
- `creditAmount`: Credit amount
- `description`: Line description
- `createdAt`: Timestamp of creation

**Purpose**: Implements double-entry bookkeeping with debits and credits per account.

---

#### Expense
Represents a paid cash outflow for the property. Rows are created when money is recorded as spent: period bill mark-paid (`sourceType = PropertyBill`), payroll mark-paid (`Payroll`, amount = net pay), completed maintenance work order with cost (`MaintenanceOrder`), purchase order mark-paid (`PurchaseOrder`), or Record expense (`Manual`). Draft/submit/approve is later.

**Attributes:**
- `expenseId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `category`: Category (utilities, supplies, staff, maintenance, other). Billed rows: electricity/water/gas/internet/cable/waste → `utilities`; `local_government` / `other` → `other`
- `subcategory`: Optional. Billed rows store bill type (electricity, water, …)
- `amount`: Expense amount (full source amount; partial pay is out of scope)
- `expenseDate`: Cash timestamp (payment / spend time)
- `description`: Description (optional)
- `vendor`: Provider, supplier, or "Payroll"
- `invoiceNumber`: Invoice number from the period (optional)
- `status`: `paid` for this ship. Later: draft, submitted, approved, rejected. Legacy rows without status are unknown
- `sourceType`: `PropertyBill` | `Payroll` | `MaintenanceOrder` | `PurchaseOrder` | `Manual`
- `sourceId`: Source document id (period, payroll run, work order, PO, or generated Manual id)
- `submittedBy` (FK): User who recorded the spend
- `paidBy` (FK): Same actor this ship
- `approvedBy` (FK): Not set (confirm-paid / Record expense is approval)
- `approvedAt`: Approval timestamp (optional)
- `glAccountId` (FK): ChartOfAccounts when COA is live; unused this ship
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Cash-outflow ledger for P&L-style period views (day / week / month / year) and `/admin/expenses`. **One invoice, one Expense.** Duplicate check: hard key `(sourceType, sourceId)` plus source `expenseId`; billing also soft-matches property + invoice number + vendor + amount. Writers use `postCashOutflow` so Payment + Expense stay idempotent.

---

#### BillAccount
Schema table: `billAccounts`. Standing property obligation. Admin-configured (not seeded per vendor). Replaces the former `UtilityBill`-only model.

**Attributes:**
- `billAccountId` (PK)
- `propertyId` (FK)
- `name`: Display name (e.g. "PHCN meter 441-88")
- `billType`: electricity | water | gas | internet | cable | waste | local_government | other
- `frequency`: weekly | monthly | annually
- `isMetered`: If true, period capture may include usage/meters
- `provider`: Provider / vendor name
- `accountNumber` (optional)
- `supplierId` (FK, optional): Supplier when the provider is in the vendor master
- `expectedAmount` (optional): Informational; stored only — no anomaly job this ship
- `contractEndDate` (optional): Stored only — no reminder job this ship
- `glAccountCode` (optional): String until ChartOfAccounts is live
- `isActive`: Inactive accounts do not get new cron periods; history remains
- `createdAt`, `updatedAt`

**Purpose**: Cadence and identity for electricity, subscriptions, levies, and similar. Types are a closed product list; accounts are per property.

---

#### BillPeriod
Schema table: `billPeriods`. One billing cycle for an account.

**Attributes:**
- `billPeriodId` (PK)
- `accountId` (FK): BillAccount
- `propertyId` (FK)
- `periodStart`, `periodEnd`: Cycle bounds (computed in property timezone, else UTC)
- `dueDate`: Defaults to `periodEnd`
- `status`: expected | pending | paid | overdue
- `amount` (optional): Required before mark-paid
- `usageAmount`, `unitRate`, `meterReading`, `previousMeterReading` (optional; metered accounts)
- `invoiceNumber` (optional)
- `expenseId` (FK, optional): Set after a successful funnel
- `paidAt` (optional)
- `createdAt`, `updatedAt`

**Uniqueness**: one row per `(accountId, periodStart)` (application-enforced). Daily cron inserts `expected` for the current cycle of each active account and stamps `expected`/`pending` as `overdue` when `dueDate < now`. Staff may capture amount/docs on the expected row (`pending`) or, if the invoice arrived first, create the period against the account.

**Purpose**: The bill instance. Mark-paid inserts `Payment` (`referenceType = PropertyBill`) and one `Expense`.

---

#### BillDocument
Schema table: `billDocuments`. Convex `_storage` files on a period (same pattern as `staffDocuments`). Not the DMS `Document` table this ship.

**Attributes:**
- `billDocumentId` (PK)
- `periodId` (FK): BillPeriod
- `kind`: bill | receipt
- `storageId`: Convex file id
- `fileName`, `mimeType` (optional), `fileSize` (optional)
- `uploadedBy` (FK): User
- `createdAt`

**Purpose**: Original bill required before mark-paid; receipt after payment.

---

#### Payment
Represents payments received or made (for reservations, orders, expenses, payroll, property bills, purchase orders).

**Attributes:**
- `paymentId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `paymentType`: Type (reservation, order, expense, payroll, PropertyBill, PurchaseOrder, maintenance, etc.)
- `referenceType`: Source entity type (`PropertyBill`, `Payroll`, `MaintenanceOrder`, `PurchaseOrder`, `Manual`, …)
- `referenceId`: Source entity ID (the period / run / WO / PO / Manual id — not the Expense id this ship)
- `amount`: Payment amount
- `paymentMethod`: Method (cash, card, bank_transfer, room_charge, other, check)
- `paidAt`: Payment timestamp
- `status`: Status (pending, completed, failed, refunded)
- `includedInDeposit`: True when this reservation payment is the booking deposit already stored on `depositAmount`. False when desk cash is only this payment.
- `shiftId`: Front-office shift that took a reservation payment. Older rows omit it.
- `transactionRefKind`: `rrn` for card, `sender_account` for bank transfer, `reference` for other electronic payments
- `transactionRefLastDigits`: Last 4 digits used to match the payment to the company account
- `createdBy` (FK): User who recorded the payment
- `createdAt`: Timestamp of creation

**Purpose**: Tracks all payments for cash flow management and reconciliation. Written together with Expense by `postCashOutflow`. Guest card and transfer payments store the last 4 digits of the RRN or sending account instead of a receipt image. Billing this ship stores bill and receipt files on `billDocuments`.

#### ReservationPaymentDocument
Evidence for a reservation payment.

**Attributes:**
- `reservationId` (FK), `paymentId` (FK)
- `kind`: `cash_attestation`, `transaction_ref`, or `receipt` (older uploads only)
- `transactionRefKind`, `transactionRefLastDigits`: copied from the payment for card, transfer, and other
- `storageId`, `fileName`, `mimeType`, `fileSize`: present only on older receipt files
- `uploadedBy`, `createdAt`

**Purpose**: Cash is attested at the desk. Card, transfer, and other store last 4 digits so the payment can be matched to the company account. New collections do not upload a receipt image.

---

### Reporting & Analytics Entities

#### Report
Represents saved report configurations and cached report data. Reports can be configured for daily, monthly, or yearly periods and include comprehensive performance and profitability metrics.

**Attributes:**
- `reportId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `name`: Report name
- `reportType`: Type (daily-flash, monthly-statement, yearly-trend, operational-performance, profitability, cost-efficiency, liquidity-solvency, custom, etc.)
- `configuration`: JSON object with report parameters (filters, date ranges, metrics to include, persona access level, etc.)
- `createdBy` (FK): Reference to Employee
- `isScheduled`: Scheduled report flag
- `scheduleFrequency`: Schedule frequency (daily, weekly, monthly, yearly)
- `lastRunAt`: Last run timestamp
- `nextRunAt`: Next scheduled run timestamp
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Stores report configurations and enables scheduled report generation. Supports all four metric categories: Operational Performance, Profitability, Cost & Efficiency, and Liquidity & Solvency.

---

#### ReportSnapshot
Stores cached report data for performance and historical tracking. Contains calculated metrics and aggregated data for specific time periods.

**Attributes:**
- `snapshotId` (PK): Unique identifier
- `reportId` (FK): Reference to Report
- `snapshotDate`: Snapshot date (for daily reports) or period end date (for monthly/yearly)
- `periodType`: Period type (daily, monthly, yearly)
- `data`: JSON object with report data including all calculated metrics
- `generatedAt`: Generation timestamp
- `generatedBy` (FK): Reference to Employee (optional)

**Purpose**: Caches report results for fast retrieval and historical comparison. Enables trend analysis and period-over-period comparisons.

---

## Reporting & Analytics: Metrics and Data Sources

The system supports comprehensive reporting across four core metric categories. All metrics can be calculated from the entity data and are available for daily, monthly, and yearly reporting periods.

### 1. Operational Performance Metrics

These metrics assess how effectively core hospitality assets (rooms, seats, services) are utilized to generate revenue.

#### Revenue Per Available Room (RevPAR)
- **Calculation**: `Total Room Revenue / Total Available Rooms` OR `ADR × Occupancy Rate`
- **Data Sources**: 
  - Earned room charge: agreed nightly amount for nights already stayed (`checked-in` or `checked-out`, night ≤ today)
  - Available rooms: active rooms on past dates; today and later also exclude `out-of-order` and `maintenance`. A current period stops at today
  - Rooms sold: those earned nights, not confirmed future nights and not short stays
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams, Front Office Leads

#### Occupancy Rate
- **Calculation**: `(Total Rooms Sold / Total Available Rooms) × 100`
- **Data Sources**:
  - Earned nights of `checked-in` and `checked-out` overnight stays, through today
  - Active rooms, with current out-of-order and maintenance status applied only from today forward
  - `checkOutDate` after an early checkout, which drops the unused nights
  - A current period stops at today. Confirmed nights still ahead stay on the occupancy chart and stay out of the rate
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams, Front Office Leads

#### Average Daily Rate (ADR)
- **Calculation**: `Total Room Revenue / Total Rooms Sold`
- **Data Sources**:
  - Earned room revenue (agreed nightly rate × nights stayed)
  - Earned room nights, not a count of reservation documents
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams, Front Office Leads

#### Total Revenue Per Available Room (TRevPAR)
- **Calculation**: `Total Hotel Revenue / Total Available Rooms`
- **Data Sources**:
  - Earned room charge plus earned short stays, Beverages POS, and Restaurant revenue
  - Available room nights: active rooms on past dates; today and later also exclude `out-of-order` and `maintenance`. A current period stops at today
  - All revenue from `JournalEntry` where `accountType = 'revenue'`
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams

#### Average Check / Average Spend Per Customer
- **Calculation**: `Total Sales / Total Customers/Covers`
- **Data Sources**:
  - `RestaurantOrder.totalAmount` (summed) for total restaurant sales
  - `RestaurantOrder` count or `Guest` count (unique guests with orders) for customers/covers
  - `RestaurantOrderLine.quantity` can be used for cover count
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams, Beverages / Restaurant Managers

#### Revenue Per Available Seat Hour (RevPASH)
- **Calculation**: `Total Outlet Revenue / (Available Seats × Operating Hours)`
- **Data Sources**:
  - `RestaurantOrder.totalAmount` (summed) for outlet revenue
  - `RestaurantTable.capacity` (summed) for available seats
  - Operating hours from property configuration or `RestaurantTable` entity
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams, Beverages / Restaurant Managers

---

### 2. Profitability Metrics

These metrics assess the enterprise's ability to turn revenue into profit after accounting for costs.

#### Gross Operating Profit Per Available Room (GOPPAR)
- **Calculation**: `Gross Operating Profit (GOP) / Total Available Rooms`
- **Data Sources**:
  - `JournalEntry` with `accountType = 'revenue'` (total revenue)
  - `JournalEntry` with `accountType = 'expense'` and operational accounts (operating expenses)
  - Available room nights: active rooms on past dates; today and later also exclude `out-of-order` and `maintenance`. A current period stops at today
  - GOP = Total Revenue - Operating Expenses (from `ChartOfAccounts` hierarchy)
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams

#### EBITDA / GOP Margin
- **Calculation**: `(EBITDA / Total Revenue) × 100` OR `(GOP / Total Revenue) × 100`
- **Data Sources**:
  - `JournalEntry` aggregated by `accountType`:
    - Revenue accounts (total revenue)
    - Operating expense accounts (EBITDA = Revenue - Operating Expenses)
    - Excludes interest, taxes, depreciation, amortization from `ChartOfAccounts`
- **Available For**: Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams

#### Net Profit Margin
- **Calculation**: `(Net Income / Total Revenue) × 100`
- **Data Sources**:
  - `JournalEntry` with all revenue accounts (total revenue)
  - `JournalEntry` with all expense accounts (total expenses)
  - Net Income = Total Revenue - Total Expenses (from `ChartOfAccounts` balances)
- **Available For**: Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams

#### Gross Profit Margin
- **Calculation**: `(Revenue - Cost of Goods Sold) / Revenue`
- **Data Sources**:
  - `RestaurantOrder.totalAmount` (Restaurant revenue) + beverage `orders.totalAmount` (Beverages revenue) or `JournalEntry` with Restaurant/Beverages revenue accounts
  - `InventoryTransaction` with `transactionType = 'usage'` and `referenceType = 'RestaurantOrderLine'` (COGS)
  - Recipe costing: `Recipe.totalCost` × `RestaurantOrderLine.quantity` for menu item COGS
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams, Beverages / Restaurant Managers

#### Return on Assets (ROA)
- **Calculation**: `Net Income / Total Assets`
- **Data Sources**:
  - `JournalEntry` aggregated for Net Income (Revenue - Expenses)
  - `Asset.currentValue` (summed) for total assets
  - `ChartOfAccounts` with `accountType = 'asset'` (balance from `JournalEntryLine`)
- **Available For**: Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams

#### Return on Equity (ROE)
- **Calculation**: `Net Income / Shareholders' Equity`
- **Data Sources**:
  - `JournalEntry` aggregated for Net Income
  - `ChartOfAccounts` with `accountType = 'equity'` (balance from `JournalEntryLine`)
- **Available For**: Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams

---

### 3. Cost & Efficiency Ratios

These ratios highlight cost control and resource management efficiency.

#### Labor Cost Percentage
- **Calculation**: `(Total Labor Costs / Total Revenue) × 100`
- **Data Sources**:
  - `Payroll.totalGrossPay` summed where `status IN ('approved', 'processed', 'paid')` (exclude draft/calculated)
  - After posting, `JournalEntry` labor expense for the same period is the audit source if totals diverge
  - `JournalEntry` with revenue accounts (total revenue)
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams, Housekeeping/Maintenance Supervisors

#### Food/Beverage Cost Percentage
- **Calculation**: `(Cost of Food/Beverage Sold / Food/Beverage Revenue) × 100`
- **Data Sources**:
  - `InventoryTransaction` with `transactionType = 'usage'` and `referenceType = 'RestaurantOrderLine'` (Restaurant COGS)
  - Recipe-based: `Recipe.totalCost` × `RestaurantOrderLine.quantity` for each menu item sold
  - `RestaurantOrder.totalAmount` where `orderType IN ('dine-in', 'room-service')` (Restaurant revenue); beverage `orders` separately for Beverages
  - `JournalEntry` with Restaurant/Beverages revenue accounts
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams, Beverages / Restaurant Managers, Storekeepers

#### Cost Per Occupied Room (CPOR)
- **Calculation**: `Total Operational Costs of Rooms / Total Rooms Sold`
- **Data Sources**:
  - `HousekeepingTask` linked to `InventoryTransaction` (cleaning supplies cost)
  - `InventoryTransaction` with `referenceType = 'HousekeepingTask'` (room service costs)
  - Paid `Expense` rows from billing (`sourceType = PropertyBill`, category `utilities`) and other operational costs; prorate per room or use property total
  - `Reservation` count (where `status IN ('checked-in', 'checked-out')`) for rooms sold
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams, Housekeeping Supervisors

#### Prime Cost (Restaurant / Beverages)
- **Calculation**: `Cost of Goods Sold + Total Labor Costs`
- **Data Sources**:
  - `InventoryTransaction` with Restaurant/Beverages usage (COGS)
  - `Payroll.totalGrossPay` filtered by `beverages` / `restaurant` department employees
  - `Employee.department IN ('beverages', 'restaurant')` for Beverages/Restaurant labor costs
- **Available For**: Daily, Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams, Beverages / Restaurant Managers

#### Inventory Turnover
- **Calculation**: `Cost of Goods Sold / Average Inventory Value`
- **Data Sources**:
  - `InventoryTransaction` with `transactionType = 'usage'` (COGS)
  - `InventoryItem.currentQuantity × unitCost` (summed) for average inventory value
  - Average = (Beginning Inventory + Ending Inventory) / 2
- **Available For**: Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams, Beverages / Restaurant Managers, Storekeepers

---

### 4. Liquidity & Solvency Metrics

These ratios assess the enterprise's ability to meet short-term and long-term financial obligations.

#### Current Ratio
- **Calculation**: `Current Assets / Current Liabilities`
- **Data Sources**:
  - `ChartOfAccounts` with `accountType = 'asset'` and parent account indicating "Current Assets"
  - `JournalEntryLine` balances for current asset accounts
  - `ChartOfAccounts` with `accountType = 'liability'` and parent account indicating "Current Liabilities"
  - `JournalEntryLine` balances for current liability accounts
- **Available For**: Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams

#### Quick Ratio (Acid-Test Ratio)
- **Calculation**: `(Current Assets - Inventory) / Current Liabilities`
- **Data Sources**:
  - Current Assets from `ChartOfAccounts` and `JournalEntryLine` (as above)
  - `InventoryItem.currentQuantity × unitCost` (summed) for inventory value
  - Current Liabilities from `ChartOfAccounts` and `JournalEntryLine`
- **Available For**: Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams

#### Debt-to-Equity Ratio
- **Calculation**: `Total Debt / Shareholders' Equity`
- **Data Sources**:
  - `ChartOfAccounts` with `accountType = 'liability'` (total debt from `JournalEntryLine` balances)
  - `ChartOfAccounts` with `accountType = 'equity'` (shareholders' equity from `JournalEntryLine` balances)
- **Available For**: Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams

#### Interest Coverage Ratio
- **Calculation**: `EBIT / Interest Expense`
- **Data Sources**:
  - `JournalEntry` with revenue and operating expenses (EBIT = Earnings Before Interest and Taxes)
  - `JournalEntry` with `accountId` pointing to interest expense account (from `ChartOfAccounts`)
  - `Expense.category = 'interest'` or interest expense GL account
- **Available For**: Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams

#### Cash Flow from Operations
- **Calculation**: Derived from Cash Flow Statement (Operating Activities)
- **Data Sources**:
  - `Payment` records with `paymentType` and `status = 'completed'` (cash inflows/outflows)
  - `JournalEntry` with cash accounts (`accountType = 'asset'` and account name contains "Cash")
  - Net Income from `JournalEntry` (starting point)
  - Adjustments for non-cash items (depreciation from `Asset` depreciation calculations)
  - Changes in working capital from `JournalEntryLine` balances
- **Available For**: Monthly, Yearly
- **Persona Access**: Hotel Owners/General Managers, Finance Teams

---

## Report Access by Persona

### Hotel Owners / General Managers
**Access Level**: Full access to all metrics and reports
- **Daily Reports**: RevPAR, Occupancy Rate, ADR, TRevPAR, Average Check, Labor Cost %, Food Cost % / Pour Cost %, CPOR, Prime Cost
- **Monthly Reports**: All operational performance, profitability, cost efficiency, and liquidity metrics
- **Yearly Reports**: All metrics including ROA, ROE, Debt-to-Equity, Interest Coverage, Cash Flow from Operations
- **Custom Reports**: Can create and schedule any report configuration

### Finance & Accounting Teams
**Access Level**: Full access to all financial metrics and reports
- **Daily Reports**: RevPAR, ADR, TRevPAR, Labor Cost %, Food Cost % / Pour Cost %, CPOR, Prime Cost, Gross Profit Margin
- **Monthly Reports**: All profitability metrics (GOPPAR, EBITDA Margin, Net Profit Margin), cost efficiency ratios, liquidity metrics
- **Yearly Reports**: All financial metrics including ROA, ROE, Debt-to-Equity, Interest Coverage, Cash Flow from Operations
- **Custom Reports**: Can create financial reports, P&L statements, balance sheets, cash flow statements

### Front Office & Reservations Leads
**Access Level**: Operational performance metrics and room-related reports
- **Daily Reports**: RevPAR, Occupancy Rate, ADR, TRevPAR, Room status, Check-in/Check-out metrics
- **Monthly Reports**: Occupancy trends, ADR trends, Revenue by source, Room utilization
- **Yearly Reports**: Annual occupancy, ADR trends, Revenue performance
- **Custom Reports**: Room availability, Booking trends, Revenue by channel

### Housekeeping & Maintenance Supervisors
**Access Level**: Operational metrics related to their departments
- **Daily Reports**: CPOR, Housekeeping task completion rates, Room readiness
- **Monthly Reports**: Labor Cost % (for their department), CPOR trends, Maintenance costs
- **Yearly Reports**: Annual labor costs, Maintenance expense trends
- **Custom Reports**: Task productivity, Supply usage, Maintenance order costs

### Beverages / Restaurant Managers & Storekeepers
**Access Level**: Beverages, Restaurant, and inventory-related metrics
- **Daily Reports**: Average Check, RevPASH, Food Cost % / Pour Cost %, Prime Cost, Inventory levels
- **Monthly Reports**: Gross Profit Margin, Food Cost % / Pour Cost % trends, Inventory Turnover, Menu performance
- **Yearly Reports**: Annual Beverages / Restaurant performance, Inventory efficiency, Cost trends
- **Custom Reports**: Menu item profitability, Recipe costing analysis, Supplier performance

### Vendors & External Auditors (View-Only)
**Access Level**: Limited read-only access to specific reports
- **Monthly Reports**: Summary financial statements (if authorized)
- **Yearly Reports**: Annual financial summaries (if authorized)
- **Custom Reports**: Document access only (invoices, receipts linked to their transactions)

---

## Report Generation and Scheduling

### Daily Reports
- **Generation Time**: Typically generated at 6:00 AM for previous day's data
- **Metrics Included**: Real-time operational metrics, daily revenue, occupancy, cost ratios
- **Data Sources**: `Reservation`, `RestaurantOrder`, beverage `orders`, `Payment`, `HousekeepingTask`, `InventoryTransaction`, `Payroll` (if daily payroll)
- **Storage**: `ReportSnapshot` with `periodType = 'daily'`

### Monthly Reports
- **Generation Time**: Generated on 1st of each month for previous month's data
- **Metrics Included**: All operational, profitability, cost efficiency, and liquidity metrics
- **Data Sources**: Aggregated `JournalEntry`, `Reservation`, `RestaurantOrder`, beverage `orders`, `Payroll`, `Expense`, `billPeriods` (paid), `Asset` depreciation
- **Storage**: `ReportSnapshot` with `periodType = 'monthly'`

### Yearly Reports
- **Generation Time**: Generated at year-end or on demand
- **Metrics Included**: All metrics including ROA, ROE, Debt-to-Equity, Interest Coverage, Cash Flow
- **Data Sources**: Full year aggregation of all entities, `ChartOfAccounts` balances, `Asset` depreciation schedules
- **Storage**: `ReportSnapshot` with `periodType = 'yearly'`

### Report Configuration Example

```json
{
  "reportType": "operational-performance",
  "period": "monthly",
  "dateRange": {
    "start": "2024-07-01",
    "end": "2024-07-31"
  },
  "metrics": [
    "revpar",
    "occupancy_rate",
    "adr",
    "trevpar",
    "average_check",
    "revpash"
  ],
  "filters": {
    "propertyId": 1,
    "department": null
  },
  "personaAccess": ["hotel_owner", "finance_team", "front_office"]
}
```

### ReportSnapshot Data Structure Example

```json
{
  "snapshotDate": "2024-07-31",
  "periodType": "monthly",
  "metrics": {
    "operational_performance": {
      "revpar": 125.50,
      "occupancy_rate": 78.5,
      "adr": 160.00,
      "trevpar": 185.30,
      "average_check": 45.20,
      "revpash": 12.50
    },
    "profitability": {
      "goppar": 85.20,
      "ebitda_margin": 32.5,
      "net_profit_margin": 18.2,
      "gross_profit_margin": 65.8
    },
    "cost_efficiency": {
      "labor_cost_percentage": 28.5,
      "food_cost_percentage": 32.0,
      "pour_cost_percentage": 22.0,
      "cpor": 25.50,
      "prime_cost": 125000,
      "inventory_turnover": 8.5
    },
    "liquidity_solvency": {
      "current_ratio": 1.85,
      "quick_ratio": 1.45,
      "debt_to_equity": 0.65,
      "interest_coverage": 5.2,
      "cash_flow_from_operations": 125000
    }
  },
  "generatedAt": "2024-08-01T06:00:00Z"
}
```

---

### Document Management Entities

#### Document
Represents uploaded documents (invoices, receipts, contracts, etc.) that serve as evidence of payment or transaction records.

**Attributes:**
- `documentId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `documentType`: Type (invoice, receipt, contract, delivery-note, payment-confirmation, utility-bill, payslip, bank-export, etc.)
- `fileName`: Original file name
- `fileUrl`: Storage URL/path to the document file
- `fileSize`: File size in bytes
- `mimeType`: MIME type (e.g., "application/pdf", "image/jpeg")
- `uploadedBy` (FK): Reference to Employee
- `uploadedAt`: Upload timestamp
- `description`: Document description/notes
- `referenceType`: Reference entity type (Expense, BillPeriod, PurchaseOrder, Payment, MaintenanceOrder, Payroll, Payslip, PaymentFile, Staff / Employee, etc.)
- `referenceId`: Reference entity ID
- `documentDate`: Document date (from the document itself, e.g., invoice date)
- `amount`: Amount shown on document (for invoices/receipts)
- `isVerified`: Verification flag (document has been reviewed/verified)
- `verifiedBy` (FK): Reference to Employee (optional)
- `verifiedAt`: Verification timestamp (optional)
- `ocrData`: Extracted text/data from OCR processing (JSON, optional)
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Centralized document storage for all payment evidence and transaction records. Enables audit trails, compliance verification, and automated document processing (OCR). Documents can be linked to multiple entity types through the flexible referenceType/referenceId pattern.

---

### Integration & System Entities

#### Integration
Represents external system integrations (PMS, POS, accounting, etc.).

**Attributes:**
- `integrationId` (PK): Unique identifier
- `propertyId` (FK): Reference to Property
- `integrationType`: Type (PMS, POS, accounting, payment-gateway, OTA)
- `provider`: Provider name (e.g., "Cloudbeds", "Square", "QuickBooks")
- `status`: Status (active, inactive, error)
- `configuration`: JSON object with API keys, endpoints, etc. (encrypted)
- `lastSyncAt`: Last synchronization timestamp
- `syncFrequency`: Sync frequency
- `errorMessage`: Last error message (if any)
- `createdAt`: Timestamp of creation
- `updatedAt`: Timestamp of last update

**Purpose**: Manages external system integrations and synchronization.

---

#### AuditLog
Tracks sensitive actions for compliance and security auditing. Rows are append-only.

**Attributes:**
- `auditLogId` (PK): Unique identifier
- `scope`: `property` or `organization`
- `propertyId` (FK, optional): Property where the action occurred
- `category`: `user_admin`, `finance`, `inventory`, `reservation`, `payroll`, or `settings`
- `action`: Action performed. Role rows use `created`, `updated`, or `deleted`
- `summary`: One-line description
- `entityType`: Entity type affected. Role permission history uses `roles`
- `entityId`: Entity ID affected (kept after the role is deleted)
- `userId` (FK, optional): Administrator who performed the action
- `actorName`: Name captured at write time
- `changes`: For a role row, `{ roleName, previousPermissions, nextPermissions }`. Permission maps list granted keys only. Previous is null on create. Next is null on delete
- `ipAddress`: IP address
- `userAgent`: User agent string
- `timestamp`: Action timestamp

**Purpose**: Immutable trail. Role create, update, and delete (and a system-role sync that changes permissions) write a `roles` row at the property the administrator had selected. Screen: `/admin/user/role/audit` (`roles.read`).

---

## Relationships

### Core Platform Relationships

#### Property ↔ User (Many-to-Many via UserRole)
- **Relationship**: A Property can have many Users, and a User can belong to many Properties.
- **Junction Entity**: UserRole
- **Explanation**: Enables multi-property support where users can access multiple properties with different roles at each. For example, a Finance Manager might oversee multiple hotel properties, each with different permission levels.

#### User ↔ Role (Many-to-Many via UserRole)
- **Relationship**: A User can have many Roles, and a Role can be assigned to many Users.
- **Junction Entity**: UserRole
- **Explanation**: Implements RBAC where users can have multiple roles (e.g., a person might be both a Housekeeping Supervisor and a Maintenance Coordinator). The UserRole junction also links to Property, enabling role-per-property assignments. Permissions are evaluated per property, not as a global union.

#### PendingInvite → Role, Property, User (inviter)
- **Relationship**: Each pending invite names one Role, one Property, and the inviting User.
- **Explanation**: Clerk invitation is the only create-user path. On accept, the invite is marked accepted and a UserRole is written. Re-invite / revoke update this row; they do not create a second User.

#### User ↔ Employee (One-to-One, Optional)
- **Relationship**: A User can optionally be linked to a `staffs` row (the Employee entity).
- **Explanation**: When linked, `staffs.userId` connects login to payroll and task assignment (`taskAssignments` via the staff row). There is no separate `employees` table.

#### Property → Notification (One-to-Many)
- **Relationship**: A Property has many Notifications.
- **Explanation**: Each operational event inserts one row. Administrator, Director, General Manager, Operations Manager, Finance Manager, HR Manager, Manager, and Assistant Manager at that property read the same recent list. Floor roles do not.

#### User → NotificationCursor (One-to-Many)
- **Relationship**: A User has one cursor per property they manage.
- **Explanation**: `seenAt` is compared with the newest notification `createdAt`. A missing cursor means every existing message is unread.

---

### Room Management Relationships

#### Property → Room (One-to-Many)
- **Relationship**: A Property has many Rooms.
- **Explanation**: Each property contains multiple physical rooms. Rooms are scoped to a single property for multi-property support.

#### Property → RoomType (One-to-Many)
- **Relationship**: A Property has many RoomTypes.
- **Explanation**: Each property defines its own room categories (e.g., "Standard", "Deluxe", "Suite"). RoomTypes are property-specific to allow different properties to have different categorization schemes.

#### RoomType → ShortStayRate (One-to-Many)
- **Relationship**: A RoomType has up to seven ShortStayRates, one per hour from 1 to 7.
- **Explanation**: Each length is a package price. The booking server copies that amount onto the reservation. A length with no row cannot be sold.

#### RoomType → Room (One-to-Many)
- **Relationship**: A RoomType has many Rooms.
- **Explanation**: Multiple physical rooms can share the same room type. For example, rooms 101-110 might all be "Standard" rooms with the same base rate and amenities.

#### Property → Guest (One-to-Many, Optional)
- **Relationship**: A Property can have many Guests (optional for property-specific guest records).
- **Explanation**: Guests can be property-specific or shared across properties (depending on business model). This relationship enables property-level guest management and history.

#### Guest → Reservation (One-to-Many)
- **Relationship**: A Guest can have many Reservations.
- **Explanation**: Tracks guest booking history for repeat customers, preferences, and loyalty programs. A guest can make multiple reservations over time. Booking UX is find-or-create: the reservation form searches guests (name / email / phone) or creates a minimal guest profile in the same `createReservation` mutation.

#### User → Reservation (One-to-Many, Optional)
- **Relationship**: A User can book many Reservations (`bookedByUserId`).
- **Explanation**: Attribution for the receptionist (or other signed-in staff) who created the booking. Set server-side from auth on create; not editable in the booking form. Legacy reservations may omit the field.

#### Room → Reservation (One-to-Many)
- **Relationship**: A Room can have many Reservations over time.
- **Explanation**: Tracks which room was assigned to each reservation. A room can have multiple reservations across different time periods (but not overlapping dates).

#### Property → Reservation (One-to-Many)
- **Relationship**: A Property has many Reservations.
- **Explanation**: All reservations are scoped to a property. This enables property-level revenue tracking and reporting.

#### RoomType → RatePlan (One-to-Many)
- **Relationship**: A RoomType can have many RatePlans.
- **Explanation**: Different pricing plans can apply to the same room type (e.g., "Standard Room - Early Bird", "Standard Room - Last Minute"). RatePlans define promotional rates and seasonal pricing.

#### Room → HousekeepingTask (One-to-Many)
- **Relationship**: A Room can have many HousekeepingTasks.
- **Explanation**: Tracks all housekeeping activities for each room (checkout cleaning, stayover service, deep cleaning, inspections). A vacant room with any open task is not ready to sell. The inspection that follows a clean is the release.

#### Property → HousekeepingTask (One-to-Many)
- **Relationship**: A Property has many HousekeepingTasks.
- **Explanation**: All housekeeping tasks are scoped to a property for operational management.

#### Reservation → HousekeepingTask (One-to-Many, Optional)
- **Relationship**: A Reservation can trigger HousekeepingTasks (`source` checkout or stayover).
- **Explanation**: Check-in creates stayover; checkout creates checkout-clean. Completing a clean creates the inspection (`followsTaskId`). Completing a maintenance order on the room creates a stayover or checkout clean (`source: maintenance`). A receptionist can also file `source: front_desk` with no lead. Duplicate open tasks are blocked by uniqueness rules.

---

### Task Assignment Relationships

#### Property → TaskTemplate / TaskSlaDefault (One-to-Many)
- **Relationship**: Each property owns templates and SLA defaults per module/`typeKey`.
- **Explanation**: `dueAt` and checklists are snapshotted onto work records at create.

#### TaskTemplate → HousekeepingTask / MaintenanceOrder / InventoryTask (One-to-Many, Optional)
- **Relationship**: A template can be copied onto many work records.
- **Explanation**: `templateId` is informational after snapshot.

#### HousekeepingTask / MaintenanceOrder / InventoryTask → TaskAssignment (One-to-Many)
- **Relationship**: Each work record has zero or more assignments (at most one lead).
- **Explanation**: Shared assignment pattern. A clean is completed by its lead or a supervisor. The inspection that follows is passed or failed by a supervisor, or by the inspection lead when they did not lead that clean.

#### Employee → TaskAssignment (One-to-Many)
- **Relationship**: An Employee can be lead or helper on many assignments.
- **Explanation**: Replaces `assignedTo` on HousekeepingTask / MaintenanceOrder.

#### User → TaskAssignment (One-to-Many, as assigner)
- **Relationship**: A User records who assigned the lead/helper.
- **Explanation**: `assignedBy` is the authenticated actor, not chosen by the client.

---

### Restaurant Management Relationships (live)

Beverages relationships: see Bar ERD/PRD.

#### Property → RestaurantMenuItem (One-to-Many)
- **Relationship**: A Property has many RestaurantMenuItems.
- **Explanation**: Each property maintains its own menu catalog. Menu items are property-specific to allow different properties to have different menus.

#### RestaurantMenuItem → Recipe (One-to-One)
- **Relationship**: A RestaurantMenuItem can have one Recipe.
- **Explanation**: Each menu item can have an associated recipe for cost calculation. Not all items require recipes (e.g., bottled beverages), so this is optional.

#### Recipe → RecipeLine (One-to-Many)
- **Relationship**: A Recipe has many RecipeLines.
- **Explanation**: A recipe consists of multiple ingredients, each defined by a RecipeLine that specifies the inventory item and quantity required.

#### RestaurantInventoryItem → RecipeLine (One-to-Many)
- **Relationship**: A restaurant ingredient can be used in many RecipeLines.
- **Explanation**: Recipe costing and sale deduction use restaurant inventory. Older lines may still reference a hotel InventoryItem until the recipe is saved again.

#### InventoryItem → RecipeLine (One-to-Many)
- **Relationship**: A hotel InventoryItem can still appear on older RecipeLines.
- **Explanation**: The same ingredient (e.g., "Flour") can be used in multiple recipes. This relationship enables automatic cost calculation when ingredient prices change.

#### Property → RestaurantTable (One-to-Many)
- **Relationship**: A Property has many RestaurantTables.
- **Explanation**: Restaurant tables are property-specific. Each property manages its own table layout and assignments.

#### RestaurantTable → RestaurantOrder (One-to-Many, Optional)
- **Relationship**: A RestaurantTable can have many RestaurantOrders over time (one active order at a time).
- **Explanation**: Tracks which table an order is associated with for dine-in service. The `currentOrderId` on RestaurantTable points to the active order.

#### Property → RestaurantOrder (One-to-Many)
- **Relationship**: A Property has many RestaurantOrders.
- **Explanation**: All restaurant orders are scoped to a property for revenue tracking and reporting. Beverage POS `orders` are a separate live module.

#### Reservation → RestaurantOrder (One-to-Many, Optional)
- **Relationship**: A Reservation can have many RestaurantOrders (for room service).
- **Explanation**: Enables linking restaurant room service orders to guest reservations for billing and guest experience tracking.

#### RestaurantOrder → RestaurantOrderLine (One-to-Many)
- **Relationship**: A RestaurantOrder has many RestaurantOrderLines.
- **Explanation**: Each restaurant order contains multiple menu items. RestaurantOrderLines track individual items, quantities, and prices for detailed sales analysis.

#### RestaurantMenuItem → RestaurantOrderLine (One-to-Many)
- **Relationship**: A RestaurantMenuItem can appear in many RestaurantOrderLines.
- **Explanation**: The same menu item can be ordered multiple times across different orders. This enables sales analysis by menu item.

#### Employee → RestaurantOrder (One-to-Many)
- **Relationship**: An Employee (server) can handle many RestaurantOrders.
- **Explanation**: Tracks which staff member served each restaurant order for tip allocation and performance tracking.

---

### Inventory Management Relationships

#### Property → InventoryItem (One-to-Many)
- **Relationship**: A Property has many InventoryItems.
- **Explanation**: Each property maintains its own inventory. Inventory items are property-specific to support multi-property operations.

#### Supplier → InventoryItem (One-to-Many, Optional)
- **Relationship**: A Supplier can supply many InventoryItems.
- **Explanation**: Links inventory items to their primary suppliers for procurement workflows. An item can have a preferred supplier, but purchases can be made from other suppliers.

#### Property → Supplier (One-to-Many)
- **Relationship**: A Property has many Suppliers.
- **Explanation**: Each property manages its own supplier relationships. Suppliers can be property-specific or shared (depending on business model).

#### InventoryItem → InventoryTransaction (One-to-Many)
- **Relationship**: An InventoryItem has many InventoryTransactions.
- **Explanation**: Tracks all movements (purchases, usage, adjustments) for each inventory item. Provides complete audit trail for cost tracking and reconciliation.

#### InventoryTransaction → PurchaseOrder (Many-to-One, Optional)
- **Relationship**: An InventoryTransaction can reference a PurchaseOrder (via referenceType and referenceId).
- **Explanation**: When inventory is added via a purchase order, the transaction links back to the PO for traceability.

#### InventoryTransaction → RestaurantOrderLine (Many-to-One, Optional)
- **Relationship**: An InventoryTransaction can reference a RestaurantOrderLine (via referenceType and referenceId).
- **Explanation**: When inventory is deducted due to Restaurant sales, the transaction links to the RestaurantOrderLine that consumed the inventory, enabling recipe-based inventory deduction.

#### InventoryTransaction → HousekeepingTask (Many-to-One, Optional)
- **Relationship**: An InventoryTransaction can reference a HousekeepingTask (via referenceType and referenceId).
- **Explanation**: When housekeeping uses supplies (e.g., cleaning products, linens), the inventory deduction links to the task for cost tracking.

#### InventoryTransaction → InventoryTask (Many-to-One, Optional)
- **Relationship**: An InventoryTransaction can reference an InventoryTask.
- **Explanation**: Restock/putaway movements can link to the operational task. Completing restock still does not create a PurchaseOrder.

#### Property → PurchaseOrder (One-to-Many)
- **Relationship**: A Property has many PurchaseOrders.
- **Explanation**: All purchase orders are scoped to a property for procurement management.

#### Supplier → PurchaseOrder (One-to-Many)
- **Relationship**: A Supplier can receive many PurchaseOrders.
- **Explanation**: Tracks all purchase orders placed with each supplier for vendor relationship management and spend analysis.

#### PurchaseOrder → PurchaseOrderLine (One-to-Many)
- **Relationship**: A PurchaseOrder has many PurchaseOrderLines.
- **Explanation**: Each purchase order contains multiple line items. PurchaseOrderLines specify quantities and prices for each item ordered.

#### InventoryItem → PurchaseOrderLine (One-to-Many)
- **Relationship**: An InventoryItem can appear in many PurchaseOrderLines.
- **Explanation**: The same inventory item can be ordered multiple times across different purchase orders. Enables procurement history and price tracking.

#### Employee → PurchaseOrder (One-to-Many)
- **Relationship**: An Employee can create many PurchaseOrders.
- **Explanation**: Tracks who created and approved each purchase order for accountability and workflow management. Assignees are **not** stored on the PO.

#### Property → InventoryTask (One-to-Many)
- **Relationship**: A Property has many InventoryTasks.
- **Explanation**: Restock and putaway work is property-scoped operational work, separate from procurement.

#### InventoryItem → InventoryTask (One-to-Many)
- **Relationship**: An InventoryItem can have many InventoryTasks over time.
- **Explanation**: At most one **open restock** per item.

#### PurchaseOrder → InventoryTask (One-to-Many, Optional)
- **Relationship**: A received PurchaseOrder can have a putaway InventoryTask (`purchaseOrderId` required when `taskType = putaway`).
- **Explanation**: At most one **open putaway** per received PO.

---

### Payroll Management Relationships

#### Property → Employee (One-to-Many)
- **Relationship**: A Property has many Employees.
- **Explanation**: All employees are scoped to a single property in this phase (no shared multi-property employment).

#### User ↔ Employee (One-to-One, Optional)
- **Relationship**: An Employee may link to a User for login. Casuals/contractors can be paid without a User. `userId` is unique globally — one Staff row per User. Extra UserRoles on other properties are access-only, not paid employment.

#### Employee → Employee (manager, Optional)
- **Relationship**: `managerId` points at another Staff row at the same property. Hours and Time off “own team” = direct reports.

#### Employee → Staff document / Onboarding item / Change request (One-to-Many)
- **Relationship**: HR files, checklist, and self-service edit proposals are scoped to the staff row and property.

#### Property → Payroll settings (One-to-One)
- **Relationship**: Each property has one overtime/export settings row, created when `country` is set at setup and seeded from that country’s jurisdiction pack.

#### Property → Pay item type (One-to-Many)
- **Relationship**: Components (earnings, allowances, deductions) are property-scoped.

#### Employee → This person's pay items (One-to-Many)
- **Relationship**: Assigns or overrides Pay item types per employee.

#### Employee → Hours (One-to-Many)
- **Relationship**: An Employee has many Hours records. Unique `(employeeId, workDate)` at application level.

#### Property → Hours (One-to-Many)
- **Relationship**: All Hours are scoped to a property.

#### User → Hours (Many-to-One, as Approver)
- **Relationship**: A User (supervisor) can approve many Hours records.

#### Shift → Hours (One-to-Many, Optional)
- **Relationship**: End shift or Finalize creates a draft Hours (`source = shift`). Does not overwrite submitted/approved/locked sheets.
- **Explanation**: Attendance Tracker and ad-hoc Shift share the `shifts` table. Template times are expected hours; clock times on Shift feed Hours. Start shift also snapshots expected start and scores punctuality in the property timezone.

#### Property → Department shift / Rotation / Roster day / Shift (One-to-Many)
- **Relationship**: All scheduling is property-scoped.

#### Employee → Department shift (Many-to-One, Optional)
- **Relationship**: Staff inherit the department default template on onboard; department change reassigns the default.

#### Rotation → Segment (One-to-Many)
- **Relationship**: Ordered on and off segments. At least one of each. Durations are minutes, not named shift types.

#### Employee → Staff rotation (One-to-Many, Optional)
- **Relationship**: At most one active row. `anchorAt` is the phase. Staff with none keep the daily department shift.

#### Department shift → Rotation (One-to-Many, Optional)
- **Relationship**: A rotation may point at the duty used while the person is on.

#### Employee → Roster day (One-to-Many)
- **Relationship**: A staff member can be `scheduledEmployeeId` and/or `workingEmployeeId` on a date.

#### Department shift → Roster day / Shift (One-to-Many)
- **Relationship**: Roster days and attendance sessions may point at the template.

#### Rotation → Roster day (One-to-Many, Optional)
- **Relationship**: An occurrence stores `rotationId` plus `startsAt` / `endsAt`. The span may cross calendar dates.

#### Roster day → Shift (One-to-Many, Optional)
- **Relationship**: Start shift attaches `rosterSlotId` on the session. Expected start and end for punctuality are the occurrence's local clock, not the template's daily start, when the slot comes from a rotation.

#### Hours → Staff pay (Many-to-One, Optional)
- **Relationship**: When a payroll is prepared, included Hours point at the Staff pay that paid them.

#### Property → Payroll (One-to-Many)
- **Relationship**: Each property processes its own Payroll. Only one open (`draft`/`calculated`) Payroll per overlapping period.

#### User → Payroll (Many-to-One, as Creator/Calculator/Approver)
- **Relationship**: A User (finance/HR) creates, calculates, and approves runs. They need not be Employees. **Maker ≠ checker**: approver must not be the creator or last calculator.

#### Pay cycle → Payroll (One-to-Many)
- **Relationship**: Each run is created from a Pay cycle (period, cutoff, pay date).

#### Employee → Pay history (One-to-Many)
- **Relationship**: Dated compensation rows. One current row (`effectiveTo` null).

#### Pay history → Staff pay (One-to-Many, Optional)
- **Relationship**: Line snapshots `payHistoryIdUsed`.

#### Property → Pay cycle (One-to-Many)
- **Relationship**: Property has one or more pay calendars; one may be default.

#### Property → Time-off type (One-to-Many)
#### Employee → Time off (One-to-Many)
#### Time-off type → Time off (One-to-Many)
- **Explanation**: Only approved Time off affects calculation (unpaid proration; paid leave as regular hours).

#### Property → Holidays (One-to-One)
#### Holidays → Holiday (One-to-Many)
#### Property → Extra pay rule (One-to-Many)
- **Explanation**: Country pack seeds calendar and extra pay rules; used to classify Hours.

#### Hours → Payroll (Many-to-One, as Lock)
- **Relationship**: `lockedByPayrollId` points at the run that locked the sheet after calculate.

#### Payroll → Staff pay (One-to-Many)
- **Relationship**: One line per employee in the run. Unique `(payrollId, employeeId)`.

#### Employee → Staff pay (One-to-Many)
- **Relationship**: Payroll history across periods.

#### Staff pay → Pay item (One-to-Many)
- **Relationship**: Queryable earnings/deductions; replaces a deductions JSON blob.

#### Staff pay → Payslip (One-to-One)
- **Relationship**: One immutable payslip per line after approve.

#### Payroll → Payment file (One-to-Many)
- **Relationship**: Bank/CSV files generated on process.

---

### Maintenance Management Relationships

#### Property → Asset (One-to-Many)
- **Relationship**: A Property has many Assets.
- **Explanation**: All assets are scoped to a property. Enables property-level asset management and depreciation tracking.

#### Room → Asset (One-to-Many, Optional)
- **Relationship**: A Room can have many Assets.
- **Explanation**: Some assets are room-specific (e.g., TV, mini-fridge). This relationship enables room-level asset tracking and maintenance scheduling.

#### Asset → MaintenanceOrder (One-to-Many)
- **Relationship**: An Asset can have many MaintenanceOrders.
- **Explanation**: Tracks all maintenance work performed on each asset over time. Enables maintenance history and preventive scheduling.

#### Property → MaintenanceOrder (One-to-Many)
- **Relationship**: A Property has many MaintenanceOrders.
- **Explanation**: All maintenance orders are scoped to a property for operational management.

#### Room → MaintenanceOrder (One-to-Many, Optional)
- **Relationship**: A Room can have many MaintenanceOrders.
- **Explanation**: Some maintenance orders are room-specific (e.g., fixing a broken AC unit in room 205). Enables room-level maintenance tracking.

#### Employee → MaintenanceOrder (One-to-Many, as Requester)
- **Relationship**: An Employee can request many MaintenanceOrders.
- **Explanation**: Tracks who requested each maintenance order for communication and workflow management.

#### Supplier → MaintenanceOrder (One-to-Many, Optional)
- **Relationship**: A Supplier can be named on many MaintenanceOrders.
- **Explanation**: Vendor in addition to the staff lead/helpers. The staff lead still owns in-app completion.

#### Property → MaintenanceOrderPart (One-to-Many)
- **Relationship**: A Property has many MaintenanceOrderParts.
- **Explanation**: Parts lines are property-scoped like their parent work orders.

#### MaintenanceOrder → MaintenanceOrderPart (One-to-Many)
- **Relationship**: A MaintenanceOrder has many MaintenanceOrderParts.
- **Explanation**: Purchased/used items are stored as child rows, replaced as a set on create/update. Unbounded — not an array on the order.

#### InventoryItem → MaintenanceOrderPart (One-to-Many, Optional)
- **Relationship**: An InventoryItem can appear on many MaintenanceOrderParts.
- **Explanation**: Optional — one-off purchases use `name` without `inventoryItemId`.

---

### Financial Management Relationships

#### Property → ChartOfAccounts (One-to-Many)
- **Relationship**: A Property has many ChartOfAccounts entries.
- **Explanation**: Each property maintains its own chart of accounts. Enables property-specific accounting structures while supporting standardized templates.

#### ChartOfAccounts → ChartOfAccounts (Self-Referential, One-to-Many)
- **Relationship**: A ChartOfAccounts entry can have many child accounts (hierarchical structure).
- **Explanation**: Enables hierarchical account structures (e.g., "Revenue" → "Room Revenue" → "Standard Room Revenue"). Parent accounts aggregate child account balances.

#### Property → JournalEntry (One-to-Many)
- **Relationship**: A Property has many JournalEntries.
- **Explanation**: All journal entries are scoped to a property for property-level financial reporting.

#### JournalEntry → JournalEntryLine (One-to-Many)
- **Relationship**: A JournalEntry has many JournalEntryLines.
- **Explanation**: Implements double-entry bookkeeping. Each journal entry contains multiple lines (debits and credits) that must balance.

#### ChartOfAccounts → JournalEntryLine (One-to-Many)
- **Relationship**: A ChartOfAccounts entry can appear in many JournalEntryLines.
- **Explanation**: Each journal entry line posts to a specific GL account. Enables account-level transaction tracking and balance calculation.

#### JournalEntry → Reservation (Many-to-One, Optional)
- **Relationship**: A JournalEntry can reference a Reservation (via referenceType and referenceId).
- **Explanation**: When room revenue is posted to the GL, the journal entry links to the source reservation for traceability and reconciliation.

#### JournalEntry → RestaurantOrder (Many-to-One, Optional)
- **Relationship**: A JournalEntry can reference a RestaurantOrder (via referenceType and referenceId).
- **Explanation**: When Restaurant/Beverages revenue is posted to the GL, the journal entry links to the source order for traceability.

#### JournalEntry → Payroll (Many-to-One, Optional)
- **Relationship**: A JournalEntry can reference a Payroll (via referenceType and referenceId).
- **Explanation**: When payroll expenses are posted to the GL, the journal entry links to the source Payroll (`referenceType = Payroll`) for traceability.

#### JournalEntry → Expense (Many-to-One, Optional)
- **Relationship**: A JournalEntry can reference an Expense (via referenceType and referenceId).
- **Explanation**: When expenses are posted to the GL, the journal entry links to the source expense for traceability.

#### Property → Expense (One-to-Many)
- **Relationship**: A Property has many Expenses.
- **Explanation**: All expenses are scoped to a property for property-level expense tracking and reporting.

#### ChartOfAccounts → Expense (One-to-Many)
- **Relationship**: A ChartOfAccounts entry can be mapped to many Expenses.
- **Explanation**: Each expense is mapped to a GL account for proper categorization and reporting.

#### Employee → Expense (One-to-Many, as Submitter/Approver)
- **Relationship**: Manual expense workflow (later) may use Staff. This ship records the **User** who marked paid or used Record expense (`submittedBy` / `paidBy`), matching `payments.createdBy`.

#### Property → BillAccount (One-to-Many)
- **Relationship**: A Property has many BillAccounts.
- **Explanation**: Each standing obligation (meter, subscription, levy) is property-scoped.

#### BillAccount → BillPeriod (One-to-Many)
- **Relationship**: A BillAccount has many BillPeriods.
- **Explanation**: One row per cadence cycle. Cron opens the current period; staff capture and pay.

#### BillPeriod → BillDocument (One-to-Many)
- **Relationship**: A BillPeriod has many BillDocuments (bill and/or receipt).
- **Explanation**: Convex `_storage`. Bill kind required before mark-paid.

#### BillPeriod → Expense (One-to-One, Optional)
- **Relationship**: A paid BillPeriod points at one Expense (`expenseId`); Expense `sourceType`/`sourceId` point back.
- **Explanation**: Funnel on mark-paid. Hard duplicate key.

#### Payroll → Expense (One-to-One, Optional)
- **Relationship**: A paid Payroll points at one Expense (`expenseId`).
- **Explanation**: Funnel on mark-as-paid. Amount is `totalNetPay`.

#### MaintenanceOrder → Expense (One-to-One, Optional)
- **Relationship**: A completed MaintenanceOrder with cost points at one Expense (`expenseId`).
- **Explanation**: Posted on first complete when resolved cost > 0.

#### PurchaseOrder → Expense (One-to-One, Optional)
- **Relationship**: A paid PurchaseOrder points at one Expense (`expenseId`).
- **Explanation**: Posted on Mark as paid, not on receive.

#### Supplier → BillAccount (One-to-Many, Optional)
- **Relationship**: A Supplier can be named on many BillAccounts.
- **Explanation**: Optional; provider may be a free-text name only.

#### Property → Payment (One-to-Many)
- **Relationship**: A Property has many Payments.
- **Explanation**: All payments are scoped to a property for property-level cash flow tracking.

#### Payment → Reservation (Many-to-One, Optional)
- **Relationship**: A Payment can reference a Reservation (via referenceType and referenceId).
- **Explanation**: Tracks payments received for room bookings. Enables payment reconciliation and accounts receivable management.

#### Payment → RestaurantOrder (Many-to-One, Optional)
- **Relationship**: A Payment can reference a RestaurantOrder (via referenceType and referenceId).
- **Explanation**: Tracks payments received for Restaurant or Beverages orders. Enables payment reconciliation.

#### Payment → Expense (Many-to-One, Optional)
- **Relationship**: A Payment can share a source with an Expense (`referenceType` + `referenceId` = Expense `sourceType` + `sourceId`). This ship does not set `referenceType = Expense`.
- **Explanation**: One completed Payment per cash source. Enables cash flow tracking without a second Payment→Expense FK.

#### Payment → Payroll (Many-to-One, Optional)
- **Relationship**: A Payment can reference a Payroll (`referenceType = Payroll`).
- **Explanation**: Written on payroll mark-as-paid together with the Expense (`totalNetPay`).

#### Payment → BillPeriod (Many-to-One, Optional)
- **Relationship**: A Payment can reference a BillPeriod (`referenceType = PropertyBill`).
- **Explanation**: Written on mark-paid together with the Expense. Full amount only this ship.

#### Payment → MaintenanceOrder (Many-to-One, Optional)
- **Relationship**: A Payment can reference a MaintenanceOrder (`referenceType = MaintenanceOrder`).
- **Explanation**: Written when a work order is first completed with cost > 0.

#### Payment → PurchaseOrder (Many-to-One, Optional)
- **Relationship**: A Payment can reference a PurchaseOrder (`referenceType = PurchaseOrder`).
- **Explanation**: Written on PO Mark as paid. Receive does not post cash.

---

### Document Management Relationships

#### Property → Document (One-to-Many)
- **Relationship**: A Property has many Documents.
- **Explanation**: All documents are scoped to a property for property-level document management and compliance. Enables tenant isolation for document storage.

#### Document → Expense (Many-to-One, Optional but Recommended)
- **Relationship**: A Document can reference an Expense (via referenceType and referenceId).
- **Explanation**: Links invoices, receipts, and other payment evidence to expenses for the future DMS. **This ship:** billed rows use `billDocuments` on the period, not DMS `Document`.

#### BillPeriod → BillDocument (see Financial relationships)
- Period bill and receipt files live on `billDocuments`, not `referenceType = UtilityBill`.

#### Document → PurchaseOrder (Many-to-One, Optional but Recommended)
- **Relationship**: A Document can reference a PurchaseOrder (via referenceType and referenceId).
- **Explanation**: Links supplier invoices, delivery notes, and payment receipts to purchase orders. **Document Requirement**: All purchase orders should have supplier invoices, delivery notes/receipts, and payment confirmations attached. An order can have multiple documents (e.g., PO document, supplier invoice, delivery receipt, payment confirmation). Enables complete procurement audit trail and three-way matching (PO, invoice, receipt) for compliance and cost verification.

#### Document → Payment (Many-to-One, Optional)
- **Relationship**: A Document can reference a Payment (via referenceType and referenceId).
- **Explanation**: Links payment receipts, bank statements, and transaction confirmations to payment records. Enables payment verification and reconciliation with bank statements.

#### Document → MaintenanceOrder (Many-to-One, Optional but Recommended)
- **Relationship**: A Document can reference a MaintenanceOrder (via referenceType and referenceId).
- **Explanation**: Links maintenance invoices, work completion certificates, and warranty documents to maintenance orders. **Document Requirement**: Maintenance orders with vendor services should include vendor invoices and payment receipts. Work completion certificates and warranty documents should be attached for completed maintenance work. Enables cost verification and warranty tracking for audit compliance.

#### Document → Payroll / Payslip / Payment file (Many-to-One, Optional)
- **Relationship**: A Document can reference a Payroll, Payslip, or Payment file (via referenceType and referenceId).
- **Explanation**: Payslip PDFs, bank export files, and payment confirmations attach to the run or the generated artifact. Required when a run is marked paid.

#### Employee → Document (One-to-Many, as Uploader)
- **Relationship**: An Employee can upload many Documents.
- **Explanation**: Tracks who uploaded each document for accountability and audit purposes. Enables document ownership and access control.

#### Employee → Document (One-to-Many, as Verifier)
- **Relationship**: An Employee can verify many Documents.
- **Explanation**: Tracks who verified/reviewed each document. Enables document verification workflows and quality control for financial records.

---

### Reporting & Analytics Relationships

#### Property → Report (One-to-Many)
- **Relationship**: A Property has many Reports.
- **Explanation**: Each property can have multiple saved report configurations. Reports are property-specific for data isolation. All metrics are calculated from property-scoped entities (Reservation, RestaurantOrder, beverage `orders`, Employee, InventoryItem, etc.).

#### Report → ReportSnapshot (One-to-Many)
- **Relationship**: A Report can have many ReportSnapshots.
- **Explanation**: Stores historical snapshots of report data with calculated metrics. Enables trend analysis and performance comparison over time. Each snapshot captures metrics for a specific period (daily, monthly, yearly).

#### Employee → Report (One-to-Many, as Creator)
- **Relationship**: An Employee can create many Reports.
- **Explanation**: Tracks who created each report configuration for access control and audit purposes. Report access is controlled by Role permissions, enabling different personas to view different metric categories.

#### Report → Reservation (Many-to-One, via Data Aggregation)
- **Relationship**: Reports aggregate data from Reservation entities.
- **Explanation**: Operational performance metrics (RevPAR, Occupancy Rate, ADR) are calculated from earned overnight nights of checked-in and checked-out stays, through today. Confirmed future nights are on the books. Early checkout uses the shortened stay. Short stays are not sold nights.

#### Report → RestaurantOrder (Many-to-One, via Data Aggregation)
- **Relationship**: Reports aggregate data from RestaurantOrder and beverage `orders` entities.
- **Explanation**: Restaurant metrics (Average Check, RevPASH, Food Cost %) are calculated from RestaurantOrder and RestaurantOrderLine; Beverages pour cost from bar stock logs / beverage orders. Reports link to InventoryTransaction for COGS.

#### Report → JournalEntry (Many-to-One, via Data Aggregation)
- **Relationship**: Reports aggregate data from JournalEntry entities.
- **Explanation**: Profitability and liquidity metrics (GOPPAR, EBITDA Margin, Net Profit Margin, Current Ratio, etc.) are calculated from JournalEntry and JournalEntryLine records. Reports aggregate by ChartOfAccounts to calculate revenue, expenses, assets, and liabilities.

#### Report → Payroll (Many-to-One, via Data Aggregation)
- **Relationship**: Reports aggregate data from Payroll entities.
- **Explanation**: Labor cost metrics are calculated from Payroll.totalGrossPay aggregated by period. Reports can filter by Employee.department for department-specific labor cost analysis.

#### Report → InventoryTransaction (Many-to-One, via Data Aggregation)
- **Relationship**: Reports aggregate data from InventoryTransaction entities.
- **Explanation**: Cost efficiency metrics (Food Cost %, Pour Cost %, Inventory Turnover, Prime Cost) are calculated from InventoryTransaction records. Reports aggregate by transactionType ('usage' for COGS) and referenceType to track inventory consumption.

#### Report → Asset (Many-to-One, via Data Aggregation)
- **Relationship**: Reports aggregate data from Asset entities.
- **Explanation**: ROA and asset-related metrics are calculated from Asset.currentValue (depreciated value). Reports aggregate total assets for profitability and solvency calculations.

#### Report → ChartOfAccounts (Many-to-One, via Data Aggregation)
- **Relationship**: Reports aggregate data from ChartOfAccounts via JournalEntryLine.
- **Explanation**: Financial metrics (liquidity ratios, solvency ratios) are calculated from ChartOfAccounts balances derived from JournalEntryLine records. Reports use account hierarchies to aggregate parent account balances.

---

### Integration & System Relationships

#### Property → Integration (One-to-Many)
- **Relationship**: A Property has many Integrations.
- **Explanation**: Each property can have multiple external system integrations (PMS, POS, accounting, etc.). Integrations are property-specific to support different systems per property.

#### Property → AuditLog (One-to-Many)
- **Relationship**: A Property has many AuditLogs.
- **Explanation**: All audit logs are scoped to a property for property-level security and compliance monitoring.

#### User → AuditLog (One-to-Many)
- **Relationship**: A User can generate many AuditLogs.
- **Explanation**: Tracks all actions performed by each user for security monitoring, compliance auditing, and accountability.

---

## Entity Relationship Summary

### Cardinality Overview

**One-to-Many Relationships:**
- Property → Room, RoomType, Guest, Reservation, HousekeepingTask, TaskTemplate, TaskSlaDefault, TaskAssignment, RestaurantMenuItem, RestaurantTable, RestaurantOrder, InventoryItem, InventoryTask, Supplier, PurchaseOrder, Employee, Department shift, Rotation, Roster day, Shift, Hours, Pay item type, Pay cycle, Time-off type, Extra pay rule, Payroll, Asset, MaintenanceOrder, MaintenanceOrderPart, Expense, BillAccount, BillPeriod, BillDocument, Payment, ChartOfAccounts, JournalEntry, Report, Document, Integration, AuditLog, Notification, Payroll settings (1:1), Holidays (1:1)
- User → NotificationCursor (one per managed property)
- RoomType → Room, RatePlan, TaskTemplate (optional)
- Room → Reservation, HousekeepingTask, Asset, MaintenanceOrder
- Guest → Reservation
- Employee → TaskAssignment, RestaurantOrder, Hours, PurchaseOrder, MaintenanceOrder (as requester), Expense, Document, This person's pay items, Pay history, Time off, Staff pay, Roster day, Shift
- User → Hours (as approver), Time off (as approver), Payroll (as creator/calculator/approver), TaskAssignment (as assigner)
- Pay cycle → Payroll, Employee, Pay history
- Time-off type → Time off
- Holidays → Holiday
- RestaurantMenuItem → Recipe, RestaurantOrderLine
- Recipe → RecipeLine
- InventoryItem → RecipeLine, InventoryTransaction, PurchaseOrderLine, InventoryTask, MaintenanceOrderPart (optional)
- Supplier → InventoryItem, PurchaseOrder, MaintenanceOrder (optional vendor)
- MaintenanceOrder → MaintenanceOrderPart
- PurchaseOrder → PurchaseOrderLine, InventoryTask (putaway)
- RestaurantOrder → RestaurantOrderLine
- Payroll → Staff pay, Payment file
- Staff pay → Pay item, Payslip (1:1)
- Pay item type → This person's pay items, Pay item
- Asset → MaintenanceOrder
- HousekeepingTask / MaintenanceOrder / InventoryTask → TaskAssignment
- ChartOfAccounts → ChartOfAccounts (self-referential), JournalEntryLine, Expense
- BillAccount → BillPeriod
- BillPeriod → BillDocument, Expense (optional 1:1 after pay)
- JournalEntry → JournalEntryLine
- Report → ReportSnapshot

**Many-to-Many Relationships (via Junction Tables):**
- Property ↔ User (via UserRole)
- User ↔ Role (via UserRole)

**Onboarding:**
- PendingInvite → Role, Property, inviting User; accept → UserRole

**One-to-One Relationships:**
- User ↔ Employee (optional; employee can exist without a user)
- Property ↔ Payroll settings
- Property ↔ Holidays
- RestaurantMenuItem ↔ Recipe (optional)

**Optional Relationships:**
- RestaurantTable → RestaurantOrder (current active order)
- Reservation → RestaurantOrder (room service)
- Room → Asset (room-specific assets)
- Room → MaintenanceOrder (room-specific maintenance)
- InventoryItem → MaintenanceOrderPart (stocked parts; custom purchases omit `inventoryItemId`)
- InventoryTransaction → Various entities (via referenceType/referenceId)
- JournalEntry → Various entities (via referenceType/referenceId)
- Payment → Various entities (via referenceType/referenceId)
- Document → Expense, PurchaseOrder, Payment, MaintenanceOrder, Payroll, Payslip, Payment file (via referenceType/referenceId)
- BillPeriod → Payment (`referenceType = PropertyBill`)
- Shift → Hours (draft created on End shift or Finalize)
- Department shift → Employee (assigned default), Roster day, Shift, Rotation (optional duty)
- Rotation → Segment, Staff rotation, Roster day
- Roster day → Shift (optional; Cover changes workingEmployeeId only)
- Hours → Staff pay (when included in a run)
- Hours → Payroll (lock after calculate)
- Pay history → Staff pay (`payHistoryIdUsed`)

### Key Design Patterns

1. **Multi-Property Support**: All major entities are scoped to Property, enabling tenant isolation and multi-property operations.

2. **Audit Trail**: AuditLog tracks all user actions, and InventoryTransaction/JournalEntry provide financial audit trails.

3. **Flexible Reference System**: JournalEntry, InventoryTransaction, Payment, and Document use referenceType/referenceId for polymorphic relationships, enabling flexible linking to various source entities.

4. **Hierarchical Structures**: ChartOfAccounts uses self-referential relationships for account hierarchies.

5. **Workflow Management**: Approval workflows are embedded in entities (Expense, PurchaseOrder, Payroll, Hours, Time off). Payroll enforces maker ≠ checker. Hours records lock after calculate. Operational work uses `taskAssignments` (lead + helpers) on HousekeepingTask, MaintenanceOrder, and InventoryTask.

6. **Cost Tracking**: Recipe costing, inventory costing, and asset depreciation are supported through relationships between InventoryItem, Recipe, RecipeLine, and Asset.

7. **Revenue Recognition**: Reservation, RestaurantOrder, and beverage Order entities link to JournalEntry for automatic revenue posting to GL.

8. **Labor Cost Tracking**: Employee, Pay history, Hours, Time off, extra pay rules, Pay item type, Payroll, Staff pay, and Pay item enable labor cost analysis. Only approved / payment-files-ready / paid Payrolls feed Labor Cost %. Task duration does not post Hours.

9. **Document Management**: Document entity provides centralized storage for payment evidence (invoices, receipts, payslips, bank exports) linked to Expense, PurchaseOrder, Payment, MaintenanceOrder, Payroll, Payslip, and Payment file. Billing this ship stores bill/receipt files on `billDocuments` (period-scoped `_storage`).

10. **Comprehensive Reporting & Analytics**: Report and ReportSnapshot entities enable calculation of all four metric categories (Operational Performance, Profitability, Cost & Efficiency, Liquidity & Solvency) from entity data. Reports aggregate data from Reservation, RestaurantOrder, beverage `orders`, JournalEntry, Payroll, InventoryTransaction, Asset, and ChartOfAccounts entities. Persona-based access control ensures appropriate metric visibility (daily, monthly, yearly) for different user roles. All metrics are derived from transactional data, ensuring accuracy and real-time availability. G3 uses completed housekeeping + maintenance + inventory tasks with `completedAt <= dueAt`.

11. **Task Assignment**: Shared `taskAssignments` / `taskTemplates` / `taskSlaDefaults`. No generic Task table. A vacant room is ready to sell only after its housekeeping inspection is passed. A receptionist request (`source: front_desk`) is an unassigned housekeeping task. An inspection stores `followsTaskId` for the clean it judges.

12. **Organizational billing**: BillAccount (cadence) → BillPeriod (cycle) → Payment + Expense on mark-paid. Payroll, maintenance complete-with-cost, PO mark-paid, and Record expense use the same `postCashOutflow` helper. No `UtilityBill` table. Duplicate check before billed expense insert. Journals from billing are later.

13. **In-app notifications**: `notifications` is a shared property feed. `notificationCursors` stores each management user's last open. The header bell reads `listForCurrentUser` and clears the dot with `markSeen`. Writers call `recordNotification` in the same mutation as the event.

---

## Notes for Implementation

1. **Indexing Strategy**: Create indexes on foreign keys, date fields, and frequently queried fields (status, propertyId, etc.) for performance optimization.

2. **Soft Deletes**: Terminate Employee (`employmentStatus = terminated`). Never hard-delete staff.

3. **Data Encryption**: Sensitive fields (`accountNumber`, tax IDs, API keys) should be encrypted at rest. Do not store a single opaque `bankAccount` string — use structured bank fields.

4. **Cascading Rules**: Define appropriate cascade rules for deletions (e.g., deleting a Property should cascade to related entities, but deleting a Guest should not delete Reservations).

5. **Concurrency Control**: Implement optimistic locking (version fields) for entities frequently updated concurrently (InventoryItem, Room status, etc.).

6. **Data Retention**: Define retention policies for AuditLog, ReportSnapshot, and Document entities to manage storage costs while maintaining compliance requirements.

7. **Document Storage**: Implement secure document storage (e.g., S3, Azure Blob) with encryption at rest. Consider document versioning, access control, and automated OCR processing for invoice/receipt data extraction. Implement document lifecycle management (archive, delete) based on retention policies.

8. **Multi-Currency Support**: For Phase 2, add currency fields and exchange rate tracking to financial entities.

9. **Time Zone Handling**: Store all timestamps in UTC and convert to property timezone for display.

10. **Payroll uniqueness**: Enforce at application level (Convex indexes are not unique): `(propertyId, employeeNumber)`, `(employeeId, workDate)` on Hours, `(payrollId, employeeId)` on Staff pay, no overlapping open Pay history intervals, one open Payroll per property + overlapping period. Maker ≠ checker on approve. Locked Hours reject edits.

11. **Payroll implementation**: Follow `ai/payroll-implementation.md` for lifecycle, GL template, shift→Hours, and `staffs` migration.

12. **Billing uniqueness**: One `billPeriods` row per `(accountId, periodStart)`. One Expense per cash source (`expenseId` on the source / `sourceType`+`sourceId`). Mark-paid is a single mutation (Payment + Expense + source patch) via `postCashOutflow`.

