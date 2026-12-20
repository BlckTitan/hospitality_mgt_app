# TypeScript Interfaces - Hospitality Management Suite

This document defines TypeScript interfaces for all entities in the Hospitality Management Suite based on the ERD and PRD.

## Core Platform Interfaces

### Property
```typescript
interface Property {
  propertyId: string;
  name: string;
  address: string;
  contactNumber: string;
  email: string;
  timezone: string;
  country: string; // ISO 3166-1 alpha-2; selects payroll jurisdiction pack
  currency: string;
  taxId: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### User
```typescript
interface User {
  userId: string;
  externalId?: string;
  email: string;
  name: string;
  phone?: string;
  isActive: boolean;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
```

### Role
```typescript
interface Role {
  roleId: string;
  name: string;
  description?: string;
  permissions: Record<string, boolean>;
  isSystemRole: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### UserRole
```typescript
interface UserRole {
  userRoleId: string;
  userId: string;
  roleId: string;
  propertyId: string;
  assignedAt: Date;
  assignedBy: string; // User ID of the actor who created the assignment (server-set)
}
```

### PendingInvite
```typescript
interface PendingInvite {
  pendingInviteId: string;
  email: string;
  roleId: string;
  propertyId: string;
  invitedBy: string;
  clerkInvitationId?: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  createdAt: Date;
  expiresAt: Date;
  lastReminderSentAt?: Date;
}
```

### Notification
Shared property feed. One row per event, not one row per person. Management logins read the same list.

```typescript
type NotificationKind =
  | 'staff_onboarded'
  | 'purchase_order_raised'
  | 'maintenance_order_raised'
  | 'stock_request'
  | 'low_stock'
  | 'store_count_posted'
  | 'housekeeping_task'
  | 'payment_due';

interface Notification {
  notificationId: string;
  propertyId: string;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string;
  createdAt: Date;
}
```

### NotificationCursor
Last time this user opened the header bell for a property. The red dot is on when any notification at that property is newer than `seenAt`.

```typescript
interface NotificationCursor {
  notificationCursorId: string;
  userId: string;
  propertyId: string;
  seenAt: Date;
}
```

---

## Room Management Interfaces

### RoomType
```typescript
interface RoomType {
  roomTypeId: string;
  propertyId: string;
  name: string;
  description?: string;
  maxOccupancy: number;
  baseRate: number;
  amenities: string[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### Room
```typescript
interface Room {
  roomId: string;
  propertyId: string;
  roomTypeId: string;
  roomNumber: string;
  floor: number;
  status: 'available' | 'occupied' | 'out-of-order' | 'maintenance';
  /** Set when a vacant-room inspection is passed, or when an occupied clean is completed. */
  lastCleanedAt?: Date;
  notes?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### Guest
```typescript
interface Guest {
  guestId: string;
  propertyId: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  address?: string;
  occupation?: string;
  /** Nigerian state, same list as staff state of origin. */
  stateOfOrigin?: string;
  /** Set only when spouse biodata was included. The checkbox itself is not stored. */
  spouse?: {
    firstName: string;
    lastName: string;
    phone?: string;
    occupation?: string;
  };
  dateOfBirth?: Date;
  loyaltyNumber?: string;
  preferences?: Record<string, any>;
  imageUrl?: string;
  /** Denormalized firstName + lastName for search_guests */
  searchName?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### Reservation
```typescript
interface Reservation {
  reservationId: string;
  propertyId: string;
  roomId: string;
  guestId: string;
  confirmationNumber: string;
  checkInDate: Date;
  checkOutDate: Date;
  numberOfGuests: number;
  rate: number;
  totalAmount: number;
  /** Booking deposit. A deposit also writes a payment with includedInDeposit true. Check-in and checkout cash are separate payments. */
  depositAmount: number;
  status: 'pending' | 'confirmed' | 'checked-in' | 'checked-out' | 'cancelled';
  source: 'direct' | 'ota' | 'walk-in' | 'phone' | 'other';
  specialRequests?: string;
  /** Missing means overnight. */
  stayKind?: 'overnight' | 'short';
  /** Short stay only. End is checkInDate plus this many hours. */
  durationHours?: number;
  /** Uncertain overnight length. Surfaces the guest on the retainer list early. */
  mayExtend?: boolean;
  retainerFollowUp?: 'not-contacted' | 'contacted' | 'extending' | 'departing';
  retainerFollowedUpAt?: Date;
  retainerFollowedUpByUserId?: string;
  retainerNote?: string;
  /** Signed-in receptionist (User) who created the booking; set on create */
  bookedByUserId?: string;
  createdAt: Date;
  updatedAt: Date;
  checkedInAt?: Date;
  checkedOutAt?: Date;
}
```

### RatePlan
```typescript
interface RatePlan {
  ratePlanId: string;
  propertyId: string;
  roomTypeId: string;
  name: string;
  description?: string;
  baseRate: number;
  discountPercent?: number;
  validFrom: Date;
  validTo: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### HousekeepingTask
```typescript
interface HousekeepingTask {
  taskId: string;
  propertyId: string;
  roomId: string;
  taskType: 'checkout' | 'stayover' | 'deep-clean' | 'inspection';
  status: 'pending' | 'in-progress' | 'completed' | 'skipped' | 'failed';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  source: 'manual' | 'front_desk' | 'reservation_checkout' | 'reservation_stayover' | 'maintenance';
  /** Clean this inspection is judging. */
  followsTaskId?: string;
  reservationId?: string;
  templateId?: string;
  createdBy?: string;
  dueAt: Date;
  scheduledAt?: Date;
  startedAt?: Date;
  completedAt?: Date;
  estimatedDuration?: number; // minutes; productivity-only
  actualDuration?: number;
  notes?: string;
  checklist?: ChecklistItem[];
  createdAt: Date;
  updatedAt: Date;
}

interface ChecklistItem {
  id: string;
  label: string;
  isComplete: boolean;
}

interface TaskTemplate {
  taskTemplateId: string;
  propertyId: string;
  module: 'housekeeping' | 'maintenance' | 'inventory';
  typeKey: string;
  roomTypeId?: string;
  steps: { id: string; label: string }[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface TaskSlaDefault {
  taskSlaDefaultId: string;
  propertyId: string;
  module: 'housekeeping' | 'maintenance' | 'inventory';
  typeKey: string;
  dueMinutes: number;
  createdAt: Date;
  updatedAt: Date;
}

interface TaskAssignment {
  taskAssignmentId: string;
  propertyId: string;
  housekeepingTaskId?: string;
  maintenanceOrderId?: string;
  inventoryTaskId?: string;
  staffId: string;
  role: 'lead' | 'helper';
  assignedAt: Date;
  assignedBy: string;
  createdAt: Date;
}
```

---

## Restaurant Management Interfaces

*(Live — independent of Beverages. Spec: `ai/Restaurant management system design PRD.md`. Aligned with `convex/schema.ts`.)*

### RestaurantMenuItem
```typescript
interface RestaurantMenuItem {
  menuItemId: string;
  propertyId: string;
  name: string;
  description?: string;
  category: string;
  subcategory?: string;
  station: 'kitchen' | 'grill' | 'other'; // kitchen + grill share Restaurant
  price: number;
  cost?: number;
  isAvailable: boolean;
  imageUrl?: string; // required when creating or updating a menu item
  preparationTime?: number; // minutes
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### Recipe
```typescript
interface Recipe {
  recipeId: string;
  propertyId: string;
  menuItemId: string; // restaurantMenuItems
  name: string;
  servings: number;
  instructions?: string;
  totalCost?: number;
  lastCalculatedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
```

### RecipeLine
```typescript
interface RecipeLine {
  recipeLineId: string;
  recipeId: string;
  inventoryItemId?: string; // legacy hotel storeroom
  restaurantInventoryItemId?: string;
  quantity: number;
  unit: string;
  wastePercent?: number;
  createdAt: Date;
  updatedAt: Date;
}
```

### RestaurantInventoryItem
```typescript
interface RestaurantInventoryItem {
  restaurantInventoryItemId: string;
  propertyId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  currentQuantity: number;
  reorderPoint?: number;
  unitCost?: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### RestaurantInventoryTransaction
```typescript
interface RestaurantInventoryTransaction {
  transactionId: string;
  propertyId: string;
  restaurantInventoryItemId: string;
  transactionType: 'receive' | 'usage' | 'adjustment' | 'waste';
  quantity: number;
  unitCost?: number;
  referenceType?: string;
  referenceId?: string;
  reason?: string;
  performedByUserId?: string;
  transactionDate: Date;
  createdAt: Date;
}
```

### RestaurantTable
```typescript
interface RestaurantTable {
  tableId: string;
  propertyId: string;
  tableNumber: string;
  capacity: number;
  section?: string;
  status: 'available' | 'occupied' | 'reserved' | 'out-of-service';
  currentOrderId?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### RestaurantOrder
```typescript
interface RestaurantOrder {
  orderId: string;
  propertyId: string;
  tableId?: string;
  reservationId?: string;
  orderType: 'dine_in' | 'takeout' | 'room_service';
  status: 'open' | 'open_tab' | 'settled' | 'voided';
  serverUserId: string;
  shiftId?: string;
  employeeId?: string;
  guestLabel?: string;
  subtotal: number;
  taxAmount: number;
  discountAmount?: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  openedAt: Date;
  openedAtDateKey: string;
  settledAt?: Date;
  completedAt?: Date;
  checkSuffix?: string;
  inventoryDeductedAt?: Date;
}
```

### RestaurantOrderLine
```typescript
interface RestaurantOrderLine {
  orderLineId: string;
  propertyId: string;
  orderId: string;
  menuItemId: string;
  nameSnapshot: string;
  unitPriceSnapshot: number;
  quantity: number;
  lineTotal: number;
  specialInstructions?: string;
  lineStatus: 'active' | 'voided';
  prepStatus: 'pending' | 'preparing' | 'ready' | 'served' | 'cancelled';
  station: 'kitchen' | 'grill' | 'other';
  createdAt: Date;
  updatedAt: Date;
}
```

---

## Inventory Management Interfaces

### InventoryItem
```typescript
interface InventoryItem {
  inventoryItemId: string;
  propertyId: string;
  supplierId?: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  currentQuantity: number;
  reorderPoint: number;
  reorderQuantity: number;
  unitCost: number;
  lastCostUpdate?: Date;
  location?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### InventoryTransaction
```typescript
interface InventoryTransaction {
  transactionId: string;
  inventoryItemId: string;
  transactionType: 'purchase' | 'usage' | 'adjustment' | 'waste' | 'transfer';
  quantity: number;
  unitCost: number;
  totalCost: number;
  referenceType?: string;
  referenceId?: string;
  reason?: string;
  performedBy?: string; // Employee ID
  transactionDate: Date;
  createdAt: Date;
}
```

### Supplier
```typescript
interface Supplier {
  supplierId: string;
  propertyId: string;
  name: string;
  contactPerson?: string;
  email?: string;
  phone?: string;
  address?: string;
  paymentTerms?: string;
  taxId?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### PurchaseOrder
```typescript
interface PurchaseOrder {
  purchaseOrderId: string;
  propertyId: string;
  supplierId: string;
  orderNumber: string;
  orderDate: Date;
  expectedDeliveryDate?: Date;
  status: 'draft' | 'sent' | 'confirmed' | 'received' | 'cancelled';
  subtotal: number;
  taxAmount: number;
  shippingAmount: number;
  totalAmount: number;
  createdBy: string; // Employee ID
  approvedBy?: string;
  approvedAt?: Date;
  receivedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
```

### PurchaseOrderLine
```typescript
interface PurchaseOrderLine {
  purchaseOrderLineId: string;
  purchaseOrderId: string;
  inventoryItemId: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  receivedQuantity?: number;
  createdAt: Date;
  updatedAt: Date;
}
```

### InventoryTask
```typescript
interface InventoryTask {
  inventoryTaskId: string;
  propertyId: string;
  taskType: 'restock' | 'putaway';
  inventoryItemId: string;
  suggestedQuantity?: number;
  source: 'reorder_point' | 'purchase_order_received' | 'manual';
  purchaseOrderId?: string;
  templateId?: string;
  createdBy?: string;
  status: 'pending' | 'in-progress' | 'completed' | 'cancelled';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  dueAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  notes?: string;
  checklist?: ChecklistItem[];
  createdAt: Date;
  updatedAt: Date;
}
```

---

## Payroll Management Interfaces

See `ai/payroll-implementation.md` for lifecycle and uniqueness rules.
People table is Convex `staffs`. `employeeId` in these interfaces is `Id<"staffs">`.

### Employee
```typescript
type PayType = 'hourly' | 'salary' | 'mixed';
type PayFrequency = 'weekly' | 'bi-weekly' | 'monthly';
type Department =
  | 'front-office'
  | 'housekeeping'
  | 'beverages'
  | 'restaurant'
  | 'maintenance'
  | 'finance'
  | 'admin'
  | 'other';

interface Employee {
  employeeId: string;
  propertyId: string;
  userId?: string; // optional; casuals/contractors need no login
  employeeNumber: string; // unique per property
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  dateOfBirth?: Date;
  address?: string;
  stateOfOrigin?: string;
  LGA?: string;
  hireDate: Date;
  terminationDate?: Date;
  employmentStatus: 'active' | 'terminated' | 'on-leave';
  department: Department;
  shiftTemplateId?: string; // default Department shift; inherited on onboard
  position: string;
  payType: PayType; // denormalized from current Pay history (PayHistory)
  baseSalary?: number;
  hourlyRate?: number;
  payCycleId?: string;
  paymentMethod: 'bank' | 'cash' | 'mobile_money' | 'check';
  taxId?: string; // required when the property country pack has statutory deductions
  bankName?: string;
  accountName?: string;
  accountNumber?: string; // encrypted
  routingCode?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### Payroll settings
UI: **Payroll settings**. Schema table: `payrollSettings`. Interface: `PayrollSettings`.
```typescript
interface PayrollSettings {
  payrollSettingsId: string;
  propertyId: string;
  country: string;
  jurisdictionPack: string; // e.g. NG, US, generic
  regularHoursLimitDaily?: number;
  regularHoursLimitWeekly?: number;
  overtimeMultiplier: number; // fallback daily OT if no extra pay rule
  defaultPayCycleId?: string;
  bankExportFormat: 'generic_csv';
  createdAt: Date;
  updatedAt: Date;
}
```

### Pay item type
UI: **Pay item type**. Schema table: `payItemTypes`. Interface: `PayItemType`.
```typescript
interface PayItemType {
  payItemTypeId: string;
  propertyId: string;
  code: string;
  name: string;
  kind: 'earning' | 'allowance' | 'deduction';
  source: 'statutory' | 'custom';
  calculation: 'flat' | 'percent_of_gross' | 'pack_formula';
  formulaKey?: string;
  params?: Record<string, unknown>;
  defaultAmount?: number;
  defaultRate?: number;
  glAccountId?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### This person's pay items
UI: **This person’s pay items**. Schema table: `staffPayItems`. Interface: `StaffPayItem`.
```typescript
interface StaffPayItem {
  staffPayItemId: string;
  employeeId: string;
  payItemTypeId: string;
  amount?: number;
  rate?: number;
  isEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### Pay history
UI: **Pay rate** / **Pay history**. Schema table: `payHistory`. Interface: `PayHistory`.
```typescript
interface PayHistory {
  payHistoryId: string;
  employeeId: string;
  payType: PayType;
  baseSalary?: number;
  hourlyRate?: number;
  payCycleId?: string;
  effectiveFrom: Date;
  effectiveTo?: Date;
  changedBy: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### Pay cycle
UI: **Pay cycle**. Schema table: `payCycles`. Interface: `PayCycle`.
```typescript
interface PayCycle {
  payCycleId: string;
  propertyId: string;
  name: string;
  frequency: PayFrequency;
  anchorDate: Date;
  cutoffDaysBeforePayDate: number;
  isDefault: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### Time-off type
UI: **Time-off type**. Schema table: `timeOffTypes`. Interface: `TimeOffType`.
```typescript
interface TimeOffType {
  timeOffTypeId: string;
  propertyId: string;
  code: string;
  name: string;
  paid: boolean;
  countsTowardOvertime: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### Time off
UI: **Time off**. Schema table: `timeOff`. Interface: `TimeOff`.
```typescript
interface TimeOff {
  timeOffId: string;
  propertyId: string;
  employeeId: string;
  timeOffTypeId: string;
  startDate: Date;
  endDate: Date;
  days: number;
  status: 'pending' | 'approved' | 'rejected';
  approvedBy?: string;
  approvedAt?: Date;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### Holidays
UI: **Holidays**. Schema table: `holidayCalendars`. Interface: `HolidayCalendar`.
```typescript
interface HolidayCalendar {
  holidayCalendarId: string;
  propertyId: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### Holiday
```typescript
interface Holiday {
  holidayId: string;
  holidayCalendarId: string;
  date: Date;
  name: string;
  isPaid: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### Extra pay rules
UI: **Extra pay rules**. Schema table: `extraPayRules`. Interface: `ExtraPayRule`.
```typescript
interface ExtraPayRule {
  extraPayRuleId: string;
  propertyId: string;
  kind: 'daily_overtime' | 'weekly_overtime' | 'night' | 'weekend' | 'public_holiday';
  multiplier: number;
  startTime?: string;
  endTime?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### Department shift
UI: **Department shifts**. Schema table: `shiftTemplates`. Interface: `ShiftTemplate`.
```typescript
interface ShiftTemplate {
  shiftTemplateId: string;
  propertyId: string;
  department: Department;
  name: string;
  startTime: string; // clock the duty begins, HH:MM
  endTime: string; // clock time the duration lands on (mod 24h)
  durationMinutes?: number; // length of one duty. 1440 = 1 day, 2160 = 1½ days
  barId?: string; // legacy. New department shifts do not store a bar
  isDefault: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### Rotation
UI: **Rotations**. Schema tables: `rotations`, `rotationSegments`, `staffRotations`. Interfaces: `Rotation`, `RotationSegment`, `StaffRotation`.

A rotation is a property-defined on/off cycle. Each segment is a duration in minutes (15 minutes to 72 hours). "1 day on, 1 day off" is 1440 on then 1440 off. "1½ on, 1½ off" is 2160 then 2160. At least one on and one off segment are required. Staff without a rotation keep the daily department shift.

`anchorAt` is the UTC instant that person's first on segment begins. Two people share a rotation and cover the desk by starting one segment apart.
```typescript
interface Rotation {
  rotationId: string;
  propertyId: string;
  department: Department;
  name: string;
  shiftTemplateId?: string; // optional duty whose start clock and length apply while on
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface RotationSegment {
  rotationSegmentId: string;
  rotationId: string;
  position: number;
  kind: 'on' | 'off';
  durationMinutes: number;
}

interface StaffRotation {
  staffRotationId: string;
  propertyId: string;
  staffId: string;
  rotationId: string;
  anchorAt: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### Roster day
UI: **Cover**. Schema table: `rosterSlots`. Interface: `RosterSlot`.
```typescript
interface RosterSlot {
  rosterSlotId: string;
  propertyId: string;
  shiftDate: string; // YYYY-MM-DD of the span start
  shiftTemplateId: string;
  scheduledEmployeeId: string;
  workingEmployeeId: string; // Cover changes this only
  coveredAt?: Date;
  coveredBy?: string; // User id
  notes?: string;
  startsAt?: Date; // set for a rotation occurrence; may cross calendar dates
  endsAt?: Date;
  rotationId?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### Shift
UI: **Shift**. Schema table: `shifts`. Interface: `Shift`.
Attendance Tracker Start shift and ad-hoc Shift create both write this table. Login does not start a shift.
```typescript
interface Shift {
  shiftId: string;
  propertyId: string;
  employeeId?: string;
  userId?: string;
  barId?: string; // food & beverage worked shifts only
  department?: Department;
  shiftDate: string;
  startTime: string; // actual clock, property-local HH:MM
  endTime?: string;
  clockInAt?: Date; // absolute instant. Set so a duty longer than a day is not capped at +24h
  clockOutAt?: Date;
  isFinalized: boolean;
  shiftTemplateId?: string;
  rosterSlotId?: string;
}
```

### Hours
UI: **Hours**. Schema table: `hours`. Interface: `Hours`.
End shift / Finalize copies the session into Hours. When `clockInAt` and `clockOutAt` are set, Hours uses those absolute instants. Otherwise it copies `startTime` / `endTime` with an overnight wrap (add 24 hours when clock-out is not after clock-in). Default break is 30 minutes.
```typescript
interface Hours {
  hoursId: string;
  employeeId: string;
  propertyId: string;
  workDate: Date;
  clockInTime?: Date;
  clockOutTime?: Date;
  regularHours: number;
  overtimeHours: number;
  breakDuration?: number; // minutes
  source: 'manual' | 'csv' | 'shift';
  shiftId?: string;
  staffPayId?: string;
  lockedAt?: Date;
  lockedByPayrollId?: string;
  status: 'draft' | 'submitted' | 'approved' | 'rejected';
  approvedBy?: string; // User id
  approvedAt?: Date;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### Payroll
UI: **Payroll**. Schema table: `payrolls`. Interface: `Payroll`.
```typescript
interface Payroll {
  payrollId: string;
  propertyId: string;
  payCycleId: string;
  runType: 'regular';
  payPeriodStart: Date;
  payPeriodEnd: Date;
  payDate: Date;
  payFrequency: PayFrequency;
  status: 'draft' | 'calculated' | 'approved' | 'processed' | 'paid';
  totalGrossPay: number;
  totalDeductions: number;
  totalNetPay: number;
  createdBy: string; // User id
  calculatedBy?: string; // User id; must not equal approvedBy
  approvedBy?: string; // User id; must not equal createdBy or calculatedBy
  approvedAt?: Date;
  processedAt?: Date;
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
```

### Staff pay
UI: **Staff pay**. Schema table: `staffPay`. Interface: `StaffPay`.
```typescript
interface StaffPay {
  staffPayId: string;
  payrollId: string;
  employeeId: string;
  payHistoryIdUsed?: string;
  payTypeUsed: PayType;
  hourlyRateUsed?: number;
  baseSalaryUsed?: number;
  overtimeMultiplierUsed?: number;
  regularHours: number;
  overtimeHours: number;
  regularPay: number;
  overtimePay: number;
  gratuityAmount?: number; // manual only
  grossPay: number;
  totalDeductions: number;
  netPay: number;
  createdAt: Date;
  updatedAt: Date;
}
```

### Pay item
UI: **Pay item**. Schema table: `payItems`. Interface: `PayItem`.
```typescript
interface PayItem {
  payItemId: string;
  staffPayId: string;
  payItemTypeId?: string;
  kind: 'earning' | 'allowance' | 'overtime' | 'gratuity' | 'deduction';
  code: string;
  label: string;
  amount: number;
  glAccountId?: string;
  createdAt: Date;
}
```

### Payslip
UI: **Payslip**. Schema table: `payslips`. Interface: `Payslip`.
```typescript
interface Payslip {
  payslipId: string;
  staffPayId: string;
  propertyId: string;
  employeeId: string;
  snapshot: Record<string, unknown>;
  documentId?: string;
  generatedAt: Date;
  createdAt: Date;
}
```

### Payment file
UI: **Payment file**. Schema table: `paymentFiles`. Interface: `PaymentFile`.
```typescript
interface PaymentFile {
  paymentFileId: string;
  payrollId: string;
  format: 'generic_csv' | 'bank_file' | 'cash_sheet';
  status: 'pending' | 'generated' | 'downloaded' | 'failed';
  documentId?: string;
  fileUrl?: string;
  generatedBy: string; // User id
  generatedAt?: Date;
  createdAt: Date;
}
```

---

## Maintenance Management Interfaces

### Asset
```typescript
interface Asset {
  assetId: string;
  propertyId: string;
  roomId?: string;
  assetTag: string;
  name: string;
  category: string;
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  purchaseDate?: Date;
  purchaseCost?: number;
  depreciationMethod?: string;
  usefulLife?: number; // years
  currentValue?: number;
  location?: string;
  status: 'operational' | 'maintenance' | 'retired';
  lastMaintenanceDate?: Date;
  nextMaintenanceDate?: Date;
  warrantyExpiry?: Date;
  createdAt: Date;
  updatedAt: Date;
}
```

### MaintenanceOrder
```typescript
interface MaintenanceOrder {
  maintenanceOrderId: string;
  propertyId: string;
  assetId?: string;
  roomId?: string;
  supplierId?: string;
  requestedBy?: string;
  createdBy?: string;
  templateId?: string;
  orderType: 'preventive' | 'corrective' | 'emergency' | 'inspection';
  source: 'manual' | 'preventive_schedule';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  title: string;
  /** Optional on auto-created preventive orders; required (min 5 chars) on manual create/edit. */
  description?: string;
  status: 'pending' | 'in-progress' | 'completed' | 'cancelled';
  scheduledDate?: Date;
  /** When true, `dueAt` is `scheduledDate` and reminders use `reminderDays`. */
  isScheduled?: boolean;
  /** 0 = one dated visit. 1, 3, 6, 12, or another whole number of months repeats. */
  intervalMonths?: number;
  /** Days before the scheduled date to show an in-app reminder. Default 7. */
  reminderDays?: number;
  dueAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  /** Falls back to purchased-items total on create when omitted. Displayed in the property currency. */
  estimatedCost?: number;
  /** Falls back to purchased-items total on update when omitted. List Cost prefers this over estimated. Displayed in the property currency. */
  actualCost?: number;
  resolutionNotes?: string;
  checklist?: ChecklistItem[];
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### MaintenanceOrderPart
Purchased or used items for a work order. Child table — not an array on `MaintenanceOrder`.

```typescript
interface MaintenanceOrderPart {
  maintenanceOrderPartId: string;
  propertyId: string;
  maintenanceOrderId: string;
  inventoryItemId?: string;
  name: string;
  quantity: number;
  unitCost: number;
  createdAt: Date;
  updatedAt: Date;
}
```

---

## Financial Management Interfaces

### ChartOfAccounts
```typescript
interface ChartOfAccounts {
  accountId: string;
  propertyId: string;
  accountCode: string;
  accountName: string;
  accountType: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  parentAccountId?: string;
  isActive: boolean;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### JournalEntry
```typescript
interface JournalEntry {
  journalEntryId: string;
  propertyId: string;
  entryNumber: string;
  entryDate: Date;
  entryType: 'manual' | 'automatic' | 'adjustment' | 'reversal';
  referenceType?: string;
  referenceId?: string;
  description: string;
  totalDebit: number;
  totalCredit: number;
  status: 'draft' | 'posted' | 'reversed';
  postedAt?: Date;
  postedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### JournalEntryLine
```typescript
interface JournalEntryLine {
  journalEntryLineId: string;
  journalEntryId: string;
  accountId: string;
  debitAmount: number;
  creditAmount: number;
  description?: string;
  createdAt: Date;
}
```

### Expense
```typescript
interface Expense {
  expenseId: string;
  propertyId: string;
  category: string;
  subcategory?: string;
  amount: number;
  expenseDate: Date;
  description?: string;
  vendor?: string;
  invoiceNumber?: string;
  status?: 'draft' | 'submitted' | 'approved' | 'paid' | 'rejected';
  sourceType?: 'PropertyBill';
  sourceId?: string;
  submittedBy?: string; // User id on billed rows
  paidBy?: string;
  approvedBy?: string;
  approvedAt?: Date;
  glAccountId?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### BillAccount
```typescript
interface BillAccount {
  billAccountId: string;
  propertyId: string;
  name: string;
  billType:
    | 'electricity'
    | 'water'
    | 'gas'
    | 'internet'
    | 'cable'
    | 'waste'
    | 'local_government'
    | 'other';
  frequency: 'weekly' | 'monthly' | 'annually';
  isMetered: boolean;
  provider: string;
  accountNumber?: string;
  supplierId?: string;
  expectedAmount?: number;
  contractEndDate?: Date;
  glAccountCode?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
```

### BillPeriod
```typescript
interface BillPeriod {
  billPeriodId: string;
  accountId: string;
  propertyId: string;
  periodStart: Date;
  periodEnd: Date;
  dueDate: Date;
  status: 'expected' | 'pending' | 'paid' | 'overdue';
  amount?: number;
  usageAmount?: number;
  unitRate?: number;
  meterReading?: number;
  previousMeterReading?: number;
  invoiceNumber?: string;
  expenseId?: string;
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
```

### BillDocument
```typescript
interface BillDocument {
  billDocumentId: string;
  periodId: string;
  kind: 'bill' | 'receipt';
  storageId: string;
  fileName: string;
  mimeType?: string;
  fileSize?: number;
  uploadedBy: string;
  createdAt: Date;
}
```

### Payment
```typescript
interface Payment {
  paymentId: string;
  propertyId: string;
  paymentType: 'reservation' | 'order' | 'expense' | 'payroll' | 'PropertyBill' | 'other';
  referenceType: string;
  referenceId: string;
  amount: number;
  paymentMethod: 'cash' | 'card' | 'bank_transfer' | 'room_charge' | 'other' | 'digital_wallet' | 'check';
  paymentDate: Date;
  transactionId?: string;
  /** rrn for card, sender_account for transfer, reference for other electronic payments. */
  transactionRefKind?: 'rrn' | 'sender_account' | 'reference';
  /** Last 4 digits of the RRN, sending account, or other reference. */
  transactionRefLastDigits?: string;
  /** True when this reservation payment is already counted in depositAmount. */
  includedInDeposit?: boolean;
  status: 'pending' | 'completed' | 'failed' | 'refunded';
  processedBy?: string;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

---

## Reporting & Analytics Interfaces

### Report
```typescript
interface Report {
  reportId: string;
  propertyId: string;
  name: string;
  reportType:
    | 'daily-flash'
    | 'monthly-statement'
    | 'yearly-trend'
    | 'operational-performance'
    | 'profitability'
    | 'cost-efficiency'
    | 'liquidity-solvency'
    | 'custom';
  configuration: ReportConfiguration;
  createdBy: string;
  isScheduled: boolean;
  scheduleFrequency?: 'daily' | 'weekly' | 'monthly' | 'yearly';
  lastRunAt?: Date;
  nextRunAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

interface ReportConfiguration {
  filters?: Record<string, any>;
  dateRange?: {
    start: Date;
    end: Date;
  };
  metrics?: string[];
  personaAccess?: string[];
}
```

### ReportSnapshot
```typescript
interface ReportSnapshot {
  snapshotId: string;
  reportId: string;
  snapshotDate: Date;
  periodType: 'daily' | 'monthly' | 'yearly';
  data: ReportMetricsData;
  generatedAt: Date;
  generatedBy?: string;
}

interface ReportMetricsData {
  operational_performance?: OperationalPerformanceMetrics;
  profitability?: ProfitabilityMetrics;
  cost_efficiency?: CostEfficiencyMetrics;
  liquidity_solvency?: LiquiditySolvencyMetrics;
}

interface OperationalPerformanceMetrics {
  revpar?: number;
  occupancy_rate?: number;
  adr?: number;
  trevpar?: number;
  average_check?: number;
  revpash?: number;
}

interface ProfitabilityMetrics {
  goppar?: number;
  ebitda_margin?: number;
  net_profit_margin?: number;
  gross_profit_margin?: number;
  roa?: number;
  roe?: number;
}

interface CostEfficiencyMetrics {
  labor_cost_percentage?: number;
  f_and_b_cost_percentage?: number;
  cpor?: number;
  prime_cost?: number;
  inventory_turnover?: number;
}

interface LiquiditySolvencyMetrics {
  current_ratio?: number;
  quick_ratio?: number;
  debt_to_equity?: number;
  interest_coverage?: number;
  cash_flow_from_operations?: number;
}
```

---

## Document Management Interfaces

### Document
```typescript
interface Document {
  documentId: string;
  propertyId: string;
  documentType:
    | 'invoice'
    | 'receipt'
    | 'contract'
    | 'delivery-note'
    | 'payment-confirmation'
    | 'utility-bill'
    | 'other';
  fileName: string;
  fileUrl: string;
  fileSize: number;
  mimeType: string;
  uploadedBy: string;
  uploadedAt: Date;
  description?: string;
  referenceType?: string;
  referenceId?: string;
  documentDate?: Date;
  amount?: number;
  isVerified: boolean;
  verifiedBy?: string;
  verifiedAt?: Date;
  ocrData?: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}
```

---

## Integration & System Interfaces

### Integration
```typescript
interface Integration {
  integrationId: string;
  propertyId: string;
  integrationType: 'pms' | 'pos' | 'accounting' | 'payment-gateway' | 'ota' | 'other';
  provider: string;
  status: 'active' | 'inactive' | 'error';
  configuration: Record<string, any>; // encrypted
  lastSyncAt?: Date;
  syncFrequency?: string;
  errorMessage?: string;
  createdAt: Date;
  updatedAt: Date;
}
```

### AuditLog
Append-only. Role create, update, and delete write one row (`entityType: 'roles'`, `category: 'user_admin'`, `scope: 'property'`). `changes` on those rows is `{ roleName, previousPermissions, nextPermissions }` where each permission map is the granted keys (`true` only). `previousPermissions` is null when the role is created. `nextPermissions` is null when it is deleted. `userId` / `actorName` is the administrator. `propertyId` is the property selected when the change was saved. System-role sync writes a row only when the permission map actually changes. Screen: `/admin/user/role/audit`.

```typescript
interface AuditLog {
  auditLogId: string;
  scope: 'property' | 'organization';
  propertyId?: string;
  category: 'user_admin' | 'finance' | 'inventory' | 'reservation' | 'payroll' | 'settings';
  action: string; // role rows: 'created' | 'updated' | 'deleted'
  summary: string;
  entityType: string;
  entityId: string;
  userId?: string;
  actorName: string;
  changes?: {
    roleName?: string;
    previousPermissions?: Record<string, boolean> | null;
    nextPermissions?: Record<string, boolean> | null;
  };
  ipAddress?: string;
  userAgent?: string;
  timestamp: Date;
}
```

---

## Enum Definitions

```typescript
// Room Status
enum RoomStatus {
  AVAILABLE = 'available',
  OCCUPIED = 'occupied',
  OUT_OF_ORDER = 'out-of-order',
  MAINTENANCE = 'maintenance',
}

// Reservation Status
enum ReservationStatus {
  PENDING = 'pending',
  CONFIRMED = 'confirmed',
  CHECKED_IN = 'checked-in',
  CHECKED_OUT = 'checked-out',
  CANCELLED = 'cancelled',
}

// Booking Source
enum BookingSource {
  DIRECT = 'direct',
  OTA = 'ota',
  WALK_IN = 'walk-in',
  PHONE = 'phone',
  OTHER = 'other',
}

// Order Type
enum OrderType {
  DINE_IN = 'dine-in',
  TAKEOUT = 'takeout',
  ROOM_SERVICE = 'room-service',
  BAR = 'bar',
}

// Order Status
enum OrderStatus {
  PENDING = 'pending',
  IN_PROGRESS = 'in-progress',
  READY = 'ready',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
}

// Transaction Type
enum InventoryTransactionType {
  PURCHASE = 'purchase',
  USAGE = 'usage',
  ADJUSTMENT = 'adjustment',
  WASTE = 'waste',
  TRANSFER = 'transfer',
}

// Payroll Status
enum PayrollStatus {
  DRAFT = 'draft',
  CALCULATED = 'calculated',
  APPROVED = 'approved',
  PROCESSED = 'processed',
  PAID = 'paid',
}

// Maintenance Order Type
enum MaintenanceOrderType {
  PREVENTIVE = 'preventive',
  CORRECTIVE = 'corrective',
  EMERGENCY = 'emergency',
  INSPECTION = 'inspection',
}

// Maintenance Order Priority
enum MaintenanceOrderPriority {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
  URGENT = 'urgent',
}

// Journal Entry Type
enum JournalEntryType {
  MANUAL = 'manual',
  AUTOMATIC = 'automatic',
  ADJUSTMENT = 'adjustment',
  REVERSAL = 'reversal',
}

// Bill type (closed catalog)
enum BillType {
  ELECTRICITY = 'electricity',
  WATER = 'water',
  GAS = 'gas',
  INTERNET = 'internet',
  CABLE = 'cable',
  WASTE = 'waste',
  LOCAL_GOVERNMENT = 'local_government',
  OTHER = 'other',
}

// Bill cadence
enum BillFrequency {
  WEEKLY = 'weekly',
  MONTHLY = 'monthly',
  ANNUALLY = 'annually',
}

// Period bill status
enum BillPeriodStatus {
  EXPECTED = 'expected',
  PENDING = 'pending',
  PAID = 'paid',
  OVERDUE = 'overdue',
}

// Expense Status
enum ExpenseStatus {
  DRAFT = 'draft',
  SUBMITTED = 'submitted',
  APPROVED = 'approved',
  PAID = 'paid',
  REJECTED = 'rejected',
}

// Payment Method
enum PaymentMethod {
  CASH = 'cash',
  CARD = 'card',
  BANK_TRANSFER = 'bank_transfer',
  DIGITAL_WALLET = 'digital_wallet',
  CHECK = 'check',
}

// Payment Status
enum PaymentStatus {
  PENDING = 'pending',
  COMPLETED = 'completed',
  FAILED = 'failed',
  REFUNDED = 'refunded',
}

// Document Type
enum DocumentType {
  INVOICE = 'invoice',
  RECEIPT = 'receipt',
  CONTRACT = 'contract',
  DELIVERY_NOTE = 'delivery-note',
  PAYMENT_CONFIRMATION = 'payment-confirmation',
  UTILITY_BILL = 'utility-bill',
  BILL = 'bill',
  OTHER = 'other',
}

// Account Type
enum AccountType {
  ASSET = 'asset',
  LIABILITY = 'liability',
  EQUITY = 'equity',
  REVENUE = 'revenue',
  EXPENSE = 'expense',
}
```

---

## Union Types & Complex Types

```typescript
// Financial entities that can have documents
type DocumentReferenceable =
  | 'Expense'
  | 'BillPeriod'
  | 'PurchaseOrder'
  | 'Payment'
  | 'MaintenanceOrder'
  | 'Payroll'
  | 'Payslip'
  | 'PaymentFile';

// Journal entry reference types
type JournalEntryReference =
  | 'Reservation'
  | 'Order'
  | 'Payroll'
  | 'Expense'
  | 'PropertyBill'
  | 'Manual';

// Inventory transaction reference types
type InventoryTransactionReference =
  | 'PurchaseOrder'
  | 'OrderLine'
  | 'HousekeepingTask'
  | 'InventoryTask'
  | 'Adjustment'
  | 'Other';

// Payment reference types
type PaymentReference =
  | 'Reservation'
  | 'Order'
  | 'Expense'
  | 'Payroll'
  | 'Other';

// Report metric categories
type ReportMetricCategory =
  | 'operational_performance'
  | 'profitability'
  | 'cost_efficiency'
  | 'liquidity_solvency';

// User persona types
type UserPersona =
  | 'hotel_owner'
  | 'general_manager'
  | 'finance_team'
  | 'front_office'
  | 'housekeeping'
  | 'maintenance'
  | 'f_and_b_manager'
  | 'storekeeper'
  | 'external_vendor'
  | 'external_auditor';
```

---

## API Request/Response Types

```typescript
// Pagination
interface PaginationParams {
  page: number;
  pageSize: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

// API Response Wrapper
interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: Record<string, any>;
  };
  timestamp: Date;
}

// Filter Object
interface FilterOptions {
  propertyId: string;
  dateRange?: {
    startDate: Date;
    endDate: Date;
  };
  status?: string;
  [key: string]: any;
}

// Search Query
interface SearchQuery {
  query: string;
  filters?: FilterOptions;
  pagination?: PaginationParams;
}
```

---

## Notes

1. All timestamps (createdAt, updatedAt) should be stored as UTC and converted to property timezone for display.
2. Sensitive fields (bankAccount, configuration in Integration, password) should be encrypted at rest.
3. Foreign key fields use string IDs and should reference the actual entity by its primary key.
4. Optional fields are marked with `?` in the interface definitions.
5. Complex objects (permissions, configuration, ocrData, payslip snapshot) use `Record<string, any>` for flexibility. Payroll deductions are Pay item rows, not a JSON blob.
6. Enums provide type safety for status and category fields.
7. Union types enable polymorphic relationships for flexible referencing.
8. Document linking supports multiple entity types through referenceType/referenceId pattern.
9. All metrics in ReportMetricsData are optional as different reports include different metrics.
10. Persona-based access is controlled via Role.permissions on UserRole (user + role + property). New users are onboarded with a Clerk invitation that already includes roleId and propertyId; acceptance writes the UserRole row. Extra properties or role changes for existing users are assigned on the user edit page, not by sending another invite.