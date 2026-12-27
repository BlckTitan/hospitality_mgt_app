# Helper Functions & Utilities - Hospitality Management Suite

Comprehensive collection of TypeScript helper functions for implementing entities, calculations, and business logic across the platform.

---

## Table of Contents

1. [Date & Time Utilities](#date--time-utilities)
2. [Financial Calculations](#financial-calculations)
3. [Reporting & Analytics](#reporting--analytics)
4. [Inventory Management](#inventory-management)
5. [Room Management](#room-management)
6. [Payroll Calculations](#payroll-calculations)
7. [Document Processing](#document-processing)
8. [Validation Helpers](#validation-helpers)
9. [Data Transformation](#data-transformation)
10. [Query Builders](#query-builders)
11. [Access & Routing](#access--routing)
12. [Error Handling](#error-handling)

---

## Date & Time Utilities

### Convert UTC to Property Timezone

```typescript
/**
 * Converts a UTC timestamp to property's local timezone
 * @param utcDate - UTC date to convert
 * @param timezone - IANA timezone string (e.g., 'America/New_York')
 * @returns Date object in property's timezone context
 */
export function convertToPropertyTimezone(
  utcDate: Date,
  timezone: string
): Date {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(utcDate);
  const dateObj: Record<string, string> = {};
  
  parts.forEach(({ type, value }) => {
    dateObj[type] = value;
  });

  return new Date(
    `${dateObj.year}-${dateObj.month}-${dateObj.day}T${dateObj.hour}:${dateObj.minute}:${dateObj.second}`
  );
}
```

### Get Date Range for Period

```typescript
/**
 * Returns start and end dates for a given period type and optional date
 * @param periodType - 'daily' | 'monthly' | 'yearly'
 * @param referenceDate - Date to base calculation on (defaults to today)
 * @returns Object with startDate and endDate
 */
export function getDateRangeForPeriod(
  periodType: 'daily' | 'monthly' | 'yearly',
  referenceDate: Date = new Date()
): { startDate: Date; endDate: Date } {
  const date = new Date(referenceDate);
  
  if (periodType === 'daily') {
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return { startDate: start, endDate: end };
  }
  
  if (periodType === 'monthly') {
    const start = new Date(date.getFullYear(), date.getMonth(), 1);
    const end = new Date(date.getFullYear(), date.getMonth() + 1, 1);
    return { startDate: start, endDate: end };
  }
  
  if (periodType === 'yearly') {
    const start = new Date(date.getFullYear(), 0, 1);
    const end = new Date(date.getFullYear() + 1, 0, 1);
    return { startDate: start, endDate: end };
  }
  
  throw new Error(`Invalid period type: ${periodType}`);
}
```

### Get Occupancy Days

```typescript
/**
 * Calculates number of days between check-in and check-out
 * @param checkInDate - Check-in date
 * @param checkOutDate - Check-out date
 * @returns Number of nights
 */
export function getOccupancyDays(
  checkInDate: Date,
  checkOutDate: Date
): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.ceil(
    (checkOutDate.getTime() - checkInDate.getTime()) / msPerDay
  );
}
```

### Check if Date Range Overlaps

```typescript
/**
 * Checks if two date ranges overlap
 * @param start1 - First range start
 * @param end1 - First range end
 * @param start2 - Second range start
 * @param end2 - Second range end
 * @returns true if ranges overlap
 */
export function dateRangesOverlap(
  start1: Date,
  end1: Date,
  start2: Date,
  end2: Date
): boolean {
  return start1 < end2 && start2 < end1;
}
```

---

## Financial Calculations

### Calculate RevPAR

```typescript
/**
 * Calculates Revenue Per Available Room
 * @param totalRoomRevenue - Total room revenue for period
 * @param totalAvailableRooms - Total available rooms
 * @param occupiedRooms - Alternatively: number of rooms sold
 * @param adr - Alternatively: average daily rate
 * @returns RevPAR value
 */
export function calculateRevPAR(
  totalRoomRevenue: number,
  totalAvailableRooms: number
): number {
  if (totalAvailableRooms === 0) return 0;
  return totalRoomRevenue / totalAvailableRooms;
}

export function calculateRevPARFromMetrics(
  adr: number,
  occupancyRate: number
): number {
  return (adr * occupancyRate) / 100;
}
```

### Calculate Occupancy Rate

```typescript
/**
 * Calculates occupancy rate as percentage
 * @param occupiedRooms - Number of rooms sold/occupied
 * @param totalAvailableRooms - Total available rooms
 * @returns Occupancy rate as percentage (0-100)
 */
export function calculateOccupancyRate(
  occupiedRooms: number,
  totalAvailableRooms: number
): number {
  if (totalAvailableRooms === 0) return 0;
  return (occupiedRooms / totalAvailableRooms) * 100;
}
```

Live occupancy on Lodging, the occupancy chart, and the dashboard uses earned overnight nights through today as rooms sold, and available room nights as the denominator. A current period stops at today. See `getLodgingSummary`, `getOccupancyCalendar`, and `getFinancialReport`.

### Calculate Average Daily Rate (ADR)

```typescript
/**
 * Calculates Average Daily Rate
 * @param totalRoomRevenue - Total room revenue
 * @param roomsSold - Number of rooms sold
 * @returns ADR value
 */
export function calculateADR(
  totalRoomRevenue: number,
  roomsSold: number
): number {
  if (roomsSold === 0) return 0;
  return totalRoomRevenue / roomsSold;
}
```

### Calculate TRevPAR

```typescript
/**
 * Calculates Total Revenue Per Available Room (includes all revenue)
 * @param totalHotelRevenue - Total revenue (rooms + Beverages + Restaurant + other)
 * @param totalAvailableRooms - Total available rooms
 * @returns TRevPAR value
 */
export function calculateTRevPAR(
  totalHotelRevenue: number,
  totalAvailableRooms: number
): number {
  if (totalAvailableRooms === 0) return 0;
  return totalHotelRevenue / totalAvailableRooms;
}
```

### Calculate Average Check (Restaurant)

```typescript
/**
 * Calculates average spending per customer/cover
 * @param totalSales - Total Restaurant sales
 * @param numberOfCovers - Number of customer visits/covers
 * @returns Average check value
 */
export function calculateAverageCheck(
  totalSales: number,
  numberOfCovers: number
): number {
  if (numberOfCovers === 0) return 0;
  return totalSales / numberOfCovers;
}
```

### Calculate RevPASH

```typescript
/**
 * Calculates Revenue Per Available Seat Hour
 * @param totalOutletRevenue - Total Restaurant outlet revenue
 * @param availableSeats - Total available seats
 * @param operatingHours - Operating hours per day/period
 * @returns RevPASH value
 */
export function calculateRevPASH(
  totalOutletRevenue: number,
  availableSeats: number,
  operatingHours: number
): number {
  const denominator = availableSeats * operatingHours;
  if (denominator === 0) return 0;
  return totalOutletRevenue / denominator;
}
```

### Calculate GOPPAR

```typescript
/**
 * Calculates Gross Operating Profit Per Available Room
 * @param grossOperatingProfit - GOP amount
 * @param totalAvailableRooms - Total available rooms
 * @returns GOPPAR value
 */
export function calculateGOPPAR(
  grossOperatingProfit: number,
  totalAvailableRooms: number
): number {
  if (totalAvailableRooms === 0) return 0;
  return grossOperatingProfit / totalAvailableRooms;
}
```

### Calculate Profit Margins

```typescript
/**
 * Calculates profit margin as percentage
 * @param profit - Profit amount
 * @param revenue - Total revenue
 * @returns Profit margin as percentage (0-100)
 */
export function calculateProfitMargin(
  profit: number,
  revenue: number
): number {
  if (revenue === 0) return 0;
  return (profit / revenue) * 100;
}

/**
 * Calculates EBITDA margin
 * @param ebitda - EBITDA amount
 * @param revenue - Total revenue
 * @returns EBITDA margin as percentage
 */
export function calculateEBITDAMargin(
  ebitda: number,
  revenue: number
): number {
  return calculateProfitMargin(ebitda, revenue);
}

/**
 * Calculates gross profit margin
 * @param grossProfit - Gross profit (revenue - COGS)
 * @param revenue - Total revenue
 * @returns Gross profit margin as percentage
 */
export function calculateGrossProfitMargin(
  grossProfit: number,
  revenue: number
): number {
  return calculateProfitMargin(grossProfit, revenue);
}

/**
 * Calculates net profit margin
 * @param netIncome - Net income
 * @param revenue - Total revenue
 * @returns Net profit margin as percentage
 */
export function calculateNetProfitMargin(
  netIncome: number,
  revenue: number
): number {
  return calculateProfitMargin(netIncome, revenue);
}
```

### Calculate Cost Percentages

```typescript
/**
 * Calculates cost as percentage of revenue
 * @param costAmount - Cost amount
 * @param revenue - Total revenue
 * @returns Cost percentage (0-100)
 */
export function calculateCostPercentage(
  costAmount: number,
  revenue: number
): number {
  if (revenue === 0) return 0;
  return (costAmount / revenue) * 100;
}

/**
 * Calculates labor cost percentage
 * @param laborCosts - Total labor/payroll costs
 * @param revenue - Total revenue
 * @returns Labor cost percentage
 */
export function calculateLaborCostPercentage(
  laborCosts: number,
  revenue: number
): number {
  return calculateCostPercentage(laborCosts, revenue);
}

/**
 * Calculates Restaurant food cost percentage (COGS / Restaurant Revenue)
 * @param foodCogs - Cost of goods sold for Restaurant
 * @param restaurantRevenue - Restaurant revenue
 * @returns Food cost percentage
 */
export function calculateFoodCostPercentage(
  foodCogs: number,
  restaurantRevenue: number
): number {
  return calculateCostPercentage(foodCogs, restaurantRevenue);
}

/**
 * Calculates Beverages pour cost percentage (COGS / Beverage Revenue)
 * @param beverageCogs - Cost of goods sold for Beverages
 * @param beverageRevenue - Beverages revenue
 * @returns Pour cost percentage
 */
export function calculatePourCostPercentage(
  beverageCogs: number,
  beverageRevenue: number
): number {
  return calculateCostPercentage(beverageCogs, beverageRevenue);
}

/**
 * Calculates prime cost (COGS + Labor as % of revenue)
 * @param cogs - Cost of goods sold
 * @param laborCosts - Labor/payroll costs
 * @returns Prime cost amount
 */
export function calculatePrimeCost(
  cogs: number,
  laborCosts: number
): number {
  return cogs + laborCosts;
}
```

### Calculate Cost Per Occupied Room (CPOR)

```typescript
/**
 * Calculates Cost Per Occupied Room
 * @param totalOperationalCosts - Total costs for room operations
 * @param roomsSold - Number of rooms sold/occupied
 * @returns CPOR value
 */
export function calculateCPOR(
  totalOperationalCosts: number,
  roomsSold: number
): number {
  if (roomsSold === 0) return 0;
  return totalOperationalCosts / roomsSold;
}
```

### Calculate Financial Ratios

```typescript
/**
 * Calculates current ratio (current assets / current liabilities)
 * @param currentAssets - Total current assets
 * @param currentLiabilities - Total current liabilities
 * @returns Current ratio
 */
export function calculateCurrentRatio(
  currentAssets: number,
  currentLiabilities: number
): number {
  if (currentLiabilities === 0) return 0;
  return currentAssets / currentLiabilities;
}

/**
 * Calculates quick ratio (current assets - inventory / current liabilities)
 * @param currentAssets - Total current assets
 * @param inventory - Inventory value
 * @param currentLiabilities - Total current liabilities
 * @returns Quick ratio
 */
export function calculateQuickRatio(
  currentAssets: number,
  inventory: number,
  currentLiabilities: number
): number {
  if (currentLiabilities === 0) return 0;
  const quickAssets = currentAssets - inventory;
  return quickAssets / currentLiabilities;
}

/**
 * Calculates debt-to-equity ratio
 * @param totalDebt - Total debt/liabilities
 * @param shareholdersEquity - Total shareholders' equity
 * @returns Debt-to-equity ratio
 */
export function calculateDebtToEquityRatio(
  totalDebt: number,
  shareholdersEquity: number
): number {
  if (shareholdersEquity === 0) return 0;
  return totalDebt / shareholdersEquity;
}

/**
 * Calculates interest coverage ratio
 * @param ebit - Earnings before interest and taxes
 * @param interestExpense - Interest expense
 * @returns Interest coverage ratio
 */
export function calculateInterestCoverageRatio(
  ebit: number,
  interestExpense: number
): number {
  if (interestExpense === 0) return 0;
  return ebit / interestExpense;
}

/**
 * Calculates return on assets (ROA)
 * @param netIncome - Net income
 * @param totalAssets - Total assets
 * @returns ROA as percentage
 */
export function calculateROA(
  netIncome: number,
  totalAssets: number
): number {
  if (totalAssets === 0) return 0;
  return (netIncome / totalAssets) * 100;
}

/**
 * Calculates return on equity (ROE)
 * @param netIncome - Net income
 * @param shareholdersEquity - Shareholders' equity
 * @returns ROE as percentage
 */
export function calculateROE(
  netIncome: number,
  shareholdersEquity: number
): number {
  if (shareholdersEquity === 0) return 0;
  return (netIncome / shareholdersEquity) * 100;
}
```

### Calculate Inventory Metrics

```typescript
/**
 * Calculates inventory turnover ratio
 * @param cogs - Cost of goods sold
 * @param averageInventoryValue - Average inventory value ((beginning + ending) / 2)
 * @returns Inventory turnover ratio
 */
export function calculateInventoryTurnover(
  cogs: number,
  averageInventoryValue: number
): number {
  if (averageInventoryValue === 0) return 0;
  return cogs / averageInventoryValue;
}

/**
 * Calculates days inventory outstanding (DIO)
 * @param inventoryTurnover - Inventory turnover ratio
 * @returns Average days inventory is held
 */
export function calculateDaysInventoryOutstanding(
  inventoryTurnover: number
): number {
  if (inventoryTurnover === 0) return 0;
  return 365 / inventoryTurnover;
}
```

---

## Reporting & Analytics

### Build Report Metrics

```typescript
/**
 * Aggregates operational performance metrics for a reporting period
 * @param reservations - Array of reservations for period
 * @param orders - Array of Restaurant/Beverages orders for period
 * @param totalAvailableRooms - Total available rooms
 * @returns Object with calculated metrics
 */
export function buildOperationalPerformanceMetrics(
  reservations: Array<{ totalAmount: number; status: string }>,
  orders: Array<{ totalAmount: number }>,
  totalAvailableRooms: number
) {
  const roomRevenue = reservations
    .filter((r) => ['checked-in', 'checked-out'].includes(r.status))
    .reduce((sum, r) => sum + r.totalAmount, 0);

  const outletRevenue = orders.reduce((sum, o) => sum + o.totalAmount, 0);
  const totalRevenue = roomRevenue + outletRevenue;
  const roomsSold = reservations.filter((r) =>
    ['checked-in', 'checked-out'].includes(r.status)
  ).length;

  return {
    revpar: calculateRevPAR(roomRevenue, totalAvailableRooms),
    occupancy_rate: calculateOccupancyRate(roomsSold, totalAvailableRooms),
    adr: calculateADR(roomRevenue, roomsSold),
    trevpar: calculateTRevPAR(totalRevenue, totalAvailableRooms),
    average_check: calculateAverageCheck(restaurantRevenue, orders.length),
    revpash:
      orders.length > 0
        ? calculateRevPASH(restaurantRevenue, 50, 8) // example: 50 seats, 8 hours
        : 0,
  };
}

/**
 * Aggregates profitability metrics
 * @param totalRevenue - Total revenue for period
 * @param operatingExpenses - Operating expenses
 * @param cogs - Cost of goods sold
 * @param interestExpense - Interest expense
 * @param taxes - Tax expense
 * @param totalAssets - Total assets
 * @param shareholdersEquity - Shareholders' equity
 * @returns Object with calculated metrics
 */
export function buildProfitabilityMetrics(
  totalRevenue: number,
  operatingExpenses: number,
  cogs: number,
  interestExpense: number,
  taxes: number,
  totalAssets: number,
  shareholdersEquity: number
) {
  const ebitda = totalRevenue - operatingExpenses;
  const ebit = ebitda - interestExpense;
  const netIncome = ebit - taxes;
  const grossProfit = totalRevenue - cogs;

  return {
    goppar: calculateGOPPAR(ebitda, 100), // assuming 100 rooms
    ebitda_margin: calculateEBITDAMargin(ebitda, totalRevenue),
    net_profit_margin: calculateNetProfitMargin(netIncome, totalRevenue),
    gross_profit_margin: calculateGrossProfitMargin(grossProfit, totalRevenue),
    roa: calculateROA(netIncome, totalAssets),
    roe: calculateROE(netIncome, shareholdersEquity),
  };
}

/**
 * Aggregates cost efficiency metrics
 * @param laborCosts - Total labor costs
 * @param foodCogs - Restaurant food COGS
 * @param totalRevenue - Total revenue
 * @param restaurantRevenue - Restaurant revenue
 * @param roomOperatingCosts - Room operation costs
 * @param roomsSold - Rooms sold
 * @returns Object with calculated metrics
 */
export function buildCostEfficiencyMetrics(
  laborCosts: number,
  foodCogs: number,
  totalRevenue: number,
  restaurantRevenue: number,
  roomOperatingCosts: number,
  roomsSold: number
) {
  return {
    labor_cost_percentage: calculateLaborCostPercentage(
      laborCosts,
      totalRevenue
    ),
    food_cost_percentage: calculateFoodCostPercentage(foodCogs, restaurantRevenue),
    cpor: calculateCPOR(roomOperatingCosts, roomsSold),
    prime_cost: calculatePrimeCost(foodCogs, laborCosts),
    inventory_turnover: calculateInventoryTurnover(foodCogs, 5000), // example avg inventory
  };
}

/**
 * Aggregates liquidity and solvency metrics
 * @param currentAssets - Total current assets
 * @param inventory - Inventory value
 * @param currentLiabilities - Total current liabilities
 * @param totalDebt - Total debt
 * @param shareholdersEquity - Shareholders' equity
 * @param ebit - Earnings before interest and taxes
 * @param interestExpense - Interest expense
 * @param operatingCashFlow - Operating cash flow
 * @returns Object with calculated metrics
 */
export function buildLiquiditySolvencyMetrics(
  currentAssets: number,
  inventory: number,
  currentLiabilities: number,
  totalDebt: number,
  shareholdersEquity: number,
  ebit: number,
  interestExpense: number,
  operatingCashFlow: number
) {
  return {
    current_ratio: calculateCurrentRatio(currentAssets, currentLiabilities),
    quick_ratio: calculateQuickRatio(
      currentAssets,
      inventory,
      currentLiabilities
    ),
    debt_to_equity: calculateDebtToEquityRatio(totalDebt, shareholdersEquity),
    interest_coverage: calculateInterestCoverageRatio(ebit, interestExpense),
    cash_flow_from_operations: operatingCashFlow,
  };
}
```

### Filter Data by Date Range

```typescript
/**
 * Filters array of objects by date range
 * @param items - Array of items with date property
 * @param dateField - Name of date field to filter on
 * @param startDate - Start date (inclusive)
 * @param endDate - End date (exclusive)
 * @returns Filtered array
 */
export function filterByDateRange<T extends Record<string, any>>(
  items: T[],
  dateField: keyof T,
  startDate: Date,
  endDate: Date
): T[] {
  return items.filter((item) => {
    const itemDate = new Date(item[dateField] as string | number);
    return itemDate >= startDate && itemDate < endDate;
  });
}
```

---

## Inventory Management

### Calculate Recipe Cost

```typescript
/**
 * Calculates total cost of a recipe based on ingredient quantities and unit costs
 * @param recipeLines - Array of recipe line items with quantity and unit cost
 * @returns Total recipe cost
 */
export function calculateRecipeCost(
  recipeLines: Array<{ quantity: number; unitCost: number; wastePercent?: number }>
): number {
  return recipeLines.reduce((total, line) => {
    const baseCost = line.quantity * line.unitCost;
    const wasteCost = baseCost * ((line.wastePercent || 0) / 100);
    return total + baseCost + wasteCost;
  }, 0);
}
```

### Calculate Menu Item Cost

```typescript
/**
 * Calculates menu item cost from recipe cost
 * @param recipeCost - Total recipe cost
 * @param servings - Number of servings recipe produces
 * @returns Cost per serving
 */
export function calculateMenuItemCost(
  recipeCost: number,
  servings: number
): number {
  if (servings === 0) return 0;
  return recipeCost / servings;
}
```

### Deduct Inventory for Order

```typescript
/**
 * Generates inventory transactions for order line items based on recipes
 * @param orderLines - Array of order line items
 * @param recipes - Map of menu item ID to recipe data
 * @returns Array of inventory transactions to record
 */
export function generateInventoryTransactionsForOrder(
  orderLines: Array<{ menuItemId: string; quantity: number }>,
  recipes: Map<
    string,
    {
      recipeLines: Array<{
        inventoryItemId: string;
        quantity: number;
        unitCost: number;
      }>;
    }
  >
) {
  const transactions: Array<{
    inventoryItemId: string;
    quantity: number;
    totalCost: number;
    transactionType: string;
  }> = [];

  orderLines.forEach((line) => {
    const recipe = recipes.get(line.menuItemId);
    if (!recipe) return;

    recipe.recipeLines.forEach((recipeLine) => {
      const quantityUsed = recipeLine.quantity * line.quantity;
      transactions.push({
        inventoryItemId: recipeLine.inventoryItemId,
        quantity: -quantityUsed, // negative for deduction
        totalCost: quantityUsed * recipeLine.unitCost,
        transactionType: 'usage',
      });
    });
  });

  return transactions;
}
```

### Check Reorder Status

```typescript
/**
 * Determines if inventory item needs reordering
 * @param currentQuantity - Current stock quantity
 * @param reorderPoint - Minimum quantity before reorder
 * @returns true if quantity is at or below reorder point
 */
export function needsReorder(
  currentQuantity: number,
  reorderPoint: number
): boolean {
  return currentQuantity <= reorderPoint;
}

/**
 * Calculates days until reorder needed (based on usage rate)
 * @param currentQuantity - Current stock quantity
 * @param dailyUsage - Average daily usage
 * @param leadTimeDays - Supplier lead time in days
 * @returns Days until reorder should be placed
 */
export function daysUntilReorderNeeded(
  currentQuantity: number,
  dailyUsage: number,
  leadTimeDays: number
): number {
  if (dailyUsage === 0) return Infinity;
  return currentQuantity / dailyUsage - leadTimeDays;
}
```

---

## Room Management

### Check Room Availability

```typescript
/**
 * Checks if a room is available for a date range
 * @param roomId - Room ID to check
 * @param checkInDate - Desired check-in date
 * @param checkOutDate - Desired check-out date
 * @param existingReservations - Array of existing reservations
 * @returns true if room is available
 */
export function isRoomAvailable(
  roomId: string,
  checkInDate: Date,
  checkOutDate: Date,
  existingReservations: Array<{
    roomId: string;
    checkInDate: Date;
    checkOutDate: Date;
    status: string;
  }>
): boolean {
  const conflictingReservation = existingReservations.find(
    (res) =>
      res.roomId === roomId &&
      ['pending', 'confirmed', 'checked-in'].includes(res.status) &&
      dateRangesOverlap(
        checkInDate,
        checkOutDate,
        new Date(res.checkInDate),
        new Date(res.checkOutDate)
      )
  );

  return !conflictingReservation;
}
```

### Calculate Reservation Total

```typescript
/**
 * Calculates total reservation amount including taxes and discounts
 * @param rate - Nightly rate
 * @param numberOfNights - Number of nights
 * @param taxRate - Tax percentage (0-100)
 * @param discountPercent - Discount percentage (0-100)
 * @returns Total amount due
 */
export function calculateReservationTotal(
  rate: number,
  numberOfNights: number,
  taxRate: number = 0,
  discountPercent: number = 0
): number {
  const subtotal = rate * numberOfNights;
  const afterDiscount = subtotal * (1 - discountPercent / 100);
  const withTax = afterDiscount * (1 + taxRate / 100);
  return Math.round(withTax * 100) / 100;
}
```

### Find Best Available Room

```typescript
/**
 * Finds best available room based on preferences and availability
 * @param roomType - Preferred room type
 * @param checkInDate - Check-in date
 * @param checkOutDate - Check-out date
 * @param availableRooms - Array of available rooms with prices
 * @param criteria - Selection criteria ('cheapest' | 'highest_floor' | 'best_view')
 * @returns Best matching room or null
 */
export function findBestAvailableRoom(
  roomType: string,
  checkInDate: Date,
  checkOutDate: Date,
  availableRooms: Array<{
    roomId: string;
    roomType: string;
    floor: number;
    rate: number;
    notes?: string;
  }>,
  criteria: 'cheapest' | 'highest_floor' | 'best_view' = 'cheapest'
): {
  roomId: string;
  rate: number;
} | null {
  const validRooms = availableRooms.filter((room) => room.roomType === roomType);

  if (validRooms.length === 0) return null;

  let bestRoom = validRooms[0];

  if (criteria === 'cheapest') {
    bestRoom = validRooms.reduce((lowest, room) =>
      room.rate < lowest.rate ? room : lowest
    );
  } else if (criteria === 'highest_floor') {
    bestRoom = validRooms.reduce((highest, room) =>
      room.floor > highest.floor ? room : highest
    );
  }

  return { roomId: bestRoom.roomId, rate: bestRoom.rate };
}
```

---

## Payroll Calculations

Overtime and extra pay come from extra pay rules (holiday, night, weekend, daily/weekly OT), with Payroll settings `overtimeMultiplier` as fallback daily OT. Unpaid approved Time off days prorate salary. Compensation rates come from Pay history effective on the work date. See `ai/payroll-implementation.md`.

End shift / Finalize drafts Hours from the session. When `clockInAt` and `clockOutAt` are both set, Hours uses those absolute instants (`hoursFromClock`), so a duty longer than a day is not capped at 24 hours. Otherwise it uses Shift `startTime` / `endTime` on the shift calendar date and wraps overnight: if end is not after start, add 24 hours. Default break is 30 minutes. Daily OT uses Payroll settings `regularHoursLimitDaily` (fallback 8). Live helpers: `hoursFromClock` and `hoursFromClockWithOvernight` in `convex/lib/payrollHelpers.ts`. Rotation placement is `placeInCycle` / `placementForStaff` in `convex/lib/rotation.ts`. An open session is found on the shift date or the previous three days (`findOpenShiftNear`). Do not import `convex/lib/shiftHelpers.ts` from the client.

### Hours from Shift clock (overnight wrap)

```typescript
/**
 * Maps Shift start/end (HH:MM) onto the work date and subtracts break minutes.
 * If clock-out is not after clock-in, add 24 hours (overnight).
 */
export function hoursFromClockWithOvernight(
  clockIn?: number,
  clockOut?: number,
  breakDuration = 0
): { clockIn?: number; clockOut?: number; total: number } {
  if (!clockIn || !clockOut) return { clockIn, clockOut, total: 0 };
  const wrappedOut = clockOut <= clockIn ? clockOut + 24 * 60 * 60 * 1000 : clockOut;
  const raw = (wrappedOut - clockIn) / (1000 * 60 * 60);
  const total = Math.max(0, raw - breakDuration / 60);
  return { clockIn, clockOut: wrappedOut, total };
}
```

### Calculate Overtime Hours

```typescript
/**
 * Calculates regular and overtime hours from property settings.
 * @param totalHours - Total hours worked (after breaks)
 * @param regularHoursLimit - From Payroll settings (daily or weekly). Required — no default jurisdiction.
 */
export function calculateOvertimeHours(
  totalHours: number,
  regularHoursLimit: number
): { regularHours: number; overtimeHours: number } {
  const regularHours = Math.min(totalHours, regularHoursLimit);
  const overtimeHours = Math.max(0, totalHours - regularHoursLimit);
  return { regularHours, overtimeHours };
}
```

### Calculate Pay Amount (hourly)

```typescript
/**
 * Hourly / overtime pay. overtimeMultiplier comes from Payroll settings.
 */
export function calculatePayAmount(
  hourlyRate: number,
  regularHours: number,
  overtimeHours: number,
  overtimeMultiplier: number
): { regularPay: number; overtimePay: number; grossPay: number } {
  const regularPay = hourlyRate * regularHours;
  const overtimePay = hourlyRate * overtimeHours * overtimeMultiplier;
  const grossPay = regularPay + overtimePay;

  return {
    regularPay: Math.round(regularPay * 100) / 100,
    overtimePay: Math.round(overtimePay * 100) / 100,
    grossPay: Math.round(grossPay * 100) / 100,
  };
}
```

### Prorate Salary For Period

```typescript
/**
 * Converts an annualized or frequency-based salary into pay for one run period.
 * MVP: if employee.payFrequency matches the run, return baseSalary as-is.
 * Mixed/hourly extras are added separately from Hours.
 */
export function prorateSalaryForPeriod(
  baseSalary: number,
  employeeFrequency: "weekly" | "bi-weekly" | "monthly",
  runFrequency: "weekly" | "bi-weekly" | "monthly"
): number {
  if (employeeFrequency === runFrequency) {
    return Math.round(baseSalary * 100) / 100;
  }
  const monthlyEquivalent =
    employeeFrequency === "monthly"
      ? baseSalary
      : employeeFrequency === "bi-weekly"
        ? (baseSalary * 26) / 12
        : (baseSalary * 52) / 12;
  const periodPay =
    runFrequency === "monthly"
      ? monthlyEquivalent
      : runFrequency === "bi-weekly"
        ? (monthlyEquivalent * 12) / 26
        : (monthlyEquivalent * 12) / 52;
  return Math.round(periodPay * 100) / 100;
}
```

### Prorate Salary For Unpaid Leave

```typescript
/**
 * Reduces period salary for approved unpaid leave days.
 * workingDaysInPeriod should exclude property holidays if those are unpaid.
 */
export function prorateSalaryForUnpaidLeave(
  periodSalary: number,
  unpaidLeaveDays: number,
  workingDaysInPeriod: number
): number {
  if (workingDaysInPeriod <= 0) return 0;
  const payableDays = Math.max(0, workingDaysInPeriod - unpaidLeaveDays);
  return Math.round(((periodSalary * payableDays) / workingDaysInPeriod) * 100) / 100;
}
```

### Apply Pay Components

```typescript
type PayItemTypeInput = {
  code: string;
  kind: "earning" | "allowance" | "deduction";
  calculation: "flat" | "percent_of_gross";
  amount?: number;
  rate?: number;
};

/**
 * Applies flat / percent custom components. percent_of_gross uses the running base
 * (salary/hourly/overtime), not later allowances. `pack_formula` components are
 * evaluated by the country pack module (e.g. ng_paye), not this helper.
 */
export function applyPayItemTypes(
  baseGross: number,
  components: PayItemTypeInput[]
): { items: { code: string; kind: string; amount: number }[]; totalDeductions: number; grossPay: number } {
  const items: { code: string; kind: string; amount: number }[] = [];
  let extraEarnings = 0;
  let totalDeductions = 0;

  for (const c of components) {
    const amount =
      c.calculation === "percent_of_gross"
        ? Math.round(baseGross * (c.rate ?? 0) * 100) / 100
        : Math.round((c.amount ?? 0) * 100) / 100;
    items.push({ code: c.code, kind: c.kind, amount });
    if (c.kind === "deduction") totalDeductions += amount;
    else extraEarnings += amount;
  }

  return {
    items,
    totalDeductions: Math.round(totalDeductions * 100) / 100,
    grossPay: Math.round((baseGross + extraEarnings) * 100) / 100,
  };
}
```

### Calculate Net Pay

```typescript
/**
 * Net = gross − deductions + manual gratuity (gratuity is an earning on the line).
 */
export function calculateNetPay(
  grossPay: number,
  deductions: number,
  manualGratuity: number = 0
): number {
  return Math.round((grossPay - deductions + manualGratuity) * 100) / 100;
}
```

### Calculate Gratuity/Tip Allocation (deferred)

Tip pooling is out of scope. Keep this helper for a later phase; MVP uses a manual `gratuityAmount` on Staff pay only.

```typescript
/**
 * Deferred: hours-weighted pool. Do not call from payroll calculate in this phase.
 */
export function allocateGratuity(
  totalGratuity: number,
  employeeWorkingHours: Record<string, number>
): Record<string, number> {
  const totalHours = Object.values(employeeWorkingHours).reduce(
    (sum, hours) => sum + hours,
    0
  );

  if (totalHours === 0) return {};

  const allocations: Record<string, number> = {};

  Object.entries(employeeWorkingHours).forEach(([employeeId, hours]) => {
    const allocation = (hours / totalHours) * totalGratuity;
    allocations[employeeId] = Math.round(allocation * 100) / 100;
  });

  return allocations;
}
```

---

## Document Processing

### Extract Document Metadata

```typescript
/**
 * Extracts metadata from OCR data
 * @param ocrData - Raw OCR extracted text
 * @returns Object with extracted fields
 */
export function extractDocumentMetadata(ocrData: string): {
  vendor?: string;
  invoiceNumber?: string;
  amount?: number;
  date?: Date;
  taxAmount?: number;
} {
  const metadata: {
    vendor?: string;
    invoiceNumber?: string;
    amount?: number;
    date?: Date;
    taxAmount?: number;
  } = {};

  // Simple regex patterns - in production, use more sophisticated NLP/ML
  const amountMatch = ocrData.match(
    /(?:total|amount|due)[:=\s]+[$]?(\d+(?:\.\d{2})?)/i
  );
  if (amountMatch) {
    metadata.amount = parseFloat(amountMatch[1]);
  }

  const dateMatch = ocrData.match(
    /(?:date|invoice date)[:=\s]+(\d{1,2}[-/]\d{1,2}[-/]\d{2,4})/i
  );
  if (dateMatch) {
    metadata.date = new Date(dateMatch[1]);
  }

  const invoiceMatch = ocrData.match(
    /(?:invoice|bill)(?:\s+)?(?:no|number|#)[:=\s]+([A-Z0-9-]+)/i
  );
  if (invoiceMatch) {
    metadata.invoiceNumber = invoiceMatch[1];
  }

  const taxMatch = ocrData.match(
    /(?:tax|gst|sales tax)[:=\s]+[$]?(\d+(?:\.\d{2})?)/i
  );
  if (taxMatch) {
    metadata.taxAmount = parseFloat(taxMatch[1]);
  }

  return metadata;
}
```

### Detect Document Type

```typescript
/**
 * Detects document type based on keywords in content
 * @param content - Document text content
 * @returns Detected document type
 */
export function detectDocumentType(content: string): string {
  const lowerContent = content.toLowerCase();

  const keywords: Record<string, string[]> = {
    invoice: ['invoice', 'bill', 'amount due', 'invoice number'],
    receipt: ['receipt', 'paid', 'thank you', 'transaction'],
    contract: ['agreement', 'contract', 'terms', 'conditions', 'signature'],
    'delivery-note': ['delivery', 'received', 'qty', 'items delivered'],
    'payment-confirmation': [
      'payment confirmed',
      'transaction id',
      'payment received',
    ],
    'utility-bill': ['electricity', 'water', 'gas', 'utility', 'meter reading', 'dstv', 'internet'],
  };

  let bestMatch = 'other';
  let bestScore = 0;

  Object.entries(keywords).forEach(([type, typeKeywords]) => {
    const score = typeKeywords.filter((keyword) =>
      lowerContent.includes(keyword)
    ).length;

    if (score > bestScore) {
      bestScore = score;
      bestMatch = type;
    }
  });

  return bestMatch;
}
```

### Verify Document Completeness

```typescript
/**
 * Verifies that document has all required fields based on type
 * @param documentType - Type of document
 * @param metadata - Extracted document metadata
 * @returns Object with validation result and missing fields
 */
export function verifyDocumentCompleteness(
  documentType: string,
  metadata: Record<string, any>
): { isComplete: boolean; missingFields: string[] } {
  const requiredFields: Record<string, string[]> = {
    invoice: ['amount', 'date', 'invoiceNumber'],
    receipt: ['amount', 'date'],
    contract: ['date'],
    'delivery-note': ['date'],
    'payment-confirmation': ['amount', 'date'],
    'utility-bill': ['amount', 'date', 'vendor'],
  };

  const required = requiredFields[documentType] || [];
  const missingFields = required.filter((field) => !metadata[field]);

  return {
    isComplete: missingFields.length === 0,
    missingFields,
  };
}
```

---

## Validation Helpers

### Validate Email

```typescript
/**
 * Validates email format
 * @param email - Email address to validate
 * @returns true if valid email format
 */
export function isValidEmail(email: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}
```

### Validate Phone Number

```typescript
/**
 * Validates phone number format
 * @param phone - Phone number to validate
 * @param country - Country code for format validation (default 'US')
 * @returns true if valid phone format
 */
export function isValidPhoneNumber(phone: string, country: string = 'US'): boolean {
  const phoneRegex: Record<string, RegExp> = {
    US: /^(\+?1)?[-.\s]?\(?[0-9]{3}\)?[-.\s]?[0-9]{3}[-.\s]?[0-9]{4}$/,
    UK: /^(\+?44)?[-.\s]?\(?[0-9]{3,5}\)?[-.\s]?[0-9]{3,4}[-.\s]?[0-9]{3,4}$/,
  };

  const regex = phoneRegex[country] || phoneRegex['US'];
  return regex.test(phone);
}
```

### Validate Reservation Dates

```typescript
/**
 * Validates reservation date range.
 * Receptionists cannot check in before today. Administrators pass `allowPastCheckIn`.
 * Live rule: `createReservation` in `convex/reservations.ts` (`isAdministratorAtProperty`).
 * Overnight compares the calendar day. A short stay cannot start before midnight today
 * in the property timezone. Check-out must still be after check-in.
 * @param checkInDate - Check-in date
 * @param checkOutDate - Check-out date
 * @param options.allowPastCheckIn - True for an administrator
 * @returns Object with validation result and error message
 */
export function validateReservationDates(
  checkInDate: Date,
  checkOutDate: Date,
  options?: { allowPastCheckIn?: boolean }
): { isValid: boolean; error?: string } {
  if (checkInDate >= checkOutDate) {
    return { isValid: false, error: 'Check-out must be after check-in' };
  }

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  if (!options?.allowPastCheckIn && checkInDate < startOfToday) {
    return { isValid: false, error: 'Check-in date cannot be in the past' };
  }

  const maxDays = 365;
  const days = getOccupancyDays(checkInDate, checkOutDate);
  if (days > maxDays) {
    return {
      isValid: false,
      error: `Reservation cannot exceed ${maxDays} days`,
    };
  }

  return { isValid: true };
}
```

### Validate Payment Amount

```typescript
/**
 * Validates payment amount against expected amount
 * @param paymentAmount - Actual payment amount
 * @param expectedAmount - Expected amount
 * @param tolerance - Tolerance percentage for minor discrepancies (default 0.5%)
 * @returns Object with validation result and variance
 */
export function validatePaymentAmount(
  paymentAmount: number,
  expectedAmount: number,
  tolerance: number = 0.5
): { isValid: boolean; variance: number; message?: string } {
  const variance = Math.abs(paymentAmount - expectedAmount);
  const variancePercent = (variance / expectedAmount) * 100;
  const isValid = variancePercent <= tolerance;

  return {
    isValid,
    variance,
    message: !isValid
      ? `Payment variance of ${variancePercent.toFixed(2)}% exceeds tolerance of ${tolerance}%`
      : undefined,
  };
}
```

### Validate Purchase Order

```typescript
/**
 * Validates a purchase order for completeness and consistency
 * @param po - Purchase order object
 * @returns Object with validation result and errors
 */
export function validatePurchaseOrder(po: {
  supplierId?: string;
  lineItems?: Array<{ quantity: number; unitPrice: number }>;
  totalAmount?: number;
}): { isValid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!po.supplierId) {
    errors.push('Supplier is required');
  }

  if (!po.lineItems || po.lineItems.length === 0) {
    errors.push('At least one line item is required');
  }

  const calculatedTotal =
    po.lineItems?.reduce(
      (sum, line) => sum + line.quantity * line.unitPrice,
      0
    ) || 0;

  if (po.totalAmount && Math.abs(po.totalAmount - calculatedTotal) > 0.01) {
    errors.push(
      `Total amount mismatch: expected ${calculatedTotal}, got ${po.totalAmount}`
    );
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
}
```

---

## Data Transformation

### Format Currency

```typescript
/**
 * Formats number as currency string
 * @param amount - Amount to format
 * @param currency - Currency code (default 'USD')
 * @param locale - Locale for formatting (default 'en-US')
 * @returns Formatted currency string
 */
export function formatCurrency(
  amount: number,
  currency: string = 'USD',
  locale: string = 'en-US'
): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
  }).format(amount);
}
```

### Format Percentage

```typescript
/**
 * Formats number as percentage string
 * @param value - Value to format (0-1 or 0-100 depending on decimal)
 * @param decimal - Number of decimal places (default 2)
 * @returns Formatted percentage string
 */
export function formatPercentage(value: number, decimal: number = 2): string {
  return `${(value * 100).toFixed(decimal)}%`;
}
```

### Format Date

```typescript
/**
 * Formats date as string
 * @param date - Date to format
 * @param format - Format pattern ('short' | 'long' | 'ISO')
 * @returns Formatted date string
 */
export function formatDate(
  date: Date,
  format: 'short' | 'long' | 'ISO' = 'short'
): string {
  const d = new Date(date);

  if (format === 'ISO') {
    return d.toISOString().split('T')[0];
  }

  const options: Intl.DateTimeFormatOptions =
    format === 'long'
      ? { year: 'numeric', month: 'long', day: 'numeric' }
      : { year: 'numeric', month: '2-digit', day: '2-digit' };

  return d.toLocaleDateString('en-US', options);
}
```

### Convert Entity to DTO

```typescript
/**
 * Converts database entity to data transfer object (removes sensitive fields)
 * @param entity - Entity to convert
 * @param excludeFields - Array of field names to exclude
 * @returns DTO object
 */
export function entityToDTO<T extends Record<string, any>>(
  entity: T,
  excludeFields: string[] = []
): Partial<T> {
  const dto: any = { ...entity };

  const defaultExcluded = ['bankAccount', 'ssn', 'apiKey', 'password'];
  const fieldsToExclude = [...defaultExcluded, ...excludeFields];

  fieldsToExclude.forEach((field) => {
    delete dto[field];
  });

  return dto;
}
```

### Paginate Array

```typescript
/**
 * Paginates an array
 * @param items - Array to paginate
 * @param page - Page number (1-indexed)
 * @param pageSize - Items per page
 * @returns Object with paginated data and pagination info
 */
export function paginateArray<T>(
  items: T[],
  page: number = 1,
  pageSize: number = 10
): {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
} {
  const start = (page - 1) * pageSize;
  const end = start + pageSize;

  return {
    data: items.slice(start, end),
    total: items.length,
    page,
    pageSize,
    totalPages: Math.ceil(items.length / pageSize),
  };
}
```

---

## Access & Routing

Post-login and “home” fallbacks must not hardcode `/admin/dashboard`. Spec: `ai/dashboard.md`.

```typescript
/**
 * Destination after login, setup, `/`, and unauthorized primary action.
 * Dashboard stays gated by reports.read; everyone else goes to My profile.
 */
export function getPostLoginPath(
  hasGranularPermission: (granular: string) => boolean,
): string {
  return canAccessPath('/admin/dashboard', hasGranularPermission)
    ? '/admin/dashboard'
    : '/admin/staff/myProfile';
}
```

`listAccessibleProperties` (Convex query, `args: {}`): returns `{ _id, name, currency, timezone }` for `authContext.propertyIds`. Used by the dashboard instead of `getAllProperties` so `reports.read` without `properties.read` still works.

`getFinancialReport` (`convex/dashboard.ts`, `reports.financial.read`): property P&L + RevPAR for `[start, end)`. Earned rooms + earned short-stay revenue (`shortStayRevenue`) + Beverages revenue + Restaurant revenue (`restaurantRevenue`), expenses by category, occupancy, ADR, RevPAR, TRevPAR, GOP, GOPPAR. Room revenue is the agreed nightly charge for nights already stayed. `onTheBooksRevenue` is separate and is not in total revenue. Short stays post once on the arrival business date; they are in total revenue and TRevPAR, and out of sold nights, ADR, and RevPAR. Available room nights count every active room on past dates, and skip rooms that are out of order or in maintenance from today forward. Occupancy, ADR, RevPAR, TRevPAR, GOPPAR, and `getSalesByDayOfWeek` stop at today when the selected period is still open. `getRevenueExpenditureTrend` still covers the selected bounds. Supervisor has `reports.read` and does not have this key.

`occupancyWindowEnd` (`convex/lib/lodgingRevenue.ts`): when a window contains today and extends past tomorrow, the exclusive end becomes tomorrow so occupancy counts nights through today. Past and future windows keep their natural end. `getLodgingSummary`, `getOccupancyCalendar`, `getFinancialReport`, and `getSalesByDayOfWeek` use this helper.

`getLodgingSummary` (`convex/lodgingSummary.ts`, `reports.read`): lodging results for one property. Args: `propertyId`, optional `date`, `grain` (`day` | `week` | `month` | `year`). The lodging overview opens on Month. Occupancy is earned overnight nights through today divided by available room nights in that same window. Confirmed nights still ahead are on the books. Early checkout uses the shortened stay. The response includes `capped` when the current period stops at today.

`getOccupancyCalendar` (`convex/occupancy.ts`, `reservations.read`): month tape chart. Args: `propertyId`, optional `year` and `month`. Chart cells still show confirmed, pending, short-stay, and blocked nights. Occupancy % and sold nights use earned overnight nights through today, the same availability rule as lodging, and the shortened checkout after an early departure. Summary returns `throughDateKey` and `capped`.

`getStaffTurnover` (`convex/staff.ts`, `staff.read` on the given property): requires `propertyId`. Employee turnover for `[start, end)`, or the current property-timezone year when the range is omitted. Pass `now` from the client. Headcount (employed now, including on leave), hired, left, turnover (leavers ÷ people employed at any point in the period), average tenure, department rows, and up to 8 leavers. Math is `summarizeStaffTurnover` in `lib/staffTurnover.ts`. Dashboard Staff tab and the top of `/admin/staff` pass the property selected on that screen. Spec: `ai/dashboard.md`.

`getAllReservations` (`convex/reservations.ts`, `reservations.read`): property reservations newest first, bounded, with guest, room, room type, booked-by, stay settlement, and desk payments. The reservations list pages this data in the table, 10 rows at a time. Serial numbers continue across pages. Search matches confirmation, guest, or room. The dashboard must not call this query.

`syncRoomOccupancy` (`convex/lib/roomOccupancy.ts`): occupied means a guest is checked in. Check-in, checkout, and inspection call it. Out-of-order and maintenance stay as set. `createRoom` and `updateRoom` refuse occupied without a checked-in stay, and refuse available while a guest is still in.

`rowMatchesSearch` (`convex/lib/rowSearch.ts`): case-insensitive list search over the text, dates, and status labels on a row. Shared tables and the stock requests list use it after two characters.

`getDeskReminders` (`convex/reservations.ts`, `reservations.read`): checked-in short stays ending within the next hour (including overdue), and checked-in overnight guests in the property retainer window. Each retainer row includes booking deposit, desk cash, and balance (`convex/lib/staySettlement.ts`: room charge + incidentals − deposit − completed desk collections). The same check-in cash is not counted in both the deposit and the payment. A negative balance is a credit. `extendOvernightStay` takes `extraNights` (integer 1–30) at the agreed nightly rate. `recordRetainerFollowUp` records the follow-up. Both require an open front-office shift. Check-in and checkout refuse cash above the balance. A collected amount needs cash attestation, or the last 4 digits of the RRN, sending account, or other reference. A booking deposit above zero uses the same rule and writes a payment with `includedInDeposit: true`. Checkout of an overnight stay shortens `checkOutDate` to the departure morning and reduces the room charge to the nights kept. `repairLodgingLedgers` applies that shortening to past early departures and removes room charges from open deposits.

`getRestaurantTodaySnapshot` (`convex/dashboard.ts`, `restaurant.read`): property-local today restaurant revenue, food cost %, open checks, occupied tables. Drill-through: `/admin/restaurant`. Separate from Beverages today / `getFnBTodaySnapshot`.

`propertyDateKey` (`convex/lib/barStock.ts`): property-local ISO date via `localDayBounds` + `propertyTimeZone`. Used for `userStockLogs.logDate`, `storeTransactions.txnDateKey`, and current `salesSummaries` `periodKey`.

`expectedCarryOverDrinks` / `sheetCarryGap` (`convex/lib/barStock.ts`): drinks that must be on a bar day. A drink on the latest earlier sheet carries when that finalized close is above 0. A drink missing from that sheet still carries when its last finalized close is above 0. `sheetCarryGap` compares that list with the day's bar book and returns the missing drinks and the zero closes. `autofillMyToday`, `openMissedBarDay`, finalize, and the next-day handover use this check.

`periodDateKeys(dateKey, periodType)`: daily = that day; weekly = last 7 days; monthly = 1st through `dateKey`; yearly (health window) = last 30 days.

`getBarHealthMetrics` (`convex/barHealth.ts`, `beverages.read`): finalization rate, waiter-shift revenue, SKU ranks, optional YoY deltas, reorder aging if `inventory.read`.

`getYearOnYearOverview` (`convex/salesSummaries.ts`, `reports.read`): monthly `salesSummaries` for this year vs last year through the current property month.

`recordNotification` (`convex/lib/notifications.ts`): inserts one `notifications` row. Called from the mutation that creates the event (staff, purchase order, maintenance, stock request, low stock, store count, housekeeping, overdue bill). Not a public function.

`listForCurrentUser` (`convex/notifications.ts`, no client args): management roles only. Returns the newest 20 messages across properties where the user holds Administrator, Director, General Manager, Operations Manager, Finance Manager, HR Manager, Manager, or Assistant Manager. `unread` compares the newest `createdAt` with `notificationCursors.seenAt`. Does not read the wall clock.

`markSeen` (`convex/notifications.ts`): sets `seenAt` to now on the cursor for each property that user manages. Opening the header bell calls it. Other managers keep their own dot.

---

## Query Builders

### Build Reservation Filter Query

```typescript
/**
 * Builds filter query for reservations
 * @param filters - Filter criteria
 * @returns Query object for database
 */
export function buildReservationFilterQuery(filters: {
  propertyId?: string;
  status?: string;
  checkInStart?: Date;
  checkInEnd?: Date;
  guestId?: string;
  roomType?: string;
}): Record<string, any> {
  const query: Record<string, any> = {};

  if (filters.propertyId) query.propertyId = filters.propertyId;
  if (filters.status) query.status = filters.status;
  if (filters.guestId) query.guestId = filters.guestId;
  if (filters.roomType) query.roomType = filters.roomType;

  if (filters.checkInStart || filters.checkInEnd) {
    query.checkInDate = {};
    if (filters.checkInStart)
      query.checkInDate.$gte = filters.checkInStart;
    if (filters.checkInEnd) query.checkInDate.$lt = filters.checkInEnd;
  }

  return query;
}
```

### Build Expense Filter Query

```typescript
/**
 * Builds filter query for expenses
 * @param filters - Filter criteria
 * @returns Query object for database
 */
export function buildExpenseFilterQuery(filters: {
  propertyId?: string;
  status?: string;
  category?: string;
  dateStart?: Date;
  dateEnd?: Date;
  minAmount?: number;
  maxAmount?: number;
}): Record<string, any> {
  const query: Record<string, any> = {};

  if (filters.propertyId) query.propertyId = filters.propertyId;
  if (filters.status) query.status = filters.status;
  if (filters.category) query.category = filters.category;

  if (filters.dateStart || filters.dateEnd) {
    query.expenseDate = {};
    if (filters.dateStart) query.expenseDate.$gte = filters.dateStart;
    if (filters.dateEnd) query.expenseDate.$lt = filters.dateEnd;
  }

  if (filters.minAmount !== undefined || filters.maxAmount !== undefined) {
    query.amount = {};
    if (filters.minAmount !== undefined) query.amount.$gte = filters.minAmount;
    if (filters.maxAmount !== undefined) query.amount.$lte = filters.maxAmount;
  }

  return query;
}
```

---

## Error Handling

### Create Business Error

```typescript
/**
 * Creates a standardized business error
 * @param code - Error code (e.g., 'ROOM_NOT_AVAILABLE')
 * @param message - Error message
 * @param details - Additional error details
 * @returns Error object
 */
export class BusinessError extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: Record<string, any>
  ) {
    super(message);
    this.name = 'BusinessError';
  }
}

export function createBusinessError(
  code: string,
  message: string,
  details?: Record<string, any>
): BusinessError {
  return new BusinessError(code, message, details);
}
```

### Handle Validation Error

```typescript
/**
 * Creates a validation error with field details
 * @param fields - Object with field names and error messages
 * @returns Error object
 */
export class ValidationError extends Error {
  constructor(public fieldErrors: Record<string, string>) {
    super('Validation failed');
    this.name = 'ValidationError';
  }
}

export function createValidationError(
  fieldErrors: Record<string, string>
): ValidationError {
  return new ValidationError(fieldErrors);
}
```

### Safe Number Calculation

```typescript
/**
 * Performs safe number calculation with error handling
 * @param operation - Calculation function
 * @param defaultValue - Value to return on error
 * @returns Calculation result or default value
 */
export function safeCalculate(
  operation: () => number,
  defaultValue: number = 0
): number {
  try {
    const result = operation();
    return isNaN(result) || !isFinite(result) ? defaultValue : result;
  } catch {
    return defaultValue;
  }
}
```

---

## Export Summary

All helper functions are categorized by domain and include:

- **Date & Time Utilities**: Timezone conversion, date range calculations, occupancy day calculations
- **Financial Calculations**: RevPAR, ADR, occupancy rates, profit margins, financial ratios, inventory metrics
- **Reporting & Analytics**: Metric aggregation builders, date filtering
- **Inventory Management**: Recipe costing, inventory deduction, reorder logic
- **Room Management**: Availability checking, reservation calculations, room selection, lodging occupancy (`getLodgingSummary`, `getOccupancyCalendar`)
- **Payroll Calculations**: Premium/OT rules, compensation-based rates, unpaid-leave proration, configurable + pack components; tip pooling helper deferred
- **Document Processing**: OCR metadata extraction, document type detection, completeness verification
- **Validation Helpers**: Email, phone, dates, payment amounts, purchase orders
- **Data Transformation**: Currency/percentage formatting, entity to DTO conversion, pagination
- **Query Builders**: Dynamic filter query builders for reservations and expenses
- **Access & Routing**: `getPostLoginPath` (dashboard vs My profile); `listAccessibleProperties` for dashboard property scope; header bell via `listForCurrentUser` / `markSeen`
- **Error Handling**: Standardized error classes and safe calculation wrappers

These helpers enable:
- Real-time metric calculation for dashboards (< 2 min latency)
- Automatic accounting journal entry generation (60%+ auto-GL)
- Inventory and recipe costing
- Multi-currency and timezone support
- Document processing and OCR integration
- Comprehensive validation and error handling
- Database query optimization through query builders